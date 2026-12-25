package com.icode;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.*;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

/** Physical inventory is counted against an immutable checkpoint. Only verified differences affect circulation. */
@RestController
@RequestMapping("/api/v2/flow/stocktakes")
class FlowCount extends FlowBase {

    FlowCount(Store s, Gate g) {
        super(s, g);
    }

    private static final String HEADER = """
        SELECT c.*, w.name warehouse,w.shop_id,t.name manufacturer,u.name operator_name
        FROM flow_count c JOIN flow_warehouse w ON w.id=c.warehouse_id
        LEFT JOIN tenant t ON t.id=c.maker_id JOIN app_user u ON u.id=c.actor_id
        """;

    private boolean allowed(Account a, Map<String, Object> count, String action) {
        if (n(count, "tenant_id") != a.tenantId) return false;
        for (String maker : str(count, "scope_makers").split(",")) {
            if (
                !gate.allowed(a, action, Long.parseLong(maker), n(count, "warehouse_id"), scopeShop(count, "shop_id"))
            ) return false;
        }
        return true;
    }

    private Map<String, Object> header(Account a, long id, String action) {
        var c = store.one(
            HEADER + " WHERE c.tenant_id=? AND c.id=?" + (action.equals(READ) ? "" : " FOR UPDATE"),
            a.tenantId,
            id
        );
        if (!allowed(a, c, action)) deny();
        return c;
    }

    private void totals(Map<String, Object> c) {
        c.putAll(
            store.one(
                """
                SELECT COUNT(*) total, SUM(state='MATCHED') matched, SUM(state='EXPECTED') waiting,
                SUM(state='HOLD') held, SUM(state='LOST') lost, SUM(state='FOUND') found
                FROM flow_count_line WHERE count_id=?
                """,
                c.get("id")
            )
        );
    }

    private void log(Account a, long id, String action, int quantity, String note) {
        db.update(
            "INSERT INTO flow_count_log(count_id,actor_id,action,quantity,note) VALUES(?,?,?,?,?)",
            id,
            a.id,
            action,
            quantity,
            clean(note)
        );
        gate.audit(a, a.tenantId, "flow.stocktake", "盘点 #" + id, action + " " + quantity + " 件");
    }

    @GetMapping
    public Map<String, Object> list() {
        var a = actor(READ);
        var counts = db.queryForList(HEADER + " WHERE c.tenant_id=? ORDER BY c.id DESC LIMIT 100", a.tenantId);
        counts.removeIf(c -> !allowed(a, c, READ));
        counts.forEach(this::totals);
        var options = db.queryForList(
            """
            SELECT s.warehouse_id,s.shop_id,s.maker_id,t.name manufacturer,w.name warehouse,COUNT(*) qty
            FROM flow_stock s JOIN flow_warehouse w ON w.id=s.warehouse_id JOIN tenant t ON t.id=s.maker_id
            WHERE s.holder_id=? AND s.state='AVAILABLE' AND w.active=1
            GROUP BY s.warehouse_id,s.shop_id,s.maker_id,t.name,w.name ORDER BY w.name,t.name
            """,
            a.tenantId
        );
        var restricted = new HashSet<Long>();
        for (var o : options) {
            long wh = n(o, "warehouse_id"),
                maker = n(o, "maker_id"),
                shop = scopeShop(o, "shop_id");
            boolean writable = gate.allowed(a, READ, maker, wh, shop) && gate.allowed(a, WRITE, maker, wh, shop);
            o.put("writable", writable);
            if (!writable) restricted.add(wh);
        }
        options.removeIf(o ->
            !gate.allowed(a, READ, n(o, "maker_id"), n(o, "warehouse_id"), scopeShop(o, "shop_id"))
        );
        for (var o : options) o.put("wholeWarehouse", !restricted.contains(n(o, "warehouse_id")));
        return Map.of("records", counts, "options", options);
    }

    @GetMapping("/{id}")
    @Transactional(readOnly = true)
    public Map<String, Object> detail(
        @PathVariable long id,
        @RequestParam(defaultValue = "") String state,
        @RequestParam(defaultValue = "") String q,
        @RequestParam(defaultValue = "0") long after
    ) {
        var a = actor(READ);
        var count = header(a, id, READ);
        count.put("write", allowed(a, count, WRITE));
        count.put("approve", allowed(a, count, APPROVE));
        totals(count);
        String term = code(q);
        var lines = db.queryForList(
            """
            SELECT l.item_id,l.state,l.scanned_at,l.reviewed_at,l.result,i.serial,p.name,b.batch_no,
            u.name scanner,r.name reviewer,t.name manufacturer
            FROM flow_count_line l JOIN item i ON l.item_id=i.id JOIN product p ON p.id=i.product_id
            JOIN production_batch b ON b.id=i.batch_id JOIN tenant t ON t.id=i.tenant_id
            LEFT JOIN app_user u ON u.id=l.scanned_by LEFT JOIN app_user r ON r.id=l.reviewed_by
            WHERE l.count_id=? AND l.item_id>? AND (?='' OR l.state=?)
              AND (?='' OR i.serial=? OR b.batch_no=? OR EXISTS(
                SELECT 1 FROM print_label x WHERE x.item_id=l.item_id AND x.token=? AND x.status='ACTIVE'))
            ORDER BY l.item_id LIMIT 51
            """,
            id,
            after,
            state,
            state,
            term,
            term,
            term,
            term
        );
        count.put("next", lines.size() > 50 ? n(lines.get(49), "item_id") : 0L);
        count.put("lines", lines.subList(0, Math.min(50, lines.size())));
        count.put(
            "log",
            db.queryForList(
                """
                SELECT l.id,l.action,l.quantity,l.created_at,l.note,u.name FROM flow_count_log l
                JOIN app_user u ON u.id=l.actor_id WHERE l.count_id=? ORDER BY l.id DESC LIMIT 100
                """,
                id
            )
        );
        return count;
    }

    record Start(@Positive long warehouseId, @Min(0) long makerId, @Size(max = 200) String note) {}

    @PostMapping
    @Transactional
    public Map<String, Long> start(@Valid @RequestBody Start input) {
        var a = actor(WRITE);
        long t = a.tenantId;
        var w = store.one(
            "SELECT * FROM flow_warehouse WHERE tenant_id=? AND id=? AND active=1 FOR UPDATE",
            t,
            input.warehouseId
        );
        ownSite(a, w, input.makerId, WRITE);
        check(
            !exists(
                """
                SELECT 1 FROM flow_count WHERE tenant_id=? AND warehouse_id=? AND state IN ('OPEN','REVIEW')
                  AND (maker_id=0 OR ?=0 OR maker_id=?)
                """,
                t,
                input.warehouseId,
                input.makerId,
                input.makerId
            ),
            "该范围已有进行中的盘点，请先处理原单"
        );
        var makers = db.queryForList(
            """
            SELECT DISTINCT maker_id FROM flow_stock WHERE holder_id=? AND warehouse_id=? AND state='AVAILABLE'
              AND (?=0 OR maker_id=?) ORDER BY maker_id
            """,
            Long.class,
            t,
            input.warehouseId,
            input.makerId,
            input.makerId
        );
        check(!makers.isEmpty(), "该范围没有可盘点的在库商品");
        for (long maker : makers) {
            ownSite(a, w, maker, READ);
            ownSite(a, w, maker, WRITE);
        }
        String scope = String.join(",", makers.stream().map(Object::toString).toList());
        long id = store.insert(
            "INSERT INTO flow_count(tenant_id,warehouse_id,maker_id,scope_makers,actor_id) VALUES(?,?,?,?,?)",
            t,
            input.warehouseId,
            input.makerId,
            scope,
            a.id
        );
        int total = db.update(
            """
            INSERT INTO flow_count_line(count_id,item_id,last_event)
            SELECT ?,s.item_id,COALESCE((SELECT MAX(e.id) FROM flow_event e WHERE e.item_id=s.item_id),0)
            FROM flow_stock s WHERE s.holder_id=? AND s.warehouse_id=? AND s.state='AVAILABLE'
              AND FIND_IN_SET(s.maker_id,?)>0
            """,
            id,
            t,
            input.warehouseId,
            scope
        );
        check(total > 0, "库存已变化，请刷新后重试");
        log(a, id, "发起盘点", total, input.note);
        return Map.of("id", id);
    }

    record Codes(@NotBlank @Size(max = 60000) String codes) {}

    @PostMapping("/{id}/scan")
    @Transactional
    public Map<String, Integer> scan(@PathVariable long id, @Valid @RequestBody Codes input) {
        var a = actor(WRITE);
        var count = header(a, id, WRITE);
        check("OPEN".equals(count.get("state")), "本单已结束扫码");
        var ids = resolve(input.codes);
        int changed = 0;
        for (long item : ids) {
            var s = locked(item);
            checkStock(a, s, WRITE);
            check(
                n(s, "warehouse_id") == n(count, "warehouse_id") && "AVAILABLE".equals(s.get("state")),
                "标签不属于本仓可盘点库存"
            );
            var line = store.one("SELECT * FROM flow_count_line WHERE count_id=? AND item_id=? FOR UPDATE", id, item);
            check(
                !exists("SELECT 1 FROM flow_event WHERE item_id=? AND id>?", item, line.get("last_event")),
                "盘点期间库存发生变化，请取消后重盘"
            );
            if ("MATCHED".equals(line.get("state"))) continue;
            changed += db.update(
                """
                UPDATE flow_count_line SET state='MATCHED',scanned_at=NOW(),scanned_by=?
                WHERE count_id=? AND item_id=? AND state='EXPECTED'
                """,
                a.id,
                id,
                item
            );
        }
        if (changed > 0) log(a, id, "扫码核对", changed, "");
        return Map.of("count", changed, "repeated", ids.size() - changed);
    }

    record Confirm(@NotBlank @Size(max = 200) String reason, @Min(0) int missing) {}

    @PostMapping("/{id}/cancel")
    @Transactional
    public void cancel(@PathVariable long id, @Valid @RequestBody Confirm input) {
        var a = actor(WRITE);
        var count = header(a, id, WRITE);
        check("OPEN".equals(count.get("state")), "仅可取消进行中的盘点");
        db.update("UPDATE flow_count SET state='CANCELLED',closed_at=NOW() WHERE id=?", id);
        log(a, id, "取消", 0, input.reason);
    }

    @PostMapping("/{id}/submit")
    @Transactional
    public Map<String, Integer> submit(@PathVariable long id, @Valid @RequestBody Confirm input) {
        var a = actor(WRITE);
        var count = header(a, id, WRITE);
        check("OPEN".equals(count.get("state")), "本单已经提交");
        totals(count);
        int missing = (int) n(count, "waiting");
        check(missing == input.missing, "核对数量已变化，请刷新后重新确认");
        // Lock the whole snapshot in stock order. Never quarantine goods sold, moved or repackaged since the count.
        var current = db.queryForList(
            """
            SELECT s.item_id FROM flow_count_line l JOIN flow_stock s ON s.item_id=l.item_id
            WHERE l.count_id=? AND s.holder_id=? AND s.warehouse_id=? AND s.state='AVAILABLE'
            ORDER BY s.item_id FOR UPDATE
            """,
            Long.class,
            id,
            a.tenantId,
            count.get("warehouse_id")
        );
        check(
            current.size() == n(count, "total") &&
                !exists(
                    """
                    SELECT 1 FROM flow_count_line l JOIN flow_event e ON l.item_id=e.item_id
                    WHERE l.count_id=? AND e.id>l.last_event
                    """,
                    id
                ),
            "盘点期间库存发生变化，请取消后重盘"
        );
        if (missing > 0) {
            int changed = db.update(
                """
                UPDATE flow_stock s JOIN flow_count_line l ON l.item_id=s.item_id
                SET s.state='COUNT_HOLD' WHERE l.count_id=? AND l.state='EXPECTED'
                AND s.holder_id=? AND s.warehouse_id=? AND s.state='AVAILABLE'
                """,
                id,
                a.tenantId,
                count.get("warehouse_id")
            );
            check(changed == missing, "盘点差异已变化，请刷新后重试");
            db.update(
                """
                INSERT INTO flow_event(item_id,tenant_id,actor_id,event_name,warehouse_id,carton_id,pallet_id,note)
                SELECT s.item_id,?,?,'盘点隔离',s.warehouse_id,s.carton_id,s.pallet_id,?
                FROM flow_stock s JOIN flow_count_line l ON s.item_id=l.item_id
                WHERE l.count_id=? AND l.state='EXPECTED'
                """,
                a.tenantId,
                a.id,
                "盘点单 #" + id + " · " + input.reason.strip(),
                id
            );
            db.update("UPDATE flow_count_line SET state='HOLD' WHERE count_id=? AND state='EXPECTED'", id);
        }
        db.update(
            """
            UPDATE flow_count SET state=?,submitted_by=?,submitted_at=NOW(),closed_at=IF(?=0,NOW(),NULL) WHERE id=?
            """,
            missing == 0 ? "CLOSED" : "REVIEW",
            a.id,
            missing,
            id
        );
        log(a, id, missing == 0 ? "盘点一致" : "差异隔离", missing == 0 ? current.size() : missing, input.reason);
        return Map.of("isolated", missing);
    }

    record Review(
        @NotBlank @Pattern(regexp = "LOST|FOUND") String action,
        @Size(max = 60000) String codes,
        @Size(max = 1000) List<@NotNull @Positive Long> items,
        @NotBlank @Size(max = 200) String reason
    ) {}

    @PostMapping("/{id}/review")
    @Transactional
    public Map<String, Integer> review(@PathVariable long id, @Valid @RequestBody Review input) {
        var a = actor(APPROVE);
        var count = header(a, id, APPROVE);
        boolean found = "FOUND".equals(input.action);
        check(
            "REVIEW".equals(count.get("state")) || (found && "CLOSED".equals(count.get("state"))),
            "该盘点单不可复核"
        );
        Collection<Long> items = found
            ? resolve(input.codes)
            : input.items == null
                ? List.of()
                : new TreeSet<>(input.items);
        check(!items.isEmpty(), "请选择待复核商品");
        if (found) {
            for (String code : tokens(input.codes))
                check("UNIT".equals(label(code, false).get("kind")), "找回商品请扫描单品标签逐件核验");
        }
        for (long item : items) {
            var line = store.one("SELECT * FROM flow_count_line WHERE count_id=? AND item_id=? FOR UPDATE", id, item);
            boolean lost = "LOST".equals(line.get("state"));
            check("HOLD".equals(line.get("state")) || (found && lost), "请选择待复核或已盘亏的单品");
            var s = locked(item);
            checkStock(a, s, APPROVE);
            check(
                n(s, "warehouse_id") == n(count, "warehouse_id") &&
                    (lost ? "COUNT_LOST" : "COUNT_HOLD").equals(s.get("state")),
                "商品已不在本单隔离范围内"
            );
            if (found) check(!recalled(n(s, "batch_id")), "召回中的商品不得恢复可售");
            event(a, item, found ? "盘点找回" : "确认盘亏", null, "盘点单 #" + id + " · " + input.reason.strip());
            if (found) db.update("UPDATE flow_stock SET state='AVAILABLE' WHERE item_id=?", item);
            else db.update(
                "UPDATE flow_stock SET state='COUNT_LOST',carton_id=NULL,pallet_id=NULL WHERE item_id=?",
                item
            );
            db.update(
                """
                UPDATE flow_count_line SET state=?,reviewed_by=?,reviewed_at=NOW(),result=? WHERE count_id=? AND item_id=?
                """,
                input.action,
                a.id,
                input.reason.strip(),
                id,
                item
            );
        }
        if (!exists("SELECT 1 FROM flow_count_line WHERE count_id=? AND state='HOLD'", id)) {
            db.update("UPDATE flow_count SET state='CLOSED',closed_at=COALESCE(closed_at,NOW()) WHERE id=?", id);
        }
        log(a, id, found ? "找回恢复" : "批准盘亏", items.size(), input.reason);
        return Map.of("count", items.size());
    }
}

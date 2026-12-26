package com.icode;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.*;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v2/flow")
class FlowRisk extends FlowBase {

    FlowRisk(Store store, Gate gate) {
        super(store, gate);
    }

    @GetMapping("/trace")
    public Map<String, Object> trace(@RequestParam String q, @RequestParam(defaultValue = "0") long after) {
        var a = actor(READ);
        var labels = db.queryForList("SELECT * FROM print_label WHERE token=?", code(q));
        if (labels.isEmpty()) labels = db.queryForList(
            """
            SELECT l.* FROM print_label l JOIN item i ON i.id=l.item_id
            WHERE i.serial=? AND l.status='ACTIVE'
            """,
            q.strip()
        );
        Map<String, Object> scanned = labels.isEmpty()
            ? Map.of("kind", "BATCH", "status", "ACTIVE")
            : labels.getFirst();
        String kind = str(scanned, "kind");
        List<Long> ids;
        if (kind.equals("UNIT")) ids = List.of(n(scanned, "item_id"));
        else if (kind.equals("BATCH")) {
            ids = db.queryForList(
                """
                SELECT i.id FROM item i JOIN production_batch b ON b.id=i.batch_id
                WHERE b.batch_no=? AND i.status='ACTIVE' AND i.id>?
                AND (i.tenant_id=? OR EXISTS(SELECT 1 FROM flow_event e WHERE e.item_id=i.id AND e.tenant_id=?))
                ORDER BY i.id LIMIT 101
                """,
                Long.class,
                q.strip(),
                Math.max(0, after),
                a.tenantId,
                a.tenantId
            );
        } else {
            String field = kind.equals("CARTON") ? "carton_id" : "pallet_id";
            ids = db.queryForList(
                "SELECT DISTINCT item_id FROM flow_event WHERE " +
                    field +
                    "=? AND item_id>? ORDER BY item_id LIMIT 101",
                Long.class,
                scanned.get("container_id"),
                Math.max(0, after)
            );
        }
        long next = ids.size() > 100 ? ids.get(99) : 0;
        if (next > 0) ids = ids.subList(0, 100);
        var items = new ArrayList<Map<String, Object>>();
        for (long id : ids) {
            var row = store.one(
                """
                SELECT i.id,i.tenant_id,i.serial,i.status,p.name,b.batch_no,b.produced_on,b.origin,b.quality,
                s.holder_id,s.warehouse_id,s.shop_id,s.state,s.carton_id,s.pallet_id,w.region,h.name shop_name,h.contact,
                c.token carton,j.token pallet,
                EXISTS(SELECT 1 FROM flow_recall r WHERE r.batch_id=i.batch_id AND r.active=1) recalled
                FROM item i JOIN product p ON p.id=i.product_id JOIN production_batch b ON b.id=i.batch_id
                LEFT JOIN flow_stock s ON s.item_id=i.id LEFT JOIN flow_warehouse w ON w.id=s.warehouse_id
                LEFT JOIN flow_shop h ON h.id=s.shop_id
                LEFT JOIN print_label c ON c.container_id=s.carton_id AND c.status='ACTIVE'
                LEFT JOIN print_label j ON j.container_id=s.pallet_id AND j.status='ACTIVE' WHERE i.id=?
                """,
                id
            );
            long maker = n(row, "tenant_id"),
                holder = n(row, "holder_id");
            boolean own = holder == a.tenantId;
            boolean internal = maker == a.tenantId;
            boolean participant = exists("SELECT 1 FROM flow_event WHERE item_id=? AND tenant_id=?", id, a.tenantId);
            if (!own && !internal && !participant) continue;
            if (
                !gate.allowed(a, READ, maker, own ? n(row, "warehouse_id") : 0, own ? scopeShop(row, "shop_id") : 0)
            ) continue;
            if (!own) {
                row.remove("warehouse_id");
                row.remove("holder_id");
                row.remove("pallet_id");
                row.remove("carton_id");
                row.remove("pallet");
                row.remove("carton");
                var share = db.queryForList(
                    """
                    SELECT share_name,share_contact FROM flow_partner WHERE maker_id=? AND dealer_id=? AND state='ACTIVE'
                    """,
                    a.tenantId,
                    holder
                );
                if (share.isEmpty() || !flag(share.getFirst(), "share_name")) row.remove("shop_name");
                if (share.isEmpty() || !flag(share.getFirst(), "share_contact")) row.remove("contact");
                if (!internal && share.isEmpty()) {
                    row.remove("state");
                    row.remove("region");
                    row.remove("shop_id");
                }
            }
            if (
                !gate.allowed(
                    a,
                    "contact.read",
                    maker,
                    own ? n(row, "warehouse_id") : 0,
                    own ? scopeShop(row, "shop_id") : 0
                )
            ) row.remove("contact");
            var events = db.queryForList(
                """
                SELECT e.id,e.event_name,e.tenant_id,e.created_at,e.warehouse_id,e.shipment_id,e.note,w.region,w.shop_id
                FROM flow_event e LEFT JOIN flow_warehouse w ON e.warehouse_id=w.id WHERE e.item_id=? ORDER BY e.id
                """,
                id
            );
            events.removeIf(
                e ->
                    n(e, "tenant_id") == a.tenantId &&
                    !gate.allowed(a, READ, maker, n(e, "warehouse_id"), scopeShop(e, "shop_id"))
            );
            if (!own && !internal && events.stream().noneMatch(e -> n(e, "tenant_id") == a.tenantId)) continue;
            for (var e : events) {
                if (n(e, "tenant_id") != a.tenantId) {
                    e.remove("note");
                    e.remove("warehouse_id");
                    e.remove("shop_id");
                    e.remove("shipment_id");
                    if (!internal) e.remove("region");
                }
                e.remove("tenant_id");
            }
            row.put("events", events);
            row.put(
                "current",
                kind.equals("UNIT") ||
                    kind.equals("BATCH") ||
                    exists(
                        "SELECT 1 FROM flow_stock WHERE item_id=? AND " +
                            (kind.equals("CARTON") ? "carton_id" : "pallet_id") +
                            "=?",
                        id,
                        scanned.get("container_id")
                    )
            );
            items.add(row);
        }
        if (items.isEmpty()) throw Failure.missing();
        return Map.of("items", items, "status", scanned.get("status"), "kind", kind, "next", next);
    }

    @GetMapping("/recalls")
    public List<Map<String, Object>> recalls() {
        var a = actor(READ);
        var rows = db.queryForList(
            """
            SELECT DISTINCT r.id,r.maker_id,r.batch_id,r.notice,r.contact,r.active,r.created_at,r.closed_at,
            b.batch_no,p.name,t.name manufacturer FROM flow_recall r JOIN production_batch b ON b.id=r.batch_id
            JOIN tenant t ON t.id=r.maker_id JOIN product p ON p.id=b.product_id
            WHERE r.maker_id=? OR EXISTS(SELECT 1 FROM item i JOIN flow_stock s ON s.item_id=i.id
                WHERE i.batch_id=r.batch_id AND s.holder_id=?) ORDER BY r.id DESC
            """,
            a.tenantId,
            a.tenantId
        );
        rows.removeIf(r -> !gate.allowed(a, READ, n(r, "maker_id"), 0, 0));
        for (var r : rows) {
            long maker = n(r, "maker_id");
            long total = 0,
                sold = 0,
                transit = 0;
            for (var line : db.queryForList(
                """
                SELECT s.holder_id,s.warehouse_id,s.shop_id,s.state,COUNT(*) qty
                FROM item i LEFT JOIN flow_stock s ON s.item_id=i.id
                WHERE i.batch_id=? AND i.status='ACTIVE' AND (i.tenant_id=? OR s.holder_id=?)
                GROUP BY s.holder_id,s.warehouse_id,s.shop_id,s.state
                """,
                r.get("batch_id"),
                a.tenantId,
                a.tenantId
            )) {
                boolean local = n(line, "holder_id") == a.tenantId;
                if (
                    !gate.allowed(
                        a,
                        READ,
                        maker,
                        local ? n(line, "warehouse_id") : -1,
                        local ? scopeShop(line, "shop_id") : -1
                    )
                ) continue;
                total += n(line, "qty");
                if ("SOLD".equals(line.get("state"))) sold += n(line, "qty");
                if ("TRANSIT".equals(line.get("state"))) transit += n(line, "qty");
            }
            r.put("affected", total);
            r.put("sold", sold);
            r.put("transit", transit);
        }
        rows.removeIf(r -> n(r, "maker_id") != a.tenantId && n(r, "affected") == 0);
        return rows;
    }

    record Recall(long batchId, @NotBlank @Size(max = 500) String notice, @NotBlank @Size(max = 120) String contact) {}

    @PostMapping("/recalls")
    @Transactional
    public Map<String, Long> recall(@Valid @RequestBody Recall in) {
        var a = actor(APPROVE);
        allow(APPROVE, a.tenantId, 0, 0);
        store.one("SELECT id FROM production_batch WHERE id=? AND tenant_id=? FOR UPDATE", in.batchId, a.tenantId);
        check(!recalled(in.batchId), "批次已在召回中");
        var id = store.insert(
            "INSERT INTO flow_recall(maker_id,batch_id,notice,contact,actor_id) VALUES(?,?,?,?,?)",
            a.tenantId,
            in.batchId,
            in.notice.strip(),
            in.contact.strip(),
            a.id
        );
        gate.audit(a, a.tenantId, "flow.recall", "批次 #" + in.batchId, "启动召回");
        return Map.of("id", id);
    }

    @PostMapping("/recalls/{id}/close")
    @Transactional
    public void close(@PathVariable long id) {
        var a = actor(APPROVE);
        allow(APPROVE, a.tenantId, 0, 0);
        check(
            db.update(
                    "UPDATE flow_recall SET active=0,closed_at=NOW(),closer_id=? WHERE id=? AND active=1 AND maker_id=?",
                    a.id,
                    id,
                    a.tenantId
                ) ==
                1,
            "召回不存在或已结束"
        );
        gate.audit(a, a.tenantId, "flow.recall", "召回 #" + id, "解除召回");
    }

    @GetMapping("/regions")
    public Map<String, Object> regions() {
        var a = actor(READ);
        var policies = db.queryForList(
            """
            SELECT p.*,d.name dealer,x.name product FROM flow_policy p JOIN tenant d ON d.id=p.dealer_id
            LEFT JOIN product x ON x.id=p.product_id WHERE p.active=1 AND (p.maker_id=? OR p.dealer_id=?) ORDER BY p.id DESC
            """,
            a.tenantId,
            a.tenantId
        );
        policies.removeIf(r -> !gate.allowed(READ, n(r, "maker_id"), 0, 0));
        var warnings = db.queryForList(
            """
            SELECT w.*,t.name dealer,p.region authorized,p.mode FROM flow_warning w JOIN flow_policy p ON p.id=w.policy_id
            JOIN tenant t ON t.id=w.dealer_id WHERE w.maker_id=? OR w.dealer_id=? ORDER BY w.id DESC LIMIT 400
            """,
            a.tenantId,
            a.tenantId
        );
        warnings.removeIf(r -> !gate.allowed(READ, n(r, "maker_id"), 0, 0));
        return Map.of("policies", policies, "warnings", warnings);
    }

    record Policy(
        long dealerId,
        long productId,
        @NotBlank @Size(max = 80) String region,
        @NotBlank @Pattern(regexp = "WARN|BLOCK|APPROVE") String mode,
        @Min(1) @Max(100000) int threshold,
        @Min(1) @Max(8760) int hours
    ) {}

    @PostMapping("/policies")
    @Transactional
    public Map<String, Long> policy(@Valid @RequestBody Policy in) {
        var a = actor(APPROVE);
        long t = a.tenantId;
        allow(APPROVE, t, 0, 0);
        store.lockTenant(t);
        if (!"MAKER".equals(store.one("SELECT kind FROM tenant WHERE id=?", t).get("kind"))) deny();
        check(partner(t, in.dealerId, true), "该经销商未合作");
        if (in.productId != 0) store.one("SELECT id FROM product WHERE tenant_id=? AND id=?", t, in.productId);
        db.update(
            "UPDATE flow_policy SET active=0 WHERE maker_id=? AND dealer_id=? AND product_id=?",
            t,
            in.dealerId,
            in.productId
        );
        return Map.of(
            "id",
            store.insert(
                """
                INSERT INTO flow_policy(maker_id,dealer_id,product_id,region,mode,threshold_n,hours_n) VALUES(?,?,?,?,?,?,?)
                """,
                t,
                in.dealerId,
                in.productId,
                in.region.strip(),
                in.mode,
                in.threshold,
                in.hours
            )
        );
    }

    record Action(
        @NotBlank @Pattern(regexp = "APPROVED|DENIED|VIOLATION|CLOSED") String decision,
        @NotBlank @Size(max = 240) String result
    ) {}

    @PostMapping("/warnings/{id}")
    @Transactional
    public void decide(@PathVariable long id, @Valid @RequestBody Action input) {
        var a = actor(APPROVE);
        allow(APPROVE, a.tenantId, 0, 0);
        var w = store.one("SELECT * FROM flow_warning WHERE id=? AND maker_id=? FOR UPDATE", id, a.tenantId);
        boolean approval = "PENDING".equals(w.get("state"));
        check(approval || "OPEN".equals(w.get("state")), "工单已办结");
        check(approval == Set.of("APPROVED", "DENIED").contains(input.decision), "处理方式不适用于本单据");
        db.update(
            "UPDATE flow_warning SET state=?,result=?,actor_id=?,closed_at=NOW() WHERE id=?",
            input.decision,
            input.result.strip(),
            a.id,
            id
        );
        gate.audit(a, a.tenantId, "flow.warning", "核查单 #" + id, input.decision);
    }

    @PostMapping("/shipments/{id}/{action:release|cancel}")
    @Transactional
    public void release(@PathVariable long id, @PathVariable String action) {
        var a = actor(WRITE);
        var order = store.one(
            "SELECT * FROM flow_shipment WHERE sender_id=? AND id=? AND state='HELD' FOR UPDATE",
            a.tenantId,
            id
        );
        boolean cancel = action.equals("cancel");
        if (!cancel) {
            check(
                !exists("SELECT 1 FROM flow_warning WHERE shipment_id=? AND state IN ('PENDING','DENIED')", id),
                "厂家尚未全部批准本单"
            );
            check(partner(a.tenantId, n(order, "receiver_id"), true), "合作已终止，请撤销本单");
        }
        var lines = db.queryForList("SELECT * FROM flow_line WHERE shipment_id=? ORDER BY item_id FOR UPDATE", id);
        for (var l : lines) {
            long item = n(l, "item_id");
            var stock = locked(item);
            checkStock(a, stock, WRITE);
            check(n(stock, "shipment_id") == id && "HELD".equals(stock.get("state")), "商品状态已变化");
            if (!cancel) check(!recalled(n(stock, "batch_id")), "商品召回中，请撤销本单");
            db.update(
                "UPDATE flow_stock SET state=?,shipment_id=? WHERE item_id=?",
                cancel ? l.get("prior_state") : "TRANSIT",
                cancel ? l.get("original_id") : id,
                item
            );
            event(a, item, cancel ? "撤销申请" : "发货", id, "");
        }
        String state = cancel ? "CANCELLED" : "TRANSIT";
        db.update("UPDATE flow_shipment SET state=?,sent_at=IF(?='TRANSIT',NOW(),NULL) WHERE id=?", state, state, id);
        db.update("UPDATE flow_line SET state=? WHERE shipment_id=?", state, id);
        if (cancel) db.update(
            "UPDATE flow_warning SET state='CANCELLED',closed_at=NOW() WHERE shipment_id=? AND state IN ('PENDING','OPEN')",
            id
        );
    }
}

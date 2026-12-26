package com.icode;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.*;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v2/flow")
class FlowShipping extends FlowBase {

    FlowShipping(Store store, Gate gate) {
        super(store, gate);
    }

    @GetMapping("/shipments")
    public Collection<Map<String, Object>> shipments(@RequestParam(defaultValue = "false") boolean inbound) {
        var a = actor(READ);
        String side = inbound ? "receiver_id" : "sender_id";
        var rows = db.queryForList(
            "SELECT " +
                SCOPE +
                """
                s.id,s.kind,s.created_at,s.sent_at,l.maker_id,m.name manufacturer,
                src.name sender,dst.name receiver,f.name source,d.region destination,
                l.state line_state,COUNT(*) quantity
                """ +
                MANIFEST +
                " WHERE s." +
                side +
                "=? AND s.id IN (SELECT z.id FROM (SELECT id FROM flow_shipment WHERE " +
                side +
                "=? ORDER BY id DESC LIMIT 300) z)" +
                " GROUP BY s.id,l.maker_id,l.state ORDER BY s.id DESC",
            a.tenantId,
            a.tenantId
        );
        var records = new LinkedHashMap<Long, Map<String, Object>>();
        var restricted = new HashSet<Long>();
        var cannotRelease = new HashSet<Long>();
        for (var r : rows) {
            boolean receive = "TRANSIT".equals(r.get("line_state")) && inbound;
            boolean visibleLine = visible(a, r, READ);
            boolean writable =
                visibleLine &&
                n(r, "receiver_id") == a.tenantId &&
                gate.allowed(a, WRITE, n(r, "maker_id"), n(r, "destination_id"), scopeShop(r, "to_shop"));
            if (receive && !writable) restricted.add(n(r, "id"));
            if (
                !inbound &&
                "HELD".equals(r.get("line_state")) &&
                (!visibleLine ||
                    !gate.allowed(a, WRITE, n(r, "maker_id"), n(r, "warehouse_id"), scopeShop(r, "from_shop")))
            ) cannotRelease.add(n(r, "id"));
            if (!visibleLine) continue;
            var rec = records.computeIfAbsent(n(r, "id"), id -> new LinkedHashMap<>(r));
            if (receive && writable) rec.put("canReceive", true);
            String key = str(r, "line_state");
            rec.put(key, n(rec, key) + n(r, "quantity"));
            rec.put("total", n(rec, "total") + n(r, "quantity"));
            if (n(r, "maker_id") != n(rec, "maker_id")) rec.put("manufacturer", "多个厂家");
        }
        for (var r : records.values()) {
            String state = n(r, "HELD") > 0
                ? "HELD"
                : n(r, "TRANSIT") > 0
                    ? "TRANSIT"
                    : n(r, "CANCELLED") > 0
                        ? "CANCELLED"
                        : n(r, "SHORT") + n(r, "REFUSED") + n(r, "CHECK") > 0
                            ? "EXCEPTION"
                            : "DONE";
            r.put("state", state);
            if (!inbound && "HELD".equals(state)) r.put("canRelease", !cannotRelease.contains(n(r, "id")));
            if (inbound) {
                r.putIfAbsent("canReceive", false);
                r.put("scanRequired", restricted.contains(n(r, "id")));
            }
            r.remove("line_state");
            r.remove("quantity");
        }
        return records.values();
    }

    @GetMapping("/shipments/{id}")
    public List<Map<String, Object>> lines(@PathVariable long id) {
        Account a = actor(READ);
        var rows = db.queryForList(
            "SELECT " +
                SCOPE +
                """
                l.item_id,l.maker_id,l.reason,l.received_at,l.state,i.serial,p.name,m.name manufacturer,
                u.token,c.token carton,j.token pallet
                """ +
                MANIFEST +
                """
                LEFT JOIN print_label u ON u.item_id=l.item_id AND u.status='ACTIVE'
                LEFT JOIN print_label c ON c.container_id=l.carton_id AND c.status='ACTIVE'
                LEFT JOIN print_label j ON j.container_id=l.pallet_id AND j.status='ACTIVE'
                WHERE l.shipment_id=? AND (s.sender_id=? OR s.receiver_id=?) ORDER BY l.item_id
                """,
            id,
            a.tenantId,
            a.tenantId
        );
        rows.removeIf(r -> !visible(a, r, READ));
        if (rows.isEmpty()) throw Failure.missing();
        for (var row : rows)
            row.put(
                "canReceive",
                "TRANSIT".equals(row.get("state")) &&
                    n(row, "receiver_id") == a.tenantId &&
                    gate.allowed(a, WRITE, n(row, "maker_id"), n(row, "destination_id"), scopeShop(row, "to_shop"))
            );
        return rows;
    }

    record Send(
        @NotBlank @Size(max = 60000) String codes,
        long destinationId,
        long warehouseId,
        @NotBlank @Pattern(regexp = "SHIP|RETURN|TRANSFER") String kind,
        @Size(max = 200) String note
    ) {}

    @PostMapping("/shipments")
    @Transactional
    public Map<String, Object> send(@Valid @RequestBody Send in) {
        var a = actor(WRITE);
        long t = a.tenantId;
        var from = site(in.warehouseId);
        var to = site(in.destinationId);
        long dest = n(to, "tenant_id");
        boolean ret = in.kind.equals("RETURN"),
            transfer = in.kind.equals("TRANSFER");
        check(in.warehouseId != in.destinationId, "发货仓和到货仓必须不同");
        if (transfer) check(dest == t, "调拨仅限本企业仓库");
        else if (ret) check(partner(dest, t, false), "退货需返回原供货方");
        else check(partner(t, dest, true), "请选择当前合作中的下游企业");
        var ids = resolve(in.codes);
        var cartons = new HashSet<Long>();
        var pallets = new HashSet<Long>();
        var alerts = new HashMap<Long, Integer>();
        var approvals = new HashSet<Long>();
        var all = new ArrayList<Map<String, Object>>();
        for (long id : ids) {
            var row = locked(id);
            long maker = n(row, "maker_id");
            ownSite(a, from, maker, WRITE);
            if (transfer) ownSite(a, to, maker, WRITE);
            checkStock(a, row, WRITE);
            check(n(row, "warehouse_id") == in.warehouseId, "请核实发货仓库");
            if (ret) {
                check(Set.of("AVAILABLE", "CHECK").contains(row.get("state")), "该单品暂不能退回");
                check(
                    exists(
                        """
                        SELECT 1 FROM flow_line l JOIN flow_shipment s ON s.id=l.shipment_id WHERE l.item_id=?
                        AND s.receiver_id=? AND s.sender_id=? AND l.state IN ('CHECK','RECEIVED') AND s.kind IN ('SHIP','REPLACE')
                        """,
                        id,
                        t,
                        dest
                    ),
                    "商品无对应收货记录"
                );
            } else available(a, row);
            if (n(row, "carton_id") > 0) cartons.add(n(row, "carton_id"));
            if (n(row, "pallet_id") > 0) pallets.add(n(row, "pallet_id"));
            if (!ret && !transfer && maker != t) {
                var policies = db.queryForList(
                    """
                    SELECT * FROM flow_policy WHERE maker_id=? AND dealer_id=? AND active=1
                    AND (product_id=0 OR product_id=?) ORDER BY product_id DESC,id DESC LIMIT 1
                    """,
                    maker,
                    t,
                    n(row, "product_id")
                );
                if (!policies.isEmpty()) {
                    var policy = policies.getFirst();
                    if (!FlowPublic.permitted(str(policy, "region"), str(to, "region"))) {
                        check(!"BLOCK".equals(policy.get("mode")), "目的地超出授权销售区域，厂家禁止该项出库");
                        long rule = n(policy, "id");
                        alerts.merge(rule, 1, Integer::sum);
                        if ("APPROVE".equals(policy.get("mode"))) approvals.add(rule);
                    }
                }
            }
            all.add(row);
        }
        var included = new HashSet<>(ids);
        for (long carton : cartons)
            check(
                included.containsAll(
                    db.queryForList("SELECT item_id FROM flow_stock WHERE carton_id=? FOR UPDATE", Long.class, carton)
                ),
                "部分发货请先拆箱"
            );
        for (long pallet : pallets)
            check(
                included.containsAll(
                    db.queryForList("SELECT item_id FROM flow_stock WHERE pallet_id=? FOR UPDATE", Long.class, pallet)
                ),
                "部分发货请先拆托"
            );
        String state = approvals.isEmpty() ? "TRANSIT" : "HELD";
        long shipment = store.insert(
            """
            INSERT INTO flow_shipment(sender_id,receiver_id,warehouse_id,destination_id,kind,state,actor_id,note,sent_at)
            VALUES(?,?,?,?,?,?,?,?,IF(?='TRANSIT',NOW(),NULL))
            """,
            t,
            dest,
            in.warehouseId,
            in.destinationId,
            in.kind,
            state,
            a.id,
            clean(in.note),
            state
        );
        for (var al : alerts.entrySet()) {
            db.update(
                """
                INSERT INTO flow_warning(maker_id,dealer_id,policy_id,shipment_id,region,state,affected)
                SELECT maker_id,dealer_id,id,?,?,?,? FROM flow_policy WHERE id=?
                """,
                shipment,
                to.get("region"),
                approvals.contains(al.getKey()) ? "PENDING" : "OPEN",
                al.getValue(),
                al.getKey()
            );
        }
        for (var r : all) {
            long item = n(r, "item_id");
            db.update(
                """
                INSERT INTO flow_line(shipment_id,item_id,maker_id,carton_id,pallet_id,state,prior_state,original_id)
                VALUES(?,?,?,?,?,?,?,?)
                """,
                shipment,
                item,
                r.get("maker_id"),
                r.get("carton_id"),
                r.get("pallet_id"),
                state,
                r.get("state"),
                r.get("shipment_id")
            );
            if (ret && "CHECK".equals(r.get("state"))) {
                db.update(
                    "UPDATE flow_case SET state='CLOSED',result='退回供货方',closed_at=NOW() WHERE shipment_id=? AND item_id=? AND state='OPEN'",
                    r.get("shipment_id"),
                    item
                );
                db.update(
                    "UPDATE flow_line SET state='RETURNED' WHERE shipment_id=? AND item_id=?",
                    r.get("shipment_id"),
                    item
                );
                refresh(n(r, "shipment_id"));
            }
            db.update("UPDATE flow_stock SET state=?,shipment_id=? WHERE item_id=?", state, shipment, item);
            event(
                a,
                item,
                state.equals("HELD") ? "跨区待批" : ret ? "退回发货" : transfer ? "调拨发货" : "发货",
                shipment,
                in.note
            );
        }
        return Map.of("id", shipment, "state", state, "count", ids.size());
    }

    private void refresh(long shipment) {
        boolean open = exists("SELECT 1 FROM flow_line WHERE shipment_id=? AND state='TRANSIT'", shipment);
        boolean cases = exists("SELECT 1 FROM flow_case WHERE shipment_id=? AND state='OPEN'", shipment);
        db.update(
            "UPDATE flow_shipment SET state=?,closed_at=IF(?,NULL,NOW()) WHERE id=?",
            open ? "TRANSIT" : cases ? "EXCEPTION" : "DONE",
            open || cases,
            shipment
        );
    }

    record Acceptance(
        @Size(max = 60000) String codes,
        @NotBlank @Pattern(regexp = "RECEIVED|CHECK|REFUSED|SHORT") String state,
        @Size(max = 240) String reason
    ) {}

    @PostMapping("/shipments/{id}/receive")
    @Transactional
    public Map<String, Integer> receive(@PathVariable long id, @Valid @RequestBody Acceptance in) {
        var a = actor(WRITE);
        var order = store.one("SELECT * FROM flow_shipment WHERE id=? AND receiver_id=? FOR UPDATE", id, a.tenantId);
        check("TRANSIT".equals(order.get("state")), "单据已验收或尚未发货");
        var site = site(n(order, "destination_id"));
        String state = "RETURN".equals(order.get("kind")) && in.state.equals("RECEIVED") ? "CHECK" : in.state;
        boolean abnormal = !in.state.equals("RECEIVED");
        if (abnormal) check(
            !clean(in.reason).isBlank() && !clean(in.codes).isBlank(),
            "异常验收请指定单品码和处理原因"
        );
        var ids = clean(in.codes).isBlank()
            ? db.queryForList(
                  "SELECT item_id FROM flow_line WHERE shipment_id=? AND state='TRANSIT' ORDER BY item_id",
                  Long.class,
                  id
              )
            : resolve(in.codes);
        check(!ids.isEmpty(), "无待验收单品");
        if (abnormal) {
            for (String token : tokens(in.codes))
                check("UNIT".equals(label(token, false).get("kind")), "异常商品必须逐件验收");
        }
        var selection = new HashSet<>(ids);
        var brokenBoxes = new HashSet<Long>();
        var brokenPallets = new HashSet<Long>();
        for (long item : ids) {
            var row = locked(item);
            ownSite(a, site, n(row, "maker_id"), WRITE);
            check(n(row, "shipment_id") == id && row.get("state").equals("TRANSIT"), "单品不在本次待收货清单中");
            // A partial receipt breaks the original packaging. Only keep containers received intact.
            long carton = n(row, "carton_id"),
                pallet = n(row, "pallet_id");
            if (
                carton != 0 &&
                (abnormal ||
                    !selection.containsAll(
                        db.queryForList("SELECT item_id FROM flow_stock WHERE carton_id=?", Long.class, carton)
                    ))
            ) brokenBoxes.add(carton);
            if (
                pallet != 0 &&
                (abnormal ||
                    !selection.containsAll(
                        db.queryForList("SELECT item_id FROM flow_stock WHERE pallet_id=?", Long.class, pallet)
                    ))
            ) brokenPallets.add(pallet);
        }
        for (long c : brokenBoxes)
            db.update("UPDATE flow_stock SET carton_id=NULL WHERE carton_id=? AND shipment_id=?", c, id);
        for (long p : brokenPallets)
            db.update("UPDATE flow_stock SET pallet_id=NULL WHERE pallet_id=? AND shipment_id=?", p, id);
        for (long item : ids) {
            boolean taken = Set.of("RECEIVED", "CHECK").contains(state);
            if (taken) {
                db.update(
                    """
                    UPDATE flow_stock SET holder_id=?,warehouse_id=?,shop_id=?,state=?,received_at=NOW() WHERE item_id=?
                    """,
                    a.tenantId,
                    site.get("id"),
                    site.get("shop_id"),
                    state.equals("CHECK") ? "CHECK" : "AVAILABLE",
                    item
                );
            } else db.update("UPDATE flow_stock SET state=? WHERE item_id=?", state, item);
            db.update(
                "UPDATE flow_line SET state=?,received_by=?,received_at=NOW(),reason=? WHERE shipment_id=? AND item_id=?",
                state,
                a.id,
                clean(in.reason),
                id,
                item
            );
            if (!state.equals("RECEIVED")) db.update(
                "INSERT INTO flow_case(shipment_id,item_id,reason,kind,actor_id) VALUES(?,?,?,?,?)",
                id,
                item,
                clean(in.reason).isEmpty() ? "退货待检" : clean(in.reason),
                state,
                a.id
            );
            String name = switch (state) {
                case "CHECK" -> "收货待检";
                case "SHORT" -> "短少待查";
                case "REFUSED" -> "到货拒收";
                default -> "签收入库";
            };
            event(a, item, name, id, in.reason);
        }
        refresh(id);
        return Map.of("count", ids.size());
    }

    @GetMapping("/cases")
    public List<Map<String, Object>> cases() {
        var a = actor(READ);
        var rows = db.queryForList(
            "SELECT " +
                SCOPE +
                """
                e.*,l.maker_id,m.name manufacturer,p.name,i.serial,src.name sender,dst.name receiver,h.holder_id,
                h.warehouse_id AS case_warehouse,h.shop_id AS case_shop
                """ +
                MANIFEST +
                """
                JOIN flow_case e ON e.shipment_id=l.shipment_id AND e.item_id=l.item_id JOIN flow_stock h ON h.item_id=l.item_id
                WHERE s.sender_id=? OR s.receiver_id=? ORDER BY e.id DESC LIMIT 500
                """,
            a.tenantId,
            a.tenantId
        );
        rows.removeIf(r -> !visible(a, r, READ));
        for (var row : rows) {
            boolean check = "CHECK".equals(row.get("kind"));
            boolean sender = n(row, "sender_id") == a.tenantId;
            long wh = check ? n(row, "case_warehouse") : n(row, sender ? "warehouse_id" : "destination_id");
            long shop = scopeShop(row, check ? "case_shop" : sender ? "from_shop" : "to_shop");
            row.put(
                "canProcess",
                (!check || n(row, "holder_id") == a.tenantId) && gate.allowed(a, WRITE, n(row, "maker_id"), wh, shop)
            );
            row.remove("case_warehouse");
            row.remove("case_shop");
        }
        return rows;
    }

    record Decision(
        @NotBlank @Pattern(regexp = "PASS|SCRAP|RECEIVE|LOSS|BACK|REPLACE") String action,
        @NotBlank @Size(max = 200) String result,
        @Size(max = 240) String code
    ) {}

    @PostMapping("/cases/{id}")
    @Transactional
    public void resolveCase(@PathVariable long id, @Valid @RequestBody Decision in) {
        Account a = actor(WRITE);
        var problem = store.one("SELECT * FROM flow_case WHERE id=? FOR UPDATE", id);
        check("OPEN".equals(problem.get("state")), "该差异已处理");
        long shipment = n(problem, "shipment_id"),
            item = n(problem, "item_id");
        var s = store.one("SELECT * FROM flow_shipment WHERE id=? FOR UPDATE", shipment);
        boolean sender = Set.of("LOSS", "BACK", "REPLACE").contains(in.action);
        var row = locked(item);
        long warehouse = Set.of("PASS", "SCRAP").contains(in.action)
            ? n(row, "warehouse_id")
            : n(s, sender ? "warehouse_id" : "destination_id");
        var w = site(warehouse);
        ownSite(a, w, n(row, "maker_id"), WRITE);
        String state = str(problem, "kind"),
            event;
        check(n(row, "shipment_id") == shipment && state.equals(row.get("state")), "单品状态已变更");
        Long replace = null;
        switch (in.action) {
            case "PASS", "SCRAP" -> {
                check(state.equals("CHECK"), "当前商品不在待检区");
                checkStock(a, row, WRITE);
                boolean pass = "PASS".equals(in.action);
                if (pass) check(!recalled(n(row, "batch_id")), "召回中的商品不能恢复可售");
                db.update(
                    "UPDATE flow_stock SET state=?,carton_id=NULL,pallet_id=NULL WHERE item_id=?",
                    pass ? "AVAILABLE" : "SCRAPPED",
                    item
                );
                db.update(
                    "UPDATE flow_line SET state=? WHERE shipment_id=? AND item_id=?",
                    pass ? "RECEIVED" : "SCRAPPED",
                    shipment,
                    item
                );
                event = pass ? "检验合格" : "检验报废";
            }
            case "RECEIVE" -> {
                check(state.equals("SHORT"), "仅支持补收短少商品");
                check(
                    label(in.code, true).get("item_id") instanceof Number token && token.longValue() == item,
                    "请核对补收单品码"
                );
                db.update(
                    "UPDATE flow_stock SET holder_id=?,warehouse_id=?,shop_id=?,state='AVAILABLE',received_at=NOW() WHERE item_id=?",
                    a.tenantId,
                    warehouse,
                    w.get("shop_id"),
                    item
                );
                db.update(
                    "UPDATE flow_line SET state='RECEIVED',received_at=NOW(),received_by=? WHERE shipment_id=? AND item_id=?",
                    a.id,
                    shipment,
                    item
                );
                event = "补收入库";
            }
            case "BACK" -> {
                check(state.equals("REFUSED"), "仅拒收商品可确认返运");
                db.update(
                    "UPDATE flow_stock SET state='CHECK',holder_id=?,warehouse_id=?,shop_id=? WHERE item_id=?",
                    a.tenantId,
                    warehouse,
                    w.get("shop_id"),
                    item
                );
                db.update("UPDATE flow_line SET state='RETURNED' WHERE shipment_id=? AND item_id=?", shipment, item);
                db.update(
                    "UPDATE flow_case SET kind='CHECK',reason=?,actor_id=? WHERE id=?",
                    "拒收返运待检 · " + in.result,
                    a.id,
                    id
                );
                event(a, item, "拒收返运", shipment, in.result);
                return;
            }
            case "LOSS", "REPLACE" -> {
                check(state.equals("SHORT"), "仅短少商品可办理报损或补发");
                db.update("UPDATE flow_stock SET state='LOST' WHERE item_id=?", item);
                db.update("UPDATE flow_line SET state='LOST' WHERE shipment_id=? AND item_id=?", shipment, item);
                event = "短少报损";
                if ("REPLACE".equals(in.action)) {
                    replace = n(label(in.code, true), "item_id");
                    var replacement = locked(replace);
                    available(a, replacement);
                    check(
                        n(replacement, "warehouse_id") == warehouse &&
                            n(replacement, "product_id") == n(row, "product_id") &&
                            replacement.get("carton_id") == null,
                        "请选择同仓库、同产品未装箱的可售单品"
                    );
                    long next = store.insert(
                        """
                        INSERT INTO flow_shipment(sender_id,receiver_id,warehouse_id,destination_id,kind,state,actor_id,note,sent_at)
                        VALUES(?,?,?,?,'REPLACE','TRANSIT',?,?,NOW())
                        """,
                        a.tenantId,
                        s.get("receiver_id"),
                        warehouse,
                        s.get("destination_id"),
                        a.id,
                        "补发原单 #" + shipment
                    );
                    db.update(
                        "INSERT INTO flow_line(shipment_id,item_id,maker_id,state,prior_state,original_id) VALUES(?,?,?,'TRANSIT','AVAILABLE',?)",
                        next,
                        replace,
                        row.get("maker_id"),
                        shipment
                    );
                    db.update("UPDATE flow_stock SET state='TRANSIT',shipment_id=? WHERE item_id=?", next, replace);
                    event(a, replace, "短少补发", next, "原单 #" + shipment);
                    event = "关联补发";
                }
            }
            default -> throw Failure.conflict("未知操作");
        }
        db.update(
            "UPDATE flow_case SET state='CLOSED',result=?,actor_id=?,replacement_id=?,closed_at=NOW() WHERE id=?",
            in.result,
            a.id,
            replace,
            id
        );
        event(a, item, event, shipment, in.result);
        refresh(shipment);
    }
}

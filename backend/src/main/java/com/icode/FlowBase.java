package com.icode;

import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;

abstract class FlowBase {

    static final String READ = "flow.read",
        WRITE = "flow.write",
        APPROVE = "flow.approve";
    final Store store;
    final JdbcTemplate db;
    final Gate gate;

    FlowBase(Store store, Gate gate) {
        this.store = store;
        this.db = store.db;
        this.gate = gate;
    }

    Account actor(String perm) {
        Account a = gate.require(perm);
        if (a.tenantId == null) deny();
        return a;
    }

    static void deny() {
        throw new Failure(403, "超出当前角色或合作授权范围");
    }

    static void check(boolean ok, String reason) {
        if (!ok) throw Failure.conflict(reason);
    }

    static long n(Map<String, Object> row, String name) {
        Object v = row.get(name);
        return v == null ? 0 : ((Number) v).longValue();
    }

    static String str(Map<String, Object> row, String name) {
        return Objects.toString(row.get(name), "");
    }

    static boolean flag(Map<String, Object> row, String name) {
        return Boolean.TRUE.equals(row.get(name)) || (row.get(name) instanceof Number v && v.intValue() != 0);
    }

    static String clean(String value) {
        return value == null ? "" : value.strip();
    }

    static String code(String input) {
        String s = clean(input).split("[?#]", 2)[0];
        return s.substring(s.lastIndexOf('/') + 1);
    }

    static List<String> tokens(String raw) {
        String t = clean(raw);
        check(!t.isBlank() && t.length() <= 60000, "请扫描或输入有效标签");
        List<String> codes = Arrays.stream(t.split("[,，；;\\s]+")).map(FlowBase::code).distinct().toList();
        check(!codes.isEmpty() && codes.size() <= 1000, "每次最多扫描 1,000 个标签");
        return codes;
    }

    boolean exists(String sql, Object... args) {
        return Boolean.TRUE.equals(db.queryForObject("SELECT EXISTS(" + sql + ")", Boolean.class, args));
    }

    // A concrete warehouse without a shop may only be handled by a role with no shop restriction.
    static long scopeShop(Map<String, Object> row, String field) {
        return n(row, field) == 0 ? -1 : n(row, field);
    }

    void allow(String op, long maker, long warehouse, long shop) {
        if (!gate.allowed(op, maker, warehouse, shop)) deny();
    }

    Map<String, Object> site(long id) {
        return store.one(
            """
            SELECT w.*,t.name tenant_name, t.kind FROM flow_warehouse w JOIN tenant t ON w.tenant_id=t.id
            WHERE w.id=? AND w.active=1 AND t.active=1
            """,
            id
        );
    }

    void ownSite(Account a, Map<String, Object> w, long maker, String perm) {
        if (n(w, "tenant_id") != a.tenantId) deny();
        if (!gate.allowed(a, perm, maker, n(w, "id"), scopeShop(w, "shop_id"))) deny();
    }

    boolean partner(long up, long down, boolean active) {
        return exists(
            "SELECT 1 FROM flow_partner WHERE maker_id=? AND dealer_id=? AND state " +
                (active ? "='ACTIVE'" : "IN ('ACTIVE','ENDED')"),
            up,
            down
        );
    }

    Map<String, Object> label(String token, boolean lock) {
        var l = store.one(
            """
                SELECT p.id,p.tenant_id,p.kind,p.container_id,p.item_id,p.status,p.token
                FROM print_label p WHERE p.token=?
                """ +
                (lock ? " FOR UPDATE" : ""),
            code(token)
        );
        check("ACTIVE".equals(l.get("status")), "标签未启用或已失效，请使用当前有效标签");
        return l;
    }

    // Resolve active scans before locking stock in a stable order. An item cannot appear twice in one request.
    List<Long> resolve(String raw) {
        var ids = new TreeSet<Long>();
        for (String token : tokens(raw)) {
            var l = label(token, true);
            String k = str(l, "kind");
            if (k.equals("UNIT")) {
                check(n(l, "item_id") > 0 && ids.add(n(l, "item_id")), "重复扫描了同一商品");
            } else {
                String col = k.equals("CARTON") ? "carton_id" : "pallet_id";
                var items = db.queryForList(
                    "SELECT item_id FROM flow_stock WHERE " + col + "=? ORDER BY item_id FOR UPDATE",
                    Long.class,
                    n(l, "container_id")
                );
                check(!items.isEmpty(), "包装为空或已经拆分");
                for (long id : items) check(ids.add(id), "扫描范围重叠，请勿同时扫描包装和所含商品");
            }
        }
        return new ArrayList<>(ids);
    }

    static final String STOCK = """
        SELECT s.*,i.product_id,i.batch_id,i.serial,i.status item_status
        FROM flow_stock s JOIN item i ON i.id=s.item_id WHERE s.item_id=?
        """;

    Map<String, Object> locked(long id) {
        var row = store.one(STOCK + " FOR UPDATE", id);
        check("ACTIVE".equals(row.get("item_status")), "单品已作废");
        return row;
    }

    boolean recalled(long batch) {
        // Serialize circulation with the manufacturer initiating a recall for this batch.
        store.one("SELECT id FROM production_batch WHERE id=? FOR SHARE", batch);
        return exists("SELECT 1 FROM flow_recall WHERE batch_id=? AND active=1", batch);
    }

    void checkStock(Account a, Map<String, Object> row, String op) {
        if (n(row, "holder_id") != a.tenantId) deny();
        if (!gate.allowed(a, op, n(row, "maker_id"), n(row, "warehouse_id"), scopeShop(row, "shop_id"))) deny();
    }

    void available(Account a, Map<String, Object> row) {
        checkStock(a, row, WRITE);
        check("AVAILABLE".equals(row.get("state")), "仅可操作在库且可售的商品");
        check(!recalled(n(row, "batch_id")), "召回批次已隔离，不能继续流通");
    }

    void event(Account a, long item, String name, Long shipment, String note) {
        db.update(
            """
            INSERT INTO flow_event(item_id,tenant_id,actor_id,event_name,shipment_id,warehouse_id,carton_id,pallet_id,note)
            SELECT item_id,?,?,?, ?,warehouse_id,carton_id,pallet_id,? FROM flow_stock WHERE item_id=?
            """,
            a.tenantId,
            a.id,
            name,
            shipment,
            clean(note),
            item
        );
    }

    boolean visible(Account a, Map<String, Object> row, String perm) {
        long maker = n(row, "maker_id"),
            source = n(row, "sender_id"),
            dest = n(row, "receiver_id");
        return (
            (source == a.tenantId &&
                gate.allowed(a, perm, maker, n(row, "warehouse_id"), scopeShop(row, "from_shop"))) ||
            (dest == a.tenantId && gate.allowed(a, perm, maker, n(row, "destination_id"), scopeShop(row, "to_shop")))
        );
    }

    static final String MANIFEST = """
        FROM flow_line l JOIN flow_shipment s ON s.id=l.shipment_id
        JOIN flow_warehouse f ON f.id=s.warehouse_id JOIN flow_warehouse d ON d.id=s.destination_id
        JOIN item i ON i.id=l.item_id JOIN product p ON p.id=i.product_id
        JOIN tenant m ON m.id=l.maker_id JOIN tenant src ON src.id=s.sender_id JOIN tenant dst ON dst.id=s.receiver_id
        """;
    static final String SCOPE = """
        s.sender_id,s.receiver_id,s.warehouse_id,s.destination_id,f.shop_id from_shop,d.shop_id to_shop,
        """;
}

package com.icode;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.*;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v2/flow")
class Flow extends FlowBase {

    Flow(Store store, Gate gate) {
        super(store, gate);
    }

    @GetMapping("/context")
    public Map<String, Object> context() {
        Account a = actor(READ);
        long t = a.tenantId;
        var result = new LinkedHashMap<String, Object>();
        result.put("tenant", store.one("SELECT id,kind,name,code FROM tenant WHERE id=?", t));
        var partners = db.queryForList(
            """
            SELECT f.*,u.name upstream,d.name downstream,d.kind FROM flow_partner f
            JOIN tenant u ON u.id=f.maker_id JOIN tenant d ON d.id=f.dealer_id
            WHERE f.maker_id=? OR f.dealer_id=? ORDER BY f.id DESC
            """,
            t,
            t
        );
        // A dealer's downstream destinations belong to the dealer. The manufacturer scope
        // still applies to each stock item, shipment line and receipt.
        boolean distributor = "DEALER".equals(((Map<?, ?>) result.get("tenant")).get("kind"));
        partners.removeIf(
            p ->
                !(distributor && n(p, "maker_id") == t && "ACTIVE".equals(p.get("state"))) &&
                !gate.allowed(a, READ, n(p, "maker_id"), 0, 0)
        );
        result.put("partners", partners);
        var shops = db.queryForList("SELECT * FROM flow_shop WHERE tenant_id=? ORDER BY id", t);
        shops.removeIf(s -> !gate.allowed(a, READ, 0, 0, n(s, "id")));
        for (var shop : shops) if (!gate.allowed(a, "contact.read", 0, 0, n(shop, "id"))) shop.remove("contact");
        result.put("shops", shops);
        var sites = db.queryForList(
            """
            SELECT w.*,u.name tenant_name,h.name shop_name,h.contact FROM flow_warehouse w
            JOIN tenant u ON u.id=w.tenant_id LEFT JOIN flow_shop h ON h.id=w.shop_id
            WHERE u.active=1 AND w.active=1 AND (w.tenant_id=? OR EXISTS(
               SELECT 1 FROM flow_partner p WHERE p.state IN ('ACTIVE','ENDED')
               AND ((p.maker_id=? AND p.dealer_id=w.tenant_id) OR (p.dealer_id=? AND p.maker_id=w.tenant_id))
            )) ORDER BY w.id
            """,
            t,
            t,
            t
        );
        sites.removeIf(w ->
            n(w, "tenant_id") == t
                ? !gate.allowed(a, READ, 0, n(w, "id"), scopeShop(w, "shop_id"))
                : partners
                      .stream()
                      .noneMatch(p -> n(p, "maker_id") == n(w, "tenant_id") || n(p, "dealer_id") == n(w, "tenant_id"))
        );
        Map<Long, Long> available = new HashMap<>();
        for (var entry : db.queryForList(
            """
            SELECT s.warehouse_id,s.maker_id,s.shop_id,COUNT(*) qty
            FROM flow_stock s JOIN item i ON i.id=s.item_id
            WHERE s.holder_id=? AND s.state='AVAILABLE'
            AND NOT EXISTS(SELECT 1 FROM flow_recall r WHERE r.batch_id=i.batch_id AND r.active=1)
            GROUP BY s.warehouse_id,s.maker_id,s.shop_id
            """,
            t
        )) {
            long site = n(entry, "warehouse_id");
            if (gate.allowed(a, READ, n(entry, "maker_id"), site, scopeShop(entry, "shop_id"))) available.merge(
                site,
                n(entry, "qty"),
                Long::sum
            );
        }
        for (var w : sites) {
            long target = n(w, "tenant_id");
            if (target == t) {
                w.put("available", available.getOrDefault(n(w, "id"), 0L));
                if (!gate.allowed(a, "contact.read", 0, n(w, "id"), scopeShop(w, "shop_id"))) w.remove("contact");
                continue;
            }
            var link = partners
                .stream()
                .filter(p -> n(p, "dealer_id") == target && n(p, "maker_id") == t)
                .findFirst();
            if (
                link.isEmpty() ||
                !flag(link.get(), "share_contact") ||
                !gate.allowed(a, "contact.read", t, 0, n(w, "shop_id"))
            ) w.remove("contact");
            if (link.isEmpty() || !flag(link.get(), "share_name")) {
                w.remove("shop_name");
                w.put("name", "收货点 #" + w.get("id"));
            }
        }
        result.put("warehouses", sites);
        result.put("products", db.queryForList("SELECT id,name FROM product WHERE tenant_id=? ORDER BY id DESC", t));
        result.put(
            "batches",
            db.queryForList(
                """
                SELECT b.id,b.batch_no,p.name,b.product_id FROM production_batch b JOIN product p ON p.id=b.product_id
                WHERE b.tenant_id=? ORDER BY b.id DESC LIMIT 500
                """,
                t
            )
        );
        return result;
    }

    record Partner(@NotBlank @Size(max = 32) String code, @NotBlank @Size(max = 80) String region) {}

    @PostMapping("/partners")
    @Transactional
    public Map<String, Long> invite(@Valid @RequestBody Partner input) {
        Account a = actor(APPROVE);
        long t = a.tenantId;
        allow(APPROVE, t, 0, 0);
        var peer = store.one("SELECT id,kind FROM tenant WHERE code=? AND active=1", input.code.strip());
        check(!"STORE".equals(store.one("SELECT kind FROM tenant WHERE id=?", t).get("kind")), "门店不能邀请下级渠道");
        check(n(peer, "id") != t && !"MAKER".equals(peer.get("kind")), "请选择其他经销商或门店");
        long down = n(peer, "id");
        var existing = db.queryForList(
            "SELECT * FROM flow_partner WHERE maker_id=? AND dealer_id=? FOR UPDATE",
            t,
            down
        );
        if (!existing.isEmpty()) {
            var p = existing.getFirst();
            check("ENDED".equals(p.get("state")) || "DECLINED".equals(p.get("state")), "已存在合作关系或邀请");
            db.update(
                "UPDATE flow_partner SET state='INVITED',region=?,share_name=0,share_contact=0 WHERE id=?",
                input.region.strip(),
                p.get("id")
            );
            return Map.of("id", n(p, "id"));
        }
        return Map.of(
            "id",
            store.insert(
                "INSERT INTO flow_partner(maker_id,dealer_id,region) VALUES(?,?,?)",
                t,
                down,
                input.region.strip()
            )
        );
    }

    record Change(
        @Pattern(regexp = "ACCEPT|DECLINE|SHARE|END") @NotBlank String action,
        boolean shareName,
        boolean shareContact
    ) {}

    @PostMapping("/partners/{id}")
    @Transactional
    public void change(@PathVariable long id, @Valid @RequestBody Change in) {
        Account a = actor(APPROVE);
        var p = store.one(
            "SELECT * FROM flow_partner WHERE id=? AND (maker_id=? OR dealer_id=?) FOR UPDATE",
            id,
            a.tenantId,
            a.tenantId
        );
        allow(APPROVE, n(p, "maker_id"), 0, 0);
        String action = in.action;
        if (!action.equals("END") && a.tenantId != n(p, "dealer_id")) deny();
        if (action.equals("ACCEPT") || action.equals("DECLINE")) {
            check("INVITED".equals(p.get("state")), "邀请已处理");
            db.update(
                "UPDATE flow_partner SET state=?,ended_at=NULL WHERE id=?",
                action.equals("ACCEPT") ? "ACTIVE" : "DECLINED",
                id
            );
        } else {
            check("ACTIVE".equals(p.get("state")), "合作未生效");
            if (action.equals("END")) db.update(
                "UPDATE flow_partner SET state='ENDED',ended_at=NOW(),share_name=0,share_contact=0 WHERE id=?",
                id
            );
            else db.update(
                "UPDATE flow_partner SET share_name=?,share_contact=? WHERE id=?",
                in.shareName,
                in.shareContact,
                id
            );
            gate.audit(a, a.tenantId, "flow.partner", "合作 #" + id, action);
        }
    }

    record Site(
        @NotBlank @Size(max = 90) String name,
        @NotBlank @Size(max = 80) String region,
        @Size(max = 100) String contact,
        long shopId,
        boolean shop
    ) {}

    @PostMapping("/sites")
    @Transactional
    public Map<String, Long> create(@Valid @RequestBody Site s) {
        Account a = actor(APPROVE);
        allow(APPROVE, 0, 0, s.shopId);
        if (s.shop) return Map.of(
            "id",
            store.insert(
                "INSERT INTO flow_shop(tenant_id,name,region,contact) VALUES(?,?,?,?)",
                a.tenantId,
                s.name.strip(),
                s.region.strip(),
                clean(s.contact)
            )
        );
        if (s.shopId > 0) store.one(
            "SELECT id FROM flow_shop WHERE id=? AND tenant_id=? AND active=1",
            s.shopId,
            a.tenantId
        );
        return Map.of(
            "id",
            store.insert(
                "INSERT INTO flow_warehouse(tenant_id,name,region,shop_id) VALUES(?,?,?,?)",
                a.tenantId,
                s.name.strip(),
                s.region.strip(),
                s.shopId > 0 ? s.shopId : null
            )
        );
    }

    @GetMapping("/stock")
    public List<Map<String, Object>> stock(
        @RequestParam(defaultValue = "") String q,
        @RequestParam(defaultValue = "0") long warehouse,
        @RequestParam(defaultValue = "") String state,
        @RequestParam(defaultValue = "0") long after,
        @RequestParam(defaultValue = "false") boolean recent
    ) {
        Account a = actor(READ);
        String query = "%" + code(q) + "%";
        var rows = new ArrayList<Map<String, Object>>();
        long cursor = recent ? Long.MAX_VALUE : after;
        // A restricted role may only see a few items in each raw page. Advance over
        // invisible items until the visible page is full or the warehouse is exhausted.
        while (rows.size() < 500) {
            var page = db.queryForList(
                """
                SELECT s.*,i.serial,p.name,b.batch_no,t.name manufacturer,w.name location,u.token,c.token carton,j.token pallet,
                  EXISTS(SELECT 1 FROM flow_recall r WHERE r.batch_id=b.id AND r.active=1) recalled
                FROM flow_stock s JOIN item i ON i.id=s.item_id JOIN product p ON p.id=i.product_id
                JOIN production_batch b ON b.id=i.batch_id JOIN tenant t ON t.id=s.maker_id JOIN flow_warehouse w ON w.id=s.warehouse_id
                JOIN print_label u ON u.item_id=i.id AND u.status='ACTIVE'
                LEFT JOIN print_label c ON c.container_id=s.carton_id AND c.status='ACTIVE'
                LEFT JOIN print_label j ON j.container_id=s.pallet_id AND j.status='ACTIVE'
                WHERE s.holder_id=? AND s.item_id%s? AND (?=0 OR s.warehouse_id=?) AND (?='' OR s.state=?)
                  AND (?='%%%%' OR i.serial LIKE ? OR p.name LIKE ? OR b.batch_no LIKE ? OR u.token LIKE ? OR c.token LIKE ? OR j.token LIKE ?)
                ORDER BY s.item_id %s LIMIT 500
                """.formatted(recent ? "<" : ">", recent ? "DESC" : "ASC"),
                a.tenantId,
                cursor,
                warehouse,
                warehouse,
                state,
                state,
                query,
                query,
                query,
                query,
                query,
                query,
                query
            );
            for (var row : page) {
                cursor = n(row, "item_id");
                if (
                    !gate.allowed(a, READ, n(row, "maker_id"), n(row, "warehouse_id"), scopeShop(row, "shop_id"))
                ) continue;
                rows.add(row);
                if (rows.size() == 500) break;
            }
            if (page.size() < 500) break;
        }
        if (recent) Collections.reverse(rows);
        for (var row : rows)
            row.put(
                "writable",
                gate.allowed(a, WRITE, n(row, "maker_id"), n(row, "warehouse_id"), scopeShop(row, "shop_id"))
            );
        return rows;
    }

    @GetMapping("/labels")
    public List<Map<String, Object>> labels(@RequestParam(defaultValue = "") String q) {
        Account a = actor(READ);
        String query = "%" + code(q) + "%";
        return db.queryForList(
            """
            SELECT l.kind,l.token,i.serial,p.name,b.batch_no FROM print_label l LEFT JOIN item i ON i.id=l.item_id
            LEFT JOIN production_batch b ON b.id=i.batch_id LEFT JOIN product p ON p.id=i.product_id
            WHERE l.tenant_id=? AND l.status='ACTIVE' AND
            (l.kind<>'UNIT' OR NOT EXISTS(SELECT 1 FROM flow_stock s WHERE s.item_id=i.id))
            AND (l.kind<>'CARTON' OR NOT EXISTS(SELECT 1 FROM flow_stock s WHERE s.carton_id=l.container_id))
            AND (l.kind<>'PALLET' OR NOT EXISTS(SELECT 1 FROM flow_stock s WHERE s.pallet_id=l.container_id))
            AND (?='%%' OR l.token LIKE ? OR i.serial LIKE ? OR p.name LIKE ? OR b.batch_no LIKE ?)
            ORDER BY l.kind,l.id DESC LIMIT 200
            """,
            a.tenantId,
            query,
            query,
            query,
            query,
            query
        );
    }

    record Scan(
        @NotBlank @Size(max = 60000) String codes,
        long warehouseId,
        @Size(max = 256) String parent,
        @Size(max = 180) String note
    ) {}

    @PostMapping("/inbound")
    @Transactional
    public Map<String, Integer> inbound(@Valid @RequestBody Scan s) {
        Account a = actor(WRITE);
        var w = site(s.warehouseId);
        ownSite(a, w, a.tenantId, WRITE);
        var ids = resolve(s.codes);
        for (long id : ids) {
            var i = store.one(
                "SELECT * FROM item WHERE id=? AND status='ACTIVE' AND tenant_id=? FOR UPDATE",
                id,
                a.tenantId
            );
            check(!recalled(n(i, "batch_id")), "召回批次不可入库");
            check(!exists("SELECT 1 FROM flow_stock WHERE item_id=?", id), "单品已有入库记录");
            db.update(
                "INSERT INTO flow_stock(item_id,maker_id,holder_id,warehouse_id,shop_id) VALUES(?,?,?,?,?)",
                id,
                a.tenantId,
                a.tenantId,
                s.warehouseId,
                w.get("shop_id")
            );
            event(a, id, "生产入库", null, s.note);
        }
        return Map.of("count", ids.size());
    }

    @PostMapping("/pack")
    @Transactional
    public Map<String, Integer> pack(@Valid @RequestBody Scan s) {
        Account a = actor(WRITE);
        var parent = label(s.parent, true);
        if (n(parent, "tenant_id") != a.tenantId) deny();
        boolean box = "CARTON".equals(parent.get("kind"));
        check(box || "PALLET".equals(parent.get("kind")), "请选择箱码或托盘码");
        String field = box ? "carton_id" : "pallet_id";
        long container = n(parent, "container_id");
        var members = db.queryForList(
            "SELECT * FROM flow_stock WHERE " + field + "=? ORDER BY item_id FOR UPDATE",
            container
        );
        for (var row : members) {
            checkStock(a, row, WRITE);
            check(
                n(row, "warehouse_id") == s.warehouseId && "AVAILABLE".equals(row.get("state")),
                "包装不在同一可用仓库"
            );
            if (box) check(row.get("pallet_id") == null, "请先拆托");
        }
        var ids = resolve(s.codes);
        long maker = members.isEmpty() ? 0 : n(members.getFirst(), "maker_id");
        var boxes = new HashSet<Long>();
        for (long item : ids) {
            var row = locked(item);
            available(a, row);
            check(n(row, "warehouse_id") == s.warehouseId, "商品不属于所选仓库");
            check(row.get("pallet_id") == null, "商品已在托盘中，请先拆托");
            if (box) {
                check(row.get("carton_id") == null, "商品已装箱，请先拆箱");
                check(maker == 0 || maker == n(row, "maker_id"), "不同厂家商品不能混箱");
                maker = n(row, "maker_id");
            } else {
                check(row.get("carton_id") != null, "请先分厂家装箱后再组托");
                boxes.add(n(row, "carton_id"));
            }
        }
        for (long carton : boxes)
            check(
                ids.containsAll(
                    db.queryForList("SELECT item_id FROM flow_stock WHERE carton_id=? FOR UPDATE", Long.class, carton)
                ),
                "组托必须包含整箱商品"
            );
        for (long id : ids) {
            db.update("UPDATE flow_stock SET " + field + "=? WHERE item_id=?", container, id);
            event(a, id, box ? "装箱" : "组托", null, s.note);
        }
        return Map.of("count", ids.size());
    }

    @PostMapping("/unpack")
    @Transactional
    public Map<String, Integer> unpack(@Valid @RequestBody Scan s) {
        Account a = actor(WRITE);
        var parent = label(s.parent, true);
        boolean box = "CARTON".equals(parent.get("kind"));
        check(box || "PALLET".equals(parent.get("kind")), "请先选择外包装");
        String field = box ? "carton_id" : "pallet_id";
        var ids = resolve(s.codes);
        var boxes = new HashSet<Long>();
        for (long id : ids) {
            var row = locked(id);
            checkStock(a, row, WRITE);
            check(
                n(row, field) == n(parent, "container_id") && n(row, "warehouse_id") == s.warehouseId,
                "商品与外包装或仓库不匹配"
            );
            check(Set.of("AVAILABLE", "CHECK").contains(row.get("state")), "商品当前状态不能拆包");
            if (box) check(row.get("pallet_id") == null, "请先拆托");
            else boxes.add(n(row, "carton_id"));
        }
        for (long carton : boxes)
            check(
                ids.containsAll(
                    db.queryForList("SELECT item_id FROM flow_stock WHERE carton_id=? FOR UPDATE", Long.class, carton)
                ),
                "拆托请扫描完整箱码"
            );
        for (long id : ids) {
            event(a, id, box ? "拆箱" : "拆托", null, s.note);
            db.update("UPDATE flow_stock SET " + field + "=NULL WHERE item_id=?", id);
        }
        return Map.of("count", ids.size());
    }

    @PostMapping("/sale")
    @Transactional
    public Map<String, Integer> sale(@Valid @RequestBody Scan s) {
        Account a = actor(WRITE);
        check(!clean(s.note).isBlank(), "请填写销售单号");
        var ids = resolve(s.codes);
        for (long item : ids) {
            var row = locked(item);
            available(a, row);
            check(n(row, "warehouse_id") == s.warehouseId && row.get("pallet_id") == null, "请选择所在仓库并先拆托");
            event(a, item, "门店售出", null, s.note);
            db.update("UPDATE flow_stock SET state='SOLD',carton_id=NULL,pallet_id=NULL WHERE item_id=?", item);
        }
        return Map.of("count", ids.size());
    }
}

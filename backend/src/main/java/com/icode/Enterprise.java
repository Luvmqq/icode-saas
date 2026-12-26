package com.icode;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api")
public class Enterprise {

    @org.springframework.beans.factory.annotation.Autowired
    Gate gate;

    private final Store store;
    private final Auth auth;
    private final Quotas quotas;
    private final JdbcTemplate db;
    private final PasswordEncoder encoder;

    Enterprise(Store store, Auth auth, Quotas quotas, PasswordEncoder encoder) {
        this.store = store;
        this.auth = auth;
        this.quotas = quotas;
        this.db = store.db;
        this.encoder = encoder;
    }

    private long locked(String... roles) {
        long tenant = auth.require(roles).tenantId;
        store.lockTenant(tenant);
        auth.require(roles); // Recheck after waiting for concurrent role or status changes.
        return tenant;
    }

    record Employee(
        @NotBlank @Pattern(regexp = "[a-zA-Z0-9_.-]{3,48}") String username,
        @NotBlank @Size(max = 60) String name,
        @NotBlank @Size(min = 8, max = 60) String password,
        @NotBlank @Pattern(regexp = "ADMIN|VIEWER|EDITOR") String role
    ) {}

    record Access(@NotBlank @Pattern(regexp = "ADMIN|VIEWER|EDITOR") String role, @NotNull Boolean active) {}

    record Item(@NotBlank @Size(max = 90) String name, @NotBlank @Size(max = 48) String sku) {}

    @GetMapping("/subscription")
    Map<String, Object> summary() {
        return quotas.summary(auth.require("ADMIN").tenantId);
    }

    @GetMapping("/members")
    List<Map<String, Object>> members() {
        return db.queryForList(
            "SELECT id,name,username,role,active FROM app_user WHERE tenant_id=? ORDER BY id",
            auth.require("ADMIN").tenantId
        );
    }

    @PostMapping("/members")
    @Transactional
    public Map<String, Long> addMember(@Valid @RequestBody Employee input) {
        long tenant = locked("ADMIN");
        quotas.check(tenant, Quotas.seat(input.role));
        long id = store.insert(
            "INSERT INTO app_user(tenant_id,username,name,role,password_hash) VALUES(?,?,?,?,?)",
            tenant,
            input.username,
            input.name.trim(),
            input.role,
            encoder.encode(input.password)
        );
        return Map.of("id", id);
    }

    @PatchMapping("/members/{id}")
    @Transactional
    public void updateMember(@PathVariable long id, @Valid @RequestBody Access input) {
        long tenant = locked("ADMIN");
        var old = store.one("SELECT role,active FROM app_user WHERE tenant_id=? AND id=?", tenant, id);
        String role = (String) old.get("role");
        boolean active = Boolean.TRUE.equals(old.get("active"));
        if (active && role.equals("ADMIN") && (!input.active || !input.role.equals("ADMIN"))) quotas.protectAdmin(
            tenant
        );
        if (input.active && (!active || !Quotas.seat(role).equals(Quotas.seat(input.role)))) quotas.check(
            tenant,
            Quotas.seat(input.role)
        );
        if (!input.role.equals(role)) db.update("DELETE FROM user_role WHERE user_id=?", id);
        db.update(
            "UPDATE app_user SET role=?,active=? WHERE id=? AND tenant_id=?",
            input.role,
            input.active,
            id,
            tenant
        );
    }

    private long reader() {
        Account actor = gate.require("product.read");
        if (!gate.allowed(actor, "product.read", actor.tenantId, 0, 0)) throw Gate.forbidden();
        return actor.tenantId;
    }

    private Map<String, Object> product(long tenant, long id) {
        return store.one("SELECT id,name,sku FROM product WHERE tenant_id=? AND id=?", tenant, id);
    }

    @GetMapping("/products")
    List<Map<String, Object>> products() {
        long tenant = reader();
        var rows = db.queryForList(
            """
            SELECT p.id,p.name,p.sku,p.created_at AS createdAt,COUNT(q.id) AS codes
            FROM product p LEFT JOIN qr_code q ON q.tenant_id=p.tenant_id AND q.product_id=p.id AND q.active=1
            WHERE p.tenant_id=? GROUP BY p.id ORDER BY p.id DESC
            """, tenant
        );
        if (gate.allowed("print.read", tenant, 0, 0)) {
            var units = new HashMap<Long, Long>();
            db.query(
                "SELECT product_id,COUNT(*) FROM item WHERE tenant_id=? AND status='ACTIVE' GROUP BY product_id",
                (org.springframework.jdbc.core.RowCallbackHandler) rs -> units.put(rs.getLong(1), rs.getLong(2)),
                tenant
            );
            for (var row : rows) row.put("units", units.getOrDefault(((Number) row.get("id")).longValue(), 0L));
        }
        return rows;
    }

    // One active public label per batch, without the redemption secret.
    @GetMapping("/products/{id}/batches")
    List<Map<String, Object>> batches(@PathVariable long id) {
        long tenant = reader();
        if (!gate.allowed("print.read", tenant, 0, 0)) throw Gate.forbidden();
        product(tenant, id);
        return db.queryForList(
            """
            SELECT b.batch_no AS batchNo, g.units, l.token
            FROM (
              SELECT batch_id, COUNT(*) AS units, MAX(id) AS sample
                FROM item WHERE tenant_id=? AND product_id=? AND status='ACTIVE'
                GROUP BY batch_id
            ) g
            JOIN production_batch b ON b.id=g.batch_id AND b.tenant_id=? AND b.product_id=?
            JOIN print_label l ON l.item_id=g.sample AND l.tenant_id=b.tenant_id AND l.kind='UNIT' AND l.status='ACTIVE'
            ORDER BY b.id DESC
            """,
            tenant, id, tenant, id
        );
    }

    @GetMapping("/products/{id}")
    Map<String, Object> detail(@PathVariable long id) {
        return product(reader(), id);
    }

    private Account productWriter() {
        long tenant = locked("ADMIN", "EDITOR", "VIEWER");
        Account actor = gate.require("product.write");
        if (!gate.allowed(actor, "product.write", tenant, 0, 0)) throw Gate.forbidden();
        store.one("SELECT id FROM tenant WHERE id=? AND kind='MAKER'", tenant);
        return actor;
    }

    private long insertProduct(Account actor, Item item) {
        return store.insert(
            "INSERT INTO product(tenant_id,name,sku) VALUES(?,?,?)",
            actor.tenantId, item.name.trim(), item.sku.trim()
        );
    }

    @PostMapping("/products")
    @Transactional
    public Map<String, Long> addProduct(@Valid @RequestBody Item item) {
        Account actor = productWriter();
        long id = insertProduct(actor, item);
        gate.audit(actor, actor.tenantId, "新建产品", item.sku.trim() + " · " + item.name.trim(), "成功");
        return Map.of("id", id);
    }

    record ImportProducts(@NotEmpty @Size(max = 500) List<@NotNull @Valid Item> rows) {}

    @PostMapping("/products/import")
    @Transactional
    public Map<String, Integer> importProducts(@Valid @RequestBody ImportProducts input) {
        Account actor = productWriter();
        int row = 1;
        for (Item item : input.rows) {
            row++;
            try {
                insertProduct(actor, item);
            } catch (org.springframework.dao.DuplicateKeyException ex) {
                throw Failure.conflict("第 " + row + " 行产品编号已存在，整批未导入");
            }
        }
        gate.audit(actor, actor.tenantId, "导入产品", "产品档案", input.rows.size() + " 条");
        return Map.of("imported", input.rows.size());
    }

    private boolean referenced(long tenant, long id) {
        return Boolean.TRUE.equals(db.queryForObject("""
            SELECT EXISTS(SELECT 1 FROM qr_code WHERE tenant_id=? AND product_id=?)
              OR EXISTS(SELECT 1 FROM production_batch WHERE tenant_id=? AND product_id=?)
              OR EXISTS(SELECT 1 FROM print_product WHERE tenant_id=? AND product_id=?)
              OR EXISTS(SELECT 1 FROM page_version WHERE tenant_id=? AND scope_type='PRODUCT' AND target=?)
              OR EXISTS(SELECT 1 FROM campaign WHERE tenant_id=? AND product_id=?)
              OR EXISTS(SELECT 1 FROM flow_policy WHERE maker_id=? AND product_id=?)
            """, Boolean.class, tenant,id,tenant,id,tenant,id,tenant,Long.toString(id),tenant,id,tenant,id));
    }

    @PutMapping("/products/{id}")
    @Transactional
    public void editProduct(@PathVariable long id, @Valid @RequestBody Item item) {
        Account actor = productWriter();
        long tenant = actor.tenantId;
        var old = product(tenant, id);
        if (!item.sku.trim().equals(old.get("sku")) && referenced(tenant,id))
            throw Failure.conflict("该产品已关联业务记录，只能修改名称");
        db.update("UPDATE product SET name=?,sku=? WHERE tenant_id=? AND id=?",
            item.name.trim(), item.sku.trim(), tenant, id);
        gate.audit(actor, tenant, "修改产品", old.get("sku") + " → " + item.sku.trim(), "成功");
    }

    @DeleteMapping("/products/{id}")
    @Transactional
    public void deleteProduct(@PathVariable long id) {
        Account actor = productWriter();
        if (!"ADMIN".equals(actor.role)) throw Gate.forbidden();
        long tenant = actor.tenantId;
        var old = product(tenant, id);
        if (referenced(tenant, id)) throw Failure.conflict("已关联二维码、生产或营销记录的产品不能删除");
        try {
            db.update("DELETE FROM product WHERE tenant_id=? AND id=?", tenant, id);
        } catch (org.springframework.dao.DataIntegrityViolationException e) {
            throw Failure.conflict("产品已有业务记录，不能删除");
        }
        gate.audit(actor, tenant, "删除产品", old.get("sku") + " · " + old.get("name"), "成功");
    }

    @GetMapping("/products/{id}/codes")
    List<Map<String, Object>> codes(@PathVariable long id) {
        long tenant = reader();
        product(tenant, id);
        return db.queryForList(
            "SELECT id,token,active,created_at AS createdAt FROM qr_code WHERE tenant_id=? AND product_id=? ORDER BY id DESC",
            tenant,
            id
        );
    }

    @PostMapping("/products/{id}/codes")
    @Transactional
    public Map<String, Object> issue(@PathVariable long id) {
        long tenant = productWriter().tenantId;
        product(tenant, id);
        quotas.check(tenant, Quotas.QR);
        String token =
            "PI-" + UUID.randomUUID().toString().replace("-", "").substring(0, 16).toUpperCase(Locale.ROOT);
        long code = store.insert("INSERT INTO qr_code(tenant_id,product_id,token) VALUES(?,?,?)", tenant, id, token);
        return Map.of("id", code, "token", token);
    }

    @PostMapping("/codes/{id}/void")
    @Transactional
    public void revoke(@PathVariable long id) {
        long tenant = locked("ADMIN");
        store.one("SELECT id FROM qr_code WHERE id=? AND tenant_id=?", id, tenant);
        db.update("UPDATE qr_code SET active=0 WHERE tenant_id=? AND id=? AND active=1", tenant, id);
    }
}

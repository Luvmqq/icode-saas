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
        return gate.require("product.read").tenantId;
    }

    private Map<String, Object> product(long tenant, long id) {
        return store.one("SELECT id,name,sku FROM product WHERE tenant_id=? AND id=?", tenant, id);
    }

    @GetMapping("/products")
    List<Map<String, Object>> products() {
        return db.queryForList(
            """
            SELECT p.id,p.name,p.sku,p.created_at AS createdAt,COUNT(q.id) AS codes
              FROM product p LEFT JOIN qr_code q ON q.tenant_id=p.tenant_id AND q.product_id=p.id AND q.active=1
              WHERE p.tenant_id=? GROUP BY p.id ORDER BY p.id DESC
            """,
            reader()
        );
    }

    @GetMapping("/products/{id}")
    Map<String, Object> detail(@PathVariable long id) {
        return product(reader(), id);
    }

    @PostMapping("/products")
    @Transactional
    public Map<String, Long> addProduct(@Valid @RequestBody Item item) {
        long tenant = locked("ADMIN", "EDITOR", "VIEWER");
        gate.require("product.write");
        return Map.of(
            "id",
            store.insert(
                "INSERT INTO product(tenant_id,name,sku) VALUES(?,?,?)",
                tenant,
                item.name.trim(),
                item.sku.trim()
            )
        );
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
        long tenant = locked("ADMIN", "EDITOR", "VIEWER");
        gate.require("product.write");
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

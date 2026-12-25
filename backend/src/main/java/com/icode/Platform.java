package com.icode;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/platform")
public class Platform {

    @org.springframework.beans.factory.annotation.Autowired
    Gate gate;

    private final Store store;
    private final Auth auth;
    private final Quotas quotas;
    private final JdbcTemplate db;
    private final PasswordEncoder encoder;

    Platform(Store store, Auth auth, Quotas quotas, PasswordEncoder encoder) {
        this.store = store;
        this.auth = auth;
        this.quotas = quotas;
        this.encoder = encoder;
        this.db = store.db;
    }

    record PlanInput(
        @NotBlank @Size(max = 60) String name,
        @NotNull Boolean active,
        @NotNull @Min(0) Integer qr,
        @NotNull @Min(1) Integer admins,
        @NotNull @Min(0) Integer employees
    ) {}

    record Company(
        @NotBlank @Size(max = 90) String name,
        @NotBlank @Pattern(regexp = "[a-zA-Z0-9_-]{2,32}") String code,
        @NotBlank @Size(max = 60) String contact,
        @Email @NotBlank @Size(max = 120) String email,
        @NotNull Boolean active,
        @Pattern(regexp = "MAKER|DEALER|STORE") String kind
    ) {
        Company(String n, String c, String contact, String email, Boolean active) {
            this(n, c, contact, email, active, "MAKER");
        }
    }

    record Onboard(
        @NotNull @Valid Company company,
        @NotNull Long planId,
        @NotBlank @Pattern(regexp = "[a-zA-Z0-9_.-]{3,48}") String username,
        @NotBlank @Size(min = 8, max = 60) String password
    ) {}

    record Switch(@NotNull Long planId) {}

    private static final String PLAN_SQL = """
        SELECT p.id,p.name,p.active,p.used,
               MAX(IF(resource='QR_CODE',cap,NULL)) AS qr,
               MAX(IF(resource='ADMIN_SEAT',cap,NULL)) AS admins,
               MAX(IF(resource='EMPLOYEE_SEAT',cap,NULL)) AS employees,
               (SELECT COUNT(*) FROM subscription s WHERE s.plan_id=p.id) AS subscribers
        FROM plan p JOIN plan_quota q ON p.id=q.plan_id
        """;

    @GetMapping("/plans")
    List<Map<String, Object>> plans() {
        gate.require("platform.plans");
        return db.queryForList(PLAN_SQL + " GROUP BY p.id ORDER BY p.id");
    }

    @GetMapping("/plans/{id}")
    Map<String, Object> plan(@PathVariable long id) {
        gate.require("platform.plans");
        return store.one(PLAN_SQL + " WHERE p.id=? GROUP BY p.id", id);
    }

    @PostMapping("/plans")
    @Transactional
    public Map<String, Long> createPlan(@Valid @RequestBody PlanInput p) {
        gate.require("platform.plans");
        return Map.of("id", addPlan(p));
    }

    long addPlan(PlanInput p) {
        long id = store.insert("INSERT INTO plan(name,active) VALUES(?,?)", p.name.trim(), p.active);
        setCaps(id, p);
        return id;
    }

    private void setCaps(long id, PlanInput p) {
        db.update("DELETE FROM plan_quota WHERE plan_id=?", id);
        db.update(
            "INSERT INTO plan_quota VALUES(?,?,?),(?,?,?),(?,?,?)",
            id,
            Quotas.QR,
            p.qr,
            id,
            Quotas.ADMIN,
            p.admins,
            id,
            Quotas.STAFF,
            p.employees
        );
    }

    @PutMapping("/plans/{id}")
    @Transactional
    public void editPlan(@PathVariable long id, @Valid @RequestBody PlanInput p) {
        gate.require("platform.plans");
        store.one("SELECT id FROM plan WHERE id=? FOR UPDATE", id);
        db.update("UPDATE plan SET name=?,active=? WHERE id=?", p.name.trim(), p.active, id);
        setCaps(id, p);
    }

    @DeleteMapping("/plans/{id}")
    @Transactional
    public Map<String, Boolean> retire(@PathVariable long id) {
        gate.require("platform.plans");
        boolean used = Boolean.TRUE.equals(store.one("SELECT used FROM plan WHERE id=? FOR UPDATE", id).get("used"));
        db.update(used ? "UPDATE plan SET active=0 WHERE id=?" : "DELETE FROM plan WHERE id=?", id);
        return Map.of("retired", used);
    }

    private static final String TENANTS = """
        SELECT t.id,t.name,t.active,t.code,t.kind,t.contact,t.email,s.plan_name AS planName,s.plan_id AS planId,
         EXISTS(SELECT 1 FROM admin_activation a WHERE a.tenant_id=t.id AND a.used_at IS NULL) AS pending_activation,
         (SELECT COUNT(*) FROM qr_code q WHERE q.tenant_id=t.id AND q.active=1) AS qrUsed,
         (SELECT cap FROM subscription_quota WHERE tenant_id=t.id AND resource='QR_CODE') AS qrCap
        FROM tenant t JOIN subscription s ON s.tenant_id=t.id
        """;

    @GetMapping("/tenants")
    List<Map<String, Object>> tenants() {
        gate.require("platform.tenants");
        return db.queryForList(TENANTS + " ORDER BY t.id DESC");
    }

    @GetMapping("/tenants/{id}")
    Map<String, Object> tenant(@PathVariable long id) {
        gate.require("platform.tenants");
        return store.one(TENANTS + " WHERE t.id=?", id);
    }

    @PostMapping("/tenants")
    @Transactional
    public Map<String, Long> onboard(@Valid @RequestBody Onboard in) {
        gate.require("platform.tenants");
        return Map.of("id", addTenant(in));
    }

    long provisionCompany(Company c, long planId) {
        long id = store.insert(
            "INSERT INTO tenant(name,code,contact,email,active,kind) VALUES(?,?,?,?,?,?)",
            c.name.trim(),
            c.code,
            c.contact,
            c.email,
            c.active,
            c.kind == null ? "MAKER" : c.kind
        );
        quotas.assign(id, planId);
        quotas.check(id, Quotas.ADMIN);
        return id;
    }

    long addTenant(Onboard in) {
        Company c = in.company;
        long id = provisionCompany(c, in.planId);
        db.update(
            "INSERT INTO app_user(tenant_id,username,name,role,password_hash) VALUES(?,?,?,'ADMIN',?)",
            id,
            in.username,
            c.contact,
            encoder.encode(in.password)
        );
        return id;
    }

    @PatchMapping("/tenants/{id}")
    @Transactional
    public void update(@PathVariable long id, @Valid @RequestBody Company c) {
        gate.require("platform.tenants");
        store.lockTenant(id);
        db.update(
            "UPDATE tenant SET name=?,code=?,contact=?,email=?,active=? WHERE id=?",
            c.name.trim(),
            c.code,
            c.contact,
            c.email,
            c.active,
            id
        );
    }

    @GetMapping("/tenants/{id}/subscription")
    Map<String, Object> subscription(@PathVariable long id) {
        gate.require("platform.tenants");
        return quotas.summary(id);
    }

    @PutMapping("/tenants/{id}/subscription")
    public void change(@PathVariable long id, @Valid @RequestBody Switch input) {
        gate.require("platform.tenants");
        quotas.assign(id, input.planId);
    }
}

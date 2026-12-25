package com.icode;

import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class Quotas {

    static final String QR = "QR_CODE",
        ADMIN = "ADMIN_SEAT",
        STAFF = "EMPLOYEE_SEAT";

    static String seat(String role) {
        return role.equals("ADMIN") ? ADMIN : STAFF;
    }

    @org.springframework.beans.factory.annotation.Autowired
    BillingLedger billing;

    private int extra(long tenant, String resource) {
        return billing == null ? 0 : billing.bonus(tenant, resource);
    }

    final Store store;
    final JdbcTemplate db;

    Quotas(Store store) {
        this.store = store;
        this.db = store.db;
    }

    @Transactional
    public void assign(long tenant, long plan) {
        store.lockTenant(tenant);
        var source = store.one("SELECT name,active FROM plan WHERE id=? FOR UPDATE", plan);
        if (!Boolean.TRUE.equals(source.get("active"))) throw Failure.conflict("该套餐已停售");
        db.update("UPDATE plan SET used=1 WHERE id=?", plan);
        db.update(
            """
            INSERT INTO subscription(tenant_id,plan_id,plan_name) VALUES(?,?,?)
            ON DUPLICATE KEY UPDATE plan_id=?,plan_name=?,started_at=CURRENT_TIMESTAMP
            """,
            tenant,
            plan,
            source.get("name"),
            plan,
            source.get("name")
        );
        db.update("DELETE FROM subscription_quota WHERE tenant_id=?", tenant);
        db.update(
            """
            INSERT INTO subscription_quota(tenant_id,resource,cap)
            SELECT ?,resource,cap FROM plan_quota WHERE plan_id=?
            """,
            tenant,
            plan
        );
    }

    private int count(long tenant, String resource) {
        String sql = switch (resource) {
            case QR -> "SELECT COUNT(*) FROM qr_code WHERE tenant_id=? AND active=1";
            case STAFF -> "SELECT COUNT(*) FROM app_user WHERE tenant_id=? AND active=1 AND role IN ('VIEWER','EDITOR')";
            case ADMIN -> "SELECT COUNT(*) FROM app_user WHERE tenant_id=? AND active=1 AND role='ADMIN'";
            default -> throw new IllegalStateException("Unknown quota resource");
        };
        return db.queryForObject(sql, Integer.class, tenant);
    }

    // Caller holds the tenant row lock through both validation and mutation.
    void check(long tenant, String resource) {
        int cap = db.queryForObject(
            "SELECT cap FROM subscription_quota WHERE tenant_id=? AND resource=?",
            Integer.class,
            tenant,
            resource
        );
        cap += extra(tenant, resource);
        int used = count(tenant, resource);
        if (used >= cap) throw new QuotaExceeded(resource, used, cap);
    }

    void protectAdmin(long tenant) {
        if (count(tenant, ADMIN) <= 1) throw Failure.conflict("请保留至少一名有效的企业管理员");
    }

    @Transactional
    public Map<String, Object> summary(long tenant) {
        store.one("SELECT id FROM tenant WHERE id=? FOR SHARE", tenant);
        var result = store.one(
            "SELECT plan_id AS planId,plan_name AS planName,started_at AS startedAt FROM subscription WHERE tenant_id=?",
            tenant
        );
        var rows = db.queryForList(
            "SELECT resource,cap FROM subscription_quota WHERE tenant_id=? ORDER BY resource DESC",
            tenant
        );
        for (var row : rows) {
            int used = count(tenant, (String) row.get("resource"));
            int cap = ((Number) row.get("cap")).intValue() + extra(tenant, (String) row.get("resource"));
            row.put("cap", cap);
            row.put("used", used);
            row.put("remaining", Math.max(0, cap - used));
            row.put("over", Math.max(0, used - cap));
        }
        result.put("quotas", rows);
        return result;
    }
}

class QuotaExceeded extends Failure {

    final String resource;
    final int used, cap;

    QuotaExceeded(String resource, int used, int cap) {
        super(
            409,
            (resource.equals(Quotas.QR) ? "二维码" : resource.equals(Quotas.ADMIN) ? "管理员席位" : "普通员工席位") +
                "额度不足（已用 " +
                used +
                "，上限 " +
                cap +
                "），请释放额度或升级套餐"
        );
        this.resource = resource;
        this.used = used;
        this.cap = cap;
    }
}

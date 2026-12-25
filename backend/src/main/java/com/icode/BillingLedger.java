package com.icode;

import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** Mutations are part of the caller's business transaction. Always lock tenant before work rows. */
@Service
public class BillingLedger {

    private final Store store;
    private final JdbcTemplate db;
    private static final String UNIT = "UNIT",
        LOGISTICS = "LOGISTICS";

    public BillingLedger(Store store) {
        this.store = store;
        this.db = store.db;
    }

    public int bonus(long tenant, String resource) {
        String field = switch (resource) {
            case "ADMIN_SEAT" -> "admins";
            case "EMPLOYEE_SEAT" -> "employees";
            default -> null;
        };
        if (field == null) return 0;
        long total = db.queryForObject(
            "SELECT COALESCE(SUM(" + field + "),0) FROM billing_grant WHERE tenant_id=? AND " + ACTIVE,
            Long.class,
            tenant
        );
        return (int) Math.min(1_000_000_000L, total);
    }

    private static final String ACTIVE =
        "revoked=0 AND starts_at<=UTC_TIMESTAMP() AND (ends_at IS NULL OR ends_at>UTC_TIMESTAMP())";

    public boolean feature(long tenant, String code) {
        if (code == null || !code.matches("[A-Z][A-Z0-9_]{0,29}")) return false;
        return db.queryForObject(
            "SELECT EXISTS(SELECT 1 FROM billing_grant WHERE tenant_id=? AND " +
                ACTIVE +
                " AND FIND_IN_SET(?,features)>0)",
            Boolean.class,
            tenant,
            code
        );
    }

    private boolean service(long tenant) {
        return db.queryForObject(
            "SELECT EXISTS(SELECT 1 FROM billing_grant WHERE tenant_id=? AND " +
                ACTIVE +
                " AND kind IN ('PERMANENT','SUBSCRIPTION'))",
            Boolean.class,
            tenant
        );
    }

    // Scheduled contract credits are posted lazily under the same lock used for holds.
    @Transactional(propagation = Propagation.MANDATORY)
    public void prepare(long tenant) {
        store.lockTenant(tenant);
        db.update(
            """
            INSERT IGNORE INTO billing_balance(tenant_id,resource) VALUES(?,'UNIT'),(?,'LOGISTICS')
            """,
            tenant,
            tenant
        );
        for (var row : db.queryForList(
            """
            SELECT id,units,logistics FROM billing_grant
            WHERE tenant_id=? AND revoked=0 AND credited=0 AND starts_at<=UTC_TIMESTAMP() ORDER BY id FOR UPDATE
            """,
            tenant
        )) {
            long id = number(row, "id");
            change(tenant, UNIT, "GRANT-" + id, "CREDIT", number(row, "units"), 0, 0);
            change(tenant, LOGISTICS, "GRANT-" + id, "CREDIT", number(row, "logistics"), 0, 0);
            db.update("UPDATE billing_grant SET credited=1 WHERE id=?", id);
        }
    }

    static long number(Map<String, Object> row, String key) {
        return ((Number) row.get(key)).longValue();
    }

    private void change(long tenant, String resource, String ref, String action, long credit, long held, long spent) {
        if (credit == 0 && held == 0 && spent == 0) return;
        int changed = db.update(
            """
            UPDATE billing_balance SET credited=credited+?, held=held+?, spent=spent+?
            WHERE tenant_id=? AND resource=? AND credited+?>=held+?+spent+? AND held+?>=0 AND spent+?>=0
            """,
            credit,
            held,
            spent,
            tenant,
            resource,
            credit,
            held,
            spent,
            held,
            spent
        );
        if (changed != 1) throw Failure.conflict("可用额度不足或工单已结算");
        db.update(
            """
            INSERT INTO billing_movement(tenant_id,resource,ref,action,credit_delta,held_delta,spent_delta,available)
            SELECT tenant_id,resource,?,?,?,?,?,credited-held-spent FROM billing_balance WHERE tenant_id=? AND resource=?
            """,
            ref,
            action,
            credit,
            held,
            spent,
            tenant,
            resource
        );
    }

    private List<Map<String, Object>> grants(long tenant, String resource) {
        // Credits stay permanent even when their source service expires.
        return db.queryForList(
            """
            SELECT g.id, g.requires_service,
              IF(?='UNIT',g.units,g.logistics) - COALESCE((
                SELECT SUM(a.held+a.spent) FROM billing_allocation a WHERE a.grant_id=g.id AND a.resource=?
              ),0) AS available
            FROM billing_grant g WHERE g.tenant_id=? AND g.credited=1 AND g.revoked=0
              AND (g.units>0 OR g.logistics>0)
            ORDER BY g.requires_service DESC,g.id
            """,
            resource,
            resource,
            tenant
        );
    }

    @Transactional
    public Map<String, Object> balances(long tenant) {
        prepare(tenant);
        boolean active = service(tenant);
        var result = new LinkedHashMap<String, Object>();
        for (var row : db.queryForList(
            "SELECT resource,credited,held,spent FROM billing_balance WHERE tenant_id=?",
            tenant
        )) {
            String r = row.get("resource").toString();
            long blocked = active
                ? 0
                : grants(tenant, r)
                      .stream()
                      .filter(g -> Boolean.TRUE.equals(g.get("requires_service")))
                      .mapToLong(g -> number(g, "available"))
                      .sum();
            row.put("blocked", blocked);
            row.put("available", number(row, "credited") - number(row, "held") - number(row, "spent") - blocked);
            result.put(r, row);
        }
        return result;
    }

    private boolean repeated(
        long tenant,
        String ref,
        String action,
        long units,
        long logistics,
        long usedUnits,
        long usedLogistics
    ) {
        var rows = db.queryForList(
            """
            SELECT resource,held_delta,spent_delta FROM billing_movement WHERE tenant_id=? AND ref=? AND action=?
            """,
            tenant,
            ref,
            action
        );
        if (rows.isEmpty()) return false;
        long u = 0,
            l = 0,
            su = 0,
            sl = 0;
        for (var row : rows) {
            if (UNIT.equals(row.get("resource"))) {
                u = number(row, "held_delta");
                su = number(row, "spent_delta");
            } else {
                l = number(row, "held_delta");
                sl = number(row, "spent_delta");
            }
        }
        if (u != units || l != logistics || su != usedUnits || sl != usedLogistics) throw Failure.conflict(
            "同一业务编号的额度数量不一致"
        );
        return true;
    }

    private void allocate(long tenant, String ref, String resource, int amount, boolean direct, boolean active) {
        if (amount == 0) return;
        long left = amount;
        for (var row : grants(tenant, resource)) {
            if (!active && Boolean.TRUE.equals(row.get("requires_service"))) continue;
            long chunk = Math.min(left, number(row, "available"));
            if (chunk <= 0) continue;
            db.update(
                """
                INSERT INTO billing_allocation(tenant_id,grant_id,resource,ref,held,spent) VALUES(?,?,?,?,?,?)
                """,
                tenant,
                row.get("id"),
                resource,
                ref,
                direct ? 0 : chunk,
                direct ? chunk : 0
            );
            left -= chunk;
            if (left == 0) break;
        }
        if (left > 0) throw Failure.conflict(
            (resource.equals(UNIT) ? "单品" : "物流码") + "可用额度不足，还差 " + left + "。请增购或检查服务有效期"
        );
        change(tenant, resource, ref, direct ? "DIRECT" : "HOLD", 0, direct ? 0 : amount, direct ? amount : 0);
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void hold(long tenant, long orderId, int units, int logistics) {
        if (orderId <= 0 || units < 0 || logistics < 0 || (long) units + logistics == 0) throw new Failure(
            400,
            "工单编号及申请数量无效"
        );
        prepare(tenant);
        String ref = "JOB-" + orderId;
        if (repeated(tenant, ref, "HOLD", units, logistics, 0, 0)) return;
        boolean active = service(tenant);
        allocate(tenant, ref, UNIT, units, false, active);
        allocate(tenant, ref, LOGISTICS, logistics, false, active);
    }

    private void settleOne(long tenant, String ref, String resource, long total, int delivered) {
        if (total == 0) return;
        long remaining = delivered;
        for (var row : db.queryForList(
            """
            SELECT grant_id,held FROM billing_allocation WHERE tenant_id=? AND resource=? AND ref=? ORDER BY grant_id
            """,
            tenant,
            resource,
            ref
        )) {
            long spent = Math.min(number(row, "held"), remaining);
            db.update(
                """
                UPDATE billing_allocation SET held=0,spent=? WHERE tenant_id=? AND resource=? AND ref=? AND grant_id=?
                """,
                spent,
                tenant,
                resource,
                ref,
                row.get("grant_id")
            );
            remaining -= spent;
        }
        if (remaining != 0) throw Failure.conflict("预占明细不匹配");
        change(tenant, resource, ref, "SETTLE", 0, -total, delivered);
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void settle(
        long tenant,
        long orderId,
        int deliveredUnits,
        int deliveredLogistics,
        int releasedUnits,
        int releasedLogistics
    ) {
        long units = (long) deliveredUnits + releasedUnits,
            logistics = (long) deliveredLogistics + releasedLogistics;
        if (
            orderId <= 0 ||
            deliveredUnits < 0 ||
            deliveredLogistics < 0 ||
            releasedUnits < 0 ||
            releasedLogistics < 0 ||
            units + logistics == 0
        ) throw new Failure(400, "结算数量无效");
        prepare(tenant);
        String ref = "JOB-" + orderId;
        if (!repeated(tenant, ref, "HOLD", units, logistics, 0, 0)) throw Failure.conflict("找不到工单预占记录");
        if (repeated(tenant, ref, "SETTLE", -units, -logistics, deliveredUnits, deliveredLogistics)) return;
        settleOne(tenant, ref, UNIT, units, deliveredUnits);
        settleOne(tenant, ref, LOGISTICS, logistics, deliveredLogistics);
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void consumeLogistics(long tenant, String ref, int number) {
        if (number < 1 || ref == null || ref.isBlank() || ref.length() > 120) throw new Failure(
            400,
            "物流业务编号或数量无效"
        );
        prepare(tenant);
        String id = "LOG-" + ref;
        if (!repeated(tenant, id, "DIRECT", 0, 0, 0, number)) allocate(
            tenant,
            id,
            LOGISTICS,
            number,
            true,
            service(tenant)
        );
    }

    // Full order refund only. Lock and reverse unused credits before sending money back.
    @Transactional(propagation = Propagation.MANDATORY)
    public void revoke(long tenant, long orderId) {
        prepare(tenant);
        for (var row : db.queryForList(
            """
            SELECT g.id,g.units,g.logistics,g.credited,
             EXISTS(SELECT 1 FROM billing_allocation a WHERE a.grant_id=g.id AND (a.held>0 OR a.spent>0)) AS inUse
            FROM billing_grant g JOIN billing_line l ON l.id=g.line_id
            WHERE g.tenant_id=? AND l.order_id=? AND g.revoked=0 FOR UPDATE
            """,
            tenant,
            orderId
        )) {
            long id = number(row, "id");
            if (number(row, "inUse") > 0) throw Failure.conflict("该订单内有已使用或预占的额度，无法整单退款");
            if (Boolean.TRUE.equals(row.get("credited"))) {
                change(tenant, UNIT, "GRANT-" + id, "REVERSE", -number(row, "units"), 0, 0);
                change(tenant, LOGISTICS, "GRANT-" + id, "REVERSE", -number(row, "logistics"), 0, 0);
            }
            db.update("UPDATE billing_grant SET revoked=1 WHERE id=?", id);
        }
    }
}

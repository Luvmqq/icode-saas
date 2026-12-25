package com.icode;

import java.util.*;
import org.springframework.context.annotation.Lazy;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.web.context.request.*;

@Service
class Gate {

    final Store store;
    final JdbcTemplate db;
    final Auth auth;
    final BillingLedger billing;
    static final List<String> ENT = List.of(
        "product.read",
        "product.write",
        "print.read",
        "print.write",
        "print.approve",
        "billing.read",
        "billing.write",
        "flow.read",
        "flow.write",
        "flow.approve",
        "contact.read",
        "marketing.read",
        "marketing.write",
        "redeem",
        "report.read",
        "report.export",
        "report.design",
        "org.manage",
        "ticket.manage"
    );
    static final List<String> PLATFORM = List.of(
        "platform.tenants",
        "platform.plans",
        "platform.sales",
        "platform.finance",
        "platform.support",
        "platform.manage",
        "platform.audit",
        "report.read",
        "report.export",
        "report.design"
    );
    static final Map<String, List<String>> DUTIES = Map.of(
        "OPERATOR",
        List.of("platform.tenants", "platform.plans", "report.read"),
        "SALES",
        List.of("platform.sales"),
        "FINANCE",
        List.of("platform.finance", "report.read", "report.export"),
        "SUPPORT",
        List.of("platform.support")
    );

    Gate(Store s, Auth a, @Lazy BillingLedger ledger) {
        store = s;
        db = s.db;
        auth = a;
        billing = ledger;
    }

    private record Grant(Set<String> actions, long maker, long warehouse, long shop) {}

    private record Context(long user, List<Grant> grants, Set<String> permissions) {}

    private Context context(Account a) {
        RequestAttributes ra = RequestContextHolder.getRequestAttributes();
        if (
            ra != null && ra.getAttribute("pi.gate", 0) instanceof Context cached && cached.user() == a.id
        ) return cached;
        List<Grant> gs = new ArrayList<>();
        if (a.tenantId == null) {
            gs.add(
                new Grant(
                    Set.copyOf(
                        Boolean.TRUE.equals(a.isOwner) ? PLATFORM : DUTIES.getOrDefault(a.platformDuty, List.of())
                    ),
                    0,
                    0,
                    0
                )
            );
        } else if ("ADMIN".equals(a.role)) gs.add(new Grant(Set.copyOf(ENT), 0, 0, 0));
        else {
            gs.addAll(
                db.query(
                    "SELECT r.* FROM app_role r JOIN user_role ur ON r.id=ur.role_id WHERE ur.user_id=? AND r.tenant_id=? AND (r.department='' OR r.department=?)",
                    (rs, n) ->
                        new Grant(
                            new HashSet<>(Arrays.asList(rs.getString("permissions").split(","))),
                            rs.getLong("maker_id"),
                            rs.getLong("warehouse_id"),
                            rs.getLong("shop_id")
                        ),
                    a.id,
                    a.tenantId,
                    a.department
                )
            );
            if (db.queryForObject("SELECT COUNT(*) FROM user_role WHERE user_id=?", Integer.class, a.id) == 0) gs.add(
                new Grant(
                    a.role.equals("EDITOR") ? Set.of("product.read", "product.write") : Set.of("product.read"),
                    0,
                    0,
                    0
                )
            );
        }
        var result = new TreeSet<String>();
        for (var g : gs) result.addAll(g.actions());
        if (a.tenantId != null) {
            if (!billing.feature(a.tenantId, "TRACE")) result.removeIf(x -> x.startsWith("flow."));
            if (!billing.feature(a.tenantId, "MARKETING")) result.removeIf(x -> x.startsWith("marketing."));
            if (!billing.feature(a.tenantId, "REPORTS")) result.removeIf(x -> x.startsWith("report."));
        }
        var c = new Context(a.id, gs, result);
        if (ra != null) ra.setAttribute("pi.gate", c, 0);
        return c;
    }

    Set<String> permissions(Account a) {
        return context(a).permissions();
    }

    Account require(String permission) {
        Account a = auth.require();
        if (!permissions(a).contains(permission)) throw forbidden();
        return a;
    }

    boolean allowed(String permission, long manufacturer, long warehouse, long shop) {
        return allowed(auth.require(), permission, manufacturer, warehouse, shop);
    }

    boolean allowed(Account a, String permission, long manufacturer, long warehouse, long shop) {
        var c = context(a);
        if (!c.permissions().contains(permission)) return false;
        return c
            .grants()
            .stream()
            .anyMatch(
                g ->
                    g.actions().contains(permission) &&
                    (manufacturer == 0 || g.maker() == 0 || manufacturer == g.maker()) &&
                    (warehouse == 0 || g.warehouse() == 0 || warehouse == g.warehouse()) &&
                    (shop == 0 || g.shop() == 0 || shop == g.shop())
            );
    }

    static Failure forbidden() {
        return new Failure(403, "当前账号未获授权或套餐未开通此功能");
    }

    void audit(Account a, Long tenant, String action, String subject, String result) {
        db.update(
            "INSERT INTO audit_event(tenant_id,actor,action,subject,result) VALUES(?,?,?,?,?)",
            tenant,
            a.username,
            action,
            subject,
            result
        );
    }

    Map<String, Object> profile(Account a) {
        var m = new LinkedHashMap<String, Object>();
        m.put("id", a.id);
        m.put("name", a.name);
        m.put("role", a.role);
        m.put("username", a.username);
        m.put("department", a.department);
        m.put("job", a.jobTitle);
        m.put("tenantId", a.tenantId);
        m.put("owner", a.isOwner);
        m.put("duty", a.platformDuty);
        if (a.tenantId == null) {
            m.put("tenant", "PI 运营平台");
            m.put("kind", "PLATFORM");
        } else m.putAll(store.one("SELECT name AS tenant,kind FROM tenant WHERE id=?", a.tenantId));
        m.put("permissions", permissions(a));
        var menus = new LinkedHashMap<String, Object>();
        for (var row : db.queryForList("SELECT code,name,hidden FROM portal_menu"))
            menus.put(row.get("code").toString(), row);
        m.put("menus", menus);
        return m;
    }
}

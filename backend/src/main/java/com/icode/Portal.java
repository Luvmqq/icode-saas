package com.icode;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v2/portal")
public class Portal {

    final Gate gate;
    final Store store;
    final JdbcTemplate db;
    final PasswordEncoder password;
    final Quotas quotas;

    Portal(Gate gate, PasswordEncoder password, Quotas quotas) {
        this.gate = gate;
        store = gate.store;
        db = gate.db;
        this.password = password;
        this.quotas = quotas;
    }

    @GetMapping("/home")
    Map<String, Object> home() {
        var a = gate.auth.require();
        var permissions = gate.permissions(a);
        var t = a.tenantId;
        var stats = new ArrayList<Map<String, Object>>();
        var todos = new ArrayList<Map<String, Object>>();
        class Summary {

            void add(String title, String page, String sql, Object... args) {
                var n = db.queryForObject(sql, Long.class, args);
                stats.add(Map.of("title", title, "page", page, "value", n));
            }

            void task(String title, String page, String sql, Object... args) {
                long n = db.queryForObject(sql, Long.class, args);
                if (n < 1) return;
                String filter = switch (title) {
                    case "订单待付款" -> "PENDING";
                    case "审核汇款凭证" -> "REVIEW";
                    case "核对异常收款" -> "extra";
                    case "审批退款" -> "reviewRefund";
                    case "办理退款" -> "processRefund";
                    case "开具发票" -> "invoice";
                    default -> "";
                };
                todos.add(Map.of("title", title, "page", page, "count", n, "filter", filter, "detail", n + " 项待处理"));
            }
        }
        var s = new Summary();
        if (t == null) {
            if (permissions.contains("platform.tenants")) {
                s.add("启用企业", "tenants", "SELECT COUNT(*) FROM tenant WHERE active");
                s.add("在售套餐", "plans", "SELECT COUNT(*) FROM plan WHERE active");
            }
            if (permissions.contains("platform.sales")) s.add(
                "销售订单",
                "billing-sales",
                "SELECT COUNT(*) FROM billing_order WHERE source='SALES'"
            );
            if (permissions.contains("platform.support")) {
                s.add(
                    "有效支持授权",
                    "support",
                    "SELECT COUNT(*) FROM support_ticket t JOIN tenant o ON o.id=t.tenant_id WHERE t.staff_id=? AND o.active AND NOT t.revoked AND t.expires_at>NOW()",
                    a.id
                );
                s.task(
                    "查阅企业工单",
                    "support",
                    "SELECT COUNT(*) FROM support_ticket t JOIN tenant o ON o.id=t.tenant_id WHERE t.staff_id=? AND o.active AND NOT t.revoked AND t.expires_at>NOW()",
                    a.id
                );
            }
            if (permissions.contains("platform.support")) {
                s.task("执行已批准的配置变更", "support", """
                    SELECT COUNT(*) FROM support_change c JOIN support_ticket t ON t.id=c.ticket_id
                    JOIN tenant o ON o.id=t.tenant_id
                    WHERE c.state='APPROVED' AND t.staff_id=? AND o.active AND NOT t.revoked AND t.expires_at>NOW()
                    """, a.id);
            }
            if (permissions.contains("platform.finance")) {
                s.add("待处理退款", "billing-finance", "SELECT COUNT(*) FROM billing_refund WHERE status IN ('REVIEW','PROCESSING')");
                s.task("审核汇款凭证", "billing-finance", "SELECT COUNT(*) FROM billing_order WHERE status='REVIEW'");
                s.task("核对异常收款", "billing-finance", "SELECT COUNT(*) FROM billing_receipt WHERE status='EXCESS'");
                s.task("审批退款", "billing-finance", "SELECT COUNT(*) FROM billing_refund WHERE status='REVIEW'");
                s.task("办理退款", "billing-finance", "SELECT COUNT(*) FROM billing_refund WHERE status='PROCESSING'");
                s.task("开具发票", "billing-finance", """
                    SELECT COUNT(*) FROM billing_invoice i WHERE i.status='REQUESTED'
                      AND NOT EXISTS(SELECT 1 FROM billing_refund f WHERE f.order_id=i.order_id AND f.status IN ('REVIEW','PROCESSING'))
                    """);
            }
        } else {
            if (permissions.contains("ticket.manage")) {
                s.task("审批支持配置变更", "support", """
                    SELECT COUNT(*) FROM support_change c JOIN support_ticket s ON s.id=c.ticket_id
                    WHERE c.state='PENDING' AND s.tenant_id=? AND NOT s.revoked AND s.expires_at>NOW()
                    """, t);
            }
            if (permissions.contains("billing.read")) {
                s.task("订单待付款", "billing-orders", "SELECT COUNT(*) FROM billing_order WHERE tenant_id=? AND status='PENDING'", t);
                var balances = gate.billing.balances(t);
                for (String resource : List.of("UNIT", "LOGISTICS")) {
                    if (balances.get(resource) instanceof Map<?, ?> balance) stats.add(
                        Map.of(
                            "title",
                            resource.equals("UNIT") ? "可用单品码" : "可用物流码",
                            "page",
                            "billing-assets",
                            "value",
                            balance.get("available")
                        )
                    );
                }
            }
            if (permissions.contains("print.read")) {
                s.add(
                    "已交付标签",
                    "print-jobs",
                    "SELECT COALESCE(SUM(delivered),0) FROM print_order WHERE tenant_id=?",
                    t
                );
                s.task(
                    "工单待交付",
                    "print-jobs",
                    "SELECT COUNT(*) FROM print_order WHERE tenant_id=? AND status='READY'",
                    t
                );
                s.task(
                    "制码任务失败",
                    "print-jobs",
                    "SELECT COUNT(*) FROM print_order WHERE tenant_id=? AND status='FAILED'",
                    t
                );
            }
            if (permissions.contains("print.approve")) s.task(
                "审核补换标",
                "print-replace",
                "SELECT COUNT(*) FROM print_change WHERE tenant_id=? AND status='WAITING'",
                t
            );
            if (permissions.contains("ticket.manage")) s.task(
                "审核配置变更",
                "support",
                "SELECT COUNT(*) FROM support_change c JOIN support_ticket s ON c.ticket_id=s.id WHERE s.tenant_id=? AND NOT s.revoked AND s.expires_at>NOW() AND c.state='PENDING'",
                t
            );
            if (permissions.contains("marketing.read")) s.add(
                "已发优惠券",
                "promotion",
                "SELECT COUNT(*) FROM coupon WHERE tenant_id=?",
                t
            );
            if ("ADMIN".equals(a.role) && permissions.contains("flow.read")) {
                s.add(
                    "在库可售",
                    "stock",
                    "SELECT COUNT(*) FROM flow_stock f WHERE f.holder_id=? AND f.state='AVAILABLE' AND NOT EXISTS(SELECT 1 FROM item i JOIN flow_recall r ON i.batch_id=r.batch_id AND r.active WHERE i.id=f.item_id)",
                    t
                );
                s.task(
                    "到货待签收",
                    "receiving",
                    "SELECT COUNT(*) FROM flow_shipment WHERE receiver_id=? AND state='TRANSIT'",
                    t
                );
                s.task(
                    "盘点差异复核",
                    "stocktake",
                    "SELECT COUNT(*) FROM flow_count WHERE tenant_id=? AND state='REVIEW'",
                    t
                );
                s.task(
                    "差异处理",
                    "returns",
                    "SELECT COUNT(*) FROM flow_shipment WHERE (receiver_id=? OR sender_id=?) AND state='EXCEPTION'",
                    t,
                    t
                );
                s.task(
                    "召回商品处置",
                    "recall",
                    "SELECT COUNT(*) FROM flow_stock f JOIN item i ON i.id=f.item_id JOIN flow_recall r ON i.batch_id=r.batch_id AND r.active WHERE f.holder_id=?",
                    t
                );
            }
            if (
                "ADMIN".equals(a.role) &&
                permissions.contains("redeem") &&
                "STORE".equals(gate.profile(a).get("kind"))
            ) s.add(
                "今日核销",
                "redeem",
                "SELECT COUNT(*) FROM coupon WHERE store_id=? AND used_at>=DATE(UTC_TIMESTAMP()+INTERVAL 8 HOUR)-INTERVAL 8 HOUR",
                t
            );
        }
        return Map.of(
            "stats",
            stats,
            "todos",
            todos,
            "notice",
            db.queryForObject("SELECT notice FROM platform_settings WHERE id=1", String.class)
        );
    }

    @GetMapping("/org")
    Map<String, Object> org() {
        var a = gate.require("org.manage");
        return Map.of(
            "members",
            db.queryForList(
                """
                SELECT u.id,u.name,u.role,u.username,u.active,u.department,u.job_title AS job,
                (SELECT GROUP_CONCAT(role_id) FROM user_role WHERE user_id=u.id) AS memberships
                FROM app_user u WHERE u.tenant_id=? ORDER BY id""",
                a.tenantId
            ),
            "roles",
            db.queryForList(
                "SELECT id,name,permissions,department,maker_id AS maker,warehouse_id AS warehouse,shop_id AS shop FROM app_role WHERE tenant_id=?",
                a.tenantId
            ),
            "units",
            db.queryForList(
                "SELECT id,kind,name,parent_id AS parent FROM org_unit WHERE tenant_id=? ORDER BY id",
                a.tenantId
            ),
            "actions",
            Gate.ENT.stream()
                .filter(x -> !x.equals("org.manage"))
                .toList(),
            "makers",
            db.queryForList(
                "SELECT id,name FROM tenant WHERE id=? OR id IN (SELECT maker_id FROM flow_partner WHERE dealer_id=? AND state='ACTIVE')",
                a.tenantId,
                a.tenantId
            ),
            "warehouses",
            db.queryForList("SELECT id,name FROM flow_warehouse WHERE tenant_id=?", a.tenantId),
            "shops",
            db.queryForList("SELECT id,name FROM flow_shop WHERE tenant_id=?", a.tenantId)
        );
    }

    record Unit(
        @NotBlank @Size(max = 60) String name,
        @NotNull @Pattern(regexp = "DEPT|JOB") String kind,
        Long parent
    ) {}

    @PostMapping("/units")
    @Transactional
    public void unit(@Valid @RequestBody Unit u) {
        var a = gate.require("org.manage");
        if (u.parent != null) store.one(
            "SELECT id FROM org_unit WHERE id=? AND tenant_id=? AND kind='DEPT'",
            u.parent,
            a.tenantId
        );
        db.update(
            "INSERT INTO org_unit(tenant_id,kind,name,parent_id) VALUES(?,?,?,?)",
            a.tenantId,
            u.kind,
            u.name.trim(),
            u.parent
        );
        gate.audit(a, a.tenantId, "新增组织单元", u.name.trim(), u.kind.equals("DEPT") ? "部门" : "岗位");
    }

    private void checkDepartment(long tenant, String department) {
        if (!department.isEmpty()) store.one(
            "SELECT id FROM org_unit WHERE tenant_id=? AND kind='DEPT' AND name=?",
            tenant, department
        );
    }

    record Role(
        Long id,
        @NotBlank @Size(max = 48) String name,
        @NotEmpty Set<String> actions,
        @Min(0) long maker,
        @Min(0) long warehouse,
        @Min(0) long shop,
        @NotNull @Size(max = 60) String department
    ) {}

    @PostMapping("/roles")
    @Transactional
    public Map<String, Long> role(@Valid @RequestBody Role role) {
        var a = gate.require("org.manage");
        long tenant = a.tenantId;
        store.lockTenant(tenant);
        if (!Gate.ENT.containsAll(role.actions) || role.actions.contains("org.manage")) throw Gate.forbidden();
        checkDepartment(tenant, role.department);
        if (role.maker > 0 && role.maker != tenant) store.one(
            "SELECT id FROM flow_partner WHERE maker_id=? AND dealer_id=? AND state='ACTIVE'",
            role.maker,
            tenant
        );
        if (role.warehouse > 0) store.one(
            "SELECT id FROM flow_warehouse WHERE id=? AND tenant_id=?",
            role.warehouse,
            tenant
        );
        if (role.shop > 0) store.one("SELECT id FROM flow_shop WHERE id=? AND tenant_id=?", role.shop, tenant);
        var perms = String.join(",", new TreeSet<>(role.actions));
        long id;
        if (role.id == null) id = store.insert(
            "INSERT INTO app_role(tenant_id,name,permissions,maker_id,warehouse_id,shop_id,department) VALUES(?,?,?,?,?,?,?)",
            tenant,
            role.name,
            perms,
            role.maker,
            role.warehouse,
            role.shop,
            role.department
        );
        else {
            id = role.id;
            store.one("SELECT id FROM app_role WHERE tenant_id=? AND id=?", tenant, id);
            db.update(
                "UPDATE app_role SET name=?,permissions=?,maker_id=?,warehouse_id=?,shop_id=?,department=? WHERE tenant_id=? AND id=?",
                role.name,
                perms,
                role.maker,
                role.warehouse,
                role.shop,
                role.department,
                tenant,
                id
            );
        }
        gate.audit(a, tenant, role.id == null ? "新增企业角色" : "调整企业角色", role.name, "权限项 " + role.actions.size());
        return Map.of("id", id);
    }

    record Assign(
        long member,
        @NotNull Set<@NotNull @Positive Long> roles,
        @NotNull @Size(max = 60) String department,
        @NotNull @Size(max = 60) String job
    ) {}

    @PostMapping("/assign")
    @Transactional
    public void assign(@Valid @RequestBody Assign in) {
        var a = gate.require("org.manage");
        store.lockTenant(a.tenantId);
        var target = store.one("SELECT role,department,job_title FROM app_user WHERE id=? AND tenant_id=?", in.member, a.tenantId);
        if (!in.department.equals(target.get("department"))) checkDepartment(a.tenantId, in.department);
        if (!in.job.isEmpty() && (!in.job.equals(target.get("job_title")) || !in.department.equals(target.get("department")))) {
            var job = store.one("""
                SELECT j.id, d.name AS department FROM org_unit j
                LEFT JOIN org_unit d ON d.id=j.parent_id AND d.tenant_id=j.tenant_id AND d.kind='DEPT'
                WHERE j.tenant_id=? AND j.kind='JOB' AND j.name=?
                """, a.tenantId, in.job);
            if (job.get("department") != null && !in.department.equals(job.get("department")))
                throw Failure.conflict("所选岗位不属于当前部门");
        }
        if ("ADMIN".equals(target.get("role")) && !in.roles.isEmpty()) throw Failure.conflict(
            "请先在员工管理调整管理员身份"
        );
        db.update("DELETE FROM user_role WHERE user_id=?", in.member);
        for (long id : in.roles) {
            var role = store.one("SELECT department FROM app_role WHERE tenant_id=? AND id=?", a.tenantId, id);
            if (!"".equals(role.get("department")) && !in.department.equals(role.get("department")))
                throw Failure.conflict("所选角色仅限指定部门使用");
            db.update("INSERT INTO user_role VALUES(?,?)", in.member, id);
        }
        db.update(
            "UPDATE app_user SET department=?,job_title=? WHERE id=? AND tenant_id=?",
            in.department,
            in.job,
            in.member,
            a.tenantId
        );
        gate.audit(
            a,
            a.tenantId,
            "分配角色",
            "成员 " + in.member,
            in.roles.toString().substring(0, Math.min(in.roles.toString().length(), 48))
        );
    }

    @GetMapping("/staff")
    List<Map<String, Object>> staff() {
        gate.require("platform.manage");
        return db.queryForList(
            "SELECT id,name,username,active,is_owner AS owner,platform_duty AS duty FROM app_user WHERE tenant_id IS NULL ORDER BY id"
        );
    }

    record Staff(
        Long id,
        @NotBlank @Size(max = 60) String name,
        @NotNull @Pattern(regexp = "[A-Za-z0-9_.-]{3,48}") String username,
        @NotNull String duty,
        @NotNull @Size(max = 60) String password,
        boolean active
    ) {}

    @PostMapping("/staff")
    @Transactional
    public void staff(@RequestBody @Valid Staff u) {
        var actor = gate.require("platform.manage");
        if (!Gate.DUTIES.containsKey(u.duty)) throw Gate.forbidden();
        if (u.id == null) {
            if (u.password.isBlank() || u.password.length() < 10) throw Failure.conflict("初始密码至少 10 位");
            checkPassword(u.password);
            db.update(
                "INSERT INTO app_user(username,name,password_hash,role,platform_duty,active) VALUES(?,?,?,'PLATFORM',?,?)",
                u.username,
                u.name,
                password.encode(u.password),
                u.duty,
                u.active
            );
        } else if (
            db.update(
                "UPDATE app_user SET name=?,platform_duty=?,active=? WHERE id=? AND tenant_id IS NULL AND is_owner=0",
                u.name,
                u.duty,
                u.active,
                u.id
            ) !=
            1
        ) throw Failure.missing();
        if (u.id != null && (!u.active || !"SUPPORT".equals(u.duty))) {
            db.update("UPDATE support_ticket SET revoked=1 WHERE staff_id=? AND revoked=0 AND expires_at>NOW()", u.id);
        }
        gate.audit(actor, null, u.id == null ? "新增平台人员" : "调整平台人员", u.name, (u.active ? "启用 " : "停用 ") + u.duty);
    }

    private static void checkPassword(String text) {
        if (text.getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 72)
            throw new Failure(400, "密码过长，请减少中文或特殊字符");
    }

    record Menu(
        @NotNull @Pattern(regexp = "[a-z-]{1,48}") String code,
        @NotBlank @Size(max = 40) String name,
        boolean hidden
    ) {}

    @PostMapping("/menus")
    @Transactional
    public void menu(@Valid @RequestBody Menu m) {
        var actor = gate.require("platform.manage");
        if (
            m.hidden && List.of("menus", "home", "tenants", "products", "profile").contains(m.code)
        ) throw Failure.conflict("保留基础入口");
        db.update(
            "INSERT INTO portal_menu(code,name,hidden) VALUES(?,?,?) ON DUPLICATE KEY UPDATE name=?,hidden=?",
            m.code,
            m.name,
            m.hidden,
            m.name,
            m.hidden
        );
        gate.audit(actor, null, "更新菜单", m.code, (m.hidden ? "隐藏 " : "显示 ") + m.name);
    }

    record Reset(@NotBlank String current, @NotBlank @Size(min = 10, max = 60) String replacement) {}

    @PostMapping("/password")
    @Transactional
    public void reset(@Valid @RequestBody Reset in, jakarta.servlet.http.HttpServletRequest http) {
        var a = gate.auth.require();
        checkPassword(in.replacement);
        if (!password.matches(in.current, a.passwordHash)) throw Gate.forbidden();
        if (in.current.equals(in.replacement)) throw Failure.conflict("新密码需与当前密码不同");
        if (db.update("UPDATE app_user SET password_hash=? WHERE id=? AND password_hash=?", password.encode(in.replacement), a.id, a.passwordHash) != 1)
            throw Failure.conflict("账号密码已变更，请重新登录");
        gate.audit(a, a.tenantId, "本人修改密码", a.username, "已更新");
        http.getSession().invalidate();
    }

    @GetMapping("/logins")
    List<Map<String, Object>> logins() {
        var a = gate.auth.require();
        return db.queryForList(
            "SELECT happened_at,result FROM audit_event WHERE actor=? AND action='登录' ORDER BY id DESC LIMIT 10",
            a.username
        );
    }

    @GetMapping("/audit")
    List<Map<String, Object>> audit() {
        var a = gate.auth.require();
        if (a.tenantId == null) {
            gate.require("platform.audit");
            return db.queryForList("SELECT * FROM audit_event WHERE tenant_id IS NULL ORDER BY id DESC LIMIT 250");
        }
        gate.require("org.manage");
        return db.queryForList("SELECT * FROM audit_event WHERE tenant_id=? ORDER BY id DESC LIMIT 250", a.tenantId);
    }

    private Account actor() {
        var a = gate.auth.require();
        return gate.require(a.tenantId == null ? "platform.support" : "ticket.manage");
    }

    @GetMapping("/support")
    Map<String, Object> tickets() {
        var a = actor();
        String filter = a.tenantId == null ? " WHERE t.staff_id=?" : " WHERE t.tenant_id=?";
        Object arg = a.tenantId == null ? a.id : a.tenantId;
        return Map.of(
            "limitMinutes",
            db.queryForObject("SELECT limit_minutes FROM platform_settings WHERE id=1", Integer.class),
            "staff",
            db.queryForList(
                "SELECT id,name FROM app_user WHERE active=1 AND tenant_id IS NULL AND (platform_duty='SUPPORT' OR is_owner=1)"
            ),
            "tickets",
            db.queryForList(
                """
                    SELECT t.*,u.name AS staff,o.name AS company, (NOT t.revoked AND t.expires_at>NOW() AND o.active AND u.active AND (u.is_owner OR u.platform_duty='SUPPORT')) AS valid
                    FROM support_ticket t JOIN app_user u ON t.staff_id=u.id JOIN tenant o ON o.id=t.tenant_id
                    """ +
                    filter +
                    " ORDER BY t.id DESC",
                arg
            ),
            "changes",
            db.queryForList(
                (a.tenantId == null ? """
                    SELECT c.id,c.ticket_id,c.state,c.created_at,
                      IF(t.revoked OR t.expires_at<=NOW() OR NOT o.active,NULL,c.old_value) AS old_value,
                      IF(t.revoked OR t.expires_at<=NOW() OR NOT o.active,NULL,c.new_value) AS new_value
                    FROM support_change c JOIN support_ticket t ON t.id=c.ticket_id
                    JOIN tenant o ON o.id=t.tenant_id
                    """ : "SELECT c.* FROM support_change c JOIN support_ticket t ON t.id=c.ticket_id") +
                    filter +
                    " ORDER BY c.id DESC",
                arg
            )
        );
    }

    record Ticket(
        long staff,
        @NotBlank @Size(max = 160) String subject,
        @NotNull @Pattern(regexp = "PRODUCTS|PRINT|CONFIG") String scope,
        @Min(1) @Max(1440) int minutes
    ) {}

    @PostMapping("/support")
    @Transactional
    public Map<String, Long> create(@Valid @RequestBody Ticket t) {
        var a = gate.require("ticket.manage");
        int limit = db.queryForObject("SELECT limit_minutes FROM platform_settings WHERE id=1", Integer.class);
        if (t.minutes > limit) throw Failure.conflict("支持授权时限最多 " + limit + " 分钟");
        store.one(
            "SELECT id FROM app_user WHERE id=? AND active=1 AND tenant_id IS NULL AND (platform_duty='SUPPORT' OR is_owner=1) FOR UPDATE",
            t.staff
        );
        long id = store.insert(
            "INSERT INTO support_ticket(tenant_id,staff_id,subject,scope,expires_at,created_by) VALUES(?,?,?,?,TIMESTAMPADD(MINUTE,?,NOW()),?)",
            a.tenantId,
            t.staff,
            t.subject,
            t.scope,
            t.minutes,
            a.id
        );
        gate.audit(a, a.tenantId, "授权", t.scope + " #" + id, "有效 " + t.minutes + " 分钟");
        return Map.of("id", id);
    }

    @PostMapping("/support/{id}/revoke")
    @Transactional
    public void revoke(@PathVariable long id) {
        var a = gate.require("ticket.manage");
        if (
            db.update("UPDATE support_ticket SET revoked=1 WHERE id=? AND tenant_id=?", id, a.tenantId) < 1
        ) throw Failure.missing();
        gate.audit(a, a.tenantId, "撤销授权", "#" + id, "已撤销");
    }

    private Map<String, Object> getTicket(Account a, long id) {
        return store.one(
            """
            SELECT t.tenant_id,t.scope,o.hotline FROM support_ticket t JOIN tenant o ON o.id=t.tenant_id
            WHERE t.id=? AND t.staff_id=? AND o.active AND t.revoked=0 AND t.expires_at>NOW() FOR UPDATE""",
            id,
            a.id
        );
    }

    @GetMapping("/support/{id}")
    @Transactional
    public List<Map<String, Object>> read(@PathVariable long id) {
        var a = gate.require("platform.support");
        var t = getTicket(a, id);
        long tenant = ((Number) t.get("tenant_id")).longValue();
        gate.audit(a, tenant, "支持查阅", "#" + id + " " + t.get("scope"), "只读");
        return switch (t.get("scope").toString()) {
            case "PRODUCTS" -> db.queryForList(
                "SELECT sku AS 编号,name AS 产品 FROM product WHERE tenant_id=? LIMIT 100",
                tenant
            );
            case "PRINT" -> db.queryForList(
                "SELECT order_no AS 工单,quantity AS 数量,status AS 状态 FROM print_order WHERE tenant_id=? ORDER BY id DESC LIMIT 100",
                tenant
            );
            default -> List.of(Map.of("公开服务热线", t.get("hotline")));
        };
    }

    record Change(@NotBlank @Size(max = 60) String value) {}

    @PostMapping("/support/{id}/request")
    @Transactional
    public void change(@PathVariable long id, @Valid @RequestBody Change in) {
        var a = gate.require("platform.support");
        var t = getTicket(a, id);
        if (!"CONFIG".equals(t.get("scope"))) throw Gate.forbidden();
        db.update(
            "INSERT INTO support_change(ticket_id,old_value,new_value) VALUES(?,?,?)",
            id,
            t.get("hotline"),
            in.value
        );
        gate.audit(
            a,
            ((Number) t.get("tenant_id")).longValue(),
            "申请修改服务热线",
            "#" + id,
            in.value.substring(0, Math.min(48, in.value.length()))
        );
    }

    @PostMapping("/changes/{id}/{action}")
    @Transactional
    public void decide(@PathVariable long id, @PathVariable String action) {
        var a = actor();
        var c = store.one("SELECT * FROM support_change WHERE id=? FOR UPDATE", id);
        long ticket = ((Number) c.get("ticket_id")).longValue();
        if ("execute".equals(action)) {
            gate.require("platform.support");
            var t = getTicket(a, ticket);
            long tenant = ((Number) t.get("tenant_id")).longValue();
            if (
                !"APPROVED".equals(c.get("state")) ||
                db.update(
                    "UPDATE tenant SET hotline=? WHERE id=? AND hotline=?",
                    c.get("new_value"),
                    tenant,
                    c.get("old_value")
                ) !=
                1
            ) throw Failure.conflict("须审核通过且原值未改变");
            db.update("UPDATE support_change SET state='DONE' WHERE id=?", id);
            gate.audit(
                a,
                tenant,
                "配置执行",
                "#" + id + " " + c.get("old_value") + " → " + c.get("new_value"),
                "已执行"
            );
        } else {
            gate.require("ticket.manage");
            store.one(
                "SELECT id FROM support_ticket WHERE tenant_id=? AND id=? AND revoked=0 AND expires_at>NOW() FOR UPDATE",
                a.tenantId,
                ticket
            );
            if (
                !List.of("accept", "reject").contains(action) ||
                db.update(
                    "UPDATE support_change SET approver=?,state=? WHERE id=? AND state='PENDING'",
                    a.id,
                    action.equals("accept") ? "APPROVED" : "REJECTED",
                    id
                ) !=
                1
            ) throw Failure.conflict("审批状态已改变");
            gate.audit(a, a.tenantId, "配置审批", "申请 #" + id, action.equals("accept") ? "批准" : "拒绝");
        }
    }
}

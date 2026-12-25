package com.icode;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.time.*;
import java.time.temporal.ChronoUnit;
import java.util.*;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@Profile("!worker")
@RequestMapping("/api/v2")
public class Activation {

    private final Store store;
    private final JdbcTemplate db;
    private final Platform platform;
    private final Auth auth;
    private final Gate gate;
    private final Quotas quotas;
    private final PasswordEncoder passwords;
    private final SecureRandom random = new SecureRandom();

    Activation(Store store, Platform platform, Auth auth, Gate gate, Quotas quotas, PasswordEncoder passwords) {
        this.store = store;
        this.db = store.db;
        this.platform = platform;
        this.auth = auth;
        this.gate = gate;
        this.quotas = quotas;
        this.passwords = passwords;
    }

    record Opening(
        @NotNull @Valid Platform.Company company,
        @Positive long planId,
        @NotBlank @Pattern(regexp = "[a-zA-Z0-9_.-]{3,48}") String username
    ) {}

    record SetPassword(
        @NotBlank @Pattern(regexp = "[a-zA-Z0-9_-]{43}") String token,
        @NotBlank @Size(min = 10, max = 60) String password
    ) {}

    record Transfer(
        @Positive long member,
        @NotBlank @Size(max = 60) String password,
        @AssertTrue boolean confirmed
    ) {}

    private static byte[] digest(String token) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.US_ASCII));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    @GetMapping("/activation/tenants")
    List<Map<String, Object>> pending() {
        gate.require("platform.tenants");
        return db.queryForList(
            """
            SELECT a.tenant_id AS id,u.username,a.expires_at AS expiresAt,a.expires_at<=UTC_TIMESTAMP() AS expired
            FROM admin_activation a JOIN app_user u ON a.user_id=u.id
            WHERE a.used_at IS NULL AND u.active=0 AND u.password_hash='!' ORDER BY a.issued_at DESC
            """
        );
    }

    @PostMapping("/activation/tenants")
    @Transactional
    public Map<String, Object> create(@Valid @RequestBody Opening input) {
        Account actor = gate.require("platform.tenants");
        long tenant = platform.provisionCompany(input.company, input.planId);
        // The username is reserved without a usable password. No administrator is enabled until redemption.
        long user = store.insert(
            """
            INSERT INTO app_user(tenant_id,username,name,role,password_hash,active) VALUES(?,?,?,'ADMIN','!',0)
            """,
            tenant,
            input.username,
            input.company.contact()
        );
        return issue(actor, tenant, user, input.username, false);
    }

    @PostMapping("/activation/tenants/{id}/renew")
    @Transactional
    public Map<String, Object> renew(@PathVariable long id) {
        Account actor = gate.require("platform.tenants");
        store.lockTenant(id);
        var rows = db.queryForList(
            """
            SELECT a.user_id,u.username FROM admin_activation a JOIN app_user u ON a.user_id=u.id AND a.tenant_id=u.tenant_id
            WHERE a.tenant_id=? AND a.used_at IS NULL AND u.active=0 AND u.password_hash='!' AND u.role='ADMIN'
            FOR UPDATE
            """,
            id
        );
        if (rows.isEmpty()) throw Failure.conflict("仅能重发未激活的首位管理员链接");
        var row = rows.getFirst();
        return issue(actor, id, ((Number) row.get("user_id")).longValue(), row.get("username").toString(), true);
    }

    private Map<String, Object> issue(Account actor, long tenant, long user, String username, boolean replace) {
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        Instant expires = Instant.now().plus(24, ChronoUnit.HOURS).truncatedTo(ChronoUnit.SECONDS);
        LocalDateTime deadline = LocalDateTime.ofInstant(expires, ZoneOffset.UTC);
        if (replace) {
            if (
                db.update(
                    """
                    UPDATE admin_activation SET token_hash=?,expires_at=?,issued_by=?,issued_at=UTC_TIMESTAMP()
                    WHERE tenant_id=? AND user_id=? AND used_at IS NULL
                    """,
                    digest(token),
                    deadline,
                    actor.id,
                    tenant,
                    user
                ) !=
                1
            ) throw Failure.conflict("激活状态已变化");
        } else {
            db.update(
                """
                INSERT INTO admin_activation(tenant_id,user_id,token_hash,expires_at,issued_by,issued_at)
                VALUES(?,?,?,?,?,UTC_TIMESTAMP())
                """,
                tenant,
                user,
                digest(token),
                deadline,
                actor.id
            );
        }
        gate.audit(
            actor,
            tenant,
            replace ? "ADMIN_INVITE_RENEW" : "ADMIN_INVITE",
            username,
            "首位管理员激活链接，有效期 24 小时"
        );
        return Map.of("id", tenant, "username", username, "token", token, "expiresAt", expires);
    }

    private static Failure invalidLink() {
        return Failure.conflict("链接已失效或已使用，请联系平台核对激活状态");
    }

    @PostMapping("/public/activate")
    @Transactional
    public Map<String, Object> activate(@Valid @RequestBody SetPassword input) {
        if (input.password.getBytes(StandardCharsets.UTF_8).length > 72) throw new Failure(
            400,
            "密码过长，请减少中文或特殊字符"
        );
        byte[] hash = digest(input.token);
        var tenants = db.queryForList(
            """
            SELECT tenant_id FROM admin_activation WHERE token_hash=? AND used_at IS NULL AND expires_at>UTC_TIMESTAMP()
            """,
            Long.class,
            hash
        );
        if (tenants.isEmpty()) throw invalidLink();
        long tenant = tenants.getFirst();
        store.lockTenant(tenant);
        var rows = db.queryForList(
            """
            SELECT u.id,u.username,t.name FROM admin_activation a
              JOIN app_user u ON a.user_id=u.id AND u.tenant_id=a.tenant_id
              JOIN tenant t ON t.id=a.tenant_id
            WHERE a.tenant_id=? AND a.token_hash=? AND a.used_at IS NULL AND a.expires_at>UTC_TIMESTAMP()
              AND t.active=1 AND u.active=0 AND u.role='ADMIN' AND u.password_hash='!' FOR UPDATE
            """,
            tenant,
            hash
        );
        if (rows.isEmpty()) throw invalidLink();
        var row = rows.getFirst();
        quotas.check(tenant, Quotas.ADMIN);
        String passwordHash = passwords.encode(input.password);
        if (
            db.update(
                """
                UPDATE admin_activation SET token_hash=NULL,used_at=UTC_TIMESTAMP()
                WHERE tenant_id=? AND token_hash=? AND used_at IS NULL AND expires_at>UTC_TIMESTAMP()
                """,
                tenant,
                hash
            ) !=
            1
        ) throw invalidLink();
        if (
            db.update(
                """
                UPDATE app_user SET password_hash=?,active=1
                WHERE tenant_id=? AND id=? AND active=0 AND role='ADMIN' AND password_hash='!'
                """,
                passwordHash,
                tenant,
                row.get("id")
            ) !=
            1
        ) throw invalidLink();
        db.update(
            """
            INSERT INTO audit_event(tenant_id,actor,action,subject,result)
            VALUES(?,?,'ADMIN_ACTIVATE',?,'首位管理员自助激活')
            """,
            tenant,
            row.get("username"),
            row.get("username")
        );
        return Map.of("tenant", row.get("name"), "username", row.get("username"));
    }

    @PostMapping("/activation/transfer")
    @Transactional
    public void transfer(@Valid @RequestBody Transfer input) {
        long tenant = auth.require("ADMIN").tenantId;
        store.lockTenant(tenant);
        Account actor = auth.require("ADMIN");
        if (actor.id == input.member) throw Failure.conflict("请另选一名已启用员工");
        var source = db.queryForList(
            """
            SELECT password_hash FROM app_user WHERE id=? AND tenant_id=? AND active=1 AND role='ADMIN' FOR UPDATE
            """,
            String.class,
            actor.id,
            tenant
        );
        if (source.isEmpty()) throw Gate.forbidden();
        if (!passwords.matches(input.password, source.getFirst())) throw new Failure(403, "当前管理员密码不正确");
        var target = store.one(
            """
            SELECT username FROM app_user WHERE id=? AND tenant_id=? AND active=1 AND role IN ('EDITOR','VIEWER') FOR UPDATE
            """,
            input.member,
            tenant
        );
        // One atomic swap preserves the counts of both seat types, including when both are full.
        if (
            db.update(
                """
                UPDATE app_user SET role=CASE WHEN id=? THEN 'ADMIN' ELSE 'VIEWER' END
                WHERE tenant_id=? AND active=1 AND ((id=? AND role='ADMIN') OR (id=? AND role IN ('VIEWER','EDITOR')))
                """,
                input.member,
                tenant,
                actor.id,
                input.member
            ) !=
            2
        ) throw Failure.conflict("员工状态已变化，请刷新后重试");
        var summary = quotas.summary(tenant);
        for (Object item : (List<?>) summary.get("quotas")) {
            Map<?, ?> quota = (Map<?, ?>) item;
            if (
                !Quotas.QR.equals(quota.get("resource")) && ((Number) quota.get("over")).longValue() > 0
            ) throw Failure.conflict("当前企业已超出席位上限，请先处理超额席位");
        }
        db.update("DELETE FROM user_role WHERE user_id IN (?,?)", actor.id, input.member);
        gate.audit(
            actor,
            tenant,
            "ADMIN_TRANSFER",
            target.get("username").toString(),
            "原管理员转为只读员工，接任员工转为管理员，已移除双方原角色授权"
        );
    }
}

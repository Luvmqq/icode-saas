package com.icode;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.web.bind.annotation.*;

/** A public demo can select only the original example identities. Never used for password login. */
@RestController
@RequestMapping("/api/auth/demo")
class DemoLogin {
    private static final String MARKER = "DEMO_SESSION";
    private static final Map<String, String> SAMPLES = Map.ofEntries(
        Map.entry("owner", "PI:OWNER"), Map.entry("platform", "PI:OPERATOR"),
        Map.entry("sales", "PI:SALES"), Map.entry("finance", "PI:FINANCE"), Map.entry("support", "PI:SUPPORT"),
        Map.entry("admin", "SONGYU:ADMIN"), Map.entry("admin_b", "YUNCHUAN:ADMIN"),
        Map.entry("editor", "SONGYU:EDITOR"), Map.entry("viewer", "SONGYU:VIEWER"),
        Map.entry("printer", "SONGYU:EDITOR"), Map.entry("dealer", "DEALER:ADMIN"),
        Map.entry("keeper", "DEALER:EDITOR"), Map.entry("keeper_b", "DEALER:EDITOR"),
        Map.entry("shop1", "STORE1:ADMIN"), Map.entry("shop2", "STORE2:ADMIN")
    );

    private final JdbcTemplate db;
    private final boolean enabled;
    private final HttpSessionSecurityContextRepository sessions = new HttpSessionSecurityContextRepository();

    DemoLogin(JdbcTemplate db, @Value("${demo.quick-login:false}") boolean optIn,
        @Value("${demo.enabled:false}") boolean demo, @Value("${billing.sandbox:false}") boolean sandbox) {
        this.db = db;
        this.enabled = optIn && demo && sandbox;
    }

    static boolean isDemo(Authentication a) {
        return a != null && a.getAuthorities().stream().anyMatch(g -> MARKER.equals(g.getAuthority()));
    }

    @GetMapping
    List<String> available() {
        if (!enabled) return List.of();
        return db.query("""
            SELECT u.username, CASE WHEN u.tenant_id IS NULL AND u.role='PLATFORM'
                   THEN CONCAT('PI:',IF(u.is_owner,'OWNER',u.platform_duty))
                   ELSE CONCAT(t.code,':',u.role) END AS identity_key
            FROM app_user u LEFT JOIN tenant t ON u.tenant_id=t.id
            WHERE u.active AND (u.tenant_id IS NULL OR t.active)
              AND u.username IN ('owner','platform','sales','finance','support','admin','admin_b',
                  'editor','viewer','printer','dealer','keeper','keeper_b','shop1','shop2')
            ORDER BY u.id
            """, (rs, i) -> {
                String username = rs.getString(1);
                String expected = SAMPLES.get(username);
                return expected != null && expected.equals(rs.getString(2)) ? username : null;
            }).stream().filter(Objects::nonNull).toList();
    }

    record Selection(String username) {}

    @PostMapping
    @ResponseStatus(org.springframework.http.HttpStatus.NO_CONTENT)
    void login(@RequestBody Selection selection, HttpServletRequest request, HttpServletResponse response) {
        String user = selection.username();
        if (!enabled || user == null || !SAMPLES.containsKey(user) || !available().contains(user))
            throw new Failure(403, "该演示身份当前不可用，请重新选择");
        if (request.getUserPrincipal() != null) throw Failure.conflict("请先退出当前账号");
        db.update("""
            INSERT INTO audit_event(tenant_id,actor,action,subject,result)
            SELECT tenant_id,username,'登录','免密演示','成功' FROM app_user WHERE username=?
            """, user);
        // Retire the anonymous session and CSRF token before creating the authenticated session.
        var old = request.getSession(false);
        if (old != null) old.invalidate();
        var context = SecurityContextHolder.createEmptyContext();
        context.setAuthentication(UsernamePasswordAuthenticationToken.authenticated(
            user, null, List.of(new SimpleGrantedAuthority(MARKER))));
        SecurityContextHolder.setContext(context);
        sessions.saveContext(context, request, response);
    }
}

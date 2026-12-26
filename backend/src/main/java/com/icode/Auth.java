package com.icode;

import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.http.HttpMethod;
import org.springframework.security.authorization.AuthorizationDecision;
import org.springframework.security.authorization.AuthorizationManager;
import org.springframework.security.web.access.intercept.RequestAuthorizationContext;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import java.util.*;
import org.springframework.context.annotation.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.core.userdetails.*;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.*;

@Configuration
class Security {

    @Bean
    PasswordEncoder encoder() {
        return new BCryptPasswordEncoder();
    }

    @Bean
    UserDetailsService users(Auth auth) {
        return username -> {
            Account a = auth.find(username);
            if (a == null) throw new UsernameNotFoundException("Unknown user");
            return User.withUsername(a.username)
                .password(a.passwordHash)
                .roles(a.role)
                .disabled(!auth.enabled(a))
                .build();
        };
    }

    private static void error(HttpServletResponse res, int status, String message) throws IOException {
        res.setStatus(status);
        res.setContentType("application/json;charset=UTF-8");
        res.getWriter().write("{\"message\":\"" + message + "\"}");
    }

    @Bean
    SecurityFilterChain filterChain(HttpSecurity http, JdbcTemplate db) throws Exception {
        AuthorizationManager<RequestAuthorizationContext> signedInWithPassword = (source, request) -> {
            var a = source.get();
            return new AuthorizationDecision(a != null && a.isAuthenticated()
                && !(a instanceof AnonymousAuthenticationToken) && !DemoLogin.isDemo(a));
        };
        return http
            .csrf(c -> c.ignoringRequestMatchers("/api/v2/billing/notify/wechat", "/api/v2/billing/notify/alipay"))
            .authorizeHttpRequests(r ->
                r
                    .requestMatchers(
                        "/api/auth/csrf",
                        "/api/auth/ready",
                        "/api/auth/demo",
                        "/error",
                        "/api/v2/public/**",
                        "/api/v2/billing/notify/wechat",
                        "/api/v2/billing/notify/alipay"
                    )
                    .permitAll()
                    .requestMatchers(HttpMethod.POST,
                        "/api/members", "/api/platform/tenants", "/api/v2/activation/**",
                        "/api/v2/portal/staff", "/api/v2/portal/roles", "/api/v2/portal/assign",
                        "/api/v2/portal/password", "/api/v2/portal/menus")
                    .access(signedInWithPassword)
                    .requestMatchers(HttpMethod.PATCH, "/api/members/*", "/api/platform/tenants/*")
                    .access(signedInWithPassword)
                    .requestMatchers(HttpMethod.PUT, "/api/v2/portal/operations")
                    .access(signedInWithPassword)
                    .anyRequest()
                    .authenticated()
            )
            .formLogin(l ->
                l
                    .loginProcessingUrl("/api/auth/login")
                    .successHandler((req, res, a) -> {
                        db.update(
                            "INSERT INTO audit_event(tenant_id,actor,action,subject,result) SELECT tenant_id,username,'登录','工作空间','成功' FROM app_user WHERE username=?",
                            a.getName()
                        );
                        res.setStatus(204);
                    })
                    .failureHandler((req, res, e) -> error(res, 401, "登录失败，请核对账号和密码后重试"))
            )
            .logout(l -> l.logoutUrl("/api/auth/logout").logoutSuccessHandler((req, res, a) -> res.setStatus(204)))
            .exceptionHandling(e ->
                e
                    .authenticationEntryPoint((req, res, x) -> error(res, 401, "请重新登录"))
                    .accessDeniedHandler((req, res, x) -> error(res, 403,
                        DemoLogin.isDemo(SecurityContextHolder.getContext().getAuthentication())
                            ? "此操作需要使用账号密码登录" : "请求失效，请刷新页面后重试"))
            )
            .build();
    }
}

@RestController
@RequestMapping("/api/auth")
class Auth {

    private final Accounts accounts;
    private final JdbcTemplate db;

    Auth(Accounts accounts, JdbcTemplate db) {
        this.accounts = accounts;
        this.db = db;
    }

    Account find(String name) {
        return accounts.selectOne(Wrappers.<Account>query().eq("username", name));
    }

    boolean enabled(Account a) {
        return (
            a.active &&
            (a.tenantId == null ||
                db.queryForObject("SELECT active FROM tenant WHERE id=?", Boolean.class, a.tenantId))
        );
    }

    Account require(String... roles) {
        Account a = find(SecurityContextHolder.getContext().getAuthentication().getName());
        if (a == null || !enabled(a)) throw new Failure(401, "账号或企业已停用");
        if (roles.length > 0 && !Arrays.asList(roles).contains(a.role)) throw new Failure(
            403,
            "当前角色没有操作权限"
        );
        return a;
    }

    @GetMapping("/csrf")
    Map<String, String> csrf(CsrfToken token) {
        return Map.of("token", token.getToken());
    }

    @GetMapping("/ready")
    org.springframework.http.ResponseEntity<Void> readiness() {
        db.queryForObject("SELECT 1", Integer.class);
        return org.springframework.http.ResponseEntity.ok().build();
    }

    @org.springframework.beans.factory.annotation.Autowired
    @Lazy
    Gate gate;

    @GetMapping("/me")
    Map<String, Object> me() {
        var profile = gate.profile(require());
        profile.put("demoSession", DemoLogin.isDemo(SecurityContextHolder.getContext().getAuthentication()));
        return profile;
    }
}

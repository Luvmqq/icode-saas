package com.icode;

import jakarta.servlet.http.*;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.servlet.*;
import org.springframework.web.servlet.config.annotation.*;

@Configuration
class PortalAudit implements WebMvcConfigurer, HandlerInterceptor {

    private final JdbcTemplate db;

    PortalAudit(JdbcTemplate db) {
        this.db = db;
    }

    public void addInterceptors(InterceptorRegistry registry) {
        registry
            .addInterceptor(this)
            .addPathPatterns("/api/**")
            .excludePathPatterns("/api/auth/**", "/api/v2/public/**", "/api/v2/billing/notify/**");
    }

    public void afterCompletion(HttpServletRequest req, HttpServletResponse res, Object handler, Exception ex) {
        if (req.getMethod().equals("GET") && !req.getRequestURI().contains("/support/")) return;
        var u = SecurityContextHolder.getContext().getAuthentication();
        if (u != null && u.isAuthenticated()) {
            db.update(
                "INSERT INTO audit_event(tenant_id,actor,action,subject,result) SELECT tenant_id,username,?,LEFT(?,160),? FROM app_user WHERE username=?",
                req.getMethod(),
                req.getRequestURI(),
                Integer.toString(res.getStatus()),
                u.getName()
            );
        }
    }
}

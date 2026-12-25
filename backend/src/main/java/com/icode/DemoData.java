package com.icode;

import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
@org.springframework.context.annotation.Profile("!worker")
@org.springframework.core.annotation.Order(10)
@org.springframework.boot.autoconfigure.condition.ConditionalOnProperty(
    name = "demo.enabled",
    havingValue = "true",
    matchIfMissing = true
)
public class DemoData implements ApplicationRunner {

    private final Store store;
    private final Platform platform;
    private final PasswordEncoder encoder;

    @Value("${demo.password}")
    String password;

    DemoData(Store store, Platform platform, PasswordEncoder encoder) {
        this.store = store;
        this.platform = platform;
        this.encoder = encoder;
    }

    @Override
    @Transactional
    public void run(ApplicationArguments args) {
        if (store.db.queryForObject("SELECT COUNT(*) FROM app_user", Integer.class) > 0) return;
        store.insert(
            "INSERT INTO app_user(username,name,password_hash,role) VALUES('platform','陈序',?,'PLATFORM')",
            encoder.encode(initialPassword("platform"))
        );
        long basic = platform.addPlan(new Platform.PlanInput("基础版", true, 2, 1, 5));
        long pro = platform.addPlan(new Platform.PlanInput("专业版", true, 5, 2, 10));
        platform.addPlan(new Platform.PlanInput("企业版", true, 1000, 5, 50));
        long a = company("松屿生活", "SONGYU", "林予安", "admin", basic);
        long b = company("云川户外", "YUNCHUAN", "陆青", "admin_b", pro);
        store.db.update(
            "INSERT INTO app_user(tenant_id,username,name,role,password_hash) VALUES(?,?,?,?,?),(?,?,?,?,?)",
            a,
            "editor",
            "许清",
            "EDITOR",
            encoder.encode(initialPassword("editor")),
            a,
            "viewer",
            "沈知秋",
            "VIEWER",
            encoder.encode(initialPassword("viewer"))
        );
        product(a, "SY-001", "白栀香氛蜡烛", 1);
        product(a, "SY-002", "山茶手部护理霜", 0);
        product(a, "SY-003", "雨后乌龙礼盒", 0);
        product(b, "YC-001", "轻量折叠露营椅", 2);
        product(b, "YC-002", "钛合金随行杯", 1);
    }

    private String initialPassword(String user) {
        // Cloud deployments provide distinct per-account values for first initialization.
        String value = System.getenv().getOrDefault("INITIAL_" + user.toUpperCase(Locale.ROOT), password);
        if (value.length() < 8) throw new IllegalStateException("Set initial credentials for " + user);
        return value;
    }

    long company(String name, String code, String contact, String user, long plan) {
        return platform.addTenant(
            new Platform.Onboard(
                new Platform.Company(name, code, contact, user + "@example.test", true),
                plan,
                user,
                initialPassword(user)
            )
        );
    }

    void product(long tenant, String sku, String name, int n) {
        long id = store.insert("INSERT INTO product(tenant_id,sku,name) VALUES(?,?,?)", tenant, sku, name);
        for (int i = 1; i <= n; i++) store.db.update(
            "INSERT INTO qr_code(tenant_id,product_id,token) VALUES(?,?,?)",
            tenant,
            id,
            "PI-" + sku + "-00" + i
        );
    }
}

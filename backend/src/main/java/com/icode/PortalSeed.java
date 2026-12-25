package com.icode;

import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.*;
import org.springframework.context.annotation.Profile;
import org.springframework.core.annotation.Order;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
@Profile("!worker")
@Order(20)
class PortalSeed implements ApplicationRunner {

    final Store s;
    final DemoData demo;
    final Platform platform;
    final PasswordEncoder password;

    @Value("${demo.enabled}")
    boolean enabled;

    @Value("${demo.password}")
    String fallback;

    PortalSeed(
        Store s,
        org.springframework.beans.factory.ObjectProvider<DemoData> provider,
        Platform platform,
        PasswordEncoder password
    ) {
        this.s = s;
        this.demo = provider.getIfAvailable();
        this.platform = platform;
        this.password = password;
    }

    String secret(String account) {
        String val = System.getenv().getOrDefault(
            "INITIAL_" + account.toUpperCase(Locale.ROOT),
            enabled ? fallback : ""
        );
        if (val.length() < 8) throw new IllegalStateException("Set initial credentials for " + account);
        return password.encode(val);
    }

    @Transactional
    public void run(ApplicationArguments args) {
        var db = s.db;
        if (db.queryForObject("SELECT COUNT(*) FROM app_user WHERE is_owner=1", Integer.class) == 0) {
            s.insert(
                "INSERT INTO app_user(username,name,password_hash,role,is_owner) VALUES('owner','平台所有者',?,'PLATFORM',1)",
                secret("owner")
            );
        }
        if (!enabled || db.update("INSERT IGNORE INTO portal_init(name) VALUES('commercial')") == 0) return;
        long plan = db.queryForObject("SELECT MAX(id) FROM plan WHERE active", Long.class);
        for (String[] e : List.of(
            new String[] { "DEALER", "DEALER", "远川商贸", "dealer" },
            new String[] { "STORE", "STORE1", "湖滨一店", "shop1" },
            new String[] { "STORE", "STORE2", "云栖二店", "shop2" }
        )) {
            if (db.queryForObject("SELECT COUNT(*) FROM tenant WHERE code=?", Integer.class, e[1]) == 0) {
                long t = demo.company(e[2], e[1], "周清", e[3], plan);
                db.update("UPDATE tenant SET kind=? WHERE id=?", e[0], t);
            }
        }
        long tenant = db.queryForObject("SELECT id FROM tenant WHERE code='SONGYU'", Long.class);
        if (db.queryForObject("SELECT COUNT(*) FROM app_user WHERE username='printer'", Integer.class) == 0) {
            long u = s.insert(
                "INSERT INTO app_user(tenant_id,username,name,password_hash,role) VALUES(?,'printer','印刷专员',?,'EDITOR')",
                tenant,
                secret("printer")
            );
            long r = s.insert(
                "INSERT INTO app_role(tenant_id,name,permissions) VALUES(?,'标签操作员','product.read,print.read,print.write')",
                tenant
            );
            db.update("INSERT INTO user_role VALUES(?,?)", u, r);
        }
        db.update(
            "INSERT INTO app_user(username,name,password_hash,role,platform_duty) VALUES('support','支持专员',?,'PLATFORM','SUPPORT')",
            secret("support")
        );
    }

    @org.springframework.context.event.EventListener(
        org.springframework.boot.context.event.ApplicationReadyEvent.class
    )
    @Transactional
    public void examples() {
        var db = s.db;
        if (!enabled || db.update("INSERT IGNORE INTO portal_init(name) VALUES('job_examples')") == 0) return;
        for (var entry : List.of(
            new String[] { "sales", "销售专员", "SALES" },
            new String[] { "finance", "财务专员", "FINANCE" }
        )) {
            if (
                db.queryForObject("SELECT COUNT(*) FROM app_user WHERE username=?", Integer.class, entry[0]) == 0
            ) db.update(
                "INSERT INTO app_user(username,name,password_hash,role,platform_duty) VALUES(?,?,?,'PLATFORM',?)",
                entry[0],
                entry[1],
                secret(entry[0]),
                entry[2]
            );
        }
        long dealer = db.queryForObject("SELECT id FROM tenant WHERE code='DEALER'", Long.class);
        for (String name : List.of("keeper", "keeper_b")) {
            if (
                db.queryForObject("SELECT COUNT(*) FROM app_user WHERE username=?", Integer.class, name) > 0
            ) continue;
            long u = s.insert(
                "INSERT INTO app_user(tenant_id,username,name,password_hash,role,department,job_title) VALUES(?,?,?,?,'EDITOR','物流部','仓管')",
                dealer,
                name,
                name.equals("keeper") ? "仓管甲" : "仓管乙",
                secret(name)
            );
            for (String code : List.of("SONGYU", "YUNCHUAN")) {
                long maker = db.queryForObject("SELECT id FROM tenant WHERE code=?", Long.class, code);
                boolean change = name.equals("keeper_b") || code.equals("SONGYU");
                String display = (code.equals("SONGYU") ? "松屿" : "云川") + (change ? "收发" : "只读");
                var ids = db.queryForList(
                    "SELECT id FROM app_role WHERE name=? AND tenant_id=?",
                    Long.class,
                    display,
                    dealer
                );
                long role = ids.isEmpty()
                    ? s.insert(
                          "INSERT INTO app_role(tenant_id,name,permissions,maker_id) VALUES(?,?,?,?)",
                          dealer,
                          display,
                          "flow.read,report.read" + (change ? ",flow.write" : ""),
                          maker
                      )
                    : ids.getFirst();
                db.update("INSERT INTO user_role VALUES(?,?)", u, role);
            }
        }
    }
}

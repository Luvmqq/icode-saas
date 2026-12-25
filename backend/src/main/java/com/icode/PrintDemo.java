package com.icode;

import java.util.List;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
@Order(55)
@Profile("!worker")
@ConditionalOnProperty(name = "demo.enabled", havingValue = "true", matchIfMissing = true)
class PrintDemo implements ApplicationRunner {

    private final Store store;
    private final PrintEngine engine;
    private final String site;

    PrintDemo(Store store, PrintEngine engine, @Value("${PUBLIC_BASE_URL:}") String site) {
        this.store = store;
        this.engine = engine;
        this.site = site.replaceFirst("/+$", "");
    }

    @Override
    @Transactional
    public void run(ApplicationArguments args) {
        for (String code : List.of("SONGYU", "YUNCHUAN", "DEALER")) {
            List<Long> tenants = store.db.queryForList("SELECT id FROM tenant WHERE code=?", Long.class, code);
            if (tenants.isEmpty()) continue;
            long tenant = tenants.get(0);
            store.lockTenant(tenant);
            if (
                store.db.queryForObject(
                    "SELECT COUNT(*) FROM print_order WHERE tenant_id=? AND request_key='demo-1'",
                    Integer.class,
                    tenant
                ) >
                0
            ) continue;
            if (code.equals("DEALER")) {
                seed(tenant, "demo-1", null, "SINGLE", 0, 0, 1);
                continue;
            }
            boolean a = code.equals("SONGYU");
            for (int i = 1; i <= 2; i++) {
                String sku = (a ? "SY" : "YC") + "-00" + i;
                var products = store.db.queryForList(
                    "SELECT id FROM product WHERE tenant_id=? AND sku=?",
                    Long.class,
                    tenant,
                    sku
                );
                if (products.isEmpty()) continue;
                long product = products.get(0);
                String mode = i == 2 ? "SCRATCH" : a ? "INNER" : "SINGLE";
                store.db.update(
                    """
                    INSERT INTO print_product(tenant_id,product_id,mode,brand,spec,ingredients,description)
                    VALUES(?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE product_id=product_id
                    """,
                    tenant,
                    product,
                    mode,
                    a ? "松屿生活" : "云川户外",
                    a ? (i == 1 ? "180 g" : "75 mL") : (i == 1 ? "折叠款" : "380 mL"),
                    a ? (i == 1 ? "植物蜡、香精" : "乳木果油、甘油") : (i == 1 ? "铝合金、涤纶" : "钛"),
                    a ? "日常居家系列" : "户外轻量系列"
                );
                long batch = store.insert(
                    """
                    INSERT INTO production_batch(tenant_id,product_id,batch_no,produced_on,origin,materials,quality)
                    VALUES(?,?,?,DATE_SUB(CURDATE(),INTERVAL 7 DAY),?,?,?)
                    """,
                    tenant,
                    product,
                    "DEMO-00" + i,
                    a ? "江苏南京" : "浙江杭州",
                    a ? "松屿原料仓" : "云川材料仓",
                    "样品检验合格"
                );
                seed(tenant, "demo-" + i, batch, mode, i == 1 ? (a ? 10 : 8) : 3, i == 1 ? 1 : 0, i == 1 ? 1 : 0);
            }
        }
    }

    private void seed(long tenant, String key, Long batch, String mode, int units, int cartons, int pallets) {
        long id = engine.create(tenant, null, key, batch, mode, units, cartons, pallets, site, null);
        engine.generate(id);
        store.db.update("UPDATE print_label SET status='ACTIVE' WHERE order_id=?", id);
        store.db.update("UPDATE item SET status='ACTIVE' WHERE order_id=?", id);
        store.db.update("UPDATE print_order SET status='DELIVERED',delivered=quantity WHERE id=?", id);
        engine.log(tenant, id, null, "演示样单", "已交付演示标签");
    }
}

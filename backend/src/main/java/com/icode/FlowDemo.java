package com.icode;

import java.util.*;
import org.springframework.boot.*;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.core.annotation.Order;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
@Profile("!worker")
@Order(60)
@ConditionalOnProperty(name = "demo.enabled", havingValue = "true", matchIfMissing = true)
class FlowDemo implements ApplicationRunner {

    private final JdbcTemplate db;
    private final Store store;

    FlowDemo(Store store) {
        this.store = store;
        db = store.db;
    }

    @Override
    @Transactional
    public void run(ApplicationArguments args) {
        var tenants = db.queryForList(
            "SELECT id,code,name FROM tenant WHERE code IN ('SONGYU','YUNCHUAN','DEALER','STORE1','STORE2')"
        );
        if (
            tenants.size() != 5 || db.queryForObject("SELECT COUNT(*) FROM flow_warehouse", Integer.class) > 0
        ) return;
        var ids = new HashMap<String, Long>();
        for (var t : tenants) {
            String code = (String) t.get("code");
            long id = ((Number) t.get("id")).longValue();
            ids.put(code, id);
            String area = code.equals("STORE2") ? "上海市黄浦区" : "江苏省南京市";
            Long shop = code.startsWith("STORE")
                ? store.insert("INSERT INTO flow_shop(tenant_id,name,region) VALUES(?,?,?)", id, t.get("name"), area)
                : null;
            long w = store.insert(
                "INSERT INTO flow_warehouse(tenant_id,name,region,shop_id) VALUES(?,?,?,?)",
                id,
                code.startsWith("STORE") ? "门店仓" : code.equals("DEALER") ? "南京分拨仓" : "成品仓",
                area,
                shop
            );
            var boxes = db.queryForList(
                "SELECT container_id FROM print_label WHERE tenant_id=? AND kind='CARTON' AND status='ACTIVE' ORDER BY id",
                id
            );
            db.update(
                """
                INSERT INTO flow_stock(item_id,maker_id,holder_id,warehouse_id,carton_id)
                SELECT i.id,i.tenant_id,i.tenant_id,?,IF(b.batch_no='DEMO-001',?,NULL)
                FROM item i JOIN production_batch b ON b.id=i.batch_id
                WHERE i.tenant_id=? AND i.status='ACTIVE' AND b.batch_no IN ('DEMO-001','DEMO-002')
                """,
                w,
                boxes.isEmpty() ? null : boxes.getFirst().get("container_id"),
                id
            );
        }
        db.update(
            """
            INSERT INTO flow_event(item_id,tenant_id,actor_id,event_name,warehouse_id,carton_id)
            SELECT item_id,holder_id,0,'生产入库',warehouse_id,carton_id FROM flow_stock
            """
        );
        db.update(
            """
            INSERT INTO flow_event(item_id,tenant_id,actor_id,event_name,warehouse_id,carton_id)
            SELECT item_id,holder_id,0,'装箱',warehouse_id,carton_id FROM flow_stock WHERE carton_id IS NOT NULL
            """
        );
        for (String seller : List.of("SONGYU", "YUNCHUAN", "DEALER")) {
            for (String buyer : List.of("DEALER", "STORE1", "STORE2")) {
                if (seller.equals(buyer)) continue;
                db.update(
                    "INSERT INTO flow_partner(maker_id,dealer_id,region,state) VALUES(?,?,?,'ACTIVE')",
                    ids.get(seller),
                    ids.get(buyer),
                    "江苏省"
                );
            }
        }
    }
}

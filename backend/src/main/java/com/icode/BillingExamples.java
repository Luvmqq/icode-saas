package com.icode;

import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.core.annotation.Order;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
@Order(50)
@Profile("!worker")
@ConditionalOnProperty(name = "demo.enabled", havingValue = "true")
class BillingExamples implements ApplicationRunner {

    private final JdbcTemplate db;
    private final BillingLedger ledger;

    BillingExamples(JdbcTemplate db, BillingLedger ledger) {
        this.db = db;
        this.ledger = ledger;
    }

    @Override
    @Transactional
    public void run(ApplicationArguments args) {
        if (db.queryForObject("SELECT COUNT(*) FROM billing_offer", Long.class) == 0) {
            db.update(
                """
                INSERT INTO billing_offer(name,kind,description,price_cents,months,features,admins,employees,units,logistics)
                VALUES ('数字身份基础版','PERMANENT','商品追溯、批次管理，含首次制码额度。',198000,0,'TRACE',1,5,1000,100),
                ('品牌运营年版','SUBSCRIPTION','品牌营销、渠道追溯和经营分析。',128000,12,'MARKETING,REPORTS,TRACE',1,10,2000,200),
                ('扫码营销','FEATURE','创建营销活动，支持消费者领券和门店核销。',36000,12,'MARKETING',0,0,0,0),
                ('报表与大屏','FEATURE','业务报表与可视化经营分析。',45000,12,'REPORTS',0,0,0,0),
                ('员工扩容包','SEAT','增加 3 个普通员工席位，有效期 12 个月。',9900,12,'',0,3,0,0),
                ('单品 1 万件','QUOTA','单外码和配对标签均按实物件数计量。',20000,0,'',0,0,10000,0),
                ('物流码 1 千个','QUOTA','用于包装箱和托盘，余额长期保留。',5000,0,'',0,0,0,1000)
                """
            );
        }
        for (long tenant : db.queryForList(
            """
            SELECT id FROM tenant WHERE code IN ('SONGYU','YUNCHUAN','DEALER','STORE1','STORE2') ORDER BY id FOR UPDATE
            """,
            Long.class
        )) {
            db.update(
                """
                INSERT INTO billing_grant(tenant_id,label,kind,features,admins,employees,units,logistics,requires_service,starts_at)
                SELECT ?,'演示环境初始权益','PERMANENT','MARKETING,REPORTS,TRACE',0,0,100000,10000,0,UTC_TIMESTAMP()
                WHERE NOT EXISTS (SELECT 1 FROM billing_grant WHERE tenant_id=? AND line_id IS NULL)
                """,
                tenant,
                tenant
            );
            ledger.prepare(tenant);
        }
    }
}

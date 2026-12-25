package com.icode;

import java.util.*;

/** Fixed report projections. No table, expression or column is supplied by the browser. */
record ReportsSource(String key, String title, String unit, String access, boolean cached, String sql) {
    private static final String ITEMS =
        " JOIN product p ON p.id=i.product_id JOIN production_batch b ON b.id=i.batch_id ";
    private static final String TYPE = """
        CASE t.kind WHEN 'MAKER' THEN '厂家' WHEN 'DEALER' THEN '经销商' WHEN 'STORE' THEN '门店' ELSE '企业' END
        """;
    private static final String STOCK_STATE = """
        CASE WHEN r.id IS NOT NULL THEN '召回隔离' WHEN s.state='AVAILABLE' THEN '可售'
        WHEN s.state='CHECK' THEN '待检' WHEN s.state='HELD' THEN '审批中' WHEN s.state='REFUSED' THEN '拒收'
        WHEN s.state='TRANSIT' THEN '在途' WHEN s.state='SHORT' THEN '短少' ELSE s.state END
        """;
    private static final String STATE = """
        CASE o.status WHEN 'PAID' THEN '已收款' WHEN 'PENDING' THEN '待付款' WHEN 'REVIEW' THEN '待审核'
        WHEN 'REFUNDED' THEN '已退款' WHEN 'CANCELLED' THEN '已取消' ELSE o.status END
        """;
    private static final String CHANNEL = """
        CASE o.channel WHEN 'WECHAT' THEN '微信支付' WHEN 'ALIPAY' THEN '支付宝'
        WHEN 'BANK' THEN '对公转账' ELSE o.channel END
        """;
    private static final String ACCESS_PLATFORM = "platform";
    private static final String GLOBAL = "0|0|0|0";
    private static final String FLOW = "e.tenant_id|i.tenant_id|e.warehouse_id|w.shop_id";

    private static ReportsSource define(
        String key,
        String title,
        String unit,
        String access,
        boolean cached,
        String scope,
        String projection,
        String source
    ) {
        String[] parts = (scope + "|" + projection).split("\\|", -1);
        String[] names = {
            "tenant_id",
            "maker_id",
            "warehouse_id",
            "shop_id",
            "happened",
            "ref",
            "subject",
            "event_type",
            "area",
            "amount",
            "note",
            "entity",
        };
        if (parts.length != names.length) throw new IllegalStateException(key);
        var cols = new ArrayList<String>();
        for (int n = 0; n < parts.length; n++) {
            var expr = parts[n];
            if (n < 4) expr = "COALESCE(" + expr + ",0)";
            if (n == 8) expr = "COALESCE(NULLIF(" + expr + ",''),'未知')";
            cols.add(expr + " AS " + names[n]);
        }
        return new ReportsSource(
            key,
            title,
            unit,
            access,
            cached,
            "SELECT " + String.join(",", cols) + " FROM " + source
        );
    }

    private static ReportsSource flow(String key, String title, String events) {
        return define(
            key,
            title,
            "件",
            "flow.read",
            true,
            FLOW,
            "e.created_at|i.serial|p.name|e.event_name|w.region|1|CONCAT_WS(' · ',w.name,b.batch_no,CONCAT('单据 ',e.shipment_id))|i.id",
            "flow_event e JOIN item i ON i.id=e.item_id " +
                ITEMS +
                " LEFT JOIN flow_warehouse w ON w.id=e.warehouse_id AND w.tenant_id=e.tenant_id WHERE e.event_name IN (" +
                events +
                ")"
        );
    }

    static final List<ReportsSource> ALL = List.of(
        define(
            "tenants",
            "新增企业",
            "家",
            ACCESS_PLATFORM,
            true,
            GLOBAL,
            "t.created_at|t.code|t.name|" + TYPE + "|''|1|IF(t.active,'启用','停用')|t.id",
            "tenant t"
        ),
        define(
            "plans",
            "当前套餐分布",
            "家",
            ACCESS_PLATFORM,
            false,
            GLOBAL,
            "s.started_at|t.code|t.name|s.plan_name|''|1|" + TYPE + "|t.id",
            "subscription s JOIN tenant t ON t.id=s.tenant_id"
        ),
        define(
            "seats",
            "启用席位",
            "席",
            ACCESS_PLATFORM,
            false,
            GLOBAL,
            "t.created_at|t.code|t.name|IF(u.role='ADMIN','管理员','普通员工')|''|COUNT(*)|'按企业创建日期筛选'|t.id",
            "app_user u JOIN tenant t ON t.id=u.tenant_id WHERE u.active=1 GROUP BY t.id,t.code,t.name,t.created_at,IF(u.role='ADMIN','管理员','普通员工')"
        ),
        define(
            "expiry",
            "订阅到期",
            "份",
            ACCESS_PLATFORM,
            false,
            GLOBAL,
            "g.ends_at|t.code|g.label|IF(g.ends_at<=UTC_TIMESTAMP(),'已到期','待到期')|''|1|t.name|g.id",
            "billing_grant g JOIN tenant t ON t.id=g.tenant_id WHERE g.ends_at IS NOT NULL AND g.revoked=0"
        ),
        define(
            "renew",
            "续费订单",
            "份",
            ACCESS_PLATFORM,
            true,
            GLOBAL,
            "o.paid_at|o.order_no|t.name|l.name|''|l.qty|'按入账日期统计'|o.id",
            "billing_line l JOIN billing_order o ON l.order_id=o.id JOIN tenant t ON t.id=o.tenant_id WHERE l.renew_id IS NOT NULL AND o.paid_at IS NOT NULL"
        ),
        define(
            "orders",
            "销售订单",
            "笔",
            ACCESS_PLATFORM,
            true,
            GLOBAL,
            "o.created_at|o.order_no|t.name|" + STATE + "|''|1|" + CHANNEL + "|o.id",
            "billing_order o JOIN tenant t ON t.id=o.tenant_id"
        ),
        define(
            "cash",
            "确认实收",
            "元",
            "platform.finance",
            true,
            GLOBAL,
            "o.paid_at|o.order_no|t.name|" + CHANNEL + "|''|o.total_cents|'订单确认到账金额，退款单列'|o.id",
            "billing_order o JOIN tenant t ON t.id=o.tenant_id WHERE o.paid_at IS NOT NULL"
        ),
        define(
            "refund",
            "完成退款",
            "元",
            "platform.finance",
            true,
            GLOBAL,
            "f.completed_at|o.order_no|t.name|" + CHANNEL + "|''|f.amount_cents|'含多收款退回'|f.id",
            "billing_refund f JOIN billing_order o ON o.id=f.order_id JOIN tenant t ON t.id=f.tenant_id WHERE f.status='DONE'"
        ),
        define(
            "available",
            "制码余额",
            "个",
            ACCESS_PLATFORM,
            false,
            GLOBAL,
            "t.created_at|t.code|t.name|IF(m.resource='UNIT','单品','物流码')|''|m.credited-m.held-m.spent|CONCAT('预占 ',m.held,' · 已用 ',m.spent)|t.id",
            "billing_balance m JOIN tenant t ON t.id=m.tenant_id"
        ),
        define(
            "usage",
            "制码消耗",
            "个",
            ACCESS_PLATFORM,
            true,
            GLOBAL,
            "m.created_at|m.ref|t.name|IF(m.resource='UNIT','单品','物流码')|''|m.spent_delta|'按扣减日期统计'|m.id",
            "billing_movement m JOIN tenant t ON t.id=m.tenant_id WHERE m.spent_delta>0"
        ),
        define(
            "credit",
            "额度消耗",
            "个",
            "billing.read",
            true,
            "m.tenant_id|0|0|0",
            "m.created_at|m.ref|IF(m.resource='UNIT','单品','物流码')|IF(m.resource='UNIT','单品','物流码')|''|m.spent_delta|CONCAT('变更后余额 ',m.available)|m.id",
            "billing_movement m WHERE m.spent_delta>0"
        ),
        define(
            "print",
            "标签交付",
            "套",
            "print.read",
            true,
            "o.tenant_id|o.tenant_id|0|0",
            "e.created_at|o.order_no|COALESCE(p.name,'物流标签')|COALESCE(b.batch_no,'独立物流')|b.origin|o.delivered|CONCAT('申领 ',o.quantity,' · 损耗 ',o.lost)|o.id",
            "print_event e JOIN print_order o ON o.id=e.order_id LEFT JOIN production_batch b ON b.id=o.batch_id LEFT JOIN product p ON p.id=b.product_id WHERE e.action IN ('确认交付','演示样单')"
        ),
        define(
            "waste",
            "印刷损耗",
            "套",
            "print.read",
            true,
            "o.tenant_id|o.tenant_id|0|0",
            "e.created_at|o.order_no|COALESCE(p.name,'物流标签')|COALESCE(b.batch_no,'独立物流')|b.origin|o.lost|CONCAT('申领 ',o.quantity,' · 交付 ',o.delivered)|o.id",
            "print_event e JOIN print_order o ON o.id=e.order_id LEFT JOIN production_batch b ON b.id=o.batch_id LEFT JOIN product p ON p.id=b.product_id WHERE e.action='确认交付' AND o.lost>0"
        ),
        define(
            "stock",
            "当前库存与库龄",
            "件",
            "flow.read",
            false,
            "s.holder_id|s.maker_id|s.warehouse_id|w.shop_id",
            "s.received_at|i.serial|p.name|" +
                STOCK_STATE +
                "|w.region|1|CONCAT_WS(' · ',m.name,w.name,p.sku,b.batch_no,CONCAT('入仓 ',GREATEST(0,TIMESTAMPDIFF(DAY,s.received_at,UTC_TIMESTAMP())),' 天'))|i.id",
            "flow_stock s JOIN item i ON i.id=s.item_id " +
                ITEMS +
                " JOIN tenant m ON m.id=s.maker_id JOIN flow_warehouse w ON w.id=s.warehouse_id LEFT JOIN (SELECT batch_id,MAX(id) id FROM flow_recall WHERE active=1 GROUP BY batch_id) r ON r.batch_id=b.id WHERE s.state NOT IN ('SOLD','LOST','SCRAPPED')"
        ),
        flow("output", "发货与调拨", "'发货','调拨发货','退回发货','短少补发'"),
        flow("input", "入库记录", "'生产入库','签收入库','收货待检','短少补收'"),
        flow("returns", "退货与收货差异", "'退回发货','拒收返运','到货拒收','短少待查','收货待检'"),
        flow("sales", "门店售出", "'门店售出'"),
        define(
            "pending",
            "未结收货差异",
            "件",
            "flow.read",
            false,
            "s.receiver_id|i.tenant_id|s.destination_id|w.shop_id",
            "c.created_at|i.serial|p.name|CASE c.kind WHEN 'CHECK' THEN '待检' WHEN 'SHORT' THEN '短少' ELSE '拒收' END|w.region|1|CONCAT_WS(' · ',w.name,b.batch_no)|i.id",
            "flow_case c JOIN flow_shipment s ON s.id=c.shipment_id JOIN item i ON i.id=c.item_id " +
                ITEMS +
                " JOIN flow_warehouse w ON w.id=s.destination_id WHERE c.state='OPEN'"
        ),
        define(
            "receiving",
            "待收货",
            "件",
            "flow.read",
            false,
            "s.receiver_id|l.maker_id|s.destination_id|w.shop_id",
            "s.sent_at|i.serial|p.name|'在途'|w.region|1|CONCAT_WS(' · ',w.name,b.batch_no,CONCAT('单据 ',s.id))|i.id",
            "flow_line l JOIN flow_shipment s ON s.id=l.shipment_id JOIN item i ON i.id=l.item_id " +
                ITEMS +
                " JOIN flow_warehouse w ON w.id=s.destination_id WHERE l.state='TRANSIT'"
        ),
        define(
            "efficiency",
            "签收耗时",
            "分钟",
            "flow.read",
            false,
            "s.receiver_id|l.maker_id|s.destination_id|w.shop_id",
            "l.received_at|i.serial|p.name|w.name|w.region|GREATEST(0,TIMESTAMPDIFF(MINUTE,s.sent_at,l.received_at))|b.batch_no|i.id",
            "flow_line l JOIN flow_shipment s ON s.id=l.shipment_id JOIN item i ON i.id=l.item_id " +
                ITEMS +
                " JOIN flow_warehouse w ON w.id=s.destination_id WHERE l.received_at IS NOT NULL AND l.state IN ('RECEIVED','CHECK') AND s.sent_at IS NOT NULL"
        ),
        define(
            "recall",
            "批次召回",
            "批次",
            "flow.read",
            false,
            "r.maker_id|r.maker_id|0|0",
            "r.created_at|b.batch_no|p.name|IF(r.active,'召回中','已结束')|b.origin|1|r.notice|b.id",
            "flow_recall r JOIN production_batch b ON b.id=r.batch_id JOIN product p ON p.id=b.product_id"
        ),
        define(
            "risk",
            "防窜货调查",
            "单",
            "flow.read",
            false,
            "r.maker_id|r.maker_id|0|0",
            "r.created_at|CONCAT('#',r.id)|d.name|CASE r.state WHEN 'OPEN' THEN '待核查' WHEN 'VIOLATION' THEN '确认违规' WHEN 'CLOSED' THEN '已关闭' WHEN 'PENDING' THEN '待审批' WHEN 'DENIED' THEN '已驳回' WHEN 'APPROVED' THEN '已通过' WHEN 'CANCELLED' THEN '已撤销' ELSE r.state END|r.region|1|CONCAT('关联 ',r.affected,' 件')|r.id",
            "flow_warning r JOIN tenant d ON d.id=r.dealer_id"
        ),
        define(
            "scans",
            "外码扫码",
            "次",
            "marketing.read",
            true,
            "v.tenant_id|v.tenant_id|0|0",
            "v.created_at|i.serial|p.name|b.batch_no|v.region|1|'按单品身份去重'|v.item_id",
            "scan_visit v JOIN item i ON i.id=v.item_id " + ITEMS + " WHERE v.kind='OUTER'"
        ),
        define(
            "coupons",
            "活动领券",
            "张",
            "marketing.read",
            true,
            "c.tenant_id|c.tenant_id|0|0",
            "c.created_at|i.serial|m.name|IF(c.used_at IS NULL,'未核销','已核销')|''|1|b.batch_no|c.id",
            "coupon c JOIN campaign m ON m.id=c.campaign_id JOIN item i ON i.id=c.item_id " + ITEMS
        ),
        define(
            "redeemed",
            "活动核销",
            "张",
            "marketing.read",
            true,
            "c.tenant_id|c.tenant_id|0|0",
            "c.used_at|i.serial|m.name|'已核销'|''|1|b.batch_no|c.id",
            "coupon c JOIN campaign m ON m.id=c.campaign_id JOIN item i ON i.id=c.item_id " +
                ITEMS +
                " WHERE c.used_at IS NOT NULL"
        ),
        define(
            "store",
            "本店核销",
            "张",
            "redeem",
            true,
            "c.store_id|c.tenant_id|0|0",
            "c.used_at|CONCAT('核销 #',c.id)|m.name|t.name|''|1|m.offer|c.id",
            "coupon c JOIN campaign m ON m.id=c.campaign_id JOIN tenant t ON t.id=c.tenant_id WHERE c.used_at IS NOT NULL"
        )
    );

    static ReportsSource find(String id) {
        return ALL.stream()
            .filter(v -> v.key.equals(id))
            .findFirst()
            .orElseThrow(Failure::missing);
    }

    boolean platform() {
        return access.startsWith("platform");
    }

    boolean money() {
        return "元".equals(unit);
    }

    Number value(long amount, long count) {
        if (money()) return java.math.BigDecimal.valueOf(amount, 2);
        if (key.equals("efficiency")) return count == 0 ? 0 : Math.round((10.0 * amount) / count) / 10.0;
        return amount;
    }
}

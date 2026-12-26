package com.icode;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.time.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v2/public")
class PublicScan {

    final Store store;
    final JdbcTemplate db;
    final BillingLedger ledger;
    final FlowPublic flow;
    final ObjectMapper json;

    PublicScan(Store store, BillingLedger ledger, FlowPublic flow, ObjectMapper json) {
        this.store = store;
        db = store.db;
        this.ledger = ledger;
        this.flow = flow;
        this.json = json;
    }

    record Scan(
        @NotBlank @Size(max = 64) String token,
        boolean inner,
        @Size(max = 80) String region,
        @Pattern(regexp = "[a-zA-Z0-9-]{32,64}") String holder,
        @Size(max = 48) String scratch,
        Long campaign
    ) {}

    private static long id(Map<String, Object> row, String field) {
        return ((Number) row.get(field)).longValue();
    }

    private static LocalDate today() {
        return LocalDate.now(ZoneId.of("Asia/Shanghai"));
    }

    private Map<String, Object> label(Scan in, boolean lock) {
        var rows = db.queryForList(
            """
                SELECT l.id,l.item_id,l.tenant_id,l.status,l.mode,l.kind,l.scratch_hash,i.batch_id,i.product_id,
                 o.name company,o.hotline,o.active FROM print_label l JOIN tenant o ON o.id=l.tenant_id
                 LEFT JOIN item i ON l.item_id=i.id WHERE
                 """ +
                (in.inner ? "l.inner_token" : "l.token") +
                "=?" +
                (lock ? " FOR UPDATE" : ""),
            in.token
        );
        return rows.isEmpty() ? null : rows.getFirst();
    }

    private List<Map<String, Object>> offers(Map<String, Object> label, String holder) {
        long tenant = id(label, "tenant_id");
        boolean enabled = ledger.feature(tenant, "MARKETING");
        var now = today();
        var rows = db.queryForList(
            """
            SELECT c.id,c.name,c.offer,c.expires_on,
             CASE WHEN v.used_at IS NOT NULL THEN 'USED'
                  WHEN c.expires_on<? THEN 'EXPIRED'
                  WHEN v.id IS NOT NULL THEN 'CLAIMED'
                  WHEN c.active=0 OR ?=0 OR c.ends_on<? THEN 'CLOSED' ELSE 'OPEN' END status,
             IF(v.holder_hash=? AND v.used_at IS NULL AND c.expires_on>=?,v.code,NULL) voucher
            FROM campaign c LEFT JOIN coupon v ON v.campaign_id=c.id AND v.item_id=?
            WHERE c.tenant_id=? AND c.product_id=? AND (c.batch_id IS NULL OR c.batch_id=?)
            AND ((c.active AND c.starts_on<=? AND ?=1) OR v.id IS NOT NULL)
            ORDER BY c.id DESC LIMIT 30""",
            now,
            enabled,
            now,
            holder == null ? null : PrintSecrets.hash(holder),
            now,
            label.get("item_id"),
            tenant,
            label.get("product_id"),
            label.get("batch_id"),
            now,
            enabled
        );
        for (var c : rows) {
            // Partner sharing covers business accounts. Only the store's explicitly published
            // redemption instructions are suitable for an anonymous shopper.
            var points = redemptionPoints(tenant, id(c, "id"));
            c.put(
                "stores",
                points
                    .stream()
                    .filter(s -> !s.isBlank())
                    .distinct()
                    .toList()
            );
            c.put("availableStores", points.size());
            if (points.isEmpty() && "OPEN".equals(c.get("status"))) c.put("status", "CLOSED");
        }
        return rows;
    }

    private List<String> redemptionPoints(long tenant, long campaign) {
        return db.queryForList(
            """
            SELECT COALESCE(NULLIF(TRIM(t.public_name),''),CONCAT('授权门店 #',t.id))
            FROM campaign_store s JOIN tenant t ON s.store_id=t.id
            JOIN flow_partner p ON p.dealer_id=t.id AND p.maker_id=? AND p.state='ACTIVE'
            WHERE s.campaign_id=? AND t.kind='STORE' AND t.active ORDER BY t.id
            """,
            String.class,
            tenant,
            campaign
        );
    }

    @PostMapping("/scan")
    @Transactional
    public Map<String, Object> scan(@RequestBody @Valid Scan in) throws Exception {
        var l = label(in, false);
        if (l == null) {
            if (in.inner) throw Failure.missing();
            var old = store.one(
                """
                SELECT p.name,p.sku,t.name company,IF(q.active,'LEGACY','VOID') status
                FROM qr_code q JOIN product p ON q.product_id=p.id JOIN tenant t ON q.tenant_id=t.id
                WHERE q.token=? AND t.active""",
                in.token
            );
            return old;
        }
        var result = new LinkedHashMap<String, Object>();
        result.put("status", l.get("status"));
        if (l.get("item_id") == null) return Map.of("status", "LOGISTICS");
        long item = id(l, "item_id"),
            tenant = id(l, "tenant_id");
        var trace = flow.trace(item);
        boolean recall = Boolean.TRUE.equals(trace.get("recalled"));
        if (recall) {
            result.put("recall", trace.get("recall"));
            return result;
        }
        if (!"ACTIVE".equals(l.get("status"))) return result;
        if (!Boolean.TRUE.equals(l.get("active"))) return Map.of("status", "SUSPENDED");
        var data = store.one(
            """
            SELECT p.name,p.sku,r.brand,r.spec,r.ingredients,r.description,b.batch_no,b.produced_on,b.expires_on,
              b.origin,b.materials,b.quality FROM production_batch b JOIN product p ON b.product_id=p.id
              LEFT JOIN print_product r ON r.product_id=p.id WHERE b.id=? AND b.tenant_id=?""",
            l.get("batch_id"),
            tenant
        );
        var versions = db.queryForList(
            """
            SELECT design FROM page_version WHERE tenant_id=? AND state='LIVE' AND
             ((scope_type='BRAND' AND target=?) OR (scope_type='PRODUCT' AND target=?) OR (scope_type='BATCH' AND target=?))
            ORDER BY FIELD(scope_type,'BATCH','PRODUCT','BRAND'),id DESC LIMIT 1""",
            String.class,
            tenant,
            data.get("brand"),
            l.get("product_id").toString(),
            l.get("batch_id").toString()
        );
        Set<String> shown = new HashSet<>(List.of("hero", "product", "batch", "journey", "benefit", "contact"));
        if (!versions.isEmpty()) {
            var design = json.readValue(versions.getFirst(), Marketing.Design.class);
            shown.clear();
            for (var card : design.cards()) shown.add(card.type());
            result.put("design", design);
        }
        if (!shown.contains("quality")) data.keySet().removeAll(List.of("materials", "quality"));
        if (!shown.contains("batch")) data
            .keySet()
            .removeAll(List.of("batch_no", "produced_on", "expires_on", "origin"));
        if (!shown.contains("product")) data.keySet().removeAll(List.of("ingredients", "spec", "description", "sku"));
        if (shown.contains("journey")) result.put("history", trace.get("history"));
        if (shown.contains("contact")) result.put("hotline", l.get("hotline"));
        result.put("company", l.get("company"));
        result.put("mode", l.get("mode"));
        result.putAll(data);
        if (shown.contains("benefit") && !"SINGLE".equals(l.get("mode"))) result.put("offers", offers(l, in.holder));
        String region = in.region == null ? "" : in.region.trim();
        db.update(
            "INSERT INTO scan_visit(tenant_id,item_id,label_id,kind,region) VALUES(?,?,?,?,?)",
            tenant,
            item,
            l.get("id"),
            in.inner ? "INNER" : "OUTER",
            region
        );
        flow.observe(item, region);
        result.put(
            "scans",
            db.queryForObject("SELECT COUNT(*) FROM scan_visit WHERE item_id=? AND kind='OUTER'", Long.class, item)
        );
        return result;
    }

    @PostMapping("/claim")
    @Transactional
    public Map<String, Object> claim(@RequestBody @Valid Scan in) {
        var l = label(in, true);
        if (
            l == null ||
            in.holder == null ||
            in.campaign == null ||
            !"ACTIVE".equals(l.get("status")) ||
            !Boolean.TRUE.equals(l.get("active"))
        ) throw Failure.conflict("标签无效或已更换");
        if (
            !(in.inner && "INNER".equals(l.get("mode"))) &&
            !("SCRATCH".equals(l.get("mode")) && PrintSecrets.matches(in.scratch, (String) l.get("scratch_hash")))
        ) throw Failure.conflict("请扫描包装内的二维码或核对刮层验证码");
        long item = id(l, "item_id"),
            tenant = id(l, "tenant_id");
        if (Boolean.TRUE.equals(flow.trace(item).get("recalled"))) throw Failure.conflict("该批次已召回");
        if (!ledger.feature(tenant, "MARKETING")) throw Failure.conflict("活动暂停");
        var now = today();
        store.one(
            """
            SELECT id FROM campaign WHERE id=? AND tenant_id=? AND product_id=? AND (batch_id IS NULL OR batch_id=?)
            AND active AND ? BETWEEN starts_on AND ends_on FOR UPDATE""",
            in.campaign,
            tenant,
            l.get("product_id"),
            l.get("batch_id"),
            now
        );
        if (
            db.queryForObject(
                "SELECT COUNT(*) FROM coupon WHERE campaign_id=? AND item_id=?",
                Integer.class,
                in.campaign,
                item
            ) >
            0
        ) throw Failure.conflict("这件商品已领过本活动的优惠券");
        if (redemptionPoints(tenant, in.campaign).isEmpty()) throw Failure.conflict("该活动暂无可核销门店");
        String code = PrintSecrets.code(20);
        db.update(
            "INSERT INTO coupon(tenant_id,campaign_id,item_id,code,holder_hash) VALUES(?,?,?,?,?)",
            tenant,
            in.campaign,
            item,
            code,
            PrintSecrets.hash(in.holder)
        );
        return Map.of("voucher", code);
    }
}

@org.springframework.stereotype.Component
@org.springframework.core.annotation.Order(70)
@org.springframework.context.annotation.Profile("!worker")
@org.springframework.boot.autoconfigure.condition.ConditionalOnProperty(name = "demo.enabled", havingValue = "true")
class MarketingDemo implements org.springframework.boot.ApplicationRunner {

    final Store store;

    MarketingDemo(Store store) {
        this.store = store;
    }

    @Transactional
    public void run(org.springframework.boot.ApplicationArguments args) {
        var db = store.db;
        if (db.update("INSERT IGNORE INTO portal_init(name) VALUES('offers')") == 0) return;
        for (var p : db.queryForList(
            "SELECT t.id,p.id product FROM tenant t JOIN product p ON p.tenant_id=t.id WHERE t.code='SONGYU' AND p.sku IN ('SY-001','SY-002')"
        )) {
            long id = store.insert(
                """
                INSERT INTO campaign(tenant_id,name,product_id,offer,starts_on,ends_on,expires_on)
                VALUES(?,'松屿门店礼遇',?,'消费满 100 元减 20 元',CURDATE(),CURDATE()+INTERVAL 60 DAY,CURDATE()+INTERVAL 90 DAY)""",
                p.get("id"),
                p.get("product")
            );
            db.update("INSERT INTO campaign_store SELECT ?,id FROM tenant WHERE code IN ('STORE1','STORE2')", id);
        }
    }
}

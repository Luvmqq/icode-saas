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
@RequestMapping("/api/v2/marketing")
class Marketing {

    final Gate gate;
    final Store store;
    final JdbcTemplate db;
    final ObjectMapper json;

    Marketing(Gate gate, ObjectMapper json) {
        this.gate = gate;
        this.store = gate.store;
        this.db = store.db;
        this.json = json;
    }

    private Account maker(String action) {
        var a = gate.require("marketing." + action);
        store.one("SELECT id FROM tenant WHERE id=? AND kind='MAKER'", a.tenantId);
        if (!gate.allowed(a, "marketing." + action, a.tenantId, 0, 0)) throw Gate.forbidden();
        return a;
    }

    @GetMapping
    Map<String, Object> summary() {
        var a = maker("read");
        long t = a.tenantId;
        return Map.of(
            "products",
            db.queryForList(
                """
                SELECT p.id,p.name,p.sku,q.brand,q.spec,COALESCE(q.mode,'SINGLE') mode,q.ingredients,q.description FROM product p
                LEFT JOIN print_product q ON p.id=q.product_id WHERE p.tenant_id=? ORDER BY p.id DESC""",
                t
            ),
            "batches",
            db.queryForList(
                """
                SELECT b.id,b.product_id,b.batch_no,b.produced_on,b.expires_on,b.origin,b.materials,b.quality,
                (SELECT l.token FROM print_label l JOIN item i ON i.id=l.item_id WHERE i.batch_id=b.id AND l.status='ACTIVE' ORDER BY l.id LIMIT 1) token
                FROM production_batch b WHERE b.tenant_id=? ORDER BY b.id DESC""",
                t
            ),
            "stores",
            db.queryForList(
                """
                SELECT o.id,COALESCE(NULLIF(TRIM(o.public_name),''),IF(p.share_name,o.name,CONCAT('授权门店 #',o.id))) name,
                    TRIM(o.public_name) AS publicName FROM tenant o JOIN flow_partner p ON p.dealer_id=o.id
                WHERE p.maker_id=? AND o.kind='STORE' AND o.active AND p.state='ACTIVE'""",
                t
            ),
            "versions",
            db.queryForList(
                "SELECT id,scope_type,target,state,created_at,published_at FROM page_version WHERE tenant_id=? ORDER BY id DESC",
                t
            ),
            "campaigns",
            db.queryForList(
                """
                SELECT c.*,p.name product,(SELECT COUNT(*) FROM coupon WHERE campaign_id=c.id) claimed,
                 (SELECT COUNT(*) FROM coupon WHERE campaign_id=c.id AND used_at IS NOT NULL) redeemed,
                 (SELECT GROUP_CONCAT(store_id) FROM campaign_store WHERE campaign_id=c.id) stores
                FROM campaign c JOIN product p ON p.id=c.product_id WHERE c.tenant_id=? ORDER BY c.id DESC""",
                t
            ),
            "history",
            db.queryForList(
                """
                SELECT c.id,p.name,i.serial,c.created_at,c.used_at,c.store_id FROM coupon c
                JOIN campaign p ON p.id=c.campaign_id JOIN item i ON i.id=c.item_id WHERE c.tenant_id=? ORDER BY c.id DESC LIMIT 300""",
                t
            )
        );
    }

    record Card(
        @NotNull @Pattern(regexp = "hero|product|batch|quality|journey|benefit|contact|text|image") String type,
        @NotNull @Size(max = 60) String title,
        @NotNull @Size(max = 500) String text,
        @NotNull @Size(max = 700000) String image
    ) {}

    record Design(
        @NotNull @Pattern(regexp = "#[a-fA-F0-9]{6}") String color,
        @Min(0) @Max(32) int radius,
        @NotEmpty @Size(max = 18) List<@NotNull @Valid Card> cards
    ) {}

    record Draft(
        @NotNull @Pattern(regexp = "BRAND|PRODUCT|BATCH") String scope,
        @NotBlank @Size(max = 100) String target,
        @Valid @NotNull Design design
    ) {}

    @PostMapping("/pages")
    @Transactional
    public Map<String, Long> draft(@RequestBody @Valid Draft in) throws Exception {
        var a = maker("write");
        String check = switch (in.scope) {
            case "BRAND" -> "SELECT product_id FROM print_product WHERE tenant_id=? AND brand=?";
            case "PRODUCT" -> "SELECT id FROM product WHERE tenant_id=? AND CAST(id AS CHAR)=?";
            default -> "SELECT id FROM production_batch WHERE tenant_id=? AND CAST(id AS CHAR)=?";
        };
        store.one(check, a.tenantId, in.target);
        for (var card : in.design.cards) {
            if (
                !card.image.isEmpty() && !card.image.matches("data:image/(png|jpeg|webp);base64,[a-zA-Z0-9+/=]+")
            ) throw Failure.conflict("请上传 PNG、JPG 或 WebP 图片");
        }
        String text = json.writeValueAsString(in.design);
        if (text.length() > 2000000) throw Failure.conflict("请压缩图片后再保存");
        return Map.of(
            "id",
            store.insert(
                "INSERT INTO page_version(tenant_id,scope_type,target,design,state,creator) VALUES(?,?,?,?,'DRAFT',?)",
                a.tenantId,
                in.scope,
                in.target,
                text,
                a.id
            )
        );
    }

    @GetMapping("/pages/{id}")
    Design detail(@PathVariable long id) throws Exception {
        var a = maker("read");
        return json.readValue(
            (String) store
                .one("SELECT design FROM page_version WHERE id=? AND tenant_id=?", id, a.tenantId)
                .get("design"),
            Design.class
        );
    }

    @PostMapping("/pages/{id}/{action}")
    @Transactional
    public void publish(@PathVariable long id, @PathVariable String action) {
        var a = maker("write");
        store.lockTenant(a.tenantId);
        var v = store.one("SELECT * FROM page_version WHERE tenant_id=? AND id=? FOR UPDATE", a.tenantId, id);
        if ("withdraw".equals(action)) {
            if (
                db.update("UPDATE page_version SET state='HISTORY' WHERE id=? AND state='LIVE'", id) != 1
            ) throw Failure.conflict("当前版本未发布");
            return;
        }
        if (!"publish".equals(action)) throw Failure.missing();
        db.update(
            "UPDATE page_version SET state='HISTORY' WHERE tenant_id=? AND scope_type=? AND target=? AND state='LIVE'",
            a.tenantId,
            v.get("scope_type"),
            v.get("target")
        );
        db.update("UPDATE page_version SET state='LIVE',published_at=NOW() WHERE id=?", id);
    }

    record Activity(
        @NotBlank @Size(max = 80) String name,
        @NotBlank @Size(max = 160) String offer,
        long product,
        Long batch,
        @NotNull LocalDate starts,
        @NotNull LocalDate ends,
        @NotNull LocalDate expires,
        @NotEmpty Set<@NotNull Long> stores
    ) {}

    @PostMapping("/campaigns")
    @Transactional
    public Map<String, Long> create(@RequestBody @Valid Activity in) {
        var a = maker("write");
        long t = a.tenantId;
        if (in.ends.isBefore(in.starts) || in.expires.isBefore(in.ends)) throw Failure.conflict("请检查发放和使用日期");
        store.one(
            "SELECT product_id FROM print_product WHERE tenant_id=? AND product_id=? AND mode IN ('INNER','SCRATCH')",
            t,
            in.product
        );
        if (in.batch != null) store.one(
            "SELECT id FROM production_batch WHERE tenant_id=? AND product_id=? AND id=?",
            t,
            in.product,
            in.batch
        );
        long id = store.insert(
            "INSERT INTO campaign(tenant_id,name,product_id,batch_id,offer,starts_on,ends_on,expires_on) VALUES(?,?,?,?,?,?,?,?)",
            t,
            in.name,
            in.product,
            in.batch,
            in.offer,
            in.starts,
            in.ends,
            in.expires
        );
        for (long shop : in.stores) {
            store.one(
                "SELECT p.id FROM flow_partner p JOIN tenant o ON p.dealer_id=o.id WHERE o.kind='STORE' AND o.active AND p.maker_id=? AND p.dealer_id=? AND p.state='ACTIVE'",
                t,
                shop
            );
            db.update("INSERT INTO campaign_store VALUES(?,?)", id, shop);
        }
        return Map.of("id", id);
    }

    @PostMapping("/campaigns/{id}/toggle")
    @Transactional
    public void toggle(@PathVariable long id) {
        if (
            db.update(
                "UPDATE campaign SET active=NOT active WHERE tenant_id=? AND id=?",
                maker("write").tenantId,
                id
            ) !=
            1
        ) throw Failure.missing();
    }

    record RedemptionPoint(@NotNull @Size(max = 90) @Pattern(regexp = "[^\\p{Cntrl}]*") String publicName) {}

    private Account shopManager() {
        Account a = gate.require("org.manage");
        gate.require("redeem");
        if (
            !"STORE".equals(db.queryForObject("SELECT kind FROM tenant WHERE id=?", String.class, a.tenantId))
        ) throw Gate.forbidden();
        return a;
    }

    @GetMapping("/redemption-point")
    RedemptionPoint point() {
        var a = shopManager();
        return new RedemptionPoint(
            db.queryForObject("SELECT public_name FROM tenant WHERE id=?", String.class, a.tenantId)
        );
    }

    @PutMapping("/redemption-point")
    @Transactional
    public RedemptionPoint updatePoint(@RequestBody @Valid RedemptionPoint input) {
        var a = shopManager();
        store.lockTenant(a.tenantId);
        String name = input.publicName.strip();
        db.update("UPDATE tenant SET public_name=? WHERE id=? AND kind='STORE'", name, a.tenantId);
        gate.audit(a, a.tenantId, "STORE_REDEMPTION_POINT", "兑换点展示信息", name.isEmpty() ? "撤下" : "公开");
        return new RedemptionPoint(name);
    }

    @GetMapping("/redemptions")
    List<Map<String, Object>> log() {
        var a = gate.require("redeem");
        return db
            .queryForList(
                """
                SELECT c.id,c.used_at,c.tenant_id,p.name,p.offer,u.name operator_name FROM coupon c
                JOIN campaign p ON c.campaign_id=p.id JOIN app_user u ON u.id=c.operator_id WHERE c.store_id=? ORDER BY c.used_at DESC LIMIT 300
                """,
                a.tenantId
            )
            .stream()
            .filter(r -> gate.allowed(a, "redeem", ((Number) r.get("tenant_id")).longValue(), 0, 0))
            .toList();
    }

    record Voucher(@NotBlank @Size(max = 48) String code) {}

    @PostMapping("/redeem")
    @Transactional
    public Map<String, Object> redeem(@RequestBody @Valid Voucher input) {
        var a = gate.require("redeem");
        var r = store.one(
            """
            SELECT c.id,c.used_at,c.tenant_id,p.name,p.offer,p.expires_on, i.batch_id FROM coupon c
            JOIN campaign p ON p.id=c.campaign_id JOIN item i ON i.id=c.item_id
            JOIN campaign_store s ON s.campaign_id=p.id AND s.store_id=?
            JOIN flow_partner fp ON fp.maker_id=p.tenant_id AND fp.dealer_id=s.store_id AND fp.state='ACTIVE'
            WHERE c.code=? FOR UPDATE""",
            a.tenantId,
            input.code.trim().toUpperCase(Locale.ROOT)
        );
        if (!gate.allowed(a, "redeem", ((Number) r.get("tenant_id")).longValue(), 0, 0)) throw Gate.forbidden();
        if (r.get("used_at") != null) throw Failure.conflict("该券已核销");
        if (
            ((java.sql.Date) r.get("expires_on")).toLocalDate().isBefore(LocalDate.now(ZoneId.of("Asia/Shanghai")))
        ) throw Failure.conflict("该券已过期");
        if (
            db.queryForObject(
                "SELECT COUNT(*) FROM flow_recall WHERE batch_id=? AND active=1",
                Integer.class,
                r.get("batch_id")
            ) >
            0
        ) throw Failure.conflict("召回商品暂停核销");
        if (
            db.update(
                "UPDATE coupon SET store_id=?,operator_id=?,used_at=NOW() WHERE id=? AND used_at IS NULL",
                a.tenantId,
                a.id,
                r.get("id")
            ) !=
            1
        ) throw Failure.conflict("该券已核销");
        return Map.of("id", r.get("id"), "offer", r.get("offer"), "name", r.get("name"));
    }
}

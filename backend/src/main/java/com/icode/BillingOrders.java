package com.icode;

import static com.icode.BillingLedger.number;
import static com.icode.Failure.conflict;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.time.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class BillingOrders {

    private final Store store;
    private final JdbcTemplate db;
    private final BillingLedger ledger;
    private static final ZoneId CONTRACT_ZONE = ZoneId.of("Asia/Shanghai");
    private static final Set<String> MODULES = Set.of("TRACE", "MARKETING", "REPORTS");

    BillingOrders(Store store, BillingLedger ledger) {
        this.store = store;
        this.db = store.db;
        this.ledger = ledger;
    }

    record Offer(
        @NotBlank @Size(max = 90) String name,
        @NotNull @Pattern(regexp = "PERMANENT|SUBSCRIPTION|SEAT|QUOTA|FEATURE") String kind,
        @NotNull @Size(max = 360) String description,
        @Min(1) @Max(100000000) long priceCents,
        @Min(0) @Max(120) int months,
        @NotNull @Size(max = 250) @Pattern(
            regexp = "(?:[A-Z][A-Z0-9_]{0,29}(?:,[A-Z][A-Z0-9_]{0,29})*)?"
        ) String features,
        @Min(0) @Max(10000) int admins,
        @Min(0) @Max(10000) int employees,
        @Min(0) @Max(100000000) int units,
        @Min(0) @Max(100000000) int logistics,
        boolean requiresService,
        boolean active,
        int version
    ) {}

    record Item(
        @Min(1) long offerId,
        @Min(1) @Max(100) int qty,
        @Min(1) int version,
        @Min(1) @Max(100000000) Long priceCents,
        @Positive Long renewId
    ) {}

    record Cart(@NotNull @Size(max = 40) List<@Valid @NotNull Item> items) {}

    record Checkout(
        @NotBlank @Pattern(regexp = "[a-zA-Z0-9_-]{8,64}") String requestId,
        @NotBlank @Pattern(regexp = "WECHAT|ALIPAY|BANK") String channel,
        @NotEmpty @Size(max = 40) List<@NotNull @Valid Item> items,
        @Positive Long tenantId,
        @Size(max = 100) String contractNo,
        LocalDate startDate
    ) {}

    record Receipt(String orderNo, String channel, String tradeNo, long cents) {}

    static final String COLUMNS = """
        SELECT id,name,kind,description,price_cents AS priceCents,months,features,
        admins,employees,units,logistics,requires_service AS requiresService,active,version FROM billing_offer
        """;

    void history(Long order, Long actor, String action, String note) {
        db.update(
            "INSERT INTO billing_history(order_id,actor_id,action,note) VALUES(?,?,?,?)",
            order,
            actor,
            action,
            note
        );
    }

    @Transactional
    public long saveOffer(Long id, Offer p, long actor) {
        boolean seats = p.admins + p.employees > 0,
            codes = p.units + p.logistics > 0,
            funcs = !p.features.isBlank();
        if (funcs) {
            List<String> modules = List.of(p.features.split(","));
            if (!MODULES.containsAll(modules) || new HashSet<>(modules).size() != modules.size()) throw new Failure(
                400,
                "请选择可售功能，每项仅限一次"
            );
        }
        boolean valid = switch (p.kind) {
            case "PERMANENT" -> p.months == 0 && (seats || funcs);
            case "SUBSCRIPTION" -> p.months > 0 && (seats || funcs);
            case "FEATURE" -> funcs && !seats && !codes;
            case "SEAT" -> seats && !funcs && !codes;
            case "QUOTA" -> codes && !seats && !funcs && p.months == 0;
            default -> false;
        };
        if (!valid || (!codes && p.requiresService)) throw new Failure(
            400,
            "请检查商品类型、期限及权益配置。永久额度包不能设置期限"
        );
        if (id == null) {
            id = store.insert(
                """
                INSERT INTO billing_offer(name,kind,description,price_cents,months,features,admins,employees,
                units,logistics,requires_service,active) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                p.name.trim(),
                p.kind,
                p.description,
                p.priceCents,
                p.months,
                p.features,
                p.admins,
                p.employees,
                p.units,
                p.logistics,
                p.requiresService,
                p.active
            );
        } else {
            int updated = db.update(
                """
                UPDATE billing_offer SET name=?,kind=?,description=?,price_cents=?,months=?,features=?,
                admins=?,employees=?,units=?,logistics=?,requires_service=?,active=?,version=version+1
                WHERE id=? AND version=? AND kind=?
                """,
                p.name.trim(),
                p.kind,
                p.description,
                p.priceCents,
                p.months,
                p.features,
                p.admins,
                p.employees,
                p.units,
                p.logistics,
                p.requiresService,
                p.active,
                id,
                p.version,
                p.kind
            );
            if (updated != 1) throw conflict("商品已更新，请刷新后再编辑");
        }
        history(null, actor, "维护商品", id + " · " + p.name + (p.active ? " · 上架" : " · 下架"));
        return id;
    }

    @Transactional
    public long checkout(Account actor, Checkout input, boolean sales) {
        if (
            sales && (input.tenantId == null || input.contractNo == null || input.contractNo.isBlank())
        ) throw new Failure(400, "请选择签约企业并填写合同号");
        if (
            !sales &&
            (input.tenantId != null || input.contractNo != null || input.startDate != null || actor.tenantId == null)
        ) throw new Failure(403, "企业自助订单不能指定其他企业或修改合同");
        long tenant = sales ? input.tenantId : actor.tenantId;
        var company = store.one("SELECT active FROM tenant WHERE id=? FOR UPDATE", tenant);
        if (!Boolean.TRUE.equals(company.get("active"))) throw conflict("企业服务已停用");
        var duplicate = db.queryForList(
            "SELECT id FROM billing_order WHERE tenant_id=? AND actor_id=? AND request_id=?",
            Long.class,
            tenant,
            actor.id,
            input.requestId
        );
        if (!duplicate.isEmpty()) return duplicate.getFirst();
        if (
            input.startDate != null &&
            (input.startDate.isBefore(LocalDate.now(CONTRACT_ZONE)) ||
                input.startDate.isAfter(LocalDate.now(CONTRACT_ZONE).plusYears(5)))
        ) throw new Failure(400, "合同生效日期超出范围");
        long total = 0;
        var snapshots = new LinkedHashMap<Long, Map<String, Object>>();
        for (Item line : input.items.stream().sorted(Comparator.comparingLong(Item::offerId)).toList()) {
            if (snapshots.containsKey(line.offerId)) throw new Failure(400, "同一商品请合并数量");
            var p = store.one(COLUMNS + " WHERE id=? AND active=1 FOR UPDATE", line.offerId);
            if (number(p, "version") != line.version) throw conflict("商品价格或配置已变更，请重新核对购物车");
            if (!sales && line.priceCents != null) throw new Failure(403, "不允许修改销售价格");
            long price = line.priceCents == null ? number(p, "priceCents") : line.priceCents;
            if (line.renewId != null) {
                var prev = store.one(
                    """
                    SELECT g.id,l.qty FROM billing_grant g JOIN billing_line l ON g.line_id=l.id
                    WHERE g.tenant_id=? AND g.id=? AND g.revoked=0 AND g.ends_at IS NOT NULL AND l.offer_id=?
                    """,
                    tenant,
                    line.renewId,
                    line.offerId
                );
                if (number(p, "months") == 0 || number(prev, "qty") != line.qty) throw conflict(
                    "续费需保留原购买数量并选择周期商品"
                );
            }
            if (
                List.of("PERMANENT", "SUBSCRIPTION", "FEATURE").contains(p.get("kind")) && line.qty != 1
            ) throw new Failure(400, "服务或功能包单次限购一份");
            p.put("qty", line.qty);
            p.put("renewId", line.renewId);
            p.put("priceCents", price);
            total += price * line.qty;
            snapshots.put(line.offerId, p);
        }
        if (total > 1_000_000_000L) throw conflict("订单金额超限，请拆单");
        long id = store.insert(
            """
            INSERT INTO billing_order(order_no,tenant_id,actor_id,request_id,source,channel,status,total_cents,contract_no,start_date)
            VALUES(?,?,?,?,?,?,'PENDING',?,?,?)
            """,
            "PI" + UUID.randomUUID().toString().replace("-", "").substring(0, 28),
            tenant,
            actor.id,
            input.requestId,
            sales ? "SALES" : "SELF",
            input.channel,
            total,
            sales ? input.contractNo.trim() : "",
            input.startDate
        );
        for (var p : snapshots.values()) {
            db.update(
                """
                INSERT INTO billing_line(order_id,offer_id,name,kind,version,qty,price_cents,months,features,admins,employees,
                units,logistics,requires_service,renew_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                id,
                p.get("id"),
                p.get("name"),
                p.get("kind"),
                p.get("version"),
                p.get("qty"),
                p.get("priceCents"),
                p.get("months"),
                p.get("features"),
                p.get("admins"),
                p.get("employees"),
                p.get("units"),
                p.get("logistics"),
                p.get("requiresService"),
                p.get("renewId")
            );
        }
        if (!sales && input.items.stream().noneMatch(item -> item.renewId != null)) db.update(
            "DELETE FROM billing_cart WHERE tenant_id=? AND actor_id=?",
            tenant,
            actor.id
        );
        history(id, actor.id, sales ? "销售代下单" : "企业下单", sales ? input.contractNo.trim() : "");
        return id;
    }

    private void activate(long tenant, long id) {
        var lines = db.queryForList(
            """
            SELECT l.*,GREATEST(UTC_TIMESTAMP(),COALESCE(DATE_SUB(o.start_date,INTERVAL 8 HOUR),UTC_TIMESTAMP())) AS validFrom
            FROM billing_line l JOIN billing_order o ON o.id=l.order_id WHERE l.order_id=?
            """,
            id
        );
        for (var line : lines) {
            String from = line.get("validFrom").toString();
            if (line.get("renew_id") != null) {
                from = db.queryForObject(
                    """
                    SELECT CAST(GREATEST(CAST(? AS DATETIME),COALESCE(MAX(g.ends_at),UTC_TIMESTAMP())) AS CHAR)
                    FROM billing_grant g JOIN billing_line l ON l.id=g.line_id
                    WHERE g.tenant_id=? AND g.revoked=0 AND l.offer_id=?
                    """,
                    String.class,
                    from,
                    tenant,
                    line.get("offer_id")
                );
            }
            long qty = number(line, "qty"),
                months = number(line, "months");
            db.update(
                """
                INSERT INTO billing_grant(tenant_id,line_id,label,kind,features,admins,employees,units,logistics,
                requires_service,starts_at,ends_at)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,IF(?=0,NULL,DATE_ADD(CAST(? AS DATETIME),INTERVAL ? MONTH)))
                """,
                tenant,
                line.get("id"),
                line.get("name"),
                line.get("kind"),
                line.get("features"),
                number(line, "admins") * qty,
                number(line, "employees") * qty,
                number(line, "units") * qty,
                number(line, "logistics") * qty,
                line.get("requires_service"),
                from,
                months,
                from,
                months
            );
        }
        ledger.prepare(tenant);
    }

    @Transactional
    public String receive(Receipt r, Long actor, String note) {
        if (
            r.orderNo == null || r.tradeNo == null || r.tradeNo.isBlank() || r.tradeNo.length() > 96 || r.cents < 1
        ) throw new Failure(400, "收款信息不完整");
        var order = store.one("SELECT * FROM billing_order WHERE order_no=? FOR UPDATE", r.orderNo);
        long id = number(order, "id"),
            tenant = number(order, "tenant_id");
        var prev = db.queryForList(
            "SELECT order_id,amount_cents,status FROM billing_receipt WHERE channel=? AND trade_no=?",
            r.channel,
            r.tradeNo
        );
        if (!prev.isEmpty()) {
            var p = prev.getFirst();
            if (number(p, "order_id") != id || number(p, "amount_cents") != r.cents) throw conflict(
                "该收款流水已用于其他订单或金额不一致"
            );
            return p.get("status").toString();
        }
        if (!r.channel.equals("BANK") && !r.channel.equals(order.get("channel"))) throw conflict(
            "订单支付渠道不匹配"
        );
        boolean applies =
            List.of("PENDING", "REVIEW").contains(order.get("status")) && number(order, "total_cents") == r.cents;
        String status = applies ? "APPLIED" : "EXCESS";
        db.update(
            """
            INSERT INTO billing_receipt(order_id,tenant_id,channel,trade_no,amount_cents,status,actor_id,note)
            VALUES(?,?,?,?,?,?,?,?)
            """,
            id,
            tenant,
            r.channel,
            r.tradeNo,
            r.cents,
            status,
            actor,
            note
        );
        if (applies) {
            // Serialize activations before computing the next term, including two concurrent renewal payments.
            store.lockTenant(tenant);
            db.update("UPDATE billing_order SET status='PAID',paid_at=CURRENT_TIMESTAMP WHERE id=?", id);
            activate(tenant, id);
        }
        history(id, actor, applies ? "到账并登记权益" : "异常收款待复核", r.channel + " · " + r.tradeNo);
        return status;
    }
}

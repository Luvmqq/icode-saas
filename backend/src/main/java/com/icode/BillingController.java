package com.icode;

import static com.icode.BillingFinance.*;
import static com.icode.BillingLedger.number;
import static com.icode.BillingOrders.*;
import static com.icode.Failure.conflict;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.*;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

@RestController
@Profile("!worker")
@RequestMapping("/api/v2/billing")
public class BillingController {

    private final Gate gate;
    private final BillingOrders orders;
    private final BillingLedger ledger;
    private final BillingFinance finance;
    private final BillingGateway provider;
    private final Store store;
    private final JdbcTemplate db;
    private final ObjectMapper json;
    private final Environment env;

    BillingController(
        Gate gate,
        BillingOrders orders,
        BillingFinance finance,
        BillingGateway provider,
        Store store,
        ObjectMapper json,
        Environment env,
        BillingLedger ledger
    ) {
        this.gate = gate;
        this.ledger = ledger;
        this.orders = orders;
        this.finance = finance;
        this.provider = provider;
        this.store = store;
        this.db = store.db;
        this.json = json;
        this.env = env;
    }

    @GetMapping("/catalog")
    List<Map<String, Object>> catalog() {
        gate.require("platform.plans");
        return db.queryForList(COLUMNS + " ORDER BY active DESC,id DESC");
    }

    @PostMapping("/catalog")
    Map<String, Long> create(@Valid @RequestBody Offer offer) {
        var a = gate.require("platform.plans");
        return Map.of("id", orders.saveOffer(null, offer, a.id));
    }

    @PutMapping("/catalog/{id}")
    Map<String, Long> edit(@PathVariable long id, @Valid @RequestBody Offer offer) {
        var a = gate.require("platform.plans");
        return Map.of("id", orders.saveOffer(id, offer, a.id));
    }

    List<Map<String, Object>> products() {
        return db.queryForList(COLUMNS + " WHERE active=1 ORDER BY id");
    }

    @GetMapping("/shop")
    Map<String, Object> shop() throws Exception {
        var a = gate.require("billing.write");
        var cart = db.queryForList(
            "SELECT contents FROM billing_cart WHERE tenant_id=? AND actor_id=?",
            String.class,
            a.tenantId,
            a.id
        );
        return Map.of(
            "offers",
            products(),
            "cart",
            cart.isEmpty() ? new Cart(List.of()) : json.readValue(cart.getFirst(), Cart.class),
            "sandbox",
            provider.sandbox()
        );
    }

    @PutMapping("/cart")
    void cart(@Valid @RequestBody Cart cart) throws Exception {
        var a = gate.require("billing.write");
        String data = json.writeValueAsString(cart);
        db.update(
            """
            INSERT INTO billing_cart(tenant_id,actor_id,contents) VALUES(?,?,?) ON DUPLICATE KEY UPDATE contents=?
            """,
            a.tenantId,
            a.id,
            data,
            data
        );
    }

    @GetMapping("/assets")
    Map<String, Object> assets() {
        long tenant = gate.require("billing.read").tenantId;
        return Map.of(
            "balances",
            ledger.balances(tenant),
            "grants",
            db.queryForList(
                """
                SELECT g.id,g.label,g.kind,g.features,g.admins,g.employees,g.units,g.logistics,
                  g.requires_service AS requiresService,g.starts_at AS startsAt,g.ends_at AS endsAt,
                  CASE WHEN g.revoked=1 THEN 'VOID' WHEN g.starts_at>UTC_TIMESTAMP() THEN 'FUTURE'
                    WHEN g.ends_at<=UTC_TIMESTAMP() THEN 'EXPIRED' ELSE 'ACTIVE' END AS status,
                  o.order_no AS orderNo,l.offer_id AS offerId,l.qty,p.active,p.version,p.price_cents AS priceCents
                FROM billing_grant g LEFT JOIN billing_line l ON g.line_id=l.id
                LEFT JOIN billing_order o ON o.id=l.order_id LEFT JOIN billing_offer p ON p.id=l.offer_id
                WHERE g.tenant_id=? ORDER BY g.id DESC
                """,
                tenant
            ),
            "movements",
            db.queryForList(
                """
                SELECT m.id,m.resource,m.ref,m.action,m.credit_delta AS creditDelta,m.held_delta AS heldDelta,
                    m.spent_delta AS spentDelta,m.available,m.created_at AS createdAt,o.order_no AS orderNo
                FROM billing_movement m LEFT JOIN billing_grant g ON m.tenant_id=g.tenant_id AND m.ref=CONCAT('GRANT-',g.id)
                LEFT JOIN billing_line l ON l.id=g.line_id LEFT JOIN billing_order o ON o.id=l.order_id
                WHERE m.tenant_id=? ORDER BY m.id DESC LIMIT 250
                """,
                tenant
            ),
            "bonus",
            Map.of("admins", ledger.bonus(tenant, "ADMIN_SEAT"), "employees", ledger.bonus(tenant, "EMPLOYEE_SEAT"))
        );
    }

    private static final String LIST = """
        SELECT o.id,o.order_no AS orderNo,o.tenant_id AS tenantId,t.name AS company,o.total_cents AS totalCents,
          o.status,o.channel,o.source,o.contract_no AS contractNo,o.start_date AS startDate,
          o.created_at AS createdAt,o.paid_at AS paidAt,i.status AS invoiceStatus,
          (SELECT GROUP_CONCAT(CONCAT(l.name,' × ',l.qty) ORDER BY l.id SEPARATOR '、')
              FROM billing_line l WHERE l.order_id=o.id) AS items,
          (SELECT f.status FROM billing_refund f WHERE f.order_id=o.id
              AND f.status IN ('REVIEW','PROCESSING') ORDER BY f.id DESC LIMIT 1) AS refundStatus,
          EXISTS(SELECT 1 FROM billing_receipt r WHERE r.order_id=o.id AND r.status='EXCESS') AS hasExcess
        FROM billing_order o JOIN tenant t ON t.id=o.tenant_id LEFT JOIN billing_invoice i ON i.order_id=o.id
        """;

    @GetMapping("/orders")
    Map<String, Object> list() {
        var a = gate.require("billing.read");
        return Map.of(
            "orders",
            db.queryForList(LIST + " WHERE o.tenant_id=? ORDER BY o.id DESC", a.tenantId),
            "sandbox",
            provider.sandbox()
        );
    }

    @PostMapping("/orders")
    Map<String, Long> buy(@Valid @RequestBody Checkout input) {
        return Map.of("id", orders.checkout(gate.require("billing.write"), input, false));
    }

    @GetMapping("/sales")
    Map<String, Object> sales() {
        gate.require("platform.sales");
        return Map.of(
            "orders",
            db.queryForList(LIST + " WHERE o.source='SALES' ORDER BY o.id DESC"),
            "tenants",
            db.queryForList("SELECT id,name,code FROM tenant WHERE active=1 ORDER BY id DESC"),
            "offers",
            products(),
            "sandbox",
            provider.sandbox()
        );
    }

    @PostMapping("/sales")
    Map<String, Long> salesOrder(@Valid @RequestBody Checkout input) {
        return Map.of("id", orders.checkout(gate.require("platform.sales"), input, true));
    }

    @GetMapping("/finance")
    Map<String, Object> financeList() {
        gate.require("platform.finance");
        var receipts = db.queryForList(
            """
            SELECT r.id,r.order_id AS orderId,o.order_no AS orderNo,t.name AS company,r.channel,
              r.trade_no AS tradeNo,r.amount_cents AS amountCents,r.status,r.matched_at AS matchedAt,r.created_at AS createdAt
            FROM billing_receipt r JOIN billing_order o ON r.order_id=o.id JOIN tenant t ON t.id=r.tenant_id
            ORDER BY r.id DESC
            """
        );
        return Map.of(
            "orders",
            db.queryForList(LIST + " ORDER BY o.id DESC"),
            "receipts",
            receipts,
            "sandbox",
            provider.sandbox()
        );
    }

    private Map<String, Object> lookup(long id, String view) {
        return switch (view) {
            case "finance" -> {
                gate.require("platform.finance");
                yield store.one(LIST + " WHERE o.id=?", id);
            }
            case "sales" -> {
                gate.require("platform.sales");
                yield store.one(LIST + " WHERE o.id=? AND source='SALES'", id);
            }
            case "enterprise" -> store.one(
                LIST + " WHERE o.id=? AND o.tenant_id=?",
                id,
                gate.require("billing.read").tenantId
            );
            default -> throw Failure.missing();
        };
    }

    @GetMapping("/orders/{id}")
    Map<String, Object> detail(@PathVariable long id, @RequestParam(defaultValue = "enterprise") String view) {
        var data = lookup(id, view);
        data.put("sandbox", provider.sandbox());
        data.put(
            "lines",
            db.queryForList(
                """
                SELECT name,kind,qty,price_cents AS priceCents,months,features,admins,employees,units,logistics,
                       requires_service AS requiresService,renew_id AS renewId
                  FROM billing_line WHERE order_id=? ORDER BY id
                """,
                id
            )
        );
        if (view.equals("sales")) return data;
        data.put(
            "receipts",
            db.queryForList(
                """
                SELECT id,channel,trade_no AS tradeNo,amount_cents AS amountCents,status,matched_at AS matchedAt,
                    created_at AS createdAt,note FROM billing_receipt WHERE order_id=? ORDER BY id DESC
                """,
                id
            )
        );
        data.put(
            "refunds",
            db.queryForList(
                """
                SELECT f.id,f.amount_cents AS amountCents,f.status,f.reason,f.result_ref AS resultRef,r.channel,
                    f.created_at AS createdAt,f.completed_at AS completedAt,r.trade_no AS tradeNo
                FROM billing_refund f JOIN billing_receipt r ON f.receipt_id=r.id WHERE f.order_id=? ORDER BY f.id DESC
                """,
                id
            )
        );
        data.put(
            "invoices",
            db.queryForList(
                """
                SELECT title,taxpayer,email,invoice_no AS invoiceNo,status,issued_at AS issuedAt
                FROM billing_invoice WHERE order_id=?
                """,
                id
            )
        );
        data.put(
            "files",
            db.queryForList(
                "SELECT id,purpose,mime,created_at AS createdAt FROM billing_file WHERE order_id=? ORDER BY id DESC",
                id
            )
        );
        data.put(
            "history",
            db.queryForList(
                """
                SELECT h.action,h.note,h.created_at AS createdAt,COALESCE(a.name,'支付平台') AS actor
                FROM billing_history h LEFT JOIN app_user a ON a.id=h.actor_id WHERE h.order_id=? ORDER BY h.id DESC
                """,
                id
            )
        );
        if ("BANK".equals(data.get("channel"))) data.put(
            "bank",
            env.getProperty(
                "billing.bank-details",
                provider.sandbox() ? "演示收款信息 · 请勿实际汇款" : "请联系平台财务获取对公账户"
            )
        );
        return data;
    }

    @GetMapping("/orders/{id}/files/{fileId}")
    ResponseEntity<byte[]> file(
        @PathVariable long id,
        @PathVariable long fileId,
        @RequestParam(defaultValue = "enterprise") String view
    ) {
        if ("sales".equals(view)) throw Gate.forbidden();
        lookup(id, view);
        var file = store.one("SELECT mime,content FROM billing_file WHERE id=? AND order_id=?", fileId, id);
        String mime = file.get("mime").toString();
        String ext = switch (mime) {
            case "image/jpeg" -> "jpg";
            case "image/png" -> "png";
            default -> "pdf";
        };
        return ResponseEntity.ok()
            .header("Content-Disposition", "attachment; filename=receipt-" + fileId + "." + ext)
            .header("Cache-Control", "private, no-store")
            .header("Content-Type", mime)
            .body((byte[]) file.get("content"));
    }

    @PostMapping("/orders/{id}/cancel")
    void cancel(@PathVariable long id) {
        finance.cancel(gate.require("billing.write"), id, false);
    }

    @PostMapping("/sales/{id}/cancel")
    void cancelSale(@PathVariable long id) {
        finance.cancel(gate.require("platform.sales"), id, true);
    }

    @PostMapping("/orders/{id}/wire")
    void wire(@PathVariable long id, @RequestParam MultipartFile file, @RequestParam String note) {
        finance.proof(gate.require("billing.write"), id, file, note);
    }

    @PostMapping("/finance/{id}/reject")
    void reject(@PathVariable long id, @Valid @RequestBody Memo reason) {
        finance.rejectProof(gate.require("platform.finance"), id, reason);
    }

    @PostMapping("/finance/{id}/receipt")
    Map<String, String> receiveWire(@PathVariable long id, @Valid @RequestBody Wire wire) {
        return Map.of("status", finance.receipt(gate.require("platform.finance"), id, wire));
    }

    @PostMapping("/orders/{id}/invoice")
    void invoice(@PathVariable long id, @Valid @RequestBody Invoice input) {
        finance.invoice(gate.require("billing.write"), id, input);
    }

    @PostMapping("/finance/{id}/invoice")
    void issue(@PathVariable long id, @RequestParam String invoiceNo, @RequestParam MultipartFile file) {
        finance.issueInvoice(gate.require("platform.finance"), id, invoiceNo, file);
    }

    @PostMapping("/finance/{id}/reverse")
    void reverse(@PathVariable long id, @Valid @RequestBody Memo memo) {
        finance.voidInvoice(gate.require("platform.finance"), id, memo);
    }

    @PostMapping("/orders/{id}/refund")
    Map<String, Long> requestRefund(@PathVariable long id, @Valid @RequestBody Memo memo) {
        return Map.of("id", finance.requestRefund(gate.require("billing.write"), id, memo));
    }

    @PostMapping("/finance/receipts/{id}/return")
    Map<String, Long> refundExtra(@PathVariable long id, @Valid @RequestBody Memo memo) {
        return Map.of("id", finance.refundExtra(gate.require("platform.finance"), id, memo));
    }

    @PostMapping("/finance/refunds/{id}/review")
    void review(@PathVariable long id, @Valid @RequestBody Decision decision) {
        finance.approve(gate.require("platform.finance"), id, decision);
    }

    @PostMapping("/finance/refunds/{id}/pay")
    Map<String, String> remit(@PathVariable long id, @Valid @RequestBody Remit request) {
        var a = gate.require("platform.finance");
        var r = finance.pending(id);
        String channel = r.get("channel").toString();
        String ref = request.resultRef();
        if (!"BANK".equals(channel)) {
            ref = provider.sandbox()
                ? "SIM-R-" + id
                : provider.refund(
                      channel,
                      r.get("trade_no").toString(),
                      number(r, "amount_cents"),
                      "ICR" + id,
                      request.query()
                  );
            if (ref == null) return Map.of("status", "PROCESSING");
        }
        finance.complete(a, id, ref);
        return Map.of("status", "DONE");
    }

    record Sheet(@NotEmpty @Size(max = 500) List<@NotNull @Valid Statement> rows) {}

    @PostMapping("/finance/reconcile")
    List<Map<String, Object>> check(@Valid @RequestBody Sheet input) {
        return finance.reconcile(gate.require("platform.finance"), input.rows);
    }

    private Map<String, Object> online(long id) {
        var a = gate.require("billing.write");
        var row = store.one("SELECT * FROM billing_order WHERE id=? AND tenant_id=?", id, a.tenantId);
        if ("BANK".equals(row.get("channel"))) throw conflict("请选择对公转账流程");
        return row;
    }

    @PostMapping("/orders/{id}/pay")
    Map<String, String> prepay(@PathVariable long id) {
        var o = online(id);
        if (!"PENDING".equals(o.get("status"))) throw conflict("请刷新订单状态");
        return Map.of(
            "code",
            provider.prepay(o.get("channel").toString(), o.get("order_no").toString(), number(o, "total_cents"))
        );
    }

    @PostMapping("/orders/{id}/query")
    Map<String, String> query(@PathVariable long id) {
        var o = online(id);
        var receipt = provider.query(o.get("channel").toString(), o.get("order_no").toString());
        return Map.of("status", orders.receive(receipt, null, "商户主动查单"));
    }

    @PostMapping("/orders/{id}/simulate")
    Map<String, String> simulate(@PathVariable long id) {
        if (!provider.sandbox()) throw Failure.missing();
        var o = online(id);
        var receipt = new Receipt(
            o.get("order_no").toString(),
            o.get("channel").toString(),
            "SIM-" + id,
            number(o, "total_cents")
        );
        return Map.of("status", orders.receive(receipt, gate.require("billing.write").id, "模拟收款"));
    }

    @PostMapping(value = "/notify/wechat", consumes = "application/json")
    ResponseEntity<Void> wx(HttpServletRequest req, @RequestBody String raw) {
        orders.receive(provider.wxNotification(req, raw), null, "微信支付通知");
        return ResponseEntity.noContent().build();
    }

    @PostMapping(value = "/notify/alipay", consumes = "application/x-www-form-urlencoded", produces = "text/plain")
    String ali(HttpServletRequest req) {
        orders.receive(provider.aliNotification(req), null, "支付宝通知");
        return "success";
    }
}

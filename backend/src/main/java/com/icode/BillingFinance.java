package com.icode;

import static com.icode.BillingLedger.number;
import static com.icode.Failure.conflict;

import jakarta.validation.constraints.*;
import java.io.IOException;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

@Service
public class BillingFinance {

    private final BillingOrders orders;
    private final JdbcTemplate db;
    private final Store store;

    private final BillingLedger ledger;

    BillingFinance(BillingOrders orders, Store store, BillingLedger ledger) {
        this.orders = orders;
        this.db = store.db;
        this.store = store;
        this.ledger = ledger;
    }

    record Invoice(
        @NotBlank @Size(max = 120) String title,
        @NotBlank @Pattern(regexp = "[A-Z0-9-]{8,40}") String taxpayer,
        @NotBlank @Email @Size(max = 160) String email
    ) {}

    record Memo(@NotBlank @Size(max = 200) String note) {}

    record Wire(
        @NotBlank @Pattern(regexp = "[a-zA-Z0-9_-]{4,96}") String tradeNo,
        @Min(1) @Max(1000000000) long amountCents,
        @NotNull @Size(max = 180) String note
    ) {}

    record Decision(boolean approve, @NotBlank @Size(max = 180) String note) {}

    record Remit(@Size(max = 90) String resultRef, boolean query) {}

    record Statement(
        @NotBlank @Pattern(regexp = "BANK|WECHAT|ALIPAY") String channel,
        @NotBlank @Size(max = 96) String tradeNo,
        @Min(1) long amountCents
    ) {}

    private Map<String, Object> lock(long id) {
        return store.one("SELECT * FROM billing_order WHERE id=? FOR UPDATE", id);
    }

    private Map<String, Object> own(long id, Account a) {
        if (a.tenantId == null) throw Failure.missing();
        return store.one("SELECT * FROM billing_order WHERE id=? AND tenant_id=? FOR UPDATE", id, a.tenantId);
    }

    private void saveFile(long id, String purpose, MultipartFile file) {
        if (file == null || file.isEmpty() || file.getSize() > 2 * 1024 * 1024) throw new Failure(
            400,
            "请上传不超过 2 MB 的 PDF、JPG 或 PNG 文件"
        );
        try {
            byte[] b = file.getBytes();
            String mime;
            if (b.length >= 5 && b[0] == '%' && b[1] == 'P' && b[2] == 'D' && b[3] == 'F' && b[4] == '-') mime =
                "application/pdf";
            else if (b.length >= 8 && b[0] == (byte) 137 && b[1] == 'P' && b[2] == 'N' && b[3] == 'G') mime =
                "image/png";
            else if (b.length >= 3 && b[0] == (byte) 255 && b[1] == (byte) 216 && b[2] == (byte) 255) mime =
                "image/jpeg";
            else throw new Failure(400, "只接受 PDF、JPG 或 PNG 文件");
            if (purpose.equals("INVOICE") && !mime.equals("application/pdf")) throw new Failure(
                400,
                "电子发票请上传 PDF"
            );
            db.update(
                "INSERT INTO billing_file(order_id,purpose,mime,content) VALUES(?,?,?,?)",
                id,
                purpose,
                mime,
                b
            );
        } catch (IOException e) {
            throw new Failure(400, "无法读取上传文件");
        }
    }

    @Transactional
    public void cancel(Account a, long id, boolean sales) {
        var o = sales ? lock(id) : own(id, a);
        if (!"PENDING".equals(o.get("status")) || (sales && !"SALES".equals(o.get("source")))) throw conflict(
            "仅可取消未支付且未提交审核的订单"
        );
        db.update("UPDATE billing_order SET status='CANCELLED' WHERE id=?", id);
        orders.history(id, a.id, "取消订单", "如有在途款项，到账后转财务复核");
    }

    @Transactional
    public void proof(Account a, long id, MultipartFile file, String note) {
        var o = own(id, a);
        if (!"PENDING".equals(o.get("status")) || !"BANK".equals(o.get("channel"))) throw conflict(
            "订单无法提交汇款凭证"
        );
        if (note == null || note.isBlank() || note.length() > 180) throw new Failure(400, "请填写付款单位及转账附言");
        saveFile(id, "WIRE", file);
        db.update("UPDATE billing_order SET status='REVIEW' WHERE id=?", id);
        orders.history(id, a.id, "提交汇款凭证", note);
    }

    @Transactional
    public void rejectProof(Account a, long id, Memo reason) {
        if (!"REVIEW".equals(lock(id).get("status"))) throw conflict("订单不在审核中");
        db.update("UPDATE billing_order SET status='PENDING' WHERE id=?", id);
        orders.history(id, a.id, "退回凭证", reason.note);
    }

    @Transactional
    public String receipt(Account a, long id, Wire wire) {
        var o = lock(id);
        return orders.receive(
            new BillingOrders.Receipt(o.get("order_no").toString(), "BANK", wire.tradeNo, wire.amountCents),
            a.id,
            wire.note
        );
    }

    @Transactional
    public void invoice(Account a, long id, Invoice invoice) {
        long tenant = number(own(id, a), "tenant_id");
        var o = lock(id);
        if (!"PAID".equals(o.get("status")) || hasPending(id)) throw conflict("订单未付款或正在退款");
        if (
            db.queryForObject("SELECT COUNT(*) FROM billing_invoice WHERE order_id=?", Long.class, id) > 0
        ) throw conflict("订单已申请开票");
        db.update(
            """
            INSERT INTO billing_invoice(order_id,tenant_id,title,taxpayer,email,status)
            VALUES(?,?,?,?,?,'REQUESTED')
            """,
            id,
            tenant,
            invoice.title.trim(),
            invoice.taxpayer,
            invoice.email
        );
        orders.history(id, a.id, "申请发票", invoice.title);
    }

    @Transactional
    public void issueInvoice(Account a, long id, String invoiceNo, MultipartFile file) {
        if (!"PAID".equals(lock(id).get("status")) || hasPending(id)) throw conflict("收款或退款状态已变化");
        if (!invoiceNo.matches("[A-Za-z0-9-]{4,60}")) throw new Failure(400, "请核对发票号码");
        if (
            db.update(
                """
                UPDATE billing_invoice SET status='ISSUED',invoice_no=?,issued_at=CURRENT_TIMESTAMP
                WHERE order_id=? AND status='REQUESTED'
                """,
                invoiceNo,
                id
            ) !=
            1
        ) throw conflict("发票申请状态已变化");
        saveFile(id, "INVOICE", file);
        orders.history(id, a.id, "已上传电子发票", invoiceNo);
    }

    @Transactional
    public void voidInvoice(Account a, long id, Memo reason) {
        lock(id);
        if (
            db.update("UPDATE billing_invoice SET status='VOID' WHERE order_id=? AND status='ISSUED'", id) != 1
        ) throw conflict("请核对原发票状态");
        orders.history(id, a.id, "发票已冲红", reason.note);
    }

    private boolean hasPending(long order) {
        return db.queryForObject(
            """
            SELECT EXISTS(SELECT 1 FROM billing_refund WHERE order_id=? AND status IN ('REVIEW','PROCESSING'))
            """,
            Boolean.class,
            order
        );
    }

    @Transactional
    public long requestRefund(Account a, long id, Memo reason) {
        var o = own(id, a);
        if (!"PAID".equals(o.get("status")) || hasPending(id)) throw conflict("该订单无法重复退款");
        long receipt = number(
            store.one("SELECT id FROM billing_receipt WHERE order_id=? AND status='APPLIED'", id),
            "id"
        );
        long refund = store.insert(
            """
            INSERT INTO billing_refund(order_id,tenant_id,receipt_id,amount_cents,status,reason,requested_by)
            VALUES(?,?,?,?,'REVIEW',?,?)
            """,
            id,
            a.tenantId,
            receipt,
            o.get("total_cents"),
            reason.note,
            a.id
        );
        orders.history(id, a.id, "申请整单退款", reason.note);
        return refund;
    }

    @Transactional
    public long refundExtra(Account a, long receipt, Memo reason) {
        var r = store.one("SELECT * FROM billing_receipt WHERE id=? AND status='EXCESS'", receipt);
        long id = number(r, "order_id");
        lock(id);
        if (
            db.update("UPDATE billing_receipt SET status='RETURNING' WHERE id=? AND status='EXCESS'", receipt) != 1
        ) throw conflict("该笔收款已处理");
        long refund = store.insert(
            """
            INSERT INTO billing_refund(order_id,tenant_id,receipt_id,amount_cents,status,reason,requested_by,approved_by)
            VALUES(?,?,?,?,'PROCESSING',?,?,?)
            """,
            id,
            r.get("tenant_id"),
            receipt,
            r.get("amount_cents"),
            reason.note,
            a.id,
            a.id
        );
        orders.history(id, a.id, "异常款项待原路退回", reason.note);
        return refund;
    }

    @Transactional
    public void approve(Account a, long refund, Decision decision) {
        var r = store.one("SELECT * FROM billing_refund WHERE id=? AND status='REVIEW' FOR UPDATE", refund);
        long id = number(r, "order_id");
        var o = lock(id);
        if (!"PAID".equals(o.get("status"))) throw conflict("订单无法退款");
        if (decision.approve) {
            if (
                db.queryForObject(
                    "SELECT COUNT(*) FROM billing_invoice WHERE order_id=? AND status='ISSUED'",
                    Long.class,
                    id
                ) >
                0
            ) throw conflict("已开票订单请先完成并登记冲红");
            ledger.revoke(number(o, "tenant_id"), id);
            db.update("UPDATE billing_order SET status='REFUNDING' WHERE id=?", id);
            db.update("UPDATE billing_invoice SET status='VOID' WHERE order_id=? AND status='REQUESTED'", id);
        }
        db.update(
            "UPDATE billing_refund SET status=?,approved_by=? WHERE id=?",
            decision.approve ? "PROCESSING" : "DENIED",
            a.id,
            refund
        );
        orders.history(id, a.id, decision.approve ? "同意退款并撤回权益" : "拒绝退款", decision.note);
    }

    Map<String, Object> pending(long refund) {
        return store.one(
            """
            SELECT f.*,r.trade_no,r.channel,r.status AS receiptStatus,o.order_no
            FROM billing_refund f JOIN billing_receipt r ON r.id=f.receipt_id JOIN billing_order o ON o.id=f.order_id
            WHERE f.id=? AND f.status='PROCESSING'
            """,
            refund
        );
    }

    @Transactional
    public void complete(Account a, long refund, String reference) {
        if (reference == null || !reference.matches("[a-zA-Z0-9_-]{4,100}")) throw new Failure(
            400,
            "请填写退款流水号"
        );
        var r = pending(refund);
        long id = number(r, "order_id");
        lock(id);
        if (
            db.update(
                """
                UPDATE billing_refund SET status='DONE',result_ref=?,completed_at=CURRENT_TIMESTAMP
                WHERE id=? AND status='PROCESSING'
                """,
                reference,
                refund
            ) !=
            1
        ) throw conflict("该退款已处理");
        if ("APPLIED".equals(r.get("receiptStatus"))) db.update(
            "UPDATE billing_order SET status='REFUNDED' WHERE id=?",
            id
        );
        db.update("UPDATE billing_receipt SET status='REFUNDED' WHERE id=?", r.get("receipt_id"));
        orders.history(id, a.id, "确认退款完成", reference);
    }

    @Transactional
    public List<Map<String, Object>> reconcile(Account a, List<Statement> sheet) {
        var results = new ArrayList<Map<String, Object>>();
        var seen = new HashSet<String>();
        for (var row : sheet) {
            var matched = db.queryForList(
                """
                SELECT id,order_id,amount_cents FROM billing_receipt WHERE channel=? AND trade_no=? FOR UPDATE
                """,
                row.channel,
                row.tradeNo
            );
            String result;
            long amount = 0;
            if (!seen.add(row.channel + "/" + row.tradeNo)) result = "重复行";
            else if (matched.isEmpty()) result = "系统无此收款";
            else {
                var r = matched.getFirst();
                amount = number(r, "amount_cents");
                if (amount == row.amountCents) {
                    result = "相符";
                    db.update("UPDATE billing_receipt SET matched_at=CURRENT_TIMESTAMP WHERE id=?", r.get("id"));
                } else result = "金额不符";
                orders.history(number(r, "order_id"), a.id, "核对流水", row.tradeNo + " · " + result);
            }
            results.add(
                Map.of(
                    "channel",
                    row.channel,
                    "tradeNo",
                    row.tradeNo,
                    "amountCents",
                    row.amountCents,
                    "systemCents",
                    amount,
                    "result",
                    result
                )
            );
        }
        return results;
    }
}

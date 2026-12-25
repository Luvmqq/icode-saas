package com.icode;

import com.alipay.api.AlipayClient;
import com.alipay.api.DefaultAlipayClient;
import com.alipay.api.internal.util.AlipaySignature;
import com.alipay.api.request.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.wechat.pay.java.core.RSAPublicKeyConfig;
import com.wechat.pay.java.core.notification.NotificationParser;
import com.wechat.pay.java.core.notification.RequestParam;
import com.wechat.pay.java.service.payments.model.Transaction;
import com.wechat.pay.java.service.payments.nativepay.NativePayService;
import com.wechat.pay.java.service.payments.nativepay.model.*;
import com.wechat.pay.java.service.refund.RefundService;
import com.wechat.pay.java.service.refund.model.AmountReq;
import com.wechat.pay.java.service.refund.model.CreateRequest;
import com.wechat.pay.java.service.refund.model.QueryByOutRefundNoRequest;
import jakarta.servlet.http.HttpServletRequest;
import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

/** Native QR checkout. Only authenticated provider results are passed to the order transaction. */
@Component
class BillingGateway {

    private final Environment env;
    private final ObjectMapper json;
    private volatile RSAPublicKeyConfig wx;
    private volatile AlipayClient ali;

    BillingGateway(Environment env, ObjectMapper json) {
        this.env = env;
        this.json = json;
    }

    boolean sandbox() {
        return (
            env.getProperty("demo.enabled", Boolean.class, false) &&
            env.getProperty("billing.sandbox", Boolean.class, false)
        );
    }

    private String required(String key) {
        if (env.getProperty("billing.sandbox", Boolean.class, false)) throw new Failure(503, "请核对支付环境配置");
        String v = env.getProperty("billing." + key, "").strip();
        if (v.isEmpty()) throw new Failure(503, "商户配置未就绪，请联系平台财务");
        return v;
    }

    private String notifyUrl(String service) {
        String base = required("public-url");
        if (!base.matches("https://[a-zA-Z0-9.:-]+/?")) throw new Failure(503, "收款通知地址未配置");
        return base.replaceFirst("/$", "") + "/api/v2/billing/notify/" + service;
    }

    private synchronized RSAPublicKeyConfig wx() {
        if (wx == null) wx = new RSAPublicKeyConfig.Builder()
            .merchantId(required("wx.merchant"))
            .merchantSerialNumber(required("wx.serial"))
            .privateKeyFromPath(required("wx.private-file"))
            .publicKeyFromPath(required("wx.public-file"))
            .publicKeyId(required("wx.public-id"))
            .apiV3Key(required("wx.api-key"))
            .build();
        return wx;
    }

    private String aliKey(String path) throws Exception {
        return Files.readString(Path.of(required(path))).replaceAll("-----[^-]+-----", "").replaceAll("\\s+", "");
    }

    private synchronized AlipayClient ali() throws Exception {
        if (ali == null) ali = new DefaultAlipayClient(
            "https://openapi.alipay.com/gateway.do",
            required("ali.app"),
            aliKey("ali.private-file"),
            "json",
            "UTF-8",
            aliKey("ali.public-file"),
            "RSA2"
        );
        return ali;
    }

    private static String yuan(long cents) {
        return BigDecimal.valueOf(cents, 2).toPlainString();
    }

    private static long cents(String amount) {
        return new BigDecimal(amount).movePointRight(2).longValueExact();
    }

    private static Failure unavailable() {
        return new Failure(502, "支付平台暂未确认，请核对商户配置或稍后查询原订单");
    }

    String prepay(String channel, String no, long price) {
        if (sandbox()) throw Failure.conflict("演示环境请使用测试收款");
        try {
            if (channel.equals("WECHAT")) {
                var request = new PrepayRequest();
                request.setAppid(required("wx.app"));
                request.setMchid(required("wx.merchant"));
                request.setNotifyUrl(notifyUrl("wechat"));
                request.setOutTradeNo(no);
                request.setDescription("iCode 企业服务");
                var amount = new Amount();
                amount.setCurrency("CNY");
                amount.setTotal(Math.toIntExact(price));
                request.setAmount(amount);
                return Objects.requireNonNull(
                    new NativePayService.Builder().config(wx()).build().prepay(request).getCodeUrl()
                );
            }
            if (!channel.equals("ALIPAY")) throw Failure.conflict("该订单不支持扫码支付");
            required("ali.seller");
            var request = new AlipayTradePrecreateRequest();
            request.setBizContent(
                json.writeValueAsString(
                    Map.of("out_trade_no", no, "total_amount", yuan(price), "subject", "iCode 企业服务")
                )
            );
            request.setNotifyUrl(notifyUrl("alipay"));
            var result = ali().execute(request);
            if (!result.isSuccess() || !no.equals(result.getOutTradeNo())) throw unavailable();
            return Objects.requireNonNull(result.getQrCode());
        } catch (Failure ex) {
            throw ex;
        } catch (Exception ex) {
            throw unavailable();
        }
    }

    private BillingOrders.Receipt wxReceipt(Transaction t) {
        if (
            !required("wx.app").equals(t.getAppid()) ||
            !required("wx.merchant").equals(t.getMchid()) ||
            t.getTradeState() != Transaction.TradeStateEnum.SUCCESS ||
            !"CNY".equals(t.getAmount().getCurrency())
        ) throw new Failure(400, "微信支付信息不匹配");
        return new BillingOrders.Receipt(t.getOutTradeNo(), "WECHAT", t.getTransactionId(), t.getAmount().getTotal());
    }

    BillingOrders.Receipt query(String channel, String no) {
        if (sandbox()) throw Failure.conflict("演示环境不连接真实商户");
        try {
            if (channel.equals("WECHAT")) {
                var q = new QueryOrderByOutTradeNoRequest();
                q.setMchid(required("wx.merchant"));
                q.setOutTradeNo(no);
                var result = new NativePayService.Builder().config(wx()).build().queryOrderByOutTradeNo(q);
                if (
                    !no.equals(result.getOutTradeNo()) || result.getTradeState() != Transaction.TradeStateEnum.SUCCESS
                ) throw Failure.conflict("微信支付暂未确认到账");
                return wxReceipt(result);
            }
            if (!channel.equals("ALIPAY")) throw Failure.conflict("请等待银行到账审核");
            var q = new AlipayTradeQueryRequest();
            q.setBizContent(json.writeValueAsString(Map.of("out_trade_no", no)));
            var result = ali().execute(q);
            if (
                !result.isSuccess() ||
                !no.equals(result.getOutTradeNo()) ||
                !List.of("TRADE_SUCCESS", "TRADE_FINISHED").contains(result.getTradeStatus())
            ) throw Failure.conflict("支付宝暂未确认到账");
            return new BillingOrders.Receipt(no, "ALIPAY", result.getTradeNo(), cents(result.getTotalAmount()));
        } catch (Failure ex) {
            throw ex;
        } catch (Exception ex) {
            throw unavailable();
        }
    }

    BillingOrders.Receipt wxNotification(HttpServletRequest req, String raw) {
        if (sandbox()) throw Failure.missing();
        try {
            var p = new RequestParam.Builder()
                .timestamp(req.getHeader("Wechatpay-Timestamp"))
                .nonce(req.getHeader("Wechatpay-Nonce"))
                .serialNumber(req.getHeader("Wechatpay-Serial"))
                .signature(req.getHeader("Wechatpay-Signature"))
                .body(raw)
                .build();
            var t = new NotificationParser(wx()).parse(p, Transaction.class);
            if (
                !"TRANSACTION.SUCCESS".equals(json.readTree(raw).path("event_type").asText())
            ) throw Failure.missing();
            return wxReceipt(t);
        } catch (Exception ex) {
            throw new Failure(400, "微信通知校验失败");
        }
    }

    BillingOrders.Receipt aliNotification(HttpServletRequest req) {
        if (sandbox()) throw Failure.missing();
        try {
            Map<String, String> params = new HashMap<>();
            for (var e : req.getParameterMap().entrySet()) {
                if (e.getValue().length != 1) throw Failure.missing();
                params.put(e.getKey(), e.getValue()[0]);
            }
            if (
                !"RSA2".equals(params.get("sign_type")) ||
                !AlipaySignature.rsaCheckV1(params, aliKey("ali.public-file"), "UTF-8", "RSA2") ||
                !required("ali.app").equals(params.get("app_id")) ||
                !required("ali.seller").equals(params.get("seller_id")) ||
                !List.of("TRADE_SUCCESS", "TRADE_FINISHED").contains(params.get("trade_status"))
            ) throw Failure.missing();
            return new BillingOrders.Receipt(
                params.get("out_trade_no"),
                "ALIPAY",
                params.get("trade_no"),
                cents(params.get("total_amount"))
            );
        } catch (Exception ex) {
            throw new Failure(400, "支付宝通知校验失败");
        }
    }

    // A retry always uses the same merchant refund number. An uncertain response never marks a refund done.
    String refund(String channel, String trade, long amount, String ref, boolean query) {
        if (sandbox() || channel.equals("BANK")) throw Failure.conflict("收款渠道不支持此操作");
        try {
            if ("WECHAT".equals(channel)) {
                var service = new RefundService.Builder().config(wx()).build();
                com.wechat.pay.java.service.refund.model.Refund result;
                if (query) {
                    var request = new QueryByOutRefundNoRequest();
                    request.setOutRefundNo(ref);
                    result = service.queryByOutRefundNo(request);
                } else {
                    var request = new CreateRequest();
                    request.setTransactionId(trade);
                    request.setOutRefundNo(ref);
                    var cents = new AmountReq();
                    cents.setCurrency("CNY");
                    cents.setTotal(amount);
                    cents.setRefund(amount);
                    request.setAmount(cents);
                    result = service.create(request);
                }
                if (
                    !trade.equals(result.getTransactionId()) ||
                    !ref.equals(result.getOutRefundNo()) ||
                    result.getAmount().getRefund() != amount
                ) throw unavailable();
                if ("PROCESSING".equals(result.getStatus().name())) return null;
                if (!"SUCCESS".equals(result.getStatus().name())) throw unavailable();
                return result.getRefundId();
            }
            if (!"ALIPAY".equals(channel)) throw unavailable();
            if (query) {
                var q = new AlipayTradeFastpayRefundQueryRequest();
                q.setBizContent(json.writeValueAsString(Map.of("trade_no", trade, "out_request_no", ref)));
                var r = ali().execute(q);
                if (
                    !r.isSuccess() ||
                    !trade.equals(r.getTradeNo()) ||
                    !ref.equals(r.getOutRequestNo()) ||
                    !"REFUND_SUCCESS".equals(r.getRefundStatus()) ||
                    cents(r.getRefundAmount()) != amount
                ) throw unavailable();
            } else {
                var q = new AlipayTradeRefundRequest();
                q.setBizContent(
                    json.writeValueAsString(
                        Map.of("trade_no", trade, "out_request_no", ref, "refund_amount", yuan(amount))
                    )
                );
                var r = ali().execute(q);
                if (
                    !r.isSuccess() || !trade.equals(r.getTradeNo()) || cents(r.getRefundFee()) != amount
                ) throw unavailable();
            }
            return ref;
        } catch (Failure ex) {
            throw ex;
        } catch (Exception ex) {
            throw unavailable();
        }
    }
}

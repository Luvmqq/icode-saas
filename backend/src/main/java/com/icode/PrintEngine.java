package com.icode;

import java.util.*;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
class PrintEngine {

    private final Store store;
    private final JdbcTemplate db;

    PrintEngine(Store store) {
        this.store = store;
        this.db = store.db;
    }

    void log(long tenant, long orderId, Long user, String action, String detail) {
        db.update(
            "INSERT INTO print_event(tenant_id,order_id,actor,action,detail) VALUES(?,?,?,?,?)",
            tenant,
            orderId,
            user,
            action,
            detail
        );
    }

    // Called within the transaction that reserves both resources. A print order is also its durable job.
    long create(
        long tenant,
        Long actor,
        String key,
        Long batch,
        String mode,
        int units,
        int cartons,
        int pallets,
        String site,
        String layout
    ) {
        String kind = units > 0 ? "UNIT" : cartons > 0 ? "CARTON" : "PALLET";
        long id = store.insert(
            """
            INSERT INTO print_order(tenant_id,actor,order_no,request_key,batch_id,kind,mode,
              units,cartons,pallets,quantity,site,layout)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
            """,
            tenant,
            actor,
            "WO-" + PrintSecrets.code(12),
            key,
            batch,
            kind,
            mode,
            units,
            cartons,
            pallets,
            units + cartons + pallets,
            site,
            layout
        );
        log(
            tenant,
            id,
            actor,
            "提交工单",
            "单品 " + units + " 件，箱标 " + cartons + " 张，托盘标 " + pallets + " 张"
        );
        return id;
    }

    @Transactional
    public boolean advance() {
        var ids = db.queryForList(
            """
            SELECT id FROM print_order WHERE status IN ('QUEUED','PRINTING')
            ORDER BY updated_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
            """,
            Long.class
        );
        if (ids.isEmpty()) return false;
        long id = ids.get(0);
        try {
            generate(id);
        } catch (RuntimeException problem) {
            throw new BatchFailure(id, problem);
        }
        return true;
    }

    // Each chunk commits its labels, scratch material and progress together. A crash rolls back the whole chunk.
    void generate(long id) {
        var order = store.one(
            """
            SELECT o.*,b.product_id FROM print_order o LEFT JOIN production_batch b
              ON b.id=o.batch_id AND b.tenant_id=o.tenant_id WHERE o.id=?
            """,
            id
        );
        long tenant = ((Number) order.get("tenant_id")).longValue();
        int from = (int) order.get("generated") + 1;
        int total = (int) order.get("quantity");
        int last = Math.min(total, from + 249);
        int units = (int) order.get("units");
        int cartons = (int) order.get("cartons");

        List<Object[]> items = new ArrayList<>();
        List<Object[]> labels = new ArrayList<>();
        List<Object[]> material = new ArrayList<>();
        StringBuilder manifest = new StringBuilder();
        String site = (String) order.get("site");
        for (int seq = from; seq <= last; seq++) {
            String kind = seq <= units ? "UNIT" : seq <= units + cartons ? "CARTON" : "PALLET";
            String mode = seq <= units ? (String) order.get("mode") : "SINGLE";
            String serial = null;
            if (seq <= units) {
                serial = order.get("order_no") + "-" + seq;
                items.add(new Object[] { tenant, order.get("product_id"), order.get("batch_id"), id, serial });
            }
            String outer = PrintSecrets.code(26);
            String inner = mode.equals("INNER") ? PrintSecrets.code(26) : null;
            String pin = mode.equals("SCRATCH") ? "S" + PrintSecrets.code(15) : null;
            labels.add(
                new Object[] {
                    tenant,
                    id,
                    seq,
                    serial,
                    kind,
                    mode,
                    outer,
                    inner,
                    pin == null ? null : PrintSecrets.hash(pin),
                }
            );
            if (pin != null) material.add(new Object[] { pin, outer, tenant });
            manifest
                .append(order.get("order_no"))
                .append(',')
                .append(seq)
                .append(',')
                .append(kind)
                .append(',')
                .append(serial == null ? "" : serial)
                .append(',')
                .append(site)
                .append("/s/")
                .append(outer)
                .append(',')
                .append(inner == null ? "" : site + "/i/" + inner)
                .append(',')
                .append(pin == null ? "" : pin)
                .append("\r\n");
        }
        if (!items.isEmpty()) db.batchUpdate(
            """
            INSERT INTO item(tenant_id,product_id,batch_id,order_id,serial) VALUES(?,?,?,?,?)
            """,
            items
        );
        db.batchUpdate(
            """
            INSERT INTO print_label(tenant_id,order_id,seq,item_id,kind,mode,token,inner_token,scratch_hash)
              VALUES(?,?,?,(SELECT id FROM item WHERE serial=?),?,?,?,?,?)
            """,
            labels
        );
        if (last > units) db.update(
            """
            UPDATE print_label SET container_id=id WHERE order_id=? AND seq BETWEEN ? AND ? AND item_id IS NULL
            """,
            id,
            from,
            last
        );
        if (!material.isEmpty()) db.batchUpdate(
            """
            INSERT INTO print_material(label_id,scratch_code) SELECT id,? FROM print_label WHERE token=? AND tenant_id=?
            """,
            material
        );
        db.update(
            "INSERT INTO print_file(order_id,start_seq,end_seq,content) VALUES(?,?,?,?)",
            id,
            from,
            last,
            manifest.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8)
        );
        db.update(
            "UPDATE print_order SET `generated`=?,status=? WHERE id=?",
            last,
            last == total ? "READY" : "PRINTING",
            id
        );
        if (last == total) log(tenant, id, null, "配码完成", total + " 套标签待确认");
    }

    static final class BatchFailure extends RuntimeException {

        final long id;

        BatchFailure(long id, Throwable cause) {
            super(cause);
            this.id = id;
        }
    }

    @Transactional
    public void failed(long id) {
        db.update(
            """
            UPDATE print_order SET status='FAILED',message='任务中断，可从已完成的位置继续'
            WHERE id=? AND status IN ('QUEUED','PRINTING')
            """,
            id
        );
    }

    void clearRawMaterial(long id) {
        db.update("DELETE FROM print_file WHERE order_id=?", id);
        db.update(
            """
            DELETE m FROM print_material m JOIN print_label l ON m.label_id=l.id WHERE l.order_id=?
            """,
            id
        );
    }
}

@Component
@Profile("worker")
class PrintWorker {

    private final PrintEngine engine;

    PrintWorker(PrintEngine engine) {
        this.engine = engine;
    }

    @Scheduled(fixedDelayString = "${icode.print-delay:450}")
    public void tick() {
        try {
            engine.advance();
        } catch (PrintEngine.BatchFailure ex) {
            LoggerFactory.getLogger(PrintWorker.class).error(
                "印刷工单 {} 处理失败，等待重试，异常类型 {}",
                ex.id,
                ex.getCause().getClass().getSimpleName()
            );
            engine.failed(ex.id);
        }
    }
}

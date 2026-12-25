package com.icode;

import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Public trace deliberately projects milestones only, never locations, operators, serials or shipment IDs. */
@Service
public class FlowPublic {

    private final JdbcTemplate db;
    private final Store store;

    FlowPublic(Store store) {
        this.store = store;
        this.db = store.db;
    }

    public Map<String, Object> trace(long itemId) {
        var result = new LinkedHashMap<String, Object>();
        var recalls = db.queryForList(
            """
            SELECT r.notice,r.contact,r.created_at AS since FROM flow_recall r
            JOIN item i ON i.batch_id=r.batch_id AND i.tenant_id=r.maker_id
            WHERE i.id=? AND r.active=1 ORDER BY r.id DESC LIMIT 1
            """,
            itemId
        );
        result.put("recalled", !recalls.isEmpty());
        if (!recalls.isEmpty()) {
            result.put("recall", recalls.getFirst());
            result.putAll(recalls.getFirst());
        }
        result.put(
            "history",
            db.queryForList(
                """
                SELECT event_name AS event,created_at AS time FROM flow_event
                WHERE item_id=? AND event_name IN ('生产入库','装箱','组托','发货','签收入库','检验合格','门店售出','召回隔离')
                ORDER BY id LIMIT 100
                """,
                itemId
            )
        );
        return result;
    }

    static boolean permitted(String regions, String region) {
        if (region == null || region.isBlank()) return true;
        for (String part : regions.split("[,，、;；]")) {
            String p = part.strip();
            if (!p.isBlank() && (p.equals("全国") || p.equals("*") || region.startsWith(p))) return true;
        }
        return false;
    }

    @Transactional
    public void observe(long itemId, String region) {
        if (region == null || region.isBlank() || region.length() > 80 || "未知".equals(region)) return;
        // Use the latest dispatch made by an authorized dealer. A visitor's location never blocks an action.
        var rows = db.queryForList(
            """
            SELECT p.id,i.batch_id FROM item i
            JOIN flow_line l ON l.item_id=i.id JOIN flow_shipment s ON s.id=l.shipment_id
            JOIN flow_policy p ON p.maker_id=i.tenant_id AND p.dealer_id=s.sender_id
                AND p.active=1 AND (p.product_id=0 OR p.product_id=i.product_id)
            WHERE i.id=? AND s.kind='SHIP' AND s.sent_at IS NOT NULL
            ORDER BY l.shipment_id DESC,p.product_id DESC,p.id DESC LIMIT 1
            """,
            itemId
        );
        if (rows.isEmpty()) return;
        Object id = rows.getFirst().get("id"),
            batch = rows.getFirst().get("batch_id");
        // Lock the policy alone. The visit already references the item and concurrent scans can share it.
        var active = db.queryForList("SELECT * FROM flow_policy WHERE id=? AND active=1 FOR UPDATE", id);
        if (active.isEmpty()) return;
        var policy = active.getFirst();
        if (permitted((String) policy.get("region"), region)) return;
        // The policy row above serializes scans. Keep the following reads current even if the public
        // scan transaction established an earlier snapshot before waiting for the policy lock.
        var cutoff = db.queryForObject(
            "SELECT TIMESTAMPADD(HOUR,-?,CURRENT_TIMESTAMP)",
            java.time.LocalDateTime.class,
            policy.get("hours_n")
        );
        var open = db.queryForList(
            """
            SELECT id FROM flow_warning WHERE policy_id=? AND batch_id=? AND region=?
                AND state='OPEN' ORDER BY id DESC LIMIT 1 FOR UPDATE
            """,
            Long.class,
            id,
            batch,
            region
        );
        Long current = open.isEmpty() ? null : open.getFirst();
        if (
            !db
                .queryForList(
                    """
                    SELECT id FROM flow_observation WHERE policy_id=? AND batch_id=? AND region=? AND item_id=?
                        AND (created_at>=? OR warning_id=?) LIMIT 1 FOR UPDATE
                    """,
                    Long.class,
                    id,
                    batch,
                    region,
                    itemId,
                    cutoff,
                    current
                )
                .isEmpty()
        ) return;
        db.update(
            "INSERT INTO flow_observation(policy_id,batch_id,item_id,region,warning_id) VALUES(?,?,?,?,?)",
            id,
            batch,
            itemId,
            region,
            current
        );
        if (current != null) {
            db.update("UPDATE flow_warning SET affected=affected+1 WHERE id=?", current);
            return;
        }
        int count = db.queryForObject(
            """
            SELECT COUNT(DISTINCT item_id) FROM flow_observation WHERE policy_id=? AND batch_id=?
                AND region=? AND warning_id IS NULL AND created_at>=? FOR UPDATE
            """,
            Integer.class,
            id,
            batch,
            region,
            cutoff
        );
        if (count < ((Number) policy.get("threshold_n")).intValue()) return;
        long warning = store.insert(
            """
            INSERT INTO flow_warning(maker_id,dealer_id,policy_id,batch_id,region,state,affected)
            VALUES(?,?,?,?,?,'OPEN',?)
            """,
            policy.get("maker_id"),
            policy.get("dealer_id"),
            id,
            batch,
            region,
            count
        );
        // Bind by id, not clock time. A second genuine sample can arrive in the same second as closure.
        db.update(
            """
            UPDATE flow_observation SET warning_id=? WHERE policy_id=? AND batch_id=? AND region=?
                AND warning_id IS NULL AND created_at>=?
            """,
            warning,
            id,
            batch,
            region,
            cutoff
        );
    }
}

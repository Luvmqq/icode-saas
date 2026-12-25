package com.icode;

import java.time.*;
import java.util.Map;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
@Profile("worker")
public class ReportsWorker {

    private final JdbcTemplate db;

    ReportsWorker(JdbcTemplate db) {
        this.db = db;
    }

    // Recompute affected calendar days as a unit. Retrying the same interval cannot add duplicate quantities.
    @Scheduled(fixedDelayString = "${icode.report-delay:30000}", initialDelay = 2000)
    @Transactional
    public void refresh() {
        var jobs = db.queryForList(
            "SELECT requested,last_sync,last_full FROM report_refresh WHERE id=1 FOR UPDATE SKIP LOCKED"
        );
        if (jobs.isEmpty()) return;
        Map<String, Object> job = jobs.getFirst();
        LocalDateTime now = db.queryForObject("SELECT UTC_TIMESTAMP(6)", LocalDateTime.class);
        LocalDateTime last = db.queryForObject(
            "SELECT last_sync FROM report_refresh WHERE id=1",
            LocalDateTime.class
        );
        LocalDateTime full = db.queryForObject(
            "SELECT last_full FROM report_refresh WHERE id=1",
            LocalDateTime.class
        );
        boolean rebuild =
            Boolean.TRUE.equals(job.get("requested")) ||
            (job.get("requested") instanceof Number n && n.intValue() != 0) ||
            last == null ||
            full == null ||
            full.isBefore(now.minusDays(1));
        LocalDate first = rebuild ? LocalDate.of(1970, 1, 1) : last.minusMinutes(5).plusHours(8).toLocalDate();
        db.update("DELETE FROM report_day WHERE day_on>=?", first);
        for (var t : ReportsSource.ALL) {
            if (!t.cached()) continue;
            db.update(
                """
                    INSERT INTO report_day(day_on,tenant_id,series,maker_id,warehouse_id,shop_id,area,measures,amount)
                    SELECT DATE(q.happened + INTERVAL 8 HOUR),q.tenant_id,?,q.maker_id,q.warehouse_id,q.shop_id,
                      LEFT(q.area,80),COUNT(*),SUM(q.amount) FROM (
                    """ +
                    t.sql() +
                    """
                    ) q WHERE q.happened>=?
                    GROUP BY DATE(q.happened + INTERVAL 8 HOUR),q.tenant_id,q.maker_id,q.warehouse_id,q.shop_id,LEFT(q.area,80)
                    """,
                t.key(),
                first.atStartOfDay().minusHours(8)
            );
        }
        db.update(
            """
            UPDATE report_refresh SET requested=0,last_sync=?,last_full=IF(?,?,last_full),
            last_rows=(SELECT COUNT(*) FROM report_day) WHERE id=1
            """,
            now,
            rebuild,
            now
        );
    }
}

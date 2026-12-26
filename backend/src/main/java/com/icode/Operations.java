package com.icode;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.*;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v2/portal/operations")
class Operations {

    private final Gate gate;

    Operations(Gate gate) {
        this.gate = gate;
    }

    record Settings(@NotNull @Size(max = 180) String notice, @Min(1) @Max(1440) int minutes) {}

    @GetMapping
    Map<String, Object> state() {
        gate.require("platform.manage");
        var data = gate.store.one(
            """
            SELECT notice,limit_minutes AS minutes, DATE_FORMAT(worker_at+INTERVAL 8 HOUR,'%Y-%m-%d %H:%i:%s') heartbeat,
              IF(worker_at>NOW()-INTERVAL 90 SECOND,1,0) online,
              (SELECT DATE_FORMAT(last_sync+INTERVAL 8 HOUR,'%Y-%m-%d %H:%i:%s') FROM report_refresh WHERE id=1) sync_time,
              (SELECT MAX(installed_rank) FROM flyway_schema_history WHERE success=1) installed
            FROM platform_settings WHERE id=1"""
        );
        data.put(
            "queue",
            gate.db.queryForList(
                """
                SELECT status,COUNT(*) qty,SUM(quantity) labels,SUM(`generated`) done
                FROM print_order GROUP BY status ORDER BY qty DESC"""
            )
        );
        return data;
    }

    @PutMapping
    @org.springframework.transaction.annotation.Transactional
    public void save(@Valid @RequestBody Settings settings) {
        var actor = gate.require("platform.manage");
        gate.db.update(
            "UPDATE platform_settings SET notice=?,limit_minutes=? WHERE id=1",
            settings.notice.strip(),
            settings.minutes
        );
        gate.audit(actor, null, "更新平台设置", "工作台公告与支持授权", "支持时限 " + settings.minutes + " 分钟");
    }
}

@Component
@Profile("worker")
class WorkerMonitor {

    private final JdbcTemplate db;

    WorkerMonitor(JdbcTemplate db) {
        this.db = db;
    }

    @Scheduled(fixedDelay = 15000)
    void pulse() {
        db.update("UPDATE platform_settings SET worker_at=UTC_TIMESTAMP() WHERE id=1");
    }
}

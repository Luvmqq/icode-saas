package com.icode;

import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Component
class Store {

    final JdbcTemplate db;

    Store(JdbcTemplate db) {
        this.db = db;
    }

    Map<String, Object> one(String sql, Object... args) {
        return db.queryForList(sql, args).stream().findFirst().orElseThrow(Failure::missing);
    }

    // All inserts using LAST_INSERT_ID run inside the caller's transaction.
    long insert(String sql, Object... args) {
        db.update(sql, args);
        return db.queryForObject("SELECT LAST_INSERT_ID()", Long.class);
    }

    void lockTenant(long id) {
        one("SELECT id FROM tenant WHERE id=? FOR UPDATE", id);
    }
}

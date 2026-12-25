-- A count covers available inventory at one warehouse, optionally narrowed to one manufacturer.
CREATE TABLE flow_count (
 id BIGINT AUTO_INCREMENT PRIMARY KEY, tenant_id BIGINT NOT NULL, warehouse_id BIGINT NOT NULL,
 maker_id BIGINT NOT NULL DEFAULT 0, scope_makers TEXT NOT NULL,
 state VARCHAR(16) NOT NULL DEFAULT 'OPEN', actor_id BIGINT NOT NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 submitted_by BIGINT, submitted_at DATETIME, closed_at DATETIME,
 INDEX(tenant_id,warehouse_id,state), FOREIGN KEY(tenant_id) REFERENCES tenant(id),
 FOREIGN KEY(warehouse_id) REFERENCES flow_warehouse(id), FOREIGN KEY(actor_id) REFERENCES app_user(id)
);
CREATE TABLE flow_count_line (
 count_id BIGINT NOT NULL, item_id BIGINT NOT NULL, last_event BIGINT NOT NULL, state VARCHAR(16) NOT NULL DEFAULT 'EXPECTED',
 scanned_by BIGINT, scanned_at DATETIME, reviewed_by BIGINT, reviewed_at DATETIME, result VARCHAR(240),
 PRIMARY KEY(count_id,item_id), INDEX(count_id,state,item_id), INDEX(item_id,state),
 FOREIGN KEY(count_id) REFERENCES flow_count(id), FOREIGN KEY(item_id) REFERENCES item(id)
);
CREATE TABLE flow_count_log (
 id BIGINT AUTO_INCREMENT PRIMARY KEY, count_id BIGINT NOT NULL, actor_id BIGINT NOT NULL,
 action VARCHAR(32) NOT NULL, quantity INT NOT NULL, note VARCHAR(240) NOT NULL DEFAULT '', created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 INDEX(count_id,id), FOREIGN KEY(count_id) REFERENCES flow_count(id), FOREIGN KEY(actor_id) REFERENCES app_user(id)
);

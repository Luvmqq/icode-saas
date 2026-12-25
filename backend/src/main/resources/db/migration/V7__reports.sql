-- Scope dimensions are part of each rollup key. A shared board stores layout only, never the author's data.
CREATE TABLE report_day (
 day_on DATE NOT NULL, tenant_id BIGINT NOT NULL, series VARCHAR(32) NOT NULL,
 maker_id BIGINT NOT NULL DEFAULT 0, warehouse_id BIGINT NOT NULL DEFAULT 0, shop_id BIGINT NOT NULL DEFAULT 0,
 area VARCHAR(80) NOT NULL DEFAULT '', measures BIGINT NOT NULL, amount BIGINT NOT NULL DEFAULT 0,
 PRIMARY KEY(tenant_id,series,day_on,maker_id,warehouse_id,shop_id,area), INDEX(day_on)
);
CREATE TABLE report_refresh (
 id INT PRIMARY KEY, last_sync DATETIME(6), requested BOOLEAN NOT NULL DEFAULT TRUE,
 last_full DATETIME(6), last_rows BIGINT NOT NULL DEFAULT 0
);
INSERT INTO report_refresh(id) VALUES(1);
CREATE TABLE report_board (
 id BIGINT PRIMARY KEY AUTO_INCREMENT, tenant_id BIGINT, owner_id BIGINT NOT NULL,
 name VARCHAR(72) NOT NULL, layout JSON NOT NULL, is_shared BOOLEAN NOT NULL DEFAULT FALSE,
 version INT NOT NULL DEFAULT 1, updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 INDEX(tenant_id,owner_id), FOREIGN KEY(tenant_id) REFERENCES tenant(id),
 FOREIGN KEY(owner_id) REFERENCES app_user(id)
);
CREATE TABLE report_download (
 id BIGINT PRIMARY KEY AUTO_INCREMENT, tenant_id BIGINT, actor_id BIGINT NOT NULL, request_json JSON NOT NULL,
 kind VARCHAR(16) NOT NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, consumed_at DATETIME,
 INDEX(actor_id,created_at), FOREIGN KEY(tenant_id) REFERENCES tenant(id), FOREIGN KEY(actor_id) REFERENCES app_user(id)
);
CREATE INDEX rpt_coupon_used ON coupon(used_at);
CREATE INDEX rpt_print_finish ON print_order(updated_at,status);
CREATE INDEX rpt_billing_order ON billing_order(created_at);
CREATE INDEX rpt_refund_finish ON billing_refund(completed_at);
CREATE INDEX rpt_visit_time ON scan_visit(created_at);
CREATE INDEX rpt_flow_event_time ON flow_event(created_at);
CREATE INDEX rpt_receipt_time ON billing_receipt(created_at);
CREATE INDEX rpt_billing_delta_time ON billing_movement(created_at);

-- V1 subscription_quota remains a snapshot of legacy plan rights, never a prepaid balance.
CREATE TABLE billing_offer (
 id BIGINT PRIMARY KEY AUTO_INCREMENT, name VARCHAR(90) NOT NULL,
 kind VARCHAR(16) NOT NULL, description VARCHAR(360) NOT NULL DEFAULT '',
 price_cents BIGINT NOT NULL, months INT NOT NULL DEFAULT 0, features VARCHAR(250) NOT NULL DEFAULT '',
 admins INT NOT NULL DEFAULT 0, employees INT NOT NULL DEFAULT 0,
 units INT NOT NULL DEFAULT 0, logistics INT NOT NULL DEFAULT 0,
 requires_service BOOLEAN NOT NULL DEFAULT FALSE, active BOOLEAN NOT NULL DEFAULT TRUE,
 version INT NOT NULL DEFAULT 1, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 CHECK (price_cents>0 AND months>=0 AND units>=0 AND logistics>=0 AND admins>=0 AND employees>=0)
);
CREATE TABLE billing_order (
 id BIGINT PRIMARY KEY AUTO_INCREMENT, order_no VARCHAR(32) NOT NULL UNIQUE,
 tenant_id BIGINT NOT NULL, actor_id BIGINT NOT NULL, request_id VARCHAR(64) NOT NULL,
 source VARCHAR(16) NOT NULL, channel VARCHAR(12) NOT NULL, status VARCHAR(16) NOT NULL,
 total_cents BIGINT NOT NULL, contract_no VARCHAR(100) NOT NULL DEFAULT '',
 start_date DATE, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, paid_at TIMESTAMP NULL,
 UNIQUE(tenant_id,actor_id,request_id), INDEX(tenant_id,status,created_at), INDEX(status,paid_at),
 FOREIGN KEY(tenant_id) REFERENCES tenant(id), CHECK(total_cents>0)
);
CREATE TABLE billing_line (
 id BIGINT PRIMARY KEY AUTO_INCREMENT, order_id BIGINT NOT NULL, offer_id BIGINT NOT NULL,
 name VARCHAR(90) NOT NULL, kind VARCHAR(16) NOT NULL, version INT NOT NULL,
 qty INT NOT NULL, price_cents BIGINT NOT NULL, months INT NOT NULL, features VARCHAR(250) NOT NULL,
 admins INT NOT NULL, employees INT NOT NULL, units INT NOT NULL, logistics INT NOT NULL,
 requires_service BOOLEAN NOT NULL, renew_id BIGINT,
 UNIQUE(order_id,offer_id), FOREIGN KEY(order_id) REFERENCES billing_order(id),
 FOREIGN KEY(offer_id) REFERENCES billing_offer(id), CHECK(qty>0 AND price_cents>0)
);
CREATE TABLE billing_grant (
 id BIGINT PRIMARY KEY AUTO_INCREMENT, tenant_id BIGINT NOT NULL, line_id BIGINT UNIQUE,
 label VARCHAR(90) NOT NULL, kind VARCHAR(16) NOT NULL, features VARCHAR(250) NOT NULL,
 admins INT NOT NULL, employees INT NOT NULL, units BIGINT NOT NULL, logistics BIGINT NOT NULL,
 requires_service BOOLEAN NOT NULL, starts_at DATETIME NOT NULL, ends_at DATETIME,
 revoked BOOLEAN NOT NULL DEFAULT FALSE, credited BOOLEAN NOT NULL DEFAULT FALSE,
 INDEX(tenant_id,revoked,starts_at,ends_at), FOREIGN KEY(line_id) REFERENCES billing_line(id),
 FOREIGN KEY(tenant_id) REFERENCES tenant(id)
);
CREATE TABLE billing_balance (
 tenant_id BIGINT NOT NULL, resource VARCHAR(16) NOT NULL,
 credited BIGINT NOT NULL DEFAULT 0, held BIGINT NOT NULL DEFAULT 0, spent BIGINT NOT NULL DEFAULT 0,
 PRIMARY KEY(tenant_id,resource), FOREIGN KEY(tenant_id) REFERENCES tenant(id),
 CHECK (credited>=held+spent AND held>=0 AND spent>=0)
);
CREATE TABLE billing_movement (
 id BIGINT PRIMARY KEY AUTO_INCREMENT, tenant_id BIGINT NOT NULL, resource VARCHAR(16) NOT NULL,
 ref VARCHAR(130) NOT NULL, action VARCHAR(18) NOT NULL,
 credit_delta BIGINT NOT NULL, held_delta BIGINT NOT NULL, spent_delta BIGINT NOT NULL,
 available BIGINT NOT NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(tenant_id,resource,ref,action), INDEX(tenant_id,id),
 FOREIGN KEY(tenant_id) REFERENCES tenant(id)
);
CREATE TABLE billing_receipt (
 id BIGINT PRIMARY KEY AUTO_INCREMENT, order_id BIGINT NOT NULL, tenant_id BIGINT NOT NULL,
 channel VARCHAR(12) NOT NULL, trade_no VARCHAR(96) NOT NULL, amount_cents BIGINT NOT NULL,
 status VARCHAR(16) NOT NULL, actor_id BIGINT, note VARCHAR(200) NOT NULL DEFAULT '',
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, matched_at TIMESTAMP NULL,
 UNIQUE(channel,trade_no), INDEX(order_id), INDEX(tenant_id,status,created_at),
 FOREIGN KEY(order_id) REFERENCES billing_order(id)
);
CREATE TABLE billing_refund (
 id BIGINT PRIMARY KEY AUTO_INCREMENT, order_id BIGINT NOT NULL, tenant_id BIGINT NOT NULL,
 receipt_id BIGINT NOT NULL, amount_cents BIGINT NOT NULL, status VARCHAR(16) NOT NULL,
 reason VARCHAR(240) NOT NULL, requested_by BIGINT NOT NULL, approved_by BIGINT,
 result_ref VARCHAR(100), created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, completed_at TIMESTAMP NULL,
 INDEX(order_id), INDEX(receipt_id,status), INDEX(tenant_id,status),
 FOREIGN KEY(receipt_id) REFERENCES billing_receipt(id), FOREIGN KEY(order_id) REFERENCES billing_order(id)
);
CREATE TABLE billing_invoice (
 id BIGINT PRIMARY KEY AUTO_INCREMENT, order_id BIGINT NOT NULL UNIQUE, tenant_id BIGINT NOT NULL,
 title VARCHAR(120) NOT NULL, taxpayer VARCHAR(40) NOT NULL, email VARCHAR(160) NOT NULL,
 status VARCHAR(16) NOT NULL, invoice_no VARCHAR(60) UNIQUE, issued_at TIMESTAMP NULL,
 created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(order_id) REFERENCES billing_order(id)
);
CREATE TABLE billing_file (
 id BIGINT PRIMARY KEY AUTO_INCREMENT, order_id BIGINT NOT NULL, purpose VARCHAR(16) NOT NULL,
 mime VARCHAR(50) NOT NULL, content MEDIUMBLOB NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
 INDEX(order_id,purpose), FOREIGN KEY(order_id) REFERENCES billing_order(id)
);
CREATE TABLE billing_history (
 id BIGINT PRIMARY KEY AUTO_INCREMENT, order_id BIGINT, actor_id BIGINT, action VARCHAR(40) NOT NULL,
 note VARCHAR(320) NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
 INDEX(order_id,id), FOREIGN KEY(order_id) REFERENCES billing_order(id)
);
CREATE TABLE billing_cart (
 tenant_id BIGINT NOT NULL, actor_id BIGINT NOT NULL, contents TEXT NOT NULL,
 PRIMARY KEY(tenant_id,actor_id), FOREIGN KEY(tenant_id) REFERENCES tenant(id)
);
CREATE TABLE billing_allocation (
 tenant_id BIGINT NOT NULL, grant_id BIGINT NOT NULL, resource VARCHAR(16) NOT NULL,
 ref VARCHAR(130) NOT NULL, held BIGINT NOT NULL, spent BIGINT NOT NULL,
 PRIMARY KEY(tenant_id,resource,ref,grant_id),
 INDEX(grant_id,resource), FOREIGN KEY(grant_id) REFERENCES billing_grant(id),
 CHECK (held>=0 AND spent>=0)
);
ALTER TABLE billing_refund ADD UNIQUE KEY unique_result_ref(result_ref);

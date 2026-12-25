CREATE TABLE page_version(
 id BIGINT PRIMARY KEY AUTO_INCREMENT, tenant_id BIGINT NOT NULL,
 scope_type VARCHAR(12) NOT NULL, target VARCHAR(100) NOT NULL, design JSON NOT NULL,
 state VARCHAR(16) NOT NULL, creator BIGINT NOT NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 published_at DATETIME, INDEX(tenant_id,scope_type,target,state), FOREIGN KEY(tenant_id) REFERENCES tenant(id)
);
CREATE TABLE scan_visit(
 id BIGINT PRIMARY KEY AUTO_INCREMENT, tenant_id BIGINT NOT NULL, item_id BIGINT NOT NULL,
 label_id BIGINT NOT NULL, kind VARCHAR(12) NOT NULL, region VARCHAR(80) NOT NULL DEFAULT '',
 created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 INDEX(tenant_id,created_at), INDEX(item_id,kind), FOREIGN KEY(tenant_id,item_id) REFERENCES item(tenant_id,id)
);
CREATE TABLE campaign(
 id BIGINT PRIMARY KEY AUTO_INCREMENT, tenant_id BIGINT NOT NULL, name VARCHAR(80) NOT NULL,
 product_id BIGINT NOT NULL, batch_id BIGINT, offer VARCHAR(160) NOT NULL,
 starts_on DATE NOT NULL, ends_on DATE NOT NULL, expires_on DATE NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE,
 created_at DATETIME DEFAULT CURRENT_TIMESTAMP, INDEX(tenant_id,product_id,active),
 FOREIGN KEY(tenant_id,product_id) REFERENCES product(tenant_id,id),
 FOREIGN KEY(tenant_id,batch_id) REFERENCES production_batch(tenant_id,id)
);
CREATE TABLE campaign_store(
 campaign_id BIGINT NOT NULL, store_id BIGINT NOT NULL, PRIMARY KEY(campaign_id,store_id),
 FOREIGN KEY(campaign_id) REFERENCES campaign(id), FOREIGN KEY(store_id) REFERENCES tenant(id)
);
CREATE TABLE coupon(
 id BIGINT PRIMARY KEY AUTO_INCREMENT, tenant_id BIGINT NOT NULL, campaign_id BIGINT NOT NULL,
 item_id BIGINT NOT NULL, code VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
 holder_hash VARCHAR(64) NOT NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 used_at DATETIME, store_id BIGINT, operator_id BIGINT, UNIQUE(campaign_id,item_id),
 INDEX(tenant_id,created_at), INDEX(store_id,used_at),
 FOREIGN KEY(campaign_id) REFERENCES campaign(id), FOREIGN KEY(tenant_id,item_id) REFERENCES item(tenant_id,id),
 FOREIGN KEY(store_id) REFERENCES tenant(id)
);

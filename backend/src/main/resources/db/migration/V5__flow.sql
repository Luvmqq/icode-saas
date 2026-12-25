-- Company-owned selling locations and physical warehouses. A distributor may also be an upstream partner.
CREATE TABLE flow_partner (
 id BIGINT PRIMARY KEY AUTO_INCREMENT, maker_id BIGINT NOT NULL, dealer_id BIGINT NOT NULL,
 state VARCHAR(16) NOT NULL DEFAULT 'INVITED', region VARCHAR(80) NOT NULL,
 share_name BOOLEAN NOT NULL DEFAULT FALSE, share_contact BOOLEAN NOT NULL DEFAULT FALSE,
 created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, ended_at DATETIME,
 UNIQUE(maker_id,dealer_id), INDEX(dealer_id,state), CHECK (maker_id<>dealer_id),
 FOREIGN KEY (maker_id) REFERENCES tenant(id), FOREIGN KEY (dealer_id) REFERENCES tenant(id)
);
CREATE TABLE flow_shop (
 id BIGINT PRIMARY KEY AUTO_INCREMENT, tenant_id BIGINT NOT NULL, name VARCHAR(90) NOT NULL,
 region VARCHAR(80) NOT NULL, contact VARCHAR(100) NOT NULL DEFAULT '', active BOOLEAN NOT NULL DEFAULT TRUE,
 UNIQUE (tenant_id,name), FOREIGN KEY (tenant_id) REFERENCES tenant(id)
);
CREATE TABLE flow_warehouse (
 id BIGINT PRIMARY KEY AUTO_INCREMENT, tenant_id BIGINT NOT NULL, name VARCHAR(90) NOT NULL,
 region VARCHAR(80) NOT NULL, shop_id BIGINT, active BOOLEAN NOT NULL DEFAULT TRUE,
 UNIQUE (tenant_id,name), FOREIGN KEY (tenant_id) REFERENCES tenant(id), FOREIGN KEY (shop_id) REFERENCES flow_shop(id)
);
CREATE TABLE flow_recall (
 id BIGINT PRIMARY KEY AUTO_INCREMENT, maker_id BIGINT NOT NULL, batch_id BIGINT NOT NULL,
 notice VARCHAR(500) NOT NULL, contact VARCHAR(120) NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE,
 actor_id BIGINT NOT NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, closed_at DATETIME, closer_id BIGINT,
 INDEX(batch_id,active), FOREIGN KEY (batch_id) REFERENCES production_batch(id)
);
CREATE TABLE flow_stock (
 item_id BIGINT PRIMARY KEY, maker_id BIGINT NOT NULL, holder_id BIGINT NOT NULL,
 warehouse_id BIGINT NOT NULL, shop_id BIGINT, state VARCHAR(18) NOT NULL DEFAULT 'AVAILABLE',
 carton_id BIGINT, pallet_id BIGINT, shipment_id BIGINT, received_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 INDEX(holder_id,warehouse_id,state), INDEX(maker_id,state), INDEX(carton_id), INDEX(pallet_id), INDEX(shipment_id),
 FOREIGN KEY(item_id) REFERENCES item(id), FOREIGN KEY(warehouse_id) REFERENCES flow_warehouse(id)
);
-- Shipment and immutable dispatch manifest, including the original packaging before a split.
CREATE TABLE flow_shipment (
 id BIGINT PRIMARY KEY AUTO_INCREMENT, sender_id BIGINT NOT NULL, receiver_id BIGINT NOT NULL,
 warehouse_id BIGINT NOT NULL, destination_id BIGINT NOT NULL, kind VARCHAR(18) NOT NULL,
 state VARCHAR(18) NOT NULL, actor_id BIGINT NOT NULL, note VARCHAR(240) NOT NULL DEFAULT '',
 created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, sent_at DATETIME, closed_at DATETIME,
 INDEX(sender_id,state), INDEX(receiver_id,state), FOREIGN KEY(warehouse_id) REFERENCES flow_warehouse(id),
 FOREIGN KEY(destination_id) REFERENCES flow_warehouse(id)
);
CREATE TABLE flow_line (
 shipment_id BIGINT NOT NULL, item_id BIGINT NOT NULL, maker_id BIGINT NOT NULL,
 carton_id BIGINT, pallet_id BIGINT, state VARCHAR(18) NOT NULL, prior_state VARCHAR(18) NOT NULL,
 original_id BIGINT, received_by BIGINT, received_at DATETIME, reason VARCHAR(240),
 PRIMARY KEY(shipment_id,item_id), INDEX(item_id,maker_id), INDEX(maker_id,state), INDEX(shipment_id,carton_id),
 FOREIGN KEY(shipment_id) REFERENCES flow_shipment(id), FOREIGN KEY(item_id) REFERENCES item(id)
);
CREATE TABLE flow_event (
 id BIGINT PRIMARY KEY AUTO_INCREMENT, item_id BIGINT NOT NULL, tenant_id BIGINT NOT NULL,
 actor_id BIGINT NOT NULL, event_name VARCHAR(48) NOT NULL, shipment_id BIGINT, warehouse_id BIGINT,
 carton_id BIGINT, pallet_id BIGINT, note VARCHAR(240) NOT NULL DEFAULT '',
 created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 INDEX(item_id,id), INDEX(tenant_id,created_at), FOREIGN KEY(item_id) REFERENCES item(id)
);
CREATE TABLE flow_case (
 id BIGINT PRIMARY KEY AUTO_INCREMENT, shipment_id BIGINT NOT NULL, item_id BIGINT NOT NULL,
 reason VARCHAR(240) NOT NULL, kind VARCHAR(18) NOT NULL, state VARCHAR(18) NOT NULL DEFAULT 'OPEN',
 replacement_id BIGINT, result VARCHAR(240), actor_id BIGINT NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
 closed_at DATETIME, UNIQUE(shipment_id,item_id), INDEX(state), FOREIGN KEY(shipment_id) REFERENCES flow_shipment(id)
);
CREATE TABLE flow_policy (
 id BIGINT PRIMARY KEY AUTO_INCREMENT, maker_id BIGINT NOT NULL, dealer_id BIGINT NOT NULL,
 product_id BIGINT NOT NULL DEFAULT 0, region VARCHAR(80) NOT NULL, mode VARCHAR(15) NOT NULL,
 threshold_n INT NOT NULL, hours_n INT NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE,
 created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX(maker_id,dealer_id,product_id,active)
);
CREATE TABLE flow_warning (
 id BIGINT PRIMARY KEY AUTO_INCREMENT, maker_id BIGINT NOT NULL, dealer_id BIGINT NOT NULL,
 policy_id BIGINT NOT NULL, shipment_id BIGINT, batch_id BIGINT, region VARCHAR(80) NOT NULL,
 state VARCHAR(18) NOT NULL, affected INT NOT NULL, result VARCHAR(240), actor_id BIGINT,
 created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, closed_at DATETIME, INDEX(maker_id,state), INDEX(shipment_id),
 FOREIGN KEY(policy_id) REFERENCES flow_policy(id)
);
CREATE TABLE flow_observation (
 id BIGINT PRIMARY KEY AUTO_INCREMENT, policy_id BIGINT NOT NULL, batch_id BIGINT NOT NULL,
 item_id BIGINT NOT NULL, region VARCHAR(80) NOT NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 INDEX(policy_id,batch_id,region,created_at)
);

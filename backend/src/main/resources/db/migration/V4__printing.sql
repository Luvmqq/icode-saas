CREATE TABLE print_product (
  tenant_id BIGINT NOT NULL, product_id BIGINT NOT NULL, mode VARCHAR(12) NOT NULL DEFAULT 'SINGLE',
  brand VARCHAR(80), spec VARCHAR(120), ingredients VARCHAR(500), description VARCHAR(1000),
  PRIMARY KEY(tenant_id,product_id),
  FOREIGN KEY(tenant_id,product_id) REFERENCES product(tenant_id,id)
);
CREATE TABLE production_batch (
  id BIGINT PRIMARY KEY AUTO_INCREMENT, tenant_id BIGINT NOT NULL, product_id BIGINT NOT NULL,
  batch_no VARCHAR(48) NOT NULL, produced_on DATE NOT NULL, expires_on DATE,
  origin VARCHAR(120), materials VARCHAR(500), quality VARCHAR(500),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(tenant_id,id), UNIQUE(tenant_id,product_id,batch_no),
  FOREIGN KEY(tenant_id,product_id) REFERENCES product(tenant_id,id)
);
CREATE TABLE print_template (
  id BIGINT PRIMARY KEY AUTO_INCREMENT, tenant_id BIGINT NOT NULL, name VARCHAR(80) NOT NULL,
  layout JSON NOT NULL, version INT NOT NULL DEFAULT 1,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE(tenant_id,name), FOREIGN KEY(tenant_id) REFERENCES tenant(id)
);
CREATE TABLE print_order (
  id BIGINT PRIMARY KEY AUTO_INCREMENT, tenant_id BIGINT NOT NULL, order_no VARCHAR(50) NOT NULL UNIQUE,
  request_key VARCHAR(64) NOT NULL, batch_id BIGINT, actor BIGINT,
  kind VARCHAR(12) NOT NULL, mode VARCHAR(12) NOT NULL,
  quantity INT NOT NULL, units INT NOT NULL, cartons INT NOT NULL, pallets INT NOT NULL,
  `generated` INT NOT NULL DEFAULT 0, delivered INT NOT NULL DEFAULT 0, lost INT NOT NULL DEFAULT 0,
  status VARCHAR(20) NOT NULL DEFAULT 'QUEUED', message VARCHAR(160),
  site VARCHAR(240) NOT NULL, layout JSON, print_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE(tenant_id,id), UNIQUE(tenant_id,request_key), INDEX(status,id),
  FOREIGN KEY(tenant_id,batch_id) REFERENCES production_batch(tenant_id,id),
  FOREIGN KEY(tenant_id) REFERENCES tenant(id),
  CHECK (quantity=units+cartons+pallets AND units>=0 AND cartons>=0 AND pallets>=0 AND quantity>0)
);
CREATE TABLE item (
  id BIGINT PRIMARY KEY AUTO_INCREMENT, tenant_id BIGINT NOT NULL, product_id BIGINT NOT NULL,
  batch_id BIGINT NOT NULL, order_id BIGINT, serial VARCHAR(64) NOT NULL UNIQUE,
  status VARCHAR(16) NOT NULL DEFAULT 'PENDING', created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(tenant_id,id), INDEX(tenant_id,batch_id,status),
  FOREIGN KEY(tenant_id,product_id) REFERENCES product(tenant_id,id),
  FOREIGN KEY(tenant_id,batch_id) REFERENCES production_batch(tenant_id,id),
  FOREIGN KEY(tenant_id,order_id) REFERENCES print_order(tenant_id,id)
);
CREATE TABLE print_label (
  id BIGINT PRIMARY KEY AUTO_INCREMENT, tenant_id BIGINT NOT NULL, order_id BIGINT, seq INT,
  item_id BIGINT, container_id BIGINT, kind VARCHAR(12) NOT NULL, mode VARCHAR(12) NOT NULL DEFAULT 'SINGLE',
  token VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  inner_token VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin UNIQUE,
  scratch_hash VARCHAR(96), status VARCHAR(16) NOT NULL DEFAULT 'PENDING',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(tenant_id,id), UNIQUE(order_id,seq), INDEX(tenant_id,container_id,status),
  INDEX(tenant_id,item_id,status), INDEX(order_id,status),
  FOREIGN KEY(tenant_id,item_id) REFERENCES item(tenant_id,id),
  FOREIGN KEY(tenant_id,order_id) REFERENCES print_order(tenant_id,id),
  CHECK(kind IN ('UNIT','CARTON','PALLET')),
  CHECK((kind='UNIT' AND item_id IS NOT NULL) OR (kind<>'UNIT' AND item_id IS NULL))
);
CREATE TABLE print_material (
  label_id BIGINT PRIMARY KEY, scratch_code VARCHAR(32) NOT NULL,
  FOREIGN KEY(label_id) REFERENCES print_label(id)
);
CREATE TABLE print_file (
  order_id BIGINT NOT NULL, start_seq INT NOT NULL, end_seq INT NOT NULL, content MEDIUMBLOB NOT NULL,
  PRIMARY KEY(order_id,start_seq), FOREIGN KEY(order_id) REFERENCES print_order(id)
);
CREATE TABLE print_change (
  id BIGINT PRIMARY KEY AUTO_INCREMENT, tenant_id BIGINT NOT NULL, label_id BIGINT NOT NULL,
  replacement_id BIGINT, action VARCHAR(12) NOT NULL, reason VARCHAR(240) NOT NULL,
  recovered BOOLEAN NOT NULL DEFAULT FALSE, intact BOOLEAN NOT NULL DEFAULT FALSE,
  applicant BIGINT NOT NULL, reviewer BIGINT, status VARCHAR(12) NOT NULL DEFAULT 'WAITING',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, reviewed_at TIMESTAMP NULL,
  INDEX(tenant_id,status), FOREIGN KEY(tenant_id,label_id) REFERENCES print_label(tenant_id,id),
  FOREIGN KEY(tenant_id,replacement_id) REFERENCES print_label(tenant_id,id)
);
CREATE TABLE print_event (
  id BIGINT PRIMARY KEY AUTO_INCREMENT, tenant_id BIGINT NOT NULL, order_id BIGINT NOT NULL,
  actor BIGINT, action VARCHAR(36) NOT NULL, detail VARCHAR(500),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(tenant_id,order_id) REFERENCES print_order(tenant_id,id)
);

CREATE TABLE admin_activation (
 tenant_id BIGINT PRIMARY KEY,
 user_id BIGINT NOT NULL UNIQUE,
 token_hash BINARY(32) UNIQUE,
 expires_at DATETIME NOT NULL,
 issued_by BIGINT NOT NULL,
 issued_at DATETIME NOT NULL,
 used_at DATETIME,
 FOREIGN KEY (tenant_id) REFERENCES tenant(id),
 FOREIGN KEY (user_id) REFERENCES app_user(id),
 FOREIGN KEY (issued_by) REFERENCES app_user(id),
 CHECK ((token_hash IS NULL) = (used_at IS NOT NULL))
);

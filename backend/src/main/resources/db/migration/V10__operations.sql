CREATE TABLE platform_settings(
 id TINYINT PRIMARY KEY, notice VARCHAR(180) NOT NULL DEFAULT '',
 limit_minutes INT NOT NULL DEFAULT 1440, worker_at DATETIME,
 CHECK(limit_minutes BETWEEN 1 AND 1440)
);
INSERT INTO platform_settings(id) VALUES(1);

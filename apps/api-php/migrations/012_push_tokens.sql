-- One row per customer device that has granted push-notification permission in the ordering app.
-- Same table as the PostgreSQL schema (apps/api/migrations/011_push_tokens.sql).

CREATE TABLE push_tokens (
  id          VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  branch_id   VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  customer_id VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  token       VARCHAR(255) NOT NULL,
  platform    VARCHAR(10) NOT NULL,
  created_at  DATETIME(3) NOT NULL,
  updated_at  DATETIME(3) NOT NULL,
  CONSTRAINT push_tokens_token_uq UNIQUE (token),
  CONSTRAINT push_tokens_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id),
  CONSTRAINT push_tokens_customer_fk FOREIGN KEY (customer_id) REFERENCES customers (id),
  CONSTRAINT push_tokens_platform_chk CHECK (platform IN ('ios', 'android', 'web')),
  KEY push_tokens_customer_idx (branch_id, customer_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

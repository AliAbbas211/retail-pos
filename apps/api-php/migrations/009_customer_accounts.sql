-- Customer self-service login for the ordering app. Same table as the PostgreSQL schema
-- (apps/api/migrations/009_customer_accounts.sql).

CREATE TABLE customer_accounts (
  id             VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  branch_id      VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  customer_id    VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  phone          VARCHAR(30) NOT NULL,
  password_hash  VARCHAR(255) NOT NULL,
  created_at     DATETIME(3) NOT NULL,
  CONSTRAINT customer_accounts_phone_uq UNIQUE (phone),
  CONSTRAINT customer_accounts_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id),
  CONSTRAINT customer_accounts_customer_fk FOREIGN KEY (customer_id) REFERENCES customers (id),
  KEY customer_accounts_customer_idx (customer_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

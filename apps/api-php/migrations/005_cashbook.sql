-- Cash book (rozana ka hisaab): expenses (kharcha), cash the owner puts in or takes out, and the daily closing.
-- Same tables as the PostgreSQL schema (apps/api/migrations/005_cashbook.sql).
-- Cash from bills, udhaar payments, returns and suppliers is NOT copied here: it is read from the tables that already hold it.

CREATE TABLE cash_entries (
  seq         BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  id          VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  branch_id   VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  client_id   VARCHAR(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  kind        VARCHAR(10) NOT NULL,
  amount      BIGINT NOT NULL,
  method      VARCHAR(16) NOT NULL,
  category    VARCHAR(60) NULL,
  note        VARCHAR(500) NULL,
  user_id     VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at  DATETIME(3) NOT NULL,
  CONSTRAINT cash_entries_id_uq UNIQUE (id),
  CONSTRAINT cash_entries_branch_client_uq UNIQUE (branch_id, client_id),
  CONSTRAINT cash_entries_kind_ck CHECK (kind IN ('EXPENSE', 'CASH_IN', 'CASH_OUT')),
  CONSTRAINT cash_entries_amount_ck CHECK (amount > 0),
  CONSTRAINT cash_entries_method_ck CHECK (method IN ('CASH', 'CARD', 'EASYPAISA', 'JAZZCASH', 'BANK_TRANSFER')),
  -- Only an expense may be paid another way; the owner's cash in / out is always cash.
  CONSTRAINT cash_entries_cash_only_ck CHECK (kind = 'EXPENSE' OR method = 'CASH'),
  CONSTRAINT cash_entries_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id),
  CONSTRAINT cash_entries_user_fk FOREIGN KEY (user_id) REFERENCES users (id),
  KEY cash_entries_branch_time_idx (branch_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE cash_closings (
  seq            BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  id             VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  branch_id      VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  client_id      VARCHAR(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  business_date  DATE NOT NULL,
  opening_cash   BIGINT NOT NULL,
  expected_cash  BIGINT NOT NULL,
  counted_cash   BIGINT NOT NULL,
  variance       BIGINT NOT NULL,
  status         VARCHAR(10) NOT NULL,
  note           VARCHAR(500) NULL,
  user_id        VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  closed_at      DATETIME(3) NOT NULL,
  summary        LONGTEXT NOT NULL,
  CONSTRAINT cash_closings_id_uq UNIQUE (id),
  CONSTRAINT cash_closings_branch_client_uq UNIQUE (branch_id, client_id),
  CONSTRAINT cash_closings_branch_date_uq UNIQUE (branch_id, business_date),
  CONSTRAINT cash_closings_amounts_ck CHECK (opening_cash >= 0 AND counted_cash >= 0),
  CONSTRAINT cash_closings_status_ck CHECK (status IN ('BALANCED', 'SHORT', 'OVER')),
  CONSTRAINT cash_closings_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id),
  CONSTRAINT cash_closings_user_fk FOREIGN KEY (user_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

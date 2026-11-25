-- Purchasing (maal ki kharid): suppliers, what we owe them, and the purchases themselves.
-- Same tables as the PostgreSQL schema (apps/api/migrations/003_purchasing.sql).
-- Supplier balance = SUM(supplier_ledger.amount) (positive = we owe them). Stock still comes from stock_movements ('PURCHASE').

CREATE TABLE suppliers (
  id          VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  branch_id   VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name        VARCHAR(120) NOT NULL,
  phone       VARCHAR(30) NULL,
  address     VARCHAR(300) NULL,
  created_at  DATETIME(3) NOT NULL,
  CONSTRAINT suppliers_branch_name_uq UNIQUE (branch_id, name),
  CONSTRAINT suppliers_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE purchases (
  seq                   BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  id                    VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  branch_id             VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  purchase_no           VARCHAR(30) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  client_id             VARCHAR(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  supplier_id           VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  supplier_invoice_no   VARCHAR(100) NULL,
  user_id               VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at            DATETIME(3) NOT NULL,
  subtotal              BIGINT NOT NULL,
  discount              BIGINT NOT NULL,
  total                 BIGINT NOT NULL,
  paid                  BIGINT NOT NULL,
  credit                BIGINT NOT NULL,
  payment_method        VARCHAR(16) NULL,
  note                  VARCHAR(500) NULL,
  CONSTRAINT purchases_id_uq UNIQUE (id),
  CONSTRAINT purchases_branch_client_uq UNIQUE (branch_id, client_id),
  CONSTRAINT purchases_branch_no_uq UNIQUE (branch_id, purchase_no),
  CONSTRAINT purchases_amounts_ck CHECK (subtotal >= 0 AND discount >= 0 AND total >= 0 AND paid >= 0 AND credit >= 0),
  CONSTRAINT purchases_method_ck CHECK (payment_method IN ('CASH', 'CARD', 'EASYPAISA', 'JAZZCASH', 'BANK_TRANSFER')),
  CONSTRAINT purchases_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id),
  CONSTRAINT purchases_supplier_fk FOREIGN KEY (supplier_id) REFERENCES suppliers (id),
  CONSTRAINT purchases_user_fk FOREIGN KEY (user_id) REFERENCES users (id),
  KEY purchases_supplier_idx (supplier_id, seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE purchase_lines (
  purchase_id     VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  line_no         INT NOT NULL,
  product_id      VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name            VARCHAR(255) NOT NULL,
  quantity        DECIMAL(12,3) NOT NULL,
  unit_cost       BIGINT NOT NULL,
  gross           BIGINT NOT NULL,
  discount_share  BIGINT NOT NULL,
  net             BIGINT NOT NULL,
  PRIMARY KEY (purchase_id, line_no),
  CONSTRAINT purchase_lines_qty_ck CHECK (quantity > 0 AND unit_cost >= 0),
  CONSTRAINT purchase_lines_purchase_fk FOREIGN KEY (purchase_id) REFERENCES purchases (id) ON DELETE CASCADE,
  CONSTRAINT purchase_lines_product_fk FOREIGN KEY (product_id) REFERENCES products (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE supplier_ledger (
  seq          BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  id           VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  branch_id    VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  supplier_id  VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  type         VARCHAR(16) NOT NULL,
  amount       BIGINT NOT NULL,
  purchase_id  VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  method       VARCHAR(16) NULL,
  note         VARCHAR(500) NULL,
  created_at   DATETIME(3) NOT NULL,
  CONSTRAINT supplier_ledger_id_uq UNIQUE (id),
  CONSTRAINT supplier_ledger_type_ck CHECK (type IN ('PURCHASE', 'PAYMENT')),
  CONSTRAINT supplier_ledger_amount_ck CHECK (amount <> 0),
  CONSTRAINT supplier_ledger_method_ck CHECK (method IN ('CASH', 'CARD', 'EASYPAISA', 'JAZZCASH', 'BANK_TRANSFER')),
  CONSTRAINT supplier_ledger_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id),
  CONSTRAINT supplier_ledger_supplier_fk FOREIGN KEY (supplier_id) REFERENCES suppliers (id),
  CONSTRAINT supplier_ledger_purchase_fk FOREIGN KEY (purchase_id) REFERENCES purchases (id),
  KEY supplier_ledger_supplier_idx (branch_id, supplier_id, seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE purchase_counters (
  branch_id  VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  last_no    BIGINT NOT NULL,
  CONSTRAINT purchase_counters_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

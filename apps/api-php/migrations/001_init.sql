-- Retail POS: first database schema for MySQL 5.7+/8 and MariaDB 10.3+ (Hostinger shared hosting).
-- Money is BIGINT paisa (1 Rs = 100 paisa). Quantities are DECIMAL(12,3) so kg and litre work.
-- Stock is never stored as a number: on-hand = SUM(stock_movements.quantity).
-- Udhaar balance = SUM(customer_ledger.amount). Loyalty balance = SUM(loyalty_transactions.points).
-- All times are stored in UTC. `seq` columns keep rows in the order they were written.
-- This file must stay in step with apps/api/migrations/001_init.sql (the PostgreSQL version).

CREATE TABLE branches (
  id          VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  name        VARCHAR(255) NOT NULL,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE users (
  seq                   BIGINT NOT NULL AUTO_INCREMENT,
  id                    VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  branch_id             VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name                  VARCHAR(255) NOT NULL,
  identifier            VARCHAR(190) NOT NULL,
  password_hash         VARCHAR(255) NOT NULL,
  role                  VARCHAR(16) NOT NULL,
  max_discount_percent  DECIMAL(5,2) NULL,
  is_active             TINYINT(1) NOT NULL DEFAULT 1,
  failed_attempts       INT NOT NULL DEFAULT 0,
  locked_until          DATETIME(3) NULL,
  created_at            DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT users_seq_uq UNIQUE (seq),
  CONSTRAINT users_identifier_uq UNIQUE (identifier),
  CONSTRAINT users_role_ck CHECK (role IN ('OWNER', 'MANAGER', 'CASHIER')),
  CONSTRAINT users_discount_ck CHECK (max_discount_percent BETWEEN 0 AND 100),
  CONSTRAINT users_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id),
  KEY users_branch_idx (branch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE products (
  id                    VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  branch_id             VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name                  VARCHAR(255) NOT NULL,
  barcode               VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL,
  unit                  VARCHAR(16) NOT NULL,
  cost_price            BIGINT NOT NULL,
  sale_price            BIGINT NOT NULL,
  reorder_level         DECIMAL(12,3) NULL,
  purchase_limit_qty    DECIMAL(12,3) NULL,
  purchase_limit_period VARCHAR(16) NULL,
  created_at            DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT products_branch_barcode_uq UNIQUE (branch_id, barcode),
  CONSTRAINT products_unit_ck CHECK (unit IN ('PIECE', 'KG', 'GRAM', 'LITRE', 'METRE', 'DOZEN', 'PACK', 'CARTON')),
  CONSTRAINT products_cost_ck CHECK (cost_price >= 0),
  CONSTRAINT products_price_ck CHECK (sale_price >= 0),
  CONSTRAINT products_reorder_ck CHECK (reorder_level >= 0),
  CONSTRAINT products_limit_qty_ck CHECK (purchase_limit_qty > 0),
  CONSTRAINT products_limit_period_ck CHECK (purchase_limit_period IN ('PER_ORDER', 'PER_DAY')),
  CONSTRAINT products_limit_complete CHECK ((purchase_limit_qty IS NULL) = (purchase_limit_period IS NULL)),
  CONSTRAINT products_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id),
  KEY products_branch_name_idx (branch_id, name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE price_changes (
  seq             BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  id              VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  branch_id       VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  product_id      VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  old_cost_price  BIGINT NOT NULL,
  new_cost_price  BIGINT NOT NULL,
  old_sale_price  BIGINT NOT NULL,
  new_sale_price  BIGINT NOT NULL,
  changed_by      VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT price_changes_id_uq UNIQUE (id),
  CONSTRAINT price_changes_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id),
  CONSTRAINT price_changes_product_fk FOREIGN KEY (product_id) REFERENCES products (id),
  CONSTRAINT price_changes_user_fk FOREIGN KEY (changed_by) REFERENCES users (id),
  KEY price_changes_product_idx (branch_id, product_id, seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE stock_movements (
  seq         BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  id          VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  branch_id   VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  product_id  VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  quantity    DECIMAL(12,3) NOT NULL,
  kind        VARCHAR(24) NOT NULL,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT stock_movements_id_uq UNIQUE (id),
  CONSTRAINT stock_movements_qty_ck CHECK (quantity <> 0),
  CONSTRAINT stock_movements_kind_ck CHECK (kind IN ('OPENING', 'PURCHASE', 'SALE', 'DAMAGE', 'ADJUSTMENT', 'RETURN_TO_SUPPLIER')),
  CONSTRAINT stock_movements_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id),
  CONSTRAINT stock_movements_product_fk FOREIGN KEY (product_id) REFERENCES products (id),
  KEY stock_movements_product_idx (branch_id, product_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE customers (
  id            VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  branch_id     VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name          VARCHAR(255) NOT NULL,
  phone         VARCHAR(40) NOT NULL,
  credit_limit  BIGINT NULL,
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT customers_branch_phone_uq UNIQUE (branch_id, phone),
  CONSTRAINT customers_credit_ck CHECK (credit_limit >= 0),
  CONSTRAINT customers_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE sales (
  id                      VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  branch_id               VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  receipt_no              VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  client_id               VARCHAR(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  cashier_id              VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  customer_id             VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  sold_at                 DATETIME(3) NOT NULL,
  created_at              DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  subtotal                BIGINT NOT NULL,
  item_discount_total     BIGINT NOT NULL,
  bill_discount           BIGINT NOT NULL,
  loyalty_redeemed        INT NOT NULL,
  loyalty_redeemed_amount BIGINT NOT NULL,
  net_total               BIGINT NOT NULL,
  cost_total              BIGINT NOT NULL,
  profit                  BIGINT NOT NULL,
  loyalty_earned          INT NOT NULL,
  credit_amount           BIGINT NOT NULL,
  warnings                LONGTEXT NOT NULL,
  status                  VARCHAR(16) NOT NULL,
  CONSTRAINT sales_branch_client_uq UNIQUE (branch_id, client_id),
  CONSTRAINT sales_branch_receipt_uq UNIQUE (branch_id, receipt_no),
  CONSTRAINT sales_net_ck CHECK (net_total >= 0),
  CONSTRAINT sales_credit_ck CHECK (credit_amount >= 0),
  CONSTRAINT sales_status_ck CHECK (status IN ('COMPLETED')),
  CONSTRAINT sales_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id),
  CONSTRAINT sales_cashier_fk FOREIGN KEY (cashier_id) REFERENCES users (id),
  CONSTRAINT sales_customer_fk FOREIGN KEY (customer_id) REFERENCES customers (id),
  KEY sales_branch_sold_idx (branch_id, sold_at),
  KEY sales_customer_idx (branch_id, customer_id, sold_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE sale_lines (
  sale_id          VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  line_no          INT NOT NULL,
  product_id       VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name             VARCHAR(255) NOT NULL,
  quantity         DECIMAL(12,3) NOT NULL,
  unit_price       BIGINT NOT NULL,
  gross            BIGINT NOT NULL,
  discount_amount  BIGINT NOT NULL,
  net              BIGINT NOT NULL,
  cost             BIGINT NOT NULL,
  PRIMARY KEY (sale_id, line_no),
  CONSTRAINT sale_lines_qty_ck CHECK (quantity > 0),
  CONSTRAINT sale_lines_sale_fk FOREIGN KEY (sale_id) REFERENCES sales (id) ON DELETE CASCADE,
  CONSTRAINT sale_lines_product_fk FOREIGN KEY (product_id) REFERENCES products (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE sale_payments (
  seq      BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  sale_id  VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  method   VARCHAR(16) NOT NULL,
  amount   BIGINT NOT NULL,
  CONSTRAINT sale_payments_method_ck CHECK (method IN ('CASH', 'CARD', 'EASYPAISA', 'JAZZCASH', 'BANK_TRANSFER')),
  CONSTRAINT sale_payments_amount_ck CHECK (amount >= 0),
  CONSTRAINT sale_payments_sale_fk FOREIGN KEY (sale_id) REFERENCES sales (id) ON DELETE CASCADE,
  KEY sale_payments_sale_idx (sale_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE customer_ledger (
  seq          BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  id           VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  branch_id    VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  customer_id  VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  type         VARCHAR(16) NOT NULL,
  amount       BIGINT NOT NULL,
  sale_id      VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  method       VARCHAR(16) NULL,
  created_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT customer_ledger_id_uq UNIQUE (id),
  CONSTRAINT customer_ledger_type_ck CHECK (type IN ('SALE', 'PAYMENT')),
  CONSTRAINT customer_ledger_amount_ck CHECK (amount <> 0),
  CONSTRAINT customer_ledger_method_ck CHECK (method IN ('CASH', 'CARD', 'EASYPAISA', 'JAZZCASH', 'BANK_TRANSFER')),
  CONSTRAINT customer_ledger_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id),
  CONSTRAINT customer_ledger_customer_fk FOREIGN KEY (customer_id) REFERENCES customers (id),
  CONSTRAINT customer_ledger_sale_fk FOREIGN KEY (sale_id) REFERENCES sales (id),
  KEY customer_ledger_customer_idx (branch_id, customer_id, seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE loyalty_transactions (
  seq          BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  id           VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  branch_id    VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  customer_id  VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  type         VARCHAR(16) NOT NULL,
  points       INT NOT NULL,
  sale_id      VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  created_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT loyalty_transactions_id_uq UNIQUE (id),
  CONSTRAINT loyalty_transactions_type_ck CHECK (type IN ('EARN', 'REDEEM', 'REVERSAL')),
  CONSTRAINT loyalty_transactions_points_ck CHECK (points <> 0),
  CONSTRAINT loyalty_transactions_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id),
  CONSTRAINT loyalty_transactions_customer_fk FOREIGN KEY (customer_id) REFERENCES customers (id),
  CONSTRAINT loyalty_transactions_sale_fk FOREIGN KEY (sale_id) REFERENCES sales (id),
  KEY loyalty_transactions_customer_idx (branch_id, customer_id, seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE loyalty_settings (
  branch_id               VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  enabled                 TINYINT(1) NOT NULL,
  mode                    VARCHAR(16) NOT NULL,
  min_bill_amount         BIGINT NOT NULL,
  unit_amount             BIGINT NOT NULL,
  points_per_unit         INT NOT NULL,
  redeem_value_per_point  BIGINT NOT NULL,
  CONSTRAINT loyalty_settings_mode_ck CHECK (mode IN ('PER_BILL', 'MONTHLY')),
  CONSTRAINT loyalty_settings_min_ck CHECK (min_bill_amount >= 0),
  CONSTRAINT loyalty_settings_unit_ck CHECK (unit_amount > 0),
  CONSTRAINT loyalty_settings_ppu_ck CHECK (points_per_unit >= 0),
  CONSTRAINT loyalty_settings_redeem_ck CHECK (redeem_value_per_point >= 0),
  CONSTRAINT loyalty_settings_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Receipt numbers: one counter per branch, bumped inside the bill's own transaction,
-- so a failed bill never uses up a number and two bills never get the same one.
CREATE TABLE receipt_counters (
  branch_id  VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  last_no    BIGINT NOT NULL,
  CONSTRAINT receipt_counters_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

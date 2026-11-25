-- Returns (wapsi). Same tables as the PostgreSQL schema (apps/api/migrations/002_returns.sql).
-- Also teaches three existing tables the new kinds of rows a return writes.

CREATE TABLE sale_returns (
  seq                 BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  id                  VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  branch_id           VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  sale_id             VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  return_no           VARCHAR(30) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  client_id           VARCHAR(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  user_id             VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at          DATETIME(3) NOT NULL,
  reason              VARCHAR(500) NULL,
  refund_total        BIGINT NOT NULL,
  credit_reversed     BIGINT NOT NULL,
  cash_refund         BIGINT NOT NULL,
  refund_method       VARCHAR(16) NOT NULL,
  points_restored     INT NOT NULL,
  loyalty_adjustment  INT NOT NULL,
  cost_returned       BIGINT NOT NULL,
  CONSTRAINT sale_returns_id_uq UNIQUE (id),
  CONSTRAINT sale_returns_branch_client_uq UNIQUE (branch_id, client_id),
  CONSTRAINT sale_returns_sale_no_uq UNIQUE (sale_id, return_no),
  CONSTRAINT sale_returns_refund_ck CHECK (refund_total >= 0 AND credit_reversed >= 0 AND cash_refund >= 0),
  CONSTRAINT sale_returns_method_ck CHECK (refund_method IN ('CASH', 'CARD', 'EASYPAISA', 'JAZZCASH', 'BANK_TRANSFER')),
  CONSTRAINT sale_returns_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id),
  CONSTRAINT sale_returns_sale_fk FOREIGN KEY (sale_id) REFERENCES sales (id),
  CONSTRAINT sale_returns_user_fk FOREIGN KEY (user_id) REFERENCES users (id),
  KEY sale_returns_sale_idx (sale_id, seq),
  KEY sale_returns_branch_idx (branch_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE sale_return_lines (
  return_id    VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  line_no      INT NOT NULL,
  product_id   VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name         VARCHAR(255) NOT NULL,
  quantity     DECIMAL(12,3) NOT NULL,
  refund_base  BIGINT NOT NULL,
  cost         BIGINT NOT NULL,
  restocked    TINYINT(1) NOT NULL,
  PRIMARY KEY (return_id, line_no),
  CONSTRAINT sale_return_lines_qty_ck CHECK (quantity > 0),
  CONSTRAINT sale_return_lines_return_fk FOREIGN KEY (return_id) REFERENCES sale_returns (id) ON DELETE CASCADE,
  CONSTRAINT sale_return_lines_product_fk FOREIGN KEY (product_id) REFERENCES products (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE stock_movements DROP CONSTRAINT stock_movements_kind_ck;
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_kind_ck
  CHECK (kind IN ('OPENING', 'PURCHASE', 'SALE', 'DAMAGE', 'ADJUSTMENT', 'RETURN_TO_SUPPLIER', 'RETURN'));

ALTER TABLE customer_ledger DROP CONSTRAINT customer_ledger_type_ck;
ALTER TABLE customer_ledger ADD CONSTRAINT customer_ledger_type_ck CHECK (type IN ('SALE', 'PAYMENT', 'RETURN'));

ALTER TABLE loyalty_transactions DROP CONSTRAINT loyalty_transactions_type_ck;
ALTER TABLE loyalty_transactions ADD CONSTRAINT loyalty_transactions_type_ck CHECK (type IN ('EARN', 'REDEEM', 'REVERSAL', 'RESTORE'));

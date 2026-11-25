-- Sending goods back to the supplier (maal wapsi). Same tables as the PostgreSQL schema (apps/api/migrations/004_purchase_returns.sql).
-- A return writes a 'RETURN_TO_SUPPLIER' stock movement (already allowed) and two new kinds of supplier statement rows:
--   supplier_ledger.type 'RETURN' (credit, lowers what we owe) and 'REFUND' (cash the supplier handed back).

CREATE TABLE purchase_returns (
  seq              BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  id               VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  branch_id        VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  purchase_id      VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  return_no        VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  client_id        VARCHAR(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  user_id          VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at       DATETIME(3) NOT NULL,
  reason           VARCHAR(500) NULL,
  credit_total     BIGINT NOT NULL,
  refund_received  BIGINT NOT NULL,
  refund_method    VARCHAR(16) NULL,
  CONSTRAINT purchase_returns_id_uq UNIQUE (id),
  CONSTRAINT purchase_returns_branch_client_uq UNIQUE (branch_id, client_id),
  CONSTRAINT purchase_returns_purchase_no_uq UNIQUE (purchase_id, return_no),
  CONSTRAINT purchase_returns_amounts_ck CHECK (credit_total >= 0 AND refund_received >= 0 AND refund_received <= credit_total),
  CONSTRAINT purchase_returns_method_ck CHECK (refund_method IN ('CASH', 'CARD', 'EASYPAISA', 'JAZZCASH', 'BANK_TRANSFER')),
  CONSTRAINT purchase_returns_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id),
  CONSTRAINT purchase_returns_purchase_fk FOREIGN KEY (purchase_id) REFERENCES purchases (id),
  CONSTRAINT purchase_returns_user_fk FOREIGN KEY (user_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE purchase_return_lines (
  return_id   VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  line_no     INT NOT NULL,
  product_id  VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name        VARCHAR(255) NOT NULL,
  quantity    DECIMAL(12,3) NOT NULL,
  credit      BIGINT NOT NULL,
  PRIMARY KEY (return_id, line_no),
  CONSTRAINT purchase_return_lines_ck CHECK (quantity > 0 AND credit >= 0),
  CONSTRAINT purchase_return_lines_return_fk FOREIGN KEY (return_id) REFERENCES purchase_returns (id) ON DELETE CASCADE,
  CONSTRAINT purchase_return_lines_product_fk FOREIGN KEY (product_id) REFERENCES products (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE supplier_ledger DROP CONSTRAINT supplier_ledger_type_ck;
ALTER TABLE supplier_ledger ADD CONSTRAINT supplier_ledger_type_ck CHECK (type IN ('PURCHASE', 'PAYMENT', 'RETURN', 'REFUND'));

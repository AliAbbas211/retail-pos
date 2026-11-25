-- Online orders placed by customers through the customer app (apps/customer).
-- Same tables as the PostgreSQL schema (apps/api/migrations/008_orders.sql).

CREATE TABLE orders (
  seq          BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  id           VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  branch_id    VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  order_no     VARCHAR(30) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  client_id    VARCHAR(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  customer_id  VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  status       VARCHAR(16) NOT NULL,
  item_count   DECIMAL(12,3) NOT NULL,
  subtotal     BIGINT NOT NULL,
  note         VARCHAR(500) NULL,
  created_at   DATETIME(3) NOT NULL,
  updated_at   DATETIME(3) NOT NULL,
  CONSTRAINT orders_id_uq UNIQUE (id),
  CONSTRAINT orders_branch_client_uq UNIQUE (branch_id, client_id),
  CONSTRAINT orders_branch_no_uq UNIQUE (branch_id, order_no),
  CONSTRAINT orders_status_ck CHECK (status IN ('PENDING', 'ACCEPTED', 'REJECTED', 'READY', 'COMPLETED', 'CANCELLED')),
  CONSTRAINT orders_amounts_ck CHECK (item_count > 0 AND subtotal >= 0),
  CONSTRAINT orders_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id),
  CONSTRAINT orders_customer_fk FOREIGN KEY (customer_id) REFERENCES customers (id),
  KEY orders_branch_idx (branch_id, seq),
  KEY orders_branch_status_idx (branch_id, status, seq),
  KEY orders_customer_idx (branch_id, customer_id, seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE order_lines (
  order_id    VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  line_no     INT NOT NULL,
  product_id  VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name        VARCHAR(255) NOT NULL,
  quantity    DECIMAL(12,3) NOT NULL,
  unit_price  BIGINT NOT NULL,
  line_total  BIGINT NOT NULL,
  PRIMARY KEY (order_id, line_no),
  CONSTRAINT order_lines_qty_ck CHECK (quantity > 0 AND unit_price >= 0 AND line_total >= 0),
  CONSTRAINT order_lines_order_fk FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE CASCADE,
  CONSTRAINT order_lines_product_fk FOREIGN KEY (product_id) REFERENCES products (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE order_counters (
  branch_id  VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  last_no    BIGINT NOT NULL,
  CONSTRAINT order_counters_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

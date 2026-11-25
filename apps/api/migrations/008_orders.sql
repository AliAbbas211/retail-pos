-- Online orders placed by customers through the customer app (apps/customer).
-- A separate flow from in-store purchases/sales: no discount/payment here, staff
-- accepts/rejects and the order turns into a real sale at pickup/delivery time.

CREATE TABLE orders (
  seq          bigserial,
  id           uuid PRIMARY KEY,
  branch_id    uuid NOT NULL REFERENCES branches (id),
  order_no     text NOT NULL,
  client_id    text NOT NULL,
  customer_id  uuid NOT NULL REFERENCES customers (id),
  status       text NOT NULL CHECK (status IN ('PENDING', 'ACCEPTED', 'REJECTED', 'READY', 'COMPLETED', 'CANCELLED')),
  item_count   numeric(12, 3) NOT NULL CHECK (item_count > 0),
  subtotal     bigint NOT NULL CHECK (subtotal >= 0),
  note         text,
  created_at   timestamptz NOT NULL,
  updated_at   timestamptz NOT NULL,
  CONSTRAINT orders_branch_client_uq UNIQUE (branch_id, client_id),
  CONSTRAINT orders_branch_no_uq UNIQUE (branch_id, order_no)
);
CREATE INDEX orders_branch_idx ON orders (branch_id, seq DESC);
CREATE INDEX orders_branch_status_idx ON orders (branch_id, status, seq DESC);
CREATE INDEX orders_customer_idx ON orders (branch_id, customer_id, seq DESC);

CREATE TABLE order_lines (
  order_id    uuid NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  line_no     integer NOT NULL,
  product_id  uuid NOT NULL REFERENCES products (id),
  name        text NOT NULL,
  quantity    numeric(12, 3) NOT NULL CHECK (quantity > 0),
  unit_price  bigint NOT NULL CHECK (unit_price >= 0),
  line_total  bigint NOT NULL CHECK (line_total >= 0),
  PRIMARY KEY (order_id, line_no)
);

CREATE TABLE order_counters (
  branch_id  uuid PRIMARY KEY REFERENCES branches (id),
  last_no    bigint NOT NULL
);

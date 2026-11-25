-- Retail POS: first database schema (PostgreSQL 14 or newer).
-- Money is bigint paisa (1 Rs = 100 paisa). Quantities are numeric(12,3) so kg and litre work.
-- Stock is never stored as a number: on-hand = SUM(stock_movements.quantity).
-- Udhaar balance = SUM(customer_ledger.amount). Loyalty balance = SUM(loyalty_transactions.points).
-- `seq` columns keep rows in the order they were written.

CREATE TABLE branches (
  id          uuid PRIMARY KEY,
  name        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id                    uuid PRIMARY KEY,
  branch_id             uuid NOT NULL REFERENCES branches (id),
  name                  text NOT NULL,
  identifier            text NOT NULL,
  password_hash         text NOT NULL,
  role                  text NOT NULL CHECK (role IN ('OWNER', 'MANAGER', 'CASHIER')),
  max_discount_percent  numeric(5, 2) CHECK (max_discount_percent BETWEEN 0 AND 100),
  is_active             boolean NOT NULL DEFAULT true,
  failed_attempts       integer NOT NULL DEFAULT 0,
  locked_until          timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_identifier_uq UNIQUE (identifier)
);
CREATE INDEX users_branch_idx ON users (branch_id);

CREATE TABLE products (
  id                    uuid PRIMARY KEY,
  branch_id             uuid NOT NULL REFERENCES branches (id),
  name                  text NOT NULL,
  barcode               text,
  unit                  text NOT NULL CHECK (unit IN ('PIECE', 'KG', 'GRAM', 'LITRE', 'METRE', 'DOZEN', 'PACK', 'CARTON')),
  cost_price            bigint NOT NULL CHECK (cost_price >= 0),
  sale_price            bigint NOT NULL CHECK (sale_price >= 0),
  reorder_level         numeric(12, 3) CHECK (reorder_level >= 0),
  purchase_limit_qty    numeric(12, 3) CHECK (purchase_limit_qty > 0),
  purchase_limit_period text CHECK (purchase_limit_period IN ('PER_ORDER', 'PER_DAY')),
  created_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT products_branch_barcode_uq UNIQUE (branch_id, barcode),
  CONSTRAINT products_limit_complete CHECK ((purchase_limit_qty IS NULL) = (purchase_limit_period IS NULL))
);
CREATE INDEX products_branch_name_idx ON products (branch_id, name);

CREATE TABLE price_changes (
  seq             bigserial PRIMARY KEY,
  id              uuid NOT NULL UNIQUE,
  branch_id       uuid NOT NULL REFERENCES branches (id),
  product_id      uuid NOT NULL REFERENCES products (id),
  old_cost_price  bigint NOT NULL,
  new_cost_price  bigint NOT NULL,
  old_sale_price  bigint NOT NULL,
  new_sale_price  bigint NOT NULL,
  changed_by      uuid NOT NULL REFERENCES users (id),
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX price_changes_product_idx ON price_changes (branch_id, product_id, seq);

CREATE TABLE stock_movements (
  seq         bigserial PRIMARY KEY,
  id          uuid NOT NULL UNIQUE,
  branch_id   uuid NOT NULL REFERENCES branches (id),
  product_id  uuid NOT NULL REFERENCES products (id),
  quantity    numeric(12, 3) NOT NULL CHECK (quantity <> 0),
  kind        text NOT NULL CHECK (kind IN ('OPENING', 'PURCHASE', 'SALE', 'DAMAGE', 'ADJUSTMENT', 'RETURN_TO_SUPPLIER')),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stock_movements_product_idx ON stock_movements (branch_id, product_id);

CREATE TABLE customers (
  id            uuid PRIMARY KEY,
  branch_id     uuid NOT NULL REFERENCES branches (id),
  name          text NOT NULL,
  phone         text NOT NULL,
  credit_limit  bigint CHECK (credit_limit >= 0),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customers_branch_phone_uq UNIQUE (branch_id, phone)
);

CREATE TABLE sales (
  id                      uuid PRIMARY KEY,
  branch_id               uuid NOT NULL REFERENCES branches (id),
  receipt_no              text NOT NULL,
  client_id               text NOT NULL,
  cashier_id              uuid NOT NULL REFERENCES users (id),
  customer_id             uuid REFERENCES customers (id),
  sold_at                 timestamptz NOT NULL,
  created_at              timestamptz NOT NULL DEFAULT now(),
  subtotal                bigint NOT NULL,
  item_discount_total     bigint NOT NULL,
  bill_discount           bigint NOT NULL,
  loyalty_redeemed        integer NOT NULL,
  loyalty_redeemed_amount bigint NOT NULL,
  net_total               bigint NOT NULL CHECK (net_total >= 0),
  cost_total              bigint NOT NULL,
  profit                  bigint NOT NULL,
  loyalty_earned          integer NOT NULL,
  credit_amount           bigint NOT NULL CHECK (credit_amount >= 0),
  warnings                jsonb NOT NULL DEFAULT '[]',
  status                  text NOT NULL CHECK (status IN ('COMPLETED')),
  CONSTRAINT sales_branch_client_uq UNIQUE (branch_id, client_id),
  CONSTRAINT sales_branch_receipt_uq UNIQUE (branch_id, receipt_no)
);
CREATE INDEX sales_branch_sold_idx ON sales (branch_id, sold_at DESC);
CREATE INDEX sales_customer_idx ON sales (branch_id, customer_id, sold_at);

CREATE TABLE sale_lines (
  sale_id          uuid NOT NULL REFERENCES sales (id) ON DELETE CASCADE,
  line_no          integer NOT NULL,
  product_id       uuid NOT NULL REFERENCES products (id),
  name             text NOT NULL,
  quantity         numeric(12, 3) NOT NULL CHECK (quantity > 0),
  unit_price       bigint NOT NULL,
  gross            bigint NOT NULL,
  discount_amount  bigint NOT NULL,
  net              bigint NOT NULL,
  cost             bigint NOT NULL,
  PRIMARY KEY (sale_id, line_no)
);

CREATE TABLE sale_payments (
  seq      bigserial PRIMARY KEY,
  sale_id  uuid NOT NULL REFERENCES sales (id) ON DELETE CASCADE,
  method   text NOT NULL CHECK (method IN ('CASH', 'CARD', 'EASYPAISA', 'JAZZCASH', 'BANK_TRANSFER')),
  amount   bigint NOT NULL CHECK (amount >= 0)
);
CREATE INDEX sale_payments_sale_idx ON sale_payments (sale_id);

CREATE TABLE customer_ledger (
  seq          bigserial PRIMARY KEY,
  id           uuid NOT NULL UNIQUE,
  branch_id    uuid NOT NULL REFERENCES branches (id),
  customer_id  uuid NOT NULL REFERENCES customers (id),
  type         text NOT NULL CHECK (type IN ('SALE', 'PAYMENT')),
  amount       bigint NOT NULL CHECK (amount <> 0),
  sale_id      uuid REFERENCES sales (id),
  method       text CHECK (method IN ('CASH', 'CARD', 'EASYPAISA', 'JAZZCASH', 'BANK_TRANSFER')),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX customer_ledger_customer_idx ON customer_ledger (branch_id, customer_id, seq);

CREATE TABLE loyalty_transactions (
  seq          bigserial PRIMARY KEY,
  id           uuid NOT NULL UNIQUE,
  branch_id    uuid NOT NULL REFERENCES branches (id),
  customer_id  uuid NOT NULL REFERENCES customers (id),
  type         text NOT NULL CHECK (type IN ('EARN', 'REDEEM', 'REVERSAL')),
  points       integer NOT NULL CHECK (points <> 0),
  sale_id      uuid REFERENCES sales (id),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX loyalty_transactions_customer_idx ON loyalty_transactions (branch_id, customer_id, seq);

CREATE TABLE loyalty_settings (
  branch_id            uuid PRIMARY KEY REFERENCES branches (id),
  enabled              boolean NOT NULL,
  mode                 text NOT NULL CHECK (mode IN ('PER_BILL', 'MONTHLY')),
  min_bill_amount      bigint NOT NULL CHECK (min_bill_amount >= 0),
  unit_amount          bigint NOT NULL CHECK (unit_amount > 0),
  points_per_unit      integer NOT NULL CHECK (points_per_unit >= 0),
  redeem_value_per_point bigint NOT NULL CHECK (redeem_value_per_point >= 0)
);

-- Receipt numbers: one counter per branch, bumped inside the bill's own transaction,
-- so a failed bill never uses up a number and two bills never get the same one.
CREATE TABLE receipt_counters (
  branch_id  uuid PRIMARY KEY REFERENCES branches (id),
  last_no    bigint NOT NULL
);

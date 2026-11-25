-- Purchasing (maal ki kharid): suppliers, what we owe them, and the purchases themselves.
-- Supplier balance = SUM(supplier_ledger.amount) (positive = we owe them). Stock still comes from stock_movements ('PURCHASE').

CREATE TABLE suppliers (
  id          uuid PRIMARY KEY,
  branch_id   uuid NOT NULL REFERENCES branches (id),
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  phone       text,
  address     text,
  created_at  timestamptz NOT NULL
);
CREATE UNIQUE INDEX suppliers_branch_name_uq ON suppliers (branch_id, lower(name));

CREATE TABLE purchases (
  seq                   bigserial,
  id                    uuid PRIMARY KEY,
  branch_id             uuid NOT NULL REFERENCES branches (id),
  purchase_no           text NOT NULL,
  client_id             text NOT NULL,
  supplier_id           uuid NOT NULL REFERENCES suppliers (id),
  supplier_invoice_no   text,
  user_id               uuid NOT NULL REFERENCES users (id),
  created_at            timestamptz NOT NULL,
  subtotal              bigint NOT NULL CHECK (subtotal >= 0),
  discount              bigint NOT NULL CHECK (discount >= 0),
  total                 bigint NOT NULL CHECK (total >= 0),
  paid                  bigint NOT NULL CHECK (paid >= 0),
  credit                bigint NOT NULL CHECK (credit >= 0),
  payment_method        text CHECK (payment_method IN ('CASH', 'CARD', 'EASYPAISA', 'JAZZCASH', 'BANK_TRANSFER')),
  note                  text,
  CONSTRAINT purchases_branch_client_uq UNIQUE (branch_id, client_id),
  CONSTRAINT purchases_branch_no_uq UNIQUE (branch_id, purchase_no)
);
CREATE INDEX purchases_branch_idx ON purchases (branch_id, seq DESC);
CREATE INDEX purchases_supplier_idx ON purchases (supplier_id, seq DESC);

CREATE TABLE purchase_lines (
  purchase_id     uuid NOT NULL REFERENCES purchases (id) ON DELETE CASCADE,
  line_no         integer NOT NULL,
  product_id      uuid NOT NULL REFERENCES products (id),
  name            text NOT NULL,
  quantity        numeric(12, 3) NOT NULL CHECK (quantity > 0),
  unit_cost       bigint NOT NULL CHECK (unit_cost >= 0),
  gross           bigint NOT NULL,
  discount_share  bigint NOT NULL,
  net             bigint NOT NULL,
  PRIMARY KEY (purchase_id, line_no)
);

CREATE TABLE supplier_ledger (
  seq          bigserial PRIMARY KEY,
  id           uuid NOT NULL UNIQUE,
  branch_id    uuid NOT NULL REFERENCES branches (id),
  supplier_id  uuid NOT NULL REFERENCES suppliers (id),
  type         text NOT NULL CHECK (type IN ('PURCHASE', 'PAYMENT')),
  amount       bigint NOT NULL CHECK (amount <> 0),
  purchase_id  uuid REFERENCES purchases (id),
  method       text CHECK (method IN ('CASH', 'CARD', 'EASYPAISA', 'JAZZCASH', 'BANK_TRANSFER')),
  note         text,
  created_at   timestamptz NOT NULL
);
CREATE INDEX supplier_ledger_supplier_idx ON supplier_ledger (branch_id, supplier_id, seq);

CREATE TABLE purchase_counters (
  branch_id  uuid PRIMARY KEY REFERENCES branches (id),
  last_no    bigint NOT NULL
);

-- Returns (wapsi). One row per return of a bill, with the goods that came back.
-- Also teaches three existing tables the new kinds of rows a return writes:
--   stock_movements.kind 'RETURN', customer_ledger.type 'RETURN', loyalty_transactions.type 'RESTORE'.

CREATE TABLE sale_returns (
  id                uuid PRIMARY KEY,
  branch_id         uuid NOT NULL REFERENCES branches (id),
  sale_id           uuid NOT NULL REFERENCES sales (id),
  return_no         text NOT NULL,
  client_id         text NOT NULL,
  user_id           uuid NOT NULL REFERENCES users (id),
  created_at        timestamptz NOT NULL,
  reason            text,
  refund_total      bigint NOT NULL CHECK (refund_total >= 0),
  credit_reversed   bigint NOT NULL CHECK (credit_reversed >= 0),
  cash_refund       bigint NOT NULL CHECK (cash_refund >= 0),
  refund_method     text NOT NULL CHECK (refund_method IN ('CASH', 'CARD', 'EASYPAISA', 'JAZZCASH', 'BANK_TRANSFER')),
  points_restored   integer NOT NULL CHECK (points_restored >= 0),
  loyalty_adjustment integer NOT NULL,
  cost_returned     bigint NOT NULL CHECK (cost_returned >= 0),
  seq               bigserial,
  CONSTRAINT sale_returns_branch_client_uq UNIQUE (branch_id, client_id),
  CONSTRAINT sale_returns_sale_no_uq UNIQUE (sale_id, return_no)
);
CREATE INDEX sale_returns_sale_idx ON sale_returns (sale_id, seq);
CREATE INDEX sale_returns_branch_idx ON sale_returns (branch_id, created_at);

CREATE TABLE sale_return_lines (
  return_id    uuid NOT NULL REFERENCES sale_returns (id) ON DELETE CASCADE,
  line_no      integer NOT NULL,
  product_id   uuid NOT NULL REFERENCES products (id),
  name         text NOT NULL,
  quantity     numeric(12, 3) NOT NULL CHECK (quantity > 0),
  refund_base  bigint NOT NULL,
  cost         bigint NOT NULL,
  restocked    boolean NOT NULL,
  PRIMARY KEY (return_id, line_no)
);

ALTER TABLE stock_movements DROP CONSTRAINT stock_movements_kind_check;
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_kind_check
  CHECK (kind IN ('OPENING', 'PURCHASE', 'SALE', 'DAMAGE', 'ADJUSTMENT', 'RETURN_TO_SUPPLIER', 'RETURN'));

ALTER TABLE customer_ledger DROP CONSTRAINT customer_ledger_type_check;
ALTER TABLE customer_ledger ADD CONSTRAINT customer_ledger_type_check CHECK (type IN ('SALE', 'PAYMENT', 'RETURN'));

ALTER TABLE loyalty_transactions DROP CONSTRAINT loyalty_transactions_type_check;
ALTER TABLE loyalty_transactions ADD CONSTRAINT loyalty_transactions_type_check CHECK (type IN ('EARN', 'REDEEM', 'REVERSAL', 'RESTORE'));

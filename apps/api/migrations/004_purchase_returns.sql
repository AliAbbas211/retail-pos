-- Sending goods back to the supplier (maal wapsi). One row per return of a purchase, with the goods that went back.
-- A return writes a 'RETURN_TO_SUPPLIER' stock movement (already allowed) and two new kinds of supplier statement rows:
--   supplier_ledger.type 'RETURN' (credit, lowers what we owe) and 'REFUND' (cash the supplier handed back).

CREATE TABLE purchase_returns (
  seq              bigserial,
  id               uuid PRIMARY KEY,
  branch_id        uuid NOT NULL REFERENCES branches (id),
  purchase_id      uuid NOT NULL REFERENCES purchases (id),
  return_no        text NOT NULL,
  client_id        text NOT NULL,
  user_id          uuid NOT NULL REFERENCES users (id),
  created_at       timestamptz NOT NULL,
  reason           text,
  credit_total     bigint NOT NULL CHECK (credit_total >= 0),
  refund_received  bigint NOT NULL CHECK (refund_received >= 0 AND refund_received <= credit_total),
  refund_method    text CHECK (refund_method IN ('CASH', 'CARD', 'EASYPAISA', 'JAZZCASH', 'BANK_TRANSFER')),
  CONSTRAINT purchase_returns_branch_client_uq UNIQUE (branch_id, client_id),
  CONSTRAINT purchase_returns_purchase_no_uq UNIQUE (purchase_id, return_no)
);
CREATE INDEX purchase_returns_purchase_idx ON purchase_returns (purchase_id, seq);

CREATE TABLE purchase_return_lines (
  return_id   uuid NOT NULL REFERENCES purchase_returns (id) ON DELETE CASCADE,
  line_no     integer NOT NULL,
  product_id  uuid NOT NULL REFERENCES products (id),
  name        text NOT NULL,
  quantity    numeric(12, 3) NOT NULL CHECK (quantity > 0),
  credit      bigint NOT NULL CHECK (credit >= 0),
  PRIMARY KEY (return_id, line_no)
);

ALTER TABLE supplier_ledger DROP CONSTRAINT supplier_ledger_type_check;
ALTER TABLE supplier_ledger ADD CONSTRAINT supplier_ledger_type_check CHECK (type IN ('PURCHASE', 'PAYMENT', 'RETURN', 'REFUND'));

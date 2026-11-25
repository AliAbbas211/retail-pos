-- Offline sync.
-- change_journal: one row per change to a product (row, price, limit, stock movement) or a customer (row, udhaar, points),
-- written when the change ARRIVES at the server (not when it happened on the phone), so a bill that syncs late is still
-- seen by every phone that pulls afterwards. A phone's cursor is the last `seq` it has seen.
CREATE TABLE change_journal (
  seq        bigserial PRIMARY KEY,
  branch_id  uuid NOT NULL REFERENCES branches (id),
  entity     text NOT NULL CHECK (entity IN ('PRODUCT', 'CUSTOMER')),
  entity_id  uuid NOT NULL,
  at         timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX change_journal_branch_seq_idx ON change_journal (branch_id, seq);

-- An udhaar payment taken offline can be sent twice: the phone's own id makes it count once.
ALTER TABLE customer_ledger ADD COLUMN client_id text;
CREATE UNIQUE INDEX customer_ledger_client_uq ON customer_ledger (branch_id, client_id) WHERE client_id IS NOT NULL;

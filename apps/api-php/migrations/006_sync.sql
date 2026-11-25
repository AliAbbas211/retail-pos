-- Offline sync (same as apps/api/migrations/006_sync.sql).
-- change_journal: one row per change to a product (row, price, limit, stock movement) or a customer (row, udhaar, points),
-- written when the change ARRIVES at the server (not when it happened on the phone), so a bill that syncs late is still
-- seen by every phone that pulls afterwards. A phone's cursor is the last `seq` it has seen.
CREATE TABLE change_journal (
  seq        BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  branch_id  VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  entity     VARCHAR(10) NOT NULL,
  entity_id  VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  at         DATETIME(3) NOT NULL,
  CONSTRAINT change_journal_entity_ck CHECK (entity IN ('PRODUCT', 'CUSTOMER')),
  CONSTRAINT change_journal_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id),
  KEY change_journal_branch_seq_idx (branch_id, seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- An udhaar payment taken offline can be sent twice: the phone's own id makes it count once.
-- (A UNIQUE key allows many NULLs, so payments without a clientId are not affected.)
ALTER TABLE customer_ledger
  ADD COLUMN client_id VARCHAR(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  ADD CONSTRAINT customer_ledger_client_uq UNIQUE (branch_id, client_id);

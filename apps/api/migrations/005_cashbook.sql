-- Cash book (rozana ka hisaab): expenses (kharcha), cash the owner puts in or takes out, and the daily closing.
-- Cash from bills, udhaar payments, returns and suppliers is NOT copied here: it is read from the tables that already hold it.

CREATE TABLE cash_entries (
  seq         bigserial,
  id          uuid PRIMARY KEY,
  branch_id   uuid NOT NULL REFERENCES branches (id),
  client_id   text NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('EXPENSE', 'CASH_IN', 'CASH_OUT')),
  amount      bigint NOT NULL CHECK (amount > 0),
  method      text NOT NULL CHECK (method IN ('CASH', 'CARD', 'EASYPAISA', 'JAZZCASH', 'BANK_TRANSFER')),
  category    text,
  note        text,
  user_id     uuid NOT NULL REFERENCES users (id),
  created_at  timestamptz NOT NULL,
  CONSTRAINT cash_entries_branch_client_uq UNIQUE (branch_id, client_id),
  -- Only an expense may be paid another way; the owner's cash in / out is always cash.
  CONSTRAINT cash_entries_cash_only_ck CHECK (kind = 'EXPENSE' OR method = 'CASH')
);
CREATE INDEX cash_entries_branch_time_idx ON cash_entries (branch_id, created_at);

CREATE TABLE cash_closings (
  seq            bigserial,
  id             uuid PRIMARY KEY,
  branch_id      uuid NOT NULL REFERENCES branches (id),
  client_id      text NOT NULL,
  business_date  date NOT NULL,
  opening_cash   bigint NOT NULL CHECK (opening_cash >= 0),
  expected_cash  bigint NOT NULL,
  counted_cash   bigint NOT NULL CHECK (counted_cash >= 0),
  variance       bigint NOT NULL,
  status         text NOT NULL CHECK (status IN ('BALANCED', 'SHORT', 'OVER')),
  note           text,
  user_id        uuid NOT NULL REFERENCES users (id),
  closed_at      timestamptz NOT NULL,
  summary        jsonb NOT NULL,
  CONSTRAINT cash_closings_branch_client_uq UNIQUE (branch_id, client_id),
  CONSTRAINT cash_closings_branch_date_uq UNIQUE (branch_id, business_date)
);

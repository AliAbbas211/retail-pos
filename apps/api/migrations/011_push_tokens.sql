-- One row per customer device that has granted push-notification permission in the ordering app.
-- A device re-registering (reinstall, re-login) just updates which customer the token belongs to.

CREATE TABLE push_tokens (
  id          uuid PRIMARY KEY,
  branch_id   uuid NOT NULL REFERENCES branches (id),
  customer_id uuid NOT NULL REFERENCES customers (id),
  token       text NOT NULL,
  platform    text NOT NULL CHECK (platform IN ('ios', 'android', 'web')),
  created_at  timestamptz NOT NULL,
  updated_at  timestamptz NOT NULL
);
CREATE UNIQUE INDEX push_tokens_token_uq ON push_tokens (token);
CREATE INDEX push_tokens_customer_idx ON push_tokens (branch_id, customer_id);

-- Customer self-service login for the ordering app. Separate from staff `users`, but each
-- account links to a `customers` row so credit limit, loyalty points and order history are one person.

CREATE TABLE customer_accounts (
  id             uuid PRIMARY KEY,
  branch_id      uuid NOT NULL REFERENCES branches (id),
  customer_id    uuid NOT NULL REFERENCES customers (id),
  phone          text NOT NULL,
  password_hash  text NOT NULL,
  created_at     timestamptz NOT NULL
);
CREATE UNIQUE INDEX customer_accounts_phone_uq ON customer_accounts (phone);
CREATE INDEX customer_accounts_customer_idx ON customer_accounts (customer_id);

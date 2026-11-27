-- Brute-force protection for the customer ordering app's own login (previously only staff
-- login had this). Same shape as the `users.failed_attempts`/`locked_until` columns
-- (001_init.sql). Same change on the PostgreSQL schema (apps/api/migrations).

ALTER TABLE customer_accounts
  ADD COLUMN failed_attempts INT NOT NULL DEFAULT 0,
  ADD COLUMN locked_until DATETIME(3) NULL;

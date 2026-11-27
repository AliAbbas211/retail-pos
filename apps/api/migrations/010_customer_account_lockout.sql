-- Brute-force protection for the customer ordering app's own login (previously only staff
-- login had this). Same shape as `users.failed_attempts`/`locked_until` (001_init.sql). Same
-- change on the MySQL schema (apps/api-php/migrations).

ALTER TABLE customer_accounts ADD COLUMN failed_attempts integer NOT NULL DEFAULT 0;
ALTER TABLE customer_accounts ADD COLUMN locked_until timestamptz;

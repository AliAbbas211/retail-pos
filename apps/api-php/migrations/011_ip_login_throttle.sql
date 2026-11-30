-- Brute-force protection across accounts from the same IP: the existing lockout (001_init.sql,
-- 010_customer_account_lockout.sql) only locks ONE account after repeated wrong passwords against
-- IT, so an attacker spraying many different identifiers/phones from one IP was never slowed down.
-- This tracks failed logins per IP, for staff login and customer login together (both call the
-- same IpThrottle), separately from per-account lockout.

CREATE TABLE ip_login_attempts (
  ip             VARCHAR(64) NOT NULL PRIMARY KEY,
  failed_attempts INT NOT NULL DEFAULT 0,
  locked_until   DATETIME(3) NULL,
  updated_at     DATETIME(3) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

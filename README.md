# Retail POS (Android-first, offline-first)

Retail POS + inventory, with customer ordering built into the same Android app (one login screen for staff, one for customers). Android only (Google Play + optional direct APK).
Built **test-first (TDD)**: every rule in `packages/core` has a failing test written before the code.

## Layout

```
packages/core   Pure TypeScript business rules (no I/O) — money, discount, loyalty, sale calculation
packages/sync-client  The phone's offline brain (no UI): queue, local cache, LocalShop (billing), SyncClient, HttpTransport
packages/pos-kit      Phone app logic without UI: cart, receipt (+ESC/POS), login session, payment plan, rupee parsing
apps/pos        Expo (React Native) Android app: staff/cashier screens AND the customer ordering screens (under src/app/(customer)/), see docs/POS-APP.md
apps/api        Fastify HTTP API on PostgreSQL (SQL migrations). Auth, items/stock, billing, udhaar, loyalty, purchase limits. For a VPS.
apps/api-php    The SAME API in PHP 8.1+ on MySQL/MariaDB, no Composer needed. For normal (shared) hosting.
apps/web        React + Vite web admin (the dashboard the shop owner/admin uses in a browser)
docs            DEPLOY-HOSTINGER.md (VPS/Easypanel), DEPLOY-HOSTINGER-SHARED.md (shared hosting), design/ (early drafts)
```

## Run

```bash
npm install
npm test            # all workspaces
npm run typecheck
```

Tests run against a **real PostgreSQL** (started automatically from `embedded-postgres`), not a mock.

Run the server locally (needs a PostgreSQL and two environment variables):

```bash
export DATABASE_URL="postgresql://user:pass@localhost:5432/retail"
export JWT_SECRET="$(openssl rand -hex 32)"      # at least 32 characters
npm run create-owner -w @retail-pos/api          # once: needs BRANCH_NAME, OWNER_NAME, OWNER_LOGIN, OWNER_PASSWORD
npm start -w @retail-pos/api                     # creates/updates tables, then listens on PORT (default 3000)
```

`GET /health` answers `{"status":"ok"}` (503 if the database is unreachable). Deploying on Hostinger VPS: see `docs/DEPLOY-HOSTINGER.md`.

## Two backends, one API (apps/api and apps/api-php)

The mobile app and the web admin talk to one API contract. Two servers implement it, so a client without a VPS budget can use
ordinary Hostinger hosting:

| | `apps/api` | `apps/api-php` |
|---|---|---|
| Runs on | Node.js + PostgreSQL (VPS / Docker / Easypanel) | PHP 8.1+ + MySQL/MariaDB (shared hosting) |
| Deploy guide | `docs/DEPLOY-HOSTINGER.md` | `docs/DEPLOY-HOSTINGER-SHARED.md` |
| Business rules | `packages/core` (TypeScript) | `apps/api-php/src/Core` (port of core) |

They are kept identical by tests, not by hope:

- `packages/core` writes **golden vectors** (`npm run golden -w @retail-pos/core` → `apps/api-php/tests/golden/core.json`);
  PHPUnit checks the PHP port gives the same numbers (money, discounts, loyalty, shop-time, sale totals).
- The **same HTTP tests** that run in-process against Node run over real HTTP against PHP + MariaDB:
  `npm run test:php -w @retail-pos/api` (needs `php` with pdo_mysql and `mariadb-server` on the machine).
- PHP has its own unit/integration tests (real MariaDB): `cd apps/api-php && phpunit -c phpunit.xml`
  (`apt install phpunit php-mysql mariadb-server`; no Composer needed, tests use a tiny autoloader).

Shared hosting cannot keep a process running, so there is no push; the apps poll for new orders.
Backups need no `mysqldump`: `php bin/backup.php` (cron) and `php bin/restore.php file --yes`.

## API (apps/api) — done so far

**Login and roles:** `POST /auth/login` (phone or email + password, token valid 12 hours), `GET /auth/me`, and owner-only
`POST /users`, `GET /users`, `PATCH /users/:id/active`. Roles: OWNER (everything), MANAGER (items, stock, refunds, reports),
CASHIER (view items, bill, give discounts). Passwords use scrypt with a salt (minimum 8 characters). Five wrong passwords lock
the account for 15 minutes. The branch always comes from the signed-in user, never from the request. Deactivated staff lose
access immediately, even with an old token. A cashier's `maxDiscountPercent` is stored and will be enforced in the billing module.
The server reads `JWT_SECRET` (at least 32 characters) from the environment and refuses to start without it.

| Endpoint | What it does |
|---|---|
| `POST /products` | Add an item (name, barcode, unit, kharid/bechne ki qeemat, opening stock, reorder level). 409 on a duplicate barcode in the same branch. |
| `GET /products?search=&status=OK\|LOW\|OUT` | Item list with on-hand stock, status, profit per unit and margin. |
| `GET /products/:id` | One item. |
| `PATCH /products/:id/prices` | Change purchase and/or selling price at any time (manager/owner). New bills use the new price at once; old bills keep theirs. `GET /products/:id/price-history` lists who changed what and when. |
| `POST /products/:id/stock-in` / `stock-out` | "Maal aya" / "maal gaya" (reason: SALE, DAMAGE, ADJUSTMENT, RETURN_TO_SUPPLIER). |
| `GET /products/:id/stock-history` | Every movement; the sum equals on-hand stock. |

Code is split into a service (rules), a repository interface and routes. The same
repository tests run on an in-memory store and on real PostgreSQL. Stock may go below zero on purpose
(shops often sell before the stock-in is entered); the item list shows such items as OUT.


**Billing, udhaar and loyalty:**

| Endpoint | What it does |
|---|---|
| `POST /sales` | Save a bill. Prices come from the server, never the client. Takes stock out, adds the credit part to the customer's udhaar ledger, redeems and earns loyalty points. 201 for a new bill, 200 with the same bill when the same `clientId` is sent again (safe offline retry). |
| `GET /sales`, `GET /sales/:id` | Bills, newest first. Cashiers do not see cost or profit. |
| `POST /customers`, `GET /customers?search=`, `GET /customers/:id` | Customers with udhaar balance and points. Phone is unique per branch; optional credit limit. |
| `GET /customers/:id/ledger` | Udhaar ledger with a running balance. |
| `POST /customers/:id/payments` | "Paisay lo". Cannot take more than the customer owes. |
| `GET/PUT /settings/loyalty` | Owner sets enabled, PER_BILL or MONTHLY, threshold, earn rate and redeem value. |

Purchase limit: the number is **not fixed**. Each item has its own limit (or none), set when the item is added and changed any time by a manager/owner from the admin: `PUT /products/:id/purchase-limit` (`{ quantity, period }`) and `DELETE /products/:id/purchase-limit`. An item can carry `purchaseLimit: { quantity, period: PER_ORDER | PER_DAY }` (e.g. 5 per customer while 50 are in stock). Cashiers are blocked above it (422 `PURCHASE_LIMIT_EXCEEDED`); managers and owners may override. PER_DAY counts what the same customer already bought that shop day (UTC+5); a walk-in bill with no customer is checked per bill only. The customer ordering app will use the same check.

Bill rules: a cashier's discount is limited by their `maxDiscountPercent` (a cashier with no limit set cannot discount); payments
plus udhaar must equal the net total exactly; `soldAt` keeps the real time of an offline sale (future dates are rejected);
MONTHLY loyalty uses the shop's calendar month (UTC+5). Writes happen after every check passes, all inside one database transaction.

## Rules implemented in `packages/core`

| Rule | Behaviour |
|---|---|
| Money | Integer **paisa** only. `rs(10.05) = 1005`. Percentages round half-up. |
| Discount | **Percent (0–100) or fixed amount**, at item level and at bill level. Capped so a line/bill never goes below 0. |
| Order of calculation | line gross → item discount → bill discount → loyalty redemption → loyalty earned. |
| Date offers | `isActiveOn()` — start/end inclusive, can be switched off. |
| Cashier limit | `discountExceedsCashierLimit()` — fixed amounts are compared by effective %. |
| Margin guard | Warnings `LINE_BELOW_COST` / `BILL_BELOW_COST` when sold under purchase price after discounts. |
| Profit | `netTotal − costTotal`, after all discounts (cost is snapshotted per sale line). |
| Permissions | `can(role, permission)` for OWNER, MANAGER, CASHIER. |
| Inventory | `stockOnHand` (sum of movements), `stockStatus` (OK / LOW / OUT), `unitProfit`, `validateProductInput` (barcode 6–14 digits, whole units reject fractional stock, below-cost warning). |
| Loyalty | Threshold **Rs 10,000 and above**, default 1 point per Rs 100, 1 point = Rs 1. All numbers and the **mode** are owner settings (web admin → `LoyaltySetting`). |
| Loyalty mode `PER_BILL` | Each bill must reach the threshold on its own, measured on the amount actually payable (after discounts and points redeemed). |
| Loyalty mode `MONTHLY` | Customer's calendar-month payable spend is added up (shop time, default UTC+5). When the month total reaches the threshold the whole month earns points (catch-up); later bills earn their own share. Floors on the running total, so no fractions are lost. |
| Loyalty on returns | `PER_BILL`: reversed proportionally to the refunded share, rounded up, never more than earned. `MONTHLY`: `reconcilePeriodPoints()` recomputes entitlement from the month's net spend and returns the signed correction. |

### Returns (wapsi) — done

| Endpoint | What it does |
|---|---|
| `POST /sales/:id/returns` | Hand back some lines of a bill: `{clientId, items:[{lineNo, quantity, restock?}], refundMethod?, reason?}`. 201 on create, 200 if the same `clientId` is sent again. Needs `sales.refund` (OWNER, MANAGER). 422 `RETURN_EXCEEDS_SOLD` when more than the remaining quantity is returned. |
| `GET /sales/:id/returns` | Returns of that bill, numbered `<receipt>-R1`, `-R2`… |

Rules: refund = what the customer actually paid (bill discount share is kept; redeemed points come back as points, not cash);
udhaar of that bill is cancelled first, the rest is paid in `refundMethod` (default CASH). Goods go back to stock
(`RETURN` movement) unless `restock:false` (then a `RETURN` + `DAMAGE` pair is written, stock unchanged). Earned points are reversed
in proportion (PER_BILL) or re-reconciled for the bill's month (MONTHLY). Everything is one transaction and idempotent by `clientId`.
Logic lives in `packages/core/src/return.ts` (ported to `apps/api-php/src/Core/SaleReturn.php`, checked against shared golden vectors).
Migration `002_returns.sql` (both databases).

### Purchasing: suppliers and maal ki kharid — done

Permission `purchases.manage` (OWNER, MANAGER). Cashiers see none of it, so they never see what an item costs.

| Endpoint | What it does |
|---|---|
| `POST /suppliers`, `GET /suppliers?search=`, `GET /suppliers/:id` | Supplier (name unique per branch, any capitals). Every view shows `payable` = what we still owe. |
| `GET /suppliers/:id/ledger` | Statement, oldest first, each row with the running balance. |
| `POST /suppliers/:id/payments` | `{amount, method, note?}` — we pay the supplier. 422 `PAYMENT_EXCEEDS_BALANCE` when more than we owe. |
| `POST /purchases` | `{clientId, supplierId, items:[{productId, quantity, unitCost, newSalePrice?}], discount?, paid?, paymentMethod?, supplierInvoiceNo?, note?}`. 201 on create, 200 if the same `clientId` is sent again. Numbers `PUR-000001`… per branch. |
| `GET /purchases?supplierId=`, `GET /purchases/:id` | History, newest first. |

Rules: a purchase writes stock (`PURCHASE` movements), the supplier statement (+total, and −paid when something is paid now),
the purchase record and, where the cost changed, the item's new **cost price** — all in one transaction, idempotent by `clientId`.
The bill discount is spread over the lines (cumulative rounding, no paisa lost) and the new cost price is the **effective unit
cost after the discount** (net ÷ quantity, rounded). `newSalePrice` sets the selling price in the same step; both changes are
written to the price history. Logic: `packages/core/src/purchase.ts` (ported to `apps/api-php/src/Core/Purchase.php`, golden vectors).
Migration `003_purchasing.sql` (both databases).

### Returns to the supplier (maal wapsi) — done

Same permission `purchases.manage`.

| Endpoint | What it does |
|---|---|
| `POST /purchases/:id/returns` | Send goods of a purchase back: `{clientId, items:[{lineNo, quantity}], refundReceived?, refundMethod?, reason?}`. 201 on create, 200 if the same `clientId` is sent again. Numbers `<PUR-no>-R1`, `-R2`… |
| `GET /purchases/:id/returns` | Returns of that purchase, oldest first. |

Rules: the credit of a line is its **net** (what we really paid after the bill discount) in proportion to the quantity, cumulative per line so
part-returns add up to exactly the line (`packages/core/src/purchase-return.ts`, ported to `apps/api-php/src/Core/PurchaseReturn.php`, golden vectors).
It writes a `RETURN_TO_SUPPLIER` stock movement, a `RETURN` row (credit) in the supplier statement and, if the supplier handed cash back
(`refundReceived`, never more than the credit, default method CASH), a `REFUND` row. 422 `RETURN_EXCEEDS_BOUGHT` when more than what is left on the line,
422 `INSUFFICIENT_STOCK` when the goods are no longer on the shelf. The item's cost price is not changed. What we owe may go below zero
(the supplier then owes us) — only returns can do that. One transaction, idempotent by `clientId`. Migration `004_purchase_returns.sql` (both databases).

### Cash book and daily closing (rozana ka hisaab) — done

Permission `cashbook.manage` (OWNER and MANAGER; cashiers get 403).

| Endpoint | What it does |
|---|---|
| `POST /cashbook/entries` | One kharcha (`EXPENSE`, needs a `category`) or the owner putting cash in / taking cash out (`CASH_IN` / `CASH_OUT`, always cash): `{clientId, kind, amount, method?, category?, note?}`. 201 on create, 200 if the same `clientId` is sent again. |
| `GET /cashbook/entries?date=YYYY-MM-DD` | Entries of a shop day (today by default). |
| `GET /cashbook/summary?date=` | The day in numbers: per payment method in/out/net, totals, opening cash, **expected cash**, and the closing if the day was closed (`changedSinceClose` tells if money moved on that day after closing). |
| `POST /cashbook/closings` | Close the day: `{clientId, date?, countedCash, note?}` -> expected vs counted, `variance`, status `BALANCED` / `SHORT` / `OVER`. 409 `DAY_ALREADY_CLOSED`. |
| `GET /cashbook/closings` | All closings, newest day first. |

Nothing is copied into the cash book: bills (what customers paid, by method; credit is not money), udhaar payments received, cash refunded on returns,
payments to suppliers and cash handed back by suppliers are **read from the tables that already hold them**. Only kharcha, owner cash in/out and
the closing are stored (`cash_entries`, `cash_closings`; migration `005_cashbook.sql`, both databases). The drawer counts CASH only; card / Easypaisa /
JazzCash / bank money is shown per method. Expected cash = opening + cash in - cash out. The opening cash of a day is the **counted** cash of the
last closed day before it, and a day nobody closed is carried into the next closing, so nothing falls between days. Days are shop days (UTC+5); bills
count on their `soldAt`. A closing cannot be redone and a day before the last closed day cannot be closed any more. Logic:
`packages/core/src/cashbook.ts` (ported to `apps/api-php/src/Core/CashBook.php`, golden vectors).

### Reports (hisaab kitaab) — done

Permission `reports.view` (OWNER and MANAGER; cashiers get 403). Read-only, nothing is stored.

| Endpoint | What it does |
|---|---|
| `GET /reports/sales?from=&to=` | One row per shop day (empty days included): bills, gross sales, discounts, returns/refunds, **net sales**, cost, **profit**; plus totals and average bill. Default = last 7 days ending today, max 366 days. |
| `GET /reports/top-products?from=&to=&by=&limit=` | Best sellers: sold / returned / net quantity, revenue, cost, profit. `by` = `revenue` (default) / `quantity` / `profit`; `limit` 1..100 (default 10). |
| `GET /reports/stock-value` | Shelf worth at cost and at selling price, potential profit, units, in-stock / out-of-stock counts. |
| `GET /reports/udhaar` | Customers who owe us, biggest first, with the total. |
| `GET /reports/payables` | Suppliers we owe, biggest first, with the total. |

Rules: net sales = bills - refunds. Bills count on the day they were **sold** (`soldAt`), returns on the day they are **made**. Cost = cost of the
goods sold minus the cost of goods that went back on the shelf; damaged returns (`restock: false`) keep their cost, so they show as a loss.
Top products only subtract returns of bills sold in the same period; revenue and cost are scaled by net/sold quantity. Ties are ordered by plain
character order of the name (same result in JS and PHP). Errors (400 `VALIDATION_FAILED`): `DATE_INVALID`, `RANGE_INVALID`, `RANGE_TOO_LARGE`,
`BY_INVALID`, `LIMIT_INVALID`. Logic: `packages/core/src/reports.ts` (ported to `apps/api-php/src/Core/Reports.php`, golden vectors). No migration.

### Offline sync (phone <-> server) — done

For a POS phone that keeps working without internet. Needs only `sales.create` to call; each pushed operation is checked against its **own** permission.

| Endpoint | What it does |
|---|---|
| `POST /sync/push` | `{ ops: [ { type, clientId, payload } ] }`, 1 to 100 operations, saved **in the order sent**, each in its own transaction. Types: `SALE` (payload = the `POST /sales` body), `SALE_RETURN` (payload = the return body plus `saleClientId`, the clientId of the bill), `CUSTOMER_PAYMENT` (`customerId, amount, method`), `CASH_ENTRY` (the `POST /cashbook/entries` body). Answer: `{ results: [ { clientId, type, status, id?, receiptNo?, saleId?, udhaarBalance?, error? } ], serverTime }`, one result per operation. |
| `GET /sync/pull?since=<cursor>` | No `since`: everything (`full: true`). With the cursor from the last pull: only the products (with stock) and customers (with udhaar and points) that changed. Always includes the loyalty rules. Answer: `{ cursor, full, serverTime, products, customers, loyalty }`. |

Push statuses: `CREATED` (saved now), `DUPLICATE` (this clientId was saved before; nothing changed, the phone treats it as done), `REJECTED` (a business rule said no, with `error.code` / `details`; sending it again will not help, someone must look at it), `RETRY` (temporary server problem; send again later). A refused bill never blocks the ones after it. Sending a whole batch again is always safe.

Pull works from a **change journal** (`change_journal`, migration `006_sync.sql`, both databases): the repositories of products and customers write one row whenever a product (row, price, limit, stock movement) or a customer (row, udhaar, points) changes. Rows are written when the change **arrives at the server**, not at the time on the bill, so a bill that syncs three days late still reaches every phone. The cursor is the last journal `seq` seen. Because a slow transaction can commit after a faster one with a higher `seq`, the cursor is held back to just before any row younger than 10 seconds: such rows are sent once or twice more (the phone just overwrites), never lost. A malformed cursor, or one ahead of the server (database restored), gives 400 `CURSOR_INVALID`: the phone starts over with a full pull. Logic: `packages/core/src/sync.ts` (ported to `apps/api-php/src/Core/Sync.php`, golden vectors).

Udhaar payments (`POST /customers/:id/payments`) now accept an optional `clientId`; the same payment sent twice counts once (`customer_ledger.client_id`, unique per shop). Without a clientId nothing changes.

### Assumptions to confirm with the client

1. Default loyalty mode is `PER_BILL`; the owner switches to `MONTHLY` in settings. A bill of Rs 10,500 with 10% off
   (= Rs 9,450) does **not** earn points in `PER_BILL` mode.
2. Default earn rate (1 point per Rs 100) and redeem value (1 point = Rs 1) are placeholders — set the real numbers in `LoyaltySetting`.
3. Fixed item discounts apply to the **whole line**, not per unit.
4. Returns can push a customer's points **negative** when the earned points were already spent (we allow it and show it). Confirm.
5. A return does **not** free the per-day purchase limit of that item. Only OWNER/MANAGER may take returns. Confirm.
6. A purchase sets the item's cost price to the **latest** effective unit cost (not a weighted average of old and new stock). Confirm with the owner.
7. Paying a supplier more than we owe (advance) is refused for now.
8. A return to the supplier is credited at what we really paid per unit for that purchase (after the bill discount), not at today's cost price. If the supplier credits a different amount, the difference is not handled yet. Confirm.
9. Goods can only be sent back to the supplier if they are on the shelf (no negative stock from a return).
10. A bill that reaches the server late for a day that is already closed is **not** added to that closing: the day is flagged `changedSinceClose` and the next day still opens with the counted cash. Confirm how the owner wants such cases handled.
11. A closing cannot be undone from the API. A wrong closing needs the owner's decision (and a database fix) for now.
12. Profit per product is item level: a bill-level discount is not split over the items, so top-products profit can differ slightly from the day report. Confirm.
13. Returns lower the sales of the day they are made, not of the day of the original bill. Confirm.
14. Cost follows the item's latest cost price (assumption 6), so profit of old bills is not a weighted average.
15. A bill sold offline that the server refuses (e.g. a cashier's per-bill limit, an udhaar limit) is **not** saved: the push says `REJECTED` and the app must keep it in a "needs review" list. The goods are already gone, so the owner may prefer such bills to be saved anyway with a warning. Confirm.
16. Offline v1 covers bills, returns, udhaar payments and kharcha. New customers, new items, purchases, supplier payments and the daily closing need internet.
17. A full pull sends every item and customer in one answer (fine for a shop of a few thousand items); paging comes later if needed.
18. The change journal grows by one row per change; trimming old rows is not done yet.

The API layer must compute `PeriodContext` (`spendBefore`, `pointsEarnedInPeriod`) from completed sales net of returns and
the loyalty ledger, using `periodBounds()` for the month window.

### Offline client (`packages/sync-client`) — done, the Expo screens come next

Pure TypeScript, no React/Expo inside, so it is fully unit-tested (80 tests) and also tested against the real API
(`apps/api/test/offline-client.api.test.ts`, runs on Node **and** PHP). The Expo app only adds screens and a storage adapter.

- `Outbox` — queue of things done offline (bill, return, udhaar payment, kharcha), saved after every change. An operation leaves only when
  the server says CREATED/DUPLICATE. REJECTED goes to a **review list** (a person retries or discards it). RETRY and server errors wait with
  backoff 5 s, 10 s, 20 s … max 5 min. A return waits for its own bill.
- `LocalCache` — products/customers/loyalty config as of the last pull, plus *views*: stock = server stock − bills not yet sent (+ returns of them),
  udhaar = server udhaar + credit given − payments taken since.
- `LocalShop` — `quote` (same `calculateSale` as the server), `sell`, `recordPayment`, `recordExpense`, `recordReturn`. Checks payments + udhaar = bill,
  customer needed for udhaar, credit limit (soft), no loyalty redeem offline. Stock shortage is a **warning**, not a block (the server does not block either).
- `SyncClient.sync()` — one at a time: push in batches of 100, then pull. Network error → `OFFLINE`, nothing lost. Login expired → `AUTH_REQUIRED`.
  Server does not know our cursor → full pull again. Sending twice never makes two bills (server dedupes by `clientId`).
- `HttpTransport` — fetch with token, timeout, error mapping (401/403 AUTH, 5xx SERVER, CURSOR_INVALID, no connection NETWORK).

Assumption 20: a cashier never receives `costPrice`, `profitPerUnit` or `marginPercent` (product list, product detail, sync pull); manager/owner do.

Assumption 19: the server prices a bill with **its own current price**. If the price changed after the phone's last pull the bill is refused
(PAYMENT_MISMATCH) and waits in the review list. (Possible later change: let the server accept the price printed on the bill.)

## Database (apps/api/migrations/*.sql)

SQL migrations are the source of truth; they run automatically at every server start (`schema_migrations` table, advisory lock).
`docs/design/prisma-schema-draft.prisma` is only the early design draft and is **not used**.

- Money = `bigint` paisa; quantities = `numeric(12,3)` (kg / metre work).
- UUID ids so offline devices can create rows without the server.
- Stock is never a stored number: **on-hand = SUM(stock_movements.quantity)** ("kitna aya, kitna gaya").
- Udhaar: **balance = SUM(customer_ledger.amount)**; "Paisay Lo" is a negative entry.
- Loyalty: **balance = SUM(loyalty_transactions.points)**.
- `branch_id` on business tables from day one.
- A bill (sale, stock, udhaar, points, receipt number) is saved in **one transaction**: all or nothing, no receipt-number gaps.
- The customer row is locked while a bill is saved, so two bills at once cannot both pass the udhaar limit or a per-day purchase limit.
- The same offline bill sent twice (`clientId`) is saved once, even when both arrive at the same moment.

## Modules and build order

Phase 1 (MVP): 1 Auth/Staff → 2 Products/Inventory → 4 POS/Billing → 5 Discount → 7 Customer & Udhaar →
6 Returns → 3 Purchase/Supplier → 8 Cash book & Closing → 9 Reports → 10 Offline sync (+ Loyalty).
Phase 2: customer ordering app + order management. Phase 3: owner dashboard, multi-branch, FBR/tax, delivery.

Out of scope: iOS, micro-credit/BNPL, bank/QR partnerships, hardware supply, store and SMS fees.

## Items Excel se import
Dekhein `docs/IMPORT-ITEMS.md` (`npx tsx tools/import-items.ts file.xlsx [--go]`). Phone se naya item: Items tab ka `+` ya scan karte waqt "Ye item abhi banayein" (sirf owner/manager, internet chahiye).

# Hostinger shared (Business) hosting par deploy — PHP + MySQL

Ye guide **normal Hostinger web hosting** (Premium/Business/Cloud) ke liye hai: VPS ki zaroorat nahi.
Backend `apps/api-php` hai (PHP 8.1+ aur MySQL/MariaDB). API, URLs aur JSON **bilkul wohi** hain jo Node version (`apps/api`) ke hain,
isliye mobile app aur web admin ko pata bhi nahi chalta ke peeche kaunsa server hai.

> Zaroori fark: shared hosting par koi program hamesha chalta nahi rehta. Isliye "live push" (server se phone ko foran khabar) nahi hai;
> customer app ke naye orders POS app **har 10–15 second baad poochh kar** (polling) ley gi. Billing offline hi chalti hai, sync net aane par.

---

## 0. Kya chahiye

- Hostinger Web Hosting plan (Business theek hai) aur us par domain ya subdomain, misal `https://shop.aapkadomain.pk`.
- hPanel mein **PHP version 8.1 ya us se naya** (hPanel → Websites → Manage → Advanced → *PHP Configuration* → PHP 8.2 ya 8.3).
  Extensions: `pdo_mysql`, `mbstring`, `zlib` — ye aam tor par pehle se on hoti hain; list mein dekh lein.
- **SSL** on (hPanel → Security → SSL; free SSL install karein) aur "Force HTTPS" on.
- Code ka folder `apps/api-php` (is repo se).

## 1. MySQL database banayein

1. hPanel → **Databases → Management → Create a new MySQL database**.
2. Database name, username aur password likhein (Hostinger inke aage `u123456789_` laga deta hai). Password mazboot rakhein.
3. Teeno cheezein note karein: `DB_NAME`, `DB_USER`, `DB_PASS`. `DB_HOST` aam tor par `localhost` hota hai.

## 2. Files upload karein (File Manager ya FTP)

**Pehle apna asli path confirm karein — ye account se account alag hota hai:**

- Agar ye website Hostinger ki **add-on/parked domain** hai (ek hi account mein kayi domains), to path aam tor par hota hai:
  `/home/u123456789/domains/aapkadomain.pk/public_html`
- Agar ye account ka **asli/primary domain** hai (ya Hostinger ka default `xxxx.hostingersite.com` subdomain, jaise is project ke live backend `plum-gerbil-413001.hostingersite.com` ka hai), to zyada tar `domains/<domain>/` wala extra folder **hota hi nahi** — path seedha hota hai:
  `/home/u123456789/public_html`

Pakka pata karne ka sab se aasan tareeqa: hPanel → **File Manager** kholein — jo bhi folder khulte hi `public_html` dikhaye, wahi aap ka root hai (us se pehle wala pura raasta note kar lein). SSH ho to `pwd` chala kar bhi dekh sakte hain. Neeche har jagah `domains/aapkadomain.pk/` likha hai — agar aap ke account mein ye extra folder nahi hai to use chhod kar seedha `public_html`/`pos-api` use karein (baqi sab waisa hi rahega).

Folder ka naqsha (apna asli path upar wale tareeqe se confirm kar ke milayein):

```
domains/aapkadomain.pk/        ← add-on domain par; primary/hostingersite.com account par ye layer nahi hoti
├── pos-api/            ← PUBLIC NAHI: program, migrations, config.php, backup
│   ├── src/  migrations/  bin/  config.php
└── public_html/
    └── api/            ← sirf ye 2 files: index.php aur .htaccess
```

1. `apps/api-php/src`, `migrations`, `bin` folders aur `config.example.php` ko **`pos-api/`** mein upload karein (`public_html` ke bahar).
2. `apps/api-php/public/index.php` aur `public/.htaccess` ko **`public_html/api/`** mein upload karein.
   (Hidden files dikhane ke liye File Manager → Settings → *Show hidden files*.)
3. `pos-api/config.example.php` ka naam `config.php` karein aur kholkar bharein:
   - `DB_HOST`, `DB_NAME`, `DB_USER`, `DB_PASS` (step 1 se)
   - `JWT_SECRET`: kam az kam 32 random harf. Banane ka tareeqa: https://www.random.org/strings ya SSH par `php -r "echo bin2hex(random_bytes(32));"`.
     **Isay kisi ko na dein aur badalne se sab staff dobara login karenge.**
4. Agar subdomain/domain ka root `public_html/api` nahi balkay kuch aur hai, to `index.php` apne aap `../pos-api` dhoondta hai;
   warna hosting ke environment mein `POS_APP_ROOT=/poora/raasta/pos-api` rakhein.

## 3. Tables banayein aur owner ka login

(Neeche aur Section 5/6 mein har jagah `domains/aapkadomain.pk/` likha hai — Section 2 mein upar bataye tareeqe se agar aap ke account mein ye extra folder nahi hai to isay chhod kar seedha apna asli path use karein.)

**SSH ho to (Business plan mein hota hai: hPanel → Advanced → SSH Access):**

```bash
cd ~/domains/aapkadomain.pk/pos-api
php bin/migrate.php
BRANCH_NAME="Ali General Store" OWNER_NAME="Ali" OWNER_LOGIN="ali@shop.pk" OWNER_PASSWORD="KoiMazbootPassword1" php bin/create-owner.php
```

**SSH na ho to:** hPanel → Advanced → **Cron Jobs** → naya job "Custom", har minute chalne wala, command (path apna lagayein):

```
php /home/u123456789/domains/aapkadomain.pk/pos-api/bin/migrate.php > /home/u123456789/migrate.log 2>&1
```

Aik minute baad `migrate.log` mein "Applied: 001_init.sql" aana chahiye. **Phir job foran delete kar dein.**
Owner ke liye bhi isi tarah ek baar ka cron (command ke aage `BRANCH_NAME=... OWNER_NAME=... OWNER_LOGIN=... OWNER_PASSWORD=... php .../create-owner.php`), phir delete.
Password cron mein likha reh jata hai, isliye job delete karna na bhoolein.

`migrate.php` dobara chalana bilkul safe hai (jo ho chuka dobara nahi chalta). Har update ke baad chala dein.

## 4. Check karein (yehi asli test hai)

Apne computer se (`curl`) ya browser se:

```bash
curl https://shop.aapkadomain.pk/api/health
#  {"status":"ok"}

curl -X POST https://shop.aapkadomain.pk/api/auth/login -H "Content-Type: application/json" \
     -d '{"identifier":"ali@shop.pk","password":"KoiMazbootPassword1"}'
#  {"token":"...","user":{...}}

curl https://shop.aapkadomain.pk/api/auth/me -H "Authorization: Bearer <token upar wala>"
#  {"id":"...","role":"OWNER",...}
```

- `/health` nahi chala → `.htaccess` upload hua? PHP version 8.1+? `pos-api` ka raasta theek hai? (hPanel → Advanced → *Error Logs*).
- `/health` chala aur login chala magar **`/auth/me` 401 deta hai** → server `Authorization` header kaat raha hai. `.htaccess` mein pehle se
  iska ilaaj hai; agar phir bhi ho to hosting support se kahein "Authorization header ko PHP tak pass karein" ya `.htaccess` ki pehli rule dobara dekhein.
- `{"error":"SERVER_NOT_CONFIGURED"}` → `config.php` mein kuch kam/ghalat hai (error log mein sirf naam likha hota hai, password nahi).

Phir apps mein API address `https://shop.aapkadomain.pk/api` rakhein.

## 5. Backup (rozana) — zaroor

Dukaan ka hisaab isi database mein hai. Backup ke baghair deploy mat chhorein.

hPanel → Advanced → Cron Jobs → roz raat 2 baje:

```
php /home/u123456789/domains/aapkadomain.pk/pos-api/bin/backup.php
```

- File `domains/aapkadomain.pk/pos-backups/pos-YYYY-MM-DD_HHMMSS.sql.gz` mein jati hai (public nahi), aakhri **14** rakhi jati hain.
- Hafte mein ek baar latest file File Manager se **apne computer/Google Drive mein download** karein (server kharab ho to wahi bachati hai).
- Hostinger ke apne weekly backups bhi hain (hPanel → Files → Backups) magar unpar akele bharosa na karein.

**Wapas laana (restore):** (SSH ya aik baar ka cron)

```bash
php bin/restore.php /path/pos-2026-11-01_020000.sql.gz --yes     # maujooda data BADAL deta hai
```

Adhoori/kati hui backup file restore nahi hoti (end marker check karta hai).

## 6. Update karna

**Naya, aasan tareeqa (ek zip, do command):** `tools/make-php-update.sh pos-update.zip <files...>` ek hi zip banata hai (badli hui files + `bin/apply-update.php`). Hostinger par:
1. Zip ko File Manager se `pos-api` folder mein upload karein.
2. Terminal mein: `cd ~/domains/<domain>/pos-api` phir `unzip -o pos-update.zip` phir `php bin/apply-update.php`.
3. Ye khud database ka backup leta hai, har PHP file ka syntax check karta hai, files lagata hai (purani files `pos-backups/updates/` mein), aur nayi migration chalata hai. Kuch bhi fail ho to purani files wapis. Aakhir mein `/api/health` kholein.
4. Wapas lene ke liye: `php bin/apply-update.php --rollback <wo folder jo screen par likha aaya>`.

Purana (haath se) tareeqa:

1. Naye `src/`, `migrations/`, `bin/` files `pos-api/` mein upload karein (`config.php` ko mat chhedein).
2. Pehle backup chalayein, phir `php bin/migrate.php`.
3. `/health` aur login dobara check karein. Behtar: `bin/smoke.php` chalayein (password terminal mein khud type karein) — "ALL OK" aana chahiye.
5. Update 3 (Purchasing): naye files + `migrations/003_purchasing.sql` (sirf nayi tables). Zip ko `pos-api` ke andar upload karke terminal se `unzip -o` karein (File Manager ka Extract aksar naya folder bana deta hai).
6. Update 4 (Supplier returns): naye files + `migrations/004_purchase_returns.sql` (nayi tables, `supplier_ledger` mein RETURN/REFUND). Pehle backup chalayein.
7. Update 5 (Cash book): naye files + `migrations/005_cashbook.sql` (nayi tables `cash_entries`, `cash_closings`). Pehle backup chalayein. `bin/smoke.php` ab Rs 1 ka test kharcha aur Rs 1 ka test cash-in likhta hai (aik doosre ko cancel karte hain); din band (closing) kabhi nahi karta.
8. Update 6 (Reports): sirf naye PHP files, **koi nayi migration nahi**. Pehle backup chalayein. `bin/smoke.php` ab reports ke sirf parhne wale checks chalata hai (kuch likhta nahi).
9. Update 7 (Offline sync): naye files + `migrations/006_sync.sql` (nayi table `change_journal`, aur `customer_ledger` mein `client_id` column). **Pehle backup chalayein**, phir files ke baad `php bin/migrate.php`. `bin/smoke.php` ab sync ke checks bhi chalata hai (kuch naya nahi likhta: wohi test bill dobara bhej kar DUPLICATE dekhta hai).
10. Update 8 (Cost price chhupana): sirf 3 files + `bin/smoke.php` badalti hain, **migration nahi**. Ab cashier ko item ki `costPrice`, `profitPerUnit`, `marginPercent` product list/detail aur sync pull mein nahi milti (manager/owner ko milti hai). Smoke mein 2 naye checks hain.
11. Update 9 (Item edit): sirf 2 files (`src/Http/App.php`, `src/Domain/Products/ProductService.php`), **migration nahi**. Naya route `PATCH /products/:id` (naam aur barcode badalna). Check: bina token ke `PATCH /api/products/x` par `401` aana chahiye (pehle `405`).
12. Update 10 (Item ki photo): 4 files (`src/Http/App.php`, `src/Http/Response.php`, `src/Domain/Products/ProductRepository.php`, `src/Domain/Products/ProductService.php`) + `migrations/007_product_images.sql` (nayi table `product_images`, `products` mein `image_version`). **Pehle backup chalayein**, phir `php bin/migrate.php > ~/migrate.log 2>&1` aur `cat ~/migrate.log`. Photo `PUT /products/:id/image` se jati hai (sirf owner/manager) aur `GET /products/:id/image` sab ko dikhti hai. Har photo 300 KB se chhoti hoti hai (phone khud chhoti karta hai), hazaron items ke liye bhi database par halka bojh hai.
4. Update 2 (Returns): naye files + `migrations/002_returns.sql`; `migrate.php` sirf constraints/tables add karta hai, purana data nahi chhoota.

**Wapas purane version par (rollback):** purani `src/` wapas upload karein. Agar naye update mein migration chali thi to usse pehle wali backup `restore.php` se wapas laein.

## 7. Hadood aur dhyan dene wali baatein

- **Resource limit:** shared hosting par CPU/RAM/processes ki hadd hoti hai. hPanel → Websites → *Resource usage* dekhte rahein.
  Agar usi plan par aur websites bhi chal rahi hain aur usage 70–80% se upar jaye, to POS ke liye alag plan ya VPS sochna parega.
- Ek waqt mein bohat saare cashier ek hi customer ka bill banayein to database unhein line mein lagata hai (galat hisaab nahi banta).
- `config.php` aur `.sql`/`.md` files ko web se bandh rakhne ke liye `.htaccess` rules hain, magar sab se mehfooz yehi hai ke `pos-api` `public_html` ke **bahar** rahe.
- Server ka waqt UTC mein save hota hai; dukaan ka din/mahina Pakistan time (UTC+5) se ginta hai (purchase limit aur monthly loyalty).

## 8. Test checklist (deploy ke baad)

- [ ] `/api/health` → `ok`
- [ ] owner login → token, `/api/auth/me` chalta hai
- [ ] ghalat password 5 baar → account lock (423)
- [ ] item banao, stock-in, bill banao → stock ghata, receipt `000001`
- [ ] same `clientId` se bill dobara bhejo → naya bill nahi banta (200)
- [ ] udhaar wala bill → customer ledger mein, "Paisay lo" se kam
- [ ] cashier ko cost/profit nazar nahi aata
- [ ] backup cron ne file banai, restore ek test database par chala kar dekha

## Agar "INTERNAL_ERROR" (500) aaye
- Har unexpected error ek line ban kar `pos-api/error.log` mein likha jata hai (waqt, request ka rasta, error ka naam; token/password nahi). `cat pos-api/error.log` se dekhein.
- `[2002] Operation not permitted` = Hostinger ne ek lamhe ke liye naya database connection refuse kiya. App ab 5 tak dobara koshish karti hai (kul ~3 second), is liye ye normal hai. Agar phir bhi aaye to ek saath bohat requests mat bhejein.
- Update upload karte waqt zip `public_html` ke andar mat chhodein; extract ke baad delete kar dein.

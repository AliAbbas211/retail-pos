# Hostinger VPS par deploy karna (Easypanel + PostgreSQL)

Ye guide **Hostinger VPS + Easypanel** ke liye hai. Normal "shared / web hosting" (jahan sirf PHP aur MySQL milta hai) ke liye
**alag guide aur alag backend hai: `docs/DEPLOY-HOSTINGER-SHARED.md` (apps/api-php)**. API dono ki bilkul ek jaisi hai.

Server khud tables bana leta hai (har start par migrations chalti hain). Aap ko database mein haath se kuch likhna nahi hai.

---

## 0. Pehle se chahiye

- Hostinger VPS jis mein **Easypanel** installed ho (hPanel → VPS → OS / Template: *Ubuntu with Easypanel*, ya Easypanel khud install kiya ho).
- Ek domain/subdomain, misal `api.aapkashop.pk`, jis ka **A record VPS ki IP** par ho.
- Ye code ek **private GitHub repository** mein.

### Code GitHub par daalna (sirf pehli baar)

```bash
cd retail-pos
git init && git add . && git commit -m "Retail POS API"
git branch -M main
git remote add origin https://github.com/<aapka-username>/retail-pos.git
git push -u origin main
```

`.env` files `.gitignore` mein hain, yani password GitHub par nahi jayega.

---

## 1. Easypanel mein project aur database

1. Easypanel kholein (`http://VPS-IP:3000`) aur login karein.
2. **Create Project** → naam `retail-pos`.
3. Project ke andar **+ Service → Postgres**.
   - Name: `db`
   - Password: mazboot password (copy karke safe jagah rakhein).
4. Service banne ke baad Postgres ke page par **"Internal Connection URL"** hota hai. Usay copy karein. Shakal kuch aisi hogi:
   `postgres://postgres:PASSWORD@retail-pos_db:5432/retail-pos`
   Ye wohi **`DATABASE_URL`** hai. Ye address sirf VPS ke andar chalta hai, internet se koi database tak nahi pahunch sakta. Isay public mat kholein.

---

## 2. API app banana

1. Usi project mein **+ Service → App**, name `api`.
2. **Source → GitHub**: apni repository aur branch `main` chunein (pehli baar Easypanel GitHub se connect karne ko kahega).
3. **Build → Dockerfile** chunein, path: `Dockerfile` (repository ke root mein hai).
4. **Environment** mein ye likhein (Easypanel mein, repository mein nahi):

   ```
   DATABASE_URL=<step 1 wala Internal Connection URL>
   JWT_SECRET=<kam az kam 32 characters ka random>
   PORT=3000
   ```

   `JWT_SECRET` banane ke liye kisi bhi computer par: `openssl rand -hex 32`
   (ya `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`).
   Is ko kisi ko na dein. Badal diya to sab staff dobara login karenge.
5. **Domains** → apna `api.aapkashop.pk` add karein, **port 3000**, HTTPS (SSL) on rakhein.
6. **Deploy** dabayein. Logs mein ye lines aani chahiye:
   - `database updated: 001_init.sql` (pehli baar), baad mein `database is up to date`
   - `Server listening at ...`
7. Health check: browser mein `https://api.aapkashop.pk/health` kholein, jawab `{"status":"ok"}` aana chahiye.
   Agar `{"status":"down"}` aaye to `DATABASE_URL` ya Postgres service check karein.

---

## 3. Pehla owner (dukaan) banana, sirf ek baar

Easypanel mein `api` service → **Console** kholein aur ye chalayein (apni values ke saath):

```bash
BRANCH_NAME="Al-Madina General Store" \
OWNER_NAME="Ali" \
OWNER_LOGIN="ali@aapkashop.pk" \
OWNER_PASSWORD="koi-mazboot-password-8+" \
npm run create-owner -w @retail-pos/api
```

- Jawab: `Done. Shop "..." created`. Ye dukaan aur owner login bana deta hai.
- Dobara chalayein to likha aayega `This database already has users. Nothing changed.`, yani galti se doosra owner nahi banega.
- Baqi staff (manager, cashier) owner app/admin se banaye ga (`POST /users`).
- Password kam az kam 8 characters ka hona chahiye warna error aata hai.

---

## 4. Test: kya sahi chal raha hai?

Terminal se (token lene ke baad):

```bash
curl -s -X POST https://api.aapkashop.pk/auth/login \
  -H 'content-type: application/json' \
  -d '{"identifier":"ali@aapkashop.pk","password":"..."}'
```

Jawab mein `token` aana chahiye. Phir `GET /products` us token ke saath (`Authorization: Bearer <token>`) khali list de.

---

## 5. Backup (zaroori)

- Easypanel mein **Postgres service → Backups** tab dekhein aur rozana ka backup schedule karein
  (destination Easypanel mein jo options milen, misal S3-compatible storage).
- Haath se backup (VPS ke SSH/Console se Postgres container mein):

  ```bash
  pg_dump -U postgres retail-pos > backup-$(date +%F).sql
  ```

- **Naya update deploy karne se pehle** backup lein, khaas kar jab nayi migration file aaye.
- Kabhi kabhi backup **restore karke dekhein**, warna pata nahi chalta ke backup kaam ka hai ya nahi.

---

## 6. Naya version deploy karna

1. Code GitHub par push karein.
2. Easypanel → `api` → **Deploy** (ya Auto-deploy on karein).
3. Logs dekhein: `database updated: 00X_...sql` aur `Server listening`.
4. `/health` aur ek login test karein.

Sirf `api` service restart karein. **Postgres ko kabhi na chhedein** jab tak zaroorat na ho.

## 7. Wapas jana (rollback)

- Code mein masla ho: Easypanel → `api` → pichla successful deploy / pichla commit dobara deploy karein.
- Migration ne data kharab kiya ho: pehle wala backup restore karein (section 5). Isi liye update se pehle backup lena zaroori hai.
- Migrations sirf aage badhti hain; purani migration file kabhi edit na karein, nayi file banayein.

---

## Aam masle

| Masla | Wajah / hal |
|---|---|
| App start nahi hoti, log mein `Bad configuration: ...` | Environment variable ghalat ya kam hai. Log sirf naam batata hai, value nahi. `JWT_SECRET` 32+ characters, `DATABASE_URL` `postgres://` se shuru. |
| `/health` mein `down` | Postgres chal nahi raha ya `DATABASE_URL` mein password/host ghalat. |
| Login par `423` | Galat password 5 baar, account 15 minute lock. |
| Domain par SSL nahi | Domain ka A record VPS IP par hai? DNS badalne mein kuch der lagti hai. |

## Is guide ki hadd

Ye guide Hostinger/Easypanel ke aam steps par hai. Easypanel ki screens waqt ke saath thori badal sakti hain; naam thora mukhtalif ho to
usi se milta julta option chunein. Dockerfile ke steps maine yahan sandbox mein dohra kar ke check kiye (sirf production packages ke saath server start hota hai),
lekin asli Docker image yahan build nahi ho saki kyunke is machine par Docker daemon nahi hai. Pehla deploy aap ke VPS par hoga.

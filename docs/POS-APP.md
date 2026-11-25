# Retail POS app (apps/pos, Expo / React Native, Android)

## Kya hai
Cashier/manager ka phone app. Internet ke baghair bill banta hai, internet aate hi khud server par chala jata hai.

Screens: Login, Bill (naam/barcode se item, scan), Checkout (discount, customer, payment, change, udhaar), Receipt (print / PDF share),
Items (stock), Udhaar (baqi list, payment lena), Sync (kya bheja jana baqi hai, server ne kya refuse kiya), Aur (kharcha, dukaan ki details, logout).

## Code ka nizam (sab logic UI se alag aur tests ke saath)
- `packages/core` — hisaab ke rules (bill, discount, loyalty ...).
- `packages/sync-client` — queue (outbox), local cache, `LocalShop`, `SyncClient`, `HttpTransport` (84 tests + asli API ke saath e2e).
- `packages/pos-kit` — cart, receipt/ESC-POS, login session, payment plan, rupee parsing (78 tests).
- `apps/pos` — sirf screens aur storage (`expo-sqlite` kv-store). Logic yahan nahi.

## Chalane ke tareeqe
- Development: `cd apps/pos && npx expo start` (phone par Expo Go; barcode camera Expo Go mein chalta hai).
- Browser preview (sirf dekhne ke liye): `npx expo export --platform web` — storage `localStorage` hoti hai.
- Server ka address: login screen par "Server badlein", ya build time par `EXPO_PUBLIC_API_URL`. Default: Hostinger temporary site.

## APK banana (client ko dene ke liye)
Cloud build, Android Studio ki zaroorat nahi, lekin **apna Expo account** chahiye:
```
cd apps/pos
npx eas-cli@latest login
npx eas-cli@latest build -p android --profile preview     # .apk, seedha phone mein install
npx eas-cli@latest build -p android --profile production  # .aab, Play Store ke liye
```

## Jo abhi nahi hai (agle kaam)
- Bluetooth thermal printer se seedha ESC/POS print: `toEscPos()` tayyar hai, magar printer ka native module (development build) baqi hai.
  Abhi "Print" Android ke print dialog se hota hai (koi bhi installed printer service) aur "PDF share".
- Return ka screen (logic `LocalShop.recordReturn` tayyar hai; bill dhoondhne ke liye server se bills ki history sync karni hogi).
- Bill par line discount, loyalty points redeem (online hi), item add/edit, stock in, purchase.
- Tab bar ke icons (abhi default).
- Barcode printer / label, customer add karna.

## Faislay
- Cashier ko `costPrice`, profit, margin nahi bhejte (server se hi hat'ti hain), phone kho jaye to bhi dukaan ki kharid ka pata na chale.
- Token aur queue phone ki SQLite mein; logout par queue nahi mitti (bills zaya na hon). Dusri dukaan ka login tab hi hota hai jab queue khali ho.

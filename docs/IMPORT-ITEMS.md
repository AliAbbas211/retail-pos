# Excel se saari items ek saath daalna

Ye apne computer par chalta hai (Node chahiye, jo `npm install` ke baad maujood hota hai).

## 1. File taiyar karein
Excel/CSV mein pehli row (heading) ke naam kuch aise hon (bade-chhote harf ka farq nahi):

| Cheez | Heading ke naam |
|---|---|
| Item ka naam (zaroori) | Item Name, Name, Product, Description |
| Bechne ki qeemat (zaroori) | Sale Price, Selling Price, Price, MRP, Rate |
| Khareed qeemat | Purchase Price, Cost, Cost Price |
| Barcode | Barcode, Bar Code, Code, SKU |
| Stock | Qty, Stock, Quantity, Balance |
| Unit | Unit, UOM (pcs, pkt, kg, dozen, carton, ltr ...) |

Heading ke upar title ya khali rows ho sakti hain. Qeematein "1,200" ya "Rs. 1,200" likhi hon to bhi theek.

Barcode wale column ko Excel mein **Text** format karein, warna lambe barcode `8.9E+12` ban jate hain aur wo item chhoot jati hai (tool batata hai).

## 2. Pehle sirf check
```
cd retail-pos-source
npm install
npx tsx tools/import-items.ts C:\Users\HP\Downloads\items.xlsx
```
Kuch save nahi hota. Ye batata hai kitni items theek hain, kitni chhoot gayin aur kyun. Poori list `items-masail.csv` mein.

## 3. Phir asli import
Wohi command, aakhir mein `--go`:
```
npx tsx tools/import-items.ts C:\Users\HP\Downloads\items.xlsx --go
```
Owner ka login aur password poochega (password likhte waqt nazar nahi aata). Dobara chalane par jo items pehle se hain unhein chhor deta hai, double nahi hongi.

## Qaide
- Barcode 6 se 14 ankon ka number ho. Kuch aur ho to item bina barcode ke aa jati hai (naam se milti hai).
- Ek barcode ek hi item par. File mein dobara aaye to dusri chhoot jati hai.
- Khareed qeemat khali ho to 0 lagti hai (munafa sahi dikhane ke liye baad mein theek karein).

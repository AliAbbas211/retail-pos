import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { translate, type Dictionary, type Lang } from '@retail-pos/core';

export type { Lang };

const KEY = 'lang';

function loadLang(): Lang {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'en' ? 'en' : 'ur';
  } catch {
    return 'ur';
  }
}

function saveLang(lang: Lang): void {
  try {
    localStorage.setItem(KEY, lang);
  } catch {
    // storage unavailable (private mode, quota): the choice just won't survive a refresh
  }
}

/** All the web admin panel's own text, in both languages. Keys are grouped by page/area. */
export const STRINGS: Dictionary = {
  'common.wait': { ur: 'Ruk jayein...', en: 'Please wait...' },
  'common.save': { ur: 'Save karein', en: 'Save' },
  'common.cancel': { ur: 'Cancel', en: 'Cancel' },
  'common.close': { ur: 'Band karein', en: 'Close' },
  'common.remove': { ur: 'Hatayein', en: 'Remove' },
  'common.back': { ur: '← Wapis', en: '← Back' },
  'common.loading': { ur: 'Load ho raha hai...', en: 'Loading...' },
  'common.name': { ur: 'Naam', en: 'Name' },
  'common.phone': { ur: 'Phone', en: 'Phone' },
  'common.address': { ur: 'Pata', en: 'Address' },
  'common.savedDone': { ur: 'Save ho gaya.', en: 'Saved.' },
  'common.item': { ur: 'Item', en: 'Item' },
  'common.items': { ur: 'Items', en: 'Items' },
  'common.quantity': { ur: 'Quantity', en: 'Quantity' },
  'common.subtotal': { ur: 'Subtotal', en: 'Subtotal' },
  'common.discount': { ur: 'Discount', en: 'Discount' },
  'common.total': { ur: 'Kul', en: 'Total' },
  'common.paidNow': { ur: 'Abhi diye', en: 'Paid now' },
  'common.profit': { ur: 'Profit', en: 'Profit' },
  'common.bills': { ur: 'Bills', en: 'Bills' },
  'common.accountTitle': { ur: 'Hisaab', en: 'Summary' },
  'common.nothingYet': { ur: 'Abhi kuch nahi hua', en: 'Nothing yet' },
  'common.amountInvalid': { ur: 'Raqam sahi nahi.', en: 'Amount is not valid.' },
  'common.noteOptional': { ur: 'Note (optional)', en: 'Note (optional)' },
  'common.itemSearchPlaceholder': { ur: 'Item ka naam ya barcode', en: 'Item name or barcode' },
  'common.retry': { ur: 'Dobara koshish karein', en: 'Retry' },
  'common.udhaarPill': { ur: 'Udhaar', en: 'Credit' },
  'common.all': { ur: 'Sab', en: 'All' },

  'nav.dashboard': { ur: 'Dashboard', en: 'Dashboard' },
  'nav.sale': { ur: 'Nai Sale', en: 'New Sale' },
  'nav.suppliers': { ur: 'Suppliers', en: 'Suppliers' },
  'nav.items': { ur: 'Items', en: 'Items' },
  'nav.customers': { ur: 'Customers', en: 'Customers' },
  'nav.cashbook': { ur: 'Cashbook', en: 'Cashbook' },
  'nav.returns': { ur: 'Wapsi (Returns)', en: 'Returns' },
  'nav.settings': { ur: 'Settings', en: 'Settings' },
  'nav.logout': { ur: 'Logout', en: 'Logout' },

  'login.loginLabel': { ur: 'Login', en: 'Login' },
  'login.passwordLabel': { ur: 'Password', en: 'Password' },
  'login.signIn': { ur: 'Sign in', en: 'Sign in' },
  'login.error.VALIDATION_FAILED': { ur: 'Login ya password likhein.', en: 'Enter your login and password.' },
  'login.error.INVALID_CREDENTIALS': { ur: 'Login ya password ghalat hai.', en: 'Login or password is wrong.' },
  'login.error.ACCOUNT_LOCKED': { ur: 'Account kuch der ke liye lock hai. Baad mein koshish karein.', en: 'Account is locked for a while. Try again later.' },
  'login.error.NETWORK': { ur: 'Internet nahi hai ya server se contact nahi ho pa raha.', en: 'No internet, or the server cannot be reached.' },
  'login.error.SERVER': { ur: 'Server ka masla hai. Thori der baad koshish karein.', en: 'There is a server problem. Try again in a bit.' },

  'dashboard.today': { ur: 'Aaj', en: 'Today' },
  'dashboard.last7Days': { ur: 'Pichle 7 din', en: 'Last 7 days' },
  'dashboard.exportButton': { ur: 'Excel mein nikalein', en: 'Export to Excel' },
  'dashboard.permission': { ur: 'Dashboard sirf owner ya manager dekh sakta hai.', en: 'Only the owner or manager can see the Dashboard.' },
  'dashboard.loadingReports': { ur: 'Reports la rahe hain...', en: 'Loading reports...' },
  'dashboard.netSale': { ur: 'Net sale', en: 'Net sale' },
  'dashboard.avgBill': { ur: 'Average bill', en: 'Average bill' },
  'dashboard.grossSale': { ur: 'Gross sale', en: 'Gross sale' },
  'dashboard.refund': { ur: 'Wapsi (refund)', en: 'Refund' },
  'dashboard.cost': { ur: 'Lagat (cost)', en: 'Cost' },
  'dashboard.topItems': { ur: 'Zyada bikne wale items', en: 'Best selling items' },
  'dashboard.noSales': { ur: 'Is period mein koi sale nahi hui.', en: 'No sales in this period.' },
  'dashboard.stockValueTitle': { ur: 'Stock ki value', en: 'Stock value' },
  'dashboard.itemsInStock': { ur: 'Items (stock mein / kul)', en: 'Items (in stock / total)' },
  'dashboard.costValue': { ur: 'Lagat ki value', en: 'Cost value' },
  'dashboard.retailValue': { ur: 'Bikne wali value', en: 'Retail value' },
  'dashboard.potentialProfit': { ur: 'Mumkin profit', en: 'Potential profit' },
  'dashboard.udhaarTitle': { ur: 'Udhaar jo lena hai', en: 'Credit owed to us' },
  'dashboard.noUdhaar': { ur: 'Kisi customer ka udhaar baqi nahi.', en: 'No customer owes any credit.' },
  'dashboard.payablesTitle': { ur: 'Payables jo dena hai', en: 'Payables we owe' },
  'dashboard.noPayables': { ur: 'Kisi supplier ka payable baqi nahi.', en: 'No supplier payable remains.' },
  'dashboard.hisaabRange': { ur: 'Hisaab', en: 'Summary' },
  'dashboard.name': { ur: 'Naam', en: 'Name' },
  'dashboard.sale': { ur: 'Sale', en: 'Sale' },

  'items.exportButton': { ur: 'Excel mein nikalein', en: 'Export to Excel' },
  'items.unit': { ur: 'Unit', en: 'Unit' },
  'items.stock': { ur: 'Stock', en: 'Stock' },
  'items.cost': { ur: 'Cost', en: 'Cost' },
  'items.saleRate': { ur: 'Sale rate', en: 'Sale rate' },
  'items.outOfStock': { ur: 'Khatam', en: 'Out' },
  'items.lowStock': { ur: 'Kam', en: 'Low' },
  'items.noneFound': { ur: 'Koi item nahi mila', en: 'No item found' },
  'items.noneYet': { ur: 'Abhi koi item nahi', en: 'No items yet' },
  'items.csv.name': { ur: 'Naam', en: 'Name' },
  'items.csv.barcode': { ur: 'Barcode', en: 'Barcode' },
  'items.csv.unit': { ur: 'Unit', en: 'Unit' },
  'items.csv.stock': { ur: 'Stock', en: 'Stock' },
  'items.csv.costRate': { ur: 'Khareed rate', en: 'Cost rate' },
  'items.csv.saleRate': { ur: 'Bechne ka rate', en: 'Sale rate' },
  'items.manageTitle': { ur: 'Items Manage Karein', en: 'Manage Items' },
  'items.addNewTile': { ur: '+ Nayi Item Add Karein', en: '+ Add New Item' },
  'items.addModalTitle': { ur: 'Nayi Item', en: 'New Item' },
  'items.editModalTitle': { ur: 'Item Edit Karein', en: 'Edit Item' },
  'items.barcode': { ur: 'Barcode (optional)', en: 'Barcode (optional)' },
  'items.openingStock': { ur: 'Opening Stock', en: 'Opening Stock' },
  'items.costRate': { ur: 'Khareed Rate (Rs)', en: 'Cost Rate (Rs)' },
  'items.saleRateRs': { ur: 'Bechne ka Rate (Rs)', en: 'Sale Rate (Rs)' },
  'items.nameRequired': { ur: 'Naam likhna zaroori hai.', en: 'Name is required.' },
  'items.viewGridButton': { ur: 'Tiles', en: 'Tiles' },
  'items.viewTableButton': { ur: 'Table', en: 'Table' },
  'items.inThisCategory': { ur: 'Is category mein koi item nahi.', en: 'No items in this category yet.' },

  'suppliers.searchPlaceholder': { ur: 'Supplier ka naam ya phone', en: 'Supplier name or phone' },
  'suppliers.newSupplier': { ur: '+ Naya supplier', en: '+ New supplier' },
  'suppliers.newSupplierTitle': { ur: 'Naya supplier', en: 'New supplier' },
  'suppliers.phoneOptional': { ur: 'Phone (optional)', en: 'Phone (optional)' },
  'suppliers.addressOptional': { ur: 'Pata (optional)', en: 'Address (optional)' },
  'suppliers.permission': { ur: 'Suppliers sirf owner ya manager dekh sakta hai.', en: 'Only the owner or manager can see Suppliers.' },
  'suppliers.payable': { ur: 'Hum par baqi', en: 'We owe them' },
  'suppliers.noneFound': { ur: 'Koi supplier nahi mila', en: 'No supplier found' },
  'suppliers.noneYet': { ur: 'Abhi koi supplier nahi', en: 'No suppliers yet' },

  'supplierDetail.ledger.PURCHASE': { ur: 'Purchase', en: 'Purchase' },
  'supplierDetail.ledger.PAYMENT': { ur: 'Payment di', en: 'Payment made' },
  'supplierDetail.ledger.RETURN': { ur: 'Maal wapis', en: 'Goods returned' },
  'supplierDetail.ledger.REFUND': { ur: 'Refund mila', en: 'Refund received' },
  'supplierDetail.permission': { ur: 'Supplier sirf owner ya manager dekh sakta hai.', en: 'Only the owner or manager can see a supplier.' },
  'supplierDetail.loading': { ur: 'Supplier khul raha hai...', en: 'Loading supplier...' },
  'supplierDetail.backToSuppliers': { ur: '← Suppliers', en: '← Suppliers' },
  'supplierDetail.newPurchase': { ur: 'Nayi purchase', en: 'New purchase' },
  'supplierDetail.payTitle': { ur: 'Payment karein', en: 'Make payment' },
  'supplierDetail.amountPlaceholder': { ur: 'Kitne rupay diye', en: 'How much did you pay' },
  'supplierDetail.paymentDone': { ur: '{amt} ki payment ho gayi.', en: 'Payment of {amt} recorded.' },
  'supplierDetail.savePayment': { ur: 'Payment save karein', en: 'Save payment' },
  'supplierDetail.statementTitle': { ur: 'Hisaab (statement)', en: 'Statement' },

  'newPurchase.permission': { ur: 'Purchase sirf owner ya manager kar sakta hai.', en: 'Only the owner or manager can record a purchase.' },
  'newPurchase.recorded': { ur: 'Purchase darj ho gayi', en: 'Purchase recorded' },
  'newPurchase.purchaseNumber': { ur: 'Purchase number', en: 'Purchase number' },
  'newPurchase.supplierOwed': { ur: 'Supplier ko baqi', en: 'Owed to supplier' },
  'newPurchase.backToSupplier': { ur: 'Supplier par wapis jayein', en: 'Back to supplier' },
  'newPurchase.titleWithSupplier': { ur: '{name} se purchase', en: 'Purchase from {name}' },
  'newPurchase.titleNew': { ur: 'Nayi purchase', en: 'New purchase' },
  'newPurchase.each': { ur: 'ek ka', en: 'each' },
  'newPurchase.rateEach': { ur: 'Rate (ek ka)', en: 'Rate (each)' },
  'newPurchase.addItemsHint': { ur: 'Upar search kar ke items add karein.', en: 'Search above to add items.' },
  'newPurchase.discountPaymentTitle': { ur: 'Discount aur payment', en: 'Discount and payment' },
  'newPurchase.billDiscount': { ur: 'Bill discount (optional)', en: 'Bill discount (optional)' },
  'newPurchase.paidNowOptional': { ur: 'Abhi kitna diya (optional)', en: 'Paid now (optional)' },
  'newPurchase.invoiceNoOptional': { ur: 'Supplier invoice number (optional)', en: 'Supplier invoice number (optional)' },
  'newPurchase.supplierWillOwe': { ur: 'Supplier ko baqi rahega', en: 'Will remain owed to supplier' },
  'newPurchase.submit': { ur: 'Purchase darj karein', en: 'Record purchase' },

  'purchaseDetail.permission': { ur: 'Purchase sirf owner ya manager dekh sakta hai.', en: 'Only the owner or manager can see purchases.' },
  'purchaseDetail.loading': { ur: 'Purchase khul raha hai...', en: 'Loading purchase...' },
  'purchaseDetail.title': { ur: 'Purchase {no}', en: 'Purchase {no}' },
  'purchaseDetail.returnsTitle': { ur: 'Maal wapsi (is purchase se)', en: 'Returns (from this purchase)' },
  'purchaseDetail.noReturns': { ur: 'Abhi kuch wapis nahi hua', en: 'Nothing returned yet' },
  'purchaseDetail.doneMsg': { ur: 'Wapsi {no} darj ho gayi — supplier se credit {amt}', en: 'Return {no} recorded — credit from supplier {amt}' },
  'purchaseDetail.doneCash': { ur: ', nakad mila {amt}', en: ', cash received {amt}' },
  'purchaseDetail.startReturn': { ur: 'Maal wapis karein', en: 'Return goods' },
  'purchaseDetail.howMuchTitle': { ur: 'Kitna maal wapis jaa raha hai', en: 'How much is being returned' },
  'purchaseDetail.maxHint': { ur: '(zyada se zyada {max})', en: '(at most {max})' },
  'purchaseDetail.cashBackLabel': { ur: 'Supplier ne nakad wapis bhi diya? (optional)', en: 'Did the supplier also refund cash? (optional)' },
  'purchaseDetail.reasonLabel': { ur: 'Wajah (optional)', en: 'Reason (optional)' },
  'purchaseDetail.creditLabel': { ur: 'Supplier se credit', en: 'Credit from supplier' },
  'purchaseDetail.submitReturn': { ur: 'Wapsi darj karein', en: 'Record return' },

  'cashbook.permission': { ur: 'Cashbook sirf owner ya manager dekh sakta hai.', en: 'Only the owner or manager can see Cashbook.' },
  'cashbook.loading': { ur: 'Cashbook la rahe hain...', en: 'Loading cashbook...' },
  'cashbook.todayTitle': { ur: '{date} ka hisaab', en: '{date} summary' },
  'cashbook.openingCash': { ur: 'Opening cash', en: 'Opening cash' },
  'cashbook.drawerCashIn': { ur: 'Drawer mein aaya cash', en: 'Cash in' },
  'cashbook.drawerCashOut': { ur: 'Drawer se gaya cash', en: 'Cash out' },
  'cashbook.expectedCash': { ur: 'Hona chahiye (expected)', en: 'Expected cash' },
  'cashbook.byMethodTitle': { ur: 'Method ke hisaab se', en: 'By payment method' },
  'cashbook.entriesTitle': { ur: 'Aaj ki entries', en: "Today's entries" },
  'cashbook.noEntries': { ur: 'Aaj koi entry nahi', en: 'No entries today' },
  'cashbook.kindExpense': { ur: 'Kharcha', en: 'Expense' },
  'cashbook.kindCashIn': { ur: 'Cash dala', en: 'Cash in' },
  'cashbook.kindCashOut': { ur: 'Cash nikala', en: 'Cash out' },
  'cashbook.expenseTitle': { ur: 'Kharcha likhein', en: 'Record an expense' },
  'cashbook.amountPlaceholder': { ur: 'Kitne rupay', en: 'How much' },
  'cashbook.expenseCategoryLabel': { ur: 'Category (optional)', en: 'Category (optional)' },
  'cashbook.expenseSaved': { ur: 'Kharcha likh diya.', en: 'Expense recorded.' },
  'cashbook.saveExpense': { ur: 'Kharcha save karein', en: 'Save expense' },
  'cashbook.ownerCashTitle': { ur: 'Owner cash in/out', en: 'Owner cash in/out' },
  'cashbook.cashInSaved': { ur: 'Cash dal diya gaya.', en: 'Cash in recorded.' },
  'cashbook.cashOutSaved': { ur: 'Cash nikal liya gaya.', en: 'Cash out recorded.' },
  'cashbook.cashInButton': { ur: 'Cash daalein (+)', en: 'Cash in (+)' },
  'cashbook.cashOutButton': { ur: 'Cash nikalein (−)', en: 'Cash out (−)' },
  'cashbook.closeDayTitle': { ur: 'Din band karein (closing)', en: 'Close the day' },
  'cashbook.closedAlready': { ur: 'Aaj ka din band ho chuka hai', en: 'Today is already closed' },
  'cashbook.countedCashLabel': { ur: 'Gin kar nikla cash', en: 'Counted cash' },
  'cashbook.closedAt': { ur: '{time} ko band hua', en: 'Closed at {time}' },
  'cashbook.changedSinceClose': { ur: 'Close hone ke baad bhi paise mein harkat hui hai.', en: 'Money has moved since this was closed.' },
  'cashbook.closeConfirm': { ur: 'Din band karna hai? Expected cash: {expected}', en: 'Close the day? Expected cash: {expected}' },
  'cashbook.closeDayButton': { ur: 'Din band karein', en: 'Close day' },
  'cashbook.statusBalanced': { ur: 'Theek match', en: 'Balanced' },
  'cashbook.statusShort': { ur: 'Kam hai (short)', en: 'Short' },
  'cashbook.statusOver': { ur: 'Zyada hai (over)', en: 'Over' },
  'cashbook.recentClosingsTitle': { ur: 'Pichle closings', en: 'Recent closings' },

  'customers.permission': { ur: 'Customers sirf sales ki ijazat wala dekh sakta hai.', en: 'Only staff who can take sales can see Customers.' },
  'customers.searchPlaceholder': { ur: 'Customer ka naam ya phone', en: 'Customer name or phone' },
  'customers.udhaarBalance': { ur: 'Udhaar baqi', en: 'Credit owed' },
  'customers.noneFound': { ur: 'Koi customer nahi mila', en: 'No customer found' },
  'customers.noneYet': { ur: 'Abhi koi customer nahi', en: 'No customers yet' },

  'customerDetail.ledger.SALE': { ur: 'Sale (udhaar)', en: 'Sale (on credit)' },
  'customerDetail.ledger.PAYMENT': { ur: 'Payment mili', en: 'Payment received' },
  'customerDetail.ledger.RETURN': { ur: 'Maal wapis', en: 'Goods returned' },
  'customerDetail.loading': { ur: 'Customer khul raha hai...', en: 'Loading customer...' },
  'customerDetail.backToCustomers': { ur: '← Customers', en: '← Customers' },
  'customerDetail.creditLimitLabel': { ur: 'Credit limit', en: 'Credit limit' },
  'customerDetail.paySectionTitle': { ur: 'Payment lein', en: 'Take payment' },
  'customerDetail.amountPlaceholder': { ur: 'Kitne rupay mile', en: 'How much did you receive' },
  'customerDetail.savePayment': { ur: 'Payment save karein', en: 'Save payment' },
  'customerDetail.paymentDone': { ur: '{amt} ki payment mil gayi.', en: 'Payment of {amt} recorded.' },
  'customerDetail.statementTitle': { ur: 'Hisaab (statement)', en: 'Statement' },

  'returns.permission': { ur: 'Wapsi sirf owner ya manager kar sakta hai.', en: 'Only the owner or manager can process a return.' },
  'returns.searchPlaceholder': { ur: 'Receipt number se dhoondein', en: 'Search by receipt number' },
  'returns.billNo': { ur: 'Bill', en: 'Bill' },
  'returns.billNoTitle': { ur: 'Bill {no}', en: 'Bill {no}' },
  'returns.when': { ur: 'Kab', en: 'When' },
  'returns.loading': { ur: 'Bills la rahe hain...', en: 'Loading bills...' },
  'returns.noneFound': { ur: 'Koi bill nahi mila', en: 'No bill found' },
  'returns.noneYet': { ur: 'Abhi koi bill nahi', en: 'No bills yet' },

  'returnDetail.doneTitle': { ur: 'Wapsi darj ho gayi', en: 'Return recorded' },
  'returnDetail.doneNumber': { ur: 'Return number: {no}', en: 'Return number: {no}' },
  'returnDetail.refundToCustomer': { ur: 'Customer ko wapis diya', en: 'Refunded to customer' },
  'returnDetail.creditReduced': { ur: 'Udhaar mein kami', en: 'Credit reduced' },
  'returnDetail.noRefund': { ur: 'Koi refund nahi', en: 'No refund' },
  'returnDetail.anotherBill': { ur: 'Doosra bill', en: 'Another bill' },
  'returnDetail.loading': { ur: 'Bill khul raha hai...', en: 'Loading bill...' },
  'returnDetail.backToReturns': { ur: '← Wapsi', en: '← Returns' },
  'returnDetail.creditSuffix': { ur: ' (jisme se {amt} udhaar)', en: ' (of which {amt} on credit)' },
  'returnDetail.allReturned': { ur: 'Is bill ka sab maal pehle hi wapis ho chuka hai.', en: 'Everything on this bill has already been returned.' },
  'returnDetail.howMuchTitle': { ur: 'Kitna maal wapis jaa raha hai', en: 'How much is being returned' },
  'returnDetail.alreadyReturnedSuffix': { ur: '{max} wapis ho sakta hai', en: '{max} returnable' },
  'returnDetail.onlyNReturnable': { ur: 'Sirf {max} tak wapis ho sakta hai', en: 'Only up to {max} can be returned' },
  'returnDetail.validQtyPlease': { ur: 'Sahi quantity likhein', en: 'Enter a valid quantity' },
  'returnDetail.damagedLabel': { ur: 'Kharab hai (shelf par wapis nahi jayega)', en: "Damaged (won't go back on the shelf)" },
  'returnDetail.totalRefundLabel': { ur: 'Kul refund', en: 'Total refund' },
  'returnDetail.deductedFromCredit': { ur: 'Udhaar se kam hua', en: 'Deducted from credit' },
  'returnDetail.handToGive': { ur: 'Haath mein dena hai', en: 'Hand back in cash' },
  'returnDetail.howRefunded': { ur: 'Refund kis tarah diya', en: 'How was it refunded' },
  'returnDetail.reasonOptional': { ur: 'Wajah (optional)', en: 'Reason (optional)' },
  'returnDetail.reasonPlaceholder': { ur: 'Wajah likhein', en: 'Enter a reason' },
  'returnDetail.submitReturn': { ur: 'Wapsi darj karein', en: 'Record return' },

  'errors.VALIDATION_FAILED': { ur: 'Sab khane sahi se bharein.', en: 'Please fill in all fields correctly.' },
  'errors.BARCODE_INVALID': { ur: 'Barcode sahi nahi hai.', en: 'Barcode is not valid.' },
  'errors.BARCODE_TAKEN': { ur: 'Ye barcode pehle se kisi aur item par hai.', en: 'This barcode is already used by another item.' },
  'errors.NAME_TAKEN': { ur: 'Ye naam pehle se mojood hai.', en: 'This name already exists.' },
  'errors.NOT_FOUND': { ur: 'Ye nahi mila.', en: 'This was not found.' },
  'errors.SUPPLIER_NOT_FOUND': { ur: 'Supplier nahi mila.', en: 'Supplier not found.' },
  'errors.PRODUCT_NOT_FOUND': { ur: 'Item nahi mila.', en: 'Item not found.' },
  'errors.PAYMENT_INVALID': { ur: 'Payment ki raqam sahi nahi.', en: 'Payment amount is not valid.' },
  'errors.PAYMENT_EXCEEDS_BALANCE': { ur: 'Ye raqam baqi se zyada hai.', en: 'This amount is more than what is owed.' },
  'errors.AMOUNT_INVALID': { ur: 'Raqam sahi nahi.', en: 'Amount is not valid.' },
  'errors.RETURN_EXCEEDS_BOUGHT': { ur: 'Itna maal wapis nahi ho sakta (ya pehle hi wapis ho chuka).', en: 'That much cannot be returned (or it was already returned).' },
  'errors.INSUFFICIENT_STOCK': { ur: 'Itna maal shelf par nahi hai, wapis nahi kiya ja sakta.', en: 'That much stock is not on the shelf, so it cannot be returned.' },
  'errors.NOTHING_TO_RETURN': { ur: 'Kam az kam ek cheez ki wapsi likhein.', en: 'Enter at least one item to return.' },
  'errors.RETURN_EXCEEDS_SOLD': { ur: 'Itna maal wapis nahi ho sakta (ya pehle hi wapis ho chuka).', en: 'That much cannot be returned (or it was already returned).' },
  'errors.DAY_ALREADY_CLOSED': { ur: 'Ye din pehle hi band ho chuka hai.', en: 'This day is already closed.' },
  'errors.NEEDS_INTERNET': { ur: 'Internet nahi hai. Dobara koshish karein.', en: 'No internet. Try again.' },
  'errors.NOT_ALLOWED': { ur: 'Is kaam ki ijazat nahi.', en: 'You are not allowed to do this.' },
  'errors.UNKNOWN': { ur: 'Kuch ghalat ho gaya. Dobara koshish karein.', en: 'Something went wrong. Try again.' },
  'errors.OVERPAID': { ur: 'Itni wapsi sirf cash mein ho sakti hai.', en: 'Change can only be given in cash.' },
  'errors.CUSTOMER_REQUIRED': { ur: 'Udhaar ke liye customer chunna zaroori hai.', en: 'A customer must be selected for credit.' },
  'errors.CREDIT_LIMIT_EXCEEDED': { ur: 'Customer ki udhaar limit poori ho chuki hai.', en: "This exceeds the customer's credit limit." },
  'errors.PAYMENT_MISMATCH': { ur: 'Payment ki raqam bill se match nahi karti.', en: 'The payment does not match the bill.' },
  'errors.CUSTOMER_NOT_FOUND': { ur: 'Customer nahi mila.', en: 'Customer not found.' },
  'errors.EMPTY_CART': { ur: 'Cart khali hai.', en: 'The cart is empty.' },

  'sale.searchPlaceholder': { ur: 'Item dhoondein ya add karein...', en: 'Search or add an item...' },
  'sale.cartTitle': { ur: 'Bill', en: 'Bill' },
  'sale.cartEmpty': { ur: 'Upar se item dhoond kar add karein.', en: 'Search for an item above to add it.' },
  'sale.customerSearchPlaceholder': { ur: 'Naam ya phone se dhoondein (optional)', en: 'Search by name or phone (optional)' },
  'sale.paymentTitle': { ur: 'Payment', en: 'Payment' },
  'sale.receivedLabel': { ur: 'Mile (received)', en: 'Received' },
  'sale.changeDue': { ur: 'Wapis dena hai', en: 'Change due' },
  'sale.creditNote': { ur: 'Udhaar', en: 'On credit' },
  'sale.completeButton': { ur: 'Sale Mukammal Karein', en: 'Complete Sale' },
  'sale.completed': { ur: 'Sale mukammal ho gayi', en: 'Sale completed' },
  'sale.newSale': { ur: 'Nai Sale', en: 'New Sale' },
  'sale.discountLimitExceeded': { ur: 'Itna discount dene ki ijazat nahi.', en: 'This discount is not allowed.' },
  'sale.noItemsInCategory': { ur: 'Is category mein koi item nahi mila.', en: 'No items found in this category.' },
  'sale.cartColItem': { ur: 'Item', en: 'Item' },
  'sale.cartColPrice': { ur: 'Price', en: 'Price' },
  'sale.cartColQty': { ur: 'Quantity', en: 'Quantity' },
  'sale.cartColTotal': { ur: 'Total', en: 'Total' },

  // Same order/keys as the customer app's category chips (apps/pos/src/lib/customer/strings.ts).
  'category.all': { ur: 'Sab', en: 'All' },
  'category.produce': { ur: 'Fruits & Sabzi', en: 'Fruits & Veg' },
  'category.bakery': { ur: 'Bakery', en: 'Bakery' },
  'category.dairy': { ur: 'Dairy', en: 'Dairy' },
  'category.egg': { ur: 'Anda', en: 'Eggs' },
  'category.drink': { ur: 'Mashroobat', en: 'Drinks' },
  'category.snack': { ur: 'Snacks', en: 'Snacks' },
  'category.spice': { ur: 'Masala & Chai', en: 'Spices & Tea' },
  'category.grocery': { ur: 'Rashan', en: 'Grocery' },
  'category.household': { ur: 'Ghar ka Saman', en: 'Household' },
  'category.personalCare': { ur: 'Personal Care', en: 'Personal Care' },
  'category.generic': { ur: 'Aur Items', en: 'More Items' },

  'receipt.title': { ur: 'Sale mukammal ho gayi', en: 'Sale completed' },
  'receipt.print': { ur: 'Print karein', en: 'Print' },
  'receipt.whatsappShare': { ur: 'WhatsApp par bhejein', en: 'Send on WhatsApp' },
  'receipt.newBill': { ur: 'Nai Sale', en: 'New Sale' },
  'receipt.usbPrintFailed': { ur: 'USB printer ko print nahi bhej saka — screen ka print dialog khol rahe hain.', en: 'Could not print to the USB printer — opening the system print dialog instead.' },
  'receipt.printFailed': { ur: 'Print nahi ho saka: {msg}', en: 'Print failed: {msg}' },

  'settings.shopDetailsTitle': { ur: 'Dukaan ki tafseelat', en: 'Shop details' },
  'settings.shopNameLabel': { ur: 'Dukaan ka naam', en: 'Shop name' },
  'settings.receiptFooterLabel': { ur: 'Receipt ke neeche ka paigham', en: 'Receipt footer message' },
  'settings.paperWidthLabel': { ur: 'Printer ka kaghaz', en: 'Printer paper' },
  'settings.paperWidth58': { ur: '58mm', en: '58mm' },
  'settings.paperWidth80': { ur: '80mm', en: '80mm' },
  'settings.printerTitle': { ur: 'Receipt printer (USB)', en: 'Receipt printer (USB)' },
  'settings.printerFooter': { ur: 'Printer ko counter wale computer se USB cable se jodein, phir neeche button dabayein — koi app install nahi karni, browser seedha print bhej dega.', en: 'Plug the printer into this computer with a USB cable, then click the button below — no app to install, the browser sends prints directly.' },
  'settings.printerConnect': { ur: 'Printer Connect Karein', en: 'Connect printer' },
  'settings.printerReconnect': { ur: 'Dusra printer connect karein', en: 'Connect a different printer' },
  'settings.printerPaired': { ur: 'Printer connect ho gaya hai.', en: 'Printer connected.' },
  'settings.printerBrowserUnsupported': { ur: 'Ye browser USB printing support nahi karta — Chrome ya Edge istemal karein, ya phir System Settings se printer install kar ke normal print dialog use karein.', en: 'This browser does not support USB printing — use Chrome or Edge, or install the printer in System Settings and use the normal print dialog.' },
  'settings.serverLabel': { ur: 'Server', en: 'Server' },
  'settings.permission': { ur: 'Settings sirf owner ya manager badal sakta hai.', en: 'Only the owner or manager can change Settings.' },
};

interface LangValue {
  lang: Lang;
  setLang(lang: Lang): void;
  t(key: string): string;
}

const Ctx = createContext<LangValue | undefined>(undefined);

export function useLang(): LangValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useLang must be used inside LangProvider');
  return v;
}

export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(loadLang);

  useEffect(() => saveLang(lang), [lang]);

  const setLang = useCallback((l: Lang) => setLangState(l), []);
  const t = useCallback((key: string) => translate(STRINGS, lang, key), [lang]);

  const value = useMemo<LangValue>(() => ({ lang, setLang, t }), [lang, setLang, t]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Fills {placeholders} in a translated template with the given values. */
export function fill(template: string, vars: Record<string, string | number>): string {
  return Object.entries(vars).reduce((text, [key, val]) => text.replace(`{${key}}`, String(val)), template);
}

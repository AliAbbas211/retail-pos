import type { Dictionary } from '@retail-pos/core';

/** All UI text for the customer ordering app, in Roman Urdu and English. */
export const STRINGS: Dictionary = {
  // ---- common ----
  'common.wait': { ur: 'Ruk jayein...', en: 'Please wait...' },
  'common.cancel': { ur: 'Cancel', en: 'Cancel' },
  'common.retry': { ur: 'Dobara koshish karein', en: 'Try again' },
  'common.total': { ur: 'Kul', en: 'Total' },
  'common.add': { ur: 'Cart mein dalein', en: 'Add to cart' },
  'common.save': { ur: 'Save karein', en: 'Save' },

  // ---- login ----
  'login.appName': { ur: 'Dukaan Order', en: 'Shop Order' },
  'login.tagline': { ur: 'Apni pasandeeda dukaan se order karein', en: 'Order from your favourite shop' },
  'login.phone': { ur: 'Phone number', en: 'Phone number' },
  'login.password': { ur: 'Password', en: 'Password' },
  'login.loginButton': { ur: 'Login karein', en: 'Log in' },
  'login.noAccount': { ur: 'Account nahi hai? Register karein', en: "Don't have an account? Register" },
  'login.serverAddress': { ur: 'Server ka pata', en: 'Server address' },
  'login.showServer': { ur: 'Server tabdeel karein', en: 'Change server' },
  'login.hideServer': { ur: 'Chupayein', en: 'Hide' },
  'login.serverChanged': { ur: 'Server tabdeel ho gaya. Dobara login karein.', en: 'Server changed. Please log in again.' },
  'login.staffLogin': { ur: 'Dukaandar/Staff? Yahan login karein', en: 'Shop staff? Log in here' },

  // ---- register ----
  'register.title': { ur: 'Naya account banayein', en: 'Create an account' },
  'register.branchId': { ur: 'Dukaan ka code', en: 'Shop code' },
  'register.loadingShops': { ur: 'Dukaanein load ho rahi hain...', en: 'Loading shops...' },
  'register.chooseShop': { ur: 'Apni dukaan chunein', en: 'Choose your shop' },
  'register.shop': { ur: 'Dukaan', en: 'Shop' },
  'register.name': { ur: 'Aapka naam', en: 'Your name' },
  'register.phone': { ur: 'Phone number', en: 'Phone number' },
  'register.password': { ur: 'Password (kam az kam 8 huroof)', en: 'Password (at least 8 characters)' },
  'register.button': { ur: 'Register karein', en: 'Register' },
  'register.haveAccount': { ur: 'Pehle se account hai? Login karein', en: 'Already have an account? Log in' },

  // ---- tabs ----
  'tabs.shop': { ur: 'Dukaan', en: 'Shop' },
  'tabs.orders': { ur: 'Orders', en: 'Orders' },
  'tabs.account': { ur: 'Account', en: 'Account' },

  // ---- catalog ----
  'catalog.search': { ur: 'Item dhoondein...', en: 'Search items...' },
  'catalog.empty': { ur: 'Koi item nahi mila.', en: 'No items found.' },
  'catalog.outOfStock': { ur: 'Stock mein nahi', en: 'Out of stock' },
  'catalog.lowStock': { ur: 'Kam stock', en: 'Low stock' },
  'catalog.seeAll': { ur: 'Sab dekhein', en: 'See all' },

  // ---- category rail labels (shown on the home-screen category strip and section headers) ----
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

  // ---- product ----
  'product.quantity': { ur: 'Quantity', en: 'Quantity' },
  'product.limitNote': { ur: 'Had: {qty} fi {period}', en: 'Limit: {qty} per {period}' },
  'product.perOrder': { ur: 'order', en: 'order' },
  'product.perDay': { ur: 'din', en: 'day' },
  'product.addedToCart': { ur: 'Cart mein shamil ho gaya', en: 'Added to cart' },

  // ---- cart ----
  'cart.title': { ur: 'Aapka Cart', en: 'Your Cart' },
  'cart.empty': { ur: 'Cart khali hai.', en: 'Your cart is empty.' },
  'cart.emptyHint': { ur: 'Dukaan se items chunein.', en: 'Pick some items from the shop.' },
  'cart.remove': { ur: 'Hatayein', en: 'Remove' },
  'cart.fulfillment': { ur: 'Order kaise chahiye?', en: 'How would you like your order?' },
  'cart.delivery': { ur: 'Delivery', en: 'Delivery' },
  'cart.pickup': { ur: 'Pickup', en: 'Pickup' },
  'cart.noteOptional': { ur: 'Note (optional)', en: 'Note (optional)' },
  'cart.placeOrder': { ur: 'Order dein', en: 'Place order' },
  'cart.placing': { ur: 'Order bhej rahe hain...', en: 'Placing order...' },

  // ---- orders ----
  'orders.empty': { ur: 'Abhi tak koi order nahi.', en: "You haven't placed any orders yet." },
  'orders.emptyHint': { ur: 'Dukaan se kuch order karein.', en: 'Order something from the shop.' },
  'orders.status.PENDING': { ur: 'Pending', en: 'Pending' },
  'orders.status.ACCEPTED': { ur: 'Qubool ho gaya', en: 'Accepted' },
  'orders.status.REJECTED': { ur: 'Reject ho gaya', en: 'Rejected' },
  'orders.status.READY': { ur: 'Taiyaar hai', en: 'Ready' },
  'orders.status.COMPLETED': { ur: 'Mukammal', en: 'Completed' },
  'orders.status.CANCELLED': { ur: 'Cancel ho gaya', en: 'Cancelled' },
  'orders.cancel': { ur: 'Order cancel karein', en: 'Cancel order' },
  'orders.reorder': { ur: 'Dobara Order Karein', en: 'Re-order' },
  'orders.cancelConfirm': { ur: 'Kya aap ye order cancel karna chahte hain?', en: 'Cancel this order?' },
  'orders.placedOn': { ur: '{date} ko order diya', en: 'Placed on {date}' },
  'orders.step.placed': { ur: 'Order Diya', en: 'Placed' },
  'orders.step.accepted': { ur: 'Qubool Ho Gaya', en: 'Accepted' },
  'orders.step.ready': { ur: 'Taiyaar Hai', en: 'Ready' },
  'orders.step.completed': { ur: 'Mukammal', en: 'Completed' },
  'orders.etaBanner': { ur: 'Aam tor par 15–20 minute mein taiyaar ho jata hai', en: 'Usually ready in 15–20 minutes' },

  // ---- account ----
  'account.phone': { ur: 'Phone', en: 'Phone' },
  'account.logout': { ur: 'Logout', en: 'Log out' },
  'account.logoutConfirm': { ur: 'Kya aap logout karna chahte hain?', en: 'Log out?' },

  // ---- stack titles ----
  'stack.register': { ur: 'Register', en: 'Register' },
  'stack.product': { ur: 'Item', en: 'Item' },
  'stack.cart': { ur: 'Cart', en: 'Cart' },
  'stack.order': { ur: 'Order', en: 'Order' },
};

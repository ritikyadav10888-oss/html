# OPL Tournament - Refreshment Ordering

Static pages for taking refreshment orders at the OPL tournament, collecting
payment over UPI, and showing the orders to the counter/admin.

## Pages

| File | What it does |
|---|---|
| `index.html` | Player page - enter name, pick items, see the total, pay by UPI, enter UTR |
| `admin.html` | Admin panel - all orders with player name, order id, items, amount, UTR, status |
| `opl.js` | Menu, price maths, order storage, UTR check |
| `opl.css` | Styles for both pages |

Open `index.html` in a browser (or serve the folder over HTTP) to use it.

## Menu

| Item | Price |
|---|---|
| Tea | ₹10 |
| Coffee | ₹20 |
| Sev Puri | ₹50 |
| Bhel Puri | ₹50 |
| Pani Puri | ₹30 |
| Pav Bhaji | ₹125 |
| Extra Pav (2 pav) | ₹25 |
| Samosa | ₹20 |

To change a price or add an item, edit the `MENU` array at the top of `opl.js`.
Both pages pick the change up automatically.

## How the flow works

1. Player fills in name + mobile (team is optional).
2. Player taps `+` on the items. The bill updates live and shows the sum the
   way it is added up, e.g. Tea + Coffee shows `10 + 20 = 30 rupees`.
3. On "Proceed to Payment" the order gets an Order ID like `OPL-20260808-001`
   and is saved with status `PENDING`.
4. The payment box shows the UPI ID **Sanjay.yadav78@kotak**, the amount, and a
   "Pay with UPI App" button that opens GPay / PhonePe / Paytm with the amount
   and the Order ID already filled in (`upi://pay?pa=...&am=...&tn=<order id>`).
5. The player pastes the 12 digit UTR / UPI reference number and presses
   "Check UTR & Confirm Payment". If the check passes, the order flips to `PAID`
   and the receipt is shown. If not, the reason is shown and the order stays
   unpaid.
6. The admin panel lists every order - player name, order id, items, amount,
   UTR and status - with search, a status filter, collection total, and an
   item-wise count for the counter.

## UTR checking - read this before going live

The pages are plain HTML/JS with no server, so the built-in check is a
**local check**: it confirms the UTR is 12 digits and that the same UTR has not
already been used for another paid order, then marks the order paid. It cannot
ask the bank whether the money actually arrived, so a player could type any
12 digit number. That is fine for a friendly tournament where the counter also
sees the payment on the phone, but not for unattended collection.

For a real bank-verified check, put a small backend in front of a UPI/PSP API
(Razorpay, Cashfree, PhonePe, Paytm or your bank's own API) and set one line at
the top of `opl.js`:

```js
var VERIFY_ENDPOINT = "https://your-server.com/api/verify-utr";
```

The page then POSTs `{orderId, utr, amount, upiId}` to that URL and expects
either `{"status":"PAID"}` or `{"status":"FAILED","reason":"..."}` back. All the
rest of the flow stays the same.

Do not call a bank API straight from these pages - the API key would be visible
to anyone who opens the site. Keep the key on the server.

## Where orders are stored

Orders are kept in the browser's `localStorage` under the key `opl_orders`, so
the admin panel shows orders placed **on that same device/browser**. For one
shared counter laptop this works as is. If players order from their own phones,
the orders need to go to a shared server/database - the same backend that does
the UTR check is the natural place to store them.

The admin panel is also not password protected, since a static page cannot
protect anything for real. If you need that, put both the data and the admin
page behind a server login.

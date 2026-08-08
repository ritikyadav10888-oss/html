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
| `server/server.js` | Optional backend that decides if a payment is real |

Open `index.html` in a browser to try it, or run the server (below) for the
real thing.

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

To change a price or add an item, edit the `MENU` array at the top of `opl.js`
**and** the matching one in `server/server.js`. In server mode the server's list
wins, because the server is the one that charges.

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
   unpaid. In server mode it may instead go to `REVIEW`, meaning the counter
   has to confirm - the page then updates on its own once they do.
6. The admin panel lists every order - player name, order id, items, amount,
   UTR and status - with search, a status filter, collection total, and an
   item-wise count for the counter. In server mode each order also gets
   Approve / Reject buttons.

## Two modes

The pages work with or without the backend, and switch by themselves - on load
they check whether `/api/menu` answers.

### Offline mode (no server)

Open the files directly, or host them on GitHub Pages. Orders are kept in that
browser's `localStorage`, so the admin panel only shows orders placed on that
same device. The UTR check confirms the number is 12 digits and is not already
used - **it cannot ask the bank whether the money arrived**, so any 12 digits
are accepted. Fine for practice or a demo, not for collecting real money.

### Server mode (recommended for the actual tournament)

```bash
cd server
OPL_ADMIN_TOKEN=yourSecretHere node server.js
```

Open <http://localhost:3000/>. Now:

- every phone sees the same order list, not one list per browser
- the **server** works out the amount, so the price cannot be edited in the browser
- an order only becomes PAID when a payment gateway webhook confirms it, or the
  counter taps Approve
- the admin panel needs the token to open
- the player's page confirms itself - after the counter approves, the receipt
  appears on the player's phone within a few seconds without them refreshing

**See [`server/README.md`](server/README.md) for how the payment check actually
works, including why a personal UPI ID cannot be checked automatically and what
a payment gateway changes.**

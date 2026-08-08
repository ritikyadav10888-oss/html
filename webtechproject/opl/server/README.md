# OPL payment backend

Plain Node.js, no `npm install`. This is the part that decides whether an
order was really paid.

```bash
cd webtechproject/opl/server
OPL_ADMIN_TOKEN=yourSecretHere node server.js
```

Then open <http://localhost:3000/> for the order page and
<http://localhost:3000/admin.html> for the admin panel. The pages notice the
server on their own - no change needed in `opl.js`.

## Why a backend is needed at all

A page has no way to check a payment. Anything the browser could ask, a player
could also fake by editing the page. Two things move to the server:

1. **The amount.** The browser only says *which items*, the server works out
   the rupees. Tested: a request claiming Pav Bhaji costs ₹1 is still charged ₹125.
2. **The PAID decision.** Only the server can flip an order to PAID.

## The honest problem with `Sanjay.yadav78@kotak`

**A personal UPI ID has no API.** There is no service, anywhere, that will tell
you "UTR 412345678901 paid this personal VPA". Banks do not expose that. So a
UTR typed by a player is just a number they typed - it proves nothing on its
own.

This server does not pretend otherwise. A typed UTR puts the order in
**REVIEW**, never straight to PAID.

## The three ways an order becomes PAID

### 1. Admin approves (works today, free)

Player pays, types the UTR, order goes to REVIEW. The counter looks at their
own phone, sees the money, taps **Approve**. The player's page flips to
"Payment Successful" by itself within a few seconds - it keeps asking the
server in the background.

This is one tap per order and is the realistic setup for a tournament using a
personal UPI ID.

### 2. Gateway webhook (fully automatic, needs a business account)

This is real automatic checking. A payment gateway (Razorpay, Cashfree,
PhonePe PG, Paytm) gives you *their* VPA/QR code. When money lands, the
gateway calls your server, and the order goes PAID with nobody touching
anything - the player never types a UTR.

Setup:

1. Sign up with the gateway and finish KYC. This needs business documents;
   a personal savings account will not get you here.
2. In their dashboard add a webhook pointing at
   `https://your-server.com/api/webhook/razorpay`, event `payment.captured`.
   Your server must be on a public HTTPS address - during testing use
   `ngrok http 3000` or `cloudflared tunnel`.
3. Copy the webhook secret and start the server with it:

   ```bash
   OPL_ADMIN_TOKEN=yourSecretHere \
   RAZORPAY_WEBHOOK_SECRET=whsec_from_dashboard \
   node server.js
   ```

4. When you create the payment on the gateway, put the order id in the notes -
   `notes: { orderId: "OPL-20260808-001" }` - that is how the webhook finds the
   order.

The server checks the `x-razorpay-signature` HMAC before believing anything, so
a fake webhook is rejected (tested: bad signature gets 401). It also refuses to
mark an order paid if the amount does not match - paying ₹5 on a ₹20 order goes
to REVIEW, not PAID.

Other gateways work the same way, only the header name and JSON field names
change.

### 3. UTR matched to a webhook payment

If the webhook already told the server about a payment, and a player then types
the matching UTR, the server matches them and marks it PAID. This covers the
case where the player pays and the webhook arrives a moment later.

## Settings

| Environment variable | Default | What it does |
|---|---|---|
| `PORT` | `3000` | Port to listen on |
| `OPL_UPI_ID` | `Sanjay.yadav78@kotak` | Who gets paid |
| `OPL_ADMIN_TOKEN` | `opl-admin` | Admin panel password - **change this** |
| `RAZORPAY_WEBHOOK_SECRET` | empty | Turns the webhook route on |
| `OPL_AUTO_APPROVE` | off | `1` marks any 12 digit UTR paid. Testing only |

`OPL_AUTO_APPROVE=1` exists so you can click through the whole flow while
building. Leave it off for real money - it accepts made-up numbers.

## API

| Route | Who | What |
|---|---|---|
| `GET /api/menu` | anyone | Items and prices |
| `POST /api/orders` | player | Place order, server sets id and amount |
| `GET /api/orders/<id>?accessToken=` | player | Check own order - this is what makes the page confirm itself |
| `POST /api/orders/<id>/utr` | player | Submit UTR |
| `GET /api/orders` | admin | All orders |
| `POST /api/orders/<id>/approve` | admin | Mark paid |
| `POST /api/orders/<id>/reject` | admin | Mark failed |
| `POST /api/webhook/razorpay` | gateway | Automatic confirmation |

Each order gets a random `accessToken` at creation. Without it, `GET
/api/orders/<id>` returns 404, so guessing `OPL-20260808-002` does not show you
someone else's name and mobile number.

## Storage

Orders go to `orders.json` next to `server.js`. It holds names and mobile
numbers, so it is git-ignored and the server refuses to serve it over HTTP
(tested: 403).

For a busy counter, move this to SQLite or Postgres - the file is rewritten on
every change, which is fine for a tournament but not for hundreds of orders a
minute.

## Before using this for real money

- [ ] Set `OPL_ADMIN_TOKEN` to something long. The default is public in this repo.
- [ ] Put it behind HTTPS. UTRs and mobile numbers should not travel in plain text.
- [ ] Keep `OPL_AUTO_APPROVE` off.
- [ ] Decide: gateway webhook (automatic) or admin approve (one tap). Do not
      leave it on the offline no-server mode, which believes any 12 digits.

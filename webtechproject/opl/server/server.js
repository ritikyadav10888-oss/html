'use strict';

/* OPL Tournament - payment backend
   Plain Node.js, no npm install needed. Run:  node server.js
   Then open http://localhost:3000/

   What this server is for:
   - it keeps the orders (so every phone sees the same list, not localStorage)
   - it works out the amount itself, so nobody can edit the price in the browser
   - it decides if an order is really PAID

   How an order becomes PAID (see README):
   1. gateway webhook  -> fully automatic, needs a payment gateway account
   2. UTR matched to a payment the webhook already told us about
   3. admin taps Approve in the admin panel  -> free, works with a personal UPI ID
*/

var http = require('http');
var fs = require('fs');
var path = require('path');
var crypto = require('crypto');

/* ---------------- config ---------------- */

var PORT = Number(process.env.PORT || 3000);
var SITE_DIR = path.join(__dirname, '..');
var DATA_FILE = path.join(__dirname, 'orders.json');

var UPI_ID = process.env.OPL_UPI_ID || 'Sanjay.yadav78@kotak';
var PAYEE_NAME = 'OPL Tournament';

/* Admin panel password. Set a real one before using this:
   OPL_ADMIN_TOKEN=someLongSecret node server.js */
var ADMIN_TOKEN = process.env.OPL_ADMIN_TOKEN || 'opl-admin';

/* Razorpay webhook secret. Empty = webhook route is off. */
var WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET || '';

/* TESTING ONLY. OPL_AUTO_APPROVE=1 marks any 12 digit UTR as paid without
   checking with the bank. Never leave this on when real money is involved. */
var AUTO_APPROVE = process.env.OPL_AUTO_APPROVE === '1';

/* Prices live here, not in the browser. The page only draws what this sends. */
var MENU = [
    { id: 'tea', name: 'Tea', price: 10 },
    { id: 'coffee', name: 'Coffee', price: 20 },
    { id: 'sevpuri', name: 'Sev Puri', price: 50 },
    { id: 'bhelpuri', name: 'Bhel Puri', price: 50 },
    { id: 'panipuri', name: 'Pani Puri', price: 30 },
    { id: 'pavbhaji', name: 'Pav Bhaji', price: 125 },
    { id: 'extrapav', name: 'Extra Pav (2 pav)', price: 25 },
    { id: 'samosa', name: 'Samosa', price: 20 }
];

/* ---------------- storage ---------------- */

/* orders   : every order placed
   payments : money the gateway webhook told us about, kept so a UTR typed
              a few seconds later can still be matched to it */
var db = { orders: [], payments: [] };

function loadDb() {
    try {
        var saved = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
        db.orders = Array.isArray(saved.orders) ? saved.orders : [];
        db.payments = Array.isArray(saved.payments) ? saved.payments : [];
    } catch (e) {
        db = { orders: [], payments: [] };
    }
}

function saveDb() {
    var tmp = DATA_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, DATA_FILE);
}

function findOrder(orderId) {
    for (var i = 0; i < db.orders.length; i++) {
        if (db.orders[i].orderId === orderId) {
            return db.orders[i];
        }
    }
    return null;
}

/* ---------------- helpers ---------------- */

function pad(n, width) {
    var text = '' + n;
    while (text.length < width) {
        text = '0' + text;
    }
    return text;
}

function makeOrderId() {
    var d = new Date();
    var stamp = '' + d.getFullYear() + pad(d.getMonth() + 1, 2) + pad(d.getDate(), 2);
    var count = 0;
    for (var i = 0; i < db.orders.length; i++) {
        if (db.orders[i].orderId.indexOf('OPL-' + stamp) === 0) {
            count++;
        }
    }
    return 'OPL-' + stamp + '-' + pad(count + 1, 3);
}

function getMenuItem(id) {
    for (var i = 0; i < MENU.length; i++) {
        if (MENU[i].id === id) {
            return MENU[i];
        }
    }
    return null;
}

function upiLink(amount, orderId) {
    return 'upi://pay?pa=' + encodeURIComponent(UPI_ID) +
        '&pn=' + encodeURIComponent(PAYEE_NAME) +
        '&am=' + encodeURIComponent(amount) +
        '&cu=INR&tn=' + encodeURIComponent(orderId);
}

function utrLooksValid(utr) {
    return /^[0-9]{12}$/.test(utr);
}

/* constant time compare so the token cannot be guessed one character at a time */
function sameSecret(a, b) {
    var bufA = Buffer.from(String(a));
    var bufB = Buffer.from(String(b));
    if (bufA.length !== bufB.length) {
        return false;
    }
    return crypto.timingSafeEqual(bufA, bufB);
}

function isAdmin(req, query) {
    var token = req.headers['x-admin-token'] || query.token || '';
    return token !== '' && sameSecret(token, ADMIN_TOKEN);
}

function sendJson(res, code, body) {
    var text = JSON.stringify(body);
    res.writeHead(code, {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(text),
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, x-admin-token, x-razorpay-signature',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Cache-Control': 'no-store'
    });
    res.end(text);
}

/* Collect the body. Keeps the raw bytes too - the webhook signature is
   calculated over the exact bytes sent, not over re-encoded JSON. */
function readBody(req, done) {
    var chunks = [];
    var size = 0;
    var tooBig = false;

    req.on('data', function (chunk) {
        size += chunk.length;
        if (size > 100000) {
            tooBig = true;
            req.destroy();
            return;
        }
        chunks.push(chunk);
    });
    req.on('end', function () {
        if (tooBig) {
            done(new Error('body too large'), null, null);
            return;
        }
        var raw = Buffer.concat(chunks);
        var parsed = {};
        if (raw.length > 0) {
            try {
                parsed = JSON.parse(raw.toString('utf8'));
            } catch (e) {
                done(new Error('bad json'), null, null);
                return;
            }
        }
        done(null, parsed, raw);
    });
    req.on('error', function () {
        done(new Error('read failed'), null, null);
    });
}

/* What the player's own phone is allowed to see about their order. */
function publicOrder(order) {
    return {
        orderId: order.orderId,
        playerName: order.playerName,
        team: order.team,
        mobile: order.mobile,
        items: order.items,
        summary: order.summary,
        amount: order.amount,
        upiId: order.upiId,
        utr: order.utr,
        status: order.status,
        reason: order.reason,
        createdAt: order.createdAt,
        paidAt: order.paidAt
    };
}

function markPaid(order, utr, how) {
    order.status = 'PAID';
    order.utr = utr || order.utr;
    order.paidBy = how;
    order.reason = '';
    order.paidAt = new Date().toISOString();
}

/* ---------------- api ---------------- */

/* POST /api/orders
   The browser sends only which items and how many. The amount is worked out
   here, so editing the price in devtools changes nothing. */
function createOrder(body, res) {
    var name = String(body.playerName || '').trim();
    var team = String(body.team || '').trim();
    var mobile = String(body.mobile || '').trim();
    var picks = Array.isArray(body.items) ? body.items : [];

    if (name === '' || name.length > 60) {
        sendJson(res, 400, { error: 'Player name is required.' });
        return;
    }
    if (!/^[0-9]{10}$/.test(mobile)) {
        sendJson(res, 400, { error: 'Mobile number must be 10 digits.' });
        return;
    }

    var lines = [];
    for (var i = 0; i < picks.length; i++) {
        var item = getMenuItem(String(picks[i].id));
        var qty = Math.floor(Number(picks[i].qty));
        if (!item || !(qty > 0)) {
            continue;
        }
        if (qty > 50) {
            sendJson(res, 400, { error: 'Quantity is too high for ' + item.name + '.' });
            return;
        }
        lines.push({
            id: item.id,
            name: item.name,
            price: item.price,
            qty: qty,
            lineTotal: item.price * qty
        });
    }

    if (lines.length === 0) {
        sendJson(res, 400, { error: 'Select at least one item.' });
        return;
    }

    var amount = 0;
    var parts = [];
    for (var j = 0; j < lines.length; j++) {
        amount += lines[j].lineTotal;
        parts.push(lines[j].name + ' x' + lines[j].qty);
    }

    var order = {
        orderId: makeOrderId(),
        /* the player's phone proves it owns this order with this token, so
           order ids staying short and readable does not leak other people's
           name and mobile number */
        accessToken: crypto.randomBytes(12).toString('hex'),
        playerName: name,
        team: team.slice(0, 60),
        mobile: mobile,
        items: lines,
        summary: parts.join(', '),
        amount: amount,
        upiId: UPI_ID,
        utr: '',
        status: 'PENDING',
        reason: '',
        paidBy: '',
        createdAt: new Date().toISOString(),
        paidAt: ''
    };

    db.orders.push(order);
    saveDb();

    sendJson(res, 200, {
        orderId: order.orderId,
        accessToken: order.accessToken,
        amount: order.amount,
        summary: order.summary,
        upiId: UPI_ID,
        upiLink: upiLink(order.amount, order.orderId)
    });
}

/* POST /api/orders/<id>/utr - player says "I paid, here is the reference" */
function submitUtr(orderId, body, res) {
    var order = findOrder(orderId);
    if (!order || !sameSecret(String(body.accessToken || ''), order.accessToken)) {
        sendJson(res, 404, { error: 'Order not found.' });
        return;
    }
    if (order.status === 'PAID') {
        sendJson(res, 200, { status: 'PAID' });
        return;
    }

    var utr = String(body.utr || '').trim();

    if (!utrLooksValid(utr)) {
        order.status = 'FAILED';
        order.reason = 'UTR must be exactly 12 digits.';
        saveDb();
        sendJson(res, 200, { status: 'FAILED', reason: order.reason });
        return;
    }

    /* the same reference cannot pay for two orders */
    for (var i = 0; i < db.orders.length; i++) {
        if (db.orders[i].utr === utr && db.orders[i].orderId !== orderId && db.orders[i].status === 'PAID') {
            order.status = 'FAILED';
            order.reason = 'This UTR is already used for another order.';
            saveDb();
            sendJson(res, 200, { status: 'FAILED', reason: order.reason });
            return;
        }
    }

    order.utr = utr;

    /* did the gateway already tell us about this exact payment? */
    var payment = null;
    for (var j = 0; j < db.payments.length; j++) {
        if (db.payments[j].utr === utr) {
            payment = db.payments[j];
            break;
        }
    }

    if (payment) {
        if (payment.amount !== order.amount) {
            order.status = 'FAILED';
            order.reason = 'That payment was ₹' + payment.amount + ' but this order is ₹' + order.amount + '.';
            saveDb();
            sendJson(res, 200, { status: 'FAILED', reason: order.reason });
            return;
        }
        markPaid(order, utr, 'utr-matched');
        saveDb();
        sendJson(res, 200, { status: 'PAID' });
        return;
    }

    if (AUTO_APPROVE) {
        markPaid(order, utr, 'auto-approve');
        saveDb();
        sendJson(res, 200, { status: 'PAID' });
        return;
    }

    /* No gateway record. We genuinely cannot tell if the money arrived, so we
       do not pretend - the counter checks their phone and approves. */
    order.status = 'REVIEW';
    order.reason = '';
    saveDb();
    sendJson(res, 200, { status: 'REVIEW' });
}

/* POST /api/webhook/razorpay - the gateway tells us money landed.
   This is the only fully automatic path. */
function handleWebhook(req, raw, body, res) {
    if (WEBHOOK_SECRET === '') {
        sendJson(res, 503, { error: 'Webhook is not configured.' });
        return;
    }

    var sent = String(req.headers['x-razorpay-signature'] || '');
    var expected = crypto.createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex');
    if (!sameSecret(sent, expected)) {
        console.log('[webhook] rejected - bad signature');
        sendJson(res, 401, { error: 'Bad signature.' });
        return;
    }

    var entity = body && body.payload && body.payload.payment && body.payload.payment.entity;
    if (!entity || body.event !== 'payment.captured') {
        sendJson(res, 200, { ok: true });
        return;
    }

    var acquirer = entity.acquirer_data || {};
    var utr = String(acquirer.rrn || acquirer.upi_transaction_id || '');
    var amount = Math.round(Number(entity.amount || 0) / 100);   /* paise -> rupees */
    var notes = entity.notes || {};
    var orderId = String(notes.orderId || '');

    db.payments.push({
        paymentId: String(entity.id || ''),
        utr: utr,
        amount: amount,
        orderId: orderId,
        at: new Date().toISOString()
    });

    var order = findOrder(orderId);
    if (order && order.status !== 'PAID') {
        if (order.amount === amount) {
            markPaid(order, utr, 'webhook');
            console.log('[webhook] ' + orderId + ' paid ₹' + amount);
        } else {
            order.status = 'REVIEW';
            order.reason = 'Paid ₹' + amount + ' but the order is ₹' + order.amount + '.';
        }
    }

    saveDb();
    sendJson(res, 200, { ok: true });
}

/* ---------------- static files ---------------- */

var TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.md': 'text/plain; charset=utf-8'
};

function serveFile(pathname, res) {
    var rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    var full = path.join(SITE_DIR, rel);

    /* never serve anything outside the site folder */
    if (full.indexOf(SITE_DIR + path.sep) !== 0) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
    }
    /* orders.json holds names and mobile numbers - not a public file */
    if (path.resolve(full) === path.resolve(DATA_FILE)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
    }

    fs.readFile(full, function (err, data) {
        if (err) {
            res.writeHead(404, { 'Content-Type': 'text/plain' });
            res.end('Not found');
            return;
        }
        res.writeHead(200, { 'Content-Type': TYPES[path.extname(full)] || 'application/octet-stream' });
        res.end(data);
    });
}

/* ---------------- routing ---------------- */

var server = http.createServer(function (req, res) {
    var parsed = new URL(req.url, 'http://localhost');
    var pathname = parsed.pathname;
    var query = {};
    parsed.searchParams.forEach(function (value, key) {
        query[key] = value;
    });

    if (req.method === 'OPTIONS') {
        sendJson(res, 204, {});
        return;
    }

    if (pathname.indexOf('/api/') !== 0) {
        if (req.method !== 'GET') {
            res.writeHead(405);
            res.end('Method not allowed');
            return;
        }
        serveFile(pathname, res);
        return;
    }

    /* --- GET routes --- */

    if (req.method === 'GET' && pathname === '/api/menu') {
        sendJson(res, 200, { menu: MENU, upiId: UPI_ID });
        return;
    }

    /* player checks their own order - this is what makes the page flip to
       "payment successful" on its own once the webhook or the admin says so */
    var statusMatch = pathname.match(/^\/api\/orders\/([A-Za-z0-9\-]+)$/);
    if (req.method === 'GET' && statusMatch) {
        var mine = findOrder(statusMatch[1]);
        if (!mine || !sameSecret(String(query.accessToken || ''), mine.accessToken)) {
            sendJson(res, 404, { error: 'Order not found.' });
            return;
        }
        sendJson(res, 200, publicOrder(mine));
        return;
    }

    if (req.method === 'GET' && pathname === '/api/orders') {
        if (!isAdmin(req, query)) {
            sendJson(res, 401, { error: 'Admin token is wrong.' });
            return;
        }
        var list = db.orders.map(publicOrder).reverse();
        sendJson(res, 200, { orders: list });
        return;
    }

    /* --- POST routes --- */

    if (req.method !== 'POST') {
        sendJson(res, 404, { error: 'Not found.' });
        return;
    }

    readBody(req, function (err, body, raw) {
        if (err) {
            sendJson(res, 400, { error: err.message });
            return;
        }

        if (pathname === '/api/orders') {
            createOrder(body, res);
            return;
        }

        if (pathname === '/api/webhook/razorpay') {
            handleWebhook(req, raw, body, res);
            return;
        }

        var utrMatch = pathname.match(/^\/api\/orders\/([A-Za-z0-9\-]+)\/utr$/);
        if (utrMatch) {
            submitUtr(utrMatch[1], body, res);
            return;
        }

        var actionMatch = pathname.match(/^\/api\/orders\/([A-Za-z0-9\-]+)\/(approve|reject)$/);
        if (actionMatch) {
            if (!isAdmin(req, query)) {
                sendJson(res, 401, { error: 'Admin token is wrong.' });
                return;
            }
            var order = findOrder(actionMatch[1]);
            if (!order) {
                sendJson(res, 404, { error: 'Order not found.' });
                return;
            }
            if (actionMatch[2] === 'approve') {
                markPaid(order, order.utr, 'admin');
            } else {
                order.status = 'FAILED';
                order.reason = String(body.reason || 'Rejected by admin.').slice(0, 120);
            }
            saveDb();
            sendJson(res, 200, publicOrder(order));
            return;
        }

        sendJson(res, 404, { error: 'Not found.' });
    });
});

loadDb();
server.listen(PORT, function () {
    console.log('OPL server running on http://localhost:' + PORT);
    console.log('  order page  : http://localhost:' + PORT + '/index.html');
    console.log('  admin panel : http://localhost:' + PORT + '/admin.html');
    console.log('  paying to   : ' + UPI_ID);
    console.log('  orders in   : ' + DATA_FILE);
    if (ADMIN_TOKEN === 'opl-admin') {
        console.log('  WARNING: default admin token. Start with OPL_ADMIN_TOKEN=yourSecret node server.js');
    }
    if (AUTO_APPROVE) {
        console.log('  WARNING: OPL_AUTO_APPROVE is on - any 12 digit UTR is accepted. Testing only.');
    }
    if (WEBHOOK_SECRET === '') {
        console.log('  Webhook off - orders wait for admin approval. See README to turn it on.');
    }
});

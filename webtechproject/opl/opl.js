/* OPL Tournament - refreshments ordering, shared logic */

/* ---------------------------------------------------------------
   CONFIG
   VERIFY_ENDPOINT: leave "" to use the built-in local auto-check
   (format + duplicate check only - good for demo / offline use).
   Set it to your backend URL to do a REAL bank/PSP UTR check, e.g.
   VERIFY_ENDPOINT = "https://your-server.com/api/verify-utr";
   The backend gets {orderId, utr, amount, upiId} and must reply
   {"status":"PAID"} or {"status":"FAILED","reason":"..."}.
   Never call a bank API straight from this page - the API key
   would be visible to everyone who opens the site.
----------------------------------------------------------------*/
var VERIFY_ENDPOINT = "";

var UPI_ID = "Sanjay.yadav78@kotak";
var PAYEE_NAME = "OPL Tournament";
var STORE_KEY = "opl_orders";

/* Menu - price in rupees */
var MENU = [
    { id: "tea", name: "Tea", price: 10 },
    { id: "coffee", name: "Coffee", price: 20 },
    { id: "sevpuri", name: "Sev Puri", price: 50 },
    { id: "bhelpuri", name: "Bhel Puri", price: 50 },
    { id: "panipuri", name: "Pani Puri", price: 30 },
    { id: "pavbhaji", name: "Pav Bhaji", price: 125 },
    { id: "extrapav", name: "Extra Pav (2 pav)", price: 25 },
    { id: "samosa", name: "Samosa", price: 20 }
];

function getMenuItem(id) {
    for (var i = 0; i < MENU.length; i++) {
        if (MENU[i].id === id) {
            return MENU[i];
        }
    }
    return null;
}

function rupees(n) {
    return "₹" + n;
}

/* ---------------- storage ---------------- */

function loadOrders() {
    try {
        var raw = localStorage.getItem(STORE_KEY);
        if (!raw) {
            return [];
        }
        var list = JSON.parse(raw);
        return Array.isArray(list) ? list : [];
    } catch (e) {
        return [];
    }
}

function saveOrders(orders) {
    localStorage.setItem(STORE_KEY, JSON.stringify(orders));
}

function saveOrder(order) {
    var orders = loadOrders();
    var replaced = false;
    for (var i = 0; i < orders.length; i++) {
        if (orders[i].orderId === order.orderId) {
            orders[i] = order;
            replaced = true;
            break;
        }
    }
    if (!replaced) {
        orders.push(order);
    }
    saveOrders(orders);
}

/* ---------------- order id ---------------- */

function makeOrderId() {
    var d = new Date();
    var stamp = d.getFullYear() +
        pad2(d.getMonth() + 1) +
        pad2(d.getDate());
    var orders = loadOrders();
    var todayCount = 0;
    for (var i = 0; i < orders.length; i++) {
        if (orders[i].orderId.indexOf("OPL-" + stamp) === 0) {
            todayCount++;
        }
    }
    var serial = todayCount + 1;
    var text = "" + serial;
    while (text.length < 3) {
        text = "0" + text;
    }
    return "OPL-" + stamp + "-" + text;
}

function pad2(n) {
    return n < 10 ? "0" + n : "" + n;
}

/* ---------------- money ---------------- */

/* lines: [{id, qty}] -> [{id, name, price, qty, lineTotal}] */
function buildLines(picks) {
    var lines = [];
    for (var i = 0; i < picks.length; i++) {
        var item = getMenuItem(picks[i].id);
        if (item && picks[i].qty > 0) {
            lines.push({
                id: item.id,
                name: item.name,
                price: item.price,
                qty: picks[i].qty,
                lineTotal: item.price * picks[i].qty
            });
        }
    }
    return lines;
}

function totalOf(lines) {
    var sum = 0;
    for (var i = 0; i < lines.length; i++) {
        sum += lines[i].lineTotal;
    }
    return sum;
}

/* "Tea x1, Coffee x1" */
function summaryText(lines) {
    var parts = [];
    for (var i = 0; i < lines.length; i++) {
        parts.push(lines[i].name + " x" + lines[i].qty);
    }
    return parts.join(", ");
}

/* "10 + 20 = 30" */
function sumText(lines) {
    var parts = [];
    for (var i = 0; i < lines.length; i++) {
        for (var q = 0; q < lines[i].qty; q++) {
            parts.push("" + lines[i].price);
        }
    }
    return parts.join(" + ") + " = " + totalOf(lines);
}

/* ---------------- upi ---------------- */

function upiLink(amount, orderId) {
    return "upi://pay" +
        "?pa=" + encodeURIComponent(UPI_ID) +
        "&pn=" + encodeURIComponent(PAYEE_NAME) +
        "&am=" + encodeURIComponent(amount) +
        "&cu=INR" +
        "&tn=" + encodeURIComponent(orderId);
}

/* ---------------- utr check ---------------- */

/* A UTR / UPI reference number is 12 digits. */
function utrLooksValid(utr) {
    return /^[0-9]{12}$/.test(utr);
}

function utrAlreadyUsed(utr, orderId) {
    var orders = loadOrders();
    for (var i = 0; i < orders.length; i++) {
        if (orders[i].utr === utr && orders[i].orderId !== orderId && orders[i].status === "PAID") {
            return true;
        }
    }
    return false;
}

/* Calls done(result) with {status:"PAID"} or {status:"FAILED", reason:"..."} */
function verifyUtr(order, done) {
    var utr = order.utr;

    if (!utrLooksValid(utr)) {
        done({ status: "FAILED", reason: "UTR must be exactly 12 digits. Check your payment app and enter it again." });
        return;
    }
    if (utrAlreadyUsed(utr, order.orderId)) {
        done({ status: "FAILED", reason: "This UTR is already used for another order." });
        return;
    }

    if (!VERIFY_ENDPOINT) {
        /* No backend configured - local auto-check.
           Format and duplicate are already verified above, so accept.
           A short delay keeps the "checking..." message readable. */
        setTimeout(function () {
            done({ status: "PAID" });
        }, 1200);
        return;
    }

    var req = new XMLHttpRequest();
    req.open("POST", VERIFY_ENDPOINT, true);
    req.setRequestHeader("Content-Type", "application/json");
    req.onreadystatechange = function () {
        if (req.readyState !== 4) {
            return;
        }
        if (req.status < 200 || req.status >= 300) {
            done({ status: "FAILED", reason: "Could not reach the payment server. Try again." });
            return;
        }
        try {
            var reply = JSON.parse(req.responseText);
            if (reply.status === "PAID") {
                done({ status: "PAID" });
            } else {
                done({ status: "FAILED", reason: reply.reason || "Payment not found for this UTR." });
            }
        } catch (e) {
            done({ status: "FAILED", reason: "Bad reply from the payment server." });
        }
    };
    req.send(JSON.stringify({
        orderId: order.orderId,
        utr: utr,
        amount: order.amount,
        upiId: UPI_ID
    }));
}

/* OPL Tournament - refreshments ordering, shared logic */

/* ---------------------------------------------------------------
   CONFIG

   API_BASE = ""  -> offline mode. Orders are kept in this browser only
                     (localStorage) and the UTR is checked for format and
                     duplicates. No bank check. Fine for practice.

   API_BASE set  -> server mode. Orders go to server/server.js, which works
                     out the amount, stores the orders, and decides when an
                     order is really PAID (gateway webhook, or admin approve).
                     If you open the pages from that same server, leave it as
                     "" and set USE_SAME_ORIGIN = true instead.
----------------------------------------------------------------*/
var API_BASE = "";
var USE_SAME_ORIGIN = true;

var UPI_ID = "Sanjay.yadav78@kotak";
var PAYEE_NAME = "OPL Tournament";
var STORE_KEY = "opl_orders";

/* Menu - price in rupees.
   In server mode these are replaced by the server's own list, because the
   server is the one that charges. Keep server/server.js MENU in step. */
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

/* Set by initOpl() after it actually reaches the server. It is not enough to
   check the address - the pages may be on plain static hosting (GitHub Pages)
   where there is no /api at all, and then we must fall back to offline mode
   instead of firing requests that 404. */
var serverAvailable = false;

function serverMode() {
    return serverAvailable;
}

function apiUrl(pathPart) {
    return (API_BASE === "" ? "" : API_BASE.replace(/\/$/, "")) + pathPart;
}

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

/* ---------------- talking to the server ---------------- */

/* done(errorText, data) */
function api(method, pathPart, body, done, adminToken) {
    var req = new XMLHttpRequest();
    req.open(method, apiUrl(pathPart), true);
    req.setRequestHeader("Content-Type", "application/json");
    if (adminToken) {
        req.setRequestHeader("x-admin-token", adminToken);
    }
    req.onreadystatechange = function () {
        if (req.readyState !== 4) {
            return;
        }
        var data = null;
        try {
            data = JSON.parse(req.responseText);
        } catch (e) {
            data = null;
        }
        if (req.status === 0) {
            done("Cannot reach the server. Is it running?", null);
            return;
        }
        if (req.status < 200 || req.status >= 300) {
            done((data && data.error) || ("Server error " + req.status), null);
            return;
        }
        done(null, data);
    };
    req.send(body ? JSON.stringify(body) : null);
}

/* Call this once when a page loads, before drawing anything.
   It finds out whether a server is really there and, if it is, takes the
   prices from it - so the page can never show a price the server would not
   charge. Falls back to offline mode when there is no server. */
function initOpl(done) {
    var couldHaveServer = API_BASE !== "" ||
        (USE_SAME_ORIGIN && location.protocol.indexOf("http") === 0);

    if (!couldHaveServer) {
        serverAvailable = false;
        done();
        return;
    }

    api("GET", "/api/menu", null, function (err, data) {
        if (err || !data || !data.menu || !data.menu.length) {
            serverAvailable = false;
            done();
            return;
        }
        serverAvailable = true;
        MENU = data.menu;
        if (data.upiId) {
            UPI_ID = data.upiId;
        }
        done();
    });
}

/* ---------------- storage (offline mode) ---------------- */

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

/* ---------------- order id (offline mode) ---------------- */

function pad2(n) {
    return n < 10 ? "0" + n : "" + n;
}

function makeOrderId() {
    var d = new Date();
    var stamp = d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate());
    var orders = loadOrders();
    var todayCount = 0;
    for (var i = 0; i < orders.length; i++) {
        if (orders[i].orderId.indexOf("OPL-" + stamp) === 0) {
            todayCount++;
        }
    }
    var text = "" + (todayCount + 1);
    while (text.length < 3) {
        text = "0" + text;
    }
    return "OPL-" + stamp + "-" + text;
}

/* ---------------- money ---------------- */

/* picks: [{id, qty}] -> [{id, name, price, qty, lineTotal}] */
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

/* ---------------- placing an order ---------------- */

/* done(errorText, order). In server mode the server sets the order id and
   the amount; the browser only says which items were picked. */
function placeOrder(details, lines, done) {
    if (serverMode()) {
        var picks = [];
        for (var i = 0; i < lines.length; i++) {
            picks.push({ id: lines[i].id, qty: lines[i].qty });
        }
        api("POST", "/api/orders", {
            playerName: details.playerName,
            team: details.team,
            mobile: details.mobile,
            items: picks
        }, function (err, data) {
            if (err) {
                done(err, null);
                return;
            }
            done(null, {
                orderId: data.orderId,
                accessToken: data.accessToken,
                playerName: details.playerName,
                team: details.team,
                mobile: details.mobile,
                items: lines,
                summary: data.summary,
                amount: data.amount,
                upiId: data.upiId,
                upiLink: data.upiLink,
                utr: "",
                status: "PENDING",
                createdAt: new Date().toISOString(),
                paidAt: ""
            });
        });
        return;
    }

    var order = {
        orderId: makeOrderId(),
        accessToken: "",
        playerName: details.playerName,
        team: details.team,
        mobile: details.mobile,
        items: lines,
        summary: summaryText(lines),
        amount: totalOf(lines),
        upiId: UPI_ID,
        upiLink: upiLink(totalOf(lines), ""),
        utr: "",
        status: "PENDING",
        createdAt: new Date().toISOString(),
        paidAt: ""
    };
    order.upiLink = upiLink(order.amount, order.orderId);
    saveOrder(order);
    done(null, order);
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

/* done(result) where result is
   {status:"PAID"} | {status:"REVIEW"} | {status:"FAILED", reason:"..."} */
function verifyUtr(order, done) {
    var utr = order.utr;

    if (serverMode()) {
        api("POST", "/api/orders/" + order.orderId + "/utr", {
            utr: utr,
            accessToken: order.accessToken
        }, function (err, data) {
            if (err) {
                done({ status: "FAILED", reason: err });
                return;
            }
            done(data);
        });
        return;
    }

    /* Offline mode: format and duplicate only. This cannot tell you the money
       actually arrived - see README. */
    if (!utrLooksValid(utr)) {
        done({ status: "FAILED", reason: "UTR must be exactly 12 digits. Check your payment app and enter it again." });
        return;
    }
    if (utrAlreadyUsed(utr, order.orderId)) {
        done({ status: "FAILED", reason: "This UTR is already used for another order." });
        return;
    }
    setTimeout(function () {
        done({ status: "PAID" });
    }, 1200);
}

/* Ask the server what happened to this order. Used to flip the page to
   "payment successful" on its own when the webhook or the admin confirms.
   done(errorText, order) */
function checkOrderStatus(order, done) {
    if (!serverMode()) {
        done(null, order);
        return;
    }
    api("GET", "/api/orders/" + order.orderId + "?accessToken=" +
        encodeURIComponent(order.accessToken), null, done);
}

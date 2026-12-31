// The demo: the real app, but talking to a pretend PlayFab that lives in this file.
// index.html loads this before anything else, and only when the demo was asked for. It gives the page its own empty
// storage (gone after a refresh) and stops every call to other sites, so the demo can't see or change anything real:
// no saved titles, no secret keys, no Discord webhook, no synced devices and no real players.
(function () {
  "use strict";
  var T = "DEMO", NOW = Date.now(), MIN = 60000, HOUR = 3600000, DAY = 86400000;
  function iso(ago) { return new Date(NOW - ago).toISOString(); }

  // ---- Its own storage
  var tools = {
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(this, String(k)) ? this[String(k)] : null; },
    setItem: function (k, v) { this[String(k)] = String(v); },
    removeItem: function (k) { delete this[String(k)]; },
    clear: function () { var me = this; Object.keys(me).forEach(function (k) { delete me[k]; }); },
    key: function (i) { var k = Object.keys(this)[i]; return k === undefined ? null : k; }
  };
  Object.defineProperty(tools, "length", { get: function () { return Object.keys(this).length; } });
  var store = new Proxy(Object.create(tools), { set: function (o, k, v) { Object.defineProperty(o, k, { value: String(v), writable: true, enumerable: true, configurable: true }); return true; } });
  Object.defineProperty(window, "localStorage", { value: store, configurable: true });
  if (window.localStorage !== store) return; // without its own storage the demo doesn't start (index.html checks for this)
  var openDb = IDBFactory.prototype.open, dropDb = IDBFactory.prototype.deleteDatabase;
  IDBFactory.prototype.open = function (name, v) { return v === undefined ? openDb.call(this, "demo_" + name) : openDb.call(this, "demo_" + name, v); };
  IDBFactory.prototype.deleteDatabase = function (name) { return dropDb.call(this, "demo_" + name); };
  if (window.BroadcastChannel) { var Real = window.BroadcastChannel; window.BroadcastChannel = function (name) { return new Real("demo_" + name); }; }
  if (navigator.locks) { var ask = navigator.locks.request.bind(navigator.locks); navigator.locks.request = function (name) { var a = [].slice.call(arguments); a[0] = "demo_" + name; return ask.apply(null, a); }; }

  // ---- Made-up players
  var NAMES = ["KangaDash", "TurboWaffle", "MossyFrog", "PixelPenguin", "JumpyBean", "CometKid", "SirBananas", "QuietFox", "LavaLlama", "BlueMango", "ZippyOtter", "NoodleCat", "WobblyGoose", "StarryMoth", "RocketTurtle", "MintyYak", "GlitchPanda", "SnackWizard"];
  var ITEMS = [["hat_crown", "Gold crown", "hat", 500], ["hat_party", "Party hat", "hat", 100], ["hat_wizard", "Wizard hat", "hat", 250], ["badge_mod", "Mod badge", "badge", 0], ["badge_early", "Early player badge", "badge", 0], ["skin_lava", "Lava skin", "skin", 400], ["skin_ice", "Ice skin", "skin", 400], ["stick_plain", "Wooden stick", "stick", 50], ["stick_glow", "Glow stick", "stick", 150], ["potion_jump", "Jump potion", "potion", 25]];
  var FROM = ["Oculus", "CustomId", "Steam", "PlayFab"], nextId = 1000;
  function pidOf(i) { return ("8A3F21C9D0B4E" + (0x101 + i * 37).toString(16).toUpperCase()).slice(0, 16); }
  function newId(p) { nextId++; return p + nextId.toString(16).toUpperCase() + "D3"; }
  function make(item, uses) { return { ItemId: item[0], ItemInstanceId: newId("4F2B"), ItemClass: item[2], DisplayName: item[1], CatalogVersion: "main", PurchaseDate: iso((nextId % 40) * DAY + 3 * HOUR), UnitCurrency: "CO", UnitPrice: item[3], ...(uses && { RemainingUses: uses }) }; }
  var players = NAMES.map(function (name, i) {
    var made = i === 9 ? 5 * HOUR : i === 15 ? 2 * DAY : (30 + i * 23) * DAY, seen = i % 3 === 0 ? (i + 1) * 9 * MIN : i % 3 === 1 ? (i + 2) * HOUR : (i + 1) * DAY / 2;
    return {
      pid: pidOf(i), gone: false, bans: [], money: { CO: 120 + i * 85, GM: i % 4 * 5 }, day: Math.min(seen, made) < DAY, fresh: made < DAY,
      info: { PlayFabId: pidOf(i), Created: iso(made), ...(i % 4 === 3 && { Username: name.toLowerCase() }), TitleInfo: { DisplayName: name, Origination: FROM[i % 4], Created: iso(made), LastLogin: iso(Math.min(seen, made)), FirstLogin: iso(made), isBanned: false }, PrivateInfo: i % 4 === 3 ? { Email: name.toLowerCase() + "@example.com" } : {}, CustomIdInfo: { CustomId: "demo-" + (i + 1) } },
      items: ITEMS.filter(function (x, n) { return (n * 3 + i) % 5 < 2; }).map(function (x) { return make(x, x[2] === "potion" ? 3 : 0); })
    };
  });
  function ban(i, reason, ago, hours, over) { players[i].bans.push({ BanId: newId("BA"), PlayFabId: players[i].pid, Active: !over, Created: iso(ago), Reason: reason, ...(hours && { Expires: new Date(NOW - ago + hours * HOUR).toISOString() }) }); }
  ban(0, "Speed hacking", 2 * DAY, 168); ban(2, "Flying", 5 * DAY, 0); ban(5, "Being mean in voice chat", 9 * HOUR, 72); ban(8, "Fake admin", 40 * DAY, 24, true); ban(12, "Spamming", 60 * DAY, 48, true);
  function who(b) {
    var q = b.PlayFabId ? function (p) { return p.pid === String(b.PlayFabId).toUpperCase(); } : b.Email ? function (p) { return p.info.PrivateInfo.Email === String(b.Email).toLowerCase(); } : b.Username ? function (p) { return p.info.Username === String(b.Username).toLowerCase(); } : function (p) { return p.info.TitleInfo.DisplayName.toLowerCase() === String(b.TitleDisplayName || "").toLowerCase(); };
    var hit = players.find(function (p) { return !p.gone && q(p); }); if (!hit) throw ["Player not found. The demo only has made-up players, like TurboWaffle or KangaDash.", 1001, "AccountNotFound"]; return hit;
  }
  function live(b) { return b.Active && (!b.Expires || new Date(b.Expires) > Date.now()); }
  function drop(pid, id) { var p = who({ PlayFabId: pid }), at = p.items.findIndex(function (x) { return x.ItemInstanceId === id; }); if (at < 0) throw ["Item not found", 1047, "ItemNotFound"]; p.items.splice(at, 1); }
  var GROUPS = [["all", "All Players", function () { return true; }], ["day", "PlayFab Manager: played in the last 24 hours", function (p) { return p.day; }], ["new", "PlayFab Manager: new in the last 24 hours", function (p) { return p.fresh; }]];
  var LIST = "https://demo.invalid/players-";
  function group(id) { var g = GROUPS.find(function (x) { return x[0] === id; }) || GROUPS[0]; return players.filter(function (p) { return !p.gone && g[2](p); }); }

  // ---- The pretend PlayFab
  var calls = {
    "/Admin/GetPolicy": function () { return { PolicyName: "ApiPolicy", Statements: [] }; },
    "/Authentication/GetEntityToken": function () { return { EntityToken: "demo", TokenExpiration: new Date(Date.now() + DAY).toISOString() }; },
    "/Admin/GetUserAccountInfo": function (b) { return { UserInfo: JSON.parse(JSON.stringify(who(b).info)) }; },
    "/Admin/GetUserBans": function (b) { return { BanData: who(b).bans.map(function (x) { return { ...x, Active: live(x) }; }).reverse() }; },
    "/Admin/BanUsers": function (b) { return { BanData: b.Bans.map(function (x) { var p = who(x), n = { BanId: newId("BA"), PlayFabId: p.pid, Active: true, Created: new Date().toISOString(), Reason: x.Reason || "", ...(x.DurationInHours && { Expires: new Date(Date.now() + x.DurationInHours * HOUR).toISOString() }) }; p.bans.push(n); return n; }) }; },
    "/Admin/UpdateBans": function (b) { var out = []; b.Bans.forEach(function (x) { players.forEach(function (p) { p.bans.forEach(function (y) { if (y.BanId !== x.BanId) return; if (x.Expires) y.Expires = x.Expires; if (x.Reason) y.Reason = x.Reason; if (x.Active === false) y.Active = false; out.push(y); }); }); }); return { BanData: out }; },
    "/Admin/RevokeBans": function (b) { var out = []; players.forEach(function (p) { p.bans.forEach(function (y) { if (b.BanIds.includes(y.BanId)) { y.Active = false; out.push(y); } }); }); return { BanData: out }; },
    "/Admin/RevokeAllBansForUser": function (b) { var p = who(b); p.bans.forEach(function (y) { y.Active = false; }); return { BanData: p.bans }; },
    "/Admin/GetCatalogItems": function () { return { Catalog: ITEMS.map(function (x) { return { ItemId: x[0], DisplayName: x[1], ItemClass: x[2], CatalogVersion: "main", VirtualCurrencyPrices: { CO: x[3] }, Consumable: {} }; }) }; },
    "/Server/GetUserInventory": function (b) { var p = who(b); return { PlayFabId: p.pid, Inventory: p.items.slice(), VirtualCurrency: { ...p.money } }; },
    "/Server/GrantItemsToUser": function (b) { var p = who(b); return { ItemGrantResults: b.ItemIds.map(function (id) { var x = ITEMS.find(function (y) { return y[0] === id; }); if (!x) return { PlayFabId: p.pid, ItemId: id, Result: false }; var n = make(x, x[2] === "potion" ? 1 : 0); n.PurchaseDate = new Date().toISOString(); p.items.push(n); return { PlayFabId: p.pid, Result: true, ...n }; }) }; },
    "/Server/ModifyItemUses": function (b) { var x = who(b).items.find(function (y) { return y.ItemInstanceId === b.ItemInstanceId; }); if (x) x.RemainingUses = (x.RemainingUses || 0) + b.UsesToAdd; return { ItemInstanceId: b.ItemInstanceId, RemainingUses: x ? x.RemainingUses : 0 }; },
    "/Server/AddUserVirtualCurrency": function (b) { var p = who(b); p.money[b.VirtualCurrency] = (p.money[b.VirtualCurrency] || 0) + b.Amount; return { PlayFabId: p.pid, VirtualCurrency: b.VirtualCurrency, BalanceChange: b.Amount, Balance: p.money[b.VirtualCurrency] }; },
    "/Admin/RevokeInventoryItem": function (b) { drop(b.PlayFabId, b.ItemInstanceId); return {}; },
    "/Admin/RevokeInventoryItems": function (b) { b.Items.forEach(function (x) { drop(x.PlayFabId, x.ItemInstanceId); }); return { Errors: [] }; },
    "/Admin/UpdateUserTitleDisplayName": function (b) { who(b).info.TitleInfo.DisplayName = b.DisplayName; return { DisplayName: b.DisplayName }; },
    "/Inventory/GetTransactionHistory": function (b) { var p = players.find(function (x) { return x.pid === b.Entity.Id; }) || players[0]; return { Transactions: p.items.slice(0, 6).map(function (x) { return { TransactionId: "demo-" + x.ItemInstanceId.toLowerCase(), OperationType: "Purchase", Timestamp: x.PurchaseDate, Operations: [{ ItemId: x.ItemId, ItemFriendlyId: x.DisplayName }] }; }) }; },
    "/Admin/DeleteMasterPlayerAccount": function (b) { var p = who(b); p.wipe = setTimeout(function () { p.gone = true; }, 20000); return { JobReceiptId: "demo-" + p.pid.toLowerCase(), TitleIds: [T] }; },
    "/Admin/AbortPlayerDeletion": function (b) { clearTimeout(who(b).wipe); return {}; },
    "/Admin/GetAllSegments": function () { return { Segments: GROUPS.map(function (g) { return { Id: g[0], Name: g[1] }; }) }; },
    "/Admin/CreateSegment": function () { return { SegmentId: "all" }; },
    "/Admin/GetSegmentPlayerCount": function (b) { return { ProfilesInSegment: group(b.SegmentId).length }; },
    "/Admin/ExportPlayersInSegment": function (b) { return { ExportId: b.SegmentId, SegmentId: b.SegmentId }; },
    "/Admin/GetSegmentExport": function (b) { return { State: "Completed", IndexUrl: LIST + b.ExportId }; }
  };
  function answer(status, body) { return new Response(typeof body === "string" ? body : JSON.stringify(body), { status: status, headers: { "Content-Type": "application/json" } }); }
  var realFetch = window.fetch.bind(window);
  window.fetch = function (input, options) {
    var url; try { url = new URL(typeof input === "string" ? input : input.url || String(input), location.href); } catch (e) { return Promise.reject(new TypeError("Failed to fetch")); }
    if (url.origin === location.origin || url.protocol === "blob:" || url.protocol === "data:") return realFetch(input, options); // the site's own files and pictures
    return new Promise(function (ok, no) {
      setTimeout(function () {
        if (url.href.indexOf(LIST) === 0) return ok(answer(200, "PlayerId\tDisplayName\n" + group(url.href.slice(LIST.length)).map(function (p) { return p.pid + "\t" + p.info.TitleInfo.DisplayName; }).join("\n")));
        if (!/\.playfabapi\.com$/.test(url.hostname)) return no(new TypeError("The demo doesn't use the internet"));
        var call = calls[url.pathname], body = {}; try { body = JSON.parse(options && options.body || "{}"); } catch (e) {}
        if (!call) return ok(answer(400, { code: 400, status: "BadRequest", error: "NotInDemo", errorMessage: "The demo can't do that one." }));
        try { ok(answer(200, { code: 200, status: "OK", data: call(body) })); }
        catch (e) { ok(answer(400, Array.isArray(e) ? { code: 400, status: "BadRequest", error: e[2], errorCode: e[1], errorMessage: e[0] } : { code: 400, status: "BadRequest", error: "Demo", errorMessage: "The demo got stuck on that one." })); }
      }, 90 + Math.random() * 160);
    });
  };
  if (navigator.sendBeacon) navigator.sendBeacon = function () { return true; };
  // The free relays that carry appeals and reports are pretend too: they only remember what this page sent.
  var kept = [];
  window.WebSocket = function () {
    var me = this; me.readyState = 0;
    function say(d) { setTimeout(function () { if (me.readyState === 1 && me.onmessage) me.onmessage({ data: JSON.stringify(d) }); }, 20); }
    me.send = function (text) {
      var d; try { d = JSON.parse(text); } catch (e) { return; }
      if (d[0] === "EVENT" && d[1]) { if (!kept.some(function (x) { return x.id === d[1].id; })) kept.push(d[1]); say(["OK", d[1].id, true, ""]); }
      if (d[0] === "REQ") { var want = d[2] && d[2]["#p"] || []; kept.forEach(function (x) { if (x.tags.some(function (t) { return t[0] === "p" && want.includes(t[1]); })) say(["EVENT", d[1], x]); }); say(["EOSE", d[1]]); }
    };
    me.close = function () { if (me.readyState > 1) return; me.readyState = 3; setTimeout(function () { if (me.onclose) me.onclose({ code: 1000 }); }, 0); };
    me.addEventListener = function (type, f) { me["on" + type] = f; }; me.removeEventListener = function (type) { me["on" + type] = null; };
    setTimeout(function () { if (me.readyState === 0) { me.readyState = 1; if (me.onopen) me.onopen({}); } }, 10);
  };
  window.WebSocket.CONNECTING = 0; window.WebSocket.OPEN = 1; window.WebSocket.CLOSING = 2; window.WebSocket.CLOSED = 3;

  // ---- What the mods already did before you got here
  function put(k, v) { store.setItem(k, typeof v === "string" ? v : JSON.stringify(v)); }
  function P(i) { return players[i].pid; }
  var log = [], did = [["Ban", 0, "Speed hacking (168h)"], ["Strike", 4, "Spamming chat"], ["Grant", 1, "hat_party"], ["Unban", 12, "Appeal accepted"], ["Ban", 2, "Flying (permanent)"], ["Strike", 8, "Fake admin"], ["Name reset", 13, "Bad name"], ["Ban", 5, "Being mean in voice chat (72h)"], ["Add currency", 6, "250 CO"], ["Unban", 8, "Second chance"]], mods = ["Demo mod", "BrightOwl", "NovaBadger", "Demo mod", "BrightOwl"];
  for (var n = 0; n < 44; n++) { var a = did[(n * 7) % did.length]; log.push({ t: NOW - (44 - n) * 7.3 * HOUR, type: a[0], pid: P(a[1]), name: NAMES[a[1]], detail: a[2], by: mods[(n * 3) % 5] }); }
  put("pfm_history_v1:" + T, log); put("pfm_admin_name_v1", "Demo mod"); put("pfm_news_v1", "999999");
  put("pfm_strikes_v1:" + T, (function () { var s = {}; s[P(4)] = [{ t: NOW - 3 * DAY, reason: "Spamming chat", by: "BrightOwl" }]; s[P(8)] = [{ t: NOW - 41 * DAY, reason: "Fake admin", by: "NovaBadger" }, { t: NOW - 2 * DAY, reason: "Being rude", by: "Demo mod" }]; return s; })());
  put("pfm_notes_v1", (function () { var s = {}; s[T] = {}; s[T][P(8)] = "Says his friend was playing. Keep an eye on him."; return s; })());
  put("pfm_tags_v1:" + T, (function () { var s = {}; s[P(1)] = { name: NAMES[1], tags: ["YouTuber"] }; s[P(6)] = { name: NAMES[6], tags: ["Tester"] }; s[P(11)] = { name: NAMES[11], tags: ["Tester"] }; return s; })());
  put("pfm_folders_v1:" + T, (function () { var s = { f: { a1b2c3d4: { n: "Testers", t: NOW - 9 * DAY }, a1b2c3d5: { n: "Suspects", t: NOW - 8 * DAY } }, p: {} }; s.p[P(1)] = { n: NAMES[1], in: ["fav"] }; s.p[P(3)] = { n: NAMES[3], in: ["fav"] }; s.p[P(6)] = { n: NAMES[6], in: ["fav", "a1b2c3d4"] }; s.p[P(11)] = { n: NAMES[11], in: ["a1b2c3d4"] }; s.p[P(8)] = { n: NAMES[8], in: ["a1b2c3d5"] }; return s; })());
  put("pfm_recent_v1", (function () { var s = {}; s[T] = [1, 0, 8, 9, 3].map(function (i) { return { pid: P(i), name: NAMES[i] }; }); return s; })());
  function appeal(i, k, ago, message, more) { return { id: "00000000000000a" + k, tag: "", pid: P(i), player: NAMES[i], contact: "", message: message, created: NOW - ago, status: "open", ...more }; }
  var PIC = "demo-picture-000000001";
  put("pfm_appeals_v1:" + T, [
    appeal(12, 1, 9 * DAY, "Sorry for spamming, I didn't know it was a rule.", { status: "accepted", decided: NOW - 8 * DAY, reply: "Thanks for saying sorry." }),
    appeal(0, 2, 7 * HOUR, "My little brother was on my account. I changed my password, sorry!", { pics: [[PIC, 1]] }),
    appeal(2, 3, 5 * HOUR, "I think I got banned by mistake, I was just using a jump pad."), appeal(5, 4, 2 * HOUR, "I was having a bad day and I shouldn't have said that. Can I please come back?")
  ]);
  function report(k, i, kind, ago, text, by, me, more) { return { id: "00000000000000b" + k, pid: i === null ? "" : P(i), name: i === null ? "SneakyRat" : NAMES[i], kind: kind, text: text, byPid: "", by: by, contact: "", t: NOW - ago, me: me, status: "open", ...more }; }
  var GOOD = "0123456789abcdef0123456789abcdef", SOME = "fedcba9876543210fedcba9876543210";
  put("pfm_reports_v1:" + T, [report(1, 8, 0, 3 * HOUR, "He was flying over the forest and speed hacking.", "StarryMoth", GOOD, { pics: [[PIC, 1]] }), report(2, 4, 2, 90 * MIN, "Kept yelling at everyone in the lobby.", "MintyYak", SOME), report(3, null, 3, 40 * MIN, "Said he would trade me a crown and then left.", "SnackWizard", SOME)]);
  put("pfm_reporters_v1:" + T, (function () { var s = {}; s[GOOD] = { n: "StarryMoth", r: 6, w: 0, t: NOW - DAY }; return s; })());
  try { // the picture players "sent": a small drawing, saved where the app looks for ones it already has
    var c = document.createElement("canvas"), g = c.getContext("2d"); c.width = 640; c.height = 360;
    var sky = g.createLinearGradient(0, 0, 0, 360); sky.addColorStop(0, "#23104f"); sky.addColorStop(1, "#6b3fc0"); g.fillStyle = sky; g.fillRect(0, 0, 640, 360);
    g.fillStyle = "#ffecbe"; g.beginPath(); g.arc(520, 70, 30, 0, 7); g.fill();
    [["#2c1c58", 0, 290, 150, 190, 300, 290], ["#342066", 210, 290, 400, 160, 600, 290]].forEach(function (m) { g.fillStyle = m[0]; g.beginPath(); g.moveTo(m[1], m[2]); g.lineTo(m[3], m[4]); g.lineTo(m[5], m[6]); g.fill(); });
    g.fillStyle = "#245c48"; g.fillRect(0, 280, 640, 80); [60, 180, 450, 580].forEach(function (x) { g.fillStyle = "#5c3c30"; g.fillRect(x - 6, 225, 12, 65); g.fillStyle = "#348c60"; g.beginPath(); g.arc(x, 210, 36, 0, 7); g.fill(); });
    g.fillStyle = "#ff963c"; g.beginPath(); g.arc(320, 110, 32, 0, 7); g.arc(320, 64, 20, 0, 7); g.fill(); g.fillStyle = "#140a28"; g.beginPath(); g.arc(313, 60, 4, 0, 7); g.arc(328, 60, 4, 0, 7); g.fill();
    c.toBlob(function (blob) {
      var r = indexedDB.open("pfm_sent", 1); r.onupgradeneeded = function () { r.result.createObjectStore("pics", { keyPath: "id" }); };
      r.onsuccess = function () { r.result.transaction("pics", "readwrite").objectStore("pics").put({ id: PIC, blob: blob, t: Date.now() }); };
    });
  } catch (e) {}
  window.PFM_DEMO = { title: T, players: NAMES };
})();

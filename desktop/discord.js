// Shows what you're doing on your Discord profile. Talks to the Discord app on this PC through its own local pipe, so
// there's no login, password or token. The site decides the text, and it never includes player names or IDs.
const net = require("net"), path = require("path");
module.exports = function (changed) {
  let sock = null, ready = false, want = null, shown = "", last = 0, timer = null, retry = null, state = "off", buf = Buffer.alloc(0), tryAt = 0, joinedAs = "", plain = false;
  const say = s => { if (s !== state) { state = s; changed(s); } };
  const pipe = n => process.platform === "win32" ? "\\\\?\\pipe\\discord-ipc-" + n : path.join(process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || "/tmp", "discord-ipc-" + n);
  function frame(op, data) { const b = Buffer.from(JSON.stringify(data)), h = Buffer.alloc(8); h.writeInt32LE(op, 0); h.writeInt32LE(b.length, 4); if (sock) sock.write(Buffer.concat([h, b])); }
  function drop(s) { if (sock) { const x = sock; sock = null; x.destroy(); } ready = false; shown = ""; buf = Buffer.alloc(0); say(s); }
  function again() { clearTimeout(retry); if (want) retry = setTimeout(() => dial(0), 15000); }
  function dial(n) {
    clearTimeout(retry); if (!want || sock) return;
    if (n > 9) { say("waiting"); return again(); } // Discord isn't open
    const s = net.createConnection(pipe(n)); let up = false;
    s.once("connect", () => { if (!want) return s.destroy(); up = true; sock = s; joinedAs = want.id; buf = Buffer.alloc(0); frame(0, { v: 1, client_id: want.id }); });
    s.on("data", d => { if (sock === s) read(d); });
    s.on("error", () => {}); s.on("close", () => { if (!up) return dial(n + 1); if (sock === s) { drop(want ? state === "refused" ? "refused" : "waiting" : "off"); again(); } });
  }
  function read(d) {
    buf = Buffer.concat([buf, d]);
    while (buf.length >= 8) {
      const op = buf.readInt32LE(0), len = buf.readInt32LE(4); if (len < 0 || len > 1e6) return drop("waiting"); if (buf.length < 8 + len) return;
      let m = {}; try { m = JSON.parse(buf.subarray(8, 8 + len).toString()); } catch {} buf = buf.subarray(8 + len);
      if (op === 3) frame(4, m);
      if (op === 2) say("refused"); // it closes right after
      if (op === 1 && m.evt === "READY") { ready = true; say("on"); push(); }
      if (op === 1 && m.evt === "ERROR") { if (!plain && want && want.links) { plain = true; shown = ""; push(); } else say("refused"); } // an older Discord might not know the links, so try once without
    }
  }
  function push() { // Discord only takes a few changes every 20 seconds
    clearTimeout(timer); if (!ready) return;
    const act = want && (plain || !want.links ? want.activity : { ...want.activity, ...(want.activity.details && { details_url: want.links }), ...(want.activity.assets && { assets: { ...want.activity.assets, large_url: want.links } }) }), now = act ? JSON.stringify(act) : ""; if (now === shown) return;
    const wait = last + 5000 - Date.now(); if (wait > 0 && want) { timer = setTimeout(push, wait); return; }
    shown = now; last = Date.now();
    frame(1, { cmd: "SET_ACTIVITY", args: { pid: process.pid, ...(act && { activity: act }) }, nonce: String(Date.now()) + Math.random().toString(36).slice(2) });
  }
  const text = (v, max) => typeof v === "string" && v.trim().length > 1 ? v.trim().slice(0, max) : undefined, link = v => typeof v === "string" && /^https:\/\/[^\s]{4,250}$/.test(v) ? v : undefined;
  return {
    state: () => state,
    set(p) { // null turns it off
      if (!p || !/^\d{17,20}$/.test(p.id)) { want = null; clearTimeout(retry); clearTimeout(timer); if (sock) { push(); const s = sock; setTimeout(() => { if (sock === s && !want) drop("off"); }, 400); } say("off"); return; }
      const image = link(p.image), small = link(p.small), buttons = (Array.isArray(p.buttons) ? p.buttons : []).slice(0, 2).map(b => ({ label: text(b && b.label, 32), url: link(b && b.url) })).filter(b => b.label && b.url);
      want = { id: p.id, links: link(p.link), activity: { details: text(p.details, 120), state: text(p.state, 120), ...(Number.isFinite(p.start) && { timestamps: { start: Math.round(p.start) } }), ...(image && { assets: { large_image: image, large_text: text(p.imageText, 120), ...(small && { small_image: small, small_text: text(p.smallText, 120) }) } }), ...(buttons.length && { buttons }), instance: false } };
      if (sock && joinedAs !== want.id) { drop("waiting"); return dial(0); }
      if (ready) return push();
      if (!sock && Date.now() - tryAt > 5000) { tryAt = Date.now(); dial(0); }
    }
  };
};

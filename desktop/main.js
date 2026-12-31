// PlayFab Manager for Windows. Opens the live site in its own window, so updating the site updates this too.
// This file only adds what a web page can't do: the tray icon, the panic key in other programs and the mini window.
const { app, BrowserWindow, clipboard, Tray, Menu, Notification, desktopCapturer, dialog, globalShortcut, ipcMain, nativeImage, net, screen, session, shell } = require("electron");
const path = require("path"), fs = require("fs"), crypto = require("crypto"), { execFile, spawn } = require("child_process");

const SITE = (!app.isPackaged && process.env.PFM_SITE) || "https://drpepperfr.github.io/playfabmanager/";
const ICON = path.join(__dirname, "icon.png"), OFFLINE = path.join(__dirname, "offline.html");
const RELEASES = (!app.isPackaged && process.env.PFM_RELEASES) || "https://api.github.com/repos/DrPepperFr/playfabmanager/releases/latest", SETUP = "PlayFab-Manager-Setup.exe";
const GO = ["appeals", "find player", "bulk actions"];
let win = null, mini = null, second = null, snip = null, snipKey = "", micKey = "", live = "", updating = false, tray = null, quitting = false, panicKey = "", status = { count: 0, reports: 0, bulk: false };

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.setAppUserModelId("io.github.drpepperfr.playfabmanager"); // Windows needs this to show pop-ups under the right name

  const discord = require("./discord.js")(state => tell("discord:" + state));

  // ---- Settings, kept in one small file
  const FILE = path.join(app.getPath("userData"), "app-settings.json");
  const settings = { keep: true, panic: true, told: false, win: null, mini: null, snip: true, snipKey: "Control+Shift+S", watch: true, clip: false, mic: false, programs: ["obs64.exe", "obs32.exe", "streamlabs desktop.exe", "streamlabs obs.exe"] };
  try { Object.assign(settings, JSON.parse(fs.readFileSync(FILE, "utf8"))); } catch {}
  const saveSettings = () => { try { fs.writeFileSync(FILE, JSON.stringify(settings)); } catch {} };
  const atLogin = () => process.platform === "win32" && app.getLoginItemSettings({ args: ["--hidden"] }).openAtLogin;
  const shared = () => ({ keep: settings.keep, panic: settings.panic, login: atLogin(), panicWorks: !!panicKey && globalShortcut.isRegistered(panicKey), snip: settings.snip, snipKey: settings.snipKey, snipWorks: !!snipKey && globalShortcut.isRegistered(snipKey), watch: settings.watch, clip: settings.clip, mic: settings.mic, micWorks: !!micKey && globalShortcut.isRegistered(micKey), programs: settings.programs, live, discord: discord.state() });

  const isSite = url => { try { const u = new URL(url), s = new URL(SITE); return u.origin === s.origin && u.pathname.startsWith(s.pathname); } catch { return false; } };
  const fromSite = e => win && e.sender === win.webContents && e.senderFrame === win.webContents.mainFrame && isSite(e.senderFrame.url);
  const openOutside = url => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); };
  const tell = what => { if (win) win.webContents.send("pfm:do", what); };
  // A saved spot may be on a monitor that's been unplugged since.
  const onScreen = b => b && screen.getAllDisplays().some(d => b.x < d.bounds.x + d.bounds.width - 60 && b.x + b.width > d.bounds.x + 60 && b.y >= d.bounds.y - 10 && b.y < d.bounds.y + d.bounds.height - 60);
  function remember(w, name) {
    let timer = null;
    const store = () => { clearTimeout(timer); timer = setTimeout(() => { if (!w.isDestroyed()) { settings[name] = w.getNormalBounds(); saveSettings(); } }, 400); };
    w.on("move", store); w.on("resize", store);
  }

  function show() {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show(); win.focus();
  }
  function quit() {
    if (status.bulk && dialog.showMessageBoxSync({ type: "warning", buttons: ["Keep it open", "Quit anyway"], defaultId: 0, cancelId: 0, title: "PlayFab Manager", message: "A bulk action is still running.", detail: "Quitting stops it part way." }) !== 1) return;
    quitting = true; app.quit();
  }
  function setPanicKey() {
    if (panicKey) globalShortcut.unregister(panicKey);
    panicKey = settings.panic ? settings.key || "" : "";
    if (!panicKey) return;
    let ok = false; try { ok = globalShortcut.register(panicKey, () => tell("panic")); } catch {}
    if (!ok) panicKey = ""; // another program already has it, or Windows doesn't allow it
  }
  function setSnipKey() {
    if (snipKey) globalShortcut.unregister(snipKey);
    snipKey = settings.snip ? settings.snipKey : "";
    if (!snipKey) return;
    let ok = false; try { ok = globalShortcut.register(snipKey, startSnip); } catch {}
    if (!ok) snipKey = "";
  }

  function setMicKey() { // the site does the listening, and only while it says so
    if (micKey) globalShortcut.unregister(micKey);
    micKey = settings.mic ? "Control+Shift+K" : ""; if (!micKey) return;
    let ok = false; try { ok = globalShortcut.register(micKey, () => tell("talk")); } catch {}
    if (!ok) micKey = "";
  }

  // ---- Player pop-up: off until it's turned on. The clipboard is only checked for something shaped like a player ID, and
  // nothing else ever leaves this file.
  let lastCopy = "", copies = null;
  const copiedId = async () => { let t = ""; try { t = String(await clipboard.readText()); } catch {} t = t.length < 60 ? t.trim().toUpperCase() : ""; return /^[0-9A-F]{14,16}$/.test(t) && /[A-F]/.test(t) && /\d/.test(t) ? t : ""; };
  function watchCopies() {
    clearInterval(copies); copies = null; if (!settings.clip) return; lastCopy = null;
    copies = setInterval(async () => { const id = await copiedId(); if (!settings.clip || id === lastCopy) return; if (lastCopy === null) { lastCopy = id; return; } // whatever was already there doesn't count
      lastCopy = id; if (id && !(win && win.isFocused()) && !(second && second.isFocused())) tell("clip:" + id); }, 900);
  }

  // ---- Snip: a still picture of the screen you're on, with a box to drag around a name. It goes to the site's own
  // reader and nowhere else.
  let shot = null;
  async function startSnip() {
    if (snip || !win) return;
    snip = true;
    try {
      const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()), size = { width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor) };
      const all = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: size }), src = all.find(s => s.display_id === String(d.id)) || all[0];
      if (!src || src.thumbnail.isEmpty()) throw new Error("no picture");
      shot = src.thumbnail;
      const w = snip = new BrowserWindow({ ...d.bounds, frame: false, show: false, resizable: false, movable: false, minimizable: false, maximizable: false, skipTaskbar: true, hasShadow: false, backgroundColor: "#07040f", webPreferences: { preload: path.join(__dirname, "snip-preload.js"), contextIsolation: true, sandbox: true } });
      w.setAlwaysOnTop(true, "screen-saver");
      w.webContents.on("will-navigate", e => e.preventDefault()); w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      w.on("closed", () => { snip = null; });
      w.on("blur", () => { if (w.isVisible() && !w.isDestroyed()) w.close(); });
      w.webContents.once("did-finish-load", () => { w.webContents.send("snip:picture", "data:image/jpeg;base64," + shot.toJPEG(92).toString("base64")); });
      await w.loadFile(path.join(__dirname, "snip.html"));
    } catch { if (snip && snip !== true && !snip.isDestroyed()) snip.destroy(); snip = null; shot = null; tell("snip-failed"); }
  }
  const fromSnip = e => snip && snip !== true && !snip.isDestroyed() && e.sender === snip.webContents;
  ipcMain.on("snip:ready", e => { if (fromSnip(e)) { snip.show(); snip.focus(); } });
  ipcMain.on("snip:done", (e, box) => {
    if (!fromSnip(e)) return;
    const pic = shot; shot = null; snip.destroy(); snip = null;
    if (!pic || !Array.isArray(box) || box.length !== 4 || !box.every(n => Number.isFinite(n) && n >= 0 && n <= 1)) return;
    const { width: W, height: H } = pic.getSize(), x = Math.floor(box[0] * W), y = Math.floor(box[1] * H), w = Math.min(W - x, Math.ceil(box[2] * W)), h = Math.min(H - y, Math.ceil(box[3] * H));
    if (w < 6 || h < 6) return;
    if (win && isSite(win.webContents.getURL())) win.webContents.send("pfm:snip", { crop: pic.crop({ x, y, width: w, height: h }).toDataURL(), full: "data:image/jpeg;base64," + pic.toJPEG(88).toString("base64") });
  });

  // ---- Auto streamer mode: looks at the names of running programs, only while it's turned on. The list stays here;
  // the site only hears whether one of yours is open.
  let looking = false;
  function look() {
    if (!settings.watch || !settings.programs.length) { if (live) { live = ""; tell("live:"); } return; }
    if (looking) return; looking = true;
    const on = process.platform === "win32", [cmd, args] = on ? [path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tasklist.exe"), ["/fo", "csv", "/nh"]] : ["ps", ["-eo", "comm="]];
    execFile(cmd, args, { windowsHide: true, timeout: 15000, maxBuffer: 8e6 }, (err, out) => {
      looking = false; if (err) return;
      const names = new Set(out.split("\n").map(l => (on ? (/^"([^"]+)"/.exec(l) || [])[1] || "" : l).trim().toLowerCase())), now = settings.programs.find(p => names.has(p)) || "";
      if (now !== live) { live = now; tell("live:" + live); }
    });
  }

  // ---- Updating itself. Downloads the installer from this project's own releases, checks it's exactly the file GitHub
  // lists, then runs it quietly and comes back open.
  const newer = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
  async function latest() {
    const r = await net.fetch(RELEASES, { headers: { Accept: "application/vnd.github+json" }, cache: "no-store" }); if (!r.ok) throw new Error("GitHub didn't answer. Try again in a bit.");
    const j = await r.json(), version = (/^desktop-v(\d+\.\d+\.\d+)$/.exec(j.tag_name) || [])[1], file = (j.assets || []).find(a => a.name === SETUP);
    if (!version || !file || !newer(version, app.getVersion())) return null;
    const hash = (/^sha256:([0-9a-f]{64})$/.exec(file.digest) || [])[1], ours = /^https:\/\/github\.com\/DrPepperFr\/playfabmanager\/releases\/download\//i.test(file.browser_download_url) || (!app.isPackaged && process.env.PFM_RELEASES);
    if (!hash || !ours || !(file.size > 1e6 || !app.isPackaged)) throw new Error("the update on GitHub doesn't look right, so it wasn't used.");
    return { version, url: file.browser_download_url, size: file.size, hash };
  }
  async function update() {
    if (updating) return { error: "It's already updating." };
    if (status.bulk) return { error: "A bulk action is still running. Update when it's done." };
    updating = true;
    try {
      const next = await latest(); if (!next) return { error: "You already have the newest version." };
      const dir = fs.mkdtempSync(path.join(app.getPath("temp"), "pfm-update-")), file = path.join(dir, SETUP), out = fs.createWriteStream(file), sum = crypto.createHash("sha256");
      const r = await net.fetch(next.url); if (!r.ok || !r.body) throw new Error("the download didn't start. Try again in a bit.");
      let got = 0, told = -1;
      for await (const part of r.body) {
        got += part.length; if (got > next.size) throw new Error("the download came out wrong. Try again.");
        sum.update(part); if (!out.write(part)) await new Promise(ok => out.once("drain", ok));
        const p = Math.floor(got / next.size * 100); if (p !== told) { told = p; tell("update:" + p); }
      }
      await new Promise((ok, no) => { out.on("error", no); out.end(ok); });
      if (got !== next.size || sum.digest("hex") !== next.hash) { fs.unlink(file, () => {}); throw new Error("the download came out wrong. Try again."); }
      settings.lastSetup = file; saveSettings();
      if (status.bulk) return { error: "A bulk action just started. Press update again when it's done." };
      if (process.platform !== "win32") return { ok: true, file };
      await new Promise((ok, no) => { const p = spawn(file, ["/S", "--updated", "--force-run"], { detached: true, stdio: "ignore" }); p.once("error", no); p.once("spawn", () => { p.unref(); ok(); }); });
      quitting = true; setTimeout(() => app.quit(), 300);
      return { ok: true };
    } catch (e) { return { error: e.message }; } finally { updating = false; }
  }
  function tidy() { // the installer from last time isn't needed anymore
    const f = settings.lastSetup; if (!f || path.basename(f) !== SETUP || !path.basename(path.dirname(f)).startsWith("pfm-update-")) return;
    fs.unlink(f, () => fs.rmdir(path.dirname(f), () => {})); delete settings.lastSetup; saveSettings();
  }

  const waiting = () => [[status.count, "appeal"], [status.reports, "report"]].filter(([n]) => n).map(([n, w]) => n + " " + w + (n === 1 ? "" : "s")).join(" and ");

  // ---- The app's own icon, one of the site's icons. A copy is kept so it's there right away next time. The desktop and
  // Start menu shortcuts keep the normal one.
  const MINE = path.join(app.getPath("userData"), "icon-now.png");
  let iconName = settings.icon || "";
  const iconNow = () => { if (settings.icon) { const i = nativeImage.createFromPath(MINE); if (!i.isEmpty()) return i; } return nativeImage.createFromPath(ICON); };
  function useIcon() { const i = iconNow(); try { if (win) win.setIcon(i.resize({ width: 256, height: 256 })); if (tray) tray.setImage(i.resize({ width: 32, height: 32 })); } catch {} }
  async function setIcon(name) {
    if (name === iconName) return; iconName = name;
    if (!name) { settings.icon = ""; saveSettings(); useIcon(); fs.unlink(MINE, () => {}); return; }
    try {
      const r = await net.fetch(new URL("icons/" + name + ".png", SITE).href); if (!r.ok) throw new Error(); const b = Buffer.from(await r.arrayBuffer());
      if (iconName !== name) return; if (b.length > 1e6 || nativeImage.createFromBuffer(b).isEmpty()) throw new Error();
      fs.writeFileSync(MINE, b); settings.icon = name; saveSettings(); useIcon();
    } catch { if (iconName === name) iconName = settings.icon || ""; }
  }

  // ---- A desktop shortcut that opens one player. Only the player ID goes in it.
  function shortcut(pid, name) {
    const clean = String(name || "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").replace(/\s+/g, " ").replace(/[. ]+$/, "").trim().slice(0, 50) || "Player " + pid.slice(-4);
    let file = path.join(app.getPath("desktop"), clean + ".lnk"); if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(clean)) file = path.join(app.getPath("desktop"), "Player " + clean + ".lnk");
    if (process.platform !== "win32") return app.isPackaged ? { error: "This only works on Windows." } : { ok: true, file, args: "--open=" + pid };
    try {
      for (let n = 2; fs.existsSync(file) && n < 20; n++) { try { if (shell.readShortcutLink(file).args === "--open=" + pid) break; } catch {} file = path.join(app.getPath("desktop"), clean + " " + n + ".lnk"); } // never write over something else
      return shell.writeShortcutLink(file, "create", { target: process.execPath, args: "--open=" + pid, description: "Open " + clean + " in PlayFab Manager", icon: process.execPath, iconIndex: 0 }) ? { ok: true } : { error: "Windows didn't allow it." };
    } catch { return { error: "Windows didn't allow it." }; }
  }

  function drawTray() {
    if (!tray) return;
    tray.setToolTip("PlayFab Manager" + (waiting() ? ", " + waiting() + " waiting" : ""));
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: "Open PlayFab Manager", click: show },
      { label: "Mini window", click: () => tell("mini") },
      { label: "Cover or uncover the screen", click: () => tell("panic") },
      { label: "Snip a player's name", click: () => setTimeout(startSnip, 300) },
      { type: "separator" },
      { label: "Quit", click: quit }
    ]));
  }

  // ---- What every window has to follow: stay on the site, and send other links to the normal browser
  function guard(w) {
    const stay = (e, url) => { if (!isSite(url)) { e.preventDefault(); openOutside(url); } };
    w.webContents.on("will-navigate", e => stay(e, e.url));
    w.webContents.on("will-redirect", e => { if (e.isMainFrame) stay(e, e.url); });
    w.webContents.on("context-menu", (_, p) => { // the site's own menu handles everything except text
      const list = [];
      if (p.isEditable) list.push({ role: "cut", enabled: p.editFlags.canCut }, { role: "copy", enabled: p.editFlags.canCopy }, { role: "paste", enabled: p.editFlags.canPaste }, { role: "selectAll" });
      else if (p.selectionText.trim()) list.push({ role: "copy" });
      if (p.mediaType === "image") list.push({ label: "Copy picture", click: () => w.webContents.copyImageAt(p.x, p.y) });
      if (/^https?:/.test(p.linkURL)) list.push({ label: "Open link in browser", click: () => openOutside(p.linkURL) }, { label: "Copy link", click: () => require("electron").clipboard.writeText(p.linkURL) });
      if (list.length) Menu.buildFromTemplate(list).popup({ window: w });
    });
  }

  function createWindow(hidden) {
    const b = onScreen(settings.win) ? settings.win : { width: 1320, height: 860 };
    win = new BrowserWindow({
      ...b, minWidth: 380, minHeight: 480, show: false, backgroundColor: "#07040f", icon: iconNow(), title: "PlayFab Manager",
      titleBarStyle: "hidden", titleBarOverlay: { color: "#4c1d95", symbolColor: "#ffffff", height: 40 },
      webPreferences: {
        preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false,
        v8CacheOptions: "bypassHeatCheck", backgroundThrottling: false, // appeals still get checked while it's in the tray
        additionalArguments: ["--pfm-version=" + app.getVersion(), ...(hidden ? ["--pfm-hidden"] : [])]
      }
    });
    guard(win); remember(win, "win");
    if (!hidden) show(); // right away in the app's own dark colour, instead of waiting for the page
    win.webContents.setWindowOpenHandler(({ url, frameName }) => {
      if (frameName === "pfm-second" && isSite(url) && isSite(win.webContents.getURL())) { // the same site, but without any of this program's extras
        const spot = onScreen(settings.second) ? settings.second : { width: 640, height: 880 };
        return { action: "allow", overrideBrowserWindowOptions: { ...spot, minWidth: 380, minHeight: 400, frame: true, titleBarStyle: "default", titleBarOverlay: false, autoHideMenuBar: true, backgroundColor: "#07040f", icon: ICON, title: "Appeals", webPreferences: { preload: undefined, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, spellcheck: false } } };
      }
      if (frameName !== "pfm-mini" || url !== "about:blank" || !isSite(win.webContents.getURL())) { openOutside(url); return { action: "deny" }; }
      const spot = onScreen(settings.mini) ? settings.mini : (a => ({ width: 330, height: 440, x: a.x + a.width - 350, y: a.y + 20 }))(screen.getPrimaryDisplay().workArea);
      return { action: "allow", overrideBrowserWindowOptions: { ...spot, minWidth: 260, minHeight: 200, frame: false, alwaysOnTop: true, skipTaskbar: true, minimizable: false, maximizable: false, fullscreenable: false, backgroundColor: "#0f0a1c", icon: ICON, title: "PlayFab Manager mini", webPreferences: { preload: undefined, backgroundThrottling: false, spellcheck: false } } };
    });
    win.webContents.on("did-create-window", (w, about) => {
      if (about.frameName === "pfm-second") {
        second = w; guard(w); remember(w, "second"); w.webContents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: "deny" }; });
        w.on("closed", () => { second = null; }); return;
      }
      mini = w; mini.setAlwaysOnTop(true, "screen-saver"); // above games in borderless windows
      guard(mini); mini.webContents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: "deny" }; });
      remember(mini, "mini");
      mini.on("closed", () => { mini = null; });
    });
    win.webContents.on("did-fail-load", (_, code, __, url, main) => { if (main && code !== -3 && isSite(url)) win.loadFile(OFFLINE, { query: { site: SITE } }); });
    win.webContents.on("render-process-gone", (_, d) => { if (d.reason !== "clean-exit" && !quitting) win.loadURL(SITE); });
    win.webContents.on("before-input-event", (e, i) => {
      if (i.type !== "keyDown") return;
      const wc = win.webContents;
      if (i.key === "F5" || (i.control && i.key.toLowerCase() === "r")) { e.preventDefault(); if (isSite(wc.getURL())) wc.reload(); else win.loadURL(SITE); }
      if (i.control && (i.key === "=" || i.key === "+")) { e.preventDefault(); wc.setZoomLevel(Math.min(3, wc.getZoomLevel() + .5)); }
      if (i.control && i.key === "-") { e.preventDefault(); wc.setZoomLevel(Math.max(-3, wc.getZoomLevel() - .5)); }
      if (i.control && i.key === "0") { e.preventDefault(); wc.setZoomLevel(0); }
    });
    win.on("close", e => {
      if (quitting) return;
      e.preventDefault();
      if (!settings.keep) return quit();
      win.hide();
      if (!settings.told && Notification.isSupported()) {
        settings.told = true; saveSettings();
        const n = new Notification({ title: "Still running", body: "PlayFab Manager is by the clock. Right-click it there to quit.", icon: ICON });
        n.on("click", show); n.show();
      }
    });
    win.on("query-session-end", () => { quitting = true; }); // never hold up a shutdown
    win.loadURL(SITE);
  }

  // ---- Requests from the site. Each one checks that it really came from there.
  ipcMain.handle("pfm:get", e => fromSite(e) ? shared() : null);
  ipcMain.handle("pfm:set", (e, c) => {
    if (!fromSite(e) || !c || typeof c !== "object") return null;
    if (typeof c.keep === "boolean") settings.keep = c.keep;
    if (typeof c.panic === "boolean") { settings.panic = c.panic; setPanicKey(); }
    if (typeof c.snip === "boolean") { settings.snip = c.snip; setSnipKey(); }
    if (typeof c.snipKey === "string" && /^(?:(?:Control\+)?(?:Alt\+)?(?:Shift\+)?F(?:[1-9]|1[01])|(?:Control\+|Alt\+)(?:Alt\+)?(?:Shift\+)?[A-Z0-9])$/.test(c.snipKey)) { settings.snipKey = c.snipKey; setSnipKey(); }
    if (typeof c.clip === "boolean") { settings.clip = c.clip; watchCopies(); }
    if (typeof c.mic === "boolean") { settings.mic = c.mic; setMicKey(); }
    if (typeof c.watch === "boolean") { settings.watch = c.watch; look(); }
    if (Array.isArray(c.programs)) { settings.programs = [...new Set(c.programs.filter(p => typeof p === "string").map(p => p.trim().toLowerCase()).filter(p => p && p.length < 80 && !/[\\/:*?"<>|]/.test(p)))].slice(0, 30); look(); }
    if (typeof c.login === "boolean" && process.platform === "win32") app.setLoginItemSettings({ openAtLogin: c.login, args: ["--hidden"] });
    saveSettings();
    return shared();
  });
  const KEYS = { "`": "`", ScrollLock: "Scrolllock", Insert: "Insert", Home: "Home", End: "End", PageUp: "PageUp", PageDown: "PageDown", PrintScreen: "PrintScreen" };
  ipcMain.handle("pfm:panic-key", (e, key) => {
    if (!fromSite(e)) return null;
    settings.key = /^F([1-9]|1\d|2[0-4])$/.test(key) ? key : Object.hasOwn(KEYS, key) ? KEYS[key] : "";
    saveSettings(); setPanicKey();
    return shared();
  });
  ipcMain.on("pfm:status", (e, s) => {
    if (!fromSite(e) || !s) return;
    status = { count: Math.max(0, Math.min(9999, Number(s.count) || 0)), reports: Math.max(0, Math.min(9999, Number(s.reports) || 0)), bulk: s.bulk === true };
    drawTray();
    if (process.platform === "win32") win.setOverlayIcon(typeof s.badge === "string" && s.badge.startsWith("data:image/png;base64,") && s.badge.length < 20000 ? nativeImage.createFromDataURL(s.badge) : null, waiting() ? waiting() + " waiting" : "");
  });
  ipcMain.on("pfm:bar", (e, color) => { if (fromSite(e) && /^#[0-9a-f]{6}$/i.test(color)) try { win.setTitleBarOverlay({ color, symbolColor: "#ffffff", height: 40 }); } catch {} });
  ipcMain.on("pfm:progress", (e, p) => { if (fromSite(e) && Number.isFinite(p)) win.setProgressBar(p < 0 ? -1 : Math.min(1, Math.max(.02, p))); });
  ipcMain.on("pfm:icon", (e, name) => { if (fromSite(e) && typeof name === "string" && /^[a-z0-9-]{0,40}$/.test(name)) setIcon(name); });
  ipcMain.handle("pfm:shortcut", (e, pid, name) => fromSite(e) && /^[0-9A-F]{14,16}$/.test(pid) ? shortcut(pid, name) : null);
  ipcMain.on("pfm:show", e => { if (fromSite(e)) show(); });

  ipcMain.on("pfm:snip", e => { if (fromSite(e)) setTimeout(startSnip, 250); });
  ipcMain.handle("pfm:update-check", async e => { if (!fromSite(e)) return null; try { const n = await latest(); return { next: n && n.version }; } catch (x) { return { error: x.message }; } });
  ipcMain.on("pfm:presence", (e, p) => { if (fromSite(e)) discord.set(p && typeof p === "object" ? p : null); });
  ipcMain.handle("pfm:update", e => fromSite(e) ? update() : null);

  // ---- Start
  const wants = argv => GO.find(g => argv.includes("--go=" + g.replace(" ", "-")));
  const player = argv => (argv.map(a => /^--open=([0-9A-F]{14,16})$/.exec(a)).find(Boolean) || [])[1];
  app.on("second-instance", (_, argv) => { const g = wants(argv), p = player(argv); show(); if (g) tell("go:" + g); if (p) tell("open:" + p); });
  app.on("before-quit", () => { quitting = true; });
  app.on("window-all-closed", () => app.quit());
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    const allowed = (wc, what, url) => isSite(url || wc.getURL()) && ["notifications", "clipboard-sanitized-write", "fullscreen", "persistent-storage"].includes(what);
    const sound = (what, types) => what === "media" && settings.mic && Array.isArray(types) && types.length === 1 && types[0] === "audio"; // the microphone, never a camera, and only with mic commands on
    session.defaultSession.setPermissionRequestHandler((wc, what, done, d) => done(allowed(wc, what, d.requestingUrl) || (win && wc === win.webContents && isSite(d.requestingUrl || wc.getURL()) && sound(what, d.mediaTypes))));
    session.defaultSession.setPermissionCheckHandler((wc, what, origin, d) => origin.replace(/\/$/, "") === new URL(SITE).origin && (["notifications", "clipboard-sanitized-write", "fullscreen", "persistent-storage"].includes(what) || sound(what, d && d.mediaType ? [d.mediaType] : [])));
    tray = new Tray(iconNow().resize({ width: 32, height: 32 }));
    tray.on("click", show); drawTray();
    if (process.platform === "win32") app.setUserTasks(GO.map(g => ({ program: process.execPath, arguments: "--go=" + g.replace(" ", "-"), iconPath: process.execPath, iconIndex: 0, title: g[0].toUpperCase() + g.slice(1), description: "Open " + g })));
    createWindow(process.argv.includes("--hidden"));
    setSnipKey(); setMicKey(); watchCopies(); tidy(); look(); setInterval(look, 8000);
    const g = wants(process.argv), p = player(process.argv); if (g || p) win.webContents.once("did-finish-load", () => { if (g) tell("go:" + g); if (p) tell("open:" + p); });
  });
}

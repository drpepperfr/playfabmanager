// PlayFab Manager for Windows. Opens the live site in its own window, so updating the site updates this too.
// This file only adds what a web page can't do: the tray icon, the panic key in other programs and the mini window.
const { app, BrowserWindow, Tray, Menu, Notification, dialog, globalShortcut, ipcMain, nativeImage, screen, session, shell } = require("electron");
const path = require("path"), fs = require("fs");

const SITE = (!app.isPackaged && process.env.PFM_SITE) || "https://drpepperfr.github.io/playfabmanager/";
const ICON = path.join(__dirname, "icon.png"), OFFLINE = path.join(__dirname, "offline.html");
const GO = ["appeals", "find player", "bulk actions"];
let win = null, mini = null, tray = null, quitting = false, panicKey = "", status = { count: 0, bulk: false };

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.setAppUserModelId("io.github.drpepperfr.playfabmanager"); // Windows needs this to show pop-ups under the right name

  // ---- Settings, kept in one small file
  const FILE = path.join(app.getPath("userData"), "app-settings.json");
  const settings = { keep: true, panic: true, told: false, win: null, mini: null };
  try { Object.assign(settings, JSON.parse(fs.readFileSync(FILE, "utf8"))); } catch {}
  const saveSettings = () => { try { fs.writeFileSync(FILE, JSON.stringify(settings)); } catch {} };
  const atLogin = () => process.platform === "win32" && app.getLoginItemSettings({ args: ["--hidden"] }).openAtLogin;
  const shared = () => ({ keep: settings.keep, panic: settings.panic, login: atLogin(), panicWorks: !!panicKey && globalShortcut.isRegistered(panicKey) });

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
  function drawTray() {
    if (!tray) return;
    tray.setToolTip("PlayFab Manager" + (status.count ? ", " + status.count + (status.count === 1 ? " appeal" : " appeals") + " waiting" : ""));
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: "Open PlayFab Manager", click: show },
      { label: "Mini window", click: () => tell("mini") },
      { label: "Cover or uncover the screen", click: () => tell("panic") },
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
      ...b, minWidth: 380, minHeight: 480, show: false, backgroundColor: "#07040f", icon: ICON, title: "PlayFab Manager",
      titleBarStyle: "hidden", titleBarOverlay: { color: "#4c1d95", symbolColor: "#ffffff", height: 40 },
      webPreferences: {
        preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false,
        backgroundThrottling: false, // appeals still get checked while it's in the tray
        additionalArguments: ["--pfm-version=" + app.getVersion(), ...(hidden ? ["--pfm-hidden"] : [])]
      }
    });
    guard(win); remember(win, "win");
    if (!hidden) win.once("ready-to-show", show);
    win.webContents.setWindowOpenHandler(({ url, frameName }) => {
      if (frameName !== "pfm-mini" || url !== "about:blank" || !isSite(win.webContents.getURL())) { openOutside(url); return { action: "deny" }; }
      const spot = onScreen(settings.mini) ? settings.mini : (a => ({ width: 330, height: 440, x: a.x + a.width - 350, y: a.y + 20 }))(screen.getPrimaryDisplay().workArea);
      return { action: "allow", overrideBrowserWindowOptions: { ...spot, minWidth: 260, minHeight: 200, frame: false, alwaysOnTop: true, skipTaskbar: true, minimizable: false, maximizable: false, fullscreenable: false, backgroundColor: "#0f0a1c", icon: ICON, title: "PlayFab Manager mini", webPreferences: { preload: undefined, backgroundThrottling: false, spellcheck: false } } };
    });
    win.webContents.on("did-create-window", w => {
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
    status = { count: Math.max(0, Math.min(9999, Number(s.count) || 0)), bulk: s.bulk === true };
    drawTray();
    if (process.platform === "win32") win.setOverlayIcon(typeof s.badge === "string" && s.badge.startsWith("data:image/png;base64,") && s.badge.length < 20000 ? nativeImage.createFromDataURL(s.badge) : null, status.count ? status.count + " appeals waiting" : "");
  });
  ipcMain.on("pfm:bar", (e, color) => { if (fromSite(e) && /^#[0-9a-f]{6}$/i.test(color)) try { win.setTitleBarOverlay({ color, symbolColor: "#ffffff", height: 40 }); } catch {} });
  ipcMain.on("pfm:show", e => { if (fromSite(e)) show(); });

  // ---- Start
  const wants = argv => GO.find(g => argv.includes("--go=" + g.replace(" ", "-")));
  app.on("second-instance", (_, argv) => { const g = wants(argv); show(); if (g) tell("go:" + g); });
  app.on("before-quit", () => { quitting = true; });
  app.on("window-all-closed", () => app.quit());
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    const allowed = (wc, what, url) => isSite(url || wc.getURL()) && ["notifications", "clipboard-sanitized-write", "fullscreen"].includes(what);
    session.defaultSession.setPermissionRequestHandler((wc, what, done, d) => done(allowed(wc, what, d.requestingUrl)));
    session.defaultSession.setPermissionCheckHandler((wc, what, origin) => origin.replace(/\/$/, "") === new URL(SITE).origin && ["notifications", "clipboard-sanitized-write", "fullscreen"].includes(what));
    tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 32, height: 32 }));
    tray.on("click", show); drawTray();
    if (process.platform === "win32") app.setUserTasks(GO.map(g => ({ program: process.execPath, arguments: "--go=" + g.replace(" ", "-"), iconPath: process.execPath, iconIndex: 0, title: g[0].toUpperCase() + g.slice(1), description: "Open " + g })));
    createWindow(process.argv.includes("--hidden"));
    const g = wants(process.argv); if (g) win.webContents.once("did-finish-load", () => tell("go:" + g));
  });
}

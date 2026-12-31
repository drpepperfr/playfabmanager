// Shows offline.html when a page can't load because there's no internet. Nothing else is stored or changed:
// pages always come fresh from the site ("no-cache" checks for a new version each time), so updates show up right away.
// If you edit offline.html, raise the number here so browsers fetch the new one.
const STORE = "pfm-offline-2", PAGE = "offline.html";
self.addEventListener("install", e => {
  e.waitUntil(caches.open(STORE).then(c => c.add(new Request(PAGE, { cache: "reload" }))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(all => Promise.all(all.filter(k => k.startsWith("pfm-offline-") && k !== STORE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  if (e.request.mode !== "navigate") return;
  e.respondWith(fetch(e.request, { cache: "no-cache" }).catch(async () => (await caches.match(PAGE)) || Response.error()));
});

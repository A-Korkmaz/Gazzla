// Gazzla service worker: uygulamayı telefona "kurulabilir" yapar ve internet yokken de açar.
// Kural basit (C++'taki bir önbellek sınıfı gibi):
//   - Sayfanın kendisi (index.html): önce ağ, olmazsa önbellekteki son kopya.
//   - /assets/ altındaki dosyalar: adları içerikten üretilir (hash), değişmezler → önce önbellek.
//   - Simgeler, logo vb.: önbellekten hemen ver, arkada ağdan tazele.
// Başka sitelere giden istekler (Supabase, Google, Gazzla AI) hiç önbelleğe alınmaz.
const CACHE = "gazzla-v1";
const SHELL = ["/", "/manifest.webmanifest", "/logo.svg", "/icons/icon-192.png"];

/** Cevabın kopyasını önbelleğe yaz. Kopya hemen alınmalı: cevabın gövdesi bir kez okunabilir. */
function keep(key, res) {
  const copy = res.clone();
  caches.open(CACHE).then((c) => c.put(key, copy));
}

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Supabase, Google vb.
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/.netlify/")) return;

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && url.pathname === "/") keep("/", res);
          return res;
        })
        .catch(() => caches.match(url.pathname).then((hit) => hit || caches.match("/"))),
    );
    return;
  }

  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) keep(req, res);
            return res;
          }),
      ),
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((hit) => {
      const fresh = fetch(req)
        .then((res) => {
          if (res.ok) keep(req, res);
          return res;
        })
        .catch(() => hit);
      return hit || fresh;
    }),
  );
});

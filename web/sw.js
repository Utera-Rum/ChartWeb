// 画面の部品だけをキャッシュする。価格データ(bitbank)は常に最新を取るのでキャッシュしない。
// 通信できるときは常に最新のファイルを使い、オフラインのときだけキャッシュで開く。
const CACHE = "chartweb-v8";
const SHELL = ["./", "index.html", "style.css", "app.js", "edition.js", "state.js", "dom.js", "cache.js", "overlays.js", "watch.js", "panels.js", "holdings.js", "holdpdf.js", "indicators.js", "signals.js", "datafeed.js", "srlines.js", "levels.js", "tools.js", "bottoms.js", "bottomlayer.js", "patterns.js", "patternlayer.js", "scan.js", "compare.js", "events.js", "bottomwatch.js", "manifest.webmanifest", "icon.svg", "icon-192.png", "icon-512.png", "apple-touch-icon.png"];
const LIB = "https://cdn.jsdelivr.net/npm/lightweight-charts@4.2.0/";

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  if (!sameOrigin && !req.url.startsWith(LIB)) return; // bitbank などはそのまま通す
  e.respondWith(
    // 自分のサイトのファイルは、毎回サーバーに新しいか確かめる（公開直後に、古いファイルと新しいファイルが混ざらないように）
    (sameOrigin ? fetch(req.url, { cache: "no-cache" }) : fetch(req))
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true })),
  );
});

// Replaced by scripts/build-offline.mjs after Vite creates the hashed bundles.
const BUILD = { version: "development", files: [], bytes: 0 };
const PREFIX = "kiin-ra-shell-";
const CACHE = PREFIX + BUILD.version;
const previousOfflinePrefix = "entrecortes-pwa-offline-";

const entry = BUILD.files.find(path => /^\/assets\/index-[^/]+\.js$/.test(path));
const startupAssets = BUILD.files.filter(path => path === entry || /^\/assets\/index-[^/]+\.css$/.test(path));
const shellFiles = BUILD.files.filter(path => !path.startsWith("/ra/"));
const simulatorFiles = BUILD.files.filter(path => path.startsWith("/ra/"));
let preparingShell;
let preparingSimulator;

async function missingFiles(cache) {
  const keys = await cache.keys();
  const cached = new Set(keys.map(key => new URL(key.url).pathname));
  return BUILD.files.filter(path => !cached.has(path));
}

async function fillCache(files) {
  if (!entry) throw new Error("Falta la versión compilada de la aplicación.");
  const cache = await caches.open(CACHE);
  const missing = await missingFiles(cache);
  const pending = missing.filter(path => files.includes(path));
  let completed = BUILD.files.length - missing.length;
  let failure;
  async function download() {
    while (!failure && pending.length) {
      const path = pending.shift();
      try {
        const response = await fetch(new Request(path, { cache: "reload", credentials: "omit" }));
        const html = response.headers.get("Content-Type")?.includes("text/html");
        if (!response.ok || response.redirected || (path.endsWith(".html") !== Boolean(html))) {
          throw new Error("No se pudo preparar " + path);
        }
        if (path === "/index.html" && !(await response.clone().text()).includes(entry)) {
          throw new Error("La aplicación se actualizó. Vuelve a abrirla con conexión.");
        }
        await cache.put(path, response);
        completed++;
        const clients = await self.clients.matchAll({ includeUncontrolled: true });
        clients.forEach(client => client.postMessage({ type: "RA_CACHE_PROGRESS", completed, total: BUILD.files.length }));
      } catch (error) { failure = error; }
    }
  }
  await Promise.all([download(), download()]);
  if (failure) {
    const clients = await self.clients.matchAll({ includeUncontrolled: true });
    clients.forEach(client => client.postMessage({ type: "RA_CACHE_ERROR", message: failure.message }));
    throw failure;
  }
}

function prepareShell() {
  if (!preparingShell) preparingShell = fillCache(shellFiles).finally(() => { preparingShell = undefined; });
  return preparingShell;
}

async function prepareCache() {
  await prepareShell();
  if (!preparingSimulator) preparingSimulator = fillCache(simulatorFiles).finally(() => { preparingSimulator = undefined; });
  return preparingSimulator;
}

self.addEventListener("install", event => { event.waitUntil(prepareShell()); });
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => (name.startsWith(PREFIX) && name !== CACHE) || (name.startsWith(previousOfflinePrefix) || name.startsWith("entrecortes-shell-"))).map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});
self.addEventListener("message", event => {
  if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
  if (event.data?.type === "RA_STATUS") event.waitUntil((async () => {
    const missing = await missingFiles(await caches.open(CACHE));
    event.ports[0]?.postMessage({ ready: !!entry && !missing.length, shellReady: !!entry && !missing.some(path => shellFiles.includes(path)), entry,
      count: BUILD.files.length - missing.length, total: BUILD.files.length, bytes: BUILD.bytes, version: BUILD.version });
  })());
  if (event.data?.type === "PWA_REPAIR" || event.data?.type === "PWA_SHELL_REPAIR") event.waitUntil((async () => {
    const reply = event.ports[0];
    try {
      if (event.data.entry !== entry) throw new Error("La aplicación se actualizó. Vuelve a abrirla con conexión.");
      if (event.data.type === "PWA_SHELL_REPAIR") await prepareShell();
      else await prepareCache();
      reply?.postMessage({ ready: true });
    } catch (error) { reply?.postMessage({ ready: false, message: error.message }); }
  })());
});
// The browser can remove Cache Storage without removing the registered worker.
function recoveryPage() {
  const html = [
    '<!doctype html><html lang="es"><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>Recuperar la aplicación</title>',
    '<main style="font:1rem/1.6 system-ui;max-width:32rem;margin:12vh auto;padding:1rem">',
    '<strong>K’iin BARBER</strong><h1>Conéctate para abrir la aplicación</h1>',
    '<p>Faltan archivos en este dispositivo. Cuando tengas internet, pulsa Reintentar para descargarlos.</p>',
    '<a href="/">Reintentar</a></main></html>',
  ].join("");
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

self.addEventListener("fetch", event => {
  const request = event.request, url = new URL(request.url);
  // Never cache API responses, private data, maps or photos uploaded by users.
  if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (/^\/uploads\/[a-f\d-]+\.(?:jpe?g|png|webp)$/i.test(url.pathname)) {
    event.respondWith((async () => {
      const images = await caches.open("entrecortes-fotos-publicas");
      const cached = await images.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok && response.headers.get("Content-Type")?.startsWith("image/")) {
        try { await images.put(request, response.clone()); } catch { /* La imagen sigue disponible en línea. */ }
      }
      return response;
    })());
    return;
  }
  if (request.mode === "navigate" && (url.pathname === "/" || url.pathname === "/index.html")) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match("/index.html");
      let onlinePage;
      try {
        const response = await fetch(request, {cache:"no-store", signal:AbortSignal.timeout(2500)});
        if (response.ok && response.headers.get("Content-Type")?.includes("text/html")) {
          if (!cached || (await response.clone().text()).includes(entry)) return response;
          onlinePage = response;
        }
      } catch { /* Use the installed version if its startup files are available. */ }
      if (cached && (await Promise.all(startupAssets.map(path => cache.match(path)))).every(Boolean)) return cached;
      if (onlinePage) return onlinePage;
      return recoveryPage();
    })());
  } else if (BUILD.files.includes(url.pathname)) {
    event.respondWith((async () => {
      const cached = await (await caches.open(CACHE)).match(url.pathname);
      return cached || fetch(request);
    })());
  }
});

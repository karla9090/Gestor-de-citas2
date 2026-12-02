import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
const entry = '/assets/index-test.js';
const index = '<script type="module" src="' + entry + '"></script>';
const files = ['/index.html', entry, '/pwa/sin-conexion.html', '/ra/face_landmarker.task', '/ra/vision/vision_wasm_internal.wasm'];
async function worker(simulation = {}) {
  const handlers = {}, stores = new Map(), messages = [], requests = [];
  const key = value => new URL(typeof value === 'string' ? value : value.url, 'https://kiin.test').pathname;
  const caches = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const data = stores.get(name);
      return { async put(url, response) { data.set(key(url), response.clone()); },
        async match(url) { return data.get(key(url))?.clone(); },
        async keys() { return [...data.keys()].map(path => ({ url: 'https://kiin.test' + path })); } };
    }, async keys() { return [...stores.keys()]; }, async delete(name) { return stores.delete(name); },
  };
  let source = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8');
  source = source.replace('const BUILD = { version: "development", files: [], bytes: 0 };', 'const BUILD = ' + JSON.stringify({ version: 'test', files, bytes: 1234 }) + ';');
  vm.runInNewContext(source, { Request: class extends Request { constructor(url, options) { super(new URL(url, "https://kiin.test"), options); } }, Response, URL, Set, Promise, Error, AbortSignal, caches,
    self: { location: { origin: 'https://kiin.test' }, addEventListener(name, fn) { handlers[name] = fn; },
      clients: { async claim() {}, async matchAll() { return [{ postMessage(value) { messages.push(value); } }]; } } },
    fetch: async request => { const url = key(request);
      requests.push(url);
      if (simulation.offline) throw new Error('offline');
      return new Response(['/', '/index.html'].includes(url) ? (simulation.index ?? index) : 'resource:' + url, {
      status: url === simulation.missing ? 404 : 200,
      headers: { 'content-type': url === '/' || url.endsWith('.html') || url === simulation.htmlAsset ? 'text/html' : 'application/octet-stream' },
    }); },
  });
  return { handlers, stores, caches, messages, requests };
}
test('the complete shell and detector remain readable without network; APIs are never cached', async () => {
  const { handlers, caches, stores } = await worker();
  let install;
  handlers.install({ waitUntil(promise) { install = promise; } }); await install;
  await caches.open('kiin-ra-shell-obsolete'); await caches.open('barberst-map-tiles');
  let activate;
  handlers.activate({ waitUntil(promise) { activate = promise; } }); await activate;
  assert.equal(stores.has('kiin-ra-shell-obsolete'), false);
  assert.equal(stores.has('barberst-map-tiles'), true);
  let status, pending;
  handlers.message({ data: { type: 'RA_STATUS' }, ports: [{ postMessage(value) { status = value; } }], waitUntil(promise) { pending = promise; } }); await pending;
  assert.equal(status.shellReady, true); assert.equal(status.ready, false);
  assert.equal((await send(handlers, 'PWA_REPAIR')).ready, true);
  assert.equal((await send(handlers, 'RA_STATUS')).count, files.length);
  for (const path of ['/index.html', '/ra/vision/vision_wasm_internal.wasm']) {
    let response;
    handlers.fetch({ request: { method: 'GET', url: 'https://kiin.test' + path, mode: path.endsWith('.html') ? 'navigate' : 'cors' }, respondWith(promise) { response = promise; } });
    assert.equal(await (await response).text(), path === '/index.html' ? index : 'resource:' + path);
  }
  handlers.fetch({ request: { method: 'GET', url: 'https://kiin.test/api/auth/me' }, respondWith() { assert.fail('private API must bypass static cache'); } });
});
test('missing assets or an HTML fallback masquerading as WASM never report offline ready', async () => {
  for (const options of [{ missing: '/ra/face_landmarker.task' }, { htmlAsset: '/ra/vision/vision_wasm_internal.wasm' }]) {
    const { handlers, messages } = await worker(options);
    let install;
    handlers.install({ waitUntil(promise) { install = promise; } });
    await install;
    assert.equal((await send(handlers, 'PWA_REPAIR')).ready, false);
    assert.equal((await send(handlers, 'RA_STATUS')).shellReady, true);
    assert.equal((await send(handlers, 'RA_STATUS')).ready, false);
    options.offline = true;
    assert.equal(await navigate(handlers), index);
    options.offline = false;
    delete options.missing; delete options.htmlAsset;
    assert.equal((await send(handlers, 'PWA_REPAIR')).ready, true);
    assert.ok(messages.some(message => message.type === 'RA_CACHE_ERROR'));
  }
});

function send(handlers, type, currentEntry = entry) {
  let reply, pending;
  handlers.message({ data: { type, entry: currentEntry }, ports: [{ postMessage(value) { reply = value; } }],
    waitUntil(promise) { pending = promise; } });
  return pending.then(() => reply);
}
function navigate(handlers) {
  let result;
  handlers.fetch({ request: { method: 'GET', mode: 'navigate', url: 'https://kiin.test/' },
    respondWith(response) { result = response; } });
  return result.then(response => response.text());
}
test('an active worker reconstructs its deleted cache once for concurrent callers and skips existing resources', async () => {
  const {handlers, caches, requests, stores} = await worker();
  await send(handlers, 'PWA_REPAIR');
  await caches.delete('kiin-ra-shell-test');
  requests.length = 0;
  const results = await Promise.all([send(handlers, 'PWA_REPAIR'), send(handlers, 'PWA_REPAIR')]);
  assert.ok(results.every(result => result.ready));
  assert.deepEqual([...requests].sort(), [...files].sort());
  assert.equal((await send(handlers, 'RA_STATUS')).count, files.length);
  stores.get('kiin-ra-shell-test').delete(entry);
  requests.length = 0;
  assert.equal((await send(handlers, 'PWA_REPAIR')).ready, true);
  assert.deepEqual(requests, [entry]);
  await send(handlers, 'PWA_REPAIR');
  assert.deepEqual(requests, [entry]);
});
test('interrupted repair can retry and an index from another deployment never enters the old cache', async () => {
  const network = {missing: entry};
  const {handlers, stores} = await worker(network);
  assert.equal((await send(handlers, 'PWA_REPAIR')).ready, false);
  assert.equal((await send(handlers, 'RA_STATUS')).ready, false);
  network.missing = '';
  assert.equal((await send(handlers, 'PWA_REPAIR')).ready, true);
  const cache = stores.get('kiin-ra-shell-test');
  cache.delete('/index.html');
  network.index = '<script src="/assets/index-next.js"></script>';
  assert.equal((await send(handlers, 'PWA_REPAIR')).ready, false);
  assert.equal(cache.has('/index.html'), false);
  assert.equal(await navigate(handlers), network.index);
  assert.equal((await send(handlers, 'PWA_REPAIR', '/assets/index-next.js')).ready, false);
});
test('navigation gives a recovery screen when offline startup files have been cleared', async () => {
  const network = {};
  const {handlers, stores, caches} = await worker(network);
  await send(handlers, 'PWA_REPAIR');
  network.offline = true;
  assert.equal(await navigate(handlers), index);
  stores.get('kiin-ra-shell-test').delete(entry);
  assert.match(await navigate(handlers), /Conéctate para abrir/);
  await caches.delete('kiin-ra-shell-test');
  assert.match(await navigate(handlers), /Reintentar/);
  network.offline = false;
  assert.equal(await navigate(handlers), index);
});

test('a missing entry still prevents shell installation', async () => {
  const {handlers} = await worker({missing: entry});
  let install;
  handlers.install({waitUntil(promise) { install = promise; }});
  await assert.rejects(install, /No se pudo preparar/);
  assert.equal((await send(handlers, 'RA_STATUS')).shellReady, false);
});

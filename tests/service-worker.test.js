const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function worker() {
  const handlers = {};
  const stored = [];
  const deleted = [];
  const updated = [];
  let online = false;
  const response = { ok: true, type: "basic", clone() { return this; } };
  const cache = { addAll: async urls => stored.push(...urls), match: async () => "cached", put: async request => updated.push(request.url) };
  const context = {
    self: {
      registration: { scope: "https://example.github.io/fofisano/" },
      location: { origin: "https://example.github.io" },
      addEventListener(type, handler) { handlers[type] = handler; }
    },
    caches: {
      open: async () => cache,
      keys: async () => ["fofisano-shell-v0", "fofisano-shell-v1", "fofisano-shell-v2", "other-app"],
      delete: async key => deleted.push(key)
    },
    URL, console, fetch: async () => { if (!online) throw new Error("offline"); return response; }
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync("service-worker.js", "utf8"), context);
  return { handlers, stored, deleted, updated, online(value) { online = value; } };
}
test("la caché solo contiene recursos públicos explícitos, nunca configuración ni API", async () => {
  const instance = worker();
  const { handlers, stored, deleted } = instance;
  let promise;
  handlers.install({ waitUntil(value) { promise = value; } });
  await promise;
  assert.ok(stored.some(url => url.endsWith("/app.js")));
  assert.ok(stored.some(url => url.endsWith("/hiit.js")));
  assert.ok(!stored.some(url => /config\.js|google|api_key/i.test(url)));
  handlers.activate({ waitUntil(value) { promise = value; } });
  await promise;
  assert.deepEqual(deleted, ["fofisano-shell-v0", "fofisano-shell-v1", "fofisano-shell-v2"]);

  function fetchEvent(url, method = "GET") {
    let response;
    handlers.fetch({ request: { url, method }, respondWith(value) { response = value; } });
    return response;
  }
  assert.equal(fetchEvent("https://script.google.com/macros/s/test/exec", "POST"), undefined);
  assert.equal(fetchEvent("https://example.github.io/fofisano/config.js"), undefined);
  assert.equal(fetchEvent("https://example.github.io/fofisano/app.js?token=secret"), undefined);
  assert.equal(await fetchEvent("https://example.github.io/fofisano/app.js"), "cached");
  instance.online(true);
  assert.equal((await fetchEvent("https://example.github.io/fofisano/app.js")).ok, true);
  assert.deepEqual(instance.updated, ["https://example.github.io/fofisano/app.js"]);
});
test("manifest instalable incluye iconos PNG con las dimensiones declaradas", () => {
  const manifest = JSON.parse(fs.readFileSync("manifest.json", "utf8"));
  assert.equal(manifest.start_url, "./");
  assert.ok(manifest.display_override.includes("fullscreen"));
  for (const [size, file] of [[192, path.join("icons", "icon-192.png")], [512, path.join("icons", "icon-512.png")]]) {
    const bytes = fs.readFileSync(file);
    assert.equal(bytes.readUInt32BE(16), size);
    assert.equal(bytes.readUInt32BE(20), size);
  }
});

test("la PWA solo compensa un viewport de escritorio en un teléfono táctil instalado", () => {
  const listeners = {};
  const classes = new Set();
  const body = { style: {}, classList: { toggle(name, enabled) { if (enabled) classes.add(name); else classes.delete(name); } } };
  let installed = true;
  let touch = true;
  const window = {
    innerWidth: 980, outerWidth: 393, screen: { width: 393, height: 873 },
    CSS: { supports: () => true }, isSecureContext: false,
    matchMedia: query => ({ matches: query === "(pointer: coarse)" ? touch : installed && query === "(display-mode: standalone)" }),
    addEventListener: (event, handler) => { listeners[event] = handler; }
  };
  vm.runInNewContext(fs.readFileSync("pwa.js", "utf8"), { window, document: { body }, navigator: {} });
  assert.equal(Number(body.style.zoom), 980 / 393);
  assert.equal(classes.has("viewport-adjusted"), true);
  window.innerWidth = 393;
  listeners.resize();
  assert.equal(body.style.zoom, "");
  assert.equal(classes.has("viewport-adjusted"), false);
  window.outerWidth = 873;
  window.innerWidth = 980;
  listeners.resize();
  assert.equal(Number(body.style.zoom), 980 / 873);
  installed = false;
  listeners.resize();
  assert.equal(body.style.zoom, "");
  installed = true;
  touch = false;
  listeners.resize();
  assert.equal(body.style.zoom, "");
  touch = true;
  window.screen.width = 768;
  window.screen.height = 1024;
  listeners.resize();
  assert.equal(body.style.zoom, "");
});

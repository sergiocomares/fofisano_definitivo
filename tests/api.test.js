const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function api(fetch) {
  const context = { window: { FOFISANO_CONFIG: { backendUrl: "https://script.google.com/macros/s/test/exec" } }, fetch };
  vm.runInNewContext(fs.readFileSync("api.js", "utf8"), context);
  context.window.FofisanoApi.setKey("key");
  return context.window.FofisanoApi;
}
test("los errores de conexión, respuestas ilegibles y rechazos no se presentan como éxito", async () => {
  await assert.rejects(api(async () => { throw new Error("offline"); }).request("bootstrap"), /No se pudo leer/);
  await assert.rejects(api(async () => ({ ok: false, status: 500 })).request("bootstrap"), /HTTP 500/);
  await assert.rejects(api(async () => ({ ok: true, json: async () => { throw new Error("invalid"); } })).request("bootstrap"), /JSON legible/);
  await assert.rejects(api(async () => ({ ok: true, json: async () => ({ ok: false, error: "Clave incorrecta" }) })).request("bootstrap"), /Clave incorrecta/);
  await assert.rejects(api(async () => ({ ok: true, json: async () => ({}) })).request("bootstrap"), /JSON no válida/);
});

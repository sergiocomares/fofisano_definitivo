const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const oldSession = {
  id: "11111111-1111-4111-8111-111111111111", date: "2025-01-01T10:00:00.000Z",
  name: "Sesión anterior", type: "Tren superior", status: "finalizada", goal: "Progresar",
  muscles: ["Hombros"], secondary: [], exercises: [{ name: "Press hombro en máquina", muscle: "Hombros", sets: 3, reps: "8-12", rest: 90 }]
};
const oldRow = {
  row: 2, date: "", dateDisplay: "", exercise: "Press hombro máquina",
  number: 1, weight: 40, weightDisplay: "40", reps: 10, notes: "", pain: true, sessionId: ""
};

function fixture(store = new Map(), rows = [oldRow], clock = null) {
  const elements = new Map();
  function element(selector) {
    if (!elements.has(selector)) elements.set(selector, {
      value: "", innerHTML: "", textContent: "", hidden: false, disabled: false, elements: {},
      handlers: {}, checkedItems: [], dataset: {}, querySelectorAll() { return this.checkedItems; },
      addEventListener(type, handler) { this.handlers[type] = handler; },
      setAttribute() {}, removeAttribute() {}
    });
    return elements.get(selector);
  }
  const document = { querySelector: element, querySelectorAll() { return []; }, addEventListener() {}, body: { classList: { remove() {} } } };
  let writeFails = false;
  const storageActions = [];
  const localStorage = {
    getItem: key => { storageActions.push(["get", key]); return store.has(key) ? store.get(key) : null; },
    setItem: (key, value) => { storageActions.push(["set", key]); if (writeFails) throw new Error("storage"); store.set(key, value); },
    removeItem: key => { storageActions.push(["remove", key]); store.delete(key); }
  };
  const actions = [];
  const apiKeys = [];
  let answer = true;
  let connectionFails = false;
  let allowSaves = false;
  let loseSaveResponse = false;
  const window = {
    scrollTo() {}, confirm: () => answer,
    FofisanoApi: {
      setKey(value) { apiKeys.push(value); },
      async request(action, data) {
        actions.push(action);
        if (connectionFails) throw new Error("Sin conexión");
        if (action === "saveSet" && allowSaves) {
          const set = data.set;
          let found = rows.find(row => row.operationId === set.operationId);
          if (!found) {
            found = { ...set, row: Math.max(1, ...rows.map(row => row.row)) + 1, dateDisplay: set.date, weightDisplay: String(set.weight) };
            rows.push(found);
          }
          if (loseSaveResponse) { loseSaveResponse = false; throw new Error("Respuesta perdida"); }
          return JSON.parse(JSON.stringify(found));
        }
        if (action !== "bootstrap") throw new Error("Operación remota inesperada: " + action);
        return { history: JSON.parse(JSON.stringify(rows)) };
      }
    }
  };
  let uuid = 0;
  const context = { window, document, localStorage, structuredClone, crypto: { randomUUID: () => "22222222-2222-4222-8222-" + String(++uuid).padStart(12, "0") },
    Date: clock ? clock.Date : Date, setInterval: clock ? clock.setInterval : setInterval, clearInterval: clock ? clock.clearInterval : clearInterval };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync("data.js", "utf8"), context);
  vm.runInContext(fs.readFileSync("logic.js", "utf8"), context);
  vm.runInContext(fs.readFileSync("hiit.js", "utf8"), context);
  if (!store.has("fofisano-local-v2")) {
    store.set("fofisano-local-v2", JSON.stringify({ profile: window.FofisanoData.profile, sessions: [oldSession], session: null, drafts: {} }));
  }
  vm.runInContext(fs.readFileSync("app.js", "utf8"), context);
  function fire(selector, type, extra = {}) {
    const target = element(selector);
    target.handlers[type]({ currentTarget: target, submitter: target, preventDefault() {}, ...extra });
  }
  async function flush() { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); }
  return {
    element, fire, flush, store, rows, actions, apiKeys, storageActions,
    confirm(value) { answer = value; },
    failConnection(value) { connectionFails = value; },
    failStorage(value) { writeFails = value; },
    allowSaves(value) { allowSaves = value; },
    loseNextSave() { loseSaveResponse = true; },
    async connect() { element("#access-key").value = "test"; fire("#connect-form", "submit"); await flush(); },
    async click(selector) { fire(selector, "click"); await flush(); }
  };
}

function virtualClock() {
  let now = Date.parse("2026-11-28T10:00:00.000Z"), next = 0;
  const intervals = new Map();
  class ClockDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  return {
    Date: ClockDate,
    setInterval(callback) { const id = ++next; intervals.set(id, callback); return id; },
    clearInterval(id) { intervals.delete(id); },
    advance(ms) { now += ms; for (const callback of [...intervals.values()]) callback(); }
  };
}
async function prepareHiit(app, guest, minutes = 15) {
  if (guest) await app.click("#guest-enter");
  else await app.connect();
  app.element('input[name="hiit-duration"]:checked').value = String(minutes);
  app.fire("#training-types", "click", { target: { closest: () => ({ dataset: { type: "HIIT" } }) } });
  await app.flush();
  await app.click("#hiit-random");
}

test("HIIT invitado pausa, sustituye, registra dolor y guarda solo ejercicios confirmados", async () => {
  const clock = virtualClock(), app = fixture(new Map(), [], clock);
  const original = app.store.get("fofisano-local-v2");
  await prepareHiit(app, true);
  assert.equal(app.element("#hiit-total").textContent, "15:00");
  await app.click("#hiit-start");
  clock.advance(90000);
  const completed = app.element("#hiit-exercise").textContent;
  assert.equal(app.element("#hiit-phase").textContent, "TRABAJO");
  await app.click("#hiit-done");
  await app.click("#hiit-change-low");
  const painful = app.element("#hiit-exercise").textContent;
  assert.notEqual(painful, completed);
  await app.click("#hiit-pain");
  const remaining = app.element("#hiit-time").textContent;
  clock.advance(120000);
  assert.equal(app.element("#hiit-time").textContent, remaining);
  await app.click("#hiit-start");
  assert.match(app.element("#hiit-feedback").textContent, /restringido|molestias/);
  await app.click("#hiit-finish");
  app.element("#hiit-notes").value = "Ejemplo ficticio";
  app.fire("#hiit-notes", "input", { target: app.element("#hiit-notes") });
  await app.click("#hiit-save");
  await app.click("#history-nav");
  assert.match(app.element("#history-content").innerHTML, /Confirmados:/);
  assert.ok(app.element("#history-content").innerHTML.includes(completed));
  assert.ok(app.element("#history-content").innerHTML.includes(painful));
  assert.match(app.element("#history-content").innerHTML, /Ejemplo ficticio/);
  assert.deepEqual(app.actions, []);
  assert.deepEqual(app.apiKeys, []);
  assert.equal(app.store.get("fofisano-local-v2"), original);
});

test("HIIT reintenta una respuesta perdida sin duplicar partes ni modificar el historial anterior", async () => {
  const clock = virtualClock(), rows = [{ ...oldRow }], app = fixture(new Map(), rows, clock);
  app.allowSaves(true);
  await prepareHiit(app, false, 20);
  assert.equal(app.element("#hiit-total").textContent, "20:00");
  await app.click("#hiit-start");
  clock.advance(120000);
  await app.click("#hiit-done");
  await app.click("#hiit-finish");
  app.element("#hiit-notes").value = "Observación ".repeat(100);
  app.fire("#hiit-notes", "input", { target: app.element("#hiit-notes") });
  app.loseNextSave();
  await app.click("#hiit-save");
  assert.match(app.element("#hiit-save-feedback").textContent, /Respuesta perdida/);
  assert.equal(rows.length, 2);
  const pending = JSON.parse(app.store.get("fofisano-local-v2")).session.hiit.pending;
  assert.ok(pending.length > 1);
  assert.equal(app.element("#hiit-discard").disabled, true);
  const resumed = fixture(app.store, rows, clock);
  resumed.allowSaves(true);
  await resumed.connect();
  await resumed.click("#resume");
  await resumed.click("#hiit-save");
  assert.equal(rows.length, 1 + pending.length);
  assert.equal(new Set(rows.slice(1).map(row => row.operationId)).size, pending.length);
  assert.equal(JSON.stringify(rows[0]), JSON.stringify(oldRow));
  assert.ok(resumed.actions.every(action => action === "bootstrap" || action === "saveSet"));
  await resumed.click("#history-nav");
  assert.match(resumed.element("#history-content").innerHTML, /Observación/);
  assert.match(resumed.element("#stats-content").innerHTML, /Sesiones HIIT: 1/);
});

test("invitado genera cada tamaño en todas las modalidades sin leer datos personales ni usar la API", async () => {
  for (const type of ["Tren superior", "Tren inferior", "Full Body", "Cardio", "Calistenia", "Personalizado"]) {
    for (const size of [6, 8, 10]) {
      const store = fixture().store;
      const before = store.get("fofisano-local-v2");
      const app = fixture(store);
      app.element("#access-key").value = "";
      await app.click("#guest-enter");
      assert.equal(app.element("#home").hidden, false);
      assert.equal(app.element("#guest-banner").hidden, false);
      app.element("#custom-muscles").checkedItems = ["Pecho", "Hombros", "Tríceps"].map(value => ({ value }));
      app.fire("#training-types", "click", { target: { closest: () => ({ dataset: { type } }) } });
      await app.flush();
      app.element('input[name="calis-size"]:checked').value = String(size);
      await app.click("#generate-calisthenics");
      assert.equal(app.element("#workout").hidden, false, type + " " + size);
      assert.match(app.element("#exercise-view").innerHTML, new RegExp("EJERCICIO 1 DE " + size));
      assert.deepEqual(app.actions, []);
      assert.deepEqual(app.apiKeys, []);
      assert.deepEqual(app.storageActions, []);
      assert.equal(store.get("fofisano-local-v2"), before);
    }
  }
});

test("invitado permite selección, sustitución, series e historial aislados y descarta cambios al reiniciar o salir", async () => {
  const store = fixture().store;
  const before = store.get("fofisano-local-v2");
  const app = fixture(store);
  await app.click("#guest-enter");
  app.fire("#connect-form", "submit");
  await app.flush();
  await app.click("#history-nav");
  assert.match(app.element("#history-content").innerHTML, /Sesión de demostración/);
  await app.click("#stats-nav");
  assert.match(app.element("#stats-content").innerHTML, /Registros: 1/);
  await app.click("#home-profile");
  assert.equal(app.element("#profile").hidden, false);
  const profile = { age: "31", height: "175", weight: "82", level: "intermedio", goal: "Ejemplo",
    environment: "gimnasio", equipment: "máquina, mancuernas, barra, polea, peso corporal, cinta, bicicleta", discomfort: "", restricted: "" };
  app.fire("#profile-form", "submit", { target: { elements: Object.fromEntries(Object.entries(profile).map(([key, value]) => [key, { value }])) } });
  await app.flush();
  assert.equal(app.element("#body-weight").textContent, "82 kg");
  app.element("#custom-muscles").checkedItems = ["Pecho", "Hombros", "Tríceps"].map(value => ({ value }));
  app.fire("#training-types", "click", { target: { closest: () => ({ dataset: { type: "Personalizado" } }) } });
  await app.flush();
  app.element('input[name="calis-size"]:checked').value = "6";
  app.element("#calisthenics-list").checkedItems = ["Press de pecho en máquina", "Peck Deck", "Press hombro en máquina", "Elevaciones laterales", "Tríceps en polea", "Press inclinado en máquina"].map(value => ({ value }));
  app.fire("#calisthenics-form", "submit");
  await app.flush();
  assert.match(app.element("#exercise-view").innerHTML, /Press de pecho en máquina/);
  app.fire("#exercise-view", "click", { target: { closest: selector => selector === "button[data-replace]" ? {} : null } });
  assert.doesNotMatch(app.element("#exercise-view").innerHTML, /<h2>Press de pecho en máquina<\/h2>/);
  const form = { matches: () => true, dataset: { number: "1" }, elements: {
    weight: { value: "30" }, reps: { value: "9" }, notes: { value: "ficticio" }, assistance: { value: "" }, pain: { checked: false }
  } };
  app.fire("#exercise-view", "submit", { target: form, submitter: { disabled: false } });
  await app.flush();
  assert.match(app.element("#notice").innerHTML, /demostración guardada en memoria/);
  await app.click("#history-nav");
  assert.match(app.element("#history-content").innerHTML, /ficticio/);
  await app.click("#stats-nav");
  assert.match(app.element("#stats-content").innerHTML, /Registros: 2/);
  await app.click("#reset-stats");
  await app.flush();
  await app.click("#stats-nav");
  assert.match(app.element("#stats-content").innerHTML, /Registros: 0/);
  await app.click("#history-nav");
  assert.match(app.element("#history-content").innerHTML, /ficticio/);
  await app.click("#clear-history");
  await app.flush();
  await app.click("#history-nav");
  assert.doesNotMatch(app.element("#history-content").innerHTML, /ficticio/);
  await app.click("#restore-history");
  await app.flush();
  await app.click("#history-nav");
  assert.match(app.element("#history-content").innerHTML, /ficticio/);
  await app.click("#guest-reset");
  await app.click("#history-nav");
  assert.doesNotMatch(app.element("#history-content").innerHTML, /ficticio/);
  assert.match(app.element("#history-content").innerHTML, /Sesión de demostración/);
  await app.click("#guest-exit");
  assert.equal(app.element("#connection").hidden, false);
  assert.equal(app.element("#guest-banner").hidden, true);
  assert.equal(store.get("fofisano-local-v2"), before);
  assert.deepEqual(app.storageActions, []);
  assert.deepEqual(app.actions, []);
  assert.deepEqual(app.apiKeys, []);
  await app.connect();
  assert.deepEqual(app.actions, ["bootstrap"]);
  assert.deepEqual(app.apiKeys, ["test"]);
  assert.equal(app.element("#home").hidden, false);
});

test("limpiar, recargar y restaurar solo filtra datos locales y conserva perfil y catálogo", async () => {
  const rows = [JSON.parse(JSON.stringify(oldRow))];
  const before = JSON.stringify(rows);
  const app = fixture(new Map(), rows);
  await app.connect();
  const savedProfile = JSON.parse(app.store.get("fofisano-local-v2")).profile;
  app.confirm(false);
  const requests = app.actions.length;
  await app.click("#clear-history");
  assert.equal(app.actions.length, requests);
  assert.equal(JSON.parse(app.store.get("fofisano-local-v2")).sessions.length, 1);
  app.confirm(true);
  await app.click("#clear-history");
  let local = JSON.parse(app.store.get("fofisano-local-v2"));
  assert.equal(local.sessions.length, 0);
  assert.equal(local.archivedSessions.length, 1);
  assert.equal(local.historyCutoffRow, 2);
  assert.deepEqual(local.profile, savedProfile);
  assert.equal(JSON.stringify(rows), before);
  await app.click("#history-nav");
  assert.match(app.element("#history-content").innerHTML, /Sin registros/);
  assert.match(app.element("#history-content").innerHTML, /Registros: 0/);
  assert.doesNotMatch(app.element("#history-content").innerHTML, /Sesión anterior|40 kg/);

  const reloaded = fixture(app.store, rows);
  await reloaded.connect();
  await reloaded.click("#history-nav");
  assert.doesNotMatch(reloaded.element("#history-content").innerHTML, /Sesión anterior|40 kg/);
  const customButton = { dataset: { type: "Personalizado" }, disabled: false };
  reloaded.element("#custom-muscles").checkedItems = [{ value: "Cuádriceps" }];
  reloaded.fire("#training-types", "click", { target: { closest: () => customButton } });
  await reloaded.flush();
  assert.match(reloaded.element("#calisthenics-list").innerHTML, /Prensa de piernas/);
  assert.doesNotMatch(reloaded.element("#calisthenics-list").innerHTML, /Press hombro en máquina/);
  rows.push({ ...oldRow, row: 3, weight: 42, weightDisplay: "42", pain: false });
  await reloaded.click("#history-nav");
  assert.match(reloaded.element("#history-content").innerHTML, /42 kg/);
  assert.doesNotMatch(reloaded.element("#history-content").innerHTML, /40 kg/);
  await reloaded.click("#restore-history");
  await reloaded.click("#history-nav");
  assert.match(reloaded.element("#history-content").innerHTML, /Sesión anterior/);
  assert.match(reloaded.element("#history-content").innerHTML, /40 kg/);
  local = JSON.parse(app.store.get("fofisano-local-v2"));
  assert.equal(local.historyCutoffRow, 1);
  assert.equal(local.archivedSessions.length, 0);
  assert.ok([...app.actions, ...reloaded.actions].every(action => action === "bootstrap"));
  assert.equal(rows[0].weight, 40);
});

test("reiniciar estadísticas conserva el historial y solo compara registros posteriores", async () => {
  const rows = [JSON.parse(JSON.stringify(oldRow))];
  const app = fixture(new Map(), rows);
  await app.connect();
  await app.click("#reset-stats");
  await app.click("#history-nav");
  let html = app.element("#history-content").innerHTML;
  assert.match(html, /Sesión anterior/);
  assert.match(html, /40 kg/);
  assert.match(html, /Registros: 0 · Ejercicios: 0/);
  assert.doesNotMatch(html, /Última carga del período: 40 kg/);
  rows.push({ ...oldRow, row: 3, weight: 41, weightDisplay: "41" });
  const reloaded = fixture(app.store, rows);
  await reloaded.connect();
  await reloaded.click("#history-nav");
  html = reloaded.element("#history-content").innerHTML;
  assert.match(html, /Registros: 1 · Ejercicios: 1/);
  assert.match(html, /Última carga del período: 41 kg/);
  assert.ok([...app.actions, ...reloaded.actions].every(action => action === "bootstrap"));
});

test("una sesión en curso conserva sus series y borradores al limpiar", async () => {
  const store = fixture().store;
  const local = JSON.parse(store.get("fofisano-local-v2"));
  const active = { ...oldSession, status: "en curso" };
  local.sessions = [active];
  local.session = active;
  local.drafts = { "Press hombro en máquina|2": { weight: "41", reps: "8", notes: "", pain: false } };
  store.set("fofisano-local-v2", JSON.stringify(local));
  const rows = [{ ...oldRow, date: "2025-01-01T10:00:00.000Z", exercise: "Press hombro en máquina", sessionId: active.id }];
  const app = fixture(store, rows);
  await app.connect();
  await app.click("#clear-history");
  await app.click("#history-nav");
  assert.doesNotMatch(app.element("#history-content").innerHTML, /Sesión anterior|40 kg/);
  const reloaded = fixture(store, rows);
  await reloaded.connect();
  await reloaded.click("#resume");
  const workout = reloaded.element("#exercise-view").innerHTML;
  assert.match(workout, /Sin registros anteriores/);
  assert.match(workout, /Guardada · corregir añade una fila/);
  assert.match(workout, /Ejercicio restringido/);
  reloaded.fire("#exercise-view", "click", { target: { closest: () => ({ dataset: { series: "2" } }) } });
  assert.match(reloaded.element("#exercise-view").innerHTML, /value="41"/);
  assert.equal(JSON.parse(store.get("fofisano-local-v2")).seriesNumber, 2);
  await reloaded.click("#finish-workout");
  const after = JSON.parse(store.get("fofisano-local-v2"));
  assert.equal(after.session, null);
  assert.equal(after.archivedSessions[0].status, "finalizada");
  assert.equal(rows[0].weight, 40);
  assert.ok([...app.actions, ...reloaded.actions].every(action => action === "bootstrap"));
});

test("un reintento anterior al corte no reaparece; una nueva corrección sí", async () => {
  const store = fixture().store;
  const local = JSON.parse(store.get("fofisano-local-v2"));
  const active = { ...oldSession, status: "en curso" };
  const pending = {
    sessionId: active.id, operationId: "33333333-3333-4333-8333-333333333333",
    date: active.date, exercise: "Press hombro en máquina", number: 1, weight: 40, reps: 10, notes: "", pain: false
  };
  local.sessions = [active];
  local.session = active;
  local.drafts = { "Press hombro en máquina|1": { weight: "40", reps: "10", notes: "", pain: false, pending } };
  store.set("fofisano-local-v2", JSON.stringify(local));
  const rows = [{ ...oldRow, ...pending, row: 2, weightDisplay: "40" }];
  const app = fixture(store, rows);
  app.allowSaves(true);
  await app.connect();
  await app.click("#clear-history");
  await app.click("#resume");
  function form(weight) {
    return {
      matches: () => true, dataset: { number: "1" },
      elements: { weight: { value: weight }, reps: { value: "10" }, notes: { value: "" }, pain: { checked: false } }
    };
  }
  app.fire("#exercise-view", "submit", { target: form("40"), submitter: { disabled: false } });
  await app.flush();
  assert.equal(rows.length, 1);
  assert.equal(JSON.parse(store.get("fofisano-local-v2")).sessions.length, 0);
  app.fire("#exercise-view", "submit", { target: form("41"), submitter: { disabled: false } });
  await app.flush();
  const saved = JSON.parse(store.get("fofisano-local-v2"));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].weight, 40);
  assert.equal(rows[1].weight, 41);
  assert.equal(saved.sessions.length, 1);
  assert.equal(saved.archivedSessions.length, 0);
});

test("si falla la lectura o el almacenamiento no se confirma ni aplica el corte", async () => {
  const app = fixture();
  await app.connect();
  const initial = app.store.get("fofisano-local-v2");
  app.failConnection(true);
  await app.click("#clear-history");
  assert.match(app.element("#notice").innerHTML, /Sin conexión/);
  assert.equal(app.store.get("fofisano-local-v2"), initial);
  app.failConnection(false);
  app.failStorage(true);
  await app.click("#clear-history");
  assert.match(app.element("#notice").innerHTML, /No se pudo guardar/);
  assert.equal(app.store.get("fofisano-local-v2"), initial);
  app.failStorage(false);
  await app.click("#history-nav");
  assert.match(app.element("#history-content").innerHTML, /40 kg/);
});

test("guardar dos veces la misma serie no crea registros duplicados", async () => {
  const store = fixture().store;
  const local = JSON.parse(store.get("fofisano-local-v2"));
  const active = { ...oldSession, status: "en curso" };
  local.sessions = [active];
  local.session = active;
  store.set("fofisano-local-v2", JSON.stringify(local));
  const rows = [];
  const app = fixture(store, rows);
  app.allowSaves(true);
  await app.connect();
  await app.click("#resume");
  const form = {
    matches: () => true, dataset: { number: "1" },
    elements: { weight: { value: "40" }, reps: { value: "10" }, notes: { value: "" }, pain: { checked: false } }
  };
  app.fire("#exercise-view", "submit", { target: form, submitter: { disabled: false } });
  app.fire("#exercise-view", "submit", { target: form, submitter: { disabled: false } });
  await app.flush();
  assert.equal(rows.length, 1);
  app.fire("#exercise-view", "submit", { target: form, submitter: { disabled: false } });
  await app.flush();
  assert.equal(rows.length, 1);
  assert.equal(app.actions.filter(action => action === "saveSet").length, 1);
});

test("un fallo de red muestra el error junto a la serie y permite reintentar", async () => {
  const store = fixture().store;
  const local = JSON.parse(store.get("fofisano-local-v2"));
  const active = { ...oldSession, status: "en curso" };
  local.sessions = [active];
  local.session = active;
  store.set("fofisano-local-v2", JSON.stringify(local));
  const rows = [];
  const app = fixture(store, rows);
  app.allowSaves(true);
  await app.connect();
  await app.click("#resume");
  const form = {
    matches: () => true, dataset: { number: "1" },
    elements: { weight: { value: "40" }, reps: { value: "10" }, notes: { value: "" }, pain: { checked: false } }
  };
  app.failConnection(true);
  app.fire("#exercise-view", "submit", { target: form, submitter: { disabled: false } });
  await app.flush();
  assert.match(app.element("#exercise-feedback").textContent, /No se pudo confirmar/);
  assert.match(app.element("#connection-state").innerHTML, /Sin conexión/);
  assert.equal(rows.length, 0);
  app.failConnection(false);
  app.fire("#exercise-view", "submit", { target: form, submitter: { disabled: false } });
  await app.flush();
  assert.equal(rows.length, 1);
  assert.match(app.element("#exercise-view").innerHTML, /Serie guardada en Google Sheets/);
});

test("calistenia permite elegir material y ejercicios sin habilitar tirones restringidos", async () => {
  const store = fixture().store;
  const local = JSON.parse(store.get("fofisano-local-v2"));
  local.profile.equipment = ["máquina"];
  local.sessions = [];
  store.set("fofisano-local-v2", JSON.stringify(local));
  const app = fixture(store, []);
  await app.connect();
  const button = { dataset: { type: "Calistenia" }, disabled: false };
  app.fire("#training-types", "click", { target: { closest: () => button } });
  await app.flush();
  assert.match(app.element("#calisthenics-list").innerHTML, /Flexiones clásicas/);
  assert.doesNotMatch(app.element("#calisthenics-list").innerHTML, /Fondos en paralelas|Dominadas|Remo invertido/);
  app.element("#calisthenics-equipment").checkedItems = [{ value: "paralelas" }, { value: "barra de dominadas" }];
  app.fire("#calisthenics-equipment", "change");
  assert.match(app.element("#calisthenics-list").innerHTML, /Fondos en paralelas/);
  assert.doesNotMatch(app.element("#calisthenics-list").innerHTML, /Dominadas|Remo invertido/);
  app.element('input[name="calis-size"]:checked').value = "6";
  app.element("#calisthenics-list").checkedItems = ["Fondos en paralelas", "Flexiones clásicas", "Flexiones diamante", "Pike push-ups", "Plancha", "Dead bug"].map(value => ({ value }));
  app.fire("#calisthenics-form", "submit");
  await app.flush();
  const saved = JSON.parse(store.get("fofisano-local-v2"));
  assert.equal(saved.session.type, "Calistenia");
  assert.equal(saved.session.exercises.length, 6);
  assert.ok(saved.session.exercises.some(ex => ex.name === "Fondos en paralelas"));
  assert.match(app.element("#exercise-view").innerHTML, /Lastre adicional/);
  assert.doesNotMatch(app.element("#exercise-view").innerHTML, /Ejercicio restringido/);
});

test("el botón genera sesiones aleatorias con el tamaño elegido", async () => {
  for (const size of [6, 8, 10]) {
    const store = fixture().store;
    const local = JSON.parse(store.get("fofisano-local-v2"));
    local.sessions = [];
    store.set("fofisano-local-v2", JSON.stringify(local));
    const app = fixture(store, []);
    await app.connect();
    app.fire("#training-types", "click", { target: { closest: () => ({ dataset: { type: "Calistenia" } }) } });
    await app.flush();
    app.element('input[name="calis-size"]:checked').value = String(size);
    await app.click("#generate-calisthenics");
    const session = JSON.parse(store.get("fofisano-local-v2")).session;
    assert.equal(session.exercises.length, size);
    assert.equal(new Set(session.exercises.map(ex => ex.name)).size, size);
    assert.ok(session.exercises.every(ex => !/dominadas|remo/i.test(ex.name)));
    assert.match(app.element("#exercise-view").innerHTML, /CAMBIAR EJERCICIO/);
    assert.match(app.element("#exercise-view").innerHTML, /No puedo realizarlo/);
  }
});

test("informa junto al generador si faltan ejercicios y evita crear sesiones duplicadas", async () => {
  const store = fixture().store;
  const local = JSON.parse(store.get("fofisano-local-v2"));
  local.sessions = [];
  local.profile.restricted = ["Plancha", "Plancha lateral", "Dead bug", "Flexiones clásicas", "Flexiones diamante", "Pike push-ups"];
  store.set("fofisano-local-v2", JSON.stringify(local));
  const app = fixture(store, []);
  await app.connect();
  app.fire("#training-types", "click", { target: { closest: () => ({ dataset: { type: "Calistenia" } }) } });
  await app.flush();
  app.element('input[name="calis-size"]:checked').value = "10";
  await app.click("#generate-calisthenics");
  assert.match(app.element("#calisthenics-feedback").textContent, /Solo hay .* ejercicios disponibles/);
  assert.equal(JSON.parse(store.get("fofisano-local-v2")).session, null);
  app.element('input[name="calis-size"]:checked').value = "6";
  app.fire("#generate-calisthenics", "click");
  app.fire("#generate-calisthenics", "click");
  await app.flush();
  assert.equal(JSON.parse(store.get("fofisano-local-v2")).sessions.length, 1);
});

test("cada modalidad abre el generador y personalizado permite filtrar y seleccionar manualmente", async () => {
  for (const type of ["Tren superior", "Tren inferior", "Full Body", "Cardio", "Calistenia", "Personalizado"]) {
    const store = fixture().store;
    const local = JSON.parse(store.get("fofisano-local-v2"));
    local.sessions = [];
    store.set("fofisano-local-v2", JSON.stringify(local));
    const app = fixture(store, []);
    await app.connect();
    app.element("#custom-muscles").checkedItems = ["Pecho", "Hombros", "Tríceps"].map(value => ({ value }));
    app.fire("#training-types", "click", { target: { closest: () => ({ dataset: { type } }) } });
    await app.flush();
    assert.equal(app.element("#setup-title").textContent, type);
    app.element('input[name="calis-size"]:checked').value = "6";
    await app.click("#generate-calisthenics");
    const session = JSON.parse(store.get("fofisano-local-v2")).session;
    assert.equal(session.type, type);
    assert.equal(session.exercises.length, 6);
    assert.match(app.element("#exercise-view").innerHTML, /CAMBIAR EJERCICIO/);
    if (type === "Personalizado") assert.ok(session.exercises.every(ex => session.selectedMuscles.includes(ex.muscle)));
  }
  const store = fixture().store;
  const local = JSON.parse(store.get("fofisano-local-v2"));
  local.sessions = [];
  store.set("fofisano-local-v2", JSON.stringify(local));
  const app = fixture(store, []);
  await app.connect();
  app.element("#custom-muscles").checkedItems = [{ value: "Pecho" }, { value: "Hombros" }];
  app.fire("#training-types", "click", { target: { closest: () => ({ dataset: { type: "Personalizado" } }) } });
  await app.flush();
  app.element('input[name="calis-size"]:checked').value = "6";
  app.element("#calisthenics-list").checkedItems = [{ value: "Press de pecho en máquina" }];
  app.fire("#calisthenics-form", "submit");
  await app.flush();
  assert.match(app.element("#calisthenics-feedback").textContent, /exactamente 6/);
  const names = ["Press de pecho en máquina", "Press inclinado con mancuernas", "Peck Deck", "Press hombro en máquina", "Elevaciones laterales", "Press inclinado en máquina"];
  app.element("#calisthenics-list").checkedItems = names.map(value => ({ value }));
  app.fire("#calisthenics-form", "submit");
  await app.flush();
  assert.deepEqual(JSON.parse(store.get("fofisano-local-v2")).session.exercises.map(ex => ex.name), names);
});

test("sustituye sin repetir, permite elegir otro grupo y conserva descartes al recargar", async () => {
  const store = fixture().store;
  const local = JSON.parse(store.get("fofisano-local-v2"));
  const active = { ...oldSession, type: "Calistenia", status: "en curso", calisEquipment: ["peso corporal", "apoyo elevado"], exercises: [
    { name: "Flexiones clásicas", muscle: "Pecho", sets: 3, reps: "8-15", rest: 60, calisthenics: true, unit: "repeticiones" },
    { name: "Plancha", muscle: "Abdominales", sets: 3, reps: "30-45 s", rest: 60, calisthenics: true, unit: "segundos" }
  ] };
  local.sessions = [active];
  local.session = active;
  store.set("fofisano-local-v2", JSON.stringify(local));
  const rows = [];
  const app = fixture(store, rows);
  await app.connect();
  await app.click("#resume");
  function replace(targetApp, muscle) {
    targetApp.fire("#exercise-view", "click", { target: { closest(selector) {
      if (muscle && selector === "button[data-replacement-muscle]") return { dataset: { replacementMuscle: muscle } };
      return !muscle && selector === "button[data-replace]" ? {} : null;
    } } });
  }
  replace(app);
  let saved = JSON.parse(store.get("fofisano-local-v2")).session;
  assert.equal(saved.exercises[0].name, "Flexiones inclinadas");
  assert.deepEqual(saved.discardedExercises, ["Flexiones clásicas"]);
  const reloaded = fixture(store, rows);
  await reloaded.connect();
  await reloaded.click("#resume");
  replace(reloaded);
  assert.match(reloaded.element("#replacement-feedback").innerHTML, /Elige otro grupo/);
  replace(reloaded, "Tríceps");
  saved = JSON.parse(store.get("fofisano-local-v2")).session;
  assert.equal(saved.exercises[0].name, "Flexiones diamante");
  assert.deepEqual(saved.discardedExercises, ["Flexiones clásicas", "Flexiones inclinadas"]);
  await reloaded.click("#history-nav");
  assert.doesNotMatch(reloaded.element("#history-content").innerHTML, /Flexiones clásicas|Flexiones inclinadas/);
  assert.equal(rows.length, 0);
  assert.ok([...app.actions, ...reloaded.actions].every(action => action === "bootstrap"));
});

test("sustituye series guardadas solo con confirmación y mantiene su corrección en el historial", async () => {
  const store = fixture().store;
  const local = JSON.parse(store.get("fofisano-local-v2"));
  const active = { ...oldSession, type: "Tren superior", status: "en curso", exercises: [
    { name: "Press de pecho en máquina", muscle: "Pecho", sets: 3, reps: "8-12", rest: 90 }
  ] };
  local.sessions = [active];
  local.session = active;
  store.set("fofisano-local-v2", JSON.stringify(local));
  const rows = [{ ...oldRow, exercise: "Press de pecho en máquina", sessionId: active.id, pain: false, notes: "" }];
  const original = JSON.stringify(rows[0]);
  const app = fixture(store, rows);
  app.allowSaves(true);
  await app.connect();
  await app.click("#resume");
  const target = { closest: selector => selector === "button[data-replace]" ? {} : null };
  app.confirm(false);
  app.fire("#exercise-view", "click", { target });
  assert.equal(JSON.parse(store.get("fofisano-local-v2")).session.exercises[0].name, "Press de pecho en máquina");
  app.confirm(true);
  app.fire("#exercise-view", "click", { target });
  let saved = JSON.parse(store.get("fofisano-local-v2")).session;
  assert.notEqual(saved.exercises[0].name, "Press de pecho en máquina");
  assert.equal(saved.retiredExercises[0].name, "Press de pecho en máquina");
  assert.equal(JSON.stringify(rows[0]), original);
  await app.click("#history-nav");
  assert.match(app.element("#history-content").innerHTML, /Corregir Press de pecho en máquina/);
  app.fire("#history-content", "click", { target: { closest: () => ({ dataset: { id: active.id, review: "Press de pecho en máquina" } }) } });
  assert.match(app.element("#exercise-view").innerHTML, /EJERCICIO RETIRADO/);
  const form = { matches: () => true, dataset: { number: "1" },
    elements: { weight: { value: "45" }, reps: { value: "10" }, notes: { value: "" }, pain: { checked: false } } };
  app.fire("#exercise-view", "submit", { target: form, submitter: { disabled: false } });
  await app.flush();
  assert.equal(rows.length, 2);
  assert.equal(rows[1].exercise, "Press de pecho en máquina");
  assert.equal(rows[1].weight, 45);
  assert.equal(JSON.stringify(rows[0]), original);

  const pendingLocal = { ...local, drafts: { "Press de pecho en máquina|1": { pending: { operationId: "pending" } } } };
  store.set("fofisano-local-v2", JSON.stringify(pendingLocal));
  const pendingApp = fixture(store, []);
  await pendingApp.connect();
  await pendingApp.click("#resume");
  pendingApp.fire("#exercise-view", "click", { target });
  assert.match(pendingApp.element("#replacement-feedback").textContent, /guardado sin confirmar/);
});

test("un borrador editado conserva la operación incierta y no permite sustituir ni guardar otros datos", async () => {
  const store = fixture().store;
  const local = JSON.parse(store.get("fofisano-local-v2"));
  const active = { ...oldSession, status: "en curso" };
  const pending = { sessionId: active.id, operationId: "33333333-3333-4333-8333-333333333333",
    date: active.date, exercise: "Press hombro en máquina", number: 1, weight: 40, reps: 10, notes: "", pain: false };
  local.sessions = [active];
  local.session = active;
  local.drafts = { "Press hombro en máquina|1": { weight: "40", reps: "10", notes: "", pain: false, pending } };
  store.set("fofisano-local-v2", JSON.stringify(local));
  const app = fixture(store, []);
  app.allowSaves(true);
  await app.connect();
  await app.click("#resume");
  const form = { matches: () => true, dataset: { number: "1" }, querySelector: () => null,
    elements: { weight: { value: "45" }, reps: { value: "10" }, notes: { value: "" }, pain: { checked: false } } };
  app.fire("#exercise-view", "input", { target: { closest: () => form } });
  assert.equal(JSON.parse(store.get("fofisano-local-v2")).drafts["Press hombro en máquina|1"].pending.operationId, pending.operationId);
  app.fire("#exercise-view", "click", { target: { closest: selector => selector === "button[data-replace]" ? {} : null } });
  assert.match(app.element("#replacement-feedback").textContent, /guardado sin confirmar/);
  app.fire("#exercise-view", "submit", { target: form, submitter: { disabled: false } });
  await app.flush();
  assert.match(app.element("#exercise-feedback").textContent, /guardado sin confirmar/);
  assert.equal(app.rows.length, 0);
  assert.match(app.element("#exercise-view").innerHTML, /Restablecer datos del guardado pendiente/);
  app.rows.push({ ...pending, row: 2, weightDisplay: "40" });
  app.fire("#exercise-view", "click", { target: { closest: selector => selector === "button[data-restore-pending]" ? {} : null } });
  const restored = JSON.parse(store.get("fofisano-local-v2")).drafts["Press hombro en máquina|1"];
  assert.equal(restored.weight, "40");
  assert.equal(restored.pending.operationId, pending.operationId);
  form.elements.weight.value = restored.weight;
  app.fire("#exercise-view", "submit", { target: form, submitter: { disabled: false } });
  await app.flush();
  assert.equal(app.rows.length, 1);
  assert.equal(app.rows[0].operationId, pending.operationId);
});

test("restablece las observaciones y asistencia de calistenia para reintentar sin duplicados", async () => {
  const store = fixture().store;
  const local = JSON.parse(store.get("fofisano-local-v2"));
  const active = { ...oldSession, type: "Calistenia", status: "en curso", calisEquipment: ["peso corporal"], exercises: [
    { name: "Plancha", muscle: "Abdominales", sets: 3, reps: "30-45 s", rest: 60, calisthenics: true, unit: "segundos" }
  ] };
  const pending = { sessionId: active.id, operationId: "33333333-3333-4333-8333-333333333333", date: active.date,
    exercise: "Plancha", number: 1, weight: 5, reps: 45, notes: '[CALISTENIA_V1] {"unit":"segundos","assistance":"banda media"}\nNota original', pain: true };
  local.sessions = [active];
  local.session = active;
  local.drafts = { "Plancha|1": { weight: "2", reps: "30", notes: "editada", assistance: "", pain: false, pending } };
  store.set("fofisano-local-v2", JSON.stringify(local));
  const rows = [{ ...pending, row: 2, weightDisplay: "5" }];
  const app = fixture(store, rows);
  app.allowSaves(true);
  await app.connect();
  await app.click("#resume");
  app.fire("#exercise-view", "click", { target: { closest: selector => selector === "button[data-restore-pending]" ? {} : null } });
  const draft = JSON.parse(store.get("fofisano-local-v2")).drafts["Plancha|1"];
  assert.equal(draft.notes, "Nota original");
  assert.equal(draft.assistance, "banda media");
  assert.equal(draft.pain, true);
  const form = { matches: () => true, dataset: { number: "1" }, elements: {
    weight: { value: draft.weight }, reps: { value: draft.reps }, notes: { value: draft.notes },
    assistance: { value: draft.assistance }, pain: { checked: draft.pain }
  } };
  app.fire("#exercise-view", "submit", { target: form, submitter: { disabled: false } });
  await app.flush();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].operationId, pending.operationId);
});

test("informa si no hay alternativas y revierte el cambio si falla el almacenamiento", async () => {
  const store = fixture().store;
  const local = JSON.parse(store.get("fofisano-local-v2"));
  const active = { ...oldSession, type: "Calistenia", status: "en curso", calisEquipment: ["peso corporal", "apoyo elevado"], exercises: [
    { name: "Flexiones clásicas", muscle: "Pecho", sets: 3, reps: "8-15", rest: 60, calisthenics: true, unit: "repeticiones" }
  ] };
  local.sessions = [active];
  local.session = active;
  store.set("fofisano-local-v2", JSON.stringify(local));
  const target = { closest: selector => selector === "button[data-replace]" ? {} : null };
  const app = fixture(store, []);
  await app.connect();
  await app.click("#resume");
  app.failStorage(true);
  app.fire("#exercise-view", "click", { target });
  assert.match(app.element("#replacement-feedback").textContent, /No se pudo guardar/);
  assert.match(app.element("#exercise-view").innerHTML, /Flexiones clásicas/);
  assert.equal(JSON.parse(store.get("fofisano-local-v2")).session.exercises[0].name, "Flexiones clásicas");

  const restrictedLocal = JSON.parse(store.get("fofisano-local-v2"));
  restrictedLocal.profile.restricted = ["Flexiones inclinadas", "Flexiones diamante", "Pike push-ups", "Sentadillas con peso corporal", "Zancadas", "Sentadilla búlgara", "Puente de glúteos", "Elevaciones de gemelos", "Plancha", "Plancha lateral", "Elevaciones de rodillas", "Elevaciones de piernas", "Dead bug"];
  store.set("fofisano-local-v2", JSON.stringify(restrictedLocal));
  const restricted = fixture(store, []);
  await restricted.connect();
  await restricted.click("#resume");
  restricted.fire("#exercise-view", "click", { target });
  assert.match(restricted.element("#replacement-feedback").textContent, /No quedan alternativas/);
  assert.equal(JSON.parse(store.get("fofisano-local-v2")).session.exercises[0].name, "Flexiones clásicas");
});

test("guarda segundos, repeticiones, lastre y asistencia y recupera la serie anterior", async () => {
  const store = fixture().store;
  const local = JSON.parse(store.get("fofisano-local-v2"));
  const active = { ...oldSession, type: "Calistenia", status: "en curso", calisEquipment: ["peso corporal"], exercises: [
    { name: "Plancha", muscle: "Abdominales", sets: 3, reps: "30-45 s", rest: 60, calisthenics: true, unit: "segundos" },
    { name: "Flexiones clásicas", muscle: "Pecho", sets: 3, reps: "8-15", rest: 60, calisthenics: true, unit: "repeticiones" }
  ] };
  local.sessions = [active];
  local.session = active;
  store.set("fofisano-local-v2", JSON.stringify(local));
  const rows = [];
  const app = fixture(store, rows);
  app.allowSaves(true);
  await app.connect();
  await app.click("#resume");
  assert.equal(app.element("#timer-seconds").value, 60);
  assert.match(app.element("#exercise-view").innerHTML, /Segundos/);
  function form(number, reps, weight, assistance, notes = "") {
    return { matches: () => true, dataset: { number: String(number) }, elements: {
      reps: { value: reps }, weight: { value: weight }, assistance: { value: assistance },
      notes: { value: notes }, pain: { checked: false }
    } };
  }
  app.fire("#exercise-view", "submit", { target: form(1, "45", "", "banda media", "Controlado"), submitter: { disabled: false } });
  await app.flush();
  assert.equal(rows[0].weight, 0);
  assert.equal(rows[0].reps, 45);
  assert.match(rows[0].notes, /"unit":"segundos"/);
  assert.match(rows[0].notes, /"assistance":"banda media"/);
  app.fire("#exercise-view", "click", { target: { closest: () => ({ dataset: { series: "2" } }) } });
  assert.match(app.element("#exercise-view").innerHTML, /Serie anterior: 45 segundos/);
  await app.click("#next");
  assert.match(app.element("#exercise-view").innerHTML, /Repeticiones/);
  app.fire("#exercise-view", "submit", { target: form(1, "12", "5", ""), submitter: { disabled: false } });
  await app.flush();
  assert.equal(rows[1].weight, 5);
  assert.equal(rows[1].reps, 12);
  await app.click("#history-nav");
  assert.match(app.element("#history-content").innerHTML, /45 segundos/);
  assert.match(app.element("#history-content").innerHTML, /Asistencia: banda media/);
  assert.match(app.element("#history-content").innerHTML, /5 kg de lastre/);
  assert.doesNotMatch(app.element("#history-content").innerHTML, /CALISTENIA_V1/);
});

test("precarga las series anteriores sin sobrescribir borradores ni guardar datos automáticamente", async () => {
  const store = fixture().store;
  const local = JSON.parse(store.get("fofisano-local-v2"));
  const active = { ...oldSession, id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", status: "en curso" };
  local.sessions = [active]; local.session = active;
  store.set("fofisano-local-v2", JSON.stringify(local));
  const rows = [12, 10, 8].map((reps, index) => ({ ...oldRow, row: index + 2, date: "2025-01-01T10:00:00Z",
    exercise: "Press hombro máquina", sessionId: oldSession.id, number: index + 1, weight: 40, reps, pain: false }));
  const original = JSON.stringify(rows);
  const app = fixture(store, rows);
  await app.connect(); await app.click("#resume");
  let html = app.element("#exercise-view").innerHTML;
  assert.match(html, /Anterior: <strong>40 kg × 12 repeticiones/);
  assert.match(html, /3 series identificadas · Serie 1/);
  assert.match(html, /name="weight"[^>]*value="40"/);
  assert.match(html, /name="reps"[^>]*value="12"/);
  app.fire("#exercise-view", "click", { target: { closest: () => ({ dataset: { series: "2" } }) } });
  assert.match(app.element("#exercise-view").innerHTML, /name="reps"[^>]*value="10"/);
  const form = { dataset: { number: "2" }, querySelector: () => null, elements: {
    weight: { value: "42.5" }, reps: { value: "9" }, notes: { value: "" }, pain: { checked: false }
  } };
  app.fire("#exercise-view", "input", { target: { closest: () => form } });
  assert.match(app.element("#set-comparison").textContent, /Actual: 42,5 kg × 9 repeticiones · Cambio sin guardar: \+2,5 kg · -1 rep/);
  app.fire("#exercise-view", "click", { target: { closest: () => ({ dataset: { series: "3" } }) } });
  assert.match(app.element("#exercise-view").innerHTML, /name="reps"[^>]*value="8"/);
  app.fire("#exercise-view", "click", { target: { closest: () => ({ dataset: { series: "2" } }) } });
  html = app.element("#exercise-view").innerHTML;
  assert.match(html, /name="weight"[^>]*value="42.5"/);
  assert.match(html, /name="reps"[^>]*value="9"/);
  assert.equal(JSON.stringify(rows), original);
  assert.ok(app.actions.every(action => action === "bootstrap"));
});

test("calistenia y cardio recuperan unidades fiables, lastre y distancia sin modificar la hoja", async () => {
  const store = fixture().store, local = JSON.parse(store.get("fofisano-local-v2"));
  const active = { ...oldSession, id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", status: "en curso", exercises: [
    { name: "Plancha", muscle: "Abdominales", sets: 3, reps: "30-45 s", rest: 60, calisthenics: true, unit: "segundos" },
    { name: "Cinta de correr", muscle: "Cardio", sets: 1, reps: "20 min", rest: 0 },
    { name: "Press de pecho en máquina", muscle: "Pecho", sets: 3, reps: "8-12", rest: 90 }
  ] };
  local.sessions = [active]; local.session = active;
  store.set("fofisano-local-v2", JSON.stringify(local));
  const rows = [
    { ...oldRow, row: 2, date: "2025-01-01T10:00:00Z", exercise: "Plancha", sessionId: oldSession.id, weight: 0, reps: 45,
      notes: '[CALISTENIA_V1] {"unit":"segundos","assistance":""}\n', pain: false },
    { ...oldRow, row: 3, date: "2025-01-01T10:00:00Z", exercise: "Cinta de correr", sessionId: oldSession.id, weight: 0, reps: 20,
      notes: '[CARDIO_V1] {"distance":2.5}\nCaminata', pain: false }
  ];
  const original = JSON.stringify(rows), app = fixture(store, rows);
  app.allowSaves(true);
  await app.connect(); await app.click("#resume");
  let html = app.element("#exercise-view").innerHTML;
  assert.match(html, /Anterior: <strong>45 segundos/);
  assert.match(html, /name="weight"[^>]*value=""/);
  assert.match(html, /name="reps"[^>]*value="45"/);
  await app.click("#next");
  html = app.element("#exercise-view").innerHTML;
  assert.match(html, /Anterior: <strong>20 minutos × 2,5 km/);
  assert.match(html, /name="distance"[^>]*value="2.5"/);
  assert.doesNotMatch(html, /Peso \(kg\)/);
  const form = { matches: () => true, dataset: { number: "1" }, elements: {
    weight: { value: "0" }, reps: { value: "25" }, distance: { value: "3.2" }, notes: { value: "Ritmo suave" }, pain: { checked: false }
  } };
  app.fire("#exercise-view", "submit", { target: form, submitter: { disabled: false } });
  await app.flush();
  assert.equal(rows[2].weight, 0);
  assert.equal(rows[2].reps, 25);
  assert.match(rows[2].notes, /"distance":3.2/);
  assert.equal(JSON.stringify(rows.slice(0, 2)), original);
  await app.click("#next");
  html = app.element("#exercise-view").innerHTML;
  assert.match(html, /Sin registros anteriores/);
  assert.match(html, /name="weight"[^>]*value=""/);
  assert.match(html, /name="reps"[^>]*value=""/);
  await app.click("#history-nav");
  assert.match(app.element("#history-content").innerHTML, /25 minutos · 3.2 km/);
  assert.doesNotMatch(app.element("#history-content").innerHTML, /CARDIO_V1/);
});

test("cardio recupera un guardado incierto con su distancia y sin duplicados", async () => {
  const store = fixture().store, local = JSON.parse(store.get("fofisano-local-v2"));
  const active = { ...oldSession, status: "en curso", type: "Cardio", exercises: [
    { name: "Cinta de correr", muscle: "Cardio", sets: 1, reps: "20 min", rest: 0 }
  ] };
  local.sessions = [active]; local.session = active;
  store.set("fofisano-local-v2", JSON.stringify(local));
  const rows = [], app = fixture(store, rows);
  app.allowSaves(true);
  await app.connect(); await app.click("#resume");
  const form = { matches: () => true, dataset: { number: "1" }, elements: {
    weight: { value: "0" }, reps: { value: "20" }, distance: { value: "2.5" }, notes: { value: "Suave" }, pain: { checked: false }
  } };
  app.loseNextSave();
  app.fire("#exercise-view", "submit", { target: form, submitter: { disabled: false } });
  await app.flush();
  assert.equal(rows.length, 1);
  form.elements.distance.value = "3";
  app.fire("#exercise-view", "submit", { target: form, submitter: { disabled: false } });
  await app.flush();
  assert.match(app.element("#exercise-feedback").textContent, /guardado sin confirmar/);
  app.fire("#exercise-view", "click", { target: { closest: selector => selector === "button[data-restore-pending]" ? {} : null } });
  const draft = JSON.parse(store.get("fofisano-local-v2")).drafts["Cinta de correr|1"];
  assert.equal(draft.distance, "2.5");
  assert.equal(draft.notes, "Suave");
  form.elements.distance.value = draft.distance;
  app.fire("#exercise-view", "submit", { target: form, submitter: { disabled: false } });
  await app.flush();
  assert.equal(rows.length, 1);
  assert.match(rows[0].notes, /"distance":2.5/);
});

test("HIIT recupera solo ejercicios confirmados y tiempos del último resumen", async () => {
  const summary = { duration: 500, interrupted: true, circuits: [{
    exercises: ["Plancha", "Dead bug", "Zancadas", "Flexiones clásicas"], rounds: 2, work: 35, rest: 17, roundRest: 50
  }], completed: [{ circuit: 0, round: 0, slot: 0, name: "Plancha" }], pain: [], notes: "" };
  const rows = [{ ...oldRow, row: 2, date: "2025-01-01T10:00:00Z", sessionId: oldSession.id,
    exercise: "HIIT · sesión", notes: "[HIIT1:1/1]\n" + JSON.stringify(summary), pain: false }];
  const app = fixture(new Map(), rows);
  await app.connect();
  app.fire("#training-types", "click", { target: { closest: () => ({ dataset: { type: "HIIT" } }) } });
  await app.flush();
  assert.match(app.element("#hiit-previous").textContent, /trabajo 35 s · descanso 17 s · confirmados: Plancha/);
  const html = app.element("#hiit-circuits").innerHTML;
  assert.match(html, /hiit-exercise-row"><span>Plancha/);
  assert.doesNotMatch(html, /hiit-exercise-row"><span>Dead bug/);
  assert.match(html, /data-hiit-field="work"[^>]*value="35"/);
  assert.match(html, /data-hiit-field="rest"[^>]*value="17"/);
});

test("al sustituir se precarga el historial del ejercicio nuevo sin copiar molestias", async () => {
  const store = fixture().store, local = JSON.parse(store.get("fofisano-local-v2"));
  const active = { ...oldSession, id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", status: "en curso", type: "Calistenia",
    calisEquipment: ["peso corporal", "apoyo elevado"], exercises: [
      { name: "Flexiones clásicas", muscle: "Pecho", sets: 3, reps: "8-15", rest: 60, calisthenics: true, unit: "repeticiones" }
    ] };
  local.sessions = [active]; local.session = active;
  store.set("fofisano-local-v2", JSON.stringify(local));
  const rows = [{ ...oldRow, row: 2, date: "2025-01-01T10:00:00Z", sessionId: oldSession.id, exercise: "Flexiones inclinadas",
    weight: 5, reps: 12, notes: '[CALISTENIA_V1] {"unit":"repeticiones","assistance":"banda"}\n', pain: false }];
  const app = fixture(store, rows);
  await app.connect(); await app.click("#resume");
  assert.match(app.element("#exercise-view").innerHTML, /Sin registros anteriores/);
  app.fire("#exercise-view", "click", { target: { closest: selector => selector === "button[data-replace]" ? {} : null } });
  const html = app.element("#exercise-view").innerHTML;
  assert.match(html, /Flexiones inclinadas/);
  assert.match(html, /Anterior: <strong>5 kg de lastre × 12 repeticiones × asistencia: banda/);
  assert.match(html, /name="weight"[^>]*value="5"/);
  assert.match(html, /name="reps"[^>]*value="12"/);
  assert.match(html, /name="assistance"[^>]*value="banda"/);
  assert.doesNotMatch(html, /name="pain" type="checkbox" checked/);
  assert.equal(rows.length, 1);
});

test("la memoria de invitado usa la serie ficticia sin consultar datos personales ni la API", async () => {
  const store = fixture().store, original = store.get("fofisano-local-v2");
  const app = fixture(store, [{ ...oldRow }]);
  await app.click("#guest-enter");
  app.element("#calisthenics-list").checkedItems = [
    "Press de pecho en máquina", "Press inclinado con mancuernas", "Peck Deck",
    "Press hombro en máquina", "Elevaciones laterales", "Press inclinado en máquina"
  ].map(value => ({ value }));
  app.element('input[name="calis-size"]:checked').value = "6";
  app.fire("#training-types", "click", { target: { closest: () => ({ dataset: { type: "Tren superior" } }) } });
  await app.flush();
  app.fire("#calisthenics-form", "submit"); await app.flush();
  const html = app.element("#exercise-view").innerHTML;
  assert.match(html, /Anterior: <strong>25 kg × 10 repeticiones/);
  assert.match(html, /name="weight"[^>]*value="25"/);
  assert.deepEqual(app.actions, []);
  assert.equal(store.get("fofisano-local-v2"), original);
});

test("el récord usa solo series completas y no interpreta cargas por lado", async () => {
  const rows = [
    { ...oldRow, row: 2, weight: 100, reps: "", pain: false },
    { ...oldRow, row: 3, weight: 80, reps: 8, notes: "por lado", pain: false },
    { ...oldRow, row: 4, weight: 60, weightDisplay: "60", reps: 10, pain: false },
    { ...oldRow, row: 5, weight: "75,5", weightDisplay: "75,5", reps: 10, pain: false }
  ];
  const app = fixture(new Map(), rows);
  await app.connect();
  await app.click("#history-nav");
  assert.match(app.element("#stats-content").innerHTML, /Récord personal: 75,5 kg × 10/);
  await app.click("#reset-stats");
  await app.click("#history-nav");
  assert.doesNotMatch(app.element("#stats-content").innerHTML, /Récord personal: 75,5 kg/);
});

test("el temporizador permite elegir, iniciar, pausar y reiniciar", async () => {
  const app = fixture();
  app.fire("#timer-presets", "click", { target: { closest: () => ({ dataset: { seconds: "120" } }) } });
  assert.equal(app.element("#timer-display").textContent, "02:00");
  await app.click("#timer-start");
  await app.click("#timer-pause");
  assert.match(app.element("#timer-display").textContent, /^0[12]:\d\d$/);
  await app.click("#timer-stop");
  assert.equal(app.element("#timer-display").textContent, "02:00");
});

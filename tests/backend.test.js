const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { randomUUID } = require("node:crypto");

function createBackend() {
  const cells = [
    ["FECHA", "EJERCICIO", "SERIE", "PESO_KG", "REPETICIONES", "OBSERVACIONES"],
    ["01/02/2025", "Prensa piernas", 1, 125, 10, "sin molestias"],
    ["02/02/2025", "Peso muerto rumano", "", 10, "", "por lado"],
    ["", "Pullover", "", "45-50", "", "referencia"],
    ["fecha desconocida", "Press hombro máquina", "", "", "", "sin carga"],
    ["2026-02-30", "Extensión cuádriceps", "", 85, "", "Molestias: sí"]
  ];
  const sheet = {
    getLastRow: () => cells.length,
    getRange(row, column, height, width) {
      assert.equal(column, 1);
      assert.equal(width, 6);
      const read = () => cells.slice(row - 1, row - 1 + height).map(r => r.slice(0, width));
      return {
        getValues: read,
        getDisplayValues: () => read().map(r => r.map(value => value === "" ? "" : String(value)))
      };
    },
    appendRow(row) { assert.equal(row.length, 6); cells.push(row.slice()); }
  };
  let actualSheet = sheet;
  let bookName = "FOFISANO_DEFINITIVO";
  const properties = { API_KEY: "a".repeat(32), SPREADSHEET_ID: "existing-id" };
  const context = {
    PropertiesService: { getScriptProperties: () => ({ getProperty: key => properties[key] }) },
    SpreadsheetApp: { openById: id => { assert.equal(id, "existing-id"); return { getName: () => bookName, getSheetByName: name => { assert.equal(name, "HISTORIAL"); return actualSheet; } }; }, flush() {} },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: "json" }, createTextOutput: text => ({ text, setMimeType() { return this; } }) },
    console: { error() {} }
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync("backend/Code.gs", "utf8"), context);
  const call = (action, data = {}, key = properties.API_KEY) =>
    JSON.parse(context.doPost({ postData: { contents: JSON.stringify({ action, data, key }) } }).text);
  return { call, cells, setSheet(value) { actualSheet = value; }, setBookName(value) { bookName = value; } };
}
const set = {
  sessionId: "11111111-1111-4111-8111-111111111111",
  operationId: "22222222-2222-4222-8222-222222222222",
  date: "2026-11-28T08:00:00.000Z",
  exercise: "Prensa de piernas", number: 2, weight: 130, reps: 8, notes: "controlado", pain: false
};

test("lee las seis columnas sin modificar los registros ni inventar datos", () => {
  const backend = createBackend();
  const before = JSON.stringify(backend.cells);
  assert.equal(backend.call("bootstrap", {}, "wrong").ok, false);
  const result = backend.call("getHistory");
  assert.equal(result.ok, true);
  assert.equal(result.data.history.length, 5);
  assert.equal(result.data.history[1].reps, "");
  assert.equal(result.data.history[1].notes, "por lado");
  assert.equal(result.data.history[2].weight, "45-50");
  assert.equal(result.data.history[3].weight, "");
  assert.equal(result.data.history[4].date, "");
  assert.equal(result.data.history[4].pain, true);
  assert.equal(JSON.stringify(backend.cells), before);
});
test("añade, recupera y consulta evolución preservando filas previas", () => {
  const backend = createBackend();
  const before = JSON.stringify(backend.cells);
  const saved = backend.call("saveSet", { set });
  assert.equal(saved.ok, true);
  assert.equal(backend.cells.length, 7);
  assert.equal(JSON.stringify(backend.cells.slice(0, 6)), before);
  assert.deepEqual(Array.from(backend.cells[6].slice(0, 5)), [set.date, set.exercise, 2, 130, 8]);
  assert.equal(saved.data.notes, "controlado");
  const history = backend.call("getExerciseHistory", { exercise: "Prensa piernas" }).data;
  const evolution = backend.call("getEvolution", { exercise: "Prensa de piernas" }).data;
  assert.equal(history.length, 2);
  assert.equal(evolution[1].weight, 130);
  assert.equal(evolution[1].reps, 8);
  assert.equal(backend.call("getLatest").data["prensa de piernas"].weight, 130);
});
test("reintentos idempotentes y correcciones añadidas, sin sobrescribir", () => {
  const backend = createBackend();
  assert.equal(backend.call("saveSet", { set }).ok, true);
  assert.equal(backend.call("saveSet", { set }).ok, true);
  assert.equal(backend.cells.length, 7);
  assert.equal(backend.call("saveSet", { set: { ...set, weight: 131 } }).ok, false);
  const correction = { ...set, operationId: "33333333-3333-4333-8333-333333333333", weight: 132, pain: true };
  assert.equal(backend.call("saveSet", { set: correction }).ok, true);
  assert.equal(backend.cells.length, 8);
  assert.equal(backend.cells[6][3], 130);
  assert.match(backend.cells[7][5], /Molestias: sí/);
  assert.equal(backend.call("getHistory").data.history[6].pain, true);
});
test("guarda HIIT fragmentado en las seis columnas y conserva la historia al reintentar", () => {
  const context = { window: {}, Math, Date };
  for (const file of ["data.js", "logic.js", "hiit.js"]) vm.runInNewContext(fs.readFileSync(file, "utf8"), context);
  const hiit = context.window.FofisanoHiit;
  const summary = { target: 15, duration: 900, interrupted: false,
    circuits: [{ exercises: ["Plancha", "Dead bug", "Zancadas", "Marcha rápida"], rounds: 2, work: 30, rest: 15 }],
    completed: [{ name: "Plancha", circuit: 0, round: 0, slot: 0 }], pain: ["Zancadas"], notes: "Nota 😀 ".repeat(100) };
  const backend = createBackend();
  const before = JSON.stringify(backend.cells);
  const sessionId = randomUUID();
  const parts = hiit.summaryParts(summary).map((notes, index) => ({ ...set, sessionId, operationId: randomUUID(),
    exercise: "HIIT · sesión", number: index + 1, weight: 0, reps: 0, notes, pain: true }));
  assert.ok(parts.length > 1);
  for (const part of parts) {
    assert.equal(backend.call("saveSet", { set: part }).ok, true);
    assert.equal(backend.call("saveSet", { set: part }).ok, true);
  }
  assert.equal(backend.cells.length, 6 + parts.length);
  assert.equal(JSON.stringify(backend.cells.slice(0, 6)), before);
  const history = backend.call("getHistory").data.history;
  const parsed = hiit.readSummaries(history).get(sessionId);
  assert.equal(parsed.notes, summary.notes);
  assert.equal(parsed.pain[0], "Zancadas");
});
test("rechaza datos incompletos, pestaña ausente o cabeceras inesperadas sin escribir", () => {
  const backend = createBackend();
  const before = JSON.stringify(backend.cells);
  for (const invalid of [{ ...set, weight: null }, { ...set, reps: "" }, { ...set, exercise: "" }, { ...set, number: 0 }, { ...set, date: "2026-02-30T12:00:00Z" }]) {
    assert.equal(backend.call("saveSet", { set: invalid }).ok, false);
  }
  assert.equal(JSON.stringify(backend.cells), before);
  backend.setBookName("Otra hoja");
  assert.equal(backend.call("saveSet", { set }).ok, false);
  assert.equal(JSON.stringify(backend.cells), before);
  backend.setBookName("FOFISANO_DEFINITIVO");
  backend.cells[0][0] = "OTRA";
  assert.equal(backend.call("getHistory").ok, false);
  backend.setSheet(null);
  assert.equal(backend.call("getHistory").ok, false);
});
test("guarda calistenia y segundos sin cambiar columnas ni registros anteriores", () => {
  const backend = createBackend();
  const before = JSON.stringify(backend.cells);
  const notes = '[CALISTENIA_V1] {"unit":"segundos","assistance":"banda media"}\nControlado';
  const calis = { ...set, exercise: "Plancha", weight: 0, reps: 45, notes };
  const result = backend.call("saveSet", { set: calis });
  assert.equal(result.ok, true);
  assert.equal(result.data.notes, notes);
  assert.equal(JSON.stringify(backend.cells.slice(0, 6)), before);
  assert.deepEqual(Array.from(backend.cells[6].slice(0, 5)), [calis.date, "Plancha", 2, 0, 45]);
  assert.equal(backend.cells[6].length, 6);
  assert.equal(backend.call("saveSet", { set: calis }).ok, true);
  assert.equal(backend.cells.length, 7);
});
test("guarda distancia de cardio en observaciones conservando las seis columnas", () => {
  const backend = createBackend();
  const before = JSON.stringify(backend.cells);
  const notes = '[CARDIO_V1] {"distance":2.5}\nRitmo suave';
  const cardio = { ...set, exercise: "Cinta de correr", weight: 0, reps: 20, notes };
  assert.equal(backend.call("saveSet", { set: cardio }).ok, true);
  assert.equal(backend.call("saveSet", { set: cardio }).ok, true);
  const row = backend.call("getHistory").data.history.at(-1);
  assert.equal(row.notes, notes);
  assert.equal(row.reps, 20);
  assert.equal(backend.cells.length, 7);
  assert.equal(backend.cells[6].length, 6);
  assert.equal(JSON.stringify(backend.cells.slice(0, 6)), before);
});

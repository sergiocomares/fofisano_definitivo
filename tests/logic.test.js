const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const context = { window: {}, crypto: { randomUUID: () => "test-id" }, Math, Date };
vm.runInNewContext(fs.readFileSync("logic.js", "utf8"), context);
vm.runInNewContext(fs.readFileSync("data.js", "utf8"), context);
const logic = context.window.FofisanoLogic;

const profile = { goal: "Progresar", equipment: ["máquina"], restricted: ["Jalón amplio"] };
const exercises = [
  { name: "Jalón amplio", muscle: "Espalda", equipment: "máquina", restricted: false, types: ["Tren superior", "Full Body"], secondary: [], sets: 3, reps: "8-12", rest: 90, order: 1 },
  { name: "Press", muscle: "Pecho", equipment: "máquina", restricted: false, types: ["Tren superior", "Full Body"], secondary: [], sets: 3, reps: "8-12", rest: 90, order: 2 },
  { name: "Prensa", muscle: "Piernas", equipment: "máquina", restricted: false, types: ["Tren inferior", "Full Body"], secondary: [], sets: 3, reps: "8-12", rest: 90, order: 3 },
  { name: "Remo", muscle: "Espalda", equipment: "máquina", restricted: true, types: ["Tren superior"], secondary: [], sets: 3, reps: "8-12", rest: 90, order: 4 }
];

test("se excluyen restricciones del perfil, catálogo, dolor y material", () => {
  assert.equal(logic.isAllowed(exercises[0], profile, []), false);
  assert.equal(logic.isAllowed(exercises[3], profile, []), false);
  assert.equal(logic.isAllowed(exercises[1], profile, [{ exercise: "press", pain: true }]), false);
  assert.equal(logic.isAllowed(exercises[1], { ...profile, equipment: [] }, []), false);
  assert.equal(logic.isAllowed(exercises[1], profile, [{ exercise: "press", pain: false }]), true);
});
test("Full Body combina trenes y personalizado no elude restricciones", () => {
  const session = logic.generate("Full Body", exercises, profile, [], [], ["Press", "Prensa"]);
  assert.deepEqual(Array.from(session.exercises, ex => ex.name), ["Press", "Prensa"]);
  assert.throws(() => logic.generate("Personalizado", exercises, profile, [], [], ["Jalón amplio"]), /restringido/);
});
test("una sesión reciente reduce la prioridad del ejercicio repetido", () => {
  const many = Array.from({ length: 7 }, (_, index) => ({
    ...exercises[1], name: "Press " + index, muscle: "Pecho " + index
  }));
  const recent = [{ status: "finalizada", date: "2026-01-01", exercises: [many[0]] }];
  const result = logic.generate("Tren superior", many, profile, recent, []);
  assert.equal(result.exercises.some(ex => ex.name === "Press 0"), false);
});
test("cargas iniciales sin fecha quedan detrás de series y WhatsApp no inventa cargas", () => {
  const history = [
    { exercise: "Press", date: "", weight: 40 },
    { exercise: "Press", date: "2026-01-01T10:00:00.000Z", weight: 42 },
    { exercise: "Press", date: "2026-02-01T10:00:00.000Z", weight: "" }
  ];
  assert.equal(logic.loadText(logic.latestLoads(history).press), "42 kg");
  assert.equal(logic.loadText(), "Sin registro");
  const text = logic.formatWorkout({ type: "Full Body", goal: "Progresar", exercises: [{ name: "Press", sets: 3, reps: "8-12" }, { name: "Prensa", sets: 3, reps: "10" }] }, history);
  assert.match(text, /Press 3x8-12 \(42 kg\)/);
  assert.match(text, /Prensa 3x10$/);
  assert.doesNotMatch(text, /último/i);
});
test("la memoria agrupa por sesión y aplica la última corrección de cada serie", () => {
  const rows = [
    { row: 2, exercise: "Press hombro máquina", date: "2025-01-01", sessionId: "old", number: 1, weight: 20 },
    { row: 3, exercise: "Press hombro en máquina", date: "2026-01-01", sessionId: "last", number: 1, weight: 40 },
    { row: 4, exercise: "Press hombro en máquina", date: "2026-01-01", sessionId: "last", number: 2, weight: 42 },
    { row: 5, exercise: "Press hombro en máquina", date: "2026-01-01", sessionId: "last", number: 1, weight: 45 },
    { row: 6, exercise: "Press hombro en máquina", date: "2027-01-01", sessionId: "current", number: 1, weight: 50 }
  ];
  const memory = logic.previousExercise(rows, "Press hombro en máquina", "current");
  assert.equal(memory.count, 2);
  assert.equal(memory.byNumber.get(1).weight, 45);
  assert.equal(memory.byNumber.get(2).weight, 42);
  const legacy = logic.previousExercise([{ ...rows[0], sessionId: "", number: 1 }], "Press hombro en máquina");
  assert.equal(legacy.count, null);
  assert.equal(legacy.byNumber.size, 0);
  assert.equal(logic.numberValue("45-50"), null);
  assert.equal(logic.numberValue("42,5"), 42.5);
});
test("reconoce nombres históricos, rangos y peso por lado sin inventar repeticiones", () => {
  const history = [
    { exercise: "Prensa piernas", date: "2025-01-01", weight: 125 },
    { exercise: "Extensión cuádriceps", date: "", weight: 85 },
    { exercise: "Press hombro máquina", date: "", weight: 40 },
    { exercise: "Peso muerto rumano", date: "", weight: 10, reps: "", notes: "por lado" },
    { exercise: "Pullover", date: "", weight: "45-50", reps: "" }
  ];
  const latest = logic.latestLoads(history);
  assert.equal(logic.loadText(latest[logic.normalize("Prensa de piernas")]), "125 kg");
  assert.equal(logic.loadText(latest[logic.normalize("Extensión de cuádriceps")]), "85 kg");
  assert.equal(logic.loadText(latest[logic.normalize("Press hombro en máquina")]), "40 kg");
  assert.equal(logic.loadText(latest[logic.normalize("Peso muerto rumano")]), "10 kg por lado");
  assert.equal(logic.loadText(latest[logic.normalize("Pullover en polea")]), "45-50 kg");
  assert.equal(history[3].reps, "");
});
test("el corte por fila oculta registros antiguos incluso sin fecha y admite nuevas correcciones", () => {
  const rows = [
    { row: 2, exercise: "Press", date: "", weight: 40 },
    { row: 3, exercise: "Press", date: "2020-01-01", weight: 42 }
  ];
  assert.equal(logic.lastHistoryRow(rows), 3);
  assert.equal(logic.historyAfter(rows, 3).length, 0);
  rows.push({ row: 4, exercise: "Press", date: "2020-01-01", weight: 43 });
  const visible = logic.historyAfter(rows, 3);
  assert.equal(visible.length, 1);
  assert.equal(logic.loadText(logic.latestLoads(visible).press), "43 kg");
  assert.equal(rows.length, 3);
});
test("ocultar el historial no elimina las restricciones por dolor al generar", () => {
  const painful = [{ exercise: "Press", pain: true }];
  assert.throws(() => logic.generate("Personalizado", exercises, profile, [], [], ["Press"], painful), /restringido/);
});
test("calistenia usa el material elegido, permite selección propia y excluye tirones y dolor", () => {
  const catalog = context.window.FofisanoData.exercises;
  const outdoor = { ...profile, equipment: ["peso corporal"], restricted: [] };
  const selected = ["Flexiones clásicas", "Plancha"];
  const session = logic.generate("Calistenia", catalog, outdoor, [], [], selected);
  assert.deepEqual(Array.from(session.exercises, ex => ex.name).sort(), selected.slice().sort());
  assert.equal(session.exercises.find(ex => ex.name === "Plancha").unit, "segundos");
  assert.throws(() => logic.generate("Calistenia", catalog, outdoor, [], [], ["Fondos en paralelas"]), /no está disponible/);
  const park = { ...outdoor, equipment: ["peso corporal", "paralelas", "barra de dominadas"] };
  assert.equal(logic.generate("Calistenia", catalog, park, [], [], ["Fondos en paralelas"]).exercises[0].name, "Fondos en paralelas");
  for (const name of ["Dominadas pronas", "Dominadas supinas", "Dominadas asistidas", "Remo invertido"]) {
    assert.throws(() => logic.generate("Calistenia", catalog, park, [], [], [name]), /restringido/);
  }
  assert.throws(() => logic.generate("Calistenia", catalog, park, [], [], ["Flexiones clásicas"], [{ exercise: "Flexiones clásicas", pain: true }]), /restringido/);
});
test("calistenia conserva unidad, asistencia y observaciones sin interpretar notas históricas", () => {
  const notes = logic.calisNotesText("segundos", "banda media", "Controlado");
  const details = logic.calisNotes(notes);
  assert.equal(details.unit, "segundos");
  assert.equal(details.assistance, "banda media");
  assert.equal(details.notes, "Controlado");
  assert.equal(logic.loadText({ weight: 0, notes }), "Sin lastre");
  assert.equal(logic.loadText({ weight: 5, notes }), "5 kg de lastre");
  assert.equal(logic.calisNotes("Nota histórica").notes, "Nota histórica");
});
test("el generador de calistenia equilibra grupos disponibles y respeta los tamaños sin repetir", () => {
  const catalog = context.window.FofisanoData.exercises;
  const park = { ...profile, equipment: ["peso corporal"], restricted: [] };
  for (const size of [6, 8, 10]) {
    const session = logic.generate("Calistenia", catalog, park, [], [], [], [], size);
    assert.equal(session.exercises.length, size);
    assert.equal(new Set(session.exercises.map(ex => ex.name)).size, size);
    assert.deepEqual(new Set(session.exercises.map(ex => ex.group)), new Set(["Empuje", "Piernas", "Core"]));
    assert.ok(session.exercises.every(ex => !/dominadas|remo/i.test(ex.name)));
    const counts = Array.from(session.exercises.reduce((map, ex) => map.set(ex.group, (map.get(ex.group) || 0) + 1), new Map()).values());
    assert.ok(Math.max(...counts) - Math.min(...counts) <= 1);
  }
  assert.throws(() => logic.generate("Calistenia", catalog, { ...park, restricted: catalog.map(ex => ex.name) }, [], [], [], [], 6), /Solo hay 0/);
});
test("dos sesiones consecutivas difieren si hay alternativas y los descartes no reaparecen", () => {
  const catalog = context.window.FofisanoData.exercises;
  const park = { ...profile, equipment: ["peso corporal"], restricted: [] };
  const first = logic.generate("Calistenia", catalog, park, [], [], [], [], 6);
  for (let i = 0; i < 20; i++) {
    const next = logic.generate("Calistenia", catalog, park, [first], [], [], [], 6);
    assert.notDeepEqual(Array.from(next.exercises, ex => ex.name).sort(), Array.from(first.exercises, ex => ex.name).sort());
  }
  const discarded = "Flexiones clásicas";
  const session = { type: "Calistenia", exercises: first.exercises, discardedExercises: [discarded] };
  const options = logic.replacementOptions(session, catalog, park, [{ exercise: "Plancha lateral", pain: true }]);
  assert.ok(options.every(ex => ex.name !== discarded && ex.name !== "Plancha lateral"));
  assert.ok(options.every(ex => !first.exercises.some(used => used.name === ex.name)));
  assert.ok(options.every(ex => !ex.restricted));
});
test("todas las modalidades generan 6, 8 y 10 ejercicios compatibles sin duplicados", () => {
  const data = context.window.FofisanoData;
  for (const type of ["Tren superior", "Tren inferior", "Full Body", "Cardio", "Calistenia", "Personalizado"]) {
    const user = type === "Calistenia" ? { ...data.profile, equipment: ["peso corporal"] } : data.profile;
    for (const size of [6, 8, 10]) {
      const session = logic.generate(type, data.exercises, user, [], [], [], [], size);
      assert.equal(session.exercises.length, size, type + " " + size);
      assert.equal(new Set(session.exercises.map(ex => logic.normalize(ex.name))).size, size);
      const source = session.exercises.map(ex => data.exercises.find(item => item.name === ex.name));
      assert.ok(source.every(ex => logic.isAllowed(ex, user, []) && (type === "Personalizado" || ex.types.includes(type))));
      const options = logic.replacementOptions(session, data.exercises, user, [], 0);
      assert.ok(options.length > 0);
      assert.ok(options.every(ex => !session.exercises.some(item => item.name === ex.name)));
      if (type === "Full Body") {
        assert.equal(source.filter(ex => ex.types.includes("Tren superior")).length, size / 2);
        assert.equal(source.filter(ex => ex.types.includes("Tren inferior")).length, size / 2);
      }
    }
  }
});
test("personalizado filtra músculos y rechaza material o tirones no permitidos", () => {
  const data = context.window.FofisanoData;
  const user = data.profile;
  const chosen = ["Pecho", "Hombros", "Tríceps"];
  const session = logic.generate("Personalizado", data.exercises, user, [], [], [], [], 6, chosen);
  assert.ok(session.exercises.every(ex => chosen.includes(ex.muscle)));
  const options = logic.replacementOptions({ ...session, selectedMuscles: chosen }, data.exercises, user, []);
  assert.ok(options.every(ex => chosen.includes(ex.muscle) && logic.isAllowed(ex, user, [])));
  assert.throws(() => logic.generate("Cardio", data.exercises, { ...user, equipment: ["cinta"] }, [], [], [], [], 6), /Solo hay/);
  assert.throws(() => logic.generate("Full Body", data.exercises, { ...user, equipment: ["mancuernas"], restricted: ["Sentadilla goblet"] }, [], [], [], [], 6), /Solo hay|Full Body necesita/);
  const upperOnly = Array.from({ length: 6 }, (_, index) => ({ ...exercises[1], name: "Press " + index }));
  assert.throws(() => logic.generate("Full Body", upperOnly, profile, [], [], [], [], 6), /Full Body necesita/);
  const upper = data.exercises.find(ex => ex.name === "Press de pecho en máquina");
  const lower = data.exercises.filter(ex => ex.types.includes("Tren inferior") && logic.isAllowed(ex, user, [])).slice(0, 5);
  const sessionWithOneUpper = { type: "Full Body", exercises: [upper, ...lower] };
  assert.ok(logic.replacementOptions(sessionWithOneUpper, data.exercises, user, [], 0).every(ex => ex.types.includes("Tren superior")));
});

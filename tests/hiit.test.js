const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const context = { window: {}, Math, Date };
for (const file of ["data.js", "logic.js", "hiit.js"]) vm.runInNewContext(fs.readFileSync(file, "utf8"), context);
const { FofisanoData: data, FofisanoLogic: logic, FofisanoHiit: hiit } = context.window;
const profile = { ...data.profile, restricted: ["Jumping jacks"] };

test("HIIT aleatorio dura exactamente 15 o 20 minutos incluyendo todos los descansos", () => {
  for (const duration of [15, 20]) {
    for (let i = 0; i < 50; i++) {
      const circuit = hiit.randomCircuit(data.exercises, profile, [], duration, false);
      assert.equal(circuit.exercises.length, 5);
      assert.equal(new Set(circuit.exercises).size, 5);
      assert.ok(!circuit.exercises.includes("Jumping jacks"));
      hiit.validate([circuit], data.exercises, profile, [], false);
      const phases = hiit.timeline([circuit], duration === 15 ? 90 : 120, duration === 15 ? 90 : 120);
      assert.equal(phases.reduce((sum, phase) => sum + phase.seconds, 0), duration * 60);
      assert.equal(phases[0].kind, "warmup");
      assert.equal(phases[phases.length - 1].kind, "cooldown");
      assert.equal(phases.filter(phase => phase.kind === "work").length, 15);
      assert.equal(hiit.position(phases, duration * 60000).phase, null);
      assert.equal(hiit.position(phases, 0).phase.kind, "warmup");
    }
  }
});

test("HIIT personalizado valida circuitos, material, dolor y bajo impacto sin imponer duración", () => {
  const options = hiit.available(data.exercises, profile, [], true);
  assert.ok(options.length >= 5);
  assert.ok(options.every(ex => ex.lowImpact && ex.equipment === "peso corporal"));
  const circuit = { exercises: options.slice(0, 4).map(ex => ex.name), work: 35, rest: 10, roundRest: 50, rounds: 2 };
  hiit.validate([circuit, circuit], data.exercises, profile, [], true);
  assert.notEqual(hiit.timeline([circuit, circuit], 90, 90).reduce((n, phase) => n + phase.seconds, 0), 900);
  assert.throws(() => hiit.validate([{ ...circuit, exercises: [circuit.exercises[0], circuit.exercises[0], ...circuit.exercises.slice(1, 3)] }], data.exercises, profile, [], true), /repitas/);
  assert.throws(() => hiit.validate([circuit], data.exercises, profile, [{ exercise: circuit.exercises[0], pain: true }], true), /restringidos/);
  assert.throws(() => hiit.validate([{ ...circuit, rounds: 5 }], data.exercises, profile, [], true), /tiempos y rondas/);
  assert.ok(!logic.availableExercises("Personalizado", data.exercises, profile, []).some(ex => ex.name === "Burpees"));
});

test("HIIT aleatorio cambia el circuito anterior cuando existen alternativas", () => {
  const previous = hiit.randomCircuit(data.exercises, profile, [], 15, false).exercises;
  for (let i = 0; i < 30; i++) {
    const next = hiit.randomCircuit(data.exercises, profile, [], 15, false, previous).exercises;
    assert.ok(next.some(name => !previous.includes(name)));
  }
});

test("los detalles largos de HIIT se recuperan sin perder texto y sus molestias restringen el ejercicio", () => {
  const summary = { duration: 900, interrupted: false, circuits: [{ exercises: ["Sentadillas con peso corporal", "Plancha", "Dead bug", "Zancadas"], rounds: 3, work: 30, rest: 15 }],
    completed: [{ name: "Sentadillas con peso corporal", circuit: 0, round: 1, slot: 0 }], pain: ["Zancadas"], notes: "😀".repeat(300) };
  const parts = hiit.summaryParts(summary);
  assert.ok(parts.length > 1);
  assert.ok(parts.every(part => part.length <= 500));
  const rows = parts.map((notes, i) => ({ sessionId: "session", number: i + 1, exercise: "HIIT · sesión", notes, pain: true }));
  const parsed = hiit.readSummaries(rows).get("session");
  assert.equal(parsed.notes, summary.notes);
  assert.equal(parsed.pain[0], "Zancadas");
  assert.equal(logic.isAllowed(data.exercises.find(ex => ex.name === "Zancadas"), profile, rows), false);
  assert.equal(hiit.readSummaries(rows.slice(1)).size, 0);
  const emptyParts = hiit.summaryParts({ ...summary, circuits: [] });
  const emptyRows = emptyParts.map((notes, i) => ({ sessionId: "empty", number: i + 1, exercise: "HIIT · sesión", notes }));
  assert.equal(hiit.readSummaries(emptyRows).size, 0);
});

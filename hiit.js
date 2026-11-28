(function () {
  "use strict";
  const logic = window.FofisanoLogic;
  const marker = /^\[HIIT1:(\d+)\/(\d+)\]\n/;
  function available(exercises, profile, sets, lowImpact, extraPain = []) {
    const safety = sets.concat(extraPain.map(exercise => ({ exercise, pain: true })));
    return logic.availableExercises("HIIT", exercises, profile, safety).filter(ex => !lowImpact || ex.lowImpact);
  }
  function randomCircuit(exercises, profile, sets, duration, lowImpact, previous = []) {
    if (![15, 20].includes(duration)) throw new Error("Selecciona 15 o 20 minutos.");
    const pool = available(exercises, profile, sets, lowImpact);
    if (pool.length < 5) throw new Error("Se necesitan al menos 5 ejercicios HIIT disponibles sin restricciones.");
    const selected = [];
    const groups = {};
    while (selected.length < 5) {
      const minimum = Math.min(...pool.map(ex => groups[ex.hiitGroup] || 0));
      const options = pool.filter(ex => (groups[ex.hiitGroup] || 0) === minimum);
      const exercise = options[Math.floor(Math.random() * options.length)];
      selected.push(exercise.name);
      groups[exercise.hiitGroup] = (groups[exercise.hiitGroup] || 0) + 1;
      pool.splice(pool.indexOf(exercise), 1);
    }
    const previousNames = new Set(previous.map(logic.normalize));
    if (previousNames.size === selected.length && selected.every(name => previousNames.has(logic.normalize(name))) && pool.length) {
      const pairs = pool.flatMap(ex => selected.map((name, index) => ({ ex, index }))
        .filter(pair => exercises.find(item => item.name === selected[pair.index]).hiitGroup === ex.hiitGroup));
      const choice = pairs.length ? pairs[Math.floor(Math.random() * pairs.length)] :
        { ex: pool[Math.floor(Math.random() * pool.length)], index: Math.floor(Math.random() * selected.length) };
      selected[choice.index] = choice.ex.name;
    }
    return { exercises: selected, work: duration === 15 ? 30 : 40, rest: duration === 15 ? 15 : 20,
      rounds: 3, roundRest: duration === 15 ? 45 : 60 };
  }
  function validate(circuits, exercises, profile, sets, lowImpact) {
    if (!Array.isArray(circuits) || !circuits.length) throw new Error("Añade al menos un circuito.");
    const permitted = new Set(available(exercises, profile, sets, lowImpact).map(ex => logic.normalize(ex.name)));
    circuits.forEach(circuit => {
      if (!Array.isArray(circuit.exercises) || circuit.exercises.length < 4 || circuit.exercises.length > 6)
        throw new Error("Cada circuito debe tener entre 4 y 6 ejercicios.");
      const names = circuit.exercises.map(logic.normalize);
      if (new Set(names).size !== names.length) throw new Error("No repitas ejercicios dentro del mismo circuito.");
      if (names.some(name => !permitted.has(name))) throw new Error("Hay ejercicios restringidos o no disponibles. Revisa el circuito.");
      for (const [key, min, max] of [["work", 10, 300], ["rest", 0, 300], ["roundRest", 0, 300], ["rounds", 2, 4]]) {
        if (!Number.isInteger(circuit[key]) || circuit[key] < min || circuit[key] > max)
          throw new Error("Revisa los tiempos y rondas del circuito.");
      }
    });
  }
  function timeline(circuits, warmup, cooldown) {
    const phases = [];
    const add = (kind, seconds, circuit, round, slot) => {
      if (seconds > 0) phases.push({ kind, seconds, circuit, round, slot });
    };
    add("warmup", warmup);
    circuits.forEach((circuit, ci) => {
      for (let round = 0; round < circuit.rounds; round++) {
        circuit.exercises.forEach((name, slot) => {
          add("work", circuit.work, ci, round, slot);
          if (slot < circuit.exercises.length - 1) add("rest", circuit.rest, ci, round, slot);
        });
        if (round < circuit.rounds - 1 || ci < circuits.length - 1) add("roundRest", circuit.roundRest, ci, round, circuit.exercises.length - 1);
      }
    });
    add("cooldown", cooldown);
    return phases;
  }
  function position(phases, elapsedMs) {
    let remaining = Math.max(0, elapsedMs);
    for (let index = 0; index < phases.length; index++) {
      const length = phases[index].seconds * 1000;
      if (remaining < length) return { index, phase: phases[index], remainingMs: length - remaining };
      remaining -= length;
    }
    return { index: phases.length, phase: null, remainingMs: 0 };
  }
  function summaryParts(summary) {
    const text = JSON.stringify(summary);
    const chunks = [];
    let chunk = "";
    for (const character of text) {
      if (chunk.length + character.length > 450) { chunks.push(chunk); chunk = ""; }
      chunk += character;
    }
    if (chunk) chunks.push(chunk);
    return chunks.map((chunk, index) => "[HIIT1:" + (index + 1) + "/" + chunks.length + "]\n" + chunk);
  }
  function readSummaries(rows) {
    const groups = new Map();
    rows.forEach(row => {
      const match = marker.exec(String(row.notes || ""));
      if (!match || !row.sessionId) return;
      if (!groups.has(row.sessionId)) groups.set(row.sessionId, []);
      groups.get(row.sessionId).push({ index: Number(match[1]), total: Number(match[2]), text: row.notes.slice(match[0].length) });
    });
    const summaries = new Map();
    for (const [id, parts] of groups) {
      parts.sort((a, b) => a.index - b.index);
      if (parts.length !== parts[0].total || parts.some((part, index) => part.total !== parts.length || part.index !== index + 1)) continue;
      try {
        const summary = JSON.parse(parts.map(part => part.text).join(""));
        if (summary && Number.isFinite(summary.duration) && summary.duration >= 0 && typeof summary.interrupted === "boolean" &&
            Array.isArray(summary.circuits) && summary.circuits.length > 0 && summary.circuits.every(circuit => circuit && Array.isArray(circuit.exercises) &&
              circuit.exercises.length >= 4 && circuit.exercises.length <= 6 &&
              circuit.exercises.every(name => typeof name === "string") && Number.isInteger(circuit.rounds) && circuit.rounds >= 2 && circuit.rounds <= 4 &&
              Number.isInteger(circuit.work) && circuit.work >= 10 && circuit.work <= 300 &&
              Number.isInteger(circuit.rest) && circuit.rest >= 0 && circuit.rest <= 300) &&
            Array.isArray(summary.completed) && summary.completed.every(item => item && typeof item.name === "string" &&
              Number.isInteger(item.circuit) && item.circuit >= 0 && item.circuit < summary.circuits.length &&
              Number.isInteger(item.round) && item.round >= 0 && item.round < summary.circuits[item.circuit].rounds &&
              Number.isInteger(item.slot) && item.slot >= 0 && item.slot < summary.circuits[item.circuit].exercises.length) &&
            Array.isArray(summary.pain) && summary.pain.every(name => typeof name === "string") && typeof summary.notes === "string") {
          summaries.set(id, summary);
        }
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
    }
    return summaries;
  }
  function isSummary(row) { return marker.test(String(row.notes || "")); }
  window.FofisanoHiit = { available, randomCircuit, validate, timeline, position, summaryParts, readSummaries, isSummary };
}());

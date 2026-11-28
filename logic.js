(function () {
  "use strict";
  function normalize(value) {
    const key = String(value || "").trim().toLocaleLowerCase("es").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ");
    const aliases = { "prensa piernas": "prensa de piernas", "extension cuadriceps": "extension de cuadriceps", "press hombro maquina": "press hombro en maquina", "pullover": "pullover en polea" };
    return aliases[key] || key;
  }
  function isAllowed(exercise, profile, sets) {
    const restricted = (profile.restricted || []).map(normalize);
    const painful = new Set(sets.filter(set => set.pain).map(set => normalize(set.exercise)));
    if (window.FofisanoHiit) {
      for (const summary of window.FofisanoHiit.readSummaries(sets).values()) {
        summary.pain.forEach(name => painful.add(normalize(name)));
      }
    }
    return !exercise.restricted && !restricted.includes(normalize(exercise.name)) &&
      !painful.has(normalize(exercise.name)) &&
      (profile.equipment || []).map(normalize).includes(normalize(exercise.equipment));
  }
  function latestLoads(history) {
    const result = {};
    for (const row of history) {
      const key = normalize(row.exercise);
      if (!key || row.weight == null || String(row.weight).trim() === "") continue;
      const previous = result[key];
      if (!previous || (row.date && !previous.date) || (row.date && previous.date && row.date >= previous.date) || (!row.date && !previous.date && (row.row || 0) >= (previous.row || 0))) result[key] = row;
    }
    return result;
  }
  function numberValue(value, integer = false) {
    const text = String(value == null ? "" : value).trim();
    if (!(integer ? /^\d+$/ : /^\d+(?:[.,]\d+)?$/).test(text)) return null;
    const number = Number(text.replace(",", "."));
    return Number.isFinite(number) ? number : null;
  }
  function previousExercise(history, name, currentId) {
    const rows = history.filter(row => normalize(row.exercise) === normalize(name) &&
      (!currentId || row.sessionId !== currentId));
    if (!rows.length) return null;
    const groups = new Map();
    for (const row of rows) {
      const key = row.sessionId ? "session:" + row.sessionId : "row:" + row.row;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    const sessions = [...groups.values()].map(group => {
      const latest = group.slice().sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")) || b.row - a.row)[0];
      return { latest, rows: group };
    }).sort((a, b) => String(b.latest.date || "").localeCompare(String(a.latest.date || "")) || b.latest.row - a.latest.row);
    const selected = sessions[0];
    const byNumber = new Map();
    if (selected.latest.sessionId) {
      selected.rows.slice().sort((a, b) => a.row - b.row).forEach(row => {
        const number = numberValue(row.number, true);
        if (number !== null && number > 0) byNumber.set(number, row);
      });
    }
    return { latest: selected.latest, byNumber, count: selected.latest.sessionId && byNumber.size ? byNumber.size : null };
  }
  function historyAfter(history, cutoff) {
    return history.filter(row => row.row > cutoff);
  }
  function lastHistoryRow(history) {
    return history.reduce((last, row) => Math.max(last, row.row), 1);
  }
  function sessionExercise(ex) {
    return { name: ex.name, muscle: ex.muscle, sets: ex.sets, reps: ex.reps, rest: ex.rest,
      ...(ex.calisthenics ? { calisthenics: true, unit: ex.unit || "repeticiones", group: ex.group } : {}) };
  }
  function randomItem(items) {
    return items[Math.floor(Math.random() * items.length)];
  }
  function availableExercises(type, exercises, profile, safetySets, muscles) {
    const selectedMuscles = muscles && muscles.map(normalize);
    return exercises.filter(ex => isAllowed(ex, profile, safetySets) &&
      (type === "Personalizado" ? ex.types.some(item => item !== "HIIT") &&
        (!selectedMuscles || selectedMuscles.includes(normalize(ex.muscle))) : ex.types.includes(type)));
  }
  function exerciseGroup(type, ex) {
    if (type === "Calistenia") return ex.group;
    if (type === "Full Body") return ex.types.includes("Tren superior") ? "Tren superior" : "Tren inferior";
    return ex.muscle;
  }
  function randomWorkout(type, candidates, size, sessions, sets) {
    if (![6, 8, 10].includes(size)) throw new Error("Selecciona 6, 8 o 10 ejercicios.");
    if (candidates.length < size) throw new Error("Solo hay " + candidates.length + " ejercicios disponibles sin restricciones; selecciona un entrenamiento más corto o revisa el material.");
    if (type === "Full Body" && (!candidates.some(ex => ex.types.includes("Tren superior")) || !candidates.some(ex => ex.types.includes("Tren inferior"))))
      throw new Error("Full Body necesita ejercicios disponibles tanto de tren superior como de tren inferior.");
    const remaining = candidates.slice();
    const chosen = [];
    const counts = {};
    const muscleCounts = {};
    const recentCounts = {};
    const recent = sessions.filter(session => session.status === "finalizada").slice()
      .sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 5);
    recent.forEach((session, index) => (session.exercises || []).forEach(ex => {
      const key = normalize(ex.name);
      recentCounts[key] = (recentCounts[key] || 0) + 5 - index;
    }));
    sets.filter(set => set.date).slice().sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 30)
      .forEach(set => { const key = normalize(set.exercise); recentCounts[key] = (recentCounts[key] || 0) + 1; });
    while (chosen.length < size) {
      const minimum = Math.min(...remaining.map(ex => counts[exerciseGroup(type, ex)] || 0));
      let pool = remaining.filter(ex => (counts[exerciseGroup(type, ex)] || 0) === minimum);
      const minimumMuscle = Math.min(...pool.map(ex => muscleCounts[normalize(ex.muscle)] || 0));
      pool = pool.filter(ex => (muscleCounts[normalize(ex.muscle)] || 0) === minimumMuscle);
      const minimumRecent = Math.min(...pool.map(ex => recentCounts[normalize(ex.name)] || 0));
      const item = randomItem(pool.filter(ex => (recentCounts[normalize(ex.name)] || 0) === minimumRecent));
      chosen.push(item);
      remaining.splice(remaining.indexOf(item), 1);
      const group = exerciseGroup(type, item);
      counts[group] = (counts[group] || 0) + 1;
      const muscle = normalize(item.muscle);
      muscleCounts[muscle] = (muscleCounts[muscle] || 0) + 1;
    }
    const last = sessions.filter(session => session.type === type).slice()
      .sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
    const previous = new Set((last && last.exercises || []).map(ex => normalize(ex.name)));
    if (previous.size === size && chosen.every(ex => previous.has(normalize(ex.name))) && remaining.length) {
      const sameGroup = remaining.flatMap(ex => chosen.filter(item => exerciseGroup(type, item) === exerciseGroup(type, ex)).map(item => ({ ex, item })));
      const replacement = sameGroup.length ? randomItem(sameGroup) : { ex: randomItem(remaining), item: randomItem(chosen) };
      chosen[chosen.indexOf(replacement.item)] = replacement.ex;
    }
    return chosen;
  }
  function replacementOptions(session, exercises, profile, safetySets, index) {
    const used = new Set([...(session.exercises || []).map(ex => ex.name), ...(session.discardedExercises || [])].map(normalize));
    let options = availableExercises(session.type, exercises, profile, safetySets, session.selectedMuscles).filter(ex => !used.has(normalize(ex.name)));
    if (session.type === "Full Body" && Number.isInteger(index)) {
      const others = session.exercises.filter((ex, i) => i !== index).map(ex => exercises.find(item => normalize(item.name) === normalize(ex.name))).filter(Boolean);
      for (const region of ["Tren superior", "Tren inferior"]) {
        if (!others.some(ex => ex.types.includes(region))) options = options.filter(ex => ex.types.includes(region));
      }
    }
    return options;
  }
  function generate(type, exercises, profile, sessions, sets, selected, safetySets = sets, size = 6, selectedMuscles = null) {
    let candidates = availableExercises(type, exercises, profile, safetySets, selectedMuscles);
    if (selected && selected.length) {
      candidates = candidates.filter(ex => selected.includes(ex.name));
      if (candidates.length !== selected.length) throw new Error("Algún ejercicio seleccionado ya no está disponible o está restringido. Revisa la selección.");
    } else candidates = randomWorkout(type, candidates, size, sessions, sets);
    if (!candidates.length) throw new Error("No hay ejercicios disponibles sin restricciones. Revisa tu perfil y el material.");
    const muscles = [...new Set(candidates.map(ex => ex.muscle))];
    return {
      id: crypto.randomUUID(), date: new Date().toISOString(), type,
      name: type === "Personalizado" ? "Tu sesión, tus reglas" : type + " · A tu ritmo",
      goal: type === "Cardio" ? "Mejorar la resistencia cardiovascular" : profile.goal,
      muscles, secondary: [...new Set(candidates.flatMap(ex => ex.secondary || []))].filter(m => !muscles.includes(m)),
      exercises: candidates.map(sessionExercise),
      status: "en curso", duration: "", notes: ""
    };
  }
  function loadText(row) {
    if (!row) return "Sin registro";
    if (row.weight === "" || row.weight == null || String(row.weight).trim() === "") return "Sin registro";
    if (calisNotes(row.notes).calisthenics) {
      const value = row.weightDisplay || String(row.weight);
      return Number(row.weight) === 0 ? "Sin lastre" : value + (/kg/i.test(value) ? "" : " kg") + " de lastre";
    }
    const value = row.weightDisplay || String(row.weight);
    const label = /kg/i.test(value) ? value : value + " kg";
    return /\bpor lado\b/i.test(row.notes || "") && !/\bpor lado\b/i.test(label) ? label + " por lado" : label;
  }
  function calisNotes(notes) {
    const text = String(notes || "");
    const match = /^\[CALISTENIA_V1\] ([^\n]*)\n/.exec(text);
    if (match) {
      try {
        const meta = JSON.parse(match[1]);
        if (meta && (meta.unit === "segundos" || meta.unit === "repeticiones") && typeof meta.assistance === "string")
          return { calisthenics: true, unit: meta.unit, assistance: meta.assistance, notes: text.slice(match[0].length) };
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
    }
    return { calisthenics: false, notes: text };
  }
  function calisNotesText(unit, assistance, notes) {
    return "[CALISTENIA_V1] " + JSON.stringify({ unit, assistance }) + "\n" + notes;
  }
  function cardioNotes(notes) {
    const text = String(notes || "");
    const match = /^\[CARDIO_V1\] ([^\n]*)\n/.exec(text);
    if (match) {
      try {
        const meta = JSON.parse(match[1]);
        if (meta && typeof meta.distance === "number" && Number.isFinite(meta.distance) && meta.distance >= 0)
          return { distance: meta.distance, notes: text.slice(match[0].length) };
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
    }
    return { distance: null, notes: text };
  }
  function cardioNotesText(distance, notes) {
    return distance === null ? notes : "[CARDIO_V1] " + JSON.stringify({ distance }) + "\n" + notes;
  }
  function formatWorkout(session, history) {
    const loads = latestLoads(history);
    return "🔥 " + session.type.toLocaleUpperCase("es") + "\n\n🎯 Objetivo: " + session.goal + "\n\n" +
      session.exercises.map((ex, index) => {
        const row = loads[normalize(ex.name)];
        return (index + 1) + ". " + ex.name + " " + ex.sets + "x" + ex.reps + (row ? " (" + loadText(row) + ")" : "");
      }).join("\n");
  }
  window.FofisanoLogic = { normalize, isAllowed, latestLoads, numberValue, previousExercise, historyAfter, lastHistoryRow, availableExercises, generate, sessionExercise, replacementOptions, loadText, calisNotes, calisNotesText, cardioNotes, cardioNotesText, formatWorkout };
}());

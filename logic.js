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
  function randomCalisthenics(candidates, size, sessions) {
    if (![4, 6, 8].includes(size)) throw new Error("Selecciona un entrenamiento corto, normal o completo.");
    if (candidates.length < size) throw new Error("Solo hay " + candidates.length + " ejercicios disponibles sin restricciones; selecciona un entrenamiento más corto o revisa el material.");
    const remaining = candidates.slice();
    const chosen = [];
    const counts = {};
    while (chosen.length < size) {
      const minimum = Math.min(...remaining.map(ex => counts[ex.group] || 0));
      const groups = [...new Set(remaining.filter(ex => (counts[ex.group] || 0) === minimum).map(ex => ex.group))];
      const group = randomItem(groups);
      const item = randomItem(remaining.filter(ex => ex.group === group));
      chosen.push(item);
      remaining.splice(remaining.indexOf(item), 1);
      counts[group] = (counts[group] || 0) + 1;
    }
    const last = sessions.filter(session => session.type === "Calistenia").slice()
      .sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
    const previous = new Set((last && last.exercises || []).map(ex => normalize(ex.name)));
    if (previous.size === size && chosen.every(ex => previous.has(normalize(ex.name))) && remaining.length) {
      const sameGroup = remaining.flatMap(ex => chosen.filter(item => item.group === ex.group).map(item => ({ ex, item })));
      const replacement = sameGroup.length ? randomItem(sameGroup) : { ex: randomItem(remaining), item: randomItem(chosen) };
      chosen[chosen.indexOf(replacement.item)] = replacement.ex;
    }
    return chosen;
  }
  function calisReplacementOptions(session, exercises, profile, safetySets) {
    const used = new Set([...(session.exercises || []).map(ex => ex.name), ...(session.discardedExercises || [])].map(normalize));
    return exercises.filter(ex => ex.types.includes("Calistenia") && !used.has(normalize(ex.name)) && isAllowed(ex, profile, safetySets));
  }
  function generate(type, exercises, profile, sessions, sets, selected, safetySets = sets, calisSize = 6) {
    const allowed = exercises.filter(ex => isAllowed(ex, profile, safetySets));
    let candidates = type === "Personalizado"
      ? allowed.filter(ex => (selected || []).includes(ex.name))
      : allowed.filter(ex => ex.types.includes(type));
    if (type === "Calistenia" && selected && selected.length) {
      candidates = candidates.filter(ex => selected.includes(ex.name));
      if (candidates.length !== selected.length) throw new Error("Algún ejercicio seleccionado ya no está disponible o está restringido. Revisa la selección.");
    }
    const recent = sessions.filter(s => s.status === "finalizada").slice().sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 5);
    const count = {};
    const muscleCount = {};
    recent.forEach((session, index) => {
      (session.exercises || []).forEach(ex => {
        count[normalize(ex.name)] = (count[normalize(ex.name)] || 0) + (5 - index);
        muscleCount[normalize(ex.muscle)] = (muscleCount[normalize(ex.muscle)] || 0) + (5 - index);
      });
      const recentSets = sets.filter(set => set.date).slice().sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 30);
      recentSets.forEach(set => {
        count[normalize(set.exercise)] = (count[normalize(set.exercise)] || 0) + 1;
      });
    });
    if (type === "Calistenia" && !(selected && selected.length)) {
      candidates = randomCalisthenics(candidates, calisSize, sessions);
    } else if (type !== "Personalizado" && type !== "Calistenia") {
      candidates = candidates.map(ex => ({ ex, score: (count[normalize(ex.name)] || 0) * 10 + (muscleCount[normalize(ex.muscle)] || 0) - (sets.some(set => normalize(set.exercise) === normalize(ex.name)) ? 0.3 : 0) + Math.random() }))
        .sort((a, b) => a.score - b.score).map(item => item.ex);
      if (type === "Full Body") {
        const upper = candidates.filter(ex => ex.types.includes("Tren superior")).slice(0, 3);
        const lower = candidates.filter(ex => ex.types.includes("Tren inferior")).slice(0, 3);
        candidates = upper.concat(lower);
      } else candidates = candidates.slice(0, type === "Cardio" ? 2 : 6);
      candidates.sort((a, b) => a.order - b.order);
    }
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
  function formatWorkout(session, history) {
    const loads = latestLoads(history);
    return "🔥 " + session.type.toLocaleUpperCase("es") + "\n\n🎯 Objetivo: " + session.goal + "\n\n" +
      session.exercises.map((ex, index) => {
        const row = loads[normalize(ex.name)];
        return (index + 1) + ". " + ex.name + " " + ex.sets + "x" + ex.reps + (row ? " (" + loadText(row) + ")" : "");
      }).join("\n");
  }
  window.FofisanoLogic = { normalize, isAllowed, latestLoads, historyAfter, lastHistoryRow, generate, sessionExercise, calisReplacementOptions, loadText, calisNotes, calisNotesText, formatWorkout };
}());

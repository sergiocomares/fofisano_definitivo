(function () {
  "use strict";
  const api = window.FofisanoApi;
  const logic = window.FofisanoLogic;
  const hiit = window.FofisanoHiit;
  const $ = selector => document.querySelector(selector);
  const escapeHtml = value => String(value == null ? "" : value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
  const views = ["connection", "home", "training", "calisthenics", "hiit-setup", "hiit-workout", "workout", "profile", "history", "statistics"];
  const localKey = "fofisano-local-v2";
  let data = null;
  let current = null;
  let exerciseIndex = 0;
  let seriesNumber = 1;
  let drafts = {};
  let timer = null;
  let timerEnd = 0;
  let timerRemaining = 90000;
  let timerPaused = false;
  let savingSet = false;
  let startingSession = false;
  let setupType = "";
  let reviewExercise = null;
  let lastSaved = null;
  let guestMode = false;
  let guestHistory = [];
  let connecting = false;
  let hiitTimer = null;
  let hiitStartedAt = 0;
  let hiitBaseElapsed = 0;
  let hiitLastPersist = 0;
  let hiitCircuits = [];
  let hiitAllowedCache = [];
  function notice(message, error = false) {
    $("#notice").innerHTML = message ? '<div class="notice' + (error ? " error" : "") + '">' + escapeHtml(message) + "</div>" : "";
  }
  function show(view) {
    document.body.classList.remove("typing");
    views.forEach(id => { $("#" + id).hidden = id !== view; });
    const active = ["training", "calisthenics", "workout", "hiit-setup", "hiit-workout"].includes(view) ? "training" : view;
    for (const name of ["home", "training", "history", "statistics", "profile"]) {
      const button = $("#nav-" + name);
      if (name === active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    }
    window.scrollTo(0, 0);
  }
  function persist() {
    if (guestMode) return true;
    try {
      localStorage.setItem(localKey, JSON.stringify({
        profile: data.profile, sessions: data.sessions,
        archivedSessions: data.archivedSessions, historyCutoffRow: data.historyCutoffRow, statsCutoffRow: data.statsCutoffRow,
        session: current && current.status === "en curso" ? current : null, exerciseIndex, seriesNumber, drafts
      }));
      return true;
    } catch (error) { notice("No se pudieron guardar los datos locales de este dispositivo.", true); return false; }
  }
  function readLocal() {
    try {
      const saved = localStorage.getItem(localKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (!parsed.profile || !Array.isArray(parsed.sessions)) throw new Error("Datos locales no válidos.");
        if (parsed.archivedSessions !== undefined && !Array.isArray(parsed.archivedSessions)) throw new Error("Archivo local no válido.");
        for (const key of ["historyCutoffRow", "statsCutoffRow"]) {
          if (parsed[key] !== undefined && (!Number.isInteger(parsed[key]) || parsed[key] < 1)) throw new Error("Corte local no válido.");
        }
        return parsed;
      }
      const previous = localStorage.getItem("fofisano-active-v1");
      const old = previous ? JSON.parse(previous) : null;
      return { profile: structuredClone(window.FofisanoData.profile), sessions: old && old.session ? [old.session] : [], session: old && old.session, exerciseIndex: old && old.exerciseIndex, drafts: old && old.drafts };
    } catch (error) {
      throw new Error("No se pudieron leer los datos locales. No se han sobrescrito.");
    }
  }
  function dateText(value) {
    const date = new Date(value);
    return isNaN(date.getTime()) ? "Fecha desconocida" : date.toLocaleDateString("es-ES", { day: "2-digit", month: "2-digit", year: "numeric" });
  }
  function updateHome() {
    const date = new Date();
    $("#today").textContent = date.toLocaleDateString("es-ES", { weekday: "long" }) + ", " + dateText(date);
    $("#body-weight").textContent = data.profile.weight + " kg";
    $("#resume").hidden = !current || current.status !== "en curso";
    const session = data.sessions.filter(item => item.status === "finalizada").slice().sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
    if (session) {
      $("#last-activity").innerHTML = '<p class="eyebrow">ÚLTIMO ENTRENAMIENTO</p><h3>' + escapeHtml(session.name) + '</h3><p class="muted">' + escapeHtml(dateText(session.date)) + " · " + escapeHtml((session.muscles || []).join(", ")) + "</p>";
    } else {
      const row = data.history.slice().sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")) || b.row - a.row)[0];
      $("#last-activity").innerHTML = row
        ? '<p class="eyebrow">ÚLTIMO REGISTRO</p><h3>' + escapeHtml(row.exercise || "Ejercicio sin indicar") + '</h3><p class="muted">' + escapeHtml(row.dateDisplay || (row.date ? dateText(row.date) : "Sin fecha")) + " · " + escapeHtml(logic.loadText(row)) + "</p>"
        : '<p class="muted">Todavía no hay actividad visible.</p>';
    }
  }
  function connectionState(connected) {
    const state = $("#connection-state");
    state.className = "connection-state" + (connected && !guestMode ? " connected" : "");
    state.innerHTML = "<span></span>" + (guestMode ? "Demostración sin conexión con Google Sheets" : connected ? "Conectado con Google Sheets" : "Sin conexión con Google Sheets");
  }
  function effectiveSets(history) {
    const result = [];
    const positions = new Map();
    for (const row of history) {
      if (!row.sessionId) { result.push(row); continue; }
      const key = row.sessionId + "|" + logic.normalize(row.exercise) + "|" + row.number;
      if (positions.has(key)) result[positions.get(key)] = row;
      else { positions.set(key, result.length); result.push(row); }
    }
    return result;
  }
  function applyHistoryFilters() {
    data.history = logic.historyAfter(data.allHistory, data.historyCutoffRow);
    data.sets = effectiveSets(data.history);
    data.statsHistory = logic.historyAfter(data.allHistory, Math.max(data.historyCutoffRow, data.statsCutoffRow));
    data.allSets = effectiveSets(data.allHistory);
  }
  async function refresh() {
    try {
      const result = await request("bootstrap");
      if (!result || !Array.isArray(result.history) || result.history.some(row => !row || !Number.isInteger(row.row) || row.row < 2)) {
        throw new Error("El backend no devolvió un historial con números de fila válidos.");
      }
      data.allHistory = result.history;
      applyHistoryFilters();
      connectionState(true);
    } catch (error) {
      connectionState(false);
      throw error;
    }
  }
  async function request(action, payload) {
    if (!guestMode) return api.request(action, payload);
    if (action === "bootstrap") return { history: structuredClone(guestHistory) };
    if (action === "saveSet") {
      const set = payload.set;
      let row = guestHistory.find(item => item.operationId === set.operationId);
      if (!row) {
        row = { ...set, row: logic.lastHistoryRow(guestHistory) + 1, dateDisplay: dateText(set.date), weightDisplay: String(set.weight) };
        guestHistory.push(row);
      }
      return structuredClone(row);
    }
    throw new Error("Operación no disponible en la demostración.");
  }
  function startGuest() {
    stopHiitTimer();
    const date = new Date().toISOString();
    const exercise = logic.sessionExercise(window.FofisanoData.exercises.find(item => item.name === "Press de pecho en máquina"));
    const session = {
      id: "demostracion-inicial", date, type: "Tren superior", name: "Sesión de demostración",
      goal: "Ejemplo ficticio", muscles: ["Pecho"], secondary: [], exercises: [exercise], status: "finalizada", duration: 30, notes: ""
    };
    guestHistory = [{ row: 2, date, dateDisplay: dateText(date), exercise: exercise.name, number: 1, weight: 25,
      weightDisplay: "25", reps: 10, notes: "Datos de demostración", pain: false, sessionId: session.id, operationId: "demostracion-inicial" }];
    data = {
      profile: { age: 30, height: 175, weight: 75, level: "intermedio", goal: "Entrenamiento de ejemplo",
        environment: "gimnasio", equipment: ["máquina", "mancuernas", "barra", "polea", "peso corporal", "cinta", "bicicleta"],
        discomfort: "", restricted: [] },
      exercises: window.FofisanoData.exercises, sessions: [session], archivedSessions: [], historyCutoffRow: 1, statsCutoffRow: 1,
      allHistory: structuredClone(guestHistory), history: [], sets: [], statsHistory: [], allSets: []
    };
    current = null;
    exerciseIndex = 0;
    seriesNumber = 1;
    drafts = {};
    reviewExercise = null;
    lastSaved = null;
    setupType = "";
    setTimerSeconds(90);
    applyHistoryFilters();
    connectionState(false);
    updateHome();
    show("home");
    notice("Datos de demostración: los cambios solo se conservan mientras esté abierto el modo invitado.");
  }
  $("#guest-enter").addEventListener("click", () => {
    if (connecting || guestMode) return;
    $("#access-key").value = "";
    guestMode = true;
    $("#guest-banner").hidden = false;
    $("#guest-reset").hidden = false;
    $("#profile-storage").textContent = "El perfil de demostración se guarda solo en memoria.";
    $("#history-management-info").textContent = "Los cambios afectan solo a los datos de demostración.";
    startGuest();
  });
  $("#guest-reset").addEventListener("click", () => {
    if (savingSet || startingSession) { notice("Espera a que termine la operación en curso.", true); return; }
    if (window.confirm("¿Reiniciar los datos de demostración? Se perderán los cambios de invitado.")) startGuest();
  });
  $("#guest-exit").addEventListener("click", () => {
    if (savingSet || startingSession) { notice("Espera a que termine la operación en curso.", true); return; }
    stopHiitTimer();
    setTimerSeconds(90);
    guestMode = false;
    guestHistory = [];
    data = null;
    current = null;
    drafts = {};
    reviewExercise = null;
    lastSaved = null;
    $("#guest-banner").hidden = true;
    $("#guest-reset").hidden = true;
    $("#profile-storage").textContent = "El perfil se guarda únicamente en este dispositivo.";
    $("#history-management-info").textContent = "Los cambios afectan solo a este dispositivo. Google Sheets conserva todos los registros.";
    $("#access-key").value = "";
    connectionState(false);
    show("connection");
    notice("Has salido del modo invitado. Los datos de demostración se han descartado.");
  });
  async function run(button, work) {
    button.disabled = true;
    notice("");
    try { await work(); }
    catch (error) { notice(error.message || "Ha ocurrido un error.", true); }
    finally { button.disabled = false; }
  }
  $("#connect-form").addEventListener("submit", event => {
    event.preventDefault();
    if (guestMode || connecting) return;
    connecting = true;
    $("#guest-enter").disabled = true;
    run(event.submitter, async () => {
      try {
        api.setKey($("#access-key").value);
        const local = readLocal();
        data = {
          profile: local.profile, exercises: window.FofisanoData.exercises, sessions: local.sessions,
          archivedSessions: local.archivedSessions || [], historyCutoffRow: local.historyCutoffRow || 1, statsCutoffRow: local.statsCutoffRow || 1,
          allHistory: [], history: [], sets: [], statsHistory: [], allSets: []
        };
        await refresh();
        $("#access-key").value = "";
        if (local && local.session) {
          current = local.session;
          if (current.hiit) current.hiit.running = false;
          const index = data.sessions.findIndex(session => session.id === current.id);
          if (index >= 0) data.sessions[index] = current;
          else if (!data.archivedSessions.some(session => session.id === current.id)) data.sessions.push(current);
          exerciseIndex = Math.max(0, Math.min(Number(local.exerciseIndex) || 0, current.exercises.length - 1));
          seriesNumber = Math.max(1, Math.min(Number(local.seriesNumber) || 1, current.exercises[exerciseIndex].sets));
          drafts = local.drafts || {};
          setTimerSeconds(current.exercises[exerciseIndex].rest || 90);
        }
        updateHome();
        show("home");
        notice("Conectado a Google Sheets.");
      } catch (error) {
        data = null;
        api.setKey("");
        throw error;
      } finally {
        connecting = false;
        $("#guest-enter").disabled = false;
      }
    });
  });
  document.addEventListener("click", event => {
    if (event.target.closest("[data-home]")) {
      persist();
      updateHome();
      show("home");
    }
    if (event.target.closest("[data-training]")) show("training");
  });
  function openProfile() {
    if (!data) { notice("Conecta primero con Google Sheets.", true); return; }
    const form = $("#profile-form");
    for (const [key, value] of Object.entries(data.profile)) {
      if (form.elements[key]) form.elements[key].value = Array.isArray(value) ? value.join(", ") : value;
    }
    show("profile");
  }
  $("#profile-nav").addEventListener("click", openProfile);
  $("#home-profile").addEventListener("click", openProfile);
  $("#edit-weight").addEventListener("click", openProfile);
  $("#profile-form").addEventListener("submit", event => {
    event.preventDefault();
    run(event.submitter, async () => {
      const form = event.target;
      const value = name => form.elements[name].value.trim();
      const profile = {
        age: Number(value("age")), height: Number(value("height")), weight: Number(value("weight")),
        level: value("level"), goal: value("goal"), environment: value("environment"),
        equipment: value("equipment").split(",").map(s => s.trim()).filter(Boolean),
        discomfort: value("discomfort"), restricted: value("restricted").split(",").map(s => s.trim()).filter(Boolean)
      };
      const previous = data.profile;
      data.profile = profile;
      if (!persist()) { data.profile = previous; throw new Error("No se pudo guardar el perfil en este dispositivo."); }
      updateHome();
      show("home");
      notice(guestMode ? "Perfil de demostración guardado en memoria." : "Perfil guardado en este dispositivo.");
    });
  });
  const managementButtons = ["#clear-history", "#reset-stats", "#restore-history"].map($);
  async function manageHistory(action) {
    const prompts = {
      clear: "¿Ocultar el historial y reiniciar las estadísticas en este dispositivo? Google Sheets no se modificará.",
      stats: "¿Reiniciar las estadísticas en este dispositivo? El historial seguirá visible y Google Sheets no se modificará.",
      restore: "¿Restaurar el historial y las estadísticas en este dispositivo? Google Sheets no se modificará."
    };
    if (!window.confirm(prompts[action])) return;
    managementButtons.forEach(item => { item.disabled = true; });
    try {
      notice("");
      await refresh();
      const previous = {
        sessions: data.sessions, archivedSessions: data.archivedSessions,
        historyCutoffRow: data.historyCutoffRow, statsCutoffRow: data.statsCutoffRow
      };
      if (action === "clear") {
        const archived = new Map(data.archivedSessions.map(session => [session.id, session]));
        data.sessions.forEach(session => archived.set(session.id, session));
        data.archivedSessions = [...archived.values()];
        data.sessions = [];
        data.historyCutoffRow = Math.max(data.historyCutoffRow, logic.lastHistoryRow(data.allHistory));
        data.statsCutoffRow = Math.max(data.statsCutoffRow, data.historyCutoffRow);
      } else if (action === "stats") {
        data.statsCutoffRow = Math.max(data.statsCutoffRow, data.historyCutoffRow, logic.lastHistoryRow(data.allHistory));
      } else {
        const sessions = new Map(data.archivedSessions.map(session => [session.id, session]));
        data.sessions.forEach(session => sessions.set(session.id, session));
        if (current && sessions.has(current.id)) sessions.set(current.id, current);
        data.sessions = [...sessions.values()];
        data.archivedSessions = [];
        data.historyCutoffRow = 1;
        data.statsCutoffRow = 1;
      }
      if (!persist()) {
        Object.assign(data, previous);
        applyHistoryFilters();
        throw new Error("No se pudo guardar el cambio en este dispositivo.");
      }
      applyHistoryFilters();
      const location = guestMode ? "en la demostración" : "en este dispositivo";
      notice(action === "clear" ? "Historial ocultado y estadísticas reiniciadas " + location + "." :
        action === "stats" ? "Estadísticas reiniciadas " + location + "." : "Historial y estadísticas restaurados " + location + ".");
    } catch (error) {
      notice(error.message || "No se pudo actualizar la gestión del historial.", true);
    } finally { managementButtons.forEach(item => { item.disabled = false; }); }
  }
  $("#clear-history").addEventListener("click", () => manageHistory("clear"));
  $("#reset-stats").addEventListener("click", () => manageHistory("stats"));
  $("#restore-history").addEventListener("click", () => manageHistory("restore"));
  async function start(type, selected, calisEquipment, size, muscles) {
    if (startingSession) throw new Error("Espera a que termine la creación de la sesión.");
    if (current && current.status === "en curso") throw new Error("Ya tienes una sesión en curso. Continúala o finalízala antes de crear otra.");
    startingSession = true;
    try {
      await refresh();
      const profile = type === "Calistenia" ? { ...data.profile, equipment: calisEquipment } : data.profile;
      const session = logic.generate(type, data.exercises, profile, data.sessions, data.sets, selected, data.allSets, size, muscles);
      if (type === "Calistenia") session.calisEquipment = calisEquipment;
      if (type === "Personalizado") session.selectedMuscles = muscles;
      current = session;
      reviewExercise = null;
      exerciseIndex = 0;
      seriesNumber = 1;
      lastSaved = null;
      setTimerSeconds(session.exercises[0].rest || 90);
      drafts = {};
      data.sessions.push(session);
      if (!persist()) { data.sessions.pop(); current = null; throw new Error("No se pudo guardar la sesión en este dispositivo."); }
      updateHome();
      renderWorkout();
      show("workout");
      notice(guestMode ? "Sesión de demostración creada en memoria." : "Sesión guardada en este dispositivo. Las series se guardan por separado en Google Sheets.");
    } finally { startingSession = false; }
  }
  function openTraining(button) {
    if (!data) { show("connection"); notice("Conecta primero con Google Sheets.", true); return; }
    if (current && current.status === "en curso") {
      run(button, async () => { await refresh(); reviewExercise = null; openCurrentWorkout(); });
    } else show("training");
  }
  $("#start-training").addEventListener("click", event => openTraining(event.currentTarget));
  $("#bottom-nav").addEventListener("click", event => {
    const button = event.target.closest("button[data-nav]");
    if (!button) return;
    if (!data) { show("connection"); notice("Conecta primero con Google Sheets.", true); return; }
    if (button.dataset.nav === "home") { persist(); updateHome(); show("home"); }
    else if (button.dataset.nav === "training") openTraining(button);
    else if (button.dataset.nav === "profile") openProfile();
    else if (button.dataset.nav === "history" || button.dataset.nav === "statistics") openProgress(button, button.dataset.nav);
  });
  if (typeof window.addEventListener === "function") window.addEventListener("offline", () => connectionState(false));
  document.addEventListener("focusin", event => {
    if (!event.target.matches("input:not([type=checkbox]), textarea") ||
        !(document.body.classList.contains("viewport-adjusted") || window.matchMedia("(max-width: 700px), (max-height: 500px)").matches)) return;
    document.body.classList.add("typing");
    const field = event.target;
    setTimeout(() => { if (document.activeElement === field) field.scrollIntoView({ block: "center" }); }, 300);
  });
  document.addEventListener("focusout", event => {
    if (event.target.matches("input:not([type=checkbox]), textarea")) document.body.classList.remove("typing");
  });
  $("#training-types").addEventListener("click", event => {
    const button = event.target.closest("button[data-type]");
    if (!button) return;
    run(button, async () => {
      if (current && current.status === "en curso") throw new Error("Ya tienes una sesión en curso. Continúala o finalízala antes de crear otra.");
      await refresh();
      setupType = button.dataset.type;
      if (setupType === "HIIT") {
        $("#hiit-low-impact").checked = false;
        $('input[name="hiit-duration"][value="15"]').checked = true;
        $("#hiit-setup-feedback").textContent = "";
        const previousHiit = latestHiitSummary();
        const available = new Set(hiit.available(data.exercises, data.profile, data.allSets, false).map(ex => logic.normalize(ex.name)));
        hiitCircuits = previousHiit ? previousHiit.circuits.map((circuit, index) => {
          const names = [...new Set(previousHiit.completed.filter(item => item.circuit === index).map(item => item.name))]
            .filter(name => available.has(logic.normalize(name))).slice(0, 6);
          return { exercises: names, work: circuit.work, rest: circuit.rest,
            roundRest: Number.isInteger(circuit.roundRest) && circuit.roundRest >= 0 && circuit.roundRest <= 300 ? circuit.roundRest : "",
            rounds: circuit.rounds };
        }) : [newHiitCircuit()];
        $("#hiit-previous").textContent = previousHiit ?
          "HIIT anterior: " + previousHiit.circuits.map((circuit, index) => {
            const completed = [...new Set(previousHiit.completed.filter(item => item.circuit === index).map(item => item.name))];
            return "Circuito " + (index + 1) + " · trabajo " + circuit.work + " s · descanso " + circuit.rest + " s · confirmados: " + (completed.join(", ") || "ninguno");
          }).join(" | ") + ". Los ejercicios confirmados y disponibles se precargan en HIIT personalizado." : "Sin registros anteriores de HIIT.";
        renderHiitSetup();
        show("hiit-setup");
        return;
      }
      $("#setup-title").textContent = setupType;
      $("#calisthenics-feedback").textContent = "";
      $("#manual-feedback").textContent = "";
      $("#calisthenics-equipment-card").hidden = setupType !== "Calistenia";
      $("#custom-muscles-card").hidden = setupType !== "Personalizado";
      $("#calisthenics-equipment").querySelectorAll("input").forEach(input => { input.checked = false; });
      $('input[name="calis-size"][value="6"]').checked = true;
      $("#calisthenics-list").innerHTML = "";
      if (setupType === "Personalizado") {
        const options = logic.availableExercises(setupType, data.exercises, data.profile, data.allSets);
        const muscles = [...new Set(options.map(ex => ex.muscle))].sort((a, b) => a.localeCompare(b, "es"));
        $("#custom-muscles").innerHTML = muscles.map(muscle => '<label><input type="checkbox" value="' + escapeHtml(muscle) + '" checked> ' + escapeHtml(muscle) + "</label>").join("");
      }
      renderCalisthenics();
      show("calisthenics");
    });
  });
  function calisEquipment() {
    return ["peso corporal", ...[...$("#calisthenics-equipment").querySelectorAll("input:checked")].map(input => input.value)];
  }
  function selectedMuscles() {
    return setupType === "Personalizado" ? [...$("#custom-muscles").querySelectorAll("input:checked")].map(input => input.value) : null;
  }
  function renderCalisthenics() {
    const list = $("#calisthenics-list");
    const selected = new Set([...list.querySelectorAll("input:checked")].map(input => input.value));
    const profile = setupType === "Calistenia" ? { ...data.profile, equipment: calisEquipment() } : data.profile;
    const options = logic.availableExercises(setupType, data.exercises, profile, data.allSets, selectedMuscles());
    list.innerHTML = options.map(ex => '<label><input type="checkbox" name="exercise" value="' + escapeHtml(ex.name) + '"' +
      (selected.has(ex.name) ? " checked" : "") + '><span>' + escapeHtml(ex.name) + ' <small>' +
      escapeHtml(ex.muscle) + " · " + escapeHtml(ex.equipment) + "</small></span></label>").join("") || "<p>No hay ejercicios disponibles sin restricciones.</p>";
  }
  $("#calisthenics-equipment").addEventListener("change", renderCalisthenics);
  $("#custom-muscles").addEventListener("change", renderCalisthenics);
  async function startCalisthenics(selected, size) {
    $("#calisthenics-feedback").textContent = "";
    $("#manual-feedback").textContent = "";
    try {
      const muscles = selectedMuscles();
      if (muscles && !muscles.length) throw new Error("Selecciona al menos un grupo muscular.");
      if (![6, 8, 10].includes(size)) throw new Error("Selecciona 6, 8 o 10 ejercicios.");
      if (selected.length && selected.length !== size) throw new Error("Selecciona exactamente " + size + " ejercicios.");
      await start(setupType, selected, calisEquipment(), size, muscles);
    }
    catch (error) {
      $("#calisthenics-feedback").textContent = error.message || "No se pudo crear el entrenamiento.";
      $("#manual-feedback").textContent = error.message || "No se pudo crear el entrenamiento.";
      throw error;
    }
  }
  $("#generate-calisthenics").addEventListener("click", event => {
    const size = $('input[name="calis-size"]:checked');
    run(event.currentTarget, () => startCalisthenics([], size ? Number(size.value) : 0));
  });
  $("#calisthenics-form").addEventListener("submit", event => {
    event.preventDefault();
    const selected = [...$("#calisthenics-list").querySelectorAll("input:checked")].map(input => input.value);
    if (!selected.length) {
      $("#calisthenics-feedback").textContent = "Selecciona ejercicios o usa ENTRENAMIENTO ALEATORIO.";
      $("#manual-feedback").textContent = "Selecciona ejercicios o usa ENTRENAMIENTO ALEATORIO.";
      notice("Selecciona ejercicios o usa ENTRENAMIENTO ALEATORIO.", true);
      return;
    }
    const size = $('input[name="calis-size"]:checked');
    run(event.submitter, () => startCalisthenics(selected, size ? Number(size.value) : 0));
  });
  function newHiitCircuit() { return { exercises: [], work: 30, rest: 15, roundRest: 45, rounds: 3 }; }
  function latestHiitSummary() {
    const summaries = hiit.readSummaries(data.history);
    const rows = data.history.filter(row => hiit.isSummary(row) && summaries.has(row.sessionId))
      .slice().sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")) || b.row - a.row);
    return rows.length ? summaries.get(rows[0].sessionId) : null;
  }
  function hiitDuration() {
    const selected = $('input[name="hiit-duration"]:checked');
    return selected ? Number(selected.value) : 0;
  }
  function hiitWarmup(duration) { return duration === 15 ? 90 : 120; }
  function hiitTotal(circuits, duration) {
    return hiit.timeline(circuits, hiitWarmup(duration), hiitWarmup(duration)).reduce((sum, phase) => sum + phase.seconds, 0);
  }
  function renderHiitSetup() {
    const available = hiit.available(data.exercises, data.profile, data.allSets, $("#hiit-low-impact").checked);
    $("#hiit-circuits").innerHTML = hiitCircuits.map((circuit, index) => {
      const options = available.filter(ex => !circuit.exercises.includes(ex.name));
      const rows = circuit.exercises.map((name, slot) => '<div class="hiit-exercise-row"><span>' + escapeHtml(name) +
        '</span><button type="button" class="secondary" data-hiit-move="-1" data-circuit="' + index + '" data-slot="' + slot + '" aria-label="Subir ' + escapeHtml(name) + '">↑</button>' +
        '<button type="button" class="secondary" data-hiit-move="1" data-circuit="' + index + '" data-slot="' + slot + '" aria-label="Bajar ' + escapeHtml(name) + '">↓</button>' +
        '<button type="button" class="secondary" data-hiit-remove-exercise data-circuit="' + index + '" data-slot="' + slot + '" aria-label="Quitar ' + escapeHtml(name) + '">×</button></div>').join("");
      return '<div class="hiit-circuit"><h3>Circuito ' + (index + 1) + '</h3>' + rows +
        '<label>Añadir ejercicio<select data-hiit-select="' + index + '">' + options.map(ex => '<option value="' + escapeHtml(ex.name) + '">' + escapeHtml(ex.name) + " · " + escapeHtml(ex.hiitGroup) + (ex.lowImpact ? " · bajo impacto" : "") + "</option>").join("") + '</select></label>' +
        '<button type="button" class="secondary wide" data-hiit-add-exercise="' + index + '">Añadir ejercicio</button>' +
        '<div class="hiit-circuit-controls">' + [["work", "Trabajo (s)", 10, 300], ["rest", "Descanso (s)", 0, 300],
          ["roundRest", "Entre rondas (s)", 0, 300], ["rounds", "Rondas", 2, 4]].map(([key, label, min, max]) =>
          '<label>' + label + '<input type="number" inputmode="numeric" min="' + min + '" max="' + max + '" data-hiit-field="' + key + '" data-circuit="' + index + '" value="' + escapeHtml(circuit[key]) + '"></label>').join("") + '</div>' +
        (hiitCircuits.length > 1 ? '<button type="button" class="secondary wide" data-hiit-remove-circuit="' + index + '">Quitar circuito</button>' : "") + "</div>";
    }).join("");
    updateHiitEstimate();
  }
  function updateHiitEstimate() {
    if (hiitCircuits.some(circuit => !Number.isInteger(circuit.work) || circuit.work < 10 || circuit.work > 300 ||
      !Number.isInteger(circuit.rest) || circuit.rest < 0 || circuit.rest > 300 ||
      !Number.isInteger(circuit.roundRest) || circuit.roundRest < 0 || circuit.roundRest > 300 ||
      !Number.isInteger(circuit.rounds) || circuit.rounds < 2 || circuit.rounds > 4)) {
      $("#hiit-estimate").textContent = "Revisa los tiempos y rondas para calcular la duración.";
      return;
    }
    const seconds = hiitTotal(hiitCircuits, hiitDuration());
    $("#hiit-estimate").textContent = "Duración estimada: " + timerText(seconds * 1000) + ", incluidos calentamiento y vuelta a la calma.";
  }
  $("#hiit-low-impact").addEventListener("change", renderHiitSetup);
  document.querySelectorAll('input[name="hiit-duration"]').forEach(input => input.addEventListener("change", updateHiitEstimate));
  $("#hiit-add-circuit").addEventListener("click", () => { hiitCircuits.push(newHiitCircuit()); renderHiitSetup(); });
  $("#hiit-circuits").addEventListener("change", event => {
    const input = event.target.closest("[data-hiit-field]");
    if (!input) return;
    hiitCircuits[Number(input.dataset.circuit)][input.dataset.hiitField] = input.value === "" ? NaN : Number(input.value);
    updateHiitEstimate();
  });
  $("#hiit-circuits").addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.hasAttribute("data-hiit-add-exercise")) {
      const index = Number(button.dataset.hiitAddExercise);
      const select = $("#hiit-circuits").querySelector('[data-hiit-select="' + index + '"]');
      if (!select.value) { $("#hiit-setup-feedback").textContent = "No hay más ejercicios disponibles."; return; }
      if (hiitCircuits[index].exercises.length >= 6) { $("#hiit-setup-feedback").textContent = "Cada circuito admite hasta 6 ejercicios."; return; }
      hiitCircuits[index].exercises.push(select.value);
    } else if (button.hasAttribute("data-hiit-remove-circuit")) {
      hiitCircuits.splice(Number(button.dataset.hiitRemoveCircuit), 1);
    } else if (button.hasAttribute("data-hiit-remove-exercise")) {
      hiitCircuits[Number(button.dataset.circuit)].exercises.splice(Number(button.dataset.slot), 1);
    } else if (button.hasAttribute("data-hiit-move")) {
      const list = hiitCircuits[Number(button.dataset.circuit)].exercises;
      const slot = Number(button.dataset.slot), next = slot + Number(button.dataset.hiitMove);
      if (next >= 0 && next < list.length) [list[slot], list[next]] = [list[next], list[slot]];
    } else return;
    $("#hiit-setup-feedback").textContent = "";
    renderHiitSetup();
  });
  async function startHiit(circuits, duration, lowImpact) {
    if (startingSession) throw new Error("Espera a que termine la creación de la sesión.");
    if (current && current.status === "en curso") throw new Error("Finaliza la sesión en curso antes de crear otra.");
    startingSession = true;
    try {
      await refresh();
      if (![15, 20].includes(duration)) throw new Error("Selecciona 15 o 20 minutos.");
      hiit.validate(circuits, data.exercises, data.profile, data.allSets, lowImpact);
      const names = [...new Set(circuits.flatMap(circuit => circuit.exercises))];
      const selected = names.map(name => data.exercises.find(ex => ex.name === name));
      const warmup = hiitWarmup(duration);
      const session = {
        id: crypto.randomUUID(), date: new Date().toISOString(), type: "HIIT", name: "HIIT · A tu ritmo",
        goal: "Circuitos adaptados a tu ritmo", muscles: [...new Set(selected.map(ex => ex.muscle))], secondary: [],
        exercises: selected.map(logic.sessionExercise), status: "en curso", duration: "", notes: "",
        hiit: { target: duration, warmup, cooldown: warmup, circuits: structuredClone(circuits), lowImpact,
          elapsedMs: 0, running: false, finished: false, interrupted: false, completed: [], pain: [], discarded: [], pending: null }
      };
      current = session;
      exerciseIndex = 0;
      seriesNumber = 1;
      drafts = {};
      data.sessions.push(session);
      if (!persist()) { data.sessions.pop(); current = null; throw new Error("No se pudo guardar la sesión en este dispositivo."); }
      renderHiit();
      show("hiit-workout");
      updateHome();
      notice("HIIT preparado. Ajusta la intensidad y pulsa iniciar cuando estés listo.");
    } finally { startingSession = false; }
  }
  $("#hiit-random").addEventListener("click", event => run(event.currentTarget, async () => {
    try {
      await refresh();
      const duration = hiitDuration();
      const lowImpact = $("#hiit-low-impact").checked;
      const localLast = data.sessions.filter(session => session.type === "HIIT" && session.status === "finalizada" && session.hiit)
        .slice().sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
      const lastRow = data.history.filter(row => hiit.isSummary(row)).slice()
        .sort((a, b) => String(b.date).localeCompare(String(a.date)) || b.row - a.row)[0];
      const remoteLast = lastRow && hiit.readSummaries(data.history).get(lastRow.sessionId);
      const previous = localLast && (!remoteLast || String(localLast.date) >= String(lastRow.date)) ?
        localLast.hiit.circuits[0].exercises : remoteLast ? remoteLast.circuits[0].exercises : [];
      const circuit = hiit.randomCircuit(data.exercises, data.profile, data.allSets, duration, lowImpact, previous);
      await startHiit([circuit], duration, lowImpact);
    } catch (error) { $("#hiit-setup-feedback").textContent = error.message; throw error; }
  }));
  $("#hiit-custom-start").addEventListener("click", event => run(event.currentTarget, async () => {
    try { await startHiit(hiitCircuits, hiitDuration(), $("#hiit-low-impact").checked); }
    catch (error) { $("#hiit-setup-feedback").textContent = error.message; throw error; }
  }));
  $("#resume").addEventListener("click", event => run(event.currentTarget, async () => {
    await refresh();
    reviewExercise = null;
    openCurrentWorkout();
  }));
  function openCurrentWorkout() {
    if (current.type === "HIIT") { renderHiit(); show("hiit-workout"); }
    else { renderWorkout(); show("workout"); }
  }
  function stopHiitTimer() { clearInterval(hiitTimer); hiitTimer = null; }
  function hiitPhases() { return hiit.timeline(current.hiit.circuits, current.hiit.warmup, current.hiit.cooldown); }
  function hiitPhase() { return hiit.position(hiitPhases(), current.hiit.elapsedMs); }
  function hiitPhaseName(phase) {
    return phase && phase.circuit != null ? current.hiit.circuits[phase.circuit].exercises[phase.slot] : "";
  }
  function hiitOptions(lowImpact) {
    const state = current.hiit;
    const impact = state.lowImpact || lowImpact;
    const pain = JSON.stringify(state.pain);
    let cached = hiitAllowedCache.find(entry => entry.profile === data.profile && entry.sets === data.allSets && entry.pain === pain && entry.impact === impact);
    if (!cached) {
      cached = { profile: data.profile, sets: data.allSets, pain, impact,
        exercises: hiit.available(data.exercises, data.profile, data.allSets, impact, state.pain) };
      hiitAllowedCache = hiitAllowedCache.filter(entry => entry.profile === data.profile && entry.sets === data.allSets && entry.pain === pain);
      hiitAllowedCache.push(cached);
    }
    return cached.exercises;
  }
  function hiitExerciseAllowed(name) {
    return hiitOptions(false).some(ex => ex.name === name);
  }
  function pauseHiit() {
    const state = current.hiit;
    if (state.running) state.elapsedMs = Math.min(hiitBaseElapsed + Math.max(0, Date.now() - hiitStartedAt), hiitTotal(state.circuits, state.target) * 1000);
    state.running = false;
    stopHiitTimer();
    persist();
  }
  function renderHiit() {
    const state = current.hiit;
    const phases = hiitPhases();
    const position = hiit.position(phases, state.elapsedMs);
    const phase = position.phase;
    const name = hiitPhaseName(phase);
    const work = !!phase && phase.kind === "work";
    const labels = { warmup: "CALENTAMIENTO", work: "TRABAJO", rest: "DESCANSO", roundRest: "DESCANSO ENTRE RONDAS", cooldown: "VUELTA A LA CALMA" };
    $("#hiit-phase").textContent = state.finished ? (state.interrupted ? "SESIÓN INTERRUMPIDA" : "SESIÓN TERMINADA") : labels[phase.kind];
    $("#hiit-exercise").textContent = phase && name ? name : state.finished ? "HIIT finalizado" : labels[phase.kind];
    $("#hiit-progress").textContent = phase && phase.circuit != null ?
      "Circuito " + (phase.circuit + 1) + " de " + state.circuits.length + " · Ronda " + (phase.round + 1) + " de " +
      state.circuits[phase.circuit].rounds + " · Ejercicio " + (phase.slot + 1) + " de " + state.circuits[phase.circuit].exercises.length : "";
    $("#hiit-time").textContent = timerText(position.remainingMs);
    $("#hiit-total").textContent = timerText(Math.max(0, hiitTotal(state.circuits, state.target) * 1000 - state.elapsedMs));
    $(".hiit-clock").dataset.phase = phase ? phase.kind : "finished";
    $("#hiit-start").disabled = state.running || state.finished || !!state.pending;
    $("#hiit-pause").disabled = !state.running;
    const marked = work && state.completed.some(item => item.circuit === phase.circuit && item.round === phase.round && item.slot === phase.slot);
    $("#hiit-done").disabled = !work || state.finished || !!state.pending || marked || (work && !hiitExerciseAllowed(name));
    $("#hiit-change").disabled = !work || state.finished || !!state.pending;
    $("#hiit-change-low").disabled = !work || state.finished || !!state.pending;
    const currentEntry = data.exercises.find(ex => ex.name === name);
    const alternatives = work && currentEntry ? hiitOptions(true)
      .filter(ex => ex.hiitGroup === currentEntry.hiitGroup && !state.circuits[phase.circuit].exercises.includes(ex.name) &&
        !state.discarded.includes(ex.name)).slice(0, 3) : [];
    $("#hiit-alternatives").textContent = alternatives.length ? "Opciones de bajo impacto: " + alternatives.map(ex => ex.name).join(", ") + ". Solo si las toleras." : "";
    $("#hiit-pain").disabled = !work || state.finished || !!state.pending || state.pain.includes(name);
    $("#hiit-finish").disabled = state.finished;
    $("#hiit-save-card").hidden = !state.finished;
    $("#hiit-notes").disabled = !!state.pending;
    $("#hiit-discard").disabled = !!state.pending || savingSet;
    if (document.activeElement !== $("#hiit-notes")) $("#hiit-notes").value = current.notes || "";
  }
  function tickHiit() {
    if (!current || !current.hiit || !current.hiit.running) { stopHiitTimer(); return; }
    const state = current.hiit;
    const previousPosition = hiitPhase();
    const previousElapsed = state.elapsedMs;
    const previous = previousPosition.index;
    const total = hiitTotal(state.circuits, state.target) * 1000;
    state.elapsedMs = Math.min(total, hiitBaseElapsed + Math.max(0, Date.now() - hiitStartedAt));
    let start = 0;
    let restrictedStart = null;
    for (const phase of hiitPhases()) {
      const end = start + phase.seconds * 1000;
      if (phase.kind === "work" && end > previousElapsed && start < state.elapsedMs && !hiitExerciseAllowed(hiitPhaseName(phase))) {
        restrictedStart = Math.max(start, previousElapsed);
        break;
      }
      start = end;
    }
    if (restrictedStart !== null) state.elapsedMs = restrictedStart;
    const next = hiitPhase();
    if (!next.phase) {
      state.running = false;
      state.finished = true;
      stopHiitTimer();
      persist();
      notice("HIIT terminado. Revisa y guarda los ejercicios que has confirmado.");
    } else if (restrictedStart !== null || (next.phase.kind === "work" && !hiitExerciseAllowed(hiitPhaseName(next.phase)))) {
      state.running = false;
      stopHiitTimer();
      persist();
      notice("El ejercicio está restringido o ha provocado molestias. Cambia de ejercicio antes de continuar.", true);
    } else if (next.index !== previous || Date.now() - hiitLastPersist >= 5000) {
      persist();
      hiitLastPersist = Date.now();
    }
    renderHiit();
  }
  $("#hiit-start").addEventListener("click", () => {
    if (!current || !current.hiit || current.hiit.finished || current.hiit.running) return;
    const phase = hiitPhase().phase;
    if (phase && phase.kind === "work" && !hiitExerciseAllowed(hiitPhaseName(phase))) {
      $("#hiit-feedback").textContent = "Este ejercicio está restringido o ha provocado molestias. Cámbialo antes de continuar.";
      return;
    }
    hiitBaseElapsed = current.hiit.elapsedMs;
    hiitStartedAt = Date.now();
    hiitLastPersist = Date.now();
    current.hiit.running = true;
    if (!persist()) { current.hiit.running = false; return; }
    stopHiitTimer();
    hiitTimer = setInterval(tickHiit, 250);
    $("#hiit-feedback").textContent = "Adapta la intensidad a tu ritmo.";
    renderHiit();
  });
  $("#hiit-pause").addEventListener("click", () => { pauseHiit(); renderHiit(); });
  $("#hiit-done").addEventListener("click", () => {
    const phase = hiitPhase().phase;
    if (!phase || phase.kind !== "work" || current.hiit.finished || !hiitExerciseAllowed(hiitPhaseName(phase))) return;
    const state = current.hiit;
    if (state.completed.some(item => item.circuit === phase.circuit && item.round === phase.round && item.slot === phase.slot)) return;
    state.completed.push({ circuit: phase.circuit, round: phase.round, slot: phase.slot, name: hiitPhaseName(phase) });
    if (!persist()) { state.completed.pop(); return; }
    $("#hiit-feedback").textContent = "Ejercicio confirmado como completado.";
    renderHiit();
  });
  $("#hiit-pain").addEventListener("click", () => {
    const phase = hiitPhase().phase;
    if (!phase || phase.kind !== "work" || current.hiit.finished) return;
    pauseHiit();
    const name = hiitPhaseName(phase);
    if (!current.hiit.pain.includes(name)) current.hiit.pain.push(name);
    if (!persist()) { current.hiit.pain = current.hiit.pain.filter(item => item !== name); return; }
    $("#hiit-feedback").textContent = "Molestia registrada. Detente y cambia de ejercicio; solo realiza alternativas que toleres.";
    renderHiit();
  });
  function changeHiitExercise(lowImpact) {
    const phase = hiitPhase().phase;
    if (!phase || phase.kind !== "work" || current.hiit.finished) return;
    const state = current.hiit, circuit = state.circuits[phase.circuit], name = circuit.exercises[phase.slot];
    const old = data.exercises.find(ex => ex.name === name);
    const candidates = hiitOptions(lowImpact)
      .filter(ex => !circuit.exercises.includes(ex.name) && !state.discarded.includes(ex.name));
    if (!candidates.length) { $("#hiit-feedback").textContent = "No quedan alternativas compatibles sin repetir en este circuito."; return; }
    const same = old ? candidates.filter(ex => ex.hiitGroup === old.hiitGroup) : [];
    const pool = same.length ? same : candidates;
    const replacement = pool[Math.floor(Math.random() * pool.length)];
    const previousExercises = current.exercises, previousMuscles = current.muscles;
    circuit.exercises[phase.slot] = replacement.name;
    state.discarded.push(name);
    const names = [...new Set(state.circuits.flatMap(item => item.exercises))];
    const selected = names.map(item => data.exercises.find(ex => ex.name === item));
    current.exercises = selected.map(logic.sessionExercise);
    current.muscles = [...new Set(selected.map(ex => ex.muscle))];
    if (!persist()) {
      circuit.exercises[phase.slot] = name;
      state.discarded.pop();
      current.exercises = previousExercises;
      current.muscles = previousMuscles;
      return;
    }
    $("#hiit-feedback").textContent = "Ejercicio cambiado. No reinicia el intervalo; realiza la alternativa solo si la toleras.";
    renderHiit();
  }
  $("#hiit-change").addEventListener("click", () => changeHiitExercise(false));
  $("#hiit-change-low").addEventListener("click", () => changeHiitExercise(true));
  $("#hiit-finish").addEventListener("click", () => {
    if (!current || !current.hiit || current.hiit.finished || savingSet) return;
    if (!window.confirm("¿Finalizar el HIIT ahora? Solo se contarán los ejercicios confirmados.")) return;
    pauseHiit();
    current.hiit.finished = true;
    current.hiit.interrupted = current.hiit.elapsedMs < hiitTotal(current.hiit.circuits, current.hiit.target) * 1000;
    if (!persist()) { current.hiit.finished = false; return; }
    renderHiit();
  });
  $("#hiit-notes").addEventListener("input", event => { current.notes = event.target.value; persist(); });
  $("#hiit-save").addEventListener("click", event => run(event.currentTarget, async () => {
    if (!current || !current.hiit || !current.hiit.finished || savingSet) return;
    const session = current, state = session.hiit;
    savingSet = true;
    try {
      if (!state.pending) {
        const summary = { target: state.target, duration: Math.floor(state.elapsedMs / 1000), interrupted: state.interrupted,
          warmup: state.warmup, cooldown: state.cooldown, circuits: state.circuits, completed: state.completed, pain: state.pain, notes: session.notes || "" };
        const parts = hiit.summaryParts(summary);
        if (parts.length > 1000) throw new Error("La sesión contiene demasiados datos para guardarse.");
        state.pending = parts.map((notes, index) => ({ sessionId: session.id, operationId: crypto.randomUUID(), date: session.date,
          exercise: "HIIT · sesión", number: index + 1, weight: 0, reps: 0, notes, pain: state.pain.length > 0 }));
        if (!persist()) { state.pending = null; throw new Error("No se pudo conservar el guardado para reintentar."); }
      }
      renderHiit();
      let latestRow = null;
      for (const set of state.pending) {
        try { latestRow = await request("saveSet", { set }); }
        catch (error) { connectionState(false); throw error; }
      }
      await refresh();
      if (latestRow && latestRow.row > data.historyCutoffRow) {
        const index = data.archivedSessions.findIndex(item => item.id === session.id);
        if (index >= 0) {
          data.archivedSessions.splice(index, 1);
          if (!data.sessions.some(item => item.id === session.id)) data.sessions.push(session);
        }
      }
      session.status = "finalizada";
      session.duration = Math.round(state.elapsedMs / 60000);
      if (!persist()) { session.status = "en curso"; throw new Error("La sesión se guardó, pero no se pudo actualizar este dispositivo. Reintenta."); }
      current = null;
      updateHome();
      show("home");
      $("#hiit-save-feedback").textContent = "";
      notice(guestMode ? "Sesión HIIT de demostración guardada en memoria." : "Sesión HIIT guardada en Google Sheets.");
    } catch (error) {
      $("#hiit-save-feedback").textContent = error.message || "No se pudo confirmar la sesión. Reinténtalo.";
      if (current && current.hiit) renderHiit();
      throw error;
    } finally { savingSet = false; }
  }));
  $("#hiit-discard").addEventListener("click", () => {
    if (!current || !current.hiit || !current.hiit.finished || current.hiit.pending || savingSet) return;
    if (!window.confirm("¿Descartar esta sesión HIIT sin guardarla?")) return;
    const session = current;
    const previousSessions = data.sessions, previousArchived = data.archivedSessions;
    data.sessions = data.sessions.filter(item => item.id !== session.id);
    data.archivedSessions = data.archivedSessions.filter(item => item.id !== session.id);
    current = null;
    if (!persist()) { current = session; data.sessions = previousSessions; data.archivedSessions = previousArchived; return; }
    updateHome();
    show("home");
    notice("Sesión HIIT descartada sin guardar.");
  });
  function draftKey(exercise, number) { return exercise + "|" + number; }
  function currentExercise() { return reviewExercise || current.exercises[exerciseIndex]; }
  function referenceValues(row, calisthenics, cardio, unit) {
    if (!row) return { weight: "", reps: "", distance: "", assistance: "" };
    const details = logic.calisNotes(row.notes);
    const cardioDetails = logic.cardioNotes(row.notes);
    const weight = logic.numberValue(row.weight);
    const reps = logic.numberValue(row.reps, true);
    const compatibleUnit = !calisthenics || (details.calisthenics ? details.unit === unit : unit === "repeticiones");
    return {
      weight: !cardio && weight !== null && weight <= 2000 && !/por lado/i.test(String(row.notes || "") + " " + String(row.weightDisplay || "")) &&
        (!calisthenics || weight > 0) ? String(weight) : "",
      reps: compatibleUnit && reps !== null && reps <= 10000 && (!cardio || row.sessionId) ? String(reps) : "",
      distance: cardioDetails.distance === null ? "" : String(cardioDetails.distance),
      assistance: calisthenics && details.calisthenics && compatibleUnit ? details.assistance : ""
    };
  }
  function referenceText(values, calisthenics, cardio, unit) {
    const parts = [];
    if (values.weight !== "") parts.push(values.weight.replace(".", ",") + (calisthenics ? " kg de lastre" : " kg"));
    if (values.reps !== "") parts.push(values.reps + " " + (cardio ? "minutos" : unit));
    if (values.distance !== "") parts.push(values.distance.replace(".", ",") + " km");
    if (values.assistance) parts.push("asistencia: " + values.assistance);
    return parts.length ? parts.join(" × ") : "Sin valores interpretables";
  }
  function comparisonText(reference, currentValues, calisthenics, cardio, unit, confirmed = false) {
    const changes = [];
    for (const [key, label] of [["weight", "kg"], ["reps", cardio ? "min" : unit === "segundos" ? "s" : "rep."], ["distance", "km"]]) {
      if (reference[key] === "" || currentValues[key] === "") continue;
      const before = logic.numberValue(reference[key]), now = logic.numberValue(currentValues[key]);
      if (before === null || now === null || before === now) continue;
      const difference = Number((now - before).toFixed(2));
      changes.push((difference > 0 ? "+" : "") + String(difference).replace(".", ",") + " " + label);
    }
    return changes.length ? "Actual: " + referenceText(currentValues, calisthenics, cardio, unit) +
      (confirmed ? " · Cambio registrado: " : " · Cambio sin guardar: ") + changes.join(" · ") : "";
  }
  function renderWorkout() {
    document.body.classList.remove("typing");
    const ex = currentExercise();
    if (!ex) { notice("La sesión no contiene ejercicios válidos.", true); return; }
    seriesNumber = Math.max(1, Math.min(seriesNumber, ex.sets));
    const catalogue = data.exercises.find(item => item.name === ex.name);
    const calisthenics = !!(ex.calisthenics || (catalogue && catalogue.calisthenics));
    const cardio = !!(catalogue && catalogue.types.includes("Cardio"));
    const unit = ex.unit || (catalogue && catalogue.unit) || "repeticiones";
    const profile = current.type === "Calistenia" ? { ...data.profile, equipment: current.calisEquipment || ["peso corporal"] } : data.profile;
    const restricted = !logic.isAllowed(catalogue || { name: ex.name, restricted: true }, profile, data.allSets);
    const previousSet = data.allSets.filter(row => row.sessionId === current.id && logic.normalize(row.exercise) === logic.normalize(ex.name) &&
      Number(row.number) < seriesNumber && row.reps !== "" && row.reps != null).sort((a, b) => Number(b.number) - Number(a.number))[0];
    const previous = logic.previousExercise(data.history, ex.name, current.id);
    const referenceRow = previous && (previous.byNumber.get(seriesNumber) || previous.latest);
    const reference = referenceValues(referenceRow, calisthenics, cardio, unit);
    $("#workout-summary").innerHTML = '<div class="workout-heading"><p class="eyebrow">' + escapeHtml(current.type) + '</p><h2>' + escapeHtml(current.name) + '</h2><details><summary>Detalles del entrenamiento</summary><p>' + escapeHtml(current.goal) + '</p><p class="muted">Principales: ' + escapeHtml(current.muscles.join(", ")) + " · Secundarios: " + escapeHtml(current.secondary.join(", ") || "—") + "</p></details></div>";
    $("#session-notes").value = current.notes || "";
    let html = '<article class="card exercise-card"><div class="exercise-title"><p class="eyebrow">' +
      (reviewExercise ? "EJERCICIO RETIRADO DE LA SESIÓN" : "EJERCICIO " + (exerciseIndex + 1) + " DE " + current.exercises.length) +
      '</p><div class="progress-track"><span style="width:' + ((exerciseIndex + 1) / current.exercises.length * 100) + '%"></span></div><h2>' + escapeHtml(ex.name) + '</h2><p class="exercise-meta">' + escapeHtml(ex.muscle) + " · " + ex.sets + " series × " + escapeHtml(ex.reps) + " · Descanso " + ex.rest + " s</p></div>";
    if (reviewExercise) {
      html += '<button type="button" class="secondary wide" data-review-return>Volver a la sesión</button>';
    } else if (current.status === "en curso") {
      html += '<div class="replacement-actions"><button type="button" class="secondary" data-replace>CAMBIAR EJERCICIO</button><button type="button" class="secondary" data-replace>No puedo realizarlo</button></div><div id="replacement-feedback" class="replacement-options" role="status" aria-live="polite"></div>';
    }
    html += '<div class="load-badge">' + (previous ? 'Anterior: <strong>' + escapeHtml(referenceText(reference, calisthenics, cardio, unit)) + '</strong><p>' +
      (previous.count === null ? "Número de series no identificable" : previous.count + (previous.count === 1 ? " serie identificada" : " series identificadas")) +
      (previous.byNumber.has(seriesNumber) ? " · Serie " + seriesNumber : " · Referencia general") + "</p>" : "<strong>Sin registros anteriores</strong>") +
      (referenceRow && !cardio && reference.weight === "" && referenceRow.weight != null &&
        String(referenceRow.weight).trim() !== "" && (logic.numberValue(referenceRow.weight) === null ||
        /por lado/i.test(String(referenceRow.notes || "") + " " + String(referenceRow.weightDisplay || ""))) ?
        "<p>Carga anterior: " + escapeHtml(logic.loadText(referenceRow)) + " (no precargada).</p>" : "") +
      (previousSet ? '<p>Serie anterior: ' + escapeHtml(previousSet.reps) + " " + escapeHtml(logic.calisNotes(previousSet.notes).unit || (cardio ? "minutos" : "repeticiones")) + "</p>" : '<p>Serie anterior: sin registro</p>') + "</div>";
    if (restricted) html += '<p class="tag">Ejercicio restringido o no disponible. Si provoca molestias, detente y no lo realices.</p>';
    if (calisthenics && catalogue && catalogue.alternatives) html += '<p class="muted">Opciones de dificultad: ' + escapeHtml(catalogue.alternatives) + " Solo si las toleras.</p>";
    html += '<div class="series-tabs" aria-label="Seleccionar serie">';
    for (let n = 1; n <= ex.sets; n++) {
      const saved = data.allSets.find(s => s.sessionId === current.id && s.exercise === ex.name && s.number === n);
      const pending = drafts[draftKey(ex.name, n)];
      const state = pending ? "pendiente" : saved ? "guardada" : "sin guardar";
      html += '<button type="button" data-series="' + n + '" aria-current="' + (n === seriesNumber) + '" aria-label="Serie ' + n + ", " + state + '">Serie ' + n + (saved && !pending ? " ✓" : "") + "</button>";
    }
    const saved = data.allSets.find(s => s.sessionId === current.id && s.exercise === ex.name && s.number === seriesNumber);
    const draft = drafts[draftKey(ex.name, seriesNumber)];
    const prefill = current.status === "en curso" && previous ? reference : {};
    const set = draft || saved || prefill;
    const details = draft ? { notes: draft.notes || "", assistance: draft.assistance || "", distance: draft.distance || "" } :
      saved ? (cardio ? logic.cardioNotes(set.notes) : logic.calisNotes(set.notes)) : { notes: "", assistance: prefill.assistance || "", distance: prefill.distance || "" };
    const confirmed = saved && !draft;
    html += '</div><form class="set-form" data-number="' + seriesNumber + '"><div class="set-head"><h3>Serie ' + seriesNumber + '</h3><span class="set-status' + (confirmed ? ' saved' : '') + '">' + (confirmed ? "Guardada · corregir añade una fila" : "Pendiente") + '</span></div><div class="set-fields">' +
      (calisthenics ? '<label>' + (unit === "segundos" ? "Segundos" : "Repeticiones") + '<input name="reps" type="number" min="0" max="10000" step="1" inputmode="numeric" required value="' + escapeHtml(set.reps == null ? "" : set.reps) + '"></label><label>Lastre adicional (kg) <small>Opcional; vacío significa sin lastre.</small><input name="weight" type="number" min="0" max="2000" step="any" inputmode="decimal" value="' + escapeHtml(set.weight == null || set.weight === 0 ? "" : set.weight) + '"></label><label>Asistencia <small>Opcional: banda, máquina o nivel utilizado.</small><input name="assistance" maxlength="100" value="' + escapeHtml(details.assistance || "") + '"></label>' :
        cardio ? '<input name="weight" type="hidden" value="0"><label>Minutos<input name="reps" type="number" min="0" max="10000" step="1" inputmode="numeric" required value="' + escapeHtml(set.reps == null ? "" : set.reps) + '"></label><label>Distancia (km) <small>Opcional</small><input name="distance" type="number" min="0" max="10000" step="any" inputmode="decimal" value="' + escapeHtml(details.distance == null ? "" : details.distance) + '"></label>' :
        '<label>Peso (kg)<input name="weight" type="number" min="0" max="2000" step="any" inputmode="decimal" required value="' + escapeHtml(set.weight == null ? "" : set.weight) + '"></label><label>Repeticiones<input name="reps" type="number" min="0" max="10000" step="1" inputmode="numeric" required value="' + escapeHtml(set.reps == null ? "" : set.reps) + '"></label>') +
      '</div><p id="set-comparison" class="muted" role="status">' + escapeHtml(comparisonText(reference, { weight: set.weight == null ? "" : String(set.weight), reps: set.reps == null ? "" : String(set.reps), distance: details.distance == null ? "" : String(details.distance) }, calisthenics, cardio, unit, confirmed)) +
      '</p><details' + (details.notes ? " open" : "") + '><summary>Observaciones</summary><label>Nota opcional<input name="notes" maxlength="500" value="' + escapeHtml(details.notes || "") + '"></label></details><label class="pain"><input name="pain" type="checkbox" ' + (saved || draft ? (set.pain ? "checked" : "") : "") + '> Dolor o molestias</label>' +
      (draft && draft.pending ? '<button type="button" class="secondary wide" data-restore-pending>Restablecer datos del guardado pendiente</button>' : "") +
      '<p id="exercise-feedback" class="muted" role="status">' + (lastSaved && lastSaved.sessionId === current.id && lastSaved.exercise === ex.name && lastSaved.number === seriesNumber && confirmed ? (guestMode ? "✓ Serie de demostración guardada en memoria." : "✓ Serie guardada en Google Sheets.") : "") + '</p><button type="submit">GUARDAR SERIE</button></form><button id="quick-rest" class="secondary wide" type="button">Iniciar descanso · <span id="quick-rest-time">' + escapeHtml(timerText(timerRemaining)) + "</span></button>";
    $("#exercise-view").innerHTML = html + "</article>";
    $("#previous").disabled = exerciseIndex === 0;
    $("#next").disabled = exerciseIndex === current.exercises.length - 1;
    $("#previous").hidden = !!reviewExercise;
    $("#next").hidden = !!reviewExercise;
    $("#next").textContent = "Ir al siguiente →";
    $("#finish-workout").hidden = current.status === "finalizada";
  }
  function replaceExercise(muscle) {
    const ex = current.exercises[exerciseIndex];
    const feedback = $("#replacement-feedback");
    if (reviewExercise || current.status !== "en curso") return;
    if (savingSet) {
      feedback.textContent = "Espera a que termine el guardado de la serie.";
      return;
    }
    const keys = Object.keys(drafts).filter(key => key.startsWith(ex.name + "|"));
    if (keys.some(key => drafts[key].pending)) {
      feedback.textContent = "Hay un guardado sin confirmar. Reinténtalo antes de cambiar de ejercicio.";
      return;
    }
    const profile = current.type === "Calistenia" ? { ...data.profile, equipment: current.calisEquipment || ["peso corporal"] } : data.profile;
    const available = logic.replacementOptions(current, data.exercises, profile, data.allSets, exerciseIndex);
    if (!available.length) {
      feedback.textContent = "No quedan alternativas disponibles sin repetir o sin restricciones.";
      return;
    }
    const sameMuscle = available.filter(item => logic.normalize(item.muscle) === logic.normalize(ex.muscle));
    if (!muscle && !sameMuscle.length) {
      const groups = [...new Set(available.map(item => item.muscle))].sort((a, b) => a.localeCompare(b, "es"));
      feedback.innerHTML = "<p>No quedan alternativas del mismo grupo muscular. Elige otro grupo; solo realiza ejercicios que toleres.</p>" +
        groups.map(group => '<button type="button" class="secondary" data-replacement-muscle="' + escapeHtml(group) + '">' + escapeHtml(group) + "</button>").join("");
      return;
    }
    const candidates = muscle ? available.filter(item => logic.normalize(item.muscle) === logic.normalize(muscle)) : sameMuscle;
    if (!candidates.length) { feedback.textContent = "Ese grupo ya no tiene alternativas disponibles."; return; }
    const hasSaved = data.allSets.some(row => row.sessionId === current.id && logic.normalize(row.exercise) === logic.normalize(ex.name));
    if ((hasSaved || keys.length) && !window.confirm(
      (hasSaved ? "Las series guardadas permanecerán en el historial y podrán corregirse. " : "") +
      (keys.length ? "Los datos sin guardar de este ejercicio se descartarán. " : "") + "¿Cambiar de ejercicio?")) return;
    const replacement = candidates[Math.floor(Math.random() * candidates.length)];
    const previous = { exercises: current.exercises, discardedExercises: current.discardedExercises, retiredExercises: current.retiredExercises, muscles: current.muscles,
      secondary: current.secondary, drafts, seriesNumber };
    current.exercises = current.exercises.map((item, index) => index === exerciseIndex ? logic.sessionExercise(replacement) : item);
    current.discardedExercises = [...(current.discardedExercises || []), ex.name];
    if (hasSaved) current.retiredExercises = [...(current.retiredExercises || []), ex];
    current.muscles = [...new Set(current.exercises.map(item => item.muscle))];
    current.secondary = [...new Set(current.exercises.flatMap(item => {
      const entry = data.exercises.find(candidate => candidate.name === item.name);
      return entry ? entry.secondary || [] : [];
    }))].filter(group => !current.muscles.includes(group));
    drafts = { ...drafts };
    keys.forEach(key => { delete drafts[key]; });
    seriesNumber = 1;
    if (!persist()) {
      current.exercises = previous.exercises;
      current.discardedExercises = previous.discardedExercises;
      current.retiredExercises = previous.retiredExercises;
      current.muscles = previous.muscles;
      current.secondary = previous.secondary;
      drafts = previous.drafts;
      seriesNumber = previous.seriesNumber;
      feedback.textContent = "No se pudo guardar el cambio en este dispositivo.";
      return;
    }
    lastSaved = null;
    setTimerSeconds(replacement.rest || 90);
    renderWorkout();
    $("#replacement-feedback").textContent = "Ejercicio sustituido. Realiza la alternativa solo si la toleras.";
  }
  $("#exercise-view").addEventListener("click", event => {
    const button = event.target.closest("button[data-series]");
    if (button) {
      seriesNumber = Number(button.dataset.series);
      persist();
      renderWorkout();
    } else {
      const group = event.target.closest("button[data-replacement-muscle]");
      if (group) replaceExercise(group.dataset.replacementMuscle);
      else if (event.target.closest("button[data-replace]")) replaceExercise();
      else if (event.target.closest("button[data-restore-pending]")) {
        if (savingSet) { $("#exercise-feedback").textContent = "Espera a que termine el guardado anterior."; return; }
        const ex = currentExercise();
        const key = draftKey(ex.name, seriesNumber);
        const previous = drafts[key];
        if (!previous || !previous.pending) return;
        const pending = previous.pending;
        const catalogue = data.exercises.find(item => item.name === ex.name);
        const calisthenics = !!(ex.calisthenics || (catalogue && catalogue.calisthenics));
        const cardio = !!(catalogue && catalogue.types.includes("Cardio"));
        const details = calisthenics ? logic.calisNotes(pending.notes) : cardio ? logic.cardioNotes(pending.notes) : { notes: pending.notes };
        drafts[key] = { weight: String(pending.weight), reps: String(pending.reps), notes: details.notes,
          assistance: details.assistance || "", distance: details.distance == null ? "" : String(details.distance), pain: pending.pain, pending };
        if (!persist()) { drafts[key] = previous; return; }
        renderWorkout();
        $("#exercise-feedback").textContent = "Datos restablecidos. Pulsa GUARDAR SERIE para reintentar.";
      }
      else if (event.target.closest("button[data-review-return]")) { reviewExercise = null; seriesNumber = 1; renderWorkout(); }
      else if (event.target.closest("#quick-rest")) startTimer();
    }
  });
  $("#exercise-view").addEventListener("input", event => {
    const form = event.target.closest(".set-form");
    if (!form) return;
    const key = draftKey(currentExercise().name, Number(form.dataset.number));
    const pending = drafts[key] && drafts[key].pending;
    drafts[key] = {
      weight: form.elements.weight.value, reps: form.elements.reps.value,
      notes: form.elements.notes.value, assistance: form.elements.assistance ? form.elements.assistance.value : "",
      distance: form.elements.distance ? form.elements.distance.value : "", pain: form.elements.pain.checked,
      ...(pending ? { pending } : {})
    };
    const ex = currentExercise();
    const catalogue = data.exercises.find(item => item.name === ex.name);
    const calisthenics = !!(ex.calisthenics || (catalogue && catalogue.calisthenics));
    const cardio = !!(catalogue && catalogue.types.includes("Cardio"));
    const unit = ex.unit || (catalogue && catalogue.unit) || "repeticiones";
    const previous = logic.previousExercise(data.history, ex.name, current.id);
    const row = previous && (previous.byNumber.get(Number(form.dataset.number)) || previous.latest);
    const reference = referenceValues(row, calisthenics, cardio, unit);
    $("#set-comparison").textContent = comparisonText(reference, drafts[key], calisthenics, cardio, unit);
    const status = form.querySelector(".set-status");
    if (status) { status.textContent = "Pendiente"; status.className = "set-status"; }
    const feedback = $("#exercise-feedback");
    if (feedback) feedback.textContent = "";
    persist();
  });
  $("#exercise-view").addEventListener("submit", event => {
    if (!event.target.matches(".set-form")) return;
    event.preventDefault();
    const form = event.target;
    const session = current;
    const exerciseDetails = currentExercise();
    const exercise = exerciseDetails.name;
    const catalogue = data.exercises.find(item => item.name === exercise);
    const calisthenics = !!(exerciseDetails.calisthenics || (catalogue && catalogue.calisthenics));
    const cardio = !!(catalogue && catalogue.types.includes("Cardio"));
    const unit = exerciseDetails.unit || (catalogue && catalogue.unit) || "repeticiones";
    const assistance = calisthenics ? form.elements.assistance.value.trim() : "";
    const userNotes = form.elements.notes.value.trim();
    const distanceText = cardio && form.elements.distance ? form.elements.distance.value.trim() : "";
    const distance = distanceText ? logic.numberValue(distanceText) : null;
    const notes = calisthenics ? logic.calisNotesText(unit, assistance, userNotes) : cardio ? logic.cardioNotesText(distance, userNotes) : userNotes;
    const number = Number(form.dataset.number);
    const saved = data.allSets.find(item => item.sessionId === session.id && item.exercise === exercise && item.number === number);
    const date = saved ? saved.date : (current.status === "finalizada" ? current.date : new Date().toISOString());
    const existingDraft = drafts[draftKey(exercise, number)];
    if (savingSet) {
      $("#exercise-feedback").textContent = "Espera a que termine el guardado anterior.";
      notice("Espera a que termine el guardado anterior.", true);
      return;
    }
    if (saved && !(existingDraft && existingDraft.pending) && Number(form.elements.weight.value) === saved.weight &&
        Number(form.elements.reps.value) === saved.reps &&
        (notes === saved.notes || (calisthenics && !logic.calisNotes(saved.notes).calisthenics && !assistance && userNotes === saved.notes)) &&
        form.elements.pain.checked === saved.pain) {
      $("#exercise-feedback").textContent = "Esta serie ya está guardada. Cambia sus datos para corregirla.";
      notice("Esta serie ya está guardada. Cambia sus datos para corregirla.");
      return;
    }
    savingSet = true;
    $("#finish-workout").disabled = true;
    run(event.submitter, async () => {
      try {
        const key = draftKey(exercise, number);
        const draft = drafts[key] || {};
        if (distanceText && (distance === null || distance > 10000)) throw new Error("Introduce una distancia válida entre 0 y 10000 km.");
        if (notes.length > 500) throw new Error("Las observaciones y la asistencia son demasiado largas para guardarlas juntas.");
        if (draft.pending && (draft.pending.weight !== Number(form.elements.weight.value) || draft.pending.reps !== Number(form.elements.reps.value) ||
            draft.pending.notes !== notes || draft.pending.pain !== form.elements.pain.checked)) {
          throw new Error("Hay un guardado sin confirmar. Restablece sus datos y reinténtalo antes de cambiarlos.");
        }
        const set = draft.pending || { sessionId: session.id, operationId: crypto.randomUUID(), date, exercise, number, weight: Number(form.elements.weight.value), reps: Number(form.elements.reps.value), notes, pain: form.elements.pain.checked };
        drafts[key] = { weight: form.elements.weight.value, reps: form.elements.reps.value, notes: form.elements.notes.value, assistance, distance: distanceText, pain: form.elements.pain.checked, pending: set };
        if (!persist()) throw new Error("No se pudo conservar el borrador para un reintento seguro.");
        let savedRow;
        try { savedRow = await request("saveSet", { set }); }
        catch (error) { connectionState(false); throw error; }
        await refresh();
        if (savedRow && savedRow.row > data.historyCutoffRow) {
          const index = data.archivedSessions.findIndex(item => item.id === session.id);
          if (index >= 0) {
            data.archivedSessions.splice(index, 1);
            if (!data.sessions.some(item => item.id === session.id)) data.sessions.push(session);
          }
        }
        if (current && current.id === session.id) {
          delete drafts[key];
          if (!persist()) throw new Error("La serie se guardó, pero no se pudo actualizar la recuperación local.");
          lastSaved = { sessionId: session.id, exercise, number };
          renderWorkout();
        }
        notice(guestMode ? "Serie de demostración guardada en memoria." : set.pain ? "Serie guardada. El ejercicio queda restringido para futuras sesiones; detente si sientes dolor." : "Serie guardada en Google Sheets.");
      } catch (error) {
        if (current && current.id === session.id && currentExercise().name === exercise && seriesNumber === number) {
          renderWorkout();
          const feedback = $("#exercise-feedback");
          feedback.className = "form-error";
          feedback.textContent = "No se pudo confirmar el guardado. " + (error.message || "Inténtalo de nuevo.");
        }
        throw error;
      } finally {
        savingSet = false;
        $("#finish-workout").disabled = false;
      }
    });
  });
  $("#previous").addEventListener("click", () => { exerciseIndex--; seriesNumber = 1; lastSaved = null; setTimerSeconds(current.exercises[exerciseIndex].rest || 90); persist(); renderWorkout(); });
  $("#next").addEventListener("click", () => { exerciseIndex++; seriesNumber = 1; lastSaved = null; setTimerSeconds(current.exercises[exerciseIndex].rest || 90); persist(); renderWorkout(); });
  $("#session-notes").addEventListener("input", event => { current.notes = event.target.value; persist(); });
  $("#session-notes-form").addEventListener("submit", event => {
    event.preventDefault();
    run(event.submitter, async () => {
      if (!persist()) throw new Error("No se pudieron guardar las observaciones en este dispositivo.");
      notice(guestMode ? "Observaciones de demostración guardadas en memoria." : "Observaciones guardadas en este dispositivo.");
    });
  });
  $("#copy-workout").addEventListener("click", event => run(event.currentTarget, async () => {
    await navigator.clipboard.writeText(logic.formatWorkout(current, data.history));
    notice("Entrenamiento copiado.");
  }));
  $("#finish-workout").addEventListener("click", event => run(event.currentTarget, async () => {
    if (Object.keys(drafts).length && !window.confirm("Hay datos de series sin guardar. ¿Finalizar de todos modos?")) return;
    if (!window.confirm("¿Finalizar el entrenamiento?")) return;
    const finished = { ...current, status: "finalizada", duration: Math.max(0, Math.round((Date.now() - new Date(current.date).getTime()) / 60000)) };
    const index = data.sessions.findIndex(session => session.id === current.id);
    const archivedIndex = data.archivedSessions.findIndex(session => session.id === current.id);
    const previous = current;
    const previousDrafts = drafts;
    if (index >= 0) data.sessions[index] = finished;
    else if (archivedIndex >= 0) data.archivedSessions[archivedIndex] = finished;
    current = finished;
    drafts = {};
    if (!persist()) {
      if (index >= 0) data.sessions[index] = previous;
      else if (archivedIndex >= 0) data.archivedSessions[archivedIndex] = previous;
      current = previous;
      drafts = previousDrafts;
      throw new Error("No se pudo finalizar la sesión en este dispositivo.");
    }
    current = null;
    updateHome();
    show("home");
    notice(guestMode ? "Entrenamiento de demostración finalizado en memoria." : "Entrenamiento finalizado en este dispositivo. Las series confirmadas permanecen en Google Sheets.");
  }));
  function timerText(milliseconds) {
    const remaining = Math.max(0, Math.ceil(milliseconds / 1000));
    return String(Math.floor(remaining / 60)).padStart(2, "0") + ":" + String(remaining % 60).padStart(2, "0");
  }
  function displayTimer(milliseconds) {
    $("#timer-display").textContent = timerText(milliseconds);
    const quickTime = $("#quick-rest-time");
    if (quickTime) quickTime.textContent = timerText(milliseconds);
  }
  function setTimerSeconds(seconds) {
    clearInterval(timer);
    timer = null;
    timerPaused = false;
    timerRemaining = seconds * 1000;
    $("#timer-seconds").value = seconds;
    displayTimer(timerRemaining);
  }
  $("#timer-presets").addEventListener("click", event => {
    const button = event.target.closest("button[data-seconds]");
    if (button) setTimerSeconds(Number(button.dataset.seconds));
  });
  $("#timer-seconds").addEventListener("change", () => {
    const seconds = Number($("#timer-seconds").value);
    if (Number.isInteger(seconds) && seconds >= 1 && seconds <= 3600) setTimerSeconds(seconds);
    else notice("Introduce entre 1 y 3600 segundos.", true);
  });
  function startTimer() {
    const seconds = Number($("#timer-seconds").value);
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 3600) { notice("Introduce entre 1 y 3600 segundos.", true); return; }
    if (timer) return;
    if (!timerPaused || timerRemaining <= 0) timerRemaining = seconds * 1000;
    timerPaused = false;
    clearInterval(timer);
    timerEnd = Date.now() + timerRemaining;
    function tick() {
      timerRemaining = Math.max(0, timerEnd - Date.now());
      displayTimer(timerRemaining);
      if (!timerRemaining) { clearInterval(timer); timer = null; notice("Descanso terminado."); }
    }
    tick();
    if (timerRemaining > 0) timer = setInterval(tick, 250);
  }
  $("#timer-start").addEventListener("click", startTimer);
  $("#timer-pause").addEventListener("click", () => {
    if (!timer) return;
    timerRemaining = Math.max(0, timerEnd - Date.now());
    clearInterval(timer);
    timer = null;
    timerPaused = timerRemaining > 0;
    displayTimer(timerRemaining);
  });
  $("#timer-stop").addEventListener("click", () => {
    const seconds = Number($("#timer-seconds").value);
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 3600) { notice("Introduce entre 1 y 3600 segundos.", true); return; }
    setTimerSeconds(seconds);
  });
  function openProgress(button, view) {
    run(button, async () => { await refresh(); renderHistory(); show(view); });
  }
  $("#history-nav").addEventListener("click", event => openProgress(event.currentTarget, "history"));
  $("#stats-nav").addEventListener("click", event => openProgress(event.currentTarget, "statistics"));
  function recordWeight(value) {
    if (typeof value === "number") return value;
    if (typeof value === "string" && /^\d+(?:[.,]\d+)?$/.test(value.trim())) return Number(value.trim().replace(",", "."));
    return NaN;
  }
  function historySetText(row) {
    const details = logic.calisNotes(row.notes);
    const catalogue = data.exercises.find(ex => logic.normalize(ex.name) === logic.normalize(row.exercise));
    const cardio = !!(catalogue && catalogue.types.includes("Cardio"));
    const cardioDetails = cardio ? logic.cardioNotes(row.notes) : null;
    const parts = cardio ? [] : [logic.loadText(row)];
    if (row.reps !== "" && row.reps != null) parts.push(row.reps + " " + (cardio && row.sessionId ? "minutos" : details.unit || "repeticiones/minutos"));
    if (cardioDetails && cardioDetails.distance !== null) parts.push(cardioDetails.distance + " km");
    if (details.assistance) parts.push("Asistencia: " + details.assistance);
    if (cardioDetails ? cardioDetails.notes : details.notes) parts.push(cardioDetails ? cardioDetails.notes : details.notes);
    if (row.pain) parts.push("Molestias");
    return parts.join(" · ");
  }
  function hiitSummaryText(summary) {
    const circuits = summary.circuits.map((circuit, index) => "Circuito configurado " + (index + 1) + ": " + circuit.exercises.join(", ") +
      " · " + circuit.rounds + " rondas · " + circuit.work + "/" + circuit.rest + " s").join(" | ");
    const completed = summary.completed.map(item => item.name + " (circuito " + (item.circuit + 1) + ", ronda " + (item.round + 1) + ")").join(", ");
    const completedCircuits = summary.circuits.filter((circuit, index) =>
      Array.from({ length: circuit.rounds }, (_, round) => round).every(round =>
        circuit.exercises.every((_, slot) => summary.completed.some(item => item.circuit === index && item.round === round && item.slot === slot)))).length;
    return "Duración: " + timerText(summary.duration * 1000) + (summary.interrupted ? " · Interrumpida" : " · Finalizada") +
      " · Circuitos completados: " + completedCircuits + " de " + summary.circuits.length + " · " + circuits + " · Confirmados: " + (completed || "ninguno") +
      (summary.pain.length ? " · Molestias: " + summary.pain.join(", ") : " · Sin molestias indicadas") +
      (summary.notes ? " · " + summary.notes : "");
  }
  function renderHistory() {
    const sessions = data.sessions.slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const hiitSummaries = hiit.readSummaries(data.history);
    let html = '<div class="card"><h3>Entrenamientos</h3>';
    if (!sessions.length) html += '<p class="muted">Todavía no hay entrenamientos.</p>';
    for (const session of sessions) {
      const sets = data.sets.filter(s => s.sessionId === session.id);
      const retired = (session.retiredExercises || []).filter(ex => sets.some(set => logic.normalize(set.exercise) === logic.normalize(ex.name)));
      if (session.type === "HIIT") {
        const summary = hiitSummaries.get(session.id);
        html += '<div class="history-item"><strong>' + escapeHtml(session.name) + '</strong><p class="muted">' + escapeHtml(dateText(session.date)) +
          " · " + escapeHtml(session.status) + '</p><p>' + escapeHtml(summary ? hiitSummaryText(summary) : "Sesión en curso o guardado aún sin confirmar.") + "</p>" +
          (session.status === "en curso" ? '<button class="secondary history-open" data-id="' + escapeHtml(session.id) + '" type="button">Continuar HIIT</button>' : "") + "</div>";
        continue;
      }
      html += '<div class="history-item"><strong>' + escapeHtml(session.name) + '</strong><p class="muted">' + dateText(session.date) + " · " + escapeHtml(session.status) + " · " + escapeHtml((session.muscles || []).join(", ")) + '</p><p>' + (sets.length ? sets.map(s => escapeHtml(s.exercise) + ": " + escapeHtml(historySetText(s))).join("<br>") : "Sin series registradas.") + '</p><button class="secondary history-open" data-id="' + escapeHtml(session.id) + '" type="button">Ver o corregir series</button>' +
        retired.map(ex => '<button class="secondary history-open" data-id="' + escapeHtml(session.id) + '" data-review="' + escapeHtml(ex.name) + '" type="button">Corregir ' + escapeHtml(ex.name) + "</button>").join("") + "</div>";
    }
    html += '</div><div class="card"><h3>Historial de series</h3><p class="muted">Se muestran las filas visibles, incluidas correcciones. Una celda vacía no se interpreta como cero.</p>';
    const groups = new Map();
    for (const row of data.history) {
      if (hiit.isSummary(row)) continue;
      const key = logic.normalize(row.exercise);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    if (!groups.size) html += '<p class="muted">Sin registros.</p>';
    for (const [key, entries] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0], "es"))) {
      const rows = entries.slice().sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")) || b.row - a.row);
      html += '<div class="history-item"><strong>' + escapeHtml(rows[0].exercise || "Ejercicio sin indicar") + '</strong><p class="muted">' + rows.map(row => {
        const parts = [row.dateDisplay || (row.date ? dateText(row.date) : "Sin fecha")];
        if (row.number !== "" && row.number != null) parts.push("Serie " + row.number);
        parts.push(historySetText(row));
        if (row.exercise && logic.normalize(row.exercise) === key && row.exercise !== rows[0].exercise) parts.push(row.exercise);
        return parts.map(escapeHtml).join(" · ");
      }).join("<br>") + "</p></div>";
    }
    html += '</div><div class="card"><h3>Sesiones HIIT registradas</h3>';
    if (!hiitSummaries.size) html += '<p class="muted">Sin sesiones HIIT completas visibles.</p>';
    for (const [id, summary] of hiitSummaries) {
      const row = data.history.find(item => item.sessionId === id && hiit.isSummary(item));
      html += '<div class="history-item"><strong>' + escapeHtml(row.dateDisplay || dateText(row.date)) + '</strong><p>' + escapeHtml(hiitSummaryText(summary)) + "</p></div>";
    }
    if (data.history.some(row => hiit.isSummary(row) && !hiitSummaries.has(row.sessionId))) html += '<p class="form-error">Hay una sesión HIIT con datos incompletos; reintenta su guardado desde este dispositivo.</p>';
    const statsSets = effectiveSets(data.statsHistory).filter(row => !hiit.isSummary(row));
    const latest = logic.latestLoads(statsSets);
    const names = new Map();
    for (const row of statsSets) {
      const key = logic.normalize(row.exercise);
      if (key) names.set(key, row.exercise);
    }
    const hiitStats = hiit.readSummaries(data.statsHistory);
    let stats = '<div class="card"><h3>Evolución y estadísticas</h3><p>Registros: ' + data.statsHistory.filter(row => !hiit.isSummary(row)).length +
      " · Ejercicios: " + names.size + " · Sesiones HIIT: " + hiitStats.size + '</p><p class="muted">El récord es el mayor peso registrado en una serie completa sin asistencia; no es una estimación de 1RM.</p>';
    if (!names.size) stats += '<p class="muted">Sin datos para comparar.</p>';
    for (const [key, name] of [...names.entries()].sort((a, b) => a[1].localeCompare(b[1], "es"))) {
      const catalogue = data.exercises.find(ex => logic.normalize(ex.name) === key);
      if (catalogue && catalogue.types.includes("Cardio")) {
        const row = statsSets.filter(item => logic.normalize(item.exercise) === key).slice()
          .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")) || b.row - a.row)[0];
        stats += '<div class="history-item"><strong>' + escapeHtml(name) + '</strong><p>Último registro: ' + escapeHtml(historySetText(row)) + "</p></div>";
        continue;
      }
      const records = statsSets.map(row => ({ row, weight: recordWeight(row.weight) })).filter(item =>
        logic.normalize(item.row.exercise) === key && Number.isFinite(item.weight) && item.weight > 0 &&
        /^\d+$/.test(String(item.row.number)) && Number(item.row.number) > 0 &&
        /^\d+$/.test(String(item.row.reps)) && Number(item.row.reps) > 0 &&
        !logic.calisNotes(item.row.notes).assistance && !/por lado/i.test(String(item.row.notes || "") + " " + String(item.row.weightDisplay || "")));
      const best = records.sort((a, b) => b.weight - a.weight || Number(b.row.reps) - Number(a.row.reps))[0];
      stats += '<div class="history-item"><strong>' + escapeHtml(name) + '</strong><p>Última carga del período: ' + escapeHtml(logic.loadText(latest[key])) + '</p><p>Récord personal: ' + (best ? escapeHtml(logic.loadText(best.row)) + " × " + escapeHtml(best.row.reps) + (logic.calisNotes(best.row.notes).unit === "segundos" ? " segundos" : "") : "Sin registro verificable") + "</p></div>";
    }
    stats += "</div>";
    $("#history-content").innerHTML = html + "</div>" + stats;
    $("#stats-content").innerHTML = stats;
  }
  $("#history-content").addEventListener("click", event => {
    const button = event.target.closest(".history-open");
    if (!button) return;
    if (savingSet) { notice("Espera a que termine el guardado de la serie.", true); return; }
    if (current && current.status === "en curso" && current.id !== button.dataset.id) { notice("Finaliza tu sesión en curso antes de editar otra.", true); return; }
    const session = data.sessions.find(s => s.id === button.dataset.id);
    if (!session) { notice("No se encontró la sesión.", true); return; }
    if (!current || current.id !== session.id) {
      current = session;
      exerciseIndex = 0;
      seriesNumber = 1;
      lastSaved = null;
      drafts = {};
      setTimerSeconds(session.exercises[0].rest || 90);
    }
    reviewExercise = button.dataset.review ? (session.retiredExercises || []).find(ex => ex.name === button.dataset.review) : null;
    if (button.dataset.review && !reviewExercise) { notice("No se encontró el ejercicio retirado.", true); return; }
    seriesNumber = 1;
    persist();
    openCurrentWorkout();
  });
}());

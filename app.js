(function () {
  "use strict";
  const api = window.FofisanoApi;
  const logic = window.FofisanoLogic;
  const $ = selector => document.querySelector(selector);
  const escapeHtml = value => String(value == null ? "" : value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
  const views = ["connection", "home", "training", "calisthenics", "custom", "workout", "profile", "history", "statistics"];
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
  let lastSaved = null;
  function notice(message, error = false) {
    $("#notice").innerHTML = message ? '<div class="notice' + (error ? " error" : "") + '">' + escapeHtml(message) + "</div>" : "";
  }
  function show(view) {
    document.body.classList.remove("typing");
    views.forEach(id => { $("#" + id).hidden = id !== view; });
    const active = ["training", "calisthenics", "custom", "workout"].includes(view) ? "training" : view;
    for (const name of ["home", "training", "history", "statistics", "profile"]) {
      const button = $("#nav-" + name);
      if (name === active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    }
    window.scrollTo(0, 0);
  }
  function persist() {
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
    state.className = "connection-state" + (connected ? " connected" : "");
    state.innerHTML = "<span></span>" + (connected ? "Conectado con Google Sheets" : "Sin conexión con Google Sheets");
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
      const result = await api.request("bootstrap");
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
  async function run(button, work) {
    button.disabled = true;
    notice("");
    try { await work(); }
    catch (error) { notice(error.message || "Ha ocurrido un error.", true); }
    finally { button.disabled = false; }
  }
  $("#connect-form").addEventListener("submit", event => {
    event.preventDefault();
    run(event.submitter, async () => {
      api.setKey($("#access-key").value);
      const local = readLocal();
      data = {
        profile: local.profile, exercises: window.FofisanoData.exercises, sessions: local.sessions,
        archivedSessions: local.archivedSessions || [], historyCutoffRow: local.historyCutoffRow || 1, statsCutoffRow: local.statsCutoffRow || 1,
        allHistory: [], history: [], sets: [], statsHistory: [], allSets: []
      };
      try { await refresh(); }
      catch (error) { data = null; api.setKey(""); throw error; }
      $("#access-key").value = "";
      if (local && local.session) {
        current = local.session;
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
      notice("Perfil guardado en este dispositivo.");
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
      notice(action === "clear" ? "Historial ocultado y estadísticas reiniciadas en este dispositivo." :
        action === "stats" ? "Estadísticas reiniciadas en este dispositivo." : "Historial y estadísticas restaurados en este dispositivo.");
    } catch (error) {
      notice(error.message || "No se pudo actualizar la gestión del historial.", true);
    } finally { managementButtons.forEach(item => { item.disabled = false; }); }
  }
  $("#clear-history").addEventListener("click", () => manageHistory("clear"));
  $("#reset-stats").addEventListener("click", () => manageHistory("stats"));
  $("#restore-history").addEventListener("click", () => manageHistory("restore"));
  async function start(type, selected, calisEquipment, calisSize) {
    if (startingSession) throw new Error("Espera a que termine la creación de la sesión.");
    if (current && current.status === "en curso") throw new Error("Ya tienes una sesión en curso. Continúala o finalízala antes de crear otra.");
    startingSession = true;
    try {
      await refresh();
      const profile = type === "Calistenia" ? { ...data.profile, equipment: calisEquipment } : data.profile;
      const session = logic.generate(type, data.exercises, profile, data.sessions, data.sets, selected, data.allSets, calisSize);
      if (type === "Calistenia") session.calisEquipment = calisEquipment;
      current = session;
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
      notice("Sesión guardada en este dispositivo. Las series se guardan por separado en Google Sheets.");
    } finally { startingSession = false; }
  }
  function openTraining(button) {
    if (!data) { show("connection"); notice("Conecta primero con Google Sheets.", true); return; }
    if (current && current.status === "en curso") {
      run(button, async () => { await refresh(); renderWorkout(); show("workout"); });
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
    if (!event.target.matches("input:not([type=checkbox]), textarea") || !window.matchMedia("(max-width: 700px), (max-height: 500px)").matches) return;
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
      if (button.dataset.type === "Calistenia") {
        await refresh();
        $("#calisthenics-feedback").textContent = "";
        $("#calisthenics-equipment").querySelectorAll("input").forEach(input => { input.checked = false; });
        $("#calisthenics-list").innerHTML = "";
        renderCalisthenics();
        show("calisthenics");
      } else if (button.dataset.type === "Personalizado") {
        const options = data.exercises.filter(ex => logic.isAllowed(ex, data.profile, data.allSets));
        $("#custom-list").innerHTML = options.map(ex => '<label><input type="checkbox" name="exercise" value="' + escapeHtml(ex.name) + '"><span>' + escapeHtml(ex.name) + ' <small>' + escapeHtml(ex.muscle) + "</small></span></label>").join("") || "<p>No hay ejercicios disponibles sin restricciones.</p>";
        show("custom");
      } else await start(button.dataset.type);
    });
  });
  function calisEquipment() {
    return ["peso corporal", ...[...$("#calisthenics-equipment").querySelectorAll("input:checked")].map(input => input.value)];
  }
  function renderCalisthenics() {
    const list = $("#calisthenics-list");
    const selected = new Set([...list.querySelectorAll("input:checked")].map(input => input.value));
    const profile = { ...data.profile, equipment: calisEquipment() };
    const options = data.exercises.filter(ex => ex.types.includes("Calistenia") && logic.isAllowed(ex, profile, data.allSets));
    list.innerHTML = options.map(ex => '<label><input type="checkbox" name="exercise" value="' + escapeHtml(ex.name) + '"' +
      (selected.has(ex.name) ? " checked" : "") + '><span>' + escapeHtml(ex.name) + ' <small>' +
      escapeHtml(ex.muscle) + " · " + escapeHtml(ex.equipment) + "</small></span></label>").join("") || "<p>No hay ejercicios disponibles sin restricciones.</p>";
  }
  $("#calisthenics-equipment").addEventListener("change", renderCalisthenics);
  async function startCalisthenics(selected, size) {
    $("#calisthenics-feedback").textContent = "";
    try { await start("Calistenia", selected, calisEquipment(), size); }
    catch (error) {
      $("#calisthenics-feedback").textContent = error.message || "No se pudo crear el entrenamiento.";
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
      $("#calisthenics-feedback").textContent = "Selecciona al menos un ejercicio o usa GENERAR ENTRENAMIENTO.";
      notice("Selecciona al menos un ejercicio o usa GENERAR ENTRENAMIENTO.", true);
      return;
    }
    run(event.submitter, () => startCalisthenics(selected));
  });
  $("#custom-form").addEventListener("submit", event => {
    event.preventDefault();
    const selected = [...event.target.querySelectorAll("input:checked")].map(input => input.value);
    if (!selected.length) { notice("Selecciona al menos un ejercicio.", true); return; }
    run(event.submitter, () => start("Personalizado", selected));
  });
  $("#resume").addEventListener("click", event => run(event.currentTarget, async () => {
    await refresh();
    renderWorkout();
    show("workout");
  }));
  function draftKey(exercise, number) { return exercise + "|" + number; }
  function renderWorkout() {
    document.body.classList.remove("typing");
    const ex = current.exercises[exerciseIndex];
    if (!ex) { notice("La sesión no contiene ejercicios válidos.", true); return; }
    seriesNumber = Math.max(1, Math.min(seriesNumber, ex.sets));
    const latest = logic.latestLoads(data.history)[logic.normalize(ex.name)];
    const catalogue = data.exercises.find(item => item.name === ex.name);
    const calisthenics = !!(ex.calisthenics || (catalogue && catalogue.calisthenics));
    const unit = ex.unit || (catalogue && catalogue.unit) || "repeticiones";
    const profile = current.type === "Calistenia" ? { ...data.profile, equipment: current.calisEquipment || ["peso corporal"] } : data.profile;
    const restricted = !logic.isAllowed(catalogue || { name: ex.name, restricted: true }, profile, data.allSets);
    const previousSet = data.allSets.filter(row => row.sessionId === current.id && logic.normalize(row.exercise) === logic.normalize(ex.name) &&
      Number(row.number) < seriesNumber && row.reps !== "" && row.reps != null).sort((a, b) => Number(b.number) - Number(a.number))[0];
    $("#workout-summary").innerHTML = '<div class="workout-heading"><p class="eyebrow">' + escapeHtml(current.type) + '</p><h2>' + escapeHtml(current.name) + '</h2><details><summary>Detalles del entrenamiento</summary><p>' + escapeHtml(current.goal) + '</p><p class="muted">Principales: ' + escapeHtml(current.muscles.join(", ")) + " · Secundarios: " + escapeHtml(current.secondary.join(", ") || "—") + "</p></details></div>";
    $("#session-notes").value = current.notes || "";
    let html = '<article class="card exercise-card"><div class="exercise-title"><p class="eyebrow">EJERCICIO ' + (exerciseIndex + 1) + " DE " + current.exercises.length + '</p><div class="progress-track"><span style="width:' + ((exerciseIndex + 1) / current.exercises.length * 100) + '%"></span></div><h2>' + escapeHtml(ex.name) + '</h2><p class="exercise-meta">' + escapeHtml(ex.muscle) + " · " + ex.sets + " series × " + escapeHtml(ex.reps) + " · Descanso " + ex.rest + " s</p></div>";
    if (current.type === "Calistenia" && current.status === "en curso") {
      html += '<div class="replacement-actions"><button type="button" class="secondary" data-replace>SIGUIENTE EJERCICIO</button><button type="button" class="secondary" data-replace>No puedo realizarlo</button></div><div id="replacement-feedback" class="replacement-options" role="status" aria-live="polite"></div>';
    }
    html += '<div class="load-badge">' + (calisthenics ? "Último lastre" : "Última carga") + ': <strong>' + escapeHtml(logic.loadText(latest)) + "</strong>" +
      (previousSet ? '<p>Serie anterior: ' + escapeHtml(previousSet.reps) + " " + escapeHtml(logic.calisNotes(previousSet.notes).unit || (current.type === "Cardio" ? "minutos" : "repeticiones")) + "</p>" : '<p>Serie anterior: sin registro</p>') + "</div>";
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
    const set = draft || saved || {};
    const details = draft ? { notes: draft.notes || "", assistance: draft.assistance || "" } : logic.calisNotes(set.notes);
    const confirmed = saved && !draft;
    html += '</div><form class="set-form" data-number="' + seriesNumber + '"><div class="set-head"><h3>Serie ' + seriesNumber + '</h3><span class="set-status' + (confirmed ? ' saved' : '') + '">' + (confirmed ? "Guardada · corregir añade una fila" : "Pendiente") + '</span></div><div class="set-fields">' +
      (calisthenics ? '<label>' + (unit === "segundos" ? "Segundos" : "Repeticiones") + '<input name="reps" type="number" min="0" max="10000" step="1" inputmode="numeric" required value="' + escapeHtml(set.reps == null ? "" : set.reps) + '"></label><label>Lastre adicional (kg) <small>Opcional; vacío significa sin lastre.</small><input name="weight" type="number" min="0" max="2000" step="0.1" inputmode="decimal" value="' + escapeHtml(set.weight == null ? "" : set.weight) + '"></label><label>Asistencia <small>Opcional: banda, máquina o nivel utilizado.</small><input name="assistance" maxlength="100" value="' + escapeHtml(details.assistance || "") + '"></label>' :
        '<label>Peso (kg)<input name="weight" type="number" min="0" max="2000" step="0.1" inputmode="decimal" required value="' + escapeHtml(set.weight == null ? "" : set.weight) + '"></label><label>' + (current.type === "Cardio" ? "Minutos" : "Repeticiones") + '<input name="reps" type="number" min="0" max="10000" step="1" inputmode="numeric" required value="' + escapeHtml(set.reps == null ? "" : set.reps) + '"></label>') +
      '</div><details' + (details.notes ? " open" : "") + '><summary>Observaciones</summary><label>Nota opcional<input name="notes" maxlength="500" value="' + escapeHtml(details.notes || "") + '"></label></details><label class="pain"><input name="pain" type="checkbox" ' + (set.pain ? "checked" : "") + '> Dolor o molestias</label><p id="exercise-feedback" class="muted" role="status">' + (lastSaved && lastSaved.sessionId === current.id && lastSaved.exercise === ex.name && lastSaved.number === seriesNumber && confirmed ? "✓ Serie guardada en Google Sheets." : "") + '</p><button type="submit">GUARDAR SERIE</button></form><button id="quick-rest" class="secondary wide" type="button">Iniciar descanso · <span id="quick-rest-time">' + escapeHtml(timerText(timerRemaining)) + "</span></button>";
    $("#exercise-view").innerHTML = html + "</article>";
    $("#previous").disabled = exerciseIndex === 0;
    $("#next").disabled = exerciseIndex === current.exercises.length - 1;
    $("#next").textContent = current.type === "Calistenia" ? "Ir al siguiente →" : "Siguiente →";
    $("#finish-workout").hidden = current.status === "finalizada";
  }
  function replaceCalisthenics(muscle) {
    const ex = current.exercises[exerciseIndex];
    const feedback = $("#replacement-feedback");
    if (current.type !== "Calistenia" || current.status !== "en curso") return;
    if (savingSet || data.allSets.some(row => row.sessionId === current.id && logic.normalize(row.exercise) === logic.normalize(ex.name))) {
      feedback.textContent = "No se puede descartar: hay una serie guardada o en proceso.";
      return;
    }
    const keys = Object.keys(drafts).filter(key => key.startsWith(ex.name + "|"));
    if (keys.some(key => drafts[key].pending)) {
      feedback.textContent = "Hay un guardado sin confirmar. Reinténtalo antes de cambiar de ejercicio.";
      return;
    }
    const profile = { ...data.profile, equipment: current.calisEquipment || ["peso corporal"] };
    const available = logic.calisReplacementOptions(current, data.exercises, profile, data.allSets);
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
    if (keys.length && !window.confirm("Hay datos sin guardar para este ejercicio. ¿Descartarlos y cambiar de ejercicio?")) return;
    const replacement = candidates[Math.floor(Math.random() * candidates.length)];
    const previous = { exercises: current.exercises, discardedExercises: current.discardedExercises, muscles: current.muscles,
      secondary: current.secondary, drafts, seriesNumber };
    current.exercises = current.exercises.map((item, index) => index === exerciseIndex ? logic.sessionExercise(replacement) : item);
    current.discardedExercises = [...(current.discardedExercises || []), ex.name];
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
      if (group) replaceCalisthenics(group.dataset.replacementMuscle);
      else if (event.target.closest("button[data-replace]")) replaceCalisthenics();
      else if (event.target.closest("#quick-rest")) startTimer();
    }
  });
  $("#exercise-view").addEventListener("input", event => {
    const form = event.target.closest(".set-form");
    if (!form) return;
    drafts[draftKey(current.exercises[exerciseIndex].name, Number(form.dataset.number))] = {
      weight: form.elements.weight.value, reps: form.elements.reps.value,
      notes: form.elements.notes.value, assistance: form.elements.assistance ? form.elements.assistance.value : "", pain: form.elements.pain.checked
    };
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
    const currentExercise = current.exercises[exerciseIndex];
    const exercise = currentExercise.name;
    const catalogue = data.exercises.find(item => item.name === exercise);
    const calisthenics = !!(currentExercise.calisthenics || (catalogue && catalogue.calisthenics));
    const unit = currentExercise.unit || (catalogue && catalogue.unit) || "repeticiones";
    const assistance = calisthenics ? form.elements.assistance.value.trim() : "";
    const userNotes = form.elements.notes.value.trim();
    const notes = calisthenics ? logic.calisNotesText(unit, assistance, userNotes) : userNotes;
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
        if (notes.length > 500) throw new Error("Las observaciones y la asistencia son demasiado largas para guardarlas juntas.");
        const set = draft.pending || { sessionId: session.id, operationId: crypto.randomUUID(), date, exercise, number, weight: Number(form.elements.weight.value), reps: Number(form.elements.reps.value), notes, pain: form.elements.pain.checked };
        drafts[key] = { weight: form.elements.weight.value, reps: form.elements.reps.value, notes: form.elements.notes.value, assistance, pain: form.elements.pain.checked, pending: set };
        if (!persist()) throw new Error("No se pudo conservar el borrador para un reintento seguro.");
        let savedRow;
        try { savedRow = await api.request("saveSet", { set }); }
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
        notice(set.pain ? "Serie guardada. El ejercicio queda restringido para futuras sesiones; detente si sientes dolor." : "Serie guardada en Google Sheets.");
      } catch (error) {
        if (current && current.id === session.id && current.exercises[exerciseIndex].name === exercise && seriesNumber === number) {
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
      notice("Observaciones guardadas en este dispositivo.");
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
    notice("Entrenamiento finalizado en este dispositivo. Las series confirmadas permanecen en Google Sheets.");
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
    const parts = [logic.loadText(row)];
    if (row.reps !== "" && row.reps != null) parts.push(row.reps + " " + (details.unit || "repeticiones/minutos"));
    if (details.assistance) parts.push("Asistencia: " + details.assistance);
    if (details.notes) parts.push(details.notes);
    if (row.pain) parts.push("Molestias");
    return parts.join(" · ");
  }
  function renderHistory() {
    const sessions = data.sessions.slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
    let html = '<div class="card"><h3>Entrenamientos</h3>';
    if (!sessions.length) html += '<p class="muted">Todavía no hay entrenamientos.</p>';
    for (const session of sessions) {
      const sets = data.sets.filter(s => s.sessionId === session.id);
      html += '<div class="history-item"><strong>' + escapeHtml(session.name) + '</strong><p class="muted">' + dateText(session.date) + " · " + escapeHtml(session.status) + " · " + escapeHtml((session.muscles || []).join(", ")) + '</p><p>' + (sets.length ? sets.map(s => escapeHtml(s.exercise) + ": " + escapeHtml(historySetText(s))).join("<br>") : "Sin series registradas.") + '</p><button class="secondary history-open" data-id="' + escapeHtml(session.id) + '" type="button">Ver o corregir series</button></div>';
    }
    html += '</div><div class="card"><h3>Historial de series</h3><p class="muted">Se muestran las filas visibles, incluidas correcciones. Una celda vacía no se interpreta como cero.</p>';
    const groups = new Map();
    for (const row of data.history) {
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
    const statsSets = effectiveSets(data.statsHistory);
    const latest = logic.latestLoads(statsSets);
    const names = new Map();
    for (const row of statsSets) {
      const key = logic.normalize(row.exercise);
      if (key) names.set(key, row.exercise);
    }
    let stats = '<div class="card"><h3>Evolución y estadísticas</h3><p>Registros: ' + data.statsHistory.length + " · Ejercicios: " + names.size + '</p><p class="muted">El récord es el mayor peso registrado en una serie completa sin asistencia; no es una estimación de 1RM.</p>';
    if (!names.size) stats += '<p class="muted">Sin datos para comparar.</p>';
    for (const [key, name] of [...names.entries()].sort((a, b) => a[1].localeCompare(b[1], "es"))) {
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
    persist();
    renderWorkout();
    show("workout");
  });
}());

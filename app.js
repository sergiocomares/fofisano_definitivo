(function () {
  "use strict";
  const api = window.FofisanoApi;
  const logic = window.FofisanoLogic;
  const $ = selector => document.querySelector(selector);
  const escapeHtml = value => String(value == null ? "" : value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
  const views = ["connection", "home", "custom", "workout", "profile", "history"];
  const localKey = "fofisano-local-v2";
  let data = null;
  let current = null;
  let exerciseIndex = 0;
  let drafts = {};
  let timer = null;
  let timerEnd = 0;
  function notice(message, error = false) {
    $("#notice").innerHTML = message ? '<div class="notice' + (error ? " error" : "") + '">' + escapeHtml(message) + "</div>" : "";
  }
  function show(view) {
    views.forEach(id => { $("#" + id).hidden = id !== view; });
    window.scrollTo(0, 0);
  }
  function persist() {
    try {
      localStorage.setItem(localKey, JSON.stringify({
        profile: data.profile, sessions: data.sessions,
        session: current && current.status === "en curso" ? current : null, exerciseIndex, drafts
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
  async function refresh() {
    const result = await api.request("bootstrap");
    if (!result || !Array.isArray(result.history)) throw new Error("El backend no devolvió un historial válido.");
    data.history = result.history;
    data.sets = effectiveSets(result.history);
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
      data = { profile: local.profile, exercises: window.FofisanoData.exercises, sessions: local.sessions, history: [], sets: [] };
      try { await refresh(); }
      catch (error) { data = null; api.setKey(""); throw error; }
      $("#access-key").value = "";
      if (local && local.session) {
        current = local.session;
        const index = data.sessions.findIndex(session => session.id === current.id);
        if (index >= 0) data.sessions[index] = current;
        else data.sessions.push(current);
        exerciseIndex = Math.max(0, Math.min(Number(local.exerciseIndex) || 0, current.exercises.length - 1));
        drafts = local.drafts || {};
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
  });
  $("#profile-nav").addEventListener("click", () => {
    if (!data) { notice("Conecta primero con Google Sheets.", true); return; }
    const form = $("#profile-form");
    for (const [key, value] of Object.entries(data.profile)) {
      if (form.elements[key]) form.elements[key].value = Array.isArray(value) ? value.join(", ") : value;
    }
    show("profile");
  });
  $("#edit-weight").addEventListener("click", () => $("#profile-nav").click());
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
  async function start(type, selected) {
    if (current && current.status === "en curso") throw new Error("Ya tienes una sesión en curso. Continúala o finalízala antes de crear otra.");
    await refresh();
    const session = logic.generate(type, data.exercises, data.profile, data.sessions, data.sets, selected);
    current = session;
    exerciseIndex = 0;
    drafts = {};
    data.sessions.push(session);
    if (!persist()) { data.sessions.pop(); current = null; throw new Error("No se pudo guardar la sesión en este dispositivo."); }
    updateHome();
    renderWorkout();
    show("workout");
    notice("Sesión guardada en este dispositivo. Las series se guardan por separado en Google Sheets.");
  }
  $("#training-types").addEventListener("click", event => {
    const button = event.target.closest("button[data-type]");
    if (!button) return;
    run(button, async () => {
      if (current && current.status === "en curso") throw new Error("Ya tienes una sesión en curso. Continúala o finalízala antes de crear otra.");
      if (button.dataset.type === "Personalizado") {
        const options = data.exercises.filter(ex => logic.isAllowed(ex, data.profile, data.sets));
        $("#custom-list").innerHTML = options.map(ex => '<label><input type="checkbox" name="exercise" value="' + escapeHtml(ex.name) + '"><span>' + escapeHtml(ex.name) + ' <small>' + escapeHtml(ex.muscle) + "</small></span></label>").join("") || "<p>No hay ejercicios disponibles sin restricciones.</p>";
        show("custom");
      } else await start(button.dataset.type);
    });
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
    const ex = current.exercises[exerciseIndex];
    if (!ex) { notice("La sesión no contiene ejercicios válidos.", true); return; }
    const latest = logic.latestLoads(data.history)[logic.normalize(ex.name)];
    const restricted = !logic.isAllowed(data.exercises.find(item => item.name === ex.name) || { name: ex.name, restricted: true }, data.profile, data.sets);
    $("#workout-summary").innerHTML = '<p class="eyebrow">' + escapeHtml(current.type) + '</p><h2>' + escapeHtml(current.name) + '</h2><p>' + escapeHtml(current.goal) + '</p><p class="muted">Principales: ' + escapeHtml(current.muscles.join(", ")) + " · Secundarios: " + escapeHtml(current.secondary.join(", ") || "—") + "</p>";
    $("#session-notes").value = current.notes || "";
    let html = '<article class="card exercise-card"><p class="eyebrow">EJERCICIO ' + (exerciseIndex + 1) + " DE " + current.exercises.length + '</p><div class="progress-track"><span style="width:' + ((exerciseIndex + 1) / current.exercises.length * 100) + '%"></span></div><h2>' + escapeHtml(ex.name) + '</h2><p class="exercise-meta">' + escapeHtml(ex.muscle) + " · " + ex.sets + " series × " + escapeHtml(ex.reps) + " · Descanso " + ex.rest + ' s<br><strong>Última carga: ' + escapeHtml(logic.loadText(latest)) + "</strong></p>";
    if (restricted) html += '<p class="tag">Ejercicio restringido o no disponible. Si provoca molestias, detente y no lo realices.</p>';
    for (let n = 1; n <= ex.sets; n++) {
      const saved = data.sets.find(s => s.sessionId === current.id && s.exercise === ex.name && s.number === n);
      const set = drafts[draftKey(ex.name, n)] || saved || {};
      html += '<form class="set-form" data-number="' + n + '"><div class="set-head"><h3>Serie ' + n + '</h3><span class="muted">' + (saved ? "Guardada · corregir añade una fila" : "Sin guardar") + '</span></div><div class="set-fields"><label>Peso (kg)<input name="weight" type="number" min="0" max="2000" step="0.1" inputmode="decimal" required value="' + escapeHtml(set.weight == null ? "" : set.weight) + '"></label><label>' + (current.type === "Cardio" ? "Minutos" : "Repeticiones") + '<input name="reps" type="number" min="0" max="10000" step="1" inputmode="numeric" required value="' + escapeHtml(set.reps == null ? "" : set.reps) + '"></label><label>Observaciones<input name="notes" maxlength="500" value="' + escapeHtml(set.notes || "") + '"></label></div><label class="pain"><input name="pain" type="checkbox" ' + (set.pain ? "checked" : "") + '> Dolor o molestias</label><button type="submit">Guardar serie ' + n + "</button></form>";
    }
    $("#exercise-view").innerHTML = html + "</article>";
    $("#previous").disabled = exerciseIndex === 0;
    $("#next").disabled = exerciseIndex === current.exercises.length - 1;
    $("#finish-workout").hidden = current.status === "finalizada";
    $("#timer-seconds").value = ex.rest || 90;
  }
  $("#exercise-view").addEventListener("input", event => {
    const form = event.target.closest(".set-form");
    if (!form) return;
    drafts[draftKey(current.exercises[exerciseIndex].name, Number(form.dataset.number))] = {
      weight: form.elements.weight.value, reps: form.elements.reps.value,
      notes: form.elements.notes.value, pain: form.elements.pain.checked
    };
    persist();
  });
  $("#exercise-view").addEventListener("submit", event => {
    if (!event.target.matches(".set-form")) return;
    event.preventDefault();
    const form = event.target;
    const exercise = current.exercises[exerciseIndex].name;
    const number = Number(form.dataset.number);
    const saved = data.sets.find(item => item.sessionId === current.id && item.exercise === exercise && item.number === number);
    const date = saved ? saved.date : (current.status === "finalizada" ? current.date : new Date().toISOString());
    run(event.submitter, async () => {
      const key = draftKey(exercise, number);
      const draft = drafts[key] || {};
      const set = draft.pending || { sessionId: current.id, operationId: crypto.randomUUID(), date, exercise, number, weight: Number(form.elements.weight.value), reps: Number(form.elements.reps.value), notes: form.elements.notes.value.trim(), pain: form.elements.pain.checked };
      drafts[key] = { weight: form.elements.weight.value, reps: form.elements.reps.value, notes: form.elements.notes.value, pain: form.elements.pain.checked, pending: set };
      if (!persist()) throw new Error("No se pudo conservar el borrador para un reintento seguro.");
      await api.request("saveSet", { set });
      await refresh();
      delete drafts[key];
      if (!persist()) throw new Error("La serie se guardó, pero no se pudo actualizar la recuperación local.");
      renderWorkout();
      notice(set.pain ? "Serie guardada. El ejercicio queda restringido para futuras sesiones; detente si sientes dolor." : "Serie guardada en Google Sheets.");
    });
  });
  $("#previous").addEventListener("click", () => { exerciseIndex--; persist(); renderWorkout(); });
  $("#next").addEventListener("click", () => { exerciseIndex++; persist(); renderWorkout(); });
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
    const previous = current;
    const previousDrafts = drafts;
    if (index >= 0) data.sessions[index] = finished;
    current = finished;
    drafts = {};
    if (!persist()) {
      if (index >= 0) data.sessions[index] = previous;
      current = previous;
      drafts = previousDrafts;
      throw new Error("No se pudo finalizar la sesión en este dispositivo.");
    }
    current = null;
    updateHome();
    show("home");
    notice("Entrenamiento finalizado en este dispositivo. Las series confirmadas permanecen en Google Sheets.");
  }));
  $("#timer-start").addEventListener("click", () => {
    const seconds = Number($("#timer-seconds").value);
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 3600) { notice("Introduce entre 1 y 3600 segundos.", true); return; }
    clearInterval(timer);
    timerEnd = Date.now() + seconds * 1000;
    function tick() {
      const remaining = Math.max(0, Math.ceil((timerEnd - Date.now()) / 1000));
      $("#timer-display").textContent = String(Math.floor(remaining / 60)).padStart(2, "0") + ":" + String(remaining % 60).padStart(2, "0");
      if (!remaining) { clearInterval(timer); notice("Descanso terminado."); }
    }
    tick(); timer = setInterval(tick, 250);
  });
  $("#timer-stop").addEventListener("click", () => { clearInterval(timer); $("#timer-display").textContent = "00:00"; });
  $("#history-nav").addEventListener("click", event => run(event.currentTarget, async () => {
    await refresh();
    renderHistory();
    show("history");
  }));
  function renderHistory() {
    const sessions = data.sessions.slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
    let html = '<div class="card"><h3>Entrenamientos</h3>';
    if (!sessions.length) html += '<p class="muted">Todavía no hay entrenamientos.</p>';
    for (const session of sessions) {
      const sets = data.sets.filter(s => s.sessionId === session.id);
      html += '<div class="history-item"><strong>' + escapeHtml(session.name) + '</strong><p class="muted">' + dateText(session.date) + " · " + escapeHtml(session.status) + " · " + escapeHtml((session.muscles || []).join(", ")) + '</p><p>' + (sets.length ? sets.map(s => escapeHtml(s.exercise) + ": " + s.weight + " kg × " + s.reps + (s.pain ? " ⚠" : "")).join("<br>") : "Sin series registradas.") + '</p><button class="secondary history-open" data-id="' + escapeHtml(session.id) + '" type="button">Ver o corregir series</button></div>';
    }
    html += '</div><div class="card"><h3>Evolución por ejercicio</h3><p class="muted">Se muestran las filas existentes, incluidas correcciones. Una celda vacía no se interpreta como cero.</p>';
    const groups = new Map();
    for (const row of data.history) {
      const key = logic.normalize(row.exercise);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    if (!groups.size) html += '<p class="muted">Sin registros.</p>';
    const latest = logic.latestLoads(data.sets);
    for (const [key, entries] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0], "es"))) {
      const rows = entries.slice().sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")) || b.row - a.row);
      html += '<div class="history-item"><strong>' + escapeHtml(rows[0].exercise || "Ejercicio sin indicar") + '</strong><p>Última carga conocida: ' + escapeHtml(logic.loadText(latest[key])) + '</p><p class="muted">' + rows.map(row => {
        const parts = [row.dateDisplay || (row.date ? dateText(row.date) : "Sin fecha")];
        if (row.number !== "" && row.number != null) parts.push("Serie " + row.number);
        parts.push(logic.loadText(row));
        if (row.reps !== "" && row.reps != null) parts.push(row.reps + " repeticiones/minutos");
        if (row.notes) parts.push(row.notes);
        if (row.exercise && logic.normalize(row.exercise) === key && row.exercise !== rows[0].exercise) parts.push(row.exercise);
        if (row.pain) parts.push("Molestias");
        return parts.map(escapeHtml).join(" · ");
      }).join("<br>") + "</p></div>";
    }
    $("#history-content").innerHTML = html + "</div>";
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
      drafts = {};
    }
    persist();
    renderWorkout();
    show("workout");
  });
}());

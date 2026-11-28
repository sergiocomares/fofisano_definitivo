var HISTORIAL_HEADERS = ["FECHA", "EJERCICIO", "SERIE", "PESO_KG", "REPETICIONES", "OBSERVACIONES"];

function doPost(e) {
  try {
    var request = JSON.parse(e.postData.contents);
    var properties = PropertiesService.getScriptProperties();
    var key = properties.getProperty("API_KEY");
    if (!key || key.length < 32) throw new Error("Configura API_KEY con al menos 32 caracteres aleatorios.");
    if (typeof request.key !== "string" || request.key !== key) throw new Error("Clave incorrecta.");
    var id = properties.getProperty("SPREADSHEET_ID");
    if (!id) throw new Error("Falta SPREADSHEET_ID en las propiedades del script.");
    var lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      var book = SpreadsheetApp.openById(id);
      if (book.getName() !== "FOFISANO_DEFINITIVO") throw new Error("El ID no corresponde a la hoja FOFISANO_DEFINITIVO.");
      var sheet = book.getSheetByName("HISTORIAL");
      if (!sheet) throw new Error("No existe la pestaña HISTORIAL.");
      var headers = sheet.getRange(1, 1, 1, 6).getValues()[0].map(function (value) { return String(value).trim(); });
      if (JSON.stringify(headers) !== JSON.stringify(HISTORIAL_HEADERS)) throw new Error("Las cabeceras de HISTORIAL no coinciden con la estructura esperada.");
      var result = dispatch_(sheet, request.action, request.data || {});
      SpreadsheetApp.flush();
      return response_({ ok: true, data: result });
    } finally { lock.releaseLock(); }
  } catch (error) {
    console.error(error);
    return response_({ ok: false, error: String(error.message || error) });
  }
}

function response_(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}
function require_(condition, message) { if (!condition) throw new Error(message); }
function safeText_(value) {
  var text = String(value == null ? "" : value);
  return /^[=+\-@\t\r]/.test(text) ? "'" + text : text;
}
function exerciseKey_(value) {
  var key = String(value || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ");
  var aliases = {
    "prensa piernas": "prensa de piernas",
    "extension cuadriceps": "extension de cuadriceps",
    "press hombro maquina": "press hombro en maquina",
    "pullover": "pullover en polea"
  };
  return aliases[key] || key;
}
function parseDate_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) return value.toISOString();
  var text = String(value || "").trim();
  var match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (match) {
    var day = Number(match[1]), month = Number(match[2]), year = Number(match[3]);
    var parsed = new Date(Date.UTC(year, month - 1, day));
    if (parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day) return parsed.toISOString();
    return "";
  }
  var iso = /^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/.exec(text);
  if (iso) {
    var check = new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])));
    if (check.getUTCFullYear() === Number(iso[1]) && check.getUTCMonth() === Number(iso[2]) - 1 &&
      check.getUTCDate() === Number(iso[3]) && !isNaN(Date.parse(text))) return new Date(text).toISOString();
  }
  return "";
}
function knownNumber_(value) {
  if (typeof value === "number") return value;
  var text = String(value == null ? "" : value).trim();
  return /^-?\d+(?:[.,]\d+)?$/.test(text) ? Number(text.replace(",", ".")) : value;
}
function history_(sheet) {
  if (sheet.getLastRow() < 2) return [];
  var range = sheet.getRange(2, 1, sheet.getLastRow() - 1, 6);
  var values = range.getValues();
  var display = range.getDisplayValues();
  return values.map(function (row, index) {
    if (row.every(function (value) { return value === "" || value == null; })) return null;
    var observation = String(row[5] == null ? "" : row[5]);
    var meta = /^\[FS1:([a-f0-9-]{36}):([a-f0-9-]{36}):([01])\](?:\n|$)/i.exec(observation);
    var notes = meta ? observation.slice(meta[0].length).replace(/^Molestias: (?:sí|no)(?:\n|$)/, "") : observation;
    return {
      row: index + 2, date: parseDate_(row[0]), dateDisplay: display[index][0],
      exercise: String(row[1] == null ? "" : row[1]), number: meta ? knownNumber_(row[2]) : row[2],
      weight: meta ? knownNumber_(row[3]) : row[3], weightDisplay: display[index][3], reps: meta ? knownNumber_(row[4]) : row[4],
      notes: notes, pain: meta ? meta[3] === "1" : /(?:dolor|molestias?)\s*:\s*s[ií](?:$|[\s.,;])/i.test(notes),
      sessionId: meta ? meta[1] : "", operationId: meta ? meta[2] : ""
    };
  }).filter(function (row) { return row !== null; });
}
function dispatch_(sheet, action, data) {
  var rows = history_(sheet);
  if (action === "bootstrap" || action === "getHistory") return { history: rows };
  if (action === "getExerciseHistory" || action === "getEvolution") {
    require_(typeof data.exercise === "string" && data.exercise.trim(), "Indica un ejercicio.");
    return rows.filter(function (row) { return exerciseKey_(row.exercise) === exerciseKey_(data.exercise); });
  }
  if (action === "getLatest") {
    var latest = {};
    rows.forEach(function (row) {
      var key = exerciseKey_(row.exercise);
      if (!key || row.weight == null || String(row.weight).trim() === "") return;
      var previous = latest[key];
      if (!previous || (row.date && !previous.date) || (row.date && previous.date && row.date >= previous.date) || (!row.date && !previous.date && row.row > previous.row)) latest[key] = row;
    });
    return latest;
  }
  if (action === "saveSet") {
    var set = data.set;
    var uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
    require_(set && uuid.test(set.sessionId) && uuid.test(set.operationId) &&
      typeof set.exercise === "string" && set.exercise.trim().length > 0 && set.exercise.length <= 200 &&
      Number.isInteger(set.number) && set.number >= 1 && set.number <= 1000 &&
      typeof set.weight === "number" && isFinite(set.weight) && set.weight >= 0 && set.weight <= 2000 &&
      Number.isInteger(set.reps) && set.reps >= 0 && set.reps <= 10000 &&
      typeof set.notes === "string" && set.notes.length <= 500 && typeof set.pain === "boolean" &&
      typeof set.date === "string" && /^\d{4}-\d{2}-\d{2}T/.test(set.date) && parseDate_(set.date), "Datos de serie incompletos o no válidos.");
    var found = rows.find(function (row) { return row.operationId === set.operationId; });
    if (found) {
      require_(found.sessionId === set.sessionId && found.exercise === set.exercise.trim() && found.number === set.number &&
        found.weight === set.weight && found.reps === set.reps && found.notes === set.notes && found.pain === set.pain,
        "La operación ya existe con datos diferentes.");
      return found;
    }
    var notes = "[FS1:" + set.sessionId + ":" + set.operationId + ":" + (set.pain ? "1" : "0") + "]\nMolestias: " + (set.pain ? "sí" : "no") + "\n" + set.notes;
    sheet.appendRow([set.date, safeText_(set.exercise.trim()), set.number, set.weight, set.reps, notes]);
    SpreadsheetApp.flush();
    var appended = history_(sheet).find(function (row) { return row.operationId === set.operationId; });
    require_(appended, "No se pudo confirmar la fila guardada.");
    return appended;
  }
  throw new Error("Operación desconocida: " + action);
}

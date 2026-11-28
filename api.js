(function () {
  "use strict";
  let key = "";
  function setKey(value) { key = value; }
  async function request(action, data = {}) {
    if (!window.FOFISANO_CONFIG || typeof window.FOFISANO_CONFIG.backendUrl !== "string") {
      throw new Error("No se pudo cargar config.js. Comprueba la conexión e inténtalo de nuevo.");
    }
    const url = window.FOFISANO_CONFIG.backendUrl.trim();
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec$/.test(url)) {
      throw new Error("Configura una URL /exec válida de Apps Script en config.js.");
    }
    if (!key) throw new Error("Introduce tu clave de acceso.");
    let response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ key, action, data }),
        redirect: "follow"
      });
    } catch (error) {
      throw new Error("No se pudo leer la respuesta del backend. Comprueba la conexión, el despliegue y CORS.");
    }
    if (!response.ok) throw new Error("El backend respondió con HTTP " + response.status + ".");
    let result;
    try { result = await response.json(); }
    catch (error) { throw new Error("El backend no devolvió JSON legible. Comprueba la URL y los permisos del despliegue."); }
    if (!result || typeof result.ok !== "boolean") throw new Error("El backend devolvió una respuesta JSON no válida.");
    if (!result.ok) throw new Error(result.error || "El backend rechazó la operación.");
    return result.data;
  }
  window.FofisanoApi = { setKey, request };
}());

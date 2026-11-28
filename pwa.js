(function () {
  "use strict";
  if ("serviceWorker" in navigator && window.isSecureContext) {
    navigator.serviceWorker.register("service-worker.js").catch(error => {
      console.error("No se pudo activar la instalación sin conexión de la interfaz:", error);
    });
  }
}());

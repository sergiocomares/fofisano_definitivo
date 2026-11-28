(function () {
  "use strict";
  function adjustViewport() {
    const installed = window.matchMedia("(display-mode: standalone)").matches || window.matchMedia("(display-mode: fullscreen)").matches;
    const touch = window.matchMedia("(pointer: coarse)").matches;
    const width = window.outerWidth;
    const layout = window.innerWidth;
    const phone = Math.min(window.screen.width, window.screen.height) <= 600;
    const compensate = installed && touch && phone && width >= 280 && width <= 1100 &&
      layout > width * 1.05 && window.CSS && window.CSS.supports("zoom", "1");
    document.body.style.zoom = compensate ? String(layout / width) : "";
    document.body.classList.toggle("viewport-adjusted", !!compensate);
  }
  if (typeof window.matchMedia === "function") {
    adjustViewport();
    window.addEventListener("resize", adjustViewport);
  }
  if ("serviceWorker" in navigator && window.isSecureContext) {
    navigator.serviceWorker.register("service-worker.js").catch(error => {
      console.error("No se pudo activar la instalación sin conexión de la interfaz:", error);
    });
  }
}());

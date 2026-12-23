// Older SPA shells deduplicate scripts by path, dropping the version query.
// This separate entry also runs in tabs that already loaded a prior controller.
(() => {
  const pages = new URL("../pages/", document.currentScript.src);
  document.addEventListener("cripta:spa-ready", () => {
    const entry = document.querySelector("main[data-page-entry]")?.dataset.pageEntry;
    if (!entry) return;
    const required = new URL(entry, pages).href;
    if (Array.from(document.scripts).some(script => script.src === required)) return;
    // At this point the navigation guards ran and the destination URL is current.
    // A normal document load never fires spa-ready, so it cannot loop.
    window.location.reload();
  });
})();

// Counts how often this widget was opened, in the plugin's own storage.
(async () => {
  const n = ((await host.storage.get("opened")) || 0) + 1;
  await host.storage.set("opened", n);
  document.querySelector(".opened").textContent = `Opened ${n} time${n === 1 ? "" : "s"}`;
})();

/* Silent, one-shot presentation of the existing Layers photographs on portal arrivals. */
(function () {
  "use strict";
  var opening = document.querySelector("[data-chapter-opening]");
  var params = new URLSearchParams(location.search);
  var motion = matchMedia("(prefers-reduced-motion: reduce)");
  var tx = params.get("trai_tx");
  var origin = params.get("trai_from");
  var version = params.get("trai_v");
  var nav = performance.getEntriesByType("navigation")[0];
  if (!opening || location.hash || motion.matches || document.hidden ||
      !window.HTMLDialogElement || (nav && nav.type !== "navigate") ||
      params.get("trai_to") !== "bluegold" || (version !== "5.2" && version !== "5") ||
      !tx || !/^[a-z0-9]{6,12}$/.test(tx) ||
      ["trai_v", "trai_from", "trai_to", "trai_tx"].some(function (key) { return params.getAll(key).length !== 1; })) return;
  var age = Date.now() - parseInt(tx, 36);
  if (age < -5000 || age > 120000) return;
  var storageKey = "bluegold.layers.arrival.seen";
  var seen = [];
  try { seen = JSON.parse(sessionStorage.getItem(storageKey) || "[]"); } catch (_) { /* Navigation guards remain. */ }
  if (!Array.isArray(seen)) seen = [];
  if (seen.includes(tx)) return;
  var cancelled = false;
  function cancelPreparation() { cancelled = true; }
  // Never interrupt a visitor who already started interacting on the destination.
  document.addEventListener("pointerdown", cancelPreparation, { once: true });
  document.addEventListener("keydown", cancelPreparation, { once: true });
  window.addEventListener("pagehide", cancelPreparation, { once: true });

  window.addEventListener("trai:organism-ready", async function (event) {
    var detail = event.detail;
    if (!detail || detail.world !== "bluegold" ||
        !detail.manifest.worlds.some(function (world) { return world.id === origin && origin !== detail.world; })) return;
    var target = detail.manifest.worlds.find(function (world) { return world.id === detail.world; });
    if (!target) return;
    var canonical = new URL(target.url);
    if (canonical.origin !== location.origin || canonical.pathname !== location.pathname) return;
    var choices = Array.from(opening.querySelectorAll("button[data-photo-key]"));
    if (choices.map(function (el) { return el.dataset.photoKey; }).join("/") !== "thread/saffron/pour") return;
    var frames = choices.map(function (el) {
      var img = new Image();
      img.alt = el.dataset.photoAlt;
      img.sizes = "92vw";
      img.srcset = [960, 1920, 3840].map(function (size) {
        return "assets/photography/" + el.dataset.photoKey + "-" + size + ".webp " + size + "w";
      }).join(", ");
      img.src = "assets/photography/" + el.dataset.photoKey + "-960.webp";
      return img;
    });
    var deadline = performance.now() + 4000;
    var decoded = await Promise.race([
      Promise.all(frames.map(function (image) { return image.decode(); })).then(function () { return true; }, function () { return false; }),
      new Promise(function (resolve) { setTimeout(function () { resolve(false); }, 4000); })
    ]);
    if (!decoded) return;
    while (document.querySelector(".trai-v5-transition") && performance.now() < deadline)
      await new Promise(function (resolve) { setTimeout(resolve, 45); });
    if (cancelled || motion.matches || document.hidden || performance.now() >= deadline ||
        document.querySelector("dialog[open], .trai-v5-transition")) return;
    try { sessionStorage.setItem(storageKey, JSON.stringify(seen.concat(tx).slice(-12))); } catch (_) { /* Ignore disabled storage. */ }

    var dialog = document.createElement("dialog");
    dialog.className = "layers-arrival";
    dialog.setAttribute("aria-label", opening.querySelector("h2").textContent);
    dialog.innerHTML = '<div class="layers-arrival__stage"></div><div class="layers-arrival__bar"><div><p>From thread to cup</p><a target="_blank" rel="noopener noreferrer">Photo credit ↗</a></div><div class="layers-arrival__actions"><button type="button" data-pause>Pause</button><button type="button" data-skip autofocus>Skip intro</button></div></div>';
    var stage = dialog.querySelector(".layers-arrival__stage");
    var pause = dialog.querySelector("[data-pause]");
    var credit = dialog.querySelector("a");
    var skip = dialog.querySelector("[data-skip]");
    var index = 0;
    var timer;
    var stopped = false;
    function close() { if (dialog.open) dialog.close(); }
    function render() {
      var outgoing = stage.firstChild;
      stage.prepend(frames[index]);
      credit.href = "assets/photography/credits.html#" + choices[index].dataset.photoKey;
      if (outgoing) {
        outgoing.alt = "";
        outgoing.setAttribute("aria-hidden", "true");
        if (typeof outgoing.animate === "function")
          outgoing.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 370, easing: "ease-out" }).finished.then(function () { outgoing.remove(); }, function () { outgoing.remove(); });
        else outgoing.remove();
      }
    }
    function schedule() {
      clearTimeout(timer);
      timer = setTimeout(function () {
        if (index === frames.length - 1) { close(); return; }
        index++;
        render();
        schedule();
      }, 1550);
    }
    function stop() {
      stopped = !stopped;
      pause.textContent = stopped ? "Resume" : "Pause";
      if (stopped) clearTimeout(timer);
      else schedule();
    }
    function reduced() { if (motion.matches) close(); }
    function hidden() { if (document.hidden) close(); }
    dialog.addEventListener("close", function () {
      clearTimeout(timer);
      motion.removeEventListener("change", reduced);
      window.removeEventListener("pagehide", close);
      document.removeEventListener("visibilitychange", hidden);
      dialog.remove();
      var title = document.querySelector("main h1, .pagehdr h1, h1");
      if (title && !document.hidden) {
        title.setAttribute("tabindex", "-1");
        title.focus({ preventScroll: true });
      }
    }, { once: true });
    pause.addEventListener("click", stop);
    skip.addEventListener("click", close);
    motion.addEventListener("change", reduced);
    window.addEventListener("pagehide", close);
    document.addEventListener("visibilitychange", hidden);
    document.body.appendChild(dialog);
    render();
    dialog.showModal();
    schedule();
  }, { once: true });
})();

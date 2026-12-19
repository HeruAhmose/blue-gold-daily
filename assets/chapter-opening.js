/* Editorial visual cuts: explicit interaction only, no new audio or autoplay. */
(function () {
  "use strict";
  var motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  var permitted = new Set(["saffron", "pour", "thread", "optic", "ridge", "daybreak", "carbon"]);
  var sizes = "(max-width: 780px) 90vw, (max-width: 1888px) 54vw, 1020px";
  function source(key, width) { return "assets/photography/" + key + "-" + width + ".webp"; }
  function srcset(key) { return [960,1920,3840].map(function (w) { return source(key,w) + " " + w + "w"; }).join(", "); }
  document.querySelectorAll("[data-chapter-opening]").forEach(function (section) {
    var controls = section.querySelector(".chapter-opening__controls");
    var photo = section.querySelector("img");
    var credit = section.querySelector(".chapter-opening__credit");
    var status = section.querySelector("[role=status]");
    var chosen = controls.querySelector('[aria-pressed="true"]');
    var revision = 0;
    var effect, ghost;
    function clearDissolve() {
      if (effect) effect.cancel();
      if (ghost) ghost.remove();
      effect = ghost = null;
    }
    controls.hidden = false;
    controls.addEventListener("click", function (event) {
      var button = event.target.closest("button[data-photo-key]");
      if (!button || !permitted.has(button.dataset.photoKey)) return;
      if (button === chosen) { revision++; return; }
      var key = button.dataset.photoKey;
      var candidate = new Image();
      var id = ++revision;
      candidate.width = 1920;
      candidate.height = 1080;
      candidate.alt = button.dataset.photoAlt;
      candidate.sizes = sizes;
      candidate.srcset = srcset(key);
      candidate.src = source(key,960);
      function apply() {
        if (id !== revision) return;
        clearDissolve();
        var outgoing = photo;
        outgoing.replaceWith(candidate);
        photo = candidate;
        chosen.setAttribute("aria-pressed","false");
        chosen = button;
        chosen.setAttribute("aria-pressed","true");
        credit.href = "assets/photography/credits.html#" + key;
        credit.setAttribute("aria-label", "Photo credit: " + candidate.alt);
        status.textContent = candidate.alt;
        if (!motion.matches && typeof photo.animate === "function") {
          ghost = outgoing;
          ghost.alt = "";
          ghost.setAttribute("aria-hidden","true");
          ghost.className = "chapter-opening__ghost";
          photo.after(ghost);
          var dissolving = ghost;
          effect = dissolving.animate([{opacity:1},{opacity:0}],{duration:400,easing:"ease-in-out"});
          function finish() {
            dissolving.remove();
            if (ghost === dissolving) effect = ghost = null;
          }
          effect.finished.then(finish,finish);
        }
      }
      candidate.decode().then(apply, function () {
        if (id === revision) status.textContent = "The selected photograph could not load.";
      });
    });
    if (typeof motion.addEventListener === "function") motion.addEventListener("change", function () {
      if (motion.matches) clearDissolve();
    });
  });
})();

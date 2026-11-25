// Phones: buttons that float above a page's bottom tab bar (+ / − / export, Book, New…, the AI bot) are placed
// from the tab bar's real height, so they never overlap it whatever the bar holds (icons + labels are taller).
(function () {
  var SEL = ".page-content .crm-tabs, .page-content .ai-task-tabs, .page-content .ops-tabs, .page-content .content-page .cv-seg";
  var root = document.documentElement, queued = false, last = "";
  function measure() {
    queued = false;
    var top = Infinity, els = document.querySelectorAll(SEL);
    for (var i = 0; i < els.length; i++) {
      var el = els[i]; if (getComputedStyle(el).position !== "fixed") continue;
      var r = el.getBoundingClientRect(); if (r.height > 0 && r.top < top) top = r.top;
    }
    // Phones with the section menu on (html.msm-on): the tab row is hidden, so float everything just above the bottom bar.
    if (top === Infinity && root.classList.contains("msm-on") && els.length) {
      var bar = document.querySelector(".tn-nav"), br = bar && bar.getBoundingClientRect();
      if (br && br.height > 0 && br.top > window.innerHeight / 2) top = br.top;
    }
    var v = top === Infinity ? "" : Math.round(window.innerHeight - top + 10) + "px";
    if (v === last) return; last = v;
    if (v) root.style.setProperty("--tabs-clear", v); else root.style.removeProperty("--tabs-clear");
  }
  function queue() { if (!queued) { queued = true; requestAnimationFrame(measure); } }
  window.addEventListener("resize", queue); window.addEventListener("orientationchange", queue);
  function start() { queue(); new MutationObserver(queue).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] }); new MutationObserver(queue).observe(root, { attributes: true, attributeFilter: ["class"] }); }
  if (document.body) start(); else document.addEventListener("DOMContentLoaded", start);
})();

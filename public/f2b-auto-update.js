/*
 * F2B Agency OS · auto-update.
 * Open tabs keep running the JavaScript they loaded, so after a deploy they can
 * show an old version for hours. Every 2 minutes (and when the tab regains focus)
 * this compares the app's build files with the live ones; when a new deploy is
 * live it shows a small "New version ready" note. It NEVER reloads while someone
 * is using the app (that made taps land on a reloading page and the app seemed to
 * act on its own): it only reloads after the tab/app has been in the background
 * for 30s+, or after 10 minutes with no taps, clicks or typing.
 */
(function () {
  if (window.__f2bAutoUpdate) return;
  // Never inside proposal/demo screens or public pages (they must not show the note or reload themselves).
  try { if (window.top !== window.self || location.pathname.indexOf("/f/") === 0) return; } catch (e) { return; }
  window.__f2bAutoUpdate = true;

  var CHECK_MS = 2 * 60 * 1000;
  var IDLE_MS = 10 * 60 * 1000;
  var pending = false;
  var lastCheck = 0;
  var lastActive = Date.now();
  var hiddenAt = 0;
  ["pointerdown", "keydown", "wheel", "touchstart"].forEach(function (type) {
    window.addEventListener(type, function () { lastActive = Date.now(); }, { capture: true, passive: true });
  });

  function buildFiles(doc) {
    var set = {};
    var nodes = doc.querySelectorAll('script[src*="/_next/static/"], link[href*="/_next/static/"]');
    for (var i = 0; i < nodes.length; i++) {
      var url = nodes[i].getAttribute("src") || nodes[i].getAttribute("href") || "";
      set[url.split("?")[0]] = true;
    }
    return set;
  }

  var current = buildFiles(document);
  if (!Object.keys(current).length) return;

  function typing() {
    var el = document.activeElement;
    if (!el) return false;
    var tag = (el.tagName || "").toLowerCase();
    return tag === "input" || tag === "textarea" || tag === "select" || el.isContentEditable;
  }

  function modalOpen() {
    return !!document.querySelector('[role="dialog"], .modal, .modal-backdrop');
  }

  function showNote() {
    if (document.getElementById("f2b-update-note")) return;
    var note = document.createElement("button");
    note.id = "f2b-update-note";
    note.type = "button";
    note.textContent = "New version ready · tap to update";
    note.style.cssText = "position:fixed;left:50%;transform:translateX(-50%);top:calc(env(safe-area-inset-top, 0px) + 64px);z-index:2147483000;background:#111;color:#fff;border:0;border-radius:10px;padding:10px 14px;font:600 13px/1.2 inherit;box-shadow:0 6px 20px rgba(0,0,0,.25);cursor:pointer";
    note.onclick = function () { location.reload(); };
    document.body.appendChild(note);
  }

  function tryReload(force) {
    if (!pending) return;
    var idle = Date.now() - lastActive > IDLE_MS;
    if (force || (idle && !typing() && !modalOpen())) location.reload();
  }

  function check() {
    if (pending || Date.now() - lastCheck < 30 * 1000) return;
    lastCheck = Date.now();
    fetch("/", { cache: "no-store", credentials: "same-origin", headers: { "x-f2b-update-check": "1" } })
      .then(function (res) {
        if (!res.ok || new URL(res.url).origin !== location.origin) return null;
        if ((res.headers.get("content-type") || "").indexOf("text/html") === -1) return null;
        return res.text();
      })
      .then(function (html) {
        if (!html) return;
        var live = buildFiles(new DOMParser().parseFromString(html, "text/html"));
        var keys = Object.keys(live);
        if (!keys.length) return;
        var changed = keys.some(function (k) { return !current[k]; });
        if (!changed) return;
        pending = true;
        showNote();
        // No reload now: the note stays until tapped, or the app is idle / comes back from the background.
      })
      .catch(function () { /* offline or signed out: try again later */ });
  }

  setInterval(function () {
    if (pending) tryReload(false);
    else check();
  }, CHECK_MS);
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState !== "visible") { hiddenAt = Date.now(); return; }
    var away = hiddenAt && Date.now() - hiddenAt > 30 * 1000;
    hiddenAt = 0;
    if (pending && away) tryReload(true);
    else if (!pending) check();
  });
  window.addEventListener("focus", check);
  setTimeout(check, 15 * 1000);
})();

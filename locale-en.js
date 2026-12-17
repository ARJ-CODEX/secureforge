/* A.R.J English locale template: force English digits/dates regardless of device locale */
(function () {
  "use strict";
  function normalizeDigits(v) {
    return String(v == null ? "" : v)
      .replace(/[\u06F0-\u06F9]/g, function (c) { return String(c.charCodeAt(0) - 0x06F0); })
      .replace(/[\u0660-\u0669]/g, function (c) { return String(c.charCodeAt(0) - 0x0660); })
      .replace(/\u066B/g, ".").replace(/\u066C/g, ",");
  }
  function fix(el) {
    if (!el || el.tagName !== "INPUT") return;
    var t = (el.type || "").toLowerCase();
    if (t === "number" || t === "date" || t === "time" || t === "datetime-local" ||
        el.inputMode === "numeric" || el.inputMode === "decimal") {
      el.lang = "en"; el.dir = "ltr";
      if (t === "number" && !el.inputMode) {
        el.inputMode = (el.step && el.step !== "1") ? "decimal" : "numeric";
      }
      if (t === "number" || el.inputMode === "numeric" || el.inputMode === "decimal") {
        var n = normalizeDigits(el.value);
        if (n !== el.value) el.value = n;
      }
    }
  }
  document.addEventListener("input", function (e) { fix(e.target); }, true);
  document.addEventListener("change", function (e) { fix(e.target); }, true);
  function scan() { document.querySelectorAll("input").forEach(fix); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", scan);
  else scan();
  var pending = false;
  new MutationObserver(function () {
    if (pending) return; pending = true;
    requestAnimationFrame(function () { pending = false; scan(); });
  }).observe(document.documentElement, { childList: true, subtree: true });
})();

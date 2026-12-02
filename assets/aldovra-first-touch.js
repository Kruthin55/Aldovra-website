/* First touch (2 Dec 2026): remember where a visitor first came from (referrer + utm_* + landing page),
   once per browser, so the dashboard can save it after signup (table signup_sources). No cookies, no
   third parties; only this browser's localStorage. */
(function () {
  try {
    var KEY = "aldovra-first-touch";
    if (localStorage.getItem(KEY)) return;
    var q = new URLSearchParams(location.search);
    var ref = document.referrer || "";
    if (ref && ref.indexOf(location.origin) === 0) ref = "";
    var cut = function (v, n) { return v ? String(v).slice(0, n) : null; };
    localStorage.setItem(KEY, JSON.stringify({
      referrer: cut(ref.split("?")[0], 300),
      utm_source: cut(q.get("utm_source") || q.get("ref") || q.get("src"), 80),
      utm_medium: cut(q.get("utm_medium"), 80),
      utm_campaign: cut(q.get("utm_campaign"), 120),
      landing: cut(location.pathname, 300),
      at: Date.now()
    }));
  } catch (e) {}
})();

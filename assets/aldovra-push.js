/* Phone job alerts (15 Dec 2026). A small card offers "Get new job alerts on this phone"; on Allow the
   browser subscribes to web push and the subscription is saved with save_push_subscription (linked to the
   signed-in student when there is one). One alert each evening, sent by edge function send-job-push.
   iPhone: push works only after "Add to Home Screen", so Safari shows that hint instead.
   Card hidden for 14 days after "Not now". window.AldovraPush.enable() turns alerts on from any button.
   Direct link: any page with ?alerts=1 shows the card at once (or why alerts can't turn on).
   Script tag: <script src="/assets/aldovra-push.js?v=..." data-page="home|dashboard|jobs|job" defer>. */
(function () {
  "use strict";
  var SB = "https://lgefwfrjzweayfxahogs.supabase.co";
  var KEY = "sb_publishable_f4DHvfDfjqLyugXm6iq6JQ__Q72vK9i";
  var TOKEN_KEY = "sb-lgefwfrjzweayfxahogs-auth-token";
  var HIDE_KEY = "aldovra-push-hidden-until";
  var SAVED_KEY = "aldovra-push-saved";
  var me = document.currentScript;
  var page = (me && me.getAttribute("data-page")) || "site";

  var ua = navigator.userAgent || "";
  var isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  var standalone = (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  var supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  var phone = window.matchMedia && matchMedia("(pointer: coarse)").matches;

  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { return null; } }

  function studentToken() {
    try {
      var s = JSON.parse(ls(TOKEN_KEY) || "null");
      if (s && s.access_token && (!s.expires_at || s.expires_at * 1000 > Date.now() + 60000)) return s.access_token;
    } catch (e) {}
    return null;
  }

  function rpc(name, args, token) {
    return fetch(SB + "/rest/v1/rpc/" + name, {
      method: "POST",
      headers: { apikey: KEY, Authorization: "Bearer " + (token || KEY), "Content-Type": "application/json" },
      body: JSON.stringify(args || {})
    }).then(function (r) {
      if (!r.ok && token) return rpc(name, args, null);
      if (!r.ok) throw new Error("rpc " + r.status);
      return r.json();
    });
  }

  function keyBytes(b64) {
    var s = String(b64).replace(/-/g, "+").replace(/_/g, "/");
    s += "===".slice((s.length + 3) % 4);
    var raw = atob(s), out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  function register() { return navigator.serviceWorker.register("/sw.js", { scope: "/" }).then(function () { return navigator.serviceWorker.ready; }); }

  function save(sub, src) {
    var j = sub.toJSON(), tok = studentToken();
    var mark = j.endpoint.slice(-24) + "|" + (tok ? "u" : "a") + "|" + new Date().toISOString().slice(0, 10);
    if (src === "refresh" && ls(SAVED_KEY) === mark) return Promise.resolve({ ok: true, cached: true });
    return rpc("save_push_subscription", {
      p_endpoint: j.endpoint, p_p256dh: j.keys && j.keys.p256dh, p_auth: j.keys && j.keys.auth,
      p_src: (page + ":" + src).slice(0, 60), p_user_agent: ua.slice(0, 300)
    }, tok).then(function (res) { if (res && res.ok) ls(SAVED_KEY, mark); return res; });
  }

  function subscribe(src) {
    return register().then(function (reg) {
      return reg.pushManager.getSubscription().then(function (sub) {
        if (sub) return sub;
        return rpc("push_public_key").then(function (pk) {
          if (!pk) throw new Error("no key");
          return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(pk) });
        });
      });
    }).then(function (sub) { return save(sub, src); });
  }

  /* ---------- the card ---------- */
  var card;
  function css() {
    if (document.getElementById("aldvPushCss")) return;
    var st = document.createElement("style");
    st.id = "aldvPushCss";
    st.textContent =
      ".aldv-push{position:fixed;left:16px;right:16px;bottom:16px;z-index:9990;max-width:380px;margin-left:auto;background:#fff;color:#0d0d12;border:1px solid #d9d6cc;border-radius:14px;box-shadow:0 8px 28px rgba(13,13,18,.14);padding:14px 16px;font:14px/1.45 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}" +
      ".aldv-push b{display:block;font-size:15px;margin-bottom:2px}.aldv-push p{margin:0 0 10px;color:#45444a}" +
      ".aldv-push .aldv-push-row{display:flex;gap:8px;flex-wrap:wrap}.aldv-push button{font:inherit;font-weight:600;border-radius:10px;padding:9px 14px;cursor:pointer;border:1px solid #14532d}" +
      ".aldv-push .go{background:#14532d;color:#fff}.aldv-push .no{background:transparent;color:#14532d;border-color:#d9d6cc}" +
      ".aldv-push .x{position:absolute;top:6px;right:8px;border:0;background:none;color:#77767c;font-size:20px;line-height:1;padding:4px 6px}" +
      ".aldv-push ol{margin:4px 0 10px 18px;padding:0;color:#45444a}";
    document.head.appendChild(st);
  }
  function close() { if (card) { card.remove(); card = null; } }
  function later() { ls(HIDE_KEY, String(Date.now() + 14 * 864e5)); close(); }
  function show(html) {
    css(); close();
    card = document.createElement("div");
    card.className = "aldv-push";
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-label", "Job alerts");
    card.innerHTML = '<button class="x" type="button" aria-label="Close">×</button>' + html;
    card.querySelector(".x").onclick = later;
    var no = card.querySelector(".no"); if (no) no.onclick = later;
    document.body.appendChild(card);
    return card;
  }
  function done(msg) {
    show("<b>" + msg + "</b><p>We send at most one alert a day, in the evening, only when new fresher jobs are checked. You can turn it off in your browser's site settings.</p>");
    setTimeout(close, 6000);
  }

  function enable(src) {
    if (!supported) return Promise.resolve({ ok: false, error: "unsupported" });
    return Notification.requestPermission().then(function (p) {
      if (p !== "granted") { later(); return { ok: false, error: p }; }
      return subscribe(src || "card").then(function (res) {
        if (res && res.ok) done("Job alerts are on");
        else done("Couldn't turn alerts on just now");
        return res;
      });
    }).catch(function () { done("Couldn't turn alerts on just now"); return { ok: false }; });
  }

  function offer() {
    var where = phone ? "on this phone" : "in this browser";
    var c = show("<b>Get new fresher jobs " + where + "</b><p>One free alert each evening when new jobs are checked. No app, no spam.</p>" +
      '<div class="aldv-push-row"><button class="go" type="button">Turn on alerts</button><button class="no" type="button">Not now</button></div>');
    c.querySelector(".go").onclick = function () { this.disabled = true; enable("card"); };
  }

  function iosHint() {
    show("<b>Job alerts on iPhone</b><p>iPhone sends website alerts only from the Home Screen:</p>" +
      "<ol><li>Tap the Share button in Safari</li><li>Tap <b style=\"display:inline\">Add to Home Screen</b></li><li>Open Aldovra from your Home Screen and turn on alerts</li></ol>" +
      '<div class="aldv-push-row"><button class="no" type="button">Got it</button></div>');
  }

  window.AldovraPush = { enable: enable, supported: supported, ask: function () { asked(); } };

  function asked() {
    if (!supported) {
      if (isIOS && !standalone) return iosHint();
      return show("<b>Alerts don't work in this browser</b><p>Open this page in Chrome (or Safari from the Home Screen on iPhone), then turn on alerts.</p><div class=\"aldv-push-row\"><button class=\"no\" type=\"button\">OK</button></div>");
    }
    if (Notification.permission === "granted") return subscribe("link").then(function (r) { done(r && r.ok ? "Job alerts are on" : "Couldn't turn alerts on just now"); }).catch(function () { done("Couldn't turn alerts on just now"); });
    if (Notification.permission === "denied") return show("<b>Alerts are blocked for this site</b><p>In Chrome tap the lock icon next to the address (or ⋮ > Settings > Site settings > Notifications), allow aldovra.com, then open this link again.</p><div class=\"aldv-push-row\"><button class=\"no\" type=\"button\">OK</button></div>");
    offer();
  }

  function start() {
    if (/[?&]alerts=1/.test(location.search)) { setTimeout(asked, 800); return; }
    if (supported && Notification.permission === "granted") { subscribe("refresh").catch(function () {}); return; }
    if (supported && Notification.permission === "denied") return;
    if (Number(ls(HIDE_KEY) || 0) > Date.now()) return;
    if (/[?&]src=push/.test(location.search)) return;
    var delay = page === "dashboard" ? 4000 : 9000;
    setTimeout(function () {
      if (document.hidden) return;
      if (supported) offer();
      else if (isIOS && !standalone) iosHint();
    }, delay);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();

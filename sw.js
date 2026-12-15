/* Aldovra service worker (15 Dec 2026): phone notifications for new fresher jobs.
   The server (edge function send-job-push, once each evening) sends an EMPTY push; this worker asks the
   anon RPC push_today_message() what to say and shows one notification. No caching, no fetch handler. */
var SB = "https://lgefwfrjzweayfxahogs.supabase.co";
var KEY = "sb_publishable_f4DHvfDfjqLyugXm6iq6JQ__Q72vK9i";
var FALLBACK = { title: "New fresher jobs on Aldovra", body: "Tap to see today's checked jobs.", url: "/jobs/today/?src=push" };

function rpc(name, args) {
  return fetch(SB + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json" },
    body: JSON.stringify(args || {})
  }).then(function (r) { if (!r.ok) throw new Error("rpc " + r.status); return r.json(); });
}

self.addEventListener("install", function () { self.skipWaiting(); });
self.addEventListener("activate", function (e) { e.waitUntil(self.clients.claim()); });

self.addEventListener("push", function (e) {
  e.waitUntil(
    rpc("push_today_message").catch(function () { return FALLBACK; }).then(function (m) {
      m = m && m.title ? m : FALLBACK;
      return self.registration.showNotification(m.title, {
        body: m.body || FALLBACK.body,
        icon: "/favicon-192.png",
        badge: "/favicon-48.png",
        tag: "aldovra-jobs",
        renotify: true,
        data: { url: m.url || FALLBACK.url }
      });
    })
  );
});

self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  var url = new URL((e.notification.data && e.notification.data.url) || FALLBACK.url, self.location.origin).href;
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        if (c.url.indexOf(self.location.origin) === 0 && "navigate" in c) {
          return c.navigate(url).then(function (w) { return (w || c).focus(); }).catch(function () { return self.clients.openWindow(url); });
        }
      }
      return self.clients.openWindow(url);
    })
  );
});

/* The browser replaced the subscription (keys rotated or expired): subscribe again and save it. */
self.addEventListener("pushsubscriptionchange", function (e) {
  e.waitUntil(
    rpc("push_public_key").then(function (pk) {
      if (!pk) return;
      var raw = atob(String(pk).replace(/-/g, "+").replace(/_/g, "/") + "===".slice((String(pk).length + 3) % 4));
      var key = new Uint8Array(raw.length);
      for (var i = 0; i < raw.length; i++) key[i] = raw.charCodeAt(i);
      return self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }).then(function (s) {
        var j = s.toJSON();
        return rpc("save_push_subscription", { p_endpoint: j.endpoint, p_p256dh: j.keys && j.keys.p256dh, p_auth: j.keys && j.keys.auth, p_src: "renew", p_user_agent: (self.navigator && navigator.userAgent || "").slice(0, 300) });
      });
    }).catch(function () {})
  );
});

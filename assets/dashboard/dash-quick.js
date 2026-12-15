/* Quick skill check (2 Dec 2026).
   10 questions, 5 minutes, works on a phone, no camera and no screen sharing. A practice score only,
   never a certificate. Questions come from the real bank (RPC start_quick_check / submit_quick_check,
   scored on the server) and never repeat in that student's real test.
   Usage: window.AldQuick.open({ skill_id, skill })   // skill = display name
          window.AldQuick.phoneLike()                 // true on phones that cannot share the screen */
(function () {
  "use strict";
  if (typeof db === "undefined") return;

  var box = null, st = null, timer = null;

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function clean(n) { return String(n || "your skill").replace(/\s*(fundamentals\s*)?assessment\s*$/i, "").replace(/\s+fundamentals$/i, "").trim() || "your skill"; }
  function phoneLike() {
    var coarse = window.matchMedia && matchMedia("(pointer: coarse)").matches;
    var canShare = !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia);
    return !!coarse && !canShare;
  }
  function toast(m) { if (window.AldToast) window.AldToast(m); }
  function goSection(s) {
    var nav = document.querySelector('.sidebar .nav-item[data-section="' + s + '"]');
    if (nav) nav.click();
  }

  function shell(inner) {
    if (!box) {
      box = document.createElement("div");
      box.className = "aldq";
      box.setAttribute("role", "dialog");
      box.setAttribute("aria-modal", "true");
      box.setAttribute("aria-labelledby", "aldqTitle");
      document.body.appendChild(box);
      box.addEventListener("click", onClick);
      document.addEventListener("keydown", onKey);
      requestAnimationFrame(function () { box.classList.add("in"); });
      document.documentElement.style.overflow = "hidden";
    }
    box.innerHTML = '<div class="aldq-card"><button type="button" class="aldq-x" aria-label="Close" data-q="close">×</button>' + inner + "</div>";
    var f = box.querySelector("[data-q-focus]") || box.querySelector("button:not(.aldq-x)");
    if (f) f.focus({ preventScroll: true });
  }
  function close() {
    clearInterval(timer); timer = null;
    // Closing mid-check still saves the answers so far (fire and forget).
    if (st && st.phase === "q" && !st.sent) { st.sent = true; db.rpc("submit_quick_check", { p_id: st.id, p_answers: st.ans }).then(function () {}, function () {}); }
    if (!box) return;
    box.classList.remove("in");
    var b = box; box = null; st = null;
    document.removeEventListener("keydown", onKey);
    document.documentElement.style.overflow = "";
    setTimeout(function () { b.remove(); }, 200);
  }
  function onKey(e) {
    if (!box) return;
    if (e.key === "Escape") { e.preventDefault(); close(); return; }
    if (st && st.phase === "q" && /^[1-4]$/.test(e.key)) pick(Number(e.key) - 1);
  }

  /* ---------- intro ---------- */
  function open(req) {
    if (!req || !req.skill_id) return toast("The quick check is not available for this skill yet.");
    st = { req: req, phase: "intro" };
    shell(
      '<div class="aldq-kicker">Quick skill check · practice</div>' +
      '<h2 id="aldqTitle">How ready are you for <em>' + esc(clean(req.skill)) + "</em>?</h2>" +
      '<ul class="aldq-facts"><li><b>10</b><span>questions</span></li><li><b>5</b><span>minutes</span></li><li><b>0</b><span>camera or screen sharing</span></li></ul>' +
      '<p class="aldq-p">Works on your phone. You get your score and the right answers at the end. This is practice: it does not give a certificate, and these questions will not come again in your real test.</p>' +
      '<div class="aldq-act"><button type="button" class="aldq-btn" data-q="start" data-q-focus>Start quick check</button></div>' +
      '<p class="aldq-small">2 quick checks per skill every 24 hours.</p>'
    );
  }

  async function start(btn) {
    if (btn) { btn.disabled = true; btn.textContent = "Loading questions…"; }
    var device = phoneLike() ? "phone" : (window.matchMedia && matchMedia("(pointer: coarse)").matches ? "tablet" : "desktop");
    var r = await db.rpc("start_quick_check", { p_skill_id: st.req.skill_id, p_device: device });
    if (r.error) {
      var m = r.error.message || "";
      var msg = /QUICK_LIMIT/.test(m) ? "You have done 2 quick checks for this skill today. Come back tomorrow, or take the real test now."
        : /NO_QUESTIONS/.test(m) ? "You have already seen most practice questions for this skill. You are ready for the real test."
        : /NO_SKILL/.test(m) ? "This skill is not in your tests yet. Upload your resume first."
        : "Could not load questions right now. Please try again in a minute.";
      shell('<div class="aldq-kicker">Quick skill check</div><h2 id="aldqTitle">Not right now</h2><p class="aldq-p">' + esc(msg) + '</p><div class="aldq-act"><button type="button" class="aldq-btn" data-q="close" data-q-focus>OK</button></div>');
      return;
    }
    var d = r.data || {};
    st.phase = "q"; st.id = d.id; st.qs = d.questions || []; st.i = 0; st.ans = {};
    st.ends = Date.now() + (Number(d.seconds) || 300) * 1000;
    renderQ();
    timer = setInterval(tick, 500);
  }

  function tick() {
    if (!st || st.phase !== "q") return;
    var left = Math.max(0, Math.round((st.ends - Date.now()) / 1000));
    var t = box && box.querySelector(".aldq-time");
    if (t) {
      t.textContent = Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0");
      t.classList.toggle("low", left <= 30);
    }
    if (left <= 0 && !st.sent) { st.sent = true; submit(); }
  }

  function renderQ() {
    var q = st.qs[st.i]; if (!q) return;
    var n = st.qs.length, chosen = st.ans[q.id];
    var opts = (q.options || []).map(function (o, k) {
      return '<button type="button" class="aldq-opt' + (chosen === k ? " on" : "") + '" data-q="opt" data-k="' + k + '" aria-pressed="' + (chosen === k) + '"><i>' + "ABCD"[k] + "</i><span>" + esc(o) + "</span></button>";
    }).join("");
    shell(
      '<div class="aldq-top"><span class="aldq-count">Question ' + (st.i + 1) + " of " + n + '</span><span class="aldq-time" aria-label="Time left">5:00</span></div>' +
      '<div class="aldq-bar"><i style="width:' + Math.round((st.i / n) * 100) + '%"></i></div>' +
      '<h2 id="aldqTitle" class="aldq-q">' + esc(q.question) + "</h2>" +
      '<div class="aldq-opts">' + opts + "</div>" +
      '<div class="aldq-nav"><button type="button" class="aldq-btn ghost" data-q="prev"' + (st.i ? "" : " disabled") + '>Back</button>' +
      (st.i < n - 1
        ? '<button type="button" class="aldq-btn" data-q="next">' + (chosen == null ? "Skip" : "Next") + "</button>"
        : '<button type="button" class="aldq-btn" data-q="finish">Finish</button>') +
      "</div>"
    );
    tick();
  }
  function pick(k) {
    var q = st.qs[st.i]; if (!q) return;
    st.ans[q.id] = k;
    renderQ();
    if (st.i < st.qs.length - 1) setTimeout(function () { if (st && st.phase === "q" && st.qs[st.i] === q) { st.i++; renderQ(); } }, 260);
  }

  async function submit() {
    clearInterval(timer); timer = null;
    if (!st) return;
    st.phase = "sending";
    shell('<div class="aldq-kicker">Quick skill check</div><h2 id="aldqTitle">Checking your answers…</h2>');
    var r = await db.rpc("submit_quick_check", { p_id: st.id, p_answers: st.ans });
    if (!st) return;
    if (r.error) {
      shell('<h2 id="aldqTitle">Something went wrong</h2><p class="aldq-p">We could not check your answers. Please try again later.</p><div class="aldq-act"><button type="button" class="aldq-btn" data-q="close">Close</button></div>');
      return;
    }
    st.phase = "result";
    result(r.data || {});
  }

  /* ---------- result ---------- */
  function result(d) {
    var pct = Number(d.percentage) || 0, skill = clean(d.skill || st.req.skill);
    var ready = pct >= 80, close75 = pct >= 60;
    var head = ready ? "You look ready. <em>Now make it official.</em>"
      : close75 ? "Good start. <em>A little more practice.</em>"
      : "Every expert starts here. <em>Keep going.</em>";
    var sub = ready
      ? "You got " + d.score + " of " + d.total + " right. The real " + esc(skill) + " test needs 75%. Pass it (on this phone or a laptop) and you get a verified certificate and a proof link for LinkedIn and your resume."
      : "You got " + d.score + " of " + d.total + " right. The real test needs 75%. Check the right answers below, practise the topics you missed, and try again.";
    var phone = phoneLike();
    var R = 46, C = 2 * Math.PI * R;
    var review = (d.review || []).map(function (q, i) {
      var ok = q.chosen === q.correct;
      return '<li class="' + (ok ? "ok" : "no") + '"><b>' + (i + 1) + ". " + esc(q.question) + "</b>" +
        '<span class="aldq-ans">' + (ok ? "✓ " : (q.chosen == null ? "Skipped · " : "✕ Your answer: " + esc((q.options || [])[q.chosen]) + " · ")) +
        (ok ? esc((q.options || [])[q.correct]) : "Right answer: " + esc((q.options || [])[q.correct])) + "</span></li>";
    }).join("");
    shell(
      '<div class="aldq-kicker">Quick skill check · ' + esc(skill) + "</div>" +
      '<div class="aldq-res"><div class="aldq-ring"><svg viewBox="0 0 108 108" aria-hidden="true"><circle cx="54" cy="54" r="' + R + '" class="t"/><circle cx="54" cy="54" r="' + R + '" class="v" style="stroke-dasharray:' + C.toFixed(1) + ";stroke-dashoffset:" + (C * (1 - pct / 100)).toFixed(1) + '"/></svg><strong>' + pct + "%</strong></div>" +
      '<div><h2 id="aldqTitle">' + head + '</h2><p class="aldq-p">' + sub + "</p></div></div>" +
      '<div class="aldq-next"><b>To get verified</b><span>' + (phone ? "Take the real test right here on your phone: 30 questions, 20 minutes, front camera and mic on, Do Not Disturb on. A laptop works too. Your first test is free." : "Take the real test now: 30 questions, 20 minutes, your camera and mic stay on and you share your screen. It also works on a phone. Your first test is free.") + '</span></div>' +
      '<div class="aldq-act">' +
        (phone
          ? '<button type="button" class="aldq-btn" data-q="real" data-q-focus>Take the real test now</button><button type="button" class="aldq-btn ghost" data-q="remind">Remind me tonight</button>'
          : '<button type="button" class="aldq-btn" data-q="real" data-q-focus>Take the real test now</button>') +
        '<button type="button" class="aldq-btn ghost" data-q="close">Later</button>' +
      "</div>" +
      (review ? '<details class="aldq-rev"><summary>See the right answers</summary><ol>' + review + "</ol></details>" : "") +
      (d.late ? '<p class="aldq-small">Time ran out, so unanswered questions counted as skipped.</p>' : "")
    );
  }

  function sendToLaptop(btn) {
    var url = location.origin + "/dashboard.html";
    var text = "Open Aldovra on my laptop to take my " + clean(st && st.req && st.req.skill) + " test: " + url;
    if (navigator.share) { navigator.share({ title: "Aldovra", text: text, url: url }).catch(function () {}); return; }
    var done = function () { btn.textContent = "Link copied"; setTimeout(function () { btn.textContent = "Send link to my laptop"; }, 2000); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () { location.href = "https://wa.me/?text=" + encodeURIComponent(text); });
    else location.href = "https://wa.me/?text=" + encodeURIComponent(text);
  }
  function remindTonight() {
    var start = new Date(); start.setHours(20, 0, 0, 0);
    if (start - new Date() < 30 * 60000) start.setDate(start.getDate() + 1);
    var end = new Date(start.getTime() + 30 * 60000);
    var f = function (d) { return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, ""); };
    var title = "Aldovra: take my " + clean(st && st.req && st.req.skill) + " test on the laptop";
    window.open("https://calendar.google.com/calendar/render?action=TEMPLATE&text=" + encodeURIComponent(title) + "&dates=" + f(start) + "/" + f(end) +
      "&details=" + encodeURIComponent("Open https://aldovra.com/dashboard.html on a laptop with Chrome or Edge. 20 minutes, camera and mic on, share your screen."), "_blank", "noopener");
  }

  function onClick(e) {
    var b = e.target.closest("[data-q]");
    if (!b) { if (e.target === box && (!st || st.phase !== "q")) close(); return; }
    var a = b.getAttribute("data-q");
    if (a === "close") return close();
    if (a === "start") return start(b);
    if (a === "opt") return pick(Number(b.getAttribute("data-k")));
    if (a === "prev") { if (st.i > 0) { st.i--; renderQ(); } return; }
    if (a === "next") { st.i++; renderQ(); return; }
    if (a === "finish") {
      var miss = st.qs.length - Object.keys(st.ans).length;
      if (miss > 0 && !b.dataset.sure) { b.dataset.sure = "1"; b.textContent = miss + " unanswered. Finish anyway?"; return; }
      st.sent = true; return submit();
    }
    if (a === "laptop") return sendToLaptop(b);
    if (a === "remind") return remindTonight();
    if (a === "real") {
      var req = st && st.req; st = null; close();
      var startBtn = req && document.querySelector('[data-recommended-assessment="' + String(req.id).replace(/"/g, "") + '"]');
      if (startBtn) startBtn.click();
      else if (req && req.id && req.status === "approved") location.href = "/assessment.html?request=" + encodeURIComponent(req.id);
      else goSection("assessments");
    }
  }

  window.AldQuick = { open: open, phoneLike: phoneLike };
})();

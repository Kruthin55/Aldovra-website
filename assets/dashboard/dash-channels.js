/* Channel join popup + Aldovra roadmap card (24 Nov 2026).
   Founder's plan: get every student into the WhatsApp / Telegram channels for daily jobs and tips, and explain the
   two phases honestly: Q1 2027 is the verification window (pool of 500–1,000 verified freshers); from Q2 2027 verified profiles
   go to recruiters who join Aldovra. No promise of interviews or jobs.
   WhatsApp channels never reveal followers, so clicks are logged in channel_join_clicks (admin → Channels). */
(function () {
  "use strict";
  if (typeof db === "undefined") return;

  var WA = "https://whatsapp.com/channel/0029VbEAgbc9Gv7PYRDHFP3e";
  var TG = "https://t.me/aldovrajobs";
  var IG = "https://instagram.com/aldovra.in";
  var KEY = "aldovra-channels-state";      // "joined" | "<timestamp until which the popup stays hidden>"
  var VISITS = "aldovra-visit-count";
  var userId = null, shown = false;

  function ls(k, v) {
    try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; }
  }
  function ss(k, v) {
    try { if (v === undefined) return sessionStorage.getItem(k); sessionStorage.setItem(k, v); } catch (e) { return null; }
  }
  function log(channel, action, place) {
    if (!userId) return;
    db.from("channel_join_clicks").insert({ channel: channel, action: action, place: place }).then(function () {}, function () {});
  }
  function icon(name) {
    return '<img src="/assets/icons/' + name + '.svg" alt="" width="18" height="18">';
  }
  function hiddenNow() {
    var v = ls(KEY);
    if (v === "joined") return true;
    var until = Number(v || 0);
    return until && until > Date.now();
  }
  function modalOpen() {
    var list = document.querySelectorAll('[aria-modal="true"], .modal.show, .modal.active, .profile-modal.active');
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (el.offsetParent !== null || getComputedStyle(el).position === "fixed") {
        if (getComputedStyle(el).display !== "none" && getComputedStyle(el).visibility !== "hidden") return true;
      }
    }
    return false;
  }

  /* ---------------- popup ---------------- */
  function closePopup(box, state) {
    if (state) ls(KEY, state);
    box.classList.remove("in");
    setTimeout(function () { box.remove(); }, 220);
    document.removeEventListener("keydown", box._esc);
  }
  function showPopup() {
    if (shown || hiddenNow()) return;
    if (modalOpen()) { setTimeout(showPopup, 8000); return; }
    shown = true;
    var box = document.createElement("div");
    box.className = "aldch";
    box.innerHTML =
      '<div class="aldch-card" role="dialog" aria-modal="true" aria-labelledby="aldchTitle">' +
        '<button class="aldch-x" type="button" aria-label="Close" data-ch="later">×</button>' +
        '<div class="aldch-kicker">Free · every day</div>' +
        '<h2 id="aldchTitle">Join for daily fresher jobs &amp; walk-in drives</h2>' +
        '<div class="aldch-sample" aria-hidden="true"><b>Aldovra Fresher Jobs</b><span>10 new fresher jobs today · Wipro, Deloitte, Amazon…</span><span>Walk-in drive this week: dates, venue and how to apply.</span><i>7:05 AM</i></div>' +
        "<ul>" +
          "<li>Fresher jobs every morning from company career sites, checked daily</li>" +
          "<li>Walk-in drives and hiring updates as soon as we find them</li>" +
          "<li>Short tips to clear your skill test, and first news when verified profiles open to recruiters in Q2 2027</li>" +
        "</ul>" +
        '<div class="aldch-btns">' +
          '<div class="aldch-row">' +
            '<a class="aldch-wa" href="' + WA + '" target="_blank" rel="noopener" data-ch="whatsapp">' + icon("whatsapp") + "Join WhatsApp</a>" +
            '<a class="aldch-wa aldch-ig" href="' + IG + '" target="_blank" rel="noopener" data-ch="instagram">' + icon("instagram") + "Follow Instagram</a>" +
          "</div>" +
          '<a class="aldch-tg" href="' + TG + '" target="_blank" rel="noopener" data-ch="telegram">' + icon("telegram") + "Prefer Telegram? Join t.me/aldovrajobs</a>" +
        "</div>" +
        '<p class="aldch-note">Free. WhatsApp channels keep your number private: nobody in the channel can see it.</p>' +
        '<div class="aldch-foot"><button type="button" data-ch="already">I have already joined</button><button type="button" data-ch="later">Maybe later</button></div>' +
      "</div>";
    document.body.appendChild(box);
    requestAnimationFrame(function () { box.classList.add("in"); });
    box._esc = function (e) { if (e.key === "Escape") closePopup(box, String(Date.now() + 7 * 864e5)); };
    document.addEventListener("keydown", box._esc);
    box.addEventListener("click", function (e) {
      var t = e.target.closest("[data-ch]");
      if (!t) { if (e.target === box) closePopup(box, String(Date.now() + 7 * 864e5)); return; }
      var k = t.getAttribute("data-ch");
      if (k === "whatsapp" || k === "telegram") { log(k, "join", "popup"); setTimeout(function () { closePopup(box, "joined"); }, 300); return; }
      if (k === "instagram") { log("instagram", "join", "popup"); setTimeout(function () { closePopup(box, "joined"); }, 300); return; }
      if (k === "already") { log("whatsapp", "already", "popup"); closePopup(box, "joined"); return; }
      closePopup(box, String(Date.now() + 7 * 864e5));
    });
    var first = box.querySelector(".aldch-wa");
    if (first) first.focus({ preventScroll: true });
  }
  function schedulePopup() {
    if (hiddenNow()) return;
    if (!ss("aldovra-visit-counted")) { ss("aldovra-visit-counted", "1"); ls(VISITS, String(Number(ls(VISITS) || 0) + 1)); }
    var visits = Number(ls(VISITS) || 1);
    // Second visit onwards: after a few seconds. First visit: let the student look around for 25 s first.
    setTimeout(showPopup, visits >= 2 ? 4000 : 25000);
  }

  /* ---------------- daily motivation line (2 Dec 2026) ----------------
     One honest line a day (rotates by IST date) above the next-step card, for students who are not verified
     yet. The button runs the next-step card's main action (start test, quick check on a phone, upload resume). */
  var LINES = [
    ["Your resume says it. A verified badge proves it.", "One 20-minute test, first one free."],
    ["Recruiters skim 100 resumes that all say “Python, SQL, Excel”.", "A proof link is what makes yours different."],
    ["5 minutes on your phone tells you how ready you are.", "Try today’s quick skill check."],
    ["{jobs} live fresher jobs right now.", "Verified students will be the first ones recruiters who join Aldovra see from Q2 2027."],
    ["No phone video. No YouTube upload.", "Just your laptop (camera, mic, screen) and 20 minutes."],
    ["Missed 75%? You get new questions next time.", "Every attempt shows you exactly what to practise."],
    ["First test free. After that, one masala dosa (₹49).", "We never charge for a job."],
    ["Q1 2027 is the verification window.", "The verified pool goes to recruiters who join Aldovra from April."],
    ["Small step today: one skill.", "Pass it, add the certificate to LinkedIn, done."],
    ["The best time to verify was yesterday.", "The second best is tonight after dinner."],
    ["Your college does not decide your skills. Your score does.", "Prove one skill this week."],
    ["Add “Aldovra Verified: SQL (82%)” to your resume.", "That line opens conversations."],
    ["Nervous about the test? Start with the 5-minute quick check.", "It is practice, nothing is saved against you."],
    ["Two verified skills and we prepare a resume for you, free.", "Start with the first one today."]
  ];
  function istDay() { return Math.floor((Date.now() + 5.5 * 36e5) / 864e5); }
  var jobsLive = null;
  function dailyLine(isVerified) {
    if (isVerified || document.getElementById("aldDaily")) return;
    var hideKey = "aldovra-daily-hidden";
    if (ls(hideKey) === String(istDay())) return;
    var anchor = document.querySelector(".aldm");
    if (!anchor || !anchor.parentNode) return;
    var line = LINES[istDay() % LINES.length];
    var el = document.createElement("div");
    el.id = "aldDaily";
    el.className = "alddl";
    el.setAttribute("role", "note");
    var fill = function (t) { return t.replace("{jobs}", jobsLive ? jobsLive.toLocaleString("en-IN") : "800+"); };
    el.innerHTML = '<span class="alddl-k">Today</span><p><b>' + fill(line[0]) + "</b> " + fill(line[1]) + "</p>" +
      '<button type="button" class="alddl-go" data-dl="go">Do it now</button><button type="button" class="alddl-x" data-dl="x" aria-label="Hide for today">×</button>';
    anchor.parentNode.insertBefore(el, anchor);
    el.addEventListener("click", function (e) {
      var t = e.target.closest("[data-dl]"); if (!t) return;
      if (t.getAttribute("data-dl") === "x") { ls(hideKey, String(istDay())); el.remove(); return; }
      var main = document.querySelector(".aldm .aldm-btn.primary, .aldm [data-aldm]");
      if (main) main.click(); else goSection("assessments");
    });
    if (jobsLive == null && /\{jobs\}/.test(line.join(" "))) {
      db.rpc("jobs_trust_stats").then(function (r) {
        var d = r && r.data; d = Array.isArray(d) ? d[0] : d;
        if (d && d.live_jobs) { jobsLive = Number(d.live_jobs); var b = el.querySelector("p"); if (b) b.innerHTML = "<b>" + fill(line[0]) + "</b> " + fill(line[1]); }
      }, function () {});
    }
  }

  /* ---------------- where did you hear about us (2 Dec 2026) ---------------- */
  var SOURCES = ["Instagram", "WhatsApp", "Telegram", "Google search", "LinkedIn", "YouTube", "Friend or college", "Other"];
  function deviceKind() {
    var coarse = window.matchMedia && matchMedia("(pointer: coarse)").matches;
    return coarse ? (Math.min(screen.width, screen.height) < 600 ? "phone" : "tablet") : "desktop";
  }
  async function sourceFlow() {
    if (!userId || ls("aldovra-source-done") === userId) return;
    var r = await db.from("signup_sources").select("answer").eq("user_id", userId).maybeSingle();
    if (r.error) return;
    if (!r.data) {
      var ft = {};
      try { ft = JSON.parse(ls("aldovra-first-touch") || "{}") || {}; } catch (e) {}
      var row = { user_id: userId, referrer: ft.referrer || null, utm_source: ft.utm_source || null, utm_medium: ft.utm_medium || null,
        utm_campaign: ft.utm_campaign || null, landing: ft.landing || null, device: deviceKind() };
      var ins = await db.from("signup_sources").insert(row);
      if (ins.error) return;
    } else if (r.data.answer) { ls("aldovra-source-done", userId); return; }
    if (ls("aldovra-source-skip") === userId) return;
    setTimeout(askSource, 2500);
  }
  function askSource() {
    if (document.getElementById("aldSrc")) return;
    var anchor = document.getElementById("aldRoad") || document.querySelector(".aldm");
    if (!anchor || !anchor.parentNode) return;
    var el = document.createElement("section");
    el.id = "aldSrc"; el.className = "aldsrc";
    el.setAttribute("aria-labelledby", "aldSrcT");
    el.innerHTML = '<div><b id="aldSrcT">Quick question: how did you find Aldovra?</b><span>One tap. It helps us reach more freshers like you.</span></div>' +
      '<div class="aldsrc-chips">' + SOURCES.map(function (x) { return '<button type="button" data-src="' + x + '">' + x + "</button>"; }).join("") + "</div>" +
      '<button type="button" class="aldsrc-skip" data-src="">Skip</button>';
    anchor.parentNode.insertBefore(el, anchor.nextSibling);
    el.addEventListener("click", function (e) {
      var t = e.target.closest("[data-src]"); if (!t) return;
      var v = t.getAttribute("data-src");
      if (!v) { ls("aldovra-source-skip", userId); el.remove(); return; }
      db.from("signup_sources").update({ answer: v, answered_at: new Date().toISOString() }).eq("user_id", userId).then(function () {}, function () {});
      ls("aldovra-source-done", userId);
      el.innerHTML = '<div><b>Thank you!</b><span>Tell one friend who is job hunting about the free first test.</span></div>';
      setTimeout(function () { el.remove(); }, 2600);
    });
  }

  /* ---------------- daily job email opt-in (2 Dec 2026) ----------------
     Sits under the WhatsApp/Telegram strip in Jobs. Emails are sent by send-job-alerts (Brevo) each morning. */
  function jobEmailCard(tries) {
    tries = tries || 0;
    var host = document.getElementById("aldvWaBox");
    if (!host) { if (tries < 20) setTimeout(function () { jobEmailCard(tries + 1); }, 1500); return; }
    if (document.getElementById("aldJobMail")) return;
    db.from("job_alert_prefs").select("enabled").eq("user_id", userId).maybeSingle().then(function (r) {
      if (r.error || document.getElementById("aldJobMail")) return;
      var on = !!(r.data && r.data.enabled);
      var el = document.createElement("div");
      el.id = "aldJobMail"; el.className = "aldjm";
      var paint = function () {
        el.innerHTML = '<div><b>' + (on ? "Daily job email is on" : "Get your 5 best-matching jobs by email") + "</b><span>" +
          (on ? "Every morning around 8 AM, matched to your resume. One tap to stop." : "Every morning around 8 AM, matched to your resume skills. Free, stop any time.") +
          '</span></div><button type="button" class="aldjm-btn' + (on ? " off" : "") + '" aria-pressed="' + on + '">' + (on ? "Turn off" : "Turn on") + "</button>";
      };
      paint();
      host.appendChild(el);
      el.addEventListener("click", function (e) {
        var b = e.target.closest(".aldjm-btn"); if (!b) return;
        b.disabled = true;
        db.rpc("set_job_alerts", { p_enabled: !on }).then(function (x) {
          if (x.error) { b.disabled = false; if (window.AldToast) window.AldToast("Could not save. Please try again."); return; }
          on = !on; paint();
          if (window.AldToast) window.AldToast(on ? "Done. Your first job email arrives tomorrow morning." : "Job emails turned off.");
        }, function () { b.disabled = false; });
      });
    });
  }

  /* ---------------- roadmap card ---------------- */
  function goSection(s) {
    var nav = document.querySelector('.sidebar .nav-item[data-section="' + s + '"]');
    if (nav) nav.click();
  }
  function roadmap() {
    if (document.getElementById("aldRoad")) return;
    var anchor = document.getElementById("aldResumeCard") || document.querySelector(".aldm") || document.querySelector(".overview-hero");
    if (!anchor || !anchor.parentNode) return;
    var el = document.createElement("section");
    el.id = "aldRoad";
    el.className = "aldrd";
    el.setAttribute("aria-labelledby", "aldRoadTitle");
    el.innerHTML =
      '<div class="aldrd-head"><div class="aldrd-kicker">The Aldovra plan</div>' +
        '<h3 id="aldRoadTitle">A bridge between <em>verified freshers</em> and recruiters</h3></div>' +
      '<ol class="aldrd-phases">' +
        '<li class="now"><span class="aldrd-tag">Now to Q1 2027 · verification window</span><b>Prove your skills</b>' +
          "<p>We are building a pool of 500 to 1,000 verified freshers while we bring startups and companies onto Aldovra. Meanwhile, apply free to fresher jobs from company career sites, checked every day.</p></li>" +
        '<li><span class="aldrd-tag">Q2 2027 · from April</span><b>Verified profiles go to recruiters</b>' +
          "<p>Recruiters who join Aldovra search the verified pool by role and city. Verified students are the ones they see; then you prove yourself in their interviews.</p></li>" +
      "</ol>" +
      '<p class="aldrd-honest">Honest promise: we never sell jobs or promise interviews. Your first test is free; after that each test is ₹49 (about one masala dosa) and pays only for the proctored test and its review.</p>' +
      '<div class="aldrd-act"><button type="button" class="aldrd-main" data-rd="test">Start my verification</button>' +
        '<a href="' + WA + '" target="_blank" rel="noopener" data-rd="whatsapp">' + icon("whatsapp") + "Daily updates on WhatsApp</a>" +
        '<a href="' + TG + '" target="_blank" rel="noopener" data-rd="telegram">' + icon("telegram") + "Telegram</a></div>";
    anchor.parentNode.insertBefore(el, anchor.nextSibling);
    el.addEventListener("click", function (e) {
      var t = e.target.closest("[data-rd]");
      if (!t) return;
      var k = t.getAttribute("data-rd");
      if (k === "test") { goSection("assessments"); return; }
      log(k, "join", "card");
      if (ls(KEY) !== "joined") ls(KEY, "joined");
    });
  }

  document.addEventListener("aldovra:profile-loaded", function (e) {
    userId = e && e.detail && e.detail.user ? e.detail.user.id : null;
    setTimeout(roadmap, 1200);
    setTimeout(roadmap, 4000);   // the mission / resume cards may arrive later; insert once they exist
    schedulePopup();
    setTimeout(sourceFlow, 3000);
    if (userId) jobEmailCard();
    // daily line waits for the next-step card; skip it for students who already hold a certificate
    setTimeout(function () {
      if (!userId) return;
      db.from("skill_certificates").select("id", { count: "exact", head: true }).eq("user_id", userId).is("revoked_at", null)
        .then(function (r) { dailyLine(!r.error && (r.count || 0) > 0); }, function () { dailyLine(false); });
    }, 2500);
  });
  // Jobs-section WhatsApp/Telegram strip (dash-jobs-value.js) also counts.
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("#aldvWaBox a, .aldv-tg");
    if (!a || !userId) return;
    log(/t\.me/.test(a.href) ? "telegram" : /instagram\.com/.test(a.href) ? "instagram" : "whatsapp", "join", "jobs");
  });
})();

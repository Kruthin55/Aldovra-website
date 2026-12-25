/* Aldovra Admin v2: own sign-in (separate session from student/recruiter tabs), tabs,
   Overview KPIs, Certificates, Payments, System health. Uses the page's global `db` client. */
(function () {
  "use strict";
  var $ = function (s, c) { return (c || document).querySelector(s); };
  var esc = function (v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };
  var num = function (v) { return Number(v || 0).toLocaleString("en-IN"); };
  var inr = function (v) { return "₹" + Number(v || 0).toLocaleString("en-IN"); };
  var pct = function (v) { var n = Number(v); return isFinite(n) ? (Math.round(n * 10) / 10 + "").replace(/\.0$/, "") + "%" : "—"; };
  var bytes = function (b) {
    b = Number(b || 0);
    if (b < 1024) return b + " B";
    if (b < 1048576) return (b / 1024).toFixed(1) + " KB";
    if (b < 1073741824) return (b / 1048576).toFixed(1) + " MB";
    return (b / 1073741824).toFixed(2) + " GB";
  };
  var when = function (v) {
    if (!v) return "—";
    var d = new Date(v);
    return isNaN(d) ? "—" : d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  };
  var ago = function (v) {
    if (!v) return "never";
    var m = Math.round((Date.now() - new Date(v).getTime()) / 60000);
    if (m < 1) return "just now";
    if (m < 60) return m + " min ago";
    if (m < 1440) return Math.round(m / 60) + " h ago";
    return Math.round(m / 1440) + " d ago";
  };
  function rpc(name, args) {
    return db.rpc(name, args || {}).then(function (r) {
      if (r.error) throw r.error;
      return r.data;
    });
  }
  function errBox(e) {
    return '<div class="adm-error">Couldn\'t load this. ' + esc((e && e.message) || "Please refresh.") + "</div>";
  }

  /* ---------------------------------------------------------------- sign-in gate */
  function showGate(message) {
    document.body.classList.add("adm-locked");
    var g = $("#admGate");
    if (!g) {
      g = document.createElement("div");
      g.id = "admGate";
      g.innerHTML =
        '<form class="adm-gate-card" novalidate>' +
          '<div class="adm-gate-brand"><img src="/assets/aldovra-logo-128.webp" alt=""><div><b>Aldovra</b><span>Admin console</span></div></div>' +
          "<h1>Admin sign in</h1>" +
          "<p>This sign-in is separate from student and recruiter accounts, so you can stay logged in as a student in another tab.</p>" +
          '<label>Email<input type="email" id="admEmail" autocomplete="username" required></label>' +
          '<label>Password<input type="password" id="admPass" autocomplete="current-password" required></label>' +
          '<div class="adm-gate-msg" id="admGateMsg" role="alert"></div>' +
          '<button type="submit" id="admGateBtn">Sign in</button>' +
          '<a href="/" class="adm-gate-back">← Back to aldovra.com</a>' +
        "</form>";
      document.body.appendChild(g);
      g.querySelector("form").addEventListener("submit", function (e) {
        e.preventDefault();
        var email = $("#admEmail").value.trim(), pass = $("#admPass").value;
        var btn = $("#admGateBtn"), msg = $("#admGateMsg");
        if (!email || !pass) { msg.textContent = "Enter your admin email and password."; return; }
        btn.disabled = true; btn.textContent = "Signing in…"; msg.textContent = "";
        db.auth.signInWithPassword({ email: email, password: pass }).then(function (r) {
          if (r.error) throw r.error;
          return db.from("admin_users").select("user_id").eq("user_id", r.data.user.id).maybeSingle();
        }).then(function (r) {
          if (r.error) throw r.error;
          if (!r.data) {
            return db.auth.signOut({ scope: "local" }).then(function () {
              throw new Error("This account doesn't have admin access.");
            });
          }
          location.reload();
        }).catch(function (err) {
          var t = String((err && err.message) || "");
          msg.textContent = /invalid login/i.test(t) ? "Wrong email or password." : t || "Couldn't sign in. Try again.";
          btn.disabled = false; btn.textContent = "Sign in";
        });
      });
    }
    var m = $("#admGateMsg");
    if (m && message) m.textContent = message;
    setTimeout(function () { var i = $("#admEmail"); if (i) i.focus(); }, 50);
  }

  /* ---------------------------------------------------------------- tabs */
  var TABS = [
    { id: "overview", label: "Overview" },
    { id: "students", label: "Students", sections: ["studentDirectory"] },
    { id: "reviews", label: "Exam reviews", sections: ["environmentVideoReviewQueue"] },
    { id: "followups", label: "Follow-ups" },
    { id: "verified", label: "Verified students" },
    { id: "certificates", label: "Certificates" },
    { id: "recruiters", label: "Recruiters" },
    { id: "jobposts", label: "Job posts" },
    { id: "support", label: "Support" },
    { id: "channels", label: "Channels" },
    { id: "payments", label: "Payments" },
    { id: "health", label: "System health" },
    { id: "jobs", label: "Jobs", sections: ["jobSourcesAdmin", "jobApplicationIssuesAdmin"] }
  ];
  var loaded = {};
  var main = $("main.container");

  function panel(id) {
    var p = $("#admPanel-" + id);
    if (!p) {
      p = document.createElement("section");
      p.id = "admPanel-" + id;
      p.className = "adm-panel";
      p.setAttribute("data-adm-tab", id);
      main.appendChild(p);
    }
    return p;
  }

  function buildTabs() {
    var legacy = $("#legacyAssessmentStats"); if (legacy) legacy.hidden = true;
    var title = main && main.querySelector(":scope > .page-title"); if (title) title.hidden = true;
    var nav = document.createElement("nav");
    nav.className = "adm-tabs";
    nav.setAttribute("aria-label", "Admin sections");
    nav.innerHTML = '<div class="adm-tabs-in">' + TABS.map(function (t) {
      return '<button type="button" data-tab="' + t.id + '">' + t.label + (t.id === "reviews" ? ' <span class="adm-badge" id="admReviewBadge" hidden></span>' : t.id === "recruiters" ? ' <span class="adm-badge" id="admRecBadge" hidden></span>' : t.id === "jobposts" ? ' <span class="adm-badge" id="admPostBadge" hidden></span>' : t.id === "support" ? ' <span class="adm-badge" id="admSupBadge" hidden></span>' : "") + "</button>";
    }).join("") + "</div>";
    document.querySelector(".topbar").insertAdjacentElement("afterend", nav);
    TABS.forEach(function (t) {
      (t.sections || []).forEach(function (sid) { var s = document.getElementById(sid); if (s) s.setAttribute("data-adm-tab", t.id); });
      if (!t.sections) panel(t.id);
    });
    nav.addEventListener("click", function (e) {
      var b = e.target.closest("button[data-tab]");
      if (b) show(b.getAttribute("data-tab"));
    });
    addEventListener("hashchange", function () { show(current(), true); });
  }
  function current() {
    var h = (location.hash || "").replace("#", "");
    return TABS.some(function (t) { return t.id === h; }) ? h : "overview";
  }
  function show(id, fromHash) {
    document.querySelectorAll("[data-adm-tab]").forEach(function (el) {
      el.classList.toggle("adm-hidden", el.getAttribute("data-adm-tab") !== id);
    });
    document.querySelectorAll(".adm-tabs button").forEach(function (b) {
      var on = b.getAttribute("data-tab") === id;
      b.classList.toggle("on", on);
      b.setAttribute("aria-current", on ? "page" : "false");
    });
    if (!fromHash && location.hash !== "#" + id) history.replaceState(null, "", "#" + id);
    if (!loaded[id] && LOADERS[id]) { loaded[id] = true; LOADERS[id](); }
    scrollTo({ top: 0 });
  }

  /* ---------------------------------------------------------------- overview */
  function kpi(label, value, sub, opts) {
    opts = opts || {};
    return '<div class="adm-kpi' + (opts.alert ? " alert" : "") + '"' + (opts.go ? ' data-go="' + opts.go + '" role="button" tabindex="0"' : "") + ">" +
      "<small>" + esc(label) + "</small><b>" + value + "</b>" + (sub ? "<span>" + sub + "</span>" : "") + "</div>";
  }
  function loadOverview() {
    var p = panel("overview");
    p.innerHTML = '<div class="adm-head"><div><div class="adm-kicker">Admin console</div><h2>Overview</h2></div>' +
      '<button class="adm-btn" type="button" id="admOvRefresh">Refresh</button></div><div id="admOvBody"><div class="adm-loading">Loading…</div></div>';
    $("#admOvRefresh").onclick = loadOverview;
    Promise.all([rpc("admin_overview"), rpc("admin_system_health").catch(function () { return null; }), rpc("admin_pending_recruiters").catch(function () { return 0; })]).then(function (res) {
      var o = res[0], h = res[1], recPending = Number(res[2] || 0);
      var rb = $("#admRecBadge");
      if (rb) { rb.hidden = !recPending; rb.textContent = recPending; }
      var badge = $("#admReviewBadge");
      if (badge) { badge.hidden = !o.pending_video_reviews; badge.textContent = o.pending_video_reviews; }
      var issues = h ? healthIssues(h) : [];
      var days = o.daily || [];
      var max = Math.max(1, Math.max.apply(null, days.map(function (d) { return Math.max(d.exams, d.signups, d.certificates); })));
      var chart = '<div class="adm-chart" role="img" aria-label="Last 14 days: exams, signups and certificates">' + days.map(function (d) {
        var lbl = new Date(d.day + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" });
        return '<div class="adm-col" title="' + esc(lbl) + ": " + d.exams + " exams, " + d.signups + " signups, " + d.certificates + ' certificates">' +
          '<div class="adm-bars"><i class="e" style="height:' + (d.exams / max * 100) + '%"></i><i class="s" style="height:' + (d.signups / max * 100) + '%"></i><i class="c" style="height:' + (d.certificates / max * 100) + '%"></i></div>' +
          "<span>" + esc(lbl.split(" ")[0]) + "</span></div>";
      }).join("") + "</div>";
      $("#admOvBody").innerHTML =
        (issues.length
          ? '<div class="adm-banner bad" data-go="health" role="button" tabindex="0"><b>' + issues.length + " system issue" + (issues.length > 1 ? "s" : "") + "</b> " + esc(issues[0]) + (issues.length > 1 ? " · and more" : "") + " → open System health</div>"
          : (h ? '<div class="adm-banner ok"><b>All systems healthy.</b> Jobs, crons, AI and storage look good.</div>' : "")) +
        '<div class="adm-kpis">' +
          kpi("Students", num(o.students_total), "+" + num(o.students_7d) + " this week", { go: "students" }) +
          kpi("Exams today", num(o.exams_today), num(o.exams_7d) + " in 7 days") +
          kpi("Pass rate (30d)", pct(o.pass_rate_30d), "scores 75% or more") +
          kpi("Exam reviews waiting", num(o.pending_video_reviews), o.pending_video_reviews ? "Review now →" : "Queue is clear", { go: "reviews", alert: o.pending_video_reviews > 0 }) +
          kpi("Active certificates", num(o.certificates_active), "+" + num(o.certificates_30d) + " in 30 days", { go: "certificates" }) +
          kpi("Recruiter requests", num(recPending), recPending ? "Approve or reject →" : "No requests waiting", { go: "recruiters", alert: recPending > 0 }) +
          kpi("Public profiles", num(o.public_profiles), "students sharing their link") +
          kpi("Revenue", inr(o.revenue_total), inr(o.revenue_30d) + " in 30 days · " + (o.payments_live ? '<em class="on">payments ON</em>' : '<em>payments OFF</em>'), { go: "payments" }) +
          kpi("Jobs visible", num(o.jobs_visible), "live fresher jobs for students", { go: "jobs" }) +
        "</div>" +
        '<div class="adm-card"><div class="adm-card-head"><h3>Last 14 days</h3><div class="adm-legend"><span class="e">Exams</span><span class="s">Signups</span><span class="c">Certificates</span></div></div>' + chart + "</div>";
      p.querySelectorAll("[data-go]").forEach(function (el) {
        var go = function () { show(el.getAttribute("data-go")); };
        el.addEventListener("click", go);
        el.addEventListener("keydown", function (e) { if (e.key === "Enter") go(); });
      });
    }).catch(function (e) { $("#admOvBody").innerHTML = errBox(e); });
  }



  /* ---------------------------------------------------------------- follow-ups (10 Dec 2026)
     Founder: registered students stop half way (no resume, or tests ready but never started).
     One list by stage + a personal email per student with honest numbers from other students. */
  var fuData = null;
  var FU_STAGES = [
    { id: "resume_no_test", label: "Tests ready, not started" },
    { id: "no_resume", label: "No resume yet" },
    { id: "retry", label: "Tried, below 75%" },
    { id: "review", label: "Passed, in review" },
    { id: "verified1", label: "1 skill verified" },
    { id: "verified2", label: "2+ skills verified" }
  ];
  function fuStage(r) {
    if (r.certificates >= 2) return "verified2";
    if (r.certificates === 1) return "verified1";
    if (r.best_score >= 75) return "review";
    if (r.tests_taken > 0) return "retry";
    if (r.resume_status) return "resume_no_test";
    return "no_resume";
  }
  function fuMail(r, proof) {
    var name = (r.full_name || "").trim() || "there";
    var p = proof || {};
    var social = (p.tests_taken ? p.tests_taken + " skill tests have been taken on Aldovra" : "Freshers are taking skill tests on Aldovra") +
      (p.verified_students ? ", and " + p.verified_students + " freshers already hold verified certificates" : "") + ". " +
      (p.live_jobs ? "Right now there are " + p.live_jobs + " live fresher jobs on Aldovra, updated every day." : "");
    var dash = "https://aldovra.com/dashboard.html";
    var sign = "\n\nIf anything is not working, just reply to this email.\n\nAll the best,\nTeam Aldovra\nsupport@aldovra.com";
    var st = fuStage(r);
    if (st === "no_resume") return { subject: "Your Aldovra skill tests are one step away",
      body: "Hi " + name + ",\n\nThanks for joining Aldovra! You are one step away from your first skill test: upload your resume (PDF) in your dashboard. It takes 2 minutes, and we read it and get a test ready for every skill you have.\n\n" + social +
        "\n\nYour first test is free. Score 75%+ and you get a certificate anyone can check. Verify 2 skills and our team makes you a free professional resume.\n\nUpload your resume: " + dash + sign };
    if (st === "resume_no_test") return { subject: "Your " + (r.tests_found || "") + " skill tests are ready on Aldovra",
      body: "Hi " + name + ",\n\nWe read your resume and your skill tests are ready" + (r.tests_found ? " (" + r.tests_found + " skills found)" : "") + ". Your first test is free.\n\n" + social +
        "\n\nThe test takes about 20 minutes and now works on your phone too (front camera and mic recorded; on a laptop the screen is recorded as well). Not ready yet? Try the free 5-minute quick check first.\n\nWhat you get:\n- Score 75%+ → a certificate with a link anyone can check\n- 2 verified skills → a free professional resume made by our team\n- 3+ verified skills → a short interview with our team, then you become an Aldovra qualified fresher\n\nStart your free test: " + dash + sign };
    if (st === "retry") return { subject: "You were close on Aldovra. Try again?",
      body: "Hi " + name + ",\n\nYou scored " + Math.round(r.best_score) + "% in your Aldovra skill test. You need 75% for a certificate, so you are " + Math.max(1, Math.ceil(75 - r.best_score)) + "% away.\n\n" + social +
        "\n\nYour result page shows your weakest topics and how many more right answers you need. You will get fresh questions in the next attempt, never the same ones. You can also try another skill from your resume.\n\nYour dashboard: " + dash + sign };
    if (st === "review") return { subject: "Your Aldovra test is being reviewed",
      body: "Hi " + name + ",\n\nGreat job, you scored " + Math.round(r.best_score) + "%! Our team is reviewing your exam recording and you will get your certificate as soon as it is approved.\n\nMeanwhile, take your next skill test: 2 verified skills get you a free professional resume from our team.\n\nYour dashboard: " + dash + sign };
    if (st === "verified1") return { subject: "One more skill and we build your resume",
      body: "Hi " + name + ",\n\nYou have 1 verified skill on Aldovra. Verify one more and our team will prepare a free professional resume with both verified skills and their proof links.\n\n" + social + "\n\nYour dashboard: " + dash + sign };
    return { subject: "Your next step on Aldovra",
      body: "Hi " + name + ",\n\nYou have " + r.certificates + " verified skills on Aldovra. Verify one more to unlock a short interview with our team (10 to 15 minutes, about your tests). Qualify and you become an Aldovra qualified fresher.\n\nYour dashboard: " + dash + sign };
  }
  function loadFollowups() {
    var p = panel("followups");
    if (!p.dataset.ready) {
      p.dataset.ready = "1";
      p.innerHTML = '<div class="adm-head"><div><div class="adm-kicker">Bring students back</div><h2>Follow-ups</h2>' +
        "<p>Every registered student by stage. Email opens a personal message for their stage from your mail app, with real numbers from other students. Mark sent so you do not mail the same person twice in a week.</p></div>" +
        '<div><button class="adm-btn" type="button" id="admFuReload">Refresh</button></div></div>' +
        '<div class="adm-filters" id="admFuStages"></div>' +
        '<div class="adm-filters"><input type="search" id="admFuQ" placeholder="Search name, email, college…" aria-label="Search students">' +
        '<select id="admFuShow" aria-label="Nudge status"><option value="due">Not mailed in 7 days</option><option value="all">All</option></select></div>' +
        '<div id="admFuBody"></div>';
      $("#admFuReload").addEventListener("click", function () { fuData = null; loadFollowups(); });
      $("#admFuQ").addEventListener("input", renderFollowups);
      $("#admFuShow").addEventListener("change", renderFollowups);
      p.dataset.stage = "resume_no_test";
    }
    $("#admFuBody").innerHTML = '<div class="adm-loading">Loading…</div>';
    rpc("admin_student_followups").then(function (d) { fuData = d || { students: [] }; renderFollowups(); })
      .catch(function (e) { $("#admFuBody").innerHTML = errBox(e); });
  }
  function renderFollowups() {
    if (!fuData) return;
    var p = panel("followups"), stage = p.dataset.stage;
    var all = fuData.students || [], counts = {};
    all.forEach(function (r) { var s = fuStage(r); counts[s] = (counts[s] || 0) + 1; });
    $("#admFuStages").innerHTML = FU_STAGES.map(function (s) {
      return '<button type="button" class="adm-btn sm' + (s.id === stage ? " ok" : "") + '" data-fu-stage="' + s.id + '">' + s.label + " (" + (counts[s.id] || 0) + ")</button>";
    }).join(" ");
    $("#admFuStages").querySelectorAll("[data-fu-stage]").forEach(function (b) {
      b.onclick = function () { p.dataset.stage = b.getAttribute("data-fu-stage"); renderFollowups(); };
    });
    var q = ($("#admFuQ").value || "").toLowerCase(), due = $("#admFuShow").value === "due";
    var weekAgo = Date.now() - 7 * 864e5;
    var rows = all.filter(function (r) {
      if (fuStage(r) !== stage) return false;
      if (due && r.last_nudged_at && new Date(r.last_nudged_at).getTime() > weekAgo) return false;
      return !q || [r.full_name, r.email, r.college, r.city].join(" ").toLowerCase().indexOf(q) >= 0;
    });
    var body = $("#admFuBody");
    if (!rows.length) { body.innerHTML = '<div class="adm-empty">No one here right now.</div>'; return; }
    var bcc = rows.map(function (r) { return r.email; }).filter(Boolean);
    var group = fuMail({ full_name: "", tests_found: 0, best_score: 60, certificates: stage === "verified2" ? 2 : stage === "verified1" ? 1 : 0, tests_taken: stage === "retry" || stage === "review" ? 1 : 0, resume_status: stage === "no_resume" ? null : "analyzed" }, fuData.proof);
    var groupBody = group.body.replace(/^Hi there,/, "Hi,").replace(/You scored 60% in your Aldovra skill test\. You need 75% for a certificate, so you are 15% away\./, "You took an Aldovra skill test but did not reach 75% yet.").replace(/Great job, you scored 60%!/, "Great job on passing!");
    body.innerHTML =
      '<p class="adm-note">' + rows.length + " students. Personal emails work best. To reach everyone at once: " +
      '<a class="adm-btn sm" href="mailto:?bcc=' + encodeURIComponent(bcc.join(",")) + "&subject=" + encodeURIComponent(group.subject) + "&body=" + encodeURIComponent(groupBody) + '">Email all (BCC)</a> ' +
      '<button type="button" class="adm-btn sm" id="admFuMarkAll">Mark all sent</button> (Gmail allows about 500 a day; BCC keeps their emails private.)</p>' +
      '<div class="adm-table-wrap"><table class="adm-table"><thead><tr><th>Student</th><th>Progress</th><th>Last seen</th><th>Mailed</th><th></th></tr></thead><tbody>' +
      rows.map(function (r, i) {
        var m = fuMail(r, fuData.proof);
        var prog = [r.resume_status ? "Resume ✓" : "No resume", r.tests_found ? r.tests_found + " tests found" : "", r.tests_taken ? r.tests_taken + " taken, best " + Math.round(r.best_score || 0) + "%" : "", r.certificates ? r.certificates + " verified" : "", "Profile " + (r.profile_completion || 0) + "%"].filter(Boolean).join(" · ");
        return "<tr><td><b>" + esc(r.full_name || "—") + "</b><small>" + esc(r.email || "") + (r.college ? "<br>" + esc(r.college) : "") + "<br>Joined " + when(r.created_at) + "</small></td>" +
          "<td>" + esc(prog) + "</td><td>" + (r.last_sign_in_at ? when(r.last_sign_in_at) : "—") + "</td>" +
          "<td>" + (r.last_nudged_at ? '<span class="adm-chip ok">' + when(r.last_nudged_at) + "</span>" : '<span class="adm-chip">Not yet</span>') + "</td>" +
          '<td style="white-space:nowrap"><a class="adm-btn sm" href="mailto:' + encodeURIComponent(r.email || "") + "?subject=" + encodeURIComponent(m.subject) + "&body=" + encodeURIComponent(m.body) + '" data-fu-mail="' + i + '">Email</a> ' +
          '<button type="button" class="adm-btn sm" data-fu-done="' + i + '">Mark sent</button></td></tr>';
      }).join("") + "</tbody></table></div>";
    function mark(list, btn) {
      if (btn) { btn.disabled = true; btn.textContent = "Saving…"; }
      Promise.all(list.map(function (r) { return rpc("admin_mark_nudged", { p_user: r.user_id, p_stage: stage }).then(function () { r.last_nudged_at = new Date().toISOString(); }); }))
        .then(renderFollowups).catch(function (e) { alert("Could not save: " + (e.message || e)); renderFollowups(); });
    }
    body.querySelectorAll("[data-fu-done]").forEach(function (b) { b.onclick = function () { mark([rows[+b.getAttribute("data-fu-done")]], b); }; });
    $("#admFuMarkAll").onclick = function () { if (confirm("Mark all " + rows.length + " as mailed today?")) mark(rows, this); };
  }
  /* ---------------------------------------------------------------- verified students (13 Nov 2026) */
  /* Everyone with at least one valid certificate: contact, profile, verified skills and resume facts,
     so the team can prepare and email the custom resume promised on the homepage. */
  var verifiedRows = [];
  function factsText(f) {
    if (!f) return "";
    var out = [];
    function list(v) {
      if (!v) return "";
      if (typeof v === "string") return v;
      if (Array.isArray(v)) return v.map(function (x) { return typeof x === "string" ? x : Object.values(x || {}).filter(Boolean).join(" · "); }).join("\n  - ");
      return JSON.stringify(v);
    }
    ["summary", "education", "experience", "projects", "certifications", "skills"].forEach(function (k) {
      var t = list(f[k]); if (t) out.push(k.charAt(0).toUpperCase() + k.slice(1) + ":\n  - " + t);
    });
    return out.join("\n");
  }
  function studentText(r) {
    return [
      "Name: " + (r.full_name || ""), "Email: " + (r.email || ""),
      "Education: " + [r.degree, r.college, r.graduation_year].filter(Boolean).join(", "),
      "City: " + (r.city || ""), "Target role: " + (r.career_track || ""),
      "LinkedIn: " + (r.linkedin_url || ""), "GitHub: " + (r.github_url || ""),
      "Aldovra profile: " + (r.profile_slug ? "https://aldovra.com/u/?" + r.profile_slug + (r.is_public ? "" : " (private)") : ""),
      "Verified skills:",
      (r.skills || []).map(function (k) { return "  - " + k.skill + " (" + pct(k.score) + ") https://aldovra.com/cert/?" + k.code; }).join("\n"),
      "", "From their resume:", factsText(r.resume_facts)
    ].join("\n");
  }
  function copyText(text, btn) {
    var done = function () { var t = btn.textContent; btn.textContent = "Copied"; setTimeout(function () { btn.textContent = t; }, 1400); };
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, function () { prompt("Copy:", text); });
    else prompt("Copy:", text);
  }
  // Email for a verified student (founder, 9 Dec 2026: same email for everyone, praising how fast they finished,
  // then the ladder: 2 verified skills -> free resume; more than 2 -> short interview on those exams -> qualified).
  function examTime(sec) {
    if (!sec || sec < 0) return "";
    var m = Math.floor(sec / 60), s = sec % 60;
    return (m ? m + " min " : "") + (s ? s + " sec" : "").trim();
  }
  function studentMail(r) {
    var first = (r.full_name || "").trim() || "there"; // full name: Indian names often start with the surname
    var skills = r.skills || [];
    var n = skills.length;
    var certLines = skills.map(function (k) {
      var t = examTime(k.exam_seconds);
      return "- " + k.skill + ": " + pct(k.score) + (t ? " in " + t + (k.questions ? " (" + k.questions + " questions)" : "") : "") +
        "\n  Credential ID: " + k.code + "\n  Check it: https://aldovra.com/cert/?" + k.code;
    }).join("\n");
    // Praise the newest certificate's time.
    var latest = skills.slice().sort(function (x, y) { return String(y.issued_at).localeCompare(String(x.issued_at)); })[0] || {};
    var lt = examTime(latest.exam_seconds), fast = latest.exam_seconds && latest.questions && latest.exam_seconds / latest.questions < 20;
    var praise = lt
      ? "You answered " + (latest.questions || "all the") + " " + (latest.skill || "") + " questions in just " + lt + " and scored " + pct(latest.score) + ". " +
        (fast ? "That is one of the fastest results we have seen. Great speed and accuracy!" : "Well done, that is a strong, focused performance!")
      : "Well done on a strong performance!";
    var ladder =
      "How Aldovra verification works from here:\n" +
      "1. Prove 2 skills → our team makes you a free personalised resume with your verified skills and proof links." + (n >= 2 ? " (Done ✓)" : "") + "\n" +
      "2. Prove more than 2 skills → a short interview with our team (10–15 minutes, based on the tests you have passed)." + (n >= 3 ? " (You are here)" : "") + "\n" +
      "3. Qualify in the interview → you become an Aldovra qualified fresher: first access to the opportunities we share and a top place in the verified pool that recruiters joining Aldovra search.";
    var next = n >= 3
      ? "You have proved " + n + " skills, so you are ready for the interview. Reply to this email with 2–3 times that suit you this week and we will send a Google Meet link."
      : n === 2
        ? "Your personalised resume is attached. Prove one more skill to unlock the interview."
        : "Next step: prove one more skill from your dashboard and we will make your free resume.";
    var profile = r.profile_slug && r.is_public
      ? "Your public verified profile: https://aldovra.com/u/?" + r.profile_slug
      : "Tip: turn on your public profile in the dashboard (Verified Profile) to get one link that shows all your verified skills.";
    var subject = n >= 3 ? "Aldovra: " + n + " skills verified, you are invited to the interview"
      : n === 2 ? "Your Aldovra verified resume"
      : "Your Aldovra certificate: " + (skills[0] ? skills[0].skill : "skill") + " verified";
    var body =
      "Hi " + first + ",\n\nCongratulations! Our team reviewed your exam recording and your skill" + (n > 1 ? "s are" : " is") + " verified on Aldovra.\n\n" +
      praise + "\n\n" +
      "Your certificate" + (n > 1 ? "s" : "") + ":\n" + certLines + "\n\n" +
      "Anyone (a recruiter, a college, an interviewer) can open these links or scan the QR on the certificate to check they are real. " +
      "Add them to LinkedIn under Licenses & certifications (Issuing organization: Aldovra, with the Credential ID and URL), or use the \"Add to LinkedIn\" button on the certificate page.\n\n" +
      ladder + "\n\n" + next + "\n\n" +
      "The interview simply checks that the results are really yours, so be ready to explain your answers. If it shows a test was not taken honestly, the certificate can be revoked, as our Terms say.\n\n" +
      profile + "\nYour dashboard: https://aldovra.com/dashboard.html\n\n" +
      "All the best,\nTeam Aldovra\nsupport@aldovra.com";
    return { subject: subject, body: body };
  }
  function loadVerified() {
    var p = panel("verified");
    if (!p.dataset.ready) {
      p.dataset.ready = "1";
      p.innerHTML = '<div class="adm-head"><div><div class="adm-kicker">Custom resumes</div><h2>Verified students</h2>' +
        "<p>Everyone with at least one valid certificate. Copy their details, open their uploaded resume, prepare the custom resume, email it, then mark it sent.</p></div>" +
        '<div><button class="adm-btn" type="button" id="admVerCsv">Export CSV</button></div></div>' +
        '<div class="adm-filters"><input type="search" id="admVerQ" placeholder="Search name, email, college or skill…" aria-label="Search verified students">' +
        '<select id="admVerShow" aria-label="Resume status"><option value="all">All</option><option value="todo">Resume not sent</option><option value="sent">Resume sent</option></select></div>' +
        '<div id="admVerBody"></div>';
      $("#admVerQ").addEventListener("input", renderVerified);
      $("#admVerShow").addEventListener("change", renderVerified);
      $("#admVerCsv").addEventListener("click", function () {
        var head = ["Name", "Email", "College", "Degree", "Year", "City", "Target role", "LinkedIn", "Skills", "First verified", "Resume sent"];
        var lines = [head].concat(verifiedRows.map(function (r) {
          return [r.full_name, r.email, r.college, r.degree, r.graduation_year, r.city, r.career_track, r.linkedin_url,
            (r.skills || []).map(function (k) { return k.skill + " " + pct(k.score); }).join("; "),
            r.first_verified_at, r.resume_sent_at || ""];
        })).map(function (row) { return row.map(function (v) { return '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"'; }).join(","); }).join("\n");
        var a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([lines], { type: "text/csv" }));
        a.download = "aldovra-verified-students.csv"; a.click();
      });
    }
    $("#admVerBody").innerHTML = '<div class="adm-loading">Loading…</div>';
    rpc("admin_verified_students").then(function (rows) { verifiedRows = rows || []; renderVerified(); })
      .catch(function (e) { $("#admVerBody").innerHTML = errBox(e); });
  }
  function renderVerified() {
    var body = $("#admVerBody"), q = ($("#admVerQ").value || "").toLowerCase(), show = $("#admVerShow").value;
    var rows = verifiedRows.filter(function (r) {
      if (show === "todo" && r.resume_sent_at) return false;
      if (show === "sent" && !r.resume_sent_at) return false;
      if (!q) return true;
      return [r.full_name, r.email, r.college, r.degree].concat((r.skills || []).map(function (k) { return k.skill; })).join(" ").toLowerCase().indexOf(q) >= 0;
    });
    if (!verifiedRows.length) { body.innerHTML = '<div class="adm-empty">No verified students yet. They appear here as soon as their first certificate is issued.</div>'; return; }
    if (!rows.length) { body.innerHTML = '<div class="adm-empty">No one matches this filter.</div>'; return; }
    body.innerHTML = '<div class="adm-table-wrap"><table class="adm-table"><thead><tr><th>Student</th><th>Education</th><th>Verified skills</th><th>Links</th><th>Resume</th><th></th></tr></thead><tbody>' +
      rows.map(function (r, i) {
        var links = [
          r.linkedin_url ? '<a href="' + esc(r.linkedin_url) + '" target="_blank" rel="noopener">LinkedIn</a>' : "",
          r.github_url ? '<a href="' + esc(r.github_url) + '" target="_blank" rel="noopener">GitHub</a>' : "",
          r.profile_slug ? '<a href="/u/?' + encodeURIComponent(r.profile_slug) + '" target="_blank" rel="noopener">Aldovra profile' + (r.is_public ? "" : " (private)") + "</a>" : "",
          r.resume_path ? '<a href="#" data-ver-resume="' + esc(r.resume_path) + '">Uploaded resume</a>' : ""
        ].filter(Boolean).join("<br>");
        var skills = (r.skills || []).map(function (k) {
          return '<a class="adm-chip ok" href="/cert/?' + encodeURIComponent(k.code) + '" target="_blank" rel="noopener">' + esc(k.skill) + " " + pct(k.score) + "</a>";
        }).join(" ");
        var mailInfo = studentMail(r);
        var mail = "mailto:" + encodeURIComponent(r.email || "") + "?subject=" + encodeURIComponent(mailInfo.subject) + "&body=" + encodeURIComponent(mailInfo.body);
        return "<tr><td><b>" + esc(r.full_name || "—") + "</b><small>" + esc(r.email || "") + "<br>First verified " + when(r.first_verified_at) + "</small></td>" +
          "<td>" + esc([r.degree, r.college].filter(Boolean).join(", ") || "—") + "<small>" + esc([r.graduation_year, r.city, r.career_track].filter(Boolean).join(" · ")) + "</small></td>" +
          "<td>" + skills + "</td><td>" + (links || "—") + "</td>" +
          "<td>" + (r.resume_sent_at ? '<span class="adm-chip ok">Sent ' + when(r.resume_sent_at) + "</span>" : '<span class="adm-chip">Not sent</span>') + "</td>" +
          '<td style="white-space:nowrap"><button class="adm-btn sm" type="button" data-ver-copy="' + i + '">Copy details</button> ' +
          '<a class="adm-btn sm ok" style="display:inline-flex;align-items:center;text-decoration:none" href="/admin-resume.html?user=' + encodeURIComponent(r.user_id) + '" target="_blank" rel="noopener">Make resume</a> ' +
          '<a class="adm-btn sm" href="' + mail + '">' + ((r.skills || []).length >= 3 ? "Email interview invite" : (r.skills || []).length === 2 ? "Email resume" : "Email certificate") + '</a> ' +
          '<button class="adm-btn sm" type="button" data-ver-sent="' + i + '">' + (r.resume_sent_at ? "Undo sent" : "Mark sent") + "</button></td></tr>";
      }).join("") + "</tbody></table></div>";
    body.querySelectorAll("[data-ver-copy]").forEach(function (b) {
      b.addEventListener("click", function () { copyText(studentText(rows[+b.getAttribute("data-ver-copy")]), b); });
    });
    body.querySelectorAll("[data-ver-sent]").forEach(function (b) {
      b.addEventListener("click", function () {
        var r = rows[+b.getAttribute("data-ver-sent")]; b.disabled = true;
        rpc("admin_set_resume_sent", { p_user: r.user_id, p_sent: !r.resume_sent_at, p_note: null })
          .then(function () { r.resume_sent_at = r.resume_sent_at ? null : new Date().toISOString(); renderVerified(); })
          .catch(function (e) { b.disabled = false; alert((e && e.message) || "Could not update."); });
      });
    });
    body.querySelectorAll("[data-ver-resume]").forEach(function (a) {
      a.addEventListener("click", function (e) {
        e.preventDefault();
        db.storage.from("student-resumes").createSignedUrl(a.getAttribute("data-ver-resume"), 300).then(function (res) {
          if (res.error || !res.data) { alert("Could not open the resume: " + ((res.error && res.error.message) || "unknown error")); return; }
          window.open(res.data.signedUrl, "_blank", "noopener");
        });
      });
    });
  }

  /* ---------------------------------------------------------------- certificates */
  function loadCertificates() {
    var p = panel("certificates");
    if (!p.dataset.ready) {
      p.dataset.ready = "1";
      p.innerHTML = '<div class="adm-head"><div><div class="adm-kicker">Verified skills</div><h2>Certificates</h2>' +
        "<p>Issued automatically when you approve a 75%+ exam in Exam reviews. Revoking withdraws that approval.</p></div></div>" +
        '<div class="adm-filters"><input type="search" id="admCertQ" placeholder="Search name, email, skill or ALD- code…" aria-label="Search certificates">' +
        '<select id="admCertStatus" aria-label="Certificate status"><option value="active">Active</option><option value="revoked">Revoked</option><option value="all">All</option></select></div>' +
        '<div id="admCertBody"></div>';
      var t; $("#admCertQ").addEventListener("input", function () { clearTimeout(t); t = setTimeout(loadCertificates, 300); });
      $("#admCertStatus").addEventListener("change", loadCertificates);
    }
    var body = $("#admCertBody");
    body.innerHTML = '<div class="adm-loading">Loading…</div>';
    rpc("admin_list_certificates", { p_search: $("#admCertQ").value || null, p_status: $("#admCertStatus").value, p_limit: 300 }).then(function (rows) {
      if (!rows.length) { body.innerHTML = '<div class="adm-empty">No certificates here yet. They appear as soon as you approve a verified result.</div>'; return; }
      body.innerHTML = '<div class="adm-table-wrap"><table class="adm-table"><thead><tr><th>Credential</th><th>Student</th><th>Skill</th><th>Score</th><th>Issued</th><th>Status</th><th></th></tr></thead><tbody>' +
        rows.map(function (r) {
          return "<tr><td><a class=\"mono\" href=\"/cert/?" + encodeURIComponent(r.code) + '" target="_blank" rel="noopener">' + esc(r.code) + "</a></td>" +
            "<td><b>" + esc(r.holder) + "</b><small>" + esc(r.email || "") + (r.is_public && r.profile_slug ? ' · <a href="/u/?' + encodeURIComponent(r.profile_slug) + '" target="_blank" rel="noopener">public profile</a>' : "") + "</small></td>" +
            "<td>" + esc(r.skill) + "</td><td>" + pct(r.score) + "</td><td>" + when(r.issued_at) + "</td>" +
            "<td>" + (r.revoked_at ? '<span class="adm-chip bad">Revoked</span>' : '<span class="adm-chip ok">Valid</span>') + "</td>" +
            "<td>" + (r.revoked_at ? "" : '<button class="adm-btn sm danger" type="button" data-revoke="' + esc(r.code) + '">Revoke</button>') + "</td></tr>";
        }).join("") + "</tbody></table></div>";
      body.querySelectorAll("[data-revoke]").forEach(function (b) {
        b.addEventListener("click", function () { revokeDialog(b.getAttribute("data-revoke")); });
      });
    }).catch(function (e) { body.innerHTML = errBox(e); });
  }
  function revokeDialog(code) {
    var d = document.createElement("div");
    d.className = "adm-dialog";
    d.innerHTML = '<form class="adm-dialog-card"><h3>Revoke ' + esc(code) + "?</h3>" +
      "<p>The certificate page will show it as revoked, it leaves the student's profile, Arena and the recruiter list, and the student sees your reason.</p>" +
      '<label>Reason (shown to the student)<textarea id="admRevokeWhy" rows="3" maxlength="300" required></textarea></label>' +
      '<div class="adm-dialog-msg" role="alert"></div>' +
      '<div class="adm-dialog-act"><button type="button" class="adm-btn" data-x>Cancel</button><button type="submit" class="adm-btn danger">Revoke certificate</button></div></form>';
    document.body.appendChild(d);
    var close = function () { d.remove(); };
    d.querySelector("[data-x]").onclick = close;
    d.addEventListener("click", function (e) { if (e.target === d) close(); });
    d.querySelector("textarea").focus();
    d.querySelector("form").addEventListener("submit", function (e) {
      e.preventDefault();
      var why = d.querySelector("textarea").value.trim(), msg = d.querySelector(".adm-dialog-msg");
      if (why.length < 5) { msg.textContent = "Please write a short reason."; return; }
      var btn = d.querySelector('button[type="submit"]'); btn.disabled = true; btn.textContent = "Revoking…";
      rpc("admin_revoke_certificate", { p_code: code, p_reason: why }).then(function () { close(); loadCertificates(); loaded.overview = false; })
        .catch(function (err) { msg.textContent = (err && err.message) || "Couldn't revoke."; btn.disabled = false; btn.textContent = "Revoke certificate"; });
    });
  }

  /* ---------------------------------------------------------------- recruiters */
  function loadRecruiters() {
    var p = panel("recruiters");
    if (!p.dataset.ready) {
      p.dataset.ready = "1";
      p.innerHTML = '<div class="adm-head"><div><div class="adm-kicker">HR access</div><h2>Recruiters</h2>' +
        "<p>Companies request access from the HR login page. Only approved recruiters can see students who chose to be visible to recruiters.</p></div>" +
        '<select id="admRecStatus" aria-label="Request status"><option value="pending">Waiting for review</option><option value="approved">Approved</option><option value="rejected">Rejected</option><option value="all">All</option></select></div>' +
        '<div id="admRecBody"></div>';
      $("#admRecStatus").addEventListener("change", loadRecruiters);
    }
    var body = $("#admRecBody");
    body.innerHTML = '<div class="adm-loading">Loading…</div>';
    rpc("admin_list_recruiters", { p_status: $("#admRecStatus").value }).then(function (rows) {
      var badge = $("#admRecBadge");
      if (badge && $("#admRecStatus").value === "pending") { badge.hidden = !rows.length; badge.textContent = rows.length; }
      if (!rows.length) {
        body.innerHTML = '<div class="adm-empty">No requests here. Recruiters can request access at <a href="/hr-login.html#request" target="_blank" rel="noopener">aldovra.com/hr-login.html</a>.</div>';
        return;
      }
      body.innerHTML = '<div class="adm-recs">' + rows.map(function (r) {
        var site = r.company_website && /^https?:\/\//i.test(r.company_website) ? '<a href="' + esc(r.company_website) + '" target="_blank" rel="noopener nofollow">' + esc(r.company_website.replace(/^https?:\/\//, "")) + "</a>" : "";
        var chips = (r.email_confirmed ? '<span class="adm-chip ok">email confirmed</span>' : '<span class="adm-chip warn">email not confirmed</span>') +
          (r.personal_email ? ' <span class="adm-chip warn">personal email</span>' : "");
        var stat = r.status === "approved" ? '<span class="adm-chip ok">approved</span>' : r.status === "rejected" ? '<span class="adm-chip bad">rejected</span>' : '<span class="adm-chip warn">waiting</span>';
        return '<div class="adm-rec"><div class="adm-rec-main">' +
          '<div class="adm-rec-top"><b>' + esc(r.full_name || "—") + "</b>" + stat + "</div>" +
          "<div>" + esc(r.designation || "Recruiter") + " · <b>" + esc(r.company_name || "Company not given") + "</b>" + (site ? " · " + site : "") + "</div>" +
          '<div class="adm-rec-meta"><span class="mono">' + esc(r.email || "") + "</span>" + (r.phone ? " · " + esc(r.phone) : "") + " · requested " + esc(when(r.created_at)) + "</div>" +
          '<div class="adm-rec-chips">' + chips + "</div>" +
          (r.admin_note ? '<div class="adm-rec-note">Note: ' + esc(r.admin_note) + "</div>" : "") +
          '</div><div class="adm-rec-act">' +
          (r.status !== "approved" ? '<button class="adm-btn ok" type="button" data-approve="' + esc(r.user_id) + '">Approve</button>' : "") +
          (r.status !== "rejected" ? '<button class="adm-btn danger" type="button" data-reject="' + esc(r.user_id) + '">' + (r.status === "approved" ? "Remove access" : "Reject") + "</button>" : "") +
          "</div></div>";
      }).join("") + "</div>";
      body.querySelectorAll("[data-approve]").forEach(function (b) {
        b.addEventListener("click", function () {
          b.disabled = true; b.textContent = "Approving…";
          rpc("admin_review_recruiter", { p_user: b.getAttribute("data-approve"), p_approve: true, p_note: null })
            .then(function () { loadRecruiters(); loaded.overview = false; })
            .catch(function (e) { b.disabled = false; b.textContent = "Approve"; alertBox(body, e); });
        });
      });
      body.querySelectorAll("[data-reject]").forEach(function (b) {
        b.addEventListener("click", function () { rejectDialog(b.getAttribute("data-reject")); });
      });
    }).catch(function (e) { body.innerHTML = errBox(e); });
  }
  function alertBox(el, e) { el.insertAdjacentHTML("afterbegin", errBox(e)); }
  function rejectDialog(userId) {
    var d = document.createElement("div");
    d.className = "adm-dialog";
    d.innerHTML = '<form class="adm-dialog-card"><h3>Reject this recruiter?</h3>' +
      "<p>They won't be able to see any student. They'll see your note when they try to sign in.</p>" +
      '<label>Note (optional, shown to them)<textarea rows="3" maxlength="300" placeholder="e.g. Please apply with your company email"></textarea></label>' +
      '<div class="adm-dialog-msg" role="alert"></div>' +
      '<div class="adm-dialog-act"><button type="button" class="adm-btn" data-x>Cancel</button><button type="submit" class="adm-btn danger">Reject</button></div></form>';
    document.body.appendChild(d);
    var close = function () { d.remove(); };
    d.querySelector("[data-x]").onclick = close;
    d.addEventListener("click", function (e) { if (e.target === d) close(); });
    d.querySelector("form").addEventListener("submit", function (e) {
      e.preventDefault();
      var btn = d.querySelector('button[type="submit"]'); btn.disabled = true; btn.textContent = "Rejecting…";
      rpc("admin_review_recruiter", { p_user: userId, p_approve: false, p_note: d.querySelector("textarea").value.trim() || null })
        .then(function () { close(); loadRecruiters(); loaded.overview = false; })
        .catch(function (err) { d.querySelector(".adm-dialog-msg").textContent = (err && err.message) || "Couldn't save."; btn.disabled = false; btn.textContent = "Reject"; });
    });
  }

  /* ---------------------------------------------------------------- payments */
  function loadPayments() {
    var p = panel("payments");
    if (!p.dataset.ready) {
      p.dataset.ready = "1";
      p.innerHTML = '<div class="adm-head"><div><div class="adm-kicker">Razorpay</div><h2>Payments</h2><p>Real student payments only (test payments are hidden). Amounts are in rupees.</p></div>' +
        '<select id="admPayStatus" aria-label="Payment status"><option value="all">All payments</option><option value="paid">Paid</option><option value="open">Left checkout</option><option value="failed">Failed</option></select></div>' +
        '<div id="admPayBody"></div>';
      $("#admPayStatus").addEventListener("change", loadPayments);
    }
    var body = $("#admPayBody");
    body.innerHTML = '<div class="adm-loading">Loading…</div>';
    Promise.all([rpc("admin_list_payments", { p_status: $("#admPayStatus").value, p_limit: 300 }), rpc("admin_overview").catch(function () { return {}; })]).then(function (res) {
      var d = res[0], s = d.summary || {}, live = res[1].payments_live;
      var rows = d.rows || [];
      var chip = function (st) {
        var cls = st === "paid" ? "ok" : st === "failed" ? "bad" : "warn";
        return '<span class="adm-chip ' + cls + '">' + esc(st === "left" ? "left checkout" : st) + "</span>";
      };
      body.innerHTML =
        (live ? "" : '<div class="adm-banner warn"><b>Payments are OFF for students.</b> Everything below is from testing. Turn on with <code>reattempt_payments_live</code> after live keys are tested.</div>') +
        '<div class="adm-kpis">' +
          kpi("Collected", inr(s.paid_amount), num(s.paid_count) + " paid") +
          kpi("Last 30 days", inr(s.paid_30d), "") +
          kpi("Left checkout", num(s.open_count), "opened Razorpay, did not pay", { alert: s.open_count > 0 }) +
          kpi("Failed", num(s.failed_count), "") +
          kpi("Paid, not used yet", num(s.unused_paid), "attempts students still have") +
        "</div>" +
        (rows.length
          ? '<div class="adm-table-wrap"><table class="adm-table"><thead><tr><th>Date</th><th>Student</th><th>For</th><th>Amount</th><th>Status</th><th>Reference</th><th>Follow up</th></tr></thead><tbody>' +
            rows.map(function (r) {
              return "<tr><td>" + when(r.paid_at || r.created_at) + "</td>" +
                "<td><b>" + esc(r.student) + "</b><small>" + esc(r.email || "") + "</small></td>" +
                "<td>" + esc(r.purpose === "new_skill" ? "New skill" : r.purpose === "reattempt" ? "Reattempt" : r.purpose === "bundle" ? "Bundle (" + r.bundle_size + " skills)" : r.purpose || "—") + "<small>" + esc(r.purpose === "bundle" ? "" : r.assessment || "") + "</small></td>" +
                "<td><b>" + inr(r.amount) + "</b></td><td>" + chip(r.state) + (r.failure_reason && r.state === "failed" ? "<small>" + esc(r.failure_reason) + "</small>" : "") + "</td>" +
                '<td><span class="mono">' + esc(r.provider_txn_id || "—") + "</span><small>" + esc(r.provider) + (r.provider_payment_id ? " · " + esc(r.provider_payment_id) : "") + "</small></td>" +
                "<td>" + (r.state === "paid" || !r.email ? "—" : '<button type="button" class="adm-btn sm" data-pay-mail="' + esc(r.id) + '">Ask what went wrong</button>' +
                  (r.last_mailed_at ? "<small>Emailed " + when(r.last_mailed_at) + "</small>" : "")) + "</td></tr>";
            }).join("") + "</tbody></table></div>"
          : '<div class="adm-empty">No real payments for this filter yet.</div>');
      body.querySelectorAll("[data-pay-mail]").forEach(function (b) {
        b.addEventListener("click", function () {
          var row = rows.find(function (x) { return x.id === b.getAttribute("data-pay-mail"); });
          if (row) payMailDialog(row);
        });
      });
    }).catch(function (e) { body.innerHTML = errBox(e); });
  }

  // Student opened Razorpay and did not pay (or the payment failed): ask what went wrong.
  function payMailDialog(r) {
    var what = r.purpose === "bundle" ? r.bundle_size + " skill tests" : r.purpose === "reattempt" ? "another attempt at a skill test" : "a skill test";
    var text = "Hi " + r.student + ",\n\nYou opened the payment page for " + what + " (₹" + r.amount + ") on Aldovra, but the payment was not completed. We want to know if something went wrong on our side.\n\n" +
      "Please reply with a number:\n1. The payment page or UPI did not work\n2. I was not sure what I get for the fee\n3. The price is a problem for me right now\n4. I will do it later\n5. Something else (tell us in a line)\n\n" +
      "Our records show no completed payment. If money did leave your account, reply with the UPI or payment ID and we will check it.\n\nThe fee is only for the test and its review. Jobs on Aldovra are always free.\n\nThank you,\nTeam Aldovra";
    var d = document.createElement("div");
    d.className = "adm-dialog";
    d.innerHTML = '<form class="adm-dialog-card"><h3>Ask what went wrong</h3><p>To ' + esc(r.email) + "</p>" +
      '<label>Subject<input name="s" maxlength="200" style="width:100%;box-sizing:border-box;padding:10px;font:inherit"></label>' +
      '<label>Message<textarea name="m" rows="12" maxlength="6000"></textarea></label>' +
      '<div class="adm-dialog-msg" role="alert"></div>' +
      '<div class="adm-dialog-act"><button type="button" class="adm-btn" data-x>Close</button><button type="submit" class="adm-btn">Send email</button></div></form>';
    document.body.appendChild(d);
    var f = d.querySelector("form"), msg = d.querySelector(".adm-dialog-msg"), btn = d.querySelector('[type="submit"]');
    f.elements.s.value = "Did something go wrong with your Aldovra payment?";
    f.elements.m.value = text;
    d.querySelector("[data-x]").onclick = function () { d.remove(); };
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      var s = f.elements.s.value.trim(), m = f.elements.m.value.trim();
      if (!s || !m) { msg.textContent = "Subject and message are needed."; return; }
      btn.disabled = true; btn.textContent = "Sending…";
      db.functions.invoke("send-review-email", { body: { payment_id: r.id, subject: s, message: m } }).then(function (res) {
        if (res.error) throw res.error;
        var out = res.data || {};
        if (out.sent) { d.remove(); loadPayments(); return; }
        if (!out.skipped) throw new Error(out.error || "Email failed");
        msg.innerHTML = 'Automatic email is not set up yet (BREVO_API_KEY). <a href="mailto:' + encodeURIComponent(out.email) + "?subject=" + encodeURIComponent(s) + "&body=" + encodeURIComponent(m) + '">Open it in your mail app</a>';
        btn.disabled = false; btn.textContent = "Send email";
      }).catch(function (err) { msg.textContent = (err && err.message) || "Email failed"; btn.disabled = false; btn.textContent = "Send email"; });
    });
  }

  /* ---------------------------------------------------------------- system health */
  function healthIssues(h) {
    var out = [], j = h.jobs || {}, st = h.storage || {}, ai = h.ai || {};
    var syncMin = j.last_source_sync_at ? (Date.now() - Date.parse(j.last_source_sync_at)) / 60000 : Infinity;
    if (syncMin > 30) out.push("Job sync hasn't run for " + (isFinite(syncMin) ? Math.round(syncMin) + " min" : "a long time"));
    if (Number(j.student_visible_jobs) < 100) out.push("Only " + j.student_visible_jobs + " jobs visible to students");
    if (Number(j.new_jobs_24h) < 10) out.push("Only " + j.new_jobs_24h + " new jobs in 24 h");
    if (Number(j.sources_erroring) > Math.max(10, Number(j.sources_enabled) * 0.25)) out.push(j.sources_erroring + " job sources failing");
    (h.cron || []).forEach(function (c) {
      if (c.active && (c.last_status === "failed" || Number(c.failures_24h) > 3)) out.push("Cron " + c.name + " is failing");
    });
    if (st.storage_limit_bytes && st.storage_bytes / st.storage_limit_bytes > 0.8) out.push("File storage above 80%");
    if (st.db_limit_bytes && st.db_bytes / st.db_limit_bytes > 0.8) out.push("Database above 80%");
    if (Number(ai.resumes_stuck_analyzing) > 0) out.push(ai.resumes_stuck_analyzing + " resume(s) stuck analyzing");
    if (h.question_bank && h.question_bank.refill_paused_until && Date.parse(h.question_bank.refill_paused_until) > Date.now()) out.push("Question bank refill paused (Gemini rate limit)");
    return out;
  }
  function meter(label, used, limit) {
    var p = limit ? Math.min(100, used / limit * 100) : 0;
    return '<div class="adm-meter"><div class="adm-meter-top"><span>' + esc(label) + "</span><b>" + bytes(used) + " / " + bytes(limit) + "</b></div>" +
      '<div class="adm-meter-bar"><i style="width:' + p.toFixed(1) + '%" class="' + (p > 80 ? "bad" : p > 60 ? "warn" : "") + '"></i></div></div>';
  }
  function loadHealth() {
    var p = panel("health");
    p.innerHTML = '<div class="adm-head"><div><div class="adm-kicker">Under the hood</div><h2>System health</h2></div>' +
      '<button class="adm-btn" type="button" id="admHRefresh">Refresh</button></div><div id="admHBody"><div class="adm-loading">Checking…</div></div>';
    $("#admHRefresh").onclick = loadHealth;
    rpc("admin_system_health").then(function (h) {
      var issues = healthIssues(h), j = h.jobs || {}, q = h.question_bank || {}, ai = h.ai || {}, st = h.storage || {};
      var stat = function (k, v) { return "<div><small>" + esc(k) + "</small><b>" + v + "</b></div>"; };
      $("#admHBody").innerHTML =
        (issues.length
          ? '<div class="adm-banner bad"><b>' + issues.length + " issue" + (issues.length > 1 ? "s need" : " needs") + " attention</b><ul>" + issues.map(function (i) { return "<li>" + esc(i) + "</li>"; }).join("") + "</ul></div>"
          : '<div class="adm-banner ok"><b>Everything is running normally.</b> Checked ' + esc(when(h.checked_at)) + ".</div>") +
        '<div class="adm-grid2">' +
          '<div class="adm-card"><h3>Job pipeline</h3><div class="adm-stats">' +
            stat("Visible to students", num(j.student_visible_jobs)) + stat("Active jobs", num(j.active_jobs)) +
            stat("New in 24 h", num(j.new_jobs_24h)) + stat("Links checked 24 h", num(j.links_checked_24h)) +
            stat("Links live", pct(j.links_live_pct)) + stat("Last sync", ago(j.last_source_sync_at)) +
            stat("Sources", num(j.sources_enabled) + " on") + stat("Sources failing", num(j.sources_erroring)) +
          "</div></div>" +
          '<div class="adm-card"><h3>Question bank</h3><div class="adm-stats">' +
            stat("Active questions", num(q.active_total)) + stat("Skills", num(q.skills_total)) +
            stat("Skills below 300", num(q.skills_below_target)) + stat("Refill", q.refill_paused_until && Date.parse(q.refill_paused_until) > Date.now() ? "paused" : "running") +
          "</div>" + (q.lowest && q.lowest.length ? '<p class="adm-note">Lowest: ' + q.lowest.map(function (x) { return esc(x.skill_name) + " (" + x.active + ")"; }).join(", ") + ". Refill tops up the most-requested skills first.</p>" : "") + "</div>" +
          '<div class="adm-card"><h3>AI (Gemini)</h3><div class="adm-stats">' +
            stat("Resumes waiting AI retry", num(ai.resumes_waiting_ai_retry)) + stat("Stuck analyzing", num(ai.resumes_stuck_analyzing)) +
            stat("Keyword fallback (7 d)", num(ai.keyword_fallback_7d)) + stat("Payments", h.payments_live ? "ON" : "OFF") +
          '</div><p class="adm-note">If Gemini is down, resumes use keyword matching and are retried automatically; exams use the question bank.</p></div>' +
          '<div class="adm-card"><h3>Storage</h3>' + meter("Files (exam evidence, resumes)", st.storage_bytes, st.storage_limit_bytes) + meter("Database", st.db_bytes, st.db_limit_bytes) +
            '<div class="adm-buckets">' + (st.buckets || []).map(function (b) { return "<span>" + esc(b.bucket) + " · " + num(b.files) + " files · " + bytes(b.bytes) + "</span>"; }).join("") + "</div></div>" +
        "</div>" +
        '<div class="adm-card"><h3>Scheduled jobs</h3><div class="adm-table-wrap"><table class="adm-table"><thead><tr><th>Job</th><th>Schedule (UTC)</th><th>Last run</th><th>Runs 24 h</th><th>Failures 24 h</th></tr></thead><tbody>' +
          (h.cron || []).map(function (c) {
            var bad = c.last_status === "failed" || Number(c.failures_24h) > 0;
            return "<tr><td><b>" + esc(c.name.replace(/^aldovra-/, "")) + "</b>" + (c.active ? "" : ' <span class="adm-chip">paused</span>') + "</td>" +
              '<td class="mono">' + esc(c.schedule) + "</td>" +
              '<td><span class="adm-chip ' + (c.last_status === "succeeded" ? "ok" : c.last_status ? "bad" : "") + '">' + esc(c.last_status || "—") + "</span><small>" + esc(ago(c.last_start)) + "</small></td>" +
              "<td>" + num(c.runs_24h) + '</td><td class="' + (bad ? "bad" : "") + '">' + num(c.failures_24h) + "</td></tr>";
          }).join("") + "</tbody></table></div></div>";
    }).catch(function (e) { $("#admHBody").innerHTML = errBox(e); });
  }


  /* ---------------------------------------------------------------- jobs (summary on top of the old source manager) */
  function loadJobs() {
    var src = $("#jobSourcesAdmin");
    if (!src) return;
    var box = $("#admJobsTop");
    if (!box) {
      box = document.createElement("section");
      box.id = "admJobsTop"; box.className = "adm-panel"; box.setAttribute("data-adm-tab", "jobs");
      src.insertAdjacentElement("beforebegin", box);
      /* the manual form is rarely needed: the pipeline runs on its own */
      if (!$("#admJobsManual")) {
        var det = document.createElement("details");
        det.id = "admJobsManual"; det.className = "adm-card adm-manual"; det.setAttribute("data-adm-tab", "jobs");
        det.innerHTML = "<summary><b>Add a company board by hand</b><span>Advanced. Only needed for a new company; existing boards sync automatically.</span></summary>";
        src.insertAdjacentElement("beforebegin", det);
        det.appendChild(src);
        src.style.marginTop = "0";
      }
    }
    box.innerHTML = '<div class="adm-head"><div><div class="adm-kicker">Runs by itself</div><h2>Job pipeline</h2></div>' +
      '<button class="adm-btn" type="button" id="admJRefresh">Refresh</button></div><div id="admJBody"><div class="adm-loading">Checking…</div></div>';
    $("#admJRefresh").onclick = loadJobs;
    loadBlocked(box);
    Promise.all([rpc("admin_system_health"), rpc("hiring_now_companies", { p_limit: 8 }).catch(function () { return null; })]).then(function (res) {
      var j = (res[0] && res[0].jobs) || {}, top = (res[1] && res[1].companies) || [];
      var stat = function (k, v, sub) { return "<div><small>" + esc(k) + "</small><b>" + v + "</b>" + (sub ? '<span class="adm-sub">' + esc(sub) + "</span>" : "") + "</div>"; };
      var bad = Number(j.sources_erroring) > 0 || Number(j.new_jobs_24h) < 10 || Number(j.student_visible_jobs) < 100;
      $("#admJBody").innerHTML =
        '<div class="adm-banner ' + (bad ? "bad" : "ok") + '"><b>' + (bad ? "Needs a look." : "All good.") + "</b> " +
          "New jobs are pulled from company career pages every few minutes, dead links are checked every 20 minutes, and jobs older than 30 days are hidden every night. You don't need to press anything here.</div>" +
        '<div class="adm-card"><div class="adm-stats">' +
          stat("Students can see", num(j.student_visible_jobs), "live jobs, last 30 days") +
          stat("New in 24 h", num(j.new_jobs_24h)) +
          stat("Links checked 24 h", num(j.links_checked_24h)) +
          stat("Links still live", pct(j.links_live_pct)) +
          stat("Last sync", ago(j.last_source_sync_at)) +
          stat("Company boards", num(j.sources_enabled) + " on", Number(j.sources_erroring) ? num(j.sources_erroring) + " failing" : "none failing") +
        "</div>" +
        (top.length ? '<p class="adm-note">Most jobs right now: ' + top.map(function (c) { return esc(c.name) + " (" + num(c.jobs) + ")"; }).join(", ") + ".</p>" : "") +
        "</div>" +
        '<div class="adm-card"><h3>When to use the tools below</h3><ul class="adm-howto">' +
          "<li><b>Student-reported issues</b>: check these weekly. A student said a link was closed or broken; hide the job if they're right.</li>" +
          "<li><b>Add a company board by hand</b>: only when you want a new company whose careers page uses Greenhouse, Lever, Ashby or SmartRecruiters.</li>" +
          "<li><b>Sync jobs now</b>: not needed normally; the automatic sync runs every 3 minutes.</li></ul></div>";
    }).catch(function () {
      $("#admJBody").innerHTML = '<div class="adm-banner bad"><b>Couldn\'t load pipeline stats.</b> Try Refresh.</div>';
    });
  }


  /* ---------------------------------------------------------------- direct job posts (20 Nov 2026) */
  function loadJobPosts() {
    var p = panel("jobposts");
    if (!p.dataset.ready) {
      p.dataset.ready = "1";
      p.innerHTML = '<div class="adm-head"><div><div class="adm-kicker">From companies</div><h2>Job posts</h2>' +
        "<p>Approved recruiters post fresher jobs from the HR workspace (Post a job). Nothing is shown to students until you approve it here. " +
        "Check that the company and the apply link look real, and that the job asks no fee.</p></div>" +
        '<select id="admPostStatus" aria-label="Post status"><option value="pending">Waiting for review</option><option value="approved">Approved</option><option value="rejected">Rejected</option><option value="closed">Closed</option><option value="all">All</option></select></div>' +
        '<div id="admPostBody"></div>';
      $("#admPostStatus").addEventListener("change", loadJobPosts);
    }
    var body = $("#admPostBody");
    body.innerHTML = '<div class="adm-loading">Loading…</div>';
    rpc("admin_list_job_posts", { p_status: $("#admPostStatus").value }).then(function (rows) {
      rows = Array.isArray(rows) ? rows : [];
      var badge = $("#admPostBadge");
      if (badge && $("#admPostStatus").value === "pending") { badge.hidden = !rows.length; badge.textContent = rows.length; }
      if (!rows.length) { body.innerHTML = '<div class="adm-empty">No job posts here.</div>'; return; }
      body.innerHTML = '<div class="adm-recs">' + rows.map(function (r) {
        var rec = r.recruiter || {};
        var apply = r.apply_url ? '<a href="' + esc(r.apply_url) + '" target="_blank" rel="noopener nofollow">' + esc(r.apply_url.replace(/^https:\/\//, "").slice(0, 60)) + "</a>" : esc(r.apply_email || "");
        var st = r.status === "approved" ? '<span class="adm-chip ok">live</span>' : r.status === "pending" ? '<span class="adm-chip warn">waiting</span>' : '<span class="adm-chip">' + esc(r.status) + "</span>";
        return '<div class="adm-rec"><div class="adm-rec-main" style="flex:1 1 420px">' +
          '<div class="adm-rec-top"><b>' + esc(r.title) + "</b>" + st + (r.fresher_ok ? "" : ' <span class="adm-chip bad">asks experience</span>') + "</div>" +
          "<div><b>" + esc(r.company_name) + "</b> · " + esc([r.location, r.work_mode, r.employment_type, r.salary_text].filter(Boolean).join(" · ")) + "</div>" +
          '<div class="adm-rec-meta">Apply: ' + apply + "</div>" +
          '<div class="adm-rec-meta">By ' + esc(rec.name || "—") + (rec.designation ? ", " + esc(rec.designation) : "") + ' · <span class="mono">' + esc(rec.email || "") + "</span>" +
            (rec.website ? " · " + esc(String(rec.website).replace(/^https?:\/\//, "")) : "") + " · " + esc(when(r.created_at)) + "</div>" +
          '<details class="adm-post-desc"><summary>Read description</summary><div>' + esc(r.description).replace(/\n/g, "<br>") + "</div></details>" +
          (r.admin_note ? '<div class="adm-rec-note">Note: ' + esc(r.admin_note) + "</div>" : "") +
          '</div><div class="adm-rec-act">' +
          (r.status === "pending" ? '<button class="adm-btn ok" type="button" data-post-ok="' + esc(r.id) + '">Approve</button><button class="adm-btn danger" type="button" data-post-no="' + esc(r.id) + '">Reject</button>' : "") +
          "</div></div>";
      }).join("") + "</div>";
      body.querySelectorAll("[data-post-ok]").forEach(function (b) {
        b.addEventListener("click", function () {
          b.disabled = true; b.textContent = "Approving…";
          rpc("admin_review_job_post", { p_id: b.getAttribute("data-post-ok"), p_approve: true, p_note: null }).then(function (res) {
            if (res && res.visible === false) alert("Approved, but students will not see it: the job may ask for experience or the company was removed.");
            loadJobPosts();
          }).catch(function (e) { b.disabled = false; b.textContent = "Approve"; alertBox(body, e); });
        });
      });
      body.querySelectorAll("[data-post-no]").forEach(function (b) {
        b.addEventListener("click", function () {
          var note = prompt("Reason (shown to the recruiter), e.g. \"Asks 2 years of experience\":", "");
          if (note === null) return;
          b.disabled = true;
          rpc("admin_review_job_post", { p_id: b.getAttribute("data-post-no"), p_approve: false, p_note: note.trim() || null })
            .then(loadJobPosts).catch(function (e) { b.disabled = false; alertBox(body, e); });
        });
      });
    }).catch(function (e) { body.innerHTML = errBox(e); });
  }

  /* ---------------------------------------------------------------- remove company (20 Nov 2026) */
  function loadBlocked(host) {
    var box = $("#admBlock");
    if (!box) {
      box = document.createElement("section");
      box.id = "admBlock"; box.className = "adm-panel"; box.setAttribute("data-adm-tab", "jobs");
      host.insertAdjacentElement("afterend", box);
      box.innerHTML = '<div class="adm-head"><div><div class="adm-kicker">If a company asks</div><h2>Remove a company</h2>' +
        "<p>Hides all of that company's jobs at once and stops new ones from every source (company board, Jooble, direct posts). Restore brings the board back.</p></div></div>" +
        '<div class="adm-card"><div class="adm-filters" style="display:flex;gap:8px;flex-wrap:wrap"><input id="admBlockQ" placeholder="Search company name" style="flex:1 1 240px" autocomplete="off"></div>' +
        '<div id="admBlockRes" style="margin-top:10px"></div></div>' +
        '<div class="adm-card"><h3>Removed companies</h3><div id="admBlockList"><div class="adm-loading">Loading…</div></div></div>';
      var t;
      $("#admBlockQ").addEventListener("input", function () {
        clearTimeout(t);
        var q = this.value.trim();
        t = setTimeout(function () { searchCompanies(q); }, 300);
      });
      box.addEventListener("click", function (e) {
        var b = e.target.closest("[data-block]"), u = e.target.closest("[data-unblock]");
        if (b) {
          var name = b.getAttribute("data-block");
          var reason = prompt("Remove " + name + "? Its jobs disappear for students right away.\nReason (for our records):", "Company asked us to stop listing their jobs");
          if (reason === null) return;
          b.disabled = true;
          rpc("admin_block_company", { p_name: name, p_reason: reason.trim() || null }).then(function (r) {
            alert(name + " removed. Jobs hidden: " + (r.jobs_hidden || 0) + ", company boards switched off: " + (r.sources_disabled || 0) + ".");
            searchCompanies($("#admBlockQ").value.trim()); listBlocked();
          }).catch(function (e2) { b.disabled = false; alertBox(box, e2); });
        }
        if (u) {
          var n2 = u.getAttribute("data-unblock");
          if (!confirm("Restore " + n2 + "? Its company board starts syncing again; jobs come back within a few minutes.")) return;
          u.disabled = true;
          rpc("admin_unblock_company", { p_name: n2 }).then(function () { listBlocked(); searchCompanies($("#admBlockQ").value.trim()); })
            .catch(function (e3) { u.disabled = false; alertBox(box, e3); });
        }
      });
    }
    listBlocked();
  }
  function searchCompanies(q) {
    var res = $("#admBlockRes");
    if (!res) return;
    if (q.length < 2) { res.innerHTML = ""; return; }
    rpc("admin_company_search", { p_q: q }).then(function (rows) {
      rows = Array.isArray(rows) ? rows : [];
      res.innerHTML = rows.length ? '<div class="adm-recs">' + rows.map(function (c) {
        return '<div class="adm-rec"><div class="adm-rec-main"><b>' + esc(c.company_name) + '</b><span class="adm-rec-meta">' + num(c.live_jobs) + " live jobs · " + num(c.sources) + " company board" + (c.sources === 1 ? "" : "s") + "</span></div>" +
          '<div class="adm-rec-act">' + (c.blocked ? '<span class="adm-chip bad">removed</span>' : '<button class="adm-btn danger sm" type="button" data-block="' + esc(c.company_name) + '">Remove</button>') + "</div></div>";
      }).join("") + "</div>" : '<div class="adm-empty">No company matches “' + esc(q) + "”.</div>";
    }).catch(function (e) { res.innerHTML = errBox(e); });
  }
  function listBlocked() {
    var el = $("#admBlockList");
    rpc("admin_list_blocked_companies").then(function (rows) {
      rows = Array.isArray(rows) ? rows : [];
      el.innerHTML = rows.length ? '<div class="adm-recs">' + rows.map(function (c) {
        return '<div class="adm-rec"><div class="adm-rec-main"><b>' + esc(c.company_name) + '</b><span class="adm-rec-meta">Removed ' + esc(when(c.blocked_at)) + (c.reason ? " · " + esc(c.reason) : "") + "</span></div>" +
          '<div class="adm-rec-act"><button class="adm-btn sm" type="button" data-unblock="' + esc(c.company_name) + '">Restore</button></div></div>';
      }).join("") + "</div>" : '<p class="adm-note">No companies removed.</p>';
    }).catch(function (e) { el.innerHTML = errBox(e); });
  }


  /* ---------------------------------------------------------------- channels (24 Nov 2026) */
  function postIndex(offset) {
    var list = window.ALD_CHANNEL_POSTS || [];
    var day = Math.floor((Date.now() + 330 * 60000) / 864e5); // IST day number
    return ((day + (offset || 0)) % list.length + list.length) % list.length;
  }
  function copyText(text, btn) {
    var done = function () { var t = btn.textContent; btn.textContent = "Copied ✓"; setTimeout(function () { btn.textContent = t; }, 1500); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () { prompt("Copy this:", text); });
    else prompt("Copy this:", text);
  }
  function loadChannels() {
    var p = panel("channels");
    var list = window.ALD_CHANNEL_POSTS || [];
    var off = Number(p.dataset.off || 0);
    var i = postIndex(off), post = list[i] || "";
    p.innerHTML = '<div class="adm-head"><div><div class="adm-kicker">WhatsApp & Telegram</div><h2>Channels</h2>' +
      "<p>Paste today's post in the WhatsApp channel (Telegram already gets the daily jobs automatically; you can paste this there too). " +
      "Below: students who tapped Join in the dashboard. WhatsApp never shows us who follows, so this click list is our best signal.</p></div></div>" +
      '<div class="adm-card"><h3>Today\'s post <span class="adm-note">(' + (i + 1) + " of " + list.length + ", changes every day)</span></h3>" +
      '<pre class="adm-post">' + esc(post) + "</pre>" +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px"><button class="adm-btn ok" type="button" id="admPostCopy">Copy post</button>' +
      '<button class="adm-btn sm" type="button" id="admPostPrev">← Previous</button><button class="adm-btn sm" type="button" id="admPostNext">Next →</button>' +
      (off ? '<button class="adm-btn sm" type="button" id="admPostToday">Back to today</button>' : "") +
      '<a class="adm-btn sm" href="https://whatsapp.com/channel/0029VbEAgbc9Gv7PYRDHFP3e" target="_blank" rel="noopener">Open WhatsApp channel</a></div></div>' +
      '<div class="adm-card"><h3>Where students come from <span class="adm-note">(last 30 days; one-tap answer + first website visit, tracked since 2 Dec 2026)</span></h3><div id="admSrcBody"><div class="adm-loading">Loading…</div></div></div>' +
      '<div class="adm-card"><h3>Students who tapped Join</h3><div id="admChBody"><div class="adm-loading">Loading…</div></div></div>';
    $("#admPostCopy").onclick = function () { copyText(post.replace(/\\n/g, "\n"), this); };
    $("#admPostPrev").onclick = function () { p.dataset.off = String(off - 1); loadChannels(); };
    $("#admPostNext").onclick = function () { p.dataset.off = String(off + 1); loadChannels(); };
    if ($("#admPostToday")) $("#admPostToday").onclick = function () { p.dataset.off = "0"; loadChannels(); };
    rpc("admin_signup_sources", { p_days: 30 }).then(function (d) {
      d = d || {};
      var bar = function (title, arr) {
        arr = Array.isArray(arr) ? arr : [];
        if (!arr.length) return "";
        var max = Math.max.apply(null, arr.map(function (x) { return x.n; })) || 1;
        return '<div style="margin-top:10px"><b style="font-size:13px">' + esc(title) + "</b>" + arr.slice(0, 10).map(function (x) {
          return '<div style="display:grid;grid-template-columns:minmax(0,170px) 1fr 40px;gap:8px;align-items:center;font-size:13px;margin-top:5px"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(x.k) +
            '</span><span style="height:8px;border-radius:9px;background:#e3efe5;overflow:hidden"><i style="display:block;height:100%;width:' + Math.round(100 * x.n / max) + '%;background:#14532d"></i></span><span class="mono">' + num(x.n) + "</span></div>";
        }).join("") + "</div>";
      };
      $("#admSrcBody").innerHTML = '<p class="adm-note">' + num(d.students || 0) + " new students · " + num(d.answered || 0) + " answered the question</p>" +
        bar("They said", d.by_answer) + bar("First visit came from", d.by_referrer) + bar("Campaign links (utm_source)", d.by_utm) + bar("Device", d.by_device) +
        '<p class="adm-note" style="margin-top:10px">Tip: share links like aldovra.com/?utm_source=instagram&amp;utm_campaign=reel1 to see which post brings signups.</p>';
    }).catch(function (e) { $("#admSrcBody").innerHTML = errBox(e); });
    rpc("admin_channel_joins", { p_limit: 300 }).then(function (d) {
      d = d || {};
      var rows = Array.isArray(d.rows) ? d.rows : [], t = d.totals || {};
      $("#admChBody").innerHTML = '<p class="adm-note">' + num(d.students || 0) + " students · WhatsApp " + num(t.whatsapp || 0) + " · Telegram " + num(t.telegram || 0) + " · Instagram " + num(t.instagram || 0) + "</p>" +
        (rows.length ? '<div class="adm-recs">' + rows.map(function (r) {
          return '<div class="adm-rec"><div class="adm-rec-main"><b>' + esc(r.name) + '</b><span class="adm-rec-meta"><span class="mono">' + esc(r.email || "") + "</span>" +
            (r.city ? " · " + esc(r.city) : "") + (r.career_track ? " · " + esc(r.career_track) : "") + " · " + esc(when(r.last_at)) + "</span></div>" +
            '<div class="adm-rec-act">' + (r.whatsapp ? '<span class="adm-chip ok">WhatsApp</span>' : "") + (r.telegram ? '<span class="adm-chip">Telegram</span>' : "") +
            (r.said_already ? '<span class="adm-chip">already joined</span>' : "") + "</div></div>";
        }).join("") + "</div>" : '<div class="adm-empty">No clicks yet. The dashboard popup started on 24 Nov 2026.</div>');
    }).catch(function (e) { $("#admChBody").innerHTML = errBox(e); });
  }


  /* ---------------------------------------------------------------- support + error reports (24 Nov 2026) */
  var SUP_CAT = { payment: "Payment", test: "Skill test", resume: "Resume", jobs: "Jobs", account: "Login / account", suggestion: "Suggestion", other: "Other" };
  function loadSupport() {
    var p = panel("support");
    if (!p.dataset.ready) {
      p.dataset.ready = "1";
      p.innerHTML = '<div class="adm-head"><div><div class="adm-kicker">From students</div><h2>Support</h2>' +
        "<p>Requests sent with the Help button in the dashboard. Write a short reply and press Resolve: the student sees your reply in Help → Your requests. Use Email for anything longer.</p></div>" +
        '<select id="admSupStatus" aria-label="Status"><option value="open">Open</option><option value="resolved">Resolved</option><option value="all">All</option></select></div>' +
        '<div id="admSupBody"></div>' +
        '<div class="adm-card"><h3>Errors students hit <span class="adm-note">(last 7 days, reported automatically by the dashboard and exam page)</span></h3><div id="admErrBody"><div class="adm-loading">Loading…</div></div></div>';
      $("#admSupStatus").addEventListener("change", loadSupport);
    }
    var body = $("#admSupBody");
    body.innerHTML = '<div class="adm-loading">Loading…</div>';
    rpc("admin_list_support", { p_status: $("#admSupStatus").value }).then(function (rows) {
      rows = Array.isArray(rows) ? rows : [];
      if ($("#admSupStatus").value === "open") { var b = $("#admSupBadge"); if (b) { b.hidden = !rows.length; b.textContent = rows.length; } }
      if (!rows.length) { body.innerHTML = '<div class="adm-empty">No requests here.</div>'; return; }
      body.innerHTML = '<div class="adm-recs">' + rows.map(function (t) {
        var subject = encodeURIComponent("Re: your Aldovra " + (SUP_CAT[t.category] || "support") + " request");
        var mail = "mailto:" + encodeURIComponent(t.email || "") + "?subject=" + subject + "&body=" + encodeURIComponent("Hi " + (t.name || "") + ",\n\n\n\nAldovra team\nsupport@aldovra.com");
        return '<div class="adm-rec"><div class="adm-rec-main" style="flex:1 1 420px">' +
          '<div class="adm-rec-top"><b>' + esc(SUP_CAT[t.category] || t.category) + "</b>" + (t.status === "open" ? '<span class="adm-chip warn">open</span>' : '<span class="adm-chip ok">resolved</span>') + "</div>" +
          '<div class="adm-post" style="margin-top:6px">' + esc(t.message) + "</div>" +
          (t.payment_ref ? '<div class="adm-rec-meta">Payment ref: <span class="mono">' + esc(t.payment_ref) + "</span> (check Payments tab)</div>" : "") +
          '<div class="adm-rec-meta">' + esc(t.name || "") + ' · <span class="mono">' + esc(t.email || "") + "</span>" + (t.city ? " · " + esc(t.city) : "") + " · " + esc(when(t.created_at)) +
            (t.page ? " · page " + esc(t.page) : "") + "</div>" +
          (t.admin_note ? '<div class="adm-rec-note">Your reply: ' + esc(t.admin_note) + "</div>" : "") +
          '</div><div class="adm-rec-act">' +
          (t.status === "open" ? '<button class="adm-btn ok sm" type="button" data-sup-res="' + t.id + '">Reply & resolve</button>' : '<button class="adm-btn sm" type="button" data-sup-open="' + t.id + '">Reopen</button>') +
          '<a class="adm-btn sm" href="' + mail + '">Email</a></div></div>';
      }).join("") + "</div>";
      body.querySelectorAll("[data-sup-res]").forEach(function (b) {
        b.addEventListener("click", function () {
          var note = prompt("Short reply the student will see in the dashboard:", "Thanks, this is fixed now.");
          if (note === null) return;
          b.disabled = true;
          rpc("admin_update_support", { p_id: Number(b.getAttribute("data-sup-res")), p_status: "resolved", p_note: note.trim() || null })
            .then(loadSupport).catch(function (e) { b.disabled = false; alertBox(body, e); });
        });
      });
      body.querySelectorAll("[data-sup-open]").forEach(function (b) {
        b.addEventListener("click", function () {
          rpc("admin_update_support", { p_id: Number(b.getAttribute("data-sup-open")), p_status: "open", p_note: null }).then(loadSupport).catch(function (e) { alertBox(body, e); });
        });
      });
    }).catch(function (e) { body.innerHTML = errBox(e); });
    rpc("admin_client_errors", { p_days: 7 }).then(function (rows) {
      rows = Array.isArray(rows) ? rows : [];
      $("#admErrBody").innerHTML = rows.length ? '<div class="adm-recs">' + rows.map(function (r) {
        return '<div class="adm-rec"><div class="adm-rec-main"><b class="mono" style="font-size:12.5px;word-break:break-word">' + esc(r.message) + "</b>" +
          '<span class="adm-rec-meta">' + esc(r.page || "") + (r.source ? " · " + esc(String(r.source).split("/").pop()) + (r.line ? ":" + r.line : "") : "") +
          " · " + num(r.count) + "× · " + num(r.users) + " student" + (r.users === 1 ? "" : "s") + " · last " + esc(when(r.last_at)) + "</span></div></div>";
      }).join("") + "</div>" : '<p class="adm-note">No errors reported in the last 7 days.</p>';
    }).catch(function (e) { $("#admErrBody").innerHTML = errBox(e); });
  }

  var LOADERS = { followups: loadFollowups, verified: loadVerified, overview: loadOverview, recruiters: loadRecruiters, certificates: loadCertificates, payments: loadPayments, health: loadHealth, jobs: loadJobs, jobposts: loadJobPosts, channels: loadChannels, support: loadSupport };

  function ready(user) {
    document.body.classList.remove("adm-locked");
    var who = $("#admWho"); if (who && user) who.textContent = user.email || "";
    if (!$(".adm-tabs")) buildTabs();
    show(current(), true);
    rpc("admin_list_support", { p_status: "open" }).then(function (rows) {
      var b = $("#admSupBadge"); if (b && Array.isArray(rows)) { b.hidden = !rows.length; b.textContent = rows.length; }
    }).catch(function () {});
    rpc("admin_list_job_posts", { p_status: "pending" }).then(function (rows) {
      var b = $("#admPostBadge"); if (b && Array.isArray(rows)) { b.hidden = !rows.length; b.textContent = rows.length; }
    }).catch(function () {});
  }

  window.AldAdmin = { showGate: showGate, ready: ready };
  if (typeof window.__admGate === "string") showGate(window.__admGate);
  if (window.__admUser) ready(window.__admUser);
})();

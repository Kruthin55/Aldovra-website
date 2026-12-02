// Daily job-alert emails (2 Dec 2026). pg_cron aldovra-job-alerts (08:07 IST) -> this function, Bearer ALDOVRA_CRON_SECRET.
// Reads job_alert_batch() (opted-in students + their 5 matched fresher jobs) and sends one email each
// through the Brevo transactional API. Needs the Supabase secret BREVO_API_KEY; without it nothing is sent.
// Brevo free plan = 300 emails/day shared with auth emails, so at most MAX_PER_RUN are sent per day.
// POST {"dry_run":true} (cron secret) returns the batch without sending.
import { createClient } from "jsr:@supabase/supabase-js@2";

const MAX_PER_RUN = 200;
const SITE = "https://aldovra.com";
const FN = "https://lgefwfrjzweayfxahogs.supabase.co/functions/v1/job-alert-unsubscribe";

const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

type Job = { id: string; title: string; company: string; location: string | null; url: string | null; posted: string; match: boolean };
type Row = { user_id: string; email: string; name: string; token: string; jobs: Job[]; ids: string[] };

function emailHtml(r: Row) {
  const unsub = `${FN}?t=${r.token}`;
  const rows = r.jobs.map((j) => {
    const href = /^https:\/\//i.test(j.url || "") ? j.url! : `${SITE}/dashboard.html#jobs`;
    return `<tr><td style="padding:14px 0;border-bottom:1px solid #eeece6">
      <a href="${esc(href)}" style="color:#0d0d12;font-weight:700;font-size:16px;text-decoration:none">${esc(j.title)}</a>
      <div style="color:#3b3b44;font-size:14px;margin-top:3px">${esc(j.company)}${j.location ? " · " + esc(j.location) : ""}</div>
      ${j.match ? '<div style="display:inline-block;margin-top:6px;padding:3px 8px;border-radius:99px;background:#e3efe5;color:#14532d;font-size:12px;font-weight:700">Matches your resume</div>' : ""}
    </td></tr>`;
  }).join("");
  return `<!doctype html><html><body style="margin:0;background:#f3f2ee;font-family:Arial,Helvetica,sans-serif;color:#0d0d12">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f2ee;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e4e1d8;border-radius:16px;padding:24px">
<tr><td style="font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:#14532d;font-weight:700">Aldovra · today's fresher jobs</td></tr>
<tr><td style="padding-top:8px;font-size:22px;font-weight:700;line-height:1.25">Good morning ${esc(r.name)}, here are ${r.jobs.length} new jobs for you</td></tr>
<tr><td style="padding-top:6px;color:#3b3b44;font-size:14px">Live fresher and entry-level jobs from company career sites, posted in the last few days. Apply on the company's own site.</td></tr>
<tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table></td></tr>
<tr><td style="padding-top:18px"><a href="${SITE}/dashboard.html#jobs" style="display:inline-block;background:#14532d;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 18px;border-radius:99px">See your match % for every job</a></td></tr>
<tr><td style="padding-top:18px;color:#3b3b44;font-size:13.5px;line-height:1.5"><b>Stand out:</b> a verified skill gives you a proof link for LinkedIn and your resume. Your first test is free.</td></tr>
<tr><td style="padding-top:18px;border-top:1px solid #eeece6;margin-top:18px;color:#6b6b75;font-size:12px;line-height:1.5">
You get this because you turned on daily job emails on Aldovra. We never charge for a job.<br>
<a href="${unsub}" style="color:#6b6b75">Stop these emails</a> · <a href="${SITE}" style="color:#6b6b75">aldovra.com</a></td></tr>
</table></td></tr></table></body></html>`;
}

function emailText(r: Row) {
  return `Good morning ${r.name}, here are ${r.jobs.length} new fresher jobs for you:\n\n` +
    r.jobs.map((j) => `- ${j.title} · ${j.company}${j.location ? " · " + j.location : ""}\n  ${j.url || SITE + "/dashboard.html#jobs"}`).join("\n") +
    `\n\nSee your match %: ${SITE}/dashboard.html#jobs\nStop these emails: ${FN}?t=${r.token}\n`;
}

Deno.serve(async (req) => {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const secret = Deno.env.get("ALDOVRA_CRON_SECRET");
  if (!secret || token !== secret) return json({ error: "Cron authentication required" }, 401);
  let body: { dry_run?: boolean } = {};
  try { body = await req.json(); } catch { /* empty body */ }

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data, error } = await db.rpc("job_alert_batch", { p_limit: MAX_PER_RUN });
  if (error) return json({ error: error.message }, 500);
  const batch = (Array.isArray(data) ? data : []) as Row[];
  if (body.dry_run) return json({ dry_run: true, recipients: batch.length, sample: batch.slice(0, 2).map((r) => ({ jobs: r.jobs.length, first: r.jobs[0]?.title })) });

  const key = Deno.env.get("BREVO_API_KEY");
  if (!key) return json({ skipped: "BREVO_API_KEY not set", recipients: batch.length });

  let sent = 0, failed = 0;
  const errors: string[] = [];
  for (const r of batch) {
    if (!r.jobs?.length) continue;
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": key, "Content-Type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        sender: { name: "Aldovra Jobs", email: "no-reply@aldovra.com" },
        to: [{ email: r.email }],
        subject: `${r.jobs.length} new fresher jobs for you today · ${r.jobs[0].company}${r.jobs.length > 1 ? " and more" : ""}`,
        htmlContent: emailHtml(r),
        textContent: emailText(r),
        headers: { "List-Unsubscribe": `<${FN}?t=${r.token}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
        tags: ["job-alert"],
      }),
    });
    if (res.ok) {
      sent++;
      await db.rpc("job_alert_mark_sent", { p_user: r.user_id, p_ids: r.ids });
    } else {
      failed++;
      const t = (await res.text()).slice(0, 200);
      if (errors.length < 5) errors.push(`${res.status} ${t}`);
      if (res.status === 401 || res.status === 402 || res.status === 429) break; // bad key, out of credits, or daily limit
    }
  }
  return json({ recipients: batch.length, sent, failed, errors });
});

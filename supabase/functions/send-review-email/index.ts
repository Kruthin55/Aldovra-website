// Admin -> student mail from Exam reviews (11 Dec 2026) and Payments (25 Dec 2026, payment_id instead of report_id). verify_jwt on + the caller must be in admin_users.
// Body: { report_id, subject, message (plain text), attachment?: { name, type, content (base64) } }.
// The recipient is always the exam owner's account email (looked up here), never taken from the browser.
// Needs the Supabase secret BREVO_API_KEY; without it returns { skipped: true, email } and the admin page
// opens a mailto draft instead.
import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const linkify = (t: string) => t.replace(/(https:\/\/[^\s<]+)/g, '<a href="$1" style="color:#14532d">$1</a>');

function html(message: string) {
  const body = linkify(esc(message)).replace(/\n/g, "<br>");
  return `<!doctype html><html><body style="margin:0;background:#f3f2ee;font-family:Arial,Helvetica,sans-serif;color:#0d0d12">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f2ee;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e4e1d8;border-radius:16px;padding:24px">
<tr><td style="font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:#14532d;font-weight:700">Aldovra</td></tr>
<tr><td style="padding-top:12px;font-size:15px;line-height:1.6">${body}</td></tr>
<tr><td style="padding-top:20px;border-top:1px solid #eeece6;color:#6b6b75;font-size:12px;line-height:1.5">Questions? Reply to this email or write to support@aldovra.com. <a href="https://aldovra.com" style="color:#6b6b75">aldovra.com</a></td></tr>
</table></td></tr></table></body></html>`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: u } = await db.auth.getUser(jwt);
  const uid = u?.user?.id;
  if (!uid) return json({ error: "Sign in required" }, 401);
  const { data: adm } = await db.from("admin_users").select("id").eq("user_id", uid).maybeSingle();
  if (!adm) return json({ error: "Admins only" }, 403);

  let b: any = {};
  try { b = await req.json(); } catch { /* empty */ }
  const reportId = Number(b.report_id);
  const subject = String(b.subject || "").trim().slice(0, 200);
  const message = String(b.message || "").trim().slice(0, 8000);
  const paymentId = /^[0-9a-f-]{36}$/i.test(String(b.payment_id || "")) ? String(b.payment_id) : null;
  if ((!reportId && !paymentId) || !subject || !message) return json({ error: "report_id or payment_id, subject and message are required" }, 400);

  const { data: rep } = paymentId
    ? await db.from("assessment_payments").select("id,user_id").eq("id", paymentId).maybeSingle()
    : await db.from("assessment_reports").select("id,user_id").eq("id", reportId).maybeSingle();
  if (!rep) return json({ error: paymentId ? "Payment not found" : "Exam not found" }, 404);
  const { data: au } = await db.auth.admin.getUserById(rep.user_id);
  const email = au?.user?.email;
  if (!email) return json({ error: "Student has no email" }, 404);

  let attachment: { name: string; content: string }[] | undefined;
  const a = b.attachment;
  if (a && a.content) {
    const type = String(a.type || "");
    if (!/^image\/(png|jpe?g|webp)$/i.test(type)) return json({ error: "Screenshot must be PNG, JPG or WEBP" }, 400);
    if (String(a.content).length > 4_000_000) return json({ error: "Screenshot is too large (max ~3 MB)" }, 400);
    const ext = type.includes("png") ? "png" : type.includes("webp") ? "webp" : "jpg";
    attachment = [{ name: `aldovra-screenshot.${ext}`, content: String(a.content) }];
  }

  const key = Deno.env.get("BREVO_API_KEY");
  if (!key) return json({ skipped: true, email });

  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": key, "Content-Type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      sender: { name: "Aldovra", email: "no-reply@aldovra.com" },
      replyTo: { email: "support@aldovra.com", name: "Aldovra Support" },
      to: [{ email }],
      subject,
      htmlContent: html(message),
      textContent: message,
      ...(attachment ? { attachment } : {}),
    }),
  });
  if (!res.ok) return json({ error: "Mail service refused it (" + res.status + ")", detail: (await res.text()).slice(0, 300) }, 502);
  await db.from("admin_mail_log").insert({
    report_id: paymentId ? null : reportId, payment_id: paymentId, user_id: rep.user_id, to_email: email, subject, has_attachment: !!attachment, sent_by: uid,
  });
  return json({ sent: true, email });
});

// One-click unsubscribe for daily job-alert emails (2 Dec 2026). verify_jwt off: the random token in the
// link is the only key. GET redirects to aldovra.com/unsubscribed.html (Supabase serves HTML from
// functions as plain text); POST (List-Unsubscribe-Post one-click from mail apps) returns 200.
import { createClient } from "jsr:@supabase/supabase-js@2";

const go = (state: string) =>
  new Response(null, { status: 302, headers: { Location: `https://aldovra.com/unsubscribed.html?s=${state}` } });

Deno.serve(async (req) => {
  const t = new URL(req.url).searchParams.get("t") || "";
  if (!/^[0-9a-f-]{36}$/i.test(t)) return req.method === "POST" ? new Response("bad token", { status: 400 }) : go("bad");
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { error } = await db.rpc("job_alert_unsubscribe", { p_token: t });
  if (req.method === "POST") return new Response(error ? "error" : "ok", { status: error ? 500 : 200 });
  return go(error ? "err" : "ok");
});

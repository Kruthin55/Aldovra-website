// Evening phone notifications for new jobs (15 Dec 2026). pg_cron aldovra-job-push (18:33 IST) -> this
// function, Bearer ALDOVRA_CRON_SECRET. Sends an EMPTY web push (no payload, so nothing to encrypt) to
// every active push_subscriptions row; the service worker /sw.js then calls push_today_message() and shows
// "N new fresher jobs today". VAPID keys are made here on the first run and kept in Vault (push_vapid_store).
// Body: {"dry_run":true} counts only; {"user_id":"<uuid>"} sends only to that student's devices (testing,
// sent even when there are no new jobs); {"setup":true} only makes sure the keys exist.
import { createClient } from "jsr:@supabase/supabase-js@2";

const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
const b64u = (buf: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(buf as ArrayBuffer))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const enc = new TextEncoder();

async function vapidKeys(db: ReturnType<typeof createClient>) {
  const { data, error } = await db.rpc("push_vapid_keys");
  if (error) throw new Error("push_vapid_keys: " + error.message);
  if (data?.private && data?.public) return { privateJwk: JSON.parse(data.private), publicKey: data.public as string, created: false };
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const raw = await crypto.subtle.exportKey("raw", pair.publicKey);
  const priv = { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, d: jwk.d };
  const pub = b64u(raw);
  const st = await db.rpc("push_vapid_store", { p_private: JSON.stringify(priv), p_public: pub });
  if (st.error) throw new Error("push_vapid_store: " + st.error.message);
  if (st.data && st.data.ok === false) return vapidKeys(db); // another run stored keys first
  return { privateJwk: priv, publicKey: pub, created: true };
}

async function signer(privateJwk: JsonWebKey, publicKey: string) {
  const key = await crypto.subtle.importKey("jwk", privateJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const cache = new Map<string, string>();
  return async (endpoint: string) => {
    const aud = new URL(endpoint).origin;
    if (!cache.has(aud)) {
      const head = b64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
      const body = b64u(enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "mailto:support@aldovra.com" })));
      const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(head + "." + body));
      cache.set(aud, `vapid t=${head}.${body}.${b64u(sig)}, k=${publicKey}`);
    }
    return cache.get(aud)!;
  };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const secret = Deno.env.get("ALDOVRA_CRON_SECRET");
  if (!secret || token !== secret) return json({ error: "Cron authentication required" }, 401);
  let opts: { dry_run?: boolean; user_id?: string; setup?: boolean } = {};
  try { opts = await req.json(); } catch { opts = {}; }

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  try {
    const keys = await vapidKeys(db);
    if (opts.setup) return json({ ok: true, keys_created: keys.created, public_key: keys.publicKey });

    const msg = await db.rpc("push_today_message");
    if (msg.error) throw new Error("push_today_message: " + msg.error.message);
    const count = Number(msg.data?.count || 0);
    if (!opts.user_id && count === 0) return json({ ok: true, skipped: "no new jobs in 24 h" });

    const t = await db.rpc("push_targets", { p_user: opts.user_id || null, p_limit: 5000 });
    if (t.error) throw new Error("push_targets: " + t.error.message);
    const targets = (t.data || []) as { id: string; endpoint: string }[];
    if (opts.dry_run) return json({ ok: true, dry_run: true, targets: targets.length, message: msg.data });

    const auth = await signer(keys.privateJwk, keys.publicKey);
    const results: { id: string; status: number }[] = [];
    for (let i = 0; i < targets.length; i += 25) {
      const chunk = targets.slice(i, i + 25);
      const out = await Promise.all(chunk.map(async (s) => {
        try {
          const r = await fetch(s.endpoint, {
            method: "POST",
            headers: { Authorization: await auth(s.endpoint), TTL: "43200", Urgency: "normal", "Content-Length": "0" },
            signal: AbortSignal.timeout(15000),
          });
          await r.body?.cancel();
          return { id: s.id, status: r.status };
        } catch (_e) {
          return { id: s.id, status: 0 };
        }
      }));
      results.push(...out);
    }
    const mark = await db.rpc("push_mark_results", { p_results: results });
    return json({ ok: true, targets: targets.length, result: mark.data, message: msg.data });
  } catch (e) {
    return json({ ok: false, error: String((e as Error).message || e) }, 500);
  }
});

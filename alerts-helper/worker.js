// Picks alerts helper (Cloudflare Worker, free plan).
// It only remembers which phones turned on pick alerts. The GitHub autolog job reads the
// list (with a secret password) and sends the alerts itself.
//
// Needs, in the Worker's settings:
//   KV namespace binding:  SUBS            (any KV namespace, e.g. "picks-alerts")
//   Secret:                LIST_PASSWORD   (same value as the ALERTS_PASSWORD secret on GitHub)

const ALLOWED_ORIGIN = "https://michaelzelnick.github.io";
const PUSH_HOSTS = [/\.push\.apple\.com$/, /^fcm\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];
const MAX_PHONES = 100;

const cors = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};
const reply = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...cors } });

async function idFor(endpoint) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });

    // Phones: turn alerts on / off
    if (req.method === "POST" && (url.pathname === "/subscribe" || url.pathname === "/unsubscribe")) {
      let b;
      try { b = await req.json(); } catch { return reply({ error: "bad request" }, 400); }
      let host;
      try { host = new URL(b.endpoint).hostname; } catch { return reply({ error: "bad endpoint" }, 400); }
      if (!PUSH_HOSTS.some((r) => r.test(host))) return reply({ error: "not a push service" }, 400);
      const id = await idFor(b.endpoint);
      if (url.pathname === "/unsubscribe") { await env.SUBS.delete(id); return reply({ ok: true }); }
      if (!b.keys || !b.keys.p256dh || !b.keys.auth) return reply({ error: "missing keys" }, 400);
      const list = await env.SUBS.list({ limit: MAX_PHONES + 1 });
      if (list.keys.length >= MAX_PHONES && !(await env.SUBS.get(id))) return reply({ error: "too many phones" }, 429);
      const name = String(b.name || "phone").slice(0, 40);
      await env.SUBS.put(id, JSON.stringify({ endpoint: b.endpoint, keys: { p256dh: b.keys.p256dh, auth: b.keys.auth },
                                              name, added: new Date().toISOString().slice(0, 10) }));
      return reply({ ok: true });
    }

    // GitHub job: read the list, or forget phones that turned alerts off (needs the password)
    const pw = req.headers.get("Authorization") === `Bearer ${env.LIST_PASSWORD}` && env.LIST_PASSWORD;
    if (url.pathname === "/list" && req.method === "GET") {
      if (!pw) return reply({ error: "no" }, 401);
      const out = [];
      for (const k of (await env.SUBS.list({ limit: 1000 })).keys) {
        const v = await env.SUBS.get(k.name);
        if (v) out.push(JSON.parse(v));
      }
      return reply(out);
    }
    if (url.pathname === "/remove" && req.method === "POST") {
      if (!pw) return reply({ error: "no" }, 401);
      const b = await req.json();
      for (const ep of b.endpoints || []) await env.SUBS.delete(await idFor(ep));
      return reply({ ok: true });
    }
    return reply({ ok: true, what: "Picks alerts helper" });
  },
};

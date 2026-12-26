// Guest-purchase restore (post-launch finding: [account access]). A guest buys
// with no account; the paid email is stored on the order at checkout return /
// webhook. Later, on any device, the same person signs in with Google; this
// handler matches the verified session email to the paid order's email
// server-side and grants the entitlement to the session. Nothing is granted
// from a return URL alone, and an unknown or unpaid order stays ungranted.

async function sessionOf(request, env) {
  const jar = Object.fromEntries(
    (request.headers.get("cookie") || "").split(";").map((p) => p.split("=").map((s) => s.trim())).filter((p) => p[0])
      .map(([k, ...v]) => [k, decodeURIComponent(v.join("="))])
  );
  const token = jar.shipsite_session;
  if (!token) return null;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return env.DB.prepare("SELECT id, user_email FROM shipsite_sessions WHERE token_hash=? LIMIT 1").bind(hash).first();
}

export async function handleRestore(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!env.DB) return json({ error: "store_unavailable" }, 503);
  const session = await sessionOf(request, env);
  if (!session?.id || !session.user_email) return json({ error: "sign_in_required" }, 401);
  const order = await env.DB.prepare(
    "SELECT id, tier_id, status FROM shipsite_orders WHERE email=? AND status='paid' ORDER BY created_at DESC LIMIT 1"
  ).bind(session.user_email).first();
  if (!order) return json({ restored: false, plan: null, reason: "no_paid_purchase_for_this_email" }, 200);
  const active = await env.DB.prepare(
    "SELECT tier FROM shipsite_plans WHERE client_ref=? AND status='active' LIMIT 1"
  ).bind(session.id).first();
  if (active?.tier) return json({ restored: false, plan: active.tier, reason: "already_active" }, 200);
  // Idempotent: the applied-event row is the lock, the same as the webhook grant.
  const applied = await env.DB.prepare(
    "INSERT INTO shipsite_applied_events (event_id, kind, created_at) VALUES (?, 'restore', ?)"
  ).bind(`restore:${session.id}:${order.id}`, new Date().toISOString()).run();
  if (!applied.meta?.changes) return json({ restored: false, plan: order.tier_id, reason: "already_restored" }, 200);
  await env.DB.prepare(
    "INSERT INTO shipsite_plans (client_ref, tier, status, current_period_end, created_at) VALUES (?, ?, 'active', NULL, ?)"
  ).bind(session.id, order.tier_id, new Date().toISOString()).run();
  return json({ restored: true, plan: order.tier_id }, 200);
}

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

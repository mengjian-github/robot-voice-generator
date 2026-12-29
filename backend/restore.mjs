// Guest-purchase restore (post-launch finding: [account access]). A guest buys
// with no account; the paid email is stored on the order at checkout return /
// webhook. Later, on any device, the same person signs in with Google; this
// handler matches the verified session email to the paid order's email
// server-side and grants the entitlement to the session. Nothing is granted
// from a return URL alone, and an unknown or unpaid order stays ungranted.

export async function sessionOf(request, env) {
  const jar = Object.fromEntries(
    (request.headers.get("cookie") || "").split(";").map((p) => p.split("=").map((s) => s.trim())).filter((p) => p[0])
      .map(([k, ...v]) => [k, decodeURIComponent(v.join("="))])
  );
  const token = jar.shipsite_session;
  if (!token) return null;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const row=await env.DB.prepare("SELECT id,user_sub,user_email,expires_at FROM shipsite_sessions WHERE token_hash=? LIMIT 1").bind(hash).first();
  if (!row) return null;
  const expires=typeof row.expires_at==="number" ? row.expires_at*(row.expires_at<1e12?1000:1) : Date.parse(row.expires_at);
  return expires>Date.now() ? row : null;
}

export async function handleRestore(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!env.DB) return json({ error: "store_unavailable" }, 503);
  const session = await sessionOf(request, env);
  if (!session?.id || !session.user_email) return json({ error: "sign_in_required" }, 401);
  const order = await env.DB.prepare(
    "SELECT o.id, o.tier_id, o.status FROM shipsite_orders o WHERE lower(trim(o.email))=lower(trim(?)) " +
    "AND o.status='paid' AND o.mode=? AND o.provider='stripe' AND o.period='one_time' " +
    "AND (o.session_id=? OR o.session_id LIKE 'rvv-%' OR EXISTS " +
    "(SELECT 1 FROM shipsite_sessions s WHERE s.id=o.session_id AND s.user_sub=? AND length(s.user_sub)>0)) " +
    "ORDER BY o.created_at DESC LIMIT 1"
  ).bind(session.user_email,env.SHIPSITE_ENVIRONMENT==="production"?"live":"test",session.id,session.user_sub).first();
  if (!order) return json({ restored: false, plan: null, reason: "no_paid_purchase_for_this_email" }, 200);
  const active = await env.DB.prepare(
    "SELECT tier FROM shipsite_plans WHERE client_ref=? AND status='active' LIMIT 1"
  ).bind(session.id).first();
  if (active?.tier) return json({ restored: false, plan: active.tier, reason: "already_active" }, 200);
  const result=await env.DB.prepare(
    "INSERT INTO shipsite_plans (client_ref,tier,status,current_period_end,order_id,created_at) SELECT ?,tier_id,'active',NULL,id,? FROM shipsite_orders WHERE id=? AND status='paid' AND NOT EXISTS (SELECT 1 FROM shipsite_plans WHERE client_ref=? AND order_id=?)"
  ).bind(session.id,new Date().toISOString(),order.id,session.id,order.id).run();
  if (!result.meta?.changes) return json({restored:false,plan:null,reason:"check_current_plan"},409);
  return json({ restored: true, plan: order.tier_id }, 200);
}

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

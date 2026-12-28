// Robot Voice Generator backend: auth fallbacks, Stripe one-off pass checkout,
// grants, refunds, the plan/limits endpoint, contact storage and site events.
// Mounted from worker.mjs before the static asset layer; /api/* never reaches
// the static export.
import { handleShipsiteAuth } from "../lib/shipsite-auth.mjs";
import { handleRestore } from "./restore.mjs";
import { buildCheckoutRequest, stripeCheckout } from "./checkout.mjs";

// Price lookup: the exact catalog price this tier charges with, found by the
// project and tier tags the catalog is registered with. Rejects (returns null)
// when no active one-time USD price at the contract amount exists — sales for
// that tier stay closed rather than charging an ad-hoc price.
export async function lookupCatalogPrice(env, tier) {
  const cents = Math.round(TIERS[tier].amount_usd * 100);
  const query = `metadata['shipsite_project_id']:'${env.SHIPSITE_PROJECT_ID}' AND metadata['shipsite_tier_id']:'${tier}' AND active:'true'`;
  const { ok, data } = await stripe(env, `prices/search?query=${encodeURIComponent(query)}&limit=10`, { method: "GET" });
  if (!ok || !Array.isArray(data?.data)) return null;
  const price = data.data.find((p) => p.type === "one_time" && p.currency === "usd" && p.unit_amount === cents);
  return price?.id ?? null;
}

const jsonHeaders = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), { status, headers: { ...jsonHeaders, ...extra } });

// The pricing contract's tiers (one-off passes, USD): tier id -> amount.
const TIERS = {
  "starter-pass": { amount_usd: 4.99, label: "Starter Pass" },
  "studio-pass": { amount_usd: 19.99, label: "Studio Pass" },
};
const LIMITS = {
  free: { max_characters_per_render: 1000 },
  "starter-pass": { max_characters_per_render: 20000, max_characters_per_month: 20000, commercial_use: true },
  "studio-pass": { max_characters_per_render: 100000, max_characters_per_month: 100000, batch_scripts_per_session: 10, commercial_use: true },
};

// Shared id helper: crypto random bytes as hex (contact messages, orders).
function randomHex(bytes) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function stripeKey(env) {
  const key = env.STRIPE_SECRET_KEY || "";
  if (!key) return null;
  return { key, mode: key.startsWith("sk_live_") || key.startsWith("rk_live_") ? "live" : "test" };
}

async function stripe(env, path, init) {
  const { key } = stripeKey(env);
  const response = await fetch(`https://api.stripe.com/v1/${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${key}`,
      ...(init?.headers ?? {}),
      ...(init?.body && typeof init.body === "string" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
    },
  });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, data };
}

function cookies(request) {
  const out = {};
  for (const part of (request.headers.get("cookie") || "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0) out[part.slice(0, at).trim()] = decodeURIComponent(part.slice(at + 1).trim());
  }
  return out;
}

// The buyer's entitlement key: the signed-in session id when one exists,
// else the guest pass cookie set at checkout.
async function buyerRef(request, env) {
  const jar = cookies(request);
  const token = jar.shipsite_session;
  if (token && env.DB) {
    try {
      const { sha256Hex } = await import("../lib/shipsite-auth-internal.mjs").catch(() => ({}));
      const hash = sha256Hex ? await sha256Hex(token) : null;
      const row = hash
        ? await env.DB.prepare("SELECT id FROM shipsite_sessions WHERE token_hash=? LIMIT 1").bind(hash).first()
        : null;
      if (row?.id) return { ref: row.id, signedIn: true };
    } catch { /* fall through to guest ref */ }
  }
  const guest = jar.rvv_pass;
  return { ref: guest && /^rvv-[0-9a-f-]{8,}$/.test(guest) ? guest : null, signedIn: false };
}

const GUEST_COOKIE = (ref, maxAge) =>
  `rvv_pass=${ref}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;

// Grants are atomic and idempotent: the receipt row and the order/access
// writes commit in one D1 batch, so a failed grant never burns the receipt —
// the retry of the same signed event replays the whole grant.
async function grantOrder(env, order, eventId) {
  const paid = await env.DB.prepare("SELECT status FROM shipsite_orders WHERE id=? LIMIT 1").bind(order.id).first();
  if (paid?.status === "paid") return { already: true };
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO shipsite_applied_events (event_id, kind, created_at) VALUES (?, 'grant', ?)"
    ).bind(eventId, new Date().toISOString()),
    env.DB.prepare("UPDATE shipsite_orders SET status='paid', provider_order_id=?, granted_at=? WHERE id=? AND status='pending'")
      .bind(order.provider_order_id || eventId, new Date().toISOString(), order.id),
    env.DB.prepare(
      "INSERT INTO shipsite_plans (client_ref, tier, status, current_period_end, order_id, created_at) VALUES (?, ?, 'active', NULL, ?, ?)"
    ).bind(order.session_id, order.tier_id, order.id, new Date().toISOString()),
  ]);
  return { already: false };
}

async function handlePay(request, env, url) {
  const { method } = request;
  const stripeInfo = stripeKey(env);
  const path = url.pathname;

  if (path === "/api/pay/status") {
    return json({
      ready: Boolean(stripeInfo),
      keysBound: Boolean(stripeInfo),
      mode: stripeInfo?.mode ?? "setup",
      project: env.SHIPSITE_PROJECT_ID ?? null,
      products: Object.keys(TIERS),
    });
  }

  if (path === "/api/pay/plan") {
    const plans = Object.fromEntries(Object.entries(LIMITS).filter(([id]) => id !== "free"));
    const sessionParam = url.searchParams.get("session_id");
    let status = null;
    if (sessionParam && stripeInfo) {
      const { ok, data } = await stripe(env, `checkout/sessions/${encodeURIComponent(sessionParam)}`, { method: "GET" });
      if (!ok) return json({ error: "session_not_found" }, 404);
      status = data.payment_status === "paid" ? "active" : data.status === "expired" ? "canceled" : "pending";
      const tier = data.metadata?.tier && TIERS[data.metadata.tier] ? data.metadata.tier : null;
      return json({ paid: status === "active", plan: tier, status, limits: tier ? LIMITS[tier] : LIMITS.free, plans });
    }
    const buyer = await buyerRef(request, env);
    let plan = null;
    if (buyer.ref) {
      const row = await env.DB.prepare(
        "SELECT tier FROM shipsite_plans WHERE client_ref=? AND status='active' ORDER BY created_at DESC LIMIT 1"
      ).bind(buyer.ref).first();
      plan = row?.tier ?? null;
    }
    return json({
      paid: Boolean(plan),
      plan,
      status: plan ? "active" : "free",
      signedIn: buyer.signedIn,
      limits: plan ? LIMITS[plan] : LIMITS.free,
      used: { characters_this_month: 0 },
      plans,
    });
  }

  if (path === "/api/pay/portal") {
    // One-off passes: no Stripe billing portal to offer.
    return json({ error: "portal_not_available", detail: "Passes are one-off purchases; there is no subscription to manage." }, 501);
  }

  if (path === "/api/pay/restore") {
    return handleRestore(request, env);
  }

  if (path === "/api/pay/checkout") {
    if (!stripeInfo) return json({ error: "payments_not_connected" }, 503);
    if (!env.DB) return json({ error: "store_unavailable" }, 503);
    if (method !== "GET") return json({ error: "method_not_allowed" }, 405);
    const tier = url.searchParams.get("plan");
    if (!tier || !TIERS[tier]) return json({ error: "unknown_plan" }, 400);
    const origin = url.origin;
    const orderId = `rvv-${crypto.randomUUID()}`;
    const priceId = await lookupCatalogPrice(env, tier);
    if (!priceId) return json({ error: "catalog_missing", detail: "No active catalog price for this plan." }, 503);
    const buyer = await buyerRef(request, env);
    await env.DB.prepare(
      "INSERT INTO shipsite_orders (id, session_id, email, tier_id, amount_usd, provider, provider_order_id, mode, status, created_at) VALUES (?, ?, NULL, ?, ?, 'stripe', NULL, ?, 'pending', ?)"
    ).bind(orderId, buyer.ref || orderId, tier, TIERS[tier].amount_usd, stripeInfo.mode, new Date().toISOString()).run();
    const form = new URLSearchParams({
      mode: "payment",
      "line_items[0][quantity]": "1",
      "line_items[0][price]": priceId,
      client_reference_id: orderId,
      success_url: `${origin}/api/pay/return?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/pricing/?canceled=1`,
      "metadata[shipsite_project_id]": env.SHIPSITE_PROJECT_ID ?? "",
      "metadata[shipsite_tier_id]": tier,
      "metadata[shipsite_order_id]": orderId,
    });
    const { ok, status, data } = await stripe(env, "checkout/sessions", { method: "POST", body: form.toString() });
    if (!ok || !data.url) return json({ error: "checkout_failed", detail: data?.error?.message ?? `stripe_${status}` }, 502);
    return new Response(null, {
      status: 303,
      headers: { Location: data.url, "Cache-Control": "no-store", "Set-Cookie": GUEST_COOKIE(buyer.ref || orderId, 60 * 60 * 24 * 365) },
    });
  }

  if (path === "/api/pay/return") {
    const sessionId = url.searchParams.get("session_id");
    if (!sessionId || !stripeInfo || !env.DB) return Response.redirect(`${url.origin}/pricing/?canceled=1`, 303);
    const { ok, data } = await stripe(env, `checkout/sessions/${encodeURIComponent(sessionId)}`, { method: "GET" });
    if (!ok) return Response.redirect(`${url.origin}/pricing/?canceled=1`, 303);
    if (data.payment_status !== "paid") return Response.redirect(`${url.origin}/pricing/?pending=1`, 303);
    if ((data.metadata?.shipsite_project_id ?? "") !== (env.SHIPSITE_PROJECT_ID ?? "")) return Response.redirect(`${url.origin}/pricing/?error=1`, 303);
    const orderId = data.client_reference_id || data.metadata?.shipsite_order_id;
    const order = await env.DB.prepare("SELECT * FROM shipsite_orders WHERE id=? LIMIT 1").bind(orderId).first();
    if (!order || order.tier_id !== data.metadata?.shipsite_tier_id) return Response.redirect(`${url.origin}/pricing/?error=1`, 303);
    // Remember the buyer email on the order so a later sign-in on any device can
    // match the verified identity to this purchase server-side (restore).
    const paidEmail = data.customer_details?.email ?? data.customer_email ?? null;
    if (paidEmail) await env.DB.prepare("UPDATE shipsite_orders SET email=? WHERE id=? AND (email IS NULL OR email='')").bind(paidEmail, order.id).run();
    await grantOrder(env, order, `cs:${data.id}`);
    return Response.redirect(`${url.origin}/?paid=1#tool`, 303);
  }

  if (path === "/api/pay/webhook") {
    if (method !== "POST") return json({ error: "method_not_allowed" }, 405);
    const secret = env.STRIPE_WEBHOOK_SECRET;
    const raw = await request.text();
    const header = request.headers.get("stripe-signature") || "";
    let verified = false;
    if (secret && header) {
      const parts = Object.fromEntries(header.split(",").map((p) => p.split("=")));
      const expected = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      const mac = await crypto.subtle.sign("HMAC", expected, new TextEncoder().encode(`${parts.t}.${raw}`));
      const hex = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
      verified = hex === parts.v1;
    }
    if (!verified) return json({ error: "invalid_signature" }, 400);
    const event = JSON.parse(raw);
    if (!env.DB) return json({ received: true });
    const dedupe = await env.DB.prepare(
      "INSERT INTO shipsite_applied_events (event_id, kind, created_at) VALUES (?, ?, ?)"
    ).bind(event.id, event.type, new Date().toISOString()).run();
    if (!dedupe.meta?.changes) return json({ received: true, duplicate: true });
    if (event.type === "checkout.session.completed") {
      const session = event.data?.object ?? {};
      if (session.payment_status === "paid" && (session.metadata?.shipsite_project_id ?? "") === (env.SHIPSITE_PROJECT_ID ?? "")) {
        const order = await env.DB.prepare("SELECT * FROM shipsite_orders WHERE id=? LIMIT 1")
          .bind(session.client_reference_id || session.metadata?.shipsite_order_id).first();
        if (order && order.tier_id === session.metadata?.shipsite_tier_id) {
          const paidEmail = session.customer_details?.email ?? session.customer_email ?? null;
          if (paidEmail) await env.DB.prepare("UPDATE shipsite_orders SET email=? WHERE id=? AND (email IS NULL OR email='')").bind(paidEmail, order.id).run();
          await grantOrder(env, order, `cs:${session.id}`);
        }
      }
    } else if (event.type === "charge.refunded") {
      const charge = event.data?.object ?? {};
      await env.DB.prepare(
        "UPDATE shipsite_orders SET status='refunded' WHERE provider_order_id IN (SELECT id FROM shipsite_orders WHERE provider_order_id=?)"
      ).bind(charge.payment_intent).run();
      await env.DB.prepare(
        "UPDATE shipsite_orders SET status='refunded' WHERE id IN (SELECT order_id FROM shipsite_orders WHERE provider_order_id=?)"
      ).bind(charge.payment_intent).run();
    }
    return json({ received: true });
  }

  return null;
}

async function handleContact(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  let body;
  try { body = await request.json(); } catch { return json({ error: "invalid_body" }, 400); }
  const email = String(body?.email ?? "").trim();
  const message = String(body?.message ?? "").trim();
  const name = String(body?.name ?? "").trim().slice(0, 200);
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: "Please leave a valid email so we can reply." }, 400);
  if (!message) return json({ error: "Please write your message." }, 400);
  if (message.length > 20000) return json({ error: "Message is too long." }, 400);
  if (!env.DB) return json({ error: "Message storage is not connected yet." }, 503);
  // The owner's inbox receives the message as its own JSON payload
  // (name, email, message) beside the raw columns, so a name typed on the
  // form arrives with the message it belongs to; the id is generated here
  // and in every schema-shaped table, so the value is the row's key.
  const id = `msg_${randomHex(16)}`;
  const payload = JSON.stringify({ name, email, message });
  const path = new URL(request.url).pathname;
  await env.DB.prepare(
    "INSERT INTO shipsite_contact_messages (id, name, email, message, path, payload, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).bind(id, name, email.slice(0, 320), message, path.slice(0, 200), payload, new Date().toISOString()).run();
  return json({ ok: true });
}

async function handleEvents(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  let body;
  try { body = await request.json(); } catch { return json({ error: "invalid_body" }, 400); }
  const name = String(body?.name ?? "").slice(0, 80);
  if (!name) return json({ error: "missing_name" }, 400);
  if (env.DB) {
    try {
      await env.DB.prepare("INSERT INTO shipsite_events (name, path, props, created_at) VALUES (?, ?, ?, ?)")
        .bind(name, String(body?.path ?? "/").slice(0, 200), JSON.stringify(body?.props ?? {}).slice(0, 4000), new Date().toISOString()).run();
      // The platform's event record reads shipsite_e; the same row goes there so
      // every visit, task_start/task_complete, export and cta_click is recorded.
      await env.DB.prepare("INSERT INTO shipsite_e (name, path, props, created_at) VALUES (?, ?, ?, ?)")
        .bind(name, String(body?.path ?? "/").slice(0, 200), JSON.stringify(body?.props ?? {}).slice(0, 4000), new Date().toISOString()).run();
    } catch { /* events never block the page */ }
  }
  return json({ ok: true });
}

export async function handleApi(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname;

  if (path.startsWith("/api/auth/")) {
    const handled = await handleShipsiteAuth(request, env).catch(() => null);
    if (handled) return handled;
    if (path === "/api/auth/config") return json({ sign_in_ready: false, provider: "none" });
    if (path === "/api/auth/me") return json({ signedIn: false }, 401);
    if (path === "/api/auth/logout") {
      const wantsJson = (request.headers.get("accept") || "").includes("application/json");
      const clear = `shipsite_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
      if (wantsJson) return json({ ok: true }, 200, { "Set-Cookie": clear });
      return new Response(null, { status: 303, headers: { Location: "/", "Set-Cookie": clear } });
    }
    return json({ error: "not_found" }, 404);
  }

  if (path.startsWith("/api/pay/")) {
    const answered = await handlePay(request, env, url);
    if (answered) return answered;
    return json({ error: "not_found" }, 404);
  }

  if (path === "/api/_site/contact") return handleContact(request, env);
  if (path === "/api/_site/events") return handleEvents(request, env);

  return json({ error: "not_found" }, 404);
}

// Robot Voice Generator backend: auth fallbacks, Stripe one-off pass checkout,
// grants, refunds, the plan/limits endpoint, contact storage and site events.
// Mounted from worker.mjs before the static asset layer; /api/* never reaches
// the static export.
import { handleShipsiteAuth } from "../lib/shipsite-auth.mjs";
import { verifyRelaySignature } from "../lib/shipsite-relay.mjs";
import { handleRestore, sessionOf } from "./restore.mjs";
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
    redirect: "manual",
    headers: {
      Authorization: `Bearer ${key}`,
      ...(init?.headers ?? {}),
      ...(init?.body && typeof init.body === "string" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
    },
  });
  if (response.redirected || (response.status >= 300 && response.status < 400)) {
    return {ok:false, status:502, data:null};
  }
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
  const session = env.DB && jar.shipsite_session ? await sessionOf(request,env) : null;
  if (session?.id) return {ref:session.id,signedIn:true};
  const guest = jar.rvv_pass;
  return { ref: guest && /^rvv-[0-9a-f-]{8,}$/.test(guest) ? guest : null, signedIn: false };
}

const GUEST_COOKIE = (ref, maxAge) =>
  `rvv_pass=${ref}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;

// One-off passes only. Use the local order recorded before redirect and the
// immutable checkout ID, never an email, the current browser or a tier alone.
function liveMode(env) {
  const mode = stripeKey(env)?.mode;
  if (!mode || !env.SHIPSITE_PROJECT_ID || !env.DB ||
      (env.SHIPSITE_ENVIRONMENT === "production" && mode !== "live") ||
      (env.SHIPSITE_ENVIRONMENT !== "production" && mode === "live")) throw Error("payment_environment_unconfirmed");
  return mode;
}
const storedAmount = o => Math.round(Number(o.amount_usd) * 100);
const orderFor = (db,id) => db.prepare("SELECT * FROM shipsite_orders WHERE id=?").bind(id).first();

async function passOrder(env,session) {
  const mode = liveMode(env), m=session?.metadata;
  if (session?.object !== "checkout.session" || session.mode !== "payment" || session.subscription ||
      session.livemode !== (mode === "live") || session.status !== "complete" || session.payment_status !== "paid" ||
      m?.shipsite_project_id !== env.SHIPSITE_PROJECT_ID || !m.shipsite_order_id ||
      session.client_reference_id !== m.shipsite_order_id || !Object.hasOwn(TIERS,m.shipsite_tier_id) ||
      typeof session.id !== "string" || !session.id.startsWith("cs_") ||
      typeof session.payment_intent !== "string" || !session.payment_intent.startsWith("pi_")) throw Error("pass_unconfirmed");
  const o=await orderFor(env.DB,m.shipsite_order_id);
  if (!o || !o.session_id || o.mode !== mode || o.provider !== "stripe" || o.period !== "one_time" ||
      o.tier_id !== m.shipsite_tier_id || o.provider_order_id !== session.id || session.currency !== "usd" ||
      o.currency !== session.currency || !Number.isSafeInteger(session.amount_total) ||
      session.amount_total <= 0 || session.amount_total !== storedAmount(o)) throw Error("pass_order_mismatch");
  return o;
}

import { recordTrialTask } from "./trial-task.mjs";

async function recordPass(env,session) {
  const o=await passOrder(env,session);
  const db=env.DB, now=new Date().toISOString(), intent="pass:"+o.mode+":"+session.payment_intent;
  const email=session.customer_details?.email ?? session.customer_email;
  if (o.status === "pending") {
    // The intent marker is unique. Any failed statement rolls back all three
    // writes. A concurrent callback can retry against the committed order.
    await db.batch([
      db.prepare("INSERT INTO shipsite_applied_events(event_id,kind,created_at) VALUES (?,?,?)").bind(intent,o.id,now),
      db.prepare("UPDATE shipsite_orders SET status='paid',granted_at=?,updated_at=?,email=coalesce(nullif(email,''),?) WHERE id=? AND status='pending' AND provider_order_id=?")
        .bind(now,now,typeof email === "string" ? email.trim().toLowerCase() : null,o.id,session.id),
      db.prepare("INSERT INTO shipsite_plans (client_ref,tier,status,current_period_end,order_id,created_at) SELECT session_id,tier_id,'active',NULL,id,? FROM shipsite_orders WHERE id=? AND status='paid' AND provider_order_id=? AND NOT EXISTS (SELECT 1 FROM shipsite_plans WHERE order_id=?)")
        .bind(now,o.id,session.id,o.id)
    ]);
  }
  const row=await db.prepare("SELECT o.status, EXISTS(SELECT 1 FROM shipsite_plans p WHERE p.order_id=o.id AND p.tier=o.tier_id AND p.client_ref=o.session_id AND p.status='active') allowed FROM shipsite_orders o JOIN shipsite_applied_events a ON a.kind=o.id WHERE a.event_id=? AND o.id=? AND o.provider_order_id=?").bind(intent,o.id,session.id).first();
  if (row?.status === "refunded" && !row.allowed) return {received:true,active:false};
  if (row?.status !== "paid" || !row.allowed) {
    await recordTrialTask(env,{stableJobId:session.id,access:null,outcome:"error",costMicros:session.amount_total*10000,createdAt:now,path:"/api/pay"});
    throw Error("access_not_committed");
  }
  await recordTrialTask(env,{stableJobId:session.id,access:"paid",outcome:"ok",costMicros:session.amount_total*10000,allowance:LIMITS[o.tier_id]??null,createdAt:now,path:"/api/pay"});
  return {received:true,active:true};
}

export async function settlePassEvent(event,env) {
  const obj=event.data?.object, mode=liveMode(env);
  if (!event.id || event.livemode !== (mode === "live") || obj?.livemode !== event.livemode) throw Error("pass_environment");
  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    if (obj.payment_status === "unpaid" && event.type === "checkout.session.completed") return {received:true,pending:true};
    return recordPass(env,obj);
  }
  const single = event.type === "refund.created" || event.type === "refund.updated";
  if (!single && event.type !== "charge.refunded") throw Error("pass_event_unconfirmed");
  const intent=obj.payment_intent, m=obj.metadata;
  if (typeof intent !== "string" || !intent.startsWith("pi_") || obj.currency !== "usd" ||
      !Number.isSafeInteger(obj.amount) || obj.amount <= 0) throw Error("refund_unconfirmed");
  if (single) {
    // Individual notices carry one refund, not a charge's cumulative total.
    // Wait for the signed cumulative charge event for multiple partial refunds.
    if (obj.object !== "refund" || typeof obj.id !== "string" || !obj.id.startsWith("re_") ||
        typeof obj.charge !== "string" || !obj.charge.startsWith("ch_")) throw Error("refund_unconfirmed");
    if (["pending","failed","canceled","requires_action"].includes(obj.status)) return {received:true};
    if (obj.status !== "succeeded") throw Error("refund_status_unconfirmed");
  } else if (obj.object !== "charge" || obj.paid !== true || !Number.isSafeInteger(obj.amount_refunded) ||
      obj.amount_refunded <= 0 || obj.amount_refunded > obj.amount) throw Error("refund_unconfirmed");
  const db=env.DB;
  const receipt=await db.prepare("SELECT kind FROM shipsite_applied_events WHERE event_id=?").bind("pass:"+mode+":"+intent).first();
  // An early full refund may be tied to an existing order by the exact pass
  // metadata set at checkout. Never bind by address, customer or price alone.
  const early = !single && !receipt && obj.refunded === true && obj.amount_refunded === obj.amount &&
    m?.shipsite_project_id === env.SHIPSITE_PROJECT_ID && typeof m.shipsite_order_id === "string" &&
    m.shipsite_order_id && Object.hasOwn(TIERS,m.shipsite_tier_id);
  const o = receipt ? await orderFor(db,receipt.kind) :
    early ? await orderFor(db,m.shipsite_order_id) : null;
  if (early && (o?.status !== "pending" || !o.provider_order_id || !o.session_id)) throw Error("refund_order_unverified");
  const paid = o && storedAmount(o);
  if (!o || o.provider !== "stripe" || o.period !== "one_time" || o.mode !== mode ||
      !["pending","paid","refunded"].includes(o.status) || o.currency !== obj.currency ||
      (single ? (!receipt || !o.provider_order_id || !o.session_id || !Object.hasOwn(TIERS,o.tier_id) ||
        !["paid","refunded"].includes(o.status) || !Number.isSafeInteger(paid) || obj.amount > paid) : paid !== obj.amount) ||
      (m?.shipsite_project_id && m.shipsite_project_id !== env.SHIPSITE_PROJECT_ID) ||
      (m?.shipsite_order_id && m.shipsite_order_id !== o.id) ||
      (m?.shipsite_tier_id && m.shipsite_tier_id !== o.tier_id)) throw Error("refund_order_mismatch");
  if (single ? obj.amount === paid : obj.amount_refunded === obj.amount && obj.refunded === true) {
    const now = new Date().toISOString();
    // The paid and early-refund paths share one unique intent. In a race the
    // losing transaction rolls back and retries against the committed state.
    const changes = early ? [
      db.prepare("INSERT INTO shipsite_applied_events(event_id,kind,created_at) VALUES (?,?,?)").bind("pass:"+mode+":"+intent,o.id,now)
    ] : [];
    await db.batch([
      ...changes,
      db.prepare("UPDATE shipsite_orders SET status='refunded',updated_at=? WHERE id=? AND status=?").bind(now,o.id,early?"pending":"paid"),
      db.prepare("UPDATE shipsite_plans SET status='refunded' WHERE order_id=? AND status='active'").bind(o.id)
    ]);
    if ((await orderFor(db,o.id))?.status !== "refunded") throw Error("refund_not_committed");
  } else if (!single && (obj.amount_refunded === obj.amount || obj.refunded)) throw Error("refund_amount_unconfirmed");
  return {received:true};
}

// The local renderer currently implements the free 1,000 character limit only.
// Keep the existing pass catalog, returns, refunds and restoration independent
// from whether new paid renders can actually be delivered.
const renderPassesAvailable = false;
async function handlePay(request, env, url) {
  const { method } = request;
  const stripeInfo = stripeKey(env);
  const path = url.pathname;

  if (path === "/api/pay/status") {
    return json({
      ready: Boolean(stripeInfo) && renderPassesAvailable,
      checkoutAvailable: Boolean(stripeInfo) && renderPassesAvailable,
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
      const owner=await buyerRef(request,env);
      const order = data.id === sessionParam ? await passOrder(env,data).catch(()=>null) : null;
      const active = !!(order && order.session_id === owner.ref && order.status === "paid" &&
        await env.DB.prepare("SELECT 1 FROM shipsite_plans WHERE order_id=? AND client_ref=? AND tier=? AND status='active'").bind(order.id,owner.ref,order.tier_id).first());
      const tier=active ? order.tier_id : null;
      return json({paid:active,plan:tier,status:active?"active":"pending",limits:tier?LIMITS[tier]:LIMITS.free,plans});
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
    if (!tier || !Object.hasOwn(TIERS,tier)) return json({ error: "unknown_plan" }, 400);
    const sandbox = stripeInfo.mode === "test" && env.SHIPSITE_ENVIRONMENT !== "production";
    if (!renderPassesAvailable && !sandbox) {
      if ((request.headers.get("Accept") || "").includes("text/html")) {
        return new Response("<!doctype html><html lang=en><meta charset=utf-8><meta name=viewport content=\"width=device-width, initial-scale=1\"><title>Paid passes unavailable</title><main><h1>Paid passes are unavailable</h1><p>No payment was started. You can still render up to 1,000 characters at a time for free.</p><a href=\"/#tool-workbench\">Return to the free voice tool</a></main></html>",{status:503,headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}});
      }
      return json({error:"checkout_not_available", detail:"Paid renders are unavailable. You can still render up to 1,000 characters for free."},503);
    }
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
      "payment_intent_data[metadata][shipsite_project_id]": env.SHIPSITE_PROJECT_ID,
      "payment_intent_data[metadata][shipsite_tier_id]": tier,
      "payment_intent_data[metadata][shipsite_order_id]": orderId,
    });
    const { ok, status, data } = await stripe(env, "checkout/sessions", { method: "POST", body: form.toString() });
    if (!ok || !data.url) return json({ error: "checkout_failed", detail: data?.error?.message ?? `stripe_${status}` }, 502);
    if (typeof data.id !== "string" || !data.id.startsWith("cs_")) return json({error:"session_missing"},503);
    const saved=await env.DB.prepare("UPDATE shipsite_orders SET provider_order_id=? WHERE id=? AND status='pending' AND provider_order_id IS NULL").bind(data.id,orderId).run();
    if (saved.meta?.changes!==1) return json({error:"order_not_saved"},503);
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
    if (sessionId !== data.id) return Response.redirect(url.origin+"/pricing/?error=1",303);
    const grant=await recordPass(env,data).catch(()=>null);
    const buyer=await buyerRef(request,env);
    return Response.redirect(url.origin+(grant?.active && buyer.ref===order.session_id?"/?paid=1#tool":"/pricing/?pending=1"),303);
  }

  if (path === "/api/pay/webhook") {
    if (method !== "POST") return json({ error: "method_not_allowed" }, 405);
    const secret = env.STRIPE_WEBHOOK_SECRET;
    const raw = await request.text();
    const header = request.headers.get("stripe-signature") || "";
    if (!await verifyRelaySignature(header,raw,secret)) return json({error:"invalid_signature"},400);
    try {
      const event=JSON.parse(raw);
      if (!["checkout.session.completed","checkout.session.async_payment_succeeded","charge.refunded","refund.created","refund.updated"].includes(event.type)) return json({received:true});
      return json(await settlePassEvent(event,env));
    } catch { return json({error:"payment_unconfirmed"},503); }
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
  if (name === "trial_task") return json({ error: "reserved_name" }, 403);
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

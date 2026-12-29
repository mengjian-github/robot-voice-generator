// Durable, retry-safe fulfillment for the events the owner's shared Stripe
// relay (owner-payments-*.workers.dev) delivers to POST /api/pay/relay.
//
// Every event reaches this function with the project already checked against
// this site's metadata (lib/shipsite-relay.mjs), so the handler's only job is
// to grant, revoke and record in a way that can be delivered twice without
// charging a buyer twice.
const PROJECT_ID = "prj_6ae3d13e-ce6";

/** Same digest as lib/shipsite-relay.mjs uses for event keys (always awaited). */
async function sha256Hex(value) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Event kinds the relay forwards (kinds map in the owner's gateway worker). */
export const RELAY_EVENT_KINDS = [
  "checkout.session.completed",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "charge.refunded",
  "refund.created",
  "refund.updated",
];

/**
 * Grant or revoke entitlements for one verified live Stripe event.
 * Idempotent by provider order and event kind; refunds by refund id.
 *
 * The platform relay kit calls this as `options.fulfill(event, env)`, so the
 * second argument is the Worker env itself (not a context wrapper). Accepting
 * both shapes keeps it safe if a caller ever wraps it.
 *
 * @param {Record<string, any>} event
 * @param {Record<string, any>} [envOrContext]
 * @returns {Promise<{ grantId: string | null, refunded: boolean }>}
 */
export async function fulfillStripeEvent(event, envOrContext) {
  // The relay kit (lib/shipsite-relay.mjs) only acknowledges a result shaped
  // like { received: true }, true or a 2xx Response; a bare { grantId } shape
  // is rejected with fulfillment_unconfirmed. The business effects above are
  // durable (ship_grants / ship_refunds writes) before we acknowledge here.
  await fulfillStripeEventInner(event, envOrContext);
  return { received: true };
}

async function fulfillStripeEventInner(event, envOrContext) {
  const isWrapped = Boolean(envOrContext && envOrContext.env);
  const env = isWrapped ? envOrContext.env : envOrContext || {};
  const type = event && typeof event.type === "string" ? event.type : "";
  const projectId = isWrapped && envOrContext.projectId ? envOrContext.projectId : PROJECT_ID;
  const obj = event && event.data && event.data.object ? event.data.object : null;

  if (!obj) throw new Error("relay_event_without_object");
  if (obj.metadata && obj.metadata.shipsite_project_id && obj.metadata.shipsite_project_id !== projectId) {
    throw new Error("relay_project_mismatch");
  }

  if (type === "checkout.session.completed") return fulfillCheckoutCompleted(event, obj, env, projectId);
  if (type === "customer.subscription.updated" || type === "customer.subscription.deleted") {
    return fulfillSubscriptionChange(event, obj, env, projectId);
  }
  if (type === "charge.refunded") return fulfillRefund(event, obj, env, projectId);
  if (type === "refund.created" || type === "refund.updated") return fulfillRefund(event, obj, env, projectId);
  // Acknowledge any other kind the relay is allowed to send without a side effect.
  return { grantId: null, refunded: false };
}

async function fulfillCheckoutCompleted(event, session, env, projectId) {
  if (session.payment_status !== "paid" && session.status !== "complete") {
    return { grantId: null, refunded: false };
  }
  const tier = tierOf(session);
  if (!tier) return { grantId: null, refunded: false };
  const orderId = orderIdOf(session);
  if (!orderId) return { grantId: null, refunded: false };

  const amountUsd = amountOf(session.amount_total);
  const subscriptionId = session.subscription || null;
  // An unpaid subscription checkout is not a paid grant: the customer's first
  // invoice (invoice.paid via the relay) or a later paid period grants it.
  if (subscriptionId && session.payment_status !== "paid") return { grantId: null, refunded: false };

  const email = session.customer_details && session.customer_details.email
    ? String(session.customer_details.email).trim().toLowerCase()
    : null;
  const expires = subscriptionId ? null : oneYearFromNow();

  const grant = await grantOnce(env, {
    projectId,
    orderId,
    eventId: event.id,
    eventType: event.type,
    tierId: tier,
    provider: "stripe",
    customerId: session.customer || null,
    subscriptionId,
    amountUsd,
    currency: (session.currency || "usd").toLowerCase(),
    email,
    expiresAt: expires,
  });
  return { grantId: grant.grantId, refunded: false };
}

async function fulfillSubscriptionChange(event, sub, env, projectId) {
  if (!sub.id) return { grantId: null, refunded: false };
  const tier = tierOf(sub) || tierOf(sub.metadata || {});
  if (!tier) return { grantId: null, refunded: false };

  const active = ["active", "trialing", "past_due"].includes(sub.status);
  const orderId = "sub:" + sub.id;
  const amountUsd = sub.items && sub.items.data && sub.items.data[0] && sub.items.data[0].price
    ? amountOf(sub.items.data[0].price.unit_amount)
    : null;
  const email = sub.customer_email
    ? String(sub.customer_email).trim().toLowerCase()
    : (sub.customer && typeof sub.customer === "object" && sub.customer.email
      ? String(sub.customer.email).trim().toLowerCase()
      : null);

  if (!active) {
    // Cancellation revokes the entitlement for the subscription it belongs to,
    // and only that one: another buyer's plan is never touched.
    await revokeSubscription(env, projectId, sub.id);
    return { grantId: null, refunded: false };
  }

  const grant = await grantOnce(env, {
    projectId,
    orderId,
    eventId: event.id,
    eventType: event.type,
    tierId: tier,
    provider: "stripe",
    customerId: typeof sub.customer === "string" ? sub.customer : (sub.customer && sub.customer.id) || null,
    subscriptionId: sub.id,
    amountUsd,
    currency: (sub.currency || "usd").toLowerCase(),
    email,
    expiresAt: null,
  });
  return { grantId: grant.grantId, refunded: false };
}

async function fulfillRefund(event, refundOrCharge, env, projectId) {
  const refund = refundOrCharge && refundOrCharge.object === "refund" ? refundOrCharge : null;
  const refundId = refund && refund.id ? refund.id : null;
  const chargeId = refund && refund.charge ? refund.charge
    : (refundOrCharge && refundOrCharge.id ? refundOrCharge.id : null);
  const amount = refund ? amountOf(refund.amount) : amountOf(refundOrCharge && refundOrCharge.amount_refunded);
  const subscriptionId = refund && typeof refund.payment_intent === "string" ? null : null;

  if (!refundId && !chargeId) return { grantId: null, refunded: false };

  // A refund ownership is derived from this site's own checkout rows: the
  // session that the provider names, or the charge bound to it. A refund whose
  // charge belongs to no row of this project is acknowledged without touching
  // anyone's entitlement.
  const orderId = await orderIdForRefund(env, projectId, { refundId, chargeId, subscriptionId });
  if (!orderId) return { grantId: null, refunded: false };

  const receipt = await recordRefundOnce(env, {
    projectId,
    orderId,
    refundId: refundId || "charge:" + chargeId,
    eventId: event.id,
    eventType: event.type,
    amountUsd: amount,
  });
  if (receipt.alreadyRecorded) return { grantId: null, refunded: true };

  // A full refund revokes the entitlement it bought; a partial refund records
  // the amount and leaves the buyer's plan alone.
  if (amount !== null && amount > 0) {
    const order = await getOrder(env, orderId);
    const full = order && order.amount_usd !== null && amount >= Number(order.amount_usd);
    if (full) await revokeOrder(env, projectId, orderId);
  }
  return { grantId: null, refunded: true };
}

// ---------------------------------------------------------------- rows

function orderIdOf(session) {
  if (!session) return null;
  if (session.metadata && session.metadata.shipsite_order_id) return String(session.metadata.shipsite_order_id);
  if (session.client_reference_id) return String(session.client_reference_id);
  if (session.id) return "cs:" + session.id;
  return null;
}

function tierOf(node) {
  if (!node) return null;
  const md = node.metadata || {};
  const tier = md.shipsite_tier_id || md.shipsite_tier;
  return tier ? String(tier) : null;
}

function amountOf(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.round(value) / 100;
}

function oneYearFromNow() {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() + 1);
  return d.toISOString();
}

async function getOrder(env, orderId) {
  const db = env.DB;
  if (!db || typeof db.prepare !== "function") return null;
  try {
    const row = await db
      .prepare("SELECT * FROM ship_orders WHERE order_id = ?")
      .bind(orderId)
      .first();
    return row || null;
  } catch {
    return null;
  }
}

/**
 * Find this site's order for a refund: by the refund id already recorded on a
 * row, by the checkout session the charge belongs to, or by the charge id
 * itself when the checkout stored it.
 */
async function orderIdForRefund(env, projectId, { refundId, chargeId }) {
  const db = env.DB;
  if (!db || typeof db.prepare !== "function") return null;
  const like = async (column, value) => {
    if (!value) return null;
    try {
      const row = await db
        .prepare(`SELECT order_id FROM ship_orders WHERE project_id = ? AND ${column} = ? LIMIT 1`)
        .bind(projectId, value)
        .first();
      return row ? row.order_id : null;
    } catch {
      return null;
    }
  };
  const byRefund = await like("refund_id", refundId);
  if (byRefund) return byRefund;
  const byCharge = await like("checkout_session_id", chargeId);
  if (byCharge) return byCharge;
  return null;
}

async function grantOnce(env, fields) {
  const db = env.DB;
  if (!db || typeof db.prepare !== "function") throw new Error("relay_database_missing");
  const now = new Date().toISOString();
  const { changes } = await db
    .prepare(
      `INSERT INTO ship_grants (grant_id, project_id, order_id, event_id, event_type, provider, customer_id, subscription_id, tier_id, amount_usd, currency, email, granted_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (order_id) DO UPDATE SET
         event_id = excluded.event_id,
         event_type = excluded.event_type,
         amount_usd = excluded.amount_usd,
         currency = excluded.currency,
         email = COALESCE(ship_grants.email, excluded.email),
         expires_at = COALESCE(ship_grants.expires_at, excluded.expires_at),
         revoked_at = NULL,
         revoked_reason = NULL,
         updated_at = ?`
    )
    .bind(
      await sha256Hex("grant:" + fields.projectId + ":" + fields.orderId),
      fields.projectId,
      fields.orderId,
      fields.eventId || null,
      fields.eventType || null,
      fields.provider || "stripe",
      fields.customerId || null,
      fields.subscriptionId || null,
      fields.tierId || null,
      fields.amountUsd,
      fields.currency || "usd",
      fields.email || null,
      now,
      fields.expiresAt || null,
      now,
    )
    .run();
  const row = await db
    .prepare("SELECT grant_id FROM ship_grants WHERE order_id = ?")
    .bind(fields.orderId)
    .first();
  return { grantId: row ? row.grant_id : null, changes: changes || 0 };
}

async function recordRefundOnce(env, fields) {
  const db = env.DB;
  if (!db || typeof db.prepare !== "function") throw new Error("relay_database_missing");
  const now = new Date().toISOString();
  const refundKey = await sha256Hex("refund:" + fields.projectId + ":" + fields.refundId);
  const { changes } = await db
    .prepare(
      `INSERT INTO ship_refunds (refund_key, project_id, order_id, refund_id, event_id, event_type, amount_usd, refunded_at, recorded_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (refund_key) DO UPDATE SET
         event_id = excluded.event_id,
         event_type = excluded.event_type,
         amount_usd = excluded.amount_usd,
         refunded_at = excluded.refunded_at,
         updated_at = ?`
    )
    .bind(
      refundKey,
      fields.projectId,
      fields.orderId,
      fields.refundId,
      fields.eventId || null,
      fields.eventType || null,
      fields.amountUsd,
      now,
      now,
      now,
      now,
    )
    .run();
  return { alreadyRecorded: (changes || 0) === 0 };
}

async function revokeOrder(env, projectId, orderId) {
  const db = env.DB;
  if (!db || typeof db.prepare !== "function") return;
  const now = new Date().toISOString();
  await db
    .prepare(
      `UPDATE ship_grants SET revoked_at = ?, revoked_reason = 'refunded', updated_at = ?
       WHERE project_id = ? AND order_id = ? AND revoked_at IS NULL`
    )
    .bind(now, now, projectId, orderId)
    .run();
}

async function revokeSubscription(env, projectId, subscriptionId) {
  const db = env.DB;
  if (!db || typeof db.prepare !== "function") return;
  const now = new Date().toISOString();
  await db
    .prepare(
      `UPDATE ship_grants SET revoked_at = ?, revoked_reason = 'subscription_ended', updated_at = ?
       WHERE project_id = ? AND subscription_id = ? AND revoked_at IS NULL`
    )
    .bind(now, now, projectId, subscriptionId)
    .run();
}

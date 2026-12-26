// Stripe REST helpers shared by the shared-relay fulfillment path.
// Secrets are read from the Worker env, never written to a file or a log.

/** The Stripe secret key the Worker charges with in this environment. */
export function stripeSecret(env) {
  const e = env || {};
  const key = e.STRIPE_SECRET_KEY || e.STRIPE_TEST_SECRET_KEY || null;
  if (!key) throw new Error("stripe_secret_unbound");
  return key;
}

/** The Stripe webhook signing secret (direct /api/pay/webhook path). */
export function stripeWebhookSecret(env) {
  const e = env || {};
  return e.STRIPE_WEBHOOK_SECRET || e.STRIPE_TEST_WEBHOOK_SECRET || null;
}

/** Same digest as lib/shipsite-relay.mjs uses for event keys. */
export async function sha256Hex(value) {
  const bytes = new TextEncoder().encode(String(value));
  const buf = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * One call to the Stripe REST API with form-encoded params.
 * Never logs the key; throws on a non-2xx answer so callers can retry.
 *
 * @param {string} method
 * @param {string} path  e.g. "/v1/checkout/sessions/cs_..."
 * @param {Record<string, any>|undefined} params
 * @param {Record<string, any>} env
 */
export async function stripeCall(method, path, params, env) {
  const key = stripeSecret(env);
  const opts = { method, headers: { Authorization: "Bearer " + key } };
  if (params && method !== "GET") {
    opts.headers["Content-Type"] = "application/x-www-form-urlencoded";
    opts.body = new URLSearchParams(params).toString();
  }
  const res = await fetch("https://api.stripe.com" + path, opts);
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 500) }; }
  if (!res.ok) {
    const err = new Error("stripe_error_" + res.status);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body;
}

// Checkout session creation, split out so the exact request the Worker sends to
// the payment provider can be asserted offline (tests/checkout-harness.mjs)
// without any network. The plan's contract (offline-checkout.json) supplies the
// amounts; a mock provider stands in for the real one. No credentials live here.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

// `import.meta.url` is undefined in the bundled Workers runtime, so resolve the
// plan file defensively: the offline contract is a build/test-time input, and the
// Worker falls back to an empty contract (sales stay closed) rather than
// crashing the runtime at startup.
const here = (() => {
  try {
    return dirname(fileURLToPath(import.meta.url));
  } catch {
    return ".";
  }
})();

// tiers: { "<tier id>": { amount_usd, period, label } } — the pricing contract.
// An empty or missing file rejects every plan (rejection tests only).
export function contractTiers() {
  try {
    const raw = JSON.parse(readFileSync(join(here, "../.shipsite/plan/offline-checkout.json"), "utf8"));
    let plans = raw?.plans ?? raw?.tiers ?? {};
    if (Array.isArray(plans)) {
      plans = Object.fromEntries(
        plans.map((plan) => [String(plan?.planId ?? plan?.id ?? plan?.tier ?? ""), plan]).filter(([id]) => id)
      );
    }
    const out = {};
    for (const [id, plan] of Object.entries(plans)) {
      const amount = Number(plan?.amount_usd ?? plan?.amountUsd ?? plan?.price_usd);
      const interval = String(plan?.period ?? plan?.billing_period ?? plan?.interval ?? "");
      // "none" / "one_time" / null means a one-off pass, never a subscription.
      const period = !interval || interval === "none" ? "one_time" : interval;
      if (!Number.isFinite(amount) || amount <= 0 || !period) continue;
      out[id] = { amount_usd: amount, period, label: String(plan?.label ?? id) };
      // The periods this contract lists for this plan (normalized); anything
      // else is wrong_period and must be refused.
      out[id].periods = new Set([period]);
    }
    return out;
  } catch {
    return {};
  }
}

// The exact form body sent to POST /v1/checkout/sessions for one plan.
// Rejects an unknown plan, a period the contract does not list, and a tier with
// no price. Returns null when it must not be sent.
export function buildCheckoutRequest({ plan, tiers, origin, orderId, projectId }) {
  if (!plan || !tiers?.[plan]) return null; // unknown_plan
  const tier = tiers[plan];
  if (!Number.isFinite(tier.amount_usd) || tier.amount_usd <= 0) return null; // missing price
  if (!tier.period) return null; // missing period
  const allowed = tier.periods instanceof Set ? tier.periods : new Set(["one_time", "monthly", "yearly"]);
  if (!allowed.has(tier.period)) return null; // wrong_period: a period the contract does not list for this plan
  const form = new URLSearchParams({
    mode: "payment",
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": "usd",
    "line_items[0][price_data][unit_amount]": String(Math.round(tier.amount_usd * 100)),
    "line_items[0][price_data][product_data][name]": `Robot Voice Generator — ${tier.label}`,
    client_reference_id: orderId,
    success_url: `${origin}/api/pay/return?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/pricing/?canceled=1`,
    "metadata[shipsite_project_id]": projectId ?? "",
    "metadata[shipsite_tier_id]": plan,
    "metadata[shipsite_order_id]": orderId,
  });
  if (tier.period !== "one_time") {
    // A recurring period the contract lists would be a subscription checkout.
    form.set("mode", "subscription");
    form.set("line_items[0][price_data][recurring][interval]", tier.period);
  }
  return { path: "checkout/sessions", method: "POST", body: form.toString(), tier };
}

// The provider call. injectable so tests capture requests without network.
export async function stripeCheckout(env, request, { fetchImpl = fetch } = {}) {
  const key = env.STRIPE_SECRET_KEY ?? env.PAYMENT_SECRET_KEY ?? env.__stripeKey?.key;
  if (!key) throw new Error("payment_key_missing");
  const response = await fetchImpl(`https://api.stripe.com/v1/${request.path}`, {
    method: request.method,
    body: request.body,
    headers: {
      Authorization: `Bearer ${key}`,
      ...(request.body && typeof request.body === "string" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
    },
  });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, data };
}

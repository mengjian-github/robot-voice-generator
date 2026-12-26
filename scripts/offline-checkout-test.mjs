// Post-launch [account access]: the exact request the site's Worker sends to the
// payment provider, asserted against the plan's approved contract
// (.shipsite/plan/offline-checkout.json) with a mock provider that captures
// requests without any network. Covers the exact mapping each approved plan
// must produce and every rejection the contract lists (missing price, unknown
// plan, wrong period). No credentials, no hosted checkout, no network.
// Run: node scripts/offline-checkout-test.mjs
import { readFileSync } from "node:fs";
import { buildCheckoutRequest, contractTiers, stripeCheckout } from "../backend/checkout.mjs";

const contract = JSON.parse(readFileSync(new URL("../.shipsite/plan/offline-checkout.json", import.meta.url), "utf8"));
const tiers = contractTiers();

let passed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`ok  ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}: ${error.message}`);
    process.exitCode = 1;
  }
}
function equal(actual, expected, message) {
  if (actual !== expected) throw new Error(`${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

async function main() {
  // --- Exact mapping for every approved plan --------------------------------
  const origin = "https://robot-voice-generator.test";
  const raw = contract?.plans ?? [];
  const list = Array.isArray(raw)
    ? raw
    : Object.entries(raw).map(([planId, p]) => ({ planId, ...p }));

  for (const plan of list) {
    const planId = plan.planId ?? plan.id;
    const amount = Number(plan.amount_usd ?? plan.amountUsd ?? plan.price_usd);
    const period = String(plan.period ?? plan.billing_period ?? plan.interval ?? "none");
    await check(`mapping ${planId}`, () => {
      const req = buildCheckoutRequest({ plan: planId, tiers, origin, orderId: `order_${planId}`, projectId: "proj_test" });
      if (!req) throw new Error("checkout request was refused");
      equal(req.method, "POST", "method");
      equal(req.path, "checkout/sessions", "provider path");
      const body = new URLSearchParams(req.body);
      // Stripe form: one line item, usd, unit amount in cents, exact plan name.
      equal(body.get("line_items[0][quantity]"), "1", "quantity");
      equal(body.get("line_items[0][price_data][currency]"), "usd", "currency");
      equal(body.get("line_items[0][price_data][unit_amount]"), String(Math.round(amount * 100)), "unit_amount in cents");
      equal(body.get("line_items[0][price_data][product_data][name]"), `Robot Voice Generator — ${planId}`, "product name");
      equal(body.get("client_reference_id"), `order_${planId}`, "order bound as client reference");
      equal(body.get("success_url"), `${origin}/api/pay/return?session_id={CHECKOUT_SESSION_ID}`, "success_url");
      equal(body.get("cancel_url"), `${origin}/pricing/?canceled=1`, "cancel_url");
      equal(body.get("metadata[project]"), "proj_test", "project metadata");
      equal(body.get("metadata[tier]"), planId, "tier metadata");
      equal(body.get("metadata[order_id]"), `order_${planId}`, "order_id metadata");
      // A one-off pass is a payment checkout, never a subscription.
      equal(body.get("mode"), period === "none" || period === "" || period === "one_time" ? "payment" : "subscription", "mode for a one-time pass");
      equal(body.get("line_items[0][price_data][recurring][interval]"), null, "no recurring interval on a one-time pass");
    });
  }

  // --- Mock provider: capture the request, no network ------------------------
  const captured = [];
  const mockFetch = async (url, init) => {
    captured.push({ url: String(url), init });
    return new Response(JSON.stringify({ id: "cs_test_mock", url: "https://checkout.mock/session" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  const first = list[0];
  const firstId = first ? first.planId ?? first.id : "starter-pass";
  const req = buildCheckoutRequest({ plan: firstId, tiers, origin, orderId: "order_capture", projectId: "proj_test" });
  if (req) {
    const out = await stripeCheckout({ STRIPE_SECRET_KEY: "sk_test_fixture" }, req, { fetchImpl: mockFetch });
    await check("provider request captured (mock, no network)", () => {
      equal(captured.length, 1, "one request captured");
      equal(captured[0].url, "https://api.stripe.com/v1/checkout/sessions", "provider endpoint");
      equal(captured[0].init.method, "POST", "captured method");
      equal(captured[0].init.headers.Authorization, "Bearer sk_test_fixture", "authorization header");
      equal(out.ok, true, "mock provider accepted");
      equal(out.data.id, "cs_test_mock", "provider session id returned");
    });
  }

  // --- Rejections the contract lists ----------------------------------------
  const free = { amount_usd: 0, period: "one_time", label: "x", periods: new Set(["one_time"]) };
  const noPrice = { amount_usd: NaN, period: "one_time", label: "x", periods: new Set(["one_time"]) };
  const wrongPeriod = { amount_usd: 499, period: "yearly", label: "x", periods: new Set(["one_time"]) };

  await check("reject unknown_plan", () => {
    equal(buildCheckoutRequest({ plan: "does-not-exist", tiers, origin, orderId: "o", projectId: "p" }), null, "unknown plan refused");
  });
  await check("reject wrong_period", () => {
    equal(buildCheckoutRequest({ plan: firstId, tiers: { [firstId]: wrongPeriod }, origin, orderId: "o", projectId: "p" }), null, "period outside the contract refused");
  });
  await check("reject missing_price", () => {
    equal(buildCheckoutRequest({ plan: firstId, tiers: { [firstId]: noPrice }, origin, orderId: "o", projectId: "p" }), null, "tier without a price refused");
    equal(buildCheckoutRequest({ plan: firstId, tiers: { [firstId]: free }, origin, orderId: "o", projectId: "p" }), null, "zero price refused");
  });

  // Sandbox bindings are reported separately from the mapping assertions: no
  // sandbox key in this environment means hosted checkout is not exercised
  // here — never that the mapping failed. No credential is read or copied.
  const sandboxKey = process.env.STRIPE_SECRET_KEY || process.env.PAYMENT_TEST_SECRET_KEY || "";
  console.log(
    `sandbox bindings: ${sandboxKey
      ? "a sandbox payment key is present in this environment (not used offline)"
      : "no sandbox payment key in this environment — hosted checkout not exercised; the mapping is asserted against fixtures only"}`
  );

  if (process.exitCode !== 1) console.log(`\n${passed} checks passed (offline, fixtures only)`);
}

main();

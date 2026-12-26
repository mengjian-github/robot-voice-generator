// Offline checkout harness (task 5). No network: stripeCheckout's fetch is
// replaced by a mock provider that captures the request. Asserts the exact
// mapping per approved plan, and rejection of unknown plans, wrong periods and
// missing prices. Runs on fixtures only; no real payment, no live keys.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { contractTiers, buildCheckoutRequest, stripeCheckout } from "../backend/checkout.mjs";

const contractPath = new URL("../.shipsite/plan/offline-checkout.json", import.meta.url);
let contract = null;
try {
  contract = JSON.parse(readFileSync(contractPath, "utf8"));
} catch {
  contract = null;
}
const tiers = contractTiers();
const mapPlans = contract?.plans ?? contract?.tiers ?? {};
const isMap = !Array.isArray(mapPlans) && typeof mapPlans === "object";
const approved = isMap
  ? Object.entries(mapPlans).map(([id, p]) => ({ id, amount_usd: Number(p?.amount_usd ?? p?.amountUsd ?? p?.price_usd), period: String(p?.period ?? p?.interval ?? "") }))
  : (mapPlans ?? []).map((p) => ({ id: p.planId ?? p.id, amount_usd: Number(p.amount_usd ?? p.amountUsd ?? p.price_usd), period: String(p.period ?? p.interval ?? "none") === "none" ? "one_time" : String(p.period ?? p.interval ?? "") }));

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log(`ok  ${name}`); };

// 0. The mapping tests need an approved contract; without it, rejection tests only.
if (approved.length === 0 || Object.keys(tiers).length === 0) {
  check("no approved contract: every plan request is rejected", () => {
    for (const plan of ["starter-pass", "studio-pass", "anything"]) {
      assert.equal(
        buildCheckoutRequest({ plan, tiers, origin: "https://x.test", orderId: "ord_1", projectId: "proj_test" }),
        null,
        `${plan} must not be charged without an approved price`
      );
    }
  });
  check("tiers empty without the contract file", () => {
    assert.equal(Object.keys(tiers).length, 0);
  });
} else {
  // Mock provider: captures the request, returns a hosted-checkout session.
  let captured = null;
  const fetchImpl = async (url, init) => {
    captured = { url: String(url), init };
    return { ok: true, status: 200, json: async () => ({ id: "cs_test_mock_1", url: "https://checkout.stripe.test/c/pay/x" }) };
  };
  const env = { SHIPSITE_PROJECT_ID: "proj_test", __stripeKey: { key: "sk_test_mock" } };

  for (const plan of approved) {
    check(`mapping ${plan.id}`, () => {
      const orderId = `ord_${plan.id.replace(/[^a-z0-9]/gi, "_")}`;
      const request = buildCheckoutRequest({ plan: plan.id, tiers, origin: "https://x.test", orderId, projectId: "proj_test" });
      assert.ok(request, `${plan.id} is approved and must build`);
      const body = new URLSearchParams(request.body);
      assert.equal(body.get("mode"), plan.period === "one_time" ? "payment" : "subscription");
      assert.equal(body.get("client_reference_id"), orderId);
      assert.equal(body.get("metadata[project]"), "proj_test");
      assert.equal(body.get("metadata[tier]"), plan.id);
      assert.equal(body.get("metadata[order_id]"), orderId);
      assert.equal(Number(body.get("line_items[0][price_data][unit_amount]")), Math.round(plan.amount_usd * 100));
      assert.equal(body.get("line_items[0][price_data][currency]"), "usd");
      if (plan.period !== "one_time") {
        assert.equal(body.get("line_items[0][price_data][recurring][interval]"), plan.period);
      }
    });
  }

  check("provider request captured, correct endpoint and auth", async () => {
    const plan = approved[0];
    const request = buildCheckoutRequest({ plan: plan.id, tiers, origin: "https://x.test", orderId: "ord_x", projectId: "proj_test" });
    const result = await stripeCheckout(env, request, { fetchImpl });
    assert.ok(captured, "provider not called");
    assert.equal(captured.url, "https://api.stripe.com/v1/checkout/sessions");
    assert.equal(captured.init.method, "POST");
    assert.equal(captured.init.headers.Authorization, "Bearer sk_test_mock");
    assert.ok(result?.ok === true && result?.data?.id === "cs_test_mock_1", "hosted session returned");
  });

  check("reject unknown_plan", () => {
    assert.equal(buildCheckoutRequest({ plan: "enterprise-yearly", tiers, origin: "https://x.test", orderId: "o", projectId: "p" }), null);
  });
  check("reject wrong_period", () => {
    const wrong = { ...tiers[approved[0].id], period: approved[0].period === "one_time" ? "monthly" : "one_time" };
    assert.equal(buildCheckoutRequest({ plan: approved[0].id, tiers: { [approved[0].id]: wrong }, origin: "x", orderId: "o", projectId: "p" }), null,
      "a period the contract does not list must be refused");
  });
  check("reject missing_price", () => {
    const free = { ...tiers[approved[0].id], amount_usd: 0 };
    assert.equal(buildCheckoutRequest({ plan: approved[0].id, tiers: { [approved[0].id]: free }, origin: "x", orderId: "o", projectId: "p" }), null);
    const noPrice = { ...tiers[approved[0].id] }; delete noPrice.amount_usd;
    assert.equal(buildCheckoutRequest({ plan: approved[0].id, tiers: { [approved[0].id]: noPrice }, origin: "x", orderId: "o", projectId: "p" }), null);
  });
}

console.log(`\n${passed} checks passed (offline, fixtures only)`);

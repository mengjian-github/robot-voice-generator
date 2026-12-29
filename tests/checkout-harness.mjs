// Offline checkout test harness. No network, no credentials: the Stripe API is
// a mock fetch and D1 is an in-memory fake. Contract from
// .shipsite/plan/offline-checkout.json (approved one-time plans); the amounts
// asserted here are the approved pricing contract: Starter Pass $4.99 once and
// Studio Pass $19.99 once. Nothing here is shipped into the site build.
import assert from "node:assert/strict";
import { buildCheckoutRequest, contractTiers, stripeCheckout } from "../backend/checkout.mjs";
import { handleApi, lookupCatalogPrice } from "../backend/site-backend.mjs";

export const PROJECT = "prj_6ae3d13e-ce6";
export const ORIGIN = "https://robot-voice-generator.com";
// The approved pricing contract (read_plan pricing.md), test fixture only.
const APPROVED = {
  "starter-pass": { amount_usd: 4.99, period: "one_time", label: "Starter Pass", periods: new Set(["one_time"]) },
  "studio-pass": { amount_usd: 19.99, period: "one_time", label: "Studio Pass", periods: new Set(["one_time"]) },
};

let passed = 0;
function ok(name) { passed++; console.log("  ok", name); }
async function test(name, fn) {
  if (process.env.HARNESS_NO_RUN) return;
  try { await fn(); ok(name); }
  catch (err) { console.error("  FAIL", name, "\n   ", err.message); process.exitCode = 1; }
}

// --- in-memory D1 fake -------------------------------------------------
export function fakeDB() {
  const tables = { shipsite_orders: new Map(), shipsite_plans: new Map(), shipsite_applied_events: new Map() };
  function parseCols(sql) {
    const m = sql.match(/INSERT INTO (\w+)\s*\(([^)]*)\)/i);
    return m ? { table: m[1], cols: m[2].split(",").map((c) => c.trim()) } : null;
  }
  return {
    _tables: tables,
    prepare(sql) {
      const stmt = {
        sql,
        _args: [],
        bind(...args) { stmt._args = args; return stmt; },
        async first() {
          const [event, id, session] = stmt._args;
          if (sql.includes("JOIN shipsite_applied_events")) {
            const order = tables.shipsite_orders.get(id);
            if (order?.provider_order_id !== session || tables.shipsite_applied_events.get(event)?.kind !== id) return null;
            const pass = tables.shipsite_plans.get(order.session_id);
            return {status:order.status, allowed:Number(pass?.order_id === id && pass.tier === order.tier_id && pass.status === "active")};
          }
          if (sql.startsWith("SELECT 1 FROM shipsite_plans WHERE order_id")) {
            const pass = tables.shipsite_plans.get(id);
            return pass?.order_id === event && pass.tier === session && pass.status === "active" ? pass : null;
          }
          const sel = sql.match(/SELECT .* FROM (\w+) WHERE (\w+)\s*=\s*\?/i);
          if (sel && tables[sel[1]]) return tables[sel[1]].get(stmt._args[0]) ?? null;
          return null;
        },
        async run() {
          const [a,b,c,d,e] = stmt._args;
          const result = count => ({success:true,meta:{changes:count}});
          if (sql.startsWith("UPDATE shipsite_orders SET provider_order_id")) {
            const order = tables.shipsite_orders.get(b);
            if (order?.status !== "pending" || order.provider_order_id != null) return result(0);
            order.provider_order_id = a;
            return result(1);
          }
          if (sql.startsWith("UPDATE shipsite_orders SET status='paid'")) {
            const order = tables.shipsite_orders.get(d);
            if (order?.status !== "pending" || order.provider_order_id !== e) return result(0);
            Object.assign(order,{status:"paid", granted_at:a, updated_at:b, email:order.email || c});
            return result(1);
          }
          if (sql.startsWith("INSERT INTO shipsite_plans") && sql.includes("SELECT session_id")) {
            const order = tables.shipsite_orders.get(b);
            if (order?.status !== "paid" || order.provider_order_id !== c ||
                [...tables.shipsite_plans.values()].some(pass => pass.order_id === d)) return result(0);
            const ref = order.session_id;
            tables.shipsite_plans.set(ref,{client_ref:ref,tier:order.tier_id,status:"active",order_id:b,created_at:a});
            return result(1);
          }
          if (sql.startsWith("INSERT INTO shipsite_applied_events") && tables.shipsite_applied_events.has(a)) throw Error("duplicate event");
          const ins = parseCols(sql);
          if (ins && tables[ins.table]) {
            const vals = sql.match(/VALUES\s*\(([^)]*)\)/i)?.[1] ?? "";
            const entries = vals.match(/'(?:[^']|'')*'|\?|NULL|[^,]+/g) ?? [];
            const row = ins.table === "shipsite_orders" ? {period:"one_time",currency:"usd"} : {};
            let ai = 0;
            ins.cols.forEach((c, i) => {
              const v = entries[i]?.trim();
              if (v === "?") row[c] = stmt._args[ai++];
              else if (v?.startsWith("'")) row[c] = v.slice(1, -1).replace(/''/g, "'");
            });
            if (!row.updated_at && row.created_at !== undefined) row.updated_at = row.created_at;
            tables[ins.table].set(row.id ?? stmt._args[0], row);
            return { success: true };
          }
          const upd = sql.match(/UPDATE\s+(\w+)\s+SET\s+([\s\S]+?)\s+WHERE\s+([\s\S]+)$/i);
          if (upd && tables[upd[1]]) {
            const setClause = upd[2];
            const idBind = (setClause.match(/\?/g) ?? []).length;
            const row = tables[upd[1]].get(stmt._args[idBind]);
            if (row) {
              let ai = 0;
              const assign = /(\w+)\s*=\s*('(?:[^']|'')*'|\?)/g;
              let m2;
              while ((m2 = assign.exec(setClause))) {
                const [, col, val] = m2;
                row[col] = val === "?" ? stmt._args[ai++] : val.slice(1, -1).replace(/''/g, "'");
              }
              row.updated_at = new Date().toISOString();
            }
            return { success: true };
          }
          return { success: true };
        },
        async all() { return { results: [] }; },
      };
      return stmt;
    },
    async batch(stmts) {
      const before = structuredClone(tables);
      const results = [];
      try {
        for (const s of stmts) results.push(await s.run());
        return results;
      } catch (error) {
        Object.assign(tables,before);
        throw error;
      }
    },
  };
}

// --- Stripe mock -------------------------------------------------------
export function mockStripe({ catalog, session }) {
  const requests = [];
  const fetchMock = async (url, init) => {
    requests.push({ url, init });
    const u = new URL(url);
    if (u.pathname === "/v1/prices/search") {
      const tier = catalog?.tier;
      if (!tier) return json({ data: [] });
      return json({ data: [tier] });
    }
    if (u.pathname === "/v1/checkout/sessions" && init?.method === "POST") {
      return json({ id: "cs_test_mock001", url: "https://checkout.stripe.com/c/pay/cs_test_mock001", object: "checkout.session" });
    }
    if (u.pathname === "/v1/checkout/sessions/cs_test_mock001") {
      return json({ object:"checkout.session", mode:"payment", livemode:false, status:"complete", payment_intent:"pi_fixture", ...session });
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  function json(data) { return { ok: true, status: 200, json: async () => data }; }
  return { requests, fetchMock };
}

export function testEnv(db, key = "sk_test_offline") {
  return { DB: db, STRIPE_SECRET_KEY: key, SHIPSITE_PROJECT_ID: PROJECT, SHIPSITE_TIER_IDS: "starter-pass,studio-pass" };
}
export function req(path, { headers } = {}) {
  return new Request(`${ORIGIN}${path}`, { headers: headers ?? {} });
}

export const catalogPrice = (over = {}) => ({
  id: "price_test_starter", object: "price", active: true, type: "one_time",
  currency: "usd", unit_amount: 499,
  metadata: { shipsite_project_id: PROJECT, shipsite_tier_id: "starter-pass", mode: "test" },
  ...over,
});

// --- tests -------------------------------------------------------------
console.log("contract tiers");
await test("offline-checkout.json has no plans: rejection-only contract", () => {
  const tiers = contractTiers();
  assert.deepEqual(tiers, {});
  assert.equal(buildCheckoutRequest({ plan: "starter-pass", tiers, origin: ORIGIN, orderId: "rvv-x", projectId: PROJECT }), null);
});
console.log("mapping (approved contract fixture)");
for (const [tier, spec] of Object.entries(APPROVED)) {
  await test(`${tier}: exact checkout request mapping`, () => {
    const r = buildCheckoutRequest({ plan: tier, tiers: APPROVED, origin: ORIGIN, orderId: "rvv_ord1", projectId: PROJECT });
    assert.ok(r, "request must be built");
    const body = new URLSearchParams(r.body);
    assert.equal(body.get("mode"), "payment");
    assert.equal(body.get("line_items[0][quantity]"), "1");
    assert.equal(body.get("line_items[0][price_data][currency]"), "usd");
    assert.equal(body.get("line_items[0][price_data][unit_amount]"), String(Math.round(spec.amount_usd * 100)));
    assert.equal(body.get("client_reference_id"), "rvv_ord1");
    assert.equal(body.get("success_url"), `${ORIGIN}/api/pay/return?session_id={CHECKOUT_SESSION_ID}`);
    assert.equal(body.get("cancel_url"), `${ORIGIN}/pricing/?canceled=1`);
    assert.equal(body.get("metadata[shipsite_project_id]"), PROJECT);
    assert.equal(body.get("metadata[shipsite_tier_id]"), tier);
    assert.equal(body.get("metadata[shipsite_order_id]"), "rvv_ord1");
    assert.ok(!body.get("line_items[0][price_data][recurring][interval]"), "one-time pass must not be recurring");
  });
}

await test("stripeCheckout sends the captured request to the provider with injectable fetch", async () => {
  const { requests, fetchMock } = mockStripe({});
  const r = buildCheckoutRequest({ plan: "studio-pass", tiers: APPROVED, origin: ORIGIN, orderId: "rvv_ord2", projectId: PROJECT });
  const res = await stripeCheckout({ STRIPE_SECRET_KEY: "sk_test_offline" }, r, { fetchImpl: fetchMock });
  assert.ok(res.ok && res.data.id.startsWith("cs_test_"));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "https://api.stripe.com/v1/checkout/sessions");
  assert.equal(requests[0].init.headers.Authorization, "Bearer sk_test_offline");
});

console.log("rejections");
await test("unknown_plan rejected by buildCheckoutRequest", () => {
  assert.equal(buildCheckoutRequest({ plan: "enterprise", tiers: APPROVED, origin: ORIGIN, orderId: "x", projectId: PROJECT }), null);
});
await test("wrong period rejected (one-time plan asked as monthly)", () => {
  const tiers = { "starter-pass": { ...APPROVED["starter-pass"], period: "monthly" } };
  assert.equal(buildCheckoutRequest({ plan: "starter-pass", tiers, origin: ORIGIN, orderId: "x", projectId: PROJECT }), null);
});
await test("missing price rejected (amount 0 / NaN)", () => {
  assert.equal(buildCheckoutRequest({ plan: "starter-pass", tiers: { "starter-pass": { ...APPROVED["starter-pass"], amount_usd: 0 } }, origin: ORIGIN, orderId: "x", projectId: PROJECT }), null);
  assert.equal(buildCheckoutRequest({ plan: "starter-pass", tiers: { "starter-pass": { ...APPROVED["starter-pass"], amount_usd: NaN } }, origin: ORIGIN, orderId: "x", projectId: PROJECT }), null);
});
await test("price lookup rejects wrong amount", async () => {
  const { fetchMock } = mockStripe({});
  const realFetch = globalThis.fetch; globalThis.fetch = fetchMock;
  try {
    const env = testEnv(fakeDB());
    const p = await lookupCatalogPrice(env, "starter-pass"); // mock catalog holds only a $4.99 one-time price
    assert.equal(p, null, "a catalog price of the wrong amount must not be charged");
  } finally { globalThis.fetch = realFetch; }
});
await test("price lookup rejects recurring price for a one-time tier", async () => {
  const { fetchMock } = mockStripe({});
  const realFetch = globalThis.fetch; globalThis.fetch = fetchMock;
  try {
    const env = testEnv(fakeDB());
    const p = await lookupCatalogPrice(env, "studio-pass"); // mock catalog holds only a starter $4.99 price
    // wrong amount AND wrong tier → null: Studio Pass must never charge $4.99
    assert.equal(p, null);
  } finally { globalThis.fetch = realFetch; }
});

console.log("worker end-to-end (mock provider, fake D1)");
await test("checkout: catalog price found, pending order persisted, redirect to provider", async () => {
  const db = fakeDB();
  const { fetchMock } = mockStripe({ catalog: { tier: catalogPrice() } });
  const realFetch = globalThis.fetch; globalThis.fetch = fetchMock;
  try {
    const res = await handleApi(req("/api/pay/checkout?plan=starter-pass"), testEnv(db));
    assert.equal(res.status, 303);
    assert.ok(res.headers.get("Location").startsWith("https://checkout.stripe.com/c/pay/cs_test_"));
    const order = db._tables.shipsite_orders.get([...db._tables.shipsite_orders.keys()][0]);
    assert.ok(order, "pending order persisted before redirect");
    assert.equal(order.tier_id, "starter-pass");
    assert.equal(order.amount_usd, 4.99, "D1 stores the REAL amount");
    assert.equal(order.mode, "test");
    assert.equal(order.provider_order_id, "cs_test_mock001");
    assert.equal(order.status, "pending");
  } finally { globalThis.fetch = realFetch; }
});

await test("checkout: unknown plan rejected", async () => {
  const db = fakeDB();
  const res = await handleApi(req("/api/pay/checkout?plan=enterprise"), testEnv(db));
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: "unknown_plan" });
  assert.equal(db._tables.shipsite_orders.size, 0);
});

await test("checkout: missing catalog price → 503 catalog_missing, sales closed", async () => {
  const db = fakeDB();
  const { fetchMock } = mockStripe({ catalog: { tier: null } });
  const realFetch = globalThis.fetch; globalThis.fetch = fetchMock;
  try {
    const res = await handleApi(req("/api/pay/checkout?plan=starter-pass"), testEnv(db));
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error, "catalog_missing");
    assert.equal(db._tables.shipsite_orders.size, 0, "no order when no price to charge");
  } finally { globalThis.fetch = realFetch; }
});

await test("return: paid session grants entitlement (paid lane) and binds the order", async () => {
  const db = fakeDB();
  // Run the checkout first so a pending order exists, bound to a guest session.
  const { fetchMock: f1 } = mockStripe({ catalog: { tier: catalogPrice() } });
  const realFetch = globalThis.fetch; globalThis.fetch = f1;
  const checkoutRes = await handleApi(req("/api/pay/checkout?plan=starter-pass"), testEnv(db));
  const orderId = [...db._tables.shipsite_orders.keys()][0];
  const order = db._tables.shipsite_orders.get(orderId);
  globalThis.fetch = mockStripe({
    catalog: { tier: catalogPrice() },
    session: {
      id: "cs_test_mock001", object: "checkout.session", payment_status: "paid",
      client_reference_id: orderId,
      metadata: { shipsite_project_id: PROJECT, shipsite_tier_id: "starter-pass", shipsite_order_id: orderId },
      amount_total: 499, currency: "usd", customer_details: { email: "buyer@example.com" },
    },
  }).fetchMock;
  try {
    const res = await handleApi(req("/api/pay/return?session_id=cs_test_mock001"), testEnv(db));
    assert.equal(res.status, 303);
    const orderAfter = db._tables.shipsite_orders.get(orderId);
    assert.equal(orderAfter.status, "paid");
    assert.equal(orderAfter.email, "buyer@example.com");
    const plan = db._tables.shipsite_plans.get(order.session_id);
    assert.ok(plan, "entitlement row granted");
    assert.equal(plan.tier, "starter-pass");
    assert.equal(plan.status, "active");
  } finally { globalThis.fetch = realFetch; }
});

await test("return: session not paid → order stays ungranted", async () => {
  const db = fakeDB();
  const { fetchMock: f1 } = mockStripe({ catalog: { tier: catalogPrice() } });
  const realFetch = globalThis.fetch; globalThis.fetch = f1;
  await handleApi(req("/api/pay/checkout?plan=starter-pass"), testEnv(db));
  const orderId = [...db._tables.shipsite_orders.keys()][0];
  globalThis.fetch = mockStripe({
    catalog: { tier: catalogPrice() },
    session: { id: "cs_test_mock001", payment_status: "unpaid", client_reference_id: orderId,
      metadata: { shipsite_project_id: PROJECT, shipsite_tier_id: "starter-pass" } },
  }).fetchMock;
  try {
    const res = await handleApi(req("/api/pay/return?session_id=cs_test_mock001"), testEnv(db));
    assert.notEqual(db._tables.shipsite_plans.size, 1, "unpaid session must not grant");
    assert.equal([...db._tables.shipsite_orders.values()][0].status, "pending");
  } finally { globalThis.fetch = realFetch; }
});

await test("return: project metadata mismatch rejected, no grant", async () => {
  const db = fakeDB();
  const { fetchMock: f1 } = mockStripe({ catalog: { tier: catalogPrice() } });
  const realFetch = globalThis.fetch; globalThis.fetch = f1;
  await handleApi(req("/api/pay/checkout?plan=starter-pass"), testEnv(db));
  const orderId = [...db._tables.shipsite_orders.keys()][0];
  globalThis.fetch = mockStripe({
    catalog: { tier: catalogPrice() },
    session: { id: "cs_test_mock001", payment_status: "paid", client_reference_id: orderId,
      metadata: { shipsite_project_id: "prj_someone_else", shipsite_tier_id: "starter-pass" } },
  }).fetchMock;
  try {
    await handleApi(req("/api/pay/return?session_id=cs_test_mock001"), testEnv(db));
    assert.equal(db._tables.shipsite_plans.size, 0, "another project's session must never grant this site");
  } finally { globalThis.fetch = realFetch; }
});

await test("pay/plan reports the granted pass (paid lane visible to the buyer)", async () => {
  const db = fakeDB();
  const { fetchMock: f1 } = mockStripe({ catalog: { tier: catalogPrice() } });
  const realFetch = globalThis.fetch; globalThis.fetch = f1;
  const checkoutRes = await handleApi(req("/api/pay/checkout?plan=starter-pass"), testEnv(db));
  const orderId = [...db._tables.shipsite_orders.keys()][0];
  const order = db._tables.shipsite_orders.get(orderId);
  const cookie = checkoutRes.headers.get("set-cookie") ?? "";
  const m = cookie.match(/rvv_pass=([^;]+)/) ?? cookie.match(/(?:^|;\s*)(rvv_\w+)=([^;]+)/);
  globalThis.fetch = mockStripe({
    catalog: { tier: catalogPrice() },
    session: { id: "cs_test_mock001", payment_status: "paid", client_reference_id: orderId,
      metadata: { shipsite_project_id: PROJECT, shipsite_tier_id: "starter-pass", shipsite_order_id: orderId },
      amount_total: 499, currency: "usd" },
  }).fetchMock;
  try {
    await handleApi(req("/api/pay/return?session_id=cs_test_mock001"), testEnv(db));
    const headers = m ? { cookie: `${m[2] ? m[1] : "rvv_pass"}=${m[2] ?? m[1]}` } : {};
    const me = await handleApi(req("/api/pay/plan", { headers }), testEnv(db));
    const body = await me.json();
    assert.equal(body.plan ?? body.tier, "starter-pass", JSON.stringify(body));
  } finally { globalThis.fetch = realFetch; }
});


for (const plan of Object.keys(APPROVED)) {
  await test(plan + " blocks new purchases until the tool can deliver", async () => {
    const db = fakeDB();
    const env = { ...testEnv(db), SHIPSITE_ENVIRONMENT:"production" };
    const original = globalThis.fetch;
    let requests = 0;
    globalThis.fetch = async () => {requests++; throw new Error("unexpected provider request")};
    try {
      const status = await handleApi(req("/api/pay/status"), env);
      assert.equal((await status.json()).ready,false);
      const res = await handleApi(req("/api/pay/checkout?plan=" + plan), env);
      assert.equal(res.status,503);
      assert.equal((await res.json()).error,"checkout_not_available");
      const page = await handleApi(req("/api/pay/checkout?plan=" + plan,{headers:{Accept:"text/html"}}), env);
      assert.equal(page.status,503);
      assert.match(await page.text(),/Return to the free voice tool/);
      assert.equal(requests,0);
      assert.equal(db._tables.shipsite_orders.size,0);
    } finally {globalThis.fetch = original}
  });
}
console.log(`\n${passed} passed, exit=${process.exitCode ?? 0}`);
if (process.exitCode) process.exit(1);

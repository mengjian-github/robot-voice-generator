// Post-launch [account access]: the guest-purchase restore, proven offline with
// test fixtures only — no network, no payment, no Google account, no real
// session. backend/restore.mjs matches the verified session email (cookie →
// shipsite_sessions.token_hash) to the paid order server-side; this harness
// answers its exact queries from fixtures and asserts:
//   - no cookie / no session row → 401 sign_in_required (never granted from a
//     return URL or a bare token),
//   - device A restores → the entitlement,
//   - device B (another session, the same verified email) → the same
//     entitlement returns,
//   - unverifiable cases stay ungranted (unknown email, already active,
//     already restored).
// Run: node scripts/restore-fixture-test.mjs
import assert from "node:assert/strict";
import { handleRestore } from "../backend/restore.mjs";

const PAYING_EMAIL = "buyer@example.test";
const PAID_ORDER = {
  id: "order_fixture_1",
  tier_id: "starter-pass",
  status: "paid",
  email: PAYING_EMAIL,
};

// A D1 stand-in: only the statements handleRestore runs, answered from fixtures.
// `appliedIds` is shared across devices — the applied-event row is the grant
// lock, exactly as the webhook uses it.
function makeEnv({ sessionId, email = PAYING_EMAIL, order = PAID_ORDER, activeTier = null, appliedIds = new Set() }) {
  const db = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              if (sql.includes("FROM shipsite_sessions")) return sessionId ? { id: sessionId, user_email: email } : null;
              if (sql.includes("FROM shipsite_orders")) {
                return order && String(args[0]).toLowerCase() === String(order.email).toLowerCase() ? order : null;
              }
              if (sql.includes("FROM shipsite_plans")) return activeTier ? { tier: activeTier } : null;
              return null;
            },
            async run() {
              if (sql.includes("shipsite_applied_events")) {
                const eventId = String(args[0]);
                if (appliedIds.has(eventId)) return { meta: { changes: 0 } };
                appliedIds.add(eventId);
                return { meta: { changes: 1 } };
              }
              return { meta: { changes: 1 } };
            },
            async all() {
              return { results: [] };
            },
          };
        },
      };
    },
  };
  return { DB: db };
}

function restoreRequest(sessionToken) {
  const headers = { "content-type": "application/json" };
  if (sessionToken) headers.cookie = `shipsite_session=${encodeURIComponent(sessionToken)}`;
  return new Request("https://site.test/api/pay/restore", { method: "POST", headers });
}

async function bodyOf(res) {
  return res.json();
}

const appliedIds = new Set();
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

// --- Device A: the guest buys, signs in on this device, restores -----------
const deviceA = makeEnv({ sessionId: "session_device_a", appliedIds });
await check("device A restores the paid plan", async () => {
  const res = await handleRestore(restoreRequest("token-device-a"), deviceA);
  assert.equal(res.status, 200, "status");
  const body = await bodyOf(res);
  assert.equal(body.restored, true, "restored");
  assert.equal(body.plan, "starter-pass", "same tier the order was paid for");
});

await check("device A restore is idempotent (no double grant)", async () => {
  const res = await handleRestore(restoreRequest("token-device-a"), deviceA);
  const body = await bodyOf(res);
  assert.equal(body.restored, false, "not granted twice");
  assert.equal(body.reason, "already_restored", "second call reports already_restored");
  assert.equal(body.plan, "starter-pass", "plan still reported");
});

// --- Device B: another device, the same verified email ---------------------
const deviceB = makeEnv({ sessionId: "session_device_b", appliedIds });
await check("device B (other session, same email) gets the same entitlement", async () => {
  const res = await handleRestore(restoreRequest("token-device-b"), deviceB);
  assert.equal(res.status, 200, "status");
  const body = await bodyOf(res);
  assert.equal(body.restored, true, "entitlement returned on the second device");
  assert.equal(body.plan, "starter-pass", "same plan as device A");
});

// --- Never granted without a verified session ------------------------------
await check("no session cookie → 401 sign_in_required", async () => {
  const res = await handleRestore(restoreRequest(null), makeEnv({ sessionId: null, appliedIds }));
  assert.equal(res.status, 401, "status");
  const body = await bodyOf(res);
  assert.equal(body.error, "sign_in_required", "error");
});

await check("session token that is not a stored session → 401", async () => {
  const res = await handleRestore(restoreRequest("forged-token"), makeEnv({ sessionId: null, appliedIds }));
  assert.equal(res.status, 401, "status");
});

// --- Unverifiable cases stay ungranted -------------------------------------
await check("a different email with no paid order → not restored", async () => {
  const res = await handleRestore(restoreRequest("token-stranger"), makeEnv({ sessionId: "session_stranger", email: "stranger@example.test", appliedIds }));
  assert.equal(res.status, 200, "status");
  const body = await bodyOf(res);
  assert.equal(body.restored, false, "not restored");
  assert.equal(body.reason, "no_paid_purchase_for_this_email", "reason");
});

await check("an already-active plan is not re-granted", async () => {
  const res = await handleRestore(restoreRequest("token-active"), makeEnv({ sessionId: "session_active", activeTier: "starter-pass", appliedIds }));
  const body = await bodyOf(res);
  assert.equal(body.restored, false, "not restored");
  assert.equal(body.reason, "already_active", "reason");
  assert.equal(body.plan, "starter-pass", "existing plan reported");
});

if (process.exitCode !== 1) console.log(`\n${passed} checks passed (offline, fixtures only)`);

import test from "node:test";
import assert from "node:assert/strict";

import { createApp } from "./server.js";
import { ExplanationCache } from "./cache.js";
import { LicenseStore } from "./licenses.js";
import { OrderStore } from "./orders.js";
import { DailyLimiter } from "./limiter.js";
import { payfastSignature, normalizeZimPhone, deriveLicenseKey } from "./payments.js";

const SECRET = "s".repeat(32);
const baseConfig = () => ({
  baseUrl: "https://api.example.com",
  secret: SECRET,
  licenseDays: 30,
  paynow: { id: "1", key: "k", amount: 3, currencyLabel: "USD" },
  payfast: { merchantId: "10000100", merchantKey: "46f0cd694581a", passphrase: "pp", amount: 59, sandbox: true },
});

function fakePaynow({ status = "Paid", amount = 3, failInit = false } = {}) {
  const state = { ref: null, sent: null, pollStatus: status, pollAmount: amount };
  return {
    state,
    createPayment: (ref, email) => ({
      reference: ref,
      authEmail: email,
      add() { return this; },
    }),
    sendMobile: async (payment, phone, method) => {
      if (failInit) return undefined; // the SDK returns undefined on network failure
      state.ref = payment.reference;
      state.sent = { phone, method, email: payment.authEmail };
      return { success: true, pollUrl: "https://paynow.test/poll/1", instructions: "Dial *151# to approve" };
    },
    pollTransaction: async () => ({
      reference: state.ref,
      status: state.pollStatus,
      amount: String(state.pollAmount),
    }),
    parseStatusUpdate: (body) => {
      const p = Object.fromEntries(new URLSearchParams(body));
      if (p.hash !== "GOOD") throw new Error("Hashes do not match!");
      return { reference: p.reference, status: p.status, amount: p.amount };
    },
  };
}

async function withPaymentServer(opts, fn) {
  const licenses = new LicenseStore({});
  licenses.save = () => {};
  const orders = new OrderStore({});
  const paynowClient = opts.paynow ?? fakePaynow();
  const app = createApp({
    cache: new ExplanationCache({}),
    limiter: new DailyLimiter({ perInstall: 1, perIp: 1, global: 1, perLicense: 5 }),
    licenses,
    orders,
    paymentConfig: opts.config ?? baseConfig(),
    paynowClient,
    fetchImpl: opts.fetchImpl,
    callAI: async () => "ai answer",
  });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const j = (path, body) =>
    fetch(`${base}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(async (r) => ({ status: r.status, body: await r.json() }));
  const get = (path) =>
    fetch(`${base}${path}`).then(async (r) => ({
      status: r.status,
      text: await r.text(),
    }));
  const getJson = async (path) => {
    const r = await get(path);
    return { status: r.status, body: JSON.parse(r.text) };
  };
  const form = (path, bodyStr) =>
    fetch(`${base}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: bodyStr,
    }).then((r) => r.status);
  try {
    await fn({ j, get, getJson, form, licenses, orders, paynowClient });
  } finally {
    server.close();
  }
}

// ---------- helpers ----------

test("Zimbabwe phone numbers are normalised, others rejected", () => {
  assert.equal(normalizeZimPhone("0771234567"), "0771234567");
  assert.equal(normalizeZimPhone("+263 77 123 4567"), "0771234567");
  assert.equal(normalizeZimPhone("771234567"), "0771234567");
  assert.equal(normalizeZimPhone("0661234567"), null);
  assert.equal(normalizeZimPhone("hello"), null);
});

test("license keys derive deterministically per order and differ between orders", () => {
  assert.equal(deriveLicenseKey(SECRET, "a"), deriveLicenseKey(SECRET, "a"));
  assert.notEqual(deriveLicenseKey(SECRET, "a"), deriveLicenseKey(SECRET, "b"));
  assert.notEqual(deriveLicenseKey(SECRET, "a"), deriveLicenseKey("t".repeat(32), "a"));
});

// ---------- plans ----------

test("/plans lists only configured providers, and nothing when payments are off", async () => {
  await withPaymentServer({}, async ({ getJson }) => {
    const r = await getJson("/plans");
    assert.deepEqual(r.body.providers.map((p) => p.id), ["paynow", "payfast"]);
  });
  const noPayfast = baseConfig();
  noPayfast.payfast = null;
  await withPaymentServer({ config: noPayfast }, async ({ getJson }) => {
    assert.deepEqual((await getJson("/plans")).body.providers.map((p) => p.id), ["paynow"]);
  });
  const off = baseConfig();
  off.baseUrl = "http://insecure.example.com";
  await withPaymentServer({ config: off }, async ({ getJson, j }) => {
    assert.deepEqual((await getJson("/plans")).body.providers, []);
    assert.equal((await j("/checkout", { provider: "paynow", email: "a@b.co", phone: "0771234567" })).status, 503);
  });
});

// ---------- Paynow / EcoCash ----------

test("EcoCash purchase: pending, then paid, then the license key works", async () => {
  await withPaymentServer({}, async ({ j, getJson, licenses, paynowClient }) => {
    const start = await j("/checkout", {
      provider: "paynow",
      email: "tech@example.com",
      phone: "+263 77 123 4567",
    });
    assert.equal(start.status, 200);
    assert.match(start.body.instructions, /151/);
    assert.equal(paynowClient.state.sent.phone, "0771234567");
    assert.equal(paynowClient.state.sent.method, "ecocash");

    // Paynow says still waiting
    paynowClient.state.pollStatus = "Sent";
    assert.equal((await getJson(`/order/${start.body.orderId}`)).body.status, "pending");

    // Customer approves
    paynowClient.state.pollStatus = "Paid";
    await new Promise((r) => setTimeout(r, 2600)); // respect the poll throttle
    const paid = await getJson(`/order/${start.body.orderId}`);
    assert.equal(paid.body.status, "paid");
    assert.ok(licenses.validate(paid.body.licenseKey), "key is a valid license");

    // Asking again returns the same key (extension may retry after the popup closed)
    const again = await getJson(`/order/${start.body.orderId}`);
    assert.equal(again.body.licenseKey, paid.body.licenseKey);

    // And the key really unlocks the paid limit (free caps in this test are 1)
    for (let i = 1; i <= 3; i++) {
      const r = await j("/analyze", {
        errorText: `novel paid error ${i}`,
        installId: "install-12345",
        licenseKey: paid.body.licenseKey,
      });
      assert.equal(r.status, 200);
    }
  });
});

test("OneMoney is passed through, and underpayment or cancellation never grants a license", async () => {
  await withPaymentServer({}, async ({ j, getJson, paynowClient }) => {
    const a = await j("/checkout", { provider: "paynow", email: "a@b.co", phone: "0771234567", method: "onemoney" });
    assert.equal(paynowClient.state.sent.method, "onemoney");

    paynowClient.state.pollAmount = 0.5; // paid less than the price
    const under = await getJson(`/order/${a.body.orderId}`);
    assert.equal(under.body.status, "pending");
    assert.equal(under.body.licenseKey, undefined);

    paynowClient.state.pollAmount = 3;
    paynowClient.state.pollStatus = "Cancelled";
    await new Promise((r) => setTimeout(r, 2600));
    const cancelled = await getJson(`/order/${a.body.orderId}`);
    assert.equal(cancelled.body.status, "failed");
    assert.equal(cancelled.body.licenseKey, undefined);
  });
});

test("checkout validates input and survives a failed Paynow call", async () => {
  await withPaymentServer({}, async ({ j }) => {
    assert.equal((await j("/checkout", { provider: "paynow", email: "nope", phone: "0771234567" })).status, 400);
    assert.equal((await j("/checkout", { provider: "paynow", email: "a@b.co", phone: "12345" })).status, 400);
    assert.equal((await j("/checkout", { provider: "bitcoin", email: "a@b.co" })).status, 400);
  });
  await withPaymentServer({ paynow: fakePaynow({ failInit: true }) }, async ({ j }) => {
    const r = await j("/checkout", { provider: "paynow", email: "a@b.co", phone: "0771234567" });
    assert.equal(r.status, 502);
  });
});

test("orders never store email or phone number", async () => {
  await withPaymentServer({}, async ({ j, orders }) => {
    await j("/checkout", { provider: "paynow", email: "secret.person@example.com", phone: "0771234567" });
    const dump = JSON.stringify([...orders.map.values()]);
    assert.ok(!dump.includes("secret.person"));
    assert.ok(!dump.includes("0771234567"));
  });
});

test("Paynow webhook with a valid hash fulfils; invalid hash is ignored", async () => {
  await withPaymentServer({}, async ({ j, getJson, form, paynowClient }) => {
    const o = await j("/checkout", { provider: "paynow", email: "a@b.co", phone: "0771234567" });
    const bad = new URLSearchParams({ reference: o.body.orderId, status: "Paid", amount: "3", hash: "BAD" });
    assert.equal(await form("/webhooks/paynow", bad.toString()), 200);
    paynowClient.state.pollStatus = "Sent"; // so only the webhook could mark it paid
    assert.equal((await getJson(`/order/${o.body.orderId}`)).body.status, "pending");

    const good = new URLSearchParams({ reference: o.body.orderId, status: "Paid", amount: "3", hash: "GOOD" });
    await form("/webhooks/paynow", good.toString());
    assert.equal((await getJson(`/order/${o.body.orderId}`)).body.status, "paid");
  });
});

test("unknown order id is a 404", async () => {
  await withPaymentServer({}, async ({ getJson }) => {
    assert.equal((await getJson("/order/doesnotexist")).status, 404);
  });
});

// ---------- PayFast ----------

function itnBody(orderId, overrides = {}, { sign = true, passphrase = "pp" } = {}) {
  const pairs = Object.entries({
    m_payment_id: orderId,
    pf_payment_id: "1089250",
    payment_status: "COMPLETE",
    item_name: "iSolveAI Pro",
    amount_gross: "59.00",
    amount_fee: "-2.03",
    amount_net: "56.97",
    merchant_id: "10000100",
    ...overrides,
  });
  const sig = sign ? payfastSignature(pairs, passphrase, { notification: true }) : "deadbeef";
  return new URLSearchParams([...pairs, ["signature", sig]]).toString();
}

const validate = (verdict) => async () => ({ text: async () => verdict });

test("PayFast checkout page is a signed, auto-submitting form that stores nothing personal", async () => {
  await withPaymentServer({}, async ({ j, get, orders }) => {
    const start = await j("/checkout", { provider: "payfast" });
    assert.equal(start.status, 200);
    assert.match(start.body.redirectUrl, /\/pay\/payfast\/[0-9a-f]{32}$/);

    const page = await get(new URL(start.body.redirectUrl).pathname);
    assert.equal(page.status, 200);
    assert.match(page.text, /sandbox\.payfast\.co\.za\/eng\/process/);
    assert.match(page.text, /name="amount" value="59\.00"/);

    // The signature on the form matches what PayFast will recompute
    const fields = [...page.text.matchAll(/name="([^"]+)" value="([^"]*)"/g)].map((m) => [m[1], m[2]]);
    const sig = fields.find(([k]) => k === "signature")[1];
    assert.equal(sig, payfastSignature(fields.filter(([k]) => k !== "signature"), "pp"));
    assert.deepEqual(Object.keys([...orders.map.values()][0]).sort(), ["amount", "createdAt", "id", "provider", "status"]);
  });
});

test("PayFast ITN: valid notification fulfils the order and returns a working key", async () => {
  await withPaymentServer({ fetchImpl: validate("VALID") }, async ({ j, getJson, form, licenses }) => {
    const { body } = await j("/checkout", { provider: "payfast" });
    assert.equal((await getJson(`/order/${body.orderId}`)).body.status, "pending");
    assert.equal(await form("/webhooks/payfast", itnBody(body.orderId)), 200);
    const paid = await getJson(`/order/${body.orderId}`);
    assert.equal(paid.body.status, "paid");
    assert.ok(licenses.validate(paid.body.licenseKey));
  });
});

test("PayFast ITN: bad signature, wrong amount, failed validation or non-COMPLETE never fulfil", async () => {
  const cases = [
    ["bad signature", () => itnBody("X", {}, { sign: false }), "VALID"],
    ["wrong passphrase", (id) => itnBody(id, {}, { passphrase: "other" }), "VALID"],
    ["wrong amount", (id) => itnBody(id, { amount_gross: "1.00" }), "VALID"],
    ["PayFast says INVALID", (id) => itnBody(id), "INVALID"],
    ["payment still pending", (id) => itnBody(id, { payment_status: "PENDING" }), "VALID"],
  ];
  for (const [name, makeBody, verdict] of cases) {
    await withPaymentServer({ fetchImpl: validate(verdict) }, async ({ j, getJson, form }) => {
      const { body } = await j("/checkout", { provider: "payfast" });
      await form("/webhooks/payfast", makeBody(body.orderId));
      const r = await getJson(`/order/${body.orderId}`);
      assert.equal(r.body.status, "pending", `${name} must not fulfil`);
      assert.equal(r.body.licenseKey, undefined);
    });
  }
});

test("PayFast ITN for a cancelled payment marks the order failed", async () => {
  await withPaymentServer({ fetchImpl: validate("VALID") }, async ({ j, getJson, form }) => {
    const { body } = await j("/checkout", { provider: "payfast" });
    await form("/webhooks/payfast", itnBody(body.orderId, { payment_status: "CANCELLED" }));
    assert.equal((await getJson(`/order/${body.orderId}`)).body.status, "failed");
  });
});

test("a replayed ITN cannot extend or recreate a license", async () => {
  await withPaymentServer({ fetchImpl: validate("VALID") }, async ({ j, getJson, form, licenses }) => {
    const { body } = await j("/checkout", { provider: "payfast" });
    await form("/webhooks/payfast", itnBody(body.orderId));
    const first = (await getJson(`/order/${body.orderId}`)).body.licenseKey;
    const before = JSON.stringify(licenses.entries);
    await form("/webhooks/payfast", itnBody(body.orderId));
    assert.equal(JSON.stringify(licenses.entries), before);
    assert.equal((await getJson(`/order/${body.orderId}`)).body.licenseKey, first);
  });
});

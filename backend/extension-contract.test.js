// Runs the extension's real config.js (in a sandbox with a fake chrome.storage)
// against a live test server, so a change on either side that breaks the
// purchase flow is caught here.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";

import { createApp } from "./server.js";
import { ExplanationCache } from "./cache.js";
import { LicenseStore } from "./licenses.js";
import { OrderStore } from "./orders.js";
import { DailyLimiter } from "./limiter.js";

const SECRET = "s".repeat(32);

function loadExtensionHelpers(baseUrl) {
  const src = fs
    .readFileSync(new URL("../iSolveAI/config.js", import.meta.url), "utf8")
    .replace(/https:\/\/[^"]+\/analyze/, `${baseUrl}/analyze`);
  const store = {};
  const chrome = {
    storage: {
      local: {
        get: async (k) => (k in store ? { [k]: store[k] } : {}),
        set: async (o) => void Object.assign(store, o),
        remove: async (k) => void delete store[k],
      },
    },
  };
  const ctx = vm.createContext({ chrome, fetch, crypto: globalThis.crypto, console, Date, JSON, Promise, encodeURIComponent });
  vm.runInContext(src, ctx);
  return { store, call: (code) => vm.runInContext(code, ctx) };
}

test("extension helpers complete a purchase against the real server", async () => {
  const paynowState = { ref: null, status: "Sent" };
  const paynowClient = {
    createPayment: (ref, email) => ({ reference: ref, authEmail: email, add() { return this; } }),
    sendMobile: async (payment) => {
      paynowState.ref = payment.reference;
      return { success: true, pollUrl: "https://paynow.test/poll", instructions: "Approve on your phone" };
    },
    pollTransaction: async () => ({ reference: paynowState.ref, status: paynowState.status, amount: "3" }),
    parseStatusUpdate: () => { throw new Error("unused"); },
  };
  const licenses = new LicenseStore({});
  licenses.save = () => {};

  const app = createApp({
    cache: new ExplanationCache({}),
    limiter: new DailyLimiter({ perInstall: 0, perIp: 0, global: 0, perLicense: 5 }),
    licenses,
    orders: new OrderStore({}),
    paymentConfig: {
      baseUrl: "https://api.example.com",
      secret: SECRET,
      licenseDays: 30,
      paynow: { id: "1", key: "k", amount: 3, currencyLabel: "USD" },
      payfast: null,
    },
    paynowClient,
    callAI: async () => "ai answer",
  });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const { store, call } = loadExtensionHelpers(base);

    // free tier is fully used up (limits are 0), so the AI call is refused
    const limited = await call(`callBackend("some novel error text")`);
    assert.equal(limited.limited, true);

    // the popup can see what is on offer
    const plans = await call("getPlans()");
    assert.deepEqual(plans.providers.map((p) => p.id), ["paynow"]);

    // start an EcoCash payment, remember it, and check while waiting
    const start = await call(
      `startCheckout(${JSON.stringify({ provider: "paynow", email: "a@b.co", phone: "0771234567", method: "ecocash" })})`
    );
    assert.ok(start.ok);
    await call(`setPendingOrder(${JSON.stringify(start.data.orderId)})`);
    assert.equal(await call("checkPendingOrder()"), "pending");
    assert.ok(store.pendingOrder, "still waiting");

    // the customer approves; the extension picks up the key by itself
    paynowState.status = "Paid";
    await new Promise((r) => setTimeout(r, 2600));
    assert.equal(await call("checkPendingOrder()"), "paid");
    assert.ok(store.licenseKey?.startsWith("isl_"), "license key saved automatically");
    assert.equal(store.pendingOrder, undefined, "pending order cleared");

    // and the saved key now unlocks AI answers, even with the free tier used up
    const answer = await call(`callBackend("another novel error text")`);
    assert.equal(answer.explanation, "ai answer");

    // nothing pending any more
    assert.equal(await call("checkPendingOrder()"), "none");
  } finally {
    server.close();
  }
});

test("extension clears a cancelled or unknown order instead of waiting forever", async () => {
  const paynowState = { ref: null, status: "Cancelled" };
  const paynowClient = {
    createPayment: (ref, email) => ({ reference: ref, authEmail: email, add() { return this; } }),
    sendMobile: async (payment) => {
      paynowState.ref = payment.reference;
      return { success: true, pollUrl: "https://paynow.test/poll" };
    },
    pollTransaction: async () => ({ reference: paynowState.ref, status: paynowState.status, amount: "3" }),
    parseStatusUpdate: () => { throw new Error("unused"); },
  };
  const app = createApp({
    cache: new ExplanationCache({}),
    licenses: Object.assign(new LicenseStore({}), { save() {} }),
    orders: new OrderStore({}),
    paymentConfig: { baseUrl: "https://api.example.com", secret: SECRET, licenseDays: 30, paynow: { id: "1", key: "k", amount: 3, currencyLabel: "" }, payfast: null },
    paynowClient,
  });
  const server = app.listen(0);
  try {
    const { store, call } = loadExtensionHelpers(`http://127.0.0.1:${server.address().port}`);
    const start = await call(`startCheckout(${JSON.stringify({ provider: "paynow", email: "a@b.co", phone: "0771234567" })})`);
    await call(`setPendingOrder(${JSON.stringify(start.data.orderId)})`);
    assert.equal(await call("checkPendingOrder()"), "failed");
    assert.equal(store.pendingOrder, undefined);
    assert.equal(store.licenseKey, undefined);

    await call(`setPendingOrder("order-that-does-not-exist")`);
    assert.equal(await call("checkPendingOrder()"), "expired");
    assert.equal(store.pendingOrder, undefined);
  } finally {
    server.close();
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { dataDir, dataFile, missingVolume, onRailway } from "./paths.js";
import { loadPaymentConfig, paymentsEnabled } from "./payments.js";
import { OrderStore } from "./orders.js";
import { ExplanationCache } from "./cache.js";
import { createApp } from "./server.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(here, "..");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "isolveai-"));

// ---------- where data is saved ----------

test("data directory: DATA_DIR, then Railway volume, then local folder", () => {
  assert.equal(dataDir({ DATA_DIR: "/a", RAILWAY_VOLUME_MOUNT_PATH: "/b" }), "/a");
  assert.equal(dataDir({ RAILWAY_VOLUME_MOUNT_PATH: "/data" }), "/data");
  assert.equal(dataDir({}), path.join(here, "data"));
  assert.equal(dataFile("orders.json", undefined, { RAILWAY_VOLUME_MOUNT_PATH: "/data" }), "/data/orders.json");
  assert.equal(dataFile("orders.json", "/custom.json", { RAILWAY_VOLUME_MOUNT_PATH: "/data" }), "/custom.json");
});

test("a Railway service without a volume is detected", () => {
  assert.equal(onRailway({ RAILWAY_ENVIRONMENT_NAME: "production" }), true);
  assert.equal(onRailway({}), false);
  assert.equal(missingVolume({ RAILWAY_ENVIRONMENT_NAME: "production" }), true);
  assert.equal(missingVolume({ RAILWAY_ENVIRONMENT_NAME: "production", RAILWAY_VOLUME_MOUNT_PATH: "/data" }), false);
  assert.equal(missingVolume({ RAILWAY_ENVIRONMENT_NAME: "production", DATA_DIR: "/x" }), false);
  assert.equal(missingVolume({}), false, "local development is never flagged");
});

// ---------- public address and payments switch ----------

const payEnv = {
  LICENSE_SECRET: "s".repeat(32),
  PAYFAST_MERCHANT_ID: "1",
  PAYFAST_MERCHANT_KEY: "k",
  PAYFAST_AMOUNT: "59",
};

test("public address comes from Railway unless PUBLIC_BASE_URL is set", () => {
  const railway = { ...payEnv, RAILWAY_ENVIRONMENT_NAME: "production", RAILWAY_VOLUME_MOUNT_PATH: "/data", RAILWAY_PUBLIC_DOMAIN: "app.up.railway.app" };
  assert.equal(loadPaymentConfig(railway).baseUrl, "https://app.up.railway.app");
  assert.equal(loadPaymentConfig({ ...railway, PUBLIC_BASE_URL: "https://pay.example.com/" }).baseUrl, "https://pay.example.com");
  assert.equal(paymentsEnabled(loadPaymentConfig(railway)), true);
});

test("payments stay off on Railway when no volume is attached", () => {
  const noVolume = { ...payEnv, RAILWAY_ENVIRONMENT_NAME: "production", RAILWAY_PUBLIC_DOMAIN: "app.up.railway.app" };
  assert.equal(paymentsEnabled(loadPaymentConfig(noVolume)), false);
});

// ---------- real client IP behind Railway's proxy ----------

async function healthIp(headers) {
  const app = createApp({ cache: new ExplanationCache({}), paymentConfig: loadPaymentConfig({}) });
  const server = app.listen(0);
  try {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/health`, { headers });
    return (await r.json()).yourIp;
  } finally {
    server.close();
  }
}

test("on Railway the real visitor IP is used; elsewhere forwarded headers are ignored", async () => {
  const header = { "X-Forwarded-For": "203.0.113.9" };
  assert.match(await healthIp(header), /127\.0\.0\.1/, "not on Railway: header must not be trusted");

  process.env.RAILWAY_ENVIRONMENT_NAME = "production";
  try {
    assert.equal(await healthIp(header), "203.0.113.9");
  } finally {
    delete process.env.RAILWAY_ENVIRONMENT_NAME;
  }
});

// ---------- saving on shutdown ----------

test("orders can be flushed to disk immediately", () => {
  const dir = tmp();
  const file = path.join(dir, "orders.json");
  const store = new OrderStore({ file });
  store.create({ id: "abc", provider: "payfast", amount: 1, status: "pending", createdAt: Date.now() });
  store.saveNow();
  assert.ok(new OrderStore({ file }).get("abc"));
});

function startServer(env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["server.js"], {
      cwd: here,
      env: { PATH: process.env.PATH, GEMINI_API_KEY: "fake", ...env },
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => {
      out += d;
      if (out.includes("Backend running")) resolve({ child, getErr: () => err });
    });
    child.stderr.on("data", (d) => (err += d));
    child.on("error", reject);
    setTimeout(() => reject(new Error("server did not start: " + err)), 8000);
  });
}

const stop = (child) =>
  new Promise((resolve) => {
    child.on("exit", resolve);
    child.kill("SIGTERM");
  });

test("a real server simulating Railway: uses the volume, derives its address, saves on shutdown", async () => {
  const volume = tmp();
  const port = 40000 + Math.floor(Math.random() * 10000);
  const { child } = await startServer({
    PORT: String(port),
    RAILWAY_ENVIRONMENT_NAME: "production",
    RAILWAY_PUBLIC_DOMAIN: "app.up.railway.app",
    RAILWAY_VOLUME_MOUNT_PATH: volume,
    ...payEnv,
  });
  try {
    const base = `http://127.0.0.1:${port}`;
    const plans = await (await fetch(`${base}/plans`)).json();
    assert.deepEqual(plans.providers.map((p) => p.id), ["payfast"]);

    const start = await (
      await fetch(`${base}/checkout`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "payfast" }),
      })
    ).json();
    assert.match(start.redirectUrl, /^https:\/\/app\.up\.railway\.app\/pay\/payfast\//);

    // Redeploy happens right now: the order must still reach the volume
    await stop(child);
    const saved = JSON.parse(fs.readFileSync(path.join(volume, "orders.json"), "utf8"));
    assert.ok(saved[start.orderId], "order was written to the volume on shutdown");
  } finally {
    child.kill("SIGKILL");
  }
});

test("a real server on Railway with no volume refuses payments and says why", async () => {
  const port = 40000 + Math.floor(Math.random() * 10000);
  const { child, getErr } = await startServer({
    PORT: String(port),
    RAILWAY_ENVIRONMENT_NAME: "production",
    RAILWAY_PUBLIC_DOMAIN: "app.up.railway.app",
    ...payEnv,
  });
  try {
    const plans = await (await fetch(`http://127.0.0.1:${port}/plans`)).json();
    assert.deepEqual(plans.providers, []);
    assert.match(getErr(), /No volume is attached/);
  } finally {
    child.kill("SIGKILL");
  }
});

// ---------- switching the extension to a new server ----------

function copyExtension() {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, "iSolveAI"));
  for (const f of ["config.js", "manifest.json"]) {
    fs.copyFileSync(path.join(repoRoot, "iSolveAI", f), path.join(dir, "iSolveAI", f));
  }
  return dir;
}
const run = (args) =>
  spawn(process.execPath, [path.join(repoRoot, "scripts", "set-api-url.mjs"), ...args], { stdio: "pipe" });

function runSync(args) {
  try {
    execFileSync(process.execPath, [path.join(repoRoot, "scripts", "set-api-url.mjs"), ...args], { stdio: "pipe" });
    return 0;
  } catch (e) {
    return e.status;
  }
}

test("set-api-url points both config.js and manifest.json at the new server", () => {
  const dir = copyExtension();
  assert.equal(runSync(["https://my-app.up.railway.app/", dir]), 0);
  const config = fs.readFileSync(path.join(dir, "iSolveAI", "config.js"), "utf8");
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "iSolveAI", "manifest.json"), "utf8"));
  assert.match(config, /ISOLVEAI_API_URL =\s*"https:\/\/my-app\.up\.railway\.app\/analyze"/);
  assert.deepEqual(manifest.host_permissions, ["https://my-app.up.railway.app/*"]);
  // the edited file must still be valid JavaScript
  execFileSync(process.execPath, ["--check", path.join(dir, "iSolveAI", "config.js")]);
  // and running it again with a different address works too
  assert.equal(runSync(["https://other.example.com", dir]), 0);
  assert.match(fs.readFileSync(path.join(dir, "iSolveAI", "config.js"), "utf8"), /https:\/\/other\.example\.com\/analyze/);
});

test("set-api-url rejects insecure, malformed or path-containing addresses and leaves files alone", () => {
  const dir = copyExtension();
  const before = fs.readFileSync(path.join(dir, "iSolveAI", "config.js"), "utf8");
  for (const bad of ["http://my-app.example.com", "not a url", "https://my-app.example.com/analyze", "https://my-app.example.com/?x=1"]) {
    assert.notEqual(runSync([bad, dir]), 0, `${bad} should be rejected`);
  }
  assert.notEqual(runSync([], 0), 0);
  assert.equal(fs.readFileSync(path.join(dir, "iSolveAI", "config.js"), "utf8"), before);
  void run; // (helper kept for debugging)
});

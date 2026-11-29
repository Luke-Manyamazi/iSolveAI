import test from "node:test";
import assert from "node:assert/strict";

import { redact, normalizeForKey, hashKey } from "./normalize.js";
import { matchRule } from "./rules.js";
import { ExplanationCache } from "./cache.js";
import { DailyLimiter } from "./limiter.js";
import { createApp } from "./server.js";

// ---------- normalization ----------

test("redact removes paths, ips, emails and keeps error codes", () => {
  const out = redact(
    "Error 0x80070005 at C:\\Users\\Luke\\app\\main.js:42:13 from 192.168.1.5:8080 user luke@example.com"
  );
  assert.ok(out.includes("0x80070005"), "error code must survive");
  assert.ok(!out.includes("Luke"), "username must be removed");
  assert.ok(!out.includes("192.168"), "ip must be removed");
  assert.ok(!out.includes("example.com"), "email must be removed");
});

test("redact removes unix paths and long tokens", () => {
  const out = redact(
    "ENOENT: no such file /home/alice/project/src/index.js token abcdefghijklmnopqrstuvwxyz0123456789ABC"
  );
  assert.ok(out.includes("ENOENT"));
  assert.ok(!out.includes("alice"));
  assert.ok(!out.includes("abcdefghijklmnopqrstuvwxyz"));
});

test("same error from different users gets the same cache key", () => {
  const a = redact("Cannot read properties of undefined at /home/bob/app/x.js:10:5");
  const b = redact("cannot read properties of undefined at /home/carol/other/y.js:99:1");
  assert.equal(hashKey(normalizeForKey(a)), hashKey(normalizeForKey(b)));
});

test("different errors get different keys", () => {
  const a = hashKey(normalizeForKey(redact("TypeError: x is not a function")));
  const b = hashKey(normalizeForKey(redact("RangeError: invalid array length")));
  assert.notEqual(a, b);
});

// ---------- rules ----------

test("rules match common errors", () => {
  assert.equal(matchRule("connect ECONNREFUSED <ip>")?.id, "econnrefused");
  assert.equal(matchRule("Error: listen EADDRINUSE: address already in use :::3000")?.id, "eaddrinuse");
  assert.equal(matchRule("Windows Update failed with error 0x8007000D")?.id, "windows-0x8007000d");
  assert.equal(matchRule("NET::ERR_CERT_DATE_INVALID")?.id, "ssl-certificate");
  assert.equal(matchRule("ModuleNotFoundError: No module named 'requests'")?.id, "python-module-missing");
});

test("rules do not match unrelated text or very long traces", () => {
  assert.equal(matchRule("Something weird happened in the printer driver"), null);
  assert.equal(matchRule("ECONNREFUSED " + "x ".repeat(300)), null);
});

// ---------- limiter ----------

test("limiter enforces per-install, per-ip and global caps, and refunds", () => {
  const l = new DailyLimiter({ perInstall: 2, perIp: 10, global: 5 });
  assert.ok(l.consume("a", "1.1.1.1").ok);
  const second = l.consume("a", "1.1.1.1");
  assert.ok(second.ok);
  assert.equal(l.consume("a", "1.1.1.1").reason, "install");
  l.refund(second.ticket);
  assert.ok(l.consume("a", "1.1.1.1").ok);

  const g = new DailyLimiter({ perInstall: 10, perIp: 10, global: 2 });
  assert.ok(g.consume("a", "1").ok);
  assert.ok(g.consume("b", "2").ok);
  assert.equal(g.consume("c", "3").reason, "global");
});

// ---------- cache ----------

test("cache stores, counts hits and evicts oldest", () => {
  const c = new ExplanationCache({ maxEntries: 2 });
  c.set("a", "A");
  c.set("b", "B");
  assert.equal(c.get("a"), "A");
  c.set("c", "C");
  assert.equal(c.size, 2);
  assert.equal(c.get("b"), null, "least recently used entry is evicted");
});

// ---------- end to end ----------

async function withServer(opts, fn) {
  const app = createApp({ cache: new ExplanationCache({}), ...opts });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (body) =>
    fetch(`${base}/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(async (r) => ({ status: r.status, body: await r.json() }));
  try {
    await fn(post, base);
  } finally {
    server.close();
  }
}

test("rule hit never calls the AI", async () => {
  let calls = 0;
  await withServer({ callAI: async () => (calls++, "ai") }, async (post) => {
    const r = await post({ errorText: "connect ECONNREFUSED 127.0.0.1:5432", installId: "install-12345" });
    assert.equal(r.status, 200);
    assert.equal(r.body.source, "rule");
    assert.equal(calls, 0);
  });
});

test("unknown error calls AI once, then repeats come from cache", async () => {
  let calls = 0;
  await withServer({ callAI: async () => (calls++, "explanation text") }, async (post) => {
    const q = { errorText: "Printer driver xyz exploded in a novel way", installId: "install-12345" };
    const first = await post(q);
    assert.equal(first.body.source, "ai");
    const second = await post({ ...q, installId: "other-install-999" });
    assert.equal(second.body.source, "cache");
    assert.equal(calls, 1);
  });
});

test("AI receives redacted text, not the original", async () => {
  let seen = "";
  await withServer({ callAI: async (t) => ((seen = t), "ok") }, async (post) => {
    await post({
      errorText: "Weird failure for luke@example.com at C:\\Users\\Luke\\secret\\a.txt",
      installId: "install-12345",
    });
    assert.ok(!seen.includes("luke@example.com"));
    assert.ok(!seen.includes("Luke"));
  });
});

test("limit returns 429 only for AI calls, and failures are refunded", async () => {
  const limiter = new DailyLimiter({ perInstall: 1, perIp: 10, global: 10 });
  let fail = true;
  await withServer(
    {
      limiter,
      callAI: async () => {
        if (fail) throw new Error("boom");
        return "fine";
      },
    },
    async (post) => {
      const id = "install-12345";
      const failed = await post({ errorText: "novel error one", installId: id });
      assert.equal(failed.status, 502);
      fail = false;
      const ok = await post({ errorText: "novel error two", installId: id });
      assert.equal(ok.status, 200, "failed call was refunded so this one is allowed");
      const limited = await post({ errorText: "novel error three", installId: id });
      assert.equal(limited.status, 429);
      // rules still work when limited
      const rule = await post({ errorText: "ECONNREFUSED", installId: id });
      assert.equal(rule.status, 200);
    }
  );
});

test("simultaneous identical errors share one AI call", async () => {
  let calls = 0;
  await withServer(
    {
      callAI: async () => {
        calls++;
        await new Promise((r) => setTimeout(r, 50));
        return "shared";
      },
    },
    async (post) => {
      const results = await Promise.all(
        [1, 2, 3].map((i) => post({ errorText: "totally novel thing", installId: `install-0000${i}` }))
      );
      assert.ok(results.every((r) => r.status === 200));
      assert.equal(calls, 1);
    }
  );
});

test("rejects empty or non-string input", async () => {
  await withServer({ callAI: async () => "x" }, async (post) => {
    assert.equal((await post({})).status, 400);
    assert.equal((await post({ errorText: "   " })).status, 400);
    assert.equal((await post({ errorText: 123 })).status, 400);
  });
});

// ---------- paid tier ----------

import { LicenseStore, generateLicenseKey } from "./licenses.js";

function makeLicenses() {
  const store = new LicenseStore({});
  const key = generateLicenseKey();
  store.entries = {};
  // add() writes to disk only if a file is set; set entries directly in memory
  store.save = () => {};
  store.add(key, { note: "test" });
  return { store, key };
}

test("license store validates real keys only and stores hashes", () => {
  const { store, key } = makeLicenses();
  assert.ok(store.validate(key));
  assert.equal(store.validate(key + "x"), null);
  assert.equal(store.validate("short"), null);
  assert.equal(store.validate(undefined), null);
  assert.ok(!JSON.stringify(store.entries).includes(key), "plain key must not be stored");
});

test("revoked and expired licenses are rejected", () => {
  const { store, key } = makeLicenses();
  const hash = store.validate(key);
  store.entries[hash].revoked = true;
  assert.equal(store.validate(key), null);
  store.entries[hash].revoked = false;
  store.entries[hash].expiresAt = new Date(Date.now() - 1000).toISOString();
  assert.equal(store.validate(key), null);
});

test("free user hitting the limit gets an upgrade link", async () => {
  const limiter = new DailyLimiter({ perInstall: 1, perIp: 10, global: 10 });
  await withServer(
    { limiter, upgradeUrl: "https://example.com/upgrade", callAI: async () => "ok" },
    async (post) => {
      const id = "install-12345";
      assert.equal((await post({ errorText: "novel one", installId: id })).status, 200);
      const limited = await post({ errorText: "novel two", installId: id });
      assert.equal(limited.status, 429);
      assert.equal(limited.body.upgradeUrl, "https://example.com/upgrade");
    }
  );
});

test("non-https upgrade URLs are never sent to the extension", async () => {
  const limiter = new DailyLimiter({ perInstall: 0, perIp: 10, global: 10 });
  await withServer(
    { limiter, upgradeUrl: "javascript:alert(1)", callAI: async () => "ok" },
    async (post) => {
      const r = await post({ errorText: "novel", installId: "install-12345" });
      assert.equal(r.status, 429);
      assert.equal(r.body.upgradeUrl, undefined);
    }
  );
});

test("paying user gets the higher limit and is not blocked by free caps", async () => {
  const { store, key } = makeLicenses();
  const limiter = new DailyLimiter({ perInstall: 1, perIp: 1, global: 1, perLicense: 3 });
  await withServer(
    { limiter, licenses: store, callAI: async () => "ok" },
    async (post) => {
      const base = { installId: "install-12345", licenseKey: key };
      for (let i = 1; i <= 3; i++) {
        const r = await post({ ...base, errorText: `novel paid error ${i}` });
        assert.equal(r.status, 200, `paid call ${i} should succeed`);
      }
      const over = await post({ ...base, errorText: "novel paid error 4" });
      assert.equal(over.status, 429);
      assert.equal(over.body.upgradeUrl, undefined, "paid users aren't asked to upgrade");
      // free caps (perInstall 1, global 1) did not apply to the paying user
    }
  );
});

test("invalid license key returns 401 instead of silently acting free", async () => {
  const { store } = makeLicenses();
  await withServer({ licenses: store, callAI: async () => "ok" }, async (post) => {
    const r = await post({
      errorText: "novel error",
      installId: "install-12345",
      licenseKey: "isl_definitely-not-real",
    });
    assert.equal(r.status, 401);
    assert.equal(r.body.invalidLicense, true);
  });
});

test("/license endpoint confirms valid and invalid keys", async () => {
  const { store, key } = makeLicenses();
  await withServer({ licenses: store }, async (_post, base) => {
    const check = (licenseKey) =>
      fetch(`${base}/license`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ licenseKey }),
      }).then((r) => r.json());
    assert.deepEqual(await check(key), { valid: true });
    assert.deepEqual(await check("isl_wrong_wrong_wrong"), { valid: false });
  });
});

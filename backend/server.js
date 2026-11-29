import express from "express";
import cors from "cors";
import fetch from "node-fetch";
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { redact, normalizeForKey, hashKey } from "./normalize.js";
import { matchRule } from "./rules.js";
import { ExplanationCache } from "./cache.js";
import { DailyLimiter } from "./limiter.js";
import { LicenseStore } from "./licenses.js";
import { OrderStore } from "./orders.js";
import { loadPaymentConfig, registerPaymentRoutes } from "./payments.js";
import { dataFile, missingVolume, onRailway } from "./paths.js";

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";
const AI_TIMEOUT_MS = 20000;

/** Calls Gemini with the already-redacted error text. Throws on failure. */
export async function callGemini(redactedText) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("Server is missing GEMINI_API_KEY");

  const generationConfig = { maxOutputTokens: 800, temperature: 0.3 };
  // 2.5 Flash bills "thinking" tokens as output. Turn them off for short
  // explanations to keep costs down. Override with GEMINI_THINKING_BUDGET.
  if (/2\.5-flash/.test(GEMINI_MODEL)) {
    generationConfig.thinkingConfig = {
      thinkingBudget: Number(process.env.GEMINI_THINKING_BUDGET ?? 0),
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AI_TIMEOUT_MS);

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [
                {
                  text:
                    "You are an expert IT technician. Explain this error in simple terms, then give short numbered troubleshooting steps. " +
                    "Be concise (under 200 words). Placeholders like <path> or <ip> stand for details that were removed for privacy; don't ask for them.\n\n" +
                    redactedText,
                },
              ],
            },
          ],
          generationConfig,
        }),
      }
    );

    const data = await response.json();

    if (!response.ok) {
      const msg = data?.error?.message || `Gemini returned ${response.status}`;
      throw new Error(msg);
    }

    const parts = data?.candidates?.[0]?.content?.parts;
    const text = Array.isArray(parts)
      ? parts.map((p) => p.text || "").join("").trim()
      : "";
    if (!text) throw new Error("No explanation generated.");
    return text;
  } finally {
    clearTimeout(timer);
  }
}

export function createApp({
  callAI = callGemini,
  cache = new ExplanationCache({
    file: dataFile("cache.json", process.env.CACHE_FILE),
  }),
  limiter = new DailyLimiter({
    perInstall: Number(process.env.DAILY_LIMIT_PER_INSTALL || 20),
    perIp: Number(process.env.DAILY_LIMIT_PER_IP || 60),
    global: Number(process.env.DAILY_LIMIT_GLOBAL || 1000),
    perLicense: Number(process.env.DAILY_LIMIT_PER_LICENSE || 150),
  }),
  licenses = new LicenseStore({
    file: dataFile("licenses.json", process.env.LICENSES_FILE),
  }),
  upgradeUrl = process.env.UPGRADE_URL || "",
  orders = new OrderStore({
    file: dataFile("orders.json", process.env.ORDERS_FILE),
  }),
  paymentConfig = loadPaymentConfig(),
  paynowClient = null,
  fetchImpl,
} = {}) {
  // Only ever hand the extension a plain https link
  const safeUpgradeUrl = /^https:\/\/[^\s]+$/i.test(upgradeUrl) ? upgradeUrl : null;
  const app = express();

  // Only enable if you run behind a proxy/load balancer you control, otherwise
  // every request looks like it comes from the proxy's IP.
  if (process.env.TRUST_PROXY) {
    app.set("trust proxy", Number(process.env.TRUST_PROXY) || true);
  } else if (onRailway()) {
    // Railway puts its own proxy in front of the app, so use the real client IP
    app.set("trust proxy", 1);
  }

  app.use(cors());
  app.use(express.json({ limit: "10kb" }));

  const inFlight = new Map();
  const stats = { rule: 0, cache: 0, ai: 0, limited: 0, failed: 0 };

  // yourIp lets you confirm after deploying that the server sees real client
  // addresses (it should be your own public IP, not an internal one).
  app.get("/health", (req, res) => {
    res.json({ ok: true, cacheEntries: cache.size, yourIp: req.ip, stats });
  });

  // Save everything to disk now (used on shutdown so a redeploy loses nothing)
  app.locals.flush = () => {
    cache.saveNow?.();
    orders.saveNow?.();
  };

  // Lets the extension confirm a pasted license key straight away
  const licenseChecks = new Map();
  app.post("/license", (req, res) => {
    const day = new Date().toISOString().slice(0, 10);
    const ipKey = `${day}:${req.ip}`;
    const n = (licenseChecks.get(ipKey) || 0) + 1;
    licenseChecks.set(ipKey, n);
    if (licenseChecks.size > 10000) licenseChecks.clear();
    if (n > 50) return res.status(429).json({ error: "Too many attempts today." });

    const valid = !!licenses.validate((req.body || {}).licenseKey);
    res.json({ valid });
  });

  // Paynow (Zimbabwe) and PayFast (South Africa) purchases
  registerPaymentRoutes(app, {
    config: paymentConfig,
    orders,
    licenses,
    paynowClient,
    fetchImpl,
  });

  app.post("/analyze", async (req, res) => {
    const { errorText, installId, licenseKey } = req.body || {};
    if (typeof errorText !== "string" || !errorText.trim()) {
      return res.status(400).json({ error: "No error text provided" });
    }

    const redacted = redact(errorText);
    const key = hashKey(normalizeForKey(redacted));

    // 1) Rules: instant and free
    const rule = matchRule(redacted);
    if (rule) {
      stats.rule++;
      return res.json({ explanation: rule.explanation, source: "rule" });
    }

    // 2) Cache: answers we already paid for once
    const cached = cache.get(key);
    if (cached) {
      stats.cache++;
      return res.json({ explanation: cached, source: "cache" });
    }

    // 3) AI, limited so cost stays bounded
    const ip = req.ip || "unknown";
    const id =
      typeof installId === "string" && /^[\w-]{8,64}$/.test(installId)
        ? installId
        : `ip:${ip}`;

    // A license key that was sent but isn't valid gets a clear message
    // instead of silently being treated as a free user.
    let licenseId = null;
    if (typeof licenseKey === "string" && licenseKey.trim()) {
      licenseId = licenses.validate(licenseKey);
      if (!licenseId) {
        return res.status(401).json({
          error: "That license key isn't valid or has expired. Check it in the iSolveAI settings.",
          invalidLicense: true,
        });
      }
    }

    // Identical errors arriving at the same moment share one AI call.
    let pending = inFlight.get(key);
    const isLeader = !pending;
    let ticket = null;

    if (isLeader) {
      const gate = limiter.consume(id, ip, licenseId);
      if (!gate.ok) {
        stats.limited++;
        if (gate.reason === "license") {
          return res.status(429).json({
            error: "You've reached today's limit for your license. It resets daily.",
            limited: true,
          });
        }
        const message =
          gate.reason === "global"
            ? "The free service is very busy today. Upgrade for priority access, or try again tomorrow."
            : "You've reached today's free analysis limit. Upgrade for a higher daily limit, or come back tomorrow.";
        return res.status(429).json({
          error: message,
          limited: true,
          ...(safeUpgradeUrl ? { upgradeUrl: safeUpgradeUrl } : {}),
        });
      }
      ticket = gate.ticket;
      pending = callAI(redacted).finally(() => inFlight.delete(key));
      inFlight.set(key, pending);
    }

    try {
      const explanation = await pending;
      if (isLeader) {
        stats.ai++;
        cache.set(key, explanation);
      }
      return res.json({ explanation, source: "ai" });
    } catch (err) {
      stats.failed++;
      if (isLeader) limiter.refund(ticket);
      console.error("AI call failed:", err.message);
      return res
        .status(502)
        .json({ error: "The AI service is unavailable right now. Please try again." });
    }
  });

  return app;
}

// Start the server only when run directly (not when imported by tests)
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = process.env.PORT || 3000;
  if (!process.env.GEMINI_API_KEY) {
    console.warn("⚠️  GEMINI_API_KEY is not set. AI fallback will fail.");
  }
  if (missingVolume()) {
    console.error(
      "❌ No volume is attached. Licenses, orders and the cache would be erased on every redeploy, so payments are switched OFF. " +
        "Attach a Railway volume (or set DATA_DIR) and redeploy."
    );
  }

  const app = createApp();
  const server = app.listen(port, () =>
    console.log(`✅ Backend running on port ${port}`)
  );

  // Railway stops the old copy when you redeploy: save everything first
  const shutdown = () => {
    app.locals.flush();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

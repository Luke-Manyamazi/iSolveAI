import crypto from "node:crypto";
import express from "express";
import nodeFetch from "node-fetch";
import { Paynow } from "paynow";
import { missingVolume } from "./paths.js";

/**
 * Payments: Paynow (Zimbabwe, EcoCash / OneMoney) and PayFast (South Africa).
 *
 * Flow: the extension calls POST /checkout -> we create an order and start the
 * payment with the provider -> the extension polls GET /order/:id -> once the
 * provider confirms payment, the order is fulfilled: a license key is created
 * and handed back. Keys are derived from the order id with an HMAC secret, so
 * they can be returned again without ever storing the plain key.
 */

const PAYNOW_PAID = new Set(["paid", "awaiting delivery", "delivered"]);
const PAYNOW_FAILED = new Set(["cancelled"]);
const ORDER_EXPIRY_MS = 60 * 60 * 1000;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

export function loadPaymentConfig(env = process.env) {
  // PUBLIC_BASE_URL wins; otherwise use the public address Railway gives the service
  let baseUrl = (
    env.PUBLIC_BASE_URL ||
    (env.RAILWAY_PUBLIC_DOMAIN ? `https://${env.RAILWAY_PUBLIC_DOMAIN}` : "")
  ).replace(/\/+$/, "");

  // Never take payments if the purchase records would be erased on redeploy
  if (missingVolume(env)) baseUrl = "";

  const secret = env.LICENSE_SECRET || "";
  const cfg = {
    baseUrl,
    secret,
    licenseDays: Number(env.LICENSE_DAYS || 30),
    paynow: null,
    payfast: null,
  };

  if (env.PAYNOW_INTEGRATION_ID && env.PAYNOW_INTEGRATION_KEY && env.PAYNOW_AMOUNT) {
    cfg.paynow = {
      id: env.PAYNOW_INTEGRATION_ID,
      key: env.PAYNOW_INTEGRATION_KEY,
      // In the currency your Paynow integration is set up to receive
      amount: Number(env.PAYNOW_AMOUNT),
      currencyLabel: env.PAYNOW_CURRENCY_LABEL || "",
    };
  }
  if (env.PAYFAST_MERCHANT_ID && env.PAYFAST_MERCHANT_KEY && env.PAYFAST_AMOUNT) {
    cfg.payfast = {
      merchantId: env.PAYFAST_MERCHANT_ID,
      merchantKey: env.PAYFAST_MERCHANT_KEY,
      passphrase: env.PAYFAST_PASSPHRASE || "",
      amount: Number(env.PAYFAST_AMOUNT),
      sandbox: env.PAYFAST_SANDBOX === "true",
    };
  }
  return cfg;
}

export function paymentsEnabled(cfg) {
  return /^https:\/\//.test(cfg.baseUrl) && cfg.secret.length >= 16;
}

export function deriveLicenseKey(secret, orderId) {
  const mac = crypto
    .createHmac("sha256", secret)
    .update(`license:${orderId}`)
    .digest("base64url");
  return `isl_${mac.slice(0, 27)}`;
}

/** PHP-style urlencode, which PayFast uses when computing signatures. */
export function phpUrlEncode(value) {
  return encodeURIComponent(String(value))
    .replace(/%20/g, "+")
    .replace(/[!'()*~]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}

/**
 * PayFast signature: name=value pairs joined by &, in order, values trimmed and
 * url-encoded, empty values skipped, passphrase appended, then MD5.
 */
export function payfastSignature(pairs, passphrase = "", { notification = false } = {}) {
  // Outgoing payment forms skip empty values; PayFast's own notifications are
  // signed over every field exactly as sent, so those are not trimmed or skipped.
  const parts = [];
  for (const [k, v] of pairs) {
    if (k === "signature") continue;
    const val = notification ? String(v) : String(v).trim();
    if (!notification && val === "") continue;
    parts.push(`${k}=${phpUrlEncode(val)}`);
  }
  let str = parts.join("&");
  if (passphrase) str += `&passphrase=${phpUrlEncode(passphrase.trim())}`;
  return crypto.createHash("md5").update(str).digest("hex");
}

const htmlEscape = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const page = (title, body) =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${htmlEscape(title)}</title>` +
  `<body style="font-family:system-ui,sans-serif;max-width:480px;margin:15vh auto;padding:0 16px;text-align:center"><h2>${htmlEscape(title)}</h2><p>${body}</p></body>`;

/** Accepts 077..., 77..., +26377..., 26377...; returns local format 077xxxxxxx or null. */
export function normalizeZimPhone(input) {
  const digits = String(input || "").replace(/[\s()-]/g, "").replace(/^\+/, "");
  const m = digits.match(/^(?:263|0)?(7\d{8})$/);
  return m ? `0${m[1]}` : null;
}

export function registerPaymentRoutes(app, deps) {
  const {
    config,
    orders,
    licenses,
    paynowClient = null,
    fetchImpl = nodeFetch,
    now = () => Date.now(),
  } = deps;

  const enabled = paymentsEnabled(config);

  const paynow =
    paynowClient ||
    (enabled && config.paynow
      ? new Paynow(
          config.paynow.id,
          config.paynow.key,
          `${config.baseUrl}/webhooks/paynow`,
          `${config.baseUrl}/pay/return`
        )
      : null);

  const payfastHost = config.payfast?.sandbox ? "sandbox.payfast.co.za" : "www.payfast.co.za";

  function fulfill(order) {
    const key = deriveLicenseKey(config.secret, order.id);
    licenses.ensure(key, {
      note: `order ${order.id} via ${order.provider}`,
      orderId: order.id,
      provider: order.provider,
      expiresAt: new Date(now() + config.licenseDays * 86400000).toISOString(),
    });
    orders.update(order.id, { status: "paid", paidAt: now() });
  }

  // ---- what can the user pay with? ----
  app.get("/plans", (_req, res) => {
    const providers = [];
    if (enabled && config.paynow) {
      providers.push({
        id: "paynow",
        label: "EcoCash / OneMoney (Zimbabwe)",
        amount: config.paynow.amount,
        currency: config.paynow.currencyLabel,
      });
    }
    if (enabled && config.payfast) {
      providers.push({
        id: "payfast",
        label: "PayFast (South Africa)",
        amount: config.payfast.amount,
        currency: "ZAR",
      });
    }
    res.json({ providers, days: config.licenseDays });
  });

  // ---- start a purchase ----
  const checkoutAttempts = new Map();
  app.post("/checkout", async (req, res) => {
    if (!enabled) return res.status(503).json({ error: "Payments aren't available right now." });

    const day = new Date(now()).toISOString().slice(0, 10);
    const ipKey = `${day}:${req.ip}`;
    const attempts = (checkoutAttempts.get(ipKey) || 0) + 1;
    checkoutAttempts.set(ipKey, attempts);
    if (checkoutAttempts.size > 10000) checkoutAttempts.clear();
    if (attempts > 20) return res.status(429).json({ error: "Too many attempts today." });

    const { provider, email, phone, method } = req.body || {};
    const orderId = crypto.randomBytes(16).toString("hex");

    try {
      if (provider === "paynow") {
        if (!paynow || !config.paynow) return res.status(400).json({ error: "That payment option isn't available." });
        // Paynow requires an email for mobile payments; it goes straight to
        // Paynow and is never stored on our side.
        if (typeof email !== "string" || !EMAIL_RE.test(email.trim()) || email.length > 120) {
          return res.status(400).json({ error: "Please enter a valid email address." });
        }
        const cleanEmail = email.trim();
        const localPhone = normalizeZimPhone(phone);
        if (!localPhone) return res.status(400).json({ error: "Enter a valid Zimbabwe mobile number, e.g. 0771234567." });
        const mobileMethod = method === "onemoney" ? "onemoney" : "ecocash";

        const payment = paynow.createPayment(orderId, cleanEmail);
        payment.add("iSolveAI Pro", config.paynow.amount);
        const result = await paynow.sendMobile(payment, localPhone, mobileMethod);

        // The SDK returns undefined when the request itself failed
        if (!result || !result.success) {
          console.error("Paynow init failed:", result?.error || "no response");
          return res.status(502).json({
            error: result?.error || "Couldn't start the payment. Please try again.",
          });
        }
        orders.create({
          id: orderId,
          provider: "paynow",
          amount: config.paynow.amount,
          status: "pending",
          pollUrl: result.pollUrl,
          createdAt: now(),
        });
        return res.json({
          orderId,
          instructions: result.instructions || "Approve the payment prompt on your phone.",
        });
      }

      if (provider === "payfast") {
        if (!config.payfast) return res.status(400).json({ error: "That payment option isn't available." });
        // PayFast asks the customer for their details on its own page, so we
        // collect nothing. The unguessable order id is the only key to the page.
        orders.create({
          id: orderId,
          provider: "payfast",
          amount: config.payfast.amount,
          status: "pending",
          createdAt: now(),
        });
        return res.json({ orderId, redirectUrl: `${config.baseUrl}/pay/payfast/${orderId}` });
      }

      return res.status(400).json({ error: "Unknown payment option." });
    } catch (err) {
      console.error("Checkout failed:", err.message);
      return res.status(502).json({ error: "Couldn't start the payment. Please try again." });
    }
  });

  // ---- PayFast hosted-checkout page: auto-submitting signed form ----
  app.get("/pay/payfast/:id", (req, res) => {
    const order = orders.get(req.params.id);

    if (!enabled || !config.payfast || !order || order.provider !== "payfast" || order.status !== "pending") {
      return res.status(404).send(page("Link not valid", "This payment link isn't valid or has expired. Please start again from the extension."));
    }

    const pf = config.payfast;
    const pairs = [
      ["merchant_id", pf.merchantId],
      ["merchant_key", pf.merchantKey],
      ["return_url", `${config.baseUrl}/pay/return`],
      ["cancel_url", `${config.baseUrl}/pay/cancel`],
      ["notify_url", `${config.baseUrl}/webhooks/payfast`],
      ["m_payment_id", order.id],
      ["amount", pf.amount.toFixed(2)],
      ["item_name", "iSolveAI Pro"],
    ];
    const signature = payfastSignature(pairs, pf.passphrase);
    const inputs = [...pairs, ["signature", signature]]
      .filter(([, v]) => String(v).trim() !== "")
      .map(([k, v]) => `<input type="hidden" name="${htmlEscape(k)}" value="${htmlEscape(String(v).trim())}">`)
      .join("");
    res
      .type("html")
      .send(
        `<!doctype html><meta charset="utf-8"><title>Redirecting to PayFast</title>` +
          `<body style="font-family:system-ui,sans-serif;text-align:center;margin-top:20vh">Redirecting you to PayFast…` +
          `<form id="f" method="post" action="https://${payfastHost}/eng/process">${inputs}<noscript><button>Continue to PayFast</button></noscript></form>` +
          `<script>document.getElementById("f").submit()</script></body>`
      );
  });

  app.get("/pay/return", (_req, res) =>
    res.send(page("Thanks!", "You can close this tab and return to the iSolveAI extension. Your license activates automatically within a minute."))
  );
  app.get("/pay/cancel", (_req, res) =>
    res.send(page("Payment cancelled", "No payment was taken. You can close this tab."))
  );

  // ---- extension asks: has this order been paid? ----
  app.get("/order/:id", async (req, res) => {
    const order = orders.get(req.params.id);
    if (!order) return res.status(404).json({ status: "unknown" });

    if (order.status === "paid") {
      return res.json({ status: "paid", licenseKey: deriveLicenseKey(config.secret, order.id) });
    }
    if (order.status === "failed") return res.json({ status: "failed" });
    if (now() - order.createdAt > ORDER_EXPIRY_MS) return res.json({ status: "expired" });

    // Paynow: ask Paynow directly (authoritative; hash is verified by the SDK)
    if (order.provider === "paynow" && order.pollUrl && paynow && now() - (order.lastPolled || 0) > 2500) {
      orders.update(order.id, { lastPolled: now() });
      try {
        const s = await paynow.pollTransaction(order.pollUrl);
        const status = String(s?.status || "").toLowerCase();
        const amountOk = Math.abs(Number(s?.amount) - order.amount) < 0.01;
        if (s && s.reference === order.id && PAYNOW_PAID.has(status) && amountOk) {
          fulfill(order);
          return res.json({ status: "paid", licenseKey: deriveLicenseKey(config.secret, order.id) });
        }
        if (s && PAYNOW_FAILED.has(status)) {
          orders.update(order.id, { status: "failed" });
          return res.json({ status: "failed" });
        }
      } catch (err) {
        console.error("Paynow poll failed:", err.message);
      }
    }
    return res.json({ status: "pending" });
  });

  // ---- Paynow status update (optional speed-up; polling also works) ----
  app.post("/webhooks/paynow", express.text({ type: "*/*", limit: "10kb" }), (req, res) => {
    try {
      if (paynow && typeof req.body === "string") {
        const s = paynow.parseStatusUpdate(req.body); // throws if the hash doesn't match
        const order = orders.get(s.reference);
        const status = String(s.status || "").toLowerCase();
        if (
          order && order.provider === "paynow" && order.status === "pending" &&
          PAYNOW_PAID.has(status) && Math.abs(Number(s.amount) - order.amount) < 0.01
        ) {
          fulfill(order);
        }
      }
    } catch (err) {
      console.error("Paynow webhook rejected:", err.message);
    }
    res.sendStatus(200);
  });

  // ---- PayFast ITN: signature, server confirmation, amount, status ----
  app.post("/webhooks/payfast", express.text({ type: "*/*", limit: "10kb" }), async (req, res) => {
    try {
      const raw = typeof req.body === "string" ? req.body : "";
      const pairs = [...new URLSearchParams(raw).entries()];
      const data = Object.fromEntries(pairs);
      const pf = config.payfast;
      const order = orders.get(data.m_payment_id);

      if (!pf || !order || order.provider !== "payfast" || order.status !== "pending") throw new Error("unknown or already processed order");

      // Accept either signing style so a small difference in how PayFast
      // handles empty fields can't lock out real payments. Authenticity is
      // still enforced by PayFast's own "validate" call below.
      const sigOk =
        payfastSignature(pairs, pf.passphrase, { notification: true }) === data.signature ||
        payfastSignature(pairs, pf.passphrase) === data.signature;
      if (!sigOk) throw new Error("bad signature");

      if (Math.abs(Number(data.amount_gross) - order.amount) > 0.01) throw new Error("amount mismatch");

      // PayFast confirms the notification really came from them
      const confirm = await fetchImpl(`https://${payfastHost}/eng/query/validate`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: raw,
        signal: AbortSignal.timeout(10000),
      });
      const verdict = (await confirm.text()).trim();
      if (verdict !== "VALID") throw new Error(`validate said ${verdict.slice(0, 20)}`);

      if (data.payment_status === "COMPLETE") fulfill(order);
      else if (data.payment_status === "CANCELLED" || data.payment_status === "FAILED") {
        orders.update(order.id, { status: "failed" });
      }
    } catch (err) {
      console.error("PayFast ITN rejected:", err.message);
    }
    res.sendStatus(200);
  });
}

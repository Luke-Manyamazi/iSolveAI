// Shared configuration and helpers for the iSolveAI extension.
// Single source of truth for the backend endpoint.
const ISOLVEAI_API_URL =
  "https://2v26rfw8ph.execute-api.eu-north-1.amazonaws.com/prod/analyze";
const ISOLVEAI_LICENSE_URL = ISOLVEAI_API_URL.replace(/\/analyze$/, "/license");

// Anonymous per-install ID so the backend can apply fair-use limits
// without collecting any personal information.
async function getInstallId() {
  try {
    const stored = await chrome.storage.local.get("installId");
    if (stored.installId) return stored.installId;
    const id = crypto.randomUUID();
    await chrome.storage.local.set({ installId: id });
    return id;
  } catch (e) {
    return "unknown";
  }
}

// Paid-tier license key (optional), kept in local extension storage.
async function getLicenseKey() {
  try {
    const stored = await chrome.storage.local.get("licenseKey");
    return stored.licenseKey || "";
  } catch (e) {
    return "";
  }
}

async function setLicenseKey(key) {
  if (key) await chrome.storage.local.set({ licenseKey: key });
  else await chrome.storage.local.remove("licenseKey");
}

// Returns true (valid), false (invalid), or null if it couldn't be checked.
async function checkLicense(key) {
  try {
    const res = await fetch(ISOLVEAI_LICENSE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ licenseKey: key }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.valid === true;
  } catch (e) {
    return null;
  }
}

// Sends the text to the backend. Always resolves with the parsed JSON body
// (explanation, or error / upgradeUrl), even for limit (429) or license (401)
// responses. Throws only if the server can't be reached or answers badly.
async function callBackend(errorText) {
  const [installId, licenseKey] = await Promise.all([
    getInstallId(),
    getLicenseKey(),
  ]);
  const res = await fetch(ISOLVEAI_API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      errorText,
      installId,
      ...(licenseKey ? { licenseKey } : {}),
    }),
  });
  try {
    return await res.json();
  } catch (e) {
    throw new Error(`Backend responded with ${res.status} ${res.statusText}`);
  }
}

// Only allow plain https links from the server to be shown as buttons.
function safeUpgradeUrl(url) {
  return typeof url === "string" && /^https:\/\/[^\s]+$/i.test(url) ? url : null;
}

// ---------------------------------------------------------------------------
// Buying a license (Paynow / EcoCash in Zimbabwe, PayFast in South Africa)
// ---------------------------------------------------------------------------
const ISOLVEAI_API_BASE = ISOLVEAI_API_URL.replace(/\/analyze$/, "");
const ISOLVEAI_ORDER_ALARM = "isolveai-order";
const ISOLVEAI_ORDER_MAX_AGE_MS = 70 * 60 * 1000;

// Which payment options does the server offer? Returns {providers, days} or null.
async function getPlans() {
  try {
    const res = await fetch(`${ISOLVEAI_API_BASE}/plans`);
    if (!res.ok) return null;
    return await res.json();
  } catch (e) {
    return null;
  }
}

// Starts a purchase. Resolves {ok, data}; data.error holds a readable message.
async function startCheckout(body) {
  try {
    const res = await fetch(`${ISOLVEAI_API_BASE}/checkout`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, data };
  } catch (e) {
    return { ok: false, data: { error: "Couldn't reach the server. Check your connection." } };
  }
}

async function setPendingOrder(orderId) {
  await chrome.storage.local.set({ pendingOrder: { orderId, startedAt: Date.now() } });
}

async function getPendingOrder() {
  const stored = await chrome.storage.local.get("pendingOrder");
  return stored.pendingOrder || null;
}

async function clearPendingOrder() {
  await chrome.storage.local.remove("pendingOrder");
}

// Checks the saved order once. When it has been paid, the license key is
// saved automatically. Returns "none" | "pending" | "paid" | "failed" | "expired".
async function checkPendingOrder() {
  const pending = await getPendingOrder();
  if (!pending) return "none";
  if (Date.now() - pending.startedAt > ISOLVEAI_ORDER_MAX_AGE_MS) {
    await clearPendingOrder();
    return "expired";
  }
  try {
    const res = await fetch(`${ISOLVEAI_API_BASE}/order/${encodeURIComponent(pending.orderId)}`);
    const data = await res.json().catch(() => ({}));
    if (data.status === "paid" && data.licenseKey) {
      await setLicenseKey(data.licenseKey);
      await clearPendingOrder();
      return "paid";
    }
    if (data.status === "failed" || data.status === "expired" || res.status === 404) {
      await clearPendingOrder();
      return data.status === "failed" ? "failed" : "expired";
    }
    return "pending";
  } catch (e) {
    return "pending"; // offline: try again later
  }
}

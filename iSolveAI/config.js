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

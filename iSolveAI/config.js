// Shared configuration for the iSolveAI extension.
// Single source of truth for the backend endpoint.
const ISOLVEAI_API_URL =
  "https://2v26rfw8ph.execute-api.eu-north-1.amazonaws.com/prod/analyze";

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

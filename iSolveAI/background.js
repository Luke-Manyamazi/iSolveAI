// Shared helpers (API URL, license storage, order checking)
importScripts("config.js");

// Create context menu
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "analyzeError",
    title: "Analyze Error with iSolveAI",
    contexts: ["selection"]
  });
});

// Handle context menu click
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === "analyzeError") {
    // Send selected text to content script
    chrome.tabs.sendMessage(tab.id, { errorText: info.selectionText });
  }
});

// While a purchase is waiting to be confirmed, check on it in the background,
// so the license still activates if the popup was closed (for example when
// the PayFast page opened in a new tab).
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== ISOLVEAI_ORDER_ALARM) return;
  const status = await checkPendingOrder();
  if (status === "pending") return;
  await chrome.alarms.clear(ISOLVEAI_ORDER_ALARM);
  if (status === "paid") {
    chrome.action.setBadgeBackgroundColor({ color: "#16a34a" });
    chrome.action.setBadgeText({ text: "✓" });
  }
});

// Resume watching after the browser restarts
chrome.runtime.onStartup.addListener(async () => {
  if (await getPendingOrder()) {
    chrome.alarms.create(ISOLVEAI_ORDER_ALARM, { periodInMinutes: 1 });
  }
});

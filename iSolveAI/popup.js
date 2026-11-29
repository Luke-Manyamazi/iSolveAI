const analyzeBtn = document.getElementById("analyzeBtn");
const resultDiv = document.getElementById("result");
const resultCard = document.getElementById("resultCard");
const copyBtn = document.getElementById("copyBtn");
const closeBtn = document.getElementById("closeBtn");
const errorTextArea = document.getElementById("errorText");
const upgradeBox = document.getElementById("upgradeBox");
const upgradeLink = document.getElementById("upgradeLink");
const licenseInput = document.getElementById("licenseInput");
const saveLicenseBtn = document.getElementById("saveLicenseBtn");
const licenseStatus = document.getElementById("licenseStatus");
const upgradeDetails = document.getElementById("upgradeDetails");
const planBox = document.getElementById("planBox");
const planIntro = document.getElementById("planIntro");
const planButtons = document.getElementById("planButtons");
const payForm = document.getElementById("payForm");
const payEmail = document.getElementById("payEmail");
const payPhone = document.getElementById("payPhone");
const payMethod = document.getElementById("payMethod");
const payNowBtn = document.getElementById("payNowBtn");
const payStatus = document.getElementById("payStatus");

// Guard: if essential elements are missing, don't initialize handlers
if (!analyzeBtn || !resultDiv || !errorTextArea) {
  console.warn("popup.js: missing required DOM elements");
}

// Analyze Error Function
async function analyzeError(errorText) {
  resultDiv.textContent = "🔍 Analyzing error...";
  analyzeBtn.disabled = true;
  analyzeBtn.textContent = "Analyzing...";
  resultCard.classList.remove("hidden");
  upgradeBox.classList.add("hidden");

  try {
    let explanation;

    // Try Chrome built-in AI first
    if (chrome.ai && chrome.ai.generate) {
      const response = await chrome.ai.generate({
        model: "writer",
        prompt: `You are an expert IT technician. Explain this error in simple terms and suggest step-by-step troubleshooting instructions:\n\n${errorText}`,
        max_tokens: 200,
      });
      explanation = response.output_text || "⚠️ No explanation generated.";
    } else {
      // Send to backend (Gemini API)
      const data = await callBackend(errorText);
      const upgradeUrl = safeUpgradeUrl(data && data.upgradeUrl);
      if (upgradeUrl) {
        upgradeLink.href = upgradeUrl;
        upgradeBox.classList.remove("hidden");
      }
      if (data && data.limited) upgradeDetails.open = true;

      if (data && data.explanation) {
        explanation = data.explanation;
      } else if (data && data.error) {
        explanation = "⚠️ " +
          (typeof data.error === "string" ? data.error : JSON.stringify(data.error));
      } else {
        explanation = "⚠️ No explanation generated.";
      }
    }

    resultDiv.textContent = explanation;
  } catch (error) {
    resultDiv.textContent = "❌ Error: " + error.message;
  } finally {
    analyzeBtn.disabled = false;
    analyzeBtn.textContent = "🔍 Analyze";
  }
}

// Analyze button click
analyzeBtn.addEventListener("click", () => {
  const errorText = errorTextArea.value.trim();
  if (!errorText) return alert("Please enter an error message.");
  analyzeError(errorText);
});

// Pressing Enter triggers Analyze (Shift+Enter adds newline)
errorTextArea.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault(); // prevent newline
    analyzeBtn.click(); // simulate button click
  }
});

// Copy button
copyBtn.addEventListener("click", () => {
  navigator.clipboard.writeText(resultDiv.textContent).then(() => {
    copyBtn.textContent = "✅ Copied!";
    setTimeout(() => (copyBtn.textContent = "📋 Copy"), 1500);
  });
});

// Close button
closeBtn.addEventListener("click", () => {
  window.close();
});

// License key (paid tier)
getLicenseKey().then((key) => {
  if (key) licenseStatus.textContent = "✅ License saved";
});

saveLicenseBtn.addEventListener("click", async () => {
  const key = licenseInput.value.trim();
  if (!key) {
    await setLicenseKey("");
    licenseStatus.textContent = "License removed";
    return;
  }
  licenseStatus.textContent = "Checking...";
  const valid = await checkLicense(key);
  if (valid === false) {
    licenseStatus.textContent = "❌ That key isn't valid";
    return;
  }
  await setLicenseKey(key);
  licenseInput.value = "";
  licenseStatus.textContent =
    valid === true ? "✅ License activated" : "Saved (couldn't verify right now)";
});

// ---------------------------------------------------------------------------
// Buying a license
// ---------------------------------------------------------------------------
let selectedProvider = null;
let plans = null;
let watchTimer = null;

function priceLabel(p) {
  const amount = Number(p.amount).toFixed(2);
  return p.currency ? `${p.currency} ${amount}` : amount;
}

function setPayStatus(text) {
  payStatus.textContent = text;
}

async function loadPlans() {
  plans = await getPlans();
  if (!plans || !plans.providers || plans.providers.length === 0) return;
  planBox.classList.remove("hidden");
  planIntro.textContent = `Get a higher daily limit for ${plans.days} days. Pay once, no subscription.`;
  planButtons.textContent = "";
  for (const p of plans.providers) {
    const btn = document.createElement("button");
    btn.textContent = `${p.label}: ${priceLabel(p)}`;
    btn.addEventListener("click", () => selectProvider(p, btn));
    planButtons.appendChild(btn);
  }
}

function selectProvider(provider, btn) {
  selectedProvider = provider;
  for (const b of planButtons.children) b.classList.remove("selected");
  btn.classList.add("selected");
  const isPaynow = provider.id === "paynow";
  payEmail.classList.toggle("hidden", !isPaynow);
  payPhone.classList.toggle("hidden", !isPaynow);
  payMethod.classList.toggle("hidden", !isPaynow);
  payNowBtn.textContent = `Pay ${priceLabel(provider)}`;
  payForm.classList.remove("hidden");
  setPayStatus("");
}

async function startPayment() {
  if (!selectedProvider) return;
  const body = { provider: selectedProvider.id };
  if (selectedProvider.id === "paynow") {
    body.email = payEmail.value.trim();
    body.phone = payPhone.value.trim();
    body.method = payMethod.value;
    if (!body.email || !body.phone) {
      setPayStatus("Enter your email and mobile number.");
      return;
    }
  }

  payNowBtn.disabled = true;
  setPayStatus("Starting payment...");
  const { ok, data } = await startCheckout(body);
  payNowBtn.disabled = false;

  if (!ok || !data.orderId) {
    setPayStatus(data.error || "Couldn't start the payment. Please try again.");
    return;
  }

  await setPendingOrder(data.orderId);
  chrome.alarms.create(ISOLVEAI_ORDER_ALARM, { periodInMinutes: 1 });

  const link = safeUpgradeUrl(data.redirectUrl);
  if (link) {
    setPayStatus("Complete the payment in the new tab. Your license activates automatically afterwards.");
    chrome.tabs.create({ url: link });
  } else {
    setPayStatus(data.instructions || "Approve the payment on your phone.");
  }
  watchOrder();
}

// While the popup is open, check often. If it closes, the background alarm
// keeps checking once a minute.
function watchOrder() {
  clearInterval(watchTimer);
  watchTimer = setInterval(async () => {
    const status = await checkPendingOrder();
    if (status === "pending") return;
    clearInterval(watchTimer);
    chrome.alarms.clear(ISOLVEAI_ORDER_ALARM);
    if (status === "paid") {
      setPayStatus(`✅ Payment received. Your license is active for ${plans ? plans.days : 30} days.`);
      licenseStatus.textContent = "✅ License activated";
      payForm.classList.add("hidden");
      chrome.action.setBadgeText({ text: "" });
    } else if (status === "failed") {
      setPayStatus("Payment was cancelled or didn't go through. You weren't charged.");
    } else if (status === "expired") {
      setPayStatus("That payment timed out. If you were charged, contact support with your payment reference.");
    }
  }, 3000);
}

payNowBtn.addEventListener("click", startPayment);

// On open: clear the "paid" badge, load options, and resume any waiting payment
(async () => {
  chrome.action.setBadgeText({ text: "" });
  await loadPlans();
  const status = await checkPendingOrder();
  if (status === "paid") {
    upgradeDetails.open = true;
    setPayStatus("✅ Payment received. Your license is active.");
    licenseStatus.textContent = "✅ License activated";
  } else if (status === "pending") {
    upgradeDetails.open = true;
    setPayStatus("Waiting for your payment to be confirmed...");
    watchOrder();
  }
})();

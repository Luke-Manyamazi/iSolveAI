# iSolveAI

> An AI-assisted Chrome extension for turning technical error messages into clear explanations and practical troubleshooting steps.

## Overview

iSolveAI is a Chrome extension built to help IT support technicians troubleshoot unfamiliar errors faster. A user can enter or select an error message, send it for AI analysis, and receive a concise explanation together with step-by-step troubleshooting guidance.

The project combines a browser extension UI with a Node.js backend and an AI provider, while keeping API credentials out of the extension code.

## Features

- Analyze errors from Windows, macOS, Linux, and web applications
- Generate plain-language explanations and troubleshooting steps
- Analyze selected text through the browser context menu
- Keyboard-first workflow: Enter to analyze, Shift+Enter for a new line
- Copy generated analysis to the clipboard
- Scrollable result card for longer responses
- Support for a backend AI fallback
- Clean, lightweight Chrome extension popup

## How It Works

```text
Error message / selected text
            │
            ▼
     Chrome Extension
            │
            ▼
       AI analysis
      ┌─────┴─────┐
      ▼           ▼
 Built-in AI   Node.js backend
                  │
                  ▼
             AI provider
            │
            ▼
 Explanation + troubleshooting steps
```

## Tech Stack

| Layer | Technologies |
|---|---|
| Extension | Chrome Extension APIs, HTML, CSS, JavaScript |
| Backend | Node.js |
| AI | Google Gemini / OpenAI-compatible backend integration |
| Configuration | Environment variables |

## Project Structure

```text
iSolveAI/
├── backend/          # Node.js AI backend
├── popup.html        # Extension popup
├── popup.js          # Extension logic
├── popup.css         # Popup styling
├── manifest.json     # Chrome extension manifest
└── README.md
```

## Getting Started

### 1. Clone the repository

```bash
git clone https://github.com/Luke-Manyamazi/iSolveAI.git
cd iSolveAI
```

### 2. Load the extension

1. Open Chrome and visit `chrome://extensions/`.
2. Enable **Developer mode**.
3. Select **Load unpacked**.
4. Choose the repository directory.

### 3. Configure the backend

```bash
cd backend
npm install
```

Create a local `.env` file containing the AI provider credentials expected by the backend. **Never commit API keys or other secrets to Git.**

Start the backend using the repository's Node.js entry point, then ensure the extension is configured to call the correct local API endpoint.

## Engineering Highlights

- Designed around a real IT-support workflow rather than a generic AI chatbot
- Browser context-menu integration for faster troubleshooting
- Separation between extension UI and server-side AI credentials
- Fallback architecture for different AI execution environments
- Practical focus on reducing time spent searching documentation and forums

## Roadmap

- Dark mode
- Error categorization by operating system and application type
- Additional AI model providers
- Improved diagnostics and troubleshooting history

## How the backend keeps costs low

Each request goes through three steps, cheapest first:

1. **Rules** answer very common errors (`ECONNREFUSED`, `ENOENT`, Windows `0x8007000D`, SSL problems and more) instantly and for free. Add your own in `backend/rules.js`.
2. **Shared cache** returns answers the AI already produced for the same error. Text is redacted first (paths, emails, IPs, tokens) so the same error from different users produces the same cache entry, and no personal details are stored.
3. **Gemini** is called only when nothing local matches. Its answer is saved to the cache for next time. AI calls are limited per install, per IP and globally per day.

### Free and paid tiers

When a free user reaches their daily limit, the extension opens an **Upgrade** panel. A paid license raises their daily limit (`DAILY_LIMIT_PER_LICENSE`) and exempts them from the free per-IP and global caps.

### Paying

- **Zimbabwe:** [Paynow](https://www.paynow.co.zw) with **EcoCash** or **OneMoney**. The customer enters their email and mobile number, approves the prompt on their phone, and the license activates automatically.
- **South Africa:** [PayFast](https://payfast.io). The customer is sent to PayFast's checkout page; the license activates automatically when PayFast confirms the payment.

Each purchase is a one-off payment for `LICENSE_DAYS` days (default 30), with no auto-renewal. The server confirms every payment with the provider before issuing a key. Paynow is checked directly via its poll URL, and PayFast notifications are checked for signature, amount and PayFast's own "validate" call. Keys are derived from the order with an HMAC secret, and only a hash is stored. Orders hold no email or phone number.

Setup steps for each provider are in [docs/PAYMENTS_SETUP.md](docs/PAYMENTS_SETUP.md). To host the backend, follow [docs/DEPLOY_RAILWAY.md](docs/DEPLOY_RAILWAY.md); for local use copy `backend/.env.example` to `backend/.env`.

### Issuing a key by hand

You can still create a key manually (for example for a free trial or a customer who paid another way):

```bash
cd backend
node scripts/create-license.js "customer@example.com" 30   # optional: expires in 30 days
```

The key is printed once; only its hash is stored in `backend/data/licenses.json`. Delete an entry (or set `"revoked": true`) to cancel a license; no restart needed.

Run the tests with `cd backend && npm test`.

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | none | Required for the AI fallback |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Gemini model name |
| `DAILY_LIMIT_PER_INSTALL` | 20 | Free AI analyses per install per day |
| `DAILY_LIMIT_PER_IP` | 60 | AI analyses per IP per day |
| `DAILY_LIMIT_GLOBAL` | 1000 | Hard daily ceiling on free AI calls for the whole service |
| `DAILY_LIMIT_PER_LICENSE` | 150 | AI analyses per paid license per day |
| `UPGRADE_URL` | unset | Optional extra https link shown when the free limit is reached |
| `PUBLIC_BASE_URL` | unset | Public https address of this server (payment callbacks). Payments stay off without it |
| `LICENSE_SECRET` | unset | 16+ character secret for deriving license keys. Required for payments |
| `LICENSE_DAYS` | 30 | How long a purchased license lasts |
| `PAYNOW_INTEGRATION_ID` / `PAYNOW_INTEGRATION_KEY` | unset | From your Paynow integration |
| `PAYNOW_AMOUNT` | unset | Price, in the currency your Paynow integration receives |
| `PAYFAST_MERCHANT_ID` / `PAYFAST_MERCHANT_KEY` / `PAYFAST_PASSPHRASE` | unset | From your PayFast account |
| `PAYFAST_AMOUNT` | unset | Price in ZAR |
| `PAYFAST_SANDBOX` | false | `true` to use PayFast's sandbox while testing |
| `DATA_DIR` | Railway volume, else `backend/data` | Folder for licenses, orders and the cache. Set it if you aren't using a Railway volume |
| `ORDERS_FILE`, `LICENSES_FILE`, `CACHE_FILE` | inside the data folder | Optional per-file overrides |
| `TRUST_PROXY` | unset | Set to `1` when running behind a proxy or load balancer |

See [PRIVACY.md](PRIVACY.md) and [docs/CHROME_WEB_STORE_CHECKLIST.md](docs/CHROME_WEB_STORE_CHECKLIST.md) for publishing.

## Security Note

API keys and secrets should only exist in local environment variables or the hosting provider's secret store. Do not place provider credentials in `popup.js`, `manifest.json`, committed `.env` files, or documentation.

## License

MIT License.

## Author

Luke Manyamazi

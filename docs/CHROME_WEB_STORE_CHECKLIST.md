# Publishing iSolveAI to the Chrome Web Store

iSolveAI is a Chrome extension, so it goes on the **Chrome Web Store**, not Google Play. Google Play is for Android apps. Once listed, the extension also installs on Edge, Brave and other Chromium browsers.

## 1. Before you submit

- [ ] **Deploy the backend** somewhere public with HTTPS (the extension currently points at an AWS API Gateway URL). Make sure that deployment runs *this* backend code, not an older copy.
- [ ] Set `GEMINI_API_KEY` on the server. Optionally set `DAILY_LIMIT_PER_INSTALL`, `DAILY_LIMIT_PER_IP` and `DAILY_LIMIT_GLOBAL`. The global limit is your hard ceiling on AI spend per day.
- [ ] If the server sits behind a load balancer or API Gateway, set `TRUST_PROXY=1`. Without it, every user looks like the same IP and the per-IP limit will block everyone.
- [ ] If you deploy on **AWS Lambda**, the local cache file won't persist. Swap `ExplanationCache` for DynamoDB, or host the backend on a normal server or container instead.
- [ ] In Google AI Studio / Cloud, **set a spending cap or billing alert** on the API key.
- [ ] Update `ISOLVEAI_API_URL` in `iSolveAI/config.js` and the `host_permissions` entry in `manifest.json` if the backend URL changes.
- [ ] Host `PRIVACY.md` at a public URL (the GitHub link to the file works) and add your contact email to it.
- [ ] Test the unpacked extension: `chrome://extensions`, turn on Developer mode, Load unpacked, select the `iSolveAI/` folder. Test both the popup and the right-click "Analyze Error" on a normal web page.

## 2. Developer account

- Register at the Chrome Web Store Developer Dashboard with a Google account. There is a one-time registration fee (about $5 at the time of writing; confirm in the dashboard).

## 3. Package

- Zip the **contents** of the `iSolveAI/` folder (so `manifest.json` is at the top level of the zip). Exclude `icon.png` at the folder root (the 2.7 MB source image) to keep the package small.

## 4. Store listing

You will be asked for:

- [ ] Name, short description, detailed description. Say clearly that selected/pasted text is sent to a server and processed by AI.
- [ ] Icon 128x128 (already in `icons/`).
- [ ] At least one screenshot and a small promo tile. Check the dashboard for the exact required sizes.
- [ ] Category (e.g. Developer Tools or Productivity) and language.
- [ ] Privacy policy URL.

## 5. Privacy practices tab (where most rejections happen)

- [ ] **Single purpose:** "Explains error messages the user selects or pastes, using AI, and suggests troubleshooting steps."
- [ ] **Permission justifications:**
  - `contextMenus`: adds the right-click "Analyze Error" option.
  - `activeTab` / `scripting`: show the explanation on the page the user selected text on.
  - `storage`: stores an anonymous random install ID used for fair-use limits.
  - Host permission for the API URL: sends the text the user chose to the analysis server.
  - Content script on all sites: needed to show the explanation tooltip next to selected text on any page. (Reviewers sometimes question broad access. If you get pushback, switch to injecting the script on demand with `activeTab` + `scripting` instead of `<all_urls>`.)
- [ ] **Data disclosure:** declare that the extension handles *website content / user-provided text* (the text the user analyzes), and that it is sent off-device. Certify that it isn't sold or used for unrelated purposes.
- [ ] Confirm the code is not obfuscated and loads no remote code. (iSolveAI loads none.)

## 6. Submit and wait

- [ ] Submit for review. Review times vary, and new developers sometimes wait longer.
- [ ] Read any rejection email carefully; fixes are usually a permission justification or privacy wording.

## 7. Paid tier

How it works: free users get a daily AI limit. When they hit it, the extension shows an **Upgrade** link. After they pay, you send them a license key (`node scripts/create-license.js`), and they paste it into the extension's "License key" box for a higher limit.

Still to do on your side:

- [ ] **Pick a payment provider and create a checkout link**, then set it as `UPGRADE_URL`. Check that the provider can pay out in the country where you're based before choosing; this varies a lot and I couldn't verify it for you. A "merchant of record" service (it handles sales tax for you) is simpler for a solo developer than raw Stripe. The Chrome Web Store has no built-in payments.
- [ ] **Choose a price above your worst-case cost.** At the default 150 AI calls a day, one license costs roughly $0.15 a day at most (about $4.50 a month), based on a rough $0.001 per call. Real use will be well below that because of the rules and cache. Re-check Gemini pricing before setting the price.
- [ ] **Route `/license` in API Gateway** (if you stay on AWS) in addition to `/analyze`, otherwise the extension can't verify a key when it is saved. It still saves the key, but shows "couldn't verify right now".
- [ ] Decide how licenses are issued. Manually with the script is fine to start; once sales grow, have your provider's webhook call a small endpoint that creates the key and emails it.
- [ ] Update the store description and `PRIVACY.md` with your provider's name.
- [ ] Read the current Chrome Web Store policies on paid features and subscriptions before listing, since developers have reported policy questions about subscriptions in extensions.

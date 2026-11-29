# iSolveAI Privacy Policy

_Last updated: 29 November 2026_

iSolveAI is a browser extension that explains error messages. This policy describes what data it handles. If anything here changes, this page will be updated.

## What the extension does with your data

**Text you analyze.** When you paste text into the popup, or select text on a page and choose "Analyze Error with iSolveAI", that text is sent to the iSolveAI server so it can be explained. The extension does not read any other page content, and does nothing until you ask it to analyze text.

**Before anything is processed, the server removes details that are likely to be personal**, such as file paths (which often contain your username), email addresses, IP addresses, GUIDs, timestamps and long token-like strings. Please still avoid pasting passwords, API keys or other secrets.

**AI processing.** If the error is not one the server already knows, the redacted text is sent to Google's Gemini API to generate the explanation. Google processes it under its own terms and privacy policy. If your browser provides built-in on-device AI, the extension may use that instead, and the text then stays on your device.

**Saved answers.** To make the service faster and cheaper, the server saves the AI's explanation together with a one-way hash (a fingerprint) of the redacted error. It does not save your original text, and does not link saved answers to you.

**Anonymous install ID.** The extension generates a random ID and stores it in your browser's local extension storage. It is sent with each request so the server can apply a fair daily usage limit. It is not linked to your name, email or account, and iSolveAI has no accounts.

**License key (optional, paid tier).** If you buy a higher limit and enter a license key, it is stored in your browser's local extension storage and sent with your requests so the server can confirm your purchase. The server stores only a one-way hash of license keys. Payments are handled by our payment provider; iSolveAI never sees your card details.

**Payments.** If you buy a license, payment is handled by Paynow (Zimbabwe) or PayFast (South Africa), not by iSolveAI. For EcoCash or OneMoney we pass the email address and mobile number you enter straight to Paynow to start the payment; we do not store them. PayFast collects your details on its own page. We keep only an anonymous order record (a random order ID, the amount and whether it was paid). We never see your card details, wallet PIN or bank information. The providers handle your data under their own privacy policies.

**IP address.** Your IP address is used in server memory to enforce usage limits and prevent abuse. It is not stored with your errors.

## What we do not do

- We do not sell your data.
- We do not use your data for advertising.
- We do not track your browsing or read pages you have not asked us to analyze.
- We do not transfer your data to third parties except Google (Gemini) and, if you buy a license, Paynow or PayFast as described above, or where the law requires it.

## Your choices

You can stop using the extension at any time. Uninstalling it removes the install ID from your browser. Because saved answers are not linked to you, they cannot be traced back to your install.

## Contact

Questions about this policy: **[add your contact email here]**

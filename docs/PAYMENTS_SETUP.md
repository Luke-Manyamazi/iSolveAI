# Payments setup: Paynow (Zimbabwe) and PayFast (South Africa)

Both are optional and independent. The extension only shows the options you configure. If neither is set, the upgrade panel doesn't appear.

## 0. Common setup

1. Host the backend on a public **https** address and set `PUBLIC_BASE_URL` to it (no trailing slash). Paynow and PayFast call this address back.
2. Set `LICENSE_SECRET` to a long random value (`openssl rand -hex 32`). Keep it safe. Don't change it once you've sold licenses.
3. Make sure these paths all reach the server: `/analyze`, `/license`, `/plans`, `/checkout`, `/order/*`, `/pay/*`, `/webhooks/*`. If you're on AWS API Gateway, the easiest option is a catch-all proxy route (`/{proxy+}`).
4. The extension talks to the same host as `ISOLVEAI_API_URL` in `iSolveAI/config.js`. If you change the host, update `config.js` and the `host_permissions` in `manifest.json`.
5. Licenses, orders and the cache are saved to local files in `backend/data/`. That works on a normal server or VPS. On AWS Lambda those files won't persist, so use a server, or move them to DynamoDB first.

## 1. Paynow (EcoCash / OneMoney, Zimbabwe)

1. Register at [paynow.co.zw](https://www.paynow.co.zw) and add the bank account you want paid into. Paynow's merchant page says settlement goes to a Zimbabwean bank account.
2. Create an **Integration** and note its **Integration ID** and **Integration Key**. In the integration's settings, make sure **EcoCash** (and OneMoney, if you want it) is enabled; otherwise Paynow rejects mobile payments.
3. Set in `backend/.env`: `PAYNOW_INTEGRATION_ID`, `PAYNOW_INTEGRATION_KEY`, `PAYNOW_AMOUNT` (the price, in the currency that integration receives) and optionally `PAYNOW_CURRENCY_LABEL` (e.g. `USD`) so the price is shown with its currency.
4. **Test mode:** a new integration starts in test mode. Per Paynow's docs, use these numbers: `0771111111` (success after 5 s), `0772222222` (success after 30 s), `0773333333` (cancelled), `0774444444` (insufficient balance). In test mode the email you enter **must be the email of your own Paynow merchant account**.
5. When a test payment works end to end, request to go live from the Integration Keys section in Paynow.

Notes:

- Settlement timing depends on your account. Paynow's merchant page says EcoCash payments settle the next day, and accounts that aren't verified settle weekly (Tuesdays). Check the current terms.
- Paynow charges a per-transaction commission. See their fees page.
- The server counts a payment as received when Paynow reports `Paid`, `Awaiting Delivery` or `Delivered`, and the amount matches. **Confirm these status names against a real test transaction.** They were not all listed on the Paynow documentation pages I could read.

## 2. PayFast (South Africa)

1. Create a merchant account at [payfast.io](https://payfast.io). **Check you're eligible first.** PayFast's FAQ describes verification with FICA documents (company, sole trader or non-profit) and is aimed at South African businesses. If you're based elsewhere, confirm with PayFast before building around it.
2. In the PayFast dashboard, set a **passphrase** (strongly recommended) and note your **Merchant ID** and **Merchant Key**.
3. Set `PAYFAST_MERCHANT_ID`, `PAYFAST_MERCHANT_KEY`, `PAYFAST_PASSPHRASE`, `PAYFAST_AMOUNT` (in ZAR) and `PAYFAST_SANDBOX=true`.
4. Test with a **PayFast sandbox** account, then set `PAYFAST_SANDBOX=false` (or remove it) and use your live credentials.

How it's checked: PayFast posts a notification to `/webhooks/payfast`. The server checks the signature, that the amount matches, and asks PayFast itself to confirm the notification (its "validate" endpoint) before issuing a license. **Test this in the sandbox before going live.** I could not run it against PayFast's servers, and the signature details were written from PayFast's documented method, not verified against a live notification.

## 3. What a purchase looks like

- **EcoCash:** the customer enters email, mobile number and picks EcoCash/OneMoney. They get a prompt on their phone, approve it with their PIN, and within seconds the extension shows "License activated".
- **PayFast:** a new tab opens on PayFast. After paying, the extension activates the license automatically (it keeps checking in the background even though the popup closed).
- Each purchase lasts `LICENSE_DAYS` (default 30) and does not renew. They buy again when it ends.

## 4. If something goes wrong

- Server logs show why a payment or notification was rejected (`Paynow poll failed`, `PayFast ITN rejected: ...`).
- A customer who paid but has no license: find their order in `backend/data/orders.json` (status `pending`), check the payment in the Paynow/PayFast dashboard, and if it's genuinely paid, issue a key by hand with `node scripts/create-license.js "customer@example.com" 30`.

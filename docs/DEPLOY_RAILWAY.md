# Deploying the backend on Railway

Railway runs the backend as a normal always-on server and gives it a disk (a **volume**) that survives redeploys. That matters here, because licenses, purchase records and the cache are saved to files.

**Cost:** Railway's Hobby plan is $5 a month and includes $5 of usage plus a 5 GB volume. Whether a small app like this stays inside that credit depends on traffic, so watch the usage page in your first month. Check Railway's [current plans](https://docs.railway.com/pricing/plans.md).

## 1. Get the code onto the branch Railway will deploy

Merge the pull request for `fix/extension-bugs-and-cost-controls` into `main` (or deploy that branch while you test).

## 2. Create the service

1. In Railway, create a **new project** and choose **Deploy from GitHub repo**, then pick `iSolveAI`.
2. Open the service, go to the **Settings** tab and set **Root Directory** to `/backend`. Railway then only pulls files from that folder.
3. You don't need a Dockerfile or a Railway config file. Railway detects Node and runs `npm start`. (Railway has marked its `railway.json` config-file feature as deprecated, so this repo doesn't use one.)

## 3. Attach a volume (important)

1. Add a **volume** to the service with mount path `/data`.
2. That's all. Railway sets `RAILWAY_VOLUME_MOUNT_PATH`, and the server saves its files there automatically.

Good to know:

- **Without a volume the server switches payments off** and logs `No volume is attached`. This protects you from taking money and then losing the purchase records on the next redeploy.
- A service can have **one** volume, and you can't run more than one copy of a service that has a volume. Keep it at one copy. (The limits and the files live in that one server.)
- Redeploying a service with a volume causes a **short downtime**, even with a health check.

## 4. Give it a public address

In the service's networking settings, generate a **public domain** (it looks like `something.up.railway.app`). Railway provides it to the app as `RAILWAY_PUBLIC_DOMAIN`, and the server uses it automatically as its public address for payment callbacks. You don't need to set `PUBLIC_BASE_URL` unless you add your own domain.

## 5. Add your settings (Variables tab)

| Variable | Needed for | Notes |
| --- | --- | --- |
| `GEMINI_API_KEY` | AI answers | Set a spending alert in Google too |
| `LICENSE_SECRET` | Payments | Long random value: `openssl rand -hex 32`. Never change it after selling |
| `PAYNOW_INTEGRATION_ID`, `PAYNOW_INTEGRATION_KEY`, `PAYNOW_AMOUNT` | EcoCash / OneMoney | See [PAYMENTS_SETUP.md](PAYMENTS_SETUP.md) |
| `PAYFAST_MERCHANT_ID`, `PAYFAST_MERCHANT_KEY`, `PAYFAST_PASSPHRASE`, `PAYFAST_AMOUNT`, `PAYFAST_SANDBOX` | PayFast | `PAYFAST_SANDBOX=true` while testing |
| `DAILY_LIMIT_PER_INSTALL`, `DAILY_LIMIT_PER_IP`, `DAILY_LIMIT_GLOBAL`, `DAILY_LIMIT_PER_LICENSE` | Optional | Defaults are 20 / 60 / 1000 / 150 |

Everything else (port, public address, volume path, proxy settings) is picked up from Railway automatically. Keep real keys in Railway's variables, never in the repo.

## 6. Check it works

Open these in your browser (replace the domain):

- `https://YOUR-DOMAIN/health` should show `"ok": true`. Look at `yourIp`: it should be **your own public IP** (search "what is my IP"). If it shows an internal address instead, set the variable `TRUST_PROXY` to `2` and redeploy.
- `https://YOUR-DOMAIN/plans` should list EcoCash and/or PayFast if you set them up. An empty list means payments are off: check `LICENSE_SECRET`, the payment variables, and the deploy logs for `No volume is attached`.

## 7. Point the extension at it

From the repo root, on your computer:

```bash
node scripts/set-api-url.mjs https://YOUR-DOMAIN
```

This updates both `iSolveAI/config.js` and `iSolveAI/manifest.json`. Then reload the extension in `chrome://extensions` (the refresh icon) and test: select some text, right-click, **Analyze Error with iSolveAI**.

Test payments with the providers' test modes first (see PAYMENTS_SETUP.md).

## 8. Back up the volume

Turn on backups for the volume (Railway supports manual and automated volume backups; see its [Volumes](https://docs.railway.com/volumes/reference.md) docs). `licenses.json` is the file you can't afford to lose.

## 9. Retire the old AWS setup

Once the extension points at Railway and works, delete the old AWS API and function so they can't keep billing you.

## Troubleshooting

| Problem | What to do |
| --- | --- |
| Logs say `No volume is attached` | Add the volume (step 3) and redeploy |
| Errors like "permission denied" writing to `/data` | Railway's docs say to set the variable `RAILWAY_RUN_UID` to `0` for services that run as a non-root user |
| Domain shows an error page after a successful deploy | Check the port in the service's networking settings. The server listens on the `PORT` Railway provides |
| Everyone gets "daily limit reached" quickly | `yourIp` in `/health` is probably an internal address; see step 6 |
| Payment made but no license | See "If something goes wrong" in PAYMENTS_SETUP.md |

Sources: Railway docs on [volumes](https://docs.railway.com/volumes/reference.md), [variables](https://docs.railway.com/variables/reference), [deploying from a subdirectory](https://docs.railway.com/guides/monorepo) and [config as code](https://docs.railway.com/config-as-code/reference.md).

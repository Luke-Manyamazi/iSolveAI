// Usage: node scripts/create-license.js "customer@example.com" [days]
// Prints a new license key ONCE. Email it to the customer after they pay.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LicenseStore, generateLicenseKey } from "../licenses.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const file =
  process.env.LICENSES_FILE || path.join(__dirname, "..", "data", "licenses.json");

const note = process.argv[2] || "";
const days = Number(process.argv[3]) || 0;

const store = new LicenseStore({ file });
const key = generateLicenseKey();
store.add(key, {
  note,
  ...(days > 0
    ? { expiresAt: new Date(Date.now() + days * 86400000).toISOString() }
    : {}),
});

console.log(`License key (shown once): ${key}`);
console.log(`Stored hashed in: ${file}`);
if (days > 0) console.log(`Expires in ${days} days`);

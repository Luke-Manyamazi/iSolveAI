// Usage: node scripts/create-license.js "customer@example.com" [days]
// Prints a new license key ONCE. Email it to the customer after they pay.
import { LicenseStore, generateLicenseKey } from "../licenses.js";
import { dataFile } from "../paths.js";

// Same location the server uses (DATA_DIR, Railway volume, or backend/data)
const file = dataFile("licenses.json", process.env.LICENSES_FILE);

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

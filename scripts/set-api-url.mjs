// Points the extension at your server.
//
// Usage:  node scripts/set-api-url.mjs https://your-app.up.railway.app
//
// Updates both places that must agree:
//   - iSolveAI/config.js     (the address the extension calls)
//   - iSolveAI/manifest.json (the address the extension is allowed to call)
//
// Optional second argument: the repo folder to change (used by the tests).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = process.argv[3] ? path.resolve(process.argv[3]) : path.join(here, "..");

function fail(message) {
  console.error(`✗ ${message}`);
  process.exit(1);
}

const input = process.argv[2];
if (!input) fail("Give the server address, e.g. node scripts/set-api-url.mjs https://your-app.up.railway.app");

let url;
try {
  url = new URL(input);
} catch {
  fail(`"${input}" is not a valid address.`);
}
if (url.protocol !== "https:") fail("The address must start with https://");
if ((url.pathname !== "/" && url.pathname !== "") || url.search || url.hash) {
  fail("Use just the address, with no path. Example: https://your-app.up.railway.app");
}
const origin = url.origin;

// config.js
const configPath = path.join(root, "iSolveAI", "config.js");
let config = fs.readFileSync(configPath, "utf8");
const pattern = /(const ISOLVEAI_API_URL =\s*)"https:\/\/[^"]+"/;
if (!pattern.test(config)) fail("Couldn't find ISOLVEAI_API_URL in iSolveAI/config.js");
config = config.replace(pattern, `$1"${origin}/analyze"`);
fs.writeFileSync(configPath, config);

// manifest.json
const manifestPath = path.join(root, "iSolveAI", "manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
manifest.host_permissions = [`${origin}/*`];
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");

console.log(`✓ Extension now uses ${origin}`);
console.log("  Reload it in chrome://extensions (click the refresh icon) to apply.");

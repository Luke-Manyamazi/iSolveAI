import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

/**
 * License keys for the paid tier.
 *
 * Only a SHA-256 hash of each key is stored, so a leaked licenses file does
 * not leak usable keys. Create keys with: node scripts/create-license.js "note"
 * (the plain key is printed once, then it cannot be recovered).
 *
 * To revoke a license, delete its entry (or set "revoked": true). The file is
 * re-read automatically when it changes, no restart needed.
 *
 * Like the cache, this is a local file: fine on a normal server, but on AWS
 * Lambda use DynamoDB (or your payment provider's license API) instead.
 */
export function hashLicense(key) {
  return crypto.createHash("sha256").update(String(key).trim()).digest("hex");
}

export function generateLicenseKey() {
  return `isl_${crypto.randomBytes(18).toString("base64url")}`;
}

export class LicenseStore {
  constructor({ file } = {}) {
    this.file = file;
    this.entries = {};
    this.mtime = 0;
    this.reload();
  }

  reload() {
    if (!this.file) return;
    try {
      const stat = fs.statSync(this.file);
      if (stat.mtimeMs === this.mtime) return;
      this.entries = JSON.parse(fs.readFileSync(this.file, "utf8"));
      this.mtime = stat.mtimeMs;
    } catch {
      this.entries = {};
      this.mtime = 0;
    }
  }

  /** Returns a stable license id (the hash) if the key is valid, else null. */
  validate(key) {
    if (typeof key !== "string" || key.length < 10 || key.length > 100) return null;
    this.reload();
    const hash = hashLicense(key);
    const entry = this.entries[hash];
    if (!entry || entry.revoked) return null;
    if (entry.expiresAt && Date.now() > Date.parse(entry.expiresAt)) return null;
    return hash;
  }

  /** Adds the license only if it doesn't exist yet. Safe to call twice. */
  ensure(key, meta = {}) {
    this.reload();
    if (this.entries[hashLicense(key)]) return false;
    this.add(key, meta);
    return true;
  }

  add(key, meta = {}) {
    this.reload();
    this.entries[hashLicense(key)] = { createdAt: new Date().toISOString(), ...meta };
    this.save();
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.entries, null, 2));
    fs.renameSync(tmp, this.file);
    this.mtime = fs.statSync(this.file).mtimeMs;
  }
}

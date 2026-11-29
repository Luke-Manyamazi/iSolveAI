import fs from "node:fs";
import path from "node:path";

/**
 * Pending and completed purchases. Deliberately holds NO personal data:
 * no email and no phone number (those go straight to the payment provider).
 * Only an unguessable order id, provider, amount and status are kept.
 *
 * Local JSON file like the cache and license store; on serverless hosts use
 * a database instead.
 */
export class OrderStore {
  constructor({ file, ttlMs = 7 * 24 * 60 * 60 * 1000 } = {}) {
    this.file = file;
    this.ttlMs = ttlMs;
    this.map = new Map();
    this.saveTimer = null;
    if (file) {
      try {
        const obj = JSON.parse(fs.readFileSync(file, "utf8"));
        for (const [k, v] of Object.entries(obj)) this.map.set(k, v);
      } catch {
        // none yet
      }
    }
  }

  create(order) {
    this.purge();
    this.map.set(order.id, order);
    this.scheduleSave();
    return order;
  }

  get(id) {
    return this.map.get(id) || null;
  }

  update(id, patch) {
    const order = this.map.get(id);
    if (!order) return null;
    Object.assign(order, patch);
    this.scheduleSave();
    return order;
  }

  purge() {
    const cutoff = Date.now() - this.ttlMs;
    for (const [id, o] of this.map) {
      if (o.createdAt < cutoff) this.map.delete(id);
    }
  }

  scheduleSave() {
    if (!this.file || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveNow();
    }, 500);
    this.saveTimer.unref?.();
  }

  saveNow() {
    if (!this.file) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.map)));
      fs.renameSync(tmp, this.file);
    } catch (err) {
      console.error("Order save failed:", err.message);
    }
  }
}

import fs from "node:fs";
import path from "node:path";

/**
 * Small persistent cache of error -> explanation. Stores only a hash of the
 * redacted error plus the explanation, never the user's original text.
 *
 * NOTE: this writes to a local JSON file. That works on a normal server with
 * a persistent disk (e.g. a Railway volume). On serverless hosts the filesystem
 * is temporary, so swap this class for a database (same get/set interface).
 */
export class ExplanationCache {
  constructor({ file, maxEntries = 5000 } = {}) {
    this.file = file;
    this.maxEntries = maxEntries;
    this.map = new Map();
    this.saveTimer = null;
    this.load();
  }

  load() {
    if (!this.file) return;
    try {
      const raw = fs.readFileSync(this.file, "utf8");
      const obj = JSON.parse(raw);
      for (const [k, v] of Object.entries(obj)) this.map.set(k, v);
    } catch {
      // no cache yet, or unreadable: start empty
    }
  }

  // The Map's insertion order doubles as recency order: the oldest-used
  // entry is always first, and every read moves the entry to the end.
  get(key) {
    const entry = this.map.get(key);
    if (!entry) return null;
    entry.hits = (entry.hits || 0) + 1;
    this.map.delete(key);
    this.map.set(key, entry);
    this.scheduleSave();
    return entry.explanation;
  }

  set(key, explanation) {
    this.map.delete(key);
    this.map.set(key, { explanation, hits: 0, createdAt: Date.now() });
    this.evictIfNeeded();
    this.scheduleSave();
  }

  evictIfNeeded() {
    while (this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next().value;
      this.map.delete(oldest);
    }
  }

  scheduleSave() {
    if (!this.file || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveNow();
    }, 2000);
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
      console.error("Cache save failed:", err.message);
    }
  }

  get size() {
    return this.map.size;
  }
}

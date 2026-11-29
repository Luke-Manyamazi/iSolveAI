/**
 * Daily usage limits that apply ONLY to calls that cost money (AI calls).
 * Rule and cache hits are free, so they are never counted.
 *
 * Free users are limited three ways:
 *  - per install (anonymous ID from the extension)
 *  - per IP address (installId can be faked, IP is harder to rotate)
 *  - one global daily ceiling for the whole service
 *
 * Paying users (valid license key) have their own higher per-license limit.
 * They are not blocked by the per-IP limit (offices share one IP) or by the
 * global free-tier ceiling, because their payments cover the cost. Their
 * spend is bounded by number of licenses x perLicense.
 *
 * In memory: resets on restart and is per server instance. Fine for a first
 * release; move to Redis/DynamoDB if you run several instances.
 */
export class DailyLimiter {
  constructor({ perInstall, perIp, global, perLicense = 150 }) {
    this.perInstall = perInstall;
    this.perIp = perIp;
    this.global = global;
    this.perLicense = perLicense;
    this.day = this.today();
    this.counts = new Map();
    this.globalCount = 0;
  }

  today() {
    return new Date().toISOString().slice(0, 10);
  }

  rollover() {
    const d = this.today();
    if (d !== this.day) {
      this.day = d;
      this.counts.clear();
      this.globalCount = 0;
    }
  }

  /**
   * Returns { ok: true, ticket } and records the use, or { ok: false, reason }.
   * Pass licenseId for a paying user. Keep the ticket to refund a failed call.
   */
  consume(installId, ip, licenseId = null) {
    this.rollover();

    if (licenseId) {
      const key = `l:${licenseId}`;
      if ((this.counts.get(key) || 0) >= this.perLicense) {
        return { ok: false, reason: "license" };
      }
      this.counts.set(key, (this.counts.get(key) || 0) + 1);
      return { ok: true, ticket: { keys: [key], global: false } };
    }

    if (this.globalCount >= this.global) {
      return { ok: false, reason: "global" };
    }
    const installKey = `i:${installId}`;
    const ipKey = `p:${ip}`;
    if ((this.counts.get(installKey) || 0) >= this.perInstall) {
      return { ok: false, reason: "install" };
    }
    if ((this.counts.get(ipKey) || 0) >= this.perIp) {
      return { ok: false, reason: "ip" };
    }
    this.counts.set(installKey, (this.counts.get(installKey) || 0) + 1);
    this.counts.set(ipKey, (this.counts.get(ipKey) || 0) + 1);
    this.globalCount += 1;
    return { ok: true, ticket: { keys: [installKey, ipKey], global: true } };
  }

  /** Give a use back, e.g. when the AI call failed and cost nothing. */
  refund(ticket) {
    if (!ticket) return;
    for (const key of ticket.keys) {
      const n = this.counts.get(key) || 0;
      if (n > 0) this.counts.set(key, n - 1);
    }
    if (ticket.global && this.globalCount > 0) this.globalCount -= 1;
  }
}

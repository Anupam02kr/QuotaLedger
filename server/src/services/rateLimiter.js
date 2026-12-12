/**
 * Sliding-Window Rate Limiter with a Redis-ready async interface.
 * Tracks per-minute request timestamps in a rolling 60-second window.
 */
export class SlidingWindowRateLimiter {
  constructor(windowMs = 60_000) {
    this.windowMs = windowMs;
    this.buckets = new Map();
  }

  /**
   * Checks and records a hit within the rolling window.
   * @param {string} keyId
   * @param {number} limitPerMinute
   * @param {number} nowMs
   * @returns {Promise<{allowed: boolean, currentCount: number, limit: number, remaining: number, retryAfterSeconds: number}>}
   */
  async consume(keyId, limitPerMinute, nowMs = Date.now()) {
    const id = String(keyId);
    const cutoff = nowMs - this.windowMs;
    let timestamps = this.buckets.get(id);

    if (!timestamps) {
      timestamps = [];
      this.buckets.set(id, timestamps);
    }

    // Prune expired timestamps outside the rolling 60s window
    let firstValidIdx = 0;
    while (firstValidIdx < timestamps.length && timestamps[firstValidIdx] <= cutoff) {
      firstValidIdx++;
    }
    if (firstValidIdx > 0) {
      timestamps.splice(0, firstValidIdx);
    }

    if (timestamps.length >= limitPerMinute) {
      const oldestTs = timestamps[0] ?? nowMs;
      const retryAfterMs = Math.max(1000, oldestTs + this.windowMs - nowMs);
      return {
        allowed: false,
        currentCount: timestamps.length,
        limit: limitPerMinute,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
      };
    }

    timestamps.push(nowMs);
    return {
      allowed: true,
      currentCount: timestamps.length,
      limit: limitPerMinute,
      remaining: Math.max(0, limitPerMinute - timestamps.length),
      retryAfterSeconds: 0,
    };
  }

  /**
   * Returns current active request count in the rolling 60s window without consuming.
   */
  async peek(keyId, nowMs = Date.now()) {
    const id = String(keyId);
    const cutoff = nowMs - this.windowMs;
    const timestamps = this.buckets.get(id) || [];
    const active = timestamps.filter((ts) => ts > cutoff);
    this.buckets.set(id, active);
    return active.length;
  }

  reset(keyId) {
    if (keyId) {
      this.buckets.delete(String(keyId));
    } else {
      this.buckets.clear();
    }
  }
}

export const rateLimiter = new SlidingWindowRateLimiter(60_000);

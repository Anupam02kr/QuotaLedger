import { UsageEvent } from '../models/UsageEvent.js';

/**
 * In-memory fast-path + MongoDB-backed idempotency replay store.
 * Also tracks in-flight keys so simultaneous duplicate requests wait for the first decision.
 */
class IdempotencyStore {
  constructor(maxEntries = 10_000, ttlMs = 24 * 60 * 60 * 1000) {
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
    this.cache = new Map();
    this.inFlight = new Map();
  }

  _buildCacheKey(apiKeyId, idempotencyKey) {
    return `${String(apiKeyId)}::${idempotencyKey}`;
  }

  /**
   * Look up a prior decision in memory first, then MongoDB UsageEvent.
   */
  async get(apiKeyId, idempotencyKey) {
    if (!idempotencyKey) return null;
    const cacheKey = this._buildCacheKey(apiKeyId, idempotencyKey);

    const cached = this.cache.get(cacheKey);
    if (cached) {
      if (Date.now() - cached.cachedAt < this.ttlMs) {
        return cached.record;
      }
      this.cache.delete(cacheKey);
    }

    // If another request with the same key is currently in flight, wait for it
    const pending = this.inFlight.get(cacheKey);
    if (pending) {
      try {
        return await pending;
      } catch {
        // Fall through to DB lookup
      }
    }

    const dbEvent = await UsageEvent.findOne({ idempotencyKey }).lean();
    if (!dbEvent) return null;

    if (String(dbEvent.apiKeyId) !== String(apiKeyId)) {
      return null;
    }

    const record = {
      statusCode: dbEvent.statusCode,
      outcome: dbEvent.outcome,
      tierServed: dbEvent.tierServed,
      billedUnits: dbEvent.billedUnits,
      requestedUnits: dbEvent.requestedUnits,
      endpoint: dbEvent.endpoint,
      body: {
        status: dbEvent.statusCode < 400 ? 'ok' : 'error',
        outcome: dbEvent.outcome,
        endpoint: dbEvent.endpoint,
        tierServed: dbEvent.tierServed,
        requestedUnits: dbEvent.requestedUnits,
        billedUnits: dbEvent.billedUnits,
        idempotencyKey,
        replayed: true,
      },
    };

    this.set(apiKeyId, idempotencyKey, record);
    return record;
  }

  registerInFlight(apiKeyId, idempotencyKey, promise) {
    if (!idempotencyKey) return;
    const cacheKey = this._buildCacheKey(apiKeyId, idempotencyKey);
    this.inFlight.set(cacheKey, promise);
    promise.finally(() => {
      if (this.inFlight.get(cacheKey) === promise) {
        this.inFlight.delete(cacheKey);
      }
    });
  }

  set(apiKeyId, idempotencyKey, record) {
    if (!idempotencyKey) return;
    const cacheKey = this._buildCacheKey(apiKeyId, idempotencyKey);
    if (this.cache.size >= this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) this.cache.delete(oldestKey);
    }
    this.cache.set(cacheKey, {
      cachedAt: Date.now(),
      record,
    });
  }

  clear() {
    this.cache.clear();
    this.inFlight.clear();
  }
}

export const idempotencyStore = new IdempotencyStore();

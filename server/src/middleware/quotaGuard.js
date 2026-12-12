import { performance } from 'perf_hooks';
import { ApiKey } from '../models/ApiKey.js';
import { UsageEvent } from '../models/UsageEvent.js';
import { hashApiKey } from '../utils/crypto.js';
import { rateLimiter } from '../services/rateLimiter.js';
import { idempotencyStore } from '../services/idempotencyCache.js';
import { evaluateKeyAnomaly } from '../services/anomalyDetector.js';

const KEY_CACHE_TTL_MS = 2000;
const keyCacheByHash = new Map();

export function invalidateKeyCache() {
  keyCacheByHash.clear();
}

async function lookupApiKeyByHash(keyHash) {
  const cached = keyCacheByHash.get(keyHash);
  if (cached && Date.now() - cached.cachedAt < KEY_CACHE_TTL_MS) {
    return cached.doc;
  }
  const doc = await ApiKey.findOne({ keyHash }).lean();
  if (doc) {
    keyCacheByHash.set(keyHash, { cachedAt: Date.now(), doc });
  }
  return doc;
}

/**
 * QuotaLedger Gateway Enforcement Middleware
 * Order of operations (SRS Section 3):
 * (1) Verify X-API-Key & active status
 * (2) Check X-Idempotency-Key replay
 * (3) Enforce 60-second rolling burst limit
 * (4) Atomically reserve monthly units or apply DOWNGRADE_TIER / SOFT_ALERT_ONLY / reject 429
 * (5) Log UsageEvent on response 'finish' event without blocking delivery
 */
export function quotaGuard(defaultUnits = 5) {
  return async function quotaGuardMiddleware(req, res, next) {
    const startMs = performance.now();

    const rawKey = req.header('X-API-Key')?.trim();
    if (!rawKey) {
      return res.status(401).json({ error: 'Missing X-API-Key header' });
    }

    const idempotencyKey = req.header('X-Idempotency-Key')?.trim() || undefined;
    const requestedUnitsRaw = Number(req.body?.requestedUnits ?? req.body?.units ?? defaultUnits);
    const requestedUnits = Number.isFinite(requestedUnitsRaw) && requestedUnitsRaw >= 1
      ? Math.round(requestedUnitsRaw)
      : defaultUnits;

    try {
      // (1) Verify X-API-Key & active status
      const keyHash = hashApiKey(rawKey);
      const keyDoc = await lookupApiKeyByHash(keyHash);

      if (!keyDoc) {
        return res.status(401).json({ error: 'Invalid API key' });
      }
      if (keyDoc.status !== 'active') {
        return res.status(403).json({
          error: `API key is ${keyDoc.status}`,
          status: keyDoc.status,
        });
      }

      // (2) Check X-Idempotency-Key replay
      let resolveInFlight = null;
      if (idempotencyKey) {
        const prior = await idempotencyStore.get(keyDoc._id, idempotencyKey);
        if (prior) {
          res.setHeader('X-Idempotent-Replay', 'true');
          if (prior.outcome === 'DOWNGRADED') {
            res.setHeader('X-Quota-Degraded', 'true');
            res.setHeader('X-Quota-Tier', prior.tierServed);
          }
          const checkMs = Number((performance.now() - startMs).toFixed(2));
          res.setHeader('X-Gateway-Check-Ms', String(checkMs));
          return res.status(prior.statusCode).json({
            ...prior.body,
            replayed: true,
          });
        }

        const inFlightPromise = new Promise((resolve) => {
          resolveInFlight = resolve;
        });
        idempotencyStore.registerInFlight(keyDoc._id, idempotencyKey, inFlightPromise);
      }

      const finalizeIdempotency = (record) => {
        if (idempotencyKey) {
          idempotencyStore.set(keyDoc._id, idempotencyKey, record);
          if (resolveInFlight) resolveInFlight(record);
        }
      };

      const endpointPath = req.originalUrl?.split('?')[0] || req.path;
      let outcome = 'ALLOWED';
      let billedUnits = requestedUnits;
      let tierServed = 'primary';
      let statusCode = 200;

      // (3) Enforce 60-second burst limit
      const rl = await rateLimiter.consume(keyDoc._id, keyDoc.rateLimitPerMinute);
      res.setHeader('X-RateLimit-Limit', String(rl.limit));
      res.setHeader('X-RateLimit-Remaining', String(rl.remaining));

      if (!rl.allowed) {
        outcome = 'RATE_LIMITED';
        billedUnits = 0;
        tierServed = 'none';
        statusCode = 429;
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));

        const body = {
          error: 'Per-minute burst rate limit exceeded',
          outcome,
          retryAfterSeconds: rl.retryAfterSeconds,
          rateLimitPerMinute: rl.limit,
        };

        finalizeIdempotency({
          statusCode,
          outcome,
          tierServed,
          billedUnits,
          requestedUnits,
          endpoint: endpointPath,
          body,
        });

        res.on('finish', () => {
          const latencyMs = Number((performance.now() - startMs).toFixed(2));
          UsageEvent.create({
            apiKeyId: keyDoc._id,
            team: keyDoc.team,
            endpoint: endpointPath,
            method: req.method,
            requestedUnits,
            billedUnits,
            tierServed,
            outcome,
            latencyMs,
            ...(idempotencyKey ? { idempotencyKey } : {}),
            statusCode,
            createdAt: new Date(),
          })
            .then(() => evaluateKeyAnomaly(keyDoc._id))
            .catch(() => {});
        });

        const checkMs = Number((performance.now() - startMs).toFixed(2));
        res.setHeader('X-Gateway-Check-Ms', String(checkMs));
        return res.status(429).json(body);
      }

      // (4) Atomically reserve monthly units or apply degradation policy
      const reservedKey = await ApiKey.findOneAndUpdate(
        {
          _id: keyDoc._id,
          status: 'active',
          $expr: {
            $lte: [{ $add: ['$usedUnitsCurrentPeriod', requestedUnits] }, '$monthlyUnitCap'],
          },
        },
        { $inc: { usedUnitsCurrentPeriod: requestedUnits } },
        { new: true }
      ).lean();

      let updatedKey = reservedKey;

      if (!reservedKey) {
        const mode = keyDoc.degradationPolicy?.mode || 'HARD_REJECT_429';
        if (mode === 'DOWNGRADE_TIER') {
          const fallbackTier = keyDoc.degradationPolicy?.fallbackTier || 'economy';
          const degradedUnits = Math.ceil(requestedUnits * 0.25);

          updatedKey = await ApiKey.findOneAndUpdate(
            { _id: keyDoc._id, status: 'active' },
            { $inc: { usedUnitsCurrentPeriod: degradedUnits } },
            { new: true }
          ).lean();

          outcome = 'DOWNGRADED';
          billedUnits = degradedUnits;
          tierServed = fallbackTier;
          statusCode = 200;

          res.setHeader('X-Quota-Degraded', 'true');
          res.setHeader('X-Quota-Tier', fallbackTier);
        } else if (mode === 'SOFT_ALERT_ONLY') {
          updatedKey = await ApiKey.findOneAndUpdate(
            { _id: keyDoc._id, status: 'active' },
            { $inc: { usedUnitsCurrentPeriod: requestedUnits } },
            { new: true }
          ).lean();

          outcome = 'ALLOWED';
          billedUnits = requestedUnits;
          tierServed = 'primary';
          statusCode = 200;

          res.setHeader('X-Quota-Alert', 'SOFT_LIMIT_EXCEEDED');
        } else {
          // HARD_REJECT_429
          const retryAfterSec = Math.max(
            60,
            Math.ceil((new Date(keyDoc.periodEndAt).getTime() - Date.now()) / 1000)
          );
          outcome = 'QUOTA_EXCEEDED';
          billedUnits = 0;
          tierServed = 'none';
          statusCode = 429;
          res.setHeader('Retry-After', String(retryAfterSec));

          const body = {
            error: 'Monthly unit quota exhausted',
            outcome,
            monthlyUnitCap: keyDoc.monthlyUnitCap,
            usedUnitsCurrentPeriod: keyDoc.usedUnitsCurrentPeriod,
            retryAfterSeconds: retryAfterSec,
          };

          finalizeIdempotency({
            statusCode,
            outcome,
            tierServed,
            billedUnits,
            requestedUnits,
            endpoint: endpointPath,
            body,
          });

          res.on('finish', () => {
            const latencyMs = Number((performance.now() - startMs).toFixed(2));
            UsageEvent.create({
              apiKeyId: keyDoc._id,
              team: keyDoc.team,
              endpoint: endpointPath,
              method: req.method,
              requestedUnits,
              billedUnits,
              tierServed,
              outcome,
              latencyMs,
              ...(idempotencyKey ? { idempotencyKey } : {}),
              statusCode,
              createdAt: new Date(),
            })
              .then(() => evaluateKeyAnomaly(keyDoc._id))
              .catch(() => {});
          });

          const checkMs = Number((performance.now() - startMs).toFixed(2));
          res.setHeader('X-Gateway-Check-Ms', String(checkMs));
          return res.status(429).json(body);
        }
      }

      const currentUsed = updatedKey?.usedUnitsCurrentPeriod ?? keyDoc.usedUnitsCurrentPeriod;
      const usagePct = Number(((currentUsed / Math.max(1, keyDoc.monthlyUnitCap)) * 100).toFixed(1));
      res.setHeader('X-Quota-Usage-Pct', String(usagePct));

      // Attach decision metadata for downstream gateway handler
      req.quotaContext = {
        apiKey: updatedKey || keyDoc,
        outcome,
        requestedUnits,
        billedUnits,
        tierServed,
        idempotencyKey,
        finalizeIdempotency: (responseBody) =>
          finalizeIdempotency({
            statusCode,
            outcome,
            tierServed,
            billedUnits,
            requestedUnits,
            endpoint: endpointPath,
            body: responseBody,
          }),
      };

      // (5) Log UsageEvent on response 'finish' event so logging never blocks response delivery (FR-06)
      res.on('finish', () => {
        const latencyMs = Number((performance.now() - startMs).toFixed(2));
        UsageEvent.create({
          apiKeyId: keyDoc._id,
          team: keyDoc.team,
          endpoint: endpointPath,
          method: req.method,
          requestedUnits,
          billedUnits,
          tierServed,
          outcome,
          latencyMs,
          ...(idempotencyKey ? { idempotencyKey } : {}),
          statusCode: res.statusCode || statusCode,
          createdAt: new Date(),
        })
          .then(() => evaluateKeyAnomaly(keyDoc._id))
          .catch(() => {});
      });

      const checkMs = Number((performance.now() - startMs).toFixed(2));
      res.setHeader('X-Gateway-Check-Ms', String(checkMs));
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

import crypto from 'crypto';
import { ApiKey } from '../models/ApiKey.js';
import { UsageEvent } from '../models/UsageEvent.js';
import { generateApiKey } from '../utils/crypto.js';
import { rateLimiter } from './rateLimiter.js';
import { evaluateKeyAnomaly } from './anomalyDetector.js';

/**
 * Runs live HTTP simulations against the QuotaLedger gateway endpoints
 * so evaluators can observe real middleware enforcement, idempotency replay,
 * rate-limit 429s, tier degradation, and AI anomaly detection.
 */
export async function runTrafficSimulation({
  baseUrl,
  preset = 'steady',
  plaintextSecret = '',
  degradationMode = 'DOWNGRADE_TIER',
}) {
  let rawKey = plaintextSecret?.trim();
  let provisionedKey = null;

  // If no raw key secret was pasted, provision a dedicated sandbox simulator key
  // tailored to showcase the selected scenario cleanly.
  if (!rawKey) {
    const envTag = 'staging';
    const generated = generateApiKey(envTag);
    rawKey = generated.rawKey;

    const now = new Date();
    const periodStartAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const periodEndAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));

    const configByPreset = {
      steady: {
        name: `sim-steady-${Date.now().toString().slice(-4)}`,
        rateLimitPerMinute: 100,
        monthlyUnitCap: 500,
        mode: degradationMode || 'DOWNGRADE_TIER',
      },
      retry_storm: {
        name: `sim-retry-storm-${Date.now().toString().slice(-4)}`,
        rateLimitPerMinute: 80,
        monthlyUnitCap: 300,
        mode: degradationMode || 'HARD_REJECT_429',
      },
      burst_spike: {
        name: `sim-burst-spike-${Date.now().toString().slice(-4)}`,
        rateLimitPerMinute: 8,
        monthlyUnitCap: 45,
        mode: degradationMode || 'DOWNGRADE_TIER',
      },
    };

    const cfg = configByPreset[preset] || configByPreset.steady;

    provisionedKey = await ApiKey.create({
      keyPrefix: generated.keyPrefix,
      keyHash: generated.keyHash,
      name: cfg.name,
      team: 'simulator-lab',
      environment: envTag,
      rateLimitPerMinute: cfg.rateLimitPerMinute,
      monthlyUnitCap: cfg.monthlyUnitCap,
      usedUnitsCurrentPeriod: 0,
      costPerUnitUsd: 0.0025,
      periodStartAt,
      periodEndAt,
      degradationPolicy: {
        mode: cfg.mode,
        fallbackTier: 'economy',
        alertThresholdPct: 80,
      },
      status: 'active',
    });

    // Seed light historical baseline (10 units/hr) so burst spike triggers >= 3x AI anomaly detection
    if (preset === 'burst_spike') {
      const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000);
      await UsageEvent.create({
        apiKeyId: provisionedKey._id,
        team: 'simulator-lab',
        endpoint: '/gateway/v1/search',
        method: 'POST',
        requestedUnits: 10,
        billedUnits: 10,
        tierServed: 'primary',
        outcome: 'ALLOWED',
        latencyMs: 4.2,
        statusCode: 200,
        createdAt: twoHoursAgo,
      });
    }
  }

  const sendGatewayCall = async ({ endpoint, units, idempotencyKey }) => {
    const headers = {
      'Content-Type': 'application/json',
      'X-API-Key': rawKey,
    };
    if (idempotencyKey) {
      headers['X-Idempotency-Key'] = idempotencyKey;
    }

    const res = await fetch(`${baseUrl}${endpoint}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ requestedUnits: units, query: `sim-${preset}` }),
    });
    const body = await res.json().catch(() => ({}));
    return {
      statusCode: res.status,
      outcome: body.outcome || (res.status === 429 ? 'RATE_LIMITED' : 'ALLOWED'),
      billedUnits: body.billedUnits ?? 0,
      replayed: res.headers.get('x-idempotent-replay') === 'true',
      degraded: res.headers.get('x-quota-degraded') === 'true',
      retryAfter: res.headers.get('retry-after'),
      checkMs: Number(res.headers.get('x-gateway-check-ms') || 0),
    };
  };

  let results = [];

  if (preset === 'steady') {
    const calls = Array.from({ length: 10 }, (_, idx) =>
      sendGatewayCall({
        endpoint: idx % 2 === 0 ? '/gateway/v1/enrich' : '/gateway/v1/search',
        units: idx % 2 === 0 ? 5 : 2,
        idempotencyKey: `steady-${crypto.randomUUID()}`,
      })
    );
    results = await Promise.all(calls);
  } else if (preset === 'retry_storm') {
    const sharedKey = `storm-${crypto.randomUUID()}`;
    // First call succeeds & reserves units; 14 parallel/sequential retries replay 0 extra units
    const first = await sendGatewayCall({
      endpoint: '/gateway/v1/enrich',
      units: 10,
      idempotencyKey: sharedKey,
    });
    const retries = await Promise.all(
      Array.from({ length: 14 }, () =>
        sendGatewayCall({
          endpoint: '/gateway/v1/enrich',
          units: 10,
          idempotencyKey: sharedKey,
        })
      )
    );
    results = [first, ...retries];
  } else if (preset === 'burst_spike') {
    // Rapid parallel + sequential burst to exercise atomic monthly cap, DOWNGRADE_TIER, and 429 rate-limit
    const batch1 = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        sendGatewayCall({
          endpoint: '/gateway/v1/enrich',
          units: 10,
          idempotencyKey: `burst-a-${i}-${crypto.randomUUID()}`,
        })
      )
    );
    // Exceed rolling 60s burst limit (rateLimitPerMinute = 8 for sandbox key)
    const batch2 = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        sendGatewayCall({
          endpoint: '/gateway/v1/enrich',
          units: 10,
          idempotencyKey: `burst-b-${i}-${crypto.randomUUID()}`,
        })
      )
    );
    results = [...batch1, ...batch2];
  }

  // Wait briefly for res.on('finish') DB writes to flush, then evaluate anomaly
  await new Promise((r) => setTimeout(r, 120));

  let anomalyTriggered = null;
  if (provisionedKey) {
    // Allow immediate evaluation for simulator demonstration
    await ApiKey.updateOne({ _id: provisionedKey._id }, { $set: { lastAnomalyAt: null } });
    anomalyTriggered = await evaluateKeyAnomaly(provisionedKey._id);
  }

  const summary = {
    preset,
    totalRequests: results.length,
    allowed: results.filter((r) => r.outcome === 'ALLOWED' && !r.replayed).length,
    replayed: results.filter((r) => r.replayed).length,
    downgraded: results.filter((r) => r.outcome === 'DOWNGRADED' && !r.replayed).length,
    rateLimited: results.filter((r) => r.outcome === 'RATE_LIMITED').length,
    quotaExceeded: results.filter((r) => r.outcome === 'QUOTA_EXCEEDED').length,
    totalBilledUnits: results.reduce((sum, r) => sum + (r.replayed ? 0 : r.billedUnits), 0),
    avgGatewayCheckMs: Number(
      (results.reduce((sum, r) => sum + r.checkMs, 0) / Math.max(1, results.length)).toFixed(2)
    ),
    keyPrefix: provisionedKey?.keyPrefix || `${rawKey.slice(0, 15)}...`,
    anomalyCreated: anomalyTriggered
      ? {
          id: anomalyTriggered._id,
          type: anomalyTriggered.type,
          aiSummary: anomalyTriggered.aiSummary,
        }
      : null,
  };

  if (provisionedKey) {
    rateLimiter.reset(provisionedKey._id);
  }

  return { summary, events: results };
}

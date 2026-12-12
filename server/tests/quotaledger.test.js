import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { ensureDefaultSeed } from '../src/seed.js';
import { ApiKey } from '../src/models/ApiKey.js';
import { UsageEvent } from '../src/models/UsageEvent.js';
import { QuotaAnomaly } from '../src/models/QuotaAnomaly.js';
import { hashApiKey } from '../src/utils/crypto.js';
import { rateLimiter } from '../src/services/rateLimiter.js';
import { idempotencyStore } from '../src/services/idempotencyCache.js';
import { evaluateKeyAnomaly } from '../src/services/anomalyDetector.js';
import { invalidateKeyCache } from '../src/middleware/quotaGuard.js';

const TEST_DB_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/quotaledger_test';

let server;
let baseUrl;
let authToken;

async function apiJson(path, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    ...(options.headers || {}),
  };
  const res = await fetch(`${baseUrl}${path}`, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

test.before(async () => {
  process.env.NODE_ENV = 'test';
  await connectDB(TEST_DB_URI);
  await mongoose.connection.dropDatabase();
  await ensureDefaultSeed({ force: true });

  const app = createApp();
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;

  const { res, data } = await apiJson('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({
      email: 'lead@quotaledger.dev',
      password: 'quotaledger123',
    }),
  });
  assert.equal(res.status, 200);
  authToken = data.token;
  assert.ok(authToken);
});

test.after(async () => {
  await mongoose.connection.dropDatabase();
  await disconnectDB();
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

test.beforeEach(() => {
  rateLimiter.reset();
  idempotencyStore.clear();
  invalidateKeyCache();
});

test('FR-01: POST /api/keys generates env-prefixed key, persists SHA-256 keyHash, returns secret once', async () => {
  const { res, data } = await apiJson('/api/keys', {
    method: 'POST',
    body: JSON.stringify({
      name: 'FR01 Test Key',
      team: 'checkout',
      environment: 'prod',
      rateLimitPerMinute: 100,
      monthlyUnitCap: 1000,
      costPerUnitUsd: 0.005,
    }),
  });

  assert.equal(res.status, 201);
  assert.ok(data.plaintextSecret.startsWith('ql_prod_'));
  assert.equal(data.apiKey.keyPrefix, data.plaintextSecret.slice(0, 15));
  assert.equal(data.apiKey.keyHash, undefined);

  const stored = await ApiKey.findById(data.apiKey._id).lean();
  assert.equal(stored.keyHash, hashApiKey(data.plaintextSecret));
  assert.notEqual(stored.keyHash, data.plaintextSecret);

  const listRes = await apiJson('/api/keys');
  assert.equal(listRes.res.status, 200);
  const found = listRes.data.keys.find((k) => String(k._id) === String(data.apiKey._id));
  assert.ok(found);
  assert.equal(found.keyHash, undefined);
});

test('FR-02: Duplicate X-Idempotency-Key replays prior decision with X-Idempotent-Replay: true and 0 extra units', async () => {
  const { data: created } = await apiJson('/api/keys', {
    method: 'POST',
    body: JSON.stringify({
      name: 'FR02 Idempotency Key',
      team: 'payments',
      environment: 'staging',
      rateLimitPerMinute: 60,
      monthlyUnitCap: 500,
    }),
  });

  const secret = created.plaintextSecret;
  const idemKey = `idem-${crypto.randomUUID()}`;

  const firstRes = await fetch(`${baseUrl}/gateway/v1/enrich`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': secret,
      'X-Idempotency-Key': idemKey,
    },
    body: JSON.stringify({ requestedUnits: 10 }),
  });
  const firstBody = await firstRes.json();
  assert.equal(firstRes.status, 200);
  assert.equal(firstRes.headers.get('x-idempotent-replay'), null);
  assert.equal(firstBody.billedUnits, 10);

  // Wait briefly for res.on('finish') event to persist UsageEvent
  await new Promise((r) => setTimeout(r, 80));

  const replayRes = await fetch(`${baseUrl}/gateway/v1/enrich`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': secret,
      'X-Idempotency-Key': idemKey,
    },
    body: JSON.stringify({ requestedUnits: 10 }),
  });
  const replayBody = await replayRes.json();
  assert.equal(replayRes.status, 200);
  assert.equal(replayRes.headers.get('x-idempotent-replay'), 'true');
  assert.equal(replayBody.replayed, true);
  assert.equal(replayBody.outcome, 'ALLOWED');

  const updatedKey = await ApiKey.findById(created.apiKey._id).lean();
  assert.equal(updatedKey.usedUnitsCurrentPeriod, 10);
});

test('FR-03: Rolling 60s burst limit returns HTTP 429, Retry-After header, and records RATE_LIMITED event', async () => {
  const { data: created } = await apiJson('/api/keys', {
    method: 'POST',
    body: JSON.stringify({
      name: 'FR03 Burst Key',
      team: 'search-team',
      environment: 'dev',
      rateLimitPerMinute: 3,
      monthlyUnitCap: 1000,
    }),
  });

  const secret = created.plaintextSecret;
  const responses = [];
  for (let i = 0; i < 4; i++) {
    const r = await fetch(`${baseUrl}/gateway/v1/search`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': secret,
      },
      body: JSON.stringify({ requestedUnits: 2 }),
    });
    responses.push({ status: r.status, retryAfter: r.headers.get('retry-after'), body: await r.json() });
  }

  assert.equal(responses[0].status, 200);
  assert.equal(responses[1].status, 200);
  assert.equal(responses[2].status, 200);
  assert.equal(responses[3].status, 429);
  assert.ok(Number(responses[3].retryAfter) >= 1);
  assert.equal(responses[3].body.outcome, 'RATE_LIMITED');

  await new Promise((r) => setTimeout(r, 80));
  const rateLimitedEvents = await UsageEvent.find({
    apiKeyId: created.apiKey._id,
    outcome: 'RATE_LIMITED',
  }).lean();
  assert.equal(rateLimitedEvents.length, 1);
});

test('FR-04: Parallel concurrency test (50 concurrent requests) never over-commits monthlyUnitCap', async () => {
  const { data: created } = await apiJson('/api/keys', {
    method: 'POST',
    body: JSON.stringify({
      name: 'FR04 Concurrency Key',
      team: 'concurrency-lab',
      environment: 'prod',
      rateLimitPerMinute: 200,
      monthlyUnitCap: 100, // Exactly 20 requests of 5 units fit!
      degradationPolicy: { mode: 'HARD_REJECT_429', fallbackTier: 'economy', alertThresholdPct: 80 },
    }),
  });

  const secret = created.plaintextSecret;
  const requests = Array.from({ length: 50 }, (_, idx) =>
    fetch(`${baseUrl}/gateway/v1/enrich`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': secret,
        'X-Idempotency-Key': `conc-${idx}-${crypto.randomUUID()}`,
      },
      body: JSON.stringify({ requestedUnits: 5 }),
    }).then(async (r) => ({
      status: r.status,
      checkMs: Number(r.headers.get('x-gateway-check-ms') || 0),
      body: await r.json(),
    }))
  );

  const results = await Promise.all(requests);
  const allowed = results.filter((r) => r.status === 200 && r.body.outcome === 'ALLOWED');
  const rejected = results.filter((r) => r.status === 429 && r.body.outcome === 'QUOTA_EXCEEDED');

  assert.equal(allowed.length, 20);
  assert.equal(rejected.length, 30);

  const updatedKey = await ApiKey.findById(created.apiKey._id).lean();
  assert.equal(updatedKey.usedUnitsCurrentPeriod, 100);
  assert.ok(updatedKey.usedUnitsCurrentPeriod <= updatedKey.monthlyUnitCap);
});

test('NFR-01 & NFR-03: Median middleware overhead < 25ms and telemetry overview aggregation < 100ms', async () => {
  const { data: created } = await apiJson('/api/keys', {
    method: 'POST',
    body: JSON.stringify({
      name: 'NFR Latency Key',
      team: 'latency-lab',
      environment: 'prod',
      rateLimitPerMinute: 200,
      monthlyUnitCap: 10000,
    }),
  });

  const secret = created.plaintextSecret;
  const checkLatencies = [];
  for (let i = 0; i < 25; i++) {
    const res = await fetch(`${baseUrl}/gateway/v1/search`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': secret,
        'X-Idempotency-Key': `lat-${i}-${crypto.randomUUID()}`,
      },
      body: JSON.stringify({ requestedUnits: 2 }),
    });
    assert.equal(res.status, 200);
    checkLatencies.push(Number(res.headers.get('x-gateway-check-ms') || 0));
  }

  checkLatencies.sort((a, b) => a - b);
  const medianCheckMs = checkLatencies[Math.floor(checkLatencies.length / 2)];
  assert.ok(medianCheckMs < 25, `Expected median middleware overhead < 25ms, got ${medianCheckMs}ms`);

  // NFR-03: telemetry overview aggregation < 100ms
  const t0 = performance.now();
  const overviewRes = await apiJson('/api/telemetry/overview');
  const overviewMs = performance.now() - t0;
  assert.equal(overviewRes.res.status, 200);
  assert.ok(overviewMs < 100, `Expected overview aggregation < 100ms, got ${overviewMs.toFixed(2)}ms`);
});

test('FR-05 & FR-06: DOWNGRADE_TIER bills ceil(requestedUnits * 0.25), sets X-Quota-Degraded, logs DOWNGRADED on finish', async () => {
  const { data: created } = await apiJson('/api/keys', {
    method: 'POST',
    body: JSON.stringify({
      name: 'FR05 Downgrade Key',
      team: 'continuity',
      environment: 'prod',
      rateLimitPerMinute: 100,
      monthlyUnitCap: 10,
      degradationPolicy: { mode: 'DOWNGRADE_TIER', fallbackTier: 'cached-lite', alertThresholdPct: 80 },
    }),
  });

  const secret = created.plaintextSecret;

  // First request consumes the 10-unit monthly cap
  const r1 = await fetch(`${baseUrl}/gateway/v1/enrich`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-Key': secret },
    body: JSON.stringify({ requestedUnits: 10 }),
  });
  assert.equal(r1.status, 200);
  assert.equal(r1.headers.get('x-quota-degraded'), null);

  // Second request (10 units) exceeds cap -> DOWNGRADE_TIER bills ceil(10 * 0.25) = 3 units
  const r2 = await fetch(`${baseUrl}/gateway/v1/enrich`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-Key': secret },
    body: JSON.stringify({ requestedUnits: 10 }),
  });
  const b2 = await r2.json();
  assert.equal(r2.status, 200);
  assert.equal(r2.headers.get('x-quota-degraded'), 'true');
  assert.equal(b2.outcome, 'DOWNGRADED');
  assert.equal(b2.tierServed, 'cached-lite');
  assert.equal(b2.billedUnits, 3);

  await new Promise((r) => setTimeout(r, 80));
  const downgradedEvents = await UsageEvent.find({
    apiKeyId: created.apiKey._id,
    outcome: 'DOWNGRADED',
  }).lean();
  assert.equal(downgradedEvents.length, 1);
  assert.equal(downgradedEvents[0].billedUnits, 3);
});

test('FR-07: >=3x spike triggers debounced QuotaAnomaly creation and one-click apply', async () => {
  const { data: created } = await apiJson('/api/keys', {
    method: 'POST',
    body: JSON.stringify({
      name: 'FR07 Spike Key',
      team: 'ai-agents',
      environment: 'prod',
      rateLimitPerMinute: 50,
      monthlyUnitCap: 5000,
    }),
  });

  const keyId = created.apiKey._id;
  const now = new Date();

  // Seed trailing baseline: 20 units/hour in prior hours
  await UsageEvent.insertMany([
    {
      apiKeyId: keyId,
      team: 'ai-agents',
      endpoint: '/gateway/v1/enrich',
      method: 'POST',
      requestedUnits: 20,
      billedUnits: 20,
      tierServed: 'primary',
      outcome: 'ALLOWED',
      latencyMs: 4,
      statusCode: 200,
      createdAt: new Date(now.getTime() - 2 * 60 * 60 * 1000),
    },
    {
      apiKeyId: keyId,
      team: 'ai-agents',
      endpoint: '/gateway/v1/enrich',
      method: 'POST',
      requestedUnits: 20,
      billedUnits: 20,
      tierServed: 'primary',
      outcome: 'ALLOWED',
      latencyMs: 4,
      statusCode: 200,
      createdAt: new Date(now.getTime() - 3 * 60 * 60 * 1000),
    },
    // Current hour spike: 100 units (>= 3x of 20/hr baseline)
    {
      apiKeyId: keyId,
      team: 'ai-agents',
      endpoint: '/gateway/v1/enrich',
      method: 'POST',
      requestedUnits: 100,
      billedUnits: 100,
      tierServed: 'primary',
      outcome: 'ALLOWED',
      latencyMs: 5,
      statusCode: 200,
      createdAt: new Date(now.getTime() - 5 * 60 * 1000),
    },
  ]);

  let llmCallCount = 0;
  const mockGeminiGenerator = async (ctx) => {
    llmCallCount++;
    assert.ok(ctx.observedMultiplier >= 3);
    return {
      summary: '5.0x hourly spike detected on FR07 Spike Key.',
      recommendation: 'Adjust burst rate to 75/min and monthly cap to 7500.',
      suggestedConfig: { rateLimitPerMinute: 75, monthlyUnitCap: 7500 },
      analysisSource: 'gemini',
    };
  };

  const anomaly1 = await evaluateKeyAnomaly(keyId, { now, customGenerator: mockGeminiGenerator });
  assert.ok(anomaly1);
  assert.equal(anomaly1.type, 'BURN_SPIKE');
  assert.equal(llmCallCount, 1);

  // Second call within 30 minutes MUST be debounced (NFR-04)
  const anomaly2 = await evaluateKeyAnomaly(keyId, {
    now: new Date(now.getTime() + 10 * 60 * 1000),
    customGenerator: mockGeminiGenerator,
  });
  assert.equal(anomaly2, null);
  assert.equal(llmCallCount, 1);

  // One-click apply via POST /api/anomalies/:id/apply
  const applyRes = await apiJson(`/api/anomalies/${anomaly1._id}/apply`, { method: 'POST' });
  assert.equal(applyRes.res.status, 200);
  assert.equal(applyRes.data.apiKey.rateLimitPerMinute, 75);
  assert.equal(applyRes.data.apiKey.monthlyUnitCap, 7500);
  assert.equal(applyRes.data.anomaly.acknowledged, true);

  const persistedAnomaly = await QuotaAnomaly.findById(anomaly1._id).lean();
  assert.equal(persistedAnomaly.acknowledged, true);
});

test('Simulator API: POST /api/simulator/run exercises steady, retry_storm, and burst_spike presets', async () => {
  const steady = await apiJson('/api/simulator/run', {
    method: 'POST',
    body: JSON.stringify({ preset: 'steady' }),
  });
  assert.equal(steady.res.status, 200);
  assert.equal(steady.data.summary.totalRequests, 10);
  assert.equal(steady.data.summary.allowed, 10);

  const retryStorm = await apiJson('/api/simulator/run', {
    method: 'POST',
    body: JSON.stringify({ preset: 'retry_storm' }),
  });
  assert.equal(retryStorm.res.status, 200);
  assert.equal(retryStorm.data.summary.totalRequests, 15);
  assert.equal(retryStorm.data.summary.allowed, 1);
  assert.equal(retryStorm.data.summary.replayed, 14);
  assert.equal(retryStorm.data.summary.totalBilledUnits, 10);

  const burstSpike = await apiJson('/api/simulator/run', {
    method: 'POST',
    body: JSON.stringify({ preset: 'burst_spike', degradationMode: 'DOWNGRADE_TIER' }),
  });
  assert.equal(burstSpike.res.status, 200);
  assert.equal(burstSpike.data.summary.totalRequests, 14);
  assert.ok(burstSpike.data.summary.rateLimited > 0);
});

import bcrypt from 'bcryptjs';
import { pathToFileURL } from 'url';
import { connectDB, disconnectDB } from './config/db.js';
import { env } from './config/env.js';
import { User } from './models/User.js';
import { ApiKey } from './models/ApiKey.js';
import { UsageEvent } from './models/UsageEvent.js';
import { QuotaAnomaly } from './models/QuotaAnomaly.js';
import { generateApiKey } from './utils/crypto.js';

export async function ensureDefaultSeed({ force = false } = {}) {
  const existingUser = await User.findOne({ email: 'lead@quotaledger.dev' });
  if (!existingUser) {
    const passwordHash = await bcrypt.hash('quotaledger123', 10);
    await User.create({
      email: 'lead@quotaledger.dev',
      passwordHash,
      name: 'Alex Rivera (Tech Lead)',
      role: 'admin',
    });
  }

  const keyCount = await ApiKey.countDocuments();
  if (keyCount > 0 && !force) {
    return;
  }

  if (force) {
    await Promise.all([ApiKey.deleteMany({}), UsageEvent.deleteMany({}), QuotaAnomaly.deleteMany({})]);
  }

  const now = new Date();
  const periodStartAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const periodEndAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));

  const keySpecs = [
    {
      name: 'Enrichment Pipeline Prod',
      team: 'growth-platform',
      environment: 'prod',
      rateLimitPerMinute: 120,
      monthlyUnitCap: 50000,
      usedUnitsCurrentPeriod: 42400, // 84.8% -> triggers 80%+ cap warning!
      costPerUnitUsd: 0.004,
      degradationPolicy: { mode: 'DOWNGRADE_TIER', fallbackTier: 'cached-summary', alertThresholdPct: 80 },
      status: 'active',
    },
    {
      name: 'Semantic Search Worker',
      team: 'core-ai',
      environment: 'prod',
      rateLimitPerMinute: 90,
      monthlyUnitCap: 35000,
      usedUnitsCurrentPeriod: 19200,
      costPerUnitUsd: 0.003,
      degradationPolicy: { mode: 'HARD_REJECT_429', fallbackTier: 'economy', alertThresholdPct: 80 },
      status: 'active',
    },
    {
      name: 'Billing Reconciliation Staging',
      team: 'finops-core',
      environment: 'staging',
      rateLimitPerMinute: 45,
      monthlyUnitCap: 15000,
      usedUnitsCurrentPeriod: 12800, // 85.3% -> warning!
      costPerUnitUsd: 0.002,
      degradationPolicy: { mode: 'SOFT_ALERT_ONLY', fallbackTier: 'economy', alertThresholdPct: 80 },
      status: 'active',
    },
    {
      name: 'Local Sandbox Dev',
      team: 'developer-exp',
      environment: 'dev',
      rateLimitPerMinute: 30,
      monthlyUnitCap: 5000,
      usedUnitsCurrentPeriod: 1450,
      costPerUnitUsd: 0.001,
      degradationPolicy: { mode: 'DOWNGRADE_TIER', fallbackTier: 'economy', alertThresholdPct: 80 },
      status: 'active',
    },
  ];

  const createdKeys = [];
  for (const spec of keySpecs) {
    const { keyPrefix, keyHash } = generateApiKey(spec.environment);
    const doc = await ApiKey.create({
      ...spec,
      keyPrefix,
      keyHash,
      periodStartAt,
      periodEndAt,
    });
    createdKeys.push(doc);
  }

  // Seed realistic 12-hour historical telemetry for Overview Burn Monitor charts
  const events = [];
  const endpoints = ['/gateway/v1/enrich', '/gateway/v1/search'];
  for (let hoursAgo = 11; hoursAgo >= 0; hoursAgo--) {
    const baseTime = new Date(now.getTime() - hoursAgo * 60 * 60 * 1000);
    for (let j = 0; j < 6; j++) {
      const k = createdKeys[(hoursAgo + j) % createdKeys.length];
      const isSpikeHour = hoursAgo === 0 && k.team === 'growth-platform';
      const outcome =
        isSpikeHour && j >= 4
          ? 'DOWNGRADED'
          : isSpikeHour && j === 3
          ? 'RATE_LIMITED'
          : 'ALLOWED';
      const reqUnits = outcome === 'ALLOWED' ? (j % 2 === 0 ? 5 : 2) * (isSpikeHour ? 12 : 4) : 10;
      const billedUnits =
        outcome === 'ALLOWED' ? reqUnits : outcome === 'DOWNGRADED' ? Math.ceil(reqUnits * 0.25) : 0;

      events.push({
        apiKeyId: k._id,
        team: k.team,
        endpoint: endpoints[j % 2],
        method: 'POST',
        requestedUnits: reqUnits,
        billedUnits,
        tierServed: outcome === 'DOWNGRADED' ? 'cached-summary' : outcome === 'RATE_LIMITED' ? 'none' : 'primary',
        outcome,
        latencyMs: Number((3.5 + ((j * 2.1 + hoursAgo) % 11)).toFixed(2)),
        statusCode: outcome === 'RATE_LIMITED' ? 429 : 200,
        createdAt: new Date(baseTime.getTime() + j * 7 * 60 * 1000),
      });
    }
  }
  await UsageEvent.insertMany(events);

  // Seed an initial AI Anomaly so the AI Anomaly Feed has immediate high-signal data
  await QuotaAnomaly.create({
    apiKeyId: createdKeys[0]._id,
    team: createdKeys[0].team,
    type: 'BURN_SPIKE',
    observedMultiplier: 3.4,
    aiSummary:
      'Enrichment Pipeline Prod experienced a 3.4x hourly unit burn spike accompanied by burst rate-limiting, consistent with an unthrottled batch enrichment job.',
    aiRecommendation:
      'Raise monthlyUnitCap to 65,000 units to absorb scheduled batch volume while tightening burst ceiling to 100 req/min with DOWNGRADE_TIER active.',
    suggestedConfig: {
      rateLimitPerMinute: 100,
      monthlyUnitCap: 65000,
    },
    acknowledged: false,
    analysisSource: 'heuristic_fallback',
  });
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  connectDB(env.mongodbUri)
    .then(() => ensureDefaultSeed({ force: true }))
    .then(() => {
      console.log('[QuotaLedger] Database seeded successfully.');
      return disconnectDB();
    })
    .catch((err) => {
      console.error('[QuotaLedger] Seed error:', err);
      process.exit(1);
    });
}

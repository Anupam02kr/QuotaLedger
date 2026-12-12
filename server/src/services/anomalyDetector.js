import { ApiKey } from '../models/ApiKey.js';
import { UsageEvent } from '../models/UsageEvent.js';
import { QuotaAnomaly } from '../models/QuotaAnomaly.js';
import { analyzeAnomalyWithGemini } from './geminiClient.js';

const DEBOUNCE_MS = 30 * 60 * 1000; // NFR-04 / FR-07: at most 1 AI anomaly call per key per 30 minutes
const EVAL_COOLDOWN_MS = 3000;
const inflightChecks = new Set();
const recentEvalTimestamps = new Map();

/**
 * Computes hourly billed units vs trailing hourly baseline and triggers debounced anomaly analysis.
 */
export async function evaluateKeyAnomaly(apiKeyId, options = {}) {
  const idStr = String(apiKeyId);
  if (inflightChecks.has(idStr)) return null;

  if (!options.customGenerator && !options.now) {
    const lastEval = recentEvalTimestamps.get(idStr) || 0;
    if (Date.now() - lastEval < EVAL_COOLDOWN_MS) {
      return null;
    }
    recentEvalTimestamps.set(idStr, Date.now());
  }

  inflightChecks.add(idStr);

  try {
    const now = options.now ? new Date(options.now) : new Date();
    const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
    const twentyFiveHoursAgo = new Date(now.getTime() - 25 * 60 * 60 * 1000);
    const fifteenMinAgo = new Date(now.getTime() - 15 * 60 * 1000);

    const keyDoc = await ApiKey.findById(apiKeyId).lean();
    if (!keyDoc) return null;

    const [hourlyAgg, trailingAgg, recentOutcomeCounts] = await Promise.all([
      UsageEvent.aggregate([
        { $match: { apiKeyId: keyDoc._id, createdAt: { $gte: oneHourAgo, $lte: now } } },
        { $group: { _id: null, units: { $sum: '$billedUnits' }, count: { $sum: 1 } } },
      ]),
      UsageEvent.aggregate([
        { $match: { apiKeyId: keyDoc._id, createdAt: { $gte: twentyFiveHoursAgo, $lt: oneHourAgo } } },
        {
          $group: {
            _id: {
              $dateTrunc: { date: '$createdAt', unit: 'hour' },
            },
            hourlyUnits: { $sum: '$billedUnits' },
          },
        },
        { $group: { _id: null, avgUnits: { $avg: '$hourlyUnits' } } },
      ]),
      UsageEvent.aggregate([
        { $match: { apiKeyId: keyDoc._id, createdAt: { $gte: fifteenMinAgo, $lte: now } } },
        { $group: { _id: '$outcome', count: { $sum: 1 } } },
      ]),
    ]);

    const hourlyUnits = hourlyAgg[0]?.units || 0;
    const rawBaseline = trailingAgg[0]?.avgUnits || 0;
    // Floor baseline to avoid divide-by-zero on brand-new keys while preserving 3x spike threshold
    const baselineHourlyUnits = rawBaseline > 0 ? rawBaseline : Math.max(10, Math.round(keyDoc.monthlyUnitCap / 720));

    const outcomeMap = Object.fromEntries(recentOutcomeCounts.map((r) => [r._id, r.count]));
    const rateLimitedCount = outcomeMap.RATE_LIMITED || 0;
    const quotaExceededCount = outcomeMap.QUOTA_EXCEEDED || 0;
    const downgradedCount = outcomeMap.DOWNGRADED || 0;

    const observedMultiplier = Number((hourlyUnits / Math.max(1, baselineHourlyUnits)).toFixed(2));
    const utilizationPct = (keyDoc.usedUnitsCurrentPeriod / Math.max(1, keyDoc.monthlyUnitCap)) * 100;
    const alertThreshold = keyDoc.degradationPolicy?.alertThresholdPct ?? 80;

    let anomalyType = null;
    if (observedMultiplier >= 3 && hourlyUnits >= 30) {
      anomalyType = rateLimitedCount >= 5 ? 'RETRY_STORM' : 'BURN_SPIKE';
    } else if (rateLimitedCount >= 10) {
      anomalyType = 'RETRY_STORM';
    } else if (keyDoc.usedUnitsCurrentPeriod >= keyDoc.monthlyUnitCap || quotaExceededCount > 0) {
      anomalyType = 'CAP_EXCEEDED';
    } else if (utilizationPct >= alertThreshold) {
      anomalyType = 'NEAR_CAP_80';
    }

    if (!anomalyType) return null;

    // Atomic 30-minute per-key debounce check
    const debounceCutoff = new Date(now.getTime() - DEBOUNCE_MS);
    const claimed = await ApiKey.findOneAndUpdate(
      {
        _id: keyDoc._id,
        $or: [{ lastAnomalyAt: null }, { lastAnomalyAt: { $lte: debounceCutoff } }],
      },
      { $set: { lastAnomalyAt: now } },
      { new: true }
    );

    if (!claimed) {
      return null; // Debounced within 30 minutes
    }

    const analysis = await analyzeAnomalyWithGemini(
      {
        keyName: keyDoc.name,
        team: keyDoc.team,
        environment: keyDoc.environment,
        anomalyType,
        observedMultiplier: Math.max(observedMultiplier, 1),
        currentRateLimit: keyDoc.rateLimitPerMinute,
        currentMonthlyCap: keyDoc.monthlyUnitCap,
        usedUnits: keyDoc.usedUnitsCurrentPeriod,
        hourlyUnits,
        baselineHourlyUnits,
        rateLimitedCount,
        downgradedCount,
      },
      options.customGenerator
    );

    const anomaly = await QuotaAnomaly.create({
      apiKeyId: keyDoc._id,
      team: keyDoc.team,
      type: anomalyType,
      observedMultiplier: Math.max(observedMultiplier, 1),
      aiSummary: analysis.summary,
      aiRecommendation: analysis.recommendation,
      suggestedConfig: analysis.suggestedConfig,
      analysisSource: analysis.analysisSource || 'heuristic_fallback',
      acknowledged: false,
    });

    return anomaly;
  } catch (err) {
    console.error('[QuotaLedger] Anomaly evaluation error:', err.message);
    return null;
  } finally {
    inflightChecks.delete(idStr);
  }
}

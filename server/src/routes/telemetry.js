import { Router } from 'express';
import { ApiKey } from '../models/ApiKey.js';
import { UsageEvent } from '../models/UsageEvent.js';
import { QuotaAnomaly } from '../models/QuotaAnomaly.js';
import { requireAuth } from '../middleware/authJwt.js';

const router = Router();
router.use(requireAuth);

// GET /api/telemetry/overview
router.get('/overview', async (req, res, next) => {
  try {
    const now = new Date();
    const twentyFourHoursAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);

    const [keys, recentOutcomes, hourlySeries, recentLatencies, openAnomaliesCount] = await Promise.all([
      ApiKey.find({}).select('-keyHash').lean(),
      UsageEvent.aggregate([
        { $match: { createdAt: { $gte: twentyFourHoursAgo } } },
        {
          $group: {
            _id: '$outcome',
            count: { $sum: 1 },
            billedUnits: { $sum: '$billedUnits' },
          },
        },
      ]),
      UsageEvent.aggregate([
        { $match: { createdAt: { $gte: twentyFourHoursAgo } } },
        {
          $group: {
            _id: { $dateTrunc: { date: '$createdAt', unit: 'hour' } },
            allowedUnits: {
              $sum: { $cond: [{ $eq: ['$outcome', 'ALLOWED'] }, '$billedUnits', 0] },
            },
            downgradedUnits: {
              $sum: { $cond: [{ $eq: ['$outcome', 'DOWNGRADED'] }, '$billedUnits', 0] },
            },
            blockedCount: {
              $sum: {
                $cond: [{ $in: ['$outcome', ['RATE_LIMITED', 'QUOTA_EXCEEDED']] }, 1, 0],
              },
            },
            totalRequests: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
      ]),
      UsageEvent.find({ createdAt: { $gte: oneHourAgo } })
        .select('latencyMs')
        .sort({ createdAt: -1 })
        .limit(500)
        .lean(),
      QuotaAnomaly.countDocuments({ acknowledged: false }),
    ]);

    let currentSpendUsd = 0;
    let totalMonthlyBudgetUsd = 0;
    let totalUsedUnits = 0;
    let totalMonthlyCapUnits = 0;
    let activeKeysCount = 0;
    const warningKeys = [];
    const teamSpendMap = new Map();

    // Calculate cycle progress for projected spend
    const cycleStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const cycleEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    const elapsedFraction = Math.max(
      0.03,
      Math.min(1, (now.getTime() - cycleStart.getTime()) / (cycleEnd.getTime() - cycleStart.getTime()))
    );

    for (const k of keys) {
      const spend = k.usedUnitsCurrentPeriod * k.costPerUnitUsd;
      const capBudget = k.monthlyUnitCap * k.costPerUnitUsd;
      currentSpendUsd += spend;
      totalMonthlyBudgetUsd += capBudget;
      totalUsedUnits += k.usedUnitsCurrentPeriod;
      totalMonthlyCapUnits += k.monthlyUnitCap;
      if (k.status === 'active') activeKeysCount++;

      const pct = (k.usedUnitsCurrentPeriod / Math.max(1, k.monthlyUnitCap)) * 100;
      const threshold = k.degradationPolicy?.alertThresholdPct ?? 80;
      if (pct >= threshold && k.status === 'active') {
        warningKeys.push({
          _id: k._id,
          name: k.name,
          team: k.team,
          environment: k.environment,
          keyPrefix: k.keyPrefix,
          utilizationPct: Number(pct.toFixed(1)),
          usedUnitsCurrentPeriod: k.usedUnitsCurrentPeriod,
          monthlyUnitCap: k.monthlyUnitCap,
          degradationMode: k.degradationPolicy?.mode || 'HARD_REJECT_429',
        });
      }

      const teamEntry = teamSpendMap.get(k.team) || {
        team: k.team,
        spendUsd: 0,
        usedUnits: 0,
        capUnits: 0,
      };
      teamEntry.spendUsd += spend;
      teamEntry.usedUnits += k.usedUnitsCurrentPeriod;
      teamEntry.capUnits += k.monthlyUnitCap;
      teamSpendMap.set(k.team, teamEntry);
    }

    const projectedCycleSpendUsd = currentSpendUsd / elapsedFraction;
    const burnPaceUsdPerDay = currentSpendUsd / Math.max(1, elapsedFraction * 30);

    const outcomes = {
      ALLOWED: 0,
      DOWNGRADED: 0,
      RATE_LIMITED: 0,
      QUOTA_EXCEEDED: 0,
    };
    let totalEvents24h = 0;
    for (const row of recentOutcomes) {
      outcomes[row._id] = row.count;
      totalEvents24h += row.count;
    }

    // Median latency from recent events
    let medianLatencyMs = 0;
    if (recentLatencies.length > 0) {
      const sorted = recentLatencies.map((e) => e.latencyMs).sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      medianLatencyMs =
        sorted.length % 2 === 0
          ? Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(2))
          : Number(sorted[mid].toFixed(2));
    }

    res.json({
      summary: {
        currentSpendUsd: Number(currentSpendUsd.toFixed(2)),
        projectedCycleSpendUsd: Number(projectedCycleSpendUsd.toFixed(2)),
        totalMonthlyBudgetUsd: Number(totalMonthlyBudgetUsd.toFixed(2)),
        burnPaceUsdPerDay: Number(burnPaceUsdPerDay.toFixed(2)),
        totalUsedUnits,
        totalMonthlyCapUnits,
        activeKeysCount,
        totalKeysCount: keys.length,
        openAnomaliesCount,
        medianLatencyMs,
        totalEvents24h,
        outcomes,
      },
      warningKeys: warningKeys.sort((a, b) => b.utilizationPct - a.utilizationPct),
      teamBreakdown: Array.from(teamSpendMap.values()).map((t) => ({
        ...t,
        spendUsd: Number(t.spendUsd.toFixed(2)),
        utilizationPct: Number(((t.usedUnits / Math.max(1, t.capUnits)) * 100).toFixed(1)),
      })),
      hourlySeries: hourlySeries.map((h) => ({
        hour: h._id,
        label: new Date(h._id).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        allowedUnits: h.allowedUnits,
        downgradedUnits: h.downgradedUnits,
        blockedCount: h.blockedCount,
        totalRequests: h.totalRequests,
      })),
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/telemetry/events
router.get('/events', async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.apiKeyId) filter.apiKeyId = req.query.apiKeyId;
    if (req.query.team) filter.team = String(req.query.team);
    if (req.query.outcome) filter.outcome = String(req.query.outcome);
    if (req.query.endpoint) filter.endpoint = String(req.query.endpoint);
    if (req.query.search) {
      const q = String(req.query.search).trim();
      filter.$or = [
        { endpoint: { $regex: q, $options: 'i' } },
        { team: { $regex: q, $options: 'i' } },
        { idempotencyKey: { $regex: q, $options: 'i' } },
      ];
    }

    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)));
    const page = Math.max(1, Number(req.query.page || 1));
    const skip = (page - 1) * limit;

    const [events, total] = await Promise.all([
      UsageEvent.find(filter)
        .populate('apiKeyId', 'name keyPrefix environment')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      UsageEvent.countDocuments(filter),
    ]);

    res.json({
      events,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (err) {
    next(err);
  }
});

export default router;

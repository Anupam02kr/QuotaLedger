import { Router } from 'express';
import { ApiKey } from '../models/ApiKey.js';
import { generateApiKey } from '../utils/crypto.js';
import { requireAuth } from '../middleware/authJwt.js';
import { invalidateKeyCache } from '../middleware/quotaGuard.js';

const router = Router();
router.use(requireAuth);

// GET /api/keys
router.get('/', async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.team) filter.team = String(req.query.team);
    if (req.query.environment) filter.environment = String(req.query.environment);
    if (req.query.status) filter.status = String(req.query.status);

    const keys = await ApiKey.find(filter)
      .select('-keyHash')
      .sort({ createdAt: -1 })
      .lean();

    res.json({ keys });
  } catch (err) {
    next(err);
  }
});

// POST /api/keys (FR-01: return plaintext secret once, store only keyPrefix + SHA-256 keyHash)
router.post('/', async (req, res, next) => {
  try {
    const {
      name,
      team,
      environment = 'dev',
      rateLimitPerMinute = 60,
      monthlyUnitCap = 10000,
      costPerUnitUsd = 0.002,
      degradationPolicy = {},
    } = req.body || {};

    if (!name || !team) {
      return res.status(400).json({ error: 'name and team are required' });
    }

    const now = new Date();
    const periodStartAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const periodEndAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));

    const { rawKey, keyPrefix, keyHash } = generateApiKey(environment);

    const created = await ApiKey.create({
      keyPrefix,
      keyHash,
      name: String(name).trim(),
      team: String(team).trim(),
      environment,
      rateLimitPerMinute: Math.max(1, Number(rateLimitPerMinute)),
      monthlyUnitCap: Math.max(1, Number(monthlyUnitCap)),
      usedUnitsCurrentPeriod: 0,
      costPerUnitUsd: Math.max(0, Number(costPerUnitUsd)),
      periodStartAt,
      periodEndAt,
      degradationPolicy: {
        mode: degradationPolicy.mode || 'HARD_REJECT_429',
        fallbackTier: degradationPolicy.fallbackTier || 'economy',
        alertThresholdPct: Number(degradationPolicy.alertThresholdPct || 80),
      },
      status: 'active',
    });

    const sanitized = created.toObject();
    delete sanitized.keyHash;

    return res.status(201).json({
      apiKey: sanitized,
      plaintextSecret: rawKey,
    });
  } catch (err) {
    return next(err);
  }
});

// PATCH /api/keys/:id
router.patch('/:id', async (req, res, next) => {
  try {
    const allowedUpdates = {};
    const {
      name,
      team,
      environment,
      rateLimitPerMinute,
      monthlyUnitCap,
      costPerUnitUsd,
      degradationPolicy,
      status,
      resetUsage,
    } = req.body || {};

    if (name !== undefined) allowedUpdates.name = String(name).trim();
    if (team !== undefined) allowedUpdates.team = String(team).trim();
    if (environment !== undefined) allowedUpdates.environment = environment;
    if (rateLimitPerMinute !== undefined) {
      allowedUpdates.rateLimitPerMinute = Math.max(1, Number(rateLimitPerMinute));
    }
    if (monthlyUnitCap !== undefined) {
      allowedUpdates.monthlyUnitCap = Math.max(1, Number(monthlyUnitCap));
    }
    if (costPerUnitUsd !== undefined) {
      allowedUpdates.costPerUnitUsd = Math.max(0, Number(costPerUnitUsd));
    }
    if (status !== undefined) allowedUpdates.status = status;
    if (resetUsage === true) allowedUpdates.usedUnitsCurrentPeriod = 0;

    if (degradationPolicy && typeof degradationPolicy === 'object') {
      if (degradationPolicy.mode) {
        allowedUpdates['degradationPolicy.mode'] = degradationPolicy.mode;
      }
      if (degradationPolicy.fallbackTier) {
        allowedUpdates['degradationPolicy.fallbackTier'] = degradationPolicy.fallbackTier;
      }
      if (degradationPolicy.alertThresholdPct !== undefined) {
        allowedUpdates['degradationPolicy.alertThresholdPct'] = Number(
          degradationPolicy.alertThresholdPct
        );
      }
    }

    const updated = await ApiKey.findByIdAndUpdate(
      req.params.id,
      { $set: allowedUpdates },
      { new: true, runValidators: true }
    )
      .select('-keyHash')
      .lean();

    if (!updated) {
      return res.status(404).json({ error: 'API key not found' });
    }

    invalidateKeyCache();
    return res.json({ apiKey: updated });
  } catch (err) {
    return next(err);
  }
});

export default router;

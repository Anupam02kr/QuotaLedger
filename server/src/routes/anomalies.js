import { Router } from 'express';
import { QuotaAnomaly } from '../models/QuotaAnomaly.js';
import { ApiKey } from '../models/ApiKey.js';
import { requireAuth } from '../middleware/authJwt.js';
import { invalidateKeyCache } from '../middleware/quotaGuard.js';

const router = Router();
router.use(requireAuth);

// GET /api/anomalies
router.get('/', async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.acknowledged === 'true') filter.acknowledged = true;
    if (req.query.acknowledged === 'false') filter.acknowledged = false;
    if (req.query.type) filter.type = String(req.query.type);

    const anomalies = await QuotaAnomaly.find(filter)
      .populate('apiKeyId', 'name keyPrefix team environment rateLimitPerMinute monthlyUnitCap usedUnitsCurrentPeriod status')
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    res.json({ anomalies });
  } catch (err) {
    next(err);
  }
});

// POST /api/anomalies/:id/apply — One-click apply suggested limits
router.post('/:id/apply', async (req, res, next) => {
  try {
    const anomaly = await QuotaAnomaly.findById(req.params.id);
    if (!anomaly) {
      return res.status(404).json({ error: 'Anomaly not found' });
    }

    const { rateLimitPerMinute, monthlyUnitCap } = anomaly.suggestedConfig || {};
    const updatedKey = await ApiKey.findByIdAndUpdate(
      anomaly.apiKeyId,
      {
        $set: {
          rateLimitPerMinute: Math.max(1, Number(rateLimitPerMinute)),
          monthlyUnitCap: Math.max(1, Number(monthlyUnitCap)),
        },
      },
      { new: true }
    )
      .select('-keyHash')
      .lean();

    if (!updatedKey) {
      return res.status(404).json({ error: 'Target API key no longer exists' });
    }

    anomaly.acknowledged = true;
    anomaly.appliedAt = new Date();
    await anomaly.save();

    invalidateKeyCache();
    return res.json({
      anomaly: anomaly.toObject(),
      apiKey: updatedKey,
    });
  } catch (err) {
    return next(err);
  }
});

// PATCH /api/anomalies/:id/ack
router.patch('/:id/ack', async (req, res, next) => {
  try {
    const anomaly = await QuotaAnomaly.findByIdAndUpdate(
      req.params.id,
      { $set: { acknowledged: true } },
      { new: true }
    ).lean();

    if (!anomaly) {
      return res.status(404).json({ error: 'Anomaly not found' });
    }

    return res.json({ anomaly });
  } catch (err) {
    return next(err);
  }
});

export default router;

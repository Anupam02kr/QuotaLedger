import { Router } from 'express';
import { quotaGuard } from '../middleware/quotaGuard.js';

const router = Router();

// POST /gateway/v1/enrich (metered enrichment endpoint, default 5 units)
router.post('/v1/enrich', quotaGuard(5), (req, res) => {
  const { apiKey, outcome, requestedUnits, billedUnits, tierServed, idempotencyKey, finalizeIdempotency } =
    req.quotaContext;

  const isDegraded = outcome === 'DOWNGRADED';
  const payload = {
    status: 'ok',
    endpoint: '/gateway/v1/enrich',
    outcome,
    tierServed,
    requestedUnits,
    billedUnits,
    idempotencyKey: idempotencyKey || null,
    replayed: false,
    keyPrefix: apiKey.keyPrefix,
    remainingMonthlyUnits: Math.max(0, apiKey.monthlyUnitCap - apiKey.usedUnitsCurrentPeriod),
    data: {
      entity: req.body?.query || req.body?.entity || 'acme-corp',
      enrichmentDepth: isDegraded ? 'cached-summary' : 'full-deep-graph',
      confidence: isDegraded ? 0.78 : 0.97,
      signals: isDegraded ? ['basic-firmographics'] : ['firmographics', 'tech-stack', 'intent-score'],
    },
  };

  finalizeIdempotency(payload);
  return res.status(200).json(payload);
});

// POST /gateway/v1/search (metered semantic/vector search endpoint, default 2 units)
router.post('/v1/search', quotaGuard(2), (req, res) => {
  const { apiKey, outcome, requestedUnits, billedUnits, tierServed, idempotencyKey, finalizeIdempotency } =
    req.quotaContext;

  const isDegraded = outcome === 'DOWNGRADED';
  const payload = {
    status: 'ok',
    endpoint: '/gateway/v1/search',
    outcome,
    tierServed,
    requestedUnits,
    billedUnits,
    idempotencyKey: idempotencyKey || null,
    replayed: false,
    keyPrefix: apiKey.keyPrefix,
    remainingMonthlyUnits: Math.max(0, apiKey.monthlyUnitCap - apiKey.usedUnitsCurrentPeriod),
    results: isDegraded
      ? [{ id: 'doc-1', score: 0.81, source: 'lexical-fallback' }]
      : [
          { id: 'doc-1', score: 0.96, source: 'vector-rerank' },
          { id: 'doc-2', score: 0.91, source: 'vector-rerank' },
        ],
  };

  finalizeIdempotency(payload);
  return res.status(200).json(payload);
});

export default router;

import { Router } from 'express';
import { requireAuth } from '../middleware/authJwt.js';
import { runTrafficSimulation } from '../services/simulatorService.js';

const router = Router();
router.use(requireAuth);

// POST /api/simulator/run
router.post('/run', async (req, res, next) => {
  try {
    const { preset = 'steady', plaintextSecret = '', degradationMode = 'DOWNGRADE_TIER' } =
      req.body || {};

    if (!['steady', 'retry_storm', 'burst_spike'].includes(preset)) {
      return res.status(400).json({ error: 'Invalid simulation preset' });
    }

    const port = req.socket.localPort || 4000;
    const baseUrl = `http://127.0.0.1:${port}`;

    const result = await runTrafficSimulation({
      baseUrl,
      preset,
      plaintextSecret,
      degradationMode,
    });

    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

export default router;

import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './config/env.js';
import authRoutes from './routes/auth.js';
import keyRoutes from './routes/keys.js';
import telemetryRoutes from './routes/telemetry.js';
import anomalyRoutes from './routes/anomalies.js';
import simulatorRoutes from './routes/simulator.js';
import gatewayRoutes from './routes/gateway.js';

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: env.corsOrigin ? env.corsOrigin.split(',').map((s) => s.trim()) : true,
      exposedHeaders: [
        'X-Idempotent-Replay',
        'X-Quota-Degraded',
        'X-Quota-Tier',
        'X-Quota-Usage-Pct',
        'X-Quota-Alert',
        'X-RateLimit-Limit',
        'X-RateLimit-Remaining',
        'Retry-After',
        'X-Gateway-Check-Ms',
      ],
    })
  );
  app.use(express.json({ limit: '1mb' }));
  if (process.env.NODE_ENV !== 'test') {
    app.use(morgan('dev'));
  }

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'quotaledger-gateway' });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/keys', keyRoutes);
  app.use('/api/telemetry', telemetryRoutes);
  app.use('/api/anomalies', anomalyRoutes);
  app.use('/api/simulator', simulatorRoutes);
  app.use('/gateway', gatewayRoutes);

  app.use((err, _req, res, _next) => {
    console.error('[QuotaLedger Error]', err);
    const status = err.status || 500;
    res.status(status).json({
      error: err.message || 'Internal server error',
    });
  });

  return app;
}

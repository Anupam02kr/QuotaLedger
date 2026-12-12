import { createApp } from './app.js';
import { connectDB } from './config/db.js';
import { env } from './config/env.js';
import { ensureDefaultSeed } from './seed.js';

async function main() {
  await connectDB(env.mongodbUri);
  await ensureDefaultSeed();

  const app = createApp();
  app.listen(env.port, () => {
    console.log(`[QuotaLedger] Gateway & Control Plane API running on http://localhost:${env.port}`);
  });
}

main().catch((err) => {
  console.error('[QuotaLedger] Fatal startup error:', err);
  process.exit(1);
});

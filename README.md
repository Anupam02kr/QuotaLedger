# QuotaLedger — API Cost, Quota & Guardrail Control Plane

MERN Stack + Gemini AI implementation of **QuotaLedger** (`QL-SRS-1.0` & `QL-PRD-1.0`).

## Features
- **Scoped API Key Lifecycle (`FR-01`)**: Environment-prefixed keys (`ql_dev_...`, `ql_staging_...`, `ql_prod_...`), one-time plaintext secret reveal, SHA-256 `keyHash` + `keyPrefix` persistence.
- **Idempotency Replay Protection (`FR-02`)**: Duplicate `X-Idempotency-Key` requests replay prior status/decision with `X-Idempotent-Replay: true` and zero duplicate unit deductions.
- **Rolling 60s Sliding-Window Burst Limits (`FR-03`)**: HTTP `429` with `Retry-After` header in seconds and `RATE_LIMITED` telemetry logging.
- **Atomic Monthly Quota Locking (`FR-04`)**: Conditional `findOneAndUpdate` guarantees zero double-deduction under parallel burst concurrency.
- **Graceful Tier Degradation (`FR-05`)**: Supports `HARD_REJECT_429`, `DOWNGRADE_TIER` (bills `ceil(requestedUnits * 0.25)`, sets `X-Quota-Degraded: true`), and `SOFT_ALERT_ONLY`.
- **Non-Blocking Telemetry (`FR-06`)**: `UsageEvent` records are written on response `finish` event.
- **Debounced Gemini AI Anomaly Analyzer (`FR-07`)**: Detects >= 3x hourly burn spikes and retry storms, debounced to at most 1 call per key per 30 minutes, with structured JSON schema output (`@google/genai`) and safe heuristic fallback.
- **FinOps Control Plane UI**: Overview Burn Monitor (Recharts), API Keys & Guardrails, Telemetry Explorer, AI Anomaly Feed (with one-click limit application), and Live Traffic Simulator.

## Prerequisites
- **Node.js** v20+ (verified on v24.21.0)
- **MongoDB** running locally on `mongodb://127.0.0.1:27017` (or set `MONGODB_URI` in `server/.env`)
- Optional: `GEMINI_API_KEY` in `server/.env` for live Gemini structured JSON anomaly diagnostics (falls back cleanly to deterministic structured diagnostics when unset).

## Quick Start

1. **Configure environment** (already pre-configured in `server/.env` for local MongoDB):
   - Edit `server/.env` if you want to set `GEMINI_API_KEY` or a custom `MONGODB_URI`.

2. **Start both Backend API (`:4000`) and Frontend Control Plane (`:5173`)**:
   ```bash
   npm run dev
   ```

3. **Sign in to the Control Plane**:
   - Open `http://localhost:5173`
   - Default seeded Tech Lead credentials: `lead@quotaledger.dev` / `quotaledger123`

4. **Run Verification & Concurrency Tests**:
   ```bash
   npm test
   ```

5. **Build Production Frontend**:
   ```bash
   npm run build
   ```

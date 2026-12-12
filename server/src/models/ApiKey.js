import mongoose from 'mongoose';

const degradationPolicySchema = new mongoose.Schema(
  {
    mode: {
      type: String,
      enum: ['HARD_REJECT_429', 'DOWNGRADE_TIER', 'SOFT_ALERT_ONLY'],
      default: 'HARD_REJECT_429',
    },
    fallbackTier: { type: String, default: 'economy', trim: true },
    alertThresholdPct: { type: Number, default: 80, min: 1, max: 100 },
  },
  { _id: false }
);

const apiKeySchema = new mongoose.Schema(
  {
    keyPrefix: { type: String, required: true, trim: true },
    keyHash: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true, trim: true },
    team: { type: String, required: true, trim: true },
    environment: {
      type: String,
      enum: ['dev', 'staging', 'prod'],
      required: true,
      default: 'dev',
    },
    rateLimitPerMinute: { type: Number, required: true, min: 1, default: 60 },
    monthlyUnitCap: { type: Number, required: true, min: 1, default: 10000 },
    usedUnitsCurrentPeriod: { type: Number, required: true, min: 0, default: 0 },
    costPerUnitUsd: { type: Number, required: true, min: 0, default: 0.002 },
    periodStartAt: { type: Date, required: true },
    periodEndAt: { type: Date, required: true },
    degradationPolicy: {
      type: degradationPolicySchema,
      default: () => ({ mode: 'HARD_REJECT_429', fallbackTier: 'economy', alertThresholdPct: 80 }),
    },
    status: {
      type: String,
      enum: ['active', 'suspended', 'revoked'],
      default: 'active',
    },
    lastAnomalyAt: { type: Date, default: null },
  },
  { timestamps: true }
);

apiKeySchema.index({ team: 1, status: 1 });

export const ApiKey = mongoose.models.ApiKey || mongoose.model('ApiKey', apiKeySchema);

import mongoose from 'mongoose';

const suggestedConfigSchema = new mongoose.Schema(
  {
    rateLimitPerMinute: { type: Number, required: true, min: 1 },
    monthlyUnitCap: { type: Number, required: true, min: 1 },
  },
  { _id: false }
);

const quotaAnomalySchema = new mongoose.Schema(
  {
    apiKeyId: { type: mongoose.Schema.Types.ObjectId, ref: 'ApiKey', required: true, index: true },
    team: { type: String, required: true, trim: true },
    type: {
      type: String,
      enum: ['BURN_SPIKE', 'RETRY_STORM', 'NEAR_CAP_80', 'CAP_EXCEEDED'],
      required: true,
    },
    observedMultiplier: { type: Number, required: true, min: 0 },
    aiSummary: { type: String, required: true },
    aiRecommendation: { type: String, required: true },
    suggestedConfig: { type: suggestedConfigSchema, required: true },
    acknowledged: { type: Boolean, default: false },
    appliedAt: { type: Date, default: null },
    analysisSource: {
      type: String,
      enum: ['gemini', 'heuristic_fallback'],
      default: 'heuristic_fallback',
    },
  },
  { timestamps: true }
);

export const QuotaAnomaly =
  mongoose.models.QuotaAnomaly || mongoose.model('QuotaAnomaly', quotaAnomalySchema);

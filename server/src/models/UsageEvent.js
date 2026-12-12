import mongoose from 'mongoose';

const usageEventSchema = new mongoose.Schema({
  apiKeyId: { type: mongoose.Schema.Types.ObjectId, ref: 'ApiKey', required: true },
  team: { type: String, required: true, trim: true },
  endpoint: { type: String, required: true, trim: true },
  method: { type: String, required: true, uppercase: true, trim: true },
  requestedUnits: { type: Number, required: true, min: 0 },
  billedUnits: { type: Number, required: true, min: 0 },
  tierServed: { type: String, required: true, trim: true },
  outcome: {
    type: String,
    enum: ['ALLOWED', 'DOWNGRADED', 'RATE_LIMITED', 'QUOTA_EXCEEDED'],
    required: true,
  },
  latencyMs: { type: Number, required: true, min: 0 },
  idempotencyKey: { type: String, sparse: true, unique: true },
  statusCode: { type: Number, required: true },
  createdAt: { type: Date, default: Date.now },
});

usageEventSchema.index({ apiKeyId: 1, createdAt: -1 });
usageEventSchema.index({ createdAt: -1, outcome: 1 });

export const UsageEvent =
  mongoose.models.UsageEvent || mongoose.model('UsageEvent', usageEventSchema);

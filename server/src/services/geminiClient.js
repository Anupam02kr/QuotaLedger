import { GoogleGenAI, Type } from '@google/genai';
import { env } from '../config/env.js';

export const ANOMALY_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    summary: {
      type: Type.STRING,
      description: 'Concise 1-2 sentence root-cause explanation of the API quota or traffic anomaly.',
    },
    recommendation: {
      type: Type.STRING,
      description: 'Actionable FinOps guardrail recommendation for engineering leads.',
    },
    suggestedRateLimitPerMinute: {
      type: Type.INTEGER,
      description: 'Recommended per-minute burst rate limit for this API key.',
    },
    suggestedMonthlyUnitCap: {
      type: Type.INTEGER,
      description: 'Recommended monthly unit cap for this API key.',
    },
  },
  required: [
    'summary',
    'recommendation',
    'suggestedRateLimitPerMinute',
    'suggestedMonthlyUnitCap',
  ],
};

/**
 * Deterministic fallback when GEMINI_API_KEY is missing or an upstream LLM call fails.
 */
export function buildFallbackAnomalyAnalysis(context) {
  const {
    keyName,
    team,
    environment,
    anomalyType,
    observedMultiplier,
    currentRateLimit,
    currentMonthlyCap,
    usedUnits,
    hourlyUnits,
    baselineHourlyUnits,
    rateLimitedCount,
  } = context;

  let summary = '';
  let recommendation = '';
  let suggestedRateLimitPerMinute = currentRateLimit;
  let suggestedMonthlyUnitCap = currentMonthlyCap;

  if (anomalyType === 'RETRY_STORM') {
    summary = `Key "${keyName}" (${team}/${environment}) triggered ${rateLimitedCount} rate-limited bursts with ${observedMultiplier.toFixed(1)}x traffic velocity, indicating an unthrottled loop or missing exponential backoff.`;
    recommendation =
      'Enforce client-side exponential backoff with X-Idempotency-Key headers and tighten per-minute burst ceiling until retry behavior stabilizes.';
    suggestedRateLimitPerMinute = Math.max(10, Math.round(currentRateLimit * 0.75));
    suggestedMonthlyUnitCap = currentMonthlyCap;
  } else if (anomalyType === 'CAP_EXCEEDED' || anomalyType === 'NEAR_CAP_80') {
    const pct = Math.round((usedUnits / Math.max(1, currentMonthlyCap)) * 100);
    summary = `Key "${keyName}" (${team}/${environment}) has consumed ${pct}% (${usedUnits.toLocaleString()} / ${currentMonthlyCap.toLocaleString()} units) of its monthly allocation.`;
    recommendation =
      'Enable DOWNGRADE_TIER fallback for non-critical traffic or raise the monthly unit ceiling before primary tier traffic is rejected.';
    suggestedRateLimitPerMinute = currentRateLimit;
    suggestedMonthlyUnitCap = Math.max(currentMonthlyCap, Math.ceil(currentMonthlyCap * 1.25));
  } else {
    summary = `Key "${keyName}" (${team}/${environment}) burned ${hourlyUnits.toLocaleString()} units in the last hour (${observedMultiplier.toFixed(1)}x vs ${Math.round(baselineHourlyUnits).toLocaleString()}/hr trailing baseline).`;
    recommendation =
      'Inspect recent deployment rollouts for batch fan-out or missing idempotency keys, and adjust burst and monthly guardrails to match intentional load.';
    suggestedRateLimitPerMinute =
      observedMultiplier >= 5
        ? Math.max(10, Math.round(currentRateLimit * 0.8))
        : Math.max(10, Math.round(currentRateLimit * 1.15));
    suggestedMonthlyUnitCap = Math.max(currentMonthlyCap, Math.ceil(currentMonthlyCap * 1.2));
  }

  return {
    summary,
    recommendation,
    suggestedConfig: {
      rateLimitPerMinute: Math.max(1, Math.round(suggestedRateLimitPerMinute)),
      monthlyUnitCap: Math.max(1, Math.round(suggestedMonthlyUnitCap)),
    },
    analysisSource: 'heuristic_fallback',
  };
}

/**
 * Queries Gemini with structured JSON schema output, safely falling back on failure.
 */
export async function analyzeAnomalyWithGemini(context, customGenerator = null) {
  if (typeof customGenerator === 'function') {
    return customGenerator(context);
  }

  if (!env.geminiApiKey) {
    return buildFallbackAnomalyAnalysis(context);
  }

  try {
    const ai = new GoogleGenAI({ apiKey: env.geminiApiKey });
    const prompt = [
      'You are QuotaLedger AI, a concise FinOps & API Governance analyzer.',
      'Diagnose the following metered API key anomaly and propose safe rate/cap limits.',
      `Key Name: ${context.keyName}`,
      `Team: ${context.team} (${context.environment})`,
      `Anomaly Type: ${context.anomalyType}`,
      `Observed Multiplier vs Baseline: ${context.observedMultiplier.toFixed(2)}x`,
      `Hourly Billed Units: ${context.hourlyUnits}`,
      `Trailing Hourly Baseline Units: ${context.baselineHourlyUnits}`,
      `Current Rate Limit / Min: ${context.currentRateLimit}`,
      `Monthly Unit Cap: ${context.currentMonthlyCap}`,
      `Used Units Current Period: ${context.usedUnits}`,
      `Recent Rate-Limited Events (15m): ${context.rateLimitedCount}`,
      `Recent Downgraded Events (15m): ${context.downgradedCount}`,
    ].join('\n');

    const response = await ai.models.generateContent({
      model: env.geminiModel,
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        responseSchema: ANOMALY_RESPONSE_SCHEMA,
        temperature: 0.2,
      },
    });

    const parsed = JSON.parse(response.text || '{}');
    if (
      typeof parsed.summary === 'string' &&
      typeof parsed.recommendation === 'string' &&
      Number.isFinite(Number(parsed.suggestedRateLimitPerMinute)) &&
      Number.isFinite(Number(parsed.suggestedMonthlyUnitCap))
    ) {
      return {
        summary: parsed.summary.trim(),
        recommendation: parsed.recommendation.trim(),
        suggestedConfig: {
          rateLimitPerMinute: Math.max(1, Math.round(Number(parsed.suggestedRateLimitPerMinute))),
          monthlyUnitCap: Math.max(1, Math.round(Number(parsed.suggestedMonthlyUnitCap))),
        },
        analysisSource: 'gemini',
      };
    }

    return buildFallbackAnomalyAnalysis(context);
  } catch (err) {
    console.warn('[QuotaLedger] Gemini anomaly analysis failed, using fallback:', err.message);
    return buildFallbackAnomalyAnalysis(context);
  }
}

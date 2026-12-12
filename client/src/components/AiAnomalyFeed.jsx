import React, { useEffect, useState, useCallback } from 'react';
import { Sparkles, CheckCircle2, SlidersHorizontal, RefreshCw } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { ANOMALY_STYLES, formatNumber, formatTimestamp } from '../utils/format.js';

export default function AiAnomalyFeed({ onAnomalyUpdated }) {
  const [anomalies, setAnomalies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [applyingId, setApplyingId] = useState(null);
  const [message, setMessage] = useState('');

  const loadAnomalies = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest('/api/anomalies');
      setAnomalies(res.anomalies || []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAnomalies();
  }, [loadAnomalies]);

  const applySuggestion = async (id) => {
    setApplyingId(id);
    setMessage('');
    try {
      const res = await apiRequest(`/api/anomalies/${id}/apply`, { method: 'POST' });
      setMessage(
        `Applied suggested guardrails to ${res.apiKey.name}: ${res.apiKey.rateLimitPerMinute}/min burst, ${formatNumber(res.apiKey.monthlyUnitCap)} monthly cap.`
      );
      await loadAnomalies();
      onAnomalyUpdated?.();
    } finally {
      setApplyingId(null);
    }
  };

  const acknowledge = async (id) => {
    await apiRequest(`/api/anomalies/${id}/ack`, { method: 'PATCH' });
    await loadAnomalies();
    onAnomalyUpdated?.();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-white">AI Anomaly Feed</h2>
          <p className="text-xs text-slate-400">
            Debounced Gemini JSON-schema root-cause diagnostics on 3x+ burn spikes & one-click policy application
          </p>
        </div>
        <button
          onClick={loadAnomalies}
          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-200 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {message && (
        <div className="rounded-lg bg-emerald-500/15 border border-emerald-500/30 p-3 text-xs text-emerald-300">
          {message}
        </div>
      )}

      {anomalies.length === 0 && !loading ? (
        <div className="rounded-xl bg-slate-900/70 border border-slate-800 p-8 text-center text-sm text-slate-400">
          No anomalies recorded yet. Run the <strong>Burst Spike</strong> simulation to trigger live detection.
        </div>
      ) : (
        <div className="space-y-4">
          {anomalies.map((item) => {
            const keyInfo = item.apiKeyId || {};
            return (
              <div
                key={item._id}
                className="rounded-xl bg-slate-900/80 border border-slate-800 p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <span
                      className={`px-2.5 py-0.5 rounded border text-xs font-semibold ${
                        ANOMALY_STYLES[item.type] || 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {item.type}
                    </span>
                    <span className="text-sm font-semibold text-white">
                      {keyInfo.name || item.team}
                    </span>
                    <span className="text-xs font-mono text-slate-400">
                      {keyInfo.keyPrefix || ''} · {item.observedMultiplier}x baseline
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 text-[11px] text-cyan-300">
                      <Sparkles className="h-3 w-3" />
                      {item.analysisSource === 'gemini' ? 'Gemini JSON Schema' : 'Structured Fallback'}
                    </span>
                  </div>
                  <span className="text-xs text-slate-400">{formatTimestamp(item.createdAt)}</span>
                </div>

                <div className="space-y-2 text-sm">
                  <p className="text-slate-200 leading-relaxed">{item.aiSummary}</p>
                  <p className="text-xs text-slate-400">
                    <strong className="text-slate-300">Recommendation:</strong> {item.aiRecommendation}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-slate-800">
                  <div className="flex items-center gap-4 text-xs">
                    <div>
                      <span className="text-slate-400">Suggested Rate Limit: </span>
                      <span className="font-semibold text-emerald-300">
                        {item.suggestedConfig?.rateLimitPerMinute}/min
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400">Suggested Monthly Cap: </span>
                      <span className="font-semibold text-emerald-300">
                        {formatNumber(item.suggestedConfig?.monthlyUnitCap)} units
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {item.acknowledged ? (
                      <span className="inline-flex items-center gap-1.5 text-xs text-emerald-400 font-medium">
                        <CheckCircle2 className="h-4 w-4" />
                        {item.appliedAt ? 'Policy Applied' : 'Acknowledged'}
                      </span>
                    ) : (
                      <>
                        <button
                          onClick={() => acknowledge(item._id)}
                          className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 cursor-pointer"
                        >
                          Acknowledge
                        </button>
                        <button
                          disabled={applyingId === item._id}
                          onClick={() => applySuggestion(item._id)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs cursor-pointer"
                        >
                          <SlidersHorizontal className="h-3.5 w-3.5" />
                          {applyingId === item._id ? 'Applying...' : 'Apply Suggested Limits'}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

import React, { useState } from 'react';
import { Play, Zap, ShieldCheck, Repeat, Flame } from 'lucide-react';
import { apiRequest } from '../api/client.js';

const PRESETS = [
  {
    id: 'steady',
    title: 'Steady Load',
    icon: ShieldCheck,
    description:
      'Sends 10 normal requests with unique X-Idempotency-Key headers across /enrich and /search.',
    accent: 'border-emerald-500/30 hover:border-emerald-400/60',
  },
  {
    id: 'retry_storm',
    title: 'Duplicate Retry Storm',
    icon: Repeat,
    description:
      'Sends 1 initial request + 14 duplicate retries sharing one X-Idempotency-Key. Proves 0 extra units billed.',
    accent: 'border-cyan-500/30 hover:border-cyan-400/60',
  },
  {
    id: 'burst_spike',
    title: 'Burst Spike',
    icon: Flame,
    description:
      'Fires parallel bursts exceeding monthly cap & per-minute limit to trigger DOWNGRADE_TIER, 429s, and AI Anomaly Detection.',
    accent: 'border-amber-500/30 hover:border-amber-400/60',
  },
];

export default function TrafficSimulator({ onSimulationComplete }) {
  const [selectedPreset, setSelectedPreset] = useState('retry_storm');
  const [plaintextSecret, setPlaintextSecret] = useState('');
  const [degradationMode, setDegradationMode] = useState('DOWNGRADE_TIER');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  const runSimulation = async (presetId = selectedPreset) => {
    setSelectedPreset(presetId);
    setRunning(true);
    setError('');
    try {
      const res = await apiRequest('/api/simulator/run', {
        method: 'POST',
        body: JSON.stringify({
          preset: presetId,
          plaintextSecret,
          degradationMode,
        }),
      });
      setResult(res);
      onSimulationComplete?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-white">Traffic & Spike Simulator</h2>
        <p className="text-xs text-slate-400">
          Execute live HTTP traffic presets through the quota-enforcement middleware and inspect atomic locking, replays, degradation, and AI anomalies
        </p>
      </div>

      {/* Presets */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {PRESETS.map((preset) => {
          const Icon = preset.icon;
          const active = selectedPreset === preset.id;
          return (
            <div
              key={preset.id}
              onClick={() => setSelectedPreset(preset.id)}
              className={`rounded-xl bg-slate-900/80 border p-5 transition cursor-pointer flex flex-col justify-between gap-4 ${
                active ? 'border-emerald-400 ring-1 ring-emerald-500/30' : preset.accent
              }`}
            >
              <div>
                <div className="flex items-center gap-2.5 text-white font-semibold text-sm mb-2">
                  <Icon className="h-4 w-4 text-emerald-400" />
                  {preset.title}
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">{preset.description}</p>
              </div>
              <button
                type="button"
                disabled={running}
                onClick={(e) => {
                  e.stopPropagation();
                  runSimulation(preset.id);
                }}
                className="inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold text-xs cursor-pointer"
              >
                <Play className="h-3.5 w-3.5" />
                {running && active ? 'Running Simulation...' : `Run ${preset.title}`}
              </button>
            </div>
          );
        })}
      </div>

      {/* Optional Overrides */}
      <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs text-slate-400 mb-1">
            Target X-API-Key Secret (optional — leave blank to auto-provision isolated sandbox key)
          </label>
          <input
            value={plaintextSecret}
            onChange={(e) => setPlaintextSecret(e.target.value)}
            placeholder="ql_prod_... (optional)"
            className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-xs text-white font-mono"
          />
        </div>
        <div>
          <label className="block text-xs text-slate-400 mb-1">
            Sandbox Key Degradation Mode (when auto-provisioned)
          </label>
          <select
            value={degradationMode}
            onChange={(e) => setDegradationMode(e.target.value)}
            className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-xs text-white"
          >
            <option value="DOWNGRADE_TIER">DOWNGRADE_TIER (25% units + X-Quota-Degraded)</option>
            <option value="HARD_REJECT_429">HARD_REJECT_429 (strict cap rejection)</option>
            <option value="SOFT_ALERT_ONLY">SOFT_ALERT_ONLY</option>
          </select>
        </div>
      </div>

      {error && (
        <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 p-3 text-xs text-rose-300">
          {error}
        </div>
      )}

      {/* Results */}
      {result && (
        <div className="space-y-4">
          <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-5">
            <div className="flex items-center justify-between flex-wrap gap-2 mb-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Zap className="h-4 w-4 text-emerald-400" />
                Simulation Summary ({result.summary.preset})
              </div>
              <span className="text-xs font-mono text-slate-400">
                Key: {result.summary.keyPrefix} · Avg Check: {result.summary.avgGatewayCheckMs} ms
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
              {[
                { label: 'Total Requests', val: result.summary.totalRequests, cls: 'text-white' },
                { label: 'Allowed', val: result.summary.allowed, cls: 'text-emerald-400' },
                { label: 'Idempotent Replays', val: result.summary.replayed, cls: 'text-cyan-400' },
                { label: 'Downgraded', val: result.summary.downgraded, cls: 'text-amber-400' },
                { label: 'Rate Limited (429)', val: result.summary.rateLimited + result.summary.quotaExceeded, cls: 'text-rose-400' },
                { label: 'Total Billed Units', val: result.summary.totalBilledUnits, cls: 'text-emerald-300' },
              ].map((stat) => (
                <div key={stat.label} className="rounded-lg bg-slate-950/80 border border-slate-800 p-3">
                  <div className="text-[11px] text-slate-400">{stat.label}</div>
                  <div className={`text-lg font-bold ${stat.cls}`}>{stat.val}</div>
                </div>
              ))}
            </div>

            {result.summary.anomalyCreated && (
              <div className="mt-4 rounded-lg bg-amber-500/10 border border-amber-500/30 p-3 text-xs text-amber-200">
                <strong>AI Anomaly Generated ({result.summary.anomalyCreated.type}):</strong>{' '}
                {result.summary.anomalyCreated.aiSummary}
              </div>
            )}
          </div>

          <div className="rounded-xl bg-slate-900/80 border border-slate-800 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950/70 text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="px-4 py-2.5">#</th>
                  <th className="px-4 py-2.5">HTTP Status</th>
                  <th className="px-4 py-2.5">Outcome</th>
                  <th className="px-4 py-2.5">X-Idempotent-Replay</th>
                  <th className="px-4 py-2.5">X-Quota-Degraded</th>
                  <th className="px-4 py-2.5">Billed Units</th>
                  <th className="px-4 py-2.5">Retry-After</th>
                  <th className="px-4 py-2.5">Gateway Check</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {result.events.map((ev, i) => (
                  <tr key={i}>
                    <td className="px-4 py-2 text-slate-400">{i + 1}</td>
                    <td className="px-4 py-2 font-mono text-white">{ev.statusCode}</td>
                    <td className="px-4 py-2 font-medium text-slate-200">{ev.outcome}</td>
                    <td className="px-4 py-2 text-cyan-300">{ev.replayed ? 'true' : '—'}</td>
                    <td className="px-4 py-2 text-amber-300">{ev.degraded ? 'true' : '—'}</td>
                    <td className="px-4 py-2 text-white">{ev.replayed ? 0 : ev.billedUnits}</td>
                    <td className="px-4 py-2 text-rose-300">{ev.retryAfter ? `${ev.retryAfter}s` : '—'}</td>
                    <td className="px-4 py-2 text-slate-300">{ev.checkMs} ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

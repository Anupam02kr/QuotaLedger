import React, { useEffect, useState, useCallback } from 'react';
import { Plus, Copy, Check, KeyRound, RotateCcw, Save } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { formatNumber, formatUsd } from '../utils/format.js';

export default function ApiKeysGuardrails() {
  const [keys, setKeys] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [createdSecret, setCreatedSecret] = useState(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [editDraft, setEditDraft] = useState({});

  const [form, setForm] = useState({
    name: '',
    team: 'platform-eng',
    environment: 'prod',
    rateLimitPerMinute: 60,
    monthlyUnitCap: 25000,
    costPerUnitUsd: 0.003,
    mode: 'DOWNGRADE_TIER',
    fallbackTier: 'economy',
    alertThresholdPct: 80,
  });

  const loadKeys = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest('/api/keys');
      setKeys(res.keys || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadKeys();
  }, [loadKeys]);

  const handleCreate = async (e) => {
    e.preventDefault();
    setError('');
    try {
      const res = await apiRequest('/api/keys', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name,
          team: form.team,
          environment: form.environment,
          rateLimitPerMinute: Number(form.rateLimitPerMinute),
          monthlyUnitCap: Number(form.monthlyUnitCap),
          costPerUnitUsd: Number(form.costPerUnitUsd),
          degradationPolicy: {
            mode: form.mode,
            fallbackTier: form.fallbackTier,
            alertThresholdPct: Number(form.alertThresholdPct),
          },
        }),
      });
      setCreatedSecret({
        secret: res.plaintextSecret,
        name: res.apiKey.name,
        keyPrefix: res.apiKey.keyPrefix,
      });
      setShowCreate(false);
      setForm((prev) => ({ ...prev, name: '' }));
      loadKeys();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleCopy = async () => {
    if (!createdSecret?.secret) return;
    await navigator.clipboard.writeText(createdSecret.secret);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const startEdit = (k) => {
    setEditingId(k._id);
    setEditDraft({
      rateLimitPerMinute: k.rateLimitPerMinute,
      monthlyUnitCap: k.monthlyUnitCap,
      status: k.status,
      mode: k.degradationPolicy?.mode || 'HARD_REJECT_429',
    });
  };

  const saveEdit = async (id) => {
    try {
      await apiRequest(`/api/keys/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          rateLimitPerMinute: Number(editDraft.rateLimitPerMinute),
          monthlyUnitCap: Number(editDraft.monthlyUnitCap),
          status: editDraft.status,
          degradationPolicy: { mode: editDraft.mode },
        }),
      });
      setEditingId(null);
      loadKeys();
    } catch (err) {
      setError(err.message);
    }
  };

  const resetUsage = async (id) => {
    try {
      await apiRequest(`/api/keys/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ resetUsage: true }),
      });
      loadKeys();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-white">API Keys & Guardrails</h2>
          <p className="text-xs text-slate-400">
            Provision environment-scoped keys (SHA-256 hashed at rest), rate limits, monthly caps & fallback tiers
          </p>
        </div>
        <button
          onClick={() => setShowCreate((v) => !v)}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs transition cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          Provision API Key
        </button>
      </div>

      {error && (
        <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 p-3 text-xs text-rose-300">
          {error}
        </div>
      )}

      {/* One-time Secret Reveal (FR-01) */}
      {createdSecret && (
        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/40 p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-emerald-300">
              API Key Created: {createdSecret.name}
            </span>
            <button
              onClick={() => setCreatedSecret(null)}
              className="text-xs text-slate-400 hover:text-white cursor-pointer"
            >
              Dismiss
            </button>
          </div>
          <p className="text-xs text-emerald-200/80">
            Copy this plaintext secret now. Only its prefix and SHA-256 hash are stored — it will never be shown again.
          </p>
          <div className="flex items-center gap-2">
            <code className="flex-1 rounded-lg bg-slate-950 border border-emerald-500/30 px-3 py-2 text-xs text-emerald-300 font-mono break-all">
              {createdSecret.secret}
            </code>
            <button
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-500 text-slate-950 text-xs font-semibold cursor-pointer"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
      )}

      {/* Create Key Form */}
      {showCreate && (
        <form
          onSubmit={handleCreate}
          className="rounded-xl bg-slate-900 border border-slate-800 p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
        >
          <div>
            <label className="block text-xs text-slate-400 mb-1">Key Name</label>
            <input
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="e.g. Checkout Enrichment"
              className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-xs text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Team</label>
            <input
              required
              value={form.team}
              onChange={(e) => setForm({ ...form, team: e.target.value })}
              className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-xs text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Environment</label>
            <select
              value={form.environment}
              onChange={(e) => setForm({ ...form, environment: e.target.value })}
              className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-xs text-white"
            >
              <option value="dev">dev</option>
              <option value="staging">staging</option>
              <option value="prod">prod</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Degradation Policy</label>
            <select
              value={form.mode}
              onChange={(e) => setForm({ ...form, mode: e.target.value })}
              className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-xs text-white"
            >
              <option value="HARD_REJECT_429">HARD_REJECT_429</option>
              <option value="DOWNGRADE_TIER">DOWNGRADE_TIER (25% units)</option>
              <option value="SOFT_ALERT_ONLY">SOFT_ALERT_ONLY</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Rate Limit / Min</label>
            <input
              type="number"
              min="1"
              value={form.rateLimitPerMinute}
              onChange={(e) => setForm({ ...form, rateLimitPerMinute: e.target.value })}
              className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-xs text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Monthly Unit Cap</label>
            <input
              type="number"
              min="1"
              value={form.monthlyUnitCap}
              onChange={(e) => setForm({ ...form, monthlyUnitCap: e.target.value })}
              className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-xs text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Cost / Unit (USD)</label>
            <input
              type="number"
              step="0.0001"
              min="0"
              value={form.costPerUnitUsd}
              onChange={(e) => setForm({ ...form, costPerUnitUsd: e.target.value })}
              className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-xs text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Fallback Tier</label>
            <input
              value={form.fallbackTier}
              onChange={(e) => setForm({ ...form, fallbackTier: e.target.value })}
              className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-xs text-white"
            />
          </div>
          <div className="sm:col-span-2 lg:col-span-4 flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="px-3 py-2 rounded-lg text-xs text-slate-400 hover:text-white cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs cursor-pointer"
            >
              Generate Key
            </button>
          </div>
        </form>
      )}

      {/* Keys List */}
      <div className="space-y-3">
        {loading && keys.length === 0 ? (
          <div className="text-xs text-slate-400 py-8 text-center">Loading API keys...</div>
        ) : (
          keys.map((k) => {
            const pct = Math.min(100, Math.round((k.usedUnitsCurrentPeriod / Math.max(1, k.monthlyUnitCap)) * 100));
            const isEditing = editingId === k._id;

            return (
              <div
                key={k._id}
                className="rounded-xl bg-slate-900/80 border border-slate-800 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="h-9 w-9 rounded-lg bg-slate-800 flex items-center justify-center text-cyan-400 shrink-0">
                      <KeyRound className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-sm text-white">{k.name}</span>
                        <span className="px-2 py-0.5 rounded text-[11px] font-mono bg-slate-800 text-slate-300">
                          {k.keyPrefix}•••
                        </span>
                        <span className="px-2 py-0.5 rounded text-[11px] bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                          {k.environment}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] border ${
                            k.status === 'active'
                              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                              : 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                          }`}
                        >
                          {k.status}
                        </span>
                      </div>
                      <div className="text-xs text-slate-400 mt-1">
                        Team: <span className="text-slate-200">{k.team}</span> · Rate:{' '}
                        <span className="text-slate-200">{k.rateLimitPerMinute}/min</span> · Policy:{' '}
                        <span className="text-amber-300">{k.degradationPolicy?.mode}</span> · Cost:{' '}
                        <span className="text-slate-200">
                          {formatUsd(k.usedUnitsCurrentPeriod * k.costPerUnitUsd)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => resetUsage(k._id)}
                      title="Reset current period usage to 0"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Reset Period
                    </button>
                    {!isEditing ? (
                      <button
                        onClick={() => startEdit(k)}
                        className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-white font-medium cursor-pointer"
                      >
                        Edit Guardrails
                      </button>
                    ) : (
                      <button
                        onClick={() => saveEdit(k._id)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-500 text-slate-950 text-xs font-semibold cursor-pointer"
                      >
                        <Save className="h-3 w-3" />
                        Save
                      </button>
                    )}
                  </div>
                </div>

                {/* Utilization Bar */}
                <div>
                  <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                    <span>
                      {formatNumber(k.usedUnitsCurrentPeriod)} / {formatNumber(k.monthlyUnitCap)} units
                    </span>
                    <span className={pct >= 80 ? 'text-amber-300 font-semibold' : 'text-slate-300'}>
                      {pct}%
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${
                        pct >= 95 ? 'bg-rose-500' : pct >= 80 ? 'bg-amber-400' : 'bg-emerald-500'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>

                {/* Inline Edit Panel */}
                {isEditing && (
                  <div className="pt-3 border-t border-slate-800 grid grid-cols-1 sm:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Rate Limit / Min</label>
                      <input
                        type="number"
                        min="1"
                        value={editDraft.rateLimitPerMinute}
                        onChange={(e) =>
                          setEditDraft({ ...editDraft, rateLimitPerMinute: e.target.value })
                        }
                        className="w-full rounded bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Monthly Unit Cap</label>
                      <input
                        type="number"
                        min="1"
                        value={editDraft.monthlyUnitCap}
                        onChange={(e) =>
                          setEditDraft({ ...editDraft, monthlyUnitCap: e.target.value })
                        }
                        className="w-full rounded bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Degradation Mode</label>
                      <select
                        value={editDraft.mode}
                        onChange={(e) => setEditDraft({ ...editDraft, mode: e.target.value })}
                        className="w-full rounded bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                      >
                        <option value="HARD_REJECT_429">HARD_REJECT_429</option>
                        <option value="DOWNGRADE_TIER">DOWNGRADE_TIER</option>
                        <option value="SOFT_ALERT_ONLY">SOFT_ALERT_ONLY</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Status</label>
                      <select
                        value={editDraft.status}
                        onChange={(e) => setEditDraft({ ...editDraft, status: e.target.value })}
                        className="w-full rounded bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                      >
                        <option value="active">active</option>
                        <option value="suspended">suspended</option>
                        <option value="revoked">revoked</option>
                      </select>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

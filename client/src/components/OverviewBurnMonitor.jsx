import React, { useEffect, useState, useCallback } from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import {
  DollarSign,
  TrendingUp,
  AlertTriangle,
  Gauge,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { formatNumber, formatUsd } from '../utils/format.js';

export default function OverviewBurnMonitor({ onNavigate }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest('/api/telemetry/overview');
      setData(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  if (loading && !data) {
    return <div className="text-sm text-slate-400 py-12 text-center">Loading FinOps burn telemetry...</div>;
  }

  if (error && !data) {
    return (
      <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-4 text-sm text-rose-300">
        {error}
      </div>
    );
  }

  const s = data?.summary || {};
  const budgetPct = s.totalMonthlyBudgetUsd
    ? ((s.currentSpendUsd / s.totalMonthlyBudgetUsd) * 100).toFixed(1)
    : '0.0';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-white">Overview Burn Monitor</h2>
          <p className="text-xs text-slate-400">
            Real-time monthly unit spend, cycle projection, 80%+ cap warnings, and gateway latency
          </p>
        </div>
        <button
          onClick={loadOverview}
          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 hover:border-slate-600 text-xs font-medium text-slate-200 transition cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-5">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
            <span>Current Cycle Spend</span>
            <DollarSign className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-bold text-white">{formatUsd(s.currentSpendUsd)}</div>
          <div className="mt-1.5 text-xs text-slate-400">
            {budgetPct}% of {formatUsd(s.totalMonthlyBudgetUsd)} ceiling ({formatNumber(s.totalUsedUnits)} units)
          </div>
        </div>

        <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-5">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
            <span>Projected Cycle Spend</span>
            <TrendingUp className="h-4 w-4 text-cyan-400" />
          </div>
          <div className="text-2xl font-bold text-white">{formatUsd(s.projectedCycleSpendUsd)}</div>
          <div className="mt-1.5 text-xs text-slate-400">
            Burn pace: <span className="text-cyan-300 font-medium">{formatUsd(s.burnPaceUsdPerDay)}/day</span>
          </div>
        </div>

        <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-5">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
            <span>Cap Warnings (80%+)</span>
            <AlertTriangle className="h-4 w-4 text-amber-400" />
          </div>
          <div className="text-2xl font-bold text-white">{data?.warningKeys?.length || 0} Keys</div>
          <div className="mt-1.5 text-xs text-slate-400">
            {s.activeKeysCount} active / {s.totalKeysCount} total keys · {s.openAnomaliesCount} open anomalies
          </div>
        </div>

        <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-5">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
            <span>Median Gateway Check</span>
            <Gauge className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-bold text-white">{s.medianLatencyMs ?? 0} ms</div>
          <div className="mt-1.5 text-xs text-slate-400">
            SLA target &lt; 25 ms · {formatNumber(s.totalEvents24h)} requests (24h)
          </div>
        </div>
      </div>

      {/* 80%+ Warning Banner */}
      {data?.warningKeys?.length > 0 && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-4">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2 text-amber-300 font-semibold text-sm">
              <ShieldAlert className="h-4 w-4" />
              Keys Approaching or Exceeding Monthly Cap (80%+ Alert Threshold)
            </div>
            <button
              onClick={() => onNavigate('keys')}
              className="text-xs text-amber-200 underline hover:text-white cursor-pointer"
            >
              Adjust Guardrails
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {data.warningKeys.map((wk) => (
              <div
                key={wk._id}
                className="rounded-lg bg-slate-950/80 border border-amber-500/20 px-3.5 py-2.5 flex items-center justify-between gap-3"
              >
                <div>
                  <div className="text-sm font-medium text-white">
                    {wk.name}{' '}
                    <span className="text-xs text-slate-400">({wk.team} · {wk.environment})</span>
                  </div>
                  <div className="text-xs text-slate-400">
                    {formatNumber(wk.usedUnitsCurrentPeriod)} / {formatNumber(wk.monthlyUnitCap)} units · Policy:{' '}
                    <span className="text-slate-200">{wk.degradationMode}</span>
                  </div>
                </div>
                <span className="px-2 py-1 rounded-md text-xs font-bold bg-amber-500/20 text-amber-300">
                  {wk.utilizationPct}%
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-5">
          <h3 className="text-sm font-semibold text-white mb-1">Hourly Unit Burn Velocity (24h)</h3>
          <p className="text-xs text-slate-400 mb-4">Allowed vs. downgraded unit consumption per hour</p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data?.hourlySeries || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis dataKey="label" stroke="#94a3b8" fontSize={11} />
                <YAxis stroke="#94a3b8" fontSize={11} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    borderRadius: '0.5rem',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Area
                  type="monotone"
                  dataKey="allowedUnits"
                  name="Allowed Units"
                  stroke="#10b981"
                  fill="#10b981"
                  fillOpacity={0.2}
                />
                <Area
                  type="monotone"
                  dataKey="downgradedUnits"
                  name="Downgraded Units"
                  stroke="#f59e0b"
                  fill="#f59e0b"
                  fillOpacity={0.25}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-5">
          <h3 className="text-sm font-semibold text-white mb-1">Team Spend & Utilization</h3>
          <p className="text-xs text-slate-400 mb-4">Current USD burn and % of monthly unit cap by team</p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data?.teamBreakdown || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis dataKey="team" stroke="#94a3b8" fontSize={11} />
                <YAxis stroke="#94a3b8" fontSize={11} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    borderRadius: '0.5rem',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="spendUsd" name="Spend ($)" fill="#06b6d4" radius={[4, 4, 0, 0]} />
                <Bar dataKey="utilizationPct" name="Cap Used (%)" fill="#10b981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Outcome Breakdown Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: 'ALLOWED (24h)', value: s.outcomes?.ALLOWED ?? 0, color: 'text-emerald-400' },
          { label: 'DOWNGRADED (24h)', value: s.outcomes?.DOWNGRADED ?? 0, color: 'text-amber-400' },
          { label: 'RATE_LIMITED (24h)', value: s.outcomes?.RATE_LIMITED ?? 0, color: 'text-rose-400' },
          { label: 'QUOTA_EXCEEDED (24h)', value: s.outcomes?.QUOTA_EXCEEDED ?? 0, color: 'text-red-400' },
        ].map((item) => (
          <div key={item.label} className="rounded-lg bg-slate-900/60 border border-slate-800 px-4 py-3">
            <div className="text-[11px] font-medium text-slate-400">{item.label}</div>
            <div className={`text-lg font-bold mt-0.5 ${item.color}`}>{formatNumber(item.value)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

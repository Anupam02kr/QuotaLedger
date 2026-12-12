import React, { useEffect, useState, useCallback } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { formatTimestamp, OUTCOME_STYLES } from '../utils/format.js';

export default function TelemetryExplorer() {
  const [events, setEvents] = useState([]);
  const [pagination, setPagination] = useState({ total: 0, page: 1, totalPages: 1 });
  const [outcome, setOutcome] = useState('');
  const [endpoint, setEndpoint] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  const loadEvents = useCallback(
    async (page = 1) => {
      setLoading(true);
      try {
        const params = new URLSearchParams({ page: String(page), limit: '30' });
        if (outcome) params.set('outcome', outcome);
        if (endpoint) params.set('endpoint', endpoint);
        if (search.trim()) params.set('search', search.trim());

        const res = await apiRequest(`/api/telemetry/events?${params.toString()}`);
        setEvents(res.events || []);
        setPagination(res.pagination || { total: 0, page: 1, totalPages: 1 });
      } finally {
        setLoading(false);
      }
    },
    [outcome, endpoint, search]
  );

  useEffect(() => {
    loadEvents(1);
  }, [loadEvents]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-white">Telemetry Explorer</h2>
          <p className="text-xs text-slate-400">
            Append-only metered UsageEvent stream with outcomes, tier routing, idempotency keys & latency
          </p>
        </div>
        <button
          onClick={() => loadEvents(pagination.page)}
          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-200 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Filters */}
      <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="relative">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by team, endpoint, or idempotency key..."
            className="w-full rounded-lg bg-slate-950 border border-slate-800 pl-8 pr-3 py-2 text-xs text-white"
          />
        </div>
        <select
          value={outcome}
          onChange={(e) => setOutcome(e.target.value)}
          className="rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-xs text-white"
        >
          <option value="">All Outcomes</option>
          <option value="ALLOWED">ALLOWED</option>
          <option value="DOWNGRADED">DOWNGRADED</option>
          <option value="RATE_LIMITED">RATE_LIMITED</option>
          <option value="QUOTA_EXCEEDED">QUOTA_EXCEEDED</option>
        </select>
        <select
          value={endpoint}
          onChange={(e) => setEndpoint(e.target.value)}
          className="rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-xs text-white"
        >
          <option value="">All Gateway Endpoints</option>
          <option value="/gateway/v1/enrich">/gateway/v1/enrich</option>
          <option value="/gateway/v1/search">/gateway/v1/search</option>
        </select>
      </div>

      {/* Table */}
      <div className="rounded-xl bg-slate-900/80 border border-slate-800 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-950/70 text-slate-400 border-b border-slate-800">
            <tr>
              <th className="px-4 py-3 font-medium">Timestamp</th>
              <th className="px-4 py-3 font-medium">Key / Team</th>
              <th className="px-4 py-3 font-medium">Endpoint</th>
              <th className="px-4 py-3 font-medium">Outcome</th>
              <th className="px-4 py-3 font-medium">Req / Billed</th>
              <th className="px-4 py-3 font-medium">Tier</th>
              <th className="px-4 py-3 font-medium">Latency</th>
              <th className="px-4 py-3 font-medium">Idempotency Key</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {events.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                  No telemetry events match the selected filters.
                </td>
              </tr>
            ) : (
              events.map((ev) => (
                <tr key={ev._id} className="hover:bg-slate-800/30">
                  <td className="px-4 py-3 text-slate-300 whitespace-nowrap">
                    {formatTimestamp(ev.createdAt)}
                  </td>
                  <td className="px-4 py-3">
                    <div className="text-white font-medium">
                      {ev.apiKeyId?.name || ev.team}
                    </div>
                    <div className="text-[11px] text-slate-400 font-mono">
                      {ev.apiKeyId?.keyPrefix || ev.team}
                    </div>
                  </td>
                  <td className="px-4 py-3 font-mono text-cyan-300">
                    {ev.method} {ev.endpoint}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`px-2 py-0.5 rounded border text-[11px] font-medium ${
                        OUTCOME_STYLES[ev.outcome] || 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {ev.outcome} ({ev.statusCode})
                    </span>
                  </td>
                  <td className="px-4 py-3 text-slate-200">
                    {ev.requestedUnits} / <span className="font-semibold text-white">{ev.billedUnits}</span>
                  </td>
                  <td className="px-4 py-3 text-slate-300">{ev.tierServed}</td>
                  <td className="px-4 py-3 text-slate-300">{ev.latencyMs} ms</td>
                  <td className="px-4 py-3 font-mono text-[11px] text-slate-400 max-w-[170px] truncate">
                    {ev.idempotencyKey || '—'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      <div className="flex items-center justify-between text-xs text-slate-400">
        <span>
          Total events: {pagination.total} · Page {pagination.page} of {pagination.totalPages}
        </span>
        <div className="flex gap-2">
          <button
            disabled={pagination.page <= 1}
            onClick={() => loadEvents(pagination.page - 1)}
            className="px-3 py-1.5 rounded bg-slate-900 border border-slate-800 disabled:opacity-40 cursor-pointer"
          >
            Previous
          </button>
          <button
            disabled={pagination.page >= pagination.totalPages}
            onClick={() => loadEvents(pagination.page + 1)}
            className="px-3 py-1.5 rounded bg-slate-900 border border-slate-800 disabled:opacity-40 cursor-pointer"
          >
            Next
          </button>
        </div>
      </div>
    </div>
  );
}

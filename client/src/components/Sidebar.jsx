import React from 'react';
import {
  Activity,
  KeyRound,
  ScrollText,
  Sparkles,
  Zap,
  ShieldCheck,
  LogOut,
} from 'lucide-react';

const NAV_ITEMS = [
  { id: 'overview', label: 'Overview Burn Monitor', icon: Activity },
  { id: 'keys', label: 'API Keys & Guardrails', icon: KeyRound },
  { id: 'telemetry', label: 'Telemetry Explorer', icon: ScrollText },
  { id: 'anomalies', label: 'AI Anomaly Feed', icon: Sparkles },
  { id: 'simulator', label: 'Traffic Simulator', icon: Zap },
];

export default function Sidebar({ activeTab, onSelectTab, openAnomaliesCount, user, onLogout }) {
  return (
    <aside className="w-full lg:w-64 shrink-0 bg-slate-900/70 border-b lg:border-b-0 lg:border-r border-slate-800 flex flex-col justify-between">
      <div>
        <div className="px-5 py-5 border-b border-slate-800 flex items-center gap-3">
          <div className="h-9 w-9 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <div className="font-bold text-white tracking-tight leading-tight">QuotaLedger</div>
            <div className="text-[11px] text-slate-400">FinOps & Guardrail Plane</div>
          </div>
        </div>

        <nav className="p-3 flex lg:flex-col gap-1 overflow-x-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => onSelectTab(item.id)}
                className={`flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium whitespace-nowrap transition cursor-pointer ${
                  active
                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60 border border-transparent'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4 shrink-0" />
                  {item.label}
                </span>
                {item.id === 'anomalies' && openAnomaliesCount > 0 && (
                  <span className="px-1.5 py-0.5 text-[11px] font-semibold rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30">
                    {openAnomaliesCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="hidden lg:block p-4 border-t border-slate-800">
        <div className="text-xs font-medium text-slate-200 truncate">{user?.name || 'Tech Lead'}</div>
        <div className="text-[11px] text-slate-400 truncate mb-3">{user?.email}</div>
        <button
          onClick={onLogout}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-slate-300 bg-slate-800/70 hover:bg-slate-800 border border-slate-700/70 transition cursor-pointer"
        >
          <LogOut className="h-3.5 w-3.5" />
          Sign Out
        </button>
      </div>
    </aside>
  );
}

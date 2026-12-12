import React, { useEffect, useState, useCallback } from 'react';
import { apiRequest, clearAuthSession, getStoredUser, getToken } from './api/client.js';
import LoginScreen from './components/LoginScreen.jsx';
import Sidebar from './components/Sidebar.jsx';
import OverviewBurnMonitor from './components/OverviewBurnMonitor.jsx';
import ApiKeysGuardrails from './components/ApiKeysGuardrails.jsx';
import TelemetryExplorer from './components/TelemetryExplorer.jsx';
import AiAnomalyFeed from './components/AiAnomalyFeed.jsx';
import TrafficSimulator from './components/TrafficSimulator.jsx';

export default function App() {
  const [user, setUser] = useState(() => (getToken() ? getStoredUser() : null));
  const [activeTab, setActiveTab] = useState('overview');
  const [openAnomaliesCount, setOpenAnomaliesCount] = useState(0);

  const refreshAnomalyBadge = useCallback(async () => {
    if (!getToken()) return;
    try {
      const res = await apiRequest('/api/anomalies?acknowledged=false');
      setOpenAnomaliesCount((res.anomalies || []).length);
    } catch {
      // ignore background badge refresh error
    }
  }, []);

  useEffect(() => {
    const handleUnauth = () => setUser(null);
    window.addEventListener('quotaledger:unauthorized', handleUnauth);
    return () => window.removeEventListener('quotaledger:unauthorized', handleUnauth);
  }, []);

  useEffect(() => {
    if (user) {
      refreshAnomalyBadge();
    }
  }, [user, refreshAnomalyBadge]);

  const handleLogout = () => {
    clearAuthSession();
    setUser(null);
  };

  if (!user) {
    return <LoginScreen onLogin={(u) => setUser(u)} />;
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col lg:flex-row">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        openAnomaliesCount={openAnomaliesCount}
        user={user}
        onLogout={handleLogout}
      />
      <main className="flex-1 p-5 sm:p-8 max-w-7xl w-full mx-auto">
        {activeTab === 'overview' && <OverviewBurnMonitor onNavigate={setActiveTab} />}
        {activeTab === 'keys' && <ApiKeysGuardrails />}
        {activeTab === 'telemetry' && <TelemetryExplorer />}
        {activeTab === 'anomalies' && <AiAnomalyFeed onAnomalyUpdated={refreshAnomalyBadge} />}
        {activeTab === 'simulator' && (
          <TrafficSimulator onSimulationComplete={refreshAnomalyBadge} />
        )}
      </main>
    </div>
  );
}

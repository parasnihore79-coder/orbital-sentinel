import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw, AlertTriangle } from "lucide-react";
import { api } from "./api";
import Sidebar from "./components/Sidebar";
import OverviewDashboard from "./pages/OverviewDashboard";
import ObjectTracking3D from "./pages/ObjectTracking3D";
import ConjunctionScreening from "./pages/ConjunctionScreening";
import GroundStation from "./pages/GroundStation";
import ObservationAnalytics from "./pages/ObservationAnalytics";
import DataSources from "./pages/DataSources";
import SettingsAbout from "./pages/SettingsAbout";

export const GROUND_STATIONS = [
  { id: "OS-GS-01", name: "Indore Station (IN)", latitude: 22.7196, longitude: 75.8577 },
  { id: "OS-GS-02", name: "Bengaluru Station (IN)", latitude: 12.9716, longitude: 77.5946 },
  { id: "OS-GS-03", name: "Svalbard Station (NO)", latitude: 78.2297, longitude: 15.4078 },
  { id: "OS-GS-04", name: "Goldstone Station (US)", latitude: 35.4267, longitude: -116.89 },
];

const TITLES = {
  overview: "Mission Control Overview",
  tracking: "3D Orbital Tracking",
  conjunction: "Approach & Collision Alert Simulator",
  ground: "Ground Station Link Simulator",
  analytics: "Observation Error Analytics",
  sources: "Data Sources & Feed Status",
  settings: "Settings & System Info",
};

export default function App() {
  const [activeTab, setActiveTab] = useState("overview");
  const [mode, setMode] = useState("demo");
  const [catalog, setCatalog] = useState(null);
  const [screening, setScreening] = useState(null);
  const [analytics, setAnalytics] = useState(null);
  const [lastTxStatus, setLastTxStatus] = useState("IDLE");
  const [groundStation, setGroundStation] = useState(GROUND_STATIONS[0]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadAll = useCallback(
    async (targetMode = mode, forceRefresh = false) => {
      setLoading(true);
      setError("");
      try {
        const [catData, scrData, anaData] = await Promise.all([
          api.getObjects(targetMode, forceRefresh),
          api.screenConjunctions({
            mode: targetMode,
            horizon_hours: 6,
            steps: 72,
            scenario: "high_risk_demo",
            warning_threshold_km: 50,
            critical_threshold_km: 15,
          }),
          api.getAnalytics(),
        ]);
        setCatalog(catData);
        setScreening(scrData);
        setAnalytics(anaData);
        setLastTxStatus(anaData?.latest_transmission?.status || "IDLE");
      } catch (err) {
        setError(err.message || "Backend connection failed. Make sure FastAPI is running on port 8000.");
      } finally {
        setLoading(false);
      }
    },
    [mode]
  );

  useEffect(() => {
    loadAll(mode, false);
  }, [mode, loadAll]);

  const handleModeChange = async (newMode) => {
    setMode(newMode);
    try {
      await api.setMode(newMode);
    } catch {
      // loadAll will display connection error if backend is down
    }
  };

  const handleTxRecorded = async (tx) => {
    setLastTxStatus(tx?.status || "CONNECTED");
    try {
      const ana = await api.getAnalytics();
      setAnalytics(ana);
    } catch {
      // non-fatal
    }
  };

  const handleHistoryCleared = async () => {
    setLastTxStatus("IDLE");
    await loadAll(mode, false);
  };

  const alertLevel = screening?.summary?.active_alert_level || "SAFE";

  return (
    <div className="app-shell">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        mode={mode}
        effectiveMode={catalog?.effective_mode || mode}
        alertLevel={alertLevel}
      />

      <main className="main-area">
        <header className="topbar">
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <h1 className="topbar-title">{TITLES[activeTab]}</h1>
            {alertLevel !== "SAFE" && (
              <button
                type="button"
                className={`badge ${alertLevel === "CRITICAL" ? "badge-red alert-pulse" : "badge-amber"}`}
                style={{ cursor: "pointer" }}
                onClick={() => setActiveTab("conjunction")}
              >
                <AlertTriangle size={12} />
                {alertLevel === "CRITICAL" ? "CRITICAL APPROACH ALERT" : "CLOSE APPROACH WARNING"}
              </button>
            )}
          </div>

          <div className="topbar-controls">
            <select
              value={mode}
              onChange={(e) => handleModeChange(e.target.value)}
              className="btn"
              aria-label="Catalog mode"
            >
              <option value="demo">Demo Mode (Offline Synthetic)</option>
              <option value="live">Live Mode (CelesTrak TLE)</option>
            </select>

            <button
              type="button"
              className="btn btn-primary"
              onClick={() => loadAll(mode, true)}
              disabled={loading}
            >
              <RefreshCw size={14} className={loading ? "spin" : ""} />
              {loading ? "Syncing..." : "Refresh"}
            </button>
          </div>
        </header>

        <div className="page-content">
          {error && <div className="banner banner-error">{error}</div>}
          {catalog?.warning && <div className="banner banner-warn">{catalog.warning}</div>}

          {activeTab === "overview" && (
            <OverviewDashboard
              catalog={catalog}
              screening={screening}
              analytics={analytics}
              lastTxStatus={lastTxStatus}
              loading={loading}
              onNavigate={setActiveTab}
            />
          )}

          {activeTab === "tracking" && (
            <ObjectTracking3D
              catalog={catalog}
              screening={screening}
              groundStation={groundStation}
              mode={mode}
              loading={loading}
              onOpenSimulator={() => setActiveTab("conjunction")}
            />
          )}

          {activeTab === "conjunction" && (
            <ConjunctionScreening
              mode={mode}
              screening={screening}
              onScreeningUpdate={setScreening}
            />
          )}

          {activeTab === "ground" && (
            <GroundStation
              catalog={catalog}
              mode={mode}
              stations={GROUND_STATIONS}
              groundStation={groundStation}
              onStationChange={setGroundStation}
              onTxRecorded={handleTxRecorded}
              lastTxStatus={lastTxStatus}
            />
          )}

          {activeTab === "analytics" && (
            <ObservationAnalytics
              catalog={catalog}
              mode={mode}
              analytics={analytics}
              onAnalyticsUpdate={setAnalytics}
            />
          )}

          {activeTab === "sources" && (
            <DataSources mode={mode} catalog={catalog} />
          )}

          {activeTab === "settings" && (
            <SettingsAbout
              mode={mode}
              onModeChange={handleModeChange}
              onHistoryCleared={handleHistoryCleared}
            />
          )}
        </div>
      </main>
    </div>
  );
}
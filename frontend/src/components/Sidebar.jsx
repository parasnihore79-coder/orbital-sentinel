import React from "react";
import {
  LayoutDashboard,
  Globe,
  AlertTriangle,
  Radio,
  Activity,
  Database,
  Settings,
  Orbit,
} from "lucide-react";

const NAV_ITEMS = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "tracking", label: "3D Object Tracking", icon: Globe },
  { id: "conjunction", label: "Collision Simulator", icon: AlertTriangle },
  { id: "ground", label: "Ground Station", icon: Radio },
  { id: "analytics", label: "Observation Analytics", icon: Activity },
  { id: "sources", label: "Data Sources", icon: Database },
  { id: "settings", label: "Settings / About", icon: Settings },
];

export default function Sidebar({
  activeTab,
  onSelectTab,
  mode,
  effectiveMode,
  alertLevel,
}) {
  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-icon">
          <Orbit size={20} />
        </div>
        <div>
          <div className="brand-title">Orbital Sentinel</div>
          <div className="brand-sub">Space Safety PoC</div>
        </div>
      </div>

      <nav className="nav-list">
        {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            className={`nav-item ${activeTab === id ? "active" : ""}`}
            onClick={() => onSelectTab(id)}
          >
            <Icon size={17} />
            <span style={{ flex: 1 }}>{label}</span>
            {id === "conjunction" && alertLevel && alertLevel !== "SAFE" && (
              <span
                className={`badge ${alertLevel === "CRITICAL" ? "badge-red alert-pulse" : "badge-amber"}`}
                style={{ padding: "2px 7px", fontSize: 10 }}
              >
                {alertLevel === "CRITICAL" ? "!" : "W"}
              </span>
            )}
          </button>
        ))}
      </nav>

      <div className="sidebar-footer">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span>Data Mode</span>
          <span className={`badge ${effectiveMode === "live" ? "badge-blue" : "badge-green"}`}>
            {effectiveMode === "live" ? "Live Feed" : mode === "live" ? "Fallback" : "Demo"}
          </span>
        </div>
      </div>
    </aside>
  );
}
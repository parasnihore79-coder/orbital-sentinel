import React from "react";
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Tooltip,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
} from "recharts";

export default function OverviewDashboard({
  catalog,
  screening,
  analytics,
  lastTxStatus,
  loading,
  onNavigate,
}) {
  const objects = catalog?.objects || [];
  const satellites = objects.filter((o) => o.type === "satellite").length;
  const debris = objects.filter((o) => o.type === "debris").length;
  const highRisk = screening?.summary?.high_risk || 0;
  const medRisk = screening?.summary?.medium_risk || 0;
  const lowRisk = screening?.summary?.low_risk || 0;

  const pieData = [
    { name: "Satellites", value: satellites, color: "#38bdf8" },
    { name: "Debris (Sim)", value: debris, color: "#fb7185" },
  ].filter((d) => d.value > 0);

  const barData = [
    { name: "High / Critical", count: highRisk, fill: "#fb7185" },
    { name: "Medium / Warn", count: medRisk, fill: "#f59e0b" },
    { name: "Low / Safe", count: lowRisk, fill: "#10b981" },
  ];

  const recentObs = (analytics?.observations || []).slice(-6).reverse();

  return (
    <>
      <div className="grid-4">
        <div className="card">
          <div className="kpi-label">Total Tracked Objects</div>
          <div className="kpi-value">{loading ? "…" : objects.length}</div>
          <div className="kpi-sub">{catalog?.effective_mode === "live" ? "CelesTrak Live" : "Synthetic Demo"}</div>
        </div>
        <div className="card">
          <div className="kpi-label">Active Satellites</div>
          <div className="kpi-value">{loading ? "…" : satellites}</div>
          <div className="kpi-sub">SGP4 propagated</div>
        </div>
        <div className="card">
          <div className="kpi-label">Close-Approach Alerts</div>
          <div className="kpi-value" style={{ color: highRisk > 0 ? "#fb7185" : medRisk > 0 ? "#f59e0b" : "#10b981" }}>
            {highRisk + medRisk}
          </div>
          <div className="kpi-sub">{highRisk} critical, {medRisk} warning</div>
        </div>
        <div className="card">
          <div className="kpi-label">Ground Link Status</div>
          <div className="kpi-value" style={{ fontSize: 21 }}>
            {lastTxStatus}
          </div>
          <div className="kpi-sub">Synced from SQLite log</div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <span className="card-title">Catalog Composition</span>
            <button type="button" className="btn" onClick={() => onNavigate("tracking")}>
              Open 3D Globe
            </button>
          </div>
          <div style={{ width: "100%", height: 240 }}>
            <ResponsiveContainer>
              <PieChart>
                <Pie data={pieData} dataKey="value" nameKey="name" innerRadius={58} outerRadius={90} paddingAngle={3}>
                  {pieData.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip contentStyle={{ background: "#091124", border: "1px solid #243968", borderRadius: 8 }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <span className="card-title">Conjunction Alert Breakdown</span>
            <button type="button" className="btn btn-primary" onClick={() => onNavigate("conjunction")}>
              Open Approach Simulator
            </button>
          </div>
          <div style={{ width: "100%", height: 240 }}>
            <ResponsiveContainer>
              <BarChart data={barData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e2f56" />
                <XAxis dataKey="name" stroke="#94a3b8" />
                <YAxis stroke="#94a3b8" allowDecimals={false} />
                <Tooltip contentStyle={{ background: "#091124", border: "1px solid #243968", borderRadius: 8 }} />
                <Bar dataKey="count" radius={[6, 6, 0, 0]}>
                  {barData.map((entry) => (
                    <Cell key={entry.name} fill={entry.fill} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <span className="card-title">Recent Noisy vs. Filtered Observations</span>
          <button type="button" className="btn" onClick={() => onNavigate("analytics")}>
            View Analytics
          </button>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Time (UTC)</th>
                <th>Object</th>
                <th>Raw Error (km)</th>
                <th>Filtered Error (km)</th>
                <th>Delay (ms)</th>
              </tr>
            </thead>
            <tbody>
              {recentObs.map((r) => (
                <tr key={r.id}>
                  <td className="mono">{r.timestamp.slice(11, 19)}</td>
                  <td>{r.object_name}</td>
                  <td className="mono">{r.raw_error_km}</td>
                  <td className="mono">{r.filtered_error_km}</td>
                  <td className="mono">{r.comm_delay_ms}</td>
                </tr>
              ))}
              {recentObs.length === 0 && (
                <tr>
                  <td colSpan="5" className="muted">
                    No observations saved yet. Run a simulation in Observation Analytics.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
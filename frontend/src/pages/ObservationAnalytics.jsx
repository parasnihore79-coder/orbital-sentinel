import React, { useEffect, useState } from "react";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from "recharts";
import { api } from "../api";

export default function ObservationAnalytics({ catalog, mode, analytics, onAnalyticsUpdate }) {
  const objects = catalog?.objects || [];
  const [objectId, setObjectId] = useState("");
  const [numPoints, setNumPoints] = useState(16);
  const [noiseKm, setNoiseKm] = useState(2.5);
  const [sizeUnc, setSizeUnc] = useState(25);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (objects.length > 0 && !objects.some((o) => o.id === objectId)) {
      setObjectId(objects[0].id);
    }
  }, [objects, objectId]);

  const runNoise = async () => {
    if (!objectId) return;
    setBusy(true);
    setErr("");
    try {
      await api.simulateNoise({
        object_id: objectId,
        mode,
        num_points: Number(numPoints) || 16,
        position_noise_km: Number(noiseKm) || 2.5,
        size_uncertainty_pct: Number(sizeUnc) || 25,
      });
      const updated = await api.getAnalytics();
      onAnalyticsUpdate(updated);
    } catch (e) {
      setErr(e.message || "Noise simulation failed.");
    } finally {
      setBusy(false);
    }
  };

  const sum = analytics?.summary || {};
  const series = (analytics?.observations || []).slice(-40);

  return (
    <>
      <div className="card accent-cyan">
        <div className="card-title" style={{ marginBottom: 12 }}>
          Noisy Sensor Observation Generator (Simulated)
        </div>
        <div className="form-grid">
          <div className="field">
            <label>Target Object</label>
            <select value={objectId} onChange={(e) => setObjectId(e.target.value)}>
              {objects.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name} ({o.id})
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Samples</label>
            <input type="number" min="4" max="60" value={numPoints} onChange={(e) => setNumPoints(e.target.value)} />
          </div>
          <div className="field">
            <label>Pos. Noise Std (km)</label>
            <input type="number" min="0.1" max="25" step="0.1" value={noiseKm} onChange={(e) => setNoiseKm(e.target.value)} />
          </div>
          <div className="field">
            <label>Size Uncertainty (%)</label>
            <input type="number" min="0" max="80" value={sizeUnc} onChange={(e) => setSizeUnc(e.target.value)} />
          </div>
          <button type="button" className="btn btn-primary" disabled={busy || !objectId} onClick={runNoise} style={{ height: 38 }}>
            {busy ? "Generating..." : "Run Noise Simulation"}
          </button>
        </div>
      </div>

      {err && <div className="banner banner-error">{err}</div>}

      <div className="grid-4">
        <div className="card">
          <div className="kpi-label">Raw RMSE</div>
          <div className="kpi-value">{sum.raw_rmse_km ?? 0} km</div>
        </div>
        <div className="card">
          <div className="kpi-label">Filtered RMSE</div>
          <div className="kpi-value" style={{ color: "#10b981" }}>{sum.filtered_rmse_km ?? 0} km</div>
        </div>
        <div className="card">
          <div className="kpi-label">Raw / Filtered MAE</div>
          <div className="kpi-value" style={{ fontSize: 20 }}>
            {sum.raw_mae_km ?? 0} / {sum.filtered_mae_km ?? 0} km
          </div>
        </div>
        <div className="card">
          <div className="kpi-label">Avg Comm Delay</div>
          <div className="kpi-value">{sum.avg_delay_ms ?? 0} ms</div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-title" style={{ marginBottom: 10 }}>Raw vs. Filtered Tracking Error (km)</div>
          <div style={{ width: "100%", height: 250 }}>
            <ResponsiveContainer>
              <LineChart data={series}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e2f56" />
                <XAxis dataKey="id" stroke="#94a3b8" />
                <YAxis stroke="#94a3b8" />
                <Tooltip contentStyle={{ background: "#091124", border: "1px solid #243968", borderRadius: 8 }} />
                <Line type="monotone" dataKey="raw_error_km" name="Raw Error (km)" stroke="#fb7185" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="filtered_error_km" name="Filtered Error (km)" stroke="#10b981" strokeWidth={2.5} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card">
          <div className="card-title" style={{ marginBottom: 10 }}>Communication Delay & Size Uncertainty</div>
          <div style={{ width: "100%", height: 250 }}>
            <ResponsiveContainer>
              <AreaChart data={series}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e2f56" />
                <XAxis dataKey="id" stroke="#94a3b8" />
                <YAxis stroke="#94a3b8" />
                <Tooltip contentStyle={{ background: "#091124", border: "1px solid #243968", borderRadius: 8 }} />
                <Area type="monotone" dataKey="comm_delay_ms" name="Delay (ms)" stroke="#38bdf8" fill="rgba(56,189,248,0.18)" />
                <Area type="monotone" dataKey="size_uncertainty_pct" name="Size Unc. (%)" stroke="#f59e0b" fill="rgba(245,158,11,0.14)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </>
  );
}
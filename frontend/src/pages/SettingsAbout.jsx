import React, { useState } from "react";
import { Info, Trash2 } from "lucide-react";
import { api } from "../api";

export default function SettingsAbout({ mode, onModeChange, onHistoryCleared }) {
  const [clearing, setClearing] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const handleClear = async () => {
    setClearing(true);
    setMessage("");
    setError("");
    try {
      await api.clearHistory();
      setMessage("Simulation history (observations and transmissions) cleared from SQLite.");
      if (onHistoryCleared) onHistoryCleared();
    } catch (err) {
      setError(err.message || "Failed to clear history.");
    } finally {
      setClearing(false);
    }
  };

  return (
    <>
      <div className="card">
        <div className="card-header">
          <span className="card-title">System Configuration</span>
        </div>

        <div className="form-grid" style={{ maxWidth: 460 }}>
          <div className="field">
            <label htmlFor="settings-mode">Default Catalog Mode</label>
            <select
              id="settings-mode"
              value={mode}
              onChange={(e) => onModeChange(e.target.value)}
            >
              <option value="demo">Demo Mode (Offline Synthetic)</option>
              <option value="live">Live Mode (CelesTrak TLE Feed)</option>
            </select>
          </div>
        </div>

        <div style={{ marginTop: 18, paddingTop: 16, borderTop: "1px solid var(--border-subtle)" }}>
          <div className="card-title" style={{ marginBottom: 6 }}>
            Database Maintenance
          </div>
          <p className="muted" style={{ marginBottom: 12 }}>
            Reset all logged noisy observations and ground-station packet histories stored in SQLite.
          </p>
          <button
            type="button"
            className="btn btn-danger"
            onClick={handleClear}
            disabled={clearing}
          >
            <Trash2 size={14} />
            <span>{clearing ? "Clearing..." : "Clear Simulation History"}</span>
          </button>
        </div>

        {message && (
          <div className="banner" style={{ marginTop: 14 }}>
            {message}
          </div>
        )}
        {error && (
          <div className="banner banner-error" style={{ marginTop: 14 }}>
            {error}
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-header">
          <span className="card-title">About Orbital Sentinel</span>
          <Info size={16} color="#38bdf8" />
        </div>
        <p className="muted" style={{ marginBottom: 12 }}>
          Orbital Sentinel is a proof-of-concept satellite observation, conjunction risk screening,
          and ground-station communication simulator. It pairs a Python FastAPI orbital engine
          powered by Skyfield and NumPy with an interactive React + CesiumJS/Resium 3D console.
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Layer</th>
                <th>Technology</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>3D Visualization</td>
                <td>CesiumJS &amp; Resium</td>
              </tr>
              <tr>
                <td>Frontend UI</td>
                <td>React 18, Vite, Recharts, Responsive CSS</td>
              </tr>
              <tr>
                <td>Backend API</td>
                <td>FastAPI, Uvicorn, Pydantic</td>
              </tr>
              <tr>
                <td>Orbital Math</td>
                <td>Skyfield (SGP4), NumPy</td>
              </tr>
              <tr>
                <td>Persistence</td>
                <td>SQLite</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
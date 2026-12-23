import React, { useEffect, useState } from "react";
import { AlertTriangle, Database } from "lucide-react";
import { api } from "../api";

export default function DataSources({ catalog }) {
  const [info, setInfo] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await api.getDataSources();
        if (active) setInfo(res);
      } catch (err) {
        if (active) setError(err.message || "Failed to load data source metadata.");
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  return (
    <>
      {error && <div className="banner banner-error">{error}</div>}

      <div className="card">
        <div className="card-header">
          <span className="card-title">Current Runtime Feed</span>
          <Database size={16} color="#38bdf8" />
        </div>
        <div className="grid-3">
          <div>
            <div className="kpi-label">Active Source</div>
            <div style={{ fontWeight: 600 }}>{catalog?.source || "Unknown"}</div>
          </div>
          <div>
            <div className="kpi-label">Status</div>
            <span
              className={`badge ${
                catalog?.is_stale ? "badge-amber" : "badge-green"
              }`}
            >
              {catalog?.data_status || "demo"}
            </span>
          </div>
          <div>
            <div className="kpi-label">Last Updated (UTC)</div>
            <div className="mono" style={{ fontSize: 13 }}>
              {catalog?.fetched_at || "N/A"}
            </div>
          </div>
        </div>
      </div>

      <div className="grid-2">
        {(info?.sources || []).map((src) => (
          <div className="card" key={src.id}>
            <div className="card-header">
              <span className="card-title">{src.name}</span>
              <span className="badge badge-blue">{src.type}</span>
            </div>
            <p className="muted" style={{ marginBottom: 10 }}>
              {src.notes}
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13 }}>
              <div>
                <strong>Availability:</strong> {src.status}
              </div>
              <div>
                <strong>API Key Required:</strong> {src.requires_api_key ? "Yes" : "No"}
              </div>
              <div>
                <strong>Object Size Policy:</strong> {src.size_info}
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="card">
        <div className="card-header">
          <span className="card-title">TLE / OMM Scientific Limitations</span>
          <AlertTriangle size={16} color="#f59e0b" />
        </div>
        <ul style={{ paddingLeft: 18, display: "flex", flexDirection: "column", gap: 8, color: "var(--text-secondary)", fontSize: 14 }}>
          {(info?.tle_limitations || []).map((item, idx) => (
            <li key={idx}>{item}</li>
          ))}
        </ul>
      </div>

      {info?.disclaimer && (
        <div className="banner banner-warn">
          <strong>Disclaimer:</strong> {info.disclaimer}
        </div>
      )}
    </>
  );
}
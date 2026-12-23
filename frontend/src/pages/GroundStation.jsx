import React, { useEffect, useState } from "react";
import { api } from "../api";

export default function GroundStation({
  catalog,
  mode,
  stations,
  groundStation,
  onStationChange,
  onTxRecorded,
  lastTxStatus,
}) {
  const objects = catalog?.objects || [];
  const [objectId, setObjectId] = useState("");
  const [packetCount, setPacketCount] = useState(20);
  const [latency, setLatency] = useState(120);
  const [jitter, setJitter] = useState(25);
  const [lossPct, setLossPct] = useState(5);
  const [logs, setLogs] = useState([]);
  const [history, setHistory] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (objects.length > 0 && !objects.some((o) => o.id === objectId)) {
      setObjectId(objects[0].id);
    }
  }, [objects, objectId]);

  useEffect(() => {
    api
      .getObservations(20)
      .then((res) => setHistory(res.transmissions || []))
      .catch(() => {});
  }, []);

  const sendBatch = async ({ interrupt = false, reconnect = false } = {}) => {
    if (!objectId) return;
    setBusy(true);
    setErr("");
    try {
      const tx = await api.transmitGroundStation({
        object_id: objectId,
        mode,
        packet_count: Number(packetCount) || 20,
        base_latency_ms: Number(latency) || 120,
        jitter_ms: Number(jitter) || 25,
        packet_loss_pct: Number(lossPct) || 5,
        simulate_interruption: interrupt,
        reconnect,
        station_name: groundStation?.name || "Indore Station",
      });
      setHistory((prev) => [tx, ...prev.slice(0, 19)]);
      setLogs((prev) => [
        `[${tx.timestamp.slice(11, 19)}] ${tx.status}: ${tx.packets_received}/${tx.packets_sent} packets received (${tx.packet_loss_pct}% loss) — ${tx.event_note}`,
        ...prev.slice(0, 15),
      ]);
      onTxRecorded(tx);
    } catch (e) {
      setErr(e.message || "Transmission simulation failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="card accent-cyan">
        <div className="card-header">
          <span className="card-title">Ground Station Telemetry Link (Simulated)</span>
          <span
            className={`badge ${
              lastTxStatus === "INTERRUPTED"
                ? "badge-red"
                : lastTxStatus === "DEGRADED"
                ? "badge-amber"
                : "badge-green"
            }`}
          >
            {lastTxStatus}
          </span>
        </div>

        <div className="form-grid">
          <div className="field">
            <label>Ground Station Location</label>
            <select
              value={groundStation?.id || ""}
              onChange={(e) => {
                const found = stations.find((s) => s.id === e.target.value);
                if (found) onStationChange(found);
              }}
            >
              {stations.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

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
            <label>Packets</label>
            <input type="number" min="1" max="200" value={packetCount} onChange={(e) => setPacketCount(e.target.value)} />
          </div>
          <div className="field">
            <label>Base Latency (ms)</label>
            <input type="number" min="10" max="2000" value={latency} onChange={(e) => setLatency(e.target.value)} />
          </div>
          <div className="field">
            <label>Jitter (ms)</label>
            <input type="number" min="0" max="500" value={jitter} onChange={(e) => setJitter(e.target.value)} />
          </div>
          <div className="field">
            <label>Packet Loss (%)</label>
            <input type="number" min="0" max="100" value={lossPct} onChange={(e) => setLossPct(e.target.value)} />
          </div>
        </div>

        <div style={{ display: "flex", gap: 10, marginTop: 14, flexWrap: "wrap" }}>
          <button type="button" className="btn btn-primary" disabled={busy || !objectId} onClick={() => sendBatch()}>
            Send Observation Batch
          </button>
          <button type="button" className="btn btn-danger" disabled={busy || !objectId} onClick={() => sendBatch({ interrupt: true })}>
            Simulate Link Interruption
          </button>
          <button type="button" className="btn btn-success" disabled={busy || !objectId} onClick={() => sendBatch({ reconnect: true })}>
            Reconnect & Recover
          </button>
        </div>
      </div>

      {err && <div className="banner banner-error">{err}</div>}

      <div className="card accent-violet">
        <div className="card-title" style={{ marginBottom: 8 }}>Live Link Event Log</div>
        <div className="log-box">
          {logs.length === 0 ? (
            <span className="muted">No events recorded in this session yet.</span>
          ) : (
            logs.map((l, i) => <div key={i}>{l}</div>)
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-title" style={{ marginBottom: 10 }}>Transmission History (SQLite)</div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Time (UTC)</th>
                <th>Station</th>
                <th>Object</th>
                <th>Sent / Recv</th>
                <th>Loss %</th>
                <th>Avg Latency</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id}>
                  <td className="mono">{h.timestamp.slice(11, 19)}</td>
                  <td>{h.station_name}</td>
                  <td>{h.object_name}</td>
                  <td className="mono">{h.packets_sent} / {h.packets_received}</td>
                  <td className="mono">{h.packet_loss_pct}%</td>
                  <td className="mono">{h.avg_latency_ms} ms</td>
                  <td>
                    <span className={`badge ${h.status === "INTERRUPTED" ? "badge-red" : h.status === "DEGRADED" ? "badge-amber" : "badge-green"}`}>
                      {h.status}
                    </span>
                  </td>
                </tr>
              ))}
              {history.length === 0 && (
                <tr>
                  <td colSpan="7" className="muted">No transmission logs yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
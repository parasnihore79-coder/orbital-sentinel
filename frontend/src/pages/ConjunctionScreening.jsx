import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Play,
  Pause,
  RotateCcw,
  AlertTriangle,
  ShieldCheck,
  Volume2,
  VolumeX,
  Crosshair,
  GitCompareArrows,
} from "lucide-react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  ReferenceLine,
} from "recharts";
import { api } from "../api";

function playAlertTone(level) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = level === "CRITICAL" ? "sawtooth" : "sine";
    osc.frequency.value = level === "CRITICAL" ? 880 : 620;
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
    osc.start();
    osc.stop(ctx.currentTime + 0.26);
  } catch {
    // ignore browser audio restriction
  }
}

function interpolateFrame(profile, targetTimeSec) {
  if (!profile || profile.length === 0) return null;
  if (targetTimeSec <= profile[0].t_offset_sec) return profile[0];
  if (targetTimeSec >= profile[profile.length - 1].t_offset_sec) {
    return profile[profile.length - 1];
  }
  for (let i = 0; i < profile.length - 1; i++) {
    const a = profile[i];
    const b = profile[i + 1];
    if (targetTimeSec >= a.t_offset_sec && targetTimeSec <= b.t_offset_sec) {
      const span = b.t_offset_sec - a.t_offset_sec || 1;
      const f = (targetTimeSec - a.t_offset_sec) / span;
      const lerp = (k) => a[k] + (b[k] - a[k]) * f;
      return {
        ...a,
        t_offset_sec: targetTimeSec,
        distance_km: lerp("distance_km"),
        sat_x_km: lerp("sat_x_km"),
        sat_y_km: lerp("sat_y_km"),
        deb_x_km: lerp("deb_x_km"),
        deb_y_km: lerp("deb_y_km"),
        rel_x_km: lerp("rel_x_km"),
        rel_y_km: lerp("rel_y_km"),
        sat_lat: lerp("sat_lat"),
        sat_lon: lerp("sat_lon"),
        sat_alt_km: lerp("sat_alt_km"),
        sat_vel_km_s: lerp("sat_vel_km_s"),
        deb_lat: lerp("deb_lat"),
        deb_lon: lerp("deb_lon"),
        deb_alt_km: lerp("deb_alt_km"),
        deb_vel_km_s: lerp("deb_vel_km_s"),
        rel_vel_km_s: lerp("rel_vel_km_s"),
      };
    }
  }
  return profile[0];
}

function getLevel(distanceKm, warnKm, critKm) {
  if (distanceKm <= critKm) return "CRITICAL";
  if (distanceKm <= warnKm) return "WARNING";
  return "SAFE";
}

function formatCountdown(totalSec) {
  const sec = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}h ${m}m ${String(s).padStart(2, "0")}s`;
  return `${m}m ${String(s).padStart(2, "0")}s`;
}

export default function ConjunctionScreening({ mode, screening, onScreeningUpdate }) {
  const [scenario, setScenario] = useState(screening?.scenario || "high_risk_demo");
  const [horizonHours, setHorizonHours] = useState(screening?.horizon_hours || 6);
  const [warnKm, setWarnKm] = useState(screening?.warning_threshold_km || 50);
  const [critKm, setCritKm] = useState(screening?.critical_threshold_km || 15);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const [selectedPairId, setSelectedPairId] = useState(null);
  const [viewMode, setViewMode] = useState("crossing"); // "crossing" | "radar"
  const [isPlaying, setIsPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [simTime, setSimTime] = useState(0);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [alertLogs, setAlertLogs] = useState([]);
  const [wallNowMs, setWallNowMs] = useState(Date.now());
  const prevLevelRef = useRef("SAFE");

  const events = screening?.events || [];

  useEffect(() => {
    const id = setInterval(() => setWallNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (events.length === 0) return;
    if (!selectedPairId || !events.some((e) => e.pair_id === selectedPairId)) {
      setSelectedPairId(events[0].pair_id);
    }
  }, [events, selectedPairId]);

  const activeEvent = useMemo(
    () => events.find((e) => e.pair_id === selectedPairId) || events[0] || null,
    [events, selectedPairId]
  );

  const profile = activeEvent?.approach_profile || [];
  const tMin = profile.length ? profile[0].t_offset_sec : -14;
  const tMax = profile.length ? profile[profile.length - 1].t_offset_sec : 14;

  // Reset playback when switching event
  useEffect(() => {
    if (profile.length > 0) {
      setSimTime(profile[0].t_offset_sec);
      setAlertLogs([]);
      prevLevelRef.current = "SAFE";
    }
  }, [activeEvent?.pair_id]);

  // Smooth RAF playback loop (stops cleanly when paused)
  useEffect(() => {
    if (!isPlaying || profile.length === 0) return;
    let rafId = 0;
    let lastTs = performance.now();
    const tick = (nowTs) => {
      const dtReal = Math.min(0.1, (nowTs - lastTs) / 1000);
      lastTs = nowTs;
      setSimTime((prev) => {
        const next = prev + dtReal * 2.2 * speed;
        if (next >= tMax) {
          prevLevelRef.current = "SAFE";
          return tMin;
        }
        return next;
      });
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, speed, tMin, tMax, profile.length]);

  const currentFrame = useMemo(
    () => interpolateFrame(profile, simTime),
    [profile, simTime]
  );

  const currentAlert = currentFrame
    ? getLevel(currentFrame.distance_km, warnKm, critKm)
    : "SAFE";

  // Trigger alert log & optional chime on state transition
  useEffect(() => {
    if (!currentFrame) return;
    const prev = prevLevelRef.current;
    if (currentAlert !== prev) {
      const label =
        currentAlert === "CRITICAL"
          ? `CRITICAL ALERT: Debris within ${critKm} km (${currentFrame.distance_km.toFixed(2)} km)`
          : currentAlert === "WARNING"
          ? `WARNING: Debris entered ${warnKm} km proximity zone (${currentFrame.distance_km.toFixed(2)} km)`
          : `CLEAR: Debris moved outside warning zone (${currentFrame.distance_km.toFixed(2)} km)`;

      setAlertLogs((logs) => [
        {
          id: `${Date.now()}-${Math.random()}`,
          level: currentAlert,
          tOffset: currentFrame.t_offset_sec.toFixed(1),
          text: label,
        },
        ...logs.slice(0, 14),
      ]);

      if (
        soundEnabled &&
        ((prev === "SAFE" && currentAlert !== "SAFE") ||
          (prev === "WARNING" && currentAlert === "CRITICAL"))
      ) {
        playAlertTone(currentAlert);
      }
      prevLevelRef.current = currentAlert;
    }
  }, [currentAlert, currentFrame, warnKm, critKm, soundEnabled]);

  const runScreening = async (overrideScenario = scenario) => {
    setBusy(true);
    setErr("");
    try {
      const safeWarn = Math.max(2, Number(warnKm) || 50);
      const safeCrit = Math.max(0.5, Math.min(Number(critKm) || 15, safeWarn - 0.5));
      setWarnKm(safeWarn);
      setCritKm(safeCrit);
      const res = await api.screenConjunctions({
        mode,
        horizon_hours: Number(horizonHours) || 6,
        steps: 72,
        scenario: overrideScenario,
        warning_threshold_km: safeWarn,
        critical_threshold_km: safeCrit,
      });
      onScreeningUpdate(res);
      if (res?.events?.length > 0) {
        setSelectedPairId(res.events[0].pair_id);
        setIsPlaying(true);
      }
    } catch (e) {
      setErr(e.message || "Failed to run conjunction screening.");
    } finally {
      setBusy(false);
    }
  };

  // Compute SVG geometry
  const W = 680;
  const H = 370;
  const CX = W / 2;
  const CY = H / 2;
  const PAD_X = 280;
  const PAD_Y = 145;

  const maxCrossingKm = useMemo(() => {
    if (!profile.length) return 100;
    const peak = profile.reduce(
      (acc, p) =>
        Math.max(
          acc,
          Math.abs(p.sat_x_km),
          Math.abs(p.sat_y_km),
          Math.abs(p.deb_x_km),
          Math.abs(p.deb_y_km)
        ),
      30
    );
    return peak * 1.15;
  }, [profile]);

  const maxRadarKm = useMemo(() => {
    if (!profile.length) return 100;
    const peak = profile.reduce(
      (acc, p) => Math.max(acc, Math.hypot(p.rel_x_km, p.rel_y_km)),
      warnKm * 1.25
    );
    return Math.max(peak * 1.08, warnKm * 1.25, 30);
  }, [profile, warnKm]);

  const toCrossXY = (xKm, yKm) => {
    const scale = Math.min(PAD_X / maxCrossingKm, PAD_Y / maxCrossingKm);
    return [CX + xKm * scale, CY - yKm * scale];
  };

  const toRadarXY = (rxKm, ryKm) => {
    const scale = Math.min(PAD_X / maxRadarKm, PAD_Y / maxRadarKm);
    return [CX + rxKm * scale, CY - ryKm * scale];
  };

  const radarScale = Math.min(PAD_X / maxRadarKm, PAD_Y / maxRadarKm);
  const crossScale = Math.min(PAD_X / maxCrossingKm, PAD_Y / maxCrossingKm);

  const satPath = profile
    .map((p) => {
      const [x, y] = toCrossXY(p.sat_x_km, p.sat_y_km);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  const debPath = profile
    .map((p) => {
      const [x, y] = toCrossXY(p.deb_x_km, p.deb_y_km);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  const radarPath = profile
    .map((p) => {
      const [x, y] = toRadarXY(p.rel_x_km, p.rel_y_km);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  const [satSX, satSY] = currentFrame
    ? viewMode === "crossing"
      ? toCrossXY(currentFrame.sat_x_km, currentFrame.sat_y_km)
      : [CX, CY]
    : [CX, CY];

  const [debSX, debSY] = currentFrame
    ? viewMode === "crossing"
      ? toCrossXY(currentFrame.deb_x_km, currentFrame.deb_y_km)
      : toRadarXY(currentFrame.rel_x_km, currentFrame.rel_y_km)
    : [CX + 80, CY - 50];

  const midX = (satSX + debSX) / 2;
  const midY = (satSY + debSY) / 2;

  const tcaCountdownSec = activeEvent
    ? Math.max(0, (new Date(activeEvent.tca_utc).getTime() - wallNowMs) / 1000)
    : 0;

  const alertColor =
    currentAlert === "CRITICAL"
      ? "#fb7185"
      : currentAlert === "WARNING"
      ? "#f59e0b"
      : "#10b981";

  return (
    <>
      <div className="banner">
        <strong>Simulation Disclaimer:</strong> Orbital approach visuals, alert thresholds, and synthetic close-approach scenarios are for demonstration and learning only — not for operational collision avoidance.
      </div>

      {/* Controls */}
      <div className="card accent-cyan">
        <div className="card-header" style={{ marginBottom: 12 }}>
          <span className="card-title">Screening & Alert Threshold Configuration</span>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <button
              type="button"
              className={`btn ${soundEnabled ? "btn-primary" : ""}`}
              onClick={() => {
                const next = !soundEnabled;
                setSoundEnabled(next);
                if (next) playAlertTone("WARNING");
              }}
            >
              {soundEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
              {soundEnabled ? "Alert Sound ON" : "Alert Sound OFF"}
            </button>
          </div>
        </div>

        <div className="form-grid">
          <div className="field">
            <label>Simulation Scenario</label>
            <select value={scenario} onChange={(e) => setScenario(e.target.value)}>
              <option value="high_risk_demo">Critical Risk (Collision Alert ~2.4 km)</option>
              <option value="medium_risk_demo">Warning Risk (Close Approach ~18.5 km)</option>
              <option value="standard">Standard Catalog Screening (SGP4)</option>
            </select>
          </div>

          <div className="field">
            <label>Horizon (Hours)</label>
            <input
              type="number"
              min="1"
              max="24"
              value={horizonHours}
              onChange={(e) => setHorizonHours(e.target.value)}
            />
          </div>

          <div className="field">
            <label>Warning Zone (km) — Amber</label>
            <input
              type="number"
              min="2"
              max="500"
              value={warnKm}
              onChange={(e) => setWarnKm(Number(e.target.value))}
            />
          </div>

          <div className="field">
            <label>Critical Alert Zone (km) — Red</label>
            <input
              type="number"
              min="0.5"
              max={Math.max(1, warnKm - 0.5)}
              step="0.5"
              value={critKm}
              onChange={(e) => setCritKm(Number(e.target.value))}
            />
          </div>

          <button
            type="button"
            className="btn btn-primary"
            onClick={() => runScreening(scenario)}
            disabled={busy}
            style={{ height: 38 }}
          >
            {busy ? "Calculating..." : "Run Screening"}
          </button>
        </div>
      </div>

      {err && <div className="banner banner-error">{err}</div>}

      {/* Live Alert Signal Banner */}
      {activeEvent && currentFrame && (
        <div
          className={`alert-signal-bar ${
            currentAlert === "CRITICAL"
              ? "signal-critical"
              : currentAlert === "WARNING"
              ? "signal-warning"
              : "signal-safe"
          }`}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <span className={`beacon-dot ${currentAlert === "CRITICAL" ? "alert-pulse" : ""}`} />
            {currentAlert === "SAFE" ? (
              <ShieldCheck size={22} />
            ) : (
              <AlertTriangle size={22} className={currentAlert === "CRITICAL" ? "alert-pulse" : ""} />
            )}
            <div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>
                {currentAlert === "CRITICAL"
                  ? "CRITICAL ALERT — COLLISION RISK DETECTED"
                  : currentAlert === "WARNING"
                  ? "WARNING — DEBRIS APPROACHING SATELLITE"
                  : "SAFE — CLEAR SEPARATION MAINTAINED"}
              </div>
              <div style={{ fontSize: 12.5, opacity: 0.9 }}>
                {activeEvent.secondary_name} is{" "}
                <strong className="mono">{currentFrame.distance_km.toFixed(2)} km</strong> from{" "}
                {activeEvent.primary_name} | Encounter Time:{" "}
                <strong className="mono">
                  T{currentFrame.t_offset_sec >= 0 ? "+" : ""}
                  {currentFrame.t_offset_sec.toFixed(1)}s
                </strong>
              </div>
            </div>
          </div>

          <div style={{ textAlign: "right" }}>
            <div className="kpi-label" style={{ marginBottom: 2 }}>
              Predicted Time of Closest Approach
            </div>
            <div className="mono" style={{ fontWeight: 700, fontSize: 15 }}>
              In {formatCountdown(tcaCountdownSec)}
            </div>
          </div>
        </div>
      )}

      {/* Telemetry Cards: Working Satellite vs Debris vs Collision Time */}
      {activeEvent && currentFrame && (
        <div className="grid-4">
          <div className="card accent-cyan">
            <div className="kpi-label">Working Satellite</div>
            <div className="card-title" style={{ marginBottom: 6 }}>
              {activeEvent.primary_name}
            </div>
            <div className="kv-row">
              <span className="muted">Velocity</span>
              <span className="mono">{currentFrame.sat_vel_km_s.toFixed(3)} km/s</span>
            </div>
            <div className="kv-row">
              <span className="muted">Position</span>
              <span className="mono">
                {currentFrame.sat_lat.toFixed(2)}°, {currentFrame.sat_lon.toFixed(2)}°
              </span>
            </div>
            <div className="kv-row">
              <span className="muted">Altitude</span>
              <span className="mono">{currentFrame.sat_alt_km.toFixed(1)} km</span>
            </div>
          </div>

          <div className="card" style={{ borderTopColor: "#fb7185" }}>
            <div className="kpi-label">Approaching Debris</div>
            <div className="card-title" style={{ marginBottom: 6 }}>
              {activeEvent.secondary_name}
            </div>
            <div className="kv-row">
              <span className="muted">Velocity</span>
              <span className="mono">{currentFrame.deb_vel_km_s.toFixed(3)} km/s</span>
            </div>
            <div className="kv-row">
              <span className="muted">Position</span>
              <span className="mono">
                {currentFrame.deb_lat.toFixed(2)}°, {currentFrame.deb_lon.toFixed(2)}°
              </span>
            </div>
            <div className="kv-row">
              <span className="muted">Altitude</span>
              <span className="mono">{currentFrame.deb_alt_km.toFixed(1)} km</span>
            </div>
          </div>

          <div className="card" style={{ borderTopColor: "#f59e0b" }}>
            <div className="kpi-label">Time of Closest Approach / Risk</div>
            <div className="kpi-value" style={{ fontSize: 22 }}>
              {formatCountdown(tcaCountdownSec)}
            </div>
            <div className="kpi-sub mono" style={{ fontSize: 11.5 }}>
              {new Date(activeEvent.tca_utc).toISOString().replace("T", " ").slice(0, 19)} UTC
            </div>
            <div className="kv-row" style={{ marginTop: 4 }}>
              <span className="muted">Relative Speed</span>
              <span className="mono">{activeEvent.relative_velocity_km_s.toFixed(2)} km/s</span>
            </div>
          </div>

          <div className="card accent-violet">
            <div className="kpi-label">Live Separation & Thresholds</div>
            <div className="kpi-value" style={{ color: alertColor }}>
              {currentFrame.distance_km.toFixed(2)} km
            </div>
            <div className="kpi-sub">
              Min (TCA): <strong className="mono">{activeEvent.min_distance_km.toFixed(2)} km</strong>{" "}
              | 1σ RSS: <span className="mono">±{activeEvent.combined_sigma_km} km</span>
            </div>
            <div className="kpi-sub">
              Size:{" "}
              <span className="mono">
                {activeEvent.debris_size_range_m
                  ? `${activeEvent.debris_size_range_m[0]}–${activeEvent.debris_size_range_m[1]} m (sim)`
                  : "N/A (not in TLE)"}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Interactive Orbital Approach Illustration + Alert Event Log */}
      {activeEvent && (
        <div className="sim-split">
          <div className="card accent-teal">
            <div className="card-header" style={{ flexWrap: "wrap", marginBottom: 10 }}>
              <div>
                <span className="card-title">Orbital Approach Visual Illustration</span>
                <div className="muted" style={{ fontSize: 12 }}>
                  Watch how debris and working satellite approach TCA and trigger proximity alerts
                </div>
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <button
                  type="button"
                  className={`btn ${viewMode === "crossing" ? "btn-primary" : ""}`}
                  onClick={() => setViewMode("crossing")}
                  style={{ padding: "6px 10px", fontSize: 12 }}
                >
                  <GitCompareArrows size={14} /> Dual-Path Crossing
                </button>
                <button
                  type="button"
                  className={`btn ${viewMode === "radar" ? "btn-primary" : ""}`}
                  onClick={() => setViewMode("radar")}
                  style={{ padding: "6px 10px", fontSize: 12 }}
                >
                  <Crosshair size={14} /> Radar View
                </button>
              </div>
            </div>

            <div className="sim-stage">
              <svg viewBox={`0 0 ${W} ${H}`} className="sim-svg">
                <defs>
                  <radialGradient id="spaceGlow" cx="50%" cy="50%" r="55%">
                    <stop offset="0%" stopColor="#0f2347" stopOpacity="0.9" />
                    <stop offset="100%" stopColor="#030712" stopOpacity="1" />
                  </radialGradient>
                </defs>

                <rect x="0" y="0" width={W} height={H} fill="url(#spaceGlow)" />

                {/* Subtle grid lines */}
                {[1, 2, 3, 4].map((g) => (
                  <React.Fragment key={g}>
                    <line
                      x1={(W / 5) * g}
                      y1="0"
                      x2={(W / 5) * g}
                      y2={H}
                      stroke="rgba(148,163,184,0.08)"
                      strokeWidth="1"
                    />
                    <line
                      x1="0"
                      y1={(H / 5) * g}
                      x2={W}
                      y2={(H / 5) * g}
                      stroke="rgba(148,163,184,0.08)"
                      strokeWidth="1"
                    />
                  </React.Fragment>
                ))}

                {/* Radar / Proximity Rings around center (Satellite in Radar view, TCA midpoint in Crossing view) */}
                {viewMode === "radar" && (
                  <>
                    <circle
                      cx={CX}
                      cy={CY}
                      r={Math.min(165, warnKm * radarScale)}
                      fill="rgba(245, 158, 11, 0.06)"
                      stroke="#f59e0b"
                      strokeWidth="1.5"
                      strokeDasharray="6 5"
                    />
                    <circle
                      cx={CX}
                      cy={CY}
                      r={Math.min(165, critKm * radarScale)}
                      fill="rgba(251, 113, 133, 0.1)"
                      stroke="#fb7185"
                      strokeWidth="1.8"
                      strokeDasharray="4 4"
                    />
                    <text
                      x={CX}
                      y={Math.max(18, CY - Math.min(165, warnKm * radarScale) - 6)}
                      fill="#fcd34d"
                      fontSize="11"
                      textAnchor="middle"
                      fontFamily="monospace"
                    >
                      WARNING ({warnKm} km)
                    </text>
                    <text
                      x={CX}
                      y={Math.max(30, CY - Math.min(165, critKm * radarScale) - 5)}
                      fill="#fda4af"
                      fontSize="10"
                      textAnchor="middle"
                      fontFamily="monospace"
                    >
                      CRITICAL ({critKm} km)
                    </text>
                    <polyline
                      points={radarPath}
                      fill="none"
                      stroke="rgba(251, 113, 133, 0.55)"
                      strokeWidth="2"
                      strokeDasharray="5 5"
                    />
                  </>
                )}

                {viewMode === "crossing" && (
                  <>
                    {/* TCA Warning & Critical zones centered at encounter point */}
                    <circle
                      cx={CX}
                      cy={CY}
                      r={Math.min(155, Math.max(24, warnKm * crossScale))}
                      fill="rgba(245, 158, 11, 0.06)"
                      stroke="#f59e0b"
                      strokeWidth="1.3"
                      strokeDasharray="6 5"
                    />
                    <circle
                      cx={CX}
                      cy={CY}
                      r={Math.min(120, Math.max(14, critKm * crossScale))}
                      fill="rgba(251, 113, 133, 0.09)"
                      stroke="#fb7185"
                      strokeWidth="1.5"
                      strokeDasharray="3 4"
                    />
                    <polyline
                      points={satPath}
                      fill="none"
                      stroke="rgba(56, 189, 248, 0.5)"
                      strokeWidth="2.2"
                      strokeDasharray="6 5"
                    />
                    <polyline
                      points={debPath}
                      fill="none"
                      stroke="rgba(251, 113, 133, 0.5)"
                      strokeWidth="2.2"
                      strokeDasharray="6 5"
                    />
                    {/* TCA Crosshair */}
                    <circle cx={CX} cy={CY} r="4" fill="#f8fafc" fillOpacity="0.6" />
                    <text
                      x={CX}
                      y={CY + 18}
                      fill="#cbd5e1"
                      fontSize="10"
                      textAnchor="middle"
                      fontFamily="monospace"
                    >
                      TCA POINT ({activeEvent.min_distance_km.toFixed(1)} km)
                    </text>
                  </>
                )}

                {/* Alert Pulse Halo when Warning/Critical */}
                {currentAlert !== "SAFE" && (
                  <circle
                    cx={midX}
                    cy={midY}
                    r={currentAlert === "CRITICAL" ? 32 : 24}
                    fill={alertColor}
                    fillOpacity="0.22"
                    stroke={alertColor}
                    strokeWidth="2.5"
                  />
                )}

                {/* Live Separation Connector Line */}
                <line
                  x1={satSX}
                  y1={satSY}
                  x2={debSX}
                  y2={debSY}
                  stroke={alertColor}
                  strokeWidth={currentAlert === "CRITICAL" ? 3 : 2}
                  strokeDasharray="4 4"
                />

                <rect
                  x={midX - 42}
                  y={midY - 22}
                  width="84"
                  height="18"
                  rx="6"
                  fill="#040814"
                  fillOpacity="0.9"
                  stroke={alertColor}
                  strokeWidth="1"
                />
                <text
                  x={midX}
                  y={midY - 9}
                  fill={alertColor}
                  fontSize="11"
                  fontWeight="700"
                  textAnchor="middle"
                  fontFamily="monospace"
                >
                  {currentFrame ? `${currentFrame.distance_km.toFixed(1)} km` : ""}
                </text>

                {/* Working Satellite Marker */}
                <g transform={`translate(${satSX}, ${satSY})`}>
                  <circle r="13" fill="rgba(56,189,248,0.22)" />
                  <circle r="7" fill="#38bdf8" stroke="#e0f2fe" strokeWidth="2" />
                  <rect x="-15" y="-2.5" width="7" height="5" rx="1" fill="#7dd3fc" />
                  <rect x="8" y="-2.5" width="7" height="5" rx="1" fill="#7dd3fc" />
                  <text
                    y="23"
                    fill="#7dd3fc"
                    fontSize="11"
                    fontWeight="600"
                    textAnchor="middle"
                    fontFamily="Inter, sans-serif"
                  >
                    {activeEvent.primary_name}
                  </text>
                </g>

                {/* Approaching Debris Marker */}
                <g transform={`translate(${debSX}, ${debSY})`}>
                  <circle r="12" fill="rgba(251,113,133,0.25)" />
                  <polygon
                    points="0,-8 8,0 0,8 -8,0"
                    fill="#fb7185"
                    stroke="#ffe4e6"
                    strokeWidth="1.8"
                  />
                  <text
                    y="-14"
                    fill="#fda4af"
                    fontSize="11"
                    fontWeight="600"
                    textAnchor="middle"
                    fontFamily="Inter, sans-serif"
                  >
                    {activeEvent.secondary_name}
                  </text>
                </g>

                {/* Active Alert Corner Marker inside Visual */}
                {currentAlert !== "SAFE" && (
                  <g transform="translate(14, 14)">
                    <rect
                      width="195"
                      height="30"
                      rx="8"
                      fill={currentAlert === "CRITICAL" ? "rgba(225,29,72,0.9)" : "rgba(217,119,6,0.9)"}
                    />
                    <text
                      x="12"
                      y="20"
                      fill="#ffffff"
                      fontSize="12"
                      fontWeight="700"
                      fontFamily="monospace"
                    >
                      {currentAlert === "CRITICAL"
                        ? "⚠ COLLISION ALERT"
                        : "▲ PROXIMITY WARNING"}
                    </text>
                  </g>
                )}
              </svg>
            </div>

            {/* Playback & Scrubber Bar */}
            <div className="playback-bar">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setIsPlaying((p) => !p)}
              >
                {isPlaying ? <Pause size={15} /> : <Play size={15} />}
                {isPlaying ? "Pause" : "Play"}
              </button>

              <button
                type="button"
                className="btn"
                onClick={() => {
                  setSimTime(tMin);
                  setAlertLogs([]);
                  prevLevelRef.current = "SAFE";
                }}
              >
                <RotateCcw size={15} /> Restart
              </button>

              <select
                value={speed}
                onChange={(e) => setSpeed(Number(e.target.value))}
                className="btn"
                style={{ padding: "7px 10px" }}
              >
                <option value={0.5}>0.5x</option>
                <option value={1}>1x</option>
                <option value={2}>2x</option>
                <option value={4}>4x</option>
              </select>

              <div style={{ flex: 1, minWidth: 160, display: "flex", flexDirection: "column", gap: 3 }}>
                <input
                  type="range"
                  min={tMin}
                  max={tMax}
                  step="0.2"
                  value={simTime}
                  onChange={(e) => {
                    setIsPlaying(false);
                    setSimTime(Number(e.target.value));
                  }}
                  style={{ width: "100%", accentColor: alertColor }}
                />
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11 }} className="mono muted">
                  <span>T{tMin.toFixed(0)}s</span>
                  <span style={{ color: alertColor }}>
                    Now: T{simTime >= 0 ? "+" : ""}{simTime.toFixed(1)}s
                  </span>
                  <span>TCA (0s)</span>
                  <span>T+{tMax.toFixed(0)}s</span>
                </div>
              </div>
            </div>
          </div>

          {/* Right Panel: Alert Log + Legend */}
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <div className="card accent-amber" style={{ flex: 1 }}>
              <div className="card-header" style={{ marginBottom: 8 }}>
                <span className="card-title">Proximity Alert Marker Log</span>
                <span
                  className={`badge ${
                    currentAlert === "CRITICAL"
                      ? "badge-red"
                      : currentAlert === "WARNING"
                      ? "badge-amber"
                      : "badge-green"
                  }`}
                >
                  {currentAlert}
                </span>
              </div>
              <div className="log-box" style={{ maxHeight: 270 }}>
                {alertLogs.length === 0 ? (
                  <span className="muted">Waiting for debris proximity transitions...</span>
                ) : (
                  alertLogs.map((l) => (
                    <div
                      key={l.id}
                      style={{
                        color:
                          l.level === "CRITICAL"
                            ? "#fda4af"
                            : l.level === "WARNING"
                            ? "#fcd34d"
                            : "#6ee7b7",
                      }}
                    >
                      [T{Number(l.tOffset) >= 0 ? "+" : ""}
                      {l.tOffset}s] {l.text}
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="card accent-violet">
              <div className="card-title" style={{ marginBottom: 8 }}>
                Legend
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 7, fontSize: 12.5 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span className="legend-dot" style={{ background: "#38bdf8" }} />
                  Working Satellite (Blue Circle)
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span className="legend-dot" style={{ background: "#fb7185" }} />
                  Debris Fragment (Red Diamond)
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span className="legend-dot" style={{ background: "#f59e0b" }} />
                  Warning Zone (&le; {warnKm} km)
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span className="legend-dot" style={{ background: "#ef4444" }} />
                  Critical Collision Alert (&le; {critKm} km)
                </div>
              </div>
              <p className="muted" style={{ fontSize: 11.5, marginTop: 10 }}>
                {activeEvent.explanation}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Separation Distance vs Time Chart */}
      {profile.length > 0 && (
        <div className="card">
          <div className="card-header">
            <span className="card-title">Separation Distance vs. Encounter Time (km)</span>
            <span className="badge badge-blue">Synced to Playback</span>
          </div>
          <div style={{ width: "100%", height: 250 }}>
            <ResponsiveContainer>
              <AreaChart data={profile}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e2f56" />
                <XAxis
                  dataKey="t_offset_sec"
                  stroke="#94a3b8"
                  tickFormatter={(v) => `T${v >= 0 ? "+" : ""}${v}s`}
                />
                <YAxis stroke="#94a3b8" unit=" km" />
                <Tooltip
                  contentStyle={{
                    background: "#091124",
                    border: "1px solid #243968",
                    borderRadius: 8,
                  }}
                  labelFormatter={(v) => `Encounter T${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(1)}s`}
                />
                <ReferenceLine y={warnKm} stroke="#f59e0b" strokeDasharray="5 5" label={{ value: "Warning", fill: "#fcd34d", fontSize: 11 }} />
                <ReferenceLine y={critKm} stroke="#fb7185" strokeDasharray="4 4" label={{ value: "Critical", fill: "#fda4af", fontSize: 11 }} />
                <ReferenceLine x={0} stroke="#e2e8f0" strokeDasharray="2 2" label={{ value: "TCA", fill: "#f8fafc", fontSize: 11 }} />
                <Area
                  type="monotone"
                  dataKey="distance_km"
                  name="Separation (km)"
                  stroke="#22d3ee"
                  fill="rgba(34,211,238,0.18)"
                  strokeWidth={2.5}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Full Pair Table */}
      <div className="card">
        <div className="card-header">
          <span className="card-title">All Screened Satellite–Debris Pairs</span>
          <span className="badge badge-purple">{events.length} pairs</span>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Satellite</th>
                <th>Debris</th>
                <th>Debris Vel.</th>
                <th>Debris Pos (TCA)</th>
                <th>Rel. Speed</th>
                <th>Min Dist</th>
                <th>TCA (UTC)</th>
                <th>Alert</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {events.map((ev) => (
                <tr key={ev.pair_id}>
                  <td>{ev.primary_name}</td>
                  <td>
                    {ev.secondary_name}{" "}
                    {ev.is_synthetic_scenario && (
                      <span className="badge badge-purple" style={{ marginLeft: 4 }}>
                        Sim
                      </span>
                    )}
                  </td>
                  <td className="mono">{ev.secondary_velocity_km_s} km/s</td>
                  <td className="mono">
                    {ev.secondary_position.latitude.toFixed(1)}°,{" "}
                    {ev.secondary_position.longitude.toFixed(1)}° ({ev.secondary_position.altitude_km.toFixed(0)} km)
                  </td>
                  <td className="mono">{ev.relative_velocity_km_s} km/s</td>
                  <td className="mono">{ev.min_distance_km} km</td>
                  <td className="mono">{new Date(ev.tca_utc).toISOString().slice(11, 19)} UTC</td>
                  <td>
                    <span
                      className={`badge ${
                        ev.alert_status === "CRITICAL"
                          ? "badge-red"
                          : ev.alert_status === "WARNING"
                          ? "badge-amber"
                          : "badge-green"
                      }`}
                    >
                      {ev.alert_status}
                    </span>
                  </td>
                  <td>
                    <button
                      type="button"
                      className={`btn ${selectedPairId === ev.pair_id ? "btn-primary" : ""}`}
                      style={{ padding: "5px 10px", fontSize: 12 }}
                      onClick={() => {
                        setSelectedPairId(ev.pair_id);
                        setIsPlaying(true);
                      }}
                    >
                      Simulate
                    </button>
                  </td>
                </tr>
              ))}
              {events.length === 0 && (
                <tr>
                  <td colSpan="9" className="muted">
                    No conjunction data yet. Click &quot;Run Screening&quot;.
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
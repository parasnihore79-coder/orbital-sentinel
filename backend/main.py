from datetime import datetime, timezone
import random
from typing import Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

import database
from orbital_engine import OrbitalEngine

app = FastAPI(title="Orbital Sentinel API", version="2.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://127.0.0.1:5173",
        "http://localhost:5173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

engine = OrbitalEngine()
state = {"mode": "demo"}


@app.on_event("startup")
def on_startup() -> None:
    database.init_db()


class ModeRequest(BaseModel):
    mode: str = Field(..., pattern="^(demo|live)$")


class ConjunctionRequest(BaseModel):
    mode: str = "demo"
    horizon_hours: float = 6.0
    steps: int = 72
    scenario: str = "standard"
    warning_threshold_km: float = 50.0
    critical_threshold_km: float = 15.0


class NoiseSimRequest(BaseModel):
    object_id: str
    mode: str = "demo"
    num_points: int = 16
    position_noise_km: float = 2.5
    size_uncertainty_pct: float = 25.0


class GroundStationTxRequest(BaseModel):
    object_id: str
    mode: str = "demo"
    packet_count: int = 20
    base_latency_ms: float = 120.0
    jitter_ms: float = 25.0
    packet_loss_pct: float = 5.0
    simulate_interruption: bool = False
    reconnect: bool = False
    station_name: str = "Indore Station"


@app.get("/api/health")
def health():
    return {
        "status": "ok",
        "mode": state["mode"],
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@app.post("/api/mode")
def set_mode(req: ModeRequest):
    state["mode"] = req.mode
    cat = engine.get_catalog(req.mode)
    return {
        "status": "ok",
        "mode": state["mode"],
        "effective_mode": cat["effective_mode"],
        "warning": cat["warning"],
    }


@app.get("/api/objects")
def list_objects(
    mode: Optional[str] = Query(default=None),
    refresh: bool = Query(default=False),
):
    use_mode = mode if mode in ("demo", "live") else state["mode"]
    return engine.get_catalog(use_mode, force_refresh=refresh)


@app.get("/api/objects/{object_id}")
def get_object_detail(
    object_id: str,
    mode: Optional[str] = Query(default=None),
    hours: float = Query(default=2.0),
    steps: int = Query(default=48),
):
    use_mode = mode if mode in ("demo", "live") else state["mode"]
    data = engine.get_object_trajectory(object_id, use_mode, hours, steps)
    if not data:
        raise HTTPException(status_code=404, detail=f"Object '{object_id}' not found in {use_mode} catalog.")
    return data


@app.post("/api/conjunction/screen")
def screen_conjunctions(req: ConjunctionRequest):
    use_mode = req.mode if req.mode in ("demo", "live") else state["mode"]
    return engine.screen_conjunctions(
        mode=use_mode,
        horizon_hours=req.horizon_hours,
        steps=req.steps,
        scenario=req.scenario,
        warning_threshold_km=req.warning_threshold_km,
        critical_threshold_km=req.critical_threshold_km,
    )


@app.post("/api/simulate/noise")
def simulate_noise(req: NoiseSimRequest):
    use_mode = req.mode if req.mode in ("demo", "live") else state["mode"]
    result = engine.simulate_noisy_observations(
        object_id=req.object_id,
        mode=use_mode,
        num_points=req.num_points,
        position_noise_km=req.position_noise_km,
        size_uncertainty_pct=req.size_uncertainty_pct,
    )
    if not result:
        raise HTTPException(status_code=404, detail=f"Object '{req.object_id}' not found.")
    database.save_observations(result["observations"])
    return result


@app.post("/api/ground-station/transmit")
def ground_station_transmit(req: GroundStationTxRequest):
    use_mode = req.mode if req.mode in ("demo", "live") else state["mode"]
    cat = engine.get_catalog(use_mode)
    target = next((o for o in cat["objects"] if o["id"] == req.object_id), None)
    if not target:
        if cat["objects"]:
            target = cat["objects"][0]
        else:
            raise HTTPException(status_code=404, detail="No tracked objects available.")

    packets_sent = max(1, min(int(req.packet_count), 200))
    if req.simulate_interruption and not req.reconnect:
        lost = packets_sent
        received = 0
        loss_pct = 100.0
        avg_lat = 0.0
        status = "INTERRUPTED"
        note = "Simulated link blackout — telemetry packets buffered locally."
    elif req.reconnect:
        lost = max(0, int(round(packets_sent * 0.02)))
        received = packets_sent - lost
        loss_pct = round((lost / packets_sent) * 100.0, 2)
        avg_lat = round(max(20.0, req.base_latency_ms + random.uniform(-5, 10)), 2)
        status = "CONNECTED"
        note = "Link restored and backlog synchronized."
    else:
        prob = max(0.0, min(req.packet_loss_pct, 100.0)) / 100.0
        lost = sum(1 for _ in range(packets_sent) if random.random() < prob)
        received = packets_sent - lost
        loss_pct = round((lost / packets_sent) * 100.0, 2)
        samples = [
            max(10.0, req.base_latency_ms + random.uniform(-req.jitter_ms, req.jitter_ms))
            for _ in range(max(1, received))
        ]
        avg_lat = round(sum(samples) / len(samples), 2) if received > 0 else 0.0
        status = "DEGRADED" if loss_pct >= 20.0 else "CONNECTED"
        note = f"Batch delivered to {req.station_name}."

    saved = database.save_transmission(
        {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "object_id": target["id"],
            "object_name": target["name"],
            "station_name": req.station_name,
            "packets_sent": packets_sent,
            "packets_received": received,
            "packets_lost": lost,
            "packet_loss_pct": loss_pct,
            "avg_latency_ms": avg_lat,
            "status": status,
            "event_note": note,
        }
    )
    return saved


@app.get("/api/observations")
def get_observations(limit: int = Query(default=50, ge=1, le=200)):
    return {
        "observations": database.get_observations(limit),
        "transmissions": database.get_transmissions(30),
    }


@app.get("/api/analytics")
def get_analytics():
    obs = database.get_observations(100)
    txs = database.get_transmissions(30)
    latest_tx = database.get_latest_transmission()

    if obs:
        raw_vals = [float(o.get("raw_error_km") or 0.0) for o in obs]
        filt_vals = [float(o.get("filtered_error_km") or 0.0) for o in obs]
        delay_vals = [float(o.get("comm_delay_ms") or 0.0) for o in obs]
        raw_sq = sum(v * v for v in raw_vals) / len(obs)
        filt_sq = sum(v * v for v in filt_vals) / len(obs)
        summary = {
            "total_observations": len(obs),
            "raw_rmse_km": round(raw_sq ** 0.5, 3),
            "filtered_rmse_km": round(filt_sq ** 0.5, 3),
            "raw_mae_km": round(sum(raw_vals) / len(obs), 3),
            "filtered_mae_km": round(sum(filt_vals) / len(obs), 3),
            "avg_delay_ms": round(sum(delay_vals) / len(obs), 2),
        }
    else:
        summary = {
            "total_observations": 0,
            "raw_rmse_km": 0.0,
            "filtered_rmse_km": 0.0,
            "raw_mae_km": 0.0,
            "filtered_mae_km": 0.0,
            "avg_delay_ms": 0.0,
        }

    return {
        "summary": summary,
        "observations": list(reversed(obs)),
        "transmissions": txs,
        "latest_transmission": latest_tx,
    }


@app.get("/api/data-sources")
def data_sources(mode: Optional[str] = Query(default=None)):
    use_mode = mode if mode in ("demo", "live") else state["mode"]
    return engine.get_data_sources_info(use_mode)


@app.delete("/api/history")
def delete_history():
    database.clear_history()
    return {"status": "cleared"}
from datetime import datetime, timedelta, timezone
import math
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

import httpx
import numpy as np
from skyfield.api import EarthSatellite, load, wgs84

CELESTRAK_STATIONS_URL = (
    "https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=tle"
)
LIVE_CACHE_TTL_SECONDS = 300
MAX_LIVE_OBJECTS = 12


def _tle_checksum(line68: str) -> str:
    total = 0
    for ch in line68:
        if ch.isdigit():
            total += int(ch)
        elif ch == "-":
            total += 1
    return str(total % 10)


def _current_epoch_str() -> str:
    now = datetime.now(timezone.utc)
    day_of_year = now.timetuple().tm_yday
    frac = (now.hour * 3600 + now.minute * 60 + now.second) / 86400.0
    return f"{now.year % 100:02d}{day_of_year:03d}.{int(frac * 1e8):08d}"


def _build_tle(
    satnum: int,
    epoch_str: str,
    inc: float,
    raan: float,
    ecc: float,
    argp: float,
    mean_anom: float,
    mean_motion: float,
) -> Tuple[str, str]:
    ecc_str = f"{int(round(ecc * 1e7)):07d}"
    l1 = f"1 {satnum:05d}U 26001A   {epoch_str:14s}  .00001234  00000-0  12345-4 0  999"
    l2 = (
        f"2 {satnum:05d} {inc:8.4f} {raan:8.4f} {ecc_str:7s} "
        f"{argp:8.4f} {mean_anom:8.4f} {mean_motion:11.8f}00001"
    )
    return l1 + _tle_checksum(l1), l2 + _tle_checksum(l2)


def _build_demo_catalog() -> List[Dict[str, Any]]:
    epoch = _current_epoch_str()
    specs = [
        {
            "id": "OS-SAT-101",
            "name": "SENTINEL-A",
            "type": "satellite",
            "orbit_regime": "LEO",
            "color": "#38bdf8",
            "estimated_size_m": [2.2, 4.5],
            "size_uncertainty_pct": 12.0,
            "position_sigma_km": 1.1,
            "satnum": 90101,
            "tle_params": (51.64, 42.10, 0.0006, 85.0, 21.4, 15.4981),
        },
        {
            "id": "OS-SAT-102",
            "name": "SENTINEL-B",
            "type": "satellite",
            "orbit_regime": "SSO",
            "color": "#10b981",
            "estimated_size_m": [1.8, 3.4],
            "size_uncertainty_pct": 14.0,
            "position_sigma_km": 1.3,
            "satnum": 90102,
            "tle_params": (97.90, 128.40, 0.0008, 120.2, 148.5, 14.6215),
        },
        {
            "id": "OS-SAT-103",
            "name": "RELAY-SAT-3",
            "type": "satellite",
            "orbit_regime": "LEO",
            "color": "#a855f7",
            "estimated_size_m": [3.0, 5.2],
            "size_uncertainty_pct": 10.0,
            "position_sigma_km": 0.9,
            "satnum": 90103,
            "tle_params": (53.20, 210.55, 0.0004, 45.0, 285.1, 15.0630),
        },
        {
            "id": "OS-DEB-204",
            "name": "DEB-FRAG-204",
            "type": "debris",
            "orbit_regime": "LEO",
            "color": "#fb7185",
            "estimated_size_m": [0.15, 0.45],
            "size_uncertainty_pct": 38.0,
            "position_sigma_km": 2.9,
            "satnum": 90204,
            "tle_params": (51.85, 42.90, 0.0012, 86.0, 23.0, 15.4890),
        },
        {
            "id": "OS-DEB-309",
            "name": "DEB-STAGE-309",
            "type": "debris",
            "orbit_regime": "SSO",
            "color": "#f59e0b",
            "estimated_size_m": [0.80, 2.10],
            "size_uncertainty_pct": 28.0,
            "position_sigma_km": 2.4,
            "satnum": 90309,
            "tle_params": (98.15, 129.80, 0.0021, 118.4, 151.0, 14.6180),
        },
        {
            "id": "OS-DEB-412",
            "name": "DEB-SHARD-412",
            "type": "debris",
            "orbit_regime": "LEO",
            "color": "#ef4444",
            "estimated_size_m": [0.08, 0.25],
            "size_uncertainty_pct": 44.0,
            "position_sigma_km": 3.4,
            "satnum": 90412,
            "tle_params": (53.50, 211.90, 0.0015, 42.0, 290.0, 15.0510),
        },
    ]

    catalog: List[Dict[str, Any]] = []
    for item in specs:
        l1, l2 = _build_tle(item["satnum"], epoch, *item["tle_params"])
        catalog.append(
            {
                "id": item["id"],
                "name": item["name"],
                "type": item["type"],
                "orbit_regime": item["orbit_regime"],
                "color": item["color"],
                "is_simulated": True,
                "estimated_size_m": item["estimated_size_m"],
                "size_uncertainty_pct": item["size_uncertainty_pct"],
                "position_sigma_km": item["position_sigma_km"],
                "tle_line1": l1,
                "tle_line2": l2,
            }
        )
    return catalog


def _alert_level(dist_km: float, warn_km: float, crit_km: float) -> str:
    if dist_km <= crit_km:
        return "CRITICAL"
    if dist_km <= warn_km:
        return "WARNING"
    return "SAFE"


def _risk_level_from_alert(alert: str) -> str:
    if alert == "CRITICAL":
        return "HIGH"
    if alert == "WARNING":
        return "MEDIUM"
    return "LOW"


def _wrap_lon(lon: float) -> float:
    return ((lon + 180.0) % 360.0) - 180.0


def _clamp_lat(lat: float) -> float:
    return max(-89.9, min(89.9, lat))


class OrbitalEngine:
    def __init__(self) -> None:
        self._ts = load.timescale()
        self._lock = threading.Lock()
        self._demo_records = _build_demo_catalog()
        self._demo_sats: Dict[str, EarthSatellite] = {
            r["id"]: EarthSatellite(r["tle_line1"], r["tle_line2"], r["name"], self._ts)
            for r in self._demo_records
        }
        self._live_records: List[Dict[str, Any]] = []
        self._live_sats: Dict[str, EarthSatellite] = {}
        self._live_fetched_at: Optional[str] = None
        self._live_fetched_epoch: float = 0.0
        self._last_live_warning: Optional[str] = None

    def _state_at(self, sat: EarthSatellite, dt_utc: datetime) -> Dict[str, Any]:
        t = self._ts.from_datetime(dt_utc)
        geo = sat.at(t)
        pos = geo.position.km
        vel = geo.velocity.km_per_s
        sp = wgs84.subpoint(geo)
        speed = float(np.linalg.norm(vel))
        alt = float(sp.elevation.km)
        lat = float(sp.latitude.degrees)
        lon = float(sp.longitude.degrees)
        return {
            "latitude": round(lat, 4),
            "longitude": round(lon, 4),
            "altitude_km": round(max(0.0, alt), 2),
            "velocity_km_s": round(speed, 3),
            "eci_x_km": round(float(pos[0]), 3),
            "eci_y_km": round(float(pos[1]), 3),
            "eci_z_km": round(float(pos[2]), 3),
            "vx_km_s": round(float(vel[0]), 4),
            "vy_km_s": round(float(vel[1]), 4),
            "vz_km_s": round(float(vel[2]), 4),
        }

    def _serialize_records(
        self,
        records: List[Dict[str, Any]],
        sat_map: Dict[str, EarthSatellite],
        now_utc: datetime,
    ) -> List[Dict[str, Any]]:
        out: List[Dict[str, Any]] = []
        for r in records:
            sat = sat_map[r["id"]]
            st = self._state_at(sat, now_utc)
            out.append(
                {
                    "id": r["id"],
                    "name": r["name"],
                    "type": r["type"],
                    "orbit_regime": r["orbit_regime"],
                    "color": r["color"],
                    "is_simulated": r["is_simulated"],
                    "estimated_size_m": r["estimated_size_m"],
                    "size_uncertainty_pct": r["size_uncertainty_pct"],
                    "position_sigma_km": r["position_sigma_km"],
                    "current_state": st,
                }
            )
        return out

    def _fetch_live_tle(self) -> Tuple[List[Dict[str, Any]], Dict[str, EarthSatellite]]:
        with httpx.Client(timeout=8.0, follow_redirects=True) as client:
            resp = client.get(CELESTRAK_STATIONS_URL)
            resp.raise_for_status()
            lines = [ln.strip() for ln in resp.text.splitlines() if ln.strip()]

        records: List[Dict[str, Any]] = []
        sat_map: Dict[str, EarthSatellite] = {}
        palette = ["#38bdf8", "#22d3ee", "#10b981", "#a855f7", "#14b8a6", "#60a5fa"]

        idx = 0
        while idx + 2 < len(lines) and len(records) < MAX_LIVE_OBJECTS:
            name, l1, l2 = lines[idx], lines[idx + 1], lines[idx + 2]
            if l1.startswith("1 ") and l2.startswith("2 "):
                satnum = l1[2:7].strip() or str(idx)
                obj_id = f"NORAD-{satnum}"
                sat = EarthSatellite(l1, l2, name, self._ts)
                records.append(
                    {
                        "id": obj_id,
                        "name": name,
                        "type": "satellite",
                        "orbit_regime": "LEO",
                        "color": palette[len(records) % len(palette)],
                        "is_simulated": False,
                        "estimated_size_m": None,
                        "size_uncertainty_pct": None,
                        "position_sigma_km": 1.5,
                        "tle_line1": l1,
                        "tle_line2": l2,
                    }
                )
                sat_map[obj_id] = sat
                idx += 3
            else:
                idx += 1

        if not records:
            raise ValueError("No valid TLE entries parsed from CelesTrak response.")
        return records, sat_map

    def _ensure_live_cache(self, force: bool = False) -> Tuple[bool, Optional[str]]:
        now_epoch = time.time()
        with self._lock:
            is_fresh = (
                bool(self._live_records)
                and (now_epoch - self._live_fetched_epoch) < LIVE_CACHE_TTL_SECONDS
            )
            if is_fresh and not force:
                return True, None

        try:
            records, sat_map = self._fetch_live_tle()
            fetched_at = datetime.now(timezone.utc).isoformat()
            with self._lock:
                self._live_records = records
                self._live_sats = sat_map
                self._live_fetched_at = fetched_at
                self._live_fetched_epoch = time.time()
                self._last_live_warning = None
            return True, None
        except Exception as exc:
            msg = f"CelesTrak live feed unavailable ({exc})."
            with self._lock:
                self._last_live_warning = msg
                if self._live_records:
                    return True, f"{msg} Showing cached live TLE data."
            return False, f"{msg} Falling back to offline synthetic demo catalog."

    def get_catalog(self, mode: str = "demo", force_refresh: bool = False) -> Dict[str, Any]:
        now_utc = datetime.now(timezone.utc)
        req_mode = "live" if mode == "live" else "demo"

        if req_mode == "live":
            ok, warn = self._ensure_live_cache(force=force_refresh)
            if ok:
                with self._lock:
                    records = list(self._live_records)
                    sat_map = dict(self._live_sats)
                    fetched_at = self._live_fetched_at or now_utc.isoformat()
                    age = max(0, int(time.time() - self._live_fetched_epoch))
                return {
                    "mode": req_mode,
                    "effective_mode": "live",
                    "source": "CelesTrak Public TLE Feed (stations)",
                    "fetched_at": fetched_at,
                    "cache_age_seconds": age,
                    "warning": warn,
                    "objects": self._serialize_records(records, sat_map, now_utc),
                }
            return {
                "mode": req_mode,
                "effective_mode": "demo",
                "source": "Offline Synthetic Demo Catalog (Fallback)",
                "fetched_at": now_utc.isoformat(),
                "cache_age_seconds": 0,
                "warning": warn,
                "objects": self._serialize_records(
                    self._demo_records, self._demo_sats, now_utc
                ),
            }

        return {
            "mode": "demo",
            "effective_mode": "demo",
            "source": "Offline Synthetic Demo Catalog",
            "fetched_at": now_utc.isoformat(),
            "cache_age_seconds": 0,
            "warning": None,
            "objects": self._serialize_records(
                self._demo_records, self._demo_sats, now_utc
            ),
        }

    def _get_sat_and_record(
        self, object_id: str, mode: str
    ) -> Tuple[Optional[Dict[str, Any]], Optional[EarthSatellite], str, Optional[str]]:
        cat = self.get_catalog(mode)
        eff = cat["effective_mode"]
        warn = cat["warning"]
        with self._lock:
            records = self._live_records if eff == "live" else self._demo_records
            sat_map = self._live_sats if eff == "live" else self._demo_sats
            for r in records:
                if r["id"] == object_id:
                    return r, sat_map[object_id], eff, warn
        return None, None, eff, warn

    def get_object_trajectory(
        self, object_id: str, mode: str = "demo", hours: float = 2.0, steps: int = 48
    ) -> Optional[Dict[str, Any]]:
        rec, sat, eff, warn = self._get_sat_and_record(object_id, mode)
        if not rec or not sat:
            return None

        hours = max(0.25, min(float(hours), 12.0))
        steps = max(12, min(int(steps), 120))
        now_utc = datetime.now(timezone.utc)
        current_state = self._state_at(sat, now_utc)

        trajectory: List[Dict[str, Any]] = []
        dt_step_sec = (hours * 3600.0) / max(1, steps - 1)
        for i in range(steps):
            t_dt = now_utc + timedelta(seconds=i * dt_step_sec)
            st = self._state_at(sat, t_dt)
            trajectory.append(
                {
                    "timestamp": t_dt.isoformat(),
                    "latitude": st["latitude"],
                    "longitude": st["longitude"],
                    "altitude_km": st["altitude_km"],
                    "velocity_km_s": st["velocity_km_s"],
                }
            )

        obj_payload = {
            "id": rec["id"],
            "name": rec["name"],
            "type": rec["type"],
            "orbit_regime": rec["orbit_regime"],
            "color": rec["color"],
            "is_simulated": rec["is_simulated"],
            "estimated_size_m": rec["estimated_size_m"],
            "size_uncertainty_pct": rec["size_uncertainty_pct"],
            "position_sigma_km": rec["position_sigma_km"],
            "current_state": current_state,
        }

        note = (
            "Synthetic orbital elements propagated via Skyfield SGP4 for demonstration."
            if rec["is_simulated"]
            else "Live CelesTrak TLE propagated via Skyfield SGP4. Physical size is unavailable in TLE data."
        )
        return {
            "object": obj_payload,
            "trajectory": trajectory,
            "mode": mode,
            "effective_mode": eff,
            "source": (
                "CelesTrak Public TLE Feed (stations)"
                if eff == "live"
                else "Offline Synthetic Demo Catalog"
            ),
            "warning": warn,
            "note": note,
        }

    def _build_approach_profile(
        self,
        tca_utc: datetime,
        min_distance_km: float,
        sat_tca_pos: Dict[str, Any],
        sat_vel_km_s: float,
        deb_vel_km_s: float,
        rel_vel_km_s: float,
        warn_km: float,
        crit_km: float,
        half_window_sec: float = 15.0,
        profile_steps: int = 61,
    ) -> List[Dict[str, Any]]:
        vs = max(1.0, float(sat_vel_km_s))
        vd = max(1.0, float(deb_vel_km_s))
        vr_target = max(0.5, float(rel_vel_km_s))

        cos_dt = (vs * vs + vd * vd - vr_target * vr_target) / (2.0 * vs * vd)
        cos_dt = max(-0.985, min(0.985, cos_dt))
        delta_theta = math.acos(cos_dt)

        # Satellite track tilted slightly upward (left-to-right); debris crosses downward-left
        theta_s = math.radians(12.0)
        theta_d = theta_s + delta_theta

        vs_vec = np.array([vs * math.cos(theta_s), vs * math.sin(theta_s)])
        vd_vec = np.array([vd * math.cos(theta_d), vd * math.sin(theta_d)])
        v_rel_vec = vd_vec - vs_vec
        v_rel_mag = float(np.linalg.norm(v_rel_vec))
        if v_rel_mag < 1e-6:
            v_rel_vec = np.array([0.0, vr_target])
            v_rel_mag = vr_target

        perp = np.array([-v_rel_vec[1], v_rel_vec[0]]) / v_rel_mag
        sat_p0 = -0.5 * min_distance_km * perp
        deb_p0 = 0.5 * min_distance_km * perp

        base_lat = sat_tca_pos["latitude"]
        base_lon = sat_tca_pos["longitude"]
        base_alt = sat_tca_pos["altitude_km"]
        deg_per_km = 1.0 / 111.32

        profile: List[Dict[str, Any]] = []
        for i in range(profile_steps):
            frac = i / max(1, profile_steps - 1)
            t_off = -half_window_sec + (2.0 * half_window_sec) * frac
            p_sat = sat_p0 + vs_vec * t_off
            p_deb = deb_p0 + vd_vec * t_off
            rel = p_deb - p_sat
            dist = float(np.linalg.norm(rel))

            sat_lat = _clamp_lat(base_lat + p_sat[1] * deg_per_km)
            sat_lon = _wrap_lon(
                base_lon + p_sat[0] * deg_per_km / max(0.25, math.cos(math.radians(base_lat)))
            )
            deb_lat = _clamp_lat(base_lat + p_deb[1] * deg_per_km)
            deb_lon = _wrap_lon(
                base_lon + p_deb[0] * deg_per_km / max(0.25, math.cos(math.radians(base_lat)))
            )
            deb_alt = max(120.0, base_alt + 0.85 * math.sin(t_off * 0.08) + min_distance_km * 0.15)

            profile.append(
                {
                    "t_offset_sec": round(t_off, 2),
                    "time_utc": (tca_utc + timedelta(seconds=t_off)).isoformat(),
                    "distance_km": round(dist, 2),
                    "sat_x_km": round(float(p_sat[0]), 2),
                    "sat_y_km": round(float(p_sat[1]), 2),
                    "deb_x_km": round(float(p_deb[0]), 2),
                    "deb_y_km": round(float(p_deb[1]), 2),
                    "rel_x_km": round(float(rel[0]), 2),
                    "rel_y_km": round(float(rel[1]), 2),
                    "sat_lat": round(sat_lat, 4),
                    "sat_lon": round(sat_lon, 4),
                    "sat_alt_km": round(base_alt, 2),
                    "sat_vel_km_s": round(vs, 3),
                    "deb_lat": round(deb_lat, 4),
                    "deb_lon": round(deb_lon, 4),
                    "deb_alt_km": round(deb_alt, 2),
                    "deb_vel_km_s": round(vd, 3),
                    "rel_vel_km_s": round(v_rel_mag, 3),
                    "alert_level": _alert_level(dist, warn_km, crit_km),
                }
            )
        return profile

    def screen_conjunctions(
        self,
        mode: str = "demo",
        horizon_hours: float = 6.0,
        steps: int = 72,
        scenario: str = "standard",
        warning_threshold_km: float = 50.0,
        critical_threshold_km: float = 15.0,
    ) -> Dict[str, Any]:
        horizon_hours = max(0.5, min(float(horizon_hours), 24.0))
        steps = max(24, min(int(steps), 144))
        warn_km = max(2.0, float(warning_threshold_km))
        crit_km = max(0.5, min(float(critical_threshold_km), warn_km - 0.5))

        cat = self.get_catalog(mode)
        eff = cat["effective_mode"]
        warn_msg = cat["warning"]
        now_utc = datetime.now(timezone.utc)

        with self._lock:
            records = list(self._live_records if eff == "live" else self._demo_records)
            sat_map = dict(self._live_sats if eff == "live" else self._demo_sats)

        # Build discrete time grid
        dt_step_sec = (horizon_hours * 3600.0) / max(1, steps - 1)
        time_grid = [now_utc + timedelta(seconds=i * dt_step_sec) for i in range(steps)]
        t_sky = t_sky = self._ts.from_datetimes(time_grid)

        # Precompute ECI pos & vel arrays for all objects
        pos_cache: Dict[str, np.ndarray] = {}
        vel_cache: Dict[str, np.ndarray] = {}
        for r in records:
            geo = sat_map[r["id"]].at(t_sky)
            pos_cache[r["id"]] = geo.position.km.T  # (steps, 3)
            vel_cache[r["id"]] = geo.velocity.km_per_s.T  # (steps, 3)

        events: List[Dict[str, Any]] = []
        sat_records = [r for r in records if r["type"] == "satellite"]
        deb_records = [r for r in records if r["type"] == "debris"]
        pairs_to_check: List[Tuple[Dict[str, Any], Dict[str, Any]]] = []

        if deb_records:
            for s in sat_records:
                for d in deb_records:
                    pairs_to_check.append((s, d))
        else:
            for i in range(len(records)):
                for j in range(i + 1, min(len(records), i + 5)):
                    pairs_to_check.append((records[i], records[j]))

        for p_rec, s_rec in pairs_to_check:
            diff_pos = pos_cache[s_rec["id"]] - pos_cache[p_rec["id"]]
            dists = np.linalg.norm(diff_pos, axis=1)
            min_idx = int(np.argmin(dists))
            min_dist = float(dists[min_idx])
            if eff == "live" and min_dist < 0.1:
                continue  # Skip docked modules sharing identical TLE (e.g., ISS & POISK)
            tca_dt = time_grid[min_idx]
            p_state = self._state_at(sat_map[p_rec["id"]], tca_dt)
            s_state = self._state_at(sat_map[s_rec["id"]], tca_dt)
            rel_vel = float(
                np.linalg.norm(vel_cache[s_rec["id"]][min_idx] - vel_cache[p_rec["id"]][min_idx])
            )
            combined_sigma = round(
                math.hypot(p_rec["position_sigma_km"], s_rec["position_sigma_km"]), 2
            )
            alert = _alert_level(min_dist, warn_km, crit_km)
            risk = _risk_level_from_alert(alert)
            time_to_tca_sec = max(0, int((tca_dt - now_utc).total_seconds()))

            half_win = 15.0 if min_dist <= 80.0 else min(120.0, max(20.0, min_dist * 0.25 / max(rel_vel, 1.0)))
            profile = self._build_approach_profile(
                tca_utc=tca_dt,
                min_distance_km=min_dist,
                sat_tca_pos=p_state,
                sat_vel_km_s=p_state["velocity_km_s"],
                deb_vel_km_s=s_state["velocity_km_s"],
                rel_vel_km_s=rel_vel,
                warn_km=warn_km,
                crit_km=crit_km,
                half_window_sec=half_win,
                profile_steps=61,
            )

            events.append(
                {
                    "pair_id": f"{p_rec['id']}__{s_rec['id']}",
                    "primary_id": p_rec["id"],
                    "primary_name": p_rec["name"],
                    "primary_type": p_rec["type"],
                    "primary_position": {
                        "latitude": p_state["latitude"],
                        "longitude": p_state["longitude"],
                        "altitude_km": p_state["altitude_km"],
                    },
                    "primary_velocity_km_s": p_state["velocity_km_s"],
                    "secondary_id": s_rec["id"],
                    "secondary_name": s_rec["name"],
                    "secondary_type": s_rec["type"],
                    "secondary_position": {
                        "latitude": s_state["latitude"],
                        "longitude": s_state["longitude"],
                        "altitude_km": s_state["altitude_km"],
                    },
                    "secondary_velocity_km_s": s_state["velocity_km_s"],
                    "relative_velocity_km_s": round(rel_vel, 3),
                    "min_distance_km": round(min_dist, 2),
                    "combined_sigma_km": combined_sigma,
                    "tca_utc": tca_dt.isoformat(),
                    "time_to_tca_seconds": time_to_tca_sec,
                    "time_to_tca_minutes": round(time_to_tca_sec / 60.0, 1),
                    "risk_level": risk,
                    "alert_status": alert,
                    "debris_size_range_m": s_rec["estimated_size_m"],
                    "is_synthetic_scenario": False,
                    "explanation": (
                        f"SGP4 discrete-step screening ({steps} steps over {horizon_hours}h) found minimum "
                        f"separation of {min_dist:.2f} km at relative speed {rel_vel:.2f} km/s."
                    ),
                    "approach_profile": profile,
                }
            )

        # Inject controlled synthetic close-approach scenarios using active catalog satellite
        if scenario in ("medium_risk_demo", "high_risk_demo") and records:
            primary_rec = sat_records[0] if sat_records else records[0]
            if scenario == "high_risk_demo":
                deb_rec = (
                    deb_records[0]
                    if deb_records
                    else {
                        "id": "SIM-DEB-ALPHA",
                        "name": "SIM-DEBRIS-ALPHA",
                        "type": "debris",
                        "estimated_size_m": [0.15, 0.45],
                        "position_sigma_km": 2.8,
                    }
                )
                tca_dt = now_utc + timedelta(minutes=18)
                min_dist = 2.4
                deb_vel = 7.74
                rel_vel = 10.92
                half_win = 14.0
                label = "Critical Collision Approach Scenario (Simulated)"
            else:
                deb_rec = (
                    deb_records[1]
                    if len(deb_records) > 1
                    else (
                        deb_records[0]
                        if deb_records
                        else {
                            "id": "SIM-DEB-BETA",
                            "name": "SIM-DEBRIS-BETA",
                            "type": "debris",
                            "estimated_size_m": [0.80, 1.90],
                            "position_sigma_km": 2.5,
                        }
                    )
                )
                tca_dt = now_utc + timedelta(minutes=32)
                min_dist = 18.5
                deb_vel = 7.62
                rel_vel = 8.45
                half_win = 18.0
                label = "Warning Close-Approach Scenario (Simulated)"

            p_state = self._state_at(sat_map[primary_rec["id"]], tca_dt)
            profile = self._build_approach_profile(
                tca_utc=tca_dt,
                min_distance_km=min_dist,
                sat_tca_pos=p_state,
                sat_vel_km_s=p_state["velocity_km_s"],
                deb_vel_km_s=deb_vel,
                rel_vel_km_s=rel_vel,
                warn_km=warn_km,
                crit_km=crit_km,
                half_window_sec=half_win,
                profile_steps=61,
            )
            mid_pt = profile[len(profile) // 2]
            alert = _alert_level(min_dist, warn_km, crit_km)
            risk = _risk_level_from_alert(alert)
            time_to_tca_sec = max(0, int((tca_dt - now_utc).total_seconds()))

            # Replace matching pair if already present
            pair_id = f"SIM__{primary_rec['id']}__{deb_rec['id']}"
            events.append(
                {
                    "pair_id": pair_id,
                    "primary_id": primary_rec["id"],
                    "primary_name": primary_rec["name"],
                    "primary_type": primary_rec["type"],
                    "primary_position": {
                        "latitude": p_state["latitude"],
                        "longitude": p_state["longitude"],
                        "altitude_km": p_state["altitude_km"],
                    },
                    "primary_velocity_km_s": p_state["velocity_km_s"],
                    "secondary_id": deb_rec["id"],
                    "secondary_name": deb_rec["name"],
                    "secondary_type": "debris",
                    "secondary_position": {
                        "latitude": mid_pt["deb_lat"],
                        "longitude": mid_pt["deb_lon"],
                        "altitude_km": mid_pt["deb_alt_km"],
                    },
                    "secondary_velocity_km_s": round(deb_vel, 3),
                    "relative_velocity_km_s": round(mid_pt["rel_vel_km_s"], 3),
                    "min_distance_km": round(min_dist, 2),
                    "combined_sigma_km": round(
                        math.hypot(primary_rec["position_sigma_km"], deb_rec["position_sigma_km"]),
                        2,
                    ),
                    "tca_utc": tca_dt.isoformat(),
                    "time_to_tca_seconds": time_to_tca_sec,
                    "time_to_tca_minutes": round(time_to_tca_sec / 60.0, 1),
                    "risk_level": risk,
                    "alert_status": alert,
                    "debris_size_range_m": deb_rec["estimated_size_m"],
                    "is_synthetic_scenario": True,
                    "explanation": (
                        f"{label}: uses {primary_rec['name']} real/active SGP4 state at TCA with a simulated "
                        f"crossing debris trajectory reaching {min_dist:.2f} km separation at {mid_pt['rel_vel_km_s']:.2f} km/s relative velocity."
                    ),
                    "approach_profile": profile,
                }
            )

        events.sort(key=lambda e: e["min_distance_km"])
        high_count = sum(1 for e in events if e["risk_level"] == "HIGH")
        med_count = sum(1 for e in events if e["risk_level"] == "MEDIUM")
        low_count = sum(1 for e in events if e["risk_level"] == "LOW")
        active_alert = "SAFE"
        if any(e["alert_status"] == "CRITICAL" for e in events):
            active_alert = "CRITICAL"
        elif any(e["alert_status"] == "WARNING" for e in events):
            active_alert = "WARNING"

        return {
            "mode": mode,
            "effective_mode": eff,
            "scenario": scenario,
            "screened_at": now_utc.isoformat(),
            "horizon_hours": horizon_hours,
            "steps": steps,
            "warning_threshold_km": warn_km,
            "critical_threshold_km": crit_km,
            "warning": warn_msg,
            "summary": {
                "total_pairs": len(events),
                "high_risk": high_count,
                "medium_risk": med_count,
                "low_risk": low_count,
                "active_alert_level": active_alert,
            },
            "events": events,
            "disclaimer": "Demonstration & educational screening only. Not intended for operational collision avoidance.",
        }

    def simulate_noisy_observations(
        self,
        object_id: str,
        mode: str = "demo",
        num_points: int = 16,
        position_noise_km: float = 2.5,
        size_uncertainty_pct: float = 25.0,
    ) -> Optional[Dict[str, Any]]:
        rec, sat, eff, warn = self._get_sat_and_record(object_id, mode)
        if not rec or not sat:
            return None

        num_points = max(4, min(int(num_points), 60))
        position_noise_km = max(0.1, min(float(position_noise_km), 25.0))
        size_uncertainty_pct = max(0.0, min(float(size_uncertainty_pct), 80.0))

        rng = np.random.default_rng()
        now_utc = datetime.now(timezone.utc)
        alpha = 0.35
        filtered_err = None
        rows: List[Dict[str, Any]] = []

        for i in range(num_points):
            t_dt = now_utc + timedelta(seconds=i * 30)
            noise_vec = rng.normal(0.0, position_noise_km / math.sqrt(3.0), size=3)
            raw_err = float(np.linalg.norm(noise_vec))
            if filtered_err is None:
                filtered_err = raw_err * 0.72
            else:
                filtered_err = alpha * raw_err + (1.0 - alpha) * filtered_err * 0.85

            comm_delay = max(25.0, float(rng.normal(135.0, 28.0)))
            rows.append(
                {
                    "timestamp": t_dt.isoformat(),
                    "object_id": rec["id"],
                    "object_name": rec["name"],
                    "mode": eff,
                    "raw_error_km": round(raw_err, 3),
                    "filtered_error_km": round(filtered_err, 3),
                    "size_uncertainty_pct": (
                        round(float(max(1.0, rng.normal(size_uncertainty_pct, 3.0))), 1)
                        if rec["is_simulated"]
                        else round(size_uncertainty_pct, 1)
                    ),
                    "comm_delay_ms": round(comm_delay, 2),
                }
            )

        raw_arr = np.array([r["raw_error_km"] for r in rows])
        filt_arr = np.array([r["filtered_error_km"] for r in rows])
        return {
            "object_id": rec["id"],
            "object_name": rec["name"],
            "mode": eff,
            "warning": warn,
            "metrics": {
                "raw_rmse_km": round(float(np.sqrt(np.mean(raw_arr ** 2))), 3),
                "filtered_rmse_km": round(float(np.sqrt(np.mean(filt_arr ** 2))), 3),
                "raw_mae_km": round(float(np.mean(raw_arr)), 3),
                "filtered_mae_km": round(float(np.mean(filt_arr)), 3),
            },
            "observations": rows,
        }

    def get_data_sources_info(self, active_mode: str = "demo") -> Dict[str, Any]:
        cat = self.get_catalog(active_mode)
        return {
            "active_mode": active_mode,
            "effective_mode": cat["effective_mode"],
            "active_source": cat["source"],
            "status": "live" if (cat["effective_mode"] == "live" and not cat["warning"]) else ("stale_or_fallback" if active_mode == "live" else "demo"),
            "last_updated_utc": cat["fetched_at"],
            "cache_age_seconds": cat["cache_age_seconds"],
            "warning": cat["warning"],
            "sources": [
                {
                    "name": "Offline Synthetic Demo Catalog",
                    "type": "Local TLE Simulation",
                    "url": "Internal (orbital_engine.py)",
                    "api_key_required": False,
                    "notes": "6 synthetic objects (3 satellites, 3 debris) with valid SGP4 checksums and simulated size uncertainty.",
                },
                {
                    "name": "CelesTrak Public TLE Feed (Space Stations)",
                    "type": "Public Orbital Elements",
                    "url": CELESTRAK_STATIONS_URL,
                    "api_key_required": False,
                    "notes": "Up to 12 active stations cached for 5 minutes. Physical object sizes are not present in TLE data.",
                },
            ],
            "limitations": [
                "TLE/SGP4 propagation degrades over multi-day horizons and does not capture sudden maneuvers.",
                "Physical debris diameter and mass are unavailable in standard public TLE feeds.",
                "Ground station telemetry, sensor noise, and close-approach injection scenarios are simulated for demonstration.",
            ],
        }
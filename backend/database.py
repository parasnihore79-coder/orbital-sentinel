from datetime import datetime, timezone
from pathlib import Path
import sqlite3
from typing import Any, Dict, List, Optional

DB_PATH = Path(__file__).resolve().parent / "orbital_sentinel.db"

OBS_TABLE_SQL = """
CREATE TABLE IF NOT EXISTS observations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    timestamp TEXT NOT NULL,
    object_id TEXT NOT NULL,
    object_name TEXT NOT NULL,
    mode TEXT NOT NULL,
    raw_error_km REAL NOT NULL,
    filtered_error_km REAL NOT NULL,
    size_uncertainty_pct REAL,
    comm_delay_ms REAL NOT NULL
)
"""

TX_TABLE_SQL = """
CREATE TABLE IF NOT EXISTS transmissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    timestamp TEXT NOT NULL,
    object_id TEXT NOT NULL,
    object_name TEXT NOT NULL,
    station_name TEXT NOT NULL DEFAULT 'Indore Station',
    packets_sent INTEGER NOT NULL,
    packets_received INTEGER NOT NULL,
    packets_lost INTEGER NOT NULL,
    packet_loss_pct REAL NOT NULL,
    avg_latency_ms REAL NOT NULL,
    status TEXT NOT NULL,
    event_note TEXT
)
"""

REQUIRED_OBS_COLS = {
    "id",
    "timestamp",
    "object_id",
    "object_name",
    "mode",
    "raw_error_km",
    "filtered_error_km",
    "size_uncertainty_pct",
    "comm_delay_ms",
}

REQUIRED_TX_BASE_COLS = {
    "id",
    "timestamp",
    "object_id",
    "object_name",
    "packets_sent",
    "packets_received",
    "packets_lost",
    "packet_loss_pct",
    "avg_latency_ms",
    "status",
    "event_note",
}


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH))
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    stamp = int(datetime.now(timezone.utc).timestamp())
    with _connect() as conn:
        conn.execute(OBS_TABLE_SQL)
        obs_cols = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(observations)").fetchall()
        }
        if obs_cols and not REQUIRED_OBS_COLS.issubset(obs_cols):
            conn.execute(f"ALTER TABLE observations RENAME TO observations_legacy_{stamp}")
            conn.execute(OBS_TABLE_SQL)

        conn.execute(TX_TABLE_SQL)
        tx_cols = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(transmissions)").fetchall()
        }
        if tx_cols and not REQUIRED_TX_BASE_COLS.issubset(tx_cols):
            conn.execute(f"ALTER TABLE transmissions RENAME TO transmissions_legacy_{stamp}")
            conn.execute(TX_TABLE_SQL)
        elif "station_name" not in tx_cols:
            conn.execute(
                "ALTER TABLE transmissions ADD COLUMN station_name TEXT NOT NULL DEFAULT 'Indore Station'"
            )
        conn.commit()


def save_observations(rows: List[Dict[str, Any]]) -> None:
    if not rows:
        return
    with _connect() as conn:
        conn.executemany(
            """
            INSERT INTO observations (
                timestamp, object_id, object_name, mode,
                raw_error_km, filtered_error_km, size_uncertainty_pct, comm_delay_ms
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    r["timestamp"],
                    r["object_id"],
                    r["object_name"],
                    r["mode"],
                    float(r["raw_error_km"]),
                    float(r["filtered_error_km"]),
                    r.get("size_uncertainty_pct"),
                    float(r["comm_delay_ms"]),
                )
                for r in rows
            ],
        )
        conn.commit()


def save_transmission(record: Dict[str, Any]) -> Dict[str, Any]:
    ts = record.get("timestamp") or datetime.now(timezone.utc).isoformat()
    with _connect() as conn:
        cur = conn.execute(
            """
            INSERT INTO transmissions (
                timestamp, object_id, object_name, station_name,
                packets_sent, packets_received, packets_lost,
                packet_loss_pct, avg_latency_ms, status, event_note
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                ts,
                record["object_id"],
                record["object_name"],
                record.get("station_name", "Indore Station"),
                int(record["packets_sent"]),
                int(record["packets_received"]),
                int(record["packets_lost"]),
                float(record["packet_loss_pct"]),
                float(record["avg_latency_ms"]),
                record["status"],
                record.get("event_note", ""),
            ),
        )
        conn.commit()
        row = conn.execute(
            "SELECT * FROM transmissions WHERE id = ?", (cur.lastrowid,)
        ).fetchone()
    return dict(row) if row else {**record, "timestamp": ts}


def get_observations(limit: int = 50) -> List[Dict[str, Any]]:
    with _connect() as conn:
        rows = conn.execute(
            "SELECT * FROM observations ORDER BY id DESC LIMIT ?", (max(1, limit),)
        ).fetchall()
    return [dict(r) for r in rows]


def get_transmissions(limit: int = 30) -> List[Dict[str, Any]]:
    with _connect() as conn:
        rows = conn.execute(
            "SELECT * FROM transmissions ORDER BY id DESC LIMIT ?", (max(1, limit),)
        ).fetchall()
    return [dict(r) for r in rows]


def get_latest_transmission() -> Optional[Dict[str, Any]]:
    with _connect() as conn:
        row = conn.execute(
            "SELECT * FROM transmissions ORDER BY id DESC LIMIT 1"
        ).fetchone()
    return dict(row) if row else None


def clear_history() -> None:
    with _connect() as conn:
        conn.execute("DELETE FROM observations")
        conn.execute("DELETE FROM transmissions")
        conn.commit()
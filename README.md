# Orbital Sentinel

Simulated satellite tracking, 3D orbital visualization, conjunction close-approach illustration, proximity alert monitoring, and ground-station link simulation.

> **Disclaimer:** For demonstration and educational use only. Not intended for operational satellite collision avoidance.

## Run Locally (Windows PowerShell)

**Terminal 1 — Backend (FastAPI):**
```powershell
cd D:\orbital-sentinel\backend
D:\orbital-sentinel\venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000 --reload
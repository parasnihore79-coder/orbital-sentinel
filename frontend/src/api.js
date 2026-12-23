const API_BASE = import.meta.env.VITE_API_BASE || "http://127.0.0.1:8000";

async function request(path, options = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const errBody = await res.json();
      detail = errBody.detail || detail;
    } catch {
      // ignore non-JSON body
    }
    throw new Error(detail);
  }
  return res.json();
}

export const api = {
  health: () => request("/api/health"),
  setMode: (mode) =>
    request("/api/mode", { method: "POST", body: JSON.stringify({ mode }) }),
  getObjects: (mode = "demo", refresh = false) =>
    request(`/api/objects?mode=${encodeURIComponent(mode)}&refresh=${refresh ? "true" : "false"}`),
  getObjectDetails: (id, mode = "demo", hours = 2.0, steps = 48) =>
    request(
      `/api/objects/${encodeURIComponent(id)}?mode=${encodeURIComponent(mode)}&hours=${hours}&steps=${steps}`
    ),
  screenConjunctions: (payload) =>
    request("/api/conjunction/screen", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  simulateNoise: (payload) =>
    request("/api/simulate/noise", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  transmitGroundStation: (payload) =>
    request("/api/ground-station/transmit", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getObservations: (limit = 50) => request(`/api/observations?limit=${limit}`),
  getAnalytics: () => request("/api/analytics"),
  getDataSources: (mode = "demo") =>
    request(`/api/data-sources?mode=${encodeURIComponent(mode)}`),
  clearHistory: () => request("/api/history", { method: "DELETE" }),
};
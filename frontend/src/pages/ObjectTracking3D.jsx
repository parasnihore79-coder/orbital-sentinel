import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArcGisMapServerImageryProvider,
  Cartesian2,
  Cartesian3,
  Color,
  HeightReference,
  ImageryLayer,
  LabelStyle,
  TileMapServiceImageryProvider,
  VerticalOrigin,
  buildModuleUrl,
} from "cesium";
import { Entity, LabelGraphics, PointGraphics, PolylineGraphics, Viewer } from "resium";
import { AlertTriangle } from "lucide-react";
import { api } from "../api";

export default function ObjectTracking3D({
  catalog,
  screening,
  groundStation,
  mode,
  loading,
  onOpenSimulator,
}) {
  const objects = catalog?.objects || [];
  const viewerRef = useRef(null);
  const [selectedId, setSelectedId] = useState(null);
  const [details, setDetails] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [showLabels, setShowLabels] = useState(true);
  const [dayNightMode, setDayNightMode] = useState(false);
  const filteredObjects = useMemo(() => {
    if (typeFilter === "all") return objects;
    return objects.filter((o) => o.type === typeFilter);
  }, [objects, typeFilter]);

  useEffect(() => {
    if (!selectedId && filteredObjects.length > 0) {
      setSelectedId(filteredObjects[0].id);
    } else if (
      selectedId &&
      objects.length > 0 &&
      !objects.some((o) => o.id === selectedId)
    ) {
      setSelectedId(objects[0].id);
    }
  }, [objects, filteredObjects, selectedId]);

  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    (async () => {
      setDetailLoading(true);
      setDetailError("");
      try {
        const res = await api.getObjectDetails(selectedId, mode, 2.0, 48);
        if (!active) return;
        setDetails(res);
      } catch (err) {
        if (!active) return;
        setDetailError(err.message || "Failed to fetch trajectory details.");
        setDetails(null);
      } finally {
        if (active) setDetailLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [selectedId, mode]);

  // Configure clean, high-contrast Earth via useRef/useEffect (no invalid onMount prop)
  useEffect(() => {
    let cancelled = false;
    const viewer = viewerRef.current?.cesiumElement;
    if (!viewer || viewer.isDestroyed()) return;

    const scene = viewer.scene;
    scene.backgroundColor = Color.fromCssColorString("#02050f");
    scene.globe.baseColor = Color.fromCssColorString("#0b2a4a");
    scene.globe.showGroundAtmosphere = true;
    scene.globe.enableLighting = dayNightMode;
    scene.globe.atmosphereSaturationShift = 0.14;
    scene.globe.atmosphereBrightnessShift = 0.08;
    if (scene.skyAtmosphere) {
      scene.skyAtmosphere.show = true;
      scene.skyAtmosphere.hueShift = -0.02;
      scene.skyAtmosphere.saturationShift = 0.16;
      scene.skyAtmosphere.brightnessShift = 0.12;
    }
    if (scene.skyBox) {
      scene.skyBox.show = true;
    }
    if (scene.fog) {
      scene.fog.enabled = false;
    }
    scene.requestRenderMode = true;
    scene.maximumRenderTimeChange = 0.5;

    // Load offline NaturalEarthII base immediately, then upgrade to public ArcGIS imagery if online
    if (viewer.imageryLayers.length === 0) {
      let offlineLayer = null;
      try {
        offlineLayer = ImageryLayer.fromProviderAsync(
          TileMapServiceImageryProvider.fromUrl(buildModuleUrl("Assets/Textures/NaturalEarthII"))
        );
        viewer.imageryLayers.add(offlineLayer);
      } catch {
        // leave default globe surface color
      }

      ArcGisMapServerImageryProvider.fromUrl(
        "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer"
      )
        .then((provider) => {
          if (cancelled || viewer.isDestroyed()) return;
          viewer.imageryLayers.addImageryProvider(provider);
          if (offlineLayer) offlineLayer.show = false;
          scene.requestRender();
        })
        .catch(() => {
          // Offline mode safely stays on NaturalEarthII
        });
    }

    scene.requestRender();
    return () => {
      cancelled = true;
    };
  }, [dayNightMode]);

  useEffect(() => {
    const viewer = viewerRef.current?.cesiumElement;
    if (viewer && !viewer.isDestroyed() && viewer.scene) {
      viewer.scene.requestRender();
    }
  }, [filteredObjects, details, showLabels, selectedId, groundStation, screening]);

  const trajectoryPositions = useMemo(() => {
    if (!details?.trajectory?.length) return [];
    return details.trajectory.map((pt) =>
      Cartesian3.fromDegrees(pt.longitude, pt.latitude, pt.altitude_km * 1000)
    );
  }, [details]);

  const selectedObj = details?.object || objects.find((o) => o.id === selectedId);
  const labelOffset = useMemo(() => new Cartesian2(0, -14), []);

  const topAlert = screening?.events?.[0];
  const hasAlert = topAlert && topAlert.alert_status !== "SAFE";

  const gsPos = groundStation
    ? Cartesian3.fromDegrees(groundStation.longitude, groundStation.latitude, 0)
    : null;
  const selPos = selectedObj
    ? Cartesian3.fromDegrees(
        selectedObj.current_state.longitude,
        selectedObj.current_state.latitude,
        selectedObj.current_state.altitude_km * 1000
      )
    : null;

  return (
    <>
      <div
        className="card accent-cyan"
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 12,
        }}
      >
        <div>
          <div className="card-title">Active Catalog: {catalog?.source || "Loading..."}</div>
          <div className="muted">
            UTC: <span className="mono">{catalog?.fetched_at || "N/A"}</span>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className={`btn ${typeFilter === "all" ? "btn-primary" : ""}`}
            onClick={() => setTypeFilter("all")}
          >
            All ({objects.length})
          </button>
          <button
            type="button"
            className={`btn ${typeFilter === "satellite" ? "btn-primary" : ""}`}
            onClick={() => setTypeFilter("satellite")}
          >
            Satellites
          </button>
          <button
            type="button"
            className={`btn ${typeFilter === "debris" ? "btn-primary" : ""}`}
            onClick={() => setTypeFilter("debris")}
          >
            Debris (Sim)
          </button>
          <button
            type="button"
            className={`btn ${dayNightMode ? "btn-primary" : ""}`}
            onClick={() => setDayNightMode((d) => !d)}
          >
            {dayNightMode ? "Day/Night On" : "Full Bright"}
          </button>
          <button type="button" className="btn" onClick={() => setShowLabels((p) => !p)}>
            {showLabels ? "Hide Labels" : "Show Labels"}
          </button>
        </div>
      </div>

      {hasAlert && (
        <div
          className={`banner ${topAlert.alert_status === "CRITICAL" ? "banner-error" : "banner-warn"}`}
          style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}
        >
          <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <AlertTriangle size={16} />
            <strong>{topAlert.alert_status} ALERT:</strong> {topAlert.primary_name} ↔ {topAlert.secondary_name} min separation {topAlert.min_distance_km} km
          </span>
          <button type="button" className="btn btn-danger" onClick={onOpenSimulator}>
            Open Approach Illustration
          </button>
        </div>
      )}

      {detailError && <div className="banner banner-error">{detailError}</div>}

      <div className="tracking-layout">
        <div className="globe-box">
          <Viewer
            ref={viewerRef}
            full
            baseLayer={false}
            timeline={false}
            animation={false}
            baseLayerPicker={false}
            geocoder={false}
            homeButton={true}
            sceneModePicker={true}
            navigationHelpButton={false}
            infoBox={false}
            selectionIndicator={false}
          >
            {filteredObjects.map((obj) => {
              const st = obj.current_state;
              const position = Cartesian3.fromDegrees(
                st.longitude,
                st.latitude,
                st.altitude_km * 1000
              );
              const isSelected = obj.id === selectedId;
              const pointColor = Color.fromCssColorString(obj.color || "#38bdf8");

              return (
                <Entity
                  key={obj.id}
                  name={obj.name}
                  position={position}
                  onClick={() => setSelectedId(obj.id)}
                >
                  <PointGraphics
                    pixelSize={isSelected ? 13 : 9}
                    color={pointColor}
                    outlineColor={isSelected ? Color.WHITE : Color.fromCssColorString("#02050f")}
                    outlineWidth={isSelected ? 2.5 : 1.5}
                    heightReference={HeightReference.NONE}
                  />
                  {showLabels && (
                    <LabelGraphics
                      text={obj.name}
                      font="600 12px Inter, sans-serif"
                      fillColor={isSelected ? Color.WHITE : Color.fromCssColorString("#e2e8f0")}
                      outlineColor={Color.fromCssColorString("#02050f")}
                      outlineWidth={3}
                      style={LabelStyle.FILL_AND_OUTLINE}
                      verticalOrigin={VerticalOrigin.BOTTOM}
                      pixelOffset={labelOffset}
                      disableDepthTestDistance={Number.POSITIVE_INFINITY}
                    />
                  )}
                </Entity>
              );
            })}

            {trajectoryPositions.length > 1 && selectedObj && (
              <Entity name={`${selectedObj.name} Orbit`}>
                <PolylineGraphics
                  positions={trajectoryPositions}
                  width={2.5}
                  material={Color.fromCssColorString(selectedObj.color || "#38bdf8").withAlpha(0.9)}
                />
              </Entity>
            )}

            {/* Ground Station Marker + Link Line */}
            {gsPos && (
              <Entity name={groundStation.name} position={gsPos}>
                <PointGraphics
                  pixelSize={10}
                  color={Color.fromCssColorString("#10b981")}
                  outlineColor={Color.WHITE}
                  outlineWidth={2}
                />
                {showLabels && (
                  <LabelGraphics
                    text={`GS: ${groundStation.name}`}
                    font="600 11px Inter, sans-serif"
                    fillColor={Color.fromCssColorString("#6ee7b7")}
                    outlineColor={Color.fromCssColorString("#02050f")}
                    outlineWidth={3}
                    style={LabelStyle.FILL_AND_OUTLINE}
                    verticalOrigin={VerticalOrigin.BOTTOM}
                    pixelOffset={labelOffset}
                    disableDepthTestDistance={Number.POSITIVE_INFINITY}
                  />
                )}
              </Entity>
            )}

            {gsPos && selPos && (
              <Entity name="Ground Station Link">
                <PolylineGraphics
                  positions={[gsPos, selPos]}
                  width={1.5}
                  material={Color.fromCssColorString("#10b981").withAlpha(0.55)}
                />
              </Entity>
            )}

            {/* TCA Alert Marker on Globe */}
            {hasAlert && (
              <Entity
                name="TCA Alert Point"
                position={Cartesian3.fromDegrees(
                  topAlert.primary_position.longitude,
                  topAlert.primary_position.latitude,
                  topAlert.primary_position.altitude_km * 1000
                )}
              >
                <PointGraphics
                  pixelSize={16}
                  color={Color.fromCssColorString(
                    topAlert.alert_status === "CRITICAL" ? "#fb7185" : "#f59e0b"
                  ).withAlpha(0.85)}
                  outlineColor={Color.WHITE}
                  outlineWidth={2.5}
                />
                <LabelGraphics
                  text={`ALERT TCA: ${topAlert.min_distance_km} km`}
                  font="700 11px JetBrains Mono, monospace"
                  fillColor={Color.fromCssColorString(
                    topAlert.alert_status === "CRITICAL" ? "#ffe4e6" : "#fef3c7"
                  )}
                  outlineColor={Color.fromCssColorString("#02050f")}
                  outlineWidth={3}
                  style={LabelStyle.FILL_AND_OUTLINE}
                  verticalOrigin={VerticalOrigin.BOTTOM}
                  pixelOffset={new Cartesian2(0, -18)}
                  disableDepthTestDistance={Number.POSITIVE_INFINITY}
                />
              </Entity>
            )}
          </Viewer>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div className="card accent-violet" style={{ maxHeight: 245, overflowY: "auto" }}>
            <div className="card-header" style={{ marginBottom: 8 }}>
              <span className="card-title">Tracked Objects</span>
              <span className="badge badge-purple">{filteredObjects.length}</span>
            </div>
            {loading ? (
              <p className="muted">Loading objects...</p>
            ) : filteredObjects.length === 0 ? (
              <p className="muted">No objects match filter.</p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                {filteredObjects.map((obj) => (
                  <button
                    key={obj.id}
                    type="button"
                    className={`object-list-item ${obj.id === selectedId ? "selected" : ""}`}
                    onClick={() => setSelectedId(obj.id)}
                  >
                    <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span
                        className="legend-dot"
                        style={{ background: obj.color || "#38bdf8" }}
                      />
                      <span>{obj.name}</span>
                    </span>
                    <span className="muted mono">{obj.orbit_regime}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="card accent-teal" style={{ flex: 1 }}>
            <div className="card-header">
              <span className="card-title">Object Telemetry</span>
              {selectedObj && (
                <span className={`badge ${selectedObj.type === "debris" ? "badge-red" : "badge-blue"}`}>
                  {selectedObj.type}
                </span>
              )}
            </div>

            {!selectedObj ? (
              <p className="muted">Select an object on the globe or list.</p>
            ) : detailLoading ? (
              <p className="muted">Propagating trajectory via Skyfield...</p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 7, fontSize: 13 }}>
                <div>
                  <strong>{selectedObj.name}</strong>{" "}
                  <span className="muted mono">({selectedObj.id})</span>
                </div>
                <div className="kv-row">
                  <span className="muted">Altitude</span>
                  <span className="mono">{selectedObj.current_state.altitude_km} km</span>
                </div>
                <div className="kv-row">
                  <span className="muted">Velocity</span>
                  <span className="mono">{selectedObj.current_state.velocity_km_s} km/s</span>
                </div>
                <div className="kv-row">
                  <span className="muted">Position</span>
                  <span className="mono">
                    {selectedObj.current_state.latitude}°, {selectedObj.current_state.longitude}°
                  </span>
                </div>
                <div className="kv-row">
                  <span className="muted">Size Range</span>
                  <span className="mono">
                    {selectedObj.estimated_size_m
                      ? `${selectedObj.estimated_size_m[0]}–${selectedObj.estimated_size_m[1]} m (sim)`
                      : "N/A (not in TLE)"}
                  </span>
                </div>
                <div className="kv-row">
                  <span className="muted">Pos. Sigma (1σ)</span>
                  <span className="mono">±{selectedObj.position_sigma_km} km</span>
                </div>
                <div className="kv-row">
                  <span className="muted">Source</span>
                  <span>{selectedObj.is_simulated ? "Simulated Demo" : "CelesTrak"}</span>
                </div>
                {details?.note && (
                  <p className="muted" style={{ marginTop: 6, fontSize: 12 }}>
                    {details.note}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
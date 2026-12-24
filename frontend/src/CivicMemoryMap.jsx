
import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import {
  DEFAULT_MAP_CENTER,
  DEFAULT_MAP_ZOOM,
  resolveApproximateLocality,
} from "./localityLookup.js";

const CATEGORY_META = {
  roads: { label: "Roads", color: "#20a875", bg: "#e6f8f0" },
  sanitation: { label: "Sanitation", color: "#ec963c", bg: "#fff2e6" },
  water: { label: "Water", color: "#2878e8", bg: "#eaf2ff" },
  electricity: { label: "Electricity", color: "#9360db", bg: "#f1eaff" },
  other: { label: "Other", color: "#64748b", bg: "#f1f5f9" },
};

const CORE_CATEGORIES = ["roads", "sanitation", "water", "electricity"];

function normalizeCategory(category) {
  const value = (category || "").toString().trim().toLowerCase();
  if (CORE_CATEGORIES.includes(value)) return value;
  return "other";
}

// Prefer backend geocoding coordinates when available.
function getComplaintCoordinates(item) {
  const rawLatitude = item.latitude ?? item.lat;
  const rawLongitude = item.longitude ?? item.lng;

  if (
    rawLatitude === null ||
    rawLatitude === undefined ||
    rawLongitude === null ||
    rawLongitude === undefined ||
    String(rawLatitude).trim() === "" ||
    String(rawLongitude).trim() === ""
  ) {
    return null;
  }

  const latitude = Number(rawLatitude);
  const longitude = Number(rawLongitude);

  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    return null;
  }

  return { lat: latitude, lng: longitude };
}

function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function matchesDateFilter(createdAt, dateFilter, customStart, customEnd) {
  if (dateFilter === "all") return true;

  if (!createdAt) return false;
  const timestamp = Date.parse(createdAt);
  if (Number.isNaN(timestamp)) return false;

  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;

  if (dateFilter === "24h") {
    return timestamp >= now - dayMs && timestamp <= now + dayMs;
  }

  if (dateFilter === "7d") {
    return timestamp >= now - 7 * dayMs && timestamp <= now + dayMs;
  }

  if (dateFilter === "30d") {
    return timestamp >= now - 30 * dayMs && timestamp <= now + dayMs;
  }

  if (dateFilter === "custom") {
    if (customStart) {
      const startMs = new Date(`${customStart}T00:00:00`).getTime();
      if (!Number.isNaN(startMs) && timestamp < startMs) return false;
    }

    if (customEnd) {
      const endMs = new Date(`${customEnd}T23:59:59.999`).getTime();
      if (!Number.isNaN(endMs) && timestamp > endMs) return false;
    }

    return true;
  }

  return true;
}

/**
 * Lightweight Leaflet overlay rendering a smooth radial-gradient heatmap.
 */
function createHeatCanvasLayer() {
  const HeatLayer = L.Layer.extend({
    initialize(points = []) {
      this._points = points;
      this._canvas = null;
      this._map = null;
    },

    setPoints(points) {
      this._points = points;
      this._draw();
    },

    onAdd(map) {
      this._map = map;

      const canvas = L.DomUtil.create("canvas", "civiclens-heat-canvas");

      canvas.style.pointerEvents = "none";
      canvas.style.position = "absolute";
      canvas.style.top = "0";
      canvas.style.left = "0";
      canvas.style.zIndex = "250";

      this._canvas = canvas;
      map.getPanes().overlayPane.appendChild(canvas);

      map.on("moveend zoomend resize", this._draw, this);
      this._draw();
    },

    onRemove(map) {
      if (this._canvas && this._canvas.parentNode) {
        this._canvas.parentNode.removeChild(this._canvas);
      }

      map.off("moveend zoomend resize", this._draw, this);

      this._canvas = null;
      this._map = null;
    },

    _draw() {
      const map = this._map;
      const canvas = this._canvas;

      if (!map || !canvas) return;

      const size = map.getSize();
      const topLeft = map.containerPointToLayerPoint([0, 0]);

      L.DomUtil.setPosition(canvas, topLeft);

      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      canvas.width = Math.max(1, Math.floor(size.x * dpr));
      canvas.height = Math.max(1, Math.floor(size.y * dpr));

      canvas.style.width = `${size.x}px`;
      canvas.style.height = `${size.y}px`;

      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size.x, size.y);

      if (!this._points || this._points.length === 0) return;

      const maxWeight = Math.max(
        ...this._points.map((p) => p.weight),
        1
      );

      const zoom = map.getZoom();
      const baseRadius = Math.max(
        46,
        Math.min(130, 56 + (zoom - 10) * 14)
      );

      const offscreen = document.createElement("canvas");
      offscreen.width = size.x;
      offscreen.height = size.y;

      const octx = offscreen.getContext("2d");
      if (!octx) return;

      for (const point of this._points) {
        const containerPt = map.latLngToContainerPoint([
          point.lat,
          point.lng,
        ]);

        const normalized = Math.max(
          0.2,
          Math.min(1, point.weight / maxWeight)
        );

        const radius = baseRadius * (0.8 + normalized * 0.45);

        const gradient = octx.createRadialGradient(
          containerPt.x,
          containerPt.y,
          0,
          containerPt.x,
          containerPt.y,
          radius
        );

        gradient.addColorStop(
          0,
          `rgba(0, 0, 0, ${0.42 + normalized * 0.48})`
        );

        gradient.addColorStop(
          0.5,
          `rgba(0, 0, 0, ${0.2 + normalized * 0.25})`
        );

        gradient.addColorStop(1, "rgba(0, 0, 0, 0)");

        octx.fillStyle = gradient;
        octx.beginPath();
        octx.arc(
          containerPt.x,
          containerPt.y,
          radius,
          0,
          Math.PI * 2
        );
        octx.fill();
      }

      const imgData = octx.getImageData(0, 0, size.x, size.y);
      const pixels = imgData.data;

      for (let i = 0; i < pixels.length; i += 4) {
        const alpha = pixels[i + 3] / 255;

        if (alpha <= 0.01) continue;

        let r;
        let g;
        let b;

        if (alpha < 0.35) {
          const t = alpha / 0.35;
          r = Math.round(40 + t * 20);
          g = Math.round(120 + t * 80);
          b = Math.round(232 - t * 60);
        } else if (alpha < 0.65) {
          const t = (alpha - 0.35) / 0.3;
          r = Math.round(60 + t * 185);
          g = Math.round(200 - t * 35);
          b = Math.round(172 - t * 130);
        } else {
          const t = (alpha - 0.65) / 0.35;
          r = Math.round(245 - t * 10);
          g = Math.round(165 - t * 98);
          b = Math.round(42 + t * 12);
        }

        pixels[i] = r;
        pixels[i + 1] = g;
        pixels[i + 2] = b;
        pixels[i + 3] = Math.round(
          Math.min(0.68, alpha * 0.72) * 255
        );
      }

      ctx.putImageData(imgData, 0, 0);
    },
  });

  return new HeatLayer([]);
}

function CivicMemoryMap({
  history,
  insights,
  insightsLoading,
  insightsError,
  resolveImageUrl,
  brokenImages,
  onImageError,
  onOpenLightbox,
  formatCategory,
  onNavigateReport,
}) {
  const [activeCategories, setActiveCategories] = useState({
    roads: true,
    sanitation: true,
    water: true,
    electricity: true,
    other: true,
  });

  const [dateFilter, setDateFilter] = useState("all");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [showHeatmap, setShowHeatmap] = useState(true);
  const [showMemoryLayer, setShowMemoryLayer] = useState(true);
  const [selectedClusterKey, setSelectedClusterKey] = useState(null);

  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const heatLayerRef = useRef(null);
  const complaintLayerRef = useRef(null);
  const memoryLayerRef = useRef(null);
  const lastFitSignatureRef = useRef("");

  // Deduplicate complaint history.
  const uniqueHistoryRecords = useMemo(() => {
    const seenIds = new Set();
    const records = [];

    for (const item of Array.isArray(history) ? history : []) {
      if (!item || typeof item !== "object") continue;

      const id =
        item.id ||
        `${item.issue}-${item.createdAt}-${item.location}`;

      if (seenIds.has(id)) continue;

      seenIds.add(id);

      records.push({
        ...item,
        id,
        normalizedCategory: normalizeCategory(item.category),
      });
    }

    return records;
  }, [history]);

  // Date filter.
  const dateFilteredRecords = useMemo(() => {
    return uniqueHistoryRecords.filter((item) =>
      matchesDateFilter(
        item.createdAt,
        dateFilter,
        customStart,
        customEnd
      )
    );
  }, [uniqueHistoryRecords, dateFilter, customStart, customEnd]);

  const missingTimestampCount = useMemo(() => {
    return uniqueHistoryRecords.filter(
      (item) =>
        !item.createdAt ||
        Number.isNaN(Date.parse(item.createdAt))
    ).length;
  }, [uniqueHistoryRecords]);

  // Category totals.
  const categoryTotals = useMemo(() => {
    const counts = {
      roads: 0,
      sanitation: 0,
      water: 0,
      electricity: 0,
      other: 0,
    };

    for (const item of dateFilteredRecords) {
      counts[item.normalizedCategory] += 1;
    }

    return counts;
  }, [dateFilteredRecords]);

  // Map complaints using backend coordinates first.
  // Older records fall back to the existing locality lookup.
  const { mappedRecords, unmappedRecords, localityClusters } =
    useMemo(() => {
      const mapped = [];
      const unmapped = [];
      const clustersMap = new Map();

      for (const item of dateFilteredRecords) {
        if (!activeCategories[item.normalizedCategory]) continue;

        const backendCoordinates = getComplaintCoordinates(item);

        const fallbackLocality = backendCoordinates
          ? null
          : resolveApproximateLocality(item.location);

        if (!backendCoordinates && !fallbackLocality) {
          unmapped.push({
            ...item,
            reason:
              !item.location ||
              typeof item.location !== "string" ||
              !item.location.trim()
                ? "No location recorded."
                : "Location could not be geocoded or matched to a known locality.",
          });

          continue;
        }

        const locality = backendCoordinates
          ? {
              key: `geo-${backendCoordinates.lat.toFixed(3)}-${backendCoordinates.lng.toFixed(3)}`,
              label:
                item.mapped_location ||
                item.location ||
                "Mapped location",
              precision: "Geocoded approximate location",
              lat: backendCoordinates.lat,
              lng: backendCoordinates.lng,
            }
          : fallbackLocality;

        mapped.push({
          ...item,
          locality,
        });

        if (!clustersMap.has(locality.key)) {
          clustersMap.set(locality.key, {
            key: locality.key,
            label: locality.label,
            precision: locality.precision,
            lat: locality.lat,
            lng: locality.lng,
            type: "complaint",
            records: [],
            categoryCounts: {},
          });
        }

        const cluster = clustersMap.get(locality.key);

        cluster.records.push(item);

        cluster.categoryCounts[item.normalizedCategory] =
          (cluster.categoryCounts[item.normalizedCategory] || 0) + 1;
      }

      // TEMPORARY DEBUGGING.
      console.log("CivicLens map diagnostic:", {
        totalHistory: dateFilteredRecords.length,
        mapped: mapped.length,
        unmapped: unmapped.length,
        clusters: [...clustersMap.values()],
      });

      return {
        mappedRecords: mapped,
        unmappedRecords: unmapped,
        localityClusters: [...clustersMap.values()].sort(
          (a, b) => b.records.length - a.records.length
        ),
      };
    }, [dateFilteredRecords, activeCategories]);

  // Hindsight memory locality reference layer.
  const {
    memoryClusters,
    unmappedMemoryLocations,
    missingMemoryWhereCount,
  } = useMemo(() => {
    const dist = insights?.location_distribution || {};

    const clusters = [];
    const unmappedLocs = [];

    let totalWithWhere = 0;

    for (const [locationName, count] of Object.entries(dist)) {
      const numericCount = Number(count) || 0;

      if (numericCount <= 0) continue;

      totalWithWhere += numericCount;

      const locality = resolveApproximateLocality(locationName);

      if (!locality) {
        unmappedLocs.push({
          location: locationName,
          count: numericCount,
        });

        continue;
      }

      const existing = clusters.find(
        (c) => c.localityKey === locality.key
      );

      if (existing) {
        existing.count += numericCount;
        existing.sourceLabels.push(locationName);
      } else {
        clusters.push({
          key: `mem-${locality.key}`,
          localityKey: locality.key,
          label: locality.label,
          precision: locality.precision,
          lat: locality.lat,
          lng: locality.lng,
          type: "memory",
          count: numericCount,
          sourceLabels: [locationName],
        });
      }
    }

    const validTotal = Number(insights?.valid_memory_entries) || 0;

    const missingWhere = Math.max(0, validTotal - totalWithWhere);

    return {
      memoryClusters: clusters,
      unmappedMemoryLocations: unmappedLocs,
      missingMemoryWhereCount: missingWhere,
    };
  }, [insights]);

  // Mapped category statistics.
  const mappedCategoryCounts = useMemo(() => {
    const counts = {
      roads: 0,
      sanitation: 0,
      water: 0,
      electricity: 0,
    };

    for (const item of mappedRecords) {
      if (item.normalizedCategory in counts) {
        counts[item.normalizedCategory] += 1;
      }
    }

    return counts;
  }, [mappedRecords]);

  // Selected cluster.
  const effectiveSelectedKey = useMemo(() => {
    if (
      selectedClusterKey &&
      (
        localityClusters.some((c) => c.key === selectedClusterKey) ||
        (
          showMemoryLayer &&
          memoryClusters.some((c) => c.key === selectedClusterKey)
        )
      )
    ) {
      return selectedClusterKey;
    }

    if (localityClusters.length > 0) {
      return localityClusters[0].key;
    }

    if (showMemoryLayer && memoryClusters.length > 0) {
      return memoryClusters[0].key;
    }

    return null;
  }, [
    selectedClusterKey,
    localityClusters,
    memoryClusters,
    showMemoryLayer,
  ]);

  const selectedComplaintCluster = localityClusters.find(
    (c) => c.key === effectiveSelectedKey
  );

  const selectedMemoryCluster = showMemoryLayer
    ? memoryClusters.find((c) => c.key === effectiveSelectedKey)
    : null;

  // Initialize Leaflet map once.
  useEffect(() => {
    const container = mapContainerRef.current;

    if (!container || mapRef.current) return;

    const map = L.map(container, {
      center: DEFAULT_MAP_CENTER,
      zoom: DEFAULT_MAP_ZOOM,
      zoomControl: true,
      scrollWheelZoom: true,
    });

    L.tileLayer(
      "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
      {
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
        maxZoom: 18,
      }
    ).addTo(map);

    const heatLayer = createHeatCanvasLayer().addTo(map);
    const memoryLayer = L.layerGroup().addTo(map);
    const complaintLayer = L.layerGroup().addTo(map);

    mapRef.current = map;
    heatLayerRef.current = heatLayer;
    memoryLayerRef.current = memoryLayer;
    complaintLayerRef.current = complaintLayer;

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize();
    });

    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      map.remove();

      mapRef.current = null;
      heatLayerRef.current = null;
      memoryLayerRef.current = null;
      complaintLayerRef.current = null;
    };
  }, []);

  // Update map layers when data or filters change.
  useEffect(() => {
    const map = mapRef.current;
    const heatLayer = heatLayerRef.current;
    const memoryLayer = memoryLayerRef.current;
    const complaintLayer = complaintLayerRef.current;

    if (!map || !heatLayer || !memoryLayer || !complaintLayer) {
      return;
    }

    complaintLayer.clearLayers();
    memoryLayer.clearLayers();

    // Hindsight memory locality rings.
    if (showMemoryLayer) {
      for (const cluster of memoryClusters) {
        const isSelected = cluster.key === effectiveSelectedKey;

        const radiusMeters = Math.min(
          2600,
          750 + Math.sqrt(cluster.count) * 260
        );

        const ring = L.circle([cluster.lat, cluster.lng], {
          radius: radiusMeters,
          color: isSelected ? "#1d4ed8" : "#64748b",
          weight: isSelected ? 2.5 : 1.5,
          dashArray: "6 5",
          fillColor: "#3b82f6",
          fillOpacity: isSelected ? 0.14 : 0.08,
        });

        ring.bindTooltip(
          `<strong>${escapeHtml(cluster.label)}</strong><br/>${cluster.count} stored Hindsight entries<br/><em>Approximate locality · Not verified separate incidents</em>`,
          { direction: "top", sticky: true }
        );

        ring.on("click", () => setSelectedClusterKey(cluster.key));
        ring.addTo(memoryLayer);

        const hasComplaintClusterHere = localityClusters.some(
          (c) =>
            c.key === cluster.localityKey ||
            (
              Math.abs(c.lat - cluster.lat) < 0.001 &&
              Math.abs(c.lng - cluster.lng) < 0.001
            )
        );

        if (!hasComplaintClusterHere) {
          const icon = L.divIcon({
            className: "civiclens-marker-wrapper",
            html: `<button type="button" class="map-memory-marker ${isSelected ? "selected" : ""}" aria-label="${escapeHtml(cluster.label)}: ${cluster.count} stored Hindsight memory entries (approximate)"><span>${cluster.count}</span></button>`,
            iconSize: [38, 38],
            iconAnchor: [19, 19],
          });

          const marker = L.marker([cluster.lat, cluster.lng], { icon });

          marker.bindTooltip(
            `<strong>${escapeHtml(cluster.label)}</strong><br/>${cluster.count} Hindsight memory entries (approximate locality)`,
            { direction: "top", offset: [0, -16] }
          );

          marker.on("click", () => setSelectedClusterKey(cluster.key));
          marker.addTo(memoryLayer);
        }
      }
    }

    // Complaint markers.
    for (const cluster of localityClusters) {
      const isSelected = cluster.key === effectiveSelectedKey;

      const categoryKeys = Object.keys(cluster.categoryCounts);
      const isSingleCategory = categoryKeys.length === 1;

      const primaryColor = isSingleCategory
        ? CATEGORY_META[categoryKeys[0]].color
        : "#1e4ea8";

      const dotsHtml = !isSingleCategory
        ? `<div class="marker-cat-dots">${categoryKeys
            .map(
              (cat) =>
                `<i style="background:${CATEGORY_META[cat].color}"></i>`
            )
            .join("")}</div>`
        : "";

      const icon = L.divIcon({
        className: "civiclens-marker-wrapper",
        html: `<button type="button" class="map-cluster-marker ${isSelected ? "selected" : ""}" style="--marker-color:${primaryColor}" aria-label="${escapeHtml(cluster.label)}: ${cluster.records.length} complaint record(s), approximate locality"><span>${cluster.records.length}</span>${dotsHtml}</button>`,
        iconSize: [44, 44],
        iconAnchor: [22, 22],
      });

      const breakdown = categoryKeys
        .map(
          (cat) =>
            `${CATEGORY_META[cat].label}: ${cluster.categoryCounts[cat]}`
        )
        .join(" · ");

      const marker = L.marker([cluster.lat, cluster.lng], { icon });

      marker.bindTooltip(
        `<strong>${escapeHtml(cluster.label)}</strong><br/>${cluster.records.length} complaint record${cluster.records.length === 1 ? "" : "s"}<br/>${escapeHtml(breakdown)}<br/><em>${escapeHtml(cluster.precision)}</em>`,
        { direction: "top", offset: [0, -20] }
      );

      marker.on("click", () => setSelectedClusterKey(cluster.key));
      marker.addTo(complaintLayer);
    }

    // Heatmap.
    if (showHeatmap) {
      const heatPoints = [];

      for (const cluster of localityClusters) {
        heatPoints.push({
          lat: cluster.lat,
          lng: cluster.lng,
          weight: cluster.records.length,
        });
      }

      if (heatPoints.length === 0 && showMemoryLayer) {
        for (const mem of memoryClusters) {
          heatPoints.push({
            lat: mem.lat,
            lng: mem.lng,
            weight: mem.count,
          });
        }
      }

      heatLayer.setPoints(heatPoints);
    } else {
      heatLayer.setPoints([]);
    }

    // Auto-fit map bounds.
    const allPoints = [
      ...localityClusters.map((c) => ({
        key: c.key,
        lat: c.lat,
        lng: c.lng,
      })),
      ...(showMemoryLayer
        ? memoryClusters.map((c) => ({
            key: c.key,
            lat: c.lat,
            lng: c.lng,
          }))
        : []),
    ];

    const uniqueKeys = [...new Set(allPoints.map((p) => p.key))].sort();
    const fitSignature = uniqueKeys.join("|");

    if (fitSignature !== lastFitSignatureRef.current) {
      lastFitSignatureRef.current = fitSignature;

      if (allPoints.length > 0) {
        const bounds = L.latLngBounds(
          allPoints.map((p) => [p.lat, p.lng])
        );

        map.fitBounds(bounds, {
          padding: [55, 55],
          maxZoom: 13,
        });
      } else {
        map.setView(DEFAULT_MAP_CENTER, DEFAULT_MAP_ZOOM);
      }
    }
  }, [
    localityClusters,
    memoryClusters,
    showHeatmap,
    showMemoryLayer,
    effectiveSelectedKey,
  ]);

  const toggleCategory = (categoryKey) => {
    setActiveCategories((previous) => ({
      ...previous,
      [categoryKey]: !previous[categoryKey],
    }));
  };

  const selectAllCategories = () => {
    setActiveCategories({
      roads: true,
      sanitation: true,
      water: true,
      electricity: true,
      other: true,
    });
  };

  const heatmapSourceLabel =
    localityClusters.length > 0
      ? "Showing complaint record density (filtered)"
      : showMemoryLayer && memoryClusters.length > 0
      ? "Showing Hindsight memory entry density (no complaint records mapped)"
      : "No mappable records for heatmap";

  const showOtherPill = categoryTotals.other > 0;

  return (
    <div className="memory-map-page">
      <div className="map-stats-grid">
        <div className="stat-card map-stat-card">
          <span className="stat-icon blue">⌖</span>
          <p>Total Mapped Records</p>
          <h2>{mappedRecords.length}</h2>
          <span className="stat-note">From browser complaint history</span>
        </div>

        <div className="stat-card map-stat-card accent-roads">
          <span className="stat-icon green">⌁</span>
          <p>Roads</p>
          <h2>{mappedCategoryCounts.roads}</h2>
          <span className="stat-note">Mapped road records</span>
        </div>

        <div className="stat-card map-stat-card accent-sanitation">
          <span className="stat-icon orange">◉</span>
          <p>Sanitation</p>
          <h2>{mappedCategoryCounts.sanitation}</h2>
          <span className="stat-note">Mapped sanitation records</span>
        </div>

        <div className="stat-card map-stat-card accent-water">
          <span className="stat-icon blue">≈</span>
          <p>Water</p>
          <h2>{mappedCategoryCounts.water}</h2>
          <span className="stat-note">Mapped water records</span>
        </div>

        <div className="stat-card map-stat-card accent-electricity">
          <span className="stat-icon purple">⚡</span>
          <p>Electricity</p>
          <h2>{mappedCategoryCounts.electricity}</h2>
          <span className="stat-note">Mapped electricity records</span>
        </div>

        <div className="stat-card map-stat-card">
          <span className="stat-icon slate">!</span>
          <p>Unmapped Records</p>
          <h2>{unmappedRecords.length}</h2>
          <span className="stat-note">Missing or unknown locality</span>
        </div>
      </div>

      <div className="map-toolbar">
        <div className="map-filter-group">
          <span className="toolbar-label">Category Filters</span>

          <div
            className="category-filter-row"
            role="group"
            aria-label="Filter complaints by category"
          >
            {CORE_CATEGORIES.map((cat) => {
              const isActive = activeCategories[cat];

              return (
                <button
                  key={cat}
                  type="button"
                  className={`category-filter-pill ${isActive ? "active" : ""}`}
                  style={{
                    "--pill-color": CATEGORY_META[cat].color,
                    "--pill-bg": CATEGORY_META[cat].bg,
                  }}
                  aria-pressed={isActive}
                  onClick={() => toggleCategory(cat)}
                >
                  <span
                    className="filter-dot"
                    style={{ background: CATEGORY_META[cat].color }}
                    aria-hidden="true"
                  />
                  {CATEGORY_META[cat].label}
                  <span className="filter-count">{categoryTotals[cat]}</span>
                </button>
              );
            })}

            {showOtherPill && (
              <button
                type="button"
                className={`category-filter-pill ${activeCategories.other ? "active" : ""}`}
                style={{
                  "--pill-color": CATEGORY_META.other.color,
                  "--pill-bg": CATEGORY_META.other.bg,
                }}
                aria-pressed={activeCategories.other}
                onClick={() => toggleCategory("other")}
              >
                <span
                  className="filter-dot"
                  style={{ background: CATEGORY_META.other.color }}
                  aria-hidden="true"
                />
                Other
                <span className="filter-count">{categoryTotals.other}</span>
              </button>
            )}

            {Object.values(activeCategories).some((v) => !v) && (
              <button
                type="button"
                className="text-btn"
                onClick={selectAllCategories}
              >
                Reset
              </button>
            )}
          </div>
        </div>

        <div className="map-controls-right">
          <div className="map-filter-group">
            <label htmlFor="map-date-filter" className="toolbar-label">
              Date Range
            </label>

            <select
              id="map-date-filter"
              className="map-select"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
            >
              <option value="all">All available records</option>
              <option value="24h">Last 24 hours</option>
              <option value="7d">Last 7 days</option>
              <option value="30d">Last 30 days</option>
              <option value="custom">Custom date range</option>
            </select>
          </div>

          <div className="map-layer-toggles">
            <label className="layer-toggle">
              <input
                type="checkbox"
                checked={showHeatmap}
                onChange={(e) => setShowHeatmap(e.target.checked)}
              />
              <span>Heatmap</span>
            </label>

            <label className="layer-toggle">
              <input
                type="checkbox"
                checked={showMemoryLayer}
                onChange={(e) => setShowMemoryLayer(e.target.checked)}
              />
              <span>Hindsight memory overlay</span>
            </label>
          </div>
        </div>
      </div>

      {dateFilter === "custom" && (
        <div className="custom-date-row">
          <label>
            From
            <input
              type="date"
              value={customStart}
              onChange={(e) => setCustomStart(e.target.value)}
            />
          </label>

          <label>
            To
            <input
              type="date"
              value={customEnd}
              onChange={(e) => setCustomEnd(e.target.value)}
            />
          </label>

          {(customStart || customEnd) && (
            <button
              type="button"
              className="text-btn"
              onClick={() => {
                setCustomStart("");
                setCustomEnd("");
              }}
            >
              Clear dates
            </button>
          )}
        </div>
      )}

      {insightsError && (
        <p className="error-message map-inline-notice">
          Hindsight memory overlay could not be loaded: {insightsError}
        </p>
      )}

      {uniqueHistoryRecords.length === 0 && (
        <div className="map-empty-banner">
          <div>
            <strong>No complaint records stored in this browser yet.</strong>
            <p>
              Submit a civic complaint to plot it with its description, date,
              and optional photograph.
              {insights && memoryClusters.length > 0
                ? " In the meantime, the dashed overlay shows approximate locality counts from Hindsight stored memory entries."
                : ""}
            </p>
          </div>

          <button
            type="button"
            className="primary-btn"
            onClick={onNavigateReport}
          >
            + Report an Issue
          </button>
        </div>
      )}

      {dateFilter !== "all" && missingTimestampCount > 0 && (
        <p className="map-inline-note">
          {missingTimestampCount} complaint record
          {missingTimestampCount === 1 ? "" : "s"} without a valid submission
          timestamp {missingTimestampCount === 1 ? "is" : "are"} hidden while
          a date range filter is active.
        </p>
      )}

      <div className="map-main-grid">
        <div className="map-canvas-card">
          <div className="map-card-header">
            <div>
              <h2>Interactive Civic Memory Map</h2>
              <p>
                OpenStreetMap view · Geocoded approximate locations and
                locality fallback markers
              </p>
            </div>

            {insightsLoading && (
              <span className="map-loading-badge">Syncing Hindsight…</span>
            )}
          </div>

          <div
            ref={mapContainerRef}
            className="leaflet-map-container"
            role="region"
            aria-label="Interactive map of civic complaint localities"
          />

          <div className="map-legend">
            <div className="legend-items">
              {CORE_CATEGORIES.map((cat) => (
                <span key={cat} className="legend-chip">
                  <i
                    className="legend-dot"
                    style={{ background: CATEGORY_META[cat].color }}
                  />
                  {CATEGORY_META[cat].label}
                </span>
              ))}

              <span className="legend-chip">
                <i className="legend-dot mixed" />
                Mixed
              </span>

              {showMemoryLayer && (
                <span className="legend-chip">
                  <i className="legend-ring" />
                  Hindsight memory locality (dashed)
                </span>
              )}
            </div>

            {showHeatmap && (
              <div className="heat-legend">
                <span>Lower</span>
                <span className="heat-gradient-bar" aria-hidden="true" />
                <span>Higher</span>
                <small className="heat-source-note">{heatmapSourceLabel}</small>
              </div>
            )}
          </div>
        </div>

        <aside className="map-detail-panel" aria-live="polite">
          <div className="detail-panel-header">
            <h3>Selected Area Details</h3>
            <p>
              Click a marker or locality ring on the map to inspect records.
            </p>
          </div>

          {selectedComplaintCluster ? (
            <div className="detail-content">
              <div className="detail-location-banner">
                <strong>{selectedComplaintCluster.label}</strong>
                <span className="precision-badge">
                  {selectedComplaintCluster.precision}
                </span>
              </div>

              <p className="detail-subnote">
                {selectedComplaintCluster.records.length} complaint record
                {selectedComplaintCluster.records.length === 1 ? "" : "s"} in
                current filter · Not independently verified
              </p>

              <div className="detail-record-list">
                {selectedComplaintCluster.records.map((record) => {
                  const catInfo = CATEGORY_META[record.normalizedCategory];
                  const resolvedUrl = resolveImageUrl(record.imageUrl);
                  const isBroken = resolvedUrl
                    ? Boolean(brokenImages[resolvedUrl])
                    : false;

                  return (
                    <article className="detail-record-card" key={record.id}>
                      <div className="detail-record-top">
                        <span
                          className="detail-cat-badge"
                          style={{
                            color: catInfo.color,
                            background: catInfo.bg,
                          }}
                        >
                          {formatCategory(record.category)}
                        </span>

                        <span className="detail-record-date">
                          {record.createdAt &&
                          !Number.isNaN(Date.parse(record.createdAt))
                            ? new Date(record.createdAt).toLocaleString()
                            : "Date unavailable"}
                        </span>
                      </div>

                      <p className="detail-record-desc">{record.issue}</p>

                      <p className="detail-record-loc">
                        <strong>Recorded location:</strong>{" "}
                        {record.location || "Not specified"}
                      </p>

                      {resolvedUrl && !isBroken ? (
                        <button
                          type="button"
                          className="history-thumb-btn detail-thumb-btn"
                          onClick={() => onOpenLightbox(record, resolvedUrl)}
                          aria-label={`View full-size photograph for ${record.issue}`}
                        >
                          <img
                            src={resolvedUrl}
                            alt={`Attached photograph for ${record.issue}`}
                            className="history-thumb"
                            loading="lazy"
                            onError={() => onImageError(resolvedUrl)}
                          />
                          <span className="thumb-caption">View larger</span>
                        </button>
                      ) : resolvedUrl && isBroken ? (
                        <span className="no-image-label">Photo unavailable</span>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            </div>
          ) : selectedMemoryCluster ? (
            <div className="detail-content">
              <div className="detail-location-banner">
                <strong>{selectedMemoryCluster.label}</strong>
                <span className="precision-badge">
                  {selectedMemoryCluster.precision}
                </span>
              </div>

              <div className="detail-memory-card">
                <strong>{selectedMemoryCluster.count}</strong>
                <span>Stored Hindsight memory entries</span>
                <p>
                  This count reflects stored memory entries retrieved from
                  Hindsight for {selectedMemoryCluster.sourceLabels.join(", ")}.
                  Stored memories are <strong>not</strong> necessarily separate
                  real-world incidents or officially verified complaints.
                </p>
              </div>

              <p className="detail-subnote">
                No browser complaint records from Complaint History match this
                locality under the active filters.
              </p>
            </div>
          ) : (
            <div className="detail-empty">
              <p>
                No mapped locality is currently selected. Try adjusting your
                category or date filters, or submit a complaint with a
                recognized locality.
              </p>
            </div>
          )}

          {insights && (
            <div className="detail-hindsight-footer">
              <strong>
                Hindsight Memory Context (separate from map count)
              </strong>
              <span>
                {insights.valid_memory_entries ?? 0} valid memory entries stored
                in Hindsight. Similar or duplicate entries are not counted as
                separate incidents.
              </span>
            </div>
          )}
        </aside>
      </div>

      <div className="unmapped-records-card">
        <div className="unmapped-header">
          <div>
            <h3>Unmapped Records</h3>
            <p>
              Records without reliable locality coordinates are listed here
              instead of fabricating map pins. Only location names are used for
              external geocoding. Complaint descriptions and photographs are
              not sent for geocoding.
            </p>
          </div>

          <span className="unmapped-count-pill">
            {unmappedRecords.length} complaint record
            {unmappedRecords.length === 1 ? "" : "s"}
          </span>
        </div>

        {unmappedRecords.length > 0 ? (
          <div className="unmapped-list">
            {unmappedRecords.map((item) => (
              <div className="unmapped-item" key={item.id}>
                <div>
                  <strong>{item.issue}</strong>
                  <small>
                    {formatCategory(item.category)} ·{" "}
                    {item.location || "No location"} ·{" "}
                    {item.createdAt &&
                    !Number.isNaN(Date.parse(item.createdAt))
                      ? new Date(item.createdAt).toLocaleString()
                      : "Date unavailable"}
                  </small>
                </div>
                <span className="unmapped-reason">{item.reason}</span>
              </div>
            ))}
          </div>
        ) : (
          <p className="unmapped-empty">
            All complaint records matching the current filters have valid
            geocoded coordinates or resolved to a known approximate locality.
          </p>
        )}

        {(missingMemoryWhereCount > 0 ||
          unmappedMemoryLocations.length > 0) && (
          <div className="unmapped-memory-note">
            <strong>Hindsight memory entries not plotted:</strong>{" "}
            {missingMemoryWhereCount > 0 && (
              <span>
                {missingMemoryWhereCount} stored memory entr
                {missingMemoryWhereCount === 1 ? "y has" : "ies have"} no
                explicit <code>Where:</code> locality field.{" "}
              </span>
            )}
            {unmappedMemoryLocations.length > 0 && (
              <span>
                Unrecognized localities:{" "}
                {unmappedMemoryLocations
                  .map((u) => `${u.location} (${u.count})`)
                  .join(", ")}
                .
              </span>
            )}
          </div>
        )}

        <p className="map-disclaimer">
          <strong>Accuracy note:</strong> CivicLens maps approximate geocoded
          locations or locality-level positions only. It does not claim official
          verification, authority notification, or issue resolution. Multiple
          stored memories do not automatically represent distinct real-world
          incidents.
        </p>
      </div>
    </div>
  );
}

export default CivicMemoryMap;

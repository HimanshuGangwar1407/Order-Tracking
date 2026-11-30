"use client";

import { useEffect, useRef } from "react";
import "leaflet/dist/leaflet.css";

export interface MapPoint {
  lat: number;
  lng: number;
  label: string;
  kind: "scan" | "latest" | "destination";
}

/**
 * Route of the shipment's scans (oldest → newest) plus the destination, on OpenStreetMap tiles.
 * Leaflet touches `window`, so it's loaded only in the browser.
 */
export function RouteMap({ points }: { points: MapPoint[] }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let map: import("leaflet").Map | null = null;
    let cancelled = false;
    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelled || !ref.current) return;
      map = L.map(ref.current, { scrollWheelZoom: false, attributionControl: true });
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 18,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(map);
      const route = points.filter((p) => p.kind !== "destination");
      if (route.length > 1) L.polyline(route.map((p) => [p.lat, p.lng]), { color: "#7c3aed", weight: 3, opacity: 0.8 }).addTo(map);
      const dest = points.find((p) => p.kind === "destination");
      const last = route.at(-1);
      if (dest && last) L.polyline([[last.lat, last.lng], [dest.lat, dest.lng]], { color: "#94a3b8", weight: 2, dashArray: "6 6" }).addTo(map);
      for (const p of points) {
        const style =
          p.kind === "latest"
            ? { radius: 8, color: "#ffffff", weight: 2, fillColor: "#7c3aed", fillOpacity: 1 }
            : p.kind === "destination"
              ? { radius: 7, color: "#16a34a", weight: 2, fillColor: "#ffffff", fillOpacity: 1 }
              : { radius: 5, color: "#ffffff", weight: 1, fillColor: "#64748b", fillOpacity: 1 };
        L.circleMarker([p.lat, p.lng], style).bindTooltip(p.label).addTo(map);
      }
      const bounds = L.latLngBounds(points.map((p) => [p.lat, p.lng] as [number, number]));
      if (points.length === 1) map.setView(bounds.getCenter(), 8);
      else map.fitBounds(bounds, { padding: [28, 28], maxZoom: 9 });
    })();
    return () => {
      cancelled = true;
      map?.remove();
    };
  }, [points]);

  return <div ref={ref} className="h-72 w-full overflow-hidden rounded-lg border border-slate-200 bg-slate-100" role="img" aria-label="Map of the shipment's route" />;
}

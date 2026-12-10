import { useEffect, useRef, useState } from "react";
import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Issue } from "@tools/shared";
import type { LonLat } from "@/lib/geo";
import type { Rings } from "@/lib/preview";

const TILE_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";

type SourceData = Parameters<GeoJSONSource["setData"]>[0];

const EMPTY_COLLECTION = {
  type: "FeatureCollection",
  features: [],
} as unknown as SourceData;

function closedRing(points: LonLat[]): LonLat[] {
  const first = points[0];
  const last = points[points.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) return points;
  return [...points, first];
}

interface MapPreviewProps {
  polygons: Rings[];
  /** 地块中心点，标在地图上；导出的 JPG 里不画这个点 */
  center: LonLat | null;
  fitToken: number;
  /** 几何问题清单：问题点标在地图上，序号写进标记里 */
  diagnostics: Issue[];
}

function collect_points(polygons: Rings[]): LonLat[] {
  return polygons.flatMap((rings) => rings.flat());
}

/** 一个问题点：位置 + 标什么序号 */
interface IssueMarker {
  id: string;
  point: LonLat;
  /** 标记上写的序号 */
  label: string;
  /** 是不是挡住生成的问题 */
  blocking: boolean;
  /** 完整说明，鼠标悬停时显示 */
  title: string;
}

/**
 * 把问题清单摊成地图上的标记
 *
 * 一个问题可能带多个点（自交有几处交叉就有几个点），
 * 标记上写这一处的序号 —— 用户在自己的表里能直接对上。
 */
function issue_markers(diagnostics: Issue[]): IssueMarker[] {
  const markers: IssueMarker[] = [];
  diagnostics.forEach((issue, index) => {
    const points = issue.points ?? [];
    if (points.length === 0) return;
    points.forEach((point, pointIndex) => {
      const label = issue.seqs[pointIndex] !== undefined
        ? String(issue.seqs[pointIndex])
        : String(issue.seqs[0] ?? "");
      markers.push({
        id: `${index}-${pointIndex}`,
        point,
        label,
        blocking: issue.blocking,
        title: `${issue.message}\n${issue.suggestion}`,
      });
    });
  });
  return markers;
}

export function MapPreview({
  polygons,
  center,
  fitToken,
  diagnostics,
}: MapPreviewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const maplibreRef = useRef<typeof import("maplibre-gl") | null>(null);
  const markersRef = useRef<import("maplibre-gl").Marker[]>([]);
  const [ready, setReady] = useState(false);
  const lastFitToken = useRef(-1);
  const lastFitKey = useRef("");

  useEffect(() => {
    let disposed = false;
    let instance: MapLibreMap | null = null;
    let cleanupObserver: (() => void) | null = null;

    (async () => {
      const maplibregl = await import("maplibre-gl");
      if (disposed || !containerRef.current) return;

      maplibregl.setWorkerUrl(workerUrl);
      maplibreRef.current = maplibregl;

      const map = new maplibregl.Map({
        container: containerRef.current,
        style: {
          version: 8,
          sources: {
            esri: {
              type: "raster",
              tiles: [TILE_URL],
              tileSize: 256,
              maxzoom: 19,
              attribution: "Esri, Maxar, Earthstar Geographics",
            },
          },
          layers: [{ id: "esri", type: "raster", source: "esri" }],
        },
        center: [104, 35],
        zoom: 3.2,
        minZoom: 2,
        maxZoom: 19,
        attributionControl: { compact: true },
      });
      instance = map;

      map.addControl(
        new maplibregl.NavigationControl({ showCompass: false }),
        "top-right",
      );
      map.addControl(
        new maplibregl.ScaleControl({ unit: "metric", maxWidth: 120 }),
        "bottom-right",
      );

      map.on("load", () => {
        map.addSource("boundary", { type: "geojson", data: EMPTY_COLLECTION });
        map.addLayer({
          id: "boundary-fill",
          type: "fill",
          source: "boundary",
          paint: { "fill-color": "#2563eb", "fill-opacity": 0.1 },
        });
        map.addLayer({
          id: "boundary-line",
          type: "line",
          source: "boundary",
          paint: { "line-color": "#dc2626", "line-width": 2 },
        });

        // 中心点：只标在地图上，导出的 JPG 不画
        map.addSource("center", { type: "geojson", data: EMPTY_COLLECTION });
        map.addLayer({
          id: "center-point",
          type: "circle",
          source: "center",
          paint: {
            "circle-radius": 6,
            "circle-color": "#2563eb",
            "circle-stroke-width": 2,
            "circle-stroke-color": "#ffffff",
          },
        });

        map.resize();
        setReady(true);
      });

      map.on("error", (event) => {
        console.error("[map]", event.error ?? event);
      });

      const observer = new ResizeObserver(() => map.resize());
      observer.observe(containerRef.current);
      cleanupObserver = () => observer.disconnect();

      mapRef.current = map;
    })();

    return () => {
      disposed = true;
      cleanupObserver?.();
      instance?.remove();
      mapRef.current = null;
      setReady(false);
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;

    // 中心点标记
    const centerSource = map.getSource("center") as GeoJSONSource | undefined;
    if (centerSource) {
      centerSource.setData({
        type: "FeatureCollection",
        features: center
          ? [{
            type: "Feature",
            properties: {},
            geometry: { type: "Point", coordinates: center },
          }]
          : [],
      } as unknown as SourceData);
    }

    const source = map.getSource("boundary") as GeoJSONSource | undefined;
    if (!source) return;

    const usable = polygons.filter((rings) => rings[0]?.length >= 3);
    if (usable.length === 0) {
      source.setData(EMPTY_COLLECTION);
      // 清空后重置，下一次有数据时必定重新定位
      lastFitKey.current = "";
      return;
    }

    source.setData({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {},
          geometry: {
            type: "MultiPolygon",
            coordinates: usable.map((rings) => rings.map(closedRing)),
          },
        },
      ],
    } as unknown as SourceData);

    let minLon = Infinity;
    let minLat = Infinity;
    let maxLon = -Infinity;
    let maxLat = -Infinity;
    for (const [lon, lat] of collect_points(usable)) {
      minLon = Math.min(minLon, lon);
      maxLon = Math.max(maxLon, lon);
      minLat = Math.min(minLat, lat);
      maxLat = Math.max(maxLat, lat);
    }

    // 包围盒变化时重新定位，否则保持用户的平移/缩放
    const key = [minLon, minLat, maxLon, maxLat]
      .map((value) => value.toFixed(7))
      .join(",");
    if (fitToken !== lastFitToken.current || key !== lastFitKey.current) {
      lastFitToken.current = fitToken;
      lastFitKey.current = key;
      map.fitBounds(
        [
          [minLon, minLat],
          [maxLon, maxLat],
        ],
        { padding: 64, duration: 600, maxZoom: 18 },
      );
    }
  }, [polygons, ready, fitToken, center]);

  // 问题点：序号标在地图上，鼠标悬停看说明
  useEffect(() => {
    const map = mapRef.current;
    const maplibregl = maplibreRef.current;
    if (!map || !maplibregl || !ready) return;

    // 先清掉上一轮的标记
    for (const marker of markersRef.current) marker.remove();
    markersRef.current = [];

    for (const item of issue_markers(diagnostics)) {
      const element = document.createElement("div");
      element.className =
        "flex h-6 min-w-6 items-center justify-center rounded-full border-2 " +
        "border-white px-1 text-[11px] font-bold text-white shadow-md " +
        (item.blocking ? "bg-red-600" : "bg-amber-500");
      element.textContent = item.label;
      element.title = item.title;
      markersRef.current.push(
        new maplibregl.Marker({ element })
          .setLngLat(item.point)
          .addTo(map),
      );
    }

    return () => {
      for (const marker of markersRef.current) marker.remove();
      markersRef.current = [];
    };
  }, [diagnostics, ready]);

  return <div ref={containerRef} className="h-full w-full" />;
}

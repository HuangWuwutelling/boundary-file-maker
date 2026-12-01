/**
 * 边界图片（卫星影像底图 + 红色边界）的**纯计算**部分。
 *
 * 这里只算瓦片号、缩放级别、视口和像素坐标，不碰画布 ——
 * 网页端用浏览器的 Canvas 2D，命令行端用 @napi-rs/canvas，
 * 算出来的结果必须一致，所以计算逻辑放在这里共用。
 *
 * 影像来自 Esri World Imagery，瓦片端点带 `Access-Control-Allow-Origin: *`，
 * 浏览器里直接 fetch 下来拼到画布上导出 JPEG，画布不会被污染。
 *
 * 这里**不**走 MapLibre 渲染后截图：那样出图会受相机状态、样式、手动平移影响，
 * 而且分辨率不好控。直接按 z/x/y 拉瓦片拼图更稳定。
 */

/** 瓦片边长（像素） */
export const TILE_SIZE = 256;

/** Esri World Imagery 支持的最大缩放级别 */
export const MAX_ZOOM = 19;

/** 瓦片地址模板。注意是 {z}/{y}/{x} 的顺序，不是常见的 {z}/{x}/{y} */
export const TILE_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";

/** 影像署名，Esri 要求必须显示 */
export const ATTRIBUTION =
  "Esri, Maxar, Earthstar Geographics, and the GIS User Community";

/** 赤道处 1 像素的米数（zoom 0） */
const EQUATOR_METERS_PER_PIXEL = 156543.03392;

export interface BBox {
  minLon: number;
  minLat: number;
  maxLon: number;
  maxLat: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Viewport extends Size {
  zoom: number;
  /** 画布左上角对应的世界像素坐标 */
  originX: number;
  originY: number;
  /** 需要下载的瓦片范围（含端点） */
  tileX0: number;
  tileY0: number;
  tileX1: number;
  tileY1: number;
}

const to_radians = (degree: number) => (degree * Math.PI) / 180;

/** Web Mercator 允许的最大纬度 */
const MAX_LATITUDE = 85.05112878;

function clamp_latitude(lat: number): number {
  return Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, lat));
}

/** 经纬度 → 瓦片坐标（{x, y}，y 从北往南） */
export function lonlat_to_tile(lon: number, lat: number, zoom: number): Point {
  const n = 2 ** zoom;
  const clamped = clamp_latitude(lat);
  const x = Math.floor(((lon + 180) / 360) * n);
  const lat_rad = to_radians(clamped);
  const y = Math.floor(
    ((1 - Math.log(Math.tan(lat_rad) + 1 / Math.cos(lat_rad)) / Math.PI) / 2) *
      n,
  );
  return { x, y };
}

/** 经纬度 → 世界像素坐标（缩放级别下的整张世界地图） */
export function lonlat_to_pixel(lon: number, lat: number, zoom: number): Point {
  const n = 2 ** zoom;
  const clamped = clamp_latitude(lat);
  const x = ((lon + 180) / 360) * n * TILE_SIZE;
  const lat_rad = to_radians(clamped);
  const y =
    ((1 - Math.log(Math.tan(lat_rad) + 1 / Math.cos(lat_rad)) / Math.PI) / 2) *
    n *
    TILE_SIZE;
  return { x, y };
}

/** 世界像素坐标 → 经纬度 */
export function pixel_to_lonlat(x: number, y: number, zoom: number): {
  lon: number;
  lat: number;
} {
  const n = 2 ** zoom;
  const lon = (x / (n * TILE_SIZE)) * 360 - 180;
  const lat_rad =
    Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / (n * TILE_SIZE))));
  return { lon, lat: (lat_rad * 180) / Math.PI };
}

/** 某纬度、某缩放级别下 1 像素对应多少米 */
export function meters_per_pixel(lat: number, zoom: number): number {
  return (EQUATOR_METERS_PER_PIXEL * Math.cos(to_radians(lat))) / 2 ** zoom;
}

/** 经纬度包围盒 */
export function bbox_of(points: { lon: number; lat: number }[]): BBox | null {
  if (points.length === 0) return null;
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  for (const point of points) {
    if (point.lon < minLon) minLon = point.lon;
    if (point.lon > maxLon) maxLon = point.lon;
    if (point.lat < minLat) minLat = point.lat;
    if (point.lat > maxLat) maxLat = point.lat;
  }
  return { minLon, minLat, maxLon, maxLat };
}

/**
 * 选缩放级别：让地块在画布里占到合适比例，四周留白。
 *
 * 先按「画布短边的 70% 装下地块长边」反推需要的米/像素，
 * 再由 Web Mercator 分辨率公式解出 zoom，最后夹到 1~19。
 */
export function pick_zoom(bbox: BBox, canvas: Size): number {
  const midLat = (bbox.minLat + bbox.maxLat) / 2;
  const lonSpan = bbox.maxLon - bbox.minLon;
  const latSpan = bbox.maxLat - bbox.minLat;

  // 换算成地面米数（同一纬度上经度 1° 约 111320·cos(lat) 米）
  const widthMeters = lonSpan * 111320 * Math.cos(to_radians(midLat));
  const heightMeters = latSpan * 110540;
  const spanMeters = Math.max(widthMeters, heightMeters);
  if (!(spanMeters > 0)) return MAX_ZOOM;

  const wantedPixelsPerMeter = (Math.min(canvas.width, canvas.height) * 0.7) /
    spanMeters;
  const zoom = Math.log2(
    wantedPixelsPerMeter * EQUATOR_METERS_PER_PIXEL * Math.cos(to_radians(midLat)),
  );

  return Math.max(1, Math.min(MAX_ZOOM, Math.round(zoom)));
}

/**
 * 计算视口：画布左上角的世界像素坐标，以及要下载的瓦片范围。
 *
 * 地块居中，四周留白。
 */
export function viewport_for(bbox: BBox, zoom: number, canvas: Size): Viewport {
  const topLeft = lonlat_to_pixel(bbox.minLon, bbox.maxLat, zoom);
  const bottomRight = lonlat_to_pixel(bbox.maxLon, bbox.minLat, zoom);

  const centerX = (topLeft.x + bottomRight.x) / 2;
  const centerY = (topLeft.y + bottomRight.y) / 2;
  const originX = centerX - canvas.width / 2;
  const originY = centerY - canvas.height / 2;

  const tileX0 = Math.floor(originX / TILE_SIZE);
  const tileY0 = Math.floor(originY / TILE_SIZE);
  const tileX1 = Math.floor((originX + canvas.width) / TILE_SIZE);
  const tileY1 = Math.floor((originY + canvas.height) / TILE_SIZE);

  return {
    zoom,
    originX,
    originY,
    width: canvas.width,
    height: canvas.height,
    tileX0: Math.max(0, tileX0),
    tileY0: Math.max(0, tileY0),
    tileX1: Math.max(0, tileX1),
    tileY1: Math.max(0, tileY1),
  };
}

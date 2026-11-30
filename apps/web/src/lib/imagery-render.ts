import {
  ATTRIBUTION,
  bbox_of,
  lonlat_to_pixel,
  meters_per_pixel,
  pick_zoom,
  TILE_SIZE,
  TILE_URL,
  viewport_for,
  type BBox,
  type Size,
} from "./imagery.ts";

/** 一个地块环（经纬度） */
export type Ring = { lon: number; lat: number }[];

export interface RenderOptions {
  /** 地块边界，可多块（互不相连的区域） */
  rings: Ring[];
  /** 左上角标注，例如「初步调查 007」 */
  label: string;
  /** 画布尺寸 */
  canvas?: Size;
  /** 边界线颜色，默认红色 */
  boundaryColor?: string;
}

/** 默认画布尺寸 */
export const DEFAULT_CANVAS: Size = { width: 1200, height: 900 };

/** 边界线默认颜色（红） */
export const DEFAULT_BOUNDARY_COLOR = "#dc2626";

/** 拼图失败时的降级底色 */
const FALLBACK_BACKGROUND = "#d9dee3";

function tile_url(zoom: number, x: number, y: number): string {
  return TILE_URL
    .replace("{z}", String(zoom))
    .replace("{x}", String(x))
    .replace("{y}", String(y));
}

/** 取一张瓦片；失败返回 null（缺哪张补哪张的底色） */
async function fetch_tile(
  zoom: number,
  x: number,
  y: number,
): Promise<ImageBitmap | null> {
  try {
    const response = await fetch(tile_url(zoom, x, y));
    if (!response.ok) return null;
    const blob = await response.blob();
    return await createImageBitmap(blob);
  } catch {
    return null;
  }
}

/** 取一个「好看」的刻度长度：1 / 2 / 5 × 10^n */
function nice_length(meters: number): number {
  if (!(meters > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(meters));
  const normalized = meters / power;
  const step = normalized >= 5 ? 5 : normalized >= 2 ? 2 : 1;
  return step * power;
}

function draw_label(
  context: CanvasRenderingContext2D,
  text: string,
): void {
  if (!text) return;
  context.font = "600 20px system-ui, sans-serif";
  const metrics = context.measureText(text);
  const padding = 10;
  const boxWidth = metrics.width + padding * 2;
  const boxHeight = 34;

  context.fillStyle = "rgba(255, 255, 255, 0.88)";
  context.strokeStyle = "rgba(0, 0, 0, 0.25)";
  context.lineWidth = 1;
  context.beginPath();
  context.roundRect(12, 12, boxWidth, boxHeight, 6);
  context.fill();
  context.stroke();

  context.fillStyle = "#111827";
  context.textBaseline = "middle";
  context.fillText(text, 12 + padding, 12 + boxHeight / 2);
}

function draw_north_arrow(
  context: CanvasRenderingContext2D,
  width: number,
): void {
  const x = width - 38;
  context.save();
  context.fillStyle = "rgba(255, 255, 255, 0.88)";
  context.strokeStyle = "rgba(0, 0, 0, 0.25)";
  context.lineWidth = 1;
  context.beginPath();
  context.roundRect(x - 24, 12, 48, 68, 6);
  context.fill();
  context.stroke();

  context.fillStyle = "#111827";
  context.beginPath();
  context.moveTo(x, 22);
  context.lineTo(x - 9, 48);
  context.lineTo(x, 41);
  context.closePath();
  context.fill();

  context.beginPath();
  context.moveTo(x, 22);
  context.lineTo(x + 9, 48);
  context.lineTo(x, 41);
  context.closePath();
  context.fill();

  context.font = "600 15px system-ui, sans-serif";
  context.textAlign = "center";
  context.textBaseline = "top";
  context.fillText("N", x, 54);
  context.restore();
}

function draw_scale_bar(
  context: CanvasRenderingContext2D,
  metersPerPixel: number,
  height: number,
): void {
  const targetPixels = 150;
  const length = nice_length(targetPixels * metersPerPixel);
  const barPixels = length / metersPerPixel;

  const x = 16;
  const y = height - 34;

  context.save();
  context.fillStyle = "rgba(255, 255, 255, 0.88)";
  context.strokeStyle = "rgba(0, 0, 0, 0.25)";
  context.lineWidth = 1;
  context.beginPath();
  context.roundRect(x - 6, y - 24, barPixels + 12, 46, 6);
  context.fill();
  context.stroke();

  context.fillStyle = "#111827";
  context.strokeStyle = "#111827";
  context.lineWidth = 2;
  context.beginPath();
  context.moveTo(x, y);
  context.lineTo(x + barPixels, y);
  context.stroke();
  context.beginPath();
  context.moveTo(x, y - 4);
  context.lineTo(x, y + 4);
  context.moveTo(x + barPixels, y - 4);
  context.lineTo(x + barPixels, y + 4);
  context.stroke();

  context.font = "12px system-ui, sans-serif";
  context.textAlign = "center";
  context.textBaseline = "bottom";
  context.fillText("0", x, y - 6);
  context.fillText(
    `${length} 米`,
    x + barPixels / 2,
    y + 18,
  );
  context.restore();
}

function draw_attribution(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
): void {
  context.save();
  context.font = "11px system-ui, sans-serif";
  context.textAlign = "right";
  context.textBaseline = "bottom";
  context.fillStyle = "rgba(255, 255, 255, 0.85)";
  const metrics = context.measureText(ATTRIBUTION);
  const ascent = metrics.actualBoundingBoxAscent || 11;
  const descent = metrics.actualBoundingBoxDescent || 3;
  const textHeight = ascent + descent;
  context.fillRect(
    width - metrics.width - 12,
    height - textHeight - 8,
    metrics.width + 8,
    textHeight + 4,
  );
  context.fillStyle = "#374151";
  context.fillText(ATTRIBUTION, width - 8, height - 6);
  context.restore();
}

/**
 * 生成边界图片。
 *
 * 流程：算视口 → 并发拉瓦片拼到底图 → 描红色边界 → 画标注 → 导出 JPEG。
 *
 * @returns JPEG 的 Blob
 */
export async function render_boundary_jpeg(
  options: RenderOptions,
): Promise<Blob> {
  const canvasSize = options.canvas ?? DEFAULT_CANVAS;
  const points = options.rings.flat();
  const bbox: BBox | null = bbox_of(points);
  if (!bbox) {
    throw new Error("没有可用的地块边界");
  }

  const zoom = pick_zoom(bbox, canvasSize);
  const viewport = viewport_for(bbox, zoom, canvasSize);

  const canvas = document.createElement("canvas");
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("无法创建画布");

  context.fillStyle = FALLBACK_BACKGROUND;
  context.fillRect(0, 0, viewport.width, viewport.height);

  // 拼底图
  const tiles: Promise<ImageBitmap | null>[] = [];
  for (let x = viewport.tileX0; x <= viewport.tileX1; x++) {
    for (let y = viewport.tileY0; y <= viewport.tileY1; y++) {
      tiles.push(fetch_tile(viewport.zoom, x, y));
    }
  }
  const bitmaps = await Promise.all(tiles);

  let index = 0;
  for (let x = viewport.tileX0; x <= viewport.tileX1; x++) {
    for (let y = viewport.tileY0; y <= viewport.tileY1; y++) {
      const bitmap = bitmaps[index++];
      if (!bitmap) continue;
      const dx = x * TILE_SIZE - viewport.originX;
      const dy = y * TILE_SIZE - viewport.originY;
      context.drawImage(bitmap, dx, dy);
      bitmap.close?.();
    }
  }

  // 描红色边界
  context.strokeStyle = options.boundaryColor ?? DEFAULT_BOUNDARY_COLOR;
  context.lineWidth = 3;
  context.lineJoin = "round";
  for (const ring of options.rings) {
    if (ring.length < 2) continue;
    context.beginPath();
    ring.forEach((point, i) => {
      const pixel = lonlat_to_pixel(point.lon, point.lat, viewport.zoom);
      const x = pixel.x - viewport.originX;
      const y = pixel.y - viewport.originY;
      if (i === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    });
    context.closePath();
    context.stroke();
  }

  // 标注
  draw_label(context, options.label);
  draw_north_arrow(context, viewport.width);
  draw_scale_bar(
    context,
    meters_per_pixel((bbox.minLat + bbox.maxLat) / 2, viewport.zoom),
    viewport.height,
  );
  draw_attribution(context, viewport.width, viewport.height);

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("图片导出失败"))),
      "image/jpeg",
      0.92,
    );
  });
}

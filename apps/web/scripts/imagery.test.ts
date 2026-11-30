import assert from "node:assert/strict";
import { test } from "node:test";
import {
  lonlat_to_pixel,
  lonlat_to_tile,
  MAX_ZOOM,
  meters_per_pixel,
  pick_zoom,
  pixel_to_lonlat,
  TILE_SIZE,
  viewport_for,
  type BBox,
} from "../src/lib/imagery.ts";

const PARCEL: BBox = {
  minLon: 118.7448,
  minLat: 34.0921,
  maxLon: 118.7471,
  maxLat: 34.0948,
};

test("lonlat_to_tile：原点与网格对齐", () => {
  assert.deepEqual(lonlat_to_tile(0, 0, 0), { x: 0, y: 0 });
  assert.deepEqual(lonlat_to_tile(0, 0, 1), { x: 1, y: 1 });
  assert.deepEqual(lonlat_to_tile(-180, 85.0511, 1), { x: 0, y: 0 });
  assert.deepEqual(lonlat_to_tile(179.999, -85.0511, 1), { x: 1, y: 1 });
});

test("lonlat_to_tile：经度决定 x，纬度决定 y 且北小南大", () => {
  const north = lonlat_to_tile(117, 40, 10);
  const south = lonlat_to_tile(117, 30, 10);
  assert.equal(north.x, south.x, "同一经度 x 相同");
  assert.ok(north.y < south.y, "北边的 y 更小");
});

test("lonlat_to_pixel：世界像素坐标", () => {
  assert.deepEqual(lonlat_to_pixel(0, 0, 1), { x: 256, y: 256 });
  assert.deepEqual(lonlat_to_pixel(-180, 0, 0), { x: 0, y: 128 });
});

test("pixel_to_lonlat 与 lonlat_to_pixel 互逆", () => {
  const pixel = lonlat_to_pixel(117.5, 34.2, 12);
  const back = pixel_to_lonlat(pixel.x, pixel.y, 12);
  assert.ok(Math.abs(back.lon - 117.5) < 1e-9);
  assert.ok(Math.abs(back.lat - 34.2) < 1e-9);
});

test("meters_per_pixel：随缩放级别减半", () => {
  const z10 = meters_per_pixel(34, 10);
  const z11 = meters_per_pixel(34, 11);
  assert.ok(Math.abs(z10 / z11 - 2) < 1e-9);
  assert.ok(Math.abs(meters_per_pixel(0, 10) - 156543.03392 / 1024) < 1e-6);
});

test("pick_zoom：地块越小，缩放级别越高", () => {
  const small = pick_zoom(PARCEL, { width: 1200, height: 900 });
  const big = pick_zoom({
    minLon: 118.0,
    minLat: 33.5,
    maxLon: 119.0,
    maxLat: 34.5,
  }, { width: 1200, height: 900 });
  assert.ok(small > big, `小地块 ${small} 应比大地块 ${big} 放大更多`);
});

test("pick_zoom：落在 1~19 之间", () => {
  assert.ok(pick_zoom(PARCEL, { width: 1200, height: 900 }) <= MAX_ZOOM);
  assert.ok(pick_zoom(PARCEL, { width: 1200, height: 900 }) >= 1);
  const tiny = pick_zoom({
    minLon: 118.7448,
    minLat: 34.0921,
    maxLon: 118.7449,
    maxLat: 34.0922,
  }, { width: 1200, height: 900 });
  assert.equal(tiny, MAX_ZOOM, "极小地块顶到最大级别");
});

test("viewport_for：地块完整落在画布内", () => {
  const zoom = pick_zoom(PARCEL, { width: 1200, height: 900 });
  const viewport = viewport_for(PARCEL, zoom, { width: 1200, height: 900 });

  const topLeft = pixel_to_lonlat(viewport.originX, viewport.originY, zoom);
  const bottomRight = pixel_to_lonlat(
    viewport.originX + viewport.width,
    viewport.originY + viewport.height,
    zoom,
  );
  assert.ok(topLeft.lon <= PARCEL.minLon, "西侧留有余量");
  assert.ok(topLeft.lat >= PARCEL.maxLat, "北侧留有余量");
  assert.ok(bottomRight.lon >= PARCEL.maxLon, "东侧留有余量");
  assert.ok(bottomRight.lat <= PARCEL.minLat, "南侧留有余量");
});

test("viewport_for：瓦片范围覆盖整个画布", () => {
  const zoom = pick_zoom(PARCEL, { width: 1200, height: 900 });
  const viewport = viewport_for(PARCEL, zoom, { width: 1200, height: 900 });

  assert.ok(viewport.tileX1 >= viewport.tileX0);
  assert.ok(viewport.tileY1 >= viewport.tileY0);
  assert.ok(viewport.tileY0 >= 0, "不会取到负的瓦片行");
  assert.ok(viewport.tileX0 >= 0);

  const coveredWidth = (viewport.tileX1 - viewport.tileX0 + 1) * TILE_SIZE;
  const coveredHeight = (viewport.tileY1 - viewport.tileY0 + 1) * TILE_SIZE;
  assert.ok(coveredWidth >= viewport.width, "瓦片要盖住画布宽度");
  assert.ok(coveredHeight >= viewport.height, "瓦片要盖住画布高度");
});

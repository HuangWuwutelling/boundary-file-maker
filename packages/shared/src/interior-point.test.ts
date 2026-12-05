import assert from "node:assert/strict";
import { test } from "node:test";
import {
  interior_point_of,
  is_inside_polygons,
} from "./interior-point.ts";
import { centroid_of } from "./centroid.ts";

type Point = [number, number];
/** 一个多边形 = 外环 + 可选内环 */
type Polygon = Point[][];

/**
 * 测试用的独立射线法判定，不复用被测模块的实现，
 * 免得「用同一个算法验证自己」。
 */
function insideRing(point: Point, ring: Point[]): boolean {
  const [x, y] = point;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const crosses = (yi > y) !== (yj > y);
    if (crosses && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/** 点是否落在这个多边形内（外环内、且不在洞里） */
function insidePolygon(point: Point, polygon: Polygon): boolean {
  if (!insideRing(point, polygon[0])) return false;
  return !polygon.slice(1).some((hole) => insideRing(point, hole));
}

/** L 形凹地块：面积质心 (1.357, 1.357) 落在地块外部 */
const L_POLY: Polygon = [[
  [0, 0],
  [0, 4],
  [1, 4],
  [1, 1],
  [4, 1],
  [4, 0],
]];

/** U 形凹地块，关于 x=1.5 对称 */
const U_POLY: Polygon = [[
  [0, 0],
  [3, 0],
  [3, 3],
  [2, 3],
  [2, 1],
  [1, 1],
  [1, 3],
  [0, 3],
]];

/** 点到环边界的最短距离（独立实现，用来验证「离边界最远」） */
function distanceToBoundary(ring: Point[], point: Point): number {
  let min = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    let t = len2 === 0
      ? 0
      : ((point[0] - x1) * dx + (point[1] - y1) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const px = x1 + t * dx;
    const py = y1 + t * dy;
    min = Math.min(min, Math.hypot(point[0] - px, point[1] - py));
  }
  return min;
}

/**
 * 细网格暴力搜索：找出离边界最远的点及其距离。
 *
 * 用独立的实现当基准，避免「拿被测算法验证被测算法」。
 */
function bruteForcePole(
  ring: Point[],
  steps = 240,
): { clearance: number; point: Point } {
  const xs = ring.map((point) => point[0]);
  const ys = ring.map((point) => point[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  let best = { clearance: -1, point: [0, 0] as Point };
  for (let i = 0; i <= steps; i++) {
    for (let j = 0; j <= steps; j++) {
      const point: Point = [
        minX + ((maxX - minX) * i) / steps,
        minY + ((maxY - minY) * j) / steps,
      ];
      if (!insideRing(point, ring)) continue;
      const clearance = distanceToBoundary(ring, point);
      if (clearance > best.clearance) best = { clearance, point };
    }
  }
  return best;
}

/** 方形地块，中央挖一个洞 */
const HOLED_POLY: Polygon = [[
  [0, 0],
  [4, 0],
  [4, 4],
  [0, 4],
], [
  [1, 1],
  [1, 3],
  [3, 3],
  [3, 1],
]];

test("内部点落在地块范围内", () => {
  const point = interior_point_of([L_POLY]);
  assert.ok(point, "应返回内部点");
  assert.ok(
    insidePolygon(point, L_POLY),
    `内部点 ${point} 应落在 L 形地块内`,
  );
});

test("凹地块：面积质心在外部，内部点在内部", () => {
  const areaCentroid = centroid_of([L_POLY]);
  assert.ok(areaCentroid);
  assert.ok(
    !insidePolygon(areaCentroid, L_POLY),
    "前置条件：面积质心应落在地块外",
  );
  const point = interior_point_of([L_POLY]);
  assert.ok(point);
  assert.ok(insidePolygon(point, L_POLY));
});

test("凸地块：内部点仍在几何中心附近", () => {
  const square: Polygon = [[[0, 0], [2, 0], [2, 2], [0, 2]]];
  const point = interior_point_of([square]);
  assert.ok(point);
  assert.ok(insidePolygon(point, square));
  assert.ok(Math.abs(point[0] - 1) < 0.05, `实际 ${point[0]}`);
  assert.ok(Math.abs(point[1] - 1) < 0.05, `实际 ${point[1]}`);
});

test("U 形凹地块：内部点落在 U 臂内而不是缺口里", () => {
  const point = interior_point_of([U_POLY]);
  assert.ok(point);
  assert.ok(
    insidePolygon(point, U_POLY),
    `内部点 ${point} 应落在 U 形地块内`,
  );
});

test("凹地块：内部点离边界的距离接近暴力搜索的最大值", () => {
  // 用独立实现的细网格暴力搜索当基准：
  // 内部点必须是「离边界最远」的点，漏掉某个象限就会明显偏小。
  for (const [name, polygon] of [["U 形", U_POLY], ["L 形", L_POLY]]) {
    const truth = bruteForcePole(polygon[0]);
    const point = interior_point_of([polygon]);
    assert.ok(point, `${name}：应返回内部点`);
    const clearance = distanceToBoundary(polygon[0], point);
    assert.ok(
      clearance >= truth.clearance * 0.98,
      `${name}：离边界 ${clearance.toFixed(4)}，` +
        `暴力搜索最大值 ${truth.clearance.toFixed(4)}`,
    );
  }
});

test("带孔洞：内部点不落在洞里", () => {
  const point = interior_point_of([HOLED_POLY]);
  assert.ok(point);
  assert.ok(insidePolygon(point, HOLED_POLY));
});

test("多个多边形：内部点落在其中某一个内", () => {
  const polygons: Polygon[] = [
    [[[0, 0], [1, 0], [1, 1], [0, 1]]],
    [[[10, 10], [12, 10], [12, 12], [10, 12]]],
  ];
  const point = interior_point_of(polygons);
  assert.ok(point);
  const inSome = polygons.some((polygon) => insidePolygon(point, polygon));
  assert.ok(inSome, `内部点 ${point} 应落在某个多边形内`);
});

test("退化的共线点 → null", () => {
  assert.equal(interior_point_of([[[[0, 0], [1, 1], [2, 2]]]]), null);
});

test("空输入 → null", () => {
  assert.equal(interior_point_of([]), null);
  assert.equal(interior_point_of([[]]), null);
});

test("is_inside_polygons：外部点判定为 false", () => {
  const square: Polygon[] = [[[[0, 0], [2, 0], [2, 2], [0, 2]]]];
  assert.equal(is_inside_polygons([1, 1], square), true);
  assert.equal(is_inside_polygons([3, 1], square), false);
  assert.equal(is_inside_polygons([1, -1], square), false);
});

test("is_inside_polygons：洞内的点判定为 false", () => {
  assert.equal(is_inside_polygons([2, 2], [HOLED_POLY]), false);
  assert.equal(is_inside_polygons([0.5, 0.5], [HOLED_POLY]), true);
});

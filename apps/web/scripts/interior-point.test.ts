import assert from "node:assert/strict";
import { test } from "node:test";
import {
  interior_point_of,
  is_inside_polygons,
} from "../src/lib/interior-point.ts";
import { centroid_of } from "../src/lib/centroid.ts";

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
  const u: Polygon = [[
    [0, 0],
    [3, 0],
    [3, 3],
    [2, 3],
    [2, 1],
    [1, 1],
    [1, 3],
    [0, 3],
  ]];
  const point = interior_point_of([u]);
  assert.ok(point);
  assert.ok(
    insidePolygon(point, u),
    `内部点 ${point} 应落在 U 形地块内`,
  );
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

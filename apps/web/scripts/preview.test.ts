import assert from "node:assert/strict";
import { test } from "node:test";
import { preview_source } from "../src/lib/preview.ts";

type Point = [number, number];

/** 测试用的独立射线法判定 */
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

/** L 形地块的经纬度轮廓（与 L_CSV 同形） */
const L_RING: Point[] = [
  [117.0, 34.0],
  [117.0, 34.004],
  [117.001, 34.004],
  [117.001, 34.001],
  [117.004, 34.001],
  [117.004, 34.0],
];

const L_CSV = `编号,经度,纬度
1,117.0000,34.0000
2,117.0000,34.0040
3,117.0010,34.0040
4,117.0010,34.0010
5,117.0040,34.0010
6,117.0040,34.0000`;

test("CSV 预览的中心点落在地块范围内", () => {
  const preview = preview_source("csv", L_CSV, 39);
  assert.equal(preview.error, null);
  assert.ok(preview.center, "应给出中心点");
  assert.ok(
    insideRing(preview.center, L_RING),
    `中心点 ${preview.center} 应落在 L 形地块内`,
  );
});

test("CSV 预览：中心点不是凹形地块的面积质心", () => {
  const preview = preview_source("csv", L_CSV, 39);
  assert.ok(preview.center);
  // 面积质心约在 (117.001357, 34.001357)，落在 L 形缺口里
  assert.ok(
    !insideRing(preview.center, L_RING) ||
      Math.abs(preview.center[0] - 117.001357) > 1e-6 ||
      Math.abs(preview.center[1] - 34.001357) > 1e-6,
    `中心点 ${preview.center} 不应是面积质心`,
  );
});

test("空输入 → 没有中心点", () => {
  const preview = preview_source("csv", "", 39);
  assert.equal(preview.center, null);
});

test("6 度带坐标：状态行显示识别到的带号，而不是 null", () => {
  // X 前两位是 12 → 6 度带，本工具只支持 3 度带（25~45）。
  // 报错的同时仍应告诉用户「识别到的带号是多少」，
  // 否则状态行会显示「投影坐标 · 带号 null」。
  const csv = `编号,X,Y
1,12500000.000,3759243.435
2,12500100.000,3759250.435
3,12500200.000,3759260.435`;
  const preview = preview_source("csv", csv, 38);
  assert.match(preview.label, /带号 12/, `实际状态行：${preview.label}`);
  assert.doesNotMatch(preview.label, /null/);
  assert.match(preview.error ?? "", /带号不在范围内/);
});

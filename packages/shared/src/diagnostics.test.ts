import assert from "node:assert/strict";
import { test } from "node:test";
import { type CoordinateRow } from "./csv-rows.ts";
import {
  detect_ring_issues,
  detect_ring_relation,
  detect_self_intersection,
  group_rings,
  ring_orientation,
} from "./diagnostics.ts";

/** 按给定的坐标点造一段环，序号从 start_seq 起顺延 */
function ring(points: [number, number][], start_seq = 1): CoordinateRow[] {
  return points.map(([x, y], index) => ({
    seq: start_seq + index,
    line: start_seq + index,
    x,
    y,
  }));
}

/** 顺时针的外环（ESRI 约定：外环顺时针） */
const OUTER_CW = ring([
  [0, 0],
  [0, 100],
  [100, 100],
  [100, 0],
  [0, 0],
]);

/** 逆时针的内环（洞） */
const HOLE_CCW = ring(
  [
    [25, 25],
    [75, 25],
    [75, 75],
    [25, 75],
    [25, 25],
  ],
  10,
);

/** 顺时针的内环 —— 绕向与包含关系矛盾 */
const HOLE_CW = ring(
  [
    [25, 25],
    [25, 75],
    [75, 75],
    [75, 25],
    [25, 25],
  ],
  10,
);

test("绕向：顺时针为负、逆时针为正", () => {
  assert.ok(ring_orientation(OUTER_CW) < 0, "外环应为顺时针");
  assert.ok(ring_orientation(HOLE_CCW) > 0, "洞应为逆时针");
});

test("自交：蝴蝶结报一处交叉，并给出涉及的序号", () => {
  const bowtie = ring([
    [0, 0],
    [100, 100],
    [100, 0],
    [0, 100],
  ]);
  const issue = detect_self_intersection(bowtie);
  assert.ok(issue, "应报出自交");
  assert.equal(issue.kind, "self_intersection");
  assert.equal(issue.blocking, true);
  assert.deepEqual(issue.seqs, [1, 2, 3, 4]);
  assert.ok(issue.suggestion.includes("空行"));
});

test("自交：正方形没有自交", () => {
  assert.equal(detect_self_intersection(OUTER_CW), null);
});

test("自交：自交会给出交点坐标（给地图打点）", () => {
  const bowtie = ring([
    [0, 0],
    [100, 100],
    [100, 0],
    [0, 100],
  ]);
  const issue = detect_self_intersection(bowtie, (x, y) => [x, y]);
  assert.ok(issue?.points && issue.points.length === 1);
  assert.deepEqual(issue.points[0], [50, 50]);
});

test("关系：洞在外环内部 → nested", () => {
  assert.equal(detect_ring_relation(OUTER_CW, HOLE_CCW), "nested");
});

test("关系：两段分开 → disjoint", () => {
  const far = ring(
    [
      [500, 500],
      [500, 600],
      [600, 600],
      [600, 500],
      [500, 500],
    ],
    20,
  );
  assert.equal(detect_ring_relation(OUTER_CW, far), "disjoint");
});

test("关系：边互相穿过 → crossing", () => {
  const overlapping = ring(
    [
      [50, 50],
      [50, 150],
      [150, 150],
      [150, 50],
      [50, 50],
    ],
    30,
  );
  assert.equal(detect_ring_relation(OUTER_CW, overlapping), "crossing");
});

test("分组：洞与外环分成一组，面积按洞扣除", () => {
  const { groups, issues } = group_rings([OUTER_CW, HOLE_CCW]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].holes.length, 1);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].kind, "ring_in_ring");
  assert.equal(issues[0].blocking, false);
  assert.deepEqual(issues[0].seqs, [10, 11, 12, 13, 14]);
});

test("分组：绕向与包含关系矛盾 → 报错让人改", () => {
  const { groups, issues } = group_rings([OUTER_CW, HOLE_CW]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].holes.length, 0, "矛盾时不认成洞");
  assert.equal(issues.length, 1);
  assert.equal(issues[0].kind, "orientation_conflict");
  assert.equal(issues[0].blocking, true);
  assert.ok(issues[0].suggestion.includes("点序"));
});

test("分组：两段互相穿过 → 报错", () => {
  const overlapping = ring(
    [
      [50, 50],
      [50, 150],
      [150, 150],
      [150, 50],
      [50, 50],
    ],
    30,
  );
  const { issues } = group_rings([OUTER_CW, overlapping]);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].kind, "ring_overlap");
  assert.equal(issues[0].blocking, true);
});

test("问题清单：自交 + 洞一起报", () => {
  const bowtie = ring([
    [200, 200],
    [300, 300],
    [300, 200],
    [200, 300],
  ]);
  const issues = detect_ring_issues([OUTER_CW, HOLE_CCW, bowtie]);
  const kinds = issues.map((issue) => issue.kind);
  assert.ok(kinds.includes("self_intersection"));
  assert.ok(kinds.includes("ring_in_ring"));
});

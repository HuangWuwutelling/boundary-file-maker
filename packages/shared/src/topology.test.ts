import assert from "node:assert/strict";
import { test } from "node:test";

import {
  count_self_intersections,
  find_ring_crossings,
  implicit_ring_ranges,
  same_coordinate,
} from "./topology.ts";
import { split_implicit_rings } from "./csv-blocks.ts";

const point = (x: number, y: number) => ({ x, y });

test("坐标相等：1 微米内算同一个点", () => {
  assert.equal(same_coordinate([100, 200], [100, 200]), true);
  assert.equal(same_coordinate([100, 200], [100.0000005, 200]), true);
  assert.equal(same_coordinate([100, 200], [100.001, 200]), false);
});

test("隐式闭环：末点重复首点 → 切成一段，不动原样", () => {
  const points = [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
    [0, 0],
  ];
  const ranges = implicit_ring_ranges(points, same_coordinate);
  assert.equal(ranges.length, 1);
  assert.deepEqual(ranges[0], { start: 0, end: 4 });
});

test("隐式闭环：中间回到首点 → 切成两段", () => {
  const points = [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 0],
    [20, 20],
    [30, 20],
    [30, 30],
    [20, 20],
  ];
  const ranges = implicit_ring_ranges(points, same_coordinate);
  assert.equal(ranges.length, 2);
  assert.deepEqual(ranges[0], { start: 0, end: 3 });
  assert.deepEqual(ranges[1], { start: 4, end: 7 });
});

test("隐式闭环：切出来不足 3 点 → 不切", () => {
  // 第二个环只有 2 个点，不成环，整块当一整块
  const points = [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 0],
    [20, 20],
  ];
  const ranges = implicit_ring_ranges(points, same_coordinate);
  assert.equal(ranges.length, 1);
});

test("自交检测：正方形没有自交", () => {
  const ring = [
    point(0, 0),
    point(10, 0),
    point(10, 10),
    point(0, 10),
    point(0, 0),
  ];
  assert.equal(count_self_intersections(ring), 0);
});

test("自交检测：蝴蝶结（8 字）有 1 处自交", () => {
  const ring = [
    point(0, 0),
    point(10, 10),
    point(10, 0),
    point(0, 10),
    point(0, 0),
  ];
  assert.equal(count_self_intersections(ring), 1);
});

test("自交检测：闭合环的首尾重合不算自交（两种闭合写法）", () => {
  // 末点重复首点：接缝在第 0 段与第 n-2 段之间
  const closed = [
    point(0, 0),
    point(10, 0),
    point(10, 10),
    point(0, 10),
    point(0, 0),
  ];
  // 末点不重复首点：接缝在第 0 段与第 n-1 段之间
  const open = [
    point(0, 0),
    point(10, 0),
    point(10, 10),
    point(0, 10),
  ];
  assert.equal(count_self_intersections(closed), 0);
  assert.equal(count_self_intersections(open), 0);
});

test("自交检测：两个共享一个顶点的环片段不算真交叉", () => {
  // 两段折线在同一点相接（不是穿过），不该算自交
  const ring = [
    point(0, 0),
    point(10, 0),
    point(20, 0),
    point(10, 5),
    point(0, 0),
  ];
  assert.equal(count_self_intersections(ring), 0);
});

test("自交检测：找出自交的 part", () => {
  const clean = [point(0, 0), point(10, 0), point(10, 10), point(0, 0)];
  const bowtie = [point(0, 0), point(10, 10), point(10, 0), point(0, 10), point(0, 0)];
  const found = find_ring_crossings([clean, bowtie]);
  assert.equal(found.length, 1);
  assert.equal(found[0].part, 1);
  assert.equal(found[0].crossings, 1);
});

test("CSV 拆分：没有隐式闭环时原样返回", () => {
  const block = "1,39547228.491,3797916.479\n2,39547246.449,3798076.324\n3,39547399.598,3798062.844";
  const result = split_implicit_rings(block);
  assert.equal(result.splits, 0);
  assert.deepEqual(result.blocks, [block]);
});

test("CSV 拆分：按重复首点拆成两块", () => {
  // 每块区域用「重复自己的首点」闭合
  const block = [
    "1,100,100",
    "2,110,100",
    "3,110,110",
    "1,100,100",
    "4,200,200",
    "5,210,200",
    "6,210,210",
    "4,200,200",
  ].join("\n");
  const result = split_implicit_rings(block);
  assert.equal(result.splits, 1);
  assert.equal(result.blocks.length, 2);
  assert.equal(result.blocks[0].split("\n").length, 4);
  assert.equal(result.blocks[1].split("\n").length, 4);
});

test("CSV 拆分：只有后面的区域闭合 → 整块不拆", () => {
  // 第一块没有闭合点，几何上分不出边界，整块当一块处理
  const block = [
    "1,100,100",
    "2,110,100",
    "3,110,110",
    "4,200,200",
    "5,210,200",
    "6,210,210",
    "4,200,200",
  ].join("\n");
  const result = split_implicit_rings(block);
  assert.equal(result.splits, 0);
  assert.deepEqual(result.blocks, [block]);
});

test("CSV 拆分：表头跟着第一块走", () => {
  const block = [
    "序号,X,Y",
    "1,100,100",
    "2,110,100",
    "3,110,110",
    "1,100,100",
    "4,200,200",
    "5,210,200",
    "6,210,210",
    "4,200,200",
  ].join("\n");
  const result = split_implicit_rings(block);
  assert.equal(result.splits, 1);
  assert.ok(result.blocks[0].startsWith("序号,X,Y"));
  assert.ok(!result.blocks[1].includes("序号"));
});

test("CSV 拆分：末点重复首点（本来就闭合）不算拆分", () => {
  const block = [
    "1,100,100",
    "2,110,100",
    "3,110,110",
    "1,100,100",
  ].join("\n");
  const result = split_implicit_rings(block);
  assert.equal(result.splits, 0);
  assert.deepEqual(result.blocks, [block]);
});

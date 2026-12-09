import assert from "node:assert/strict";
import { test } from "node:test";
import { csv_file_name, split_csv_blocks, with_index } from "./csv-blocks.ts";

const MULTI = `编号,X,Y
1,39547228.491,3797916.479
2,39547246.449,3798076.324

1,39546228.491,3797716.479
2,39546246.449,3797876.324`;

test("空行把 CSV 拆成多块", () => {
  const blocks = split_csv_blocks(MULTI);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].split("\n").length, 3); // 表头 + 2 行
  assert.equal(blocks[1].split("\n").length, 2); // 2 行，无表头
});

test("没有空行时只有一块", () => {
  assert.deepEqual(split_csv_blocks("a\nb\nc"), ["a\nb\nc"]);
});

test("Excel 写成 `,,` 的空行也当分隔符", () => {
  const blocks = split_csv_blocks("编号,X,Y\n1,2,3\n,,\n1,4,5");
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0], "编号,X,Y\n1,2,3");
  assert.equal(blocks[1], "1,4,5");
});

test("忽略首尾空行与连续空行", () => {
  assert.deepEqual(split_csv_blocks("\n\na\n\n\nb\n\n"), ["a", "b"]);
});

test("空文本 → 没有块", () => {
  assert.deepEqual(split_csv_blocks(""), []);
  assert.deepEqual(split_csv_blocks("\n \n"), []);
});

test("去掉 BOM", () => {
  const blocks = split_csv_blocks("﻿编号,X,Y\n1,2,3");
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].startsWith("编号"), true);
});

test("with_index：序号加在扩展名之前", () => {
  assert.equal(with_index("地块.csv", 0), "地块_1.csv");
  assert.equal(with_index("地块.csv", 1), "地块_2.csv");
  assert.equal(with_index("a.b.csv", 0), "a.b_1.csv");
  assert.equal(with_index("noext", 0), "noext_1");
});

test("csv_file_name：.txt 统一改成 .csv", () => {
  assert.equal(csv_file_name("地块1.txt", 0, 1), "地块1.csv");
  assert.equal(csv_file_name("地块1.CSV", 0, 1), "地块1.CSV");
});

test("csv_file_name：多块时插序号，仍是 .csv", () => {
  assert.equal(csv_file_name("地块1.txt", 0, 2), "地块1_1.csv");
  assert.equal(csv_file_name("地块1.txt", 1, 2), "地块1_2.csv");
  assert.equal(csv_file_name("地块1.csv", 1, 2), "地块1_2.csv");
});

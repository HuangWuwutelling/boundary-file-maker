import assert from "node:assert/strict";
import { test } from "node:test";
import { normalize_csv, normalize_csv_columns } from "./csv-normalize.ts";
import { split_csv_blocks } from "./csv-blocks.ts";

/** 缺带号（X 只有 6 位）+ 空行分隔的两块区域 */
const ZONE_LESS_MULTI = `编号,X,Y
1,489389.1717,2495579.761
2,489415.673,2495604.978

1,737956.6998,2544339.833
2,737919.0184,2544344.946`;

test("补带号时保留空行（空行是多区域的分隔符）", () => {
  const result = normalize_csv(ZONE_LESS_MULTI, 37);
  assert.equal(result.zone_applied, true);
  assert.ok(
    result.text.includes("\n\n"),
    `空行必须保留，实际:\n${result.text}`,
  );
});

test("补带号后仍能按空行拆成两块", () => {
  const result = normalize_csv(ZONE_LESS_MULTI, 37);
  const blocks = split_csv_blocks(result.text);
  assert.equal(blocks.length, 2, "应拆成两块");
});

test("Excel 的 `,,` 空行在补带号后仍当分隔符", () => {
  const excel = ZONE_LESS_MULTI.replace("\n\n", "\n,,\n");
  const result = normalize_csv(excel, 37);
  const blocks = split_csv_blocks(result.text);
  assert.equal(blocks.length, 2, "应拆成两块");
  assert.ok(
    blocks.every((block) => !block.includes(",,")),
    `全空行不该留在数据块里:\n${result.text}`,
  );
});

test("全空行不算数据行（表头判定不受影响）", () => {
  const excel = "编号,X,Y\n1,2,3\n,,\n1,4,5";
  const result = normalize_csv(excel, 38);
  assert.ok(result.text.includes("编号,X,Y"), result.text);
  assert.equal(split_csv_blocks(result.text).length, 2);
});

test("补带号把 6 位 X 补成 8 位", () => {
  const result = normalize_csv(ZONE_LESS_MULTI, 37);
  assert.ok(result.text.includes("37489389.1717"), result.text);
  assert.ok(result.text.includes("37737956.6998"), result.text);
});

test("两列补序号时也保留空行", () => {
  const text = "489389.1717\t2495579.761\n\n737956.6998\t2544339.833";
  const out = normalize_csv_columns(text);
  assert.ok(out.includes("\n\n"), `空行必须保留，实际:\n${out}`);
  assert.ok(out.includes("1,489389.1717,2495579.761"), out);
  assert.ok(out.includes("2,737956.6998,2544339.833"), out);
});

test("三列数据原样返回（不补序号、不改带号）", () => {
  const text = "编号,X,Y\n1,39478915.304,3759243.435";
  const result = normalize_csv(text, 37);
  assert.equal(result.text, text);
  assert.equal(result.zone_applied, false);
});

test("经纬度列序写反 → 自动纠正（X 应是经度）", () => {
  const text = [
    "编号,纬度,经度",
    "1,22.9812,116.3203",
    "2,22.9820,116.3210",
    "3,22.9825,116.3225",
  ].join("\n");
  const result = normalize_csv(text);
  const rows = result.text.split("\n");
  assert.equal(rows[1], "1,116.3203,22.9812");
  assert.equal(rows[2], "2,116.3210,22.9820");
  assert.equal(rows[3], "3,116.3225,22.9825");
});

test("经纬度列序本来就对 → 不动", () => {
  const text = [
    "编号,X,Y",
    "1,116.3203,22.9812",
    "2,116.3210,22.9820",
  ].join("\n");
  const result = normalize_csv(text);
  assert.equal(result.text.split("\n")[1], "1,116.3203,22.9812");
  assert.equal(result.text.split("\n")[2], "2,116.3210,22.9820");
});

test("列序纠正不能碰投影坐标", () => {
  const text = "编号,X,Y\n1,39478915.304,3759243.435";
  const result = normalize_csv(text, 37);
  assert.equal(result.text, text);
});

test("列序纠正保留空行（多区域的分隔符）", () => {
  const text = [
    "编号,纬度,经度",
    "1,22.9812,116.3203",
    "",
    "1,23.1000,116.5000",
  ].join("\n");
  const result = normalize_csv(text);
  assert.ok(result.text.includes("\n\n"), `空行必须保留:\n${result.text}`);
  assert.ok(result.text.includes("1,116.3203,22.9812"), result.text);
  assert.ok(result.text.includes("1,116.5000,23.1000"), result.text);
});

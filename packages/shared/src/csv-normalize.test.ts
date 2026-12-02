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

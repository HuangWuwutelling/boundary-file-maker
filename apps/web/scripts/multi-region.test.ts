import assert from "node:assert/strict";
import { test } from "node:test";
import { split_csv_blocks } from "@tools/shared";
import { preview_source } from "../src/lib/preview.ts";
import { build_boundary_geometry, expand_sources } from "../src/lib/boundary.ts";
import { files_to_shp } from "@jsr/liuxspro__create-boundary";

/** 两块不相连的区域，用空行隔开 */
const MULTI_CSV = `编号,X,Y
1,3797916.479,39547228.491
2,3798076.324,39547246.449
3,3798062.844,39547399.598
4,3797655.744,39547381.907
5,3797694.864,39546951.091
6,3797942.755,39546979.970

1,3797716.479,39546228.491
2,3797876.324,39546246.449
3,3797862.844,39546399.598
4,3797455.744,39546381.907
5,3797494.864,39545951.091
6,3797742.755,39545979.970`;

interface ShpInfo {
  numParts: number;
  numPoints: number;
}

/** 解析 .shp 里唯一一条记录的 part / point 数量 */
function read_shp_info(shp: Uint8Array): ShpInfo {
  const view = new DataView(shp.buffer, shp.byteOffset, shp.byteLength);
  // 文件头 100 字节 + 记录头 8 字节 + 形状类型 4 + 外包框 32 = 144
  return {
    numParts: view.getInt32(144, true),
    numPoints: view.getInt32(148, true),
  };
}

test("split_csv_blocks：空行把 CSV 拆成多块", () => {
  const blocks = split_csv_blocks(MULTI_CSV);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].split("\n").length, 7); // 表头 + 6 行
  assert.equal(blocks[1].split("\n").length, 6); // 6 行，无表头
});

test("split_csv_blocks：Excel 写成 `,,` 的空行也当分隔符", () => {
  const excel = MULTI_CSV.replace("\n\n", "\n,,\n");
  const blocks = split_csv_blocks(excel);
  assert.equal(blocks.length, 2);
  assert.ok(!blocks.some((block) => block.includes(",,")));
});

test("预览：Excel 的 `,,` 空行不报错", () => {
  const excel = MULTI_CSV.replace("\n\n", "\n,,\n");
  const preview = preview_source("csv", excel, 39);
  assert.equal(preview.error, null);
  assert.equal(preview.polygons.length, 2);
});

test("split_csv_blocks：没有空行时只有一块", () => {
  const blocks = split_csv_blocks("a\nb\nc");
  assert.deepEqual(blocks, ["a\nb\nc"]);
});

test("split_csv_blocks：忽略首尾空行与连续空行", () => {
  assert.deepEqual(split_csv_blocks("\n\na\n\n\nb\n\n"), ["a", "b"]);
});

test("split_csv_blocks：空文本 → 没有块", () => {
  assert.deepEqual(split_csv_blocks(""), []);
  assert.deepEqual(split_csv_blocks("\n \n"), []);
});

test("expand_sources：CSV 的每块各自成一个文件", () => {
  const files = expand_sources([
    { name: "地块.csv", content: MULTI_CSV, format: "csv" },
  ], 39);
  assert.equal(files.length, 2);
  assert.ok(files[0].content.includes("39547228.491"));
  assert.ok(files[1].content.includes("39546228.491"));
});

test("expand_sources：KML 不拆分", () => {
  const files = expand_sources([
    { name: "地块.kml", content: "<kml></kml>", format: "kml" },
  ], 39);
  assert.equal(files.length, 1);
  assert.equal(files[0].content, "<kml></kml>");
});

test("预览：多块 CSV 解析成多个多边形", () => {
  const preview = preview_source("csv", MULTI_CSV, 39);
  assert.equal(preview.error, null);
  assert.equal(preview.polygons.length, 2);
  assert.equal(preview.polygons[0][0].length, 6);
  assert.equal(preview.polygons[1][0].length, 6);
});

test("生成：多区域合并成 shp 的一条记录、多个 part", async () => {
  const files = expand_sources([
    { name: "地块.csv", content: MULTI_CSV, format: "csv" },
  ], 39);
  const result = await files_to_shp(files);

  const info = read_shp_info(result.shp.shp);
  assert.equal(info.numParts, 2, "应有两个 part（两块区域）");
  assert.equal(info.numPoints, 14, "每块 6 点 + 闭合点 = 7 点，共 14 点");

  // DBF 只有一条记录，与 shp 的一条记录对应
  const dbf = result.shp.dbf;
  const view = new DataView(dbf.buffer, dbf.byteOffset, dbf.byteLength);
  assert.equal(view.getInt32(4, true), 1, "DBF 应只有 1 条记录");
});

test("生成：多区域的面积是两块之和", async () => {
  const files = expand_sources([
    { name: "地块.csv", content: MULTI_CSV, format: "csv" },
  ], 39);
  const result = await files_to_shp(files);

  const single = await files_to_shp(expand_sources([
    {
      name: "地块.csv",
      content: MULTI_CSV.split("\n\n")[0],
      format: "csv",
    },
  ], 39));

  assert.ok(Math.abs(result.YDMJ - single.YDMJ * 2) < 1,
    `多块面积 ${result.YDMJ} 应约为单块 ${single.YDMJ} 的两倍`);
});

/**
 * 一块地 = 一个外环（顺时针）+ 一个洞（逆时针，在外环内部）
 *
 * 外环 50m × 100m = 5000 ㎡，洞 20m × 20m = 400 ㎡，扣洞后 4600 ㎡。
 */
const HOLE_CSV = `编号,X,Y
1,39547200.000,3797900.000
2,39547200.000,3798000.000
3,39547250.000,3798000.000
4,39547250.000,3797900.000
5,39547200.000,3797900.000

1,39547210.000,3797910.000
2,39547230.000,3797910.000
3,39547230.000,3797930.000
4,39547210.000,3797930.000
5,39547210.000,3797910.000`;

/** 读出每个 part 的有向面积（负 = 顺时针外环，正 = 逆时针洞） */
function read_part_areas(shp: Uint8Array): number[] {
  const view = new DataView(shp.buffer, shp.byteOffset, shp.byteLength);
  const numParts = view.getInt32(144, true);
  const numPoints = view.getInt32(148, true);
  const offsets: number[] = [];
  for (let i = 0; i < numParts; i += 1) {
    offsets.push(view.getInt32(152 + i * 4, true));
  }
  const base = 152 + numParts * 4;
  const points: [number, number][] = [];
  for (let i = 0; i < numPoints; i += 1) {
    points.push([
      view.getFloat64(base + i * 16, true),
      view.getFloat64(base + i * 16 + 8, true),
    ]);
  }
  const areas: number[] = [];
  for (let i = 0; i < numParts; i += 1) {
    const start = offsets[i];
    const end = i + 1 < numParts ? offsets[i + 1] : numPoints;
    let total = 0;
    for (let j = start; j < end; j += 1) {
      const next = j + 1 < end ? j + 1 : start;
      const [x1, y1] = points[j];
      const [x2, y2] = points[next];
      total += x1 * y2 - x2 * y1;
    }
    areas.push(total / 2);
  }
  return areas;
}

test("生成：落在外环内部的环按洞写出（内环逆时针，面积扣除）", async () => {
  const files = expand_sources([
    { name: "地块.csv", content: HOLE_CSV, format: "csv" },
  ], 39);
  const { result } = await build_boundary_geometry(files);

  const areas = read_part_areas(result.shp.shp);
  assert.equal(areas.length, 2, "应是外环 + 洞两个 part");
  assert.ok(areas[0] < 0, "外环应写成顺时针");
  assert.ok(areas[1] > 0, "洞应写成逆时针");

  // 面积 = 外环 5000 - 洞 400
  assert.ok(
    Math.abs(result.YDMJ - 4600) < 1,
    `扣洞后的面积应为 4600，实际 ${result.YDMJ}`,
  );
});

test("生成：洞的绕向与包含关系矛盾时报错让人改", async () => {
  const wrong = HOLE_CSV.replace(
    "1,39547210.000,3797910.000\n2,39547230.000,3797910.000\n" +
      "3,39547230.000,3797930.000\n4,39547210.000,3797930.000",
    "1,39547210.000,3797910.000\n2,39547210.000,3797930.000\n" +
      "3,39547230.000,3797930.000\n4,39547230.000,3797910.000",
  );
  const files = expand_sources([
    { name: "地块.csv", content: wrong, format: "csv" },
  ], 39);
  await assert.rejects(
    () => build_boundary_geometry(files),
    /绕向/,
    "绕向矛盾应报错",
  );
});

import assert from "node:assert/strict";
import { test } from "node:test";
import JSZip from "jszip";
import { files_to_shp } from "@jsr/liuxspro__create-boundary";
import { build_boundary_zip } from "../src/lib/boundary.ts";

/** 投影坐标示例（带号 39） */
const SAMPLE_CSV = `编号,X,Y
1,3797916.479,39547228.491
2,3798076.324,39547246.449
3,3798062.844,39547399.598
4,3797655.744,39547381.907
5,3797694.864,39546951.091
6,3797942.755,39546979.970`;

const BASE_NAME = "初步调查007";

interface DbfField {
  name: string;
  type: string;
  length: number;
  decimals: number;
}

/** 解析 DBF 头部的字段定义 */
function parse_dbf_fields(bytes: Uint8Array): DbfField[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const header_length = view.getUint16(8, true);
  const fields: DbfField[] = [];
  let offset = 32;
  while (bytes[offset] !== 0x0d) {
    const name = new TextDecoder("utf-8")
      .decode(bytes.subarray(offset, offset + 11))
      .replace(/\0.*$/, "")
      .trim();
    fields.push({
      name,
      type: String.fromCharCode(bytes[offset + 11]),
      length: bytes[offset + 16],
      decimals: bytes[offset + 17],
    });
    offset += 32;
  }
  assert.ok(header_length > 0);
  return fields;
}

test("ZIP 内套同名文件夹，里面是 Shapefile 五件套", async () => {
  const shp = await files_to_shp([
    { name: "坐标_投影.csv", content: SAMPLE_CSV },
  ]);
  const zip_bytes = await build_boundary_zip(BASE_NAME, {
    DKMC: "示例地块",
    DKDM: "007",
    XZQDM: "320000",
    XZQMC: "示例区",
    YDMJ: shp.YDMJ,
    DH: shp.DH,
    SCRQ: new Date("2026-11-30T00:00:00"),
    SCDW: null,
    BZ: null,
  }, shp.shp);

  const zip = await JSZip.loadAsync(zip_bytes);
  assert.deepEqual(Object.keys(zip.files).sort(), [
    `${BASE_NAME}/`,
    `${BASE_NAME}/${BASE_NAME}.cpg`,
    `${BASE_NAME}/${BASE_NAME}.dbf`,
    `${BASE_NAME}/${BASE_NAME}.prj`,
    `${BASE_NAME}/${BASE_NAME}.shp`,
    `${BASE_NAME}/${BASE_NAME}.shx`,
  ]);
});

test("DBF 字段与 PDF 第 1 页的表一致", async () => {
  const shp = await files_to_shp([
    { name: "坐标_投影.csv", content: SAMPLE_CSV },
  ]);
  const zip_bytes = await build_boundary_zip(BASE_NAME, {
    DKMC: "示例地块",
    DKDM: "007",
    XZQDM: "320000",
    XZQMC: "示例区",
    YDMJ: shp.YDMJ,
    DH: shp.DH,
    SCRQ: new Date("2026-11-30T00:00:00"),
    SCDW: null,
    BZ: null,
  }, shp.shp);

  const zip = await JSZip.loadAsync(zip_bytes);
  const dbf = await zip.file(`${BASE_NAME}/${BASE_NAME}.dbf`)?.async("uint8array");
  assert.ok(dbf);

  assert.deepEqual(parse_dbf_fields(dbf), [
    { name: "DKMC", type: "C", length: 254, decimals: 0 },
    { name: "DKDM", type: "C", length: 100, decimals: 0 },
    { name: "XZQDM", type: "C", length: 12, decimals: 0 },
    { name: "XZQMC", type: "C", length: 100, decimals: 0 },
    // PDF 表里写「Float 16 2」，数值型有小数位时 DBF 宽度要 +1（小数点占位），
    // 与参考实现一致：实际宽度 17（14 位整数 + 小数点 + 2 位小数）
    { name: "YDMJ", type: "N", length: 17, decimals: 2 },
    { name: "DH", type: "N", length: 16, decimals: 0 },
    { name: "SCRQ", type: "D", length: 8, decimals: 0 },
    { name: "SCDW", type: "C", length: 254, decimals: 0 },
    { name: "BZ", type: "C", length: 254, decimals: 0 },
  ]);
});

test("PRJ 是 CGCS2000 3 度带，含带号前缀", async () => {
  const shp = await files_to_shp([
    { name: "坐标_投影.csv", content: SAMPLE_CSV },
  ]);
  const zip_bytes = await build_boundary_zip(BASE_NAME, {
    DKMC: "示例地块",
    DKDM: "007",
    XZQDM: "320000",
    XZQMC: "示例区",
    YDMJ: shp.YDMJ,
    DH: shp.DH,
    SCRQ: new Date("2026-11-30T00:00:00"),
    SCDW: null,
    BZ: null,
  }, shp.shp);

  const zip = await JSZip.loadAsync(zip_bytes);
  const prj = await zip.file(`${BASE_NAME}/${BASE_NAME}.prj`)?.async("string");
  assert.ok(prj);
  assert.match(prj, /CGCS2000_3_Degree_GK_Zone_39/);
  assert.match(prj, /"False_Easting",39500000\.0/);
  assert.match(prj, /"Central_Meridian",117\.0/);
});

test("CGP 声明 UTF-8", async () => {
  const shp = await files_to_shp([
    { name: "坐标_投影.csv", content: SAMPLE_CSV },
  ]);
  const zip_bytes = await build_boundary_zip(BASE_NAME, {
    DKMC: "示例地块",
    DKDM: "007",
    XZQDM: "320000",
    XZQMC: "示例区",
    YDMJ: shp.YDMJ,
    DH: shp.DH,
    SCRQ: new Date("2026-11-30T00:00:00"),
    SCDW: null,
    BZ: null,
  }, shp.shp);

  const zip = await JSZip.loadAsync(zip_bytes);
  const cpg = await zip.file(`${BASE_NAME}/${BASE_NAME}.cpg`)?.async("string");
  assert.equal(cpg?.trim(), "UTF-8");
});

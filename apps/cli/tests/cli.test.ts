import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";

const CLI = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const EXAMPLES = fileURLToPath(new URL("../examples", import.meta.url));
const PACKAGE_JSON = new URL("../package.json", import.meta.url);

/** 经纬度示例：自动投影到 CGCS2000 */
const CSV_LONLAT = path.join(EXAMPLES, "points.csv");
/** 投影坐标示例：X（含带号）列在前 */
const CSV_PROJ_X_FIRST = path.join(EXAMPLES, "坐标_投影 - 交换顺序.csv");
/** 投影坐标示例：Y 列在前，由库自动纠正列序 */
const CSV_PROJ_Y_FIRST = path.join(EXAMPLES, "坐标_投影.csv");
/** 无带号的投影坐标示例：库会报错 */
const CSV_PROJ_NO_ZONE = path.join(EXAMPLES, "坐标_投影 - 无带号.csv");
/** KML 示例：WGS84 经纬度 */
const KML = path.join(EXAMPLES, "地块.kml");
/** KMZ 示例：同一地块的 KML 压缩包 */
const KMZ = path.join(EXAMPLES, "地块.kmz");

const BASE_ARGS = [
  "--dkmc",
  "示例地块",
  "--xzqmc",
  "示例区",
  "--xzqdm",
  "320000",
];

let workdir = "";

before(async () => {
  workdir = await mkdtemp(path.join(tmpdir(), "create-boundary-cli-"));
});

after(async () => {
  await rm(workdir, { recursive: true, force: true });
});

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

function runCli(
  args: string[],
  input?: string | Uint8Array,
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: workdir });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? -1, stdout, stderr }));
    child.stdin.end(input ?? "");
  });
}

async function loadZip(zipPath: string): Promise<JSZip> {
  return await JSZip.loadAsync(await readFile(zipPath));
}

async function readZipEntries(zipPath: string): Promise<string[]> {
  const zip = await loadZip(zipPath);
  return Object.keys(zip.files).filter((name) => !zip.files[name].dir).sort();
}

/** 读 JPEG 的宽高（只看 SOF 段） */
function readJpegSize(path: string): { width: number; height: number } {
  const bytes = readFileSync(path);
  let offset = 2;
  while (offset < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = bytes[offset + 1];
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      return {
        height: bytes.readUInt16BE(offset + 5),
        width: bytes.readUInt16BE(offset + 7),
      };
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    offset += 2 + bytes.readUInt16BE(offset + 2);
  }
  throw new Error("不是有效的 JPEG");
}

/** 读取 SHP 的记录数（由 SHX 推导）与第一条记录的 NumParts */
async function readShpShape(
  zipPath: string,
): Promise<{ records: number; parts: number }> {
  const zip = await loadZip(zipPath);
  const shpName = Object.keys(zip.files).find((name) => name.endsWith(".shp"));
  const shxName = Object.keys(zip.files).find((name) => name.endsWith(".shx"));
  assert.ok(shpName && shxName, `ZIP 中缺少 .shp/.shx: ${zipPath}`);
  const shp = await zip.file(shpName)!.async("uint8array");
  const shx = await zip.file(shxName)!.async("uint8array");
  const view = new DataView(shp.buffer, shp.byteOffset, shp.byteLength);
  return {
    records: (shx.byteLength - 100) / 8,
    parts: view.getInt32(144, true),
  };
}

/** 从 DBF 头部读取字段描述符（名称与宽度），并按记录偏移逐字段解码第一条记录 */
async function readDbfRecord(zipPath: string): Promise<Record<string, string>> {
  const zip = await loadZip(zipPath);
  const dbfName = Object.keys(zip.files).find((name) => name.endsWith(".dbf"));
  assert.ok(dbfName, `ZIP 中未找到 .dbf 文件: ${zipPath}`);
  const file = zip.file(dbfName);
  assert.ok(file, `无法读取 DBF 文件对象: ${dbfName}`);

  const bytes = await file.async("uint8array");
  // 头部 8-9 字节（小端）为头部长度，也是第一条记录的起始偏移
  const headerLength = bytes[8] | (bytes[9] << 8);
  const fieldCount = (headerLength - 32 - 1) / 32;

  const fields: Array<[string, number]> = [];
  for (let i = 0; i < fieldCount; i += 1) {
    const base = 32 + i * 32;
    const name = Buffer.from(bytes.subarray(base, base + 11))
      .toString("latin1")
      .replace(/\0.*$/, "")
      .trim();
    fields.push([name, bytes[base + 16]]);
  }

  // 记录长度（小端）= 删除标记 + 各字段宽度之和
  const recordLength = bytes[10] | (bytes[11] << 8);
  const widths = fields.reduce((sum, [, width]) => sum + width, 0);
  assert.equal(recordLength, widths + 1, "DBF 记录长度与字段宽度之和不符");

  const record = bytes.subarray(headerLength);
  const decoder = new TextDecoder("utf-8");
  const values: Record<string, string> = {};
  let offset = 1; // 记录首字节为删除标记
  for (const [name, width] of fields) {
    values[name] = decoder
      .decode(record.subarray(offset, offset + width))
      .trim();
    offset += width;
  }
  return values;
}

/** 读取投影坐标 CSV：X 为整数部分 8 位（含带号）的那一列，另一列为 Y */
async function readProjectedPolygon(
  csvPath: string,
): Promise<Array<[number, number]>> {
  const text = await readFile(csvPath, "utf8");
  return text
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => {
      const cells = line.split(",").map((cell) => cell.trim());
      const first = Number(cells[1]);
      const second = Number(cells[2]);
      return String(Math.trunc(first)).length === 8
        ? [first, second]
        : [second, first];
    });
}

/** 独立实现的多边形面积（鞋带公式），用于交叉验证库计算出的 YDMJ */
function shoelaceArea(points: Array<[number, number]>): number {
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) / 2;
}

function todayString(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}${month}${day}`;
}

test("投影坐标（X 列在前）：自动计算带号与面积", async () => {
  const out = path.join(workdir, "proj-x-first.zip");
  const result = await runCli([
    CSV_PROJ_X_FIRST,
    ...BASE_ARGS,
    "--dkdm",
    "102",
    "-o",
    out,
  ]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /自动计算: YDMJ=[\d.]+, DH=39/);

  const expected = Math.round(
    shoelaceArea(await readProjectedPolygon(CSV_PROJ_X_FIRST)) * 100,
  ) /
    100;
  const values = await readDbfRecord(out);
  assert.equal(values.DH, "39");
  assert.equal(values.YDMJ, expected.toFixed(2));
  assert.equal(values.DKDM, "102");
  assert.equal(values.DKMC, "示例地块");
  assert.equal(values.XZQMC, "示例区");
  assert.equal(values.XZQDM, "320000");
  assert.deepEqual(await readZipEntries(out), [
    "初步调查102/初步调查102.cpg",
    "初步调查102/初步调查102.dbf",
    "初步调查102/初步调查102.prj",
    "初步调查102/初步调查102.shp",
    "初步调查102/初步调查102.shx",
  ]);
});

test("投影坐标（Y 列在前）：库自动纠正列序，结果与 X 列在前一致", async () => {
  const out = path.join(workdir, "proj-y-first.zip");
  const result = await runCli([
    CSV_PROJ_Y_FIRST,
    ...BASE_ARGS,
    "--dkdm",
    "101",
    "-o",
    out,
  ]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /自动计算: YDMJ=[\d.]+, DH=39/);

  const values = await readDbfRecord(out);
  const expected = Math.round(
    shoelaceArea(await readProjectedPolygon(CSV_PROJ_Y_FIRST)) * 100,
  ) /
    100;
  assert.equal(values.DH, "39");
  assert.equal(values.YDMJ, expected.toFixed(2));

  // 两个文件的几何相同，仅列序不同
  const swapped = await readDbfRecord(path.join(workdir, "proj-x-first.zip"));
  assert.equal(values.YDMJ, swapped.YDMJ);
  assert.equal(values.DH, swapped.DH);
});

test("经纬度坐标：自动投影且带号等于 round(经度 / 3)", async () => {
  const out = path.join(workdir, "lonlat.zip");
  const result = await runCli([
    CSV_LONLAT,
    ...BASE_ARGS,
    "--dkdm",
    "002",
    "-o",
    out,
  ]);
  assert.equal(result.code, 0, result.stderr);
  // 首点经度 117.513070 → round(117.51307 / 3) = 39
  assert.match(result.stdout, /自动计算: YDMJ=130255\.78, DH=39/);

  const values = await readDbfRecord(out);
  assert.equal(values.DH, "39");
  assert.equal(values.YDMJ, "130255.78");
});

test("--ydmj / --dh 覆盖自动计算值，且不再提示自动计算", async () => {
  const out = path.join(workdir, "override.zip");
  const result = await runCli([
    CSV_LONLAT,
    ...BASE_ARGS,
    "--dkdm",
    "003",
    "--ydmj",
    "129068.42",
    "--dh",
    "39",
    "-s",
    "详细调查",
    "-o",
    out,
  ]);
  assert.equal(result.code, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /自动计算/);

  const values = await readDbfRecord(out);
  assert.equal(values.YDMJ, "129068.42");
  assert.equal(values.DH, "39");
  assert.deepEqual(await readZipEntries(out), [
    "详细调查003/详细调查003.cpg",
    "详细调查003/详细调查003.dbf",
    "详细调查003/详细调查003.prj",
    "详细调查003/详细调查003.shp",
    "详细调查003/详细调查003.shx",
  ]);
});

test("--scrq 指定生产日期，未指定时默认今天（YYYYMMDD）", async () => {
  const explicit = path.join(workdir, "scrq-explicit.zip");
  const explicitResult = await runCli([
    CSV_LONLAT,
    ...BASE_ARGS,
    "--dkdm",
    "004",
    "--scrq",
    "2026-01-15",
    "-o",
    explicit,
  ]);
  assert.equal(explicitResult.code, 0, explicitResult.stderr);
  const explicitDate = new Date("2026-01-15");
  const expected = `${explicitDate.getFullYear()}${
    String(
      explicitDate.getMonth() + 1,
    ).padStart(2, "0")
  }${String(explicitDate.getDate()).padStart(2, "0")}`;
  assert.equal((await readDbfRecord(explicit)).SCRQ, expected);

  const fallback = path.join(workdir, "scrq-default.zip");
  const fallbackResult = await runCli([
    CSV_LONLAT,
    ...BASE_ARGS,
    "--dkdm",
    "005",
    "-o",
    fallback,
  ]);
  assert.equal(fallbackResult.code, 0, fallbackResult.stderr);
  assert.equal((await readDbfRecord(fallback)).SCRQ, todayString());
});

test("--scdw / --bz 写入 DBF", async () => {
  const out = path.join(workdir, "extras.zip");
  const result = await runCli([
    CSV_LONLAT,
    ...BASE_ARGS,
    "--dkdm",
    "006",
    "--scdw",
    "XX测绘院",
    "--bz",
    "测试备注",
    "-o",
    out,
  ]);
  assert.equal(result.code, 0, result.stderr);
  const values = await readDbfRecord(out);
  assert.equal(values.SCDW, "XX测绘院");
  assert.equal(values.BZ, "测试备注");
});

test("未指定 -o 时默认输出到输入文件所在目录", async () => {
  const input = path.join(workdir, "default-output.csv");
  await writeFile(input, await readFile(CSV_LONLAT, "utf8"));

  const result = await runCli([
    input,
    ...BASE_ARGS,
    "--dkdm",
    "007",
    "-s",
    "详细调查",
  ]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /已生成: .*详细调查007\.zip/);
  assert.deepEqual(
    await readZipEntries(path.join(workdir, "详细调查007.zip")),
    [
      "详细调查007/详细调查007.cpg",
      "详细调查007/详细调查007.dbf",
      "详细调查007/详细调查007.prj",
      "详细调查007/详细调查007.shp",
      "详细调查007/详细调查007.shx",
    ],
  );
});

test("ZIP 内是同名文件夹，五件套都在里面", async () => {
  const out = path.join(workdir, "nested.zip");
  const result = await runCli([
    CSV_PROJ_X_FIRST,
    ...BASE_ARGS,
    "--dkdm",
    "401",
    "-o",
    out,
  ]);
  assert.equal(result.code, 0, result.stderr);

  const zip = await loadZip(out);
  const names = Object.keys(zip.files).sort();
  assert.deepEqual(names, [
    "初步调查401/",
    "初步调查401/初步调查401.cpg",
    "初步调查401/初步调查401.dbf",
    "初步调查401/初步调查401.prj",
    "初步调查401/初步调查401.shp",
    "初步调查401/初步调查401.shx",
  ]);
});

test("九个调查阶段都可用，文件名带上阶段", async () => {
  for (const stage of [
    "初步调查",
    "详细调查",
    "风险评估",
    "风险管控",
    "修复",
    "风险管控与修复",
    "风险管控效果评估",
    "修复效果评估",
    "风险管控与修复效果评估",
  ]) {
    const out = path.join(workdir, `stage-${stage}.zip`);
    const result = await runCli([
      CSV_PROJ_X_FIRST,
      ...BASE_ARGS,
      "--dkdm",
      "402",
      "--stage",
      stage,
      "-o",
      out,
    ]);
    assert.equal(result.code, 0, `${stage}: ${result.stderr}`);
    const values = await readDbfRecord(out);
    assert.equal(values.DKDM, "402");
    const entries = await readZipEntries(out);
    assert.ok(
      entries.includes(`${stage}402/${stage}402.shp`),
      `${stage} 的文件应在 ${stage}402/ 下，实际: ${entries.join(", ")}`,
    );
  }
});

test("CSV 用空行分隔多块区域：一条记录、多个 part", async () => {
  const csv = path.join(workdir, "multi-region.csv");
  await writeFile(
    csv,
    `编号,X,Y
1,39547228.491,3797916.479
2,39547246.449,3798076.324
3,39547399.598,3798062.844
4,39547381.907,3797655.744

1,39546228.491,3797716.479
2,39546246.449,3797876.324
3,39546399.598,3797862.844
4,39546381.907,3797655.744
`,
    "utf8",
  );

  const out = path.join(workdir, "multi-region.zip");
  const result = await runCli([
    csv,
    ...BASE_ARGS,
    "--dkdm",
    "403",
    "-o",
    out,
  ]);
  assert.equal(result.code, 0, result.stderr);

  const shape = await readShpShape(out);
  assert.equal(shape.records, 1, "多块区域仍然只有一条记录");
  assert.equal(shape.parts, 2, "两块区域应是同一条记录的两个 part");
});

test("--jpg 生成边界图片，默认与 ZIP 同目录同名", async () => {
  const out = path.join(workdir, "with-jpg.zip");
  const result = await runCli([
    CSV_PROJ_X_FIRST,
    ...BASE_ARGS,
    "--dkdm",
    "501",
    "-o",
    out,
    "--jpg",
  ]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /已生成: .*初步调查501\.jpg/);

  const jpg = path.join(workdir, "初步调查501.jpg");
  const info = await stat(jpg);
  assert.ok(info.size > 1000, `JPG 太小: ${info.size} 字节`);
  assert.deepEqual(readJpegSize(jpg), { width: 1200, height: 900 });
});

test("--jpg-out 指定图片输出路径", async () => {
  const out = path.join(workdir, "jpg-out.zip");
  const jpg = path.join(workdir, "custom-name.jpg");
  const result = await runCli([
    CSV_PROJ_X_FIRST,
    ...BASE_ARGS,
    "--dkdm",
    "502",
    "-o",
    out,
    "--jpg-out",
    jpg,
  ]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /已生成: .*custom-name\.jpg/);
  const info = await stat(jpg);
  assert.ok(info.size > 1000);
});

test(".txt 坐标文件能正常处理（核心库只认 .csv，入口要改扩展名）", async () => {
  const txt = path.join(workdir, "地块1.txt");
  await writeFile(
    txt,
    [
      "编号\tX\tY",
      "1\t39547228.491\t3797916.479",
      "2\t39547246.449\t3798076.324",
      "3\t39547399.598\t3798062.844",
    ].join("\n"),
    "utf8",
  );
  const out = path.join(workdir, "from-txt.zip");
  const result = await runCli([
    txt,
    ...BASE_ARGS,
    "--dkdm",
    "601",
    "-o",
    out,
  ]);
  assert.equal(result.code, 0, result.stderr);
  const entries = await readZipEntries(out);
  assert.ok(entries.includes("初步调查601/初步调查601.shp"), entries.join(", "));
});

test("输出中心经纬度，便于核对带号", async () => {
  const out = path.join(workdir, "center.zip");
  const result = await runCli([
    CSV_PROJ_X_FIRST,
    ...BASE_ARGS,
    "--dkdm",
    "701",
    "-o",
    out,
  ]);
  assert.equal(result.code, 0, result.stderr);
  // 样例坐标在 117.513°E 附近，带号 39
  const match = result.stdout.match(/中心: ([\d.]+), ([\d.]+)/);
  assert.ok(match, `未输出中心经纬度: ${result.stdout}`);
  assert.ok(
    Math.abs(Number(match[1]) - 117.51307) < 0.01,
    `经度 ${match[1]} 应在 117.51 附近`,
  );
});

test("--json 输出里也带中心经纬度", async () => {
  const out = path.join(workdir, "center-json.zip");
  const result = await runCli([
    CSV_PROJ_X_FIRST,
    ...BASE_ARGS,
    "--dkdm",
    "702",
    "-o",
    out,
    "--json",
  ]);
  assert.equal(result.code, 0, result.stderr);
  const parsed = JSON.parse(result.stdout.trim());
  assert.ok(parsed.center, "JSON 应含 center 字段");
  assert.ok(Math.abs(parsed.center.lon - 117.51307) < 0.01);
});

test("以 - 从标准输入读取 CSV", async () => {
  const csv = await readFile(CSV_LONLAT, "utf8");
  const out = path.join(workdir, "stdin.zip");
  const result = await runCli(
    ["-", ...BASE_ARGS, "--dkdm", "008", "-o", out],
    csv,
  );
  assert.equal(result.code, 0, result.stderr);
  const values = await readDbfRecord(out);
  assert.equal(values.DKDM, "008");
  assert.equal(values.DH, "39");
});

test("无带号的投影坐标按带号补全，并给出警告（与网页端一致）", async () => {
  const out = path.join(workdir, "no-zone.zip");
  const result = await runCli([
    CSV_PROJ_NO_ZONE,
    ...BASE_ARGS,
    "--dkdm",
    "201",
    "-o",
    out,
  ]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stderr, /坐标缺带号，已按默认带号 38 补全/);
  assert.match(result.stderr, /--dh 指定正确带号/);
  const entries = await readZipEntries(out);
  assert.ok(entries.includes("初步调查201/初步调查201.shp"), entries.join(", "));
});

test("给了 --dh 时按指定带号补全，不再警告", async () => {
  const out = path.join(workdir, "no-zone-dh.zip");
  const result = await runCli([
    CSV_PROJ_NO_ZONE,
    ...BASE_ARGS,
    "--dkdm",
    "202",
    "--dh",
    "38",
    "-o",
    out,
  ]);
  assert.equal(result.code, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /坐标缺带号/);
  const values = await readDbfRecord(out);
  assert.equal(values.DH, "38");
});

test("带号超出 25~45 范围时报错，并提示合法带号范围", async () => {
  const csv = path.join(workdir, "bad-zone.csv");
  await writeFile(
    csv,
    "编号,X,Y\n1,12345678.900,3797916.479\n2,12345696.858,3798076.324\n3,12345849.007,3798062.844\n",
  );
  const result = await runCli([
    csv,
    ...BASE_ARGS,
    "--dkdm",
    "202",
    "-o",
    path.join(workdir, "bad-zone.zip"),
  ]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /带号不在范围内\(25~45\)/);
  assert.match(result.stderr, /提示: 3 度带带号应为 25~45/);
});

test("文本字段超出 DBF 宽度时，点名参数报错（不产出文件）", async () => {
  const out = path.join(workdir, "too-long.zip");
  const result = await runCli([
    CSV_LONLAT,
    ...BASE_ARGS,
    "--dkdm",
    "203",
    "--xzqdm",
    "3200001234567890",
    "-o",
    out,
  ]);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /--xzqdm 超出 XZQDM 字段宽度/);
  assert.match(result.stderr, /最多 12 字节，当前 16 字节/);
  await assert.rejects(readFile(out), { code: "ENOENT" });
});

test("字段宽度按字节校验（中文占 3 字节）", async () => {
  const result = await runCli([
    CSV_LONLAT,
    ...BASE_ARGS,
    "--dkdm",
    "204",
    "--xzqdm",
    "示例区示例区",
    "-o",
    path.join(workdir, "too-long-cjk.zip"),
  ]);
  assert.equal(result.code, 2);
  // 6 个汉字 = 18 字节 > XZQDM 的 12 字节
  assert.match(result.stderr, /--xzqdm 超出 XZQDM 字段宽度/);
  assert.match(result.stderr, /当前 18 字节/);
});

test("数值字段过大时，生成阶段报错带上上下文", async () => {
  const out = path.join(workdir, "ydmj-too-large.zip");
  const result = await runCli([
    CSV_LONLAT,
    ...BASE_ARGS,
    "--dkdm",
    "205",
    "--ydmj",
    "1000000000000000",
    "-o",
    out,
  ]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /生成边界文件失败/);
  assert.match(result.stderr, /String length exceeds limit: 17/);
  await assert.rejects(readFile(out), { code: "ENOENT" });
});

test("缺少必填参数时列出全部缺失项，退出码 2", async () => {
  const result = await runCli([CSV_LONLAT, "--dkmc", "示例地块"]);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /缺少必填参数/);
  assert.match(result.stderr, /--dkdm <地块代码> \(DKDM\)/);
  assert.match(result.stderr, /--xzqmc <行政区名称> \(XZQMC\)/);
  assert.match(result.stderr, /--xzqdm <行政区代码> \(XZQDM\)/);
});

test("非法 --stage 报错，退出码 2", async () => {
  const result = await runCli([
    CSV_LONLAT,
    ...BASE_ARGS,
    "--dkdm",
    "009",
    "-s",
    "勘测定界",
  ]);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /无效的 --stage: 勘测定界/);
});

test("未知选项报错，退出码 2", async () => {
  const result = await runCli([
    CSV_LONLAT,
    ...BASE_ARGS,
    "--dkdm",
    "010",
    "--unknown",
    "1",
  ]);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /Unknown option '--unknown'/);
});

test("--version 输出版本号，--help 输出用法", async () => {
  const versionResult = await runCli(["--version"]);
  assert.equal(versionResult.code, 0);
  const pkg = JSON.parse(await readFile(PACKAGE_JSON, "utf8")) as {
    version: string;
  };
  assert.equal(versionResult.stdout.trim(), pkg.version);

  const helpResult = await runCli(["--help"]);
  assert.equal(helpResult.code, 0);
  assert.match(helpResult.stdout, /用法: create-boundary <file\.\.\.>/);
  assert.match(helpResult.stdout, /--dkmc <名称>/);
  assert.match(helpResult.stdout, /\.kml/);
});

test("KML：自动投影并计算带号与面积", async () => {
  const out = path.join(workdir, "kml.zip");
  const result = await runCli([KML, ...BASE_ARGS, "--dkdm", "301", "-o", out]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /自动计算: YDMJ=130241\.5, DH=39/);

  const values = await readDbfRecord(out);
  assert.equal(values.DH, "39");
  assert.equal(values.YDMJ, "130241.50");
  assert.deepEqual(await readZipEntries(out), [
    "初步调查301/初步调查301.cpg",
    "初步调查301/初步调查301.dbf",
    "初步调查301/初步调查301.prj",
    "初步调查301/初步调查301.shp",
    "初步调查301/初步调查301.shx",
  ]);
});

test("KMZ：与同内容的 KML 结果一致", async () => {
  const out = path.join(workdir, "kmz.zip");
  const result = await runCli([KMZ, ...BASE_ARGS, "--dkdm", "302", "-o", out]);
  assert.equal(result.code, 0, result.stderr);

  const values = await readDbfRecord(out);
  assert.equal(values.DH, "39");
  assert.equal(values.YDMJ, "130241.50");
});

test("标准输入自动识别 KML", async () => {
  const out = path.join(workdir, "stdin-kml.zip");
  const result = await runCli(
    ["-", ...BASE_ARGS, "--dkdm", "303", "-o", out],
    await readFile(KML, "utf8"),
  );
  assert.equal(result.code, 0, result.stderr);
  const values = await readDbfRecord(out);
  assert.equal(values.DKDM, "303");
  assert.equal(values.DH, "39");
});

test("标准输入自动识别 KMZ", async () => {
  const out = path.join(workdir, "stdin-kmz.zip");
  const result = await runCli(
    ["-", ...BASE_ARGS, "--dkdm", "304", "-o", out],
    await readFile(KMZ),
  );
  assert.equal(result.code, 0, result.stderr);
  const values = await readDbfRecord(out);
  assert.equal(values.DKDM, "304");
  assert.equal(values.DH, "39");
});

test("KML 点数据报错并给出提示", async () => {
  const kml = path.join(workdir, "point.kml");
  await writeFile(
    kml,
    '<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><Point><coordinates>117.5,34.3,0</coordinates></Point></Placemark></Document></kml>',
  );
  const out = path.join(workdir, "point.zip");
  const result = await runCli([kml, ...BASE_ARGS, "--dkdm", "305", "-o", out]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /解析 .*point\.kml 失败/);
  assert.match(result.stderr, /点数据/);
  assert.match(result.stderr, /提示: KML 中只有点要素/);
  await assert.rejects(readFile(out), { code: "ENOENT" });
});

test("不支持的文件类型报错（参数错误，退出码 2）", async () => {
  const file = path.join(workdir, "a.geojson");
  await writeFile(file, "{}");
  const result = await runCli([file, ...BASE_ARGS, "--dkdm", "306"]);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /不支持的文件类型/);
});

test("CSV：无标题行 + 制表符分隔（Word 粘贴）与标准 CSV 结果一致", async () => {
  const rows = [
    ["J1", "118.744815", "34.092357"],
    ["J2", "118.745308", "34.094175"],
    ["J3", "118.745558", "34.094757"],
    ["J4", "118.747009", "34.094464"],
    ["J5", "118.746691", "34.093265"],
    ["J6", "118.746418", "34.092251"],
    ["J7", "118.746160", "34.092104"],
    ["J8", "118.745875", "34.092157"],
    ["J9", "118.745365", "34.092253"],
    ["J10", "118.744908", "34.092339"],
  ];

  const word = path.join(workdir, "word-paste.csv");
  await writeFile(word, rows.map((row) => row.join("\t")).join("\n"));
  const wordOut = path.join(workdir, "word-paste.zip");
  const wordResult = await runCli([
    word,
    ...BASE_ARGS,
    "--dkdm",
    "501",
    "-o",
    wordOut,
  ]);
  assert.equal(wordResult.code, 0, wordResult.stderr);
  const wordValues = await readDbfRecord(wordOut);
  assert.equal(wordValues.DH, "40");
  assert.equal(wordValues.YDMJ, "39663.64");

  const standard = path.join(workdir, "word-standard.csv");
  await writeFile(
    standard,
    "编号,经度,纬度\n" + rows.map((row) => row.join(",")).join("\n"),
  );
  const standardOut = path.join(workdir, "word-standard.zip");
  const standardResult = await runCli([
    standard,
    ...BASE_ARGS,
    "--dkdm",
    "502",
    "-o",
    standardOut,
  ]);
  assert.equal(standardResult.code, 0, standardResult.stderr);
  assert.deepEqual(await readDbfRecord(standardOut), {
    ...wordValues,
    DKDM: "502",
  });
});

test("多个文件合并：一条记录、多个 part，面积相加", async () => {
  const single1 = path.join(workdir, "single-1.zip");
  const single2 = path.join(workdir, "single-2.zip");
  const first = await runCli([
    CSV_LONLAT,
    ...BASE_ARGS,
    "--dkdm",
    "401",
    "-o",
    single1,
  ]);
  const second = await runCli([
    KML,
    ...BASE_ARGS,
    "--dkdm",
    "402",
    "-o",
    single2,
  ]);
  assert.equal(first.code, 0, first.stderr);
  assert.equal(second.code, 0, second.stderr);

  const out = path.join(workdir, "merged.zip");
  const result = await runCli([
    CSV_LONLAT,
    KML,
    ...BASE_ARGS,
    "--dkdm",
    "403",
    "-o",
    out,
  ]);
  assert.equal(result.code, 0, result.stderr);

  const expected = Number((await readDbfRecord(single1)).YDMJ) +
    Number((await readDbfRecord(single2)).YDMJ);
  const values = await readDbfRecord(out);
  assert.equal(values.DH, "39");
  assert.equal(Math.abs(Number(values.YDMJ) - expected) < 0.02, true);

  const shape = await readShpShape(out);
  assert.equal(shape.records, 1);
  assert.equal(shape.parts, 2);
});

test("标准输入可与文件混合合并", async () => {
  const out = path.join(workdir, "stdin-mixed.zip");
  const result = await runCli(
    ["-", KML, ...BASE_ARGS, "--dkdm", "404", "-o", out],
    await readFile(CSV_LONLAT, "utf8"),
  );
  assert.equal(result.code, 0, result.stderr);
  const shape = await readShpShape(out);
  assert.equal(shape.records, 1);
  assert.equal(shape.parts, 2);
});

test("标准输入 - 只能出现一次（参数错误，退出码 2）", async () => {
  const result = await runCli(["-", "-", ...BASE_ARGS, "--dkdm", "405"]);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /标准输入 - 只能出现一次/);
});

// ── 新增校验：不再静默产出不可用文件 ─────────────────

test("两列 CSV（缺编号列）→ 自动补序号列，与网页端一致", async () => {
  const two = path.join(workdir, "two-column.csv");
  await writeFile(
    two,
    [
      "3759243.435\t39478915.304",
      "3759249.432\t39478914.593",
      "3759271.080\t39479003.653",
      "3759271.252\t39479004.361",
      "3759158.074\t39479027.424",
      "3759135.789\t39478954.614",
    ].join("\n"),
  );
  const out = path.join(workdir, "two-column.zip");
  const result = await runCli([two, ...BASE_ARGS, "--dkdm", "501", "-o", out]);

  assert.equal(result.code, 0, result.stderr);
  const values = await readDbfRecord(out);
  assert.equal(values.DKDM, "501");
  const shape = await readShpShape(out);
  assert.equal(shape.records, 1);
  assert.equal(shape.parts, 1);
});

test("跨带数据 → 报错，不生成文件", async () => {
  const cross = path.join(workdir, "cross-zone.csv");
  await writeFile(
    cross,
    [
      "1,38500000,3759000",
      "2,39500000,3759000",
      "3,39500100,3759100",
      "4,38500100,3759100",
    ].join("\n"),
  );
  const out = path.join(workdir, "cross-zone.zip");
  const result = await runCli([
    cross,
    ...BASE_ARGS,
    "--dkdm",
    "502",
    "-o",
    out,
  ]);

  assert.equal(result.code, 1);
  assert.match(result.stderr, /跨越多个 3 度带/);
  assert.match(result.stderr, /38, 39/);
  await assert.rejects(readFile(out), { code: "ENOENT" });
});

test("共线退化几何 → 报错，不生成文件", async () => {
  const line = path.join(workdir, "collinear.csv");
  await writeFile(
    line,
    "1,39500000,3759000\n2,39500100,3759050\n3,39500200,3759100",
  );
  const out = path.join(workdir, "collinear.zip");
  const result = await runCli([line, ...BASE_ARGS, "--dkdm", "503", "-o", out]);

  assert.equal(result.code, 1);
  assert.match(result.stderr, /无法得到有效面积/);
  await assert.rejects(readFile(out), { code: "ENOENT" });
});

test("--ydmj 非正数 → 参数错误", async () => {
  const zero = await runCli([
    CSV_LONLAT,
    ...BASE_ARGS,
    "--dkdm",
    "504",
    "--ydmj",
    "0",
  ]);
  assert.equal(zero.code, 2);
  assert.match(zero.stderr, /用地面积必须为正数/);

  const negative = await runCli([
    CSV_LONLAT,
    ...BASE_ARGS,
    "--dkdm",
    "505",
    "--ydmj",
    "-5",
  ]);
  assert.equal(negative.code, 2);
  assert.match(negative.stderr, /用地面积必须为正数/);
  assert.doesNotMatch(negative.stderr, /ambiguous/);
});

test("--dkmc 空串 → 参数错误", async () => {
  const result = await runCli([
    CSV_LONLAT,
    "--dkmc",
    "",
    "--xzqmc",
    "示例区",
    "--xzqdm",
    "320000",
    "--dkdm",
    "506",
    "-o",
    path.join(workdir, "empty-dkmc.zip"),
  ]);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /不能为空/);
});

test("--scrq 非 YYYY-MM-DD → 参数错误", async () => {
  for (const value of ["2026/11/02", "20260301", "2026-02-30"]) {
    const result = await runCli([
      CSV_LONLAT,
      ...BASE_ARGS,
      "--dkdm",
      "507",
      "--scrq",
      value,
      "-o",
      path.join(workdir, "scrq-bad.zip"),
    ]);
    assert.equal(result.code, 2, value);
    assert.match(result.stderr, /--scrq/, value);
  }
});

test("--dh 与坐标带号冲突 → 参数错误", async () => {
  const result = await runCli([
    CSV_LONLAT,
    ...BASE_ARGS,
    "--dkdm",
    "508",
    "--dh",
    "40",
    "-o",
    path.join(workdir, "dh-conflict.zip"),
  ]);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /冲突/);
});

test("DKDM 含文件名非法字符 → 参数错误", async () => {
  const result = await runCli([
    CSV_LONLAT,
    ...BASE_ARGS,
    "--dkdm",
    "a/b:c",
  ]);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /非法字符/);
});

test("输出目录不存在时自动创建", async () => {
  const out = path.join(workdir, "nested", "deeper", "auto-dir.zip");
  const result = await runCli([
    CSV_LONLAT,
    ...BASE_ARGS,
    "--dkdm",
    "509",
    "-o",
    out,
  ]);
  assert.equal(result.code, 0, result.stderr);
  assert.equal((await readZipEntries(out)).length, 5);
});

test("--dry-run 只校验不写文件", async () => {
  const out = path.join(workdir, "dry-run.zip");
  const result = await runCli([
    CSV_LONLAT,
    ...BASE_ARGS,
    "--dkdm",
    "510",
    "-o",
    out,
    "--dry-run",
  ]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /dry-run/);
  await assert.rejects(readFile(out), { code: "ENOENT" });
});

test("坐标点不足 3 个 → 报错并给出实际点数", async () => {
  const file = path.join(workdir, "two-points.csv");
  await writeFile(file, "1,39500000,3759000\n2,39500100,3759000");
  const out = path.join(workdir, "two-points.zip");
  const result = await runCli([
    file,
    ...BASE_ARGS,
    "--dkdm",
    "512",
    "-o",
    out,
  ]);

  assert.equal(result.code, 1);
  assert.match(result.stderr, /坐标点不足 3 个（当前 2 个）/);
  await assert.rejects(readFile(out), { code: "ENOENT" });
});

test("--json 输出结构化结果", async () => {
  const out = path.join(workdir, "json.zip");
  const result = await runCli([
    CSV_LONLAT,
    ...BASE_ARGS,
    "--dkdm",
    "511",
    "-o",
    out,
    "--json",
  ]);
  assert.equal(result.code, 0, result.stderr);

  const parsed = JSON.parse(result.stdout.trim()) as {
    ok: boolean;
    ydmj: number;
    dh: number;
    output: string;
    bytes: number;
    warnings: string[];
  };
  assert.equal(parsed.ok, true);
  assert.equal(typeof parsed.ydmj, "number");
  assert.equal(parsed.dh, 39);
  assert.equal(parsed.output, out);
  assert.equal(parsed.bytes > 0, true);
  assert.deepEqual(parsed.warnings, []);
  assert.doesNotMatch(result.stdout, /自动计算/);
});

test("发布清单里的依赖必须能从 registry 解析", async () => {
  // workspace: 协议打出来的 tarball 会被改写成具体的版本号，
  // 而 workspace 包（如 @tools/shared）是 private 且不发布的，
  // 装的人会拿到 404。共享代码已经打进 dist/cli.js，
  // 所以它只能待在 devDependencies。
  const pkg = JSON.parse(await readFile(PACKAGE_JSON, "utf8")) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const dependencies = pkg.dependencies ?? {};
  for (const [name, range] of Object.entries(dependencies)) {
    assert.doesNotMatch(
      range,
      /^workspace:/,
      `依赖 ${name} 用了 workspace: 协议，发布后无法从 registry 安装`,
    );
  }
  assert.equal(
    dependencies["@tools/shared"],
    undefined,
    "@tools/shared 是 private 且不发布，不能出现在 dependencies 里",
  );
  assert.ok(
    pkg.devDependencies?.["@tools/shared"],
    "@tools/shared 应放在 devDependencies（代码已打进 dist）",
  );
});

test("边界图片生成失败 → 矢量文件照常产出，退出码仍是 0", async () => {
  // 让 JPG 写到「文件/子目录」这种必然失败的路径上
  const blocker = path.join(workdir, "jpg-blocker");
  await writeFile(blocker, "这不是目录");
  const out = path.join(workdir, "jpg-fail.zip");
  const result = await runCli([
    CSV_PROJ_X_FIRST,
    ...BASE_ARGS,
    "--dkdm",
    "503",
    "-o",
    out,
    "--jpg-out",
    path.join(blocker, "x.jpg"),
    "--json",
  ]);
  // 图片失败不影响矢量文件：ZIP 已经落盘，退出码不该是 1
  assert.equal(result.code, 0, result.stderr);
  const info = await stat(out);
  assert.ok(info.size > 0, "矢量文件应已生成");

  const parsed = JSON.parse(result.stdout) as {
    ok: boolean;
    jpg: string | null;
    warnings: string[];
  };
  assert.equal(parsed.ok, true);
  assert.equal(parsed.jpg, null, "图片没生成就不该报告路径");
  assert.ok(
    parsed.warnings.some((warning) => /图片/.test(warning)),
    `warnings 应提示图片失败：${JSON.stringify(parsed.warnings)}`,
  );
});

test("坐标缺带号 → 报告里列出候选带号及推算经纬度", async () => {
  const out = path.join(workdir, "candidates.zip");
  const result = await runCli([
    CSV_PROJ_NO_ZONE,
    ...BASE_ARGS,
    "--dkdm",
    "504",
    "-o",
    out,
    "--json",
  ]);
  assert.equal(result.code, 0, result.stderr);
  const parsed = JSON.parse(result.stdout) as {
    ok: boolean;
    zone_candidates: Array<{ zone: number; lon: number; lat: number }>;
  };
  assert.equal(parsed.ok, true);
  assert.equal(parsed.zone_candidates?.length, 21, "应列出 21 个候选带号");
  const z39 = parsed.zone_candidates.find((item) => item.zone === 39);
  assert.ok(z39, "应包含带号 39");
  // 这份示例数据的真实位置是 117.513°E（带号 39）
  assert.ok(
    Math.abs(z39.lon - 117.513) < 0.1,
    `带号 39 的推算经度 ${z39.lon}，应在 117.513 附近`,
  );
});

import { DEFAULT_ZONE, normalize_csv, parse_pair } from "./cells.ts";
import {
  detect_ring_issues,
  implicit_ring_ranges,
  is_blank_row,
  parse_row,
  same_coordinate,
  split_csv_blocks_indexed,
  type CoordinateRow,
  type Issue,
} from "@tools/shared";
import {
  cgcsToLonLat,
  isInsideChina,
  type LonLat,
  normalizeLonLat,
} from "./geo.ts";

export type CoordinateMode = "lonlat" | "projected";

export interface CsvParseResult {
  /** 每个互不相连区域一个环（CSV 里用空行分隔） */
  rings: LonLat[][];
  /** 与 rings 一一对应的原始坐标行（带序号与行号） */
  ringRows: CoordinateRow[][];
  mode: CoordinateMode | null;
  zone: number | null;
  error: string | null;
  rowCount: number;
  /** 坐标本身缺带号，已按界面上的 DH 补全 */
  zoneInferred: boolean;
  /** 几何问题清单（自交、洞、绕向矛盾等） */
  diagnostics: Issue[];
}

const EMPTY: CsvParseResult = {
  rings: [],
  ringRows: [],
  mode: null,
  zone: null,
  error: null,
  rowCount: 0,
  zoneInferred: false,
  diagnostics: [],
};

const intDigits = (value: number) =>
  Math.trunc(Math.abs(value)).toString().length;

interface BlockResult {
  ring: LonLat[];
  /** 与 ring 一一对应的原始坐标行（带序号与行号） */
  rows: CoordinateRow[];
  mode: CoordinateMode | null;
  zone: number | null;
  error: string | null;
  rowCount: number;
  zoneInferred: boolean;
}

/**
 * 解析一个坐标块（空行分隔的一段），产出用于地图展示的经纬度点。
 *
 * 每一行都带着序号与行号 —— 报错和图上标记要指到具体哪一行、哪一个序号。
 */
function parse_block(text: string, zone: number, startLine: number): BlockResult {
  const normalized = normalize_csv(text, zone);
  const rawLines = normalized.text.replace(/^﻿/, "").split(/\r?\n/);
  const lines: { text: string; line: number }[] = [];
  rawLines.forEach((line, index) => {
    // 空行（含 Excel 写成 `,,` 的全空行）只作分隔，不算数据行
    if (is_blank_row(line)) return;
    lines.push({ text: line.trim(), line: startLine + index });
  });

  if (lines.length === 0) {
    return {
      ring: [],
      rows: [],
      mode: null,
      zone: null,
      error: null,
      rowCount: 0,
      zoneInferred: normalized.zone_applied,
    };
  }

  const has_header = parse_pair(lines[0].text) === null;
  const rows = has_header ? lines.slice(1) : lines;

  const points: LonLat[] = [];
  const parsedRows: CoordinateRow[] = [];
  let mode: CoordinateMode | null = null;
  let detected_zone: number | null = null;
  let error: string | null = null;
  let rowCount = 0;

  rows.forEach((item) => {
    const row = parse_row(item.text, item.line);
    if (!row) {
      error ??=
        `第 ${item.line} 行不是有效的坐标行` +
        `（需要 3 列：编号、X、Y，且第 2、3 列要是数字）`;
      return;
    }
    rowCount += 1;
    parsedRows.push(row);

    try {
      if (mode === null) {
        mode = row.x < 200 ? "lonlat" : "projected";
      }

      if (mode === "lonlat") {
        const point = normalizeLonLat(row.x, row.y);
        if (!isInsideChina(point)) {
          error ??= "经纬度超出中国范围，请检查列顺序与数值";
        }
        points.push(point);
        return;
      }

      let [x, y] = [row.x, row.y];
      if (intDigits(x) === 7) {
        [x, y] = [y, x];
      }
      if (intDigits(x) !== 8) {
        throw new Error("X 缺失带号");
      }
      const currentZone = Number(String(Math.trunc(x)).slice(0, 2));
      // 先记带号再转换：转换失败（如 6 度带）时也要让状态行显示识别到的带号，
      // 否则会显示成「带号 null」。
      detected_zone = currentZone;
      const point = cgcsToLonLat(x, y);
      points.push(point);
    } catch (caught) {
      error ??= caught instanceof Error ? caught.message : String(caught);
    }
  });

  return {
    ring: points,
    rows: parsedRows,
    mode,
    zone: detected_zone,
    error,
    rowCount,
    zoneInferred: normalized.zone_applied,
  };
}


/**
 * 把一块里的「重复首点」隐式闭环拆成多个环。
 *
 * 空行是显式分隔符，测量软件更常用「每块区域用重复首点闭合」。
 * 后者不会被空行分开，几块区域会被连成一个自交环 ——
 * 预览与最终产物必须一致，所以这里按同样的规则拆。
 *
 * 拆在**原始坐标行**上做，点（经纬度）跟着同样的下标切 ——
 * 这样每一段环都带着自己的序号，报错和图上标记才指得准。
 */
function split_implicit_rings(points: LonLat[], rows: CoordinateRow[]): {
  rings: LonLat[][];
  ringRows: CoordinateRow[][];
} {
  const ranges = implicit_ring_ranges(
    rows,
    (a, b) => same_coordinate([a.x, a.y], [b.x, b.y]),
  );
  if (ranges.length <= 1) {
    return { rings: [points], ringRows: [rows] };
  }
  return {
    rings: ranges.map((range) => points.slice(range.start, range.end + 1)),
    ringRows: ranges.map((range) => rows.slice(range.start, range.end + 1)),
  };
}

/**
 * 解析 CSV，产出用于地图展示的经纬度点。
 *
 * 同一个地块可能有几块互不相连的区域，用**空行**分隔，
 * 每块解析成一个环；块内用「重复首点」闭合的区域也会拆开。
 *
 * @param text 坐标文本
 * @param zone 坐标缺带号时使用的带号（来自界面的 DH）
 */
export function parseCsvPoints(
  text: string,
  zone: number = DEFAULT_ZONE,
): CsvParseResult {
  const blocks = split_csv_blocks_indexed(text);
  if (blocks.length === 0) return EMPTY;

  const rings: LonLat[][] = [];
  const ringRows: CoordinateRow[][] = [];
  let mode: CoordinateMode | null = null;
  let detected_zone: number | null = null;
  let error: string | null = null;
  let rowCount = 0;
  let zoneInferred = false;

  for (const block of blocks) {
    const parsed = parse_block(block.text, zone, block.startLine);
    if (parsed.ring.length > 0) {
      const split = split_implicit_rings(parsed.ring, parsed.rows);
      rings.push(...split.rings);
      ringRows.push(...split.ringRows);
    }
    mode ??= parsed.mode;
    detected_zone ??= parsed.zone;
    error ??= parsed.error;
    rowCount += parsed.rowCount;
    zoneInferred ||= parsed.zoneInferred;
  }

  // 几何问题：自交、洞、绕向矛盾、段间重叠。
  // 判定用原始坐标（相交与包含是仿射不变的），打点再换算成经纬度。
  const toLonLat = (x: number, y: number): [number, number] | null => {
    try {
      if (mode === "lonlat") return normalizeLonLat(x, y);
      return cgcsToLonLat(x, y);
    } catch {
      return null;
    }
  };
  const diagnostics = detect_ring_issues(ringRows, toLonLat);

  return {
    rings,
    ringRows,
    mode,
    zone: detected_zone,
    error,
    rowCount,
    zoneInferred,
    diagnostics,
  };
}

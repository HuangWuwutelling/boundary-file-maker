import { DEFAULT_ZONE, normalize_csv, parse_pair } from "./cells.ts";
import {
  implicit_ring_ranges,
  is_blank_row,
  same_coordinate,
  split_csv_blocks,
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
  mode: CoordinateMode | null;
  zone: number | null;
  error: string | null;
  rowCount: number;
  /** 坐标本身缺带号，已按界面上的 DH 补全 */
  zoneInferred: boolean;
}

const EMPTY: CsvParseResult = {
  rings: [],
  mode: null,
  zone: null,
  error: null,
  rowCount: 0,
  zoneInferred: false,
};

const intDigits = (value: number) =>
  Math.trunc(Math.abs(value)).toString().length;

interface BlockResult {
  ring: LonLat[];
  mode: CoordinateMode | null;
  zone: number | null;
  error: string | null;
  rowCount: number;
  zoneInferred: boolean;
}

/**
 * 解析一个坐标块（空行分隔的一段），产出用于地图展示的经纬度点。
 */
function parse_block(text: string, zone: number): BlockResult {
  const normalized = normalize_csv(text, zone);
  const lines = normalized.text
    .replace(/^﻿/, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    // 空行（含 Excel 写成 `,,` 的全空行）只作分隔，不算数据行
    .filter((line) => !is_blank_row(line));

  if (lines.length === 0) {
    return {
      ring: [],
      mode: null,
      zone: null,
      error: null,
      rowCount: 0,
      zoneInferred: normalized.zone_applied,
    };
  }

  const has_header = parse_pair(lines[0]) === null;
  const rows = has_header ? lines.slice(1) : lines;

  const points: LonLat[] = [];
  let mode: CoordinateMode | null = null;
  let detected_zone: number | null = null;
  let error: string | null = null;
  let rowCount = 0;

  rows.forEach((line, index) => {
    const pair = parse_pair(line);
    if (!pair) {
      error ??= `第 ${
        index + (has_header ? 2 : 1)
      } 行不是有效的坐标行（需要 3 列：编号、X、Y，且第 2、3 列要是数字）`;
      return;
    }
    rowCount += 1;

    try {
      if (mode === null) {
        mode = pair[0] < 200 ? "lonlat" : "projected";
      }

      if (mode === "lonlat") {
        const point = normalizeLonLat(pair[0], pair[1]);
        if (!isInsideChina(point)) {
          error ??= "经纬度超出中国范围，请检查列顺序与数值";
        }
        points.push(point);
        return;
      }

      let [x, y] = pair;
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
 */
function split_implicit_rings(points: LonLat[]): LonLat[][] {
  const ranges = implicit_ring_ranges(points, same_coordinate);
  if (ranges.length <= 1) return [points];
  return ranges.map((range) => points.slice(range.start, range.end + 1));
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
  const blocks = split_csv_blocks(text);
  if (blocks.length === 0) return EMPTY;

  const rings: LonLat[][] = [];
  let mode: CoordinateMode | null = null;
  let detected_zone: number | null = null;
  let error: string | null = null;
  let rowCount = 0;
  let zoneInferred = false;

  for (const block of blocks) {
    const parsed = parse_block(block, zone);
    if (parsed.ring.length > 0) {
      rings.push(...split_implicit_rings(parsed.ring));
    }
    mode ??= parsed.mode;
    detected_zone ??= parsed.zone;
    error ??= parsed.error;
    rowCount += parsed.rowCount;
    zoneInferred ||= parsed.zoneInferred;
  }

  return {
    rings,
    mode,
    zone: detected_zone,
    error,
    rowCount,
    zoneInferred,
  };
}

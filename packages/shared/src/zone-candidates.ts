/**
 * 候选带号
 *
 * 投影坐标的 X 只有 6 位时（没有带号前缀），**带号在数学上无法从数据反推** ——
 * 同一组数字配 25~45 任意带号都解得出一个「合法」的位置，每个相差整 3° 经度。
 * 业界通行做法是从数据来源（测量记录、图面公里网）取带号，或让用户指定。
 *
 * 这里列出各候选带号对应的**推算经纬度**，让用户对照地名选，
 * 而不是按「东坐标是否落在标准带范围内」自动筛 —— 实测本地坐标偏移
 * 可能超出标准带范围，那样筛并不可靠。
 */

import { split_csv_blocks } from "./csv-blocks.ts";
import {
  DEFAULT_ZONE,
  is_number,
  normalize_csv_columns,
  parse_pair,
  split_cells,
} from "./csv-normalize.ts";
import { interior_point_of } from "./interior-point.ts";
import { cgcs_to_lonlat, type LonLat } from "./projection.ts";

/** 一个候选带号及其推算出的地块中心 */
export interface ZoneCandidate {
  /** 3 度带带号 */
  zone: number;
  /** 该带号下推算的地块中心经度 */
  lon: number;
  /** 该带号下推算的地块中心纬度 */
  lat: number;
}

/** 3 度带带号范围 */
export const ZONE_MIN = 25;
export const ZONE_MAX = 45;

/** 整数部分的位数（忽略正负号） */
function int_digits(value: number): number {
  return Math.trunc(Math.abs(value)).toString().length;
}

/**
 * 从一块坐标文本里取出投影坐标点。
 *
 * 只处理「X 缺带号」的投影坐标；返回 null 表示这块数据不是这种情况
 * （自带带号、或者根本不是投影坐标）。
 */
function zone_less_points(block: string): Array<[number, number]> | null {
  const lines = normalize_csv_columns(block).split(/\r?\n/);
  const points: Array<[number, number]> = [];
  let saw_projected = false;

  for (const line of lines) {
    if (line.trim() === "") continue;
    const cells = split_cells(line);
    // 表头行
    if (!is_number(cells[1]) || !is_number(cells[2])) continue;

    let x = Number(cells[1]);
    let y = Number(cells[2]);
    // 首列是 7 位 → 是北坐标，与东坐标交换
    if (int_digits(x) === 7) {
      [x, y] = [y, x];
    }
    // 位数判断要用交换之后的值
    if (int_digits(x) === 8) {
      // 自带带号，用不着候选
      return null;
    }
    if (int_digits(x) !== 6) {
      // 既不是经纬度也不是缺带号的投影坐标
      return null;
    }
    saw_projected = true;
    points.push([x, y]);
  }

  return saw_projected && points.length >= 3 ? points : null;
}

/**
 * 3 度带的中央经线
 *
 * 与 @liuxspro/geo 的 get_cgcs2000_wkt 一致：cm = 75 + (zone - 25) × 3。
 */
function central_meridian(zone: number): number {
  return 75 + (zone - 25) * 3;
}

/**
 * 列出坐标缺带号时的候选带号及其推算经纬度。
 *
 * @param text CSV 坐标文本（可含空行分隔的多块区域）
 * @returns 每个候选带号对应的地块中心经纬度；
 *          坐标自带带号或不是投影坐标时返回空数组
 */
export function zone_candidates(text: string): ZoneCandidate[] {
  const blocks = split_csv_blocks(text);
  if (blocks.length === 0) return [];

  const point_blocks: Array<Array<[number, number]>> = [];
  for (const block of blocks) {
    const points = zone_less_points(block);
    if (!points) return [];
    point_blocks.push(points);
  }
  if (point_blocks.length === 0) return [];

  // 各带号之间只是**经度整体平移**（中央经线每档差 3°，假东值同步差 1,000,000），
  // 投影后的几何形状完全一样 —— 所以只按默认带号算一次，再整体平移。
  // 21 个带号各算一遍在几百个点的地块上要 1.7 秒，网页上会卡住主线程。
  const rings: LonLat[][] = [];
  for (const points of point_blocks) {
    const ring: LonLat[] = [];
    for (const [x, y] of points) {
      try {
        ring.push(cgcs_to_lonlat(DEFAULT_ZONE * 1_000_000 + x, y));
      } catch {
        ring.length = 0;
        break;
      }
    }
    if (ring.length >= 3) rings.push(ring);
  }
  if (rings.length === 0) return [];

  // 优先用地块内部点（与界面显示的「中心点」一致），退化时退回第一个点
  const center = interior_point_of(rings.map((ring) => [ring]));
  const [base_lon, lat] = center ?? rings[0][0];
  // 相对中央经线的偏移与带号无关（纬度不受带号影响）
  const delta = base_lon - central_meridian(DEFAULT_ZONE);

  const candidates: ZoneCandidate[] = [];
  for (let zone = ZONE_MIN; zone <= ZONE_MAX; zone++) {
    candidates.push({
      zone,
      lon: central_meridian(zone) + delta,
      lat,
    });
  }
  return candidates;
}

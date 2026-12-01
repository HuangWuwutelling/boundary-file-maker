import {
  cgcs_to_lonlat,
  is_inside_china,
  LON_MAX,
  LON_MIN,
  LAT_MAX,
  LAT_MIN,
  type LonLat,
  normalize_lonlat,
} from "@tools/shared";

export { LON_MAX, LON_MIN, LAT_MAX, LAT_MIN, type LonLat };

/** CGCS2000 投影坐标（X 含 8 位带号）转经纬度 */
export function cgcsToLonLat(x: number, y: number): LonLat {
  return cgcs_to_lonlat(x, y);
}

/** 经纬度列顺序纠正 */
export function normalizeLonLat(a: number, b: number): LonLat {
  return normalize_lonlat(a, b);
}

/** 是否落在中国范围内 */
export function isInsideChina(point: LonLat): boolean {
  return is_inside_china(point);
}

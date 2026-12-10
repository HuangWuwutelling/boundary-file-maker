import { MultiPolygon, Polygon, Ring } from "@liuxspro/geo";
import { type RingGroup } from "./diagnostics.ts";
import { type ProjectedPoint } from "./geometry.ts";

/**
 * 按「外环 + 洞」组装 MultiPolygon
 *
 * 上游库写 shp 时，每个环都被当成一个独立的面，
 * `ensure_esri_standard()` 会把它们一律转成顺时针 —— 洞的绕向到那一步就丢了，
 * 于是「落在外环内部的环」变成与外环同向的并列 part（几何上重叠，不是洞），
 * 面积也会把洞算进去。
 *
 * 所以这里自己组装：**第一个环是外环，后面的是洞**，
 * `ensure_esri_standard()` 按 ESRI 约定写出（外环顺时针、内环逆时针），
 * 面积按各环有向面积求和，洞自然扣除。
 *
 * @param groups 外环 + 洞的分组
 * @param projected 各段环的投影坐标（顺序与分组时的下标一致）
 */
export function build_multi_polygon(
  groups: RingGroup[],
  projected: ProjectedPoint[][],
): MultiPolygon {
  const polygons = groups.map((group) => {
    const rings = [group.outerIndex, ...group.holeIndices].map((index) => {
      const points = (projected[index] ?? []).map(
        (point) => [point.x, point.y] as [number, number],
      );
      return new Ring(points);
    });
    return new Polygon(rings);
  });
  return new MultiPolygon(polygons).ensure_esri_standard();
}

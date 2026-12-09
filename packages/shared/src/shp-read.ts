import type { ProjectedPoint } from "./geometry.ts";

/**
 * 从 .shp 主文件读出各 part 的顶点（投影坐标）
 *
 * 布局：0-99 文件头，108 shape type，144 NumParts，148 NumPoints，
 * 152 起是 Parts 数组，之后是 (x, y) 双精度点。
 *
 * 网页端与命令行端都要读回自己刚生成的 shp 来做拓扑检查，
 * 所以放在共享层，两边读出来的是同一份。
 */
export function read_shp_rings(shp: Uint8Array): ProjectedPoint[][] {
  const view = new DataView(shp.buffer, shp.byteOffset, shp.byteLength);
  if (shp.byteLength < 152) return [];

  const numParts = view.getInt32(144, true);
  const numPoints = view.getInt32(148, true);
  if (numParts <= 0 || numPoints <= 0) return [];

  const partOffsets: number[] = [];
  for (let i = 0; i < numParts; i++) {
    partOffsets.push(view.getInt32(152 + i * 4, true));
  }

  const pointsOffset = 152 + numParts * 4;
  const points: ProjectedPoint[] = [];
  for (let i = 0; i < numPoints; i++) {
    const base = pointsOffset + i * 16;
    points.push({
      x: view.getFloat64(base, true),
      y: view.getFloat64(base + 8, true),
    });
  }

  return partOffsets.map((start, index) => {
    const end = index + 1 < numParts ? partOffsets[index + 1] : numPoints;
    return points.slice(start, end);
  });
}

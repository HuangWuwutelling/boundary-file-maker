import type { LonLat } from "./geo.ts";
import type { Polygons, Ring } from "./centroid.ts";

/**
 * 地块内部点。
 *
 * 面积质心对凹形地块（L 形、U 形、带缺口的）会落到地块**外面**，
 * 所以这里求的是「最大内接圆圆心」（pole of inaccessibility）——
 * 到边界距离最大的那个内部点，必然落在地块范围内。
 */

/** 射线法判断点是否落在环内（奇偶规则，环闭合与否都可以） */
function point_in_ring([x, y]: LonLat, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y)) {
      const crossing = ((xj - xi) * (y - yi)) / (yj - yi) + xi;
      if (x < crossing) inside = !inside;
    }
  }
  return inside;
}

/**
 * 点是否落在地块范围内。
 *
 * 外环内、且不在任何内环（孔洞）内，才算落在地块内。
 */
export function is_inside_polygons(point: LonLat, polygons: Polygons): boolean {
  return polygons.some((rings) => {
    const outer = rings[0];
    if (!outer || outer.length < 3) return false;
    if (!point_in_ring(point, outer)) return false;
    return !rings.slice(1).some((hole) =>
      hole.length >= 3 && point_in_ring(point, hole)
    );
  });
}

/** 点到线段的最短距离平方 */
function segment_distance_sq(
  [px, py]: LonLat,
  [ax, ay]: LonLat,
  [bx, by]: LonLat,
): number {
  let x = ax;
  let y = ay;
  let dx = bx - ax;
  let dy = by - ay;
  if (dx !== 0 || dy !== 0) {
    const t = ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy);
    if (t > 1) {
      x = bx;
      y = by;
    } else if (t > 0) {
      x = ax + t * dx;
      y = ay + t * dy;
    }
  }
  dx = px - x;
  dy = py - y;
  return dx * dx + dy * dy;
}

/**
 * 点到地块边界的有向距离：内部为正、外部为负。
 *
 * 外环与内环一起做奇偶判定，因此落在孔洞里的点算「外部」。
 */
function signed_distance([x, y]: LonLat, rings: Ring[]): number {
  let inside = false;
  let min_sq = Infinity;

  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i];
      const b = ring[j];
      if ((a[1] > y) !== (b[1] > y)) {
        const crossing = ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0];
        if (x < crossing) inside = !inside;
      }
      const sq = segment_distance_sq([x, y], a, b);
      if (sq < min_sq) min_sq = sq;
    }
  }

  if (min_sq === Infinity) return 0;
  const distance = Math.sqrt(min_sq);
  return inside ? distance : -distance;
}

interface Cell {
  x: number;
  y: number;
  /** 格子半宽 */
  h: number;
  /** 格子中心到边界的距离 */
  d: number;
  /** 格子里可能达到的最大距离 */
  max: number;
}

function make_cell(x: number, y: number, h: number, rings: Ring[]): Cell {
  const d = signed_distance([x, y], rings);
  return { x, y, h, d, max: d + h * Math.SQRT2 };
}

/** 按 max 排序的最大堆 */
class MaxHeap {
  private items: Cell[] = [];

  get size(): number {
    return this.items.length;
  }

  push(cell: Cell): void {
    this.items.push(cell);
    let i = this.items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.items[parent].max >= this.items[i].max) break;
      const swap = this.items[parent];
      this.items[parent] = this.items[i];
      this.items[i] = swap;
      i = parent;
    }
  }

  pop(): Cell | undefined {
    if (this.items.length === 0) return undefined;
    const top = this.items[0];
    const last = this.items.pop() as Cell;
    if (this.items.length > 0) {
      this.items[0] = last;
      let i = 0;
      for (;;) {
        const left = i * 2 + 1;
        const right = left + 1;
        let largest = i;
        if (
          left < this.items.length &&
          this.items[left].max > this.items[largest].max
        ) {
          largest = left;
        }
        if (
          right < this.items.length &&
          this.items[right].max > this.items[largest].max
        ) {
          largest = right;
        }
        if (largest === i) break;
        const swap = this.items[largest];
        this.items[largest] = this.items[i];
        this.items[i] = swap;
        i = largest;
      }
    }
    return top;
  }
}

/** 多边形的面积质心，用作搜索起点 */
function area_centroid(rings: Ring[]): LonLat | null {
  let twice_area = 0;
  let cx = 0;
  let cy = 0;
  const outer = rings[0];
  if (!outer || outer.length < 3) return null;

  for (let i = 0, j = outer.length - 1; i < outer.length; j = i++) {
    const [x0, y0] = outer[j];
    const [x1, y1] = outer[i];
    const cross = x0 * y1 - x1 * y0;
    twice_area += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }
  if (twice_area === 0) return null;
  return [cx / (3 * twice_area), cy / (3 * twice_area)];
}

/**
 * 求单个多边形的最大内接圆圆心。
 *
 * 网格 + 优先队列：先粗扫一圈，再不断细分「最有可能更优」的格子，
 * 直到没有格子能超过当前最好成绩。
 */
function pole_of_inaccessibility(
  rings: Ring[],
): { point: LonLat; radius: number } | null {
  const outer = rings[0];
  if (!outer || outer.length < 3) return null;

  // 退化（点共线）时面积为 0，没有内部可言。
  // 不在这里挡住的话，搜索会在零面积的多边形上跑满精度深度。
  const centroid = area_centroid(rings);
  if (!centroid) return null;

  let min_x = Infinity;
  let min_y = Infinity;
  let max_x = -Infinity;
  let max_y = -Infinity;
  for (const [x, y] of outer) {
    if (x < min_x) min_x = x;
    if (x > max_x) max_x = x;
    if (y < min_y) min_y = y;
    if (y > max_y) max_y = y;
  }
  const width = max_x - min_x;
  const height = max_y - min_y;
  if (!(width > 0) || !(height > 0)) return null;

  const precision = Math.max(width, height) * 1e-7;
  const cell_size = Math.min(width, height);

  const centroid_point = centroid;
  let best_point: LonLat = centroid_point;
  let best_distance = signed_distance(best_point, rings);

  const heap = new MaxHeap();
  let probes = 0;
  const MAX_PROBES = 20000;

  const consider = (x: number, y: number, h: number) => {
    const cell = make_cell(x, y, h, rings);
    if (cell.d > best_distance) {
      best_distance = cell.d;
      best_point = [cell.x, cell.y];
    }
    // 只有「最远可能距离」还比当前最好成绩高出 precision 的格子才值得继续细分。
    // 这个 +precision 是收敛的关键：少了它，沿着中轴线的格子会无限细分下去。
    if (cell.max > best_distance + precision) heap.push(cell);
  };

  // 粗扫：把包围盒切成格子，取每个格子的中心
  const nx = Math.max(1, Math.ceil(width / cell_size));
  const ny = Math.max(1, Math.ceil(height / cell_size));
  const step_x = width / nx;
  const step_y = height / ny;
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      consider(
        min_x + (i + 0.5) * step_x,
        min_y + (j + 0.5) * step_y,
        Math.min(step_x, step_y) / 2,
      );
    }
  }

  // 逐级细分
  while (heap.size > 0 && probes < MAX_PROBES) {
    const cell = heap.pop() as Cell;
    if (cell.max - best_distance <= precision) break;
    const h = cell.h / 2;
    probes += 4;
    consider(cell.x - h, cell.y - h, h);
    consider(cell.x + h, cell.y - h, h);
    consider(cell.x, cell.y - h, h);
    consider(cell.x, cell.y + h, h);
  }

  if (best_distance <= 0) return null;
  return { point: best_point, radius: best_distance };
}

/**
 * 地块内部点（经度, 纬度）。
 *
 * 多个多边形时取内接圆最大的那个地块的点。
 * 退化（点太少、共线）时返回 null。
 */
export function interior_point_of(polygons: Polygons): LonLat | null {
  let best: { point: LonLat; radius: number } | null = null;

  for (const rings of polygons) {
    const result = pole_of_inaccessibility(rings);
    if (result && (!best || result.radius > best.radius)) {
      best = result;
    }
  }

  return best?.point ?? null;
}

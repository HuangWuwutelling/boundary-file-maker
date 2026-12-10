/**
 * 几何拓扑检查：隐式闭环拆分 + 自交检测。
 *
 * 两个问题都出在同一件事上：坐标表里**几块互不相连的区域**是怎么分开的。
 * 工具的约定是「空行分隔」，但测量软件更常用「每块区域用重复首点闭合」——
 * 后者不会被空行分开，几块区域会被连成一个自交环。
 *
 * 自交环的危害在于**面积属性看起来是对的**：叉积在桥边上互相抵消，
 * 上传后系统拒收或显示异常，但属性表里的数字没问题。
 * 所以这里要么按语义拆开，要么报错拦住，不放行。
 */

import type { ProjectedPoint } from "./geometry.ts";

/** 坐标相等判定阈值：1 微米 */
const SAME_EPS = 1e-6;

/** 一个坐标对：X、Y */
export type Coordinate = [number, number];

/** 两个坐标是否同一个点（1 微米内视为相同） */
export function same_coordinate(a: Coordinate, b: Coordinate): boolean {
  return Math.abs(a[0] - b[0]) <= SAME_EPS && Math.abs(a[1] - b[1]) <= SAME_EPS;
}

/** 一段环在点序列里的区间（闭区间） */
export interface RingRange {
  start: number;
  end: number;
}

/**
 * 按「重复首点」的隐式闭环把点序列切成多段。
 *
 * 规则：从 start 往后找第一个与 points[start] 相同的点 i，
 * 把 [start, i] 当成一块闭合的区域，继续从 i+1 找下一块；
 * 找不到相同点，说明剩下是一段没闭合的环，整体作为最后一块。
 *
 * 切分只在两边都够一个环（≥3 点）时才生效：切出来的块不足 3 点，
 * 说明数据本身有问题，交给后面的报错处理，不要在这里猜。
 */
export function implicit_ring_ranges<T>(
  points: T[],
  same: (a: T, b: T) => boolean,
): RingRange[] {
  const ranges: RingRange[] = [];
  const total = points.length;
  let start = 0;

  while (start < total) {
    let found = -1;
    for (let i = start + 1; i < total; i += 1) {
      if (same(points[i], points[start])) {
        found = i;
        break;
      }
    }

    if (found < 0) {
      ranges.push({ start, end: total - 1 });
      break;
    }

    const ring_length = found - start + 1;
    const rest_length = total - found - 1;
    if (ring_length < 3 || (rest_length > 0 && rest_length < 3)) {
      // 切出来的不是环 —— 当成一整块，交给后面的检查
      ranges.push({ start, end: total - 1 });
      break;
    }

    ranges.push({ start, end: found });
    start = found + 1;
  }

  return ranges;
}

/**
 * 两线段是否真交叉（彼此穿过）。
 *
 * 只算「穿过」，不算「共端点」和「共线重叠」：
 * 闭合环的首尾点重合是正常的，不能当成自交。
 */
function segments_cross(
  a1: Coordinate,
  a2: Coordinate,
  b1: Coordinate,
  b2: Coordinate,
): boolean {
  const cross = (o: Coordinate, p: Coordinate, q: Coordinate): number =>
    (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);

  const d1 = cross(a1, a2, b1);
  const d2 = cross(a1, a2, b2);
  const d3 = cross(b1, b2, a1);
  const d4 = cross(b1, b2, a2);

  return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
}

/**
 * 环的自交点数量。
 *
 * 只数真交叉（两段彼此穿过）。**共享端点不算**：
 * 闭合环的首尾点本来就重合，那条接缝是正常闭合，不是自交。
 *
 * 闭合环有两种写法，缝的位置不一样：
 * - 末点重复首点（`p[n-1] == p[0]`）—— 接缝在第 0 段与第 n-2 段之间，
 *   末段本身是零长线段；
 * - 末点不重复首点 —— 接缝在第 0 段与第 n-1 段之间。
 * 所以不按序号排除，改成按坐标判断两段是否共享端点，两种写法都对。
 *
 * 复杂度 O(n²) 带包围盒剪枝 —— 地块边界一般几百到几千点，毫秒级。
 */
export function count_self_intersections(ring: ProjectedPoint[]): number {
  return find_segment_crossings(ring).length;
}

/** 一处真交叉：两条线段的起点下标（线段 i 连 points[i] 与 points[i+1]） */
export interface SegmentCrossing {
  /** 第一条线段的起点下标 */
  a: number;
  /** 第二条线段的起点下标 */
  b: number;
}

/**
 * 找出环里所有真交叉的线段对。
 *
 * 判定与 `count_self_intersections` 完全一致，区别是这里给出位置：
 * 报错与图上打点都要靠它找到「哪几个序号出了问题」。
 */
export function find_segment_crossings(
  ring: ProjectedPoint[],
): SegmentCrossing[] {
  if (ring.length < 4) return [];

  // 末点重复首点时把它去掉：末段是零长线段，留着只会干扰判断
  const closed =
    Math.abs(ring[0].x - ring[ring.length - 1].x) <= SAME_EPS &&
    Math.abs(ring[0].y - ring[ring.length - 1].y) <= SAME_EPS;
  const vertices = closed ? ring.slice(0, -1) : ring;

  const count = vertices.length;
  if (count < 4) return [];

  const points: Coordinate[] = vertices.map((point) => [point.x, point.y]);
  const boxes = points.map((point, index) => {
    const next = points[(index + 1) % count];
    return {
      minX: Math.min(point[0], next[0]),
      maxX: Math.max(point[0], next[0]),
      minY: Math.min(point[1], next[1]),
      maxY: Math.max(point[1], next[1]),
    };
  });

  const crossings: SegmentCrossing[] = [];
  for (let i = 0; i < count; i += 1) {
    for (let j = i + 1; j < count; j += 1) {
      const a1 = points[i];
      const a2 = points[(i + 1) % count];
      const b1 = points[j];
      const b2 = points[(j + 1) % count];

      // 共享端点：闭合缝与相邻边，不算自交
      if (
        same_coordinate(a1, b1) ||
        same_coordinate(a1, b2) ||
        same_coordinate(a2, b1) ||
        same_coordinate(a2, b2)
      ) {
        continue;
      }

      const a = boxes[i];
      const b = boxes[j];
      if (a.maxX < b.minX || b.maxX < a.minX) continue;
      if (a.maxY < b.minY || b.maxY < a.minY) continue;

      if (segments_cross(a1, a2, b1, b2)) crossings.push({ a: i, b: j });
    }
  }

  return crossings;
}

/**
 * 两条线段的交点坐标
 *
 * 平行或退化时返回 null。
 */
export function segment_intersection(
  a1: Coordinate,
  a2: Coordinate,
  b1: Coordinate,
  b2: Coordinate,
): Coordinate | null {
  const denominator =
    (a2[0] - a1[0]) * (b2[1] - b1[1]) - (a2[1] - a1[1]) * (b2[0] - b1[0]);
  if (Math.abs(denominator) <= 1e-12) return null;
  const t =
    ((b1[0] - a1[0]) * (b2[1] - b1[1]) -
      (b1[1] - a1[1]) * (b2[0] - b1[0])) /
    denominator;
  return [a1[0] + t * (a2[0] - a1[0]), a1[1] + t * (a2[1] - a1[1])];
}

/**
 * 环的有向面积（鞋带公式的一半）
 *
 * 负数 = 顺时针，正数 = 逆时针。ESRI Shapefile 的约定是
 * 外环顺时针、内环（洞）逆时针，所以这个符号直接决定一个环是外环还是洞。
 */
export function signed_area(points: Coordinate[]): number {
  if (points.length < 3) return 0;
  let total = 0;
  for (let i = 0; i < points.length; i += 1) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    total += x1 * y2 - x2 * y1;
  }
  return total / 2;
}

/** 一个 part 的自交情况 */
export interface RingCrossing {
  /** part 序号（0 起） */
  part: number;
  /** 该 part 里的自交点数量 */
  crossings: number;
}

/** 找出所有自交的 part */
export function find_ring_crossings(
  rings: ProjectedPoint[][],
): RingCrossing[] {
  const result: RingCrossing[] = [];
  rings.forEach((ring, part) => {
    const crossings = count_self_intersections(ring);
    if (crossings > 0) result.push({ part, crossings });
  });
  return result;
}

/**
 * 自交的报错文案。
 *
 * 说清楚三件事：哪一块出的问题、可能是什么原因、怎么改。
 */
export function self_intersection_message(crossings: RingCrossing[]): string {
  const parts = crossings
    .map((item) => `第 ${item.part + 1} 块区域有 ${item.crossings} 处自交`)
    .join("，");
  return (
    `${parts}。坐标表里这几块区域可能被连成了一个环：` +
    `同一个地块里互不相连的区域要用空行分开，` +
    `或者每块区域用「重复首点」的方式单独闭合。` +
    `自交环的面积属性不可信，不能直接上传。`
  );
}

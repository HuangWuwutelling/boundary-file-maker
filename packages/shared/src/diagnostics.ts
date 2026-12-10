/**
 * 问题诊断
 *
 * 三类问题：
 * - **环内真交叉**（自交环）：叉积在桥边上互相抵消，面积算得出来，几何无效
 * - **段与段的关系**：落在别的段内部 = 洞；绕向与包含关系矛盾 = 数据有问题；
 *   边互相穿过 = 两段重叠
 * - **表格级问题**：缺带号、列序写反、坐标越界、这一行不是有效坐标行
 *
 * 每条问题都带「涉及哪些序号」「是什么问题」「怎么改」：
 * 网页端据此在图上打点、在侧栏列清单，命令行端写进报告。
 */

import { type CoordinateRow } from "./csv-rows.ts";
import {
  find_segment_crossings,
  same_coordinate,
  segment_intersection,
  signed_area,
  type Coordinate,
} from "./topology.ts";
import { point_in_ring } from "./interior-point.ts";

export type IssueKind =
  | "self_intersection"
  | "ring_in_ring"
  | "orientation_conflict"
  | "ring_overlap"
  | "degenerate_ring"
  | "zone_missing"
  | "column_order"
  | "out_of_range"
  | "row_invalid";

export interface Issue {
  kind: IssueKind;
  /** 涉及的序号（表格第 1 列的编号） */
  seqs: number[];
  /** 涉及的行号（文件里的行） */
  lines: number[];
  /** 问题点（经纬度），给地图打点 */
  points?: [number, number][];
  /** 一句话说明 */
  message: string;
  /** 怎么改 */
  suggestion: string;
  /** 挡住生成，还是只提示 */
  blocking: boolean;
}

/** 坐标转经纬度（给地图打点用）；转不了就不给点 */
export type LonLatFn = (x: number, y: number) => [number, number] | null;

/** 一段环的点（原始坐标） */
export function ring_points(ring: CoordinateRow[]): Coordinate[] {
  return ring.map((row) => [row.x, row.y]);
}

/** 环是否闭合（末点与首点重合，「重复首点」的写法） */
export function ring_is_closed(ring: CoordinateRow[]): boolean {
  if (ring.length < 2) return false;
  const first = ring[0];
  const last = ring[ring.length - 1];
  return same_coordinate([first.x, first.y], [last.x, last.y]);
}

/**
 * 环的绕向
 *
 * 负 = 顺时针（ESRI 约定的外环），正 = 逆时针（ESRI 约定的内环/洞）。
 */
export function ring_orientation(ring: CoordinateRow[]): number {
  return signed_area(ring_points(ring));
}

/** 序号区间的文字：「序号 12–13」或「序号 12」 */
export function seq_range_text(seqs: number[]): string {
  if (seqs.length === 0) return "";
  const sorted = [...seqs].sort((a, b) => a - b);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  return first === last ? `序号 ${first}` : `序号 ${first}–${last}`;
}

/** 行号区间的文字 */
export function line_range_text(lines: number[]): string {
  if (lines.length === 0) return "";
  const sorted = [...lines].sort((a, b) => a - b);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  return first === last ? `第 ${first} 行` : `第 ${first}–${last} 行`;
}

/**
 * 一段环里的真交叉
 *
 * 报出涉及的两条线段的四个端点序号，以及交点坐标（图上打点用）。
 */
export function detect_self_intersection(
  ring: CoordinateRow[],
  to_lonlat?: LonLatFn,
): Issue | null {
  // 末点重复首点时，末段是零长线段，判定前先摘掉（与拓扑判定口径一致）
  const trimmed = ring_is_closed(ring) ? ring.slice(0, -1) : ring;
  const crossings = find_segment_crossings(trimmed);
  if (crossings.length === 0) return null;

  const size = trimmed.length;
  const seqs: number[] = [];
  const lines: number[] = [];
  const points: [number, number][] = [];

  for (const crossing of crossings) {
    const involved = [
      trimmed[crossing.a],
      trimmed[(crossing.a + 1) % size],
      trimmed[crossing.b],
      trimmed[(crossing.b + 1) % size],
    ];
    for (const row of involved) {
      seqs.push(row.seq);
      lines.push(row.line);
    }
    const hit = segment_intersection(
      [trimmed[crossing.a].x, trimmed[crossing.a].y],
      [trimmed[(crossing.a + 1) % size].x, trimmed[(crossing.a + 1) % size].y],
      [trimmed[crossing.b].x, trimmed[crossing.b].y],
      [trimmed[(crossing.b + 1) % size].x, trimmed[(crossing.b + 1) % size].y],
    );
    if (hit && to_lonlat) {
      const point = to_lonlat(hit[0], hit[1]);
      if (point) points.push(point);
    }
  }

  return {
    kind: "self_intersection",
    seqs: [...new Set(seqs)],
    lines: [...new Set(lines)],
    points,
    message:
      `这一段区域里有 ${crossings.length} 处线段互相穿过` +
      `（${seq_range_text(seqs)}）`,
    suggestion:
      "这几块互不相连的区域被连成了一个环：" +
      "同一个地块里互不相连的区域要用空行分开，" +
      "或者每块区域用「重复首点」的方式单独闭合。" +
      "自交环的面积属性不可信，不能直接上传。",
    blocking: true,
  };
}

/** 两段环之间的关系 */
export type RingRelation = "disjoint" | "nested" | "crossing";

/**
 * 两段环的关系
 *
 * - `crossing`：边互相穿过 —— 两段区域重叠，不可能同时是一个地块的边界
 * - `nested`：一段完整落在另一段内部 —— 里面那段是洞
 * - `disjoint`：互不相干
 */
export function detect_ring_relation(
  a: CoordinateRow[],
  b: CoordinateRow[],
): RingRelation {
  const pa = ring_points(a);
  const pb = ring_points(b);

  // 边互相穿过（共享端点不算）
  for (let i = 0; i < pa.length; i += 1) {
    for (let j = 0; j < pb.length; j += 1) {
      const a1 = pa[i];
      const a2 = pa[(i + 1) % pa.length];
      const b1 = pb[j];
      const b2 = pb[(j + 1) % pb.length];
      if (
        same_coordinate(a1, b1) ||
        same_coordinate(a1, b2) ||
        same_coordinate(a2, b1) ||
        same_coordinate(a2, b2)
      ) {
        continue;
      }
      const d1 = (a2[0] - a1[0]) * (b1[1] - a1[1]) - (a2[1] - a1[1]) * (b1[0] - a1[0]);
      const d2 = (a2[0] - a1[0]) * (b2[1] - a1[1]) - (a2[1] - a1[1]) * (b2[0] - a1[0]);
      const d3 = (b2[0] - b1[0]) * (a1[1] - b1[1]) - (b2[1] - b1[1]) * (a1[0] - b1[0]);
      const d4 = (b2[0] - b1[0]) * (a2[1] - b1[1]) - (b2[1] - b1[1]) * (a2[0] - b1[0]);
      if ((d1 > 0) !== (d2 > 0) && (d3 > 0) !== (d4 > 0)) {
        return "crossing";
      }
    }
  }

  const bInA = pb.every((point) => point_in_ring(point, pa));
  const aInB = pa.every((point) => point_in_ring(point, pb));
  if (bInA || aInB) return "nested";
  return "disjoint";
}

/**
 * 段级问题的落点
 *
 * 一段环可能有几百个点，逐点标会糊掉地图；
 * 标这一段的第一个点（序号就是它的第一个序号），
 * 完整范围在侧栏里写清楚。
 */
function ring_marker_points(
  ring: CoordinateRow[],
  to_lonlat?: LonLatFn,
): [number, number][] | undefined {
  const first = ring[0];
  if (!first || !to_lonlat) return undefined;
  const point = to_lonlat(first.x, first.y);
  return point ? [point] : undefined;
}

/** 一组环按「外环 + 洞」分组 */
export interface RingGroup {
  /** 外环 */
  outer: CoordinateRow[];
  /** 落在外环内部的洞 */
  holes: CoordinateRow[][];
  /** 外环在原数组里的下标（写盘时用来取对应的投影坐标） */
  outerIndex: number;
  /** 各洞在原数组里的下标 */
  holeIndices: number[];
}

/**
 * 把所有环分组：外环 + 它的洞
 *
 * 内外关系由**包含关系**判定（边不交叉 + 顶点全在内），
 * 绕向只用来做交叉校验 —— 数据自相矛盾时报错让人改，不自动纠正。
 */
export function group_rings(
  rings: CoordinateRow[][],
  to_lonlat?: LonLatFn,
): { groups: RingGroup[]; issues: Issue[] } {
  const issues: Issue[] = [];
  const groups: RingGroup[] = [];
  const used = new Set<number>();

  for (let i = 0; i < rings.length; i += 1) {
    if (used.has(i)) continue;
    const outer = rings[i];
    const outerOrientation = ring_orientation(outer);
    const group: RingGroup = { outer, holes: [], outerIndex: i, holeIndices: [] };

    for (let j = 0; j < rings.length; j += 1) {
      if (j === i || used.has(j)) continue;
      const inner = rings[j];
      const relation = detect_ring_relation(outer, inner);
      if (relation === "crossing") {
        used.add(j);
        issues.push({
          kind: "ring_overlap",
          seqs: [...outer.map((row) => row.seq), ...inner.map((row) => row.seq)],
          lines: [...outer.map((row) => row.line), ...inner.map((row) => row.line)],
          points: ring_marker_points(inner, to_lonlat),
          message:
            `这两段区域的边界互相穿过` +
            `（${seq_range_text(outer.map((row) => row.seq))} 与 ` +
            `${seq_range_text(inner.map((row) => row.seq))}）`,
          suggestion:
            "两段区域互相穿过，只能算一块：把交叉处的点删掉，" +
            "或者把两段合并成一段连续的边界。",
          blocking: true,
        });
        continue;
      }
      if (relation !== "nested") continue;

      // 谁在里面？
      const innerInOuter = detect_ring_relation(inner, outer) === "nested" &&
        ring_points(inner).every((point) => point_in_ring(point, ring_points(outer)));
      if (!innerInOuter) continue;

      const innerOrientation = ring_orientation(inner);
      const outerIsClockwise = outerOrientation < 0;
      const innerIsCounterClockwise = innerOrientation > 0;

      if (outerIsClockwise && innerIsCounterClockwise) {
        // 一致：里面那段是洞
        group.holes.push(inner);
        group.holeIndices.push(j);
        used.add(j);
        issues.push({
          kind: "ring_in_ring",
          seqs: inner.map((row) => row.seq),
          lines: inner.map((row) => row.line),
          points: ring_marker_points(inner, to_lonlat),
          message:
            `${seq_range_text(inner.map((row) => row.seq))} 落在 ` +
            `${seq_range_text(outer.map((row) => row.seq))} 内部 —— ` +
            `按洞写出（逆时针），面积已扣除`,
          suggestion:
            "这一段是外环内部的洞：外环顺时针、内环逆时针，" +
            "面积按洞扣除，不用改数据。",
          blocking: false,
        });
        continue;
      }

      // 矛盾：包含关系说它是洞，绕向却说是外环 —— 让人改数据
      used.add(j);
      issues.push({
        kind: "orientation_conflict",
        seqs: inner.map((row) => row.seq),
        lines: inner.map((row) => row.line),
        points: ring_marker_points(inner, to_lonlat),
        message:
          `${seq_range_text(inner.map((row) => row.seq))} 落在 ` +
          `${seq_range_text(outer.map((row) => row.seq))} 内部，` +
          `但绕向是${innerOrientation < 0 ? "顺时针" : "逆时针"}` +
          `（外环的方向）`,
        suggestion:
          "这一段是洞，绕向应该反过来：把这一段的点序倒过来，" +
          "或者确认它其实不是洞、应该跟外环连成一片。",
        blocking: true,
      });
    }

    groups.push(group);
    used.add(i);
  }

  return { groups, issues };
}

/** 全部环的问题清单：自交 + 段间关系 */
export function detect_ring_issues(
  rings: CoordinateRow[][],
  to_lonlat?: LonLatFn,
): Issue[] {
  const issues: Issue[] = [];

  for (const ring of rings) {
    const selfIntersection = detect_self_intersection(ring, to_lonlat);
    if (selfIntersection) issues.push(selfIntersection);
  }

  issues.push(...group_rings(rings, to_lonlat).issues);
  return issues;
}

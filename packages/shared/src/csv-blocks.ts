import { is_blank_row, parse_pair } from "./csv-normalize.ts";
import { type CoordinateRow, parse_row } from "./csv-rows.ts";
import {
  implicit_ring_ranges,
  same_coordinate,
  type Coordinate,
} from "./topology.ts";

/** 一块坐标：内容 + 起始行号 */
export interface CsvBlock {
  /** 块的内容（不含分隔用的空行） */
  text: string;
  /** 块的第一行在原文件里的行号（1 起） */
  startLine: number;
}

/**
 * 按空行把 CSV 拆成若干块，并记住每块的起始行号。
 *
 * 行号是给「这一行/这几行有问题」用的 —— 报错与图上标记都要指到具体行。
 */
export function split_csv_blocks_indexed(text: string): CsvBlock[] {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  const blocks: CsvBlock[] = [];
  let current: string[] = [];
  let startLine = 1;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (is_blank_row(line)) {
      if (current.length > 0) {
        blocks.push({ text: current.join("\n"), startLine });
        current = [];
      }
      continue;
    }
    if (current.length === 0) startLine = index + 1;
    current.push(line);
  }
  if (current.length > 0) blocks.push({ text: current.join("\n"), startLine });

  return blocks;
}

/**
 * 按空行把 CSV 拆成若干块。
 *
 * 空行用来分隔同一个地块里**互不相连**的区域 ——
 * 每块独立成一个多边形，最终在 shp 里是同一条记录的多个 part。
 * 表头只跟着第一块，后面的块直接从数据行开始。
 *
 * 「空行」包括真空行和全空单元格的行（Excel 另存 CSV 时写成 `,,`）。
 */
export function split_csv_blocks(text: string): string[] {
  return split_csv_blocks_indexed(text).map((block) => block.text);
}

/**
 * 在扩展名前加上序号：`地块.csv` → `地块_2.csv`
 *
 * 核心库靠扩展名判断解析方式，序号必须留在扩展名之前。
 */
export function with_index(name: string, index: number): string {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return `${name}_${index + 1}`;
  return `${name.slice(0, dot)}_${index + 1}${name.slice(dot)}`;
}

/**
 * CSV 文件名统一成 .csv 扩展名
 *
 * 入口允许 `.txt`（不少测量软件导出的是 txt），但核心库只认
 * `csv` / `kml` / `kmz`，所以交给核心库之前要改掉扩展名。
 * 多块时再插序号：`地块1.txt` → `地块1_2.csv`
 */
export function csv_file_name(name: string, index: number, total: number): string {
  let base = name;
  if (!name.toLowerCase().endsWith(".csv")) {
    const dot = name.lastIndexOf(".");
    base = dot > 0 ? `${name.slice(0, dot)}.csv` : `${name}.csv`;
  }
  return total > 1 ? with_index(base, index) : base;
}

/** 隐式闭环拆分的结果 */
export interface ImplicitRingSplit {
  /** 拆出来的块（文本） */
  blocks: string[];
  /** 切了几刀（0 表示原样返回） */
  splits: number;
  /** 每段环的坐标行（行号是原文件里的行号，序号取表格第 1 列） */
  rows: CoordinateRow[][];
}

/**
 * 把一块里的「重复首点」隐式闭环拆成多块。
 *
 * 空行是显式的分隔符，但测量软件更常用「每块区域用重复首点闭合」——
 * 后者不会被空行分开，几块区域会被连成一个自交环，面积属性也跟着错。
 *
 * 这里按数据本来的语义把它拆开：**顶点坐标精确落在同一处**（1 微米内）
 * 意味着这块区域在此闭合。坐标只读不改，拆出来的块仍原样的坐标。
 *
 * 传入的文本应已归一化（补齐序号、纠正列序、补好带号），
 * 这样同一处坐标在文本里的写法一致，比较才准。
 */
export function split_implicit_rings(
  block: string,
  startLine = 1,
): ImplicitRingSplit {
  const lines = block.split(/\r?\n/);
  const rows: CoordinateRow[] = [];
  const rowLines: number[] = [];

  lines.forEach((line, index) => {
    const row = parse_row(line, startLine + index);
    if (row) {
      rows.push(row);
      rowLines.push(index);
    }
  });

  if (rows.length < 4) {
    return { blocks: [block], splits: 0, rows: [rows] };
  }

  const ranges = implicit_ring_ranges(
    rows.map((row) => [row.x, row.y] as Coordinate),
    same_coordinate,
  );
  if (ranges.length <= 1) {
    return { blocks: [block], splits: 0, rows: [rows] };
  }

  const blocks = ranges.map((range, index) => {
    const first = rowLines[range.start];
    const last = rowLines[range.end];
    // 表头（首行不是坐标）跟着第一块走
    const head = index === 0 ? lines.slice(0, first) : [];
    return [...head, ...lines.slice(first, last + 1)].join("\n");
  });

  // 每段环的坐标行：行号是原文件里的行号，序号取表格第 1 列
  const ringRows = ranges.map((range) =>
    rows.slice(range.start, range.end + 1)
  );

  return { blocks, splits: ranges.length - 1, rows: ringRows };
}

/**
 * 带序号与行号的坐标行
 *
 * 序号取表格第 1 列 —— 测量软件导出的编号，图上标的「序号」就是它，
 * 用户在自己的表里能直接对上。第 1 列不是数字时退回行号，
 * 保证任何表都有东西可标。
 */

import { split_cells } from "./csv-normalize.ts";

export interface CoordinateRow {
  /** 表格第 1 列的编号；不是数字时退回行号 */
  seq: number;
  /** 文件里的行号（1 起） */
  line: number;
  x: number;
  y: number;
}

/**
 * 解析一行坐标（3 列：序号、X、Y）
 *
 * 不是有效坐标行时返回 null —— 调用方据此报错或跳过。
 * 空单元格不算数字（`Number("")` 是 0，要单独挡掉）。
 */
export function parse_row(
  line: string,
  lineNumber: number,
): CoordinateRow | null {
  const cells = split_cells(line);
  if (cells.length < 3 || cells[1] === "" || cells[2] === "") {
    return null;
  }
  const x = Number(cells[1]);
  const y = Number(cells[2]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return null;
  }
  const seq = Number(cells[0]);
  return {
    seq: Number.isFinite(seq) ? seq : lineNumber,
    line: lineNumber,
    x,
    y,
  };
}

/**
 * 解析一段环的文本，产出这一段的坐标行
 *
 * 表头行不是坐标行，会被跳过；行号按段内位置算（1 起）。
 */
export function parse_ring_rows(text: string): CoordinateRow[] {
  const rows: CoordinateRow[] = [];
  text.split(/\r?\n/).forEach((line, index) => {
    const row = parse_row(line, index + 1);
    if (row) rows.push(row);
  });
  return rows;
}

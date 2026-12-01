/**
 * 按空行把 CSV 拆成若干块。
 *
 * 空行用来分隔同一个地块里**互不相连**的区域 ——
 * 每块独立成一个多边形，最终在 shp 里是同一条记录的多个 part。
 * 表头只跟着第一块，后面的块直接从数据行开始。
 */
export function split_csv_blocks(text: string): string[] {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  const blocks: string[] = [];
  let current: string[] = [];

  for (const line of lines) {
    if (line.trim() === "") {
      if (current.length > 0) {
        blocks.push(current.join("\n"));
        current = [];
      }
      continue;
    }
    current.push(line);
  }
  if (current.length > 0) blocks.push(current.join("\n"));

  return blocks;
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

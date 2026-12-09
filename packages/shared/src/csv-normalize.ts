/**
 * CSV 归一化：两端共用。
 *
 * 1. 两列数据补一列序号（Excel / 全站仪常导出只有 X、Y 两列）
 * 2. 缺带号的投影坐标按给定带号补全（X 只有 6 位时）
 *
 * **空行必须原样保留** —— 空行是「同一个地块里互不相连的区域」之间的
 * 分隔符，任何一步把它过滤掉，多区域就会被连成一个自交环。
 */

/** 判断单元格是否为有效数字 */
export function is_number(cell: string | undefined): boolean {
  const value = cell?.trim() ?? "";
  return value !== "" && Number.isFinite(Number(value));
}

/**
 * 切分一行单元格
 *
 * 支持逗号、制表符（Word 表格复制）、分号、竖线；
 * 显式分隔符切不出 2 列以上时退化为空白分隔。
 */
export function split_cells(line: string): string[] {
  const parts = line.split(/[\t,;|]/).map((cell) => cell.trim());
  if (parts.length >= 2) {
    return parts;
  }
  return line.trim().split(/\s+/);
}

/**
 * 取一行的坐标对（第 2、3 列）
 *
 * 只有 2 列时返回 null —— 调用方应先用 `normalize_csv_columns` 补序号。
 */
export function parse_pair(line: string): [number, number] | null {
  const cells = split_cells(line);
  if (cells.length < 3 || cells[1] === "" || cells[2] === "") {
    return null;
  }
  const a = Number(cells[1]);
  const b = Number(cells[2]);
  if (!Number.isFinite(a) || !Number.isFinite(b)) {
    return null;
  }
  return [a, b];
}

/**
 * 一行是不是「空行」
 *
 * Excel 另存的 CSV 里，空行会被写成三个空单元格（`,,`）而不是真空行；
 * 从 Excel 复制到文本编辑器也可能留下全空的一行。
 * 两种都当成分隔符 —— 否则 `,,` 会被当成数据行，
 * 报「第 N 行不是有效的坐标行（需要 3 列）」。
 */
export function is_blank_row(line: string): boolean {
  if (line.trim() === "") {
    return true;
  }
  const cells = split_cells(line);
  return cells.length > 0 && cells.every((cell) => cell.trim() === "");
}

/**
 * 两列数据补一列序号
 *
 * 从 Excel / 全站仪导出的坐标常只有 X、Y 两列，而解析按「第 2、3 列」取坐标，
 * 所以这里统一补一列序号；其余情况原样返回，交给正常解析报错。
 *
 * 首行不是数字时视为标题行，保留原列名并补一个「编号」列。
 */
export function normalize_csv_columns(text: string): string {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);

  // 空行是「互不相连的区域」之间的分隔符，必须原样保留
  const dataRows = lines.filter((line) => !is_blank_row(line));
  if (dataRows.length === 0) {
    return text;
  }

  const rows = dataRows.map(split_cells);
  if (!rows.every((cells) => cells.length === 2)) {
    return text;
  }

  const has_header = !(is_number(rows[0][0]) && is_number(rows[0][1]));
  let seq = 0;

  const out: string[] = [];
  let rowIndex = 0;
  for (const line of lines) {
    if (is_blank_row(line)) {
      out.push(line);
      continue;
    }
    const cells = rows[rowIndex++];
    if (has_header && rowIndex === 1) {
      out.push(`编号,${cells[0]},${cells[1]}`);
      continue;
    }
    seq += 1;
    out.push(`${seq},${cells[0]},${cells[1]}`);
  }
  return out.join("\n");
}

/**
 * 缺带号的投影坐标默认使用的 3 度带带号
 *
 * 按实际在用的数据定成 38（揭阳一带，中央经线 114°E）。
 * 带号每差一档就是 3° 经度，填错会让地块整体平移几百公里，
 * 所以命令行端在补全时会警告，界面上则可以直接看着地图核对。
 */
export const DEFAULT_ZONE = 38;

/** 纬度范围（中国） */
const LAT_RANGE: [number, number] = [18, 54];
/** 经度范围（中国） */
const LON_RANGE: [number, number] = [73.62, 135];

const in_range = (value: number, [min, max]: [number, number]) =>
  value >= min && value <= max;

/**
 * 经纬度列序纠正
 *
 * 约定 X 是东（经度）、Y 是北（纬度）。有些导出会把两列写反，
 * 靠数值范围判断：纬度 18~54、经度 73.62~135，两个区间不重叠。
 *
 * 只在「Y 是经度、X 是纬度」时才交换 —— 本来就对的不动，
 * 投影坐标也碰不到（数值远大于 200）。
 *
 * 纠正放在共享层，网页端与命令行端的行为才会一致：
 * 否则地图预览显示正常、生成时却报「经度不在中国范围内」。
 *
 * 空行是「互不相连的区域」之间的分隔符，必须原样保留。
 */
function apply_lonlat_order(text: string): string {
  const lines = text.split("\n");
  const firstData = lines.findIndex((line) => !is_blank_row(line));
  if (firstData < 0) {
    return text;
  }

  const firstCells = split_cells(lines[firstData]);
  const has_header = !is_number(firstCells[1]) || !is_number(firstCells[2]);
  let changed = false;

  const out: string[] = [];
  let dataIndex = 0;
  for (const line of lines) {
    if (is_blank_row(line)) {
      out.push(line);
      continue;
    }
    const cells = split_cells(line);
    const isHeader = has_header && dataIndex === 0;
    dataIndex += 1;
    if (isHeader || cells.length < 3) {
      out.push(cells.join(","));
      continue;
    }

    const x = Number(cells[1]);
    const y = Number(cells[2]);
    if (
      Number.isFinite(x) && Number.isFinite(y) &&
      in_range(x, LAT_RANGE) && in_range(y, LON_RANGE)
    ) {
      // 列序写反了：把经度挪到 X、纬度挪到 Y
      out.push([cells[0], cells[2], cells[1], ...cells.slice(3)].join(","));
      changed = true;
      continue;
    }
    out.push(cells.join(","));
  }

  return changed ? out.join("\n") : text;
}

/** 整数部分的位数（忽略正负号） */
function integer_digits(cell: string): number {
  const value = cell.trim().replace(/^[+-]/, "");
  const [integer] = value.split(".");
  return integer?.length ?? 0;
}

/**
 * 给缺带号的投影坐标补带号
 *
 * 约定：北坐标（Y）为 7 位整数，东坐标（X）补带号后为 8 位。
 * 只有 6 位的东坐标才补带号，已经含带号、或不像投影坐标的行原样返回；
 * 一旦发生修改，整份文本统一重写成逗号分隔，避免分隔符混杂。
 *
 * 空行是「互不相连的区域」之间的分隔符，必须原样保留。
 */
function apply_zone(
  text: string,
  zone: number,
): { text: string; applied: boolean } {
  const lines = text.split("\n");
  const firstData = lines.findIndex((line) => !is_blank_row(line));
  if (firstData < 0) {
    return { text, applied: false };
  }

  const firstCells = split_cells(lines[firstData]);
  const has_header = !is_number(firstCells[1]) || !is_number(firstCells[2]);
  let applied = false;

  const out: string[] = [];
  let dataIndex = 0;
  for (const line of lines) {
    if (is_blank_row(line)) {
      out.push(line);
      continue;
    }
    const cells = split_cells(line);
    const isHeader = has_header && dataIndex === 0;
    dataIndex += 1;
    if (isHeader || cells.length < 3) {
      out.push(cells.join(","));
      continue;
    }

    let x = cells[1].trim();
    let y = cells[2].trim();
    // 首列是 7 位 → 是北坐标，与东坐标交换
    if (integer_digits(cells[1]) === 7) {
      x = cells[2].trim();
      y = cells[1].trim();
    }
    if (integer_digits(x) === 6) {
      x = `${zone}${x}`;
      applied = true;
    }
    out.push([cells[0], x, y, ...cells.slice(3)].join(","));
  }

  return applied
    ? { text: out.join("\n"), applied: true }
    : { text, applied: false };
}

/**
 * CSV 归一化
 *
 * 1. 两列补序号（`normalize_csv_columns`）
 * 2. 经纬度列序纠正（`apply_lonlat_order`）
 * 3. 缺带号的投影坐标按给定带号补全
 */
export function normalize_csv(
  text: string,
  zone: number = DEFAULT_ZONE,
): { text: string; zone_applied: boolean } {
  const with_columns = normalize_csv_columns(text);
  const with_order = apply_lonlat_order(with_columns);
  const zoned = apply_zone(with_order, zone);
  return { text: zoned.text, zone_applied: zoned.applied };
}

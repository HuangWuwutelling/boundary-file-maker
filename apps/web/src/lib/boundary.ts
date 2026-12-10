import {
  create_dbf,
  csv_to_shp,
  type Fields,
  files_to_shp,
  get_kml_from_kmz,
  kml_to_shp,
  polygon_to_shp,
} from "@jsr/liuxspro__create-boundary";
import { DEFAULT_ZONE, normalize_csv } from "./cells.ts";
import {
  build_multi_polygon,
  csv_file_name,
  find_ring_crossings,
  group_rings,
  parse_ring_rows,
  read_shp_rings,
  self_intersection_message,
  split_csv_blocks,
  split_implicit_rings,
  type Issue,
} from "@tools/shared";

export {
  csv_to_shp,
  files_to_shp,
  get_kml_from_kmz,
  kml_to_shp,
};
export type { Fields };

export type ShpResult = Awaited<ReturnType<typeof csv_to_shp>>;

/** 一个输入源：CSV / KML 的原始内容 */
export interface SourceInput {
  name: string;
  content: string;
  format: "csv" | "kml";
}

/**
 * 把输入源展开成核心库能吃的文件列表。
 *
 * CSV 里**空行分隔**的互不相连区域会拆成多个文件；
 * 块内用「重复首点」闭合的区域也会按闭合位置拆开。
 * 核心库把它们合并成同一个 MultiPolygon，最终 shp 里仍然只有
 * **一条记录**（多个 part），DBF 也只有一行 —— 符合地块系统按地块一行的要求。
 */
export function expand_sources(
  sources: SourceInput[],
  zone: number = DEFAULT_ZONE,
): { name: string; content: string }[] {
  const files: { name: string; content: string }[] = [];

  for (const source of sources) {
    if (source.format !== "csv") {
      files.push({ name: source.name, content: source.content });
      continue;
    }

    const blocks = split_csv_blocks(source.content);
    const expanded: string[] = [];
    for (const block of blocks) {
      const normalized = normalize_csv(block, zone).text;
      expanded.push(...split_implicit_rings(normalized).blocks);
    }

    expanded.forEach((block, index) => {
      files.push({
        name: csv_file_name(source.name, index, expanded.length),
        content: block,
      });
    });
  }

  return files;
}

/**
 * 打包边界 ZIP。
 *
 * Shapefile 五件套放在**同名文件夹**里（污染地块系统要求：
 * 「将 shp 矢量文件存放在文件夹中，文件夹命名=所处阶段+地块编码，
 * 然后将该文件夹压缩为 rar、zip 等格式」）。
 */
export async function build_boundary_zip(
  base_name: string,
  fields: Fields,
  shp: ShpResult["shp"],
): Promise<Uint8Array> {
  shp.dbf = create_dbf(fields);
  return shp.to_zip(base_name, base_name);
}

/**
 * 拓扑检查：自交环直接拦住。
 *
 * 自交环的面积属性不可信 —— 叉积在桥边上互相抵消，算出来的数看着正常，
 * 上传后系统拒收。与其放行一个错的文件，不如报错让用户改坐标表。
 */
export function assert_no_self_intersection(shp: ShpResult["shp"]): void {
  const crossings = find_ring_crossings(read_shp_rings(shp.shp));
  if (crossings.length > 0) {
    throw new Error(self_intersection_message(crossings));
  }
}

/**
 * 生成边界几何：外环 + 洞
 *
 * 上游库把每段环都当成独立的面写出，洞的绕向会丢（见 shared/multi-polygon.ts）。
 * 所以这里自己走一遍：
 * 1. 先让上游库把每段环转成投影坐标（它那套转换不动）；
 * 2. 按**包含关系**分组：落在外环内部的环是洞；
 * 3. 用「外环 + 洞」重新组装再写盘，面积按洞扣除。
 *
 * 绕向与包含关系矛盾时**报错让人改数据**，不自动纠正 ——
 * 自动改意味着工具悄悄改了用户坐标表的语义。
 *
 * KML / KMZ 输入不走这条：上游库那条路本来就认内环。
 */
export async function build_boundary_geometry(
  files: { name: string; content: string }[],
): Promise<{ result: ShpResult; issues: Issue[] }> {
  const only_csv = files.every((file) =>
    file.name.toLowerCase().endsWith(".csv")
  );
  if (!only_csv) {
    return { result: await files_to_shp(files), issues: [] };
  }

  const rows = files.map((file) => parse_ring_rows(file.content));
  const { groups, issues } = group_rings(rows);
  const blocking = issues.filter((issue) => issue.blocking);
  if (blocking.length > 0) {
    throw new Error(
      blocking.map((issue) => `${issue.message}。${issue.suggestion}`).join("\n"),
    );
  }

  const first = await files_to_shp(files);
  const projected = read_shp_rings(first.shp.shp);
  // 最终产物上的自交检查：检的是真要写出去的那个文件
  const crossings = find_ring_crossings(projected);
  if (crossings.length > 0) {
    throw new Error(self_intersection_message(crossings));
  }
  const result = await polygon_to_shp(build_multi_polygon(groups, projected));
  return { result, issues };
}


/** 把库抛出的英文/内部错误补充成可操作的提示 */
export function friendlyError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);

  if (/处自交/.test(message)) {
    return message;
  }
  if (/缺失带号|位数不足8位|没有带号/.test(message)) {
    return `${message}。投影坐标的 X 需为 8 位（前两位为带号 25~45），也可以直接使用经纬度坐标。`;
  }
  if (/带号不在范围内/.test(message)) {
    return `${message}。3 度带带号应在 25~45 之间。`;
  }
  if (/经度不在中国范围内/.test(message)) {
    return `${message}。请检查经纬度列的数值与顺序。`;
  }
  if (/点数据/.test(message)) {
    return `${message}。KML 中只有点要素，无法生成面状边界，请导出 Polygon 或 LineString。`;
  }
  if (/未检测到多边形数据/.test(message)) {
    return `${message}。请确认 KML 中包含 Polygon、LineString 等面/线要素。`;
  }
  if (/未找到 \.kml 文件/.test(message)) {
    return `${message}。KMZ 压缩包内需要有 .kml 文件（通常是 doc.kml）。`;
  }
  if (/不是有效的 ZIP 文件/.test(message)) {
    return `${message}。请确认文件确实是导出后的 KMZ，而不是改名得到的。`;
  }
  return message;
}

export type SaveStatus = "saved" | "downloaded" | "cancelled";

export interface SaveResult {
  status: SaveStatus;
  /** 实际文件名（另存为时可能被用户改过） */
  name: string;
  size: number;
}

/** 一个待保存的文件 */
export interface SaveFile {
  name: string;
  data: Uint8Array | Blob;
  /** 「另存为」对话框里的类型说明 */
  description: string;
  /** 「另存为」对话框里的 MIME → 扩展名 */
  accept: Record<string, string[]>;
}

interface SaveFileHandle {
  readonly name: string;
  createWritable(): Promise<{
    write(data: Uint8Array | Blob): Promise<void>;
    close(): Promise<void>;
  }>;
}

interface DirectoryHandle {
  readonly name: string;
  getFileHandle(
    name: string,
    options: { create: boolean },
  ): Promise<SaveFileHandle>;
}

type SaveFilePicker = (options: {
  suggestedName?: string;
  types?: Array<{ description: string; accept: Record<string, string[]> }>;
}) => Promise<SaveFileHandle>;

type DirectoryPicker = (options?: { mode?: "read" | "readwrite" }) => Promise<
  DirectoryHandle
>;

/** File System Access API 尚未进入 lib.dom，做最小本地声明 */
function get_save_file_picker(): SaveFilePicker | null {
  const picker = (globalThis as { showSaveFilePicker?: SaveFilePicker })
    .showSaveFilePicker;
  return typeof picker === "function" ? picker : null;
}

function get_directory_picker(): DirectoryPicker | null {
  const picker = (globalThis as { showDirectoryPicker?: DirectoryPicker })
    .showDirectoryPicker;
  return typeof picker === "function" ? picker : null;
}

function is_abort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function download_blob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function to_blob(data: Uint8Array | Blob, type: string): Blob {
  if (data instanceof Blob) return data;
  return new Blob([data as unknown as BlobPart], { type });
}

/** 从 accept 映射里取出 MIME 类型（键），没有就按二进制 */
function mime_of(file: SaveFile): string {
  return Object.keys(file.accept)[0] ?? "application/octet-stream";
}

/**
 * 保存一组文件。
 *
 * 三级降级，保证文件一定能落到磁盘上：
 * 1. 选一个文件夹（File System Access API）—— 一次交互写完全部文件，
 *    文件名保持原样，最省事；
 * 2. 逐个「另存为」—— 名字可能被用户改；
 * 3. 普通下载 —— 落到浏览器的下载目录。
 *
 * 只走普通下载时，连续触发多个下载会被浏览器的「多文件下载」提示拦下，
 * 所以有 File System Access API 时优先用前两种。
 */
export async function save_files(files: SaveFile[]): Promise<SaveResult[]> {
  if (files.length === 0) return [];

  const directory_picker = get_directory_picker();
  if (directory_picker) {
    try {
      const directory = await directory_picker({ mode: "readwrite" });
      for (const file of files) {
        const handle = await directory.getFileHandle(file.name, {
          create: true,
        });
        const writable = await handle.createWritable();
        await writable.write(file.data);
        await writable.close();
      }
      return files.map((file) => ({
        status: "saved" as const,
        name: file.name,
        size: file.data instanceof Blob ? file.data.size : file.data.byteLength,
      }));
    } catch (error) {
      if (is_abort(error)) {
        return files.map((file) => ({
          status: "cancelled" as const,
          name: file.name,
          size: file.data instanceof Blob
            ? file.data.size
            : file.data.byteLength,
        }));
      }
      // 权限、跨域 iframe 等情况：往下退
    }
  }

  const picker = get_save_file_picker();
  if (picker) {
    const results: SaveResult[] = [];
    for (const file of files) {
      try {
        const handle = await picker({
          suggestedName: file.name,
          types: [{ description: file.description, accept: file.accept }],
        });
        const writable = await handle.createWritable();
        await writable.write(file.data);
        await writable.close();
        results.push({
          status: "saved",
          name: handle.name,
          size: file.data instanceof Blob
            ? file.data.size
            : file.data.byteLength,
        });
      } catch (error) {
        if (is_abort(error)) {
          results.push({
            status: "cancelled",
            name: file.name,
            size: file.data instanceof Blob
              ? file.data.size
              : file.data.byteLength,
          });
          continue;
        }
        // 落到普通下载
        download_blob(to_blob(file.data, mime_of(file)), file.name);
        results.push({
          status: "downloaded",
          name: file.name,
          size: file.data instanceof Blob
            ? file.data.size
            : file.data.byteLength,
        });
      }
    }
    return results;
  }

  return files.map((file) => {
    download_blob(
      to_blob(file.data, mime_of(file)),
      file.name,
    );
    return {
      status: "downloaded" as const,
      name: file.name,
      size: file.data instanceof Blob ? file.data.size : file.data.byteLength,
    };
  });
}

/**
 * 保存生成的 ZIP
 *
 * 优先弹出「另存为」对话框（File System Access API），
 * 浏览器不支持或调用失败时退回普通的 a 标签下载。
 */
export async function save_zip(
  data: Uint8Array,
  filename: string,
): Promise<SaveResult> {
  const [result] = await save_files([{
    name: filename,
    data,
    description: "Shapefile ZIP",
    accept: { "application/zip": [".zip"] },
  }]);
  return result;
}

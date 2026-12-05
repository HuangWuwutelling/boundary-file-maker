import { STAGES } from "@tools/shared";

export { STAGES };
export type Stage = (typeof STAGES)[number];

/** 地块面积的取值方式：按几何自动算，还是手工填 */
export type AreaMode = "auto" | "manual";

/** 与 DBF 字段宽度一致（单位：UTF-8 字节） */
export const TEXT_LIMITS = {
  DKMC: 254,
  DKDM: 100,
  XZQDM: 12,
  XZQMC: 100,
  SCDW: 254,
  BZ: 254,
} as const;

export interface FormValues {
  stage: Stage;
  dkmc: string;
  dkdm: string;
  xzqmc: string;
  xzqdm: string;
  /** 地块面积是自动计算还是手工填入 */
  areaMode: AreaMode;
  ydmj: string;
  dh: string;
  scrq: string;
  scdw: string;
  bz: string;
}

/** 填入面积与自动计算面积的差异 */
export interface AreaDiff {
  /** 填入值 − 自动计算值 */
  diff: number;
  /** 差值占自动计算值的百分比 */
  percent: number;
}

/**
 * 比较填入面积与自动计算面积
 *
 * @param auto 按几何算出的面积
 * @param manual 手工填入的面积
 */
export function compare_area(auto: number, manual: number): AreaDiff {
  const diff = manual - auto;
  return {
    diff,
    percent: auto === 0 ? 0 : (diff / auto) * 100,
  };
}

export type FieldKey = keyof FormValues;
export type FormErrors = Partial<Record<FieldKey, string>>;

/**
 * 文件名非法字符
 *
 * 地块代码会拼进 ZIP 内的文件夹名与文件名，
 * 里面带路径分隔符会生成嵌套目录，破坏「同名文件夹内含五件套」的结构。
 * 命令行端有同样的检查（apps/cli/src/main.ts）。
 */
export const INVALID_FILENAME_CHARS = /[\\/:*?"<>|]/;

const encoder = new TextEncoder();
export const byteLength = (value: string) => encoder.encode(value).length;

export function todayISO(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${
    pad(now.getDate())
  }`;
}

export function validateFields(
  values: FormValues,
  coordinateZone?: number | null,
): FormErrors {
  const errors: FormErrors = {};

  const required: Array<[FieldKey, string]> = [
    ["dkmc", "地块名称"],
    ["dkdm", "地块代码"],
    ["xzqmc", "行政区名称"],
    ["xzqdm", "行政区代码"],
  ];
  for (const [key, label] of required) {
    if (!values[key].trim()) {
      errors[key] = `请填写${label}`;
    }
  }

  // 地块代码会写进 ZIP 内的文件夹名与文件名
  if (INVALID_FILENAME_CHARS.test(values.dkdm)) {
    errors.dkdm =
      `地块代码含文件名非法字符 ${INVALID_FILENAME_CHARS.source}` +
      `（会写进 ZIP 内文件名）`;
  }

  const limits: Array<[FieldKey, keyof typeof TEXT_LIMITS, string]> = [
    ["dkmc", "DKMC", "地块名称"],
    ["dkdm", "DKDM", "地块代码"],
    ["xzqmc", "XZQMC", "行政区名称"],
    ["xzqdm", "XZQDM", "行政区代码"],
    ["scdw", "SCDW", "生产单位"],
    ["bz", "BZ", "备注"],
  ];
  for (const [key, field, label] of limits) {
    const bytes = byteLength(values[key]);
    if (bytes > TEXT_LIMITS[field]) {
      errors[key] = `${label}超出 ${field} 字段宽度（${bytes} / ${
        TEXT_LIMITS[field]
      } 字节，中文按 3 字节计）`;
    }
  }

  // 地块面积：填入模式下必填，且必须是正数；自动计算模式下由几何算出，不用填
  if (values.areaMode === "manual") {
    if (values.ydmj.trim() === "") {
      errors.ydmj = "请填写地块面积";
    } else {
      const area = Number(values.ydmj);
      if (!Number.isFinite(area) || area <= 0) {
        errors.ydmj = "地块面积需为正数";
      }
    }
  }

  if (values.dh.trim() !== "") {
    const zone = Number(values.dh);
    if (!Number.isInteger(zone) || zone < 25 || zone > 45) {
      errors.dh = "带号需为 25~45 的整数";
    } else if (coordinateZone != null && zone !== coordinateZone) {
      // 坐标自带带号时，手填的带号必须与之一致，
      // 否则 DBF 里的 DH 会和 .prj、坐标对不上（命令行端同样会拦下）。
      errors.dh =
        `带号 ${zone} 与坐标自带带号 ${coordinateZone} 冲突，` +
        `请改成 ${coordinateZone} 或清空`;
    }
  }

  if (values.scrq.trim() !== "") {
    if (Number.isNaN(new Date(values.scrq).getTime())) {
      errors.scrq = "日期格式应为 YYYY-MM-DD";
    }
  }

  return errors;
}

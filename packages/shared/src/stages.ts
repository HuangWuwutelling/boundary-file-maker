/**
 * 调查阶段。
 *
 * 网页端与命令行端共用一份，避免两边枚举不一致。
 * 不带方案序号（与《边界文件要求说明》V3.0 的 10 阶段规则有意不同）。
 */
export const STAGES = [
  "初步调查",
  "详细调查",
  "风险评估",
  "风险管控",
  "修复",
  "风险管控与修复",
  "风险管控效果评估",
  "修复效果评估",
  "风险管控与修复效果评估",
] as const;

export type Stage = (typeof STAGES)[number];

/** 判断字符串是否是合法的阶段名 */
export function is_stage(value: string): value is Stage {
  return (STAGES as readonly string[]).includes(value);
}

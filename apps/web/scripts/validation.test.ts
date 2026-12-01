import assert from "node:assert/strict";
import { test } from "node:test";
import {
  compare_area,
  STAGES,
  type FormValues,
  validateFields,
} from "../src/lib/validation.ts";

function form(overrides: Partial<FormValues> = {}): FormValues {
  return {
    stage: "初步调查",
    dkmc: "示例地块",
    dkdm: "007",
    xzqmc: "示例区",
    xzqdm: "320000",
    areaMode: "auto",
    ydmj: "",
    dh: "",
    scrq: "",
    scdw: "",
    bz: "",
    ...overrides,
  };
}

test("阶段：三个效果评估阶段各自独立", () => {
  assert.ok(STAGES.includes("风险管控效果评估"));
  assert.ok(STAGES.includes("修复效果评估"));
  assert.ok(STAGES.includes("风险管控与修复效果评估"));
  assert.ok(
    !(STAGES as readonly string[]).includes("效果评估"),
    "原来的「效果评估」应被拆成三个具体阶段",
  );
  assert.equal(STAGES.length, 9);
});

test("compare_area：差值与百分比", () => {
  const result = compare_area(100000, 105000);
  assert.equal(result.diff, 5000);
  assert.equal(result.percent, 5);
});

test("compare_area：填入的比自动计算的小 → 差值为负", () => {
  const result = compare_area(100000, 90000);
  assert.equal(result.diff, -10000);
  assert.equal(result.percent, -10);
});

test("compare_area：自动计算值为 0 时百分比为 0，不出 NaN", () => {
  const result = compare_area(0, 100);
  assert.equal(result.diff, 100);
  assert.equal(result.percent, 0);
});

test("地块面积：自动计算模式不校验", () => {
  assert.equal(validateFields(form({ areaMode: "auto", ydmj: "" })).ydmj, undefined);
});

test("地块面积：填入模式必填", () => {
  const errors = validateFields(form({ areaMode: "manual", ydmj: "" }));
  assert.ok(errors.ydmj, "填入模式下应提示必填");
  assert.match(errors.ydmj ?? "", /地块面积/);
});

test("地块面积：填入模式必须是正数", () => {
  assert.ok(validateFields(form({ areaMode: "manual", ydmj: "0" })).ydmj);
  assert.ok(validateFields(form({ areaMode: "manual", ydmj: "-5" })).ydmj);
  assert.ok(validateFields(form({ areaMode: "manual", ydmj: "abc" })).ydmj);
  assert.equal(
    validateFields(form({ areaMode: "manual", ydmj: "12345.67" })).ydmj,
    undefined,
  );
});

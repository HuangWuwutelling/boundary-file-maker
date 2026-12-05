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

test("地块代码含文件名非法字符 → 报错（会写进 ZIP 内文件名）", () => {
  for (const dkdm of ["340100/2026", "a\\b", "c:d", "e*f", "g?h", 'i"j', "k<l", "m>n", "o|p"]) {
    const errors = validateFields(form({ dkdm }));
    assert.ok(errors.dkdm, `地块代码 ${dkdm} 应报错`);
    assert.match(errors.dkdm ?? "", /非法字符/);
  }
});

test("手填带号与坐标自带带号冲突 → 报错", () => {
  const errors = validateFields(form({ dh: "38" }), 39);
  assert.ok(errors.dh, "应报错");
  assert.match(errors.dh ?? "", /冲突/);
});

test("手填带号与坐标自带带号一致 → 不报错", () => {
  assert.equal(validateFields(form({ dh: "39" }), 39).dh, undefined);
});

test("没填带号 → 不报冲突（留空自动计算）", () => {
  assert.equal(validateFields(form({ dh: "" }), 39).dh, undefined);
});

test("坐标不带号（带号是补出来的）→ 不报冲突", () => {
  // 补带号时用的就是界面上的带号，两者必然一致
  assert.equal(validateFields(form({ dh: "39" }), null).dh, undefined);
});

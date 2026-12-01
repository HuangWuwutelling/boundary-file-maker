import assert from "node:assert/strict";
import { test } from "node:test";
import { is_stage, STAGES } from "./stages.ts";

test("阶段共 9 个", () => {
  assert.equal(STAGES.length, 9);
});

test("三个效果评估阶段各自独立", () => {
  assert.ok(STAGES.includes("风险管控效果评估"));
  assert.ok(STAGES.includes("修复效果评估"));
  assert.ok(STAGES.includes("风险管控与修复效果评估"));
  assert.ok(
    !(STAGES as readonly string[]).includes("效果评估"),
    "「效果评估」应拆成三个具体阶段",
  );
});

test("is_stage 只认列表里的阶段", () => {
  assert.equal(is_stage("初步调查"), true);
  assert.equal(is_stage("风险管控与修复效果评估"), true);
  assert.equal(is_stage("效果评估"), false);
  assert.equal(is_stage("地块调查"), false);
});

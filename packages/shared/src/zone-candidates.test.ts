import assert from "node:assert/strict";
import { test } from "node:test";
import { zone_candidates } from "./zone-candidates.ts";

/** 缺带号的投影坐标（X 只有 6 位），揭阳一带的真实数据 */
const ZONE_LESS = `序号	X	Y
1	737956.6998	2544339.833
2	737919.0184	2544334.946
3	737900.0000	2544400.0000
4	737956.6998	2544400.0000`;

/** 自带带号的投影坐标（X 8 位，前两位是带号） */
const WITH_ZONE = `序号,X,Y
1,38438371.99,2552266.524
2,38438430.35,2552204.107
3,38438500.10,2552210.55`;

test("坐标缺带号 → 列出各候选带号对应的推算经纬度", () => {
  const candidates = zone_candidates(ZONE_LESS);
  assert.equal(candidates.length, 21, "带号 25~45 共 21 个");

  const z38 = candidates.find((item) => item.zone === 38);
  assert.ok(z38, "应包含带号 38");
  // 带号 38（中央经线 114°E）落在这批数据的真实位置附近
  assert.ok(
    Math.abs(z38.lon - 116.32) < 0.3,
    `带号 38 的推算经度 ${z38.lon}，应在 116.32 附近`,
  );
  assert.ok(
    Math.abs(z38.lat - 22.98) < 0.3,
    `带号 38 的推算纬度 ${z38.lat}，应在 22.98 附近`,
  );
});

test("相邻候选带号的经度正好差 3°（纬度不受带号影响）", () => {
  const candidates = zone_candidates(ZONE_LESS);
  for (let i = 1; i < candidates.length; i++) {
    const prev = candidates[i - 1];
    const current = candidates[i];
    assert.equal(current.zone - prev.zone, 1);
    assert.ok(
      Math.abs(current.lon - prev.lon - 3) < 1e-6,
      `带号 ${prev.zone}→${current.zone} 经度差 ${current.lon - prev.lon}`,
    );
    assert.ok(
      Math.abs(current.lat - prev.lat) < 1e-6,
      `带号 ${prev.zone}→${current.zone} 纬度不该变`,
    );
  }
});

test("坐标自带带号 → 没有候选（带号已经确定）", () => {
  assert.deepEqual(zone_candidates(WITH_ZONE), []);
});

test("北坐标在前（X 列 7 位）→ 交换后照样能算出候选带号", () => {
  // 与命令行端示例同款：X 列是 7 位北坐标，Y 列是 6 位东坐标
  const text = `编号,X,Y
1,3797916.479,547228.491
2,3798076.324,547246.449
3,3798062.844,547399.598`;
  const candidates = zone_candidates(text);
  assert.equal(candidates.length, 21, "应列出 21 个候选带号");
  const z39 = candidates.find((item) => item.zone === 39);
  assert.ok(z39, "应包含带号 39");
  // 这份数据的真实位置是 117.513°E（带号 39）
  assert.ok(
    Math.abs(z39.lon - 117.513) < 0.1,
    `带号 39 的推算经度 ${z39.lon}，应在 117.513 附近`,
  );
});

test("空输入 → 没有候选", () => {
  assert.deepEqual(zone_candidates(""), []);
});

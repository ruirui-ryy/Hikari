import test from 'node:test';
import assert from 'node:assert/strict';

import { sample, wrapHours, formatClock, phaseName, DAY_START, DAY_END, MAX_ELEVATION } from '../light/daynight.js';

const near = (actual, expected, eps = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= eps, `${actual} 与 ${expected} 相差超过 ${eps}`);

test('日出日落时太阳在地平线上（仰角 0）', () => {
  near(sample(DAY_START).elevation, 0, 1e-9);
  near(sample(DAY_END).elevation, 0, 1e-9);
});

test('正午仰角最高，午夜最低', () => {
  near(sample(12).elevation, MAX_ELEVATION, 1e-9);
  near(sample(0).elevation, -MAX_ELEVATION, 1e-9);
  assert.ok(sample(9).elevation > 0 && sample(9).elevation < MAX_ELEVATION);
});

test('白天仰角单调上升（6 点 → 12 点）', () => {
  let prev = -Infinity;
  for (let h = 6; h <= 12; h += 0.25) {
    const el = sample(h).elevation;
    assert.ok(el > prev, `${h} 点的仰角没有继续升高`);
    prev = el;
  }
});

test('夜里没有太阳光，白天太阳光够亮', () => {
  assert.equal(sample(0).sunIntensity, 0);
  assert.equal(sample(23).sunIntensity, 0);
  assert.ok(sample(12).sunIntensity > 1.5, '正午太阳强度应大于 1.5');
  assert.ok(sample(7).sunIntensity > 0, '日出后应有一点点太阳光');
});

test('太阳方向是单位向量，且正午偏北、傍晚偏西', () => {
  for (const h of [6, 9, 12, 15, 18, 0]) {
    const [x, y, z] = sample(h).dir;
    near(Math.hypot(x, y, z), 1, 1e-9);
  }
  assert.ok(sample(12).dir[2] < -0.3, '正午太阳应在北侧（-z），否则照不进朝北的窗');
  assert.ok(sample(17).dir[0] < -0.3, '傍晚太阳应偏西（-x）');
  assert.ok(sample(7).dir[0] > 0.3, '清晨太阳应偏东（+x）');
});

test('入夜开灯、白天关灯', () => {
  assert.equal(sample(0).lamp, 1);
  assert.equal(sample(12).lamp, 0);
  assert.ok(sample(22).lamp > 0.99);
});

test('星空只在夜里出现', () => {
  assert.equal(sample(12).stars, 0);
  assert.ok(sample(0).stars > 0.99);
});

test('曝光在可接受区间内，夜里更高一点', () => {
  for (const h of [0, 6, 12, 18, 21]) {
    const e = sample(h).exposure;
    assert.ok(e >= 1.0 && e <= 1.25, `${h} 点曝光 ${e} 超出 1.0..1.25`);
  }
  assert.ok(sample(0).exposure > sample(12).exposure);
});

test('时刻会环绕：25 点等于 1 点，-1 点等于 23 点', () => {
  near(sample(25).hours, 1, 1e-9);
  near(sample(-1).hours, 23, 1e-9);
  assert.deepEqual(sample(24), sample(0));
  assert.equal(wrapHours(-0.5), 23.5);
});

test('时钟与时段文案', () => {
  assert.equal(formatClock(9.5), '09:30');
  assert.equal(formatClock(0), '00:00');
  assert.equal(formatClock(23.99), '23:59');
  assert.equal(phaseName(12), '正午');
  assert.equal(phaseName(22.5), '深夜');
});

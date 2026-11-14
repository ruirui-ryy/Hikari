/* 家具布局的纯逻辑校验：不 import three，node --test 直接跑
   跑法：node --test room3d/tests/furniture.test.mjs */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ROOM_BOUNDS, DOOR_CLEAR, PIECES, aabb, overlaps,
} from '../furniture/layout.js';

const EPS = 0.005;   // 5mm 容差：建模用的尺寸都取到厘米

test('每件家具 id 唯一', () => {
  const ids = PIECES.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length, '有重复 id');
});

test('每件家具都落在自己房间的可用范围内', () => {
  for (const p of PIECES) {
    const b = ROOM_BOUNDS[p.room];
    assert.ok(b, `${p.id}: 房间 ${p.room} 不存在`);
    const a = aabb(p);
    assert.ok(a.x0 >= b.x0 - EPS, `${p.id}: 西侧出界 ${a.x0.toFixed(3)} < ${b.x0}`);
    assert.ok(a.x1 <= b.x1 + EPS, `${p.id}: 东侧出界 ${a.x1.toFixed(3)} > ${b.x1}`);
    assert.ok(a.z0 >= b.z0 - EPS, `${p.id}: 北侧出界 ${a.z0.toFixed(3)} < ${b.z0}`);
    assert.ok(a.z1 <= b.z1 + EPS, `${p.id}: 南侧出界 ${a.z1.toFixed(3)} > ${b.z1}`);
  }
});

test('落地家具底面贴地，壁挂件不贴地', () => {
  for (const p of PIECES) {
    if (p.wall) {
      assert.ok(p.y0 > 0.3, `${p.id}: 壁挂件 y0 应该抬高`);
      continue;
    }
    const a = aabb(p);
    if (p.base) {
      const base = PIECES.find((q) => q.id === p.base);
      assert.ok(base, `${p.id}: base ${p.base} 不存在`);
      assert.ok(Math.abs(a.y0 - base.h) < EPS, `${p.id}: 底面 ${a.y0} 不等于 ${p.base} 的顶面 ${base.h}`);
    } else {
      assert.ok(Math.abs(a.y0) < EPS, `${p.id}: 底面悬空/陷地 y0=${a.y0}`);
    }
  }
});

test('立在别的家具上的零件，xz 方向确实在支撑面内', () => {
  for (const p of PIECES) {
    if (!p.base) continue;
    const base = PIECES.find((q) => q.id === p.base);
    const a = aabb(p), b = aabb(base);
    assert.ok(a.x0 >= b.x0 - EPS && a.x1 <= b.x1 + EPS, `${p.id}: x 方向超出 ${p.base}`);
    assert.ok(a.z0 >= b.z0 - EPS && a.z1 <= b.z1 + EPS, `${p.id}: z 方向超出 ${p.base}`);
  }
});

test('家具之间不互相穿插（地毯与壁挂件除外）', () => {
  const solid = PIECES.filter((p) => !p.flat && !p.wall && !p.base);
  for (let i = 0; i < solid.length; i++) {
    for (let j = i + 1; j < solid.length; j++) {
      const a = aabb(solid[i]), b = aabb(solid[j]);
      assert.ok(!overlaps(a, b), `${solid[i].id} 与 ${solid[j].id} 穿插`);
    }
  }
});

test('门口留空区不被家具压住', () => {
  const solid = PIECES.filter((p) => !p.flat && !p.wall);
  for (const zone of DOOR_CLEAR) {
    for (const p of solid) {
      const a = aabb(p);
      assert.ok(!overlaps(a, zone), `${p.id} 挡住了 ${zone.id}`);
    }
  }
});

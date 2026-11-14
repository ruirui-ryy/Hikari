/* ============================================================
   寻路自测：断言「全部区域连通」和「路径不穿墙」
   ------------------------------------------------------------
   跑法：node --test room3d/tests/nav.test.mjs
   ============================================================ */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WORLD_ROOMS, wallSegments } from '../world/plan.js';
import {
  findPath, isWalkable, segmentClear, nearestWalkable, blockerAt,
  graphInfo, debugGraph, BODY_R, walkableInRoom, gapLinks,
} from '../character/nav.js';

/**
 * 房间的「站位」：房间中心常常被家具占着（客厅中心是茶几、卧室中心是床），
 * 所以取中心，站不了就推最近的空地。
 */
const standAt = (id) => {
  const r = WORLD_ROOMS.find((x) => x.id === id);
  if (isWalkable(r.cx, r.cz)) return { x: r.cx, z: r.cz };
  const p = nearestWalkable(r.cx, r.cz);
  assert.ok(p, `${id} 附近找不到可站的点`);
  return p;
};

/** 采样一条路径，逐点验证可走 */
function assertPathWalkable(path, from) {
  let prev = from;
  for (const p of path) {
    assert.ok(segmentClear(prev, p), `路径段 (${prev.x.toFixed(2)},${prev.z.toFixed(2)}) → (${p.x.toFixed(2)},${p.z.toFixed(2)}) 不可走`);
    prev = p;
  }
}

test('六个房间都至少有一个可站立的格点', () => {
  for (const r of WORLD_ROOMS) {
    const n = walkableInRoom(r.id);
    assert.ok(n >= 2, `${r.id} 只有 ${n} 个可站格点`);
  }
});

test('任意两个房间之间都能走通', () => {
  for (const a of WORLD_ROOMS) {
    for (const b of WORLD_ROOMS) {
      if (a.id === b.id) continue;
      const from = standAt(a.id);
      const to = standAt(b.id);
      const path = findPath(from, to);
      assert.ok(path && path.length > 0, `${a.id} → ${b.id} 走不通`);
      assertPathWalkable(path, from);
    }
  }
});

test('路径不穿过墙体（含 0.24m 角色半径）', () => {
  const walls = wallSegments();
  const hits = [];
  for (const a of WORLD_ROOMS) {
    for (const b of WORLD_ROOMS) {
      if (a.id === b.id) continue;
      const from = standAt(a.id);
      const to = standAt(b.id);
      const path = findPath(from, to);
      if (!path) continue;
      let prev = from;
      for (const p of path) {
        const n = Math.ceil(Math.hypot(p.x - prev.x, p.z - prev.z) / 0.05);
        for (let i = 0; i <= n; i += 1) {
          const x = prev.x + (p.x - prev.x) * (i / n);
          const z = prev.z + (p.z - prev.z) * (i / n);
          for (const w of walls) {
            if (x > w.x0 - BODY_R && x < w.x1 + BODY_R && z > w.z0 - BODY_R && z < w.z1 + BODY_R) {
              hits.push(`${a.id}→${b.id} @(${x.toFixed(2)},${z.toFixed(2)}) 压在墙上`);
            }
          }
        }
        prev = p;
      }
    }
  }
  assert.deepEqual(hits, []);
});

test('每个门洞两侧都是可站的', () => {
  const links = gapLinks();
  assert.ok(links.length >= 5, `门洞只有 ${links.length} 个`);
  for (const l of links) {
    assert.ok(l.okA, `${l.wall} 内侧 (${l.a.x.toFixed(2)},${l.a.z.toFixed(2)}) 附近不可站`);
    assert.ok(l.okB, `${l.wall} 外侧 (${l.b.x.toFixed(2)},${l.b.z.toFixed(2)}) 附近不可站`);
  }
});

test('桌椅/床这些家具是不可站立的', () => {
  assert.equal(isWalkable(4.70, 3.95), false, '床中央应该被挡住');
  assert.ok(blockerAt(4.70, 3.95));
  assert.equal(isWalkable(0.40, 2.02), false, '绿植位置应该被挡住');
});

test('nearestWalkable 能把卡在家具里的点推出来', () => {
  const p = nearestWalkable(4.70, 3.95);
  assert.ok(p, '应该能找到一个近处的可走点');
  assert.ok(isWalkable(p.x, p.z));
  assert.ok(Math.hypot(p.x - 4.70, p.z - 3.95) < 2.5);
});

test('空地之间走直线，不绕路', () => {
  const from = { x: 3.80, z: 1.05 };
  const to = { x: 3.80, z: 2.55 };
  assert.ok(segmentClear(from, to));
  const path = findPath(from, to);
  assert.equal(path.length, 1, '没有障碍时应该只有一个终点');
  assert.ok(Math.abs(path[0].x - to.x) < 1e-6 && Math.abs(path[0].z - to.z) < 1e-6);
});

test('格点图规模合理（不是空图，也没有爆炸）', () => {
  const info = graphInfo();
  assert.ok(info.nodes >= 60, `节点太少：${info.nodes}`);
  assert.ok(info.nodes <= 400, `节点太多：${info.nodes}`);
  assert.ok(info.edges >= 150, `边太少：${info.edges}`);
  const g = debugGraph();
  assert.equal(g.nodes.length, info.nodes);
});

/* ============================================================
   寻路：可走格点图 + A*
   ------------------------------------------------------------
   为什么不用 navmesh：这个户型是「六个矩形 + 几个门洞」，用 0.3m 的
   格点图能保证连通性（不会像手摆路点那样出现死角），而且能直接对
   「路径不穿墙」写断言。

   障碍 = 墙的可通行高度实体段 + 家具（地毯不算），全部按角色半径膨胀。
   格点 = 全屋 0.3m 网格里可站的点，八邻接；连线前再采样验证一次。
   ============================================================ */

import { WORLD_ROOMS, wallSegments, walkableGaps } from '../world/plan.js';
import { PIECES, aabb } from '../furniture/layout.js';

/** 角色的碰撞半径（比视觉胶囊略小一点：宁可贴着家具走，也不要卡住） */
export const BODY_R = 0.18;
/** 采样步长：判断一段直线是否可走 */
const STEP = 0.05;
/** 格点间距 */
const CELL = 0.20;

const HOUSE = { x0: 0.18, z0: 0.18, x1: 6.82, z1: 6.82 };

const SOLID = (() => {
  const list = [];
  for (const s of wallSegments()) {
    list.push({ x0: s.x0 - BODY_R, x1: s.x1 + BODY_R, z0: s.z0 - BODY_R, z1: s.z1 + BODY_R, kind: 'wall' });
  }
  for (const p of PIECES) {
    if (p.flat) continue;
    const b = aabb(p);
    list.push({ x0: b.x0 - BODY_R, x1: b.x1 + BODY_R, z0: b.z0 - BODY_R, z1: b.z1 + BODY_R, kind: p.id });
  }
  return list;
})();

export function inHouse(x, z) {
  return x > HOUSE.x0 && x < HOUSE.x1 && z > HOUSE.z0 && z < HOUSE.z1;
}

/** 返回挡住这一点的东西（墙或家具 id），没挡住返回 null */
export function blockerAt(x, z) {
  for (const b of SOLID) {
    if (x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1) return b.kind;
  }
  return null;
}

export function isWalkable(x, z) {
  return inHouse(x, z) && !blockerAt(x, z);
}

/** 一段直线能不能走（按 STEP 采样） */
export function segmentClear(a, b) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len = Math.hypot(dx, dz);
  const n = Math.max(1, Math.ceil(len / STEP));
  for (let i = 0; i <= n; i += 1) {
    const t = i / n;
    if (!isWalkable(a.x + dx * t, a.z + dz * t)) return false;
  }
  return true;
}

/* ---------------- 格点图 ---------------- */

const COLS = Math.floor((HOUSE.x1 - HOUSE.x0 - CELL) / CELL) + 1;
const ROWS = Math.floor((HOUSE.z1 - HOUSE.z0 - CELL) / CELL) + 1;

/** 索引 = row * COLS + col；不可走的格子留 null */
const NODES = [];
const INDEX = new Map();          // key `col,row` → node index

(function buildGrid() {
  for (let row = 0; row < ROWS; row += 1) {
    for (let col = 0; col < COLS; col += 1) {
      const x = HOUSE.x0 + CELL / 2 + col * CELL;
      const z = HOUSE.z0 + CELL / 2 + row * CELL;
      const walkable = isWalkable(x, z);
      const id = walkable ? NODES.length : -1;
      NODES.push({ x, z, col, row, walkable });
      if (walkable) INDEX.set(`${col},${row}`, id);
    }
  }
})();

/* 邻接：半径两格内的所有格点，逐个用 segmentClear 验证。
   不用「八邻接 + 两条正交边都得通」那套，因为它会禁掉合法的斜向挤过去
   （比如茶几和沙发之间只剩 0.23m，正交邻居一个通一个不通，但直连是通的）。 */
const OFFSETS = (() => {
  const list = [];
  for (let dc = -2; dc <= 2; dc += 1) {
    for (let dr = -2; dr <= 2; dr += 1) {
      if (!dc && !dr) continue;
      list.push([dc, dr, Math.hypot(dc, dr) * CELL]);
    }
  }
  return list;
})();

const EDGES = NODES.map(() => []);

function idxAt(col, row) {
  const i = INDEX.get(`${col},${row}`);
  return i === undefined ? -1 : i;
}

(function linkGrid() {
  for (let i = 0; i < NODES.length; i += 1) {
    const n = NODES[i];
    if (!n.walkable) continue;
    for (const [dc, dr, w] of OFFSETS) {
      const j = idxAt(n.col + dc, n.row + dr);
      if (j < 0) continue;
      if (!segmentClear(n, NODES[j])) continue;
      EDGES[i].push({ to: j, w });
    }
  }
})();

export function graphInfo() {
  const nodes = NODES.filter((n) => n.walkable).length;
  return { nodes, edges: EDGES.reduce((s, e) => s + e.length, 0) / 2, cols: COLS, rows: ROWS };
}

/* ---------------- A* ---------------- */

/** 最近的可走格点；strict 时要求「从这个点走直线能到格点」 */
function nearestNode(p, strict = false) {
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < NODES.length; i += 1) {
    if (!NODES[i].walkable) continue;
    const d = Math.hypot(NODES[i].x - p.x, NODES[i].z - p.z);
    if (d >= bestD) continue;
    if (strict && !segmentClear(p, NODES[i])) continue;
    bestD = d;
    best = i;
  }
  return best;
}

function heuristic(a, b) {
  const dx = Math.abs(a.col - b.col);
  const dz = Math.abs(a.row - b.row);
  return dx + dz + (Math.SQRT2 - 2) * Math.min(dx, dz);
}

function aStar(start, goal) {
  const open = new Set([start]);
  const came = new Map();
  const g = new Map([[start, 0]]);
  const f = new Map([[start, heuristic(NODES[start], NODES[goal])]]);
  const closed = new Set();

  while (open.size) {
    let cur = -1;
    let bestF = Infinity;
    for (const i of open) {
      const v = f.get(i) ?? Infinity;
      if (v < bestF) {
        bestF = v;
        cur = i;
      }
    }
    if (cur === goal) break;
    open.delete(cur);
    closed.add(cur);
    for (const e of EDGES[cur]) {
      if (closed.has(e.to)) continue;
      const ng = (g.get(cur) ?? Infinity) + e.w;
      if (ng >= (g.get(e.to) ?? Infinity)) continue;
      came.set(e.to, cur);
      g.set(e.to, ng);
      f.set(e.to, ng + heuristic(NODES[e.to], NODES[goal]));
      open.add(e.to);
    }
  }
  if (start !== goal && !came.has(goal)) return null;

  const path = [goal];
  let cur = goal;
  while (cur !== start) {
    cur = came.get(cur);
    if (cur === undefined) return null;
    path.push(cur);
  }
  return path.reverse();
}

/** 把路径上多余的拐点去掉（能直连就直连） */
function simplify(points) {
  if (points.length <= 2) return points;
  const out = [points[0]];
  let i = 0;
  while (i < points.length - 1) {
    let j = points.length - 1;
    for (; j > i + 1; j -= 1) {
      if (segmentClear(points[i], points[j])) break;
    }
    out.push(points[j]);
    i = j;
  }
  return out;
}

/** 从 p 出发找一个最近的可走点（拖拽落点用），找不到返回 null */
export function nearestWalkable(x, z, maxR = 3) {
  if (isWalkable(x, z)) return { x, z };
  for (let r = STEP; r <= maxR; r += STEP) {
    for (let k = 0; k < 32; k += 1) {
      const a = (k / 32) * Math.PI * 2;
      const nx = x + Math.cos(a) * r;
      const nz = z + Math.sin(a) * r;
      if (isWalkable(nx, nz)) return { x: nx, z: nz };
    }
  }
  return null;
}

/**
 * 求一条从 from 到 to 的路径。
 * 入参可以是 {x, z} 也可以是 [x, z]（[x,z] 是场景里更顺手的写法）。
 * 返回值是 [{x, z}, ...]（不含起点），走不到返回 null。
 */
export function findPath(from, to) {
  const pt = (p) => (Array.isArray(p) ? { x: p[0], z: p[1] } : p);
  from = pt(from);
  to = pt(to);
  if (!isWalkable(from.x, from.z)) {
    const s = nearestWalkable(from.x, from.z);
    if (!s) return null;
    from = s;
  }
  const goal = isWalkable(to.x, to.z) ? to : nearestWalkable(to.x, to.z);
  if (!goal) return null;

  if (segmentClear(from, goal)) return [{ x: goal.x, z: goal.z }];

  const s = nearestNode(from, true);
  const t = nearestNode(goal, true);
  if (s < 0 || t < 0) return null;

  const route = aStar(s, t);
  if (!route) return null;

  // from / goal 到首尾格点的直线已经 validated（nearestNode 的 strict）
  const pts = [from, ...route.map((i) => ({ x: NODES[i].x, z: NODES[i].z })), goal];
  return simplify(pts).slice(1);
}

/** 只给测试/调试用 */
export function debugGraph() {
  return {
    nodes: NODES.filter((n) => n.walkable).map((n) => ({ x: n.x, z: n.z, col: n.col, row: n.row })),
    cols: COLS,
    rows: ROWS,
  };
}

/** 房间里有几个可站格点（测试用） */
export function walkableInRoom(roomId) {
  const r = WORLD_ROOMS.find((x) => x.id === roomId);
  if (!r) return 0;
  return NODES.filter((n) => n.walkable
    && n.x > r.x0 && n.x < r.x1 && n.z > r.z0 && n.z < r.z1).length;
}

/** 每个门洞两侧是否真的连得上（测试用） */
export function gapLinks() {
  return walkableGaps().map((g) => ({
    wall: `${g.wall.axis}@${g.wall.at}`,
    a: g.a,
    b: g.b,
    okA: isWalkable(g.a.x, g.a.z) || !!nearestWalkable(g.a.x, g.a.z, 1.2),
    okB: isWalkable(g.b.x, g.b.z) || !!nearestWalkable(g.b.x, g.b.z, 1.2),
  }));
}

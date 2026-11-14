/* ============================================================
   户型图纸：唯一的坐标来源
   ------------------------------------------------------------
   这里只有数据，不 import three —— 主场景、寻路、测试都读同一份，
   避免「墙挪了但寻路还按老图纸走」这种漂移。

   坐标约定：
     · 套内坐标：以套内左下角为原点，x 向东、z 向南，范围 0..6.64；
     · 世界坐标 = 套内坐标 + OFFSET（外墙厚度 0.18）。
   ============================================================ */

export const PLAN = {
  outer: 7.0,      // 外轮廓边长
  extWall: 0.18,   // 外墙厚
  part: 0.10,      // 内隔墙厚
  height: 2.75,    // 层高
  doorTop: 2.10,   // 门洞高
};

/** 套内偏移：世界坐标 = 套内坐标 + OFFSET */
export const OFFSET = PLAN.extWall;

export const ROOMS = [
  { id: 'balcony', name: '阳台',     x0: 0.00, z0: 0.00, x1: 3.30, z1: 1.55, floor: 'stone', tint: 0xece6de },
  { id: 'living',  name: '客厅',     x0: 0.00, z0: 1.55, x1: 3.30, z1: 4.35, floor: 'wood',  tint: 0xffffff },
  { id: 'bath',    name: '卫生间',   x0: 0.00, z0: 4.35, x1: 1.90, z1: 6.64, floor: 'stone', tint: 0xf2f5f8 },
  { id: 'entry',   name: '玄关',     x0: 1.90, z0: 4.35, x1: 3.30, z1: 6.64, floor: 'stone', tint: 0xf0e6da },
  { id: 'kitchen', name: '厨房餐厅', x0: 3.30, z0: 0.00, x1: 6.64, z1: 2.70, floor: 'stone', tint: 0xfaf6f0 },
  { id: 'bedroom', name: '卧室',     x0: 3.30, z0: 2.70, x1: 6.64, z1: 6.64, floor: 'wood',  tint: 0xf7ece2 },
];

/**
 * 墙：axis 是走向（x / z），at 是另一轴上的中心线（世界坐标）。
 * 外墙中心线 = 0.09 / 6.91；内隔墙落在共边上。
 * out = { axis, dir } 是外墙的朝外方向，用来在相机绕到那一侧时把墙藏起来。
 */
export const WALLS = [
  // ── 外墙 ──
  { axis: 'x', at: 0.09, from: 0, to: 7, t: PLAN.extWall, out: { axis: 'z', dir: -1 }, openings: [
    { from: 0.30, to: 3.10, bottom: 0.02, top: 2.45, kind: 'glass', mullions: 2 },  // 阳台落地推拉门
    { from: 3.85, to: 5.65, bottom: 0.95, top: 2.20, kind: 'glass', mullions: 1 },  // 厨房北窗
  ] },
  { axis: 'x', at: 6.91, from: 0, to: 7, t: PLAN.extWall, out: { axis: 'z', dir: 1 }, openings: [
    { from: 2.28, to: 3.18, bottom: 0, top: PLAN.doorTop, kind: 'door', side: -1 },  // 入户门
    { from: 0.85, to: 1.65, bottom: 1.55, top: 2.15, kind: 'glass', mullions: 1 },   // 卫生间高窗
  ] },
  { axis: 'z', at: 6.91, from: 0, to: 7, t: PLAN.extWall, out: { axis: 'x', dir: 1 }, openings: [
    { from: 3.30, to: 5.40, bottom: 0.90, top: 2.20, kind: 'glass', mullions: 2 },  // 卧室东窗
  ] },
  { axis: 'z', at: 0.09, from: 0, to: 7, t: PLAN.extWall, out: { axis: 'x', dir: -1 }, openings: [] },

  // ── 内隔墙 ──
  // 阳台 / 客厅：推拉玻璃门
  { axis: 'x', at: 1.73, from: 0.18, to: 3.48, t: PLAN.part, openings: [
    { from: 0.60, to: 3.10, bottom: 0.01, top: 2.45, kind: 'glass', mullions: 2 },
  ] },
  // 客厅 / 厨房：1.15m 无门洞口
  { axis: 'z', at: 3.48, from: 0.18, to: 4.53, t: PLAN.part, openings: [
    { from: 1.75, to: 2.85, bottom: 0, top: 2.30, kind: 'glass', mullions: 0, noGlass: true },
  ] },
  // 厨房 / 卧室
  { axis: 'x', at: 2.88, from: 3.48, to: 6.82, t: PLAN.part, openings: [] },
  // 客厅 / 卫生间·玄关
  { axis: 'x', at: 4.53, from: 0.18, to: 3.48, t: PLAN.part, openings: [
    { from: 2.28, to: 3.18, bottom: 0, top: PLAN.doorTop, kind: 'open' },  // 玄关 → 客厅
  ] },
  // 卫生间 / 玄关
  { axis: 'z', at: 2.08, from: 4.53, to: 6.82, t: PLAN.part, openings: [
    { from: 5.35, to: 6.25, bottom: 0, top: PLAN.doorTop, kind: 'open' },  // 卫生间门洞
  ] },
  // 玄关 / 卧室
  { axis: 'z', at: 3.48, from: 4.53, to: 6.82, t: PLAN.part, openings: [
    { from: 5.72, to: 6.52, bottom: 0, top: PLAN.doorTop, kind: 'open' },  // 卧室门洞
  ] },
];

/** 房间的世界坐标矩形 */
export function worldRoom(room) {
  return {
    id: room.id,
    name: room.name,
    x0: room.x0 + OFFSET, z0: room.z0 + OFFSET,
    x1: room.x1 + OFFSET, z1: room.z1 + OFFSET,
    cx: (room.x0 + room.x1) / 2 + OFFSET,
    cz: (room.z0 + room.z1) / 2 + OFFSET,
  };
}

export const WORLD_ROOMS = ROOMS.map(worldRoom);

/** 点落在哪个房间里（世界坐标），不在任何房间里返回 null */
export function roomAt(x, z) {
  for (const r of WORLD_ROOMS) {
    if (x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1) return r;
  }
  return null;
}

/**
 * 墙在「可走高度」上的实体段：把每道墙按洞口切开，只保留从地面到
 * 洞口下沿之间仍有实体的部分（我们的洞口 bottom 都是 0–0.02，所以
 * 洞口处就是可通行的缺口，其余全是实体）。
 *
 * 返回值是世界坐标的 AABB 列表 { x0, z0, x1, z1, wall }。
 */
export function wallSegments(minBottom = 0.35) {
  const out = [];
  for (const w of WALLS) {
    const openings = [...w.openings]
      .filter((o) => o.bottom < minBottom)
      .sort((a, b) => a.from - b.from);
    let cursor = w.from;
    const push = (a, b) => {
      if (b - a < 1e-4) return;
      const half = w.t / 2;
      out.push(w.axis === 'x'
        ? { x0: a, z0: w.at - half, x1: b, z1: w.at + half, wall: w }
        : { x0: w.at - half, z0: a, x1: w.at + half, z1: b, wall: w });
    };
    for (const o of openings) {
      if (o.from > cursor) push(cursor, o.from);
      cursor = Math.max(cursor, o.to);
    }
    push(cursor, w.to);
  }
  return out;
}

/** 每个可以走过去的洞口：返回 { a, b, mid, normal } —— 两侧各偏 0.45m 的落点 */
export function walkableGaps() {
  const gaps = [];
  for (const w of WALLS) {
    if (w.out) continue;                              // 外墙上的洞通向屋外，不算门
    for (const o of w.openings) {
      if (o.bottom >= 0.35) continue;                 // 窗，不走
      const mid = (o.from + o.to) / 2;
      const inset = 0.45;
      const a = w.axis === 'x'
        ? { x: mid, z: w.at - inset }
        : { x: w.at - inset, z: mid };
      const b = w.axis === 'x'
        ? { x: mid, z: w.at + inset }
        : { x: w.at + inset, z: mid };
      gaps.push({ a, b, mid: w.axis === 'x' ? { x: mid, z: w.at } : { x: w.at, z: mid }, wall: w, opening: o });
    }
  }
  return gaps;
}

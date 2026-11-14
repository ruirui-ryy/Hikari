/* ============================================================
   家具布局表（纯数据，不 import three —— node --test 直接读它）
   ------------------------------------------------------------
   坐标是**世界坐标**，和 main.js 的 PLAN / WALLS 同一套：
     x 向东、z 向南、y 向上
     外墙内表面 0.18 / 6.82；内隔墙厚 0.10，所以可用区在中心线内缩 0.05

   每件家具记录的是它的 AABB（轴对齐包围盒）：
     x / z   包围盒中心
     w / d   沿 x / 沿 z 的尺寸
     h       高度
     y0      底面高度（0 = 落地；放在别的家具上用 base 指定）
     face    靠哪面墙：n/s/e/w（正面朝相反方向），只影响建模朝向
     flat    地毯这类平铺件，允许被别的家具压住，不参与重叠检查
     wall    壁挂件（镜子、吊柜），底部不落地，不参与重叠检查
     base    立在另一件家具上；校验 y0 == base 的 h
   ============================================================ */

/** 各房间可用范围（世界坐标，已扣掉墙体厚度与半隔墙） */
export const ROOM_BOUNDS = {
  balcony: { x0: 0.18, x1: 3.43, z0: 0.18, z1: 1.68 },
  living:  { x0: 0.18, x1: 3.43, z0: 1.78, z1: 4.48 },
  bath:    { x0: 0.18, x1: 2.03, z0: 4.58, z1: 6.82 },
  entry:   { x0: 2.13, x1: 3.43, z0: 4.58, z1: 6.82 },
  kitchen: { x0: 3.53, x1: 6.82, z0: 0.18, z1: 2.83 },
  bedroom: { x0: 3.53, x1: 6.82, z0: 2.93, z1: 6.82 },
};

/** 门口必须留空的矩形，家具不许压上去 */
export const DOOR_CLEAR = [
  { id: 'entry-door',      x0: 2.28, x1: 3.18, z0: 6.55, z1: 6.82 },  // 入户门
  { id: 'entry-living',    x0: 2.28, x1: 3.18, z0: 4.40, z1: 4.72 },  // 玄关 → 客厅
  { id: 'bath-door',       x0: 1.60, x1: 2.03, z0: 5.35, z1: 6.25 },  // 卫生间门
  { id: 'bedroom-door',    x0: 3.53, x1: 4.28, z0: 5.54, z1: 6.70 },  // 卧室门（卧室内侧）
  { id: 'entry-bedroom',   x0: 2.73, x1: 3.43, z0: 5.54, z1: 6.70 },  // 卧室门（玄关外侧）
  { id: 'living-kitchen',  x0: 3.43, x1: 3.80, z0: 1.75, z1: 2.85 },  // 客厅 → 厨房洞口
  { id: 'balcony-door',    x0: 0.60, x1: 3.10, z0: 1.55, z1: 2.05 },  // 客厅 → 阳台推拉门
];

export const PIECES = [
  /* ── 客厅 ───────────────────────────────────────────── */
  { id: 'living-sofa',    room: 'living',  kind: 'sofa',      x: 0.64, z: 3.00, w: 0.90, d: 1.80, h: 0.88, face: 'w' },
  { id: 'living-table',   room: 'living',  kind: 'coffee',    x: 1.60, z: 3.30, w: 0.50, d: 0.80, h: 0.40 },
  { id: 'living-tvunit',  room: 'living',  kind: 'tvUnit',    x: 3.28, z: 3.30, w: 0.30, d: 0.90, h: 0.45, face: 'e' },
  { id: 'living-tv',      room: 'living',  kind: 'tv',        x: 3.30, z: 3.30, w: 0.10, d: 0.85, h: 0.62, y0: 0.45, base: 'living-tvunit', face: 'e' },
  { id: 'living-rug',     room: 'living',  kind: 'rug',       x: 1.45, z: 3.15, w: 2.00, d: 2.00, h: 0.03, flat: true },
  { id: 'living-shelf',   room: 'living',  kind: 'shelf',     x: 1.55, z: 4.32, w: 1.30, d: 0.32, h: 1.86, face: 's' },
  { id: 'living-plant',   room: 'living',  kind: 'plant',     x: 0.42, z: 4.20, w: 0.40, d: 0.40, h: 1.35 },

  /* ── 卧室（原走廊并入，3.34 × 3.94 ≈ 13.2㎡）────────── */
  // 编排：床靠西北角（床头朝北），东墙整面留给书桌吃窗外光，
  // 南墙做收纳（衣柜 + 书架），门口开在西墙靠南一段，门前 1.4m 空地不摆东西。
  { id: 'bed-bed',        room: 'bedroom', kind: 'bed',        x: 4.70, z: 3.95, w: 1.50, d: 2.00, h: 1.05, face: 'n' },
  { id: 'bed-night-l',    room: 'bedroom', kind: 'nightstand', x: 3.74, z: 3.16, w: 0.42, d: 0.42, h: 0.52, face: 'n' },
  { id: 'bed-night-r',    room: 'bedroom', kind: 'nightstand', x: 5.66, z: 3.16, w: 0.42, d: 0.42, h: 0.52, face: 'n' },
  { id: 'bed-lamp',       room: 'bedroom', kind: 'lamp',       x: 5.66, z: 3.16, w: 0.24, d: 0.24, h: 0.46, y0: 0.52, base: 'bed-night-r' },
  { id: 'bed-desk',       room: 'bedroom', kind: 'desk',       x: 6.50, z: 4.55, w: 0.60, d: 1.20, h: 0.75, face: 'e' },
  { id: 'bed-chair',      room: 'bedroom', kind: 'deskchair',  x: 5.91, z: 4.53, w: 0.46, d: 0.46, h: 0.90, face: 'w' },
  { id: 'bed-wardrobe',   room: 'bedroom', kind: 'wardrobe',   x: 6.10, z: 6.52, w: 1.20, d: 0.60, h: 2.10, face: 's' },
  { id: 'bed-shelf',      room: 'bedroom', kind: 'shelf',      x: 4.90, z: 6.66, w: 0.90, d: 0.32, h: 1.86, face: 's' },
  { id: 'bed-rug',        room: 'bedroom', kind: 'rugStar',    x: 5.10, z: 5.70, w: 1.10, d: 1.10, h: 0.03, flat: true },

  /* ── 厨房餐厅 ───────────────────────────────────────── */
  { id: 'kit-counter-n',  room: 'kitchen', kind: 'counter',   x: 4.885, z: 0.48, w: 2.67, d: 0.60, h: 0.90, face: 'n' },
  { id: 'kit-counter-e',  room: 'kitchen', kind: 'counter',   x: 6.52, z: 1.215, w: 0.60, d: 2.07, h: 0.90, face: 'e' },
  { id: 'kit-sink',       room: 'kitchen', kind: 'sink',      x: 4.85, z: 0.48, w: 0.56, d: 0.44, h: 0.24, y0: 0.90, base: 'kit-counter-n', face: 'n' },
  { id: 'kit-hob',        room: 'kitchen', kind: 'hob',       x: 6.52, z: 1.55, w: 0.56, d: 0.58, h: 0.05, y0: 0.90, base: 'kit-counter-e' },
  { id: 'kit-upper',      room: 'kitchen', kind: 'upper',     x: 6.65, z: 1.20, w: 0.34, d: 1.70, h: 0.65, y0: 1.50, wall: true, face: 'e' },
  { id: 'kit-fridge',     room: 'kitchen', kind: 'fridge',    x: 6.50, z: 2.55, w: 0.64, d: 0.56, h: 1.80, face: 'e' },
  { id: 'kit-table',      room: 'kitchen', kind: 'dining',    x: 5.35, z: 1.95, w: 0.95, d: 0.70, h: 0.75 },
  { id: 'kit-chair-w',    room: 'kitchen', kind: 'chair',     x: 4.52, z: 1.95, w: 0.44, d: 0.44, h: 0.90, face: 'w' },
  { id: 'kit-chair-s',    room: 'kitchen', kind: 'chair',     x: 5.35, z: 2.52, w: 0.44, d: 0.44, h: 0.90, face: 's' },

  /* ── 卫生间 ─────────────────────────────────────────── */
  { id: 'bath-vanity',    room: 'bath',    kind: 'vanity',    x: 0.54, z: 4.83, w: 0.72, d: 0.50, h: 0.97, face: 'n' },
  { id: 'bath-mirror',    room: 'bath',    kind: 'mirror',    x: 0.54, z: 4.60, w: 0.70, d: 0.04, h: 0.70, y0: 1.15, wall: true, face: 'n' },
  { id: 'bath-toilet',    room: 'bath',    kind: 'toilet',    x: 0.53, z: 5.45, w: 0.70, d: 0.40, h: 0.78, face: 'w' },
  { id: 'bath-shower',    room: 'bath',    kind: 'shower',    x: 0.61, z: 6.28, w: 0.85, d: 0.85, h: 2.05, face: 's' },

  /* ── 玄关 / 阳台 ────────────────────────────────────── */
  { id: 'entry-shoe',     room: 'entry',   kind: 'shoeCab',   x: 2.31, z: 5.025, w: 0.36, d: 0.55, h: 1.05, face: 'w' },
  { id: 'bal-rail',       room: 'balcony', kind: 'railing',   x: 1.80, z: 0.365, w: 3.10, d: 0.09, h: 0.95, face: 'n' },
  { id: 'bal-chair',      room: 'balcony', kind: 'patio',     x: 2.72, z: 0.95, w: 0.50, d: 0.52, h: 0.85, face: 's' },
  { id: 'bal-plant',      room: 'balcony', kind: 'plant',     x: 0.45, z: 0.82, w: 0.40, d: 0.40, h: 0.95 },
];

/** 取一件家具的包围盒 */
export function aabb(p) {
  return {
    x0: p.x - p.w / 2, x1: p.x + p.w / 2,
    z0: p.z - p.d / 2, z1: p.z + p.d / 2,
    y0: p.y0 ?? 0, y1: (p.y0 ?? 0) + p.h,
  };
}

/** 两个矩形（xz 投影）是否真的重叠：只贴边不算 */
export function overlaps(a, b, eps = 1e-6) {
  return a.x0 < b.x1 - eps && b.x0 < a.x1 - eps && a.z0 < b.z1 - eps && b.z0 < a.z1 - eps;
}

export const byId = (id) => PIECES.find((p) => p.id === id);

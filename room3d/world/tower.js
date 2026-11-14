import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * 星环塔：窗外唯一的一座远景建筑。
 *
 * 造型分四段：悬浮岛（基座）→ 八棱塔身（带竖向棱肋、逐层灯带与窗洞）
 * → 三道倾斜的星环（各自转速不同，四根支臂把环连回塔身）→ 塔冠（三棱尖顶 + 悬浮光环）。
 *
 * 结构件按材质合并；只有三道星环和塔冠光环保留为独立对象 —— 它们要转。
 */

const TAU = Math.PI * 2;
const FACETS = 8;
const SHAFT_BOTTOM = 0.5;
const SHAFT_TOP = 15.5;
const SHAFT_R_BOTTOM = 3.4;
const SHAFT_R_TOP = 2.2;
const APOTHEM = Math.cos(Math.PI / FACETS);

const lerp = (a, b, t) => a + (b - a) * t;

function shaftRadius(y) {
  const t = THREE.MathUtils.clamp((y - SHAFT_BOTTOM) / (SHAFT_TOP - SHAFT_BOTTOM), 0, 1);
  return lerp(SHAFT_R_BOTTOM, SHAFT_R_TOP, t);
}

/* ---------------- 几何小工具（全部原地烘焙，合并时不用管变换） ---------------- */

const box = (w, h, d, x, y, z, rotY = 0) => {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rotY) g.rotateY(rotY);
  g.translate(x, y, z);
  return g;
};

const cyl = (rt, rb, h, x, y, z, seg = 16) => {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg);
  g.translate(x, y, z);
  return g;
};

const ring = (r, tube, y, seg = 64) => {
  const g = new THREE.TorusGeometry(r, tube, 6, seg);
  g.rotateX(Math.PI / 2);
  g.translate(0, y, 0);
  return g;
};

const plate = (w, h, dist, y, angle, tilt = 0) => {
  const g = new THREE.PlaneGeometry(w, h);
  if (tilt) g.rotateX(tilt);
  g.rotateY(Math.PI / 2 - angle);
  g.translate(Math.cos(angle) * dist, y, Math.sin(angle) * dist);
  return g;
};

function mergeInto(parent, geos, material) {
  if (!geos.length) return null;
  const mesh = new THREE.Mesh(mergeGeometries(geos), material);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  parent.add(mesh);
  return mesh;
}

/* ---------------- 各段 ---------------- */

function buildIsland() {
  const stone = [];
  const glow = [];

  // 倒锥形浮岛：顶面 y=0，往下收窄
  stone.push(cyl(5.6, 2.4, 3.4, 0, -1.7, 0, 8));
  // 顶面薄台
  stone.push(cyl(5.6, 5.2, 0.4, 0, 0.2, 0, 8));
  // 六道外肋
  for (let i = 0; i < 6; i += 1) {
    const a = (i / 6) * TAU + Math.PI / 6;
    stone.push(box(0.3, 2.8, 1.3, Math.cos(a) * 4.05, -1.4, Math.sin(a) * 4.05, -a));
  }
  // 岛底的三圈发光环 + 中央尾焰
  glow.push(ring(2.2, 0.11, -3.3, 48));
  glow.push(ring(1.2, 0.08, -3.7, 32));
  glow.push(cyl(0.45, 0.05, 1.5, 0, -4.3, 0, 12));
  // 平台边缘的一圈灯带：夜里能把岛的轮廓交代清楚
  glow.push(ring(5.35, 0.06, 0.4, 64));

  return { stone, glow };
}

function buildShaft() {
  const metal = [];
  const gold = [];
  const glow = [];

  // 塔身（八棱，上细下粗）
  metal.push(cyl(SHAFT_R_TOP, SHAFT_R_BOTTOM, SHAFT_TOP - SHAFT_BOTTOM, 0, (SHAFT_TOP + SHAFT_BOTTOM) / 2, 0, FACETS));

  // 八条棱肋：贴着每个面角
  for (let i = 0; i < FACETS; i += 1) {
    const a = (i / FACETS) * TAU;
    for (let y = SHAFT_BOTTOM + 1.2; y < SHAFT_TOP; y += 1.2) {
      const r = shaftRadius(y) * 1.02;
      metal.push(box(0.16, 1.08, 0.2, Math.cos(a) * r, y, Math.sin(a) * r, -a));
    }
  }

  // 逐层灯带：一圈金属檐口 + 一圈细灯
  for (let y = SHAFT_BOTTOM + 2.4; y < SHAFT_TOP - 0.6; y += 2.4) {
    const r = shaftRadius(y) * APOTHEM;
    gold.push(ring(r + 0.06, 0.1, y, 48));
    glow.push(ring(r + 0.16, 0.045, y + 0.14, 48));
  }

  // 窗洞：每个面每个楼层一扇，交替亮着
  for (let floor = 0; floor < 6; floor += 1) {
    const y = SHAFT_BOTTOM + 1.5 + floor * 2.4;
    for (let f = 0; f < FACETS; f += 1) {
      if ((floor + f) % 3 === 2) continue;
      const a = ((f + 0.5) / FACETS) * TAU;
      const d = shaftRadius(y) * APOTHEM + 0.03;
      glow.push(plate(0.62, 0.34, d, y, a));
    }
  }

  // 顶部收口
  metal.push(cyl(1.75, SHAFT_R_TOP + 0.05, 0.5, 0, SHAFT_TOP + 0.25, 0, FACETS));

  return { metal, gold, glow };
}

function buildCrown() {
  const metal = [];
  const gold = [];
  const glow = [];

  // 三棱尖顶
  metal.push(cyl(0.14, 1.20, 4.0, 0, SHAFT_TOP + 2.6, 0, 3));
  // 尖顶下缘的三片鳍
  for (let i = 0; i < 3; i += 1) {
    const a = (i / 3) * TAU;
    metal.push(box(0.13, 1.3, 0.95, Math.cos(a) * 1.05, SHAFT_TOP + 0.9, Math.sin(a) * 1.05, -a));
  }
  // 塔冠核心
  glow.push(new THREE.IcosahedronGeometry(0.78, 1).translate(0, SHAFT_TOP + 2.5, 0));
  gold.push(ring(1.35, 0.06, SHAFT_TOP + 2.5, 40));
  // 塔尖
  gold.push(cyl(0.045, 0.12, 0.8, 0, SHAFT_TOP + 4.9, 0, 6));

  return { metal, gold, glow };
}

function buildRingMesh(radius, y, tilt) {
  const gold = [];
  const glow = [];

  gold.push(ring(radius, 0.17, 0, 96));
  gold.push(ring(radius, 0.09, 0.34, 96));
  gold.push(ring(radius, 0.09, -0.34, 96));

  // 环上等距的舱段
  const segments = 24;
  for (let i = 0; i < segments; i += 1) {
    const a = (i / segments) * TAU;
    const x = Math.cos(a) * radius;
    const z = Math.sin(a) * radius;
    glow.push(box(0.42, 0.2, 0.78, x, 0.12, z, a + Math.PI / 2));
    if (i % 3 === 0) {
      glow.push(box(0.3, 0.5, 0.3, x, 0.45, z, a + Math.PI / 2));
    }
  }

  const group = new THREE.Group();
  group.position.y = y;
  group.rotation.x = tilt;
  return { group, gold, glow };
}

/* ---------------- 对外 ---------------- */

export function createRingTower(scene, opts = {}) {
  const {
    position = [-3.0, 2.6, -33.0],
    spin = [0.055, -0.038, 0.031],
  } = opts;

  const matStone = new THREE.MeshStandardMaterial({
    name: 'tower:stone', color: 0xa8b0c0, roughness: 0.88, metalness: 0.04,
  });
  const matMetal = new THREE.MeshStandardMaterial({
    name: 'tower:metal', color: 0x7f8ba4, roughness: 0.52, metalness: 0.18,
    emissive: 0x10192b, emissiveIntensity: 1,
  });
  const matGold = new THREE.MeshStandardMaterial({
    name: 'tower:gold', color: 0xe8c99a, roughness: 0.3, metalness: 0.42,
    emissive: 0x6b4a25, emissiveIntensity: 0.25,
  });
  const matGlow = new THREE.MeshStandardMaterial({
    name: 'tower:glow', color: 0xffe6c2, roughness: 0.38, metalness: 0,
    emissive: 0xffc078, emissiveIntensity: 0.7, side: THREE.DoubleSide,
  });

  const root = new THREE.Group();
  root.name = 'sky:ring-tower';
  root.position.set(...position);
  scene.add(root);

  const statics = new THREE.Group();
  statics.name = 'sky:ring-tower/statics';
  root.add(statics);

  const island = buildIsland();
  mergeInto(statics, island.stone, matStone);
  mergeInto(statics, island.glow, matGlow);

  const shaft = buildShaft();
  mergeInto(statics, shaft.metal, matMetal);
  mergeInto(statics, shaft.gold, matGold);
  mergeInto(statics, shaft.glow, matGlow);

  const crown = buildCrown();
  mergeInto(statics, crown.metal, matMetal);
  mergeInto(statics, crown.gold, matGold);
  mergeInto(statics, crown.glow, matGlow);

  // 三道星环
  const ringSpecs = [
    { radius: 6.4, y: 9.4, tilt: 0.10 },
    { radius: 8.6, y: 11.9, tilt: -0.07 },
    { radius: 10.8, y: 14.0, tilt: 0.045 },
  ];
  const rings = ringSpecs.map((spec, i) => {
    const built = buildRingMesh(spec.radius, spec.y, spec.tilt);
    mergeInto(built.group, built.gold, matGold);
    mergeInto(built.group, built.glow, matGlow);
    root.add(built.group);

    // 四根支臂把环连回塔身（不随环转）
    const arms = [];
    for (let k = 0; k < 4; k += 1) {
      const a = (k / 4) * TAU + Math.PI / 4;
      const r0 = shaftRadius(spec.y) * APOTHEM;
      const len = spec.radius - r0;
      const geo = new THREE.BoxGeometry(len, 0.13, 0.13);
      geo.translate(len / 2 + r0, 0, 0);
      geo.rotateY(-a);
      geo.translate(0, spec.y, 0);
      arms.push(geo);
    }
    mergeInto(statics, arms, matGold);

    return { group: built.group, speed: spin[i] ?? 0.04 };
  });

  // 塔冠悬浮光环：水平，慢慢反向转
  const halo = new THREE.Group();
  halo.position.y = SHAFT_TOP + 5.2;
  const haloGold = [];
  haloGold.push(ring(3.1, 0.08, 0, 72));
  for (let i = 0; i < 16; i += 1) {
    const a = (i / 16) * TAU;
    haloGold.push(box(0.2, 0.09, 0.46, Math.cos(a) * 3.1, 0, Math.sin(a) * 3.1, a + Math.PI / 2));
  }
  mergeInto(halo, haloGold, matGold);
  root.add(halo);

  let t = 0;
  let glowBase = 0.7;
  let goldBase = 0.25;

  return {
    root,
    group: root,
    materials: { matStone, matMetal, matGold, matGlow },
    /** n: 1 = 全夜，0 = 白天 */
    setNight(n) {
      glowBase = 0.42 + 2.3 * n;
      goldBase = 0.16 + 0.85 * n;
      matGlow.emissiveIntensity = glowBase;
      matGold.emissiveIntensity = goldBase;
      matMetal.emissiveIntensity = 0.6 + 1.6 * n;
    },
    /** day: 1 = 白天，0 = 夜里，用来给结构件上色调 */
    setDaylight(day) {
      matStone.color.setHex(lerpHex(0x4a5468, 0xa8b0c0, day));
      matMetal.color.setHex(lerpHex(0x3a4358, 0x7f8ba4, day));
    },
    update(dt) {
      t += dt;
      rings[0].group.rotation.y += rings[0].speed * dt;
      rings[1].group.rotation.y += rings[1].speed * dt;
      rings[2].group.rotation.y += rings[2].speed * dt;
      halo.rotation.y -= 0.02 * dt;
      // 核心缓慢呼吸
      matGlow.emissiveIntensity = glowBase * (0.88 + 0.12 * Math.sin(t * 1.7));
    },
  };
}

function lerpHex(a, b, t) {
  const ar = (a >> 16) & 255;
  const ag = (a >> 8) & 255;
  const ab = a & 255;
  const br = (b >> 16) & 255;
  const bg = (b >> 8) & 255;
  const bb = b & 255;
  return (
    (Math.round(lerp(ar, br, t)) << 16) |
    (Math.round(lerp(ag, bg, t)) << 8) |
    Math.round(lerp(ab, bb, t))
  );
}

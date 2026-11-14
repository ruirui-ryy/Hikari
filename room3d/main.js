/* ============================================================
   Hikari 的房间 · P0 骨架
   ------------------------------------------------------------
   这一阶段的边界：场景 / 相机 / 灯光 / 地面 / 墙 / 门洞 / 窗 /
   七个房间体块 / 占位角色。没有家具、没有动画、没有聊天、没有后端。

   坐标约定（与 docs/BRIEF.md 一致）：
     x 向东（屏幕右）、z 向南（屏幕下）、y 向上
     外墙外皮 0 .. 7.0；外墙厚 0.18；套内 0.18 .. 6.82（6.64m）
     BRIEF 里的房间矩形用的是「套内坐标」（0 .. 6.64），
     代码里统一 + O 换成世界坐标
   ============================================================ */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildFurniture } from './furniture/index.js';
import { mergeByMaterial } from './furniture/lib.js';
import { createSky } from './world/skybox.js';
import { createRoomLights } from './light/room-lights.js';
import { sample, formatClock, phaseName, wrapHours } from './light/daynight.js';
import { getTextures, applyUVByMaterial, setAnisotropy } from './textures/procedural.js';

/* ---------------- 1. 图纸常量 ---------------- */

const PLAN = {
  outer: 7.0,      // 外轮廓边长
  extWall: 0.18,   // 外墙厚
  part: 0.10,      // 内隔墙厚
  height: 2.75,    // 层高
  doorTop: 2.10,   // 门洞高
};

const O = PLAN.extWall;          // 套内偏移
const H = PLAN.height;

/** 六个区域，坐标是套内坐标（BRIEF 原值）
 *  floor: 'wood' | 'stone' 决定铺哪套程序化地面；tint 是给贴图叠的一层很淡的色偏 */
const ROOMS = [
  { id: 'balcony', name: '阳台',     x0: 0.00, z0: 0.00, x1: 3.30, z1: 1.55, floor: 'stone', tint: 0xece6de },
  { id: 'living',  name: '客厅',     x0: 0.00, z0: 1.55, x1: 3.30, z1: 4.35, floor: 'wood',  tint: 0xffffff },
  { id: 'bath',    name: '卫生间',   x0: 0.00, z0: 4.35, x1: 1.90, z1: 6.64, floor: 'stone', tint: 0xf2f5f8 },
  { id: 'entry',   name: '玄关',     x0: 1.90, z0: 4.35, x1: 3.30, z1: 6.64, floor: 'stone', tint: 0xf0e6da },
  { id: 'kitchen', name: '厨房餐厅', x0: 3.30, z0: 0.00, x1: 6.64, z1: 2.70, floor: 'stone', tint: 0xfaf6f0 },
  { id: 'bedroom', name: '卧室',     x0: 3.30, z0: 2.70, x1: 6.64, z1: 6.64, floor: 'wood',  tint: 0xf7ece2 },
];

/* 墙：axis 是走向（x / z），at 是另一轴上的中心线（世界坐标）。
   外墙中心线 = 0.09 / 6.91；内隔墙落在共边上。
   out = { axis, dir } 是外墙的朝外方向，用来在相机绕到那一侧时把墙藏起来。 */
const WALLS = [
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
  // 客厅 / 厨房：1.15m 无门洞口（BRIEF 里 Originally 写的吧台放不下，改成洞口）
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
  // 玄关 / 卧室：走廊并入卧室后，这道墙补成 z 4.53–6.82 一整道，门开在靠南一段
  { axis: 'z', at: 3.48, from: 4.53, to: 6.82, t: PLAN.part, openings: [
    { from: 5.72, to: 6.52, bottom: 0, top: PLAN.doorTop, kind: 'open' },  // 卧室门洞
  ] },
];

const COLOR = {
  wall: 0xeee2d6,
  slab: 0x8d6b52,
  glass: 0xdfeffa,
  frame: 0xe8c48a,
  door: 0x7d6250,
  skin: 0xf3d9c6,
  accent: 0xb4506e,
  leg: 0x3a3340,
  hair: 0x3b2f3a,
  brass: 0xe8c48a,
};

const HOME = {
  pos: new THREE.Vector3(3.50, 13.20, 8.60),
  target: new THREE.Vector3(3.50, 0.30, 3.40),
  fov: 48,
};

/** 三个视角预设：1 俯视看户型 / 2 斜视看空间 / 3 站进客厅里看 */
const VIEWS = {
  plan:   { pos: new THREE.Vector3(3.50, 14.80, 4.30), target: new THREE.Vector3(3.50, 0.00, 3.60) },
  iso:    { pos: HOME.pos, target: HOME.target },
  inside: { pos: new THREE.Vector3(1.75, 1.55, 4.25), target: new THREE.Vector3(1.75, 1.15, 0.90) },
};

/* ---------------- 2. 报错兜底 ---------------- */

const el = {
  canvas: document.getElementById('scene'),
  loading: document.getElementById('loading'),
  error: document.getElementById('error-banner'),
  fps: document.getElementById('stat-fps'),
  draw: document.getElementById('stat-draw'),
  quality: document.getElementById('stat-quality'),
  clock: document.getElementById('time-clock'),
  phase: document.getElementById('time-phase'),
  slider: document.getElementById('time-slider'),
  auto: document.getElementById('time-auto'),
  presets: document.getElementById('time-presets'),
};

/**
 * 低画质判定：核数少、内存小、或者「触屏且短边很小的手机」。
 * `?quality=low|high` 可以强制覆盖，方便对比与录制。
 */
function detectLowQuality() {
  const forced = new URLSearchParams(location.search).get('quality');
  if (forced === 'low') return true;
  if (forced === 'high') return false;
  const cores = navigator.hardwareConcurrency || 4;
  const mem = navigator.deviceMemory || 8;
  const touch = (navigator.maxTouchPoints || 0) > 0;
  const shortSide = Math.min(screen.width, screen.height);
  return cores <= 4 || mem <= 4 || (touch && shortSide < 500);
}

function showError(text) {
  if (!el.error) return;
  el.error.hidden = false;
  el.error.textContent = text;
}

window.addEventListener('error', (e) => showError(`脚本错误：${e.message}`));
window.addEventListener('unhandledrejection', (e) => {
  const reason = e.reason;
  showError(`未处理的 Promise 拒绝：${reason?.message ?? String(reason)}`);
});

/* ---------------- 3. 场景搭建 ---------------- */

const TEX = getTextures();

const matWall = new THREE.MeshStandardMaterial({
  name: 'wall',
  color: COLOR.wall,
  map: TEX.wall.map,
  roughnessMap: TEX.wall.roughnessMap,
  normalMap: TEX.wall.normalMap,
  normalScale: new THREE.Vector2(0.25, 0.25),
  roughness: 0.96,
  metalness: 0,
});
const matFrame = new THREE.MeshStandardMaterial({ color: COLOR.frame, roughness: 0.38, metalness: 0.55 });
const matDoor = new THREE.MeshStandardMaterial({ color: COLOR.door, roughness: 0.62, metalness: 0.05 });
const matGlass = new THREE.MeshStandardMaterial({
  color: COLOR.glass, roughness: 0.06, metalness: 0,
  transparent: true, opacity: 0.20, side: THREE.DoubleSide, depthWrite: false,
});
const matSlab = new THREE.MeshStandardMaterial({ color: COLOR.slab, roughness: 0.9 });

const floorMats = new Map();
/** 地面材质按「铺法 + 色偏」缓存，同一种铺法只建一次材质 */
function floorMat(kind, tint) {
  const key = `${kind}|${tint}`;
  let m = floorMats.get(key);
  if (!m) {
    const set = kind === 'wood' ? TEX.wood : TEX.stone;
    m = new THREE.MeshStandardMaterial({
      name: `floor:${kind}`,
      color: tint,
      map: set.map,
      roughnessMap: set.roughnessMap,
      normalMap: set.normalMap,
      normalScale: new THREE.Vector2(0.5, 0.5),
      roughness: 1,
      metalness: 0.02,
    });
    floorMats.set(key, m);
  }
  return m;
}

/** 统一的盒子工厂：负责投影/受影，省掉每个调用点重复三行 */
function box(parent, w, h, d, mat, x, y, z, name) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  if (name) mesh.name = name;
  parent.add(mesh);
  return mesh;
}

/** 沿墙走向的盒子：axis='x' 时宽=len，axis='z' 时深=len */
function wallBox(parent, axis, at, u0, u1, y0, y1, depth, mat, name) {
  const len = u1 - u0;
  const hh = y1 - y0;
  if (len <= 0.002 || hh <= 0.002) return null;
  const w = axis === 'x' ? len : depth;
  const d = axis === 'x' ? depth : len;
  const x = axis === 'x' ? (u0 + u1) / 2 : at;
  const z = axis === 'x' ? at : (u0 + u1) / 2;
  return box(parent, w, hh, d, mat, x, (y0 + y1) / 2, z, name);
}

/** 地面：结构底板 + 每个房间一块薄色块，色块边缘藏在墙根下 */
function buildFloors(scene) {
  const g = new THREE.Group();
  g.name = 'floors';

  const slab = new THREE.Mesh(new THREE.BoxGeometry(PLAN.outer, 0.18, PLAN.outer), matSlab);
  slab.position.set(PLAN.outer / 2, -0.09, PLAN.outer / 2);
  slab.receiveShadow = true;
  slab.name = 'floor:slab';
  g.add(slab);

  for (const r of ROOMS) {
    const w = r.x1 - r.x0;
    const d = r.z1 - r.z0;
    const patch = new THREE.Mesh(new THREE.PlaneGeometry(w, d), floorMat(r.floor, r.tint));
    patch.rotation.x = -Math.PI / 2;
    patch.position.set(r.x0 + O + w / 2, 0.002, r.z0 + O + d / 2);
    patch.receiveShadow = true;
    patch.name = `floor:${r.id}`;
    g.add(patch);
  }

  // 户外地面：让窗外有落点，不然视线会直接切到天空
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(52, 48),
    new THREE.MeshStandardMaterial({ color: 0x8b9b84, roughness: 1 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(PLAN.outer / 2, -0.16, PLAN.outer / 2);
  ground.name = 'ground:outside';
  g.add(ground);

  scene.add(g);
  return g;
}

/** 单个门洞/窗洞里该有的东西：框料、玻璃、门扇 */
function dressOpening(parent, spec, o) {
  const { axis, at, t } = spec;
  const width = o.to - o.from;
  const height = o.top - o.bottom;
  const ft = 0.05;                                  // 框料宽度
  const depth = t + 0.05;                           // 框料比墙略厚，有立体感

  if (o.kind === 'open') return;                    // 纯洞口，什么都不加

  if (o.kind === 'glass') {
    wallBox(parent, axis, at, o.from, o.to, o.bottom, o.bottom + ft, depth, matFrame);
    wallBox(parent, axis, at, o.from, o.to, o.top - ft, o.top, depth, matFrame);
    wallBox(parent, axis, at, o.from, o.from + ft, o.bottom, o.top, depth, matFrame);
    wallBox(parent, axis, at, o.to - ft, o.to, o.bottom, o.top, depth, matFrame);

    const n = o.mullions ?? 0;
    for (let i = 1; i <= n; i++) {
      const u = o.from + (width * i) / (n + 1);
      wallBox(parent, axis, at, u - ft / 2, u + ft / 2, o.bottom, o.top, depth, matFrame);
    }

    if (o.noGlass) return;

    const gw = width - ft * 2;
    const gh = height - ft * 2;
    if (gw <= 0.02 || gh <= 0.02) return;
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(gw, gh), matGlass);
    const cu = o.from + width / 2;
    const cy = (o.bottom + o.top) / 2;
    glass.position.set(axis === 'x' ? cu : at, cy, axis === 'x' ? at : cu);
    if (axis === 'z') glass.rotation.y = Math.PI / 2;
    glass.renderOrder = 2;
    glass.name = 'glass';
    parent.add(glass);
    return;
  }

  if (o.kind === 'door') {
    const ph = height - 0.02;
    const panel = wallBox(parent, axis, at, o.from + 0.015, o.to - 0.015, o.bottom, o.bottom + ph, 0.05, matDoor, 'door:panel');
    if (!panel) return;
    const side = o.side ?? 1;
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.035, 12, 10), matFrame);
    const ku = o.to - 0.12;
    const ky = 1.02;
    if (axis === 'x') knob.position.set(ku, ky, at + side * (t / 2 + 0.055));
    else knob.position.set(at + side * (t / 2 + 0.055), ky, ku);
    knob.name = 'door:knob';
    parent.add(knob);
  }
}

/** 一面墙：把 from..to 切成若干实心段，再补上窗台/过梁，最后装饰洞口 */
function buildWall(scene, spec) {
  const g = new THREE.Group();
  g.name = `wall:${spec.axis}@${spec.at}`;
  const { axis, at, t, from, to } = spec;
  const ops = [...(spec.openings ?? [])].sort((a, b) => a.from - b.from);

  let cursor = from;
  for (const o of ops) {
    wallBox(g, axis, at, cursor, o.from, 0, H, t, matWall);
    if (o.bottom > 0.002) wallBox(g, axis, at, o.from, o.to, 0, o.bottom, t, matWall);
    if (o.top < H - 0.002) wallBox(g, axis, at, o.from, o.to, o.top, H, t, matWall);
    dressOpening(g, spec, o);
    cursor = Math.max(cursor, o.to);
  }
  wallBox(g, axis, at, cursor, to, 0, H, t, matWall);

  scene.add(g);
  return g;
}

/** 房间名标签：Sprite 永远朝向相机，看平面图时很有用（L 键切换） */
function makeLabel(text) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.font = '600 58px system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(18, 12, 8, 0.7)';
  ctx.shadowBlur = 14;
  ctx.fillStyle = 'rgba(255, 248, 240, 0.96)';
  ctx.fillText(text, 256, 68);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: tex, transparent: true, depthTest: false, depthWrite: false,
  }));
  sprite.scale.set(1.15, 0.29, 1);
  sprite.renderOrder = 10;
  return sprite;
}

function buildLabels(scene) {
  const g = new THREE.Group();
  g.name = 'labels';
  for (const r of ROOMS) {
    const s = makeLabel(r.name);
    s.position.set(r.x0 + O + (r.x1 - r.x0) / 2, 2.36, r.z0 + O + (r.z1 - r.z0) / 2);
    s.name = `label:${r.id}`;
    g.add(s);
  }
  scene.add(g);
  return g;
}

/** 天空穹顶：程序化竖向渐变，不依赖任何图片 */
/** 占位角色：胶囊躯干 + 球头 + 四段肢体。VRM 到位后由 character/proxy.js 整体替换 */
function buildCharacter(scene) {
  const g = new THREE.Group();
  g.name = 'character';

  const matSkin = new THREE.MeshStandardMaterial({ color: COLOR.skin, roughness: 0.72 });
  const matBody = new THREE.MeshStandardMaterial({ color: COLOR.accent, roughness: 0.62 });
  const matLeg = new THREE.MeshStandardMaterial({ color: COLOR.leg, roughness: 0.82 });
  const matHair = new THREE.MeshStandardMaterial({ color: COLOR.hair, roughness: 0.55 });
  const matBrass = new THREE.MeshStandardMaterial({ color: COLOR.brass, roughness: 0.3, metalness: 0.7 });

  const part = (geo, mat, x, y, z, name) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.name = name;
    g.add(m);
    return m;
  };

  part(new THREE.CapsuleGeometry(0.085, 0.50, 6, 12), matLeg, -0.085, 0.34, 0, 'leg.l');
  part(new THREE.CapsuleGeometry(0.085, 0.50, 6, 12), matLeg, 0.085, 0.34, 0, 'leg.r');
  part(new THREE.CapsuleGeometry(0.170, 0.34, 8, 16), matBody, 0, 1.02, 0, 'torso');
  part(new THREE.CapsuleGeometry(0.055, 0.40, 6, 10), matSkin, -0.245, 1.00, 0, 'arm.l');
  part(new THREE.CapsuleGeometry(0.055, 0.40, 6, 10), matSkin, 0.245, 1.00, 0, 'arm.r');
  part(new THREE.SphereGeometry(0.135, 20, 16), matSkin, 0, 1.50, 0, 'head');
  part(
    new THREE.SphereGeometry(0.145, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.56),
    matHair, 0, 1.50, 0, 'hair',
  );
  part(new THREE.CylinderGeometry(0.175, 0.175, 0.05, 20), matBrass, 0, 0.88, 0, 'belt');

  // 脚下的定位环：告诉用户「这是可互动的角色占位」
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.24, 0.31, 32),
    new THREE.MeshBasicMaterial({ color: COLOR.brass, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.008;
  ring.name = 'char:ring';
  g.add(ring);

  // 卧室门内的走道：床尾以南、书桌以西的空地
  g.position.set(4.90, 0, 5.35);
  scene.add(g);
  return g;
}

/* ---------------- 4. 启动 ---------------- */

function boot() {
  const renderer = new THREE.WebGLRenderer({
    canvas: el.canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xdfe9f2);

  const camera = new THREE.PerspectiveCamera(HOME.fov, 1, 0.1, 200);
  camera.position.copy(HOME.pos);

  /* ── 灯光：天光/太阳/补光由时间驱动，室内灯由 room-lights 管 ── */
  const hemi = new THREE.HemisphereLight(0xdfeaff, 0x9d8266, 0.35);
  hemi.name = 'light:hemi';
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xfff2de, 1.7);
  sun.position.set(1.6, 14.0, -7.2);
  sun.target.position.set(3.5, 0, 3.6);
  sun.castShadow = true;
  // 画质优先：2048 的阴影贴图，窗棂投在地板上的影子不会糊成一团
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -8.5;
  sun.shadow.camera.right = 8.5;
  sun.shadow.camera.top = 8.5;
  sun.shadow.camera.bottom = -8.5;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 60;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.03;
  sun.name = 'light:sun';
  scene.add(sun, sun.target);

  // 天光从南侧回弹：不投影，只负责把背光面从死黑里捞出来
  const bounce = new THREE.DirectionalLight(0xbcd2e8, 0.30);
  bounce.position.set(4.5, 6.0, 16.0);
  bounce.target.position.set(3.5, 1.0, 3.5);
  bounce.name = 'light:bounce';
  scene.add(bounce, bounce.target);

  const roomLights = createRoomLights(scene);

  /* ── 时间：默认 09:30，自动走完一天需要 10 分钟 ── */
  const params = new URLSearchParams(location.search);
  const wantedHour = Number.parseFloat(params.get('time') ?? '');
  const time = {
    hours: Number.isFinite(wantedHour) ? wrapHours(wantedHour) : 9.5,
    auto: params.get('auto') !== '0',
    speed: 24 / 600,
  };
  let sunState = sample(time.hours);

  /* ── 画质 ── */
  let low = detectLowQuality();
  const applyQuality = (isLow, recompile = false) => {
    low = isLow;
    renderer.shadowMap.enabled = !isLow;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isLow ? 1 : 2));
    sun.castShadow = !isLow && sunState.sunIntensity > 0.05;
    roomLights.setQuality(isLow);
    if (el.quality) el.quality.textContent = isLow ? '低画质' : '高画质';
    if (recompile) {
      scene.traverse((o) => {
        if (o.isMesh && o.material) o.material.needsUpdate = true;
      });
    }
  };

  /* ── 世界 ── */
  buildFloors(scene);
  mergeByMaterial(scene.getObjectByName('floors'));
  applyUVByMaterial(scene.getObjectByName('floors'));
  const sky = createSky(scene);

  const exteriors = [];
  const interiorWalls = new THREE.Group();
  interiorWalls.name = 'walls:interior';
  for (const spec of WALLS) {
    if (spec.out) {
      const g = buildWall(scene, spec);
      mergeByMaterial(g);
      applyUVByMaterial(g);
      exteriors.push({ group: g, axis: spec.out.axis, dir: spec.out.dir, at: spec.at });
    } else {
      buildWall(interiorWalls, spec);
    }
  }
  scene.add(interiorWalls);
  mergeByMaterial(interiorWalls);
  applyUVByMaterial(interiorWalls);

  setAnisotropy(renderer.capabilities.getMaxAnisotropy());

  const furniture = buildFurniture(scene, { low });
  buildLabels(scene);
  buildCharacter(scene);
  applyQuality(low);

  /* ── 时间 → 光照 ── */
  const sunDir = new THREE.Vector3();
  let clockText = '';

  function syncTimeUi(st) {
    const text = formatClock(st.hours);
    if (text !== clockText) {
      clockText = text;
      if (el.clock) el.clock.textContent = text;
      if (el.phase) el.phase.textContent = phaseName(st.hours);
    }
    if (el.slider && Math.abs(Number(el.slider.value) - st.hours) > 0.0005) {
      el.slider.value = String(st.hours);
    }
    if (el.auto) {
      el.auto.dataset.on = time.auto ? '1' : '0';
      el.auto.textContent = time.auto ? '自动' : '暂停';
    }
  }

  function applyTime(hours, syncUi = true) {
    time.hours = wrapHours(hours);
    const st = sample(time.hours);
    sunState = st;

    sun.color.setHex(st.sunColor);
    sun.intensity = st.sunIntensity;
    sunDir.set(st.dir[0], st.dir[1], st.dir[2]);
    sun.position.set(3.5 + sunDir.x * 26, sunDir.y * 26, 3.6 + sunDir.z * 26);
    // 夜里关掉投影通道：省下来的开销刚好抵掉几盏室内灯
    sun.castShadow = !low && st.sunIntensity > 0.05;

    hemi.color.setHex(st.hemiSky);
    hemi.groundColor.setHex(st.hemiGround);
    hemi.intensity = st.hemiIntensity;
    bounce.intensity = st.bounceIntensity;
    renderer.toneMappingExposure = st.exposure;

    sky.setState(st);
    roomLights.setLevel(st.lamp);
    scene.background.setHex(st.sky.mid);

    if (syncUi) syncTimeUi(st);
  }

  el.slider?.addEventListener('input', () => {
    time.auto = false;
    applyTime(Number.parseFloat(el.slider.value));
  });
  el.presets?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-hour]');
    if (!btn) return;
    time.auto = false;
    applyTime(Number.parseFloat(btn.dataset.hour));
  });
  el.auto?.addEventListener('click', () => {
    time.auto = !time.auto;
    syncTimeUi(sunState);
  });

  applyTime(time.hours);

  // 相机绕到哪一侧，就把那一侧的外墙收起来。不这么做的话，
  // 近处 2.75m 高的墙会把这个房间的地面完全挡住（房间进深只有 2.3~3.3m）。
  function updateExteriorWalls() {
    for (const w of exteriors) {
      const p = camera.position[w.axis];
      const outside = (p - w.at) * w.dir > 0.02;
      w.group.visible = !outside;
    }
  }

  /* ── 相机控制 ── */
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(HOME.target);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 3.2;
  controls.maxDistance = 44;
  controls.minPolarAngle = 0.03;
  controls.maxPolarAngle = Math.PI * 0.495;   // 不钻到地面以下
  controls.zoomToCursor = true;
  controls.screenSpacePanning = true;
  controls.rotateSpeed = 0.85;
  controls.panSpeed = 0.8;
  controls.zoomSpeed = 0.9;
  controls.update();

  el.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  // 平移时把注视点夹在房子附近，避免「飘到看不见房子」
  const clampTarget = () => {
    const t = controls.target;
    t.x = THREE.MathUtils.clamp(t.x, -1.5, 8.5);
    t.z = THREE.MathUtils.clamp(t.z, -1.5, 8.5);
    t.y = THREE.MathUtils.clamp(t.y, 0.15, 3.2);
  };

  const labels = scene.getObjectByName('labels');
  let labelsOn = true;
  let atHome = true;

  const setView = (v, home = false) => {
    camera.position.copy(v.pos);
    controls.target.copy(v.target);
    atHome = home;
    controls.update();
  };

  /**
   * 竖屏窄画幅下把机位往后拉，保证整栋房子都在画面里。
   * 桌面宽画幅不动（HOME 的机位是照着宽画幅调的）。
   * 4.6 是这栋 7×7 房子在 45° 方位角下的投影半宽，留一点边。
   */
  const HOME_DIR = HOME.pos.clone().sub(HOME.target).normalize();
  const HOME_DIST = HOME.pos.distanceTo(HOME.target);
  const fitHomeDistance = () => {
    const vFov = THREE.MathUtils.degToRad(camera.fov);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * camera.aspect);
    return Math.min(Math.max(HOME_DIST, 4.6 / Math.tan(hFov / 2)), 40);
  };
  const applyHome = () => {
    camera.position.copy(HOME.target).addScaledVector(HOME_DIR, fitHomeDistance());
    controls.target.copy(HOME.target);
  };

  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === '1') setView(VIEWS.plan);
    if (k === '2' || k === 'r') { applyHome(); atHome = true; controls.update(); }
    if (k === '3') setView(VIEWS.inside);
    if (k === 'l') {
      labelsOn = !labelsOn;
      if (labels) labels.visible = labelsOn;
    }
    if (k === 'q') applyQuality(!low, true);
    if (k === 't') {
      time.auto = !time.auto;
      syncTimeUi(sunState);
    }
    if (k === ',' || k === '<') applyTime(time.hours - 0.5);
    if (k === '.' || k === '>') applyTime(time.hours + 0.5);
  });

  controls.addEventListener('start', () => { atHome = false; });

  /* ── 尺寸 ── */
  const resize = () => {
    const w = window.innerWidth || 1;
    const h = window.innerHeight || 1;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, low ? 1 : 2));
    renderer.setSize(w, h, false);
    if (atHome) applyHome();
  };
  resize();
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', resize);
  window.visualViewport?.addEventListener('resize', resize);

  /* ── 主循环 ── */
  let last = performance.now();
  let frames = 0;
  let acc = 0;

  function tick(now) {
    const dt = Math.min(now - last, 200) / 1000;
    last = now;
    acc += dt;
    frames += 1;
    if (acc >= 0.5) {
      if (el.fps) el.fps.textContent = String(Math.round(frames / acc));
      if (el.draw) el.draw.textContent = String(renderer.info.render.calls);
      acc = 0;
      frames = 0;
    }

    clampTarget();
    updateExteriorWalls();
    if (time.auto) applyTime(time.hours + dt * time.speed);
    sky.update(dt);
    controls.update();
    renderer.render(scene, camera);
    requestAnimationFrame(tick);
  }

  updateExteriorWalls();
  renderer.render(scene, camera);
  if (el.loading) {
    el.loading.classList.add('gone');
    setTimeout(() => el.loading?.remove(), 400);
  }
  requestAnimationFrame(tick);

  // 调试/自检入口：方便在控制台或自动化里读取状态
  window.__ROOM3D__ = {
    ready: true,
    THREE,
    scene, camera, renderer, controls,
    rooms: ROOMS,
    furniture,
    quality: () => (low ? 'low' : 'high'),
    time: {
      get hours() { return time.hours; },
      get auto() { return time.auto; },
      set: (h) => applyTime(h),
      state: () => sunState,
    },
    sky,
    textures: TEX,
    lights: roomLights.lamps.map((l) => l.light),
    stats: () => ({
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      textures: renderer.info.memory.textures,
      geometries: renderer.info.memory.geometries,
    }),
  };
}

try {
  boot();
} catch (err) {
  console.error(err);
  showError(`初始化失败：${err?.message ?? String(err)}`);
}

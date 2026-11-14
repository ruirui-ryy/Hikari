/* ============================================================
   家具用的共享材质、几何小工具、按材质合并
   ------------------------------------------------------------
   原则：
     1. 所有家具共用这里的材质实例，合并时才能一个材质一个 draw call；
     2. 尺寸全部用米，y 一律传「底面高度」，堆叠时不用算中心；
     3. 合并只保留材质的区别，所以别再给单件家具换颜色。
   ============================================================ */

import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { getTextures } from '../textures/procedural.js';

/* ---------------- 材质 ---------------- */

const std = (name, color, roughness, metalness = 0) =>
  new THREE.MeshStandardMaterial({ name, color, roughness, metalness });

const FAB = getTextures().fabric;
/** 布料：颜色贴图只是浅灰的织物底，真正的细节在法线和粗糙度上 */
const cloth = (name, color) => new THREE.MeshStandardMaterial({
  name,
  color,
  map: FAB.map,
  roughnessMap: FAB.roughnessMap,
  normalMap: FAB.normalMap,
  normalScale: new THREE.Vector2(0.38, 0.38),
  roughness: 1,
  metalness: 0,
});

const GRAIN = getTextures().grain;
/** 实木：一张中性木纹贴图喂三种木色，靠 color 区分深浅 */
const timber = (name, color, roughness) => new THREE.MeshStandardMaterial({
  name,
  color,
  map: GRAIN.map,
  roughnessMap: GRAIN.roughnessMap,
  normalMap: GRAIN.normalMap,
  normalScale: new THREE.Vector2(0.55, 0.55),
  roughness,
  metalness: 0,
});

/** 床品：linen / velvet / quilt 三套床用织物，同一个工厂 */
const bedding = (name, color, set, normal, roughness = 1) => new THREE.MeshStandardMaterial({
  name,
  color,
  map: set.map,
  roughnessMap: set.roughnessMap,
  normalMap: set.normalMap,
  normalScale: new THREE.Vector2(normal, normal),
  roughness,
  metalness: 0,
});

const LINEN = getTextures().linen;
const VELVET = getTextures().velvet;
const QUILT = getTextures().quilt;
const RUG = getTextures().rug;

export const MAT = {
  wood:      timber('wood', 0xa96b40, 0.92),
  woodDark:  timber('woodDark', 0x7c4b30, 0.96),
  woodPale:  timber('woodPale', 0xc08a5c, 0.9),
  brass:     std('brass', 0xe8c48a, 0.30, 0.72),
  cream:     std('cream', 0xf2e6da, 0.94),
  cream2:    std('cream2', 0xfbf4ec, 0.90),
  fabric:    cloth('fabric', 0xe9ded1),
  fabricRose: cloth('fabric:rose', 0xb4506e),
  sheet:     bedding('sheet', 0xf8f3ec, LINEN, 0.3),
  pillow:    bedding('pillow', 0xfcf7f1, LINEN, 0.34),
  duvet:     bedding('duvet', 0xefe4d4, QUILT, 0.85),
  throw:     bedding('throw', 0xb4506e, VELVET, 0.55),
  cushion:   bedding('cushion', 0x8c3c56, VELVET, 0.55),
  /** 罗盘地毯：图案直接画进贴图，所以不进 UV_SCALE（保留圆盘自带的 0..1） */
  rug:       bedding('rug', 0xffffff, RUG, 0.45),
  rugEdge:   std('rugEdge', 0xd9b3a8, 0.95),
  rose:      std('rose', 0xb4506e, 0.86),
  roseDeep:  std('roseDeep', 0x8c3c56, 0.86),
  ceramic:   std('ceramic', 0xf8f5f0, 0.22),
  metal:     std('metal', 0xd7dde0, 0.40, 0.35),
  dark:      std('dark', 0x35303a, 0.62, 0.25),
  glass:     new THREE.MeshStandardMaterial({
    name: 'glass', color: 0xdfefff, roughness: 0.06, metalness: 0,
    transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide,
  }),
  mirror:    std('mirror', 0xe4eef6, 0.14, 0.12),
  leaf:      std('leaf', 0x4f8a45, 0.82),
  leafDark:  std('leafDark', 0x376b3c, 0.84),
  soil:      std('soil', 0x4a382c, 0.95),
  screen:    std('screen', 0x131922, 0.14, 0.35),
  glow:      new THREE.MeshStandardMaterial({
    name: 'glow', color: 0xffe9c9, roughness: 0.5,
    emissive: 0xffc487, emissiveIntensity: 0.85,
  }),
  bookA:     std('bookA', 0x8d3b4f, 0.78),
  bookB:     std('bookB', 0x3d5a80, 0.78),
  bookC:     std('bookC', 0x6b4a7a, 0.78),
  bookD:     std('bookD', 0xb4803f, 0.78),
  bookE:     std('bookE', 0x4a6b52, 0.78),
};

/* ---------------- 几何小工具 ---------------- */

/** 盒子：x/z 是中心，y 是底面 */
export function bx(parent, w, h, d, mat, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y + h / 2, z);
  return shadowed(parent, m);
}

/**
 * 圆角盒。床垫、被子、枕头这类「软」的东西必须用它 ——
 * 直角盒子在光下一眼就是纸箱，圆角半径 3–7cm 就能读成布。
 * RoundedBoxGeometry 是非索引的，用 mergeVertices 转回索引，
 * 否则和 BoxGeometry 混在一起会让 mergeGeometries 失败。
 */
export function rbox(parent, w, h, d, r, mat, x, y, z, seg = 3) {
  const radius = Math.min(r, Math.min(w, h, d) / 2 - 1e-4);
  const geo = mergeVertices(new RoundedBoxGeometry(w, h, d, seg, radius));
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y + h / 2, z);
  return shadowed(parent, m);
}

/** 圆柱 / 圆台：y 是底面 */
export function cy(parent, rTop, rBot, h, mat, x, y, z, seg = 12) {  const m = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, h, seg), mat);
  m.position.set(x, y + h / 2, z);
  return shadowed(parent, m);
}

/** 球：y 是球心高度 */
export function sp(parent, r, mat, x, yCenter, z, seg = 12) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, seg, Math.max(6, seg - 4)), mat);
  m.position.set(x, yCenter, z);
  return shadowed(parent, m);
}

/** 圆环：默认平躺在水平面，y 是环心高度 */
export function ring(parent, rIn, rOut, mat, x, y, z, seg = 40) {
  const m = new THREE.Mesh(new THREE.RingGeometry(rIn, rOut, seg), mat);
  m.rotation.x = -Math.PI / 2;
  m.position.set(x, y, z);
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

/** 平躺的圆环（有厚度的那种，用于椅背、把手等截面） */
export function torus(parent, r, tube, mat, x, yCenter, z, seg = 20, arc = Math.PI * 2) {
  const m = new THREE.Mesh(new THREE.TorusGeometry(r, tube, 6, seg, arc), mat);
  m.rotation.x = -Math.PI / 2;
  m.position.set(x, yCenter, z);
  return shadowed(parent, m);
}

/** 圆锥：apex 朝 +y，y 是底面 */
export function cone(parent, r, h, mat, x, y, z, seg = 8) {
  const m = new THREE.Mesh(new THREE.ConeGeometry(r, h, seg), mat);
  m.position.set(x, y + h / 2, z);
  return shadowed(parent, m);
}

function shadowed(parent, mesh) {
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

/* ---------------- 合并 ---------------- */

/**
 * 把一个 group 里的所有 mesh 按材质合并。
 * 墙体和家具都靠它把 draw call 压下来：一个材质 = 一个 mesh。
 */
export function mergeByMaterial(root) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const local = new THREE.Matrix4();
  const meshes = [];
  root.traverse((o) => { if (o.isMesh) meshes.push(o); });
  if (!meshes.length) return root;

  const buckets = new Map();
  for (const m of meshes) {
    local.multiplyMatrices(inv, m.matrixWorld);
    const geo = m.geometry.clone().applyMatrix4(local);
    let b = buckets.get(m.material);
    if (!b) {
      b = { geos: [], cast: false, recv: false, order: m.renderOrder };
      buckets.set(m.material, b);
    }
    b.geos.push(geo);
    b.cast ||= m.castShadow;
    b.recv ||= m.receiveShadow;
  }

  for (const m of meshes) m.parent?.remove(m);

  for (const [mat, b] of buckets) {
    const merged = b.geos.length === 1 ? b.geos[0] : mergeGeometries(b.geos);
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = b.cast;
    mesh.receiveShadow = b.recv;
    mesh.renderOrder = b.order;
    mesh.name = `merged:${mat.name || mat.type}`;
    root.add(mesh);
  }
  return root;
}

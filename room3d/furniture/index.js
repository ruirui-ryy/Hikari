/* ============================================================
   把 layout.js 的数据变成场景里的家具
   ------------------------------------------------------------
   流程：逐件建 group → 冻结到世界坐标 → 全部挂到同一个 root →
   按材质合并一次。合并后整屋家具只剩「材质数」个 draw call。

   合并会丢掉「一件家具 = 一个 mesh」的对应关系，所以另外返回
   pieces 元数据（含世界 AABB），后面做点击/拖拽时按它拾取。
   ============================================================ */

import * as THREE from 'three';
import { PIECES } from './layout.js';
import { BUILDERS } from './pieces.js';
import { mergeByMaterial } from './lib.js';
import { applyUVByMaterial } from '../textures/procedural.js';

/* face = 家具「背面」朝向哪面墙。规范建模是背面朝 -z（n），其余靠 Y 旋转。
   n=0、s=π、e=-π/2、w=+π/2 —— e/w 时局部 x/z 尺寸要互换。 */
const ROT = { n: 0, s: Math.PI, e: -Math.PI / 2, w: Math.PI / 2 };

/* 防 z-fighting 的微位移：地面板块在 y=0.002，落地件底面原本也在 y=0，
   远处两者几乎共面会闪；整体抬高 4mm 让它们彻底分开。 */
const LIFT = 0.004;

export function buildFurniture(scene, { low = false } = {}) {
  const root = new THREE.Group();
  root.name = 'furniture';

  const pieces = [];
  const warnings = [];
  const frozen = new THREE.Matrix4();

  for (const p of PIECES) {
    const builder = BUILDERS[p.kind];
    if (!builder) {
      warnings.push(`没有 ${p.kind} 的 builder（${p.id}）`);
      continue;
    }
    const face = p.face ?? 'n';
    const swap = face === 'e' || face === 'w';
    const L = { w: swap ? p.d : p.w, d: swap ? p.w : p.d, h: p.h };

    const g = new THREE.Group();
    g.name = `piece:${p.id}`;
    const y0 = (p.y0 ?? 0) + LIFT;
    g.position.set(p.x, y0, p.z);
    g.rotation.y = ROT[face];
    builder(g, p, L, low);

    g.updateMatrixWorld(true);
    frozen.copy(g.matrixWorld);
    for (const child of [...g.children]) {
      child.applyMatrix4(frozen);
      root.add(child);
    }

    // 世界 AABB（90° 旋转只换轴，不换尺寸）
    pieces.push({
      id: p.id,
      kind: p.kind,
      room: p.room,
      face: p.face ?? 'n',
      w: p.w,
      d: p.d,
      h: p.h,
      x0: p.x - p.w / 2,
      x1: p.x + p.w / 2,
      z0: p.z - p.d / 2,
      z1: p.z + p.d / 2,
      y0,
      y1: y0 + p.h,
    });
  }

  mergeByMaterial(root);
  // 合并后再补 UV：此时几何已经是世界坐标，布料的经纬密度才能一致
  applyUVByMaterial(root);
  scene.add(root);
  if (warnings.length) console.warn('[furniture]', warnings.join('；'));

  return { root, pieces, warnings };
}

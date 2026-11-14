import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * 窗外世界：天空穹顶、星星、太阳圆盘、远景悬浮塔、塔顶光环。
 *
 * 全部是几何 + 材质，没有一张图片。天空用 4×256 的画布渐变贴到球内壁，
 * 只有色板真的变了才重画（时间滑块拖动时也不会每帧重画）。
 */

const CENTER = new THREE.Vector3(3.5, 0, 3.5);
const DOME_R = 64;

const hex = (n) => `#${n.toString(16).padStart(6, '0')}`;

function shade(n, f) {
  const r = Math.min(255, Math.round(((n >> 16) & 255) * f));
  const g = Math.min(255, Math.round(((n >> 8) & 255) * f));
  const b = Math.min(255, Math.round((n & 255) * f));
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

function buildTowers() {
  const parts = [];
  const box = (w, h, d, x, z, rot = 0) => {
    const geo = new THREE.BoxGeometry(w, h, d);
    geo.translate(0, h / 2, 0);
    geo.rotateY(rot);
    geo.translate(x, -0.16, z);
    return geo;
  };
  const spire = (r, h, x, z) => {
    const geo = new THREE.CylinderGeometry(r * 0.35, r, h, 6);
    geo.translate(0, h / 2, 0);
    geo.translate(x, -0.16, z);
    return geo;
  };

  // 手放的一圈塔，不随机，保证每次刷新构图一致
  const specs = [
    [3.2, 26, 3.0, -18.5, -24.0, 0.22],
    [2.4, 17, 2.4, -27.5, -14.0, 0.0],
    [4.0, 34, 3.6, -12.0, -34.5, 0.5],
    [2.8, 21, 2.6, 6.5, -30.0, 0.3],
    [3.4, 12, 3.2, 18.0, -22.0, 0.0],
    [2.2, 30, 2.2, 25.5, -9.0, 0.4],
    [3.6, 19, 3.0, 28.0, 8.0, 0.1],
    [2.6, 27, 2.4, 15.0, 26.0, 0.35],
    [3.0, 14, 3.0, -6.0, 30.0, 0.0],
    [2.4, 23, 2.2, -22.0, 20.0, 0.25],
  ];
  for (const [w, h, d, x, z, rot] of specs) {
    parts.push(box(w, h, d, x, z, rot));
    if (h > 24) parts.push(spire(w * 0.5, 6, x, z));
  }
  return { geo: mergeGeometries(parts), specs };
}

function buildTowerWindows(specs) {
  const pts = [];
  for (const [w, h, d, x, z, rot] of specs) {
    const rows = Math.floor(h / 2.2);
    const cols = Math.max(2, Math.round(w * 2));
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        if (Math.random() < 0.45) continue;
        const lx = (c / (cols - 1) - 0.5) * (w * 0.78);
        const ly = 1.4 + r * 2.2;
        // 四个立面都撒一遍，转到哪个角度都能看到灯
        for (let face = 0; face < 4; face += 1) {
          const a = rot + (face * Math.PI) / 2;
          const off = face % 2 === 0 ? d / 2 + 0.02 : w / 2 + 0.02;
          const px = face % 2 === 0 ? lx : (face === 1 ? off : -off);
          const pz = face % 2 === 0 ? (face === 0 ? off : -off) : lx;
          const cx = x + px * Math.cos(a) - pz * Math.sin(a);
          const cz = z + px * Math.sin(a) + pz * Math.cos(a);
          pts.push(cx, ly, cz);
        }
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  return geo;
}

export function createSky(scene) {
  /* ── 天空穹顶 ── */
  const canvas = document.createElement('canvas');
  canvas.width = 4;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;

  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(DOME_R, 32, 20),
    new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false, depthWrite: false }),
  );
  dome.position.copy(CENTER);
  dome.name = 'sky:dome';
  scene.add(dome);

  let paintedKey = '';
  function paint(sky) {
    const key = `${sky.top}/${sky.mid}/${sky.low}`;
    if (key === paintedKey) return;
    paintedKey = key;
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0.0, hex(sky.top));
    g.addColorStop(0.44, hex(sky.mid));
    g.addColorStop(0.5, hex(sky.low));
    g.addColorStop(0.58, shade(sky.low, 0.66));
    g.addColorStop(1.0, shade(sky.mid, 0.22));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 4, 256);
    tex.needsUpdate = true;
  }

  /* ── 星星 ── */
  const starCount = 680;
  const starPos = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i += 1) {
    const u = Math.random() * Math.PI * 2;
    const v = Math.pow(Math.random(), 0.7) * Math.PI * 0.48;
    const r = DOME_R - 3;
    starPos[i * 3] = CENTER.x + Math.cos(u) * Math.cos(v) * r;
    starPos[i * 3 + 1] = Math.sin(v) * r;
    starPos[i * 3 + 2] = CENTER.z + Math.sin(u) * Math.cos(v) * r;
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  const starMat = new THREE.PointsMaterial({
    color: 0xfdf6e6,
    size: 0.7,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const stars = new THREE.Points(starGeo, starMat);
  stars.name = 'sky:stars';
  scene.add(stars);

  /* ── 太阳圆盘（挂在天空里，只是视觉参照） ── */
  const sunDiscMat = new THREE.MeshBasicMaterial({ color: 0xfff3d6, transparent: true, opacity: 0.9, fog: false });
  const sunDisc = new THREE.Mesh(new THREE.SphereGeometry(1.7, 16, 12), sunDiscMat);
  sunDisc.name = 'sky:sun';
  scene.add(sunDisc);

  /* ── 远景悬浮塔 ── */
  const { geo: towerGeo, specs } = buildTowers();
  const towerMat = new THREE.MeshBasicMaterial({ color: 0x5b6f86 });
  const towers = new THREE.Mesh(towerGeo, towerMat);
  towers.name = 'sky:towers';
  scene.add(towers);

  const windowMat = new THREE.PointsMaterial({
    color: 0xffd79a,
    size: 0.5,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const towerWindows = new THREE.Points(buildTowerWindows(specs), windowMat);
  towerWindows.name = 'sky:tower-windows';
  scene.add(towerWindows);

  /* ── 塔顶光环 ── */
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xe8c48a, transparent: true, opacity: 0.5, fog: false });
  const rings = [
    new THREE.Mesh(new THREE.TorusGeometry(4.2, 0.09, 8, 48), ringMat),
    new THREE.Mesh(new THREE.TorusGeometry(6.8, 0.07, 8, 56), ringMat),
  ];
  rings[0].position.set(-12.0, 36.0, -34.5);
  rings[1].position.set(-12.0, 40.5, -34.5);
  rings[0].rotation.x = Math.PI / 2 - 0.16;
  rings[1].rotation.x = Math.PI / 2 + 0.1;
  for (const r of rings) {
    r.name = 'sky:halo';
    scene.add(r);
  }

  // 户外地面由 buildFloors 建，创建顺序在本模块之后，所以延迟到第一次 setState 再取
  let groundMat = null;

  let ringSpin = 0;

  return {
    dome,
    stars,
    towers,
    rings,
    /** 按天光状态刷新；色板没变时不会重画贴图 */
    setState(st) {
      if (!groundMat) {
        const g = scene.getObjectByName('ground:outside');
        if (g) groundMat = g.material;
      }
      paint(st.sky);
      starMat.opacity = st.stars * 0.95;
      windowMat.opacity = st.stars * 0.8;
      towerMat.color.setHex(st.towers);
      sunDisc.position.copy(CENTER).addScaledVector(new THREE.Vector3(...st.dir), DOME_R - 8);
      sunDiscMat.color.setHex(st.sunColor);
      sunDiscMat.opacity = 0.15 + 0.85 * Math.max(0, Math.sin((st.elevation * Math.PI) / 180));
      // 太阳本体只在地上看得见时才画；贴地平线时交给渐变色带表现
      sunDisc.visible = st.elevation > 0.5;
      if (groundMat) groundMat.color.setHex(st.ground);
      ringMat.opacity = 0.25 + 0.35 * (1 - st.day);
    },
    /** 光环慢慢转，其余静止 */
    update(dt) {
      ringSpin += dt * 0.12;
      rings[0].rotation.z = ringSpin;
      rings[1].rotation.z = -ringSpin * 0.7;
    },
  };
}

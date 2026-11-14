import * as THREE from 'three';
import { createRingTower } from './tower.js';

/**
 * 窗外世界：天空穹顶、星星、太阳圆盘、星环塔。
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

  /* ── 星环塔：窗外唯一的一座远景建筑 ── */
  const tower = createRingTower(scene);

  // 户外地面由 buildFloors 建，创建顺序在本模块之后，所以延迟到第一次 setState 再取
  let groundMat = null;

  return {
    dome,
    stars,
    tower,
    /** 按天光状态刷新；色板没变时不会重画贴图 */
    setState(st) {
      if (!groundMat) {
        const g = scene.getObjectByName('ground:outside');
        if (g) groundMat = g.material;
      }
      paint(st.sky);
      starMat.opacity = st.stars * 0.95;
      sunDisc.position.copy(CENTER).addScaledVector(new THREE.Vector3(...st.dir), DOME_R - 8);
      sunDiscMat.color.setHex(st.sunColor);
      sunDiscMat.opacity = 0.15 + 0.85 * Math.max(0, Math.sin((st.elevation * Math.PI) / 180));
      // 太阳本体只在地上看得见时才画；贴地平线时交给渐变色带表现
      sunDisc.visible = st.elevation > 0.5;
      if (groundMat) groundMat.color.setHex(st.ground);
      tower.setNight(st.stars * 0.35 + (1 - st.day) * 0.65);
      tower.setDaylight(st.day);
    },
    /** 星环与光环一直在慢慢转 */
    update(dt) {
      tower.update(dt);
    },
  };
}

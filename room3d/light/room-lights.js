import * as THREE from 'three';
import { MAT } from '../furniture/lib.js';

/**
 * 室内灯。
 *
 * 五盏点光都没有阴影：PointLight 的阴影是立方体贴图（6 遍渲染），
 * 手机端扛不住。夜里关掉太阳的投影通道后，省下的开销刚好抵掉这几盏灯。
 */

const SPECS = [
  { key: 'living', color: 0xffd8ae, pos: [2.1, 2.38, 3.1], distance: 9, intensity: 2.4 },
  { key: 'bedroom', color: 0xffd0a4, pos: [5.0, 2.34, 4.3], distance: 8, intensity: 2.6 },
  { key: 'kitchen', color: 0xfff0d6, pos: [5.1, 2.4, 1.1], distance: 8, intensity: 2.2 },
  { key: 'bath', color: 0xeaf2ff, pos: [0.95, 2.3, 5.5], distance: 5, intensity: 1.3 },
  { key: 'bedroom-south', color: 0xffe9cc, pos: [4.9, 2.3, 6.0], distance: 6, intensity: 1.6 },
];

export function createRoomLights(scene) {
  const lamps = SPECS.map((spec) => {
    const light = new THREE.PointLight(spec.color, spec.intensity, spec.distance, 2);
    light.position.set(...spec.pos);
    light.name = `light:${spec.key}`;
    light.castShadow = false;
    scene.add(light);
    return { ...spec, light };
  });

  let low = false;
  let level = 1;

  return {
    lamps,
    get level() {
      return level;
    },
    setQuality(isLow) {
      low = isLow;
      for (const l of lamps) l.light.intensity = l.intensity * (low ? 0.8 : 1) * (0.55 + 0.7 * level);
    },
    /** level 0 = 白天（灯只是开着的一点暖光），1 = 夜里全亮 */
    setLevel(next) {
      level = THREE.MathUtils.clamp(next, 0, 1);
      for (const l of lamps) {
        l.light.intensity = l.intensity * (low ? 0.8 : 1) * (0.55 + 0.7 * level);
      }
      // 灯罩、吊柜灯带、镜前灯共用 glow 材质，一起亮起来
      MAT.glow.emissiveIntensity = 0.55 + 1.5 * level;
    },
  };
}

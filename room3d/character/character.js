/* ============================================================
   占位角色：胶囊 + 球头 + 四肢，带 idle / walk / sit / sleep 四个状态
   ------------------------------------------------------------
   为什么不用 glTF/VRM：现在没有可用的模型（VRM 还在做）。这个骨架的
   结构刻意和真人骨架对齐（髋 → 躯干 → 头、髋 → 大腿 → 小腿），
   VRM 到位后只要换 part 的几何体，状态机和动画不用动。

   坐标系：root 在双脚正下方、y=0，正面朝 -z（和家具建模约定一致）。
   ============================================================ */

import * as THREE from 'three';

const TAU = Math.PI * 2;

/** 状态之间切换的过渡时长（秒） */
const BLEND = 0.28;

function capsule(r, len, seg = 6, rad = 12) {
  return new THREE.CapsuleGeometry(r, len, seg, rad);
}

export function createCharacter(scene, opts = {}) {
  const color = {
    skin: 0xf2d7c4,
    body: 0xb4506e,
    leg: 0x2b2735,
    hair: 0x2a2233,
    brass: 0xe8c48a,
    ...opts.color,
  };

  const matSkin = new THREE.MeshStandardMaterial({ color: color.skin, roughness: 0.72 });
  const matBody = new THREE.MeshStandardMaterial({ color: color.body, roughness: 0.58 });
  const matLeg = new THREE.MeshStandardMaterial({ color: color.leg, roughness: 0.8 });
  const matHair = new THREE.MeshStandardMaterial({ color: color.hair, roughness: 0.48 });
  const matBrass = new THREE.MeshStandardMaterial({ color: color.brass, roughness: 0.3, metalness: 0.62 });

  const root = new THREE.Group();
  root.name = 'character';

  /** flop 负责「躺下」这种整体旋转，body 里放所有部件（原点在脚底） */
  const flop = new THREE.Group();
  root.add(flop);
  const body = new THREE.Group();
  flop.add(body);

  const add = (parent, geo, mat, x, y, z, name) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    m.name = name;
    parent.add(m);
    return m;
  };

  // 腿：以髋为轴，能前后摆
  const legL = new THREE.Group();
  const legR = new THREE.Group();
  legL.position.set(-0.085, 0.70, 0);
  legR.position.set(0.085, 0.70, 0);
  body.add(legL, legR);
  add(legL, capsule(0.082, 0.40), matLeg, 0, -0.26, 0, 'leg.l');
  add(legR, capsule(0.082, 0.40), matLeg, 0, -0.26, 0, 'leg.r');

  // 躯干 / 头 / 手臂
  const torso = new THREE.Group();
  torso.position.set(0, 0.70, 0);
  body.add(torso);
  add(torso, capsule(0.168, 0.30, 8, 16), matBody, 0, 0.24, 0, 'torso');
  add(torso, new THREE.CylinderGeometry(0.172, 0.172, 0.05, 20), matBrass, 0, 0.08, 0, 'belt');

  const head = new THREE.Group();
  head.position.set(0, 0.56, 0);
  torso.add(head);
  add(head, new THREE.SphereGeometry(0.135, 20, 16), matSkin, 0, 0, 0, 'head');
  add(head, new THREE.SphereGeometry(0.146, 20, 12, 0, TAU, 0, Math.PI * 0.56), matHair, 0, 0.006, 0.012, 'hair');
  // 两只眼睛（占位也知道朝哪）
  add(head, new THREE.SphereGeometry(0.017, 8, 8), matHair, -0.052, -0.008, -0.126, 'eye.l');
  add(head, new THREE.SphereGeometry(0.017, 8, 8), matHair, 0.052, -0.008, -0.126, 'eye.r');

  const armL = new THREE.Group();
  const armR = new THREE.Group();
  armL.position.set(-0.205, 0.44, 0);
  armR.position.set(0.205, 0.44, 0);
  torso.add(armL, armR);
  add(armL, capsule(0.052, 0.34, 6, 10), matSkin, 0, -0.20, 0, 'arm.l');
  add(armR, capsule(0.052, 0.34, 6, 10), matSkin, 0, -0.20, 0, 'arm.r');

  // 脚下的定位环（提示「这里可以点/能拖」）
  const ringMat = new THREE.MeshBasicMaterial({
    color: color.brass, transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide,
  });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.25, 0.32, 40), ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.012;
  ring.name = 'char:ring';
  root.add(ring);

  scene.add(root);

  /* ---------------- 状态机 ---------------- */

  let state = 'idle';
  let prevState = 'idle';
  let blend = 1;              // 0 → 1，用于状态过渡
  let t = 0;                  // 全局时间
  let speed = 0;              // 当前移动速度，用来混走路的幅度
  let leanX = 0;              // 额外的前倾（走路时）
  let baseY = 0;              // 站立高度（坐下/躺下会被改）

  /** 状态参数表：每一帧朝目标姿势靠，过渡自然 */
  const POSES = {
    idle: { hipY: 0.70, legX: 0, armX: 0, torsoX: 0.02, headX: 0 },
    walk: { hipY: 0.70, legX: 0, armX: 0, torsoX: 0.06, headX: 0 },
    sit: { hipY: 0.44, legX: -1.35, armX: -0.35, torsoX: 0.04, headX: 0 },
    sleep: { hipY: 0.70, legX: 0, armX: -0.1, torsoX: 0, headX: 0 },
  };

  const target = { ...POSES.idle };

  function setState(next) {
    if (!POSES[next] || next === state) return;
    prevState = state;
    state = next;
    blend = 0;
    Object.assign(target, POSES[next]);
  }

  /** 坐到 (x,z)：整体下沉到座椅高度，大腿前伸（占位模型没有膝盖） */
  function sitAt(x, z, yaw, hipHeight = 0.44) {
    baseY = hipHeight - 0.70;
    root.position.set(x, baseY, z);
    root.rotation.y = yaw;
    POSES.sit.hipY = hipHeight;
    setState('sit');
  }

  function lieAt(x, z, yaw, bedTop = 0.62) {
    root.position.set(x, bedTop + 0.16, z);
    root.rotation.y = yaw;
    baseY = 0;
    setState('sleep');
  }

  function update(dt) {
    t += dt;
    blend = Math.min(1, blend + dt / BLEND);

    const p = POSES[state];
    const ease = 1 - Math.pow(0.0015, dt);          // 每帧朝目标靠拢
    for (const k of ['hipY', 'legX', 'armX', 'torsoX', 'headX']) {
      target[k] += (p[k] - target[k]) * ease;
    }

    // 走路：腿前后摆、手臂反向摆、躯干轻微上下
    const walking = state === 'walk';
    const swing = walking ? Math.sin(t * 9.4) * 0.62 * Math.min(1, speed / 1.2) : 0;
    const armSwing = walking ? -swing * 0.8 : 0;

    legL.rotation.x = target.legX + swing;
    legR.rotation.x = target.legX - swing;
    armL.rotation.x = target.armX + armSwing;
    armR.rotation.x = target.armX - armSwing;

    // 坐：小腿自然垂下（用整体腿的旋转近似），髋部下沉
    torso.rotation.x = target.torsoX + (walking ? 0.02 : 0) + leanX;
    head.rotation.x = target.headX + Math.sin(t * 0.9) * 0.03;

    if (state === 'idle') {
      // 呼吸 + 每 6 秒左右轻微转头，避免像雕塑
      const breath = Math.sin(t * 1.6) * 0.012;
      torso.position.y = 0.70 + breath;
      head.rotation.y = Math.sin(t * 0.42) * 0.22;
      root.position.y = baseY;
      flop.rotation.x += (0 - flop.rotation.x) * ease;
    } else if (state === 'walk') {
      torso.position.y = 0.70 + Math.abs(Math.sin(t * 9.4)) * 0.018;
      head.rotation.y *= 0.9;
      root.position.y = baseY;
      flop.rotation.x += (0 - flop.rotation.x) * ease;
    } else if (state === 'sit') {
      torso.position.y = 0.70;
      head.rotation.y = Math.sin(t * 0.35) * 0.12;
      root.position.y = baseY;
      flop.rotation.x += (0 - flop.rotation.x) * ease;
    } else if (state === 'sleep') {
      torso.position.y = 0.70;
      flop.rotation.x += (-Math.PI * 0.5 - flop.rotation.x) * ease;
      head.rotation.y = 0;
      // 呼吸
      torso.scale.y = 1 + Math.sin(t * 1.1) * 0.012;
    }
    if (state !== 'sleep') torso.scale.y = 1;

    // 定位环：只在没坐下/躺下时露出来
    ring.visible = state === 'idle' || state === 'walk';
    ringMat.opacity = 0.28 + Math.sin(t * 2.2) * 0.1;
  }

  return {
    root,
    get state() { return state; },
    setState,
    sitAt,
    lieAt,
    update,
    setSpeed(v) { speed = v; },
    setLean(v) { leanX = v; },
    parts: { legL, legR, armL, armR, torso, head, flop, ring },
    setRingVisible(v) { ring.visible = v; },
    dispose() {
      scene.remove(root);
      root.traverse((o) => {
        if (o.isMesh) o.geometry.dispose();
      });
      for (const m of [matSkin, matBody, matLeg, matHair, matBrass, ringMat]) m.dispose();
    },
  };
}

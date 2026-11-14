/* ============================================================
   每件家具的建模函数
   ------------------------------------------------------------
   约定（必须遵守，否则 AABB 会和 layout.js 对不上）：
     · 一律按「背面朝 -z（北）」建模，靠 index.js 旋转到实际朝向；
     · 局部原点在 footprint 中心、y=0 是家具底面；
     · L.w / L.d 已经是旋转后的局部尺寸，直接用；
     · 不许超出 L.w × L.d，高度不许超过 L.h。
   ============================================================ */

import * as THREE from 'three';
import { MAT, bx, rbox, cy, sp, ring, torus } from './lib.js';

const BOOKS = [MAT.bookA, MAT.bookB, MAT.bookC, MAT.bookD, MAT.bookE];

/* ---------------- 客厅 ---------------- */

function sofa(g, p, L, low) {
  const { w, d, h } = L;
  // 金脚
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      bx(g, 0.05, 0.09, 0.05, MAT.brass, sx * (w / 2 - 0.06), 0, sz * (d / 2 - 0.07));
    }
  }
  bx(g, w, 0.20, d - 0.06, MAT.fabric, 0, 0.09, 0);                       // 座框
  bx(g, w, h - 0.34, 0.16, MAT.fabric, 0, 0.29, -(d / 2 - 0.08));         // 靠背
  for (const s of [-1, 1]) {                                            // 扶手
    bx(g, 0.10, 0.26, d - 0.16, MAT.fabric, s * (w / 2 - 0.05), 0.29, 0.02);
  }
  // 坐垫两段
  const cw = w - 0.24;
  const cd = (d - 0.22) / 2 - 0.02;
  for (const s of [-1, 1]) {
    bx(g, cw, 0.13, cd, MAT.fabric, 0, 0.29, s * (cd / 2 + 0.03));
  }
  // 靠垫（低画质省掉）
  if (!low) {
    for (const s of [-1, 1]) {
      const q = bx(g, 0.12, 0.30, 0.30, MAT.fabricRose, s * 0.20, 0.36, -(d / 2 - 0.22));
      q.rotation.z = s * 0.24;
    }
  }
  // 靠背顶沿金线
  bx(g, w - 0.02, 0.012, 0.02, MAT.brass, 0, 0.29 + (h - 0.34), -(d / 2 - 0.02));
}

function coffee(g, p, L, low) {
  const { w, d, h } = L;
  bx(g, w, 0.05, d, MAT.wood, 0, h - 0.05, 0);                 // 台面
  bx(g, w - 0.10, 0.025, d - 0.14, MAT.woodPale, 0, 0.13, 0);  // 下层板
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      bx(g, 0.045, h - 0.05, 0.045, MAT.brass, sx * (w / 2 - 0.05), 0, sz * (d / 2 - 0.06));
    }
  }
  bx(g, 0.012, 0.012, d - 0.02, MAT.brass, -(w / 2 - 0.006), h - 0.04, 0);  // 侧饰条
  if (low) return;
  bx(g, 0.26, 0.012, 0.18, MAT.brass, 0, h, 0);                 // 托盘
  cy(g, 0.038, 0.032, 0.07, MAT.ceramic, -0.05, h + 0.012, -0.02, 12);  // 茶杯
  cy(g, 0.036, 0.05, 0.09, MAT.ceramic, 0.07, h + 0.012, 0.03, 12);     // 小花瓶
  sp(g, 0.045, MAT.rose, 0.07, h + 0.15, 0.03, 8);
  for (let i = 0; i < 3; i++) {                                 // 下层书
    bx(g, 0.20, 0.03, 0.14, BOOKS[(i + 1) % BOOKS.length], -0.12 + i * 0.02, 0.155 + i * 0.03, 0.10);
  }
}

function tvUnit(g, p, L) {
  const { w, d, h } = L;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      bx(g, 0.04, 0.05, 0.04, MAT.dark, sx * (w / 2 - 0.05), 0, sz * (d / 2 - 0.05));
    }
  }
  bx(g, w, h - 0.09, d - 0.06, MAT.wood, 0, 0.05, 0);            // 柜体
  bx(g, w, 0.04, d, MAT.woodPale, 0, h - 0.04, 0);               // 台面
  for (const s of [-1, 1]) {
    bx(g, w / 2 - 0.04, h - 0.20, 0.02, MAT.cream, s * (w / 4), 0.10, d / 2 - 0.02);
    bx(g, 0.02, 0.10, 0.02, MAT.brass, s * 0.05, 0.24, d / 2 - 0.008);
  }
  bx(g, w - 0.01, 0.012, 0.012, MAT.brass, 0, h - 0.01, d / 2 - 0.006);
}

function tv(g, p, L) {
  const { w, h } = L;
  bx(g, 0.30, 0.02, 0.16, MAT.dark, 0, 0, 0.01);                 // 底座
  bx(g, 0.05, 0.05, 0.05, MAT.dark, 0, 0.02, 0);                  // 立柱
  bx(g, w, h - 0.04, 0.045, MAT.screen, 0, 0.03, 0.02);           // 屏
  bx(g, w + 0.015, 0.02, 0.05, MAT.brass, 0, h - 0.01, 0.02);     // 上沿
  for (const s of [-1, 1]) {
    bx(g, 0.02, h - 0.04, 0.05, MAT.brass, s * (w / 2), 0.03, 0.02);
  }
}

/**
 * 罗盘地毯。图案全部画在贴图里（textures/procedural.js 的 rugSet），
 * 所以这里只要一片圆盘 + 一圈绒边：圆盘自带 0..1 的 UV，正好铺满整张图。
 */
function rugDisc(g, rad) {
  cy(g, rad, rad, 0.018, MAT.rugEdge, 0, 0, 0, 64);
  const disc = new THREE.Mesh(new THREE.CircleGeometry(rad - 0.002, 64), MAT.rug);
  disc.rotation.x = -Math.PI / 2;
  disc.position.y = 0.019;
  disc.receiveShadow = true;
  g.add(disc);
}

function rug(g, p, L) {
  rugDisc(g, Math.min(L.w, L.d) / 2);
}

function shelf(g, p, L, low) {
  const { w, d, h } = L;
  bx(g, w - 0.06, 0.04, d - 0.02, MAT.woodDark, 0, 0, 0);        // 底座
  for (const s of [-1, 1]) {
    bx(g, 0.03, h - 0.06, d, MAT.wood, s * (w / 2 - 0.015), 0.03, 0);
  }
  bx(g, w, 0.04, d, MAT.wood, 0, h - 0.04, 0);                   // 顶板
  bx(g, w - 0.06, h - 0.10, 0.02, MAT.woodDark, 0, 0.04, -(d / 2 - 0.01));
  const shelves = [0.50, 0.96, 1.42];
  for (const y of shelves) {
    bx(g, w - 0.06, 0.025, d - 0.04, MAT.woodPale, 0, y, 0.005);
    bx(g, w - 0.06, 0.012, 0.012, MAT.brass, 0, y + 0.025, d / 2 - 0.02);
  }
  if (low) {
    // 低画质不排单本书，用一整块书脊代替：远看还是满的，但不占几何
    shelves.forEach((y, row) => {
      bx(g, w / 2 - 0.06, 0.21, 0.16, BOOKS[(row * 2 + 1) % BOOKS.length], -w / 8, y + 0.025, 0.01);
      bx(g, 0.22, 0.19, 0.15, BOOKS[(row + 2) % BOOKS.length], w / 2 - 0.20, y + 0.025, 0.01);
    });
    return;
  }
  // 书：每层一排，宽窄颜色都错开
  shelves.forEach((y, row) => {
    let x = -(w / 2 - 0.10);
    let i = row * 3;
    while (x < w / 2 - 0.12) {
      const bw = 0.030 + ((i * 7) % 5) * 0.008;
      const bh = 0.19 + ((i * 5) % 4) * 0.018;
      bx(g, bw, bh, 0.17, BOOKS[i % BOOKS.length], x + bw / 2, y + 0.025, 0.01);
      x += bw + 0.004;
      i++;
    }
  });
  sp(g, 0.065, MAT.brass, w / 2 - 0.22, 1.90, 0, 12);            // 顶上的小球摆件
}

function plant(g, p, L) {
  const { h } = L;
  const potH = Math.min(0.26, h * 0.24);
  cy(g, 0.145, 0.115, potH, MAT.ceramic, 0, 0, 0, 16);
  // 土面比盆口低 15mm 且收窄到 0.120：原来土面与盆口顶盖同高会闪，
  // 同高时也正好贴着内壁，收窄后才装得进盆里
  cy(g, 0.120, 0.120, 0.02, MAT.soil, 0, potH - 0.035, 0, 16);
  const trunkH = h * 0.28;
  cy(g, 0.018, 0.024, trunkH, MAT.woodPale, 0, potH - 0.035, 0, 8);
  const top = potH - 0.035 + trunkH;   // 树冠接在树干顶，别让叶子悬空
  const r0 = Math.min(0.15, h * 0.11);
  sp(g, r0, MAT.leaf, 0, top, 0, 12);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.4;
    sp(g, r0 * 0.72, i % 2 ? MAT.leafDark : MAT.leaf,
      Math.cos(a) * r0 * 0.78, top + h * 0.09 + (i % 3) * 0.05, Math.sin(a) * r0 * 0.78, 10);
  }
}

/* ---------------- 卧室 ---------------- */

function bed(g, p, L, low) {
  const { w, d } = L;
  const head = -(d / 2 - 0.04);          // 床头板所在 z
  const mid = 0.02;                      // 整张床在本地坐标里的 z 偏移
  const frameTop = 0.35;

  // 床架：底座缩进一圈，留 6cm 的影缝，看起来是「架起来」而不是一块砖
  bx(g, w - 0.16, 0.08, d - 0.18, MAT.woodDark, 0, 0.05, mid);
  rbox(g, w - 0.06, 0.22, d - 0.08, 0.02, MAT.wood, 0, 0.13, mid);
  // 床沿一道铜线
  bx(g, w - 0.05, 0.012, d - 0.09, MAT.brass, 0, frameTop - 0.012, mid);

  // 床头板：后仰 7°，顶上一道铜条 —— 直角贴墙的板子是最「板正」的部分
  const hb = new THREE.Group();
  hb.position.set(0, frameTop, head);
  hb.rotation.x = 0.12;
  g.add(hb);
  rbox(hb, w - 0.04, 0.78, 0.07, 0.02, MAT.wood, 0, 0, 0.02);
  bx(hb, w - 0.02, 0.028, 0.10, MAT.brass, 0, 0.78, 0.02);
  for (const s of [-1, 1]) {
    rbox(hb, 0.05, 0.60, 0.05, 0.015, MAT.woodPale, s * (w / 2 - 0.10), 0.10, 0.03);
  }

  // 床垫：比床架宽一点、圆角 6cm，压进床架里
  rbox(g, w - 0.02, 0.25, d - 0.14, 0.06, MAT.sheet, 0, frameTop - 0.01, mid);
  const matTop = frameTop + 0.24;

  // 被子：盖住下三分之二，两侧各垂 3cm；圆角 8cm 才像羽绒
  const duvetZ = mid + 0.30;
  rbox(g, w + 0.06, 0.17, d * 0.60, 0.08, MAT.duvet, 0, matTop - 0.02, duvetZ);
  // 被头翻边：一道折回来的白边，比被面高一点点
  rbox(g, w + 0.02, 0.035, 0.13, 0.016, MAT.sheet, 0, matTop + 0.135, duvetZ - d * 0.30 + 0.07);
  // 被角折起：靠脚那一侧掀开一角，露出的白床单
  rbox(g, w * 0.26, 0.04, 0.20, 0.02, MAT.sheet, -w * 0.34, matTop + 0.145, duvetZ + d * 0.25);

  // 搭毯：横铺在脚端，垂下来一段
  rbox(g, w + 0.08, 0.10, 0.34, 0.04, MAT.throw, 0, matTop + 0.15, duvetZ + d * 0.20);
  rbox(g, w + 0.08, 0.30, 0.035, 0.017, MAT.throw, 0, matTop - 0.18, duvetZ + d * 0.20 + 0.17);

  // 枕头：两只，圆角 + 往后仰 15° 靠在床头板上，左右各偏 4°。
  // 后仰之后最低点在「后下角」，所以重心要按 h/2·cosθ + d/2·sinθ 抬高，
  // 否则枕头会悬在床垫上方 5cm —— 这是第一版踩过的坑。
  const lean = 0.26;
  const pilH = 0.17;
  const pilD = 0.36;
  const seat = matTop - 0.012;                       // 陷进床垫 1.2cm
  const pilCY = seat + (pilH / 2) * Math.cos(lean) + (pilD / 2) * Math.sin(lean);
  for (const s of [-1, 1]) {
    const pil = rbox(g, w * 0.46, pilH, pilD, 0.075, MAT.pillow, 0, 0, 0);
    pil.position.set(s * (w * 0.235), pilCY, head + 0.245);
    pil.rotation.set(-lean, 0, s * 0.06);
  }

  if (low) return;
  // 抱枕：两只小方枕，立在床垫上、后仰靠在枕头前面
  const cushion = (cx, cz, size, tilt, yaw, roll) => {
    const hh = size * 0.34;
    const m = rbox(g, size, hh, size, size * 0.14, MAT.cushion, 0, 0, 0);
    m.position.set(cx, seat + 0.012 + (hh / 2) * Math.cos(tilt) + (size / 2) * Math.sin(tilt), cz);
    m.rotation.set(-tilt, yaw, roll);
  };
  cushion(-w * 0.20, head + 0.44, 0.36, 0.40, 0.22, 0.06);
  cushion(w * 0.16, head + 0.50, 0.30, 0.34, -0.30, -0.10);
}

function nightstand(g, p, L, low) {
  const { w, d, h } = L;
  bx(g, w - 0.04, h - 0.14, d - 0.04, MAT.wood, 0, 0.10, 0);
  bx(g, w, 0.04, d, MAT.woodPale, 0, h - 0.04, 0);
  bx(g, w - 0.08, 0.16, 0.02, MAT.cream, 0, 0.24, d / 2 - 0.02);
  sp(g, 0.016, MAT.brass, 0, 0.32, d / 2, 8);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      bx(g, 0.035, 0.10, 0.035, MAT.brass, sx * (w / 2 - 0.05), 0, sz * (d / 2 - 0.05));
    }
  }
  if (low) return;
  bx(g, 0.14, 0.03, 0.10, BOOKS[1], 0.10, h, 0);                 // 一本书
}

function lamp(g, p, L) {
  const { w } = L;
  cy(g, w * 0.34, w * 0.38, 0.02, MAT.brass, 0, 0, 0, 16);
  cy(g, 0.014, 0.014, 0.26, MAT.brass, 0, 0.02, 0, 8);
  cy(g, 0.075, 0.105, 0.16, MAT.glow, 0, 0.28, 0, 16);
  sp(g, 0.018, MAT.brass, 0, 0.45, 0, 8);
}

function wardrobe(g, p, L) {
  const { w, d, h } = L;
  bx(g, w - 0.06, 0.10, d - 0.06, MAT.dark, 0, 0, 0);
  bx(g, w, h - 0.14, d - 0.06, MAT.wood, 0, 0.10, 0);
  bx(g, w, 0.03, d, MAT.brass, 0, h - 0.04, 0);
  for (const s of [-1, 1]) {
    bx(g, w / 2 - 0.04, h - 0.24, 0.02, MAT.woodPale, s * (w / 4), 0.14, d / 2 - 0.02);
    bx(g, 0.02, 0.36, 0.02, MAT.brass, s * 0.045, 0.90, d / 2 - 0.008);
    bx(g, w / 2 - 0.16, 0.012, 0.012, MAT.brass, s * (w / 4), h - 0.40, d / 2 - 0.008);
  }
}

/* ---------------- 厨房 / 餐厅 ---------------- */

function counter(g, p, L, low) {
  const { w, d, h } = L;
  bx(g, w - 0.10, 0.08, d - 0.10, MAT.dark, 0, 0, 0);            // 踢脚
  bx(g, w, h - 0.12, d - 0.06, MAT.wood, 0, 0.08, 0);            // 柜体
  bx(g, w, 0.04, d + 0.01, MAT.ceramic, 0, h - 0.04, 0);         // 台面
  const n = Math.max(2, Math.round(w / 0.55));
  const pw = w / n - 0.02;
  for (let i = 0; i < n; i++) {
    const x = -w / 2 + (w / n) * (i + 0.5);
    bx(g, pw, h - 0.22, 0.02, MAT.cream, x, 0.14, d / 2 - 0.02);
    bx(g, 0.02, 0.10, 0.02, MAT.brass, x, 0.72, d / 2 - 0.008);
  }
  bx(g, w, 0.03, 0.02, MAT.brass, 0, h - 0.05, d / 2 - 0.008);   // 台面前缘金线
  if (low) return;
  cy(g, 0.05, 0.05, 0.12, MAT.ceramic, w / 2 - 0.28, h, 0, 12);  // 台面摆件
}

function sink(g, p, L) {
  const { w, d } = L;
  bx(g, w - 0.06, 0.02, d - 0.10, MAT.metal, 0, -0.01, 0);       // 盆沿
  bx(g, w - 0.16, 0.006, d - 0.20, MAT.dark, 0, 0.011, 0);       // 盆口（暗）
  cy(g, 0.013, 0.013, 0.22, MAT.brass, 0, 0.01, -(d / 2 - 0.10), 8);
  bx(g, 0.024, 0.02, 0.11, MAT.brass, 0, 0.21, -(d / 2 - 0.06));
}

function hob(g, p, L) {
  const { w, d } = L;
  bx(g, w, 0.012, d, MAT.screen, 0, 0.002, 0);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      torus(g, 0.075, 0.008, MAT.dark, sx * 0.12, 0.017, sz * 0.14, 20);
    }
  }
  for (const s of [-1, 1]) {
    for (const t of [-1, 1]) {
      cy(g, 0.016, 0.016, 0.022, MAT.brass, s * 0.10, 0.014, t * (d / 2 - 0.16), 10);
    }
  }
}

function upper(g, p, L) {
  const { w, d, h } = L;
  bx(g, w, h, d - 0.02, MAT.wood, 0, 0, 0);
  for (const s of [-1, 1]) {
    bx(g, w / 2 - 0.03, h - 0.08, 0.02, MAT.woodPale, s * (w / 4), 0.04, d / 2 - 0.01);
    bx(g, 0.02, 0.20, 0.02, MAT.brass, s * 0.05, h / 2 - 0.10, d / 2 - 0.004);
  }
  bx(g, w - 0.10, 0.012, 0.05, MAT.glow, 0, -0.014, d / 2 - 0.09);  // 柜底灯带
}

function fridge(g, p, L) {
  const { w, d, h } = L;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      bx(g, 0.05, 0.06, 0.05, MAT.dark, sx * (w / 2 - 0.06), 0, sz * (d / 2 - 0.06));
    }
  }
  bx(g, w, h - 0.06, d - 0.04, MAT.ceramic, 0, 0.06, 0);
  bx(g, w - 0.02, 0.90, 0.02, MAT.cream2, 0, 0.10, d / 2 - 0.015);
  bx(g, w - 0.02, 0.68, 0.02, MAT.cream2, 0, 1.06, d / 2 - 0.015);
  bx(g, w - 0.02, 0.04, 0.02, MAT.metal, 0, 1.00, d / 2 - 0.015);
  for (const y of [0.62, 1.22]) {
    bx(g, 0.02, 0.34, 0.03, MAT.brass, w / 2 - 0.08, y, d / 2 - 0.006);
  }
}

function dining(g, p, L, low) {
  const { w, d, h } = L;
  bx(g, w, 0.06, d, MAT.wood, 0, h - 0.06, 0);                   // 台面
  bx(g, w - 0.18, 0.07, d - 0.18, MAT.woodDark, 0, h - 0.13, 0);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      bx(g, 0.05, h - 0.06, 0.05, MAT.wood, sx * (w / 2 - 0.07), 0, sz * (d / 2 - 0.07));
    }
  }
  bx(g, w - 0.02, 0.012, 0.012, MAT.brass, 0, h - 0.02, d / 2 - 0.006);
  if (low) return;
  cy(g, 0.045, 0.055, 0.12, MAT.ceramic, 0, h, 0, 12);           // 花瓶
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    sp(g, 0.038, i === 1 ? MAT.rose : MAT.cream2, Math.cos(a) * 0.05, h + 0.17, Math.sin(a) * 0.05, 8);
  }
}

function chair(g, p, L, low) {
  const { w, d, h } = L;
  bx(g, w, 0.045, d, MAT.wood, 0, 0.43, 0);                      // 座面
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      bx(g, 0.035, 0.43, 0.035, MAT.wood, sx * (w / 2 - 0.04), 0, sz * (d / 2 - 0.04));
    }
  }
  for (const s of [-1, 1]) {
    bx(g, 0.035, h - 0.47, 0.035, MAT.wood, s * (w / 2 - 0.04), 0.47, -(d / 2 - 0.04));
  }
  bx(g, w - 0.06, 0.18, 0.03, MAT.woodPale, 0, 0.64, -(d / 2 - 0.04));
  bx(g, w - 0.02, 0.012, 0.012, MAT.brass, 0, 0.62, -(d / 2 - 0.03));
  if (low) return;
  bx(g, w - 0.08, 0.03, d - 0.08, MAT.rose, 0, 0.475, 0);
}

/* ---------------- 卫生间 ---------------- */

function vanity(g, p, L, low) {
  const { w, d, h } = L;
  bx(g, w - 0.04, 0.66, d - 0.08, MAT.wood, 0, 0.10, 0);
  bx(g, w, 0.06, d, MAT.ceramic, 0, 0.76, 0);                    // 台面
  cy(g, 0.17, 0.13, 0.13, MAT.ceramic, 0, 0.82, 0.02, 20);       // 盆
  cy(g, 0.15, 0.15, 0.008, MAT.metal, 0, 0.945, 0.02, 20);       // 盆底
  cy(g, 0.013, 0.013, 0.14, MAT.brass, 0, 0.82, -(d / 2 - 0.10), 8);
  bx(g, 0.022, 0.02, 0.10, MAT.brass, 0, 0.93, -(d / 2 - 0.05));
  for (const s of [-1, 1]) {
    bx(g, w / 2 - 0.06, 0.52, 0.02, MAT.cream, s * (w / 4), 0.16, d / 2 - 0.02);
    sp(g, 0.015, MAT.brass, 0, 0.42, d / 2 - 0.006, 8);
  }
  if (low) return;
  cy(g, 0.03, 0.03, 0.10, MAT.ceramic, w / 2 - 0.14, 0.82, -0.06, 10);  // 杯子
}

function mirror(g, p, L) {
  const { w, h, d } = L;
  bx(g, w, h, d, MAT.brass, 0, 0, 0);                                     // 铜背板
  // 镜面比背板前脸再凸出 8mm。原来两块面正好同高，转动视角时共面闪烁。
  bx(g, w - 0.07, h - 0.07, 0.012, MAT.mirror, 0, 0.035, d / 2 + 0.002);
  bx(g, w - 0.14, 0.012, 0.02, MAT.glow, 0, h - 0.005, d / 2 + 0.002);   // 镜前灯
}

function toilet(g, p, L) {
  const { d } = L;
  bx(g, 0.26, 0.34, 0.26, MAT.ceramic, 0, 0, 0.04);              // 基座
  cy(g, 0.20, 0.15, 0.16, MAT.ceramic, 0, 0.34, 0.10, 20);       // 便体
  torus(g, 0.175, 0.022, MAT.ceramic, 0, 0.51, 0.10, 28);        // 座圈
  bx(g, 0.36, 0.42, 0.18, MAT.ceramic, 0, 0.34, -(d / 2 - 0.10));// 水箱
  bx(g, 0.40, 0.02, 0.20, MAT.cream2, 0, 0.76, -(d / 2 - 0.10));
  cy(g, 0.022, 0.022, 0.012, MAT.brass, 0, 0.78, -(d / 2 - 0.10), 10);
}

function shower(g, p, L) {
  const { w, d, h } = L;
  bx(g, w, 0.06, d, MAT.ceramic, 0, 0, 0);                       // 底盘
  cy(g, 0.05, 0.05, 0.006, MAT.metal, 0, 0.06, 0.20, 12);        // 地漏
  bx(g, w, h, 0.03, MAT.ceramic, 0, 0.06, -(d / 2 - 0.015));     // 后墙（世界 +z）
  bx(g, 0.03, h, d, MAT.ceramic, w / 2 - 0.015, 0.06, 0);        // 侧墙（世界 -x）
  const gh = h - 0.14;
  bx(g, w - 0.04, gh, 0.02, MAT.glass, 0, 0.06, d / 2 - 0.02);   // 玻璃（世界 -z）
  bx(g, 0.02, gh, d - 0.04, MAT.glass, -(w / 2 - 0.02), 0.06, 0);// 玻璃（世界 +x）
  bx(g, w - 0.04, 0.03, 0.03, MAT.brass, 0, 0.06 + gh, d / 2 - 0.02);
  bx(g, 0.03, gh + 0.03, 0.03, MAT.brass, -(w / 2 - 0.02), 0.06, d / 2 - 0.02);
  bx(g, 0.04, 0.04, 0.26, MAT.brass, 0, h - 0.06, -(d / 2 - 0.16));      // 花洒臂
  cy(g, 0.09, 0.09, 0.018, MAT.metal, 0, h - 0.08, -(d / 2 - 0.30), 16); // 花洒头
  bx(g, 0.16, 0.10, 0.05, MAT.brass, 0, 1.05, -(d / 2 - 0.03));          // 混水阀
}

/* ---------------- 玄关 / 阳台 ---------------- */

function shoeCab(g, p, L, low) {
  const { w, d, h } = L;
  bx(g, w - 0.06, 0.08, d - 0.06, MAT.dark, 0, 0, 0);
  bx(g, w, h - 0.12, d - 0.06, MAT.wood, 0, 0.08, 0);
  bx(g, w, 0.04, d, MAT.woodPale, 0, h - 0.04, 0);
  for (const s of [-1, 1]) {
    bx(g, w / 2 - 0.03, h - 0.28, 0.02, MAT.cream, s * (w / 4), 0.12, d / 2 - 0.02);
    bx(g, 0.02, 0.16, 0.02, MAT.brass, s * 0.06, 0.62, d / 2 - 0.008);
  }
  if (low) return;
  bx(g, 0.22, 0.02, 0.14, MAT.brass, 0.16, h, 0);                // 小托盘
  sp(g, 0.03, MAT.roseDeep, 0.16, h + 0.04, 0, 8);               // 钥匙球
}

function railing(g, p, L) {
  const { w, d, h } = L;
  bx(g, w, 0.05, d, MAT.brass, 0, h - 0.05, 0);                  // 扶手
  bx(g, w, 0.02, d * 0.6, MAT.brass, 0, 0.06, 0);
  const posts = Math.max(2, Math.round(w / 0.52));
  for (let i = 0; i < posts; i++) {
    const x = -w / 2 + (w / (posts - 1)) * i;
    cy(g, 0.019, 0.019, h - 0.05, MAT.metal, x, 0, 0, 8);
  }
  const bars = Math.round(w / 0.16);
  for (let i = 0; i <= bars; i++) {
    const x = -w / 2 + (w / bars) * i;
    cy(g, 0.007, 0.007, h - 0.11, MAT.brass, x, 0.08, 0, 6);
  }
}

function patio(g, p, L) {
  const { w, d, h } = L;
  for (let i = -1; i <= 1; i++) {
    bx(g, w - 0.04, 0.03, 0.12, MAT.wood, 0, 0.42, i * 0.15);
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      bx(g, 0.035, 0.42, 0.035, MAT.wood, sx * (w / 2 - 0.03), 0, sz * (d / 2 - 0.05));
    }
    bx(g, 0.035, h - 0.45, 0.035, MAT.wood, sx * (w / 2 - 0.03), 0.45, -(d / 2 - 0.04));
    bx(g, 0.03, 0.03, d - 0.10, MAT.wood, sx * (w / 2 - 0.02), 0.62, 0.02);   // 扶手
  }
  for (const y of [0.56, 0.72]) {
    bx(g, w - 0.06, 0.10, 0.025, MAT.woodPale, 0, y, -(d / 2 - 0.04));
  }
  bx(g, w - 0.02, 0.012, 0.012, MAT.brass, 0, h - 0.02, -(d / 2 - 0.04));
}

/* ---------------- 卧室书桌 ---------------- */

function desk(g, p, L, low) {
  const { w, d, h } = L;
  bx(g, w, 0.035, d, MAT.woodPale, 0, h - 0.035, 0);              // 桌面
  bx(g, w - 0.06, 0.26, 0.02, MAT.wood, 0, 0.34, -(d / 2 - 0.02)); // 挡板
  bx(g, 0.04, h - 0.05, d - 0.04, MAT.wood, w / 2 - 0.03, 0, 0);   // 右腿板

  // 左侧三抽柜
  const px = -(w / 2 - 0.21);
  bx(g, 0.40, h - 0.06, d - 0.04, MAT.cream, px, 0.02, 0);
  for (let i = 0; i < 3; i++) {
    const y = 0.10 + i * 0.20;
    bx(g, 0.36, 0.17, 0.02, MAT.cream2, px, y, d / 2 - 0.01);
    bx(g, 0.10, 0.016, 0.016, MAT.brass, px, y + 0.09, d / 2 + 0.005);
  }
  bx(g, w - 0.08, 0.012, 0.012, MAT.brass, 0, h - 0.022, -(d / 2 - 0.025));

  if (low) return;
  bx(g, 0.26, 0.012, 0.19, MAT.cream2, 0.10, h, 0.02);            // 摊开的笔记本
  bx(g, 0.27, 0.006, 0.20, MAT.rose, 0.10, h - 0.006, 0.02);
  cy(g, 0.005, 0.005, 0.13, MAT.dark, 0.24, h + 0.012, 0.06, 6);  // 笔
  cy(g, 0.032, 0.026, 0.085, MAT.ceramic, -0.12, h, 0.12, 14);    // 杯子
  const potX = w / 2 - 0.16;
  cy(g, 0.050, 0.042, 0.070, MAT.ceramic, potX, h, -0.16, 12);    // 花盆
  cy(g, 0.041, 0.041, 0.010, MAT.soil, potX, h + 0.070, -0.16, 10);
  sp(g, 0.055, MAT.leaf, potX, h + 0.070 + 0.048, -0.16, 10);     // 小盆栽
  sp(g, 0.032, MAT.leafDark, potX - 0.035, h + 0.135, -0.14, 8);
}

function deskchair(g, p, L, low) {
  const { w, d, h } = L;
  const lx = w / 2 - 0.045;
  const lz = d / 2 - 0.045;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      cy(g, 0.016, 0.020, 0.42, MAT.woodDark, sx * lx, 0, sz * lz, 8);
    }
  }
  bx(g, w - 0.03, 0.055, d - 0.03, MAT.cream2, 0, 0.42, 0);        // 坐垫
  bx(g, w - 0.07, 0.008, d - 0.07, MAT.rose, 0, 0.475, 0);         // 玫红坐面
  for (const s of [-1, 1]) {
    bx(g, 0.03, h - 0.45, 0.03, MAT.woodDark, s * lx, 0.45, -lz);  // 靠背立柱
  }
  bx(g, w - 0.05, 0.28, 0.045, MAT.cream2, 0, 0.60, -lz);          // 靠背
  bx(g, w - 0.09, 0.03, 0.05, MAT.rose, 0, 0.60, -lz);             // 靠背腰枕
  bx(g, w - 0.02, 0.012, 0.012, MAT.brass, 0, 0.56, -lz);
  for (const s of [-1, 1]) {
    bx(g, 0.02, 0.02, d - 0.09, MAT.brass, s * (w / 2 - 0.02), 0.24, 0); // 横撑
  }
  if (low) return;
  bx(g, w - 0.06, 0.05, 0.02, MAT.cream, 0, 0.885, -lz + 0.02);    // 搭在靠背上的毯
}

/* ---------------- 卧室罗盘圆毯 ---------------- */

function rugStar(g, p, L) {
  rugDisc(g, Math.min(L.w, L.d) / 2);
}

/* ---------------- 查表 ---------------- */

export const BUILDERS = {
  sofa, coffee, tvUnit, tv, rug, shelf, plant,
  bed, nightstand, lamp, wardrobe, desk, deskchair, rugStar,
  counter, sink, hob, upper, fridge, dining, chair,
  vanity, mirror, toilet, shower,
  shoeCab, railing, patio,
};

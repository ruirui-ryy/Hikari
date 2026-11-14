import * as THREE from 'three';

/**
 * 程序化贴图：全部用 Canvas2D 现画，不加载任何图片文件。
 *
 * 三套「材质语言」：
 *   wood   —— 木地板：板缝、每块板的色差、顺纹木纹、端头接缝
 *   stone  —— 瓷砖/石材地面：大块方砖 + 细灰缝 + 每块砖的轻微色差
 *   wall   —— 乳胶漆墙面：低频脏迹 + 细噪点（幅度很小，只为去掉塑料感）
 *   fabric —— 布料：经纬交织的凹凸（法线贴图），粗糙度略高于漆面
 *
 * 每套都返回 { map, roughnessMap, normalMap }。颜色贴图之外的贴图必须保持
 * 线性色彩空间（NoColorSpace），否则粗糙度/法线会被当成 sRGB 再转一次。
 *
 * 凹凸的来路是「先画高度图，再用 Sobel 求法线」—— 这是最省事、也最不容易
 * 画歪的做法：高度图上只需要明暗关系，法线自动正确。
 */

/* ---------------- 基础工具 ---------------- */

/** 固定种子的伪随机，保证每次刷新纹理一模一样 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function surface(size) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return { canvas, ctx: canvas.getContext('2d') };
}

const rgba = (r, g, b, a = 1) => `rgba(${r | 0},${g | 0},${b | 0},${a})`;

/**
 * 一张平滑的噪声图：先在 8×8 的小画布上撒随机灰点，再整数倍放大。
 * 放大时浏览器会做双线性插值 —— 比自己逐像素插值快一个数量级。
 */
function noiseCanvas(size, seed, cells) {
  const small = surface(cells);
  const img = small.ctx.createImageData(cells, cells);
  const rnd = mulberry32(seed);
  for (let i = 0; i < cells * cells; i += 1) {
    const v = 128 + (rnd() - 0.5) * 240;
    img.data[i * 4] = v;
    img.data[i * 4 + 1] = v;
    img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  small.ctx.putImageData(img, 0, 0);

  const out = surface(size);
  out.ctx.imageSmoothingEnabled = true;
  out.ctx.imageSmoothingQuality = 'high';
  out.ctx.drawImage(small.canvas, 0, 0, size, size);
  return out;
}

/** 多层噪声叠成 fbm，用 overlay 混合，幅度由 alpha 控制 */
function fbm(ctx, size, seed, { layers = 3, cells = 6, alpha = 0.14 } = {}) {
  ctx.save();
  ctx.globalCompositeOperation = 'overlay';
  let c = cells;
  for (let i = 0; i < layers; i += 1) {
    const n = noiseCanvas(size, seed + i * 977, c);
    ctx.globalAlpha = alpha / (i + 1);
    ctx.drawImage(n.canvas, 0, 0);
    c = Math.min(c * 2, size);
  }
  ctx.restore();
}

/**
 * 高度图 → 法线图。Sobel 算子，和主流法线生成器同一套做法。
 * strength 越大，凸起越明显。
 */
function heightToNormal(height, size, strength = 2) {
  const src = height.getContext('2d').getImageData(0, 0, size, size).data;
  const out = surface(size);
  const img = out.ctx.createImageData(size, size);
  const at = (x, y) => src[((y & (size - 1)) * size + (x & (size - 1))) * 4];

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const tl = at(x - 1, y - 1);
      const t = at(x, y - 1);
      const tr = at(x + 1, y - 1);
      const l = at(x - 1, y);
      const r = at(x + 1, y);
      const bl = at(x - 1, y + 1);
      const b = at(x, y + 1);
      const br = at(x + 1, y + 1);

      const dx = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const dy = (bl + 2 * b + br) - (tl + 2 * t + tr);
      let nx = -dx * (strength / 255);
      let ny = -dy * (strength / 255);
      const len = Math.hypot(nx, ny, 1) || 1;
      nx /= len;
      ny /= len;
      const nz = 1 / len;

      const i = (y * size + x) * 4;
      img.data[i] = (nx * 0.5 + 0.5) * 255;
      img.data[i + 1] = (ny * 0.5 + 0.5) * 255;
      img.data[i + 2] = (nz * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  out.ctx.putImageData(img, 0, 0);
  return out.canvas;
}

function toTexture(canvas, { srgb = false, aniso = 1 } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = aniso;
  tex.needsUpdate = true;
  return tex;
}

/* ---------------- 木地板 ---------------- */

/**
 * 一张图覆盖 2.4m × 2.4m：13 条板宽（约 185mm）、板长 0.9–1.5m 错缝。
 * 贴图同时返回颜色 / 粗糙度 / 法线，三者共用同一套板缝布局。
 */
function woodSet(size, aniso) {
  const color = surface(size);
  const rough = surface(size);
  const height = surface(size);
  const c = color.ctx;
  const r = rough.ctx;
  const h = height.ctx;
  const rnd = mulberry32(20261114);

  const ROWS = 13;
  const rowH = size / ROWS;
  const PX_PER_M = size / 2.4;

  // 底色 = 木头的中间调，后面靠每块板的色差拉开层次
  c.fillStyle = '#a86a41';
  c.fillRect(0, 0, size, size);
  r.fillStyle = '#8f8f8f';            // 0.56 左右的中等粗糙
  r.fillRect(0, 0, size, size);
  h.fillStyle = '#d2d2d2';
  h.fillRect(0, 0, size, size);

  for (let row = 0; row < ROWS; row += 1) {
    const y = row * rowH;
    let x = -rnd() * size * 0.4;

    while (x < size) {
      const len = (0.9 + rnd() * 0.6) * PX_PER_M;
      const hue = 22 + rnd() * 8;
      const sat = 38 + rnd() * 10;
      const light = 30 + rnd() * 9;

      // 板面
      c.fillStyle = `hsl(${hue} ${sat}% ${light}%)`;
      c.fillRect(x, y, len, rowH);

      // 木纹：几条被 sin 拉弯的细线，深浅各一层
      const lines = 5 + Math.floor(rnd() * 4);
      for (let i = 0; i < lines; i += 1) {
        const gy = y + rowH * (0.12 + (i / lines) * 0.78);
        const amp = 0.6 + rnd() * 2.2;
        const phase = rnd() * Math.PI * 2;
        c.strokeStyle = rgba(58, 30, 14, 0.05 + rnd() * 0.05);
        c.lineWidth = 0.6 + rnd() * 1.1;
        c.beginPath();
        for (let px = 0; px <= len; px += 6) {
          const py = gy + Math.sin((px / len) * Math.PI * 2.2 + phase) * amp;
          if (px === 0) c.moveTo(x + px, py);
          else c.lineTo(x + px, py);
        }
        c.stroke();
      }

      // 端头接缝
      c.fillStyle = rgba(38, 20, 10, 0.55);
      c.fillRect(x + len - 1.5, y, 1.5, rowH);
      // 板子上沿的一道微高光，让每块板有厚度
      c.fillStyle = 'rgba(255,236,210,0.10)';
      c.fillRect(x, y, len, 1.2);

      // 粗糙度：每块板略不同，木纹处更亮（更粗糙）
      r.fillStyle = rgba(120 + rnd() * 46, 120 + rnd() * 46, 120 + rnd() * 46, 1);
      r.fillRect(x, y, len, rowH);
      r.strokeStyle = 'rgba(210,210,210,0.25)';
      r.lineWidth = 1;
      for (let i = 0; i < 4; i += 1) {
        const gy = y + rowH * (0.2 + i * 0.2);
        r.beginPath();
        r.moveTo(x, gy);
        r.lineTo(x + len, gy + (rnd() - 0.5) * 2);
        r.stroke();
      }

      // 高度：板面平整，只有细微起伏
      h.fillStyle = rgba(210 + rnd() * 18, 210 + rnd() * 18, 210 + rnd() * 18, 1);
      h.fillRect(x, y, len, rowH);

      x += len;
    }

    // 横向板缝：颜色压暗、粗糙度抬到接近 1、高度压到最低
    c.fillStyle = rgba(44, 24, 12, 0.5);
    c.fillRect(0, y, size, 1.6);
    r.fillStyle = 'rgba(235,235,235,0.7)';
    r.fillRect(0, y, size, 1.6);
    h.fillStyle = 'rgba(70,70,70,1)';
    h.fillRect(0, y, size, 1.6);
  }

  // 整体压一层很淡的低频色差，避免整张图「太干净」
  fbm(c, size, 11, { layers: 3, cells: 4, alpha: 0.10 });

  return {
    map: toTexture(color.canvas, { srgb: true, aniso }),
    roughnessMap: toTexture(rough.canvas, { aniso }),
    normalMap: toTexture(heightToNormal(height.canvas, size, 1.5), { aniso }),
  };
}

/* ---------------- 石材 / 瓷砖地面 ---------------- */

/** 一张图覆盖 1.8m：3×3 块 600mm 方砖 */
function stoneSet(size, aniso) {
  const color = surface(size);
  const rough = surface(size);
  const height = surface(size);
  const c = color.ctx;
  const r = rough.ctx;
  const h = height.ctx;
  const rnd = mulberry32(77123);

  const TILES = 3;
  const tile = size / TILES;
  const gap = Math.max(1.5, size * 0.004);

  c.fillStyle = '#b9b2a8';            // 灰缝底色
  c.fillRect(0, 0, size, size);
  r.fillStyle = '#b4b4b4';
  r.fillRect(0, 0, size, size);
  h.fillStyle = '#4a4a4a';            // 灰缝是凹下去的
  h.fillRect(0, 0, size, size);

  for (let ty = 0; ty < TILES; ty += 1) {
    for (let tx = 0; tx < TILES; tx += 1) {
      const x = tx * tile + gap;
      const y = ty * tile + gap;
      const w = tile - gap * 2;

      // 每块砖的底色略有差别（偏暖/偏冷的白）
      const warm = 232 + rnd() * 12;
      c.fillStyle = rgba(warm, warm - 2 - rnd() * 6, warm - 9 - rnd() * 8, 1);
      c.fillRect(x, y, w, w);

      // 砖面里若有若无的石纹
      c.save();
      c.beginPath();
      c.rect(x, y, w, w);
      c.clip();
      fbm(c, size, 400 + tx * 7 + ty * 13, { layers: 3, cells: 3, alpha: 0.10 });
      for (let i = 0; i < 3; i += 1) {
        c.strokeStyle = rgba(150, 143, 132, 0.10 + rnd() * 0.08);
        c.lineWidth = 0.7 + rnd() * 1.4;
        c.beginPath();
        const sy = y + rnd() * w;
        c.moveTo(x, sy);
        c.bezierCurveTo(x + w * 0.3, sy + (rnd() - 0.5) * 30, x + w * 0.7, sy + (rnd() - 0.5) * 30, x + w, sy + (rnd() - 0.5) * 18);
        c.stroke();
      }
      c.restore();

      // 砖的倒角：一圈亮边 + 里侧一圈暗边
      c.strokeStyle = 'rgba(255,255,255,0.35)';
      c.lineWidth = 1;
      c.strokeRect(x + 0.5, y + 0.5, w - 1, w - 1);
      c.strokeStyle = 'rgba(120,112,102,0.18)';
      c.strokeRect(x + 2, y + 2, w - 4, w - 4);

      // 抛光石材：粗糙度低，且有很轻微的方向性变化
      r.fillStyle = rgba(70 + rnd() * 34, 70 + rnd() * 34, 70 + rnd() * 34, 1);
      r.fillRect(x, y, w, w);

      h.fillStyle = rgba(205 + rnd() * 20, 205, 205, 1);
      h.fillRect(x, y, w, w);
    }
  }

  return {
    map: toTexture(color.canvas, { srgb: true, aniso }),
    roughnessMap: toTexture(rough.canvas, { aniso }),
    normalMap: toTexture(heightToNormal(height.canvas, size, 2.2), { aniso }),
  };
}

/* ---------------- 乳胶漆墙面 ---------------- */

/**
 * 墙面只做两件事：低频脏迹（让大墙不平）和细噪点（让高光不糊成一片）。
 * 幅度必须很小 —— 大了就变成「发霉的墙」。
 */
function wallSet(size, aniso) {
  const color = surface(size);
  const rough = surface(size);
  const height = surface(size);
  const c = color.ctx;
  const r = rough.ctx;
  const h = height.ctx;
  const rnd = mulberry32(5150);

  c.fillStyle = '#f7ece0';
  c.fillRect(0, 0, size, size);
  r.fillStyle = '#ededed';            // 0.93：哑光乳胶漆
  r.fillRect(0, 0, size, size);
  h.fillStyle = '#828282';
  h.fillRect(0, 0, size, size);

  // 低频脏迹
  fbm(c, size, 91, { layers: 3, cells: 3, alpha: 0.16 });
  // 滚筒留下的极淡竖向条纹
  for (let x = 0; x < size; x += Math.max(3, size / 90)) {
    c.fillStyle = rgba(255, 255, 255, rnd() * 0.05);
    c.fillRect(x, 0, Math.max(1, size / 340), size);
  }
  // 细噪点
  const dots = Math.floor(size * size * 0.006);
  for (let i = 0; i < dots; i += 1) {
    const l = rnd() < 0.5 ? 255 : 120;
    c.fillStyle = rgba(l, l, l, 0.03 + rnd() * 0.03);
    c.fillRect(rnd() * size, rnd() * size, 1, 1);
  }

  fbm(r, size, 33, { layers: 2, cells: 6, alpha: 0.10 });
  fbm(h, size, 44, { layers: 3, cells: 8, alpha: 0.30 });

  return {
    map: toTexture(color.canvas, { srgb: true, aniso }),
    roughnessMap: toTexture(rough.canvas, { aniso }),
    normalMap: toTexture(heightToNormal(height.canvas, size, 0.7), { aniso }),
  };
}

/* ---------------- 布料 ---------------- */

/**
 * 平纹织物：4px 一个循环，经纬交错。颜色图只是浅灰，
 * 真正干活的是法线（凹凸）和粗糙度，所以同一张图能同时用在奶油白和玫红上。
 */
/**
 * 织物：不做规整的 4px 网格 —— 那种等间距细线在斜视时会和像素格打架，
 * 变成一片摩尔纹。这里用「粗细不等的经纬 + 随机起绒」做出亚麻的手感，
 * 频率是乱的，就只剩颗粒感。
 */
function weaveSet(size, aniso, p) {
  const {
    seed = 6100,
    base = '#eae4dc',
    warp,
    weft,
    fuzz = 12,
    strength = 1,
    tintWarp = [255, 255, 255, 0.05],
    tintWeft = [120, 100, 90, 0.035],
    fuzzTint = 0.02,
    cells = 5,
  } = p;

  const color = surface(size);
  const rough = surface(size);
  const height = surface(size);
  const c = color.ctx;
  const r = rough.ctx;
  const h = height.ctx;
  const rnd = mulberry32(seed);

  c.fillStyle = base;
  c.fillRect(0, 0, size, size);
  r.fillStyle = '#e6e6e6';
  r.fillRect(0, 0, size, size);
  h.fillStyle = '#808080';
  h.fillRect(0, 0, size, size);

  // 一组平行线：spec = [宽度, 宽度抖动, 间距, 间距抖动, 高度亮度, 亮度抖动]
  const family = (horizontal, spec, tint) => {
    let t = 0;
    while (t < size) {
      const w = spec[0] + rnd() * spec[1];
      const tone = spec[4] + rnd() * spec[5];
      h.fillStyle = rgba(tone, tone, tone, 1);
      c.fillStyle = rgba(tint[0], tint[1], tint[2], tint[3]);
      if (horizontal) {
        h.fillRect(0, t, size, w);
        c.fillRect(0, t, size, w);
      } else {
        h.fillRect(t, 0, w, size);
        c.fillRect(t, 0, w, size);
      }
      t += w + spec[2] + rnd() * spec[3];
    }
  };
  family(false, warp, tintWarp);
  family(true, weft, tintWeft);

  // 起绒：大量短划，把等间距彻底打散
  for (let i = 0; i < size * fuzz; i += 1) {
    const px = rnd() * size;
    const py = rnd() * size;
    const len = 1 + rnd() * 4;
    const l = rnd() < 0.55 ? 210 : 96;
    h.fillStyle = rgba(l, l, l, 0.5);
    h.fillRect(px, py, len, 1);
    c.fillStyle = rgba(l, l, l, fuzzTint);
    c.fillRect(px, py, len, 1);
  }

  fbm(h, size, seed + 3, { layers: 2, cells, alpha: 0.22 });
  fbm(c, size, seed + 2, { layers: 2, cells: Math.max(3, cells - 1), alpha: 0.05 });
  fbm(r, size, seed + 4, { layers: 2, cells, alpha: 0.14 });

  return {
    map: toTexture(color.canvas, { srgb: true, aniso }),
    roughnessMap: toTexture(rough.canvas, { aniso }),
    normalMap: toTexture(heightToNormal(height.canvas, size, strength), { aniso }),
  };
}

/** 沙发布：亚麻，中等粗细 */
function fabricSet(size, aniso) {
  return weaveSet(size, aniso, {
    seed: 6100,
    warp: [2, 3, 6, 7, 148, 26],
    weft: [1.5, 3, 5, 8, 100, 22],
    fuzz: 12,
    strength: 1.0,
  });
}

/** 床单/枕套：更细更紧的平纹棉，几乎看不到线，只有一层布纹 */
function linenSet(size, aniso) {
  return weaveSet(size, aniso, {
    seed: 6200,
    base: '#f4eee7',
    warp: [1.2, 1.6, 2.6, 2.4, 178, 14],
    weft: [1.0, 1.4, 2.4, 2.2, 162, 16],
    fuzz: 26,
    strength: 0.55,
    tintWarp: [255, 255, 255, 0.035],
    tintWeft: [150, 130, 118, 0.03],
  });
}

/** 搭毯/抱枕：绒面，经纬几乎被绒毛盖住 */
function velvetSet(size, aniso) {
  return weaveSet(size, aniso, {
    seed: 6300,
    base: '#f1e9e1',
    warp: [3, 5, 4, 5, 118, 12],
    weft: [2.5, 4, 4, 5, 112, 10],
    fuzz: 60,
    strength: 0.72,
    tintWarp: [255, 255, 255, 0.02],
    tintWeft: [90, 70, 70, 0.02],
    fuzzTint: 0.012,
    cells: 4,
  });
}

/**
 * 家具木纹：细长的直纹 + 几个结疤，颜色是中性的浅木色，
 * 真正的色调交给材质的 color（一张图能吃下 wood / woodDark / woodPale）。
 * 纹理沿 v 方向拉长，所以竖着的柜门上是竖纹，台面是顺纹。
 */
function grainSet(size, aniso) {
  const color = surface(size);
  const rough = surface(size);
  const height = surface(size);
  const c = color.ctx;
  const r = rough.ctx;
  const h = height.ctx;
  const rnd = mulberry32(7300);

  c.fillStyle = '#dccdbe';
  c.fillRect(0, 0, size, size);
  r.fillStyle = '#a8a8a8';
  r.fillRect(0, 0, size, size);
  h.fillStyle = '#8a8a8a';
  h.fillRect(0, 0, size, size);

  // 320 条宽窄不一的竖纹。竖纹只在 u 方向有变化、v 方向恒定，
  // 所以纵向永远无缝；横向跨过边界时补画一条，接缝也看不到。
  for (let i = 0; i < 320; i += 1) {
    const x = rnd() * size;
    const w = 0.6 + rnd() * 2.8;
    const dark = rnd() < 0.62;
    const tone = dark ? 104 + rnd() * 40 : 208 - rnd() * 26;
    const colorFill = dark
      ? rgba(104, 74, 52, 0.05 + rnd() * 0.12)
      : rgba(255, 246, 236, 0.04 + rnd() * 0.07);
    h.fillStyle = rgba(tone, tone, tone, 0.42);
    h.fillRect(x, 0, w, size);
    c.fillStyle = colorFill;
    c.fillRect(x, 0, w, size);
    if (x + w > size) {
      h.fillRect(x - size, 0, w, size);
      c.fillRect(x - size, 0, w, size);
    }
  }

  // 结疤：几圈同心的椭圆。只放在中间 70% 的区域，避免跨过平铺边界
  for (let i = 0; i < 5; i += 1) {
    const cx = size * (0.15 + rnd() * 0.7);
    const cy = size * (0.15 + rnd() * 0.7);
    const rr = 3 + rnd() * 5;
    for (let k = 3; k > 0; k -= 1) {
      c.beginPath();
      c.ellipse(cx, cy, rr * k * 0.55, rr * k * 1.5, 0, 0, Math.PI * 2);
      c.strokeStyle = rgba(96, 68, 48, 0.09);
      c.lineWidth = 1.4;
      c.stroke();
    }
    h.fillStyle = rgba(64, 64, 64, 0.45);
    h.beginPath();
    h.ellipse(cx, cy, rr * 0.7, rr * 1.8, 0, 0, Math.PI * 2);
    h.fill();
  }

  // 粗糙度可以放心加噪声：它没有形状，接缝看不出来
  fbm(r, size, 73, { layers: 2, cells: 6, alpha: 0.12 });

  return {
    map: toTexture(color.canvas, { srgb: true, aniso }),
    roughnessMap: toTexture(rough.canvas, { aniso }),
    normalMap: toTexture(heightToNormal(height.canvas, size, 0.9), { aniso }),
  };
}

/** 被子绗缝：方格鼓包 + 两道缝线，鼓包用径向渐变，缝线直接压暗 */
function quiltSet(size, aniso) {
  const color = surface(size);
  const rough = surface(size);
  const height = surface(size);
  const c = color.ctx;
  const r = rough.ctx;
  const h = height.ctx;
  const step = size / 2;
  const rnd = mulberry32(9100);

  c.fillStyle = '#f0e8dd';
  c.fillRect(0, 0, size, size);
  r.fillStyle = '#e4e4e4';
  r.fillRect(0, 0, size, size);
  h.fillStyle = '#5e5e5e';
  h.fillRect(0, 0, size, size);

  for (let gx = -1; gx <= 2; gx += 1) {
    for (let gy = -1; gy <= 2; gy += 1) {
      const cx = gx * step + step * 0.5;
      const cy = gy * step + step * 0.5;
      const g = h.createRadialGradient(cx, cy, 0, cx, cy, step * 0.62);
      g.addColorStop(0, rgba(214, 214, 214, 1));
      g.addColorStop(1, rgba(102, 102, 102, 1));
      h.fillStyle = g;
      h.fillRect(cx - step * 0.62, cy - step * 0.62, step * 1.24, step * 1.24);
    }
  }

  for (let i = 0; i <= 2; i += 1) {
    const p = i * step;
    h.fillStyle = rgba(46, 46, 46, 1);
    h.fillRect(0, p - 1.5, size, 3);
    h.fillRect(p - 1.5, 0, 3, size);
    c.fillStyle = rgba(150, 138, 126, 0.16);
    c.fillRect(0, p - 1, size, 2);
    c.fillRect(p - 1, 0, 2, size);
  }

  fbm(c, size, 91, { layers: 2, cells: 4, alpha: 0.06 });
  fbm(h, size, 92, { layers: 2, cells: 7, alpha: 0.18 });
  fbm(r, size, 93, { layers: 2, cells: 5, alpha: 0.1 });

  return {
    map: toTexture(color.canvas, { srgb: true, aniso }),
    roughnessMap: toTexture(rough.canvas, { aniso }),
    normalMap: toTexture(heightToNormal(height.canvas, size, 1.4), { aniso }),
  };
}

/* ---------------- 罗盘地毯 ---------------- */

/**
 * 圆形罗盘地毯（参考 docs/art/hikari-room-background.png）：
 * 外圈双金线 + 32 格罗经刻度 + 内圈 + 八芒罗盘星（四长四短，每芒左右两半深浅不同）。
 * 贴在圆盘上，UV 直接用 CircleGeometry 自带的 0..1，不要套世界坐标。
 */
function rugSet(size, aniso) {
  const color = surface(size);
  const rough = surface(size);
  const height = surface(size);
  const c = color.ctx;
  const r = rough.ctx;
  const h = height.ctx;
  const R = size / 2;
  const gold = '#ab7a2b';
  const goldLt = '#d8a65a';
  const line = (wv) => size * wv;

  // 底：中心偏暖白，边缘明显偏粉（参考图里外圈是一整条粉色地毯边）
  const base = c.createRadialGradient(R, R, 0, R, R, R);
  base.addColorStop(0, '#fdf1ef');
  base.addColorStop(0.50, '#f8dcdd');
  base.addColorStop(0.80, '#f2cdd3');
  base.addColorStop(0.93, '#eec3cb');
  base.addColorStop(1, '#e2b3bd');
  c.fillStyle = base;
  c.fillRect(0, 0, size, size);

  r.fillStyle = '#efefef';
  r.fillRect(0, 0, size, size);
  h.fillStyle = '#8a8a8a';
  h.fillRect(0, 0, size, size);

  // 绒面：极淡的明暗斑 + 一点玫瑰色云纹，避免大面积死平
  fbm(c, size, 501, { layers: 3, cells: 5, alpha: 0.085 });
  fbm(c, size, 504, { layers: 2, cells: 13, alpha: 0.055 });
  fbm(h, size, 502, { layers: 2, cells: 9, alpha: 0.16 });
  fbm(r, size, 503, { layers: 2, cells: 6, alpha: 0.10 });
  c.save();
  c.globalCompositeOperation = 'overlay';
  c.fillStyle = 'rgba(214,150,160,0.10)';
  c.beginPath();
  c.arc(R, R, R * 0.86, 0, Math.PI * 2);
  c.fill();
  c.restore();

  const circle = (rad, lw, stroke) => {
    c.beginPath();
    c.arc(R, R, rad, 0, Math.PI * 2);
    c.lineWidth = lw;
    c.strokeStyle = stroke;
    c.stroke();
    // 金线在地毯上是「织进去」的，高度略微抬起，粗糙度更低
    h.beginPath();
    h.arc(R, R, rad, 0, Math.PI * 2);
    h.lineWidth = lw * 1.4;
    h.strokeStyle = 'rgba(214,214,214,0.75)';
    h.stroke();
    r.beginPath();
    r.arc(R, R, rad, 0, Math.PI * 2);
    r.lineWidth = lw * 1.6;
    r.strokeStyle = 'rgba(150,150,150,0.6)';
    r.stroke();
  };

  // 外圈双线
  circle(R * 0.978, line(0.0060), gold);
  circle(R * 0.936, line(0.0050), gold);

  // 罗经刻度：32 格，正四向加长
  for (let i = 0; i < 32; i += 1) {
    const a = (i / 32) * Math.PI * 2;
    const long = i % 4 === 0;
    const minor = i % 2 === 0;
    const r1 = R * 0.928;
    const r2 = R * (long ? 0.866 : minor ? 0.888 : 0.902);
    const lw = long ? line(0.0085) : minor ? line(0.0045) : line(0.0030);
    const p1 = [R + Math.cos(a) * r1, R + Math.sin(a) * r1];
    const p2 = [R + Math.cos(a) * r2, R + Math.sin(a) * r2];
    c.beginPath();
    c.moveTo(p1[0], p1[1]);
    c.lineTo(p2[0], p2[1]);
    c.lineWidth = lw;
    c.strokeStyle = long ? gold : goldLt;
    c.stroke();
    h.beginPath();
    h.moveTo(p1[0], p1[1]);
    h.lineTo(p2[0], p2[1]);
    h.lineWidth = lw * 1.4;
    h.strokeStyle = 'rgba(200,200,200,0.7)';
    h.stroke();
  }

  // 内圈：双线，夹一圈 16 个小菱形刻度
  circle(R * 0.640, line(0.0050), gold);
  circle(R * 0.608, line(0.0030), goldLt);
  for (let i = 0; i < 16; i += 1) {
    const a = (i / 16) * Math.PI * 2 + Math.PI / 16;
    const rad = R * 0.624;
    const s = R * 0.012;
    c.save();
    c.translate(R + Math.cos(a) * rad, R + Math.sin(a) * rad);
    c.rotate(a);
    c.beginPath();
    c.moveTo(-s, 0);
    c.lineTo(0, -s * 0.55);
    c.lineTo(s, 0);
    c.lineTo(0, s * 0.55);
    c.closePath();
    c.fillStyle = gold;
    c.fill();
    c.restore();
  }

  // 八芒罗盘星：四长四短；每芒左右两半一浅一深，做出罗盘纸折角的立体感
  const star = (a, tip, half, base, lightFill, darkFill) => {
    const t = [Math.cos(a) * tip, Math.sin(a) * tip];
    const l = [Math.cos(a + Math.PI / 2) * half, Math.sin(a + Math.PI / 2) * half];
    const rr = [Math.cos(a - Math.PI / 2) * half, Math.sin(a - Math.PI / 2) * half];
    const b = [Math.cos(a) * base, Math.sin(a) * base];
    c.save();
    c.translate(R, R);
    c.beginPath();
    c.moveTo(t[0], t[1]);
    c.lineTo(l[0], l[1]);
    c.lineTo(b[0], b[1]);
    c.closePath();
    c.fillStyle = lightFill;
    c.fill();
    c.beginPath();
    c.moveTo(t[0], t[1]);
    c.lineTo(rr[0], rr[1]);
    c.lineTo(b[0], b[1]);
    c.closePath();
    c.fillStyle = darkFill;
    c.fill();
    c.beginPath();
    c.moveTo(t[0], t[1]);
    c.lineTo(l[0], l[1]);
    c.lineTo(b[0], b[1]);
    c.lineTo(rr[0], rr[1]);
    c.closePath();
    c.lineWidth = line(0.0055);
    c.strokeStyle = gold;
    c.stroke();
    c.restore();
  };

  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
    const long = i % 2 === 0;
    star(a, long ? R * 0.632 : R * 0.435, long ? R * 0.052 : R * 0.040,
      R * 0.052, 'rgba(255,250,244,0.96)', 'rgba(233,193,176,0.96)');
  }

  // 中心小环 + 八个小箭镞
  circle(R * 0.056, line(0.0045), gold);
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * Math.PI * 2;
    const rad = R * 0.085;
    const s = R * 0.017;
    c.save();
    c.translate(R + Math.cos(a) * rad, R + Math.sin(a) * rad);
    c.rotate(a);
    c.beginPath();
    c.moveTo(s, 0);
    c.lineTo(-s * 0.4, -s * 0.7);
    c.lineTo(-s * 0.4, s * 0.7);
    c.closePath();
    c.fillStyle = 'rgba(226,190,140,0.95)';
    c.fill();
    c.restore();
  }

  return {
    map: toTexture(color.canvas, { srgb: true, aniso }),
    roughnessMap: toTexture(rough.canvas, { aniso }),
    normalMap: toTexture(heightToNormal(height.canvas, size, 1.6), { aniso }),
  };
}

/* ---------------- 按世界坐标重写 UV ---------------- */

/**
 * BoxGeometry 每个面的 UV 都是 0..1 —— 2m 的墙面和 0.3m 的抽屉共用一张图，
 * 木纹会被拉伸好几倍。这里在合并之后按「世界坐标 + 主轴投影」重写 UV：
 * 每块面的纹素密度一致，木纹不会被拉长，也不会出现接缝错位。
 *
 * scale = 一张贴图对应多少米。
 */
export function applyWorldUV(mesh, scale) {
  const geo = mesh.geometry;
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  if (!pos || !nor) return;

  const uv = new Float32Array(pos.count * 2);
  const inv = 1 / scale;

  for (let i = 0; i < pos.count; i += 1) {
    const nx = Math.abs(nor.getX(i));
    const ny = Math.abs(nor.getY(i));
    const nz = Math.abs(nor.getZ(i));
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);

    let u;
    let v;
    if (ny >= nx && ny >= nz) {
      u = x * inv;            // 朝上的面（地板/台面）：用 XZ
      v = z * inv;
    } else if (nz >= nx) {
      u = x * inv;            // 朝前后的面：用 XY
      v = y * inv;
    } else {
      u = z * inv;            // 朝左右的面：用 ZY
      v = y * inv;
    }
    uv[i * 2] = u;
    uv[i * 2 + 1] = v;
  }

  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

/** 一张贴图覆盖多少米 —— 与各套生成函数的假设保持一致 */
export const UV_SCALE = {
  'floor:wood': 2.4,
  'floor:stone': 1.8,
  wall: 2.4,
  fabric: 0.55,
  'fabric:rose': 0.55,
  wood: 1.1,
  woodDark: 1.1,
  woodPale: 1.1,
  sheet: 0.35,
  pillow: 0.35,
  duvet: 0.55,
  throw: 0.42,
  cushion: 0.42,
};

/** 按材质名给整组建模结果补 UV；不认识的材质跳过 */
export function applyUVByMaterial(group) {
  if (!group) return;
  group.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    const scale = UV_SCALE[o.material.name];
    if (scale) applyWorldUV(o, scale);
  });
}

/* ---------------- 单例 ---------------- */

let cache = null;

/**
 * 第一次调用时才生成（约 30–60ms，桌面），之后复用。
 * 分辨率跟着首次调用时的画质判断走。
 */
export function getTextures() {
  if (cache) return cache;
  const low = typeof navigator !== 'undefined'
    && (navigator.hardwareConcurrency <= 4 || (navigator.maxTouchPoints > 0 && Math.min(screen.width, screen.height) < 500))
    || location.search.includes('quality=low');

  const woodSize = low ? 512 : 1024;
  const midSize = low ? 256 : 512;
  const smallSize = low ? 128 : 256;

  const t0 = performance.now();
  cache = {
    wood: woodSet(woodSize, 4),
    stone: stoneSet(midSize, 4),
    wall: wallSet(midSize, 4),
    fabric: fabricSet(smallSize, 4),
    grain: grainSet(midSize, 4),
    linen: linenSet(smallSize, 4),
    velvet: velvetSet(smallSize, 4),
    quilt: quiltSet(smallSize, 4),
    rug: rugSet(low ? 512 : 1024, 4),
    low,
  };
  cache.buildMs = Math.round(performance.now() - t0);
  return cache;
}

/** 渲染器建好之后再把各向异性拉满，不用重新生成贴图 */
export function setAnisotropy(max) {
  if (!cache) return;
  const sets = [cache.wood, cache.stone, cache.wall, cache.fabric,
    cache.grain, cache.linen, cache.velvet, cache.quilt, cache.rug];
  for (const set of sets) {
    for (const tex of [set.map, set.roughnessMap, set.normalMap]) {
      if (tex) tex.anisotropy = max;
    }
  }
}

/**
 * 时间 → 光照参数。
 *
 * 纯函数，不 import three，所以 `node --test` 能直接跑（见 tests/daynight.test.mjs）。
 * 对外角度用「度」，方向向量是单位向量。
 *
 * 太阳轨迹被放在房间的北侧：这栋房子两扇大窗（阳台落地窗、厨房窗）都朝北，
 * 太阳走南边的话正午反而照不进来。为观感让步，没有按北半球真实方位做。
 */

const DEG = Math.PI / 180;

export const DAY_START = 6;
export const DAY_END = 18;
export const MAX_ELEVATION = 62;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** 0..1 的平滑过渡，端点处一阶导为 0 */
export function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** 24 小时环绕：-1 → 23，25 → 1 */
export function wrapHours(h) {
  return ((h % 24) + 24) % 24;
}

export function formatClock(hours) {
  const h = wrapHours(hours);
  const hh = Math.floor(h);
  const mm = Math.floor((h - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function phaseName(hours) {
  const h = wrapHours(hours);
  if (h < 5) return '深夜';
  if (h < 7) return '黎明';
  if (h < 11) return '清晨';
  if (h < 14) return '正午';
  if (h < 17) return '午后';
  if (h < 19) return '黄昏';
  if (h < 22) return '入夜';
  return '深夜';
}

function lerpHex(a, b, t) {
  const ar = (a >> 16) & 255;
  const ag = (a >> 8) & 255;
  const ab = a & 255;
  const br = (b >> 16) & 255;
  const bg = (b >> 8) & 255;
  const bb = b & 255;
  const r = Math.round(ar + (br - ar) * t);
  const g = Math.round(ag + (bg - ag) * t);
  const bl = Math.round(ab + (bb - ab) * t);
  return (r << 16) | (g << 8) | bl;
}

/** 天空色板按太阳仰角取关键帧，中间线性插值 */
const SKY_KEYS = [
  { el: -24, top: 0x05060f, mid: 0x0a1024, low: 0x141a30, sun: 0x1a2340 },
  { el: -8, top: 0x16203f, mid: 0x3c3c63, low: 0x8a5f60, sun: 0xff8a4c },
  { el: 1, top: 0x35548c, mid: 0xc07f74, low: 0xffcbb0, sun: 0xffa164 },
  { el: 10, top: 0x2c6cb4, mid: 0x9dc4e8, low: 0xffe0c9, sun: 0xffd3a0 },
  { el: 30, top: 0x2a66ad, mid: 0x8fc0ea, low: 0xe9f0f7, sun: 0xfff1dc },
  { el: 62, top: 0x2360a8, mid: 0x86b9e6, low: 0xdfeaf4, sun: 0xfff8ee },
];

function skyKeyAt(elevation) {
  const first = SKY_KEYS[0];
  const last = SKY_KEYS[SKY_KEYS.length - 1];
  if (elevation <= first.el) return first;
  if (elevation >= last.el) return last;
  for (let i = 1; i < SKY_KEYS.length; i += 1) {
    const hi = SKY_KEYS[i];
    if (elevation <= hi.el) {
      const lo = SKY_KEYS[i - 1];
      const t = (elevation - lo.el) / (hi.el - lo.el);
      return {
        top: lerpHex(lo.top, hi.top, t),
        mid: lerpHex(lo.mid, hi.mid, t),
        low: lerpHex(lo.low, hi.low, t),
        sun: lerpHex(lo.sun, hi.sun, t),
      };
    }
  }
  return last;
}

/**
 * 采样某个时刻的全部光照参数。
 * @param {number} hours 0..24（会自动环绕）
 */
export function sample(hours) {
  const h = wrapHours(hours);
  // t: 0 = 06:00 日出，1 = 18:00 日落；夜间继续延伸（elevation 变负）
  const t = (h - DAY_START) / (DAY_END - DAY_START);
  const elevation = Math.sin(Math.PI * t) * MAX_ELEVATION;
  const theta = Math.PI * t;
  const ce = Math.cos(elevation * DEG);
  const dir = [Math.cos(theta) * ce, Math.sin(elevation * DEG), -Math.sin(theta) * ce];

  const k = skyKeyAt(elevation);
  const day = smoothstep(-2, 10, elevation);
  // 开灯曲线比「天亮」曲线早开始：太阳压到 24° 以下室内就偏暗了，
  // 这时候再等到天黑才开灯，黄昏会出现一段「太阳弱、灯也没开」的暗档。
  const lamp = 1 - smoothstep(1, 24, elevation);
  const stars = 1 - smoothstep(-9, -1, elevation);
  const sinEl = Math.max(0, Math.sin(elevation * DEG));

  return {
    hours: h,
    t,
    elevation,
    dir,
    sunColor: k.sun,
    sunIntensity: 1.9 * Math.pow(sinEl, 0.65),
    hemiIntensity: 0.10 + 0.25 * day,
    hemiSky: k.mid,
    hemiGround: lerpHex(0x171a20, 0x9d8266, day),
    bounceIntensity: 0.04 + 0.26 * day,
    exposure: 1.0 + 0.22 * (1 - day),
    lamp,
    stars,
    day,
    sky: { top: k.top, mid: k.mid, low: k.low },
    ground: lerpHex(0x0d1219, 0x8b9b84, day),
    towers: lerpHex(0x141b2c, 0x5b6f86, day),
  };
}

// Museum-grade Hi-Bit Procedural Pixel-Art Sprite, Font & Parallax Generator for ESTRATO.
// Unified 24x24 block grid, 36x36 articulated Exo-Rig sprites, 64x64 Guardians, 5x7 bitmap font,
// Bayer 4x4 ordered dithering, and hue-shifted color ramps. All rendered with imageSmoothingEnabled = false.

import { AimDir, ArtifactId, ChassisId, COLOR_SYMBOLS, EnemySpeciesId, MaterialId, RigPose, RigUpgrades, StorySpeaker } from '../types/game';
import { ARTIFACTS } from '../data/collectibles';

export const TILE_PX = 24;
const spriteCache = new Map<string, HTMLCanvasElement>();

function getCached(key: string): HTMLCanvasElement | undefined {
  return spriteCache.get(key);
}

function setCached(key: string, canvas: HTMLCanvasElement): HTMLCanvasElement {
  if (spriteCache.size > 2400) {
    let toRemove = 500;
    for (const k of spriteCache.keys()) {
      spriteCache.delete(k);
      if (--toRemove <= 0) break;
    }
  }
  spriteCache.set(key, canvas);
  return canvas;
}

function hash2D(x: number, y: number, seed: number): number {
  let n = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

// 4x4 Ordered Bayer Matrix normalized to [-0.5, +0.5]
const BAYER4 = [
  [0 / 16 - 0.5, 8 / 16 - 0.5, 2 / 16 - 0.5, 10 / 16 - 0.5],
  [12 / 16 - 0.5, 4 / 16 - 0.5, 14 / 16 - 0.5, 6 / 16 - 0.5],
  [3 / 16 - 0.5, 11 / 16 - 0.5, 1 / 16 - 0.5, 9 / 16 - 0.5],
  [15 / 16 - 0.5, 7 / 16 - 0.5, 13 / 16 - 0.5, 5 / 16 - 0.5],
];

function bayerAt(x: number, y: number): number {
  return BAYER4[y & 3][x & 3];
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return [120, 120, 130];
  const num = parseInt(clean, 16);
  if (Number.isNaN(num)) return [120, 120, 130];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function rgbToStr(r: number, g: number, b: number, a = 1): string {
  const cr = Math.max(0, Math.min(255, Math.round(r)));
  const cg = Math.max(0, Math.min(255, Math.round(g)));
  const cb = Math.max(0, Math.min(255, Math.round(b)));
  return a >= 1 ? `rgb(${cr},${cg},${cb})` : `rgba(${cr},${cg},${cb},${a})`;
}

function mixRgbVal(
  a: [number, number, number],
  b: [number, number, number],
  t: number
): [number, number, number] {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

function mixRgb(a: [number, number, number], b: [number, number, number], t: number): string {
  const [r, g, bl] = mixRgbVal(a, b, t);
  return rgbToStr(r, g, bl);
}

function shadeRgb(rgb: [number, number, number], factor: number): string {
  if (factor >= 0) {
    return mixRgb(rgb, [255, 255, 255], Math.min(1, factor));
  }
  return mixRgb(rgb, [0, 0, 0], Math.min(1, -factor));
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      case bn:
        h = (rn - gn) / d + 4;
        break;
    }
    h *= 60;
  }
  return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hn = (((h % 360) + 360) % 360) / 360;
  if (s <= 0.001) {
    const v = Math.round(Math.max(0, Math.min(1, l)) * 255);
    return [v, v, v];
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(hue2rgb(p, q, hn + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, hn) * 255),
    Math.round(hue2rgb(p, q, hn - 1 / 3) * 255),
  ];
}

function shiftHueToward(h: number, targetH: number, deg: number): number {
  let diff = ((targetH - h + 540) % 360) - 180;
  if (Math.abs(diff) <= deg) return targetH;
  return (h + Math.sign(diff) * deg + 360) % 360;
}

export interface HueShiftedRamp {
  outline: string;
  dark: string;
  mid: string;
  light: string;
  specular: string;
  outlineRgb: [number, number, number];
  darkRgb: [number, number, number];
  midRgb: [number, number, number];
  lightRgb: [number, number, number];
  specularRgb: [number, number, number];
}

export function buildHueShiftedRamp(hex: string): HueShiftedRamp {
  const rgb = hexToRgb(hex);
  const [h, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2]);

  // Special handling for near-monochrome shades (Stratum V / VI)
  if (s < 0.08) {
    const outL = Math.max(0.05, Math.min(0.14, l * 0.25));
    const darkL = Math.max(0.12, l - 0.22);
    const midL = l;
    const lightL = Math.min(0.92, l + 0.18);
    const specL = Math.min(1.0, l + 0.34);

    const outRgb = hslToRgb(240, 0.16, outL);
    const darkRgb = hslToRgb(235, 0.1, darkL);
    const midRgb = rgb;
    const lightRgb = hslToRgb(48, 0.08, lightL);
    const specRgb = hslToRgb(48, 0.04, specL);
    return {
      outline: rgbToStr(...outRgb),
      dark: rgbToStr(...darkRgb),
      mid: rgbToStr(...midRgb),
      light: rgbToStr(...lightRgb),
      specular: rgbToStr(...specRgb),
      outlineRgb: outRgb,
      darkRgb,
      midRgb,
      lightRgb,
      specularRgb: specRgb,
    };
  }

  const isCoolCyanBlue = h >= 180 && h <= 255;
  const highlightTarget = isCoolCyanBlue ? 190 : 54;

  const outH = shiftHueToward(h, 245, 28);
  const darkH = shiftHueToward(h, 250, 18);
  const lightH = shiftHueToward(h, highlightTarget, 14);
  const specH = shiftHueToward(h, isCoolCyanBlue ? 185 : 50, 22);

  const outRgb = hslToRgb(outH, Math.min(1, s * 0.85 + 0.12), Math.max(0.07, Math.min(0.16, l * 0.28)));
  const darkRgb = hslToRgb(darkH, Math.min(1, s + 0.08), Math.max(0.12, l - 0.21));
  const midRgb = rgb;
  const lightRgb = hslToRgb(lightH, Math.min(1, s + 0.04), Math.min(0.88, l + 0.17));
  const specRgb = hslToRgb(specH, Math.max(0.15, s - 0.12), Math.min(0.97, l + 0.34));

  return {
    outline: rgbToStr(...outRgb),
    dark: rgbToStr(...darkRgb),
    mid: rgbToStr(...midRgb),
    light: rgbToStr(...lightRgb),
    specular: rgbToStr(...specRgb),
    outlineRgb: outRgb,
    darkRgb,
    midRgb,
    lightRgb,
    specularRgb: specRgb,
  };
}

function createPixelCanvas(w = TILE_PX, h = TILE_PX): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  return [canvas, ctx];
}

// ==================== 5x7 CRISP PIXEL BITMAP FONT ====================

const GLYPH_5X7: Record<string, string[]> = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '0': ['01110', '10011', '10101', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  Á: ['00100', '01010', '10001', '11111', '10001', '10001', '10001'],
  É: ['00100', '11111', '10000', '11110', '10000', '10000', '11111'],
  Í: ['00100', '01110', '00100', '00100', '00100', '00100', '01110'],
  Ó: ['00100', '01110', '10001', '10001', '10001', '10001', '01110'],
  Ú: ['00100', '10001', '10001', '10001', '10001', '10001', '01110'],
  Ñ: ['01110', '00000', '10001', '11001', '10101', '10011', '10001'],
  Ü: ['01010', '00000', '10001', '10001', '10001', '10001', '01110'],
  '₂': ['00000', '00000', '01110', '00010', '01110', '01000', '01110'],
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '×': ['00000', '10001', '01010', '00100', '01010', '10001', '00000'],
  '%': ['11001', '11010', '00100', '00100', '01011', '10011', '00000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  ',': ['00000', '00000', '00000', '00000', '00110', '00100', '01000'],
  ':': ['00000', '01100', '01100', '00000', '01100', '01100', '00000'],
  '/': ['00001', '00010', '00100', '00100', '01000', '10000', '00000'],
  '!': ['00100', '00100', '00100', '00100', '00100', '00000', '00100'],
  '¡': ['00100', '00000', '00100', '00100', '00100', '00100', '00100'],
  '?': ['01110', '10001', '00010', '00100', '00100', '00000', '00100'],
  '¿': ['00100', '00000', '00100', '00100', '01000', '10001', '01110'],
  '(': ['00010', '00100', '01000', '01000', '01000', '00100', '00010'],
  ')': ['01000', '00100', '00010', '00010', '00010', '00100', '01000'],
  '[': ['01110', '01000', '01000', '01000', '01000', '01000', '01110'],
  ']': ['01110', '00010', '00010', '00010', '00010', '00010', '01110'],
  '·': ['00000', '00000', '00000', '00100', '00000', '00000', '00000'],
  "'": ['00100', '00100', '01000', '00000', '00000', '00000', '00000'],
  '"': ['01010', '01010', '00000', '00000', '00000', '00000', '00000'],
  '*': ['00100', '10101', '01110', '11111', '01110', '10101', '00100'],
  '▲': ['00100', '00100', '01110', '01110', '11111', '11111', '00000'],
  '▼': ['00000', '11111', '11111', '01110', '01110', '00100', '00100'],
  '◀': ['00010', '00110', '01110', '11110', '01110', '00110', '00010'],
  '▶': ['01000', '01100', '01110', '01111', '01110', '01100', '01000'],
  '★': ['00100', '00100', '11111', '01110', '01010', '10001', '00000'],
  '◆': ['00100', '01110', '11111', '11111', '01110', '00100', '00000'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

function normalizeGlyphChar(ch: string): string {
  if (GLYPH_5X7[ch]) return ch;
  const up = ch.toUpperCase();
  if (GLYPH_5X7[up]) return up;
  if (ch === '–' || ch === '—') return '-';
  return ' ';
}

export function measurePixelTextWidth(text: string, scale = 1): number {
  if (!text) return 0;
  const s = Math.max(1, Math.round(scale));
  return Math.max(0, (text.length * 6 - 1) * s);
}

export function drawPixelText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  opts?: {
    align?: 'left' | 'center' | 'right';
    scale?: number;
    outline?: string;
    shadow?: boolean;
  }
): void {
  if (!text) return;
  const scale = Math.max(1, Math.round(opts?.scale ?? 1));
  const align = opts?.align ?? 'left';
  const outline = opts?.outline ?? '#09090B';
  const shadow = opts?.shadow ?? true;

  const totalW = measurePixelTextWidth(text, scale);
  let startX = Math.round(x);
  if (align === 'center') startX = Math.round(x - totalW * 0.5);
  else if (align === 'right') startX = Math.round(x - totalW);
  const startY = Math.round(y);

  const chars = Array.from(text);

  // Pass 1: Crisp 1-pixel dark outline + optional drop shadow
  if (outline !== 'none') {
    ctx.fillStyle = outline;
    for (let i = 0; i < chars.length; i++) {
      const glyph = GLYPH_5X7[normalizeGlyphChar(chars[i])];
      const gx = startX + i * 6 * scale;
      for (let r = 0; r < 7; r++) {
        const row = glyph[r];
        for (let c = 0; c < 5; c++) {
          if (row[c] === '1') {
            const px = gx + c * scale;
            const py = startY + r * scale;
            ctx.fillRect(px - scale, py, scale, scale);
            ctx.fillRect(px + scale, py, scale, scale);
            ctx.fillRect(px, py - scale, scale, scale);
            ctx.fillRect(px, py + scale, scale, scale);
            if (shadow) {
              ctx.fillRect(px + scale, py + scale, scale, scale);
            }
          }
        }
      }
    }
  }

  // Pass 2: Crisp foreground pixels
  ctx.fillStyle = color;
  for (let i = 0; i < chars.length; i++) {
    const glyph = GLYPH_5X7[normalizeGlyphChar(chars[i])];
    const gx = startX + i * 6 * scale;
    for (let r = 0; r < 7; r++) {
      const row = glyph[r];
      for (let c = 0; c < 5; c++) {
        if (row[c] === '1') {
          ctx.fillRect(gx + c * scale, startY + r * scale, scale, scale);
        }
      }
    }
  }
}

// ==================== 4-LAYER PARALLAX RETRO CAVERN BACKGROUNDS ====================

export function getDeepVistaTile(
  stratumId: number,
  bgHex: string,
  borderHex: string,
  accentHex: string,
  isLightMode = false
): HTMLCanvasElement {
  const key = `VISTA_${stratumId}_${bgHex}_${borderHex}_${accentHex}_${isLightMode ? 1 : 0}`;
  const cached = getCached(key);
  if (cached) return cached;

  const W = 128;
  const H = 128;
  const [canvas, ctx] = createPixelCanvas(W, H);
  const bgRgb = hexToRgb(bgHex);
  const bdRgb = hexToRgb(borderHex);
  const accRgb = hexToRgb(accentHex);

  // Subtle deep abyssal Bayer-dithered gradient backdrop
  for (let py = 0; py < H; py++) {
    const depthShade = Math.sin((py / H) * Math.PI * 2) * 0.08;
    for (let px = 0; px < W; px++) {
      const b = bayerAt(px, py) * 0.07;
      ctx.fillStyle = shadeRgb(bgRgb, depthShade + b - (isLightMode ? 0.04 : 0.14));
      ctx.fillRect(px, py, 1, 1);
    }
  }

  const silDark = isLightMode ? mixRgb(bgRgb, bdRgb, 0.45) : shadeRgb(bgRgb, -0.42);
  const silMid = isLightMode ? mixRgb(bgRgb, bdRgb, 0.25) : mixRgb(bgRgb, bdRgb, 0.24);
  const silHi = mixRgb(bgRgb, accRgb, isLightMode ? 0.25 : 0.22);

  if (stratumId === 1) {
    // Subterranean mega-turbine gears & exhaust silhouettes
    const drawGear = (cx: number, cy: number, rad: number) => {
      for (let y = -rad - 4; y <= rad + 4; y++) {
        for (let x = -rad - 4; x <= rad + 4; x++) {
          const d = Math.hypot(x, y);
          const ang = Math.atan2(y, x);
          const tooth = Math.sin(ang * 8) > 0.3 ? 3 : 0;
          if (d <= rad + tooth && d >= rad * 0.42) {
            const px = (cx + x + W) % W;
            const py = (cy + y + H) % H;
            ctx.fillStyle = d > rad - 2 ? silMid : silDark;
            ctx.fillRect(px, py, 1, 1);
          }
        }
      }
    };
    drawGear(34, 42, 22);
    drawGear(96, 98, 18);
    ctx.fillStyle = silDark;
    ctx.fillRect(0, 62, W, 8);
    ctx.fillStyle = silHi;
    ctx.fillRect(0, 62, W, 1);
  } else if (stratumId === 2) {
    // Cathedral ice arches & giant suspended crystal stalactites
    ctx.fillStyle = silDark;
    for (const [cx, baseW, len] of [
      [24, 18, 48],
      [78, 22, 56],
      [112, 14, 38],
    ]) {
      for (let i = 0; i < len; i++) {
        const w = Math.max(1, Math.round((1 - i / len) * (baseW * 0.5)));
        ctx.fillStyle = silDark;
        ctx.fillRect(cx - w, i, w * 2, 1);
        ctx.fillStyle = silHi;
        ctx.fillRect(cx - w, i, 2, 1);
      }
    }
  } else if (stratumId === 3) {
    // Cascading distant magma falls behind basalt pillars
    ctx.fillStyle = silDark;
    ctx.fillRect(10, 0, 20, H);
    ctx.fillRect(92, 0, 22, H);
    for (let py = 0; py < H; py++) {
      const wave = Math.round(Math.sin(py * 0.14) * 4);
      ctx.fillStyle = 'rgba(234, 88, 12, 0.25)';
      ctx.fillRect(54 + wave, py, 12, 1);
      if ((py + wave) % 4 < 2) {
        ctx.fillStyle = 'rgba(250, 204, 21, 0.22)';
        ctx.fillRect(58 + wave, py, 4, 1);
      }
    }
  } else if (stratumId === 4) {
    // Sunken abyssal ribs & pressure domes
    ctx.fillStyle = silDark;
    for (let ry = 16; ry < H; ry += 42) {
      ctx.fillRect(0, ry, W, 10);
      ctx.fillStyle = silMid;
      ctx.fillRect(0, ry, W, 2);
      ctx.fillStyle = silDark;
    }
    ctx.strokeStyle = silHi;
    ctx.lineWidth = 2;
    ctx.strokeRect(42, 34, 44, 60);
  } else if (stratumId === 5) {
    // Floating geometric quantum obelisks
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fillRect(22, 16, 16, 52);
    ctx.fillRect(88, 56, 18, 56);
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fillRect(22, 16, 16, 2);
    ctx.fillRect(88, 56, 18, 2);
  } else if (stratumId === 6) {
    // Alabaster temple colonnades & golden frieze
    ctx.fillStyle = silDark;
    ctx.fillRect(16, 0, 14, H);
    ctx.fillRect(98, 0, 14, H);
    ctx.fillStyle = silHi;
    ctx.fillRect(16, 0, 2, H);
    ctx.fillRect(98, 0, 2, H);
    ctx.fillRect(36, 60, 56, 4);
  } else {
    // Stratum 7: Event Horizon fractured cosmic obelisks & gold rings
    ctx.fillStyle = 'rgba(250, 204, 21, 0.14)';
    ctx.fillRect(28, 18, 22, 72);
    ctx.fillRect(82, 42, 18, 68);
    ctx.fillStyle = 'rgba(192, 132, 252, 0.2)';
    ctx.fillRect(28, 18, 22, 3);
    ctx.fillRect(82, 42, 18, 3);
    ctx.fillRect(16, 98, 96, 2);
  }

  return setCached(key, canvas);
}

export function getParallaxCavernTile(
  stratumId: number,
  bgHex: string,
  wallBorderHex: string,
  accentHex: string,
  isLightMode = false
): HTMLCanvasElement {
  const key = `BG_CAVERN_${stratumId}_${bgHex}_${wallBorderHex}_${accentHex}_${isLightMode ? 1 : 0}`;
  const cached = getCached(key);
  if (cached) return cached;

  const W = 96;
  const H = 96;
  const [canvas, ctx] = createPixelCanvas(W, H);
  const bgRgb = hexToRgb(bgHex);
  const bdRgb = hexToRgb(wallBorderHex);
  const accRgb = hexToRgb(accentHex);

  for (let py = 0; py < H; py++) {
    const stratumWave = Math.sin(py * 0.14 + Math.cos(py * 0.05) * 1.8) * 0.08;
    for (let px = 0; px < W; px++) {
      const gx = px >> 2;
      const gy = py >> 2;
      const cellNoise = hash2D(gx % 24, gy % 24, stratumId * 53 + 7);
      const fineNoise = hash2D(px, py, stratumId * 199 + 3);
      const dither = bayerAt(px, py) * 0.08;
      let shift = stratumWave + dither + (cellNoise - 0.5) * 0.16;

      if (fineNoise > 0.93) shift += 0.14;
      else if (fineNoise < 0.07) shift -= 0.18;

      const brickRow = Math.floor(py / 12);
      const brickOffset = (brickRow % 2) * 12;
      const isMortar = py % 12 === 0 || (px + brickOffset) % 24 === 0;
      if (isMortar && cellNoise > 0.35) {
        shift -= isLightMode ? 0.16 : 0.28;
      }

      ctx.fillStyle = shadeRgb(mixRgbVal(bgRgb, bdRgb, 0.35), shift);
      ctx.fillRect(px, py, 1, 1);
    }
  }

  if (stratumId === 1) {
    ctx.fillStyle = shadeRgb(bgRgb, -0.35);
    ctx.fillRect(10, 0, 8, H);
    ctx.fillRect(74, 0, 6, H);
    ctx.fillStyle = shadeRgb(bdRgb, 0.2);
    ctx.fillRect(11, 0, 2, H);
    ctx.fillRect(75, 0, 1, H);

    ctx.fillStyle = '#09090B';
    ctx.fillRect(34, 24, 24, 20);
    ctx.fillStyle = shadeRgb(bdRgb, 0.25);
    ctx.fillRect(34, 24, 24, 1);
    ctx.fillRect(34, 43, 24, 1);
    for (let sy = 27; sy < 42; sy += 3) {
      ctx.fillStyle = shadeRgb(bdRgb, -0.15);
      ctx.fillRect(36, sy, 20, 2);
    }
    ctx.fillStyle = mixRgb(bgRgb, accRgb, 0.45);
    ctx.fillRect(62, 66, 3, 2);
    ctx.fillRect(24, 78, 2, 3);
  } else if (stratumId === 2) {
    const spireCol = mixRgb(bgRgb, accRgb, 0.35);
    const spireHi = mixRgb(bgRgb, [224, 242, 254], 0.4);
    for (const [sx, sy, sh] of [
      [18, 12, 26],
      [68, 46, 30],
    ]) {
      for (let i = 0; i < sh; i++) {
        const w = Math.max(1, Math.round((1 - i / sh) * 8));
        ctx.fillStyle = spireCol;
        ctx.fillRect(sx - w, sy + i, w * 2, 1);
        ctx.fillStyle = spireHi;
        ctx.fillRect(sx - w, sy + i, 1, 1);
      }
    }
  } else if (stratumId === 3) {
    ctx.fillStyle = 'rgba(249, 115, 22, 0.35)';
    for (let py = 0; py < H; py++) {
      const vx = Math.round(48 + Math.sin(py * 0.13) * 14);
      ctx.fillRect(vx - 1, py, 3, 1);
      if (py % 3 !== 0) {
        ctx.fillStyle = 'rgba(253, 224, 71, 0.45)';
        ctx.fillRect(vx, py, 1, 1);
        ctx.fillStyle = 'rgba(249, 115, 22, 0.35)';
      }
    }
  } else if (stratumId === 4) {
    ctx.strokeStyle = shadeRgb(bdRgb, 0.25);
    ctx.lineWidth = 2;
    ctx.strokeRect(12, 12, 72, 72);
    ctx.fillStyle = '#040810';
    ctx.fillRect(36, 36, 24, 24);
    ctx.strokeStyle = 'rgba(163, 230, 53, 0.25)';
    ctx.strokeRect(38, 38, 20, 20);
  } else if (stratumId === 5) {
    ctx.fillStyle = 'rgba(255,255,255,0.09)';
    ctx.fillRect(16, 16, 2, 64);
    ctx.fillRect(78, 16, 2, 64);
    ctx.fillRect(36, 32, 24, 2);
    ctx.fillRect(36, 62, 24, 2);
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(46, 44, 4, 8);
  } else if (stratumId === 6) {
    ctx.fillStyle = 'rgba(181, 142, 62, 0.25)';
    ctx.fillRect(12, 0, 8, H);
    ctx.fillRect(76, 0, 8, H);
    ctx.fillRect(28, 44, 40, 2);
  } else {
    ctx.fillStyle = 'rgba(244, 114, 182, 0.22)';
    ctx.fillRect(18, 14, 60, 2);
    ctx.fillRect(18, 80, 60, 2);
    ctx.fillStyle = 'rgba(250, 204, 21, 0.26)';
    ctx.fillRect(46, 20, 4, 56);
    ctx.fillRect(24, 46, 48, 4);
  }

  return setCached(key, canvas);
}

export function getParallaxMidgroundScaffolding(
  stratumId: number,
  borderHex: string,
  accentHex: string,
  isLightMode = false
): HTMLCanvasElement {
  const key = `BG_MID216_${stratumId}_${borderHex}_${accentHex}_${isLightMode ? 1 : 0}`;
  const cached = getCached(key);
  if (cached) return cached;

  const W = 216;
  const H = 96;
  const [canvas, ctx] = createPixelCanvas(W, H);
  const bdRgb = hexToRgb(borderHex);

  const steelDark = isLightMode ? 'rgba(40,40,48,0.22)' : 'rgba(6,8,12,0.62)';
  const steelMid = isLightMode ? 'rgba(90,85,75,0.24)' : shadeRgb(bdRgb, -0.05);
  const steelHi = isLightMode ? 'rgba(181,142,62,0.38)' : shadeRgb(bdRgb, 0.35);

  // Horizontal steel I-beam girder
  ctx.fillStyle = steelDark;
  ctx.fillRect(0, 8, W, 8);
  ctx.fillStyle = steelMid;
  ctx.fillRect(0, 9, W, 5);
  ctx.fillStyle = steelHi;
  ctx.fillRect(0, 9, W, 1);
  for (let rx = 8; rx < W; rx += 16) {
    ctx.fillStyle = steelHi;
    ctx.fillRect(rx, 11, 2, 2);
  }

  // Twin vertical elevator guide rails
  for (const gx of [24, W - 29]) {
    ctx.fillStyle = steelDark;
    ctx.fillRect(gx, 0, 5, H);
    ctx.fillStyle = steelMid;
    ctx.fillRect(gx + 1, 0, 2, H);
    ctx.fillStyle = steelHi;
    ctx.fillRect(gx + 1, 0, 1, H);
    for (let gy = 4; gy < H; gy += 16) {
      ctx.fillStyle = steelDark;
      ctx.fillRect(gx - 1, gy, 7, 3);
    }
  }

  // Hanging pixel chains
  for (const cx of [58, W - 60]) {
    for (let cy = 16; cy < 64; cy += 4) {
      ctx.fillStyle = steelDark;
      ctx.fillRect(cx, cy, 2, 3);
      ctx.fillStyle = steelHi;
      ctx.fillRect(cx, cy, 1, 1);
    }
  }

  // Diagonal lattice truss segments
  for (let i = 0; i < 24; i++) {
    ctx.fillStyle = steelMid;
    ctx.fillRect(29 + i, 16 + i, 2, 2);
    ctx.fillRect(W - 31 - i, 16 + i, 2, 2);
  }

  // Central hanging lantern beacon
  ctx.fillStyle = steelDark;
  ctx.fillRect(W / 2 - 2, 16, 4, 8);
  ctx.fillStyle = accentHex;
  ctx.fillRect(W / 2 - 2, 24, 4, 4);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(W / 2 - 1, 25, 2, 1);

  return setCached(key, canvas);
}

export function getShaftWallStrip(
  wallBg: string,
  wallBorder: string,
  stratumId: number,
  animFrame = 0
): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `WALL20_${stratumId}_${wallBg}_${wallBorder}_${f}`;
  const cached = getCached(key);
  if (cached) return cached;

  const W = 20;
  const H = 48;
  const [canvas, ctx] = createPixelCanvas(W, H);
  const bgRgb = hexToRgb(wallBg);
  const bdRgb = hexToRgb(wallBorder);

  for (let py = 0; py < H; py++) {
    const seam = py % 16 === 0;
    for (let px = 0; px < W; px++) {
      const n = hash2D(px, py, stratumId * 131 + 19);
      let s = seam ? -0.35 : bayerAt(px, py) * 0.12;
      if (n > 0.88) s += 0.16;
      else if (n < 0.12) s -= 0.2;
      ctx.fillStyle = px >= W - 2 ? mixRgb(bgRgb, bdRgb, 0.9) : shadeRgb(bgRgb, s);
      ctx.fillRect(px, py, 1, 1);
    }
  }

  // Industrial hazard chevrons & rivets
  ctx.fillStyle = shadeRgb(bdRgb, 0.38);
  for (let ry = 4; ry < H; ry += 16) {
    ctx.fillRect(2, ry, 2, 2);
    ctx.fillRect(2, ry + 8, 2, 2);
  }
  // Recessed plasma conduit groove
  ctx.fillStyle = '#09090B';
  ctx.fillRect(11, 0, 4, H);

  const pulseColor =
    stratumId === 3
      ? '#FB923C'
      : stratumId === 4
      ? '#A3E635'
      : stratumId === 6
      ? '#FACC15'
      : stratumId === 7
      ? '#F472B6'
      : '#38BDF8';
  const pulseY = (f * 12) % H;
  ctx.fillStyle = pulseColor;
  ctx.fillRect(12, pulseY, 2, 4);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(12, pulseY + 1, 2, 1);

  return setCached(key, canvas);
}

// ==================== 24x24 BIOME-SPECIFIC CONNECTED MINERAL BLOCKS ====================

function drawEmbeddedColorSymbol(
  ctx: CanvasRenderingContext2D,
  colorIdx: number,
  ramp: HueShiftedRamp
): void {
  if (colorIdx < 0) return;
  const sym = COLOR_SYMBOLS[colorIdx % COLOR_SYMBOLS.length];
  const mask: string[] =
    sym === 'CIRCLE'
      ? ['0011100', '0100010', '1000001', '1000001', '1000001', '0100010', '0011100']
      : sym === 'DIAGONALS'
      ? ['1100000', '0110000', '0011000', '1001100', '0100110', '0010011', '0001001']
      : sym === 'CHEVRON'
      ? ['0001000', '0010100', '0100010', '1000001', '0100010', '0000000', '0000000']
      : sym === 'CROSS'
      ? ['0001000', '0001000', '0001000', '1111111', '0001000', '0001000', '0001000']
      : ['1111111', '1000001', '1001001', '1011101', '1001001', '1000001', '1111111'];

  const ox = 8;
  const oy = 8;
  // Chiseled emboss: dark 1px shadow at (x, y-1), bright inner rim at (x, y+1)
  ctx.fillStyle = ramp.dark;
  for (let y = 0; y < 7; y++) {
    for (let x = 0; x < 7; x++) {
      if (mask[y][x] === '1') {
        ctx.fillRect(ox + x, oy + y, 1, 1);
      }
    }
  }
  ctx.fillStyle = ramp.light;
  for (let y = 0; y < 7; y++) {
    for (let x = 0; x < 7; x++) {
      if (mask[y][x] === '1' && y + 1 < 7 && mask[y + 1][x] === '0') {
        ctx.fillRect(ox + x, oy + y + 1, 1, 1);
      }
    }
  }
}

export function getMineralBlockSprite(
  stratumId: number,
  colorHex: string,
  colorIdx: number,
  variant: number,
  joinMask: number, // bitmask: 1=top, 2=right, 4=bottom, 8=left
  isLightMode = false
): HTMLCanvasElement {
  const key = `MIN24_${stratumId}_${colorHex}_${colorIdx}_${variant}_${joinMask}_${isLightMode ? 1 : 0}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas(TILE_PX, TILE_PX);
  const ramp = buildHueShiftedRamp(colorHex);
  const seed = stratumId * 97 + variant * 31 + ramp.midRgb[0];

  const joinTop = (joinMask & 1) !== 0;
  const joinRight = (joinMask & 2) !== 0;
  const joinBottom = (joinMask & 4) !== 0;
  const joinLeft = (joinMask & 8) !== 0;

  for (let py = 0; py < TILE_PX; py++) {
    for (let px = 0; px < TILE_PX; px++) {
      const b = bayerAt(px, py);
      const n = hash2D(px, py, seed);
      let col = ramp.mid;

      if (stratumId === 1) {
        // Layered industrial masonry courses with chipped surface
        const course = py % 8 === 0 || (px + (Math.floor(py / 8) % 2) * 12) % 24 === 0;
        if (course && py > 2 && py < 21) col = ramp.dark;
        else if (py < 6 + b * 4) col = ramp.light;
        else if (py > 18 + b * 4) col = ramp.dark;
        else if (n > 0.92) col = ramp.light;
        else if (n < 0.09) col = ramp.dark;
      } else if (stratumId === 2) {
        // Faceted crystalline glacial slab
        const diag = px + py;
        if (diag < 14 + b * 3 || Math.abs(px - py - 6) <= 1) col = ramp.light;
        else if (diag > 32 + b * 3) col = ramp.dark;
        else if (px - py === 4) col = ramp.specular;
      } else if (stratumId === 3) {
        // Kiln-fired ceramic hexagonal/interlocking bricks
        const seam = py % 6 === 0 || (px + (Math.floor(py / 6) % 2) * 6) % 12 === 0;
        if (seam && py > 2 && py < 21) col = ramp.dark;
        else if (py < 8 + b * 3) col = ramp.light;
        else if (py > 19) col = ramp.dark;
      } else if (stratumId === 4) {
        // Bolted bathysphere hull plate
        const groove = px === 4 || px === 19 || py === 4 || py === 19;
        if (groove) col = ramp.dark;
        else if (py < 9 + b * 2) col = ramp.light;
        else if (py > 16 + b * 2) col = ramp.dark;
      } else if (stratumId === 5) {
        // Quantum monolith scan-facets
        const scan = py % 4 === 0 && b > 0;
        if (scan) col = ramp.dark;
        else if (px + py < 18) col = ramp.light;
        else if (px + py > 30) col = ramp.dark;
      } else if (stratumId === 6) {
        // Stratum VI carved alabaster temple block
        const inner = px === 3 || px === 20 || py === 3 || py === 20;
        if (inner) col = '#B58E3E';
        else if (py < 9 + b * 3) col = ramp.light;
        else if (py > 16 + b * 3) col = ramp.dark;
      } else {
        // Stratum VII Event Horizon fractured gold-violet prism stone
        const diag = Math.abs(px - py) <= 1 || px + py === 23;
        if (diag && b > 0) col = ramp.specular;
        else if (px < 10 && py < 10) col = ramp.light;
        else if (px > 14 && py > 14) col = ramp.dark;
      }

      ctx.fillStyle = col;
      ctx.fillRect(px, py, 1, 1);
    }
  }

  // Sedimentary mineral vein crack
  const crackY = 5 + (variant % 3) * 2;
  ctx.fillStyle = ramp.dark;
  for (let i = 0; i < 6; i++) {
    const cx = 4 + i * 2;
    const cy = Math.max(3, Math.min(20, crackY + ((i + variant) % 3) - 1));
    ctx.fillRect(cx, cy, 1, 1);
    if (i % 2 === 0) {
      ctx.fillStyle = ramp.light;
      ctx.fillRect(cx, cy + 1, 1, 1);
      ctx.fillStyle = ramp.dark;
    }
  }

  // Embedded pixel-art colorblind symbol
  drawEmbeddedColorSymbol(ctx, colorIdx, ramp);

  // Exposed-edge bevels & 1px crisp dark outline (16-state seamless connected textures)
  ctx.fillStyle = ramp.light;
  if (!joinTop) ctx.fillRect(1, 1, TILE_PX - 2, 2);
  if (!joinLeft) ctx.fillRect(1, 1, 2, TILE_PX - 2);

  ctx.fillStyle = ramp.dark;
  if (!joinBottom) ctx.fillRect(1, TILE_PX - 3, TILE_PX - 2, 2);
  if (!joinRight) ctx.fillRect(TILE_PX - 3, 1, 2, TILE_PX - 2);

  ctx.fillStyle = isLightMode ? ramp.dark : ramp.outline;
  if (!joinTop) ctx.fillRect(0, 0, TILE_PX, 1);
  if (!joinLeft) ctx.fillRect(0, 0, 1, TILE_PX);
  if (!joinBottom) ctx.fillRect(0, TILE_PX - 1, TILE_PX, 1);
  if (!joinRight) ctx.fillRect(TILE_PX - 1, 0, 1, TILE_PX);

  // Specular glint on exposed top-left corner
  if (!joinTop && !joinLeft) {
    ctx.fillStyle = ramp.specular;
    ctx.fillRect(1, 1, 4, 1);
    ctx.fillRect(1, 1, 1, 4);
    if (stratumId === 1 || stratumId === 4) {
      // Corner industrial rivet
      ctx.fillStyle = ramp.dark;
      ctx.fillRect(3, 3, 2, 2);
      ctx.fillStyle = ramp.specular;
      ctx.fillRect(3, 3, 1, 1);
    }
  }

  // Connected energy bridge across merged borders
  ctx.fillStyle = ramp.light;
  if (joinRight) ctx.fillRect(TILE_PX - 2, 11, 2, 2);
  if (joinBottom) ctx.fillRect(11, TILE_PX - 2, 2, 2);

  return setCached(key, canvas);
}

// ==================== 24x24 ANIMATED SPECIAL BLOCKS ====================

export function getSlagBlockSprite(
  slagColor: string,
  hp: number,
  isVolatile: boolean,
  variant: number,
  animFrame = 0,
  hitFlash = false
): HTMLCanvasElement {
  const clampedHp = Math.max(1, Math.min(5, hp));
  const f = animFrame & 3;
  const key = `SLAG24_${slagColor}_${clampedHp}_${isVolatile ? 1 : 0}_${variant}_${f}_${hitFlash ? 1 : 0}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas(TILE_PX, TILE_PX);
  if (hitFlash) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(1, 1, TILE_PX - 2, TILE_PX - 2);
    ctx.fillStyle = '#FEF08A';
    ctx.fillRect(3, 3, TILE_PX - 6, TILE_PX - 6);
    return setCached(key, canvas);
  }

  const ramp = buildHueShiftedRamp(isVolatile ? '#233617' : slagColor);
  const seed = 701 + variant * 17;

  for (let py = 0; py < TILE_PX; py++) {
    for (let px = 0; px < TILE_PX; px++) {
      const n = hash2D(px, py, seed);
      const b = bayerAt(px, py);
      if (py === 0 || px === 0 || py === TILE_PX - 1 || px === TILE_PX - 1) {
        ctx.fillStyle = '#09090B';
      } else if (n > 0.86 || (py < 4 && b > 0)) {
        ctx.fillStyle = ramp.light;
      } else if (n < 0.18 || py > 19) {
        ctx.fillStyle = ramp.dark;
      } else {
        ctx.fillStyle = ramp.mid;
      }
      ctx.fillRect(px, py, 1, 1);
    }
  }

  // Crust highlight rim
  ctx.fillStyle = isVolatile ? '#84CC16' : ramp.light;
  ctx.fillRect(1, 1, TILE_PX - 2, 1);
  ctx.fillRect(1, 1, 1, TILE_PX - 2);

  // Flowing magma / acid veins across obsidian boulder
  const veinOuter = isVolatile ? '#4D7C0F' : '#C2410C';
  const veinMid = isVolatile ? '#A3E635' : '#FB923C';
  const veinHot = isVolatile ? '#ECFCCB' : '#FEF08A';
  const pts: [number, number][] = [
    [3, 19], [4, 18], [5, 17], [6, 16], [7, 15], [8, 14], [9, 14], [10, 13],
    [11, 12], [12, 11], [13, 10], [14, 9], [15, 8], [16, 7], [17, 7], [18, 6], [19, 5],
    [10, 15], [11, 16], [12, 17], [13, 18],
  ];
  const dmg = 5 - clampedHp;
  for (let i = 0; i < pts.length; i++) {
    const [vx, vy] = pts[i];
    ctx.fillStyle = veinOuter;
    ctx.fillRect(vx - 1, vy, 3, 1);
    ctx.fillRect(vx, vy - 1, 1, 3);
  }
  for (let i = 0; i < pts.length; i++) {
    const [vx, vy] = pts[i];
    const pulse = (i + f) % 4 === 0 || dmg >= 2;
    ctx.fillStyle = pulse ? veinHot : veinMid;
    ctx.fillRect(vx, vy, 1, 1);
  }

  // Progressive fracture damage cracks
  if (dmg > 0) {
    ctx.fillStyle = '#09090B';
    for (let k = 0; k < dmg; k++) {
      ctx.fillRect(4 + k * 4, 4 + (k % 2) * 2, 3, 2);
      ctx.fillRect(5 + k * 4, 6 + (k % 2) * 2, 2, 3);
    }
  }

  return setCached(key, canvas);
}

export function getRivetBlockSprite(variant: number, animFrame = 0): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `RIVET24_${variant}_${f}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas(TILE_PX, TILE_PX);
  const ramp = buildHueShiftedRamp('#3B4252');

  ctx.fillStyle = '#09090B';
  ctx.fillRect(0, 0, TILE_PX, TILE_PX);
  ctx.fillStyle = ramp.mid;
  ctx.fillRect(1, 1, TILE_PX - 2, TILE_PX - 2);
  ctx.fillStyle = ramp.light;
  ctx.fillRect(1, 1, TILE_PX - 2, 2);
  ctx.fillRect(1, 1, 2, TILE_PX - 2);
  ctx.fillStyle = ramp.dark;
  ctx.fillRect(1, TILE_PX - 3, TILE_PX - 2, 2);
  ctx.fillRect(TILE_PX - 3, 1, 2, TILE_PX - 2);

  // Diagonal structural cross-brace
  for (let i = 3; i < 21; i++) {
    ctx.fillStyle = ramp.dark;
    ctx.fillRect(i, i, 2, 2);
    ctx.fillRect(i, 22 - i, 2, 2);
  }

  // Inner plate
  ctx.fillStyle = ramp.outline;
  ctx.fillRect(5, 5, 14, 14);
  ctx.fillStyle = ramp.mid;
  ctx.fillRect(6, 6, 12, 12);

  // 4 Heavy corner rivets
  for (const [rx, ry] of [
    [3, 3],
    [19, 3],
    [3, 19],
    [19, 19],
  ]) {
    ctx.fillStyle = '#09090B';
    ctx.fillRect(rx - 1, ry - 1, 4, 4);
    ctx.fillStyle = '#E2E8F0';
    ctx.fillRect(rx, ry, 2, 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(rx, ry, 1, 1);
  }

  // Pulsing status core LED
  ctx.fillStyle = f % 2 === 0 ? '#F59E0B' : '#38BDF8';
  ctx.fillRect(10, 10, 4, 4);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(11, 11, 2, 2);

  return setCached(key, canvas);
}

export function getCrystalBlockSprite(
  colorHex: string,
  colorIdx: number,
  triggered: boolean,
  animFrame = 0
): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `CRYS24_${colorHex}_${colorIdx}_${triggered ? 1 : 0}_${f}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas(TILE_PX, TILE_PX);
  const ramp = buildHueShiftedRamp(colorHex);
  const glintOffset = f * 6;

  for (let py = 0; py < TILE_PX; py++) {
    for (let px = 0; px < TILE_PX; px++) {
      if (px === 0 || py === 0 || px === TILE_PX - 1 || py === TILE_PX - 1) {
        ctx.fillStyle = ramp.outline;
      } else {
        const facet = px + py < 23 ? ramp.light : ramp.mid;
        const shine = Math.abs((px + py) - (10 + glintOffset)) <= 1 ? ramp.specular : facet;
        ctx.fillStyle = px > 17 && py > 17 ? ramp.dark : shine;
      }
      ctx.fillRect(px, py, 1, 1);
    }
  }

  // Crisp crystal bevel edge & specular shard
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(1, 1, TILE_PX - 2, 1);
  ctx.fillRect(1, 1, 1, TILE_PX - 2);
  ctx.fillRect(3, 3, 4, 1);
  ctx.fillRect(3, 3, 1, 4);

  drawEmbeddedColorSymbol(ctx, colorIdx, ramp);

  if (triggered) {
    ctx.fillStyle = '#FEF08A';
    ctx.fillRect(4, 6, 16, 1);
    ctx.fillRect(8, 11, 10, 1);
    ctx.fillRect(5, 16, 12, 1);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(11, 6, 2, 11);
  }

  return setCached(key, canvas);
}

export function getConductorBlockSprite(animFrame = 0, hitFlash = false): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `COND24_${f}_${hitFlash ? 1 : 0}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas(TILE_PX, TILE_PX);
  if (hitFlash) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(1, 1, TILE_PX - 2, TILE_PX - 2);
    return setCached(key, canvas);
  }

  // Basalt housing + dark outline
  ctx.fillStyle = '#09090B';
  ctx.fillRect(0, 0, TILE_PX, TILE_PX);
  ctx.fillStyle = '#2A120A';
  ctx.fillRect(1, 1, TILE_PX - 2, TILE_PX - 2);
  ctx.fillStyle = '#7C2D12';
  ctx.fillRect(1, 1, TILE_PX - 2, 2);
  ctx.fillRect(1, 1, 2, TILE_PX - 2);

  // Copper coil frame
  ctx.fillStyle = f % 2 === 0 ? '#F97316' : '#FB923C';
  ctx.fillRect(3, 3, 18, 2);
  ctx.fillRect(3, 19, 18, 2);
  ctx.fillRect(3, 3, 2, 18);
  ctx.fillRect(19, 3, 2, 18);

  // Cardinal gold busbar pins
  ctx.fillStyle = '#FACC15';
  ctx.fillRect(10, 0, 4, 5);
  ctx.fillRect(10, 19, 4, 5);
  ctx.fillRect(0, 10, 5, 4);
  ctx.fillRect(19, 10, 5, 4);
  ctx.fillStyle = '#FEF08A';
  ctx.fillRect(11, 1, 2, 2);
  ctx.fillRect(11, 21, 2, 2);

  // Animated crackling plasma arc core
  ctx.fillStyle = '#180B06';
  ctx.fillRect(6, 6, 12, 12);
  ctx.fillStyle = '#F97316';
  const r = f === 1 || f === 2 ? 4 : 3;
  ctx.fillRect(12 - r, 12 - r, r * 2, r * 2);
  ctx.fillStyle = f % 2 === 0 ? '#FFFFFF' : '#FEF08A';
  ctx.fillRect(10, 10, 4, 4);
  // Animated arc spark
  ctx.fillStyle = '#FEF08A';
  if (f === 0) ctx.fillRect(7, 8, 2, 2);
  else if (f === 1) ctx.fillRect(15, 8, 2, 2);
  else if (f === 2) ctx.fillRect(15, 15, 2, 2);
  else ctx.fillRect(7, 15, 2, 2);

  return setCached(key, canvas);
}

export function getPhaseBlockSprite(
  colorHex: string,
  altColorHex: string,
  colorIdx: number,
  warning: boolean,
  animFrame = 0
): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `PHASE24_${colorHex}_${altColorHex}_${colorIdx}_${warning ? 1 : 0}_${f}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas(TILE_PX, TILE_PX);
  const rampA = buildHueShiftedRamp(colorHex);
  const rampB = buildHueShiftedRamp(altColorHex);

  for (let py = 0; py < TILE_PX; py++) {
    for (let px = 0; px < TILE_PX; px++) {
      if (px === 0 || py === 0 || px === TILE_PX - 1 || py === TILE_PX - 1) {
        ctx.fillStyle = rampA.outline;
        ctx.fillRect(px, py, 1, 1);
        continue;
      }
      const inAltCorner = px + (23 - py) < 11;
      const onSplit = Math.abs(px + (23 - py) - 11) <= 1;
      if (onSplit) {
        ctx.fillStyle = (px + py + f) % 2 === 0 ? '#FFFFFF' : rampB.light;
      } else if (inAltCorner) {
        ctx.fillStyle = px < 5 && py > 18 ? rampB.light : rampB.mid;
      } else {
        const b = bayerAt(px, py);
        ctx.fillStyle = py < 7 + b * 2 ? rampA.light : py > 17 + b * 2 ? rampA.dark : rampA.mid;
      }
      ctx.fillRect(px, py, 1, 1);
    }
  }

  drawEmbeddedColorSymbol(ctx, colorIdx, rampA);

  if (warning && f % 2 === 0) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(1, 1, TILE_PX - 2, 1);
    ctx.fillRect(1, TILE_PX - 2, TILE_PX - 2, 1);
    ctx.fillRect(1, 1, 1, TILE_PX - 2);
    ctx.fillRect(TILE_PX - 2, 1, 1, TILE_PX - 2);
  }

  return setCached(key, canvas);
}

export function getOxygenPodSprite(animFrame = 0): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `O2_24_${f}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas(TILE_PX, TILE_PX);

  // Crisp 1px dark silhouette
  ctx.fillStyle = '#09090B';
  ctx.fillRect(5, 1, 14, 22);
  ctx.fillRect(3, 5, 18, 14);

  // Titanium top & bottom caps with specular
  ctx.fillStyle = '#475569';
  ctx.fillRect(6, 2, 12, 3);
  ctx.fillRect(6, 19, 12, 3);
  ctx.fillStyle = '#94A3B8';
  ctx.fillRect(6, 2, 12, 1);
  ctx.fillRect(6, 19, 12, 1);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(7, 2, 4, 1);

  // Glass cryo-chamber body
  for (let py = 5; py < 19; py++) {
    for (let px = 4; px < 20; px++) {
      ctx.fillStyle =
        px === 4 || px === 19
          ? '#0284C7'
          : px < 9
          ? '#38BDF8'
          : px < 15
          ? '#0EA5E9'
          : '#0369A1';
      ctx.fillRect(px, py, 1, 1);
    }
  }

  // Animated rising cryo bubbles
  const b1 = 16 - ((f * 3) % 10);
  const b2 = 16 - (((f * 3) + 5) % 10);
  ctx.fillStyle = '#E0F2FE';
  ctx.fillRect(8, b1, 3, 3);
  ctx.fillRect(14, b2, 2, 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(8, b1, 1, 1);

  // Glass specular highlight + blinking status LED
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(6, 6, 2, 8);
  ctx.fillStyle = f % 2 === 0 ? '#A3E635' : '#38BDF8';
  ctx.fillRect(15, 2, 2, 2);

  return setCached(key, canvas);
}

export function getGeodeBlockSprite(animFrame = 0): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `GEODE24_${f}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas(TILE_PX, TILE_PX);
  const shell = buildHueShiftedRamp('#312E42');

  // Cracked basalt shell
  ctx.fillStyle = '#09090B';
  ctx.fillRect(0, 0, TILE_PX, TILE_PX);
  for (let py = 1; py < TILE_PX - 1; py++) {
    for (let px = 1; px < TILE_PX - 1; px++) {
      const d = Math.hypot(px - 11.5, py - 11.5);
      if (d < 7.5) {
        ctx.fillStyle = '#1E1028';
      } else {
        const b = bayerAt(px, py);
        ctx.fillStyle = py < 7 + b * 2 ? shell.light : py > 17 ? shell.dark : shell.mid;
      }
      ctx.fillRect(px, py, 1, 1);
    }
  }

  // Inner shimmering golden & magenta crystal spires
  const spires: [number, number, number, string, string][] = [
    [8, 12, 5, '#FACC15', '#FEF08A'],
    [12, 8, 6, '#F472B6', '#FBCFE8'],
    [15, 13, 4, '#FACC15', '#FFFFFF'],
  ];
  for (const [sx, sy, sh, mid, hi] of spires) {
    for (let i = 0; i < sh; i++) {
      ctx.fillStyle = i < 2 ? hi : mid;
      ctx.fillRect(sx - (i >> 1), sy + i, 2 + (i >> 1), 1);
    }
  }

  // Animated 4-frame twinkle cross sparkle
  const sparkCoords: [number, number][] = [
    [7, 7],
    [16, 7],
    [16, 15],
    [8, 16],
  ];
  const [kx, ky] = sparkCoords[f];
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(kx - 1, ky, 3, 1);
  ctx.fillRect(kx, ky - 1, 1, 3);

  return setCached(key, canvas);
}

export function getCryoVentBlockSprite(animFrame = 0): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `CRYO24_${f}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas(TILE_PX, TILE_PX);
  const ramp = buildHueShiftedRamp('#164E63');

  ctx.fillStyle = '#09090B';
  ctx.fillRect(0, 0, TILE_PX, TILE_PX);
  ctx.fillStyle = ramp.mid;
  ctx.fillRect(1, 1, TILE_PX - 2, TILE_PX - 2);
  ctx.fillStyle = '#67E8F9';
  ctx.fillRect(1, 1, TILE_PX - 2, 2);
  ctx.fillRect(1, 1, 2, TILE_PX - 2);

  // Dark circular turbine shroud
  ctx.fillStyle = '#082F49';
  ctx.fillRect(5, 5, 14, 14);

  // Rotating 4-frame turbine blades
  ctx.fillStyle = '#A5F3FC';
  if (f % 2 === 0) {
    ctx.fillRect(6, 11, 12, 2);
    ctx.fillRect(11, 6, 2, 12);
  } else {
    for (let i = -5; i <= 5; i++) {
      ctx.fillRect(11 + i, 11 + i, 2, 2);
      ctx.fillRect(11 + i, 11 - i, 2, 2);
    }
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(10, 10, 4, 4);

  // Frost icicles along top rim
  ctx.fillStyle = '#E0F2FE';
  ctx.fillRect(4, 2, 2, 3);
  ctx.fillRect(10, 2, 3, 2);
  ctx.fillRect(17, 2, 2, 3);

  return setCached(key, canvas);
}

export function getMagmaNodeBlockSprite(animFrame = 0): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `MAGMA24_${f}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas(TILE_PX, TILE_PX);
  ctx.fillStyle = '#09090B';
  ctx.fillRect(0, 0, TILE_PX, TILE_PX);
  ctx.fillStyle = '#3B0D16';
  ctx.fillRect(1, 1, TILE_PX - 2, TILE_PX - 2);

  // Concentric pulsing magma pressure rings
  const ringR = 5 + (f % 2) * 2;
  for (let py = 2; py < 22; py++) {
    for (let px = 2; px < 22; px++) {
      const d = Math.hypot(px - 11.5, py - 11.5);
      if (d < 3.2) ctx.fillStyle = '#FFFFFF';
      else if (d < ringR) ctx.fillStyle = '#FB923C';
      else if (d < ringR + 2.5) ctx.fillStyle = '#F43F5E';
      else continue;
      ctx.fillRect(px, py, 1, 1);
    }
  }

  // Dark iron cage bars over core
  ctx.fillStyle = '#18181B';
  ctx.fillRect(1, 11, 4, 2);
  ctx.fillRect(19, 11, 4, 2);
  ctx.fillRect(11, 1, 2, 4);
  ctx.fillRect(11, 19, 2, 4);

  return setCached(key, canvas);
}

export function getGravelBlockSprite(variant = 0): HTMLCanvasElement {
  const v = variant & 3;
  const key = `GRAVEL24_${v}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas(TILE_PX, TILE_PX);
  ctx.fillStyle = '#09090B';
  ctx.fillRect(0, 0, TILE_PX, TILE_PX);
  ctx.fillStyle = '#451A03';
  ctx.fillRect(1, 1, TILE_PX - 2, TILE_PX - 2);

  const pebbles = [
    [2, 2, 7, 6, '#B45309', '#F59E0B'],
    [10, 2, 6, 5, '#92400E', '#FBBF24'],
    [16, 3, 6, 7, '#78350F', '#D97706'],
    [3, 9, 8, 6, '#78350F', '#F59E0B'],
    [12, 8, 6, 7, '#B45309', '#FDE68A'],
    [18, 11, 4, 5, '#92400E', '#D97706'],
    [2, 16, 6, 6, '#92400E', '#D97706'],
    [9, 16, 7, 6, '#B45309', '#F59E0B'],
    [17, 16, 5, 6, '#78350F', '#B45309'],
  ] as const;

  for (let i = 0; i < pebbles.length; i++) {
    const [px, py, pw, ph, mid, hi] = pebbles[i];
    const ox = ((i + v) % 3) - 1;
    const x = Math.max(1, Math.min(TILE_PX - pw - 1, px + ox));
    ctx.fillStyle = mid;
    ctx.fillRect(x, py, pw, ph);
    ctx.fillStyle = hi;
    ctx.fillRect(x, py, pw - 1, 1);
    ctx.fillRect(x, py, 1, ph - 1);
    ctx.fillStyle = '#291002';
    ctx.fillRect(x, py + ph - 1, pw, 1);
  }

  return setCached(key, canvas);
}

export function getBouncePadBlockSprite(animFrame = 0, activeBounce = false): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `GEOVALVE24_${f}_${activeBounce ? 1 : 0}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas(TILE_PX, TILE_PX);
  ctx.fillStyle = '#09090B';
  ctx.fillRect(0, 0, TILE_PX, TILE_PX);
  ctx.fillStyle = '#181412';
  ctx.fillRect(1, 1, TILE_PX - 2, TILE_PX - 2);

  // Industrial bronze & iron steam manifold
  ctx.fillStyle = '#57361C';
  ctx.fillRect(2, 12, 20, 10);
  ctx.fillStyle = '#B45309';
  ctx.fillRect(3, 13, 18, 2);
  ctx.fillStyle = '#475569';
  ctx.fillRect(3, 16, 18, 5);
  ctx.fillStyle = '#F59E0B';
  ctx.fillRect(4, 18, 2, 2);
  ctx.fillRect(18, 18, 2, 2);

  // Pressurized exhaust grate
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(4, 7, 16, 6);
  ctx.fillStyle = '#38BDF8';
  for (let gx = 5; gx <= 17; gx += 4) {
    ctx.fillRect(gx, 8, 2, 4);
  }

  // Animated cyan-white pressurized steam plumes rising upward
  const plumeLift = activeBounce ? 2 : f & 1;
  ctx.fillStyle = '#7DD3FC';
  ctx.fillRect(6, 4 - plumeLift, 3, 4);
  ctx.fillRect(15, 4 - plumeLift, 3, 4);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(10, 2 - plumeLift, 4, 5);

  return setCached(key, canvas);
}

export function getResonanceVeinBlockSprite(animFrame = 0): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `RESOVEIN24_${f}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas(TILE_PX, TILE_PX);
  ctx.fillStyle = '#09090B';
  ctx.fillRect(0, 0, TILE_PX, TILE_PX);
  ctx.fillStyle = '#181A24';
  ctx.fillRect(1, 1, TILE_PX - 2, TILE_PX - 2);
  ctx.fillStyle = '#252838';
  ctx.fillRect(2, 2, TILE_PX - 4, 4);

  // Cracked piezoelectric quartz-gold veins branching diagonally
  ctx.fillStyle = f % 2 === 0 ? '#F59E0B' : '#FACC15';
  ctx.fillRect(4, 5, 4, 3);
  ctx.fillRect(7, 7, 4, 3);
  ctx.fillRect(10, 10, 5, 4);
  ctx.fillRect(14, 13, 4, 4);
  ctx.fillRect(6, 15, 4, 3);
  ctx.fillStyle = f === 1 || f === 3 ? '#FFFFFF' : '#38BDF8';
  ctx.fillRect(11, 11, 3, 2);
  ctx.fillRect(5, 6, 2, 1);
  ctx.fillRect(16, 15, 2, 2);

  return setCached(key, canvas);
}

export function getSupportBeamBlockSprite(animFrame = 0): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `SUPBEAM24_${f}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas(TILE_PX, TILE_PX);
  ctx.fillStyle = '#09090B';
  ctx.fillRect(0, 0, TILE_PX, TILE_PX);
  ctx.fillStyle = '#1C1917';
  ctx.fillRect(1, 1, TILE_PX - 2, TILE_PX - 2);

  // Top & bottom steel H-beam flanges
  ctx.fillStyle = '#78716C';
  ctx.fillRect(2, 2, 20, 4);
  ctx.fillRect(2, 18, 20, 4);
  ctx.fillStyle = '#D6D3D1';
  ctx.fillRect(2, 2, 20, 1);
  ctx.fillRect(2, 18, 20, 1);

  // Diagonal hazard stripes & central hydraulic jack piston
  ctx.fillStyle = '#F59E0B';
  ctx.fillRect(4, 3, 3, 2);
  ctx.fillRect(10, 3, 3, 2);
  ctx.fillRect(16, 3, 3, 2);
  ctx.fillStyle = '#44403C';
  ctx.fillRect(8, 6, 8, 12);
  ctx.fillStyle = '#A8A29E';
  ctx.fillRect(10, 6, 4, 12);
  ctx.fillStyle = f % 2 === 0 ? '#38BDF8' : '#A3E635';
  ctx.fillRect(11, 11, 2, 2);

  return setCached(key, canvas);
}

export function getGasPocketBlockSprite(animFrame = 0): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `GAS24_${f}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas(TILE_PX, TILE_PX);
  ctx.fillStyle = '#09090B';
  ctx.fillRect(0, 0, TILE_PX, TILE_PX);
  ctx.fillStyle = '#1A2E05';
  ctx.fillRect(1, 1, TILE_PX - 2, TILE_PX - 2);

  // Bubbling translucent slime membrane
  for (let py = 2; py < 22; py++) {
    for (let px = 2; px < 22; px++) {
      const b = bayerAt(px + f, py);
      const d = Math.hypot(px - 11.5, py - 11.5);
      if (d < 8.5 + (f % 2)) {
        ctx.fillStyle = d < 4.2 ? '#BEF264' : b > 0 ? '#65A30D' : '#3F6212';
        ctx.fillRect(px, py, 1, 1);
      }
    }
  }
  // Animated rising bubbles
  const bY1 = 15 - f * 2;
  const bY2 = 12 - ((f + 2) & 3) * 2;
  ctx.fillStyle = '#ECFCCB';
  ctx.fillRect(7, bY1, 3, 3);
  ctx.fillRect(14, bY2, 2, 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(7, bY1, 1, 1);

  return setCached(key, canvas);
}

export function getAcidVatBlockSprite(animFrame = 0): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `ACID24_${f}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas(TILE_PX, TILE_PX);
  ctx.fillStyle = '#09090B';
  ctx.fillRect(0, 0, TILE_PX, TILE_PX);
  ctx.fillStyle = '#1E293B';
  ctx.fillRect(1, 1, TILE_PX - 2, TILE_PX - 2);

  // Glass tank interior filled with glowing green acid
  ctx.fillStyle = '#14532D';
  ctx.fillRect(4, 3, 16, 18);
  const surfY = 7 + (f % 2);
  ctx.fillStyle = '#22C55E';
  ctx.fillRect(4, surfY, 16, 21 - surfY);
  ctx.fillStyle = '#4ADE80';
  ctx.fillRect(4, surfY, 16, 2);
  ctx.fillStyle = '#BBF7D0';
  ctx.fillRect(5 + f * 3, surfY + 1, 3, 1);

  // Tank brackets & warning stripe
  ctx.fillStyle = '#64748B';
  ctx.fillRect(2, 2, 20, 2);
  ctx.fillRect(2, 20, 20, 2);
  ctx.fillStyle = '#FACC15';
  ctx.fillRect(4, 20, 4, 2);
  ctx.fillRect(12, 20, 4, 2);

  return setCached(key, canvas);
}

export function getGravWellBlockSprite(animFrame = 0): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `GRAV24_${f}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas(TILE_PX, TILE_PX);
  ctx.fillStyle = '#09090B';
  ctx.fillRect(0, 0, TILE_PX, TILE_PX);
  ctx.fillStyle = '#1E1B4B';
  ctx.fillRect(1, 1, TILE_PX - 2, TILE_PX - 2);

  const ringR = 8 - f;
  for (let py = 2; py < 22; py++) {
    for (let px = 2; px < 22; px++) {
      const d = Math.hypot(px - 11.5, py - 11.5);
      if (d < 3) {
        ctx.fillStyle = '#020617';
        ctx.fillRect(px, py, 1, 1);
      } else if (Math.abs(d - ringR) < 1.1) {
        ctx.fillStyle = '#E879F9';
        ctx.fillRect(px, py, 1, 1);
      } else if (Math.abs(d - 5.5) < 0.9) {
        ctx.fillStyle = '#A855F7';
        ctx.fillRect(px, py, 1, 1);
      }
    }
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(11, 11, 2, 2);

  return setCached(key, canvas);
}

export function getShockMineBlockSprite(animFrame = 0, armed = false): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `MINE24_${f}_${armed ? 1 : 0}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas(TILE_PX, TILE_PX);
  ctx.fillStyle = '#09090B';
  ctx.fillRect(0, 0, TILE_PX, TILE_PX);
  ctx.fillStyle = armed ? '#3F1D24' : '#18181B';
  ctx.fillRect(1, 1, TILE_PX - 2, TILE_PX - 2);

  // Corner brass spikes
  ctx.fillStyle = '#94A3B8';
  for (const [sx, sy] of [
    [3, 3],
    [19, 3],
    [3, 19],
    [19, 19],
  ]) {
    ctx.fillRect(sx, sy, 2, 2);
  }

  // Mine octo chassis
  ctx.fillStyle = '#334155';
  ctx.fillRect(6, 6, 12, 12);
  ctx.fillStyle = '#475569';
  ctx.fillRect(5, 8, 14, 8);
  ctx.fillRect(8, 5, 8, 14);

  // Pulsing warning light
  const lit = armed ? (f % 2 === 0 ? '#FFFFFF' : '#E11D48') : f === 0 ? '#FACC15' : '#A16207';
  ctx.fillStyle = lit;
  ctx.fillRect(9, 9, 6, 6);
  if (armed) {
    ctx.fillStyle = '#FEF08A';
    ctx.fillRect(10, 10, 4, 4);
  }

  return setCached(key, canvas);
}

export function getTreasureCacheBlockSprite(animFrame = 0): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `CACHE24_${f}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas(TILE_PX, TILE_PX);
  ctx.fillStyle = '#09090B';
  ctx.fillRect(0, 0, TILE_PX, TILE_PX);
  ctx.fillStyle = '#451A03';
  ctx.fillRect(1, 1, TILE_PX - 2, TILE_PX - 2);

  // Ornate gold & steel expedition chest
  ctx.fillStyle = '#D97706';
  ctx.fillRect(2, 4, 20, 16);
  ctx.fillStyle = '#FACC15';
  ctx.fillRect(2, 3, 20, 3);
  ctx.fillRect(2, 18, 20, 2);
  ctx.fillRect(2, 4, 2, 15);
  ctx.fillRect(20, 4, 2, 15);

  // Center lock clasp + sparkling cyan/gold core
  ctx.fillStyle = '#18181B';
  ctx.fillRect(2, 10, 20, 2);
  ctx.fillStyle = '#FEF08A';
  ctx.fillRect(9, 8, 6, 6);
  ctx.fillStyle = f % 2 === 0 ? '#38BDF8' : '#FFFFFF';
  ctx.fillRect(11, 10, 2, 2);

  // Shimmer sweep
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(4 + f * 4, 4, 2, 1);

  return setCached(key, canvas);
}

export function getIgnitingBlockSprite(
  colorHex: string,
  chainLevel: number,
  animFrame = 0
): HTMLCanvasElement {
  const f = animFrame & 3;
  const tier = Math.min(4, Math.max(1, chainLevel));
  const key = `IGNITE24_${colorHex}_${tier}_${f}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas(TILE_PX, TILE_PX);
  const ramp = buildHueShiftedRamp(colorHex);

  for (let py = 0; py < TILE_PX; py++) {
    for (let px = 0; px < TILE_PX; px++) {
      const dist = Math.abs(px - 11.5) + Math.abs(py - 11.5);
      const crackle = ((px + py + f * 3) & 3) === 0;
      if (dist < 4 + (f % 2) + tier) {
        ctx.fillStyle = '#FFFFFF';
      } else if (dist < 9 + (f & 1) + tier) {
        ctx.fillStyle = crackle ? '#FEF08A' : ramp.specular;
      } else {
        ctx.fillStyle = crackle ? ramp.light : ramp.mid;
      }
      ctx.fillRect(px, py, 1, 1);
    }
  }

  // Boiling white-hot plasma outline
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, TILE_PX, 1);
  ctx.fillRect(0, TILE_PX - 1, TILE_PX, 1);
  ctx.fillRect(0, 0, 1, TILE_PX);
  ctx.fillRect(TILE_PX - 1, 0, 1, TILE_PX);

  // Orbiting corner sparks
  ctx.fillStyle = '#FEF08A';
  if (f % 2 === 0) {
    ctx.fillRect(2, 2, 3, 3);
    ctx.fillRect(19, 19, 3, 3);
  } else {
    ctx.fillRect(19, 2, 3, 3);
    ctx.fillRect(2, 19, 3, 3);
  }

  return setCached(key, canvas);
}

export function getMonolithBlockSprite(accentHex: string, animFrame = 0): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `MONO24_${accentHex}_${f}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas(TILE_PX, TILE_PX);
  ctx.fillStyle = '#09090B';
  ctx.fillRect(0, 0, TILE_PX, TILE_PX);
  ctx.fillStyle = '#18181F';
  ctx.fillRect(2, 2, TILE_PX - 4, TILE_PX - 4);
  ctx.fillStyle = accentHex;
  ctx.fillRect(3, 3, TILE_PX - 6, 1);
  ctx.fillRect(3, TILE_PX - 4, TILE_PX - 6, 1);
  ctx.fillRect(3, 3, 1, TILE_PX - 6);
  ctx.fillRect(TILE_PX - 4, 3, 1, TILE_PX - 6);

  // Central pulsing ancient glyph pillar
  ctx.fillStyle = f % 2 === 0 ? '#FFFFFF' : accentHex;
  ctx.fillRect(10, 6, 4, 12);
  ctx.fillRect(8, 10, 8, 4);

  return setCached(key, canvas);
}

export function getBedrockBlockSprite(
  crackStage = 0,
  variant = 0,
  animFrame = 0
): HTMLCanvasElement {
  const cStage = Math.max(0, Math.min(4, crackStage));
  const v = variant & 3;
  const f = animFrame & 3;
  const key = `BEDROCK24_${cStage}_${v}_${f}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas(TILE_PX, TILE_PX);

  // Dark basaltic frame + laminated metamorphic layers
  ctx.fillStyle = '#07080C';
  ctx.fillRect(0, 0, TILE_PX, TILE_PX);
  ctx.fillStyle = '#181A22';
  ctx.fillRect(1, 1, TILE_PX - 2, TILE_PX - 2);

  // Stratified horizontal gneiss compression bands
  for (let y = 2; y < TILE_PX - 2; y++) {
    const wave = (y + v * 3) % 5;
    if (wave === 0) ctx.fillStyle = '#272B38';
    else if (wave === 2) ctx.fillStyle = '#12131A';
    else ctx.fillStyle = '#1D202B';
    ctx.fillRect(2, y, TILE_PX - 4, 1);
  }

  // Diagonal tectonic grain & micro-quartz flecks
  ctx.fillStyle = '#334155';
  for (let i = 0; i < 6; i++) {
    const gx = 3 + ((i * 5 + v * 7) % 16);
    const gy = 3 + ((i * 3 + v * 5) % 16);
    ctx.fillRect(gx, gy, 2, 1);
  }

  // Beveled steel/basalt rim & corner compression studs
  ctx.fillStyle = '#3F4756';
  ctx.fillRect(1, 1, TILE_PX - 2, 1);
  ctx.fillRect(1, 1, 1, TILE_PX - 2);
  ctx.fillStyle = '#0A0B10';
  ctx.fillRect(1, TILE_PX - 2, TILE_PX - 2, 1);
  ctx.fillRect(TILE_PX - 2, 1, 1, TILE_PX - 2);
  const studs: [number, number][] = [
    [3, 3],
    [TILE_PX - 5, 3],
    [3, TILE_PX - 5],
    [TILE_PX - 5, TILE_PX - 5],
  ];
  for (const [sx, sy] of studs) {
    ctx.fillStyle = '#64748B';
    ctx.fillRect(sx, sy, 2, 2);
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(sx + 1, sy + 1, 1, 1);
  }

  // Progressive tectonic fracture fissures + glowing magma stress at deep damage
  if (cStage >= 1) {
    ctx.fillStyle = '#050507';
    ctx.fillRect(11, 2, 2, 5);
    ctx.fillRect(12, 7, 2, 3);
    if (cStage >= 2) {
      ctx.fillRect(9, 9, 4, 2);
      ctx.fillRect(8, 11, 2, 5);
      ctx.fillRect(14, 10, 4, 2);
    }
    if (cStage >= 3) {
      ctx.fillRect(5, 13, 4, 2);
      ctx.fillRect(16, 12, 2, 7);
      ctx.fillRect(10, 15, 3, 6);
      ctx.fillStyle = f % 2 === 0 ? '#F97316' : '#FB923C';
      ctx.fillRect(12, 9, 2, 2);
      ctx.fillRect(9, 13, 1, 2);
    }
    if (cStage >= 4) {
      ctx.fillRect(3, 8, 5, 2);
      ctx.fillRect(15, 5, 5, 2);
      ctx.fillStyle = f % 2 === 0 ? '#FEF08A' : '#EF4444';
      ctx.fillRect(11, 11, 2, 3);
      ctx.fillRect(15, 12, 2, 2);
      ctx.fillRect(6, 13, 2, 1);
    }
  }

  return setCached(key, canvas);
}

export function getPhaseKeyBlockSprite(animFrame = 0): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `PKEY24_${f}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas(TILE_PX, TILE_PX);
  ctx.fillStyle = '#09090B';
  ctx.fillRect(2, 2, 20, 20);
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(3, 3, 18, 18);
  ctx.fillStyle = f % 2 === 0 ? '#38BDF8' : '#FACC15';
  ctx.fillRect(6, 6, 12, 12);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(9, 9, 6, 6);
  // Key notches
  ctx.fillStyle = '#09090B';
  ctx.fillRect(11, 6, 2, 3);
  ctx.fillRect(11, 15, 2, 3);
  return setCached(key, canvas);
}

export function getGhostEchoBlockSprite(animFrame = 0): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `ECHO24_${f}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas(TILE_PX, TILE_PX);
  ctx.fillStyle = 'rgba(224, 242, 254, 0.22)';
  ctx.fillRect(2, 2, 20, 20);
  ctx.fillStyle = f % 2 === 0 ? '#E2E8F0' : '#38BDF8';
  for (let i = 2; i < 22; i += 4) {
    ctx.fillRect(i, 2, 2, 1);
    ctx.fillRect(i, 21, 2, 1);
    ctx.fillRect(2, i, 1, 2);
    ctx.fillRect(21, i, 1, 2);
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(9, 7, 6, 8);
  ctx.fillRect(8, 9, 8, 4);
  ctx.fillStyle = '#09090B';
  ctx.fillRect(10, 10, 1, 2);
  ctx.fillRect(13, 10, 1, 2);
  return setCached(key, canvas);
}

export function getSealGateSprite(
  accentHex: string,
  isBifurcation: boolean,
  animFrame = 0
): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `SEAL24_${accentHex}_${isBifurcation ? 1 : 0}_${f}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas(TILE_PX, TILE_PX);
  ctx.fillStyle = '#09090B';
  ctx.fillRect(0, 0, TILE_PX, TILE_PX);
  ctx.fillStyle = isBifurcation ? 'rgba(251, 191, 36, 0.25)' : 'rgba(56, 189, 248, 0.26)';
  ctx.fillRect(1, 1, TILE_PX - 2, TILE_PX - 2);
  ctx.fillStyle = accentHex;
  ctx.fillRect(1, 1, TILE_PX - 2, 2);
  ctx.fillRect(1, TILE_PX - 3, TILE_PX - 2, 2);

  // Horizontal scanning laser bar
  const scanY = 4 + ((f * 4) % 14);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(2, scanY, TILE_PX - 4, 2);

  return setCached(key, canvas);
}

export function getExtractionTubeSprite(animFrame = 0): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `EXT_TUBE24_${f}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas(TILE_PX, TILE_PX);
  ctx.fillStyle = '#052E16';
  ctx.fillRect(2, 1, 20, 22);
  ctx.fillStyle = '#A3E635';
  ctx.fillRect(2, 1, 20, 2);
  ctx.fillRect(2, 21, 20, 2);
  ctx.fillRect(2, 1, 2, 22);
  ctx.fillRect(20, 1, 2, 22);

  const offset = (3 - f) * 3;
  for (let row = 0; row < 2; row++) {
    const cy = ((5 + row * 9 + offset) % 14) + 4;
    ctx.fillStyle = row === 0 ? '#ECFCCB' : '#84CC16';
    ctx.fillRect(11, cy, 2, 2);
    ctx.fillRect(9, cy + 2, 2, 1);
    ctx.fillRect(13, cy + 2, 2, 1);
    ctx.fillRect(7, cy + 3, 2, 1);
    ctx.fillRect(15, cy + 3, 2, 1);
  }

  return setCached(key, canvas);
}

// ==================== 8 NEW TACTICAL & BASIC VARIANT BLOCK SPRITES ====================

export function getHeavyOreBlockSprite(baseColor: string, crackStage = 0, animPhase = 0): HTMLCanvasElement {
  const safeCrack = Math.max(0, Math.min(3, Math.floor(crackStage)));
  const phase = Math.abs(Math.floor(animPhase)) % 2;
  const key = `heavy_ore_${baseColor}_${safeCrack}_${phase}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas();
  const ramp = buildHueShiftedRamp(baseColor);

  // Dark steel armor chassis around colored ore core
  ctx.fillStyle = '#0B0F19';
  ctx.fillRect(0, 0, TILE_PX, TILE_PX);
  ctx.fillStyle = '#1E293B';
  ctx.fillRect(1, 1, 22, 22);
  ctx.fillStyle = '#475569';
  ctx.fillRect(1, 1, 22, 2);
  ctx.fillRect(1, 1, 2, 22);
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(1, 21, 22, 2);
  ctx.fillRect(21, 1, 2, 22);

  // Inner faceted colored mineral core with Bayer dithering
  for (let y = 4; y < 20; y++) {
    for (let x = 4; x < 20; x++) {
      const diag = x - 4 + (y - 4);
      const b = bayerAt(x, y);
      let tone = diag < 9 ? ramp.light : diag < 21 ? ramp.mid : ramp.dark;
      if (b > 0.22 && diag < 14) tone = ramp.specular;
      else if (b < -0.24 && diag > 16) tone = ramp.outline;
      ctx.fillStyle = tone;
      ctx.fillRect(x, y, 1, 1);
    }
  }

  // Facet glint & armor straps
  ctx.fillStyle = ramp.specular;
  ctx.fillRect(6, 5, 4, 2);
  ctx.fillRect(6, 7, 2, 2);
  if (phase === 1) ctx.fillRect(15, 14, 2, 2);

  // Heavy steel X-brace corners & rivets
  ctx.fillStyle = '#64748B';
  ctx.fillRect(2, 2, 3, 3);
  ctx.fillRect(19, 2, 3, 3);
  ctx.fillRect(2, 19, 3, 3);
  ctx.fillRect(19, 19, 3, 3);
  ctx.fillStyle = '#CBD5E1';
  ctx.fillRect(2, 2, 1, 1);
  ctx.fillRect(19, 2, 1, 1);
  ctx.fillRect(2, 19, 1, 1);
  ctx.fillRect(19, 19, 1, 1);

  if (safeCrack > 0) {
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(11, 4, 2, 4);
    ctx.fillRect(9, 8, 3, 2);
    if (safeCrack >= 2) {
      ctx.fillRect(8, 10, 2, 5);
      ctx.fillRect(13, 12, 5, 2);
      ctx.fillStyle = ramp.specular;
      ctx.fillRect(12, 5, 1, 3);
    }
    if (safeCrack >= 3) {
      ctx.fillStyle = '#FEF08A';
      ctx.fillRect(10, 10, 4, 4);
    }
  }

  return setCached(key, canvas);
}

export function getPrismCoreBlockSprite(animPhase = 0): HTMLCanvasElement {
  const phase = Math.abs(Math.floor(animPhase)) % 4;
  const key = `prism_core_${phase}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas();
  const spectral = ['#F43F5E', '#38BDF8', '#FACC15', '#4ADE80'];
  const c0 = spectral[phase];
  const c1 = spectral[(phase + 1) % 4];
  const c2 = spectral[(phase + 2) % 4];
  const c3 = spectral[(phase + 3) % 4];

  ctx.fillStyle = '#090912';
  ctx.fillRect(0, 0, TILE_PX, TILE_PX);
  ctx.fillStyle = '#1E1B4B';
  ctx.fillRect(1, 1, 22, 22);
  ctx.fillStyle = '#312E81';
  ctx.fillRect(2, 2, 20, 2);
  ctx.fillRect(2, 2, 2, 20);

  // Refracting crystal diamond facets
  for (let y = 3; y < 21; y++) {
    for (let x = 3; x < 21; x++) {
      const dx = x - 11.5;
      const dy = y - 11.5;
      const dist = Math.abs(dx) + Math.abs(dy);
      if (dist <= 8.5) {
        if (dx < 0 && dy < 0) ctx.fillStyle = c0;
        else if (dx >= 0 && dy < 0) ctx.fillStyle = c1;
        else if (dx < 0 && dy >= 0) ctx.fillStyle = c2;
        else ctx.fillStyle = c3;
        if (bayerAt(x, y) > 0.25 && dist < 5.5) ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(x, y, 1, 1);
      } else if (dist <= 10) {
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(x, y, 1, 1);
      }
    }
  }

  // White prism star center
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(11, 7, 2, 10);
  ctx.fillRect(7, 11, 10, 2);
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(10, 10, 4, 4);

  return setCached(key, canvas);
}

export function getPyriteChargeBlockSprite(animPhase = 0): HTMLCanvasElement {
  const phase = Math.abs(Math.floor(animPhase)) % 2;
  const key = `pyrite_charge_${phase}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas();
  const ramp = buildHueShiftedRamp('#D97706');

  ctx.fillStyle = '#180B05';
  ctx.fillRect(0, 0, TILE_PX, TILE_PX);
  ctx.fillStyle = '#29150A';
  ctx.fillRect(1, 1, 22, 22);

  // Interlocking metallic golden-brass pyrite cubes
  const drawCube = (ox: number, oy: number, w: number, h: number) => {
    ctx.fillStyle = ramp.dark;
    ctx.fillRect(ox, oy, w, h);
    ctx.fillStyle = ramp.mid;
    ctx.fillRect(ox + 1, oy + 1, w - 2, h - 2);
    ctx.fillStyle = ramp.light;
    ctx.fillRect(ox + 1, oy + 1, w - 3, 2);
    ctx.fillRect(ox + 1, oy + 1, 2, h - 3);
    ctx.fillStyle = '#FEF08A';
    ctx.fillRect(ox + 1, oy + 1, 2, 2);
  };
  drawCube(3, 3, 9, 9);
  drawCube(12, 4, 8, 8);
  drawCube(4, 12, 8, 8);
  drawCube(11, 11, 10, 10);

  // Pulsing red-orange sulfur ignition core
  ctx.fillStyle = phase === 0 ? '#EF4444' : '#FB923C';
  ctx.fillRect(9, 9, 6, 6);
  ctx.fillStyle = '#FDE047';
  ctx.fillRect(10, 10, 4, 4);
  if (phase === 1) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(11, 11, 2, 2);
    ctx.fillStyle = '#F97316';
    ctx.fillRect(11, 4, 2, 2);
    ctx.fillRect(11, 18, 2, 2);
    ctx.fillRect(4, 11, 2, 2);
    ctx.fillRect(18, 11, 2, 2);
  }

  return setCached(key, canvas);
}

export function getPorousSpongeBlockSprite(baseColor: string, animPhase = 0): HTMLCanvasElement {
  const phase = Math.abs(Math.floor(animPhase)) % 2;
  const key = `porous_sponge_${baseColor}_${phase}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas();
  const ramp = buildHueShiftedRamp(baseColor);

  ctx.fillStyle = ramp.outline;
  ctx.fillRect(0, 0, TILE_PX, TILE_PX);

  // Soft volcanic pumice body
  for (let y = 1; y < 23; y++) {
    for (let x = 1; x < 23; x++) {
      const n = hash2D(x, y, 71);
      const b = bayerAt(x, y);
      let col = ramp.mid;
      if (y <= 3 || x <= 3) col = ramp.light;
      else if (y >= 20 || x >= 20) col = ramp.dark;
      else if (b > 0.15 && n > 0.45) col = ramp.light;
      else if (b < -0.15 && n < 0.55) col = ramp.dark;
      ctx.fillStyle = col;
      ctx.fillRect(x, y, 1, 1);
    }
  }

  // Carved vesicular pores & trapped O2 micro-pockets
  const pores: [number, number, number][] = [
    [5, 5, 3],
    [13, 4, 2],
    [16, 10, 3],
    [7, 13, 4],
    [15, 16, 3],
    [4, 18, 2],
  ];
  for (let i = 0; i < pores.length; i++) {
    const [px, py, size] = pores[i];
    ctx.fillStyle = ramp.outline;
    ctx.fillRect(px, py, size, size);
    ctx.fillStyle = ramp.specular;
    ctx.fillRect(px, py + size, size, 1);
    if ((i + phase) % 2 === 0) {
      ctx.fillStyle = '#67E8F9';
      ctx.fillRect(px + 1, py + 1, 1, 1);
    }
  }

  return setCached(key, canvas);
}

export function getMagnetCoilBlockSprite(animPhase = 0): HTMLCanvasElement {
  const phase = Math.abs(Math.floor(animPhase)) % 3;
  const key = `magnet_coil_${phase}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas();
  ctx.fillStyle = '#0A101D';
  ctx.fillRect(0, 0, TILE_PX, TILE_PX);
  ctx.fillStyle = '#1E293B';
  ctx.fillRect(1, 1, 22, 22);
  ctx.fillStyle = '#475569';
  ctx.fillRect(2, 2, 20, 2);
  ctx.fillRect(2, 20, 20, 2);

  // Iron magnet poles (North red / South cyan) + copper coil windings
  ctx.fillStyle = '#DC2626';
  ctx.fillRect(3, 5, 4, 14);
  ctx.fillStyle = '#F87171';
  ctx.fillRect(3, 6, 2, 10);

  ctx.fillStyle = '#0284C7';
  ctx.fillRect(17, 5, 4, 14);
  ctx.fillStyle = '#38BDF8';
  ctx.fillRect(17, 6, 2, 10);

  // Copper solenoid windings
  for (let x = 7; x <= 16; x += 2) {
    ctx.fillStyle = x % 4 === 1 ? '#F59E0B' : '#B45309';
    ctx.fillRect(x, 6, 2, 12);
    ctx.fillStyle = '#FDE68A';
    ctx.fillRect(x, 7, 1, 3);
  }

  // Animated magnetic flux arcs
  ctx.fillStyle = '#E0F2FE';
  if (phase === 0) {
    ctx.fillRect(8, 3, 8, 1);
    ctx.fillRect(9, 20, 6, 1);
  } else if (phase === 1) {
    ctx.fillRect(6, 2, 12, 1);
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(11, 11, 2, 2);
  } else {
    ctx.fillRect(5, 4, 2, 1);
    ctx.fillRect(17, 4, 2, 1);
    ctx.fillRect(10, 21, 4, 1);
  }

  return setCached(key, canvas);
}

export function getCryoSlagBlockSprite(crackStage = 0, animPhase = 0): HTMLCanvasElement {
  const safeCrack = Math.max(0, Math.min(2, Math.floor(crackStage)));
  const phase = Math.abs(Math.floor(animPhase)) % 2;
  const key = `cryo_slag_${safeCrack}_${phase}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas();
  const iceRamp = buildHueShiftedRamp('#22D3EE');

  ctx.fillStyle = '#082F49';
  ctx.fillRect(0, 0, TILE_PX, TILE_PX);

  for (let y = 1; y < 23; y++) {
    for (let x = 1; x < 23; x++) {
      const slagSpot = ((x * 3 + y * 5) % 17 < 4) && x > 3 && x < 20 && y > 3 && y < 20;
      if (slagSpot) {
        ctx.fillStyle = '#1E293B';
      } else {
        const b = bayerAt(x, y);
        ctx.fillStyle = y + x < 18 ? iceRamp.light : b > 0.15 ? iceRamp.mid : iceRamp.dark;
      }
      ctx.fillRect(x, y, 1, 1);
    }
  }

  // Razor frost spikes & crystal rim
  ctx.fillStyle = '#ECFEFF';
  ctx.fillRect(2, 2, 8, 2);
  ctx.fillRect(2, 2, 2, 9);
  ctx.fillRect(14, 5, 4, 2);
  ctx.fillRect(7, 15, 5, 2);
  if (phase === 1) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(5, 6, 2, 2);
    ctx.fillRect(17, 13, 2, 2);
  }

  if (safeCrack > 0) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(11, 2, 1, 8);
    ctx.fillRect(8, 10, 5, 1);
    if (safeCrack >= 2) {
      ctx.fillRect(13, 10, 2, 9);
    }
  }

  return setCached(key, canvas);
}

export function getSeismicBellBlockSprite(animPhase = 0): HTMLCanvasElement {
  const phase = Math.abs(Math.floor(animPhase)) % 3;
  const key = `seismic_bell_${phase}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas();
  ctx.fillStyle = '#120E0A';
  ctx.fillRect(0, 0, TILE_PX, TILE_PX);
  ctx.fillStyle = '#261C12';
  ctx.fillRect(1, 1, 22, 22);
  // Stone acoustic chamber niche
  ctx.fillStyle = '#0B0907';
  ctx.fillRect(4, 3, 16, 18);

  // Bronze resonator bell dome
  ctx.fillStyle = '#78350F';
  ctx.fillRect(8, 5, 8, 2);
  ctx.fillRect(7, 7, 10, 6);
  ctx.fillRect(5, 13, 14, 4);
  ctx.fillStyle = '#D97706';
  ctx.fillRect(8, 6, 7, 6);
  ctx.fillRect(6, 13, 11, 3);
  ctx.fillStyle = '#FACC15';
  ctx.fillRect(9, 7, 3, 5);
  ctx.fillRect(7, 13, 4, 2);
  ctx.fillStyle = '#FEF08A';
  ctx.fillRect(9, 7, 1, 4);

  // Striker clapper & sonic waves
  ctx.fillStyle = '#F59E0B';
  ctx.fillRect(11, 17, 2, 3);
  ctx.fillStyle = phase === 0 ? '#38BDF8' : phase === 1 ? '#FDE047' : '#FFFFFF';
  if (phase > 0) {
    ctx.fillRect(2, 8, 1, 8);
    ctx.fillRect(21, 8, 1, 8);
  }
  if (phase === 2) {
    ctx.fillRect(0, 10, 1, 4);
    ctx.fillRect(23, 10, 1, 4);
  }

  return setCached(key, canvas);
}

export function getBioSporeBlockSprite(animPhase = 0): HTMLCanvasElement {
  const phase = Math.abs(Math.floor(animPhase)) % 3;
  const key = `bio_spore_${phase}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas();
  ctx.fillStyle = '#051B14';
  ctx.fillRect(0, 0, TILE_PX, TILE_PX);
  ctx.fillStyle = '#0B2F22';
  ctx.fillRect(1, 1, 22, 22);
  ctx.fillStyle = '#134E4A';
  ctx.fillRect(2, 16, 20, 6);

  // Bioluminescent spore clusters
  const drawPod = (cx: number, cy: number, r: number, bright: boolean) => {
    ctx.fillStyle = '#047857';
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.fillStyle = bright ? '#4ADE80' : '#10B981';
    ctx.fillRect(cx - r + 1, cy - r + 1, r * 2 - 2, r * 2 - 2);
    ctx.fillStyle = bright ? '#DCFCE7' : '#A7F3D0';
    ctx.fillRect(cx - 1, cy - 1, 2, 2);
  };
  drawPod(8, 12, 4, phase === 0);
  drawPod(16, 13, 3, phase === 1);
  drawPod(12, 8, 3, phase === 2);

  // Rising glowing pollen motes
  ctx.fillStyle = '#86EFAC';
  ctx.fillRect(6, 4 + phase, 1, 1);
  ctx.fillRect(17, 5 - (phase % 2), 1, 1);
  ctx.fillStyle = '#ECFDF5';
  ctx.fillRect(12, 3 + ((phase + 1) % 3), 2, 1);

  return setCached(key, canvas);
}

// ==================== BESPOKE PIXEL-ART BOSS SPRITES ====================

export function getLoomAnchorSprite(animFrame = 0, hitFlash = false): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `LOOM24_${f}_${hitFlash ? 1 : 0}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas(TILE_PX, TILE_PX);
  if (hitFlash) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(2, 2, 20, 20);
    return setCached(key, canvas);
  }

  ctx.fillStyle = '#09090B';
  ctx.fillRect(2, 2, 20, 20);
  ctx.fillStyle = '#475569';
  ctx.fillRect(3, 3, 18, 18);
  ctx.fillStyle = '#94A3B8';
  ctx.fillRect(3, 3, 18, 2);
  ctx.fillStyle = '#1E293B';
  ctx.fillRect(6, 6, 12, 12);

  // Rotating plasma core
  ctx.fillStyle = '#F59E0B';
  ctx.fillRect(8, 8, 8, 8);
  ctx.fillStyle = f % 2 === 0 ? '#FFFFFF' : '#FEF08A';
  ctx.fillRect(10, 10, 4, 4);
  if (f === 0 || f === 2) {
    ctx.fillRect(7, 11, 10, 2);
  } else {
    ctx.fillRect(11, 7, 2, 10);
  }

  return setCached(key, canvas);
}

export function getPendulumBossSprite(
  hpRatio: number,
  animFrame = 0,
  hitFlash = false
): HTMLCanvasElement {
  const f = animFrame & 3;
  const hpBand = Math.max(1, Math.ceil(hpRatio * 4));
  const key = `PEND64_${hpBand}_${f}_${hitFlash ? 1 : 0}`;
  const cached = getCached(key);
  if (cached) return cached;

  const S = 64;
  const [canvas, ctx] = createPixelCanvas(S, S);
  if (hitFlash) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(4, 4, S - 8, S - 8);
    return setCached(key, canvas);
  }

  const crimson = buildHueShiftedRamp('#E11D48');

  // Heavy outer armored silhouette
  ctx.fillStyle = '#09090B';
  ctx.fillRect(4, 4, 56, 56);
  ctx.fillRect(2, 12, 60, 40);

  // Armored beveled body
  for (let py = 6; py < 58; py++) {
    for (let px = 6; px < 58; px++) {
      const b = bayerAt(px, py);
      ctx.fillStyle = py < 14 + b * 3 ? crimson.light : py > 46 + b * 3 ? crimson.dark : crimson.mid;
      ctx.fillRect(px, py, 1, 1);
    }
  }

  // Steel top yoke & side thruster vents
  ctx.fillStyle = '#475569';
  ctx.fillRect(18, 4, 28, 6);
  ctx.fillStyle = '#94A3B8';
  ctx.fillRect(20, 5, 24, 2);
  ctx.fillStyle = '#1E293B';
  ctx.fillRect(2, 20, 4, 24);
  ctx.fillRect(58, 20, 4, 24);
  ctx.fillStyle = f % 2 === 0 ? '#F97316' : '#FACC15';
  ctx.fillRect(2, 24, 2, 16);
  ctx.fillRect(60, 24, 2, 16);

  // Central cyclops reactor eye
  ctx.fillStyle = '#09090B';
  ctx.fillRect(18, 18, 28, 28);
  ctx.fillStyle = '#9F1239';
  ctx.fillRect(21, 21, 22, 22);
  const eyeShift = f === 1 ? 2 : f === 3 ? -2 : 0;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(26 + eyeShift, 26, 12, 12);
  ctx.fillStyle = '#FEF08A';
  ctx.fillRect(28 + eyeShift, 28, 8, 8);

  // Damage cracks as HP drops
  if (hpBand < 4) {
    ctx.fillStyle = '#09090B';
    ctx.fillRect(10, 12, 8, 2);
    ctx.fillRect(16, 14, 2, 6);
  }
  if (hpBand <= 2) {
    ctx.fillStyle = '#FEF08A';
    ctx.fillRect(42, 42, 10, 2);
    ctx.fillRect(46, 36, 2, 10);
  }

  return setCached(key, canvas);
}

export function getArchitectCeilingTile(animFrame = 0): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `ARCH_CEIL_${f}`;
  const cached = getCached(key);
  if (cached) return cached;

  const W = 48;
  const H = 24;
  const [canvas, ctx] = createPixelCanvas(W, H);
  ctx.fillStyle = '#09090B';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#1E1E24';
  ctx.fillRect(0, 0, W, H - 3);
  ctx.fillStyle = '#B58E3E';
  ctx.fillRect(0, H - 3, W, 2);
  ctx.fillStyle = '#FEF08A';
  ctx.fillRect(0, H - 2, W, 1);

  // Mechanical crusher teeth & pulsing energy vents
  for (let x = 2; x < W; x += 12) {
    ctx.fillStyle = '#09090B';
    ctx.fillRect(x, H - 10, 6, 7);
    ctx.fillStyle = f % 2 === 0 ? '#FFFFFF' : '#FACC15';
    ctx.fillRect(x + 2, H - 8, 2, 3);
  }

  return setCached(key, canvas);
}

// ==================== 16x16 MATERIAL ICONS, 24x24 PORTRAITS & NEW GUARDIANS ====================

export function getMaterialIconSprite(matId: MaterialId): HTMLCanvasElement {
  const key = `MAT16_${matId}`;
  const cached = getCached(key);
  if (cached) return cached;

  const S = 16;
  const [canvas, ctx] = createPixelCanvas(S, S);
  const cfg: Record<MaterialId, [string, string, string]> = {
    ferrita: ['#7C2D12', '#EA580C', '#FDBA74'],
    cuarzo: ['#0369A1', '#38BDF8', '#E0F2FE'],
    ignita: ['#9A3412', '#F97316', '#FEF08A'],
    titanio: ['#365314', '#84CC16', '#ECFCCB'],
    eter: ['#581C87', '#C084FC', '#F3E8FF'],
    alabastro: ['#854D0E', '#FACC15', '#FFFFFF'],
  };
  const [dark, mid, hi] = cfg[matId] || cfg.ferrita;

  ctx.fillStyle = '#09090B';
  ctx.fillRect(4, 2, 8, 12);
  ctx.fillRect(2, 4, 12, 8);
  ctx.fillStyle = dark;
  ctx.fillRect(4, 3, 8, 10);
  ctx.fillRect(3, 5, 10, 6);
  ctx.fillStyle = mid;
  ctx.fillRect(5, 4, 6, 8);
  ctx.fillRect(4, 5, 8, 6);
  ctx.fillStyle = hi;
  ctx.fillRect(5, 4, 4, 2);
  ctx.fillRect(5, 4, 2, 5);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(6, 5, 1, 1);

  return setCached(key, canvas);
}

export function getCharacterPortraitSprite(speaker: StorySpeaker, animFrame = 0): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `PORT36_${speaker}_${f}`;
  const cached = getCached(key);
  if (cached) return cached;

  const S = 36;
  const [canvas, ctx] = createPixelCanvas(S, S);

  const bg =
    speaker === 'VANCE'
      ? '#09111E'
      : speaker === 'SOLER'
        ? '#1F1308'
        : speaker === 'KAI'
          ? '#0C1D11'
          : speaker === 'DR_LINDQVIST'
            ? '#130C24'
            : speaker === 'REYES'
              ? '#1E070E'
              : speaker === 'ECHO_01'
                ? '#04121F'
                : speaker === 'CORO_ABISAL'
                  ? '#041814'
                  : '#140822';
  const accent =
    speaker === 'VANCE'
      ? '#38BDF8'
      : speaker === 'SOLER'
        ? '#FACC15'
        : speaker === 'KAI'
          ? '#A3E635'
          : speaker === 'DR_LINDQVIST'
            ? '#A78BFA'
            : speaker === 'REYES'
              ? '#FB7185'
              : speaker === 'ECHO_01'
                ? '#7DD3FC'
                : speaker === 'CORO_ABISAL'
                  ? '#34D399'
                  : '#F472B6';

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, S, S);
  // Subtle industrial vignette & animated phosphor noise scanline
  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  for (let y = f % 2; y < S; y += 2) ctx.fillRect(0, y, S, 1);
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.fillRect(0, 0, S, 2);
  ctx.fillRect(0, S - 2, S, 2);

  if (speaker === 'DR_LINDQVIST') {
    // Dra. Astrid Lindqvist — tattered thermal parka, frost rim, illuminated cyan research goggles
    ctx.fillStyle = '#312E81';
    ctx.fillRect(6, 25, 24, 11);
    ctx.fillStyle = '#4C1D95';
    ctx.fillRect(8, 25, 20, 10);
    ctx.fillStyle = '#E0E7FF';
    ctx.fillRect(12, 26, 12, 9);
    // Scarred chin & hair swept under fur collar
    ctx.fillStyle = '#1E1B4B';
    ctx.fillRect(10, 8, 16, 17);
    ctx.fillStyle = '#D97706';
    ctx.fillRect(9, 6, 18, 5);
    ctx.fillStyle = '#E5B88B';
    ctx.fillRect(12, 16, 12, 9);
    // Goggle rim + cyan dual lenses with reflection sweep
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(10, 12, 16, 6);
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(12, 13, 5, 4);
    ctx.fillRect(19, 13, 5, 4);
    ctx.fillStyle = '#E0F2FE';
    ctx.fillRect(12 + (f & 1), 13, 2, 2);
    ctx.fillRect(19 + (f & 1), 13, 2, 2);
    // Breath condensation & speech flicker
    ctx.fillStyle = '#334155';
    ctx.fillRect(15, 22, 6, f % 2 === 0 ? 1 : 2);
    return setCached(key, canvas);
  }

  if (speaker === 'REYES') {
    // Cmdte. Reyes — HELIOS Black-Ops high collar, peaked visor cap, sinister crimson ocular implant
    ctx.fillStyle = '#450A0A';
    ctx.fillRect(5, 24, 26, 12);
    ctx.fillStyle = '#18181B';
    ctx.fillRect(8, 25, 20, 11);
    ctx.fillStyle = '#E11D48';
    ctx.fillRect(8, 25, 3, 10);
    ctx.fillRect(25, 25, 3, 10);
    // High peaked cap + crimson trim
    ctx.fillStyle = '#09090B';
    ctx.fillRect(9, 5, 18, 7);
    ctx.fillStyle = '#E11D48';
    ctx.fillRect(8, 11, 20, 2);
    // Stern shaded face + metallic rebreather + cyber optic
    ctx.fillStyle = '#C29B82';
    ctx.fillRect(11, 13, 14, 12);
    ctx.fillStyle = '#785A4A';
    ctx.fillRect(11, 13, 14, 3);
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(12, 16, 5, 2);
    ctx.fillRect(18, 15, 7, 4);
    ctx.fillStyle = f === 0 ? '#FFFFFF' : '#FB7185';
    ctx.fillRect(20, 16, 3, 2);
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(13, 22, 10, 4);
    ctx.fillStyle = '#FB7185';
    ctx.fillRect(16, 23, 4, 1);
    return setCached(key, canvas);
  }

  if (speaker === 'ECHO_01') {
    // Alexei Voronin — cracked 1974 deep-core diving sphere, amber fissure & rolling VHS static bar
    ctx.fillStyle = '#0C4A6E';
    ctx.fillRect(6, 25, 24, 11);
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(8, 6, 20, 20);
    ctx.fillStyle = '#475569';
    ctx.fillRect(10, 4, 16, 3);
    // Recessed rusted faceplate glass
    ctx.fillStyle = '#020617';
    ctx.fillRect(11, 9, 14, 13);
    ctx.fillStyle = '#075985';
    ctx.fillRect(12, 10, 12, 11);
    // Faint spectral face silhouette & Morse scanline inside shattered helmet
    ctx.fillStyle = '#7DD3FC';
    ctx.fillRect(13, 13 + (f % 3), 10, 1);
    ctx.fillRect(15, 18, 6, 1);
    // Jagged golden/crimson stress crack across dome
    ctx.fillStyle = '#FACC15';
    ctx.fillRect(20, 9, 1, 3);
    ctx.fillRect(19, 12, 1, 3);
    ctx.fillRect(18, 15, 2, 3);
    if (f === 1 || f === 3) {
      ctx.fillStyle = 'rgba(56, 189, 248, 0.55)';
      ctx.fillRect(2, 16 + (f * 2), S - 4, 1);
    }
    return setCached(key, canvas);
  }

  if (speaker === 'CORO_ABISAL') {
    // Three spectral fused masks suspended in dark bioluminescent cavern mist
    const drawMask = (mx: number, my: number, col: string, core: string) => {
      ctx.fillStyle = '#022C22';
      ctx.fillRect(mx - 1, my - 1, 9, 12);
      ctx.fillStyle = col;
      ctx.fillRect(mx, my, 7, 10);
      ctx.fillStyle = '#000000';
      ctx.fillRect(mx + 1, my + 3, 2, 2);
      ctx.fillRect(mx + 4, my + 3, 2, 2);
      ctx.fillStyle = core;
      ctx.fillRect(mx + 2, my + 7, 3, f % 2 === 0 ? 1 : 2);
    };
    drawMask(4, 14 + (f & 1), '#059669', '#6EE7B7');
    drawMask(25, 14 + ((f + 1) & 1), '#059669', '#6EE7B7');
    drawMask(14, 6, f === 1 ? '#6EE7B7' : '#10B981', '#FFFFFF');
    ctx.fillStyle = '#34D399';
    ctx.fillRect(17, 18, 2, 12);
    return setCached(key, canvas);
  }

  if (speaker === 'ARQUITECTO') {
    // Obsidian floating polyhedron + blazing singularity iris
    ctx.fillStyle = '#09090B';
    ctx.fillRect(10, 4, 16, 26);
    ctx.fillStyle = '#2E1065';
    ctx.fillRect(12, 6, 12, 22);
    ctx.fillStyle = accent;
    ctx.fillRect(13, 12, 10, 8);
    ctx.fillStyle = f % 2 === 0 ? '#FFFFFF' : '#F472B6';
    ctx.fillRect(16, 14, 4, 4);
    ctx.fillStyle = '#FACC15';
    ctx.fillRect(17, 2 + (f & 1), 2, 2);
    ctx.fillRect(17, 31 - (f & 1), 2, 2);
    return setCached(key, canvas);
  }

  // Shoulders & heavy insulated neck ring (VANCE, SOLER, KAI)
  ctx.fillStyle = '#09090B';
  ctx.fillRect(6, 24, 24, 12);
  ctx.fillStyle = '#1E293B';
  ctx.fillRect(8, 25, 20, 11);
  ctx.fillStyle = accent;
  ctx.fillRect(8, 25, 20, 2);

  // Sculpted head & brow shadow
  ctx.fillStyle = '#09090B';
  ctx.fillRect(10, 6, 16, 19);
  ctx.fillStyle = '#E2A878';
  ctx.fillRect(12, 9, 12, 14);
  ctx.fillStyle = '#B87D52';
  ctx.fillRect(12, 19, 12, 4);

  if (speaker === 'VANCE') {
    // Vance: scarred veteran face, dark tactical headset & cyan ballistic ocular visor
    ctx.fillStyle = '#334155';
    ctx.fillRect(10, 6, 16, 5);
    ctx.fillRect(10, 10, 3, 7);
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(13, 13, 11, 3);
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(14, 13, 4, 2);
    ctx.fillRect(19, 13, 4, 2);
    ctx.fillStyle = '#E0F2FE';
    ctx.fillRect(15, 13, 1, 1);
    // Boom mic
    ctx.fillStyle = '#94A3B8';
    ctx.fillRect(9, 13, 2, 7);
    ctx.fillRect(10, 20, 5, 2);
  } else if (speaker === 'SOLER') {
    // Soler: oil-stained mechanic, welding brass goggles pushed onto brow, thick grizzled beard
    ctx.fillStyle = '#78350F';
    ctx.fillRect(11, 6, 14, 4);
    ctx.fillRect(11, 19, 14, 5);
    ctx.fillStyle = '#FACC15';
    ctx.fillRect(11, 9, 14, 3);
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(13, 9, 4, 3);
    ctx.fillRect(19, 9, 4, 3);
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(14, 14, 2, 3);
    ctx.fillRect(20, 14, 2, 3);
  } else {
    // KAI: Vanguard flight visor helmet with dual glowing lime optical slits
    ctx.fillStyle = '#14532D';
    ctx.fillRect(10, 6, 16, 7);
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(11, 11, 14, 6);
    ctx.fillStyle = '#A3E635';
    ctx.fillRect(13, 12, 10, 4);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(14 + (f & 1), 12, 3, 2);
  }

  // Animated radio speech mouth slit
  ctx.fillStyle = '#09090B';
  ctx.fillRect(15, 20, 6, f % 2 === 0 ? 1 : 2);

  return setCached(key, canvas);
}

export function getCrystalWardenSprite(animFrame = 0, hitFlash = false): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `BOSS_WARDEN_${f}_${hitFlash ? 1 : 0}`;
  const cached = getCached(key);
  if (cached) return cached;

  const S = 56;
  const [canvas, ctx] = createPixelCanvas(S, S);
  const cMid = hitFlash ? '#FFFFFF' : '#0284C7';
  const cHi = hitFlash ? '#FFFFFF' : '#7DD3FC';
  const cCore = hitFlash ? '#FFFFFF' : f % 2 === 0 ? '#FEF08A' : '#38BDF8';

  // Floating crystal shield orbiters
  for (let i = 0; i < 4; i++) {
    const a = (Math.PI * 2 * i) / 4 + f * 0.4;
    const ox = Math.round(28 + Math.cos(a) * 20);
    const oy = Math.round(28 + Math.sin(a) * 18);
    ctx.fillStyle = '#09090B';
    ctx.fillRect(ox - 4, oy - 6, 8, 12);
    ctx.fillStyle = cHi;
    ctx.fillRect(ox - 3, oy - 5, 6, 10);
  }

  // Central quartz spire body
  ctx.fillStyle = '#09090B';
  ctx.fillRect(16, 8, 24, 40);
  ctx.fillStyle = cMid;
  ctx.fillRect(18, 10, 20, 36);
  ctx.fillStyle = cHi;
  ctx.fillRect(18, 10, 6, 32);
  ctx.fillStyle = cCore;
  ctx.fillRect(24, 22, 8, 12);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(26, 25, 4, 6);

  return setCached(key, canvas);
}

export function getForgeBossSprite(animFrame = 0, side: 'LEFT' | 'RIGHT', hitFlash = false): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `BOSS_FORGE_${side}_${f}_${hitFlash ? 1 : 0}`;
  const cached = getCached(key);
  if (cached) return cached;

  const W = 28;
  const H = 36;
  const [canvas, ctx] = createPixelCanvas(W, H);
  ctx.fillStyle = '#09090B';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = hitFlash ? '#FFFFFF' : '#451A03';
  ctx.fillRect(2, 2, W - 4, H - 4);
  ctx.fillStyle = hitFlash ? '#FFFFFF' : '#EA580C';
  ctx.fillRect(side === 'LEFT' ? 18 : 2, 4, 8, H - 8);
  ctx.fillStyle = hitFlash ? '#FFFFFF' : f % 2 === 0 ? '#FEF08A' : '#FB923C';
  ctx.fillRect(8, 12, 12, 12);

  return setCached(key, canvas);
}

export function getChronolithBossSprite(animFrame = 0, hitFlash = false): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `BOSS_CHRONO_${f}_${hitFlash ? 1 : 0}`;
  const cached = getCached(key);
  if (cached) return cached;

  const S = 64;
  const [canvas, ctx] = createPixelCanvas(S, S);
  const rim = hitFlash ? '#FFFFFF' : f % 2 === 0 ? '#F472B6' : '#FACC15';
  const body = hitFlash ? '#FFFFFF' : '#3B0764';

  // Outer rotating glyph ring
  ctx.fillStyle = rim;
  for (let i = 0; i < 8; i++) {
    const a = (Math.PI * 2 * i) / 8 + f * 0.25;
    const rx = Math.round(32 + Math.cos(a) * 26);
    const ry = Math.round(32 + Math.sin(a) * 24);
    ctx.fillRect(rx - 3, ry - 3, 6, 6);
  }

  // Chronolith prism body
  ctx.fillStyle = '#09090B';
  ctx.fillRect(16, 10, 32, 44);
  ctx.fillStyle = body;
  ctx.fillRect(18, 12, 28, 40);
  ctx.fillStyle = '#C084FC';
  ctx.fillRect(20, 14, 24, 4);
  ctx.fillStyle = rim;
  ctx.fillRect(26, 22, 12, 20);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(29, 26, 6, 12);

  return setCached(key, canvas);
}

// ==================== 36x36 MULTI-CHASSIS ANIMATED PIXEL-ART EXO-RIG ====================

export interface PixelRigSpec {
  chassis: ChassisId;
  upgrades: RigUpgrades;
  rigLevel: number;
  pose: RigPose;
  animFrame: number; // 0..3
  aimDir: AimDir;
  facing: -1 | 1;
  hasPyro?: boolean;
  hasBallistic?: boolean;
  isLowO2?: boolean;
  overdriveActive?: boolean;
  hitFlash?: boolean;
  tintColor?: string;
}

export function getExoRigPixelSprite(spec: PixelRigSpec): HTMLCanvasElement {
  const f = spec.animFrame & 7;
  const f4 = f & 3;
  const lvlBand = spec.rigLevel >= 15 ? 4 : spec.rigLevel >= 10 ? 3 : spec.rigLevel >= 6 ? 2 : spec.rigLevel >= 3 ? 1 : 0;
  const u = spec.upgrades;
  const key = `RIG36_8_${spec.chassis}_${u.drillTier}_${u.thrusterTier}_${u.tankTier}_${u.armorTier}_${u.capacitorTier || 0}_${u.magnetTier || 0}_${u.tetherTier || 0}_${lvlBand}_${spec.pose}_${f}_${spec.aimDir}_${spec.facing}_${spec.hasPyro ? 1 : 0}_${spec.hasBallistic ? 1 : 0}_${spec.isLowO2 ? 1 : 0}_${spec.overdriveActive ? 1 : 0}_${spec.hitFlash ? 1 : 0}_${spec.tintColor || ''}`;
  const cached = getCached(key);
  if (cached) return cached;

  const S = 36;
  const grid: (string | null)[][] = Array.from({ length: S }, () => Array(S).fill(null));
  const glowGrid: (string | null)[][] = Array.from({ length: S }, () => Array(S).fill(null));

  const put = (x: number, y: number, col: string) => {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix >= 1 && ix < S - 1 && iy >= 1 && iy < S - 1) {
      grid[iy][ix] = col;
    }
  };
  const rect = (x: number, y: number, w: number, h: number, col: string) => {
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        put(x + dx, y + dy, col);
      }
    }
  };
  const putGlow = (x: number, y: number, col: string) => {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix >= 0 && ix < S && iy >= 0 && iy < S) {
      glowGrid[iy][ix] = col;
    }
  };

  // Distinct character palettes across all 8 Operators
  const palettes: Record<ChassisId, [string, string, string, string]> = {
    MKI_VERTICE: ['#FFFFFF', '#E2E8F0', '#7E8C9E', '#EE4E34'],
    MKI_BRISA: ['#CCFBF1', '#2DD4BF', '#0F766E', '#FACC15'],
    MKII_ESPECTRO: ['#FAF5FF', '#C084FC', '#6B21A8', '#38BDF8'],
    MKIII_YUNQUE: ['#FEF3C7', '#F59E0B', '#92400E', '#FFFFFF'],
    MKVII_PIRO: ['#FFEDD5', '#FB923C', '#7C2D12', '#FEF08A'],
    MKIV_METRONOMO: ['#E0F2FE', '#38BDF8', '#075985', '#FACC15'],
    MKV_TITAN: ['#F1F5F9', '#64748B', '#334155', '#A3E635'],
    MKVI_QUANTUM: ['#FDF4FF', '#F472B6', '#831843', '#67E8F9'],
  };
  const [hullHi, hullMid, hullSh, visorBase] = palettes[spec.chassis] || palettes.MKI_VERTICE;
  const trimCol = spec.overdriveActive
    ? '#FACC15'
    : lvlBand >= 4
    ? '#F472B6'
    : lvlBand === 3
    ? '#38BDF8'
    : lvlBand === 2
    ? '#FACC15'
    : lvlBand === 1
    ? '#CBD5E1'
    : '#334155';

  const bobY =
    spec.pose === 'IDLE'
      ? f === 4 || f === 5 || f === 6
        ? 1
        : 0
      : spec.pose === 'WALK'
        ? f % 2 === 1
          ? -1
          : 0
        : spec.pose === 'DRILL_STRIKE'
          ? f % 2 === 0
            ? 1
            : -1
          : spec.pose === 'LAND_SQUASH'
            ? 2
            : spec.pose === 'HURT_FLINCH'
              ? -1
              : 0;
  const cx =
    18 +
    (spec.pose === 'DASH'
      ? spec.facing * 2
      : spec.pose === 'HURT_FLINCH'
        ? -spec.facing * 2
        : 0);
  const cy = 16 + bobY;

  // 1. Thruster Wings & Exhaust Jets
  if (u.thrusterTier >= 1 || spec.chassis === 'MKII_ESPECTRO') {
    const wingCol = spec.chassis === 'MKII_ESPECTRO' ? '#7E22CE' : u.thrusterTier >= 3 ? '#38BDF8' : u.thrusterTier >= 2 ? '#0284C7' : '#475569';
    const wingHi = u.thrusterTier >= 2 ? '#BAE6FD' : '#94A3B8';
    const span = 5 + u.thrusterTier + (spec.chassis === 'MKII_ESPECTRO' ? 2 : 0);
    for (let i = 0; i < span; i++) {
      const yOff = Math.floor(i * 0.55);
      put(cx - 5 - i, cy - 3 - yOff, wingHi);
      put(cx - 5 - i, cy - 2 - yOff, wingCol);
      put(cx - 5 - i, cy - 1 - yOff, wingCol);

      put(cx + 4 + i, cy - 3 - yOff, wingHi);
      put(cx + 4 + i, cy - 2 - yOff, wingCol);
      put(cx + 4 + i, cy - 1 - yOff, wingCol);
    }
  }

  if (spec.pose === 'FALL' || spec.pose === 'SLAM_DIVE' || spec.pose === 'DASH' || u.thrusterTier >= 2) {
    const jetCol = spec.overdriveActive ? '#FACC15' : spec.pose === 'SLAM_DIVE' ? '#F97316' : u.thrusterTier >= 3 ? '#A3E635' : '#38BDF8';
    const jetLen = (spec.pose === 'FALL' || spec.pose === 'SLAM_DIVE' ? 6 : 3) + (f % 2 === 0 ? 2 : 0);
    for (const jx of [cx - 6, cx + 5]) {
      for (let k = 0; k < jetLen; k++) {
        putGlow(jx, cy - 4 - k, k < 2 ? '#FFFFFF' : jetCol);
        if (k < jetLen - 1) putGlow(jx + (jx < cx ? 1 : -1), cy - 4 - k, jetCol);
      }
    }
  }

  // 2. Shoulder Cryo Tanks
  if (u.tankTier >= 1) {
    const tankCol = u.tankTier >= 2 ? '#0EA5E9' : '#0369A1';
    for (const dir of [-1, 1]) {
      const tx = dir === -1 ? cx - 8 : cx + 6;
      rect(tx, cy - 5, 2, 6, tankCol);
      put(tx, cy - 6, '#64748B');
      put(tx + 1, cy - 6, '#64748B');
      if (u.tankTier >= 2) {
        put(tx, cy - 1 - ((f + (dir > 0 ? 1 : 0)) % 4), '#E0F2FE');
      }
    }
  }

  // 3. Articulated Legs / 8-Frame Pose Kinematics
  const bootCol = spec.chassis === 'MKIII_YUNQUE' ? '#475569' : '#334155';
  const bootHi = trimCol;
  if (spec.pose === 'WALK') {
    const strideTable = [3, 2, 0, -2, -3, -2, 0, 2];
    const stride = strideTable[f] * spec.facing;
    const liftL = f <= 2 ? -1 : 0;
    const liftR = f >= 4 && f <= 6 ? -1 : 0;
    rect(cx - 4 + stride, cy + 5 + liftL, 3, 4, bootCol);
    rect(cx - 4 + stride, cy + 5 + liftL, 3, 1, bootHi);
    rect(cx + 1 - stride, cy + 5 + liftR, 3, 4, bootCol);
    rect(cx + 1 - stride, cy + 5 + liftR, 3, 1, bootHi);
  } else if (spec.pose === 'CLIMB' || spec.pose === 'WALL_CLING') {
    const alt = (f & 2) === 0 ? 0 : 1;
    rect(cx - 4, cy + 4 + alt, 3, 3, bootCol);
    rect(cx + 1, cy + 6 - alt, 3, 3, bootCol);
    rect(cx + spec.facing * 4, cy - 8 - alt, 2, 5, hullHi);
    putGlow(cx + spec.facing * 6, cy - 8 - alt, '#FACC15');
    rect(cx - spec.facing * 6, cy - 5 + alt, 2, 4, hullMid);
  } else if (spec.pose === 'GRAPPLE_REEL') {
    rect(cx - 4, cy + 4, 3, 4, bootCol);
    rect(cx + 1, cy + 5, 3, 4, bootCol);
    rect(cx - 1, cy - 11, 2, 5, '#38BDF8');
    putGlow(cx, cy - 12, '#FFFFFF');
  } else if (spec.pose === 'LAND_SQUASH') {
    rect(cx - 6, cy + 5, 4, 3, bootCol);
    rect(cx + 2, cy + 5, 4, 3, bootCol);
  } else if (spec.pose === 'FALL' || spec.pose === 'SLAM_DIVE') {
    rect(cx - 6, cy + 4, 3, 3, bootCol);
    rect(cx + 3, cy + 4, 3, 3, bootCol);
  } else if (spec.pose === 'DASH') {
    rect(cx - 5 - spec.facing * 2, cy + 5, 4, 3, bootCol);
    rect(cx + 1 - spec.facing, cy + 5, 3, 3, bootCol);
  } else {
    rect(cx - 4, cy + 5, 3, 4, bootCol);
    rect(cx - 4, cy + 5, 3, 1, bootHi);
    rect(cx + 1, cy + 5, 3, 4, bootCol);
    rect(cx + 1, cy + 5, 3, 1, bootHi);
  }

  // 4. Distinct Operator Character Silhouettes, Suits & Headgear
  if (spec.chassis === 'MKI_BRISA') {
    // Nora · Brisa: nimble teal jacket, golden fringe hair, amber goggles & ponytail tie
    rect(cx - 4, cy - 2, 8, 7, hullMid);
    rect(cx - 4, cy + 3, 8, 2, hullSh);
    rect(cx - 5, cy - 1, 1, 4, hullSh);
    rect(cx + 4, cy - 1, 1, 4, hullSh);
    // Warm head/face + golden hair + ponytail anchor
    rect(cx - 4, cy - 7, 8, 5, '#F59E0B'); // golden hair dome
    rect(cx - 3, cy - 7, 6, 1, '#FDE68A');
    rect(cx - 3 + (spec.facing > 0 ? 1 : -1), cy - 5, 5, 3, '#FDBA74'); // expressive face
    rect(cx - 4, cy - 7, 8, 2, '#D97706'); // amber goggles strap
    rect(cx - 2 + (spec.facing > 0 ? 1 : -1), cy - 7, 4, 2, '#FEF08A'); // lens highlights
    // Back ponytail knot on opposite side of facing
    rect(cx - spec.facing * 5, cy - 6, 2, 2, '#FBBF24');
    put(cx - spec.facing * 4, cy - 6, '#2DD4BF');
  } else if (spec.chassis === 'MKIII_YUNQUE' || spec.chassis === 'MKV_TITAN') {
    // Heavy flat-top armored specialists: Bram (Forge-Dwarf w/ beard) & Orson (Bunker Titan w/ beacons)
    rect(cx - 7, cy - 5, 14, 10, hullMid);
    rect(cx - 6, cy - 7, 12, 2, hullHi);
    rect(cx - 7, cy + 3, 14, 2, hullSh);
    rect(cx - 9, cy - 4, 3, 5, spec.chassis === 'MKV_TITAN' ? '#A3E635' : '#64748B');
    rect(cx + 6, cy - 4, 3, 5, spec.chassis === 'MKV_TITAN' ? '#A3E635' : '#64748B');
    if (spec.chassis === 'MKIII_YUNQUE') {
      // Braided iron-amber forge beard!
      rect(cx - 3, cy + 1, 6, 3, '#D97706');
      rect(cx - 2, cy + 4, 4, 2, '#92400E');
      put(cx, cy + 5, '#FACC15');
    } else {
      // Orson's twin blinking lime reactor beacons
      rect(cx - 3, cy - 9, 6, 2, '#94A3B8');
      putGlow(cx - 4, cy - 8 + (f & 1), '#A3E635');
      putGlow(cx + 3, cy - 8 + ((f + 1) & 1), '#A3E635');
    }
  } else if (spec.chassis === 'MKVII_PIRO') {
    // Ignis · Crisol: obsidian thermal hood, glowing ember respirator & 4-frame flickering flame crest
    rect(cx - 5, cy - 4, 10, 9, hullMid);
    rect(cx - 4, cy - 6, 8, 2, '#292524');
    rect(cx - 5, cy + 3, 10, 2, hullSh);
    rect(cx - 2, cy + 1, 4, 2, '#1C1917'); // ember respirator
    putGlow(cx - 1 + (f4 & 1), cy + 1, '#FB923C');
    // Animated flame crest
    const fh = f4 === 0 || f4 === 2 ? 3 : 4;
    rect(cx - 2, cy - 6 - fh, 4, fh, '#F97316');
    rect(cx - 1, cy - 5 - fh, 2, fh - 1, '#FEF08A');
    putGlow(cx + (f % 2 === 0 ? -1 : 0), cy - 7 - fh, '#FEF08A');
  } else if (spec.chassis === 'MKII_ESPECTRO' || spec.chassis === 'MKVI_QUANTUM') {
    // Sleek stealth cowl (Sable) / Floating crystal scholar (Vex)
    rect(cx - 5, cy - 5, 10, 10, hullMid);
    rect(cx - 4, cy - 7, 8, 2, hullHi);
    rect(cx - 6, cy - 2, 1, 5, hullSh);
    rect(cx + 5, cy - 2, 1, 5, hullSh);
    rect(cx - 5, cy + 3, 10, 2, hullSh);
    if (spec.chassis === 'MKII_ESPECTRO') {
      // Scarf wrap collar
      rect(cx - 4, cy + 1, 8, 2, '#4C1D95');
    } else {
      // Levitating phase prism halo around Vex
      putGlow(cx - 7, cy - 6 + (f & 1), '#67E8F9');
      putGlow(cx + 6, cy - 6 + ((f + 1) & 1), '#F472B6');
      put(cx - 1, cy - 9 - (f & 1), '#67E8F9');
      put(cx, cy - 9 - (f & 1), '#F472B6');
    }
  } else if (spec.chassis === 'MKIV_METRONOMO') {
    // Lyra · Cadencia: acoustic suit, side headphones & pulsing tuning-fork crest
    rect(cx - 5, cy - 4, 10, 9, hullMid);
    rect(cx - 4, cy - 6, 8, 2, hullHi);
    rect(cx - 5, cy + 3, 10, 2, hullSh);
    rect(cx - 6, cy - 3, 2, 4, '#0F172A'); // headset left
    rect(cx + 4, cy - 3, 2, 4, '#0F172A'); // headset right
    put(cx - 6, cy - 2, f % 2 === 0 ? '#FACC15' : '#38BDF8');
    put(cx + 5, cy - 2, f % 2 === 0 ? '#FACC15' : '#38BDF8');
    rect(cx - 3, cy - 9, 1, 3, '#FACC15');
    rect(cx + 2, cy - 9, 1, 3, '#FACC15');
    if (f % 2 === 0) putGlow(cx, cy - 9, '#FACC15');
  } else {
    // Kael · Vértice: Horned deep-core explorer helm
    rect(cx - 5, cy - 4, 10, 9, hullMid);
    rect(cx - 4, cy - 6, 8, 2, hullHi);
    rect(cx - 5, cy + 3, 10, 2, hullSh);
    put(cx - 4, cy - 7, hullHi);
    put(cx + 3, cy - 7, hullHi);
  }

  // Prestige Trim
  rect(cx - 5, cy - 3, 1, 6, trimCol);
  rect(cx + 4, cy - 3, 1, 6, trimCol);

  // Armor Tier 1..3 Pauldrons & Titan Crown
  if (u.armorTier >= 1) {
    const pCol = u.armorTier >= 3 ? '#FACC15' : u.armorTier >= 2 ? '#CBD5E1' : '#64748B';
    rect(cx - 7, cy - 3, 3, 4, pCol);
    rect(cx + 4, cy - 3, 3, 4, pCol);
  }
  if (u.armorTier >= 3) {
    rect(cx - 2, cy - 8, 4, 2, '#FACC15');
    rect(cx - 1, cy - 9, 2, 1, '#FEF08A');
  }

  // Chest Reactor Core
  if (u.armorTier >= 2 || spec.rigLevel >= 2 || spec.overdriveActive || spec.chassis === 'MKV_TITAN') {
    const coreC = spec.overdriveActive
      ? '#FFFFFF'
      : spec.chassis === 'MKV_TITAN'
      ? '#A3E635'
      : u.armorTier >= 2
      ? f % 2 === 0
        ? '#FEF08A'
        : '#FACC15'
      : '#38BDF8';
    rect(cx - 1, cy + 2, 2, 2, coreC);
  }

  // 5. Expressive Directional Visor / Twin Eyes
  const vxOff = spec.aimDir === 'LEFT' ? -1 : spec.aimDir === 'RIGHT' ? 1 : spec.facing > 0 ? 1 : -1;
  const vyOff = spec.aimDir === 'UP' ? -1 : 0;
  const visorColor = spec.overdriveActive
    ? '#FEF08A'
    : spec.isLowO2 && f % 2 === 0
    ? '#E11D48'
    : spec.pose === 'FALL' || spec.pose === 'SLAM_DIVE'
    ? '#FACC15'
    : visorBase;

  if (spec.chassis === 'MKI_BRISA') {
    // Open face eyes!
    put(cx - 2 + vxOff, cy - 4 + vyOff, '#0F172A');
    put(cx + 1 + vxOff, cy - 4 + vyOff, '#0F172A');
    put(cx + vxOff, cy - 3 + vyOff, '#E11D48');
  } else if (spec.chassis === 'MKII_ESPECTRO' || spec.chassis === 'MKVI_QUANTUM') {
    // Twin luminous stealth/quantum eyes inside dark cowl
    rect(cx - 3 + vxOff, cy - 3 + vyOff, 6, 3, '#0F172A');
    rect(cx - 2 + vxOff, cy - 2 + vyOff, 2, 1, visorColor);
    rect(cx + 1 + vxOff, cy - 2 + vyOff, 2, 1, visorColor);
    put(cx - 2 + vxOff, cy - 2 + vyOff, '#FFFFFF');
  } else {
    rect(cx - 3 + vxOff, cy - 3 + vyOff, 6, 3, '#0F172A');
    rect(cx - 2 + vxOff, cy - 2 + vyOff, 4, 1, visorColor);
    put(cx - 2 + vxOff, cy - 2 + vyOff, '#FFFFFF');
  }

  // Parry Slash / Swap Cast / Tether gesture arm highlights
  if (spec.pose === 'PARRY_SLASH') {
    for (let s = -4; s <= 4; s++) {
      putGlow(cx + s * spec.facing, cy - 6 - Math.abs(s), '#FFFFFF');
      putGlow(cx + s * spec.facing, cy - 5 - Math.abs(s), '#38BDF8');
    }
  } else if (spec.pose === 'SWAP_CAST') {
    putGlow(cx - 7, cy - 1, '#38BDF8');
    putGlow(cx + 6, cy - 1, '#38BDF8');
  } else if (spec.pose === 'TETHER_CAST' || spec.pose === 'GRAPPLE_REEL') {
    for (let g = 1; g <= 4; g++) {
      putGlow(cx + spec.facing * (4 + g), cy - 1, g === 4 ? '#FFFFFF' : '#A3E635');
    }
  }
  if ((u.tetherTier || 0) >= 1) {
    rect(cx - spec.facing * 6, cy - 1, 2, 3, (u.tetherTier || 0) >= 3 ? '#FACC15' : '#A3E635');
  }

  // Capacitor & Magnet visual ornaments
  if ((u.capacitorTier || 0) >= 2) {
    putGlow(cx - 4, cy - 9, f % 2 === 0 ? '#FEF08A' : '#FACC15');
    putGlow(cx + 3, cy - 9, f % 2 === 1 ? '#FEF08A' : '#FACC15');
  }
  if ((u.magnetTier || 0) >= 1) {
    put(cx, cy - 10, '#38BDF8');
    if ((u.magnetTier || 0) >= 3) {
      putGlow(cx + ((f % 2 === 0) ? -9 : 8), cy + 1, '#38BDF8');
    }
  }

  // 6. Spinning 4-Frame Helical Pixel Drill Head along aimDir
  const drillTier = Math.max(0, Math.min(5, u.drillTier || 0));
  const dSteel =
    spec.overdriveActive
      ? '#FEF08A'
      : drillTier >= 5
      ? '#F472B6'
      : drillTier >= 4
      ? '#E0F2FE'
      : drillTier === 3
      ? '#C084FC'
      : drillTier === 2
      ? '#F59E0B'
      : drillTier === 1
      ? '#38BDF8'
      : '#CBD5E1';
  const dDark =
    spec.overdriveActive
      ? '#D97706'
      : drillTier >= 5
      ? '#9D174D'
      : drillTier >= 4
      ? '#0284C7'
      : drillTier === 3
      ? '#6B21A8'
      : drillTier === 2
      ? '#9A3412'
      : drillTier === 1
      ? '#0369A1'
      : '#475569';
  const dStripe =
    drillTier >= 3
      ? '#FFFFFF'
      : drillTier === 2
      ? '#FEF08A'
      : drillTier === 1
      ? '#E0F2FE'
      : '#D94126';
  const dTip = spec.overdriveActive || drillTier >= 3 ? '#FFFFFF' : drillTier >= 1 ? '#38BDF8' : '#FB923C';
  const strikeExtra = spec.pose === 'DRILL_STRIKE' || spec.pose === 'SLAM_DIVE' || spec.overdriveActive ? 2 : 0;
  const dLen = 6 + Math.min(3, drillTier) + (spec.hasBallistic ? 1 : 0) + strikeExtra;

  if (spec.aimDir === 'DOWN') {
    for (let i = 0; i < dLen; i++) {
      const hw = Math.max(0, Math.round((1 - i / dLen) * (spec.chassis === 'MKIII_YUNQUE' ? 3.5 : 3)));
      for (let dx = -hw; dx <= hw; dx++) {
        const stripe = (i + dx + f) % 3 === 0;
        put(cx + dx, cy + 5 + i, stripe ? dStripe : dx < 0 ? dSteel : dDark);
      }
    }
    put(cx, cy + 5 + dLen - 1, dTip);
    putGlow(cx, cy + 5 + dLen, dTip);
  } else if (spec.aimDir === 'UP') {
    for (let i = 0; i < dLen; i++) {
      const hw = Math.max(0, Math.round((1 - i / dLen) * 3));
      for (let dx = -hw; dx <= hw; dx++) {
        const stripe = (i + dx + f) % 3 === 0;
        put(cx + dx, cy - 6 - i, stripe ? dStripe : dx < 0 ? dSteel : dDark);
      }
    }
    put(cx, cy - 6 - dLen + 1, dTip);
    putGlow(cx, cy - 6 - dLen, dTip);
  } else if (spec.aimDir === 'LEFT') {
    for (let i = 0; i < dLen; i++) {
      const hh = Math.max(0, Math.round((1 - i / dLen) * 3));
      for (let dy = -hh; dy <= hh; dy++) {
        const stripe = (i + dy + f) % 3 === 0;
        put(cx - 6 - i, cy + dy, stripe ? dStripe : dy < 0 ? dSteel : dDark);
      }
    }
    put(cx - 6 - dLen + 1, cy, dTip);
    putGlow(cx - 6 - dLen, cy, dTip);
  } else {
    for (let i = 0; i < dLen; i++) {
      const hh = Math.max(0, Math.round((1 - i / dLen) * 3));
      for (let dy = -hh; dy <= hh; dy++) {
        const stripe = (i + dy + f) % 3 === 0;
        put(cx + 5 + i, cy + dy, stripe ? dStripe : dy < 0 ? dSteel : dDark);
      }
    }
    put(cx + 5 + dLen - 1, cy, dTip);
    putGlow(cx + 5 + dLen, cy, dTip);
  }

  const [canvas, ctx] = createPixelCanvas(S, S);

  if (spec.tintColor) {
    ctx.fillStyle = spec.tintColor;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        if (grid[y][x] !== null) {
          ctx.fillRect(x, y, 1, 1);
        }
      }
    }
    return setCached(key, canvas);
  }

  if (spec.hitFlash) {
    ctx.fillStyle = '#FFFFFF';
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        if (grid[y][x] !== null) {
          ctx.fillRect(x, y, 1, 1);
        }
      }
    }
    return setCached(key, canvas);
  }

  // 1. Glow layer
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const gc = glowGrid[y][x];
      if (gc) {
        ctx.fillStyle = gc;
        ctx.fillRect(x, y, 1, 1);
      }
    }
  }

  // 2. Crisp 1px #09090B dark pixel outline
  ctx.fillStyle = '#09090B';
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      if (grid[y][x] !== null) continue;
      if (
        (x > 0 && grid[y][x - 1] !== null) ||
        (x < S - 1 && grid[y][x + 1] !== null) ||
        (y > 0 && grid[y - 1][x] !== null) ||
        (y < S - 1 && grid[y + 1][x] !== null)
      ) {
        ctx.fillRect(x, y, 1, 1);
      }
    }
  }

  // 3. Solid pixel fill
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const c = grid[y][x];
      if (c) {
        ctx.fillStyle = c;
        ctx.fillRect(x, y, 1, 1);
      }
    }
  }

  return setCached(key, canvas);
}

export function getArtifactPodSprite(color = '#FACC15', accent = '#FFFFFF', animFrame = 0): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `ARTPOD24_${color}_${accent}_${f}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas(TILE_PX, TILE_PX);
  ctx.fillStyle = '#09090B';
  ctx.fillRect(0, 0, TILE_PX, TILE_PX);
  ctx.fillStyle = '#181426';
  ctx.fillRect(1, 1, TILE_PX - 2, TILE_PX - 2);

  // Ornate ancient frame + golden corner clasps
  ctx.fillStyle = '#B45309';
  ctx.fillRect(2, 2, 20, 2);
  ctx.fillRect(2, 20, 20, 2);
  ctx.fillRect(2, 4, 2, 16);
  ctx.fillRect(20, 4, 2, 16);
  ctx.fillStyle = '#FACC15';
  ctx.fillRect(2, 2, 4, 2);
  ctx.fillRect(18, 2, 4, 2);
  ctx.fillRect(2, 20, 4, 2);
  ctx.fillRect(18, 20, 4, 2);

  // Floating inner artifact crystal diamond
  const dy = f % 2 === 0 ? 0 : 1;
  ctx.fillStyle = color;
  ctx.fillRect(8, 8 + dy, 8, 8);
  ctx.fillRect(10, 6 + dy, 4, 12);
  ctx.fillRect(6, 10 + dy, 12, 4);
  ctx.fillStyle = accent;
  ctx.fillRect(10, 9 + dy, 4, 4);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(11, 10 + dy, 2, 2);

  // Orbiting pixel sparkles
  const sx = f === 0 ? 5 : f === 1 ? 17 : f === 2 ? 17 : 5;
  const sy = f === 0 ? 5 : f === 1 ? 6 : f === 2 ? 17 : 17;
  ctx.fillStyle = f % 2 === 0 ? '#FFFFFF' : '#FACC15';
  ctx.fillRect(sx, sy, 2, 2);

  return setCached(key, canvas);
}

export function getArtifactIconSprite(artifactId: ArtifactId): HTMLCanvasElement {
  const key = `ARTICON16_${artifactId}`;
  const cached = getCached(key);
  if (cached) return cached;

  const def = ARTIFACTS.find((a) => a.id === artifactId) || ARTIFACTS[0];
  const [canvas, ctx] = createPixelCanvas(16, 16);
  const c = def.color;
  const a = def.accent;

  ctx.fillStyle = '#09090B';
  ctx.fillRect(2, 2, 12, 12);
  ctx.fillStyle = '#14151F';
  ctx.fillRect(3, 3, 10, 10);

  switch (def.iconShape) {
    case 'COMPASS':
    case 'DIAL':
      ctx.fillStyle = c;
      ctx.fillRect(5, 3, 6, 10);
      ctx.fillRect(3, 5, 10, 6);
      ctx.fillStyle = '#18181B';
      ctx.fillRect(5, 5, 6, 6);
      ctx.fillStyle = a;
      ctx.fillRect(7, 4, 2, 8);
      ctx.fillStyle = '#EE4E34';
      ctx.fillRect(7, 4, 2, 3);
      break;
    case 'PRISM':
    case 'CORE':
      ctx.fillStyle = c;
      ctx.fillRect(7, 2, 2, 12);
      ctx.fillRect(5, 4, 6, 8);
      ctx.fillRect(3, 6, 10, 4);
      ctx.fillStyle = a;
      ctx.fillRect(6, 6, 4, 4);
      break;
    case 'CROWN':
      ctx.fillStyle = '#FACC15';
      ctx.fillRect(3, 9, 10, 4);
      ctx.fillRect(3, 5, 2, 5);
      ctx.fillRect(7, 4, 2, 6);
      ctx.fillRect(11, 5, 2, 5);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(7, 2, 2, 2);
      ctx.fillRect(7, 10, 2, 2);
      break;
    case 'FORK':
      ctx.fillStyle = c;
      ctx.fillRect(4, 3, 2, 6);
      ctx.fillRect(10, 3, 2, 6);
      ctx.fillRect(4, 8, 8, 2);
      ctx.fillRect(7, 9, 2, 5);
      ctx.fillStyle = a;
      ctx.fillRect(4, 3, 1, 2);
      ctx.fillRect(10, 3, 1, 2);
      break;
    case 'FEATHER':
    case 'TEAR':
      ctx.fillStyle = c;
      ctx.fillRect(7, 3, 4, 9);
      ctx.fillRect(5, 6, 5, 5);
      ctx.fillStyle = a;
      ctx.fillRect(7, 5, 2, 7);
      break;
    default:
      ctx.fillStyle = c;
      ctx.fillRect(4, 4, 8, 8);
      ctx.fillStyle = a;
      ctx.fillRect(6, 5, 4, 6);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(7, 6, 2, 2);
      break;
  }

  return setCached(key, canvas);
}

export function getElevatorGateSprite(built: boolean, animFrame = 0): HTMLCanvasElement {
  const f = animFrame & 3;
  const key = `ELEV24_${built ? 'BUILT' : 'LOCK'}_${f}`;
  const cached = getCached(key);
  if (cached) return cached;

  const [canvas, ctx] = createPixelCanvas(TILE_PX, TILE_PX);
  ctx.fillStyle = '#09090B';
  ctx.fillRect(0, 0, TILE_PX, TILE_PX);

  ctx.fillStyle = '#334155';
  ctx.fillRect(1, 1, TILE_PX - 2, TILE_PX - 2);
  ctx.fillStyle = '#475569';
  ctx.fillRect(2, 2, TILE_PX - 4, 2);
  ctx.fillRect(2, 2, 2, TILE_PX - 4);

  ctx.fillStyle = built ? '#082F49' : '#18181B';
  ctx.fillRect(4, 5, 16, 15);

  if (built) {
    ctx.fillStyle = f % 2 === 0 ? '#38BDF8' : '#7DD3FC';
    ctx.fillRect(5, 6, 6, 13);
    ctx.fillRect(13, 6, 6, 13);
    ctx.fillStyle = '#E0F2FE';
    ctx.fillRect(11, 6, 2, 13);
    ctx.fillStyle = '#A3E635';
    ctx.fillRect(10, 2, 4, 2);
  } else {
    for (let sx = 4; sx < 20; sx += 4) {
      ctx.fillStyle = sx % 8 === 4 ? '#F59E0B' : '#1C1917';
      ctx.fillRect(sx, 2, 3, 2);
    }
    ctx.fillStyle = '#52525B';
    ctx.fillRect(6, 7, 12, 11);
    ctx.fillStyle = f % 2 === 0 ? '#FBBF24' : '#B45309';
    ctx.fillRect(10, 10, 4, 5);
    ctx.fillStyle = '#09090B';
    ctx.fillRect(11, 12, 2, 2);
  }

  ctx.fillStyle = '#1E293B';
  ctx.fillRect(2, 20, 20, 3);
  ctx.fillStyle = built ? '#38BDF8' : '#F59E0B';
  ctx.fillRect(6, 21, 12, 1);

  return setCached(key, canvas);
}

export function getEnemyPixelSprite(
  species: EnemySpeciesId,
  state: string,
  animFrame: number,
  facing: -1 | 1,
  hitFlash: boolean,
  disguiseColor = '#8B5CF6'
): HTMLCanvasElement {
  const f = animFrame & 7;
  const f4 = f & 3;
  const key = `ENEMY28_V2_${species}_${state}_${f}_${facing}_${hitFlash ? 1 : 0}_${disguiseColor}`;
  const cached = getCached(key);
  if (cached) return cached;

  const S = 28;
  const grid: (string | null)[][] = Array.from({ length: S }, () => Array(S).fill(null));
  const glow: (string | null)[][] = Array.from({ length: S }, () => Array(S).fill(null));
  const put = (x: number, y: number, col: string) => {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix >= 1 && ix < S - 1 && iy >= 1 && iy < S - 1) grid[iy][ix] = col;
  };
  const rect = (x: number, y: number, w: number, h: number, col: string) => {
    for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) put(x + dx, y + dy, col);
  };
  const putGlow = (x: number, y: number, col: string) => {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix >= 0 && ix < S && iy >= 0 && iy < S) glow[iy][ix] = col;
  };

  const cx = 14;
  const cy = 15;
  const step = [0, 1, 2, 1, 0, -1, -2, -1][f];
  const legA = f < 4 ? 1 : 0;
  const legB = 1 - legA;
  const legC = f >= 2 && f <= 5 ? 1 : 0;
  const pulse2 = (f >> 1) & 1;
  const wave = Math.round(Math.sin((f / 8) * Math.PI * 2));

  switch (species) {
    case 'LITHOPHAGE': {
      // 8-frame segmented chitinous crawler with undulating carapace & snapping mandibles
      const bodyY = Math.abs(step) === 2 ? -1 : 0;
      const snap = f % 4 === 0 || state === 'CHASE' ? 1 : 0;
      rect(cx - 7, cy + 1 + bodyY, 14, 6, '#881337');
      rect(cx - 6, cy - 1 + bodyY, 4, 3, '#BE123C');
      rect(cx - 1, cy - 2 + bodyY, 4, 4, '#FB7185');
      rect(cx + 3, cy - 1 + bodyY, 4, 3, '#E11D48');
      // 3 pairs of articulated legs
      rect(cx - 6, cy + 7, 2, 2 + legA, '#4C0519');
      rect(cx - 1, cy + 7, 2, 2 + legC, '#4C0519');
      rect(cx + 4, cy + 7, 2, 2 + legB, '#4C0519');
      // Piezoelectric jaws snapping
      rect(cx + facing * 6, cy + 1 + bodyY - snap, 3, 2, '#FDE047');
      rect(cx + facing * 6, cy + 4 + bodyY + snap, 3, 2, '#FACC15');
      putGlow(cx + facing * 4, cy + 1 + bodyY, pulse2 ? '#FFFFFF' : '#FDE047');
      if (f === 2 || f === 6) putGlow(cx + facing * 8, cy + 2 + bodyY, '#FEF08A');
      break;
    }
    case 'THERMAL_LEECH': {
      // 8-frame pulsing thermal siphon sac + jaw expansion on telegraph/attack
      const bob = state === 'TELEGRAPH' ? (f % 2 === 0 ? -1 : 1) : wave;
      const bloat = pulse2 ? 1 : 0;
      rect(cx - 5 - bloat, cy - 6 + bob, 10 + bloat * 2, 10, '#9A3412');
      rect(cx - 4, cy - 4 + bob, 8, 7, state === 'ATTACK' ? '#FB7185' : '#EA580C');
      rect(cx - 2, cy + 4 + bob, 4, 4, '#F97316');
      put(cx - 1, cy - 2 + bob, '#FDE047');
      put(cx + 1, cy - 1 + bob, f % 2 === 0 ? '#FFFFFF' : '#FACC15');
      putGlow(cx - 2, cy + 3 + bob, '#FEF08A');
      putGlow(cx + 1, cy + 3 + bob, '#FEF08A');
      if (state === 'TELEGRAPH' || state === 'ATTACK') {
        putGlow(cx - 1 + (f & 1) * 2, cy + 9 + (f % 3), '#F43F5E');
      }
      break;
    }
    case 'CORRUPT_DRONE': {
      // 8-frame hovering survey drone with dual thruster flames & scanning laser iris
      const hov = wave;
      const eyeOffset = state === 'TELEGRAPH' ? 0 : [-1, 0, 1, 0, -1, 0, 1, 0][f];
      rect(cx - 7, cy - 4 + hov, 14, 8, '#334155');
      rect(cx - 5, cy - 6 + hov, 10, 3, '#64748B');
      rect(cx - 9, cy - 2 + hov, 2, 4, '#0284C7');
      rect(cx + 7, cy - 2 + hov, 2, 4, '#0284C7');
      rect(cx - 3 + facing * 2, cy - 1 + hov, 5, 3, '#0F172A');
      putGlow(cx + facing * 2 + eyeOffset, cy + hov, state === 'TELEGRAPH' ? '#F43F5E' : '#38BDF8');
      // Thruster plasma plumes cycling in 8 frames
      const flameH = 2 + (f % 3);
      rect(cx - 9, cy + 2 + hov, 2, flameH, f % 2 === 0 ? '#38BDF8' : '#E0F2FE');
      rect(cx + 7, cy + 2 + hov, 2, flameH, f % 2 === 1 ? '#38BDF8' : '#BAE6FD');
      putGlow(cx - 8, cy + 4 + hov, '#38BDF8');
      putGlow(cx + 7, cy + 4 + hov, '#38BDF8');
      break;
    }
    case 'SPORE_STALKER': {
      // 8-frame crouching photophobic flanker with drifting toxic bioluminescent spores
      const crouch = state === 'CHASE' ? 1 : 0;
      rect(cx - 4, cy - 3 + crouch, 8, 8, '#14532D');
      rect(cx - 5, cy - 6 + crouch, 10, 4, '#4ADE80');
      rect(cx - 4, cy + 5, 2, 3 + legA, '#166534');
      rect(cx + 2, cy + 5, 2, 3 + legB, '#166534');
      putGlow(cx + facing * 2, cy - 1 + crouch, '#FEF08A');
      const spX = [-6, -5, -4, -5, -6, -7, -6, -5][f];
      const spY = [-8, -9, -8, -7, -8, -9, -10, -9][f];
      putGlow(cx + spX, cy + spY, '#A3E635');
      putGlow(cx - spX - 1, cy + spY + 1, pulse2 ? '#84CC16' : '#BEF264');
      break;
    }
    case 'AUTONOMOUS_SAPPER': {
      // 8-frame heavy industrial sapper with rotating shoulder bore & sparking frontal riot shield
      const walkBob = legA;
      rect(cx - 6, cy - 5 + walkBob, 12, 11, '#78350F');
      rect(cx - 5, cy - 7 + walkBob, 10, 3, '#F59E0B');
      rect(cx - 4, cy + 6, 3, 3 + legA, '#451A03');
      rect(cx + 1, cy + 6, 3, 3 + legB, '#451A03');
      put(cx + facing * 2, cy - 3 + walkBob, '#F43F5E');
      // Rotating shoulder drill cone
      rect(cx - facing * 7, cy - 4 + walkBob, 3, 4, '#94A3B8');
      put(cx - facing * 8, cy - 3 + (f % 2), '#FACC15');
      if (state !== 'STUNNED') {
        const sx = cx + facing * 6;
        rect(sx - 1, cy - 7 + walkBob, 3, 14, '#CBD5E1');
        rect(sx, cy - 5 + walkBob, 1, 10, '#FACC15');
        putGlow(sx + facing, cy - 5 + (f % 10), f % 2 === 0 ? '#38BDF8' : '#FFFFFF');
      }
      break;
    }
    case 'CRYSTAL_MIMIC': {
      if (state === 'DISGUISED') {
        rect(cx - 10, cy - 10, 20, 20, disguiseColor);
        rect(cx - 8, cy - 8, 16, 2, '#FFFFFF');
        // Subtle 8-frame predatory eye slit blink
        if (f === 0 || f === 1) {
          rect(cx - 3, cy - 2, 6, 2, '#09090B');
          putGlow(cx + (f === 1 ? 1 : -1), cy - 1, '#F43F5E');
        }
      } else {
        const jaw = Math.abs(wave) + 1;
        rect(cx - 6, cy - 6 - Math.floor(jaw / 2), 12, 6, '#6B21A8');
        rect(cx - 6, cy + 1 + Math.floor(jaw / 2), 12, 5, '#581C87');
        rect(cx - 4, cy - 8, 8, 3, '#C084FC');
        rect(cx - 4, cy - 1, 8, 3 + jaw, '#09090B');
        // Gleaming jagged crystal teeth
        put(cx - 3, cy - 1, '#FFFFFF');
        put(cx, cy - 1, '#FFFFFF');
        put(cx + 3, cy - 1, '#FFFFFF');
        put(cx - 2, cy + 2 + jaw, '#FACC15');
        put(cx + 2, cy + 2 + jaw, '#FACC15');
        putGlow(cx - 2, cy - 4, '#FACC15');
        putGlow(cx + 2, cy - 4, '#FACC15');
      }
      break;
    }
    case 'CHRONOLITH_WRAITH': {
      const floatY = wave;
      const phaseX = step;
      // Ghostly temporal afterimage lagging behind
      rect(cx - 5 - facing * 3, cy - 7 - floatY, 8, 10, 'rgba(219, 39, 119, 0.45)');
      rect(cx - 5, cy - 8 + floatY, 10, 13, '#831843');
      rect(cx - 3, cy - 10 + floatY, 6, 3, '#F472B6');
      rect(cx - 4, cy + 4 + floatY, 2, 4 + (f & 1), '#DB2777');
      rect(cx + 2, cy + 4 + floatY, 2, 4 + (1 - (f & 1)), '#DB2777');
      putGlow(cx - 2, cy - 4 + floatY, '#67E8F9');
      putGlow(cx + 1, cy - 4 + floatY, '#67E8F9');
      putGlow(cx - 7 + Math.sign(phaseX), cy + floatY, '#F472B6');
      putGlow(cx + 6 - Math.sign(phaseX), cy - floatY, '#E879F9');
      break;
    }
    case 'HIVE_ARCHON': {
      const p = pulse2 ? 0 : 1;
      const orbX = Math.round(Math.cos((f / 8) * Math.PI * 2) * 9);
      const orbY = Math.round(Math.sin((f / 8) * Math.PI * 2) * 4);
      rect(cx - 7, cy - 7 + p, 14, 13, '#581C87');
      rect(cx - 5, cy - 9 + p, 10, 3, '#E879F9');
      rect(cx - 9, cy - 3 + p + (f & 1), 2, 7, '#A855F7');
      rect(cx + 7, cy - 3 + p + (1 - (f & 1)), 2, 7, '#A855F7');
      rect(cx - 3, cy - 3 + p, 6, 6, '#0F172A');
      putGlow(cx, cy + p, state === 'TELEGRAPH' ? '#F43F5E' : '#FACC15');
      putGlow(cx + orbX, cy - 4 + orbY, '#67E8F9');
      putGlow(cx - orbX, cy + 3 - orbY, '#E879F9');
      break;
    }
  }

  const [canvas, ctx] = createPixelCanvas(S, S);
  if (hitFlash) {
    ctx.fillStyle = '#FFFFFF';
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (grid[y][x] !== null) ctx.fillRect(x, y, 1, 1);
    return setCached(key, canvas);
  }
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      if (glow[y][x]) {
        ctx.fillStyle = glow[y][x]!;
        ctx.fillRect(x, y, 1, 1);
      }
    }
  }
  ctx.fillStyle = '#09090B';
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      if (grid[y][x] !== null) continue;
      if (
        (x > 0 && grid[y][x - 1] !== null) ||
        (x < S - 1 && grid[y][x + 1] !== null) ||
        (y > 0 && grid[y - 1][x] !== null) ||
        (y < S - 1 && grid[y + 1][x] !== null)
      ) {
        ctx.fillRect(x, y, 1, 1);
      }
    }
  }
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      if (grid[y][x]) {
        ctx.fillStyle = grid[y][x]!;
        ctx.fillRect(x, y, 1, 1);
      }
    }
  }
  if (state === 'STUNNED') {
    ctx.fillStyle = f % 2 === 0 ? '#FACC15' : '#FFFFFF';
    ctx.fillRect(cx - 5 + f4 * 3, 2, 2, 2);
  }
  return setCached(key, canvas);
}

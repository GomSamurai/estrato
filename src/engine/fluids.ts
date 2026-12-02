// Real-time Pixel-Level Cellular Fluid Engine for ESTRATO (Noita-style sub-grid physics)
// 4x4 sub-cells per tile -> 6x6 virtual pixels per sub-cell at VIRTUAL_CELL=24 (pixel-perfect).

import { Cell, GRID_COLS } from '../types/game';

export const FLUID_SUB = 4;
export const FLUID_SUB_W = GRID_COLS * FLUID_SUB; // 52
export const FLUID_WINDOW_ROWS = 56;
export const FLUID_SUB_H = FLUID_WINDOW_ROWS * FLUID_SUB; // 224

export const F_NONE = 0;
export const F_WATER = 1;
export const F_ACID = 2;
export const F_LAVA = 3;
export const F_CRYO = 4;
export const F_MIASMA = 5;

const DENSITY: Record<number, number> = {
  [F_NONE]: 0,
  [F_MIASMA]: 1,
  [F_CRYO]: 2,
  [F_WATER]: 3,
  [F_ACID]: 4,
  [F_LAVA]: 5,
};

export interface FluidStepContext {
  cameraRow: number;
  minPrunedRow: number;
  maxGeneratedRow: number;
  getCell: (r: number, c: number) => Cell;
  phasesThroughIgniting: boolean;
}

export interface FluidReactionEvents {
  quenchToSlagTiles: Array<{ r: number; c: number; kind: 'SLAG' | 'CRYSTAL' | 'CRYO_SLAG' }>;
  corrodeTiles: Array<{ r: number; c: number }>;
  miasmaIgnitions: Array<{ r: number; c: number }>;
  steamPuffs: Array<{ x: number; y: number; color: string }>;
}

function isBlockingTile(cell: Cell): boolean {
  if (!cell || cell.state === 'EMPTY') return false;
  if (cell.state === 'IGNITING' || cell.state === 'DETONATING') return false;
  // Passable utility / porous blocks let fluids percolate cleanly
  if (cell.kind === 'POROUS_SPONGE' || cell.kind === 'BOUNCE_PAD') return false;
  return true;
}

export class FluidWorld {
  public originRow = 0;
  public cells = new Uint8Array(FLUID_SUB_W * FLUID_SUB_H);
  private stamp = new Uint16Array(FLUID_SUB_W * FLUID_SUB_H);
  private quenchAccum = new Map<string, { count: number; mode: 'SLAG' | 'CRYSTAL' | 'CRYO_SLAG' }>();
  private tickNum = 1;

  public reset(startRow = 0): void {
    this.originRow = Math.max(0, startRow - 16);
    this.cells.fill(F_NONE);
    this.stamp.fill(0);
    this.quenchAccum.clear();
    this.tickNum = 1;
  }

  public rebaseWindow(newOriginRow: number): void {
    const clampedOrigin = Math.max(0, newOriginRow);
    const deltaRows = clampedOrigin - this.originRow;
    if (Math.abs(deltaRows) < 6) return;

    const deltaSub = deltaRows * FLUID_SUB;
    const nextCells = new Uint8Array(FLUID_SUB_W * FLUID_SUB_H);
    if (Math.abs(deltaSub) < FLUID_SUB_H) {
      if (deltaSub > 0) {
        const copyLen = (FLUID_SUB_H - deltaSub) * FLUID_SUB_W;
        nextCells.set(this.cells.subarray(deltaSub * FLUID_SUB_W, deltaSub * FLUID_SUB_W + copyLen), 0);
      } else {
        const shift = -deltaSub;
        const copyLen = (FLUID_SUB_H - shift) * FLUID_SUB_W;
        nextCells.set(this.cells.subarray(0, copyLen), shift * FLUID_SUB_W);
      }
    }
    this.cells = nextCells;
    this.originRow = clampedOrigin;
    for (const k of this.quenchAccum.keys()) {
      const r = Number(k.split(',')[0]);
      if (r < this.originRow || r >= this.originRow + FLUID_WINDOW_ROWS) {
        this.quenchAccum.delete(k);
      }
    }
  }

  public clearTile(r: number, c: number): void {
    const localR = r - this.originRow;
    if (localR < 0 || localR >= FLUID_WINDOW_ROWS || c < 0 || c >= GRID_COLS) return;
    const baseSy = localR * FLUID_SUB;
    const baseSx = c * FLUID_SUB;
    for (let dy = 0; dy < FLUID_SUB; dy++) {
      const rowOffset = (baseSy + dy) * FLUID_SUB_W;
      for (let dx = 0; dx < FLUID_SUB; dx++) {
        this.cells[rowOffset + baseSx + dx] = F_NONE;
      }
    }
  }

  public seedPool(
    r: number,
    c: number,
    kind: number,
    widthSubCells = FLUID_SUB,
    heightSubCells = FLUID_SUB,
    fillRatio = 0.85
  ): void {
    const localR = r - this.originRow;
    if (localR < 0 || localR >= FLUID_WINDOW_ROWS || c < 0 || c >= GRID_COLS) return;
    const baseSy = localR * FLUID_SUB;
    const baseSx = c * FLUID_SUB;
    for (let dy = 0; dy < heightSubCells; dy++) {
      const sy = baseSy + dy;
      if (sy < 0 || sy >= FLUID_SUB_H) continue;
      for (let dx = 0; dx < widthSubCells; dx++) {
        const sx = baseSx + dx;
        if (sx < 0 || sx >= FLUID_SUB_W) continue;
        if (((sx * 73 + sy * 37 + r * 19) % 100) / 100 <= fillRatio) {
          this.cells[sy * FLUID_SUB_W + sx] = kind;
        }
      }
    }
  }

  public emitSplash(gx: number, gy: number, kind: number, count: number): void {
    const baseSx = Math.round(gx * FLUID_SUB);
    const baseSy = Math.round((gy - this.originRow) * FLUID_SUB);
    for (let i = 0; i < count; i++) {
      const ang = (i / Math.max(1, count)) * Math.PI * 2 + (this.tickNum % 7) * 0.4;
      const rad = (i % 3) + 0.5;
      const sx = Math.max(0, Math.min(FLUID_SUB_W - 1, Math.round(baseSx + Math.cos(ang) * rad)));
      const sy = Math.max(0, Math.min(FLUID_SUB_H - 1, Math.round(baseSy + Math.sin(ang) * rad * 0.7)));
      this.cells[sy * FLUID_SUB_W + sx] = kind;
    }
  }

  /** Samples the predominant fluid overlapping a 1x1 world entity hitbox centered around [gx, gx+1], [gy-1, gy]. */
  public sampleAtWorld(gx: number, gyFoot: number): { kind: number; count: number; density: number } {
    const syStart = Math.floor((gyFoot - 0.85 - this.originRow) * FLUID_SUB);
    const syEnd = Math.floor((gyFoot - 0.1 - this.originRow) * FLUID_SUB);
    const sxStart = Math.floor((gx + 0.15) * FLUID_SUB);
    const sxEnd = Math.floor((gx + 0.85) * FLUID_SUB);

    let bestKind = F_NONE;
    let bestDensity = 0;
    let totalCount = 0;
    for (let sy = syStart; sy <= syEnd; sy++) {
      if (sy < 0 || sy >= FLUID_SUB_H) continue;
      const rowOff = sy * FLUID_SUB_W;
      for (let sx = sxStart; sx <= sxEnd; sx++) {
        if (sx < 0 || sx >= FLUID_SUB_W) continue;
        const k = this.cells[rowOff + sx];
        if (k !== F_NONE) {
          totalCount++;
          const d = DENSITY[k] || 0;
          if (d >= bestDensity) {
            bestDensity = d;
            bestKind = k;
          }
        }
      }
    }
    return { kind: bestKind, count: totalCount, density: bestDensity };
  }

  public getSubCellWorld(r: number, c: number, dy: number, dx: number): number {
    const sy = (r - this.originRow) * FLUID_SUB + dy;
    const sx = c * FLUID_SUB + dx;
    if (sy < 0 || sy >= FLUID_SUB_H || sx < 0 || sx >= FLUID_SUB_W) return F_NONE;
    return this.cells[sy * FLUID_SUB_W + sx];
  }

  public step(ctx: FluidStepContext): FluidReactionEvents {
    const desiredOrigin = Math.max(0, Math.floor(ctx.cameraRow) - 20);
    if (Math.abs(desiredOrigin - this.originRow) >= 8) {
      this.rebaseWindow(desiredOrigin);
    }

    this.tickNum = (this.tickNum + 1) & 0xffff;
    if (this.tickNum === 0) {
      this.stamp.fill(0);
      this.tickNum = 1;
    }
    const stampVal = this.tickNum;
    const events: FluidReactionEvents = {
      quenchToSlagTiles: [],
      corrodeTiles: [],
      miasmaIgnitions: [],
      steamPuffs: [],
    };

    const solidMap = new Uint8Array(FLUID_WINDOW_ROWS * GRID_COLS);
    const igniteMap = new Uint8Array(FLUID_WINDOW_ROWS * GRID_COLS);
    for (let lr = 0; lr < FLUID_WINDOW_ROWS; lr++) {
      const wr = this.originRow + lr;
      if (wr < ctx.minPrunedRow || wr > ctx.maxGeneratedRow) {
        solidMap.fill(1, lr * GRID_COLS, (lr + 1) * GRID_COLS);
        continue;
      }
      for (let c = 0; c < GRID_COLS; c++) {
        const cell = ctx.getCell(wr, c);
        if (isBlockingTile(cell)) {
          solidMap[lr * GRID_COLS + c] = 1;
          // Clear any trapped fluid inside solid blocks except porous/crushed transient tiles
          const bsy = lr * FLUID_SUB;
          const bsx = c * FLUID_SUB;
          for (let dy = 0; dy < FLUID_SUB; dy++) {
            const off = (bsy + dy) * FLUID_SUB_W + bsx;
            this.cells[off] = F_NONE;
            this.cells[off + 1] = F_NONE;
            this.cells[off + 2] = F_NONE;
            this.cells[off + 3] = F_NONE;
          }
        } else if (cell.state === 'IGNITING' || cell.state === 'DETONATING') {
          igniteMap[lr * GRID_COLS + c] = 1;
        }
      }
    }

    const isSolidAt = (sx: number, sy: number): boolean => {
      if (sx < 0 || sx >= FLUID_SUB_W || sy < 0 || sy >= FLUID_SUB_H) return true;
      const lr = sy >> 2;
      const c = sx >> 2;
      return solidMap[lr * GRID_COLS + c] === 1;
    };

    const registerQuench = (sx: number, sy: number, mode: 'SLAG' | 'CRYSTAL' | 'CRYO_SLAG') => {
      const r = this.originRow + (sy >> 2);
      const c = sx >> 2;
      const key = `${r},${c}`;
      const prev = this.quenchAccum.get(key) || { count: 0, mode };
      prev.count++;
      prev.mode = mode;
      this.quenchAccum.set(key, prev);
      if (prev.count >= 5) {
        this.quenchAccum.delete(key);
        this.clearTile(r, c);
        events.quenchToSlagTiles.push({ r, c, kind: mode });
      }
      if (events.steamPuffs.length < 10) {
        events.steamPuffs.push({ x: (sx + 0.5) / FLUID_SUB, y: this.originRow + (sy + 0.5) / FLUID_SUB, color: mode === 'SLAG' ? '#E2E8F0' : '#67E8F9' });
      }
    };

    const reactPair = (idxA: number, sxA: number, syA: number, kA: number, idxB: number, sxB: number, syB: number, kB: number): boolean => {
      // Returns true if a reaction consumed both/transformed cells
      if ((kA === F_WATER && kB === F_LAVA) || (kA === F_LAVA && kB === F_WATER)) {
        this.cells[idxA] = F_NONE;
        this.cells[idxB] = F_NONE;
        this.stamp[idxA] = stampVal;
        this.stamp[idxB] = stampVal;
        registerQuench(sxB, syB, 'SLAG');
        return true;
      }
      if ((kA === F_CRYO && kB === F_LAVA) || (kA === F_LAVA && kB === F_CRYO)) {
        this.cells[idxA] = F_NONE;
        this.cells[idxB] = F_NONE;
        this.stamp[idxA] = stampVal;
        this.stamp[idxB] = stampVal;
        registerQuench(sxB, syB, 'CRYO_SLAG');
        return true;
      }
      if ((kA === F_CRYO && kB === F_WATER) || (kA === F_WATER && kB === F_CRYO)) {
        if ((this.tickNum + sxA + syA) % 5 === 0) {
          this.cells[idxA] = F_NONE;
          this.cells[idxB] = F_NONE;
          registerQuench(sxB, syB, 'CRYSTAL');
          return true;
        }
      }
      if ((kA === F_ACID && kB === F_CRYO) || (kA === F_CRYO && kB === F_ACID)) {
        this.cells[idxA] = F_WATER;
        this.cells[idxB] = F_NONE;
        this.stamp[idxA] = stampVal;
        if (events.steamPuffs.length < 10) {
          events.steamPuffs.push({ x: (sxB + 0.5) / FLUID_SUB, y: this.originRow + (syB + 0.5) / FLUID_SUB, color: '#A3E635' });
        }
        return true;
      }
      if ((kA === F_LAVA && kB === F_MIASMA) || (kA === F_MIASMA && kB === F_LAVA)) {
        this.cells[idxA] = F_NONE;
        this.cells[idxB] = F_NONE;
        events.miasmaIgnitions.push({ r: this.originRow + (syB >> 2), c: sxB >> 2 });
        return true;
      }
      return false;
    };

    const tryMove = (srcIdx: number, sx: number, sy: number, kind: number, nx: number, ny: number): boolean => {
      if (nx < 0 || nx >= FLUID_SUB_W || ny < 0 || ny >= FLUID_SUB_H) return false;
      if (isSolidAt(nx, ny)) return false;
      const dstIdx = ny * FLUID_SUB_W + nx;
      if (this.stamp[dstIdx] === stampVal) return false;
      const dstKind = this.cells[dstIdx];
      if (dstKind === F_NONE) {
        this.cells[dstIdx] = kind;
        this.cells[srcIdx] = F_NONE;
        this.stamp[dstIdx] = stampVal;
        return true;
      }
      if (reactPair(srcIdx, sx, sy, kind, dstIdx, nx, ny, dstKind)) {
        return true;
      }
      if (kind !== F_MIASMA && dstKind !== kind && (DENSITY[kind] || 0) > (DENSITY[dstKind] || 0)) {
        this.cells[dstIdx] = kind;
        this.cells[srcIdx] = dstKind;
        this.stamp[dstIdx] = stampVal;
        this.stamp[srcIdx] = stampVal;
        return true;
      }
      return false;
    };

    // Bottom-to-top pass for falling liquids (Water, Acid, Cryo, Lava)
    const dirSignBase = (this.tickNum & 1) === 0 ? 1 : -1;
    for (let sy = FLUID_SUB_H - 1; sy >= 0; sy--) {
      for (let stepX = 0; stepX < FLUID_SUB_W; stepX++) {
        const sx = dirSignBase > 0 ? stepX : FLUID_SUB_W - 1 - stepX;
        const idx = sy * FLUID_SUB_W + sx;
        if (this.stamp[idx] === stampVal) continue;
        const kind = this.cells[idx];
        if (kind === F_NONE || kind === F_MIASMA) continue;

        // Fire / ignite miasma check
        if (kind === F_LAVA && (this.tickNum + sy) % 4 === 0 && igniteMap[(sy >> 2) * GRID_COLS + (sx >> 2)]) {
          // Safe
        }

        // Viscosity: Lava moves every other step for lateral spread, occasionally skips downward
        if (kind === F_LAVA && ((this.tickNum + sx + sy) & 1) === 1) {
          continue;
        }

        // Acid corrodes solid block directly underneath periodically
        if (kind === F_ACID && sy + 1 < FLUID_SUB_H && isSolidAt(sx, sy + 1)) {
          if (((this.tickNum + sx * 13 + sy * 7) & 31) === 0) {
            const tr = this.originRow + ((sy + 1) >> 2);
            const tc = sx >> 2;
            const tile = ctx.getCell(tr, tc);
            if (tile.state !== 'EMPTY' && tile.kind !== 'RIVET' && tile.kind !== 'BEDROCK' && tile.kind !== 'MONOLITH') {
              this.cells[idx] = F_NONE;
              events.corrodeTiles.push({ r: tr, c: tc });
              continue;
            }
          }
        }

        // 1. Straight down
        if (tryMove(idx, sx, sy, kind, sx, sy + 1)) continue;

        // 2. Diagonal down-left / down-right
        const d1 = ((sx + sy + this.tickNum) & 1) === 0 ? -1 : 1;
        if (tryMove(idx, sx, sy, kind, sx + d1, sy + 1)) continue;
        if (tryMove(idx, sx, sy, kind, sx - d1, sy + 1)) continue;

        // 3. Lateral dispersion (water/acid/cryo disperse up to 4 sub-cells; lava up to 2)
        const disp = kind === F_LAVA ? 1 : 4;
        let moved = false;
        for (let step = 1; step <= disp; step++) {
          if (isSolidAt(sx + d1 * step, sy)) break;
          if (tryMove(idx, sx, sy, kind, sx + d1 * step, sy)) {
            moved = true;
            break;
          }
        }
        if (moved) continue;
        for (let step = 1; step <= disp; step++) {
          if (isSolidAt(sx - d1 * step, sy)) break;
          if (tryMove(idx, sx, sy, kind, sx - d1 * step, sy)) {
            break;
          }
        }
      }
    }

    // Top-to-bottom pass for rising MIASMA gas & ignite triggers
    for (let sy = 0; sy < FLUID_SUB_H; sy++) {
      for (let stepX = 0; stepX < FLUID_SUB_W; stepX++) {
        const sx = dirSignBase > 0 ? stepX : FLUID_SUB_W - 1 - stepX;
        const idx = sy * FLUID_SUB_W + sx;
        if (this.stamp[idx] === stampVal) continue;
        const kind = this.cells[idx];
        if (kind !== F_MIASMA) continue;

        if (igniteMap[(sy >> 2) * GRID_COLS + (sx >> 2)]) {
          this.cells[idx] = F_NONE;
          events.miasmaIgnitions.push({ r: this.originRow + (sy >> 2), c: sx >> 2 });
          continue;
        }
        if (sy === 0 && ((this.tickNum + sx) & 7) === 0) {
          this.cells[idx] = F_NONE;
          continue;
        }

        const d1 = ((sx + sy + this.tickNum) & 1) === 0 ? -1 : 1;
        if (tryMove(idx, sx, sy, F_MIASMA, sx, sy - 1)) continue;
        if (tryMove(idx, sx, sy, F_MIASMA, sx + d1, sy - 1)) continue;
        if (tryMove(idx, sx, sy, F_MIASMA, sx - d1, sy - 1)) continue;
        if (tryMove(idx, sx, sy, F_MIASMA, sx + d1, sy)) continue;
        tryMove(idx, sx, sy, F_MIASMA, sx - d1, sy);
      }
    }

    return events;
  }

  public getRenderWindow(): {
    originRow: number;
    subW: number;
    subH: number;
    cells: Uint8Array;
  } {
    return {
      originRow: this.originRow,
      subW: FLUID_SUB_W,
      subH: FLUID_SUB_H,
      cells: this.cells,
    };
  }
}

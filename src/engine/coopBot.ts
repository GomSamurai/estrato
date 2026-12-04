import {
  BotDifficulty,
  Cell,
  CompactActorSnap,
  CompactViewportSnapshot,
  GRID_COLS,
} from '../types/game';
import { F_WATER } from './fluids';
import type { EstratoSimulation, InputState, PartnerCellAction } from './simulation';

/**
 * 2-char compact cell code encoding for real-time P2P snapshots (<1 KB total).
 * Format: [kindChar][metaChar]
 *  '..': EMPTY
 *  'S0'..'S4': SOLID (color 0..4)
 *  'I0'..'I4': IGNITING (color 0..4)
 *  'F0'..'F4': FALLING colored block (0..4)
 *  'W0'..'W4': WOBBLE colored block (0..4)
 *  'D0'..'D4': PHASE block (color 0..4)
 *  'X1'..'X3': SLAG / CRYO_SLAG / GARBAGE
 *  'G0'/'G1': GRAVEL (solid / falling)
 *  'H0'/'H1': HEAVY_ORE (solid / falling)
 *  'O0': OXYGEN
 *  'C0': CRYSTAL
 *  'B0': BEDROCK / RIVET / MONOLITH
 *  'U0': SUPPORT_BEAM
 *  'M0'/'A0'/'P0': MAGMA_NODE / ACID_VAT / GAS_POCKET / SHOCK_MINE
 *  '~0': WATER fluid tile (if empty cell contains water)
 */
export function encodeCompactCell(cell: Cell, hasWater: boolean): string {
  if (!cell || cell.state === 'EMPTY') {
    return hasWater ? '~0' : '..';
  }
  const colIdx = Math.max(0, Math.min(4, cell.color >= 0 ? cell.color : 0));
  switch (cell.kind) {
    case 'SOLID':
    case 'GEODE':
    case 'RESONANCE_VEIN':
    case 'PRISM_CORE':
    case 'MAGNET_COIL':
    case 'PYRITE_CHARGE':
    case 'BOUNCE_PAD':
    case 'POROUS_SPONGE':
      if (cell.state === 'IGNITING' || cell.state === 'DETONATING') return `I${colIdx}`;
      if (cell.state === 'FALLING') return `F${colIdx}`;
      if (cell.state === 'WOBBLE') return `W${colIdx}`;
      return `S${colIdx}`;
    case 'PHASE':
      if (cell.state === 'IGNITING') return `I${colIdx}`;
      if (cell.state === 'FALLING') return `F${colIdx}`;
      return `D${colIdx}`;
    case 'SLAG':
    case 'CRYO_SLAG':
      return cell.state === 'FALLING' ? 'X2' : cell.isGarbage ? 'X3' : 'X1';
    case 'GRAVEL':
      return cell.state === 'FALLING' ? 'G1' : 'G0';
    case 'HEAVY_ORE':
      return cell.state === 'FALLING' ? 'H1' : 'H0';
    case 'OXYGEN':
      return 'O0';
    case 'CRYSTAL':
    case 'CRYO_VENT':
      return 'C0';
    case 'BEDROCK':
    case 'RIVET':
    case 'MONOLITH':
    case 'BREACH_SEAL':
    case 'BIFURCATION_SEAL':
    case 'ELEVATOR_GATE':
      return 'B0';
    case 'SUPPORT_BEAM':
      return 'U0';
    case 'MAGMA_NODE':
      return 'M0';
    case 'ACID_VAT':
      return 'A0';
    case 'GAS_POCKET':
    case 'SHOCK_MINE':
      return 'P0';
    default:
      return cell.state === 'FALLING' ? `F${colIdx}` : `S${colIdx}`;
  }
}

export interface DecodedCompactCell {
  empty: boolean;
  water: boolean;
  color: number;
  state: 'EMPTY' | 'SOLID' | 'IGNITING' | 'FALLING' | 'WOBBLE';
  kind:
    | 'EMPTY'
    | 'SOLID'
    | 'SLAG'
    | 'GARBAGE'
    | 'GRAVEL'
    | 'HEAVY_ORE'
    | 'OXYGEN'
    | 'CRYSTAL'
    | 'BEDROCK'
    | 'SUPPORT_BEAM'
    | 'PHASE'
    | 'HAZARD';
}

export function decodeCompactCell(code: string): DecodedCompactCell {
  if (!code || code === '..') {
    return { empty: true, water: false, color: -1, state: 'EMPTY', kind: 'EMPTY' };
  }
  if (code === '~0') {
    return { empty: true, water: true, color: -1, state: 'EMPTY', kind: 'EMPTY' };
  }
  const typeCh = code[0];
  const metaNum = Number(code[1] || '0');
  const col = Number.isFinite(metaNum) ? Math.max(0, Math.min(4, metaNum)) : 0;

  switch (typeCh) {
    case 'S':
      return { empty: false, water: false, color: col, state: 'SOLID', kind: 'SOLID' };
    case 'I':
      return { empty: false, water: false, color: col, state: 'IGNITING', kind: 'SOLID' };
    case 'F':
      return { empty: false, water: false, color: col, state: 'FALLING', kind: 'SOLID' };
    case 'W':
      return { empty: false, water: false, color: col, state: 'WOBBLE', kind: 'SOLID' };
    case 'D':
      return { empty: false, water: false, color: col, state: 'SOLID', kind: 'PHASE' };
    case 'X':
      return {
        empty: false,
        water: false,
        color: -1,
        state: metaNum === 2 ? 'FALLING' : 'SOLID',
        kind: metaNum === 3 ? 'GARBAGE' : 'SLAG',
      };
    case 'G':
      return {
        empty: false,
        water: false,
        color: -1,
        state: metaNum === 1 ? 'FALLING' : 'SOLID',
        kind: 'GRAVEL',
      };
    case 'H':
      return {
        empty: false,
        water: false,
        color: -1,
        state: metaNum === 1 ? 'FALLING' : 'SOLID',
        kind: 'HEAVY_ORE',
      };
    case 'O':
      return { empty: false, water: false, color: -1, state: 'SOLID', kind: 'OXYGEN' };
    case 'C':
      return { empty: false, water: false, color: -1, state: 'SOLID', kind: 'CRYSTAL' };
    case 'B':
      return { empty: false, water: false, color: -1, state: 'SOLID', kind: 'BEDROCK' };
    case 'U':
      return { empty: false, water: false, color: -1, state: 'SOLID', kind: 'SUPPORT_BEAM' };
    case 'M':
    case 'A':
    case 'P':
      return { empty: false, water: false, color: -1, state: 'SOLID', kind: 'HAZARD' };
    default:
      return { empty: false, water: false, color: 0, state: 'SOLID', kind: 'SOLID' };
  }
}

export function encodeCompactViewport(
  sim: EstratoSimulation,
  centerRow: number,
  halfRows: number,
  extras?: { p1Label?: string; attackFlash?: number }
): CompactViewportSnapshot {
  const topRow = Math.max(sim.minPrunedRow, Math.floor(centerRow) - halfRows);
  const botRow = Math.min(sim.maxGeneratedRow - 1, topRow + halfRows * 2);
  const rows: string[] = [];

  for (let r = topRow; r <= botRow; r++) {
    let line = '';
    for (let c = 0; c < GRID_COLS; c++) {
      const cell = sim.getCell(r, c);
      let hasWater = false;
      if (cell.state === 'EMPTY' && sim.fluids) {
        const st = sim.fluids.sampleAtWorld(c + 0.5, r + 0.5);
        hasWater = st.kind === F_WATER && st.density > 0.25;
      }
      line += encodeCompactCell(cell, hasWater);
    }
    rows.push(line);
  }

  const p1: CompactActorSnap = {
    px: Number(sim.px.toFixed(2)),
    py: Number(sim.py.toFixed(2)),
    facing: sim.facing,
    aimDir: sim.aimDir,
    chassis: sim.config.chassis,
    label: extras?.p1Label || 'P1',
    pose: sim.actionPose || (sim.playerState === 'falling' ? 'FALL' : 'IDLE'),
    o2: Math.round(sim.oxygen),
    downed: Math.max(0, Math.ceil(sim.p1DownedTimer / 60)),
    hurt: sim.hurtFlashTimer > 0,
    beam: sim.activeTetherBeam
      ? {
          fx: Number(sim.activeTetherBeam.fromX.toFixed(2)),
          fy: Number(sim.activeTetherBeam.fromY.toFixed(2)),
          tx: Number(sim.activeTetherBeam.toX.toFixed(2)),
          ty: Number(sim.activeTetherBeam.toY.toFixed(2)),
          col: sim.activeTetherBeam.color,
        }
      : null,
  };

  let p2: CompactActorSnap | null = null;
  if (sim.coopPartner) {
    const pt = sim.coopPartner;
    p2 = {
      px: Number(pt.px.toFixed(2)),
      py: Number(pt.py.toFixed(2)),
      facing: pt.facing,
      aimDir: pt.aimDir,
      chassis: pt.chassis,
      label: pt.label,
      pose: pt.actionPose || (pt.state === 'falling' ? 'FALL' : pt.isClimbing ? 'CLIMB' : 'IDLE'),
      o2: Math.round(pt.oxygen),
      downed: pt.state === 'downed' ? Math.max(1, Math.ceil(pt.downedTimer / 60)) : 0,
      hurt: pt.hurtFlashTimer > 0,
      beam: pt.activeBeam
        ? {
            fx: Number(pt.activeBeam.fromX.toFixed(2)),
            fy: Number(pt.activeBeam.fromY.toFixed(2)),
            tx: Number(pt.activeBeam.toX.toFixed(2)),
            ty: Number(pt.activeBeam.toY.toFixed(2)),
            col: pt.activeBeam.color,
          }
        : null,
    };
  }

  return {
    topRow,
    rows,
    p1,
    p2,
    depth: sim.depthMeters,
    score: sim.score,
    o2: Math.round(sim.oxygen),
    od: Math.round(sim.overdrive),
    chain: sim.comboCount || 1,
    synergies: sim.coopSynergyCount,
    downedP1: sim.p1DownedTimer > 0 ? Math.max(1, Math.ceil(sim.p1DownedTimer / 60)) : 0,
    finished: sim.finished,
    attackFlash: extras?.attackFlash || 0,
    t: Date.now(),
  };
}

export interface BotDecisionResult {
  input: InputState;
  cellAction?: PartnerCellAction;
}

const BOT_PARAMS: Record<BotDifficulty, { drillPeriod: number; swapPeriod: number; parryChance: number; puzzleChance: number }> = {
  NOVATO: { drillPeriod: 20, swapPeriod: 34, parryChance: 0.35, puzzleChance: 0.45 },
  GEOLOGO: { drillPeriod: 13, swapPeriod: 22, parryChance: 0.72, puzzleChance: 0.78 },
  ARQUITECTO: { drillPeriod: 9, swapPeriod: 14, parryChance: 0.94, puzzleChance: 0.96 },
};

/**
 * 60 FPS deterministic algorithmic tactical AI for both Versus Rival & Co-op Partner.
 * Zero external API calls, instant local reactions.
 */
export function computeBotDecision(
  sim: EstratoSimulation,
  role: 'VERSUS' | 'COOP',
  difficulty: BotDifficulty,
  tick: number,
  isPartnerEntity = false
): BotDecisionResult {
  const params = BOT_PARAMS[difficulty];
  const empty: InputState = {
    left: false,
    right: false,
    up: false,
    down: false,
    drillPressed: false,
    swapLeftPressed: false,
    swapRightPressed: false,
    slamHeld: false,
    detonatePressed: false,
    rerollPressed: false,
    dashPressed: false,
    overdrivePressed: false,
    tetherPressed: false,
  };

  const actorRow = isPartnerEntity && sim.coopPartner ? sim.coopPartner.gridRow : Math.max(0, sim.gridRow);
  const actorCol = isPartnerEntity && sim.coopPartner
    ? sim.coopPartner.gridCol
    : Math.max(0, Math.min(GRID_COLS - 1, sim.gridCol));
  const actorO2 = isPartnerEntity && sim.coopPartner ? sim.coopPartner.oxygen : sim.oxygen;
  const actorDashCd = isPartnerEntity && sim.coopPartner ? sim.coopPartner.dashCooldown : sim.dashCooldown;

  // 1. In Co-op: highest priority is rescuing P1 if downed!
  if (role === 'COOP' && isPartnerEntity && sim.p1DownedTimer > 0) {
    const p1Col = Math.max(0, Math.min(GRID_COLS - 1, sim.gridCol));
    const p1Row = Math.max(0, sim.gridRow);
    const dx = p1Col - actorCol;
    const dy = p1Row - actorRow;
    if (Math.hypot(dx, dy) > 1.8) {
      if (dx < 0) empty.left = true;
      else if (dx > 0) empty.right = true;
      if (dy > 1 && tick % 10 === 0) {
        empty.down = true;
        empty.drillPressed = true;
      } else if (dy < -1 && tick % 14 === 0 && (sim.coopPartner?.tetherCooldown ?? 1) === 0) {
        return {
          input: empty,
          cellAction: { type: 'TETHER_AT', r: Math.max(0, p1Row + 1), c: p1Col, mode: 'ZIP_ONTOP' },
        };
      }
      if (Math.abs(dx) >= 2 && actorDashCd === 0) {
        empty.dashPressed = true;
      }
    }
    return { input: empty };
  }

  // 2. Check overhead falling blocks above actor
  if (!isPartnerEntity && sim.coyoteCrushTimer > 0) {
    if (sim.overheadStackedCount >= 2 || Math.random() > params.parryChance) {
      const evadeDir = actorCol <= 1 ? 1 : actorCol >= GRID_COLS - 2 ? -1 : tick % 2 === 0 ? -1 : 1;
      if (evadeDir < 0) empty.left = true;
      else empty.right = true;
      if (actorDashCd === 0) empty.dashPressed = true;
      return { input: empty };
    }
    empty.up = true;
    return { input: empty };
  }

  // Detect falling stack / single rock directly above actor column
  let fallingCount = 0;
  let nearestFallRow = -1;
  for (let rr = actorRow - 1; rr >= Math.max(sim.minPrunedRow, actorRow - 4); rr--) {
    const cell = sim.getCell(rr, actorCol);
    if (cell.state === 'FALLING' || cell.state === 'WOBBLE') {
      fallingCount++;
      if (nearestFallRow < 0) nearestFallRow = rr;
    } else if (cell.state !== 'EMPTY') {
      break;
    }
  }
  if (fallingCount > 0) {
    const dist = actorRow - nearestFallRow;
    if (isPartnerEntity && fallingCount === 1 && dist <= 1 && Math.random() < params.parryChance) {
      return { input: empty, cellAction: { type: 'PARRY' } };
    }
    // Sidestep or dash away from collapse lane
    const leftFree = actorCol > 1 && sim.getCell(actorRow, actorCol - 1).state === 'EMPTY';
    const rightFree = actorCol < GRID_COLS - 2 && sim.getCell(actorRow, actorCol + 1).state === 'EMPTY';
    if (leftFree || rightFree) {
      const dir = leftFree && (!rightFree || tick % 2 === 0) ? -1 : 1;
      if (dir < 0) empty.left = true;
      else empty.right = true;
      if (actorDashCd === 0 && fallingCount >= 2) {
        empty.dashPressed = true;
      }
      return { input: empty };
    }
  }

  // 3. Versus Overdrive trigger
  if (!isPartnerEntity && sim.overdrive >= 100 && sim.overdriveTimer === 0) {
    empty.overdrivePressed = true;
  }

  // 4. Seek O2 capsule when oxygen < 58%
  let goalCol: number | null = null;
  if (actorO2 < 58) {
    for (let rr = Math.max(0, actorRow - 2); rr <= actorRow + 7; rr++) {
      for (let cc = 1; cc < GRID_COLS - 1; cc++) {
        if (sim.getCell(rr, cc).kind === 'OXYGEN') {
          goalCol = cc;
          break;
        }
      }
      if (goalCol !== null) break;
    }
  }

  // 5. In Co-op, stay roughly near P1's depth & flank lane (+2 or -2 cols from P1)
  if (goalCol === null && role === 'COOP' && isPartnerEntity) {
    const p1Row = Math.max(0, sim.gridRow);
    const p1Col = Math.max(1, Math.min(GRID_COLS - 2, sim.gridCol));
    if (actorRow < p1Row - 3) {
      empty.down = true;
      if (tick % params.drillPeriod === 0) empty.drillPressed = true;
      return { input: empty };
    }
    if (actorRow > p1Row + 4 && (sim.coopPartner?.tetherCooldown ?? 1) === 0) {
      return {
        input: empty,
        cellAction: { type: 'TETHER_AT', r: p1Row + 1, c: p1Col, mode: 'ZIP_ONTOP' },
      };
    }
    const desiredCol = p1Col >= GRID_COLS / 2 ? p1Col - 2 : p1Col + 2;
    if (Math.abs(actorCol - desiredCol) >= 2) {
      goalCol = Math.max(1, Math.min(GRID_COLS - 2, desiredCol));
    }
  }

  // 6. Smart puzzle scan: swap nearMatch clusters when available
  if (tick % params.swapPeriod === 0 && ((tick * 17) % 100) / 100 < params.puzzleChance) {
    const below = sim.getCell(actorRow + 1, actorCol);
    const bLeft = actorCol > 1 ? sim.getCell(actorRow + 1, actorCol - 1) : null;
    const bRight = actorCol < GRID_COLS - 2 ? sim.getCell(actorRow + 1, actorCol + 1) : null;
    if (bLeft && bLeft.nearMatch && below.color >= 0) {
      if (isPartnerEntity) {
        return { input: empty, cellAction: { type: 'SWAP_AT', r: actorRow + 1, c: actorCol, dx: -1, dy: 0 } };
      }
      empty.swapLeftPressed = true;
      return { input: empty };
    }
    if (bRight && bRight.nearMatch && below.color >= 0) {
      if (isPartnerEntity) {
        return { input: empty, cellAction: { type: 'SWAP_AT', r: actorRow + 1, c: actorCol, dx: 1, dy: 0 } };
      }
      empty.swapRightPressed = true;
      return { input: empty };
    }
  }

  // 7. Movement toward goalCol or rhythmic prospecting
  if (goalCol !== null) {
    if (goalCol < actorCol) empty.left = true;
    else if (goalCol > actorCol) empty.right = true;
    else empty.down = true;
  } else {
    const phase = Math.floor(tick / 28) % 4;
    if (phase === 1 && actorCol < GRID_COLS - 2) empty.right = true;
    else if (phase === 3 && actorCol > 1) empty.left = true;
  }

  if (tick % params.drillPeriod === 0) {
    empty.down = true;
    empty.drillPressed = true;
  }

  return { input: empty };
}

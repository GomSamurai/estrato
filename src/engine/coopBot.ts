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

interface BotTacticalProfile {
  drillPeriod: number;
  swapPeriod: number;
  parryChance: number;
  puzzleChance: number;
  lookahead: number;
  avoidHazardBias: number;
}

const BOT_PARAMS: Record<BotDifficulty, BotTacticalProfile> = {
  NOVATO: { drillPeriod: 34, swapPeriod: 52, parryChance: 0.30, puzzleChance: 0.40, lookahead: 3, avoidHazardBias: 0.65 },
  GEOLOGO: { drillPeriod: 24, swapPeriod: 32, parryChance: 0.68, puzzleChance: 0.78, lookahead: 5, avoidHazardBias: 0.90 },
  ARQUITECTO: { drillPeriod: 18, swapPeriod: 22, parryChance: 0.90, puzzleChance: 0.94, lookahead: 6, avoidHazardBias: 1.0 },
};

function isIndestructibleKind(kind?: string): boolean {
  if (!kind) return false;
  return (
    kind === 'BEDROCK' ||
    kind === 'RIVET' ||
    kind === 'MONOLITH' ||
    kind === 'PHASE_KEY' ||
    kind === 'ELEVATOR_GATE' ||
    kind === 'BREACH_SEAL' ||
    kind === 'BIFURCATION_SEAL'
  );
}

function isHardRockKind(kind?: string): boolean {
  return kind === 'SLAG' || kind === 'CRYO_SLAG' || kind === 'HEAVY_ORE';
}

function isHazardKind(kind?: string): boolean {
  return kind === 'MAGMA_NODE' || kind === 'GAS_POCKET' || kind === 'ACID_VAT' || kind === 'SHOCK_MINE';
}

function hasOverheadDanger(sim: EstratoSimulation, row: number, col: number): { count: number; nearestRow: number } {
  let count = 0;
  let nearestRow = -1;
  for (let rr = row - 1; rr >= Math.max(sim.minPrunedRow, row - 4); rr--) {
    const cell = sim.getCell(rr, col);
    if (cell.state === 'FALLING' || cell.state === 'WOBBLE') {
      count++;
      if (nearestRow < 0) nearestRow = rr;
    } else if (cell.state !== 'EMPTY') {
      break;
    }
  }
  return { count, nearestRow };
}

function scoreColumnForBot(
  sim: EstratoSimulation,
  actorRow: number,
  actorCol: number,
  targetCol: number,
  actorO2: number,
  params: BotTacticalProfile,
  role: 'VERSUS' | 'COOP',
  p1Row: number,
  p1Col: number
): number {
  let score = -Math.abs(targetCol - actorCol) * 8;

  // Penalize columns with falling/wobble overhead debris
  const danger = hasOverheadDanger(sim, actorRow, targetCol);
  if (danger.count > 0) {
    score -= 85 * danger.count * params.avoidHazardBias;
  }

  // Evaluate vertical shaft potential in targetCol
  const maxDepth = Math.min(actorRow + params.lookahead, actorRow + 6);
  for (let rr = actorRow + 1; rr <= maxDepth; rr++) {
    const depthWeight = 1 / (rr - actorRow);
    const cell = sim.getCell(rr, targetCol);
    if (sim.fluids) {
      const f = sim.fluids.sampleAtWorld(targetCol + 0.5, rr + 0.5);
      if (f.kind === F_WATER && f.density > 0.25) {
        score -= 70 * depthWeight * params.avoidHazardBias;
      }
    }

    if (cell.kind === 'OXYGEN' && cell.state !== 'EMPTY') {
      const o2Urgency = actorO2 < 58 ? 155 : 65;
      score += o2Urgency * depthWeight;
      continue;
    }

    if (cell.state === 'EMPTY') {
      score += 14 * depthWeight;
      continue;
    }

    if (isIndestructibleKind(cell.kind)) {
      score -= 180 * depthWeight;
      break;
    }

    if (isHazardKind(cell.kind)) {
      score -= 130 * depthWeight * params.avoidHazardBias;
      break;
    }

    if (isHardRockKind(cell.kind)) {
      // Avoid wasting O2 on SLAG / HEAVY_ORE unless trapped
      score -= 62 * depthWeight * params.avoidHazardBias;
      break;
    }

    // Soft mineral / collectible geode / crystal
    score += (cell.nearMatch ? 26 : 18) * depthWeight;
    break;
  }

  // Also notice O2 capsules at eye level
  const eyeCell = sim.getCell(actorRow, targetCol);
  if (eyeCell.kind === 'OXYGEN' && eyeCell.state !== 'EMPTY') {
    score += actorO2 < 65 ? 160 : 75;
  }

  // In Co-op, gently favor staying within flanking distance of P1 (2 cols away) rather than overlapping or wandering off
  if (role === 'COOP') {
    const desiredCol = p1Col >= GRID_COLS / 2 ? p1Col - 2 : p1Col + 2;
    score -= Math.abs(targetCol - desiredCol) * 3.5;
    if (actorRow < p1Row - 3 && sim.getCell(actorRow + 1, targetCol).state === 'EMPTY') {
      score += 22;
    }
  }

  return score;
}

/**
 * 60 FPS deterministic algorithmic tactical AI for both Versus Rival & Co-op Partner.
 * Evaluates terrain, oxygen economy, hazards, vertical leash and genuine single-block parry timing.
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

  const pt = isPartnerEntity ? sim.coopPartner : null;
  const actorRow = pt ? pt.gridRow : Math.max(0, sim.gridRow);
  const actorCol = pt ? pt.gridCol : Math.max(0, Math.min(GRID_COLS - 1, sim.gridCol));
  const actorO2 = pt ? pt.oxygen : sim.oxygen;
  const actorDashCd = pt ? pt.dashCooldown : sim.dashCooldown;
  const p1Row = Math.max(0, sim.gridRow);
  const p1Col = Math.max(1, Math.min(GRID_COLS - 2, sim.gridCol));

  // Deterministic pseudo-random roll [0, 1) per tick & column so tests & play remain fair without twitch cheating
  const pseudoRoll = ((tick * 37 + actorCol * 13 + actorRow * 7) % 100) / 100;

  // 1. Genuine single-block Coyote Crush parry (only during active contact window!)
  const inCoyoteWindow = pt ? pt.coyoteTimer > 0 : sim.coyoteCrushTimer > 0;
  if (inCoyoteWindow) {
    const stackedCount = pt && pt.coyoteCellPos
      ? sim.countStackedFallingMassAbove(pt.coyoteCellPos.r, pt.coyoteCellPos.c)
      : sim.overheadStackedCount;

    if (stackedCount <= 1 && pseudoRoll < params.parryChance) {
      if (pt) {
        return { input: empty, cellAction: { type: 'PARRY' } };
      }
      empty.up = true;
      return { input: empty };
    }

    // Missed parry or lethal 2+ stack -> try emergency lateral dash/sidestep
    const leftSafe = actorCol > 1 && sim.getCell(actorRow, actorCol - 1).state === 'EMPTY';
    const rightSafe = actorCol < GRID_COLS - 2 && sim.getCell(actorRow, actorCol + 1).state === 'EMPTY';
    if (leftSafe || rightSafe) {
      const evadeDir = leftSafe && (!rightSafe || tick % 2 === 0) ? -1 : 1;
      if (evadeDir < 0) empty.left = true;
      else empty.right = true;
      if (actorDashCd === 0) empty.dashPressed = true;
    }
    return { input: empty };
  }

  // 2. Evade falling debris before impact when safe side lane exists (NEVER blind remote parry!)
  const overhead = hasOverheadDanger(sim, actorRow, actorCol);
  if (overhead.count > 0) {
    const leftFree =
      actorCol > 1 &&
      sim.getCell(actorRow, actorCol - 1).state === 'EMPTY' &&
      hasOverheadDanger(sim, actorRow, actorCol - 1).count === 0;
    const rightFree =
      actorCol < GRID_COLS - 2 &&
      sim.getCell(actorRow, actorCol + 1).state === 'EMPTY' &&
      hasOverheadDanger(sim, actorRow, actorCol + 1).count === 0;
    if (leftFree || rightFree) {
      const dir = leftFree && (!rightFree || tick % 2 === 0) ? -1 : 1;
      if (dir < 0) empty.left = true;
      else empty.right = true;
      if (actorDashCd === 0 && overhead.count >= 2) {
        empty.dashPressed = true;
      }
      return { input: empty };
    }
  }

  // 3. In Co-op: priority rescue when P1 is downed — move to P1 cleanly without teleporting
  if (role === 'COOP' && pt && sim.p1DownedTimer > 0) {
    const dx = p1Col - actorCol;
    const dy = p1Row - actorRow;
    const dist = Math.hypot(dx, dy);
    if (dist <= 2.2) {
      // Hold proximity right next to P1 to complete the 1.5s revival bar
      return { input: empty };
    }
    if (dx < 0) empty.left = true;
    else if (dx > 0) empty.right = true;

    const sideCol = Math.max(0, Math.min(GRID_COLS - 1, actorCol + Math.sign(dx)));
    const sideCell = sim.getCell(actorRow, sideCol);
    const belowCell = sim.getCell(actorRow + 1, actorCol);
    if (dx !== 0 && sideCell.state !== 'EMPTY' && !isIndestructibleKind(sideCell.kind) && !isHazardKind(sideCell.kind)) {
      if (tick % params.drillPeriod === 0 && pt.drillCooldown === 0) {
        empty.drillPressed = true;
      }
    } else if (dy > 0 && belowCell.state !== 'EMPTY' && !isIndestructibleKind(belowCell.kind) && !isHazardKind(belowCell.kind)) {
      empty.down = true;
      if (tick % params.drillPeriod === 0 && pt.drillCooldown === 0) {
        empty.drillPressed = true;
      }
    }
    return { input: empty };
  }

  // 4. Versus Overdrive trigger
  if (!isPartnerEntity && sim.overdrive >= 100 && sim.overdriveTimer === 0) {
    empty.overdrivePressed = true;
  }

  // 5. Smart tactical column scoring within reachable radius [-3..+3]
  const minC = Math.max(1, actorCol - 3);
  const maxC = Math.min(GRID_COLS - 2, actorCol + 3);
  let bestCol = actorCol;
  let bestScore = -Infinity;
  for (let cc = minC; cc <= maxC; cc++) {
    const s = scoreColumnForBot(sim, actorRow, actorCol, cc, actorO2, params, role, p1Row, p1Col);
    if (s > bestScore) {
      bestScore = s;
      bestCol = cc;
    }
  }

  // 6. Co-op Vertical Discipline: NEVER dig downward past P1 + 2 rows (zero teleport, wait alongside P1!)
  const waitingForP1 = role === 'COOP' && isPartnerEntity && actorRow >= p1Row + 2;

  // 7. Smart puzzle scan: swap nearMatch clusters when standing on stable ground
  if (tick % params.swapPeriod === 0 && ((tick * 17) % 100) / 100 < params.puzzleChance) {
    const below = sim.getCell(actorRow + 1, actorCol);
    const bLeft = actorCol > 1 ? sim.getCell(actorRow + 1, actorCol - 1) : null;
    const bRight = actorCol < GRID_COLS - 2 ? sim.getCell(actorRow + 1, actorCol + 1) : null;
    if (bLeft && bLeft.nearMatch && below.color >= 0 && !isHazardKind(below.kind) && !isHazardKind(bLeft.kind)) {
      if (isPartnerEntity) {
        return { input: empty, cellAction: { type: 'SWAP_AT', r: actorRow + 1, c: actorCol, dx: -1, dy: 0 } };
      }
      empty.swapLeftPressed = true;
      return { input: empty };
    }
    if (bRight && bRight.nearMatch && below.color >= 0 && !isHazardKind(below.kind) && !isHazardKind(bRight.kind)) {
      if (isPartnerEntity) {
        return { input: empty, cellAction: { type: 'SWAP_AT', r: actorRow + 1, c: actorCol, dx: 1, dy: 0 } };
      }
      empty.swapRightPressed = true;
      return { input: empty };
    }
  }

  // 8. Move or drill thoughtfully (never blindly drilling hard rock/hazards unless trapped!)
  const canDrillNow = tick % params.drillPeriod === 0 && (!pt || pt.drillCooldown === 0);
  if (bestCol !== actorCol) {
    const stepDir = bestCol < actorCol ? -1 : 1;
    const nextCol = actorCol + stepDir;
    const sideCell = sim.getCell(actorRow, nextCol);
    const stepUpEmpty =
      actorRow > 0 &&
      sim.getCell(actorRow - 1, actorCol).state === 'EMPTY' &&
      sim.getCell(actorRow - 1, nextCol).state === 'EMPTY';

    if (stepDir < 0) empty.left = true;
    else empty.right = true;

    if (
      sideCell.state !== 'EMPTY' &&
      !stepUpEmpty &&
      !isIndestructibleKind(sideCell.kind) &&
      !isHazardKind(sideCell.kind) &&
      (!isHardRockKind(sideCell.kind) || pseudoRoll > params.avoidHazardBias)
    ) {
      if (canDrillNow) empty.drillPressed = true;
    }
    return { input: empty };
  }

  // Best column is current column: dig down only if safe & allowed by Co-op leash
  if (!waitingForP1) {
    const below = sim.getCell(actorRow + 1, actorCol);
    if (below.state !== 'EMPTY' && !isIndestructibleKind(below.kind)) {
      const dangerousBelow = isHazardKind(below.kind) || isHardRockKind(below.kind);
      // Allow drill if soft rock, O2 capsule, or completely boxed-in (bestCol had no better lane)
      if (!dangerousBelow || pseudoRoll > params.avoidHazardBias || bestScore < -40) {
        empty.down = true;
        if (canDrillNow) {
          empty.drillPressed = true;
        }
      }
    }
  }

  return { input: empty };
}

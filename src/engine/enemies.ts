// Intelligent Ecosystem & Tactical Enemy Manager for ESTRATO (IQ Tiers I - IV)

import { ENEMY_SPECIES_ORDER, ENEMY_SPECS } from '../data/enemies';
import { SeededRNG } from './rng';
import { F_ACID, F_CRYO, F_LAVA, F_MIASMA, FluidWorld } from './fluids';
import { AimDir, Cell, DT, EnemySpeciesId, GRID_COLS, RoomArchetype } from '../types/game';

export type EnemyAIState =
  | 'IDLE'
  | 'PATROL'
  | 'CHASE'
  | 'TELEGRAPH'
  | 'ATTACK'
  | 'STUNNED'
  | 'DISGUISED'
  | 'CLING';

export interface EnemyEntity {
  id: number;
  species: EnemySpeciesId;
  iqTier: 1 | 2 | 3 | 4;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hp: number;
  maxHp: number;
  facing: -1 | 1;
  state: EnemyAIState;
  stateTimer: number;
  attackCooldown: number;
  hitFlash: number;
  animTick: number;
  disguiseColor: number;
  shieldFront: boolean;
  targetX: number;
  targetY: number;
  telegraphLine?: { x1: number; y1: number; x2: number; y2: number };
  frozenTimer: number;
  burnTimer: number;
  alertedByArchonTimer: number;
}

export interface EnemyProjectile {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  fromSpecies: EnemySpeciesId;
  life: number;
  parried: boolean;
  damageO2: number;
}

export interface EnemyStepContext {
  px: number;
  py: number;
  pvx: number;
  pvy: number;
  pFacing: -1 | 1;
  pAimDir: AimDir;
  playerInvuln: boolean;
  overdriveActive: boolean;
  depthMeters: number;
  minPrunedRow: number;
  maxGeneratedRow: number;
  cameraRow: number;
  getCell: (r: number, c: number) => Cell;
  fluids: FluidWorld;
  onDrillBlock: (r: number, c: number) => void;
  onWobbleBlock: (r: number, c: number) => void;
  onHitPlayer: (o2Damage: number, sourceName: string, knockDir: -1 | 1, fromProjectile?: boolean) => void;
  onEnemyKilled: (enemy: EnemyEntity, method: 'CRUSH' | 'CHAIN' | 'DRILL' | 'PARRY' | 'FLUID' | 'TETHER') => void;
  onEmitFluid: (gx: number, gy: number, kind: number, count: number) => void;
  onText: (x: number, y: number, title: string, sub?: string, color?: string) => void;
}

const MAX_ACTIVE_ENEMIES = 10;

export class EnemyManager {
  public entities: EnemyEntity[] = [];
  public projectiles: EnemyProjectile[] = [];
  private nextId = 1;
  public runStats: Partial<Record<EnemySpeciesId, { seen: number; killed: number; crushed: number }>> = {};
  public totalKills = 0;
  public totalCrushes = 0;

  public reset(): void {
    this.entities = [];
    this.projectiles = [];
    this.nextId = 1;
    this.runStats = {};
    this.totalKills = 0;
    this.totalCrushes = 0;
  }

  private recordStat(species: EnemySpeciesId, field: 'seen' | 'killed' | 'crushed'): void {
    const prev = this.runStats[species] || { seen: 0, killed: 0, crushed: 0 };
    prev[field]++;
    this.runStats[species] = prev;
  }

  public spawnEnemy(species: EnemySpeciesId, col: number, row: number, disguiseColor = 0): EnemyEntity | null {
    if (this.entities.length >= MAX_ACTIVE_ENEMIES) return null;
    const spec = ENEMY_SPECS[species];
    if (!spec) return null;
    const ent: EnemyEntity = {
      id: this.nextId++,
      species,
      iqTier: spec.iqTier,
      x: Math.max(0.5, Math.min(GRID_COLS - 0.5, col + 0.5)),
      y: row + 1, // feet coordinate
      vx: (this.nextId % 2 === 0 ? 1 : -1) * spec.speed * 0.45,
      vy: 0,
      hp: spec.maxHp,
      maxHp: spec.maxHp,
      facing: this.nextId % 2 === 0 ? 1 : -1,
      state:
        species === 'CRYSTAL_MIMIC'
          ? 'DISGUISED'
          : species === 'THERMAL_LEECH'
            ? 'CLING'
            : 'PATROL',
      stateTimer: 0,
      attackCooldown: 45,
      hitFlash: 0,
      animTick: (this.nextId * 7) % 120,
      disguiseColor,
      shieldFront: species === 'AUTONOMOUS_SAPPER',
      targetX: col + 0.5,
      targetY: row + 1,
      frozenTimer: 0,
      burnTimer: 0,
      alertedByArchonTimer: 0,
    };
    this.entities.push(ent);
    this.recordStat(species, 'seen');
    return ent;
  }

  public spawnEnemiesForRow(
    row: number,
    archetype: RoomArchetype,
    stratumId: number,
    rng: SeededRNG,
    getCell: (r: number, c: number) => Cell
  ): void {
    if (row < 36 || this.entities.length >= MAX_ACTIVE_ENEMIES) return;
    // Balanced pacing that sharpens noticeably from 150m+
    const depthBoost = row >= 150 ? 1.4 : 1;
    const baseChance =
      (archetype === 'ABYSSAL_GROTTO' || archetype === 'TECTONIC_FISSURE' || archetype === 'COMPACTION_CHAMBER'
        ? 0.24
        : archetype === 'OPEN_CAVERN' || archetype === 'MINING_HALL'
          ? 0.19
          : 0.08) * depthBoost;
    if (rng.next() > baseChance) return;

    // Avoid clustering within 4-5 rows of another enemy
    const minRowGap = row >= 150 ? 4 : 5;
    if (this.entities.some((e) => Math.abs(e.y - row) < minRowGap)) return;

    const candidates: number[] = [];
    for (let c = 1; c < GRID_COLS - 1; c++) {
      if (getCell(row, c).state === 'EMPTY') candidates.push(c);
    }
    if (candidates.length === 0) return;

    const eligible = ENEMY_SPECIES_ORDER.filter((id) => {
      const sp = ENEMY_SPECS[id];
      return row >= sp.minDepth && row <= sp.maxDepth;
    });
    if (eligible.length === 0) return;

    const pickedSpecies = eligible[rng.int(0, eligible.length - 1)];
    const col = candidates[rng.int(0, candidates.length - 1)];

    // Respect ceiling attachment for THERMAL_LEECH if possible
    if (pickedSpecies === 'THERMAL_LEECH') {
      const above = getCell(row - 1, col);
      if (above.state === 'EMPTY') {
        this.spawnEnemy(stratumId >= 2 && row > 220 ? 'CORRUPT_DRONE' : 'LITHOPHAGE', col, row, rng.int(0, 3));
        return;
      }
    }
    this.spawnEnemy(pickedSpecies, col, row, rng.int(0, 3));
  }

  public damageEnemy(
    ent: EnemyEntity,
    dmg: number,
    method: 'CRUSH' | 'CHAIN' | 'DRILL' | 'PARRY' | 'FLUID' | 'TETHER',
    knockX: number,
    ctx?: Pick<EnemyStepContext, 'onEnemyKilled'>
  ): boolean {
    if (ent.hp <= 0) return true;
    // WRAITH takes 2x from CHAIN detonations
    const mult = ent.species === 'CHRONOLITH_WRAITH' && method === 'CHAIN' ? 2 : 1;
    // AUTONOMOUS_SAPPER frontal shield blocks direct DRILL unless stunned or behind
    if (ent.shieldFront && method === 'DRILL' && ent.state !== 'STUNNED') {
      const hittingFront = (knockX < 0 && ent.facing > 0) || (knockX > 0 && ent.facing < 0);
      if (hittingFront) {
        ent.hitFlash = 4;
        ent.vx = Math.sign(knockX || ent.facing) * 2.5;
        return false;
      }
    }
    if (method === 'TETHER' && ent.shieldFront) {
      ent.shieldFront = false;
      ent.state = 'STUNNED';
      ent.stateTimer = 54;
    }

    ent.hp -= dmg * mult;
    ent.hitFlash = 7;
    if (ent.state === 'DISGUISED') {
      ent.state = 'CHASE';
    }
    ent.vx += knockX;
    if (ent.hp <= 0) {
      this.totalKills++;
      this.recordStat(ent.species, 'killed');
      if (method === 'CRUSH') {
        this.totalCrushes++;
        this.recordStat(ent.species, 'crushed');
      }
      ctx?.onEnemyKilled(ent, method);
      return true;
    }
    return false;
  }

  public applyChainBlast(
    centerRow: number,
    centerCol: number,
    radius: number,
    chainLevel: number,
    ctx: Pick<EnemyStepContext, 'onEnemyKilled'>
  ): number {
    let killed = 0;
    const dmg = 3 + Math.min(4, chainLevel);
    const survivors: EnemyEntity[] = [];
    for (const ent of this.entities) {
      const dx = ent.x - (centerCol + 0.5);
      const dy = ent.y - 0.5 - (centerRow + 0.5);
      const dist = Math.hypot(dx, dy);
      if (dist <= radius + 0.45) {
        const died = this.damageEnemy(ent, dmg, 'CHAIN', Math.sign(dx || 1) * 3.5, ctx);
        if (died) {
          killed++;
          continue;
        }
      }
      survivors.push(ent);
    }
    this.entities = survivors;
    return killed;
  }

  public tryParryAroundPlayer(
    px: number,
    py: number,
    radius: number,
    pFacing: -1 | 1,
    ctx: Pick<EnemyStepContext, 'onEnemyKilled' | 'onText'>
  ): number {
    let parriedCount = 0;
    for (const proj of this.projectiles) {
      if (proj.parried) continue;
      const d = Math.hypot(proj.x - (px + 0.5), proj.y - (py - 0.5));
      if (d <= radius) {
        proj.parried = true;
        proj.vx = -proj.vx * 1.9;
        proj.vy = -proj.vy * 1.9;
        proj.color = '#FACC15';
        proj.life = 90;
        parriedCount++;
      }
    }
    const kept: EnemyEntity[] = [];
    for (const ent of this.entities) {
      const d = Math.hypot(ent.x - (px + 0.5), ent.y - py);
      if (d <= radius) {
        parriedCount++;
        ent.state = 'STUNNED';
        ent.stateTimer = 75;
        ent.shieldFront = false;
        const died = this.damageEnemy(ent, 2, 'PARRY', pFacing * 4.5, ctx);
        if (died) continue;
      }
      kept.push(ent);
    }
    this.entities = kept;
    if (parriedCount > 0) {
      ctx.onText(px + 0.5, py - 1.2, 'DESVÍO TÁCTICO', undefined, '#FACC15');
    }
    return parriedCount;
  }

  public checkFallingBlockCrushes(ctx: Pick<EnemyStepContext, 'getCell' | 'onEnemyKilled' | 'onText'>): number {
    let crushedCount = 0;
    const survivors: EnemyEntity[] = [];
    for (const ent of this.entities) {
      const bodyR = Math.max(0, Math.floor(ent.y - 0.5));
      const c = Math.max(0, Math.min(GRID_COLS - 1, Math.floor(ent.x)));
      let crushedHere = false;
      for (const rr of [bodyR - 1, bodyR]) {
        if (rr < 0) continue;
        const cell = ctx.getCell(rr, c);
        if (cell.state === 'FALLING' && cell.kind !== 'CRYSTAL' && cell.kind !== 'OXYGEN') {
          const heavyDmg = ent.iqTier <= 2 ? ent.maxHp + 2 : Math.max(3, Math.ceil(ent.maxHp * 0.65));
          ent.shieldFront = false;
          ent.state = 'STUNNED';
          ent.stateTimer = 90;
          const died = this.damageEnemy(ent, heavyDmg, 'CRUSH', 0, ctx);
          crushedHere = true;
          if (died) {
            crushedCount++;
          } else {
            ctx.onText(ent.x, ent.y - 1, '¡ATURDIDO POR ROCA!', undefined, '#FACC15');
          }
          break;
        }
      }
      if (!crushedHere || ent.hp > 0) {
        survivors.push(ent);
      }
    }
    this.entities = survivors;
    return crushedCount;
  }

  public findTetherTarget(
    px: number,
    py: number,
    aimDir: AimDir,
    maxRange: number
  ): EnemyEntity | null {
    const ox = px + 0.5;
    const oy = py - 0.5;
    const dxAim = aimDir === 'LEFT' ? -1 : aimDir === 'RIGHT' ? 1 : 0;
    const dyAim = aimDir === 'UP' ? -1 : aimDir === 'DOWN' ? 1 : 0;

    let best: EnemyEntity | null = null;
    let bestScore = 999;
    for (const ent of this.entities) {
      const vx = ent.x - ox;
      const vy = ent.y - 0.5 - oy;
      const dist = Math.hypot(vx, vy);
      if (dist > maxRange || dist < 0.2) continue;
      const dot = (vx * dxAim + vy * dyAim) / dist;
      if (dot < 0.25 && dist > 1.8) continue;
      const score = dist - dot * 1.1;
      if (score < bestScore) {
        bestScore = score;
        best = ent;
      }
    }
    return best;
  }

  public step(ctx: EnemyStepContext): void {
    const pxCenter = ctx.px + 0.5;
    const pyBody = ctx.py - 0.5;

    const isSolidAt = (r: number, c: number): boolean => {
      if (c < 0 || c >= GRID_COLS || r < ctx.minPrunedRow || r > ctx.maxGeneratedRow) return true;
      const cell = ctx.getCell(r, c);
      return cell.state !== 'EMPTY' && cell.state !== 'DETONATING';
    };

    const archonPresent = this.entities.find(
      (e) => e.species === 'HIVE_ARCHON' && Math.hypot(e.x - pxCenter, e.y - ctx.py) < 12
    );

    const survivors: EnemyEntity[] = [];
    for (const ent of this.entities) {
      // Prune far enemies outside active strata window
      if (ent.y < ctx.cameraRow - 24 || ent.y > ctx.cameraRow + 34) continue;

      ent.animTick++;
      if (ent.hitFlash > 0) ent.hitFlash--;
      if (ent.attackCooldown > 0) ent.attackCooldown--;
      if (ent.frozenTimer > 0) ent.frozenTimer--;
      if (ent.burnTimer > 0) ent.burnTimer--;
      if (ent.alertedByArchonTimer > 0) ent.alertedByArchonTimer--;

      if (archonPresent && ent.id !== archonPresent.id && Math.hypot(ent.x - archonPresent.x, ent.y - archonPresent.y) < 10) {
        ent.alertedByArchonTimer = 90;
      }

      // Environmental fluid interactions
      const fluidSample = ctx.fluids.sampleAtWorld(ent.x - 0.5, ent.y);
      if (fluidSample.count >= 2) {
        if (fluidSample.kind === F_LAVA) {
          ent.burnTimer = 60;
          if (ent.animTick % 20 === 0) {
            if (this.damageEnemy(ent, 2, 'FLUID', 0, ctx)) continue;
          }
        } else if (fluidSample.kind === F_ACID) {
          if (ent.animTick % 28 === 0) {
            ent.shieldFront = false;
            if (this.damageEnemy(ent, 1, 'FLUID', 0, ctx)) continue;
          }
        } else if (fluidSample.kind === F_CRYO) {
          ent.frozenTimer = Math.max(ent.frozenTimer, 45);
        }
      }

      const speedMult = (ent.frozenTimer > 0 ? 0.45 : 1) * (ent.alertedByArchonTimer > 0 ? 1.25 : 1);
      const spec = ENEMY_SPECS[ent.species];
      const dxToPlayer = pxCenter - ent.x;
      const dyToPlayer = pyBody - (ent.y - 0.5);
      const distToPlayer = Math.hypot(dxToPlayer, dyToPlayer);

      if (ent.state === 'STUNNED') {
        ent.stateTimer--;
        ent.vx *= 0.85;
        ent.telegraphLine = undefined;
        if (ent.stateTimer <= 0) {
          ent.state = 'CHASE';
          if (ent.species === 'AUTONOMOUS_SAPPER') ent.shieldFront = true;
        }
      } else {
        this.runSpeciesAI(ent, spec.speed * speedMult, pxCenter, pyBody, dxToPlayer, dyToPlayer, distToPlayer, isSolidAt, ctx);
      }

      // Apply kinematics & collision with tiles
      const isGhostOrFlyer =
        ent.species === 'CORRUPT_DRONE' ||
        ent.species === 'CHRONOLITH_WRAITH' ||
        ent.species === 'HIVE_ARCHON';

      if (ent.species === 'CHRONOLITH_WRAITH') {
        // Phasing entity passes smoothly through rock
        ent.x = Math.max(0.6, Math.min(GRID_COLS - 0.6, ent.x + ent.vx * DT));
        ent.y = Math.max(ctx.minPrunedRow + 1, ent.y + ent.vy * DT);
      } else {
        // Horizontal move + tile check
        const nextX = ent.x + ent.vx * DT;
        const bodyR = Math.max(0, Math.floor(ent.y - 0.45));
        const nextCol = Math.floor(nextX);
        if (nextX >= 0.45 && nextX <= GRID_COLS - 0.45 && !isSolidAt(bodyR, nextCol)) {
          ent.x = nextX;
        } else {
          ent.vx = -ent.vx * 0.5;
        }

        if (isGhostOrFlyer) {
          const nextY = ent.y + ent.vy * DT;
          const checkR = Math.floor(nextY - 0.45);
          const colNow = Math.floor(ent.x);
          if (!isSolidAt(checkR, colNow)) {
            ent.y = nextY;
          } else {
            ent.vy = 0;
          }
        } else if (ent.state !== 'CLING') {
          // Gravity for ground walkers & diving leeches
          const colNow = Math.max(0, Math.min(GRID_COLS - 1, Math.floor(ent.x)));
          const belowRow = Math.floor(ent.y + 0.05);
          if (!isSolidAt(belowRow, colNow)) {
            ent.vy = Math.min(18, ent.vy + 34 * DT);
            ent.y += ent.vy * DT;
            const landedR = Math.floor(ent.y);
            if (isSolidAt(landedR, colNow)) {
              ent.y = landedR;
              ent.vy = 0;
              if (ent.species === 'THERMAL_LEECH' && ent.state === 'ATTACK') {
                ent.state = 'CHASE';
              }
            }
          } else {
            ent.y = belowRow;
            ent.vy = 0;
          }
        }
      }

      // Player contact damage / shield / Overdrive counter-crush!
      const contactDist = Math.hypot(pxCenter - ent.x, pyBody - (ent.y - 0.5));
      if (contactDist < 0.72) {
        if (ctx.overdriveActive) {
          if (this.damageEnemy(ent, 6, 'DRILL', Math.sign(ent.x - pxCenter || 1) * 5, ctx)) {
            continue;
          }
        } else if (!ctx.playerInvuln && ent.state !== 'STUNNED' && ent.state !== 'DISGUISED') {
          const knockDir: -1 | 1 = dxToPlayer >= 0 ? 1 : -1;
          ctx.onHitPlayer(spec.contactDamageO2, spec.name, knockDir, false);
          ent.vx = -knockDir * 3.2;
          ent.attackCooldown = 48;
        }
      }

      survivors.push(ent);
    }
    this.entities = survivors;

    // Update projectiles (Drone laser bolts & Archon gravity orbs)
    const activeProj: EnemyProjectile[] = [];
    for (const p of this.projectiles) {
      p.life--;
      if (p.life <= 0) continue;
      p.x += p.vx * DT;
      p.y += p.vy * DT;
      const pr = Math.floor(p.y);
      const pc = Math.floor(p.x);
      if (pc < 0 || pc >= GRID_COLS || pr < ctx.minPrunedRow || pr > ctx.maxGeneratedRow) continue;

      if (p.parried) {
        // Check reflected hit on enemies!
        let hitEnemy = false;
        for (const ent of this.entities) {
          if (Math.hypot(p.x - ent.x, p.y - (ent.y - 0.5)) < 0.75) {
            ent.shieldFront = false;
            this.damageEnemy(ent, 4, 'PARRY', Math.sign(p.vx) * 4, ctx);
            hitEnemy = true;
            break;
          }
        }
        this.entities = this.entities.filter((e) => e.hp > 0);
        if (hitEnemy) continue;
      } else {
        if (isSolidAt(pr, pc)) {
          // Drone/Archon impact cracks soft tiles visually without erasing bedrock
          continue;
        }
        if (Math.hypot(p.x - pxCenter, p.y - pyBody) < 0.55) {
          if (!ctx.playerInvuln) {
            ctx.onHitPlayer(p.damageO2, ENEMY_SPECS[p.fromSpecies]?.name || 'Proyectil', p.vx >= 0 ? 1 : -1, true);
          }
          continue;
        }
      }
      activeProj.push(p);
    }
    this.projectiles = activeProj;
  }

  private runSpeciesAI(
    ent: EnemyEntity,
    spd: number,
    pxCenter: number,
    pyBody: number,
    dxToPlayer: number,
    dyToPlayer: number,
    distToPlayer: number,
    isSolidAt: (r: number, c: number) => boolean,
    ctx: EnemyStepContext
  ): void {
    const col = Math.max(0, Math.min(GRID_COLS - 1, Math.floor(ent.x)));
    const row = Math.max(0, Math.floor(ent.y - 0.45));

    switch (ent.species) {
      case 'LITHOPHAGE': {
        // IQ-I: Floor crawler, turns on walls/dropoffs, occasionally chews soft rock
        const aheadC = col + ent.facing;
        const hasWall = isSolidAt(row, aheadC);
        const hasFloor = isSolidAt(Math.floor(ent.y + 0.1), aheadC);
        if (hasWall) {
          const wallCell = aheadC >= 0 && aheadC < GRID_COLS ? ctx.getCell(row, aheadC) : null;
          if (wallCell && wallCell.kind === 'SOLID' && ent.attackCooldown <= 0 && distToPlayer < 8) {
            ctx.onDrillBlock(row, aheadC);
            ent.attackCooldown = 95;
          } else {
            ent.facing = ent.facing === 1 ? -1 : 1;
          }
        } else if (!hasFloor && distToPlayer > 4) {
          ent.facing = ent.facing === 1 ? -1 : 1;
        }
        ent.vx = ent.facing * spd;
        break;
      }

      case 'THERMAL_LEECH': {
        // IQ-I: Ceiling ambush -> telegraph -> dive onto player
        if (ent.state === 'CLING') {
          ent.vx = 0;
          ent.vy = 0;
          if (!isSolidAt(row - 1, col)) {
            ent.state = 'CHASE';
          } else if (Math.abs(dxToPlayer) < 1.35 && dyToPlayer > 0 && dyToPlayer < 6.5) {
            ent.state = 'TELEGRAPH';
            ent.stateTimer = 26;
          }
        } else if (ent.state === 'TELEGRAPH') {
          ent.stateTimer--;
          ent.vx = 0;
          ent.vy = 0;
          if (ent.stateTimer <= 0) {
            ent.state = 'ATTACK';
            ent.vy = 3.5;
          }
        } else {
          ent.facing = dxToPlayer >= 0 ? 1 : -1;
          ent.vx = ent.facing * spd * 0.85;
        }
        break;
      }

      case 'CORRUPT_DRONE': {
        // IQ-II: Hovering flyer that actively scans overhead columns for WOBBLE/FALLING blocks & fires telegraphed laser bolts
        let overheadDanger = false;
        for (let rr = Math.max(ctx.minPrunedRow, row - 5); rr < row; rr++) {
          const cAbove = ctx.getCell(rr, col);
          if (cAbove.state === 'WOBBLE' || cAbove.state === 'FALLING') {
            overheadDanger = true;
            break;
          }
        }
        if (overheadDanger) {
          // Smart evasion away from danger column
          const escDir: -1 | 1 =
            col > 1 && !isSolidAt(row, col - 1) ? -1 : col < GRID_COLS - 2 && !isSolidAt(row, col + 1) ? 1 : ent.facing;
          ent.facing = escDir;
          ent.vx = escDir * spd * 1.4;
          ent.vy = Math.sin(ent.animTick * 0.14) * 0.8;
          ent.telegraphLine = undefined;
          break;
        }

        if (ent.state === 'TELEGRAPH') {
          ent.stateTimer--;
          ent.vx *= 0.8;
          ent.vy *= 0.8;
          ent.telegraphLine = { x1: ent.x, y1: ent.y - 0.5, x2: pxCenter, y2: pyBody };
          if (ent.stateTimer <= 0) {
            ent.telegraphLine = undefined;
            ent.state = 'PATROL';
            ent.attackCooldown = 145;
            const len = Math.max(0.1, distToPlayer);
            this.projectiles.push({
              id: this.nextId++,
              x: ent.x,
              y: ent.y - 0.5,
              vx: (dxToPlayer / len) * 7.8,
              vy: (dyToPlayer / len) * 7.8,
              color: '#38BDF8',
              fromSpecies: 'CORRUPT_DRONE',
              life: 140,
              parried: false,
              damageO2: 11,
            });
          }
          break;
        }

        // Maintain tactical hovering distance (2.8..5.5 tiles)
        ent.facing = dxToPlayer >= 0 ? 1 : -1;
        const desiredY = pyBody - 1.4;
        ent.vy = Math.max(-spd, Math.min(spd, (desiredY - (ent.y - 0.5)) * 1.4)) + Math.sin(ent.animTick * 0.08) * 0.5;
        if (distToPlayer < 2.5) {
          ent.vx = -ent.facing * spd * 0.8;
        } else if (distToPlayer > 5.5) {
          ent.vx = ent.facing * spd * 0.9;
        } else {
          ent.vx = Math.sin(ent.animTick * 0.05) * spd * 0.45;
        }

        if (distToPlayer < 8.5 && ent.attackCooldown <= 0) {
          ent.state = 'TELEGRAPH';
          ent.stateTimer = 46;
        }
        break;
      }

      case 'SPORE_STALKER': {
        // IQ-II: Line-of-sight photophobic flanker. Retreats when player looks at it; sprints when player looks away!
        const playerLookingAtMe =
          (ctx.pFacing === 1 && ent.x > pxCenter) || (ctx.pFacing === -1 && ent.x < pxCenter);
        const alerted = ent.alertedByArchonTimer > 0;
        if (playerLookingAtMe && !alerted && distToPlayer < 5.5 && distToPlayer > 1.2) {
          // Back off into shadow
          ent.facing = dxToPlayer >= 0 ? 1 : -1;
          ent.vx = -ent.facing * spd * 0.72;
        } else if (distToPlayer < 9) {
          ent.facing = dxToPlayer >= 0 ? 1 : -1;
          ent.vx = ent.facing * spd * 1.15;
          if (ent.attackCooldown <= 0 && distToPlayer < 3.2) {
            ctx.onEmitFluid(ent.x - 0.5, ent.y - 0.5, F_MIASMA, 10);
            ent.attackCooldown = 135;
          }
        } else {
          ent.vx = ent.facing * spd * 0.45;
        }
        break;
      }

      case 'AUTONOMOUS_SAPPER': {
        // IQ-III: Heavy automaton with frontal shield. Positions above player's column & drills support blocks to drop rocks on player!
        const playerCol = Math.max(0, Math.min(GRID_COLS - 1, Math.floor(pxCenter)));
        const playerRow = Math.max(0, Math.floor(ctx.py - 0.5));
        const targetR = Math.max(ctx.minPrunedRow + 1, playerRow - 3);
        const alignedAbove = Math.abs(col - playerCol) <= 1 && row <= playerRow - 1 && row >= playerRow - 5;

        if (alignedAbove && ent.attackCooldown <= 0) {
          // Drill supporting block below/adjacent to trigger rockfall over player's head!
          const drillTargetC = Math.abs(col - playerCol) === 0 ? col : playerCol;
          const belowCell = ctx.getCell(row + 1, drillTargetC);
          if (belowCell.state === 'SOLID' && belowCell.kind !== 'RIVET' && belowCell.kind !== 'BEDROCK') {
            ctx.onDrillBlock(row + 1, drillTargetC);
            ent.attackCooldown = 85;
          } else {
            const sideCell = ctx.getCell(row, playerCol);
            if (sideCell.state === 'SOLID' && sideCell.kind !== 'RIVET' && sideCell.kind !== 'BEDROCK') {
              ctx.onDrillBlock(row, playerCol);
              ent.attackCooldown = 85;
            }
          }
        }

        ent.facing = dxToPlayer >= 0 ? 1 : -1;
        if (Math.abs(col - playerCol) > 0 && distToPlayer < 11) {
          const dir: -1 | 1 = playerCol > col ? 1 : -1;
          ent.facing = dir;
          ent.vx = dir * spd;
          if (isSolidAt(row, col + dir) && ent.attackCooldown <= 0) {
            const block = ctx.getCell(row, col + dir);
            if (block.kind !== 'RIVET' && block.kind !== 'BEDROCK') {
              ctx.onDrillBlock(row, col + dir);
              ent.attackCooldown = 70;
            }
          }
        } else if (row > targetR) {
          ent.vx *= 0.6;
        } else {
          ent.vx = ent.facing * spd * 0.4;
        }
        break;
      }

      case 'CRYSTAL_MIMIC': {
        // IQ-III: Disguised as mineral block until proximity/disturbance, then lunges
        if (ent.state === 'DISGUISED') {
          ent.vx = 0;
          ent.vy = 0;
          if (distToPlayer < 2.7) {
            ent.state = 'CHASE';
            ent.stateTimer = 20;
            ent.vy = -5.5;
            ctx.onText(ent.x, ent.y - 1.2, '¡MÍMICO ACTIVO!', undefined, '#C084FC');
          }
        } else {
          ent.facing = dxToPlayer >= 0 ? 1 : -1;
          ent.vx = ent.facing * spd;
          if (ent.attackCooldown <= 0 && isSolidAt(Math.floor(ent.y + 0.05), col) && distToPlayer < 4.5 && dyToPlayer < -0.5) {
            ent.vy = -7.5;
            ent.attackCooldown = 90;
          }
        }
        break;
      }

      case 'CHRONOLITH_WRAITH': {
        // IQ-IV: Phases through solid walls, predicts player velocity vector, induces ceiling WOBBLE
        const predX = pxCenter + ctx.pvx * 0.4;
        const predY = pyBody + ctx.pvy * 0.35;
        const pdx = predX - ent.x;
        const pdy = predY - (ent.y - 0.5);
        const plen = Math.max(0.25, Math.hypot(pdx, pdy));
        ent.facing = pdx >= 0 ? 1 : -1;
        ent.vx = (pdx / plen) * spd * 0.85;
        ent.vy = (pdy / plen) * spd * 0.85;

        if (ent.attackCooldown <= 0 && distToPlayer < 5.5) {
          const wobR = Math.max(ctx.minPrunedRow, Math.floor(ctx.py - 3));
          const wobC = Math.max(0, Math.min(GRID_COLS - 1, Math.floor(pxCenter)));
          ctx.onWobbleBlock(wobR, wobC);
          ent.attackCooldown = 125;
        }
        break;
      }

      case 'HIVE_ARCHON': {
        // IQ-IV: Caverns hoverer, coordinates allies & fires telegraphed gravity orbs
        ent.facing = dxToPlayer >= 0 ? 1 : -1;
        const desiredY = pyBody - 2.6;
        ent.vy = Math.max(-spd, Math.min(spd, (desiredY - (ent.y - 0.5)) * 1.1)) + Math.sin(ent.animTick * 0.06) * 0.6;
        ent.vx = Math.cos(ent.animTick * 0.03) * spd * 0.9;

        if (ent.state === 'TELEGRAPH') {
          ent.stateTimer--;
          ent.vx *= 0.4;
          ent.telegraphLine = { x1: ent.x, y1: ent.y - 0.5, x2: pxCenter, y2: pyBody };
          if (ent.stateTimer <= 0) {
            ent.telegraphLine = undefined;
            ent.state = 'PATROL';
            ent.attackCooldown = 160;
            const len = Math.max(0.1, distToPlayer);
            for (const spread of [-0.18, 0.18]) {
              const ang = Math.atan2(dyToPlayer, dxToPlayer) + spread;
              this.projectiles.push({
                id: this.nextId++,
                x: ent.x,
                y: ent.y - 0.5,
                vx: Math.cos(ang) * 6.4,
                vy: Math.sin(ang) * 6.4,
                color: '#E879F9',
                fromSpecies: 'HIVE_ARCHON',
                life: 165,
                parried: false,
                damageO2: 12,
              });
            }
          }
        } else if (distToPlayer < 10.5 && ent.attackCooldown <= 0) {
          ent.state = 'TELEGRAPH';
          ent.stateTimer = 50;
        }
        break;
      }
    }
  }
}


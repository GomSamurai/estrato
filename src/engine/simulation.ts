import {
  ActiveModule,
  AimDir,
  ArchiveSave,
  ArtifactId,
  Cell,
  CellState,
  ChassisId,
  CLIMB_HOLD_FRAMES,
  CoopPartnerState,
  COYOTE_CRUSH_FRAMES,
  DASH_COOLDOWN_FRAMES,
  DETONATING_FRAMES,
  DT,
  FALL_SPEED_NORMAL,
  FALL_SPEED_SLAM,
  GadgetId,
  GameMode,
  GrappleMode,
  GRID_COLS,
  CENTER_COL,
  HazardType,
  IGNITE_FUSE_FRAMES,
  INPUT_BUFFER_FRAMES,
  InRunCinematicEvent,
  LAST_BREATH_FRAMES,
  MaterialBag,
  MaterialId,
  MineralRecord,
  NearbyElevatorHint,
  OperatorCosmetics,
  OperatorProfile,
  AcidPuddle,
  ActiveFeverEvent,
  Archetype,
  ArchetypeSynergyState,
  FeverEventType,
  ORIENT_THRESHOLD_FRAMES,
  OVERDRIVE_DURATION_FRAMES,
  PendingElevatorPrompt,
  PLAYER_SPEED_CELLS_PER_SEC,
  RadarMilestone,
  RelicId,
  RigPose,
  RigUpgrades,
  RoomArchetype,
  RunSummary,
  StorySpeaker,
  StoryTransmission,
  StratumPalette,
  StyleRank,
  SWAP_DURATION_FRAMES,
  TrialId,
} from '../types/game';
import { CHASSIS_LIST, LORE_FRAGMENTS, MODULES, OVERCHARGES, STRATA } from '../data/catalog';
import { DEFAULT_OPERATOR_COSMETICS } from '../data/cosmetics';
import { ARTIFACTS, getArtifactPermanentBonuses } from '../data/collectibles';
import { EMPTY_MATERIAL_BAG, TRIAL_DEFS } from '../data/crafting';
import { ELEVATOR_STATIONS, getElevatorStationAtDepth, mergeMaterialBags } from '../data/elevators';
import { SPEAKER_PROFILES, STORY_TRANSMISSIONS } from '../data/story';
import { getBestDepth, getOperatorProfile, normalizeRigUpgrades } from '../storage/archive';
import { SeededRNG } from './rng';
import { soundEngine } from './audio';
import { BlastWave, FloatingText, FxWorld } from './fx';
import { FluidWorld, F_ACID, F_CRYO, F_LAVA, F_MIASMA, F_WATER } from './fluids';
import { EnemyEntity, EnemyManager } from './enemies';
import { ENEMY_SPECS } from '../data/enemies';

export type { BlastWave, FloatingText };

const CAMPAIGN_BREACH_ROWS = [260, 700, 1120, 1650, 2280, 2950, 3580, 4220, 4750] as const;
const CAMPAIGN_BOSS_ROWS = [600, 1250, 1900, 2550, 3200, 4450, 5000] as const;

export interface InputState {
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  drillPressed: boolean;
  swapLeftPressed: boolean;
  swapRightPressed: boolean;
  slamHeld: boolean;
  detonatePressed: boolean;
  rerollPressed: boolean;
  dashPressed?: boolean;
  overdrivePressed?: boolean;
  tetherPressed?: boolean;
  gadget1Pressed?: boolean;
  gadget2Pressed?: boolean;
  gadget3Pressed?: boolean;
}

export type PartnerCellAction =
  | { type: 'DRILL_AT'; r: number; c: number }
  | { type: 'SWAP_AT'; r: number; c: number; dx: -1 | 0 | 1; dy: -1 | 0 | 1 }
  | { type: 'TETHER_AT'; r: number; c: number; mode?: GrappleMode }
  | { type: 'DETONATE'; r?: number; c?: number }
  | { type: 'DASH'; dir: -1 | 1 }
  | { type: 'PARRY' };

export interface BreachOffer {
  options: { moduleId: string; isUpgrade: boolean; isOvercharge?: boolean }[];
  resolved: boolean;
  yRow: number;
}

export interface BifurcationOffer {
  yRow: number;
  resolved: boolean;
  leftTitle: string;
  leftDesc: string;
  leftMutator: string;
  rightTitle: string;
  rightDesc: string;
  rightMutator: string;
}

export interface GuardianState {
  id: 'WARDEN' | 'LOOM' | 'FORGE' | 'PENDULUM' | 'ARCHITECT' | 'CHRONOLITH';
  name: string;
  hp: number;
  maxHp: number;
  arenaRow: number;
  timerFrames: number;
  actionCooldown: number;
  pendulumCol: number;
  pendulumDir: number;
  loomAnchors: { row: number; col: number; hp: number }[];
  laserWarningRow: number | null;
  laserWarningTimer: number;
  ceilingRow: number;
  hitFlashTimer: number;
  phase: 1 | 2;
  attackCols: number[];
  attackWarnTimer: number;
}

export interface SimConfig {
  mode: GameMode;
  seed: string;
  chassis: ChassisId;
  ascension: number;
  archive: ArchiveSave;
  startDepth?: number;
  trialId?: TrialId;
  skipSeenDialogues?: boolean;
  enableTutorial?: boolean;
  reconstructedFromElevator?: boolean;
  onElevatorBuilt?: (
    depth: number,
    archiveIsoSpent: number,
    archiveMatSpent: Partial<MaterialBag>,
    isCorporateFunded: boolean
  ) => void;
  onTutorialComplete?: () => void;
  onGarbageSend?: (amount: number) => void;
}

let nextCellId = 1;

function makeEmptyCell(): Cell {
  return {
    id: nextCellId++,
    state: 'EMPTY',
    kind: 'EMPTY',
    color: -1,
    clusterId: 0,
    wobbleTimer: 0,
    wobbleMax: 39,
    fuseTimer: 0,
    fuseMax: 72,
    chainLevel: 0,
    detonateTimer: 0,
    hp: 0,
    fallOffset: 0,
    fallDistance: 0,
    swapProgress: 0,
    swapFromCol: 0,
    swapFromRow: 0,
    crystalTimer: 0,
    crystalTriggered: false,
    emberTimer: 0,
  };
}

export function isSwappableKind(kind: CellState | undefined): boolean {
  if (!kind) return false;
  return (
    kind === 'EMPTY' ||
    kind === 'SOLID' ||
    kind === 'SLAG' ||
    kind === 'CRYSTAL' ||
    kind === 'CONDUCTOR' ||
    kind === 'PHASE' ||
    kind === 'OXYGEN' ||
    kind === 'GEODE' ||
    kind === 'CRYO_VENT' ||
    kind === 'MAGMA_NODE' ||
    kind === 'GRAVEL' ||
    kind === 'BOUNCE_PAD' ||
    kind === 'RESONANCE_VEIN' ||
    kind === 'SUPPORT_BEAM' ||
    kind === 'GAS_POCKET' ||
    kind === 'ACID_VAT' ||
    kind === 'GRAV_WELL' ||
    kind === 'SHOCK_MINE' ||
    kind === 'TREASURE_CACHE' ||
    kind === 'PHASE_KEY' ||
    kind === 'HEAVY_ORE' ||
    kind === 'PRISM_CORE' ||
    kind === 'PYRITE_CHARGE' ||
    kind === 'POROUS_SPONGE' ||
    kind === 'MAGNET_COIL' ||
    kind === 'CRYO_SLAG' ||
    kind === 'SEISMIC_BELL' ||
    kind === 'BIO_SPORE'
  );
}

export function isColoredClusterKind(kind: CellState | undefined): boolean {
  return (
    kind === 'SOLID' ||
    kind === 'PHASE' ||
    kind === 'HEAVY_ORE' ||
    kind === 'POROUS_SPONGE'
  );
}

export function isPassableForPlayer(cell: Cell, phasesIgniting: boolean): boolean {
  if (!cell || cell.state === 'EMPTY' || !cell.kind || cell.kind === 'EMPTY' || cell.state === 'DETONATING') return true;
  if (cell.kind === 'OXYGEN' || cell.kind === 'EXTRACTION_TUBE') return true;
  if (phasesIgniting && cell.state === 'IGNITING') return true;
  return false;
}

export class EstratoSimulation {
  public config: SimConfig;
  public rng: SeededRNG;
  public grid: Map<number, Cell[]> = new Map();
  public maxGeneratedRow = -1;
  public minPrunedRow = 0;

  // Player state (py is feet Y in world row units; body occupies gridRow = Math.floor(py - 0.45))
  public playerState: 'idle' | 'moving' | 'falling' = 'idle';
  public gridCol = CENTER_COL;
  public gridRow = 4;
  public targetCol = CENTER_COL;
  public targetRow = 4;
  public px = CENTER_COL;
  public py = 5;
  public vx = 0;
  public vy = 0;
  public aimDir: AimDir = 'DOWN';
  public facing: -1 | 1 = 1;
  public lateralHoldFrames = 0;
  public lateralHoldDir: -1 | 1 | 0 = 0;
  private lastMoveInputDir: -1 | 1 | 0 = 0;
  private dasHoldFrames = 0;
  private dasRepeatCounter = 0;
  public isClimbing = false;
  public squashX = 1;
  public squashY = 1;
  public isFallingPlayer = false;
  public playerFallRows = 0;
  public swapCooldown = 0;
  public invulnTimer = 0; // from blasts or Escudo de Inercia
  public kineticShields = 0;
  public anvilShieldAvailable = false;

  // Guided 3-step Tutorial (0 = inactive/completed, 1..3 = active step)
  public tutorialStep: 0 | 1 | 2 | 3 = 0;
  public tutorialDrills = 0;
  public tutorialIgnitions = 0;
  public tutorialO2Collected = 0;

  // Coyote Crush (strict falling-block physical contact window)
  public coyoteCrushTimer = 0;
  public coyoteCrushCellPos: { r: number; c: number } | null = null;

  // Input buffer (5 frames)
  private bufferedAction: 'DRILL' | 'SWAP_L' | 'SWAP_R' | 'TETHER' | null = null;
  private bufferTimer = 0;

  // Per-operator profile, real pixel fluids, intelligent enemy ecosystem & vertical climb / tether
  private operatorProfile: OperatorProfile;
  public fluids: FluidWorld = new FluidWorld();
  public enemies: EnemyManager = new EnemyManager();
  public isWallClinging = false;
  public wallClingSide: -1 | 0 | 1 = 0;
  public climbStamina = 100;
  public climbMaxStamina = 100;
  public climbStaminaDelay = 0;
  public tetherCooldown = 0;
  public tetherMaxCooldown = 120;
  public activeTetherBeam: {
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
    kind: 'PULL' | 'GRAPPLE' | 'SWAP' | 'ENEMY';
    life: number;
    maxLife: number;
    color: string;
  } | null = null;

  // Cinematography Director (slow-mo, hit-stop, letterbox, chromatic aberration & callouts)
  public cinematicSlowMoEnabled = true;
  public timeScale = 1.0;
  public cinematicBarRatio = 0;
  private cinematicBarsTimer = 0;
  public chromaticAberration = 0;
  public hurtFlashTimer = 0;
  public landSquashTimer = 0;
  public cinematicCallout: {
    title: string;
    subtitle: string;
    color: string;
    timer: number;
    maxTimer: number;
  } | null = null;

  // Oxygen & Progression
  public oxygen = 100;
  public maxOxygen = 100;
  public oxygenFreezeTimer = 0;
  public lastBreathTimer = 0;
  public isSubmergedInWater = false;
  public oxygenStateLabel: string | null = null;
  public runXpEarned = 0;
  public playerActionsInRun = 0;
  public inLastBreath = false;

  public depthMeters = 0;
  public maxDepthReached = 0;
  public frameCount = 0;
  public hitstopFrames = 0;
  public whiteFlashFrames = 0;
  public shakeX = 0;
  public shakeY = 0;
  public shakeTimer = 0;

  // Camera & Forced-Path Terrain Steering
  public cameraRow = 5;
  public cameraCol = CENTER_COL;
  private forcedPathCol = CENTER_COL;
  private forcedPathDir: -1 | 1 = 1;

  private isLethalFallingBlock(cell: Cell | undefined): boolean {
    if (!cell || cell.state !== 'FALLING') return false;
    if (!cell.kind || cell.kind === 'EMPTY') return false;
    if (cell.kind === 'OXYGEN' || cell.kind === 'EXTRACTION_TUBE') return false;
    return true;
  }

  private isBlockPhysicallyContactingPlayer(r: number, c: number, cell: Cell | undefined): boolean {
    if (!this.isLethalFallingBlock(cell) || !cell) return false;
    if (Math.abs(this.px - c) >= 0.4) return false;
    const blockTop = r + (cell.fallOffset ?? 0);
    const blockBottom = blockTop + 1;
    const playerTop = this.py - 0.86;
    const playerBottom = this.py - 0.08;
    return blockBottom >= playerTop - 0.1 && blockTop <= playerBottom;
  }

  private clearCoyoteCrushIfAt(r: number, c: number): void {
    if (this.coyoteCrushCellPos && this.coyoteCrushCellPos.r === r && this.coyoteCrushCellPos.c === c) {
      this.coyoteCrushTimer = 0;
      this.coyoteCrushCellPos = null;
    }
    if (
      this.coopPartner &&
      this.coopPartner.coyoteCellPos &&
      this.coopPartner.coyoteCellPos.r === r &&
      this.coopPartner.coyoteCellPos.c === c
    ) {
      this.coopPartner.coyoteTimer = 0;
      this.coopPartner.coyoteCellPos = null;
    }
  }

  // Roguelite state
  public modules: ActiveModule[] = [];
  public overcharges: string[] = [];
  public rerollsRemaining = 0;
  public isotopes = 0;
  public isotopesBanked = 0;
  public anomalyCores = 0;
  public maxChain = 1;
  public parries = 0;
  public slagDestroyed = 0;
  public activeMutators: string[] = [];

  // Secret chain
  public hasAlphaFragment = false;
  public hasSingularityLance = false;
  public inStratum6 = false;
  public stratum6CeilingRow = 2492;

  // Events & Chambers
  public nextSeismicSealRow = 100;
  public nextBreachRow = 250;
  public nextBifurcationRow = 500;
  public activeBreach: BreachOffer | null = null;
  public activeBifurcation: BifurcationOffer | null = null;
  public activeGuardian: GuardianState | null = null;
  public defeatedGuardians: Set<number> = new Set();
  public phaseKeySpawned = false;
  public pressurePulseTimer = 25 * 60;
  public pressureActiveTimer = 0;
  public phaseColorBeatCounter = 0;
  public phaseColorToggle = false;
  public phaseShiftWarning = 0;

  // Visual FX & Camera Juice
  public fx: FxWorld = new FxWorld();
  public get floatingTexts(): FloatingText[] {
    return this.fx.floatingTexts;
  }
  public get blastWaves(): BlastWave[] {
    return this.fx.blastWaves;
  }
  public camKickX = 0;
  public camKickY = 0;
  public camZoom = 1.0;
  public camZoomImpulse = 0;
  public camTrauma = 0;
  public fallShockFlashFrames = 0;
  public fallImpacts = 0;
  public chromaFlashFrames = 0;
  public camLookAheadY = 0;
  public styleScore = 0;
  public styleRank: StyleRank = 'D';
  public peakStyleRank: StyleRank = 'D';
  private styleDecayTimer = 0;
  private lastStyleAction = '';
  public activeFever: ActiveFeverEvent | null = null;
  private nextFeverDepth = 180;
  public acidPuddles: AcidPuddle[] = [];
  private notifiedSynergies: Set<string> = new Set();
  public actionPose: RigPose | null = null;
  public actionPoseTimer = 0;
  public turnFeedbackTimer = 0;
  public dashCooldown = 0;
  public overdrive = 0;
  public overdriveTimer = 0;
  public slamDiving = false;
  public overheadDangerCol = false;
  public metronomeOnBeatFlash = 0;
  private lastActionOnBeat = false;
  public score = 0;
  public comboCount = 0;
  public comboMultiplier = 1;
  public comboTimerFrames = 0;
  public comboMaxTimerFrames = 150;
  public maxComboMultiplier = 1;
  private isotopePickupStreak = 0;
  private ddaLastTierNotified = 0;
  public directorMode: 'EQUILIBRIUM' | 'MERCY_DROP' | 'APEX_CHALLENGE' = 'EQUILIBRIUM';
  private directorLowO2Cooldown = 0;
  private directorHighStreakCooldown = 0;
  private directorMercyDropsUsed = 0;
  private directorApexWavesUsed = 0;
  public discoveredCodex: Set<string> = new Set(['STRATUM_1']);
  public discoveredLore: Set<string> = new Set(['LORE_01_BITACORA']);
  public runMineralStats: Record<string, MineralRecord> = {};

  // End state
  public finished = false;
  public summary: RunSummary | null = null;
  public lastDrillEvent: { id: number; r: number; c: number; color: string; isSlag: boolean } | null = null;
  public lastBiomeTransition: {
    id: number;
    milestoneDepth: number;
    stratumId: number;
    name: string;
    subtitle: string;
    primaryColor: string;
    secondaryColor: string;
    bgColor: string;
  } | null = null;
  public destructionEvents: Array<{
    id: number;
    r: number;
    c: number;
    color: string;
    basePoints: number;
    kind: string;
  }> = [];
  public dynamicDescentSpeedMult = 1.0;
  public dynamicBlockDensityBoost = 0;
  private drillEventSeq = 0;
  private biomeTransitionSeq = 0;
  private destructionSeq = 0;
  private lastOxygenCapsuleRow = 0;
  private lastBiomeMilestoneRow = 0;
  private lastIsotopeDepthMilestone = 0;
  private emberCells: { r: number; c: number; timer: number }[] = [];
  private currentStratumId = 1;

  // Expansion: Crafting, Relics, Gadgets, Storytelling, Hazards & Trials
  public materialsEarned: MaterialBag = { ...EMPTY_MATERIAL_BAG };
  public equippedRelics: Set<RelicId> = new Set();
  public belt: (GadgetId | null)[] = [null, null, null];
  public consumedBeltSlots: GadgetId[] = [];
  public pendingStory: StoryTransmission | null = null;
  public activeTicker: { speaker: StorySpeaker; name: string; text: string; color: string; timer: number } | null = null;
  public triggeredStoryIds: Set<string> = new Set();
  public storyChoicesMade: Record<string, string> = {};
  public deepDescentUnlocked = false;
  public activeHazard: {
    type: HazardType;
    label: string;
    color: string;
    warningTimer: number;
    activeTimer: number;
    targetCols: number[];
  } | null = null;
  private hazardCooldown = 540;
  private cryoHazardTick = 0;
  private swapTransmuteCounter = 0;
  public bossesDefeated = 0;
  public geodesBroken = 0;
  public bouncesTriggered = 0;
  public acidMelts = 0;
  public gadgetsUsed = 0;
  public cachesOpened = 0;
  public o2CapsulesCollected = 0;

  // Immersion, Collectibles & Operator Signature Resonance
  public resonanceCharge = 0;
  public resonanceUsed = 0;
  public discoveredArtifacts: ArtifactId[] = [];
  public rowMeta = new Map<
    number,
    { archetype: RoomArchetype; bannerText?: string; bannerColor?: string; secretHint?: boolean }
  >();
  private activeRoomArchetype: RoomArchetype = 'STANDARD';
  private roomRowsLeft = 0;
  public personalBestRow = 0;
  public personalBestBroken = false;
  public tacticalCooldown = 0;
  public tacticalMaxCooldown = 780;
  public overheadGuardTimer = 0;
  public overheadDangerDist = 99;
  public overheadStackedCount = 0;
  public dangerCols: { col: number; dist: number; isFalling: boolean; offscreen: boolean }[] = [];
  public lastCrushInfo: string | null = null;
  public overheadCounterHeat = 0;
  public overheadCounterCooldown = 0;
  private overheadHeatDecayTimer = 0;
  public coopPartner: CoopPartnerState | null = null;
  public p1DownedTimer = 0;
  public p1ReviveProgress = 0;
  public p1DownedCause: 'APLASTAMIENTO' | 'ASFIXIA' | 'SINGULARIDAD' = 'APLASTAMIENTO';
  public coopSynergyCount = 0;
  public coopRescueCount = 0;
  private coopDownedFinalizing = false;
  public recentArtifactBanner: {
    id: ArtifactId;
    name: string;
    rarity: string;
    color: string;
    bonusText: string;
    timer: number;
  } | null = null;
  public artifactNearby = false;
  public hasArchitectCrown = false;
  private artifactIsoBonusMult = 1;
  private chargeSpeedMult = 1;
  private spawnedArtifactStrata: Set<number> = new Set();
  private bioFilterBlockCount = 0;
  private lastBanterFrame = -400;

  // Elevators, Body Reconstruction Banking, Swap Puzzles & In-Run Cinematics
  public pendingElevator: PendingElevatorPrompt | null = null;
  public nearbyElevatorHint: NearbyElevatorHint | null = null;
  public builtElevatorsInRun: number[] = [];
  public bankedMaterials: MaterialBag = { ...EMPTY_MATERIAL_BAG };
  public pendingCinematic: InRunCinematicEvent | null = null;
  private cinematicQueue: InRunCinematicEvent[] = [];
  private seenCinematicIds: Set<string> = new Set();
  private interactedBuiltElevators: Set<number> = new Set();
  private autoPromptedElevators: Set<number> = new Set();
  private notifiedHiddenElevators: Set<number> = new Set();
  private enteredStrataCinematics: Set<number> = new Set();
  private activityPulseFrames = 90;
  private lastSwapFrame = -999;
  private lyraLastBeatHealFrame = -100;
  private surfaceDropQueued = false;

  constructor(config: SimConfig) {
    this.config = config;
    this.rng = new SeededRNG(config.seed);
    this.operatorProfile = getOperatorProfile(config.archive, config.chassis);
    for (const id of config.archive.discoveredLore || []) {
      this.discoveredLore.add(id);
    }
    for (const rel of this.operatorProfile.equippedRelics || []) {
      this.equippedRelics.add(rel);
    }
    const maxBeltSlots = Math.min(3, 1 + (config.archive.infra?.beltSlots || 0));
    for (let i = 0; i < maxBeltSlots; i++) {
      const gid = this.operatorProfile.equippedBelt?.[i] || null;
      if (gid && (this.operatorProfile.gadgetInventory?.[gid] || 0) > 0) {
        this.belt[i] = gid;
      }
    }

    const chassisDef = CHASSIS_LIST.find((c) => c.id === config.chassis) || CHASSIS_LIST[0];
    this.personalBestRow = getBestDepth(config.archive);
    this.tacticalMaxCooldown = Math.max(360, Math.round((chassisDef.tacticalCooldownSec ?? 28) * 60));
    const upg = this.getRigUpgrades();
    const rigLevel = Math.max(1, this.operatorProfile.level || 1);
    const tetherTier = upg.tetherTier || 0;
    const climbBonus = this.hasRelic('REL_PITON_CLAWS') ? 1.55 : 1.0;
    this.climbMaxStamina = Math.round((85 + tetherTier * 15 + (upg.thrusterTier || 0) * 10 + (rigLevel - 1) * 0.65) * climbBonus);
    this.climbStamina = this.climbMaxStamina;
    const tetherRelicMult = this.hasRelic('REL_TETHER_WINCH') ? 0.78 : 1;
    const levelCdCut = rigLevel >= 100 ? 0.78 : Math.max(0.88, 1 - (rigLevel - 1) * 0.0012);
    const tetherCooldownTable = [420, 360, 310, 265, 225, 190];
    const baseTetherCd = tetherCooldownTable[Math.min(5, tetherTier)] ?? 420;
    this.tetherMaxCooldown = Math.max(125, Math.round(baseTetherCd * tetherRelicMult * levelCdCut));
    if (rigLevel >= 100) {
      this.tacticalMaxCooldown = Math.round(this.tacticalMaxCooldown * 0.82);
    }
    const artBonuses = getArtifactPermanentBonuses(config.archive);
    this.hasArchitectCrown = artBonuses.hasArchitectCrown;
    this.artifactIsoBonusMult = artBonuses.isoBonusMult;
    this.chargeSpeedMult = artBonuses.chargeSpeedMult * (this.hasRelic('REL_RESONANCE_COIL') ? 1.15 : 1);
    for (const cId of config.archive.seenCinematicIds || []) {
      this.seenCinematicIds.add(cId);
    }

    let maxO2 =
      chassisDef.maxOxygen +
      upg.tankTier * 8 +
      Math.max(0, Math.min(20, rigLevel - 1)) +
      (config.archive.infra?.supplyDrop || 0) * 4 +
      artBonuses.maxO2BonusPct;
    if (this.hasRelic('REL_GLASS_CANNON')) maxO2 = Math.round(maxO2 * 0.85);
    this.maxOxygen = maxO2;
    this.oxygen = this.maxOxygen;
    this.anvilShieldAvailable = this.hasRelic('REL_GRAV_ANCHOR');
    let startShields = upg.armorTier >= 5 ? 2 : upg.armorTier >= 3 ? 1 : 0;
    startShields += chassisDef.starterShields || 0;
    startShields += artBonuses.starterShieldBonus;
    if ((config.archive.infra?.supplyDrop || 0) >= 2) startShields += 1;
    if (this.hasRelic('REL_GRAV_ANCHOR')) startShields += 1;
    if (this.hasRelic('REL_ARCHITECT_SHARD')) this.hasSingularityLance = true;
    if (rigLevel >= 100) startShields += 1;
    this.kineticShields = startShields;

    if ((upg.capacitorTier || 0) >= 5) this.overdrive = 18;
    else if ((upg.capacitorTier || 0) >= 4) this.overdrive = 10;
    if (this.hasRelic('REL_THERMAL_CORE')) this.overdrive = Math.min(100, this.overdrive + 30);
    if (this.hasRelic('REL_RESONANCE_COIL')) this.resonanceCharge = 35;

    this.rerollsRemaining = config.archive.infra.reroll;

    const startRow = config.startDepth && config.startDepth > 0 ? config.startDepth : 0;
    this.depthMeters = startRow;
    this.maxDepthReached = startRow;
    this.lastIsotopeDepthMilestone = startRow;
    const initStratum = this.getStratumForRow(startRow);
    this.lastBiomeMilestoneRow = initStratum.depthStart;
    this.currentStratumId = initStratum.id;
    this.enteredStrataCinematics.add(initStratum.id);
    this.nextSeismicSealRow = Math.floor(startRow / 100) * 100 + 100;

    if (config.mode === 'CAMPAIGN') {
      const campBreaches = [260, 700, 1120, 1650, 2280, 2950, 3580, 4220, 4750];
      this.nextBreachRow = campBreaches.find((b) => b > startRow + 10) ?? 99999;
      this.nextBifurcationRow = startRow < 615 ? 615 : startRow < 1915 ? 1915 : 99999;
    } else {
      this.nextBreachRow = Math.floor(startRow / 250) * 250;
      if (this.nextBreachRow % 500 === 0) this.nextBreachRow += 250;
      if (this.nextBreachRow <= startRow + 10) this.nextBreachRow += 500;
      this.nextBifurcationRow = 99999;
    }

    if ((config.archive.campaignWins || 0) > 0 || startRow >= 3200) {
      this.deepDescentUnlocked = true;
    }
    if (config.mode === 'CAMPAIGN' && startRow >= 3200 && startRow < 3850) {
      this.inStratum6 = true;
      this.stratum6CeilingRow = Math.max(3192, startRow - 14);
    }

    // Initial Injection infrastructure
    if (config.archive.infra.initialInjection > 0 && config.mode !== 'DUEL') {
      const pool = this.getAvailableModulePool();
      if (pool.length > 0) {
        const picked = this.rng.pick(pool);
        this.modules.push({ id: picked.id, mk2: false });
      }
    }

    // Elite Trial Starting Setup
    if (config.mode === 'TRIAL' && config.trialId) {
      if (config.trialId === 'VOLATILE_CHAIN') {
        this.modules.push({ id: 'PYRO_NOVA', mk2: false });
        this.overdrive = 100;
      } else if (config.trialId === 'ANAEROBIC_RUN') {
        this.overcharges.push('OC_ANAEROBIC');
      } else if (config.trialId === 'BOSS_RUSH') {
        this.kineticShields += 2;
        const pool = this.getAvailableModulePool();
        for (let i = 0; i < 2 && pool.length > 0; i++) {
          const picked = this.rng.pick(pool);
          if (!this.hasModule(picked.id)) this.modules.push({ id: picked.id, mk2: false });
        }
      }
    }

    // Elevator compensatory modules if starting deeper via Body Reconstruction
    if (startRow >= 850 && config.mode !== 'TRIAL') {
      const bonusCount = Math.min(3, Math.floor(startRow / 1100));
      for (let i = 0; i < bonusCount; i++) {
        const pool = this.getAvailableModulePool();
        if (pool.length > 0) {
          this.modules.push({ id: this.rng.pick(pool).id, mk2: false });
        }
      }
    }

    // Initialize starting pit
    const baseSpawnRow = startRow;
    for (let r = baseSpawnRow; r <= baseSpawnRow + 4; r++) {
      const row = Array.from({ length: GRID_COLS }, () => makeEmptyCell());
      this.grid.set(r, row);
      this.maxGeneratedRow = r;
    }
    this.gridCol = CENTER_COL;
    this.gridRow = baseSpawnRow + 4;
    this.targetCol = CENTER_COL;
    this.targetRow = baseSpawnRow + 4;
    this.playerState = 'idle';
    this.px = CENTER_COL;
    this.py = baseSpawnRow + 5;
    this.vx = 0;
    this.vy = 0;
    this.cameraRow = this.py;
    this.cameraCol = CENTER_COL;
    this.forcedPathCol = CENTER_COL;
    this.forcedPathDir = 1;
    this.minPrunedRow = baseSpawnRow;
    this.ddaLastTierNotified = Math.floor(startRow / 350);
    this.fluids.reset(baseSpawnRow);
    this.enemies.reset();
    this.fx.resetScarf(this.px, this.py, this.facing);

    if (config.enableTutorial && config.mode !== 'DUEL' && startRow === 0) {
      this.tutorialStep = 1;
    }

    this.generateRowsUpTo(baseSpawnRow + 40);
    // Guarantee clean non-gravel safe headroom at spawn
    for (let r = baseSpawnRow; r <= baseSpawnRow + 3; r++) {
      for (let c = Math.max(0, CENTER_COL - 1); c <= Math.min(GRID_COLS - 1, CENTER_COL + 1); c++) {
        const cur = this.getCell(r, c);
        if (cur.state !== 'EMPTY') this.setCell(r, c, makeEmptyCell());
      }
    }
    this.recomputeClustersAndSupport();

    if (config.mode !== 'CAMPAIGN' || startRow > 0) {
      this.triggerOperatorBanter('start', true);
    }
    if (config.mode === 'CAMPAIGN' && startRow > 0 && config.reconstructedFromElevator) {
      const stInfo = getElevatorStationAtDepth(startRow);
      this.enqueueCinematic({
        id: `CINE_RECON_${startRow}_${config.seed}`,
        kind: 'BODY_RECONSTRUCTION',
        title: `BIO-IMPRESIÓN COMPLETADA · ${startRow}m`,
        subtitle: stInfo ? stInfo.name : `Estación Subterránea ${startRow}m`,
        lines: [
          `Ensamblaje somático de ${chassisDef.name} completado con éxito mediante reservas minerales.`,
          'Tanque de O₂ estabilizado. Retoma el descenso desde tu ascensor sellado.',
        ],
        accentColor: chassisDef.accentColor,
        depth: startRow,
        chassisId: config.chassis,
      });
    }
  }

  public hasRelic(id: RelicId): boolean {
    return this.equippedRelics.has(id);
  }

  private awardSkillXp(amount: number): void {
    if (amount > 0) {
      this.runXpEarned += Math.round(amount);
    }
  }

  public addMaterial(id: MaterialId, amount = 1): void {
    if (amount <= 0) return;
    let mult = this.hasOvercharge('OC_GOLD_FEVER') ? 2 : 1;
    if (this.hasRelic('REL_GEODE_COMPASS')) mult *= 1.5;
    if (this.hasModule('PAR_SCAVENGER')) mult *= this.hasModuleMk2('PAR_SCAVENGER') ? 2 : 1.75;
    const finalAmt = Math.max(1, Math.round(amount * mult));
    this.materialsEarned[id] = (this.materialsEarned[id] || 0) + finalAmt;
    const xpPerUnit: Record<MaterialId, number> = {
      ferrita: 14,
      cuarzo: 22,
      ignita: 36,
      titanio: 55,
      eter: 85,
      alabastro: 140,
    };
    this.awardSkillXp(finalAmt * (xpPerUnit[id] || 12));
  }

  public getTacticalReadyRatio(): number {
    if (this.tacticalMaxCooldown <= 0) return 1;
    return Math.max(0, Math.min(1, 1 - this.tacticalCooldown / this.tacticalMaxCooldown));
  }

  public get dashMaxCooldown(): number {
    const relicCut = this.hasRelic('REL_PHASE_CLOAK') ? 20 : 0;
    const modCut = this.hasModule('QUA_PHASE_DASH') ? (this.hasModuleMk2('QUA_PHASE_DASH') ? 0.5 : 0.65) : 1;
    const chassisMult = this.getChassisDef().dashCooldownMult ?? 1;
    return Math.max(
      26,
      Math.round((DASH_COOLDOWN_FRAMES - this.getRigUpgrades().thrusterTier * 6 - relicCut) * modCut * chassisMult)
    );
  }

  public enqueueCinematic(ev: InRunCinematicEvent): void {
    if (this.pendingCinematic?.id === ev.id) return;
    if (this.cinematicQueue.some((c) => c.id === ev.id)) return;
    if (!this.pendingCinematic) {
      this.pendingCinematic = ev;
    } else {
      this.cinematicQueue.push(ev);
    }
  }

  public dismissCinematic(): string | null {
    const done = this.pendingCinematic;
    if (!done) return null;
    this.seenCinematicIds.add(done.id);
    this.pendingCinematic = this.cinematicQueue.shift() || null;
    soundEngine.playUiClick();
    return done.id;
  }

  public getCombinedMaterialsPool(): MaterialBag {
    return mergeMaterialBags(this.config.archive.materials, this.materialsEarned);
  }

  public getCombinedIsotopesPool(): number {
    return (this.config.archive.isotopes || 0) + this.isotopes + this.isotopesBanked;
  }

  public tryInteractElevatorGate(r: number, c: number): boolean {
    const cell = this.getCell(r, c);
    if (cell.kind !== 'ELEVATOR_GATE') return false;
    const dDepth = cell.elevatorDepth || r;
    const st = getElevatorStationAtDepth(dDepth) || ELEVATOR_STATIONS.find((x) => x.id === cell.elevatorId);
    if (!st) return false;

    const alreadyBuilt =
      this.builtElevatorsInRun.includes(st.depth) ||
      (this.config.archive.unlockedElevators || []).includes(st.depth);

    if (alreadyBuilt) {
      // Bank current run haul safely at active elevator station!
      this.isotopesBanked += this.isotopes;
      this.isotopes = 0;
      for (const k of Object.keys(this.materialsEarned) as MaterialId[]) {
        const amt = this.materialsEarned[k] || 0;
        if (amt > 0) {
          this.bankedMaterials[k] = (this.bankedMaterials[k] || 0) + amt;
          this.materialsEarned[k] = 0;
        }
      }
      if (!this.interactedBuiltElevators.has(st.depth)) {
        this.interactedBuiltElevators.add(st.depth);
        this.oxygen = Math.min(this.maxOxygen, this.oxygen + 25);
        this.addFloatingText(c + 0.5, r - 0.5, 'ASCENSOR ACTIVO · BOTÍN A SALVO', '+25% O₂ · +100% ASEGURADO', '#38BDF8', 1.15);
      } else {
        this.addFloatingText(c + 0.5, r - 0.5, 'DEPÓSITO ASEGURADO', 'ISÓTOPOS Y MINERALES EN ARCHIVO', '#38BDF8');
      }
      soundEngine.playSeismicSeal();
      return true;
    }

    if (this.pendingElevator?.stationId === st.id) return true;
    this.pendingElevator = {
      stationId: st.id,
      depth: st.depth,
      name: st.name,
      zone: st.zone,
      hidden: st.hidden,
      isCorporateFunded: Boolean(st.isCorporateFunded),
      isoCost: st.isoCost,
      matCost: { ...st.matCost },
      loreNote: st.loreNote,
    };
    soundEngine.playSeismicSeal();
    return true;
  }

  public resolveElevatorPrompt(build: boolean): boolean {
    const prompt = this.pendingElevator;
    if (!prompt) return false;
    this.pendingElevator = null;
    if (!build) {
      soundEngine.playUiClick();
      return false;
    }

    const totalIso = this.getCombinedIsotopesPool();
    const totalMats = this.getCombinedMaterialsPool();
    if (totalIso < prompt.isoCost) {
      soundEngine.playThermalDud();
      this.addFloatingText(this.px + 0.5, this.py - 1.2, 'ISO INSUFICIENTES', `FALTAN ${prompt.isoCost - totalIso} ISO`, '#FB7185');
      return false;
    }
    for (const [k, need] of Object.entries(prompt.matCost) as [MaterialId, number][]) {
      if ((totalMats[k] || 0) < (need || 0)) {
        soundEngine.playThermalDud();
        this.addFloatingText(this.px + 0.5, this.py - 1.2, 'MINERALES INSUFICIENTES', undefined, '#FB7185');
        return false;
      }
    }

    // Spend from current run first, remainder from Archive stockpile
    let isoLeft = prompt.isoCost;
    const takeRunIso = Math.min(this.isotopes, isoLeft);
    this.isotopes -= takeRunIso;
    isoLeft -= takeRunIso;
    const takeBankIso = Math.min(this.isotopesBanked, isoLeft);
    this.isotopesBanked -= takeBankIso;
    isoLeft -= takeBankIso;
    const archiveIsoSpent = isoLeft;

    const archiveMatSpent: Partial<MaterialBag> = {};
    for (const [k, need] of Object.entries(prompt.matCost) as [MaterialId, number][]) {
      const matId = k as MaterialId;
      let rem = need || 0;
      const takeRunMat = Math.min(this.materialsEarned[matId] || 0, rem);
      this.materialsEarned[matId] = (this.materialsEarned[matId] || 0) - takeRunMat;
      rem -= takeRunMat;
      const takeBankMat = Math.min(this.bankedMaterials[matId] || 0, rem);
      this.bankedMaterials[matId] = (this.bankedMaterials[matId] || 0) - takeBankMat;
      rem -= takeBankMat;
      if (rem > 0) {
        archiveMatSpent[matId] = rem;
      }
    }

    // Bank remaining run haul on elevator completion!
    this.isotopesBanked += this.isotopes;
    this.isotopes = 0;
    for (const k of Object.keys(this.materialsEarned) as MaterialId[]) {
      const remAmt = this.materialsEarned[k] || 0;
      if (remAmt > 0) {
        this.bankedMaterials[k] = (this.bankedMaterials[k] || 0) + remAmt;
        this.materialsEarned[k] = 0;
      }
    }

    if (!this.builtElevatorsInRun.includes(prompt.depth)) {
      this.builtElevatorsInRun.push(prompt.depth);
      this.awardSkillXp(220);
    }
    this.interactedBuiltElevators.add(prompt.depth);
    this.unlockedLoreAndStoryAfterElevator(prompt.depth);
    this.config.onElevatorBuilt?.(prompt.depth, archiveIsoSpent, archiveMatSpent, prompt.isCorporateFunded);

    this.oxygen = Math.min(this.maxOxygen, this.oxygen + 35);
    soundEngine.playCraftSuccess();
    this.triggerShake(4.8, 9);
    this.fx.spawnLight(this.px + 0.5, this.py - 0.5, 4.0, '#38BDF8', 22, 0.55);
    this.addFloatingText(CENTER_COL + 0.5, prompt.depth - 1.5, `ASCENSOR ${prompt.depth}M OPERATIVO!`, '+35% O₂ · BOTÍN GUARDADO', '#A3E635', 1.25);

    const chassisDef = this.getChassisDef();
    this.enqueueCinematic({
      id: `CINE_ELEV_${prompt.depth}_${this.config.seed}`,
      kind: 'ELEVATOR_BUILT',
      title: `COMPUERTA ${prompt.depth}M ENSAMBLADA`,
      subtitle: prompt.name,
      lines: [
        `${chassisDef.callsign} sella los rieles hidráulicos de la ${prompt.name}. Punto de control registrado en la red del Pozo 09.`,
        prompt.isCorporateFunded
          ? 'Kit Inicial completado. Desde esta cota todo ascensor y reconstrucción dependerá de tu extracción.'
          : 'Tus minerales y cápsulas quedan asegurados al 100% en este nodo.',
      ],
      accentColor: '#38BDF8',
      depth: prompt.depth,
      chassisId: this.config.chassis,
    });
    return true;
  }

  private unlockedLoreAndStoryAfterElevator(depth: number): void {
    this.unlockLoreFragment('LORE_33_ASCENSORES');
    if (depth === 350) {
      this.tryTriggerStoryByEvent('ELEVATOR_BUILT_FIRST');
    }
  }

  public get comboTimerRatio(): number {
    return this.comboTimerFrames > 0
      ? this.comboTimerFrames / Math.max(1, this.comboMaxTimerFrames)
      : 0;
  }

  private setActionPose(pose: RigPose, frames: number): void {
    this.actionPose = pose;
    this.actionPoseTimer = frames;
  }

  public addOverdrive(amount: number): void {
    if (this.overdriveTimer > 0) return;
    const upg = this.getRigUpgrades();
    const capMult =
      (1 + (upg.capacitorTier || 0) * 0.08 + (this.hasRelic('REL_THERMAL_CORE') ? 0.2 : 0)) *
      this.chargeSpeedMult;
    const chassisMult = this.getChassisDef().overdriveGainMult ?? 1;
    const prev = this.overdrive;
    this.overdrive = Math.min(100, this.overdrive + amount * capMult * chassisMult * 0.24);
    if (prev < 100 && this.overdrive >= 100) {
      this.fx.addFloatingText(
        this.px + 0.5,
        this.py - 1.3,
        'OVERDRIVE LISTO!',
        'PULSA [X] PARA ACTIVAR',
        '#FACC15',
        1.1
      );
      soundEngine.playComboTierUp(8);
    }
  }

  private addIsotopes(amount: number, fromChain = false): number {
    const magTier = this.getRigUpgrades().magnetTier || 0;
    let mult = this.activeMutators.includes('CRYSTAL_FAULT') ? 2 : 1;
    if (this.overdriveTimer > 0) mult *= 1.4;
    if (this.hasOvercharge('OC_GOLD_FEVER')) mult *= 2;
    if (this.hasRelic('REL_MAGNET_HEART')) mult *= 1.25;
    if (this.activeFever?.type === 'GOLD_RUSH') mult *= 1.4;
    if (fromChain) mult *= 1 + (this.getChassisDef().isotopeChainBonus ?? 0);
    mult *= 1 + Math.min(0.25, magTier * 0.05);
    mult *= 1 + (this.getStyleMultiplier() - 1) * 0.5;
    mult *= this.artifactIsoBonusMult;
    const depthScale =
      this.depthMeters >= 3200
        ? 1.5
        : this.depthMeters >= 1800
          ? 1.3
          : this.depthMeters >= 900
            ? 1.1
            : this.depthMeters >= 400
              ? 0.9
              : 0.65;
    mult *= depthScale;
    const finalAmt = Math.max(1, Math.round(amount * mult));
    this.isotopes += finalAmt;
    return finalAmt;
  }

  public getChassisDef() {
    return CHASSIS_LIST.find((c) => c.id === this.config.chassis) || CHASSIS_LIST[0];
  }

  public getRigUpgrades(): RigUpgrades {
    return normalizeRigUpgrades(this.operatorProfile?.rigUpgrades || this.config.archive.rigUpgrades);
  }

  public getRigLevel(): number {
    return Math.max(1, this.operatorProfile?.level || this.config.archive.rigLevel || 1);
  }

  public getEquippedCosmetics(): OperatorCosmetics {
    return this.operatorProfile?.equippedCosmetics || { ...DEFAULT_OPERATOR_COSMETICS };
  }

  private getBlockMaterialPhysics(kind: Cell['kind']): {
    wobbleMult: number;
    gravMult: number;
    maxFallMult: number;
    initSpeed: number;
    crushPower: number;
  } {
    switch (kind) {
      case 'GRAVEL':
        return { wobbleMult: 0, gravMult: 1.38, maxFallMult: 1.25, initSpeed: 8.5, crushPower: 1 };
      case 'HEAVY_ORE':
        return { wobbleMult: 0.52, gravMult: 1.65, maxFallMult: 1.45, initSpeed: 7.6, crushPower: 3 };
      case 'SLAG':
      case 'CRYO_SLAG':
        return { wobbleMult: 0.7, gravMult: 1.35, maxFallMult: 1.25, initSpeed: 6.4, crushPower: 2 };
      case 'CRYSTAL':
      case 'GEODE':
      case 'PRISM_CORE':
      case 'PYRITE_CHARGE':
        return { wobbleMult: 0.62, gravMult: 1.2, maxFallMult: 1.15, initSpeed: 6.0, crushPower: 1 };
      case 'MAGMA_NODE':
      case 'ACID_VAT':
        return { wobbleMult: 1.05, gravMult: 1.12, maxFallMult: 1.08, initSpeed: 5.2, crushPower: 1 };
      case 'POROUS_SPONGE':
      case 'BIO_SPORE':
      case 'GAS_POCKET':
      case 'OXYGEN':
        return { wobbleMult: 0.72, gravMult: 0.54, maxFallMult: 0.6, initSpeed: 3.6, crushPower: 0 };
      case 'PHASE':
        return { wobbleMult: 0.82, gravMult: 0.96, maxFallMult: 1.0, initSpeed: 5.4, crushPower: 1 };
      default:
        return { wobbleMult: 0.76, gravMult: 1.2, maxFallMult: 1.2, initSpeed: 6.2, crushPower: 1 };
    }
  }

  public getTetherRange(): number {
    return (
      2.4 +
      (this.getRigUpgrades().tetherTier || 0) * 0.52 +
      (this.hasRelic('REL_TETHER_WINCH') ? 1.2 : 0)
    );
  }

  public getTetherMaterialStatus(
    r: number,
    c: number
  ): {
    ok: boolean;
    mode: 'ANCHOR' | 'FRAGILE_ANCHOR' | 'OXYGEN' | 'ENEMY' | 'HAZARD' | 'UNANCHORABLE';
    reason?: string;
  } {
    const hitEnemy = this.enemies.entities.find(
      (e) => Math.hypot(e.x - (c + 0.5), e.y - 0.5 - (r + 0.5)) <= 1.15
    );
    if (hitEnemy) return { ok: true, mode: 'ENEMY' };

    if (c < 0 || c >= GRID_COLS || r < this.minPrunedRow) {
      return { ok: false, mode: 'UNANCHORABLE', reason: 'SIN ANCLAJE' };
    }
    const cell = this.getCell(r, c);
    if (cell.state === 'EMPTY' || cell.state === 'IGNITING' || cell.state === 'DETONATING') {
      return { ok: false, mode: 'UNANCHORABLE', reason: 'SIN CONSISTENCIA' };
    }
    if (cell.kind === 'OXYGEN') return { ok: true, mode: 'OXYGEN' };

    const tetherTier = this.getRigUpgrades().tetherTier || 0;
    switch (cell.kind) {
      case 'GRAVEL':
        return { ok: false, mode: 'UNANCHORABLE', reason: 'GRAVA SUELTA · SIN AGARRE' };
      case 'POROUS_SPONGE':
        return { ok: false, mode: 'UNANCHORABLE', reason: 'ESPONJA BLANDA · DESGARRA' };
      case 'BIO_SPORE':
        return { ok: false, mode: 'UNANCHORABLE', reason: 'ESPORA BLANDA · RESBALA' };
      case 'GAS_POCKET':
        return { ok: false, mode: 'UNANCHORABLE', reason: 'GAS · SIN CONSISTENCIA' };
      case 'GRAV_WELL':
      case 'BOUNCE_PAD':
        return { ok: false, mode: 'UNANCHORABLE', reason: 'MATERIAL INESTABLE · NO ANCLA' };
      case 'ACID_VAT':
        return { ok: false, mode: 'HAZARD', reason: 'ÁCIDO · CORROE CABLE' };
      case 'SHOCK_MINE':
        return { ok: false, mode: 'HAZARD', reason: 'MINA · DESCARGA ELÉCTRICA' };
      case 'CRYSTAL':
      case 'PYRITE_CHARGE':
        if (tetherTier < 1) {
          return { ok: false, mode: 'UNANCHORABLE', reason: 'CUARZO FRÁGIL · REQ. GARFIO I' };
        }
        return { ok: true, mode: 'FRAGILE_ANCHOR' };
      case 'MAGMA_NODE':
        if (tetherTier < 3) {
          return { ok: false, mode: 'UNANCHORABLE', reason: 'MAGMA VISCOSO · REQ. GARFIO III' };
        }
        return { ok: true, mode: 'ANCHOR' };
      case 'PHASE':
        if (tetherTier < 4) {
          return { ok: false, mode: 'UNANCHORABLE', reason: 'FASE INCORPÓREA · REQ. GARFIO IV' };
        }
        return { ok: true, mode: 'ANCHOR' };
      default:
        return { ok: true, mode: 'ANCHOR' };
    }
  }

  public getEffectiveTimeScale(): number {
    if (!this.cinematicSlowMoEnabled) return 1.0;
    if (this.finished || this.pendingStory || this.pendingElevator || this.pendingCinematic) return 1.0;
    return Math.max(0.28, Math.min(1.0, this.timeScale));
  }

  public triggerCinematicMoment(
    title: string,
    subtitle: string,
    color: string,
    slowScale = 0.42,
    zoomBoost = 0.06,
    hitstop = 2,
    barsFrames = 0
  ): void {
    if (this.cinematicSlowMoEnabled) {
      this.timeScale = Math.min(this.timeScale, Math.max(0.28, slowScale));
      if (hitstop > 0) this.hitstopFrames = Math.max(this.hitstopFrames, hitstop);
    }
    this.chromaticAberration = Math.max(this.chromaticAberration, 0.75);
    this.pulseCamZoom(zoomBoost);
    if (barsFrames > 0) this.cinematicBarsTimer = Math.max(this.cinematicBarsTimer, barsFrames);
    this.cinematicCallout = {
      title,
      subtitle,
      color,
      timer: 56,
      maxTimer: 56,
    };
  }

  public setDynamicDifficulty(descentSpeedMult: number, blockDensityBoost: number): void {
    this.dynamicDescentSpeedMult = Math.max(1.0, Math.min(2.2, descentSpeedMult));
    this.dynamicBlockDensityBoost = Math.max(0, Math.min(0.28, blockDensityBoost));
  }

  public getMaxComboMultiplier(): number {
    return this.hasModule('QUA_OVERCLOCK') ? 16 : 12;
  }

  public getOverdriveMaxDuration(): number {
    const capTier = this.getRigUpgrades().capacitorTier || 0;
    return OVERDRIVE_DURATION_FRAMES + capTier * 24;
  }

  public addCamTrauma(amount: number): void {
    this.camTrauma = Math.max(0, Math.min(1, this.camTrauma + amount));
  }

  public pulseCamZoom(delta: number): void {
    this.camZoomImpulse = Math.max(-0.08, Math.min(0.12, this.camZoomImpulse + delta));
  }

  public getStyleMultiplier(): number {
    const map: Record<StyleRank, number> = {
      D: 1.0,
      C: 1.05,
      B: 1.12,
      A: 1.22,
      S: 1.38,
      SS: 1.65,
      SSS: 2.0,
    };
    return map[this.styleRank] || 1.0;
  }

  private computeStyleRank(pts: number): StyleRank {
    if (pts >= 850) return 'SSS';
    if (pts >= 620) return 'SS';
    if (pts >= 420) return 'S';
    if (pts >= 260) return 'A';
    if (pts >= 140) return 'B';
    if (pts >= 55) return 'C';
    return 'D';
  }

  private rankIndex(r: StyleRank): number {
    const order: StyleRank[] = ['D', 'C', 'B', 'A', 'S', 'SS', 'SSS'];
    return order.indexOf(r);
  }

  public addStyle(actionKey: string, basePts: number): void {
    if (this.finished || this.config.mode === 'DUEL') return;
    const isFresh = actionKey !== this.lastStyleAction;
    this.lastStyleAction = actionKey;
    const gain = Math.round(basePts * (isFresh ? 1.35 : 0.65));
    this.styleScore = Math.min(1000, this.styleScore + gain);
    this.styleDecayTimer = 165;

    const nextRank = this.computeStyleRank(this.styleScore);
    if (this.rankIndex(nextRank) > this.rankIndex(this.styleRank)) {
      this.styleRank = nextRank;
      if (this.rankIndex(nextRank) > this.rankIndex(this.peakStyleRank)) {
        this.peakStyleRank = nextRank;
      }
      if (this.rankIndex(nextRank) >= 2) {
        soundEngine.playStyleRankUp(nextRank);
        const rankCol =
          nextRank === 'SSS'
            ? '#F43F5E'
            : nextRank === 'SS'
              ? '#FACC15'
              : nextRank === 'S'
                ? '#F97316'
                : nextRank === 'A'
                  ? '#38BDF8'
                  : '#A3E635';
        this.fx.addFloatingText(
          this.px + 0.5,
          Math.max(1, this.py - 1.5),
          `RANGO ${nextRank}!`,
          `×${this.getStyleMultiplier().toFixed(2)} BOTÍN`,
          rankCol,
          1.25
        );
      }
    } else {
      this.styleRank = nextRank;
    }
  }

  public getArchetypeSynergies(): ArchetypeSynergyState[] {
    const defs: Record<Archetype, { label: string; d1: string; d2: string }> = {
      PIROLITICO: {
        label: 'Resonancia Pirolítica',
        d1: '2+: Detonaciones dañan escoria adyacente y encienden gas.',
        d2: '4+: Cadenas desatan onda expansiva térmica extra.',
      },
      BALISTICO: {
        label: 'Resonancia Balística',
        d1: '2+: -35% daño por caída y Slam más amplio.',
        d2: '4+: Slam inmune a caídas y perfora +1 fila extra.',
      },
      CUANTICO: {
        label: 'Resonancia Cuántica',
        d1: '2+: +1 alcance adicional de permuta (Q/E).',
        d2: '4+: Cada 8 permutas atrae una cápsula de O₂.',
      },
      PARASITO: {
        label: 'Resonancia Parasítica',
        d1: '2+: Cadenas ×3+ absorben +4% O₂ extra.',
        d2: '4+: Cadenas ×4+ recargan un artilugio gastado.',
      },
      SOBRECARGA: {
        label: 'Sobrecarga Abisal',
        d1: 'Potencia brutal con coste de riesgo.',
        d2: 'Máxima singularidad energética.',
      },
    };
    const counts: Partial<Record<Archetype, number>> = {};
    for (const m of this.modules) {
      const def = MODULES.find((x) => x.id === m.id);
      if (!def) continue;
      counts[def.archetype] = (counts[def.archetype] || 0) + 1;
    }
    const list: ArchetypeSynergyState[] = [];
    for (const arch of ['PIROLITICO', 'BALISTICO', 'CUANTICO', 'PARASITO'] as Archetype[]) {
      const count = counts[arch] || 0;
      if (count <= 0) continue;
      const tier: 0 | 1 | 2 = count >= 4 ? 2 : count >= 2 ? 1 : 0;
      const meta = defs[arch];
      list.push({
        archetype: arch,
        count,
        tier,
        label: meta.label,
        desc: tier >= 2 ? meta.d2 : meta.d1,
      });
    }
    return list;
  }

  public getSynergyTier(arch: Archetype): 0 | 1 | 2 {
    let count = 0;
    for (const m of this.modules) {
      const def = MODULES.find((x) => x.id === m.id);
      if (def?.archetype === arch) count++;
    }
    return count >= 4 ? 2 : count >= 2 ? 1 : 0;
  }

  public getUpcomingMilestones(): RadarMilestone[] {
    if (this.config.mode === 'DUEL') return [];
    const cur = Math.max(0, this.depthMeters);
    const horizon = cur + 550;
    const out: RadarMilestone[] = [];

    const nextSeal = Math.floor(cur / 100) * 100 + 100;
    if (nextSeal <= horizon) {
      out.push({ kind: 'SEAL', depth: nextSeal, label: 'Sello Sísmico', color: '#38BDF8' });
    }
    if ((this.config.mode === 'CAMPAIGN' || this.config.mode === 'ENDLESS') && this.nextBreachRow <= horizon) {
      out.push({ kind: 'BREACH', depth: this.nextBreachRow, label: 'Brecha Módulos', color: '#A3E635' });
    }
    const nextVault = Math.floor(cur / 360) * 360 + 360;
    if (nextVault <= horizon) {
      out.push({ kind: 'VAULT', depth: nextVault, label: 'Bóveda Tesoro', color: '#FACC15' });
    }
    if (this.config.mode === 'CAMPAIGN' && this.nextBifurcationRow <= horizon) {
      out.push({ kind: 'BIFURCATION', depth: this.nextBifurcationRow, label: 'Bifurcación', color: '#FB923C' });
    }
    if (this.config.mode === 'CAMPAIGN') {
      for (const st of ELEVATOR_STATIONS) {
        if (st.depth > cur && st.depth <= horizon) {
          out.push({
            kind: 'ELEVATOR',
            depth: st.depth,
            label: st.hidden ? 'Ascensor Oculto' : 'Estación Ascensor',
            color: '#FACC15',
          });
        }
      }
    }

    const bossThresholds =
      this.config.mode === 'TRIAL' && this.config.trialId === 'BOSS_RUSH'
        ? [120, 240, 360, 480, 600]
        : this.config.mode === 'CAMPAIGN'
          ? [600, 1250, 1900, 2550, 3200, 4450, 5000]
          : [];
    for (const bRow of bossThresholds) {
      if (!this.defeatedGuardians.has(bRow) && bRow > cur && bRow <= horizon) {
        out.push({ kind: 'GUARDIAN', depth: bRow, label: 'Guardián', color: '#F43F5E' });
        break;
      }
    }

    out.sort((a, b) => a.depth - b.depth);
    return out.slice(0, 4);
  }

  private emitDestruction(r: number, c: number, color: string, basePoints: number, kind: string, playerCaused = true): void {
    if (!playerCaused) return;
    this.recordMineralStats(kind, r);
    // Reveal any concealed adjacent Elevator Gate uncovered by drilling/blasting
    for (const [dr, dc] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ]) {
      const nc = c + dc;
      const nr = r + dr;
      if (nc < 0 || nc >= GRID_COLS || nr < 0) continue;
      const adj = this.getCell(nr, nc);
      if (adj.kind === 'ELEVATOR_GATE' && adj.elevatorHidden) {
        adj.elevatorHidden = false;
        this.addFloatingText(nc + 0.5, nr - 0.5, '¡COMPUERTA DE ASCENSOR HALLADA!', undefined, '#38BDF8', 1.15);
      }
    }
    this.comboCount += 1;
    this.checkFeverProgress('DRILL', 1);
    const baseWin = Math.max(96, 156 - this.comboCount * 2);
    const nextWindow = this.hasModule('QUA_OVERCLOCK')
      ? Math.round(baseWin * (this.hasModuleMk2('QUA_OVERCLOCK') ? 1.7 : 1.4))
      : baseWin;
    this.comboMaxTimerFrames = nextWindow;
    this.comboTimerFrames = nextWindow;

    const prevMult = this.comboMultiplier;
    const mult = Math.min(this.getMaxComboMultiplier(), 1 + Math.floor(this.comboCount / 2));
    this.comboMultiplier = mult;
    if (mult > this.maxComboMultiplier) {
      this.maxComboMultiplier = mult;
    }
    if (mult > prevMult) {
      if (mult === 3 || mult === 5 || mult === 8 || mult === 12 || mult === 16) {
        soundEngine.playComboTierUp(mult);
      }
      if (this.hasModuleMk2('QUA_OVERCLOCK')) {
        this.oxygen = Math.min(this.maxOxygen, this.oxygen + 6);
      }
    }

    const overdriveMult = this.overdriveTimer > 0 ? 1.5 : 1;
    const prismRelicMult = this.hasRelic('REL_GLASS_CANNON') ? 1.35 : 1;
    const styleMult = this.getStyleMultiplier();
    const feverMult = this.activeFever?.type === 'GOLD_RUSH' ? 1.5 : 1;
    const pts = Math.round(basePoints * mult * overdriveMult * prismRelicMult * styleMult * feverMult);
    this.score += pts;
    this.addOverdrive(0.8 + Math.min(1.5, Math.floor(mult / 3) * 0.5));
    this.addResonance(0.65);

    if (this.hasModule('PAR_BIO_FILTER')) {
      this.bioFilterBlockCount++;
      const cycle = this.hasModuleMk2('PAR_BIO_FILTER') ? 12 : 15;
      if (this.bioFilterBlockCount >= cycle) {
        this.bioFilterBlockCount = 0;
        const heal = this.hasModuleMk2('PAR_BIO_FILTER') ? 8 : 5;
        this.oxygen = Math.min(this.maxOxygen, this.oxygen + heal);
        if (this.hasModuleMk2('PAR_BIO_FILTER')) this.addIsotopes(4);
        this.addFloatingText(this.px + 0.5, this.py - 1.1, `+${heal}% BIO-FILTRO`, undefined, '#A3E635');
      }
    }

    // Small material drop chance on general mining
    const magTier = this.getRigUpgrades().magnetTier || 0;
    const dropBonus = magTier >= 5 ? 0.04 : magTier >= 4 ? 0.025 : 0;
    if (kind === 'CRYSTAL' && this.rng.next() < 0.22 + dropBonus) this.addMaterial('cuarzo', 1);
    else if (kind === 'CONDUCTOR' && this.rng.next() < 0.35 + dropBonus) this.addMaterial('titanio', 1);
    else if (kind === 'PHASE' && this.rng.next() < 0.28 + dropBonus) this.addMaterial('eter', 1);
    else if (r >= 2500 && this.rng.next() < 0.09 + dropBonus) this.addMaterial('alabastro', 1);
    else if (this.rng.next() < 0.025 + dropBonus) this.addMaterial('ferrita', 1);

    this.fx.addFloatingText(
      c + 0.5 + (Math.random() - 0.5) * 0.25,
      r + 0.25,
      `+${pts}`,
      mult >= 2 ? `COMBO ×${mult}` : undefined,
      mult >= 5 ? '#FACC15' : mult >= 3 ? '#38BDF8' : color,
      Math.min(1.5, 0.95 + mult * 0.06)
    );
    this.fx.spawnCellularBurst(c + 0.5, r + 0.5, 'SAND', color, mult >= 3 ? 6 : 4, 0.09);
    this.fx.spawnBlockShatter(r, c, color, kind, mult);

    this.destructionEvents.push({
      id: ++this.destructionSeq,
      r,
      c,
      color,
      basePoints,
      kind,
    });
    if (this.destructionEvents.length > 72) {
      this.destructionEvents.shift();
    }
  }

  private recordMineralStats(rawKind: string, row: number): void {
    const known = new Set([
      'SLAG',
      'CRYSTAL',
      'CONDUCTOR',
      'PHASE',
      'OXYGEN',
      'GEODE',
      'CRYO_VENT',
      'MAGMA_NODE',
      'GRAVEL',
      'BOUNCE_PAD',
      'RESONANCE_VEIN',
      'SUPPORT_BEAM',
      'GAS_POCKET',
      'ACID_VAT',
      'GRAV_WELL',
      'SHOCK_MINE',
      'TREASURE_CACHE',
      'ARTIFACT_POD',
      'HEAVY_ORE',
      'PRISM_CORE',
      'PYRITE_CHARGE',
      'POROUS_SPONGE',
      'MAGNET_COIL',
      'CRYO_SLAG',
      'SEISMIC_BELL',
      'BIO_SPORE',
    ]);
    const normKind = known.has(rawKind) ? rawKind : 'SOLID';
    const prev = this.runMineralStats[normKind];
    const nextCount = (prev?.destroyed || 0) + 1;
    this.runMineralStats[normKind] = {
      destroyed: nextCount,
      deepestRow: Math.max(prev?.deepestRow || 0, Math.max(0, row)),
    };

    if (this.playerActionsInRun <= 0) return;

    if (normKind === 'SOLID' && nextCount >= 40) {
      this.unlockLoreFragment('LORE_02_VETA_ROJA');
    } else if (normKind === 'SLAG' && nextCount >= 12) {
      this.unlockLoreFragment('LORE_03_ESCORIA');
    } else if (normKind === 'CRYSTAL' && nextCount >= 6) {
      this.unlockLoreFragment('LORE_05_CRISTAL');
    } else if (normKind === 'CONDUCTOR' && nextCount >= 4) {
      this.unlockLoreFragment('LORE_07_CONDUCTOR');
    } else if (normKind === 'PHASE' && nextCount >= 5) {
      this.unlockLoreFragment('LORE_09_FASE');
    } else if ((normKind === 'GRAVEL' || normKind === 'BOUNCE_PAD') && nextCount >= 8) {
      this.unlockLoreFragment('LORE_11_GRAVA');
    } else if ((normKind === 'GAS_POCKET' || normKind === 'ACID_VAT') && nextCount >= 3) {
      this.unlockLoreFragment('LORE_12_QUIMICA');
    } else if (normKind === 'TREASURE_CACHE' && nextCount >= 1) {
      this.unlockLoreFragment('LORE_13_BOVEDAS');
    } else if (normKind === 'PRISM_CORE' && nextCount >= 2) {
      this.unlockLoreFragment('LORE_25_PRISMA_MEMORIA');
    } else if (normKind === 'HEAVY_ORE' && nextCount >= 8 && row >= 150) {
      this.unlockLoreFragment('LORE_26_VORONIN_CAJA');
    } else if (normKind === 'MAGNET_COIL' && nextCount >= 3) {
      this.unlockLoreFragment('LORE_27_BOBINAS_1974');
    } else if (normKind === 'SEISMIC_BELL' && nextCount >= 2) {
      this.unlockLoreFragment('LORE_29_CAMPANA_OCULTA');
    } else if (normKind === 'BIO_SPORE' && nextCount >= 4) {
      this.unlockLoreFragment('LORE_30_SPORAS_VIVAS');
    }
  }

  private unlockLoreFragment(id: string): void {
    if (this.playerActionsInRun <= 0 && this.maxDepthReached < 25) return;
    if (this.discoveredLore.has(id)) return;
    this.discoveredLore.add(id);
    const def = LORE_FRAGMENTS.find((f) => f.id === id);
    if (def) {
      soundEngine.playSeismicSeal();
      this.addFloatingText(4.5, Math.max(2, this.py - 1.6), 'REGISTRO RECUPERADO', def.title.toUpperCase(), '#C084FC');
    }
  }

  public getEffectiveMoveSpeedMult(): number {
    const upg = this.getRigUpgrades();
    const lvlBonus = Math.min(0.12, Math.max(0, this.getRigLevel() - 1) * 0.01);
    const ddaTempoBonus = 1 + (this.dynamicDescentSpeedMult - 1) * 0.25;
    const odMult = this.overdriveTimer > 0 ? 1.15 : 1;
    return this.getChassisDef().moveSpeedMult * (1 + upg.thrusterTier * 0.05 + lvlBonus) * ddaTempoBonus * odMult;
  }

  public enableCoopPartner(chassis: ChassisId, label = 'P2'): void {
    const startRow = Math.max(0, this.gridRow);
    const p1Col = Math.max(0, Math.min(GRID_COLS - 1, this.gridCol));
    let spawnCol = p1Col + 2 < GRID_COLS - 1 ? p1Col + 2 : Math.max(1, p1Col - 2);
    if (spawnCol === p1Col) spawnCol = p1Col > 2 ? p1Col - 1 : p1Col + 1;

    this.setCell(startRow, spawnCol, makeEmptyCell());
    if (startRow > 0) this.setCell(startRow - 1, spawnCol, makeEmptyCell());
    if (this.getCell(startRow + 1, spawnCol).state === 'EMPTY') {
      const floor = makeEmptyCell();
      floor.state = 'SOLID';
      floor.kind = 'SOLID';
      floor.color = 0;
      this.setCell(startRow + 1, spawnCol, floor);
    }

    const chDef = CHASSIS_LIST.find((c) => c.id === chassis) || CHASSIS_LIST[0];
    this.coopPartner = {
      px: spawnCol,
      py: startRow + 1,
      vx: 0,
      vy: 0,
      gridCol: spawnCol,
      gridRow: startRow,
      targetCol: spawnCol,
      targetRow: startRow,
      facing: spawnCol >= p1Col ? -1 : 1,
      aimDir: 'DOWN',
      chassis,
      label,
      oxygen: chDef.maxOxygen,
      maxOxygen: chDef.maxOxygen,
      state: 'idle',
      downedTimer: 0,
      invulnTimer: 45,
      hurtFlashTimer: 0,
      dashCooldown: 0,
      dashTimer: 0,
      tetherCooldown: 0,
      drillCooldown: 0,
      coyoteTimer: 0,
      coyoteCellPos: null,
      reviveProgress: 0,
      climbStamina: 100,
      climbStaminaDelay: 0,
      isClimbing: false,
      slamDiving: false,
      actionPose: null,
      actionPoseTimer: 0,
      drills: 0,
      rescues: 0,
      swaps: 0,
      activeBeam: null,
    };
  }

  public respawnForTimedMode(): void {
    this.finished = false;
    this.summary = null;
    this.p1DownedTimer = 0;
    this.p1ReviveProgress = 0;
    this.coyoteCrushTimer = 0;
    this.coyoteCrushCellPos = null;
    this.invulnTimer = 90;
    this.oxygen = Math.max(75, Math.round(this.maxOxygen * 0.8));
    this.inLastBreath = false;
    this.lastBreathTimer = 0;
    const pr = Math.max(0, Math.floor(this.py - 0.45));
    const pc = Math.max(1, Math.min(GRID_COLS - 2, this.gridCol));
    for (let rr = Math.max(0, pr - 2); rr <= pr; rr++) {
      const c = this.getCell(rr, pc);
      if (c.state === 'FALLING' || c.state !== 'EMPTY') {
        this.setCell(rr, pc, makeEmptyCell());
      }
    }
    this.recomputeClustersAndSupport();
    this.addFloatingText(this.px + 0.5, this.py - 1.2, 'REAPARICIÓN TÁCTICA', '+80% O₂', '#38BDF8');
  }

  private downPartner(cause: 'APLASTAMIENTO' | 'ASFIXIA'): void {
    const pt = this.coopPartner;
    if (!pt || this.finished) return;
    pt.coyoteTimer = 0;
    pt.coyoteCellPos = null;
    pt.reviveProgress = 0;
    if (this.p1DownedTimer > 0) {
      this.coopDownedFinalizing = true;
      this.triggerDeath(cause);
      this.coopDownedFinalizing = false;
      return;
    }
    pt.state = 'downed';
    pt.downedTimer = 1080;
    pt.hurtFlashTimer = 16;
    const pCol = Math.max(0, Math.min(GRID_COLS - 1, Math.round(pt.px)));
    soundEngine.playFallImpact(0.95, pCol);
    const title = cause === 'ASFIXIA' ? `¡${pt.label} SIN O₂!` : `¡${pt.label} APLASTADO!`;
    this.addFloatingText(pt.px + 0.5, pt.py - 1.2, title, 'ACÉRCATE 1.5s (18s)', '#F43F5E');
  }

  public drillCellForPartner(r: number, c: number, partner: CoopPartnerState): boolean {
    if (r < this.minPrunedRow || c < 0 || c >= GRID_COLS) return false;
    if (partner.drillCooldown > 0) return false;
    const target = this.getCell(r, c);
    if (
      target.state === 'EMPTY' ||
      target.state === 'DETONATING' ||
      target.state === 'IGNITING' ||
      target.kind === 'RIVET' ||
      target.kind === 'MONOLITH' ||
      target.kind === 'PHASE_KEY' ||
      target.kind === 'ELEVATOR_GATE' ||
      target.kind === 'BREACH_SEAL' ||
      target.kind === 'BIFURCATION_SEAL'
    ) {
      return false;
    }

    // Co-op mutual vertical leash: partner cannot dig further down when 5+ rows ahead of P1
    const ptRow = Math.max(0, Math.floor(partner.py - 0.45));
    const p1Row = Math.max(0, Math.floor(this.py - 0.45));
    if (this.p1DownedTimer === 0 && r > ptRow && ptRow - p1Row >= 5) {
      if (this.frameCount % 45 === 0) {
        soundEngine.playThermalDud();
        this.addFloatingText(partner.px + 0.5, partner.py - 1.2, `${partner.label} ESPERANDO`, 'LÍMITE 5m', '#FACC15');
      }
      return false;
    }

    if (target.kind === 'OXYGEN') {
      const ptDef = CHASSIS_LIST.find((ch) => ch.id === partner.chassis) || CHASSIS_LIST[0];
      const heal = 16 + (ptDef.o2CapsuleBonus ?? 0);
      this.setCell(r, c, makeEmptyCell());
      partner.drillCooldown = 10;
      partner.oxygen = Math.min(partner.maxOxygen, partner.oxygen + heal);
      const sharedHeal = Math.round(heal * 0.6);
      this.oxygen = Math.min(this.maxOxygen, this.oxygen + sharedHeal);
      soundEngine.playOxygenPickup();
      this.addFloatingText(c + 0.5, r, `+${heal}% O₂ (${partner.label})`, `+${sharedHeal}% P1`, '#38BDF8');
      this.recomputeClustersAndSupport();
      return true;
    }

    partner.drillCooldown = 12;

    // Real hazard interactions — reckless drilling hurts partner O2 and triggers real hazards
    if (target.kind === 'MAGMA_NODE' || target.kind === 'GAS_POCKET' || target.kind === 'ACID_VAT' || target.kind === 'SHOCK_MINE') {
      if (target.kind === 'MAGMA_NODE') this.triggerMagmaNode(r, c);
      else if (target.kind === 'GAS_POCKET') this.triggerGasPocket(r, c);
      else if (target.kind === 'ACID_VAT') this.triggerAcidMelt(r, c);
      else this.disarmShockMine(r, c);

      if (target.kind !== 'SHOCK_MINE') {
        partner.oxygen = Math.max(0, partner.oxygen - 12);
        partner.hurtFlashTimer = 14;
        this.addFloatingText(partner.px + 0.5, partner.py - 1.1, `-12% O₂ (${partner.label})`, '¡PELIGRO!', '#FB7185');
        if (partner.oxygen <= 0) {
          this.downPartner('ASFIXIA');
        }
      }
      this.recomputeClustersAndSupport();
      return true;
    }

    // Hard rock / SLAG / BEDROCK O2 penalty (matching P1 rules)
    if (target.kind === 'BEDROCK') {
      if (!target.maxHp) target.maxHp = 14;
      partner.oxygen = Math.max(0, partner.oxygen - 2);
      partner.hurtFlashTimer = 4;
    } else if (target.kind === 'SLAG' || target.kind === 'CRYO_SLAG' || target.kind === 'HEAVY_ORE') {
      partner.oxygen = Math.max(0, partner.oxygen - 4);
      partner.hurtFlashTimer = 6;
    } else {
      partner.oxygen = Math.max(0, partner.oxygen - 0.8);
    }

    if (partner.oxygen <= 0) {
      soundEngine.playThermalDud();
      this.downPartner('ASFIXIA');
      return true;
    }

    target.hp = Math.max(0, (target.hp || 1) - 1);
    target.hitFlash = 5;
    if (target.hp <= 0) {
      const stratum = this.getStratumForRow(r);
      const col = stratum.blockColors[Math.max(0, target.color || 0) % stratum.blockColors.length] || '#EE4E34';
      this.recordMineralStats(target.kind || 'SOLID', r);
      this.setCell(r, c, makeEmptyCell());
      this.score += 10;
      this.emitDestruction(r, c, col, 20, target.kind || 'SOLID');
      soundEngine.playDrill(false, 1);
      this.recomputeClustersAndSupport();
      this.checkIgnitions(1);
    } else {
      soundEngine.playDrill(true, 1);
      this.spawnParticles(c + 0.5, r + 0.5, target.kind === 'SLAG' ? '#F97316' : '#FACC15', 4);
    }
    return true;
  }

  private trySwapCellsForPartner(r1: number, c1: number, dx: -1 | 0 | 1, dy: -1 | 0 | 1): boolean {
    const r2 = r1 + dy;
    const c2 = c1 + dx;
    if (r1 < this.minPrunedRow || r2 < this.minPrunedRow || c1 < 0 || c1 >= GRID_COLS || c2 < 0 || c2 >= GRID_COLS) {
      return false;
    }
    const cell1 = this.getCell(r1, c1);
    const cell2 = this.getCell(r2, c2);
    if (
      cell1.state === 'IGNITING' ||
      cell1.state === 'DETONATING' ||
      cell1.state === 'FALLING' ||
      cell2.state === 'IGNITING' ||
      cell2.state === 'DETONATING' ||
      cell2.state === 'FALLING'
    ) {
      return false;
    }
    if (!isSwappableKind(cell1.kind) || !isSwappableKind(cell2.kind)) return false;
    if (cell1.state === 'EMPTY' && cell2.state === 'EMPTY') return false;

    this.setCell(r1, c1, { ...cell2, swapFromRow: r2, swapFromCol: c2, swapProgress: 0, state: cell2.state === 'EMPTY' ? 'EMPTY' : 'SWAPPING' });
    this.setCell(r2, c2, { ...cell1, swapFromRow: r1, swapFromCol: c1, swapProgress: 0, state: cell1.state === 'EMPTY' ? 'EMPTY' : 'SWAPPING' });
    soundEngine.playSwap(c1);
    this.recomputeClustersAndSupport();
    this.checkIgnitions(1);
    return true;
  }

  public stepCoopPartner(input: InputState, cellAction?: PartnerCellAction): void {
    const pt = this.coopPartner;
    if (!pt || this.finished) return;

    if (pt.invulnTimer > 0) pt.invulnTimer--;
    if (pt.hurtFlashTimer > 0) pt.hurtFlashTimer--;
    if (pt.dashCooldown > 0) pt.dashCooldown--;
    if (pt.dashTimer > 0) pt.dashTimer--;
    if (pt.tetherCooldown > 0) pt.tetherCooldown--;
    if (pt.drillCooldown > 0) pt.drillCooldown--;
    if (pt.climbStaminaDelay > 0) {
      pt.climbStaminaDelay--;
    } else if (pt.climbStamina < 100) {
      pt.climbStamina = Math.min(100, pt.climbStamina + 0.35);
    }
    if (pt.actionPoseTimer > 0) {
      pt.actionPoseTimer--;
      if (pt.actionPoseTimer <= 0) pt.actionPose = null;
    }
    if (pt.activeBeam) {
      pt.activeBeam.life--;
      if (pt.activeBeam.life <= 0) pt.activeBeam = null;
    }

    // Downed stasis & mutual 1.5s proximity rescue checks
    if (pt.state === 'downed') {
      pt.downedTimer--;
      const distToP1 = Math.hypot(pt.px - this.px, pt.py - this.py);
      if (this.p1DownedTimer === 0 && distToP1 <= 2.4) {
        pt.reviveProgress++;
        if (pt.reviveProgress >= 90) {
          pt.state = 'idle';
          pt.downedTimer = 0;
          pt.reviveProgress = 0;
          pt.coyoteTimer = 0;
          pt.coyoteCellPos = null;
          pt.oxygen = Math.max(pt.oxygen, Math.round(pt.maxOxygen * 0.5));
          pt.invulnTimer = 75;
          this.coopRescueCount++;
          soundEngine.playParry();
          this.addFloatingText(pt.px + 0.5, pt.py - 1.2, `¡${pt.label} REANIMADO!`, '+50% O₂', '#A3E635');
          return;
        }
      } else {
        pt.reviveProgress = Math.max(0, pt.reviveProgress - 2);
      }
      if (pt.downedTimer <= 0 || this.p1DownedTimer > 0) {
        this.coopDownedFinalizing = true;
        this.triggerDeath('APLASTAMIENTO');
        this.coopDownedFinalizing = false;
      }
      return;
    }

    // Check if P1 is downed and P2 holds proximity for 1.5s (90 frames) to revive P1
    if (this.p1DownedTimer > 0) {
      const distToP1 = Math.hypot(pt.px - this.px, pt.py - this.py);
      if (distToP1 <= 2.4) {
        this.p1ReviveProgress++;
        if (this.p1ReviveProgress >= 90) {
          this.p1DownedTimer = 0;
          this.p1ReviveProgress = 0;
          this.oxygen = Math.max(this.oxygen, Math.round(this.maxOxygen * 0.5));
          this.invulnTimer = 75;
          pt.rescues++;
          this.coopRescueCount++;
          soundEngine.playParry();
          this.addFloatingText(this.px + 0.5, this.py - 1.2, '¡P1 REANIMADO!', '+50% O₂', '#A3E635');
        }
      } else {
        this.p1ReviveProgress = Math.max(0, this.p1ReviveProgress - 2);
      }
    } else {
      this.p1ReviveProgress = 0;
    }

    // Coyote Crush window countdown for partner (single falling block overhead)
    if (pt.coyoteTimer > 0) {
      if (pt.coyoteCellPos) {
        const cCell = this.getCell(pt.coyoteCellPos.r, pt.coyoteCellPos.c);
        const stack = this.countStackedFallingMassAbove(pt.coyoteCellPos.r, pt.coyoteCellPos.c);
        const ptRowCheck = Math.max(0, Math.floor(pt.py - 0.45));
        if (stack >= 2) {
          this.setCell(pt.coyoteCellPos.r, pt.coyoteCellPos.c, makeEmptyCell());
          this.recomputeClustersAndSupport();
          this.downPartner('APLASTAMIENTO');
          return;
        }
        if (
          !this.isLethalFallingBlock(cCell) ||
          Math.abs(pt.px - pt.coyoteCellPos.c) >= 0.45 ||
          ptRowCheck > pt.coyoteCellPos.r + 1
        ) {
          pt.coyoteTimer = 0;
          pt.coyoteCellPos = null;
        } else {
          pt.coyoteTimer--;
          if (pt.coyoteTimer <= 0) {
            this.setCell(pt.coyoteCellPos.r, pt.coyoteCellPos.c, makeEmptyCell());
            this.recomputeClustersAndSupport();
            this.downPartner('APLASTAMIENTO');
            return;
          }
        }
      } else {
        pt.coyoteTimer = 0;
      }
    }

    // Partner oxygen drain (paused during tutorial / overdrive)
    if (this.tutorialStep === 0 && this.overdriveTimer <= 0) {
      const stratum = this.getStratumForRow(Math.floor(pt.py));
      const pRowNow = Math.max(0, Math.floor(pt.py - 0.45));
      const pColNow = Math.max(0, Math.min(GRID_COLS - 1, Math.round(pt.px)));
      const inWater = this.fluids
        ? this.fluids.sampleAtWorld(pColNow + 0.5, pRowNow + 0.5).kind === F_WATER &&
          this.fluids.sampleAtWorld(pColNow + 0.5, pRowNow + 0.5).density > 0.25
        : false;
      const drainMult = inWater ? 2.4 : 0.92;
      pt.oxygen = Math.max(0, pt.oxygen - stratum.oxygenDrain * drainMult * DT);
      if (pt.oxygen <= 0) {
        this.downPartner('ASFIXIA');
        return;
      }
    }

    const ptDef = CHASSIS_LIST.find((c) => c.id === pt.chassis) || CHASSIS_LIST[0];
    const phasesIgniting = ptDef.phasesThroughIgniting;

    // Collect O2 capsule if standing on one
    const curR = Math.max(0, Math.floor(pt.py - 0.45));
    const curC = Math.max(0, Math.min(GRID_COLS - 1, Math.round(pt.px)));
    const curCell = this.getCell(curR, curC);
    if (curCell.kind === 'OXYGEN' && curCell.state !== 'EMPTY') {
      this.setCell(curR, curC, makeEmptyCell());
      const heal = 16 + (ptDef.o2CapsuleBonus ?? 0);
      pt.oxygen = Math.min(pt.maxOxygen, pt.oxygen + heal);
      const sharedHeal = Math.round(heal * 0.6);
      this.oxygen = Math.min(this.maxOxygen, this.oxygen + sharedHeal);
      soundEngine.playOxygenPickup();
      this.addFloatingText(curC + 0.5, curR, `+${heal}% O₂ (${pt.label})`, `+${sharedHeal}% P1`, '#38BDF8');
      this.recomputeClustersAndSupport();
    }

    // Handle direct cellAction (from Guest touch or Bot AI)
    if (cellAction) {
      if (cellAction.type === 'PARRY') {
        if (pt.coyoteTimer > 0 && pt.coyoteCellPos) {
          const { r: cr, c: cc } = pt.coyoteCellPos;
          const blk = this.getCell(cr, cc);
          const stack = this.countStackedFallingMassAbove(cr, cc);
          if (this.isLethalFallingBlock(blk) && stack === 1) {
            this.setCell(cr, cc, makeEmptyCell());
            pt.coyoteTimer = 0;
            pt.coyoteCellPos = null;
            pt.invulnTimer = Math.max(pt.invulnTimer, 10);
            pt.actionPose = 'PARRY_SLASH';
            pt.actionPoseTimer = 10;
            this.parries++;
            soundEngine.playParry();
            this.fx.spawnParrySlash(cc + 0.5, cr + 0.5, pt.facing);
            this.addFloatingText(cc + 0.5, cr, `PARRY ${pt.label}!`, undefined, '#22D3EE');
            this.recomputeClustersAndSupport();
          }
        }
      } else if (cellAction.type === 'DETONATE') {
        if (cellAction.r !== undefined && cellAction.c !== undefined) {
          this.detonateConnectedGroup(cellAction.r, cellAction.c);
        } else {
          this.forceDetonateAll();
        }
      } else if (cellAction.type === 'DRILL_AT') {
        if (
          Math.abs(cellAction.r - curR) + Math.abs(cellAction.c - curC) <= 2 &&
          this.drillCellForPartner(cellAction.r, cellAction.c, pt)
        ) {
          pt.drills++;
          pt.actionPose = 'DRILL_STRIKE';
          pt.actionPoseTimer = 8;
        }
      } else if (cellAction.type === 'SWAP_AT') {
        if (
          Math.hypot(cellAction.c - curC, cellAction.r - curR) <= 4.5 &&
          this.trySwapCellsForPartner(cellAction.r, cellAction.c, cellAction.dx, cellAction.dy)
        ) {
          pt.swaps++;
          pt.actionPose = 'SWAP_CAST';
          pt.actionPoseTimer = 8;
        }
      } else if (cellAction.type === 'TETHER_AT' && pt.tetherCooldown === 0 && pt.climbStamina >= 20) {
        const { r: tr, c: tc, mode } = cellAction;
        const p1RowNow = Math.max(0, Math.floor(this.py - 0.45));
        if (Math.hypot(tc - curC, tr - curR) <= 5.5 && tr >= this.minPrunedRow && tc >= 0 && tc < GRID_COLS) {
          const destR =
            mode === 'ZIP_ONTOP' && isPassableForPlayer(this.getCell(tr - 1, tc), phasesIgniting)
              ? tr - 1
              : isPassableForPlayer(this.getCell(tr, tc), phasesIgniting)
                ? tr
                : curR;
          const destC = destR !== curR || tc !== curC ? tc : curC;
          const violatesLeash = this.p1DownedTimer === 0 && destR - p1RowNow > 5;
          if (!violatesLeash && isPassableForPlayer(this.getCell(destR, destC), phasesIgniting)) {
            pt.tetherCooldown = 120;
            pt.climbStamina = Math.max(0, pt.climbStamina - 24);
            pt.climbStaminaDelay = 55;
            pt.activeBeam = {
              fromX: pt.px + 0.5,
              fromY: pt.py - 0.5,
              toX: tc + 0.5,
              toY: tr + 0.5,
              color: '#22D3EE',
              life: 14,
            };
            pt.px = destC;
            pt.py = destR + 1;
            pt.targetCol = destC;
            pt.targetRow = destR;
            pt.gridCol = destC;
            pt.gridRow = destR;
            pt.actionPose = 'GRAPPLE_REEL';
            pt.actionPoseTimer = 12;
            soundEngine.playClimb();
          }
        }
      } else if (cellAction.type === 'DASH' && pt.dashCooldown === 0) {
        input = { ...input, left: cellAction.dir < 0, right: cellAction.dir > 0, dashPressed: true };
      }
    }

    // Horizontal movement, 1-block climb & Dash
    const moveDir: -1 | 0 | 1 = input.left && !input.right ? -1 : input.right && !input.left ? 1 : 0;
    if (moveDir !== 0) pt.facing = moveDir;

    if (input.dashPressed && pt.dashCooldown === 0) {
      const dDir = moveDir !== 0 ? moveDir : pt.facing;
      let destC = curC;
      for (let step = 1; step <= 2; step++) {
        const nc = curC + dDir * step;
        if (nc >= 0 && nc < GRID_COLS && isPassableForPlayer(this.getCell(curR, nc), phasesIgniting)) {
          destC = nc;
        } else {
          break;
        }
      }
      if (destC !== curC) {
        pt.targetCol = destC;
        pt.gridCol = destC;
        pt.px = destC;
        pt.dashCooldown = DASH_COOLDOWN_FRAMES;
        pt.dashTimer = 10;
        pt.invulnTimer = Math.max(pt.invulnTimer, 10);
        pt.actionPose = 'DASH';
        pt.actionPoseTimer = 10;
        soundEngine.playDash();
      }
    } else if (moveDir !== 0) {
      const nextC = pt.targetCol + moveDir;
      if (Math.abs(pt.px - pt.targetCol) <= 0.18 && nextC >= 0 && nextC < GRID_COLS) {
        if (isPassableForPlayer(this.getCell(curR, nextC), phasesIgniting)) {
          pt.targetCol = nextC;
          pt.gridCol = nextC;
        } else if (
          !input.drillPressed &&
          curR > 0 &&
          isPassableForPlayer(this.getCell(curR - 1, curC), phasesIgniting) &&
          isPassableForPlayer(this.getCell(curR - 1, nextC), phasesIgniting)
        ) {
          pt.targetCol = nextC;
          pt.gridCol = nextC;
          pt.targetRow = curR - 1;
          pt.gridRow = curR - 1;
          pt.py = curR;
          pt.isClimbing = true;
        }
      }
    }

    // Smooth horizontal lerp
    const diffX = pt.targetCol - pt.px;
    const stepX = PLAYER_SPEED_CELLS_PER_SEC * ptDef.moveSpeedMult * DT;
    if (Math.abs(diffX) <= stepX) {
      pt.px = pt.targetCol;
      pt.vx = 0;
    } else {
      pt.px += Math.sign(diffX) * stepX;
      pt.vx = Math.sign(diffX) * stepX;
    }

    // Partner Drill, Swap, Detonate
    if (input.drillPressed) {
      const sideCol = Math.max(0, Math.min(GRID_COLS - 1, curC + moveDir));
      const drillSide = !input.up && !input.down && moveDir !== 0 && this.getCell(curR, sideCol).state !== 'EMPTY';
      const dRow = input.up ? curR - 1 : drillSide ? curR : curR + 1;
      const dCol = input.up ? curC : input.down ? curC : drillSide ? sideCol : curC;
      if (this.drillCellForPartner(dRow, dCol, pt)) {
        pt.drills++;
        pt.actionPose = 'DRILL_STRIKE';
        pt.actionPoseTimer = 8;
      }
    }
    if (input.swapLeftPressed) {
      if (
        this.trySwapCellsForPartner(curR + 1, curC, -1, 0) ||
        this.trySwapCellsForPartner(curR, curC + pt.facing, -1, 0)
      ) {
        pt.swaps++;
        pt.actionPose = 'SWAP_CAST';
        pt.actionPoseTimer = 8;
      }
    }
    if (input.swapRightPressed) {
      if (
        this.trySwapCellsForPartner(curR + 1, curC, 1, 0) ||
        this.trySwapCellsForPartner(curR, curC + pt.facing, 1, 0)
      ) {
        pt.swaps++;
        pt.actionPose = 'SWAP_CAST';
        pt.actionPoseTimer = 8;
      }
    }
    if (input.detonatePressed) {
      this.forceDetonateAll();
    }

    // Gravity for partner
    const supportR = Math.floor(pt.py + 1e-4);
    const hasSupport = !isPassableForPlayer(this.getCell(supportR, pt.targetCol), phasesIgniting);
    if (!hasSupport) {
      pt.state = 'falling';
      pt.isClimbing = false;
      pt.slamDiving = Boolean(input.slamHeld);
      const maxFall = pt.slamDiving ? FALL_SPEED_SLAM : FALL_SPEED_NORMAL;
      pt.vy = Math.min(maxFall, pt.vy + 26 * DT);
      pt.py += pt.vy * DT;
      const landingFloor = Math.floor(pt.py);
      if (!isPassableForPlayer(this.getCell(landingFloor, pt.targetCol), phasesIgniting)) {
        pt.py = landingFloor;
        pt.vy = 0;
        pt.state = 'idle';
        pt.slamDiving = false;
      }
    } else {
      pt.vy = 0;
      pt.isClimbing = false;
      pt.state = Math.abs(pt.vx) > 0.01 ? 'moving' : 'idle';
    }
    pt.gridRow = Math.max(0, Math.floor(pt.py - 0.45));
    pt.targetRow = pt.gridRow;

    // Overhead parry / coyote crush check on partner
    const checkR = pt.gridRow;
    const checkC = pt.gridCol;
    const headAbove = this.getCell(checkR - 1, checkC);
    const headInside = this.getCell(checkR, checkC);
    const crushingCell = this.isLethalFallingBlock(headInside)
      ? { r: checkR, c: checkC, cell: headInside }
      : this.isLethalFallingBlock(headAbove) && (headAbove.fallOffset || 0) > 0.45
        ? { r: checkR - 1, c: checkC, cell: headAbove }
        : null;

    if (crushingCell && pt.invulnTimer === 0) {
      const stack = this.countStackedFallingMassAbove(crushingCell.r, crushingCell.c);
      if (stack >= 2) {
        this.setCell(crushingCell.r, crushingCell.c, makeEmptyCell());
        this.recomputeClustersAndSupport();
        this.downPartner('APLASTAMIENTO');
      } else if (pt.coyoteTimer > 0 && input.up && stack === 1) {
        this.setCell(crushingCell.r, crushingCell.c, makeEmptyCell());
        pt.coyoteTimer = 0;
        pt.coyoteCellPos = null;
        pt.invulnTimer = 8;
        pt.actionPose = 'PARRY_SLASH';
        pt.actionPoseTimer = 10;
        this.parries++;
        soundEngine.playParry();
        this.fx.spawnParrySlash(checkC + 0.5, crushingCell.r + 0.5, pt.facing);
        this.addFloatingText(checkC + 0.5, crushingCell.r, `PARRY ${pt.label}!`, undefined, '#22D3EE');
        this.recomputeClustersAndSupport();
      } else if (pt.coyoteTimer === 0) {
        pt.coyoteTimer = this.getEffectiveParryFrames();
        pt.coyoteCellPos = { r: crushingCell.r, c: crushingCell.c };
        crushingCell.cell.crushWarnFrames = Math.max(crushingCell.cell.crushWarnFrames || 0, pt.coyoteTimer);
        soundEngine.playParryTension();
      }
    }
  }

  public getEffectiveParryFrames(): number {
    let frames = COYOTE_CRUSH_FRAMES;
    if (this.hasModule('QUA_FLUX')) {
      frames += this.hasModuleMk2('QUA_FLUX') ? 3 : 2;
    }
    frames += Math.floor(this.getRigUpgrades().armorTier / 2);
    if (this.hasRelic('REL_PARRY_LENS')) frames += 2;
    return Math.min(12, Math.max(COYOTE_CRUSH_FRAMES, frames));
  }

  public countStackedFallingMassAbove(r: number, c: number): number {
    let count = 0;
    for (let rr = r; rr >= this.minPrunedRow; rr--) {
      const cell = this.getCell(rr, c);
      if (!this.isLethalFallingBlock(cell)) break;
      count++;
    }
    return count;
  }

  public hasModule(id: string): boolean {
    return this.modules.some((m) => m.id === id);
  }

  public hasModuleMk2(id: string): boolean {
    return this.modules.some((m) => m.id === id && m.mk2);
  }

  public hasOvercharge(id: string): boolean {
    return this.overcharges.includes(id);
  }

  public getStratumForRow(row: number): StratumPalette {
    if (this.config.mode === 'ENDLESS' && row >= 5000) {
      const cycle = Math.floor((row - 5000) / 625) % STRATA.length;
      return STRATA[cycle];
    }
    for (const s of STRATA) {
      if (row >= s.depthStart && row < s.depthEnd) return s;
    }
    return STRATA[STRATA.length - 1];
  }

  public getCurrentWobbleFrames(row: number): number {
    const stratum = this.getStratumForRow(row);
    let sec = stratum.wobbleSeconds;
    if (this.config.mode === 'ENDLESS' && row > 2500) {
      const extra = Math.min(0.1, ((row - 2500) / 2500) * 0.08);
      sec = Math.max(0.25, sec - extra);
    }
    if (row >= 350) sec *= 0.78;
    else if (row >= 150) sec *= 0.88;
    if (this.activeMutators.includes('FAST_WOBBLE')) sec *= 0.8;
    if (this.hasOvercharge('OC_HYPER_GRAV')) sec *= 0.7;
    if (this.pressureActiveTimer > 0) sec *= 0.72;
    if (this.config.ascension >= 3) sec *= 0.92;
    return Math.max(12, Math.round(sec * 60));
  }

  // ==================== CAMPAIGN STORYTELLING & BELT GADGETS ====================

  private presentStoryTransmission(tx: StoryTransmission): void {
    if (this.triggeredStoryIds.has(tx.id)) return;
    this.triggeredStoryIds.add(tx.id);
    const prof = SPEAKER_PROFILES[tx.speaker];
    const alreadySeen = (this.config.archive.seenStoryIds || []).includes(tx.id);
    const shouldSkipModal =
      tx.isTicker || (Boolean(this.config.skipSeenDialogues) && alreadySeen && (!tx.choices || tx.choices.length === 0));

    if (shouldSkipModal) {
      this.activeTicker = {
        speaker: tx.speaker,
        name: prof.name,
        text: tx.lines[0] || tx.title,
        color: prof.color,
        timer: 320,
      };
      soundEngine.playDialogueBlip(tx.speaker);
      return;
    }
    this.pendingStory = tx;
    soundEngine.playDialogueBlip(tx.speaker);
  }

  public tryTriggerStoryByEvent(event: StoryTransmission['triggerEvent']): void {
    if (!event || this.config.mode !== 'CAMPAIGN') return;
    const match = STORY_TRANSMISSIONS.find((s) => s.triggerEvent === event && !this.triggeredStoryIds.has(s.id));
    if (match) this.presentStoryTransmission(match);
  }

  public dismissStoryImmediately(): void {
    const st = this.pendingStory;
    if (!st) return;
    if (st.choices && st.choices.length > 0) return;
    this.resolvePendingStory();
  }

  public resolvePendingStory(choiceId?: string): void {
    const st = this.pendingStory;
    if (!st) return;
    this.pendingStory = null;

    if (st.id === 'ST_01_PROLOGUE' && !this.config.reconstructedFromElevator) {
      const chassisDef = this.getChassisDef();
      this.enqueueCinematic({
        id: `CINE_DROP_${this.config.seed}`,
        kind: 'SURFACE_DROP',
        title: 'DESCENSO INICIAL · POZO 09',
        subtitle: `Operador ${chassisDef.callsign} en línea`,
        lines: [
          'Cápsula de inserción liberada. La Dirección ha transferido el Kit de Ascensor de 350m.',
          'Administra cada permuta y cada gota de O₂. Allá abajo nadie volverá a rescatarte.',
        ],
        accentColor: chassisDef.accentColor,
        depth: Math.max(0, this.depthMeters),
        chassisId: this.config.chassis,
      });
    }

    if (!choiceId || !st.choices) return;

    this.storyChoicesMade[st.id] = choiceId;
    if (choiceId === 'CH_CH2_EXTRACTION') {
      this.addIsotopes(40);
      this.addMaterial('ferrita', 6);
      this.addMaterial('cuarzo', 4);
      this.addFloatingText(4.5, this.py - 1.5, '+40 ISO · MATERIALES', 'DRONES DE EXTRACCIÓN', '#FACC15');
    } else if (choiceId === 'CH_CH2_SURVIVAL') {
      this.oxygen = Math.min(this.maxOxygen, this.oxygen + 35);
      this.kineticShields += 2;
      this.addFloatingText(4.5, this.py - 1.5, '+35% O₂ · +2 ESCUDOS', 'RESERVA CRIOGÉNICA', '#38BDF8');
    } else if (choiceId === 'CH_CH4_POWER') {
      this.overdrive = 100;
      this.addMaterial('ignita', 4);
      this.addMaterial('titanio', 3);
      this.addFloatingText(4.5, this.py - 1.5, 'OVERDRIVE 100% · +IGNITA', undefined, '#F97316');
    } else if (choiceId === 'CH_CH4_ARMOR') {
      this.oxygen = Math.min(this.maxOxygen, this.oxygen + 40);
      this.kineticShields += 2;
      this.addIsotopes(30);
      this.addFloatingText(4.5, this.py - 1.5, '+40% O₂ · +2 ESCUDOS', undefined, '#A3E635');
    } else if (choiceId === 'CH_DESCEND_DEEP') {
      this.deepDescentUnlocked = true;
      this.inStratum6 = true;
      this.stratum6CeilingRow = Math.max(3192, this.py - 14);
      this.discoveredCodex.add('STRATUM_6');
      this.addMaterial('eter', 4);
      this.oxygen = Math.min(this.maxOxygen, this.oxygen + 40);
      this.addFloatingText(4.5, 3196, 'COMPUERTA FORZADA', 'RUMBO AL HORIZONTE 5000m', '#C084FC');
    } else if (choiceId === 'CH_EXTRACT_VICTORY') {
      this.triggerVictory(false);
    } else if (choiceId === 'CH_BIO_HARVEST') {
      this.oxygen = Math.min(this.maxOxygen, this.oxygen + 25);
      this.addIsotopes(24);
      this.score += 300;
      this.addFloatingText(4.5, this.py - 1.5, '+25% O₂ · +24 ISO', 'MUESTREO BIOLÓGICO', '#4ADE80');
    } else if (choiceId === 'CH_BIO_SEAL') {
      this.kineticShields += 1;
      this.addOverdrive(35);
      this.score += 250;
      this.addFloatingText(4.5, this.py - 1.5, '+1 ESCUDO · +35% OVR', 'CONTENCIÓN TÉRMICA', '#FACC15');
    } else if (choiceId === 'CH_VORONIN_DECRYPT') {
      this.addResonance(40);
      this.rerollsRemaining += 1;
      this.addIsotopes(25);
      this.addFloatingText(4.5, this.py - 1.5, '+40% RES · +1 REROLL · +25 ISO', 'VECTOR VORONIN', '#38BDF8');
    } else if (choiceId === 'CH_VORONIN_MERCY') {
      this.oxygen = Math.min(this.maxOxygen, this.oxygen + 35);
      this.kineticShields += 1;
      this.score += 320;
      this.addFloatingText(4.5, this.py - 1.5, '+35% O₂ · +1 ESCUDO', 'BALIZA CERRADA', '#A3E635');
    } else if (choiceId === 'CH_REYES_COMPLY') {
      this.addIsotopes(50);
      this.addOverdrive(35);
      this.addFloatingText(4.5, this.py - 1.5, '+50 ISO · +35% OVR', 'PAGO HELIOS', '#FB7185');
    } else if (choiceId === 'CH_REYES_DEFY') {
      this.kineticShields += 1;
      this.oxygen = Math.min(this.maxOxygen, this.oxygen + 28);
      this.addResonance(45);
      this.addFloatingText(4.5, this.py - 1.5, '+1 ESCUDO · +28% O₂ · +45% RES', 'CANAL BLOQUEADO', '#A78BFA');
    } else if (choiceId === 'CH_CRYO_CORE') {
      this.oxygen = Math.min(this.maxOxygen, this.oxygen + 40);
      this.addResonance(25);
      this.rerollsRemaining += 1;
      this.addFloatingText(4.5, this.py - 1.5, '+40% O₂ · +25% RES · +1 REROLL', 'CELDA 1974', '#67E8F9');
    } else if (choiceId === 'CH_CRYO_HULL') {
      this.kineticShields += 2;
      this.score += 450;
      this.addFloatingText(4.5, this.py - 1.5, '+2 ESCUDOS · +450 PTS', 'BLINDAJE ARCAICO', '#94A3B8');
    } else if (choiceId === 'CH_BLACK_OVERCLOCK') {
      this.addOverdrive(65);
      this.tacticalCooldown = 0;
      this.addIsotopes(35);
      this.addFloatingText(4.5, this.py - 1.5, '+65% OVR · TÁCTICA 100% · +35 ISO', 'PROTOCOLO NEGRO', '#F97316');
    } else if (choiceId === 'CH_BLACK_AIRLOCK') {
      this.oxygen = Math.min(this.maxOxygen, this.oxygen + 55);
      this.kineticShields += 1;
      this.score += 500;
      this.addFloatingText(4.5, this.py - 1.5, '+55% O₂ · +1 ESCUDO', 'RESERVA ABISAL', '#38BDF8');
    } else if (choiceId === 'CH_AQUIFER_SIPHON') {
      this.addIsotopes(35);
      this.addMaterial('cuarzo', 4);
      this.addOverdrive(15);
      this.addFloatingText(4.5, this.py - 1.5, '+35 ISO · +4 CUARZO · +15% OVR', 'DESTILADO GEOTÉRMICO', '#38BDF8');
    } else if (choiceId === 'CH_AQUIFER_PURGE') {
      this.oxygen = Math.min(this.maxOxygen, this.oxygen + 30);
      this.kineticShields += 1;
      this.addFloatingText(4.5, this.py - 1.5, '+30% O₂ · +1 ESCUDO', 'VÁLVULAS SELLADAS', '#4ADE80');
    } else if (choiceId === 'CH_DRONE_HIJACK') {
      this.addResonance(45);
      this.addIsotopes(40);
      this.addFloatingText(4.5, this.py - 1.5, '+45% RES · +40 ISO', 'TELEMETRÍA DE DRON', '#C084FC');
    } else if (choiceId === 'CH_DRONE_SCRAP') {
      this.kineticShields += 2;
      this.addMaterial('titanio', 4);
      this.addFloatingText(4.5, this.py - 1.5, '+2 ESCUDOS · +4 TITANIO', 'DESGUACE TÁCTICO', '#FACC15');
    } else if (choiceId === 'CH_SAPPER_AMBUSHCUT') {
      this.addOverdrive(60);
      this.rerollsRemaining += 1;
      this.addIsotopes(30);
      this.tetherCooldown = 0;
      this.addFloatingText(4.5, this.py - 1.5, '+60% OVR · GARFIO LISTO · +30 ISO', 'CONTRAATAQUE XENO', '#F97316');
    } else if (choiceId === 'CH_SAPPER_REINFORCE') {
      this.oxygen = Math.min(this.maxOxygen, this.oxygen + 40);
      this.kineticShields += 2;
      this.addFloatingText(4.5, this.py - 1.5, '+40% O₂ · +2 ESCUDOS', 'PRESIÓN REFORZADA', '#A3E635');
    }
    soundEngine.playUiClick();
  }

  public useBeltGadget(slotIdx: number): boolean {
    if (this.finished || this.pendingStory) return false;
    const gid = this.belt[slotIdx];
    if (!gid) return false;
    this.belt[slotIdx] = null;
    this.consumedBeltSlots.push(gid);
    this.gadgetsUsed++;
    soundEngine.playGadgetUse();

    const pRow = Math.max(0, this.gridRow);
    const pCol = Math.max(0, Math.min(GRID_COLS - 1, this.gridCol));

    switch (gid) {
      case 'GAD_O2_CELL':
        this.oxygen = Math.min(this.maxOxygen, this.oxygen + 45);
        this.oxygenFreezeTimer = Math.max(this.oxygenFreezeTimer, 240);
        this.inLastBreath = false;
        this.fx.spawnCellularBurst(this.px + 0.5, this.py - 0.5, 'CRYO', '#38BDF8', 16, 0.14);
        this.addFloatingText(this.px + 0.5, this.py - 1.2, '+45% O₂ · CRIO 4s', 'PULMÓN PORTÁTIL', '#38BDF8');
        break;
      case 'GAD_SEISMIC_CHARGE':
        this.invulnTimer = Math.max(this.invulnTimer, 24);
        this.triggerBlastArea(pRow + 1, pCol, 2, true);
        this.fx.spawnBlastWave({
          x: pCol + 0.5,
          y: pRow + 1.5,
          radius: 0.4,
          maxRadius: 4.2,
          life: 16,
          maxLife: 16,
          color: '#F97316',
        });
        if (this.activeGuardian) this.damageGuardian(1);
        this.triggerShake(7, 10);
        soundEngine.playDetonate(3);
        this.recomputeClustersAndSupport();
        this.addFloatingText(this.px + 0.5, this.py - 1.2, 'CARGA SÍSMICA 5×5!', undefined, '#F97316');
        break;
      case 'GAD_CRYO_BOMB':
        this.oxygen = Math.min(this.maxOxygen, this.oxygen + 20);
        this.oxygenFreezeTimer = Math.max(this.oxygenFreezeTimer, 300);
        for (let rr = Math.max(this.minPrunedRow, pRow - 10); rr <= pRow + 10; rr++) {
          for (let cc = 0; cc < GRID_COLS; cc++) {
            const c = this.getCell(rr, cc);
            if (c.kind === 'SLAG') this.breakSlag(rr, cc);
            else if (c.state === 'IGNITING') c.fuseTimer += 150;
          }
        }
        this.fx.spawnCellularBurst(this.px + 0.5, this.py - 0.5, 'CRYO', '#A5F3FC', 22, 0.16);
        this.recomputeClustersAndSupport();
        this.addFloatingText(this.px + 0.5, this.py - 1.2, 'BOMBA CRIOGÉNICA!', 'ESCORIA PULVERIZADA', '#67E8F9');
        break;
      case 'GAD_PHASE_SWAP': {
        const stratum = this.getStratumForRow(pRow + 2);
        const targetColor = this.rng.int(0, Math.max(1, stratum.colorCount) - 1);
        for (let rr = pRow + 1; rr <= pRow + 3; rr++) {
          for (let cc = Math.max(0, pCol - 1); cc <= Math.min(GRID_COLS - 1, pCol + 1); cc++) {
            const cell = this.getCell(rr, cc);
            if (cell.state === 'SOLID' && cell.kind !== 'RIVET' && cell.kind !== 'MONOLITH') {
              cell.kind = 'SOLID';
              cell.color = targetColor;
            }
          }
        }
        this.recomputeClustersAndSupport();
        this.checkIgnitions(2);
        this.addFloatingText(this.px + 0.5, this.py - 1.2, 'INVERSOR CUÁNTICO 3×3', undefined, '#C084FC');
        break;
      }
      case 'GAD_REPAIR_SHIELD':
        this.kineticShields += 2;
        this.invulnTimer = Math.max(this.invulnTimer, 120);
        this.addFloatingText(this.px + 0.5, this.py - 1.2, '+2 ESCUDOS CINÉTICOS', 'INVULN 2s', '#A3E635');
        break;
      case 'GAD_OVERDRIVE_INJ':
        this.overdrive = 100;
        this.tryActivateOverdrive();
        break;
      case 'GAD_SONAR_PULSE':
        this.oxygen = Math.min(this.maxOxygen, this.oxygen + 12);
        for (let rr = Math.max(this.minPrunedRow, pRow - 4); rr <= pRow + 7; rr++) {
          for (let cc = 0; cc < GRID_COLS; cc++) {
            const c = this.getCell(rr, cc);
            if (c.kind === 'SLAG') this.breakSlag(rr, cc);
          }
        }
        this.fx.spawnBlastWave({
          x: pCol + 0.5,
          y: pRow + 0.5,
          radius: 0.4,
          maxRadius: 5.5,
          life: 16,
          maxLife: 16,
          color: '#FBBF24',
        });
        this.recomputeClustersAndSupport();
        this.addFloatingText(this.px + 0.5, this.py - 1.2, 'PULSO DE SONAR!', 'ESCORIA PULVERIZADA +12% O₂', '#FBBF24');
        break;
      case 'GAD_RESONANCE_CELL':
        this.resonanceCharge = 100;
        this.triggerOperatorResonance();
        break;
      case 'GAD_CRYO_SIPHON': {
        this.oxygen = Math.min(this.maxOxygen, this.oxygen + 15);
        this.oxygenFreezeTimer = Math.max(this.oxygenFreezeTimer, 180);
        this.fluids.emitSplash(this.px + 0.5, this.py, F_CRYO, 18);
        for (let cc = Math.max(0, pCol - 1); cc <= Math.min(GRID_COLS - 1, pCol + 1); cc++) {
          this.fluids.seedPool(Math.max(this.minPrunedRow + 1, pRow - 1), cc, F_CRYO, 4, 3, 0.9);
        }
        for (const ent of this.enemies.entities) {
          if (Math.hypot(ent.x - (this.px + 0.5), ent.y - this.py) <= 5.5) {
            ent.frozenTimer = Math.max(ent.frozenTimer, 240);
          }
        }
        this.fx.spawnCellularBurst(this.px + 0.5, this.py - 0.5, 'CRYO', '#67E8F9', 18, 0.14);
        this.addFloatingText(this.px + 0.5, this.py - 1.2, 'CRIO-SIFÓN ACTIVADO', '+15% O₂ · HOSTILES HELADOS', '#67E8F9');
        soundEngine.playCryoVent(pCol);
        break;
      }
      case 'GAD_EMP_PULSE': {
        this.enemies.projectiles = [];
        let stunnedCount = 0;
        for (const ent of this.enemies.entities) {
          if (Math.hypot(ent.x - (this.px + 0.5), ent.y - this.py) <= 11) {
            ent.shieldFront = false;
            ent.state = 'STUNNED';
            ent.stateTimer = 240;
            ent.hitFlash = 10;
            stunnedCount++;
          }
        }
        this.fx.spawnBlastWave({
          x: this.px + 0.5,
          y: this.py - 0.5,
          radius: 0.5,
          maxRadius: 7.5,
          life: 18,
          maxLife: 18,
          color: '#38BDF8',
        });
        this.triggerShake(4.5, 8);
        soundEngine.playDetonate(2, pCol);
        this.addFloatingText(
          this.px + 0.5,
          this.py - 1.2,
          'PULSO EMP TÁCTICO!',
          stunnedCount > 0 ? `${stunnedCount} HOSTILES ATURDIDOS` : 'PROYECTILES ANULADOS',
          '#38BDF8'
        );
        break;
      }
      case 'GAD_ACID_FLASK': {
        for (let cc = Math.max(0, pCol - 1); cc <= Math.min(GRID_COLS - 1, pCol + 1); cc++) {
          this.fluids.seedPool(pRow + 1, cc, F_ACID, 4, 4, 0.92);
        }
        this.fluids.emitSplash(this.px + 0.5, this.py + 0.3, F_ACID, 16);
        this.fx.spawnCellularBurst(this.px + 0.5, this.py, 'ACID', '#4ADE80', 14, 0.12);
        soundEngine.playAcidMelt(pCol);
        this.addFloatingText(this.px + 0.5, this.py - 1.2, 'FRASCO ÁCIDO LIBERADO', 'CORROSIÓN ACTIVA', '#4ADE80');
        break;
      }
      case 'GAD_GRAPPLE_ANCHOR': {
        this.playerState = 'falling';
        this.isFallingPlayer = true;
        this.playerFallRows = 0;
        this.vy = -15.5;
        this.tetherCooldown = 0;
        this.climbStamina = this.climbMaxStamina;
        this.oxygen = Math.min(this.maxOxygen, this.oxygen + 15);
        this.invulnTimer = Math.max(this.invulnTimer, 45);
        this.setActionPose('GRAPPLE_REEL', 18);
        this.fx.spawnCellularBurst(this.px + 0.5, this.py - 0.5, 'SPARK', '#38BDF8', 14, 0.15);
        soundEngine.playClimb();
        this.addFloatingText(this.px + 0.5, this.py - 1.2, 'ANCLA PROPULSORA!', 'GARFIO + PITONES 100%', '#FACC15');
        break;
      }
        break;
    }
    return true;
  }

  public getCell(r: number, c: number): Cell {
    if (c < 0 || c >= GRID_COLS || r < 0) return makeEmptyCell();
    const row = this.grid.get(r);
    if (!row) return makeEmptyCell();
    return row[c];
  }

  private setCell(r: number, c: number, cell: Cell): void {
    if (c < 0 || c >= GRID_COLS || r < 0) return;
    let row = this.grid.get(r);
    if (!row) {
      row = Array.from({ length: GRID_COLS }, () => makeEmptyCell());
      this.grid.set(r, row);
    }
    const prev = row[c];
    if (prev && prev !== cell && cell.state === 'EMPTY') {
      prev.state = 'EMPTY';
      prev.kind = 'EMPTY';
      prev.color = -1;
      prev.hp = 0;
      prev.fallOffset = 0;
      prev.fallDistance = 0;
      prev.wobbleTimer = 0;
      prev.artifactId = undefined;
      prev.echoModuleId = undefined;
      prev.mineArmed = false;
      prev.mineTimer = undefined;
      prev.nearMatch = false;
      prev.clusterId = 0;
      prev.hitFlash = 0;
      prev.bounceAnim = 0;
      prev.landBounce = 0;
    }
    row[c] = cell;
  }

  private getAvailableModulePool() {
    const unlocked = new Set(this.config.archive.unlockedModules);
    const banished = new Set(this.config.archive.banishedModules);
    return MODULES.filter((m) => unlocked.has(m.id) && !banished.has(m.id));
  }

  private generateRowsUpTo(targetMaxRow: number): void {
    while (this.maxGeneratedRow < targetMaxRow) {
      const r = this.maxGeneratedRow + 1;
      this.generateSingleRow(r);
      this.maxGeneratedRow = r;
    }
  }

  private generateSingleRow(r: number): void {
    const stratum = this.getStratumForRow(r);
    const colorCount = r >= 150 ? Math.max(5, stratum.colorCount) : stratum.colorCount;
    const row: Cell[] = Array.from({ length: GRID_COLS }, () => makeEmptyCell());

    // Special structural rows:
    // 1. Breach Chamber at curated CAMPAIGN_BREACH_ROWS or odd 250m in ENDLESS
    const isCampaignBreach =
      this.config.mode === 'CAMPAIGN' && (CAMPAIGN_BREACH_ROWS as readonly number[]).includes(r);
    const isEndlessBreach =
      this.config.mode === 'ENDLESS' && r > 10 && r % 250 === 0 && r % 500 !== 0;
    if (isCampaignBreach || isEndlessBreach) {
      // Clear 3 rows above for breathing room
      for (let clearR = r - 3; clearR < r; clearR++) {
        const prev = this.grid.get(clearR);
        if (prev) {
          for (let c = 0; c < GRID_COLS; c++) prev[c] = makeEmptyCell();
        }
      }
      // Build 3 crystal breach gates across 13 cols (0-3, 4-8, 9-12)
      for (let c = 0; c < GRID_COLS; c++) {
        const gateIdx = c < 4 ? 0 : c <= 8 ? 1 : 2;
        const cell = makeEmptyCell();
        cell.state = 'SOLID';
        cell.kind = 'BREACH_SEAL';
        cell.color = gateIdx;
        cell.hp = 1;
        cell.breachOptionIndex = gateIdx;
        row[c] = cell;
      }
      this.grid.set(r, row);
      return;
    }

    // 2. Bifurcation at 615m / 1915m (immediately following Warden 600m / Forge 1900m)
    if (
      this.config.mode === 'CAMPAIGN' &&
      r > 10 &&
      (r === 615 || r === 1915)
    ) {
      for (let clearR = r - 3; clearR < r; clearR++) {
        const prev = this.grid.get(clearR);
        if (prev) {
          for (let c = 0; c < GRID_COLS; c++) prev[c] = makeEmptyCell();
        }
      }
      for (let c = 0; c < GRID_COLS; c++) {
        const cell = makeEmptyCell();
        if (c === CENTER_COL) {
          cell.state = 'SOLID';
          cell.kind = 'RIVET';
          cell.hp = 99;
        } else {
          cell.state = 'SOLID';
          cell.kind = 'BIFURCATION_SEAL';
          cell.bifurcationSide = c < CENTER_COL ? 'LEFT' : 'RIGHT';
          cell.hp = 1;
        }
        row[c] = cell;
      }
      this.grid.set(r, row);
      return;
    }

    // 3. Guardian Arena Floor Locks (Campaign 600/1250/1900/2550/3200/4450/5000 or Boss Rush Trial)
    const isBossLockRow =
      (this.config.mode === 'CAMPAIGN' && (CAMPAIGN_BOSS_ROWS as readonly number[]).includes(r)) ||
      (this.config.mode === 'TRIAL' &&
        this.config.trialId === 'BOSS_RUSH' &&
        (r === 120 || r === 240 || r === 360 || r === 480 || r === 600));
    if (isBossLockRow) {
      for (let c = 0; c < GRID_COLS; c++) {
        const cell = makeEmptyCell();
        cell.state = 'SOLID';
        cell.kind = 'RIVET';
        cell.hp = 99;
        row[c] = cell;
      }
      this.grid.set(r, row);
      return;
    }

    // 3a. Elevator Checkpoint Stations (visible 350m + hidden concealed pocket gates 850m..4600m)
    const elevStation = this.config.mode === 'CAMPAIGN' ? getElevatorStationAtDepth(r) : undefined;
    if (elevStation) {
      const gateCol =
        elevStation.side === 'LEFT'
          ? elevStation.hidden
            ? 0
            : 2
          : elevStation.side === 'RIGHT'
            ? elevStation.hidden
              ? GRID_COLS - 1
              : GRID_COLS - 3
            : CENTER_COL;
      const isAlreadyBuilt =
        this.builtElevatorsInRun.includes(elevStation.depth) ||
        (this.config.archive.unlockedElevators || []).includes(elevStation.depth);
      const isConcealed = elevStation.hidden && !isAlreadyBuilt;

      if (!isConcealed) {
        for (let clrR = r - 2; clrR < r; clrR++) {
          const prev = this.grid.get(clrR);
          if (prev) {
            for (let cc = CENTER_COL - 3; cc <= CENTER_COL + 3; cc++) prev[cc] = makeEmptyCell();
          }
        }
      } else {
        const aboveRow = this.grid.get(r - 1);
        if (aboveRow) {
          const coverKind: CellState = elevStation.depth >= 1450 ? 'CRYO_SLAG' : 'HEAVY_ORE';
          const coverHp = elevStation.depth >= 1450 ? 2 : 3;
          const roof = makeEmptyCell();
          roof.state = 'SOLID';
          roof.kind = coverKind;
          roof.hp = coverHp;
          aboveRow[gateCol] = roof;
          if (gateCol === 0) {
            const sideCover = makeEmptyCell();
            sideCover.state = 'SOLID';
            sideCover.kind = 'SLAG';
            sideCover.hp = this.getChassisDef().slagHits;
            aboveRow[1] = sideCover;
          } else if (gateCol === GRID_COLS - 1) {
            const sideCover = makeEmptyCell();
            sideCover.state = 'SOLID';
            sideCover.kind = 'SLAG';
            sideCover.hp = this.getChassisDef().slagHits;
            aboveRow[GRID_COLS - 2] = sideCover;
          }
        }
      }

      for (let c = 0; c < GRID_COLS; c++) {
        const cell = makeEmptyCell();
        if (c === gateCol) {
          cell.state = 'SOLID';
          cell.kind = 'ELEVATOR_GATE';
          cell.hp = 999;
          cell.elevatorId = elevStation.id;
          cell.elevatorDepth = elevStation.depth;
          cell.elevatorHidden = isConcealed;
        } else if (isConcealed && Math.abs(c - gateCol) === 1) {
          cell.state = 'SOLID';
          cell.kind = elevStation.depth >= 1450 ? 'CRYO_SLAG' : 'HEAVY_ORE';
          cell.hp = elevStation.depth >= 1450 ? 2 : 3;
        } else if ((c === 0 || c === GRID_COLS - 1) && c !== gateCol) {
          cell.state = 'SOLID';
          cell.kind = 'SLAG';
          cell.hp = this.getChassisDef().slagHits;
        } else {
          cell.state = 'SOLID';
          cell.kind = c === CENTER_COL && !isConcealed ? 'CRYSTAL' : 'SOLID';
          cell.color = (c + r) % colorCount;
          cell.hp = 1;
        }
        row[c] = cell;
      }
      this.rowMeta.set(r, {
        archetype: 'STANDARD',
        bannerText: isConcealed ? undefined : `ESTACIÓN ${elevStation.depth}m`,
        bannerColor: isConcealed ? undefined : '#38BDF8',
        secretHint: isConcealed,
      });
      this.grid.set(r, row);
      return;
    }

    // 3b. Sculpted Adventure Treasure Chambers (~every 360m, away from breach/boss/elevator locks)
    if (
      r > 80 &&
      r % 360 === 0 &&
      r % 250 !== 0 &&
      r % 500 !== 0 &&
      !(this.config.mode === 'CAMPAIGN' && (CAMPAIGN_BREACH_ROWS as readonly number[]).includes(r)) &&
      !(this.config.mode === 'CAMPAIGN' && (CAMPAIGN_BOSS_ROWS as readonly number[]).includes(r)) &&
      this.config.mode !== 'DUEL'
    ) {
      const prev = this.grid.get(r - 1);
      if (prev) {
        for (let cc = CENTER_COL - 1; cc <= CENTER_COL + 1; cc++) prev[cc] = makeEmptyCell();
      }
      for (let c = 0; c < GRID_COLS; c++) {
        const cell = makeEmptyCell();
        if (c === CENTER_COL) {
          cell.state = 'SOLID';
          cell.kind = 'TREASURE_CACHE';
          cell.hp = 1;
        } else if (c === CENTER_COL - 1 || c === CENTER_COL + 1) {
          cell.state = 'SOLID';
          cell.kind = 'GEODE';
          cell.hp = 1;
        } else if (c === CENTER_COL - 2 || c === CENTER_COL + 2) {
          cell.state = 'SOLID';
          cell.kind = r >= 700 ? 'SHOCK_MINE' : 'SLAG';
          cell.hp = r >= 700 ? 1 : this.getChassisDef().slagHits;
        } else {
          cell.state = 'SOLID';
          cell.kind = 'SOLID';
          cell.color = c % colorCount;
          cell.hp = 1;
        }
        row[c] = cell;
      }
      this.grid.set(r, row);
      return;
    }

    // 4. Unique Biome Transition Strata Layer surrounding each Stratum boundary (450m, 950m, 1500m, ... 4150m)
    const horizonStratum = STRATA.find((st) => st.depthStart > 0 && Math.abs(r - st.depthStart) <= 5);
    if (horizonStratum) {
      const distFromMilestone = Math.abs(r - horizonStratum.depthStart);
      const incoming = horizonStratum;
      const outgoing = STRATA.find((s) => s.id === horizonStratum.id - 1) || stratum;
      for (let c = 0; c < GRID_COLS; c++) {
        const cell = makeEmptyCell();
        // Sculpted central geode arch pocket on the immediate threshold rows
        if (distFromMilestone <= 1 && c >= CENTER_COL - 2 && c <= CENTER_COL + 2 && r !== horizonStratum.depthStart) {
          row[c] = cell;
          continue;
        }
        // Flanking crystalline frontier veins on shaft edges
        if (c === 0 || c === GRID_COLS - 1) {
          cell.state = 'SOLID';
          cell.kind = distFromMilestone % 2 === 0 ? 'CRYSTAL' : 'SLAG';
          cell.color = cell.kind === 'CRYSTAL' ? c % Math.min(incoming.colorCount, colorCount) : -1;
          cell.hp = cell.kind === 'SLAG' ? this.getChassisDef().slagHits : 1;
          row[c] = cell;
          continue;
        }
        // Chromatic frontier phase blocks blending outgoing/incoming palettes without pre-igniting
        const colIdx = (c + r * 2) % Math.min(colorCount, incoming.colorCount);
        cell.state = 'SOLID';
        cell.kind = (c + r) % 3 === 0 ? 'PHASE' : (c + r) % 5 === 0 ? 'CRYSTAL' : 'SOLID';
        cell.color = colIdx;
        if (cell.kind === 'PHASE') {
          cell.altColor = (colIdx + 1) % Math.min(colorCount, outgoing.colorCount);
        }
        cell.hp = 1;
        row[c] = cell;
      }
      // Guarantee O2 cryo vent right past the biome threshold
      if (r === horizonStratum.depthStart + 3) {
        const vent = makeEmptyCell();
        vent.state = 'SOLID';
        vent.kind = 'OXYGEN';
        vent.hp = 1;
        row[CENTER_COL] = vent;
      }
      this.grid.set(r, row);
      return;
    }

    // Normal procedural organic stratum generation scaled dynamically with depth density & 150m+ escalation
    const densityBoost = this.dynamicBlockDensityBoost;
    const deep150 = r >= 150 ? Math.min(1, (r - 150) / 350) : 0;
    const slagDensity = Math.min(
      0.46,
      (this.activeMutators.includes('HEAVY_SLAG')
        ? 0.36
        : 0.2 + deep150 * 0.14 + (stratum.id - 1) * 0.03) +
        densityBoost * 0.2
    );
    const crystalChance =
      (stratum.id === 2 || stratum.id >= 6 || this.config.ascension >= 2 || this.activeMutators.includes('CRYSTAL_FAULT')
        ? this.activeMutators.includes('CRYSTAL_FAULT')
          ? 0.18
          : 0.08
        : 0) +
      densityBoost * 0.16;
    const conductorChance = stratum.id === 3 || stratum.id >= 7 ? 0.075 + densityBoost * 0.14 : densityBoost > 0.12 ? 0.025 : 0;
    const rivetChance = stratum.id === 4 ? 0.065 + densityBoost * 0.08 : stratum.id >= 5 ? 0.045 + densityBoost * 0.08 : 0;
    const phaseChance = stratum.id === 5 || stratum.id >= 7 ? 0.14 + densityBoost * 0.12 : 0;

    // Procedural Subterranean Room Archetype Planner (13-col wide grottoes, fissures, chokes, vaults & swaps)
    let rowArch: RoomArchetype = 'STANDARD';
    let roomBanner: string | undefined;
    let roomBannerColor: string | undefined;
    let secretHint = false;
    if (this.config.mode !== 'DUEL' && r > 18 && !(this.tutorialStep > 0 && r <= 14)) {
      this.roomRowsLeft--;
      if (this.roomRowsLeft <= 0) {
        if (this.activeRoomArchetype !== 'STANDARD') {
          this.activeRoomArchetype = 'STANDARD';
          this.roomRowsLeft = this.rng.int(4, 7);
        } else {
          const rRoll = this.rng.next();
          if (r >= 145 && rRoll < 0.3) {
            const pRoll = rRoll / 0.3;
            if (pRoll < 0.25) {
              this.activeRoomArchetype = 'SWAP_LOCK_VAULT';
              this.roomRowsLeft = 4;
              roomBanner = 'ESCLUSA DE PERMUTA';
              roomBannerColor = '#C084FC';
            } else if (pRoll < 0.5) {
              this.activeRoomArchetype = 'PRISM_BRIDGE_PUZZLE';
              this.roomRowsLeft = 4;
              roomBanner = 'PUENTE PRISMÁTICO';
              roomBannerColor = '#38BDF8';
            } else if (pRoll < 0.75) {
              this.activeRoomArchetype = 'MINE_CORRIDOR_PUZZLE';
              this.roomRowsLeft = 5;
              roomBanner = 'PASILLO DE MINAS';
              roomBannerColor = '#FB7185';
            } else {
              this.activeRoomArchetype = 'GRAVITY_KEY_SHAFT';
              this.roomRowsLeft = 5;
              roomBanner = 'CÁMARA GRAVITATORIA';
              roomBannerColor = '#FBBF24';
            }
          } else if (r > 32 && rRoll < 0.38) {
            this.activeRoomArchetype = 'ABYSSAL_GROTTO';
            this.roomRowsLeft = 9;
            roomBanner = 'GRUTA ABISAL';
            roomBannerColor = '#38BDF8';
          } else if (r > 40 && rRoll < 0.44) {
            this.activeRoomArchetype = 'TECTONIC_NARROWING';
            this.roomRowsLeft = 8;
            roomBanner = 'ESTRECHAMIENTO TECTÓNICO';
            roomBannerColor = '#FB7185';
          } else if (r > 75 && rRoll < 0.54) {
            this.activeRoomArchetype = 'TECTONIC_FISSURE';
            this.roomRowsLeft = 8;
            roomBanner = 'GRIETA TECTÓNICA';
            roomBannerColor = '#F97316';
          } else if (r > 110 && rRoll < 0.63) {
            this.activeRoomArchetype = 'COMPACTION_CHAMBER';
            this.roomRowsLeft = 6;
            roomBanner = 'CÁMARA DE COMPACTACIÓN';
            roomBannerColor = '#E11D48';
          } else if (r > 140 && rRoll < 0.72) {
            this.activeRoomArchetype = 'LABYRINTH_CHOKE';
            this.roomRowsLeft = 9;
            this.forcedPathCol = this.rng.next() < 0.5 ? 2 : GRID_COLS - 4;
            roomBanner = 'LABERINTO OBLIGADO';
            roomBannerColor = '#C084FC';
          } else if (r > 30 && rRoll < 0.79) {
            this.activeRoomArchetype = 'SECRET_VAULT';
            this.roomRowsLeft = 4;
            roomBanner = 'BÓVEDA OCULTA';
            roomBannerColor = '#FACC15';
          } else if (rRoll < 0.85) {
            this.activeRoomArchetype = 'NARROWS';
            this.roomRowsLeft = 7;
            roomBanner = 'ESTRECHAMIENTO';
            roomBannerColor = '#F97316';
          } else if (rRoll < 0.90) {
            this.activeRoomArchetype = 'TWIN_TUNNELS';
            this.roomRowsLeft = 7;
            roomBanner = 'TÚNELES GEMELOS';
            roomBannerColor = '#38BDF8';
          } else if (rRoll < 0.94) {
            this.activeRoomArchetype = 'OPEN_CAVERN';
            this.roomRowsLeft = 7;
            roomBanner = 'CAVERNA ABIERTA';
            roomBannerColor = '#A3E635';
          } else if (rRoll < 0.97) {
            this.activeRoomArchetype = 'ZIGZAG_CORRIDOR';
            this.roomRowsLeft = 8;
            roomBanner = 'GALERÍA EN ZIGZAG';
            roomBannerColor = '#FB923C';
          } else {
            this.activeRoomArchetype = 'MINING_HALL';
            this.roomRowsLeft = 6;
            roomBanner = 'CÁMARA DE EXTRACCIÓN';
            roomBannerColor = '#FDE047';
          }
        }
      }
      rowArch = this.activeRoomArchetype;
      secretHint =
        rowArch === 'SECRET_VAULT' ||
        rowArch === 'ABYSSAL_GROTTO' ||
        rowArch === 'COMPACTION_CHAMBER' ||
        rowArch === 'SWAP_LOCK_VAULT' ||
        rowArch === 'PRISM_BRIDGE_PUZZLE' ||
        rowArch === 'MINE_CORRIDOR_PUZZLE' ||
        rowArch === 'GRAVITY_KEY_SHAFT';
      this.rowMeta.set(r, {
        archetype: rowArch,
        bannerText: roomBanner,
        bannerColor: roomBannerColor,
        secretHint,
      });
    }

    // Gentle drift of forced path column in open shafts (fissures/labyrinths control their own path)
    if (rowArch === 'STANDARD' && r % 4 === 0) {
      if (this.forcedPathCol <= 2) this.forcedPathDir = 1;
      else if (this.forcedPathCol >= GRID_COLS - 3) this.forcedPathDir = -1;
      else if (this.rng.next() < 0.35) this.forcedPathDir = (this.rng.next() < 0.5 ? -1 : 1);
      this.forcedPathCol = Math.max(2, Math.min(GRID_COLS - 3, this.forcedPathCol + this.forcedPathDir));
    }

    // Architectural Slag Beam / Arch chance (scales tighter with DDA block density)
    const beamProb = Math.min(0.92, 0.65 + densityBoost * 1.1);
    const makeSlagBeam = r > 14 && r % 14 === 0 && this.rng.next() < beamProb;
    const beamStart = makeSlagBeam ? this.rng.int(1, GRID_COLS - 5) : -1;
    const beamLen = makeSlagBeam ? this.rng.int(2, 4) : 0;

    // Crafted 3-Turn Tutorial Layout (rows 5..9 across 13 columns centered at CENTER_COL) when tutorial is active
    if (this.tutorialStep > 0 && r >= 5 && r <= 12) {
      const makeTutBedrock = (): Cell => {
        const b = makeEmptyCell();
        b.state = 'SOLID';
        b.kind = 'BEDROCK';
        b.hp = 14;
        b.maxHp = 14;
        return b;
      };
      if (r === 5) {
        // Row 5: clean 1-block platform at CENTER_COL to drill through (Step 1) with sturdy beams & outer bedrock
        for (let c = 0; c < GRID_COLS; c++) {
          if (c <= 1 || c >= GRID_COLS - 2) {
            row[c] = makeTutBedrock();
            continue;
          }
          const cell = makeEmptyCell();
          cell.state = 'SOLID';
          cell.kind = c === CENTER_COL ? 'SOLID' : 'SUPPORT_BEAM';
          cell.color = c === CENTER_COL ? 0 : -1;
          cell.hp = 1;
          row[c] = cell;
        }
        this.grid.set(r, row);
        return;
      }
      if (r === 6) {
        for (let c = 0; c < GRID_COLS; c++) {
          if (c <= 1 || c >= GRID_COLS - 2) {
            row[c] = makeTutBedrock();
          } else if (c === 2 || c === GRID_COLS - 3) {
            const cell = makeEmptyCell();
            cell.state = 'SOLID';
            cell.kind = 'SOLID';
            cell.color = 2;
            row[c] = cell;
          }
        }
        this.grid.set(r, row);
        return;
      }
      if (r === 7) {
        // Symmetric 3-block wings [3,4,5] & [7,8,9] around CENTER_COL=6 -> Q or E from col 6 ignites 4!
        const pattern = [2, 1, 2, 0, 0, 0, 1, 0, 0, 0, 2, 1, 2];
        for (let c = 0; c < GRID_COLS; c++) {
          if (c <= 1 || c >= GRID_COLS - 2) {
            row[c] = makeTutBedrock();
            continue;
          }
          const cell = makeEmptyCell();
          cell.state = 'SOLID';
          cell.kind = 'SOLID';
          cell.color = pattern[c];
          row[c] = cell;
        }
        this.grid.set(r, row);
        return;
      }
      if (r === 8) {
        for (let c = 0; c < GRID_COLS; c++) {
          if (c <= 1 || c >= GRID_COLS - 2) {
            row[c] = makeTutBedrock();
            continue;
          }
          const cell = makeEmptyCell();
          cell.state = 'SOLID';
          cell.kind = c === CENTER_COL ? 'OXYGEN' : 'SOLID';
          cell.color = c === CENTER_COL ? -1 : c % 2 === 0 ? 2 : 3;
          row[c] = cell;
        }
        this.grid.set(r, row);
        return;
      }
      if (r === 9) {
        for (let c = 0; c < GRID_COLS; c++) {
          if (c <= 1 || c >= GRID_COLS - 2) {
            row[c] = makeTutBedrock();
            continue;
          }
          const cell = makeEmptyCell();
          cell.state = 'SOLID';
          cell.kind = c >= 3 && c <= 4 ? 'SLAG' : 'SOLID';
          cell.color = c >= 3 && c <= 4 ? -1 : c % 2 === 0 ? 1 : 0;
          cell.hp = c >= 3 && c <= 4 ? this.getChassisDef().slagHits : 1;
          row[c] = cell;
        }
        this.grid.set(r, row);
        return;
      }
    }

    for (let c = 0; c < GRID_COLS; c++) {
      const cell = makeEmptyCell();

      // Guarantee safe starting landing platform at r === 5 (or startDepth + 5)
      if (r === 5 || (this.config.startDepth && r === this.config.startDepth + 5)) {
        cell.state = 'SOLID';
        cell.kind = 'SOLID';
        cell.color = (c + r) % colorCount;
        row[c] = cell;
        continue;
      }

      // Outer crust Bedrock buttress veins tightening from 150m+ (never blocks main path)
      if (r >= 150 && (c <= 1 || c >= GRID_COLS - 2) && this.rng.next() < 0.18 + deep150 * 0.12) {
        cell.state = 'SOLID';
        cell.kind = 'BEDROCK';
        cell.hp = 14;
        cell.maxHp = 14;
        row[c] = cell;
        continue;
      }

      // Slag architectural beam
      if (makeSlagBeam && c >= beamStart && c < beamStart + beamLen) {
        cell.state = 'SOLID';
        cell.kind = 'SLAG';
        cell.hp = this.getChassisDef().slagHits;
        row[c] = cell;
        continue;
      }

      // Open pockets shrink dynamically as depth block density rises
      const pocketChance = Math.max(0.012, 0.055 - densityBoost * 0.2);
      if (r > 7 && this.rng.next() < pocketChance) {
        row[c] = cell;
        continue;
      }

      // Special blocks by stratum
      const roll = this.rng.next();
      if (roll < rivetChance && c > 0 && c < GRID_COLS - 1 && r % 4 === 0) {
        cell.state = 'SOLID';
        cell.kind = 'RIVET';
        cell.hp = 99;
        row[c] = cell;
        continue;
      }

      if (roll < rivetChance + crystalChance) {
        cell.state = 'SOLID';
        cell.kind = 'CRYSTAL';
        cell.color = this.rng.int(0, colorCount - 1);
        cell.hp = 1;
        row[c] = cell;
        continue;
      }

      if (roll < rivetChance + crystalChance + conductorChance) {
        cell.state = 'SOLID';
        cell.kind = 'CONDUCTOR';
        cell.color = -1;
        cell.hp = 2;
        row[c] = cell;
        continue;
      }

      if (roll < rivetChance + crystalChance + conductorChance + slagDensity && r > 10) {
        cell.state = 'SOLID';
        cell.kind = 'SLAG';
        cell.hp = this.getChassisDef().slagHits;
        row[c] = cell;
        continue;
      }

      const specialBase = rivetChance + crystalChance + conductorChance + slagDensity;
      const isGravelTrial = this.config.mode === 'TRIAL' && this.config.trialId === 'GRAVEL_AVALANCHE';
      const isVolatileTrial = this.config.mode === 'TRIAL' && this.config.trialId === 'VOLATILE_CHAIN';

      const geodeChance = r > 12 && stratum.id <= 8 ? 0.022 : 0;
      const cryoVentChance = stratum.id >= 2 && stratum.id <= 8 ? 0.015 : 0;
      const magmaNodeChance = (stratum.id >= 3 && stratum.id <= 8) || isVolatileTrial ? (isVolatileTrial ? 0.055 : 0.018) : 0;
      const gravelChance = r > 12 ? (isGravelTrial ? 0.14 : stratum.id <= 6 ? 0.045 + deep150 * 0.025 : 0.028) : 0;
      const bounceChance = r > 40 ? (isGravelTrial ? 0.055 : 0.016) : 0;
      const resonanceVeinChance = r > 24 && stratum.id <= 8 ? 0.02 : 0;
      const supportBeamChance = r > 18 && stratum.id <= 8 ? 0.026 : 0;
      const gasChance = r >= 155 || isVolatileTrial ? (isVolatileTrial ? 0.075 : 0.028) : 0;
      const acidChance = r >= 200 ? 0.024 : 0;
      const gravChance = r > 1100 ? 0.016 : 0;
      const mineBase = r >= 220 || isVolatileTrial ? (isVolatileTrial ? 0.032 : 0.022) : 0;
      const mineChance = mineBase * (this.hasOvercharge('OC_TESLA_COIL') ? 2 : 1);
      const cacheRandomChance = r > 90 && r % 47 === 0 ? 0.02 : 0;
      const prismChance = r > 110 && stratum.id <= 8 ? (this.directorMode === 'APEX_CHALLENGE' ? 0.024 : 0.013) : 0;
      const pyriteChance =
        r >= 95 || isVolatileTrial
          ? isVolatileTrial
            ? 0.032
            : this.directorMode === 'APEX_CHALLENGE'
              ? 0.028
              : 0.022
          : 0;
      const magnetChance = r > 240 && stratum.id <= 8 ? 0.014 : 0;
      const cryoSlagChance = r >= 165 && stratum.id <= 8 ? 0.032 : 0;
      const seismicBellChance = r > 400 && stratum.id <= 8 ? (this.directorMode === 'APEX_CHALLENGE' ? 0.02 : 0.013) : 0;
      const bioSporeChance =
        r > 480 && stratum.id <= 8
          ? 0.018
          : r > 45 && this.directorMode === 'MERCY_DROP'
            ? 0.022
            : 0;

      let acc = specialBase;
      const spawnSpec = (kind: CellState, hp = 1) => {
        cell.state = 'SOLID';
        cell.kind = kind;
        cell.color = -1;
        cell.hp = hp;
        row[c] = cell;
      };

      if (roll < (acc += geodeChance)) {
        spawnSpec('GEODE', 1);
        continue;
      }
      if (roll < (acc += cryoVentChance)) {
        spawnSpec('CRYO_VENT', 1);
        continue;
      }
      if (roll < (acc += magmaNodeChance)) {
        spawnSpec('MAGMA_NODE', 1);
        continue;
      }
      if (roll < (acc += gravelChance)) {
        spawnSpec('GRAVEL', 1);
        continue;
      }
      if (roll < (acc += bounceChance)) {
        spawnSpec('BOUNCE_PAD', 1);
        continue;
      }
      if (roll < (acc += resonanceVeinChance)) {
        spawnSpec('RESONANCE_VEIN', 1);
        continue;
      }
      if (roll < (acc += supportBeamChance)) {
        spawnSpec('SUPPORT_BEAM', 1);
        continue;
      }
      if (roll < (acc += gasChance)) {
        spawnSpec('GAS_POCKET', 1);
        continue;
      }
      if (roll < (acc += acidChance)) {
        spawnSpec('ACID_VAT', 1);
        continue;
      }
      if (roll < (acc += gravChance)) {
        spawnSpec('GRAV_WELL', 1);
        continue;
      }
      if (roll < (acc += mineChance)) {
        spawnSpec('SHOCK_MINE', 1);
        continue;
      }
      if (roll < (acc += cacheRandomChance)) {
        spawnSpec('TREASURE_CACHE', 1);
        continue;
      }
      if (roll < (acc += prismChance)) {
        const leftColored = c > 0 && isColoredClusterKind(row[c - 1].kind);
        const upCell = this.getCell(r - 1, c);
        const upColored = isColoredClusterKind(upCell.kind);
        if (!(leftColored && upColored)) {
          spawnSpec('PRISM_CORE', 1);
          continue;
        }
      }
      if (roll < (acc += pyriteChance)) {
        spawnSpec('PYRITE_CHARGE', 1);
        continue;
      }
      if (roll < (acc += magnetChance)) {
        spawnSpec('MAGNET_COIL', 2);
        continue;
      }
      if (roll < (acc += cryoSlagChance)) {
        spawnSpec('CRYO_SLAG', 2);
        continue;
      }
      if (roll < (acc += seismicBellChance)) {
        spawnSpec('SEISMIC_BELL', 2);
        continue;
      }
      if (roll < (acc += bioSporeChance)) {
        spawnSpec('BIO_SPORE', 1);
        continue;
      }

      // Standard & Variant colored blocks (strictly low cluster bias + heavy geological rock)
      let chosenColor = this.rng.int(0, colorCount - 1);
      const leftColor = c > 0 && isColoredClusterKind(row[c - 1].kind) ? row[c - 1].color : -1;
      const topCell = this.getCell(r - 1, c);
      const topColor = isColoredClusterKind(topCell.kind) ? topCell.color : -1;

      if (leftColor >= 0 && this.rng.next() < 0.07) {
        chosenColor = leftColor;
      } else if (topColor >= 0 && this.rng.next() < 0.05) {
        chosenColor = topColor;
      }

      // Anti-ignition guarantee (Section 7.2): never spawn a 4+ group!
      row[c].state = 'SOLID';
      if (roll < acc + phaseChance) {
        row[c].kind = 'PHASE';
        row[c].hp = 1;
        row[c].altColor = (chosenColor + 1 + this.rng.int(0, colorCount - 2)) % colorCount;
      } else {
        const variantRoll = this.rng.next();
        const heavyThreshold =
          r >= 150
            ? (this.directorMode === 'APEX_CHALLENGE' ? 0.22 : 0.15) + deep150 * 0.06
            : this.directorMode === 'APEX_CHALLENGE'
              ? 0.12
              : 0.08;
        const spongeFloor = this.directorMode === 'MERCY_DROP' && r >= 45 ? 0.8 : 0.91;
        if (r >= 30 && variantRoll < heavyThreshold) {
          row[c].kind = 'HEAVY_ORE';
          row[c].hp = r >= 300 ? 4 : 3;
        } else if (r >= 8 && r < 2200 && variantRoll >= spongeFloor) {
          row[c].kind = 'POROUS_SPONGE';
          row[c].hp = 1;
        } else {
          row[c].kind = 'SOLID';
          row[c].hp = 1;
        }
      }
      row[c].color = chosenColor;

      // Temporarily place row to test flood-fill size
      this.grid.set(r, row);
      if (this.countSameColorClusterAt(r, c, chosenColor) >= 4) {
        // Pick a safe alternative color
        for (let attempt = 1; attempt < colorCount; attempt++) {
          const alt = (chosenColor + attempt) % colorCount;
          row[c].color = alt;
          if (this.countSameColorClusterAt(r, c, alt) < 4) {
            break;
          }
        }
      }
    }

    // Apply Non-Linear 13-Col Room Sculpting while guaranteeing passability & anti-pit safety
    if (rowArch !== 'STANDARD') {
      const makeCell = (kind: CellState, hp = 1, col = -1): Cell => {
        const mc = makeEmptyCell();
        mc.state = kind === 'EMPTY' ? 'EMPTY' : 'SOLID';
        mc.kind = kind;
        mc.hp = hp;
        mc.color = col;
        if (kind === 'BEDROCK') mc.maxHp = hp;
        return mc;
      };
      const makeBedrock = () => makeCell('BEDROCK', 14);
      const slagHp = this.getChassisDef().slagHits;

      if (rowArch === 'NARROWS') {
        for (const bc of [0, 1, 2, GRID_COLS - 3, GRID_COLS - 2, GRID_COLS - 1]) {
          row[bc] = r % 2 === 0 ? makeBedrock() : makeCell('SLAG', slagHp);
        }
        row[3] = makeCell('SLAG', slagHp);
        row[GRID_COLS - 4] = makeCell('SLAG', slagHp);
        if (r % 3 !== 0) row[CENTER_COL] = makeEmptyCell();
      } else if (rowArch === 'TWIN_TUNNELS') {
        row[0] = makeBedrock();
        row[GRID_COLS - 1] = makeBedrock();
        row[CENTER_COL] = r % 3 === 0 ? makeCell('SUPPORT_BEAM', 1) : makeBedrock();
        if (r % 4 !== 0) {
          row[CENTER_COL - 3] = makeEmptyCell();
          row[CENTER_COL + 3] = makeEmptyCell();
        }
      } else if (rowArch === 'ZIGZAG_CORRIDOR') {
        const zigLeft = Math.floor(r / 3) % 2 === 0;
        if (zigLeft) {
          for (let zc = 0; zc <= 5; zc++) row[zc] = zc <= 2 ? makeBedrock() : makeCell('SLAG', slagHp);
          if (r % 3 === 1) row[CENTER_COL + 3] = makeEmptyCell();
          this.forcedPathCol = CENTER_COL + 3;
        } else {
          for (let zc = GRID_COLS - 6; zc < GRID_COLS; zc++) row[zc] = zc >= GRID_COLS - 3 ? makeBedrock() : makeCell('SLAG', slagHp);
          if (r % 3 === 1) row[CENTER_COL - 3] = makeEmptyCell();
          this.forcedPathCol = CENTER_COL - 3;
        }
      } else if (rowArch === 'OPEN_CAVERN') {
        const isBridgeRow = this.roomRowsLeft % 4 === 1;
        if (!isBridgeRow) {
          for (let cc = 2; cc <= GRID_COLS - 3; cc++) {
            if (row[cc].kind === 'OXYGEN' || row[cc].kind === 'RESONANCE_VEIN') continue;
            row[cc] = makeEmptyCell();
          }
          if (this.roomRowsLeft % 2 === 0) {
            row[1] = makeCell('SUPPORT_BEAM', 1);
            row[GRID_COLS - 2] = makeCell('SUPPORT_BEAM', 1);
          }
        } else {
          row[CENTER_COL] = makeCell('SOLID', 1, r % colorCount);
        }
      } else if (rowArch === 'TECTONIC_NARROWING') {
        // Bedrock walls close progressively inward toward forcedPathCol then reopen
        const phase = Math.abs(this.roomRowsLeft - 4.5); // 3.5 -> 0.5 -> 3.5
        const halfOpen = Math.max(1, Math.round(1 + phase * 1.1));
        const fc = this.forcedPathCol;
        for (let cc = 0; cc < GRID_COLS; cc++) {
          if (Math.abs(cc - fc) > halfOpen) {
            row[cc] = Math.abs(cc - fc) > halfOpen + 1 ? makeBedrock() : makeCell('SLAG', slagHp);
          } else if (cc === fc && r % 3 !== 0) {
            row[cc] = makeEmptyCell();
          }
        }
        if (this.roomRowsLeft === 4) {
          row[fc] = makeCell('RESONANCE_VEIN', 1);
        }
      } else if (rowArch === 'ABYSSAL_GROTTO') {
        // Expansive 11-column subterranean chamber encouraging horizontal camera panning!
        if (this.roomRowsLeft >= 8 || this.roomRowsLeft <= 1) {
          row[0] = makeBedrock();
          row[1] = makeBedrock();
          row[GRID_COLS - 2] = makeBedrock();
          row[GRID_COLS - 1] = makeBedrock();
        } else {
          const isStepBridge = this.roomRowsLeft === 5;
          for (let cc = 1; cc <= GRID_COLS - 2; cc++) {
            if (!isStepBridge) {
              if (row[cc].kind === 'OXYGEN' || row[cc].kind === 'RESONANCE_VEIN') continue;
              row[cc] = makeEmptyCell();
            }
          }
          row[0] = makeCell('SUPPORT_BEAM', 1);
          row[GRID_COLS - 1] = makeCell('SUPPORT_BEAM', 1);
          if (this.roomRowsLeft === 7) {
            row[2] = makeCell('CRYSTAL', 1, r % colorCount);
            row[GRID_COLS - 3] = makeCell('GEODE', 1);
          } else if (this.roomRowsLeft === 3) {
            const wingCol = (r >> 3) % 2 === 0 ? 1 : GRID_COLS - 2;
            row[wingCol] = makeCell('TREASURE_CACHE', 1);
            row[CENTER_COL] = makeCell('OXYGEN', 1);
          } else if (this.roomRowsLeft === 2) {
            row[2] = makeCell('HEAVY_ORE', 3, 0);
            row[GRID_COLS - 3] = makeCell('HEAVY_ORE', 3, 1 % colorCount);
          }
        }
      } else if (rowArch === 'TECTONIC_FISSURE') {
        // Winding 3-cell open fault line framed on both sides by near-unbreakable Bedrock
        if (this.forcedPathCol <= 2) this.forcedPathDir = 1;
        else if (this.forcedPathCol >= GRID_COLS - 3) this.forcedPathDir = -1;
        this.forcedPathCol = Math.max(2, Math.min(GRID_COLS - 3, this.forcedPathCol + this.forcedPathDir));
        const fc = this.forcedPathCol;
        for (let cc = 0; cc < GRID_COLS; cc++) {
          const dist = Math.abs(cc - fc);
          if (dist >= 3) {
            row[cc] = makeBedrock();
          } else if (dist === 2) {
            row[cc] = makeCell('SLAG', slagHp);
          } else if (cc === fc && r % 2 === 0) {
            row[cc] = makeEmptyCell();
          } else {
            row[cc] = makeCell(r % 5 === 0 && cc === fc ? 'CRYSTAL' : 'SOLID', 1, (cc + r) % colorCount);
          }
        }
      } else if (rowArch === 'COMPACTION_CHAMBER') {
        row[0] = makeBedrock();
        row[1] = makeBedrock();
        row[GRID_COLS - 2] = makeBedrock();
        row[GRID_COLS - 1] = makeBedrock();
        if (this.roomRowsLeft === 5) {
          row[3] = makeCell('GRAVEL', 1);
          row[CENTER_COL] = makeCell('HEAVY_ORE', 3, 0);
          row[GRID_COLS - 4] = makeCell('GRAVEL', 1);
        } else if (this.roomRowsLeft === 3) {
          for (let cc = 3; cc <= GRID_COLS - 4; cc++) row[cc] = makeEmptyCell();
        } else if (this.roomRowsLeft === 1) {
          row[CENTER_COL - 1] = makeCell('GEODE', 1);
          row[CENTER_COL] = makeCell('RESONANCE_VEIN', 1);
          row[CENTER_COL + 1] = makeCell('CRYO_SLAG', 2);
        }
      } else if (rowArch === 'LABYRINTH_CHOKE') {
        // Alternating horizontal galleries and forced Bedrock shelves with a single 2-col choke gate!
        const stage = (9 - this.roomRowsLeft) % 3;
        if (stage === 0 || stage === 1) {
          // Open transverse corridor so player can run across to align under next gate
          if (stage === 1 && this.roomRowsLeft < 8) {
            this.forcedPathCol = this.forcedPathCol < CENTER_COL ? this.rng.int(8, 10) : this.rng.int(2, 4);
          }
          for (let cc = 1; cc <= GRID_COLS - 2; cc++) {
            row[cc] = makeEmptyCell();
          }
          row[0] = makeBedrock();
          row[GRID_COLS - 1] = makeBedrock();
          if (stage === 0) {
            row[CENTER_COL] = makeCell('SUPPORT_BEAM', 1);
          }
        } else {
          // Forced Bedrock floor shelf with only a 2-col breakable choke at [fc, fc+1]
          const fc = Math.max(1, Math.min(GRID_COLS - 3, this.forcedPathCol));
          for (let cc = 0; cc < GRID_COLS; cc++) {
            if (cc === fc || cc === fc + 1) {
              row[cc] = cc === fc ? makeCell('SLAG', slagHp) : makeCell('SOLID', 1, r % colorCount);
            } else {
              row[cc] = makeBedrock();
            }
          }
        }
      } else if (rowArch === 'SECRET_VAULT') {
        const leftSide = (r >> 3) % 2 === 0;
        const gateCol = leftSide ? 3 : GRID_COLS - 4;
        const vaultInner = leftSide ? [1, 2] : [GRID_COLS - 3, GRID_COLS - 2];
        row[0] = makeBedrock();
        row[GRID_COLS - 1] = makeBedrock();
        row[gateCol] = this.roomRowsLeft === 2 ? makeCell('SUPPORT_BEAM', 1) : makeCell('SLAG', slagHp);
        if (this.roomRowsLeft === 2) {
          row[vaultInner[1]] = makeCell('TREASURE_CACHE', 1);
          row[vaultInner[0]] = makeCell('RESONANCE_VEIN', 1);
        } else if (this.roomRowsLeft === 3) {
          row[vaultInner[0]] = makeEmptyCell();
          row[vaultInner[1]] = makeCell('GEODE', 1);
        }
      } else if (rowArch === 'MINING_HALL') {
        if (this.roomRowsLeft % 2 === 0) {
          row[3] = makeCell('SUPPORT_BEAM', 1);
          row[GRID_COLS - 4] = makeCell('SUPPORT_BEAM', 1);
        }
        if (this.roomRowsLeft === 3) {
          row[CENTER_COL] = makeCell('RESONANCE_VEIN', 1);
        } else if (row[CENTER_COL].state !== 'EMPTY' && row[CENTER_COL].kind === 'SOLID') {
          row[CENTER_COL] = makeCell('CRYSTAL', 1, r % colorCount);
        }
      } else if (rowArch === 'SWAP_LOCK_VAULT') {
        const cA = (r >> 2) % colorCount;
        const cB = (cA + 1) % colorCount;
        if (this.roomRowsLeft === 3) {
          for (let cc = CENTER_COL - 2; cc <= CENTER_COL + 2; cc++) row[cc] = makeEmptyCell();
          row[0] = makeBedrock();
          row[GRID_COLS - 1] = makeBedrock();
        } else if (this.roomRowsLeft === 2) {
          for (let cc = 0; cc < CENTER_COL - 2; cc++) row[cc] = cc === 0 ? makeBedrock() : makeCell('SLAG', slagHp);
          row[CENTER_COL - 2] = makeCell('SOLID', 1, cA);
          row[CENTER_COL - 1] = makeCell('SOLID', 1, cA);
          row[CENTER_COL] = makeCell('SOLID', 1, cB);
          row[CENTER_COL + 1] = makeCell('SOLID', 1, cA);
          row[CENTER_COL + 2] = makeCell('CRYSTAL', 1, cA);
          for (let cc = CENTER_COL + 3; cc < GRID_COLS; cc++) row[cc] = cc === GRID_COLS - 1 ? makeBedrock() : makeCell('SLAG', slagHp);
        } else if (this.roomRowsLeft === 1) {
          row[CENTER_COL] = makeCell('TREASURE_CACHE', 1);
          row[CENTER_COL - 1] = makeCell('GEODE', 1);
          row[CENTER_COL + 1] = makeCell('OXYGEN', 1);
        }
      } else if (rowArch === 'PRISM_BRIDGE_PUZZLE') {
        const cP = r % colorCount;
        const cQ = (cP + 2) % colorCount;
        if (this.roomRowsLeft === 3) {
          row[CENTER_COL - 1] = makeEmptyCell();
          row[CENTER_COL] = makeEmptyCell();
          row[CENTER_COL + 1] = makeEmptyCell();
        } else if (this.roomRowsLeft === 2) {
          row[CENTER_COL - 3] = makeCell('SLAG', slagHp);
          row[CENTER_COL - 2] = makeCell('SOLID', 1, cP);
          row[CENTER_COL - 1] = makeCell('SOLID', 1, cP);
          row[CENTER_COL] = makeCell('PRISM_CORE', 1);
          row[CENTER_COL + 1] = makeCell('SOLID', 1, cQ);
          row[CENTER_COL + 2] = makeCell('SOLID', 1, cP);
          row[CENTER_COL + 3] = makeCell('SLAG', slagHp);
        } else if (this.roomRowsLeft === 1) {
          row[CENTER_COL] = makeCell('RESONANCE_VEIN', 1);
        }
      } else if (rowArch === 'MINE_CORRIDOR_PUZZLE') {
        const cM = (r >> 1) % colorCount;
        const cN = (cM + 1) % colorCount;
        if (this.roomRowsLeft % 2 === 0) {
          row[2] = makeCell('SHOCK_MINE', 1);
          row[GRID_COLS - 3] = makeCell('SHOCK_MINE', 1);
          row[CENTER_COL - 2] = makeCell('SOLID', 1, cM);
          row[CENTER_COL - 1] = makeCell('SOLID', 1, cM);
          row[CENTER_COL] = makeCell('SOLID', 1, cN);
          row[CENTER_COL + 1] = makeCell('SOLID', 1, cM);
          row[CENTER_COL + 2] = makeCell('SOLID', 1, cM);
        } else if (this.roomRowsLeft === 1) {
          row[CENTER_COL] = makeCell('GEODE', 1);
        }
      } else if (rowArch === 'GRAVITY_KEY_SHAFT') {
        const cG = (r + 1) % colorCount;
        const cH = (cG + 1) % colorCount;
        if (this.roomRowsLeft === 4) {
          row[CENTER_COL - 2] = makeCell('HEAVY_ORE', 3);
          row[CENTER_COL + 2] = makeCell('HEAVY_ORE', 3);
          row[CENTER_COL - 1] = makeCell('GRAVEL', 1);
          row[CENTER_COL + 1] = makeCell('GRAVEL', 1);
          row[CENTER_COL] = makeCell('SUPPORT_BEAM', 1);
        } else if (this.roomRowsLeft === 3) {
          row[CENTER_COL - 2] = makeCell('SOLID', 1, cG);
          row[CENTER_COL - 1] = makeCell('SOLID', 1, cH);
          row[CENTER_COL] = makeCell('SOLID', 1, cG);
          row[CENTER_COL + 1] = makeCell('SOLID', 1, cG);
          row[CENTER_COL + 2] = makeCell('SOLID', 1, cG);
        } else if (this.roomRowsLeft === 1) {
          row[CENTER_COL] = makeCell('RESONANCE_VEIN', 1);
          row[CENTER_COL - 2] = makeCell('GEODE', 1);
          row[CENTER_COL + 2] = makeCell('GEODE', 1);
        }
      }

      // Safety invariant A: prevent > 4 consecutive empty vertical air rows in any column
      for (let c = 0; c < GRID_COLS; c++) {
        if (row[c].state === 'EMPTY') {
          let streak = 0;
          for (let kr = 1; kr <= 4; kr++) {
            if (this.getCell(r - kr, c).state === 'EMPTY') streak++;
            else break;
          }
          if (streak >= 4) {
            row[c] = makeCell('SOLID', 1, (c + r) % colorCount);
          }
        }
      }

      // Safety invariant B: guarantee at least 2 freely passable/drillable cols & path never blocked by unbreakable stone
      let passableCount = 0;
      for (let c = 0; c < GRID_COLS; c++) {
        if (row[c].kind !== 'RIVET' && row[c].kind !== 'MONOLITH' && row[c].kind !== 'BEDROCK') passableCount++;
      }
      if (passableCount < 2) {
        const fc = Math.max(1, Math.min(GRID_COLS - 2, this.forcedPathCol));
        row[fc] = makeCell('SOLID', 1, 0);
        row[fc + 1] = makeCell('SOLID', 1, 1 % colorCount);
      }
    }

    this.grid.set(r, row);

    // Pacing guaranteed Oxygen capsule every 28-31 rows (scarce adult survival tension)
    const o2Interval = r >= 150 ? 31 : 28;
    if (!this.hasOvercharge('OC_ANAEROBIC') && r - this.lastOxygenCapsuleRow >= o2Interval && r > 12) {
      const col = this.rng.int(1, GRID_COLS - 2);
      const cap = makeEmptyCell();
      cap.state = 'SOLID';
      cap.kind = 'OXYGEN';
      cap.hp = 1;
      row[col] = cap;
      const above = this.getCell(r - 1, col);
      if (above.kind === 'RIVET' || above.kind === 'BEDROCK') {
        above.kind = 'SOLID';
        above.color = this.rng.int(0, colorCount - 1);
        above.hp = 1;
      }
      this.lastOxygenCapsuleRow = r;
    }

    // Guaranteed once-per-stratum Ancient Artifact Pod (prioritizes undiscovered artifacts!)
    const stratumSpanEnd = Math.min(stratum.depthEnd, 5000);
    if (
      this.config.mode !== 'DUEL' &&
      !this.spawnedArtifactStrata.has(stratum.id) &&
      r >= stratum.depthStart + 65 &&
      r < stratumSpanEnd - 40 &&
      !(this.config.mode === 'CAMPAIGN' && (CAMPAIGN_BREACH_ROWS as readonly number[]).includes(r)) &&
      r % 250 !== 0 &&
      (r >= stratum.depthStart + 180 || this.rng.next() < 0.045)
    ) {
      const stratumArts = ARTIFACTS.filter((a) => a.stratumId === stratum.id);
      const ownedSet = new Set([...(this.config.archive.discoveredArtifacts || []), ...this.discoveredArtifacts]);
      const unowned = stratumArts.filter((a) => !ownedSet.has(a.id));
      const pool = unowned.length > 0 ? unowned : stratumArts;
      if (pool.length > 0 && (unowned.length > 0 || this.rng.next() < 0.65)) {
        const chosenArt = this.rng.pick(pool);
        const col = this.rng.int(1, GRID_COLS - 2);
        const pod = makeEmptyCell();
        pod.state = 'SOLID';
        pod.kind = 'ARTIFACT_POD';
        pod.artifactId = chosenArt.id;
        pod.hp = 1;
        row[col] = pod;
        this.spawnedArtifactStrata.add(stratum.id);
      }
    }

    // Secret Phase Key (Stratum I between 310m and 430m)
    if (
      this.config.mode === 'CAMPAIGN' &&
      !this.phaseKeySpawned &&
      r >= 320 &&
      r <= 420 &&
      this.rng.next() < 0.08
    ) {
      this.phaseKeySpawned = true;
      const pk = makeEmptyCell();
      pk.state = 'SOLID';
      pk.kind = 'PHASE_KEY';
      pk.hp = 99;
      row[CENTER_COL - 1] = pk;
    }

    // Ghost Echo from previous run death
    if (
      this.config.archive.lastDeathEcho &&
      r === Math.max(15, this.config.archive.lastDeathEcho.depth)
    ) {
      const echo = makeEmptyCell();
      echo.state = 'SOLID';
      echo.kind = 'GHOST_ECHO';
      echo.hp = 99;
      echo.echoModuleId = this.config.archive.lastDeathEcho.moduleId;
      row[CENTER_COL] = echo;
    }

    // Resonance Monolith (rare in Strata II-IV)
    if (r > 520 && r % 145 === 0 && r % 250 !== 0) {
      const mCol = this.rng.int(1, GRID_COLS - 2);
      const mono = makeEmptyCell();
      mono.state = 'SOLID';
      mono.kind = 'MONOLITH';
      mono.monolithColor = this.rng.int(0, colorCount - 1);
      mono.hp = 99;
      row[mCol] = mono;
    }

      // Salvage Extraction Tube if infra unlocked
    if (
      this.config.archive.infra.salvageCapsule > 0 &&
      r > 120 &&
      r % 380 === 0
    ) {
      const tube = makeEmptyCell();
      tube.state = 'SOLID';
      tube.kind = 'EXTRACTION_TUBE';
      tube.hp = 1;
      row[this.rng.int(1, GRID_COLS - 2)] = tube;
    }

    // Seed natural real-pixel fluid reservoirs in deep grottos, fissures & caverns
    if (r > 22 && this.config.mode !== 'DUEL') {
      const rowArchNow = this.rowMeta.get(r)?.archetype || 'STANDARD';
      if (rowArchNow === 'ABYSSAL_GROTTO' || rowArchNow === 'OPEN_CAVERN' || rowArchNow === 'TECTONIC_FISSURE') {
        for (let cc = 1; cc < GRID_COLS - 1; cc++) {
          if (row[cc].state === 'EMPTY' && this.rng.next() < 0.22) {
            const fluidKind =
              stratum.id >= 4 && this.rng.next() < 0.45
                ? F_LAVA
                : stratum.id === 2 && this.rng.next() < 0.45
                  ? F_CRYO
                  : stratum.id >= 3 && this.rng.next() < 0.35
                    ? F_ACID
                    : F_WATER;
            this.fluids.seedPool(r, cc, fluidKind, 4, 3, 0.78);
          }
        }
      }
      // Intelligent Enemy Ecosystem spawning (skip tutorial & surface < 35m)
      this.enemies.spawnEnemiesForRow(r, rowArchNow, stratum.id, this.rng, (gr, gc) =>
        gr === r ? row[gc] || makeEmptyCell() : this.getCell(gr, gc)
      );
    }
  }

  private countSameColorClusterAt(startR: number, startC: number, color: number): number {
    if (color < 0) return 0;
    const visited = new Set<string>();
    const queue: [number, number][] = [[startR, startC]];
    visited.add(`${startR},${startC}`);
    while (queue.length > 0) {
      const [r, c] = queue.shift()!;
      const dirs = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];
      for (const [dr, dc] of dirs) {
        const nr = r + dr;
        const nc = c + dc;
        const key = `${nr},${nc}`;
        if (visited.has(key) || nc < 0 || nc >= GRID_COLS || nr < 0) continue;
        const neighbor = this.getCell(nr, nc);
        if (
          neighbor.state !== 'EMPTY' &&
          isColoredClusterKind(neighbor.kind) &&
          neighbor.color === color
        ) {
          visited.add(key);
          queue.push([nr, nc]);
        }
      }
    }
    return visited.size;
  }

  public injectGarbageRows(count: number): void {
    const insertRow = Math.max(this.minPrunedRow + 1, Math.floor(this.py) - 7);
    const stratum = this.getStratumForRow(Math.floor(this.py));
    for (let i = 0; i < count; i++) {
      const r = insertRow - i;
      if (r < 0) continue;
      for (let c = 0; c < GRID_COLS; c++) {
        if (this.getCell(r, c).state === 'EMPTY' && this.rng.next() < 0.78) {
          const slag = makeEmptyCell();
          slag.state = 'FALLING';
          slag.kind = 'SLAG';
          slag.hp = this.getChassisDef().slagHits;
          slag.isGarbage = true;
          this.setCell(r, c, slag);
        }
      }
    }
    this.addFloatingText(4.5, insertRow, `¡ESCORIA RIVAL ×${count}!`, undefined, stratum.blockColors[0]);
  }

  // ==================== MAIN 60 HZ TICK ====================

  public step(input: InputState): void {
    if (!this.beginTickAndCheckInputs(input)) return;
    this.stepGridMovementWithLerp(input);
    this.stepTerrainState(input.slamHeld);
    this.finishTickWorldEvents();
  }

  public beginTickAndCheckInputs(input: InputState): boolean {
    if (this.finished) return false;

    if (this.p1DownedTimer > 0) {
      this.p1DownedTimer--;
      if ((this.coopPartner && this.coopPartner.state === 'downed') || this.p1DownedTimer <= 0) {
        this.coopDownedFinalizing = true;
        this.triggerDeath(this.p1DownedCause);
        this.coopDownedFinalizing = false;
        return false;
      }
    }

    // Pause simulation during interactive Campaign Story Transmissions, Elevator Prompts, or In-Run Cinematics
    if (this.pendingStory || this.pendingElevator || this.pendingCinematic) {
      this.updateFX();
      return false;
    }

    this.frameCount++;
    if (this.activityPulseFrames > 0) this.activityPulseFrames--;

    if (this.frameCount === 1 && this.config.mode === 'CAMPAIGN' && (this.config.startDepth || 0) === 0) {
      this.tryTriggerStoryByEvent('PROLOGUE');
      if (this.pendingStory) {
        this.updateFX();
        return false;
      }
    }

    if (this.activeTicker) {
      this.activeTicker.timer--;
      if (this.activeTicker.timer <= 0) this.activeTicker = null;
    }

    // Active Tactical Belt Gadgets [1], [2], [3]
    if (input.gadget1Pressed) this.useBeltGadget(0);
    if (input.gadget2Pressed) this.useBeltGadget(1);
    if (input.gadget3Pressed) this.useBeltGadget(2);

    // Hitstop & cinematography decay (preserves input buffer!)
    if (this.whiteFlashFrames > 0) this.whiteFlashFrames--;
    if (this.chromaFlashFrames > 0) this.chromaFlashFrames--;
    if (this.metronomeOnBeatFlash > 0) this.metronomeOnBeatFlash--;
    if (this.fallShockFlashFrames > 0) this.fallShockFlashFrames--;
    if (this.hurtFlashTimer > 0) this.hurtFlashTimer--;
    if (this.landSquashTimer > 0) this.landSquashTimer--;
    if (this.tetherCooldown > 0) this.tetherCooldown--;
    if (this.climbStaminaDelay > 0) this.climbStaminaDelay--;
    if (this.activeTetherBeam) {
      this.activeTetherBeam.life--;
      if (this.activeTetherBeam.life <= 0) this.activeTetherBeam = null;
    }
    if (this.cinematicCallout) {
      this.cinematicCallout.timer--;
      if (this.cinematicCallout.timer <= 0) this.cinematicCallout = null;
    }
    if (this.cinematicBarsTimer > 0) {
      this.cinematicBarsTimer--;
      this.cinematicBarRatio = Math.min(1, this.cinematicBarRatio + 0.14);
    } else {
      this.cinematicBarRatio = Math.max(0, this.cinematicBarRatio - 0.1);
    }
    this.timeScale += (1.0 - this.timeScale) * 0.14;
    if (Math.abs(1.0 - this.timeScale) < 0.015) this.timeScale = 1.0;
    this.chromaticAberration *= 0.85;
    if (this.chromaticAberration < 0.02) this.chromaticAberration = 0;

    if (this.shakeTimer > 0) {
      this.shakeTimer--;
      if (this.shakeTimer === 0) {
        this.shakeX = 0;
        this.shakeY = 0;
      }
    }
    this.camTrauma = Math.max(0, this.camTrauma - DT * 1.9);
    this.camZoomImpulse *= 0.86;
    if (Math.abs(this.camZoomImpulse) < 0.001) this.camZoomImpulse = 0;
    this.camKickX *= 0.72;
    this.camKickY *= 0.72;
    if (Math.abs(this.camKickX) < 0.05) this.camKickX = 0;
    if (Math.abs(this.camKickY) < 0.05) this.camKickY = 0;

    if (this.p1DownedTimer > 0) {
      this.bufferedAction = null;
      this.bufferTimer = 0;
    } else if (input.tetherPressed) {
      this.bufferedAction = 'TETHER';
      this.bufferTimer = INPUT_BUFFER_FRAMES;
    } else if (input.drillPressed) {
      this.bufferedAction = 'DRILL';
      this.bufferTimer = INPUT_BUFFER_FRAMES;
    } else if (input.swapLeftPressed) {
      this.bufferedAction = 'SWAP_L';
      this.bufferTimer = INPUT_BUFFER_FRAMES;
    } else if (input.swapRightPressed) {
      this.bufferedAction = 'SWAP_R';
      this.bufferTimer = INPUT_BUFFER_FRAMES;
    } else if (this.bufferTimer > 0) {
      this.bufferTimer--;
      if (this.bufferTimer === 0) this.bufferedAction = null;
    }

    if (this.hitstopFrames > 0) {
      this.hitstopFrames--;
      this.updateFX();
      return false;
    }

    // Dynamic Difficulty Adjustment (DDA) automatically scales up to 5,000m
    const depthProgress = Math.min(3.2, this.depthMeters / 1500);
    const descentSpeedMult = Number((1 + depthProgress * 0.42).toFixed(3));
    const blockDensityBoost = Number(
      Math.min(0.32, (this.depthMeters / 4200) * 0.28 + (this.depthMeters > 3200 ? 0.04 : 0)).toFixed(3)
    );
    this.setDynamicDifficulty(descentSpeedMult, blockDensityBoost);
    const ddaTier = Math.floor(this.depthMeters / 350);
    if (ddaTier > this.ddaLastTierNotified && this.depthMeters > 50) {
      this.ddaLastTierNotified = ddaTier;
      this.fx.addFloatingText(
        CENTER_COL + 0.5,
        Math.max(2, this.py - 2.2),
        `PRESIÓN ×${descentSpeedMult.toFixed(2)}`,
        `DENSIDAD +${Math.round(blockDensityBoost * 100)}%`,
        '#FB923C',
        1.15
      );
    }

    // Adaptive multi-theme 16th-note soundtrack & metronome tick
    soundEngine.tickMetronome(this.getStratumForRow(this.depthMeters).id, true, this.hasAnyActiveIgnition(), {
      comboMult: this.comboMultiplier,
      comboCount: this.comboCount,
      styleRank: this.styleRank,
      overdriveActive: this.overdriveTimer > 0,
      guardianActive: Boolean(this.activeGuardian),
      guardianPhase2: this.activeGuardian?.phase === 2,
      hazardActive: Boolean(this.activeHazard && this.activeHazard.activeTimer > 0 && this.activeHazard.warningTimer <= 0),
      inLastBreath: this.inLastBreath,
      feverActive: Boolean(this.activeFever),
      isFallingFast: this.playerState === 'falling' && this.vy > 10,
    });

    // Style rank smooth decay
    if (this.styleDecayTimer > 0) {
      this.styleDecayTimer--;
    } else if (this.styleScore > 0) {
      const drop = this.rankIndex(this.styleRank) >= 4 ? 1.8 : 1.1;
      this.styleScore = Math.max(0, this.styleScore - drop);
      this.styleRank = this.computeStyleRank(this.styleScore);
    }

    this.stepFeverAndPuddles();

    // Combo decay timer
    if (this.comboTimerFrames > 0) {
      this.comboTimerFrames--;
      if (this.comboTimerFrames <= 0) {
        this.comboCount = 0;
        this.comboMultiplier = 1;
      }
    }

    // Squash, stretch & cooldown recovery
    this.squashX += (1 - this.squashX) * 0.25;
    this.squashY += (1 - this.squashY) * 0.25;
    if (this.actionPoseTimer > 0) {
      this.actionPoseTimer--;
      if (this.actionPoseTimer <= 0) this.actionPose = null;
    }
    if (this.turnFeedbackTimer > 0) this.turnFeedbackTimer--;
    if (this.dashCooldown > 0) this.dashCooldown--;
    if (this.overdriveTimer > 0) {
      this.overdriveTimer--;
      this.swapCooldown = 0;
      if (this.overdriveTimer % 4 === 0) {
        this.fx.spawnAfterimage(
          this.px + 0.5,
          this.py - 0.5,
          this.actionPose || (this.playerState === 'falling' ? 'FALL' : 'IDLE'),
          Math.floor(this.frameCount / 6) & 3,
          this.aimDir,
          this.facing,
          '#FACC15',
          10
        );
      }
    } else if (this.swapCooldown > 0) {
      this.swapCooldown--;
    }
    if (this.invulnTimer > 0) this.invulnTimer--;
    if (this.oxygenFreezeTimer > 0) this.oxygenFreezeTimer--;
    // Activity-gated Tactical cooldown: full tick rate while moving/drilling/swapping, ~1/7 speed while idle
    if (this.tacticalCooldown > 0 && (this.activityPulseFrames > 0 || this.frameCount % 7 === 0)) {
      this.tacticalCooldown--;
    }
    if (this.overheadGuardTimer > 0) this.overheadGuardTimer--;
    if (this.overheadCounterCooldown > 0) this.overheadCounterCooldown--;
    if (this.overheadHeatDecayTimer > 0) {
      this.overheadHeatDecayTimer--;
      if (this.overheadHeatDecayTimer === 0) this.overheadCounterHeat = 0;
    }

    // Activate Overdrive if requested and charged
    if (input.overdrivePressed) {
      this.tryActivateOverdrive();
    }

    // Stratum IV Pressure Pulses (every 25s)
    const stratum = this.getStratumForRow(this.depthMeters);
    if (stratum.id === 4) {
      this.pressurePulseTimer--;
      if (this.pressurePulseTimer <= 0) {
        this.pressureActiveTimer = 300; // 5s compressed wobble
        this.pressurePulseTimer = 25 * 60;
        this.addFloatingText(4.5, this.py - 2, 'PULSO DE PRESIÓN', 'WOBBLE ACELERADO', '#E11D48');
      }
      if (this.pressureActiveTimer > 0) this.pressureActiveTimer--;
    }

    // Stratum V Phase shifting every 4 beats (~2s at 120 BPM)
    if (stratum.id === 5 || this.activeGuardian?.id === 'ARCHITECT') {
      this.phaseColorBeatCounter++;
      if (this.phaseColorBeatCounter >= 120) {
        this.phaseColorBeatCounter = 0;
        this.phaseColorToggle = !this.phaseColorToggle;
        this.shiftPhaseBlocks();
      }
      this.phaseShiftWarning = this.phaseColorBeatCounter >= 90 ? 1 : 0;
    }

    // Detonación Forzada (B / K / F)
    if (input.detonatePressed && !this.hasOvercharge('OC_RUNAWAY')) {
      this.forceDetonateAll();
    }

    // Reroll inside Breach Chamber (R / Y)
    if (input.rerollPressed && this.activeBreach && !this.activeBreach.resolved && this.rerollsRemaining > 0) {
      this.rerollsRemaining--;
      this.rollBreachOptions(this.activeBreach.yRow);
      soundEngine.playSwap();
    }

    // Handle Coyote Crush Window (strict falling physical overlap only; zero invisible block deaths!)
    if (this.coyoteCrushTimer > 0) {
      this.coyoteCrushTimer--;

      const pColCurrent = Math.round(this.px);
      const pRowCurrent = Math.floor(this.py - 0.45);
      const playerTop = this.py - 0.86;
      const playerBottom = this.py - 0.08;

      // Check if player has moved horizontally out of the falling block's lane
      if (this.coyoteCrushCellPos && (pColCurrent !== this.coyoteCrushCellPos.c || Math.abs(this.px - this.coyoteCrushCellPos.c) >= 0.38)) {
        const wasLastSecondClutch = this.coyoteCrushTimer <= 4;
        this.coyoteCrushTimer = 0;
        this.coyoteCrushCellPos = null;
        this.addStyle('DODGE_PARRY', wasLastSecondClutch ? 65 : 35);
        if (wasLastSecondClutch) {
          this.triggerCinematicMoment('ROCE LETAL', 'ESQUIVA EN EL ÚLTIMO FOTOGRAMA', '#38BDF8', 0.48, 0.05, 2, 0);
        } else {
          this.addFloatingText(this.px + 0.5, this.py - 1.2, '¡ESQUIVADO!', undefined, '#38BDF8');
        }
        soundEngine.playDash();
      } else if (this.coyoteCrushCellPos) {
        const { r: cr, c: cc } = this.coyoteCrushCellPos;
        const trackedCell = this.getCell(cr, cc);
        const blockTop = cr + (trackedCell.fallOffset ?? 0);
        const blockBottom = blockTop + 1;

        // Escape downward/upward or if the falling block landed, broke, ignited, or vanished
        if (
          cr < pRowCurrent - 1 ||
          playerTop > blockBottom + 0.15 ||
          playerBottom < blockTop - 0.1 ||
          !this.isLethalFallingBlock(trackedCell)
        ) {
          this.coyoteCrushTimer = 0;
          this.coyoteCrushCellPos = null;
          trackedCell.crushWarnFrames = 0;
        } else {
          const stackedNow = this.countStackedFallingMassAbove(cr, cc);
          if (stackedNow >= 2) {
            this.coyoteCrushTimer = 0;
            this.coyoteCrushCellPos = null;
            trackedCell.crushWarnFrames = 0;
            this.lastCrushInfo = `Derrumbe múltiple (×${stackedNow})`;
            this.triggerDeath('APLASTAMIENTO');
            return false;
          }
          trackedCell.crushWarnFrames = this.coyoteCrushTimer;
        }
      }

      // Check if player executes Parry (Up + Swap)
      if (
        (this.bufferedAction === 'SWAP_L' || this.bufferedAction === 'SWAP_R') &&
        (input.up || this.aimDir === 'UP')
      ) {
        const dir = this.bufferedAction === 'SWAP_L' ? -1 : 1;
        this.bufferedAction = null;
        this.bufferTimer = 0;
        if (this.executeKineticParry(dir)) {
          this.updateFX();
          return false;
        }
      }
      if (this.coyoteCrushTimer === 0 && this.coyoteCrushCellPos) {
        const { r: cr, c: cc } = this.coyoteCrushCellPos;
        this.coyoteCrushCellPos = null;
        const trackedCell = this.getCell(cr, cc);
        trackedCell.crushWarnFrames = 0;

        // STRICT INVARIANT: Only crush if that exact tracked falling block physically overlaps player hitbox!
        if (this.isBlockPhysicallyContactingPlayer(cr, cc, trackedCell)) {
          this.lastCrushInfo = this.getBlockCrushLabel(trackedCell.kind);
          this.handlePlayerCrushed();
          if (this.finished) return false;
        }
      }
    }

    return true;
  }

  public stepGridMovementWithLerp(input: InputState): void {
    this.updatePlayer(input);
  }

  public stepTerrainState(slamHeld: boolean): void {
    // During Último Aliento, hostile terrain advances at 50% clutch slow-motion
    // while player movement, drilling, swaps & items remain at crisp 60 FPS!
    if (!this.inLastBreath || this.frameCount % 2 === 0) {
      this.updateCells(slamHeld);
    }
    this.applySequentialTerrainGravity();
  }

  public finishTickWorldEvents(): void {
    // Update Guardian Encounters & Environmental Hazards
    this.updateGuardian();
    this.updateEnvironmentalHazards();

    // Update Secret Stratum VI Living Ceiling (active 3200m..3850m)
    if (this.inStratum6 && this.depthMeters >= 3850) {
      this.inStratum6 = false;
    }
    if (this.inStratum6) {
      const ceilSpeed = this.depthMeters >= 3500 ? 1.35 : 1.75;
      this.stratum6CeilingRow += ceilSpeed * DT;
      if (this.stratum6CeilingRow >= this.py - 0.5) {
        this.triggerDeath('SINGULARIDAD');
        return;
      }
    }

    // Proximity radar hint for visible & hidden Elevator Checkpoints
    if (this.config.mode === 'CAMPAIGN') {
      let closestSt: (typeof ELEVATOR_STATIONS)[number] | null = null;
      let bestScore = 9999;
      for (const st of ELEVATOR_STATIONS) {
        const diff = Math.abs(st.depth - this.depthMeters);
        if (diff <= 28) {
          const score = st.depth >= this.depthMeters - 6 ? diff : diff + 12;
          if (score < bestScore) {
            bestScore = score;
            closestSt = st;
          }
        }
      }
      if (closestSt) {
        const built =
          this.builtElevatorsInRun.includes(closestSt.depth) ||
          (this.config.archive.unlockedElevators || []).includes(closestSt.depth);
        this.nearbyElevatorHint = {
          stationId: closestSt.id,
          depth: closestSt.depth,
          name: closestSt.name,
          side: closestSt.side,
          hidden: closestSt.hidden,
          built,
          distanceMeters: closestSt.depth - this.depthMeters,
        };
        if (closestSt.hidden && !built && Math.abs(closestSt.depth - this.depthMeters) <= 14 && !this.notifiedHiddenElevators.has(closestSt.depth)) {
          this.notifiedHiddenElevators.add(closestSt.depth);
          const sideLabel = closestSt.side === 'LEFT' ? 'OESTE' : closestSt.side === 'RIGHT' ? 'ESTE' : 'CENTRAL';
          this.addFloatingText(4.5, Math.max(2, this.py - 1.8), 'SEÑAL OCULTA DETECTADA', `MURO ${sideLabel} · ${closestSt.depth}m`, '#FACC15', 1.15);
        }
      } else {
        this.nearbyElevatorHint = null;
      }
    } else {
      this.nearbyElevatorHint = null;
    }

    // Update Depth, Seismic Seals, Breach Chambers, Bifurcations, Guardians
    this.updateDepthEvents();

    // Generate ahead & prune far behind
    const playerRow = Math.floor(this.py);
    this.generateRowsUpTo(playerRow + 42);
    this.pruneRowsAbove(playerRow - 28);

    // Dynamic Cinematographic Camera (Look-ahead + context-driven Zoom in/out)
    const lookTarget =
      this.playerState === 'falling' && this.vy > 8
        ? 2.15
        : this.playerState === 'falling'
          ? 1.15
          : this.vy < -2 || this.aimDir === 'UP'
            ? -0.85
            : this.aimDir === 'DOWN'
              ? 0.45
              : -0.2;
    this.camLookAheadY += (lookTarget - this.camLookAheadY) * 0.1;
    const targetCam = this.py + this.camLookAheadY;
    this.cameraRow += (targetCam - this.cameraRow) * 0.22;
    const targetCamCol = Math.max(4.5, Math.min(GRID_COLS - 4.5, this.px + 0.5));
    this.cameraCol += (targetCamCol - this.cameraCol) * 0.18;

    const contextZoom = this.activeGuardian
      ? 0.925
      : this.playerState === 'falling' && (this.playerFallRows >= 2.2 || this.vy > 11)
        ? 0.935
        : this.overdriveTimer > 0 || this.styleRank === 'SS' || this.styleRank === 'SSS'
          ? 1.035
          : 1.0;
    const goalZoom = Math.max(0.89, Math.min(1.12, contextZoom + this.camZoomImpulse));
    this.camZoom += (goalZoom - this.camZoom) * 0.14;
    if (Math.abs(this.camZoom - 1.0) < 0.0015 && Math.abs(goalZoom - 1.0) < 0.0015) {
      this.camZoom = 1.0;
    }

    if (this.recentArtifactBanner) {
      this.recentArtifactBanner.timer--;
      if (this.recentArtifactBanner.timer <= 0) {
        this.recentArtifactBanner = null;
      }
    }
    if (this.frameCount % 12 === 0) {
      const scanRange = this.hasRelic('REL_ARTIFACT_SCANNER') ? 14 : 7;
      const centerR = Math.floor(this.py);
      let foundNearby = false;
      const hasVaultSense = this.hasModule('QUA_VAULT_SENSE');
      const vaultScanRange = this.hasModuleMk2('QUA_VAULT_SENSE') ? 8 : 6;
      for (let rr = Math.max(this.minPrunedRow, centerR - 4); rr <= centerR + scanRange && !foundNearby; rr++) {
        const rrRow = this.grid.get(rr);
        if (!rrRow) continue;
        for (let cc = 0; cc < GRID_COLS; cc++) {
          if (rrRow[cc].kind === 'ARTIFACT_POD' && rrRow[cc].state !== 'EMPTY') {
            foundNearby = true;
            break;
          }
        }
      }
      if (!foundNearby && hasVaultSense) {
        for (let rr = Math.max(this.minPrunedRow, centerR - 2); rr <= centerR + vaultScanRange; rr++) {
          if (this.rowMeta.get(rr)?.secretHint) {
            foundNearby = true;
            break;
          }
        }
      }
      this.artifactNearby = foundNearby;
    }

    // Overhead danger column check across full shaft (WOBBLE or FALLING above player, incl. off-screen incoming rock)
    const pRow = Math.max(0, Math.floor(this.py - 0.45));
    const pCol = Math.max(0, Math.min(GRID_COLS - 1, this.gridCol));
    let dangerCol = false;
    let minFallingDist = this.coyoteCrushTimer > 0 ? 0 : 99;
    let lowestFallingR = this.coyoteCrushTimer > 0 && this.coyoteCrushCellPos ? this.coyoteCrushCellPos.r : -1;
    const topDangerR = Math.max(this.minPrunedRow, pRow - 18);
    const colHazards = new Map<number, { col: number; dist: number; isFalling: boolean; offscreen: boolean }>();
    for (let rr = topDangerR; rr < pRow; rr++) {
      for (let cc = 0; cc < GRID_COLS; cc++) {
        const c = this.getCell(rr, cc);
        if (c.state === 'WOBBLE' || this.isLethalFallingBlock(c)) {
          const isFall = c.state === 'FALLING';
          const gap = isFall ? Math.max(0, pRow - (rr + (c.fallOffset || 0))) : Math.max(0.5, pRow - rr);
          const offscreen = rr < Math.floor(this.cameraRow) - 7;
          const prev = colHazards.get(cc);
          if (!prev || gap < prev.dist || (isFall && !prev.isFalling)) {
            colHazards.set(cc, {
              col: cc,
              dist: prev ? Math.min(prev.dist, gap) : gap,
              isFalling: Boolean(prev?.isFalling || isFall),
              offscreen: Boolean(prev?.offscreen || offscreen),
            });
          }
          if (cc === pCol) {
            dangerCol = true;
            if (isFall && gap < minFallingDist) minFallingDist = gap;
            if (isFall && rr > lowestFallingR) lowestFallingR = rr;
          }
        }
      }
    }
    this.dangerCols = Array.from(colHazards.values());
    this.overheadDangerCol = dangerCol;
    this.overheadDangerDist = minFallingDist;
    this.overheadStackedCount = lowestFallingR >= 0 ? this.countStackedFallingMassAbove(lowestFallingR, pCol) : 0;

    // Step real-pixel FluidWorld & Intelligent Enemy Ecosystem, then Oxygen (so submersion & fluid freeze apply this frame)
    this.stepFluidsAndEnemies();
    if (!this.finished) this.updateOxygen();

    this.updateFX();
  }

  private stepFluidsAndEnemies(): void {
    const phasesIgniting = this.getChassisDef().phasesThroughIgniting;
    const fEvents = this.fluids.step({
      cameraRow: this.cameraRow,
      minPrunedRow: this.minPrunedRow,
      maxGeneratedRow: this.maxGeneratedRow,
      getCell: (r, c) => this.getCell(r, c),
      phasesThroughIgniting: phasesIgniting,
    });

    // Apply fluid reactions on terrain
    for (const q of fEvents.quenchToSlagTiles) {
      const target = this.getCell(q.r, q.c);
      if (target.state === 'EMPTY') {
        const cell = makeEmptyCell();
        cell.state = 'SOLID';
        cell.kind = q.kind;
        cell.hp = q.kind === 'SLAG' ? 3 : 1;
        cell.maxHp = cell.hp;
        cell.color = q.kind === 'CRYSTAL' ? 0 : -1;
        this.setCell(q.r, q.c, cell);
        this.spawnParticles(q.c + 0.5, q.r + 0.5, '#E2E8F0', 6);
        if (this.hasRelic('REL_THERMAL_SIPHON')) {
          this.oxygen = Math.min(this.maxOxygen, this.oxygen + 6);
          this.addOverdrive(12);
          this.addFloatingText(q.c + 0.5, q.r, '+6% O₂ · +12% OVR', 'SIFÓN TERMOQUÍMICO', '#F59E0B');
        }
      }
    }
    for (const corr of fEvents.corrodeTiles) {
      const tc = this.getCell(corr.r, corr.c);
      if (tc.state === 'SOLID' && tc.kind !== 'RIVET' && tc.kind !== 'BEDROCK' && tc.kind !== 'MONOLITH' && tc.kind !== 'ELEVATOR_GATE') {
        tc.hp = (tc.hp || 1) - 1;
        tc.hitFlash = 4;
        this.fx.spawnCellularBurst(corr.c + 0.5, corr.r + 0.2, 'ACID', '#4ADE80', 4, 0.08);
        if (tc.hp <= 0) {
          const oldK = tc.kind || 'SOLID';
          this.setCell(corr.r, corr.c, makeEmptyCell());
          this.acidMelts++;
          this.emitDestruction(corr.r, corr.c, '#4ADE80', 30, oldK, this.playerActionsInRun > 0);
        }
      }
    }
    for (const mig of fEvents.miasmaIgnitions) {
      if (mig.r >= this.minPrunedRow) {
        this.triggerBlastArea(mig.r, mig.c, 1, false, -1);
        this.fx.spawnCellularBurst(mig.c + 0.5, mig.r + 0.5, 'EMBER', '#FB923C', 8, 0.12);
      }
    }
    for (const puff of fEvents.steamPuffs) {
      this.fx.spawnCellularBurst(puff.x, puff.y, 'STEAM', puff.color, 3, 0.06);
    }

    // Player fluid contact & full-water submersion detection
    const pf = this.fluids.sampleAtWorld(this.px, this.py);
    const pfHead = this.fluids.sampleAtWorld(this.px, Math.max(0.2, this.py - 0.72));
    const pRowFluid = Math.max(0, Math.floor(this.py - 0.45));
    const pColFluid = Math.max(0, Math.min(GRID_COLS - 1, Math.round(this.px)));
    const cellAbovePlayer = pRowFluid > 0 ? this.getCell(pRowFluid - 1, pColFluid) : null;
    const pfAbove = pRowFluid > 0 ? this.fluids.sampleAtWorld(this.px, Math.max(0.1, this.py - 1.25)) : pfHead;
    const roofBlockedOrFlooded =
      (pfAbove.kind === F_WATER && pfAbove.count >= 2) ||
      (pfHead.kind === F_WATER && pfHead.count >= 2) ||
      Boolean(cellAbovePlayer && cellAbovePlayer.state !== 'EMPTY' && cellAbovePlayer.kind !== 'OXYGEN');
    this.isSubmergedInWater = pf.kind === F_WATER && pf.count >= 4 && roofBlockedOrFlooded;
    if (this.isSubmergedInWater && this.frameCount % 10 === 0) {
      this.fx.spawnCellularPixel(this.px + 0.5, this.py - 0.85, (Math.random() - 0.5) * 0.02, -0.04, 'STEAM', '#BAE6FD', 1.4, 18);
    }

    const fluidSealTier = this.getRigUpgrades().fluidSealTier || 0;
    const fluidDmgMult =
      Math.max(0.4, 1 - fluidSealTier * 0.12) * (this.hasRelic('REL_HYDRO_MEMBRANE') ? 0.5 : 1);
    if (pf.count >= 2 && this.invulnTimer <= 0 && !this.finished) {
      if (pf.kind === F_WATER && this.frameCount % 16 === 0 && Math.abs(this.vy) > 3) {
        this.fluids.emitSplash(this.px + 0.5, this.py, F_WATER, 4);
      } else if (pf.kind === F_CRYO && this.frameCount % 40 === 0) {
        this.oxygenFreezeTimer = Math.max(this.oxygenFreezeTimer, fluidSealTier >= 3 ? 42 : 30);
      } else if (pf.kind === F_ACID && this.frameCount % 22 === 0 && !this.hasRelic('REL_ACID_PLATING')) {
        const dmg = Math.max(0.5, +(2 * fluidDmgMult).toFixed(1));
        this.oxygen = Math.max(0, this.oxygen - dmg);
        this.hurtFlashTimer = 6;
        this.addFloatingText(this.px + 0.5, this.py - 1.1, `ÁCIDO -${dmg}% O₂`, undefined, '#4ADE80');
      } else if (pf.kind === F_LAVA && this.frameCount % 16 === 0) {
        const dmg = Math.max(1, +(4 * fluidDmgMult).toFixed(1));
        this.oxygen = Math.max(0, this.oxygen - dmg);
        this.hurtFlashTimer = 8;
        this.triggerShake(3.5, 5);
        this.addFloatingText(this.px + 0.5, this.py - 1.1, `MAGMA -${dmg}% O₂`, undefined, '#FB7185');
      } else if (pf.kind === F_MIASMA && this.frameCount % 28 === 0) {
        const dmg = Math.max(0.5, +(2 * fluidDmgMult).toFixed(1));
        this.oxygen = Math.max(0, this.oxygen - dmg);
      }
      if (this.oxygen <= 0 && !this.inLastBreath) {
        this.inLastBreath = true;
        this.lastBreathTimer = Math.max(this.lastBreathTimer, LAST_BREATH_FRAMES);
      }
    }

    // Intelligent Enemy Ecosystem step + falling rock crush check
    const combatTier = this.getRigUpgrades().combatTier || 0;
    const enemyIsoMult = (1 + combatTier * 0.1) * (this.hasRelic('REL_XENO_HUNTER') ? 1.5 : 1);
    const handleEnemyKill = (ent: EnemyEntity, method: 'CRUSH' | 'CHAIN' | 'DRILL' | 'PARRY' | 'FLUID' | 'TETHER') => {
      const spec = ENEMY_SPECS[ent.species];
      const rewardIso = Math.round(spec.isoReward * enemyIsoMult);
      this.addIsotopes(rewardIso);
      this.addMaterial(spec.matDrop, 1);
      this.awardSkillXp(method === 'CRUSH' ? 75 : method === 'PARRY' ? 65 : 45);
      this.addOverdrive(method === 'CRUSH' || method === 'PARRY' ? 14 : 9);
      if (this.hasRelic('REL_APEX_ADRENALINE') && (method === 'CRUSH' || method === 'PARRY')) {
        this.dashCooldown = 0;
        this.addOverdrive(15);
      }
      this.addStyle(method === 'CRUSH' ? 'TACTICAL_CRUSH' : 'ENEMY_KILL', method === 'CRUSH' ? 85 : 55);
      this.spawnParticles(ent.x, ent.y - 0.5, spec.accentColor, 14);
      this.fx.spawnLight(ent.x, ent.y - 0.5, 2.8, spec.accentColor, 14, 0.45);
      if (ent.species === 'SPORE_STALKER') {
        this.fluids.emitSplash(ent.x - 0.5, ent.y - 0.5, F_MIASMA, 14);
      }
      if (method === 'CRUSH') {
        this.triggerCinematicMoment(
          'APLASTAMIENTO TÁCTICO',
          `${spec.name.toUpperCase()} ELIMINADO (+${rewardIso} ISO)`,
          '#FACC15',
          0.44,
          0.06,
          3,
          0
        );
      } else if (ent.iqTier >= 3) {
        this.triggerCinematicMoment(
          'AMENAZA NEUTRALIZADA',
          `${spec.name.toUpperCase()} · ${spec.iqLabel}`,
          spec.accentColor,
          0.55,
          0.05,
          2,
          0
        );
      } else {
        this.addFloatingText(ent.x, ent.y - 1.1, `${spec.name.toUpperCase()}!`, `+${rewardIso} ISO`, spec.accentColor);
      }
      soundEngine.playDetonate(method === 'CRUSH' ? 3 : 2, Math.floor(ent.x));
    };

    const crushCtx = {
      getCell: (r: number, c: number) => this.getCell(r, c),
      onEnemyKilled: handleEnemyKill,
      onText: (x: number, y: number, title: string, sub?: string, color?: string) =>
        this.addFloatingText(x, y, title, sub, color || '#FACC15'),
    };
    this.enemies.checkFallingBlockCrushes(crushCtx);

    if (this.config.mode !== 'DUEL' && this.tutorialStep === 0 && !this.finished) {
      this.enemies.step({
        px: this.px,
        py: this.py,
        pvx: this.vx,
        pvy: this.vy,
        pFacing: this.facing,
        pAimDir: this.aimDir,
        playerInvuln: this.invulnTimer > 0,
        overdriveActive: this.overdriveTimer > 0,
        depthMeters: this.depthMeters,
        minPrunedRow: this.minPrunedRow,
        maxGeneratedRow: this.maxGeneratedRow,
        cameraRow: this.cameraRow,
        getCell: (r, c) => this.getCell(r, c),
        fluids: this.fluids,
        onDrillBlock: (r, c) => {
          const blk = this.getCell(r, c);
          if (blk.state !== 'EMPTY' && blk.kind !== 'RIVET' && blk.kind !== 'BEDROCK' && blk.kind !== 'MONOLITH') {
            blk.state = 'WOBBLE';
            blk.wobbleMax = Math.max(12, Math.round(this.getCurrentWobbleFrames(r) * 0.45));
            blk.wobbleTimer = Math.floor(blk.wobbleMax * 0.35);
          }
        },
        onWobbleBlock: (r, c) => {
          const blk = this.getCell(r, c);
          if (blk.state === 'SOLID' && blk.kind !== 'RIVET' && blk.kind !== 'BEDROCK') {
            blk.state = 'WOBBLE';
            blk.wobbleMax = this.getCurrentWobbleFrames(r);
            blk.wobbleTimer = Math.floor(blk.wobbleMax * 0.55);
          }
        },
        onHitPlayer: (o2Dmg, srcName, knockDir) => {
          if (this.invulnTimer > 0 || this.finished) return;
          if (this.kineticShields > 0) {
            this.kineticShields--;
            this.invulnTimer = 42;
            this.setActionPose('HURT_FLINCH', 10);
            this.addFloatingText(this.px + 0.5, this.py - 1.2, 'ESCUDO VS HOSTIL', srcName, '#38BDF8');
            soundEngine.playParry();
            return;
          }
          const dmg = Math.max(3, Math.round(o2Dmg * (1 - Math.min(0.4, (this.getRigUpgrades().armorTier || 0) * 0.08))));
          this.oxygen = Math.max(0, this.oxygen - dmg);
          this.invulnTimer = 42;
          this.hurtFlashTimer = 14;
          this.setActionPose('HURT_FLINCH', 14);
          this.chromaticAberration = 0.85;
          this.triggerShake(4.8, 7);
          this.camKickX = knockDir * 3;
          soundEngine.playFallImpact(0.7, Math.round(this.px));
          this.addFloatingText(this.px + 0.5, this.py - 1.2, `${srcName} -${dmg}% O₂`, undefined, '#F43F5E');
          if (this.oxygen <= 0 && !this.inLastBreath) {
            this.inLastBreath = true;
            this.lastBreathTimer = Math.max(this.lastBreathTimer, LAST_BREATH_FRAMES);
          }
        },
        onEnemyKilled: handleEnemyKill,
        onEmitFluid: (gx, gy, kind, count) => this.fluids.emitSplash(gx, gy, kind, count),
        onText: (x, y, title, sub, color) => this.addFloatingText(x, y, title, sub, color || '#FACC15'),
      });
    }
  }

  private updateEnvironmentalHazards(): void {
    if (this.config.mode === 'DUEL' || this.tutorialStep > 0 || this.activeGuardian) {
      this.activeHazard = null;
      return;
    }
    const stratum = this.getStratumForRow(this.depthMeters);

    if (this.activeHazard) {
      const hz = this.activeHazard;
      if (hz.warningTimer > 0) {
        hz.warningTimer--;
        if (hz.warningTimer === 0) {
          if (hz.type === 'SEISMIC_TREMOR') {
            this.triggerShake(4.8, 14);
            const pRow = Math.floor(this.py);
            for (const c of hz.targetCols) {
              const cell = this.getCell(pRow - 4, c);
              if (cell.state === 'SOLID' && cell.kind !== 'RIVET' && cell.kind !== 'BEDROCK') {
                cell.state = 'WOBBLE';
                cell.wobbleMax = this.getCurrentWobbleFrames(pRow - 4);
                cell.wobbleTimer = Math.floor(cell.wobbleMax * 0.5);
              }
            }
          } else if (hz.type === 'COMPACTION_WAVE') {
            this.triggerShake(5.5, 16);
            const pRow = Math.floor(this.py);
            for (const c of hz.targetCols) {
              const cell = this.getCell(pRow - 3, c);
              if (cell.state === 'SOLID' && cell.kind !== 'RIVET' && cell.kind !== 'BEDROCK') {
                cell.state = 'WOBBLE';
                cell.wobbleMax = Math.max(12, Math.round(this.getCurrentWobbleFrames(pRow - 3) * 0.65));
                cell.wobbleTimer = Math.floor(cell.wobbleMax * 0.6);
              }
              this.fx.spawnCellularBurst(c + 0.5, pRow - 1.5, 'ROCK_DUST', '#94A3B8', 8, 0.1);
            }
          } else if (hz.type === 'PHASE_STORM') {
            this.shiftPhaseBlocks();
          }
        }
      } else if (hz.activeTimer > 0) {
        hz.activeTimer--;
        if (hz.type === 'CRYO_SHARDS') {
          this.cryoHazardTick++;
          if (this.cryoHazardTick % 24 === 0) {
            for (const col of hz.targetCols) {
              const dropR = Math.max(this.minPrunedRow + 1, Math.floor(this.py) - 6);
              if (this.getCell(dropR, col).state === 'EMPTY') {
                const shard = makeEmptyCell();
                shard.state = 'WOBBLE';
                shard.wobbleTimer = 0;
                shard.wobbleMax = 24;
                shard.kind = 'CRYSTAL';
                shard.color = col % Math.max(1, stratum.colorCount);
                shard.hp = 1;
                this.setCell(dropR, col, shard);
              }
            }
          }
        } else if (hz.type === 'COMPACTION_WAVE') {
          this.pressureActiveTimer = Math.max(this.pressureActiveTimer, 4);
          if (hz.activeTimer % 18 === 0) {
            for (const col of hz.targetCols) {
              this.fx.spawnCellularBurst(col + 0.5, this.py - 2.2, 'ROCK_DUST', '#E11D48', 5, 0.08);
            }
          }
        } else if (hz.type === 'VOID_RIFT' && hz.activeTimer % 60 === 0) {
          this.shiftPhaseBlocks();
        }
        if (hz.activeTimer <= 0) {
          this.activeHazard = null;
          this.hazardCooldown = 440 + this.rng.int(0, 220);
        }
      }
      return;
    }

    this.hazardCooldown--;
    if (this.hazardCooldown <= 0 && this.depthMeters >= 60) {
      const cols: number[] = [];
      const pickC = () => this.rng.int(0, GRID_COLS - 1);
      const pCol = Math.max(1, Math.min(GRID_COLS - 2, Math.round(this.px)));
      if (stratum.id >= 2 && this.rng.next() < 0.34) {
        cols.push(Math.max(0, pCol - 2), pCol, Math.min(GRID_COLS - 1, pCol + 2));
        this.activeHazard = { type: 'COMPACTION_WAVE', label: 'ONDA DE COMPACTACIÓN', color: '#E11D48', warningTimer: 90, activeTimer: 115, targetCols: cols };
      } else if (stratum.id === 1) {
        cols.push(pickC(), pickC());
        this.activeHazard = { type: 'SEISMIC_TREMOR', label: 'TEMBLOR SÍSMICO', color: '#F59E0B', warningTimer: 90, activeTimer: 90, targetCols: cols };
      } else if (stratum.id === 2) {
        cols.push(pickC(), pickC());
        this.activeHazard = { type: 'CRYO_SHARDS', label: 'CHUZOS CRIOGÉNICOS', color: '#38BDF8', warningTimer: 95, activeTimer: 110, targetCols: cols };
      } else if (stratum.id === 3) {
        this.activeHazard = { type: 'MAGMA_UPDRAFT', label: 'CORRIENTE MAGMÁTICA', color: '#F97316', warningTimer: 80, activeTimer: 160, targetCols: [] };
      } else if (stratum.id === 4) {
        this.activeHazard = { type: 'PRESSURE_PULSE', label: 'PULSO HIDROSTÁTICO', color: '#A3E635', warningTimer: 75, activeTimer: 180, targetCols: [] };
      } else if (stratum.id === 5) {
        this.activeHazard = { type: 'PHASE_STORM', label: 'TORMENTA DE FASE', color: '#C084FC', warningTimer: 80, activeTimer: 140, targetCols: [] };
      } else {
        cols.push(pickC(), pickC(), pickC());
        this.activeHazard = { type: 'VOID_RIFT', label: 'FISURA DEL VACÍO', color: '#F472B6', warningTimer: 85, activeTimer: 150, targetCols: cols };
      }
      this.discoveredCodex.add('MECH_HAZARDS');
    }
  }

  private shiftPhaseBlocks(): void {
    const startR = Math.max(this.minPrunedRow, Math.floor(this.py) - 12);
    const endR = Math.floor(this.py) + 16;
    let changed = false;
    for (let r = startR; r <= endR; r++) {
      const row = this.grid.get(r);
      if (!row) continue;
      for (let c = 0; c < GRID_COLS; c++) {
        const cell = row[c];
        if (cell.kind === 'PHASE' && cell.state === 'SOLID' && cell.altColor !== undefined) {
          const tmp = cell.color;
          cell.color = cell.altColor;
          cell.altColor = tmp;
          changed = true;
        }
      }
    }
    if (changed) {
      this.recomputeClustersAndSupport();
      this.checkIgnitions();
    }
  }

  public checkImmediatePlayerFall(): boolean {
    if (this.isClimbing) return false;
    const phasesIgniting = this.getChassisDef().phasesThroughIgniting;
    const supportRow = Math.floor(this.py + 1e-4);
    const col = Math.max(0, Math.min(GRID_COLS - 1, this.targetCol));
    const blockedByGuardian = this.activeGuardian && supportRow >= this.activeGuardian.arenaRow;
    const groundBelow = blockedByGuardian || !isPassableForPlayer(this.getCell(supportRow, col), phasesIgniting);

    const horizontallyOverCell = Math.abs(this.px - col) <= 0.42;
    if (!groundBelow && horizontallyOverCell) {
      this.playerState = 'falling';
      this.isFallingPlayer = true;
      this.gridCol = col;
      this.targetCol = col;
      this.aimDir = 'DOWN';
      if (this.vy >= 0 && this.vy < 4.5) this.vy = 4.5;
      return true;
    }
    return false;
  }

  private updatePlayer(input: InputState): void {
    if (this.p1DownedTimer > 0) return;
    const chassis = this.getChassisDef();
    const phasesIgniting = chassis.phasesThroughIgniting;

    const isColPassable = (rowIdx: number, colIdx: number): boolean => {
      if (colIdx < 0 || colIdx >= GRID_COLS || rowIdx < 0) return false;
      return isPassableForPlayer(this.getCell(rowIdx, colIdx), phasesIgniting);
    };

    const hasGroundAtRow = (r: number, c: number): boolean => {
      if (this.activeGuardian && r >= this.activeGuardian.arenaRow) return true;
      return !isPassableForPlayer(this.getCell(r, c), phasesIgniting);
    };

    // 0. Safety Ejection if a solid/swapping block overlapped the player's body cell
    // NEVER eject player horizontally/upward out of an active Coyote Crush or lethal FALLING rock!
    if (!this.isClimbing) {
      const bodyRow = Math.floor(this.py - 0.45);
      const clampedCol = Math.max(0, Math.min(GRID_COLS - 1, this.targetCol));
      const bodyCell = bodyRow >= 0 ? this.getCell(bodyRow, clampedCol) : null;
      if (
        bodyRow >= 0 &&
        bodyCell &&
        this.coyoteCrushTimer === 0 &&
        !this.isLethalFallingBlock(bodyCell) &&
        !isPassableForPlayer(bodyCell, phasesIgniting)
      ) {
        if (isColPassable(bodyRow, clampedCol - 1)) {
          this.targetCol = clampedCol - 1;
          this.gridCol = this.targetCol;
          this.px = this.targetCol;
        } else if (isColPassable(bodyRow, clampedCol + 1)) {
          this.targetCol = clampedCol + 1;
          this.gridCol = this.targetCol;
          this.px = this.targetCol;
        } else if (bodyRow > 0 && isPassableForPlayer(this.getCell(bodyRow - 1, clampedCol), phasesIgniting)) {
          this.py = bodyRow;
          this.gridRow = bodyRow - 1;
          this.targetRow = this.gridRow;
          this.vy = 0;
        }
      }
    } else if (this.targetRow >= 0 && !isPassableForPlayer(this.getCell(this.targetRow, this.targetCol), phasesIgniting)) {
      this.isClimbing = false;
      const fallbackCol = Math.max(0, Math.min(GRID_COLS - 1, Math.round(this.px)));
      this.targetCol = fallbackCol;
      this.gridCol = fallbackCol;
      this.px = fallbackCol;
      this.targetRow = Math.max(0, Math.floor(this.py - 0.45));
      this.gridRow = this.targetRow;
    }

    // 1. Immediate 'falling' State Check (never interrupt a 1-block climb vault!)
    if (this.isClimbing) {
      if (Math.abs(this.py - (this.targetRow + 1)) <= 0.04 && Math.abs(this.px - this.targetCol) <= 0.06) {
        this.px = this.targetCol;
        this.py = this.targetRow + 1;
        this.gridCol = this.targetCol;
        this.gridRow = this.targetRow;
        this.isClimbing = false;
      }
    }

    const nearRowBoundary = Math.abs(this.py - Math.round(this.py)) < 0.08;
    const groundedNow = !this.isClimbing && nearRowBoundary && hasGroundAtRow(Math.round(this.py), this.targetCol);

    if (!groundedNow && !this.isClimbing) {
      if (this.playerState !== 'falling') {
        this.playerState = 'falling';
        this.isFallingPlayer = true;
        this.aimDir = 'DOWN';
        this.vy = Math.max(this.vy, 4.5);
      }
    }

    // 2. Vertical Fall Physics (when playerState === 'falling') & Tap-1-Block + DAS Input Processing
    const moveDir: -1 | 1 | 0 = input.left && !input.right ? -1 : input.right && !input.left ? 1 : 0;
    const moveMult = this.getEffectiveMoveSpeedMult();
    const DAS_INITIAL_FRAMES = 9; // ~150ms crisp arcade DAS
    const dasRepeatFrames = Math.max(4, Math.round(5.5 / moveMult)); // fluid high-speed repeat

    // Kinetic Phase Dash!
    const dashedThisFrame = input.dashPressed ? this.tryPlayerDash(input, moveDir) : false;

    let isFreshMovePress = false;
    let allowHoldRepeat = false;

    if (dashedThisFrame) {
      this.lastMoveInputDir = moveDir;
      this.dasHoldFrames = 0;
      this.dasRepeatCounter = 0;
    } else if (moveDir === 0) {
      this.lastMoveInputDir = 0;
      this.dasHoldFrames = 0;
      this.dasRepeatCounter = 0;
    } else if (moveDir !== this.lastMoveInputDir) {
      this.lastMoveInputDir = moveDir;
      this.dasHoldFrames = 0;
      this.dasRepeatCounter = 0;
      isFreshMovePress = true;
    } else {
      this.dasHoldFrames++;
      if (this.dasHoldFrames >= DAS_INITIAL_FRAMES) {
        this.dasRepeatCounter++;
        if (this.dasRepeatCounter >= dasRepeatFrames) {
          this.dasRepeatCounter = 0;
          allowHoldRepeat = true;
        }
      }
    }

    if (this.playerState === 'falling') {
      // Mid-air lateral grid steering: Tap moves strictly 1 column; holding waits for DAS
      const canAirStep =
        (isFreshMovePress && Math.abs(this.px - this.targetCol) <= 0.45) ||
        (allowHoldRepeat && Math.abs(this.px - this.targetCol) <= 0.16);
      if (moveDir !== 0 && !input.up && !input.down && canAirStep) {
        const nextCol = this.targetCol + moveDir;
        const checkTopRow = Math.max(0, Math.floor(this.py - 0.85));
        const checkBotRow = Math.max(0, Math.floor(this.py - 0.05));
        if (
          nextCol >= 0 &&
          nextCol < GRID_COLS &&
          isColPassable(checkTopRow, nextCol) &&
          isColPassable(checkBotRow, nextCol)
        ) {
          this.targetCol = nextCol;
          this.gridCol = nextCol;
          this.facing = moveDir;
        }
      }

      // Smooth Lerp to exact horizontal center of target/drilled column (zero corner snag)
      const prevPx = this.px;
      const airLerp = 1 - Math.exp(-16 * DT * moveMult);
      this.px += (this.targetCol - this.px) * airLerp;
      if (Math.abs(this.targetCol - this.px) < 0.008) {
        this.px = this.targetCol;
      }
      this.vx = (this.px - prevPx) / DT;

      const GRAVITY = (this.hasOvercharge('OC_HYPER_GRAV') ? 68 : 46) * this.dynamicDescentSpeedMult;
      const maxFall = (input.slamHeld ? 34 : 23) * (1 + (this.dynamicDescentSpeedMult - 1) * 0.62);
      this.vy = Math.min(maxFall, this.vy + GRAVITY * DT);

      const prevPy = this.py;
      const prevRow = Math.floor(this.py - 1e-4);
      const nextPy = this.py + this.vy * DT;

      if (this.vy < 0) {
        // Rising upward (e.g., from Bounce Pad spring!) — strictly block passing through falling overhead rock!
        this.playerFallRows = 0;
        const headRow = Math.floor(nextPy - 0.92);
        const headCell = headRow >= this.minPrunedRow ? this.getCell(headRow, this.targetCol) : null;
        if (this.coyoteCrushTimer > 0 || (headCell && this.isLethalFallingBlock(headCell))) {
          this.vy = 0;
          this.isWallClinging = false;
        } else if (headRow < this.minPrunedRow || !isColPassable(headRow, this.targetCol)) {
          this.vy = 0;
          this.isWallClinging = false;
          this.py = Math.max(this.minPrunedRow + 1, headRow + 1.92);
        } else {
          this.py = nextPy;
          this.gridRow = Math.max(0, Math.floor(this.py - 0.45));
          this.targetRow = this.gridRow;
        }
        this.isFallingPlayer = true;
      } else {
        const checkStart = Math.max(prevRow + 1, Math.floor(this.py + 1e-4));
        const checkEnd = Math.floor(nextPy + 1e-4);

        let landedRow: number | null = null;
        for (let checkR = checkStart; checkR <= checkEnd; checkR++) {
          if (hasGroundAtRow(checkR, this.targetCol)) {
            landedRow = checkR;
            break;
          }
        }

        if (landedRow !== null) {
          this.playerFallRows += Math.max(0, landedRow - prevPy);
          const landedCell = this.getCell(landedRow, this.targetCol);
          // Player landing on BOUNCE_PAD (Válvula Geotérmica) vents 1 steam lift, heals O2 & purges itself
          if (landedCell.kind === 'BOUNCE_PAD') {
            this.setCell(landedRow, this.targetCol, makeEmptyCell());
            if (landedRow - 1 >= 0) {
              const aboveValve = this.getCell(landedRow - 1, this.targetCol);
              if (
                aboveValve.state !== 'EMPTY' &&
                aboveValve.kind !== 'RIVET' &&
                aboveValve.kind !== 'MONOLITH' &&
                aboveValve.kind !== 'BREACH_SEAL' &&
                aboveValve.kind !== 'BIFURCATION_SEAL'
              ) {
                const ak = aboveValve.kind || 'SOLID';
                this.setCell(landedRow - 1, this.targetCol, makeEmptyCell());
                this.emitDestruction(landedRow - 1, this.targetCol, '#38BDF8', 25, ak);
              }
            }
            this.py = landedRow - 0.05;
            this.vy = -12.8;
            this.playerState = 'falling';
            this.isFallingPlayer = true;
            this.slamDiving = false;
            this.playerFallRows = 0;
            this.bouncesTriggered++;
            this.recordMineralStats('BOUNCE_PAD', landedRow);
            const heal =
              6 + (this.hasModule('BAL_SPRING_MASTER') ? (this.hasModuleMk2('BAL_SPRING_MASTER') ? 14 : 8) : 0);
            this.oxygen = Math.min(this.maxOxygen, this.oxygen + heal);
            this.invulnTimer = Math.max(this.invulnTimer, this.hasModule('BAL_SPRING_MASTER') ? 24 : 12);
            soundEngine.playBounce(this.targetCol);
            soundEngine.playSteamHiss(this.targetCol);
            this.addStyle('BOUNCE', 40);
            this.pulseCamZoom(-0.04);
            this.fx.spawnLight(this.targetCol + 0.5, landedRow, 2.4, '#38BDF8', 16, 0.4);
            this.fx.applyImpulseToCables(this.targetCol + 0.5, landedRow, 3.2, 2.4);
            this.squashX = 0.72;
            this.squashY = 1.35;
            this.fx.spawnCellularBurst(this.targetCol + 0.5, landedRow, 'STEAM', '#BAE6FD', 14, 0.14);
            this.fx.spawnBlastWave({
              x: this.targetCol + 0.5,
              y: landedRow,
              radius: 0.2,
              maxRadius: 1.9,
              life: 10,
              maxLife: 10,
              color: '#38BDF8',
              isHorizontalWave: true,
            });
            this.addFloatingText(
              this.targetCol + 0.5,
              landedRow - 0.9,
              `VÁLVULA +${heal}% O₂`,
              'IMPULSO PURGADO',
              '#38BDF8'
            );
            if (this.hasModuleMk2('BAL_SPRING_MASTER')) {
              this.triggerBlastArea(landedRow, this.targetCol, 1, false);
            }
            this.recomputeClustersAndSupport();
          } else {
            const impactVy = this.vy;
            const fallHeight = this.playerFallRows;
            const balSynergyTier = this.getSynergyTier('BALISTICO');
            this.py = landedRow;
            this.gridRow = landedRow - 1;
            this.targetRow = this.gridRow;
            this.vy = 0;
            this.playerState = 'idle';
            this.isFallingPlayer = false;
            this.aimDir = 'DOWN';

            const intensity = Math.min(0.32, impactVy / 72);
            this.squashX = 1 + intensity;
            this.squashY = 1 - intensity * 0.85;
            const landStratum = this.getStratumForRow(landedRow);
            const floorHex =
              landedCell.color >= 0
                ? landStratum.blockColors[landedCell.color] || '#A1A1AA'
                : landedCell.kind === 'SLAG'
                  ? '#78716C'
                  : '#A1A1AA';
            if (impactVy > 7) {
              soundEngine.playLand(impactVy / 24, this.targetCol);
              this.spawnParticles(this.targetCol + 0.5, this.py - 0.05, floorHex, 6);
              this.fx.spawnLandingImpact(this.targetCol + 0.5, this.py, Math.max(1.2, fallHeight), floorHex);
            }
            if (fallHeight >= 3) {
              this.triggerShake(Math.min(4.5, fallHeight * 0.75), 7);
              this.addCamTrauma(Math.min(0.35, fallHeight * 0.06));
            }

            if (landedCell.kind === 'POROUS_SPONGE') {
              this.oxygen = Math.min(this.maxOxygen, this.oxygen + 6);
              if (fallHeight >= 3) {
                this.setCell(landedRow, this.targetCol, makeEmptyCell());
                this.recordMineralStats('POROUS_SPONGE', landedRow);
                this.addMaterial('cuarzo', 1);
                this.fx.spawnCellularBurst(this.targetCol + 0.5, landedRow, 'CRYO', '#BAE6FD', 12, 0.12);
                this.addFloatingText(this.targetCol + 0.5, landedRow - 0.8, 'PÓMEZ AMORTIGUADA!', '+6% O₂ · SIN DAÑO', '#67E8F9');
              }
            }

    // High-Altitude Fall Shock Damage (>= 5 blocks continuous freefall!)
            if (fallHeight >= 2) {
              this.landSquashTimer = 7;
              this.setActionPose('LAND_SQUASH', 7);
            }
            const fallProtected =
              this.overdriveTimer > 0 ||
              landedCell.kind === 'POROUS_SPONGE' ||
              ((this.hasRelic('REL_SLAM_BOOTS') || balSynergyTier >= 2) && this.slamDiving);
            if (fallHeight >= 5 && !fallProtected) {
              const armorTier = this.getRigUpgrades().armorTier || 0;
              let rawLoss = Math.min(28, 6 + (fallHeight - 5) * 3.5);
              rawLoss *= 1 - Math.min(0.55, armorTier * 0.11);
              if (this.slamDiving) rawLoss *= 0.5;
              if (this.hasRelic('REL_SLAM_BOOTS')) rawLoss *= 0.5;
              if (balSynergyTier >= 1) rawLoss *= 0.65;
              if (this.kineticShields > 0) rawLoss *= 0.6;
              rawLoss *= this.getChassisDef().fallDamageMult ?? 1;
              const finalLoss = Math.max(2, Math.round(rawLoss));

              this.oxygen = Math.max(0, this.oxygen - finalLoss);
              if (this.oxygen <= 0 && !this.inLastBreath) {
                this.inLastBreath = true;
                this.lastBreathTimer = Math.max(this.lastBreathTimer, LAST_BREATH_FRAMES);
              }
              this.fallImpacts++;
              this.fallShockFlashFrames = 16;
              this.addCamTrauma(Math.min(0.95, 0.45 + (fallHeight - 4) * 0.1));
              this.pulseCamZoom(0.065);
              this.hitstopFrames = Math.max(this.hitstopFrames, 2);
              this.squashX = 1.48;
              this.squashY = 0.56;
              soundEngine.playFallImpact(Math.min(1, (fallHeight - 4) / 5), this.targetCol);
              soundEngine.pulseActivity(0.28);
              this.fx.spawnLight(this.targetCol + 0.5, landedRow, 2.8, '#F43F5E', 16, 0.44);
              this.fx.applyShockwaveToParticles(this.targetCol + 0.5, landedRow, 4.0, 3.0);
              this.fx.spawnBlastWave({
                x: this.targetCol + 0.5,
                y: landedRow,
                radius: 0.3,
                maxRadius: 2.2,
                life: 12,
                maxLife: 12,
                color: '#F43F5E',
                isHorizontalWave: true,
              });
              this.addFloatingText(
                this.targetCol + 0.5,
                landedRow - 1.1,
                `IMPACTO -${finalLoss}% O₂`,
                `CAÍDA ${Math.round(fallHeight)}M · DASH [C] AMORTIGUA`,
                '#F43F5E',
                1.15
              );
            }

            // Slam Drill Dive Impact ("Picado Sísmico")
            const slamThreshold = this.hasRelic('REL_SLAM_BOOTS') || this.hasOvercharge('OC_HYPER_GRAV') ? 2 : 3;
            if (this.slamDiving && fallHeight >= slamThreshold) {
              this.slamDiving = false;
              this.triggerShake(6.5, 10);
              this.addCamTrauma(0.5);
              this.pulseCamZoom(0.05);
              this.camKickY = 4;
              soundEngine.playSlamImpact(this.targetCol);
              soundEngine.pulseActivity(0.32);
              this.addStyle('SLAM', 50);
              this.fx.spawnLight(this.targetCol + 0.5, landedRow, 3.4, '#FB923C', 18, 0.48);
              this.fx.applyShockwaveToParticles(this.targetCol + 0.5, landedRow, 4.4, 3.5);
              const slamRad =
                (this.hasRelic('REL_SLAM_BOOTS') ? 3.5 : 2.8) + (balSynergyTier >= 1 ? 0.8 : 0);
              this.fx.spawnBlastWave({
                x: this.targetCol + 0.5,
                y: landedRow,
                radius: 0.4,
                maxRadius: slamRad,
                life: 12,
                maxLife: 12,
                color: '#FB923C',
                isHorizontalWave: true,
              });
              this.fx.spawnCellularBurst(this.targetCol + 0.5, landedRow, 'SAND', '#FBBF24', 12, 0.14);
              if (this.hasModule('BAL_SHOCK_STEP')) {
                const shockDmg = this.hasModuleMk2('BAL_SHOCK_STEP') ? 2 : 1;
                for (const sc of [this.targetCol - 1, this.targetCol + 1]) {
                  if (sc >= 0 && sc < GRID_COLS) {
                    const sCell = this.getCell(landedRow, sc);
                    if (sCell.kind === 'SLAG') {
                      sCell.hp -= shockDmg;
                      sCell.hitFlash = 5;
                      if (sCell.hp <= 0) this.breakSlag(landedRow, sc);
                    }
                  }
                }
              }
              if (
                landedCell.state !== 'EMPTY' &&
                landedCell.kind !== 'RIVET' &&
                landedCell.kind !== 'MONOLITH' &&
                landedCell.kind !== 'BREACH_SEAL' &&
                landedCell.kind !== 'BIFURCATION_SEAL'
              ) {
                if (landedCell.kind === 'SLAG') landedCell.hp -= 1;
                this.drillAt(landedRow, this.targetCol, true, false);
              }
              if (balSynergyTier >= 2) {
                const subCell = this.getCell(landedRow + 1, this.targetCol);
                if (
                  subCell.state !== 'EMPTY' &&
                  subCell.kind !== 'RIVET' &&
                  subCell.kind !== 'MONOLITH' &&
                  subCell.kind !== 'BREACH_SEAL' &&
                  subCell.kind !== 'BIFURCATION_SEAL'
                ) {
                  this.drillAt(landedRow + 1, this.targetCol, true, false);
                }
              }
              for (const adjCol of [this.targetCol - 1, this.targetCol + 1]) {
                if (adjCol >= 0 && adjCol < GRID_COLS) {
                  const adj = this.getCell(landedRow, adjCol);
                  if (
                    adj.state === 'SOLID' &&
                    adj.kind !== 'RIVET' &&
                    adj.kind !== 'MONOLITH' &&
                    adj.kind !== 'BREACH_SEAL' &&
                    adj.kind !== 'BIFURCATION_SEAL'
                  ) {
                    adj.state = 'WOBBLE';
                    adj.wobbleMax = this.getCurrentWobbleFrames(landedRow);
                    adj.wobbleTimer = Math.floor(adj.wobbleMax * 0.45);
                  }
                }
              }
            }
            this.slamDiving = false;

            if (this.hasModule('BAL_INERTIA') && fallHeight >= (this.hasModuleMk2('BAL_INERTIA') ? 4 : 5)) {
              this.invulnTimer = Math.max(this.invulnTimer, this.hasModuleMk2('BAL_INERTIA') ? 108 : 72);
              this.addFloatingText(this.targetCol + 0.5, this.py - 1, 'ESCUDO DE INERCIA', undefined, '#4AC6E8');
              if (this.hasModuleMk2('BAL_INERTIA')) {
                this.drillAt(landedRow, this.targetCol);
              }
            }
            this.playerFallRows = 0;
          }
        } else {
          this.playerFallRows += Math.max(0, nextPy - prevPy);
          this.py = nextPy;
          this.gridRow = Math.max(0, Math.floor(this.py - 0.45));
          this.targetRow = this.gridRow;
          this.isFallingPlayer = true;
          this.slamDiving = Boolean(input.slamHeld && this.playerFallRows >= 1);
        }
      }
    } else {
      // Grounded state
      if (!this.isClimbing) {
        const snapR = Math.round(this.py);
        this.py = snapR;
        this.gridRow = snapR - 1;
        this.targetRow = this.gridRow;
      }
      this.vy = 0;
      this.isFallingPlayer = false;
      this.playerFallRows = 0;
    }

    const curRow = Math.max(0, this.gridRow);
    const curCol = Math.max(0, Math.min(GRID_COLS - 1, this.gridCol));

    // 3. Persistent Latched Aiming (remains locked on side/top target after key release!)
    const hasBlockAtSide = (dir: -1 | 1): boolean => {
      const c1 = curCol + dir;
      if (c1 >= 0 && c1 < GRID_COLS && this.getCell(curRow, c1).state !== 'EMPTY') return true;
      if (this.getSwapReach() >= 2) {
        const c2 = curCol + dir * 2;
        if (c2 >= 0 && c2 < GRID_COLS && this.getCell(curRow, c2).state !== 'EMPTY') return true;
      }
      return false;
    };

    if (input.down) {
      this.aimDir = 'DOWN';
    } else if (input.up && !input.left && !input.right) {
      this.aimDir = 'UP';
    } else if (input.left && !input.right) {
      this.facing = -1;
      if (hasBlockAtSide(-1)) {
        this.aimDir = 'LEFT';
      } else if (!input.up) {
        this.aimDir = 'DOWN';
      }
    } else if (input.right && !input.left) {
      this.facing = 1;
      if (hasBlockAtSide(1)) {
        this.aimDir = 'RIGHT';
      } else if (!input.up) {
        this.aimDir = 'DOWN';
      }
    } else {
      // No direction key held: keep latched aimDir valid until target clears, player moves, falls, or presses Down
      if (this.aimDir === 'LEFT' && !hasBlockAtSide(-1)) {
        this.aimDir = 'DOWN';
      } else if (this.aimDir === 'RIGHT' && !hasBlockAtSide(1)) {
        this.aimDir = 'DOWN';
      }
    }

    // Collect Oxygen Capsule or Extraction Tube on overlap
    const overlapCell = this.getCell(curRow, curCol);
    if (overlapCell.state !== 'EMPTY' && overlapCell.state !== 'DETONATING') {
      if (overlapCell.kind === 'OXYGEN') {
        this.collectOxygenCapsule(curRow, curCol);
      } else if (overlapCell.kind === 'EXTRACTION_TUBE') {
        this.setCell(curRow, curCol, makeEmptyCell());
        this.isotopesBanked += this.isotopes;
        this.isotopes = 0;
        this.addFloatingText(curCol + 0.5, curRow, 'ISÓTOPOS ASEGURADOS 100%', undefined, '#A3E635');
        soundEngine.playSeismicSeal();
      }
    }

    // Auto-discover & prompt adjacent Elevator Gate when standing beside or atop it
    if (this.config.mode === 'CAMPAIGN' && !this.pendingElevator && !this.pendingStory && !this.pendingCinematic) {
      for (const [er, ec] of [
        [curRow, curCol - 1],
        [curRow, curCol + 1],
        [curRow + 1, curCol],
        [curRow - 1, curCol],
      ]) {
        if (ec < 0 || ec >= GRID_COLS || er < 0) continue;
        const adjGate = this.getCell(er, ec);
        if (adjGate.kind === 'ELEVATOR_GATE') {
          if (adjGate.elevatorHidden) {
            adjGate.elevatorHidden = false;
            this.addFloatingText(ec + 0.5, er - 0.5, '¡COMPUERTA DE ASCENSOR HALLADA!', undefined, '#38BDF8', 1.15);
          }
          const eDepth = adjGate.elevatorDepth || er;
          const isBuilt =
            this.builtElevatorsInRun.includes(eDepth) ||
            (this.config.archive.unlockedElevators || []).includes(eDepth);
          if (!isBuilt && !this.autoPromptedElevators.has(eDepth)) {
            this.autoPromptedElevators.add(eDepth);
            this.tryInteractElevatorGate(er, ec);
            break;
          }
        }
      }
    }

    // 4. Execute Buffered Action (Drill / Swap / Tether) before grid movement
    if (this.bufferedAction && this.bufferTimer > 0) {
      let consumed = false;
      if (this.bufferedAction === 'TETHER') {
        consumed = this.triggerDirectionalTether();
        if (consumed) {
          this.lateralHoldFrames = 0;
          this.checkImmediatePlayerFall();
        }
      } else if (this.bufferedAction === 'DRILL') {
        consumed = this.tryPlayerDrill(curRow, curCol);
        if (consumed) {
          this.lateralHoldFrames = 0;
          this.checkImmediatePlayerFall();
        }
      } else if (this.bufferedAction === 'SWAP_L' || this.bufferedAction === 'SWAP_R') {
        if (this.swapCooldown === 0) {
          const dir = this.bufferedAction === 'SWAP_L' ? -1 : 1;
          consumed = this.tryPlayerSwap(curRow, curCol, dir);
          if (consumed) {
            this.lateralHoldFrames = 0;
            this.checkImmediatePlayerFall();
          }
        }
      }
      if (consumed) {
        this.bufferedAction = null;
        this.bufferTimer = 0;
      }
    }

    // 4b. Wall-Cling & Vertical Piton Climbing (hold UP while touching a side wall!)
    this.wallClingSide = 0;
    const isWallSolid = (rCheck: number, cCheck: number): boolean => {
      if (rCheck < 0) return false;
      if (cCheck < 0 || cCheck >= GRID_COLS) return true; // shaft wall holds pitons too!
      const cell = this.getCell(rCheck, cCheck);
      return cell.state !== 'EMPTY' && cell.state !== 'IGNITING' && cell.state !== 'DETONATING';
    };
    const colWallL = isWallSolid(curRow, curCol - 1);
    const colWallR = isWallSolid(curRow, curCol + 1);
    const clingingSide: -1 | 0 | 1 =
      colWallL && (input.left || (input.up && this.facing === -1))
        ? -1
        : colWallR && (input.right || (input.up && this.facing === 1))
          ? 1
          : input.up && colWallL
            ? -1
            : input.up && colWallR
              ? 1
              : 0;

    let liveOverheadThreat = false;
    for (let rr = Math.max(this.minPrunedRow, curRow - 3); rr <= curRow; rr++) {
      const ov = this.getCell(rr, curCol);
      if (this.isLethalFallingBlock(ov) && curRow - (rr + (ov.fallOffset || 0)) <= 2.4) {
        liveOverheadThreat = true;
        break;
      }
    }
    const crushImminent =
      this.coyoteCrushTimer > 0 ||
      (this.overheadDangerCol && this.overheadDangerDist <= 2.2) ||
      liveOverheadThreat;

    if (!this.isClimbing && !groundedNow && this.playerState === 'falling' && clingingSide !== 0 && this.climbStamina > 6) {
      // Wall-kick away from wall if pressing opposite direction (blocked when a falling block is overhead!)
      if (moveDir !== 0 && moveDir !== clingingSide && isFreshMovePress && !crushImminent) {
        this.isWallClinging = false;
        this.vy = -8.5;
        const kickCol = Math.max(0, Math.min(GRID_COLS - 1, curCol + moveDir));
        if (isColPassable(curRow, kickCol)) {
          this.targetCol = kickCol;
          this.gridCol = kickCol;
          this.facing = moveDir;
          this.climbStamina = Math.max(0, this.climbStamina - 14);
          this.climbStaminaDelay = Math.max(this.climbStaminaDelay, 55);
          this.fx.spawnCellularBurst(this.px + 0.5, this.py - 0.5, 'SPARK', '#38BDF8', 7, 0.12);
          soundEngine.playClimb();
        }
      } else if ((input.up && !crushImminent) || this.vy > 0) {
        this.isWallClinging = true;
        this.wallClingSide = clingingSide;
        this.facing = clingingSide;
        this.setActionPose('WALL_CLING', 4);
        const speedClimb =
          (4.6 + (this.getRigUpgrades().tetherTier || 0) * 0.45) *
          moveMult *
          (this.hasRelic('REL_PITON_CLAWS') ? 1.35 : 1);
        if (input.up && !crushImminent) {
          this.vy = -speedClimb;
          this.climbStamina = Math.max(0, this.climbStamina - 1.35);
          this.climbStaminaDelay = Math.max(this.climbStaminaDelay, 55);
          if (this.frameCount % 9 === 0) {
            this.fx.spawnCellularBurst(this.px + (clingingSide > 0 ? 0.92 : 0.08), this.py - 0.6, 'SPARK', '#FACC15', 3, 0.06);
            soundEngine.playClimb();
          }
          // Auto-vault cleanly onto the ledge if head clears top of side wall (never during crush danger)!
          const stepUpRow = Math.max(0, Math.floor(this.py - 1.15));
          const stepOverCol = curCol + clingingSide;
          if (
            !crushImminent &&
            stepOverCol >= 0 &&
            stepOverCol < GRID_COLS &&
            isColPassable(stepUpRow, curCol) &&
            isColPassable(stepUpRow, stepOverCol) &&
            isWallSolid(stepUpRow + 1, stepOverCol)
          ) {
            this.isWallClinging = false;
            this.isClimbing = true;
            this.targetCol = stepOverCol;
            this.targetRow = stepUpRow;
            this.gridCol = stepOverCol;
            this.gridRow = stepUpRow;
            this.vy = 0;
            this.playerState = 'moving';
          }
        } else {
          // Slow controlled slide while holding wall against gravity
          this.vy = Math.min(this.vy, 2.2);
          this.climbStamina = Math.max(0, this.climbStamina - 0.45);
          this.climbStaminaDelay = Math.max(this.climbStaminaDelay, 40);
        }
      } else {
        this.isWallClinging = false;
      }
    } else if (!crushImminent && !this.isClimbing && input.up && !input.left && !input.right && (colWallL || colWallR) && this.climbStamina > 12 && groundedNow && curRow > this.minPrunedRow + 1) {
      // Initiate vertical wall climb straight up from ground when holding UP beside a wall (never during crush danger!)
      const side: -1 | 1 = (this.facing === -1 && colWallL) || !colWallR ? -1 : 1;
      const headFree = isColPassable(curRow - 1, curCol);
      if (headFree) {
        this.isWallClinging = true;
        this.wallClingSide = side;
        this.facing = side;
        this.playerState = 'falling';
        this.isFallingPlayer = true;
        this.vy = -(4.8 + (this.getRigUpgrades().tetherTier || 0) * 0.45);
        this.py -= 0.14;
        this.climbStamina = Math.max(0, this.climbStamina - 4);
        this.climbStaminaDelay = Math.max(this.climbStaminaDelay, 55);
        soundEngine.playClimb();
      }
    } else {
      this.isWallClinging = false;
      if (groundedNow && this.climbStaminaDelay <= 0) {
        const regenRate =
          0.28 +
          (this.getRigUpgrades().tetherTier || 0) * 0.045 +
          Math.min(0.14, Math.max(0, this.getRigLevel() - 1) * 0.0015);
        this.climbStamina = Math.min(this.climbMaxStamina, this.climbStamina + regenRate);
      }
    }

    // 5. Grid-Based Movement (Tap = 1 block, Hold = DAS cadence) & Strict 1-Block Climb
    if (this.playerState !== 'falling' && !this.isClimbing) {
      if (moveDir !== 0) {
        if (this.lateralHoldDir !== moveDir) {
          this.lateralHoldDir = moveDir;
          this.lateralHoldFrames = 0;
        }
        this.lateralHoldFrames++;

        const distToTargetX = Math.abs(this.px - this.targetCol);
        const distToTargetY = Math.abs(this.py - (this.targetRow + 1));

        if (distToTargetY <= 0.14) {
          const nextCol = this.targetCol + moveDir;
          if (nextCol >= 0 && nextCol < GRID_COLS && isColPassable(this.targetRow, nextCol)) {
            const canStepGround =
              (isFreshMovePress && distToTargetX <= 0.48) ||
              (allowHoldRepeat && distToTargetX <= 0.16);
            if (!input.up && !input.down && canStepGround) {
              this.targetCol = nextCol;
              this.gridCol = nextCol;
              this.playerState = 'moving';
              this.lateralHoldFrames = 0;
              this.activityPulseFrames = 90;
              this.aimDir = 'DOWN';
              soundEngine.playStep();
            }
          } else if (nextCol >= 0 && nextCol < GRID_COLS && distToTargetX <= 0.18) {
            // Strict 1-block climb: (targetRow, nextCol) is occupied, BOTH (targetRow - 1, targetCol) AND (targetRow - 1, nextCol) must be empty/passable!
            const sideBlock = this.getCell(this.targetRow, nextCol);
            const canVault =
              sideBlock.state !== 'EMPTY' &&
              sideBlock.state !== 'FALLING' &&
              this.targetRow >= 1 &&
              isColPassable(this.targetRow - 1, this.targetCol) &&
              isColPassable(this.targetRow - 1, nextCol);

            // Climb either instantly with Up+Direction, or passively if chassis supports auto-climb
            if (canVault && (input.up || (chassis.canAutoClimb && this.lateralHoldFrames >= CLIMB_HOLD_FRAMES))) {
              this.isClimbing = true;
              this.targetCol = nextCol;
              this.targetRow -= 1;
              this.gridCol = this.targetCol;
              this.gridRow = this.targetRow;
              this.playerState = 'moving';
              this.lateralHoldFrames = 0;
              this.activityPulseFrames = 90;
              this.aimDir = 'DOWN';
              this.squashX = 0.82;
              this.squashY = 1.24;
              this.spawnParticles(nextCol + 0.5, this.targetRow + 1, '#A1A1AA', 5);
              soundEngine.playClimb();
            }
          }
        }
      } else {
        this.lateralHoldDir = 0;
        this.lateralHoldFrames = 0;
      }
    }

    if (this.playerState !== 'falling') {
      // Exponential lerp toward exact center coordinate of target grid cell
      const prevPx = this.px;
      const speedLerp = 1 - Math.exp(-16 * DT * moveMult);
      const climbRiseLerp = 1 - Math.exp(-26 * DT * moveMult);
      const climbSlideLerp = 1 - Math.exp(-22 * DT * moveMult);

      const targetPy = this.targetRow + 1;
      if (this.isClimbing) {
        // Rise vertically slightly ahead of horizontal step so sprite clears the 1-block corner cleanly
        this.py += (targetPy - this.py) * climbRiseLerp;
        if (Math.abs(this.py - targetPy) < 0.65) {
          this.px += (this.targetCol - this.px) * climbSlideLerp;
        }
      } else {
        this.px += (this.targetCol - this.px) * speedLerp;
        this.py += (targetPy - this.py) * speedLerp;
      }

      const snapThresh = this.isClimbing ? 0.02 : 0.008;
      if (Math.abs(this.targetCol - this.px) < snapThresh) {
        this.px = this.targetCol;
      }
      if (Math.abs(targetPy - this.py) < snapThresh) {
        this.py = targetPy;
      }

      if (this.isClimbing && this.px === this.targetCol && this.py === targetPy) {
        this.isClimbing = false;
      }

      this.vx = (this.px - prevPx) / DT;
      if (!this.isClimbing && this.px === this.targetCol && this.py === targetPy && moveDir === 0) {
        this.playerState = 'idle';
        this.vx = 0;
      } else if (this.px !== this.targetCol || this.py !== targetPy) {
        this.playerState = 'moving';
      }
    }

    // Re-verify immediate fall if moving into an open pit over an empty cell
    this.checkImmediatePlayerFall();

    // 6. Update 3-Step Guided Tutorial Progress
    this.updateTutorialProgress();
  }

  private hasLiveTutorialO2(): boolean {
    for (let tr = 6; tr <= 12; tr++) {
      for (let tc = 0; tc < GRID_COLS; tc++) {
        const cand = this.getCell(tr, tc);
        if (cand.state !== 'EMPTY' && cand.kind === 'OXYGEN') return true;
      }
    }
    return false;
  }

  private updateTutorialProgress(): void {
    if (this.tutorialStep === 0) return;

    if (this.tutorialStep === 1 && this.tutorialDrills >= 1 && this.py >= 6.8) {
      this.tutorialStep = 2;
      this.addFloatingText(4.5, this.py - 1.5, 'PASO 2/3 · PERMUTAR', 'PULSA Q / E PARA UNIR 4', '#38BDF8');
      soundEngine.playSeismicSeal();
    } else if (this.tutorialStep === 2 && this.tutorialIgnitions >= 1) {
      this.tutorialStep = 3;
      this.addFloatingText(4.5, this.py - 1.5, 'PASO 3/3 · OXÍGENO', 'RECOGE O₂ Y EVITA ESCORIA', '#A3E635');
      soundEngine.playSeismicSeal();
    } else if (
      this.tutorialStep === 3 &&
      (this.py >= 10.5 || this.tutorialO2Collected >= 1 || (!this.hasLiveTutorialO2() && this.py >= 9.0))
    ) {
      this.tutorialStep = 0;
      this.addFloatingText(4.5, this.py - 1.5, 'TUTORIAL COMPLETADO', 'EL POZO ES TUYO', '#FACC15');
      soundEngine.playSeismicSeal();
      if (this.config.onTutorialComplete) {
        this.config.onTutorialComplete();
      }
    }
  }

  public skipTutorial(): void {
    if (this.tutorialStep === 0) return;
    this.tutorialStep = 0;
    if (this.config.onTutorialComplete) {
      this.config.onTutorialComplete();
    }
  }

  public canClimbStep(dir: -1 | 1, isManualUp = false): boolean {
    if (this.playerState === 'falling' || this.isClimbing || this.targetRow < 1) return false;
    const chassis = this.getChassisDef();
    if (!chassis.canAutoClimb && !isManualUp) return false;
    const nextCol = this.targetCol + dir;
    if (nextCol < 0 || nextCol >= GRID_COLS) return false;
    const phasesIgniting = chassis.phasesThroughIgniting;
    const sideBlock = this.getCell(this.targetRow, nextCol);
    if (sideBlock.state === 'EMPTY' || sideBlock.state === 'FALLING') return false;
    return (
      isPassableForPlayer(this.getCell(this.targetRow - 1, this.targetCol), phasesIgniting) &&
      isPassableForPlayer(this.getCell(this.targetRow - 1, nextCol), phasesIgniting)
    );
  }

  private tryPlayerDash(input: InputState, moveDir: -1 | 1 | 0): boolean {
    if (this.dashCooldown > 0 || this.isClimbing) return false;
    this.activityPulseFrames = 90;
    const phasesIgniting = this.getChassisDef().phasesThroughIgniting;
    const isPassable = (r: number, c: number) =>
      c >= 0 && c < GRID_COLS && r >= 0 && isPassableForPlayer(this.getCell(r, c), phasesIgniting);

    const curRow = Math.max(0, this.targetRow);
    const curCol = Math.max(0, Math.min(GRID_COLS - 1, this.targetCol));
    const frame4 = Math.floor(this.frameCount / 6) & 3;

    const wasHighFall = this.playerFallRows >= 2;
    // Vertical boost jump if holding UP and empty overhead
    if (input.up && curRow > 0 && isPassable(curRow - 1, curCol)) {
      this.fx.spawnAfterimage(this.px + 0.5, this.py - 0.5, 'DASH', frame4, this.aimDir, this.facing, '#38BDF8', 12);
      this.targetRow = curRow - 1;
      this.gridRow = this.targetRow;
      this.py = this.targetRow + 1;
      this.vy = -4;
      this.playerFallRows = 0;
      this.playerState = 'moving';
      this.isFallingPlayer = false;
      this.dashCooldown = this.dashMaxCooldown;
      this.invulnTimer = Math.max(this.invulnTimer, 10);
      this.setActionPose('DASH', 10);
      this.squashX = 0.78;
      this.squashY = 1.28;
      this.camKickY = -2.2;
      this.fx.spawnCellularBurst(this.px + 0.5, this.py - 0.3, 'SPARK', '#38BDF8', 10, 0.11);
      this.fx.spawnLight(this.px + 0.5, this.py - 0.3, 2.2, '#38BDF8', 10, 0.36);
      soundEngine.pulseActivity(0.22);
      if (wasHighFall) {
        soundEngine.playAirBrake(curCol);
        this.addStyle('AIR_BRAKE', 45);
        this.addFloatingText(this.px + 0.5, this.py - 1.2, 'AMORTIGUADO!', undefined, '#38BDF8');
      } else {
        soundEngine.playDash();
      }
      return true;
    }

    const dashDir: -1 | 1 = moveDir !== 0 ? moveDir : this.facing;
    let steps = 0;
    if (isPassable(curRow, curCol + dashDir)) {
      steps = 1;
      if (isPassable(curRow, curCol + dashDir * 2)) {
        steps = 2;
      }
    } else if (this.hasModule('BAL_JUGGERNAUT') && curCol + dashDir >= 0 && curCol + dashDir < GRID_COLS) {
      const blocker = this.getCell(curRow, curCol + dashDir);
      if (
        blocker.kind !== 'RIVET' &&
        blocker.kind !== 'MONOLITH' &&
        blocker.kind !== 'BREACH_SEAL' &&
        blocker.kind !== 'BIFURCATION_SEAL' &&
        blocker.kind !== 'ELEVATOR_GATE' &&
        (blocker.kind !== 'SLAG' || this.hasModuleMk2('BAL_JUGGERNAUT'))
      ) {
        this.drillAt(curRow, curCol + dashDir, true, false);
        if (blocker.kind === 'SLAG') this.addOverdrive(10);
        steps = 1;
      }
    }
    // Mid-air Retro-Thrust Air-Brake even inside narrow 1-col shaft!
    if (steps === 0) {
      if (!wasHighFall) return false;
      this.playerFallRows = 0;
      this.vy = Math.min(this.vy, 1.5);
      this.dashCooldown = Math.round(this.dashMaxCooldown * 0.7);
      this.invulnTimer = Math.max(this.invulnTimer, 10);
      this.setActionPose('DASH', 8);
      this.squashX = 0.8;
      this.squashY = 1.24;
      this.fx.spawnCellularBurst(this.px + 0.5, this.py - 0.2, 'CRYO', '#38BDF8', 12, 0.13);
      soundEngine.playAirBrake(curCol);
      this.addStyle('AIR_BRAKE', 45);
      this.addFloatingText(this.px + 0.5, this.py - 1.2, 'FRENO AÉREO!', undefined, '#38BDF8');
      return true;
    }

    for (let s = 0; s < steps; s++) {
      this.fx.spawnAfterimage(
        curCol + dashDir * (s * 0.65) + 0.5,
        this.py - 0.5,
        'DASH',
        frame4,
        this.aimDir,
        dashDir,
        '#38BDF8',
        12 - s * 2
      );
    }

    const cloakBonus = this.hasRelic('REL_PHASE_CLOAK') ? 8 : 0;
    this.facing = dashDir;
    this.targetCol = curCol + dashDir * steps;
    this.gridCol = this.targetCol;
    this.px = this.targetCol;
    this.dashCooldown = this.dashMaxCooldown;
    this.invulnTimer = Math.max(this.invulnTimer, 10 + cloakBonus);
    this.setActionPose('DASH', 10);
    this.squashX = 1.28;
    this.squashY = 0.78;
    this.camKickX = dashDir * 2.5;
    this.fx.spawnCellularBurst(this.px + 0.5, this.py - 0.5, 'SPARK', '#38BDF8', 10, 0.12);
    this.fx.spawnLight(this.px + 0.5, this.py - 0.5, 2.2, '#38BDF8', 10, 0.36);
    this.fx.applyImpulseToCables(this.px + 0.5, this.py - 0.5, 2.5, 2.0);
    soundEngine.pulseActivity(0.22);
    if (wasHighFall) {
      this.playerFallRows = 0;
      this.vy = Math.min(this.vy, 2.5);
      soundEngine.playAirBrake(this.targetCol);
      this.addStyle('AIR_BRAKE', 45);
      this.addFloatingText(this.px + 0.5, this.py - 1.2, 'AMORTIGUADO!', undefined, '#38BDF8');
    } else {
      soundEngine.playDash();
    }
    if (this.hasModuleMk2('QUA_PHASE_DASH')) {
      for (const sc of [this.targetCol - 1, this.targetCol + 1]) {
        if (sc >= 0 && sc < GRID_COLS && this.getCell(curRow, sc).kind === 'SLAG') {
          this.breakSlag(curRow, sc);
        }
      }
    }
    this.checkImmediatePlayerFall();
    return true;
  }

  private tryActivateOverdrive(): boolean {
    if (this.overdrive < 100 || this.overdriveTimer > 0) return false;
    this.overdrive = 0;
    this.overdriveTimer = this.getOverdriveMaxDuration();
    this.invulnTimer = Math.max(this.invulnTimer, 30);
    this.hitstopFrames = 4;
    this.camZoom = 1.05;
    this.chromaFlashFrames = 3;
    this.triggerShake(6.5, 10);
    const pRow = Math.max(0, this.gridRow);
    const pCol = Math.max(0, Math.min(GRID_COLS - 1, this.gridCol));
    this.triggerBlastArea(pRow, pCol, 1, false);
    this.recomputeClustersAndSupport();
    this.fx.spawnBlastWave({
      x: this.px + 0.5,
      y: this.py - 0.5,
      radius: 0.4,
      maxRadius: 3.8,
      life: 16,
      maxLife: 16,
      color: '#FACC15',
    });
    this.fx.addFloatingText(
      this.px + 0.5,
      this.py - 1.5,
      'OVERDRIVE SÍSMICO!',
      'O₂ EN PAUSA · SUPERPERFORACIÓN',
      '#FACC15',
      1.25
    );
    soundEngine.playOverdrive();
    return true;
  }

  public aimAndActAtCell(
    targetR: number,
    targetC: number,
    action: 'AIM' | 'DRILL' | 'SWAP_LEFT' | 'SWAP_RIGHT'
  ): boolean {
    if (this.finished) return false;
    const curRow = Math.max(0, this.gridRow);
    const curCol = Math.max(0, Math.min(GRID_COLS - 1, this.gridCol));
    const dr = targetR - curRow;
    const dc = targetC - curCol;

    let valid = false;
    if (dr === 1 && dc === 0) {
      this.aimDir = 'DOWN';
      valid = true;
    } else if (dr === -1 && dc === 0) {
      this.aimDir = 'UP';
      valid = true;
    } else if (dr === 0 && dc < 0 && dc >= -2) {
      this.aimDir = 'LEFT';
      this.facing = -1;
      valid = true;
    } else if (dr === 0 && dc > 0 && dc <= 2) {
      this.aimDir = 'RIGHT';
      this.facing = 1;
      valid = true;
    }

    if (!valid) return false;
    if (action === 'DRILL') {
      this.bufferedAction = 'DRILL';
      this.bufferTimer = INPUT_BUFFER_FRAMES;
    } else if (action === 'SWAP_LEFT') {
      this.bufferedAction = 'SWAP_L';
      this.bufferTimer = INPUT_BUFFER_FRAMES;
    } else if (action === 'SWAP_RIGHT') {
      this.bufferedAction = 'SWAP_R';
      this.bufferTimer = INPUT_BUFFER_FRAMES;
    }
    return true;
  }

  public getDirectionalSwapTarget(
    anchorR: number,
    anchorC: number,
    dirX: -1 | 0 | 1,
    dirY: -1 | 0 | 1
  ): {
    r1: number;
    c1: number;
    r2: number;
    c2: number;
    aimDir: AimDir;
    isParry: boolean;
  } | null {
    const curRow = Math.max(0, this.gridRow);
    const curCol = Math.max(0, Math.min(GRID_COLS - 1, this.gridCol));
    const dr = anchorR - curRow;
    const dc = anchorC - curCol;
    const reach = Math.max(1, this.getSwapReach());

    let aimDir: AimDir | null = null;
    if (dr === 1 && dc === 0) aimDir = 'DOWN';
    else if (dr === -1 && dc === 0) aimDir = 'UP';
    else if (reach >= 2 && dr === 2 && dc === 0 && this.getCell(curRow + 1, curCol).state === 'EMPTY') aimDir = 'DOWN';
    else if (reach >= 2 && dr === -2 && dc === 0 && curRow > 0 && this.getCell(curRow - 1, curCol).state === 'EMPTY') aimDir = 'UP';
    else if (dr === 0 && dc < 0 && dc >= -reach) aimDir = 'LEFT';
    else if (dr === 0 && dc > 0 && dc <= reach) aimDir = 'RIGHT';

    if (!aimDir) return null;

    if (this.coyoteCrushTimer > 0 && dr === -1 && dc === 0 && dirX !== 0) {
      return {
        r1: anchorR,
        c1: anchorC,
        r2: anchorR,
        c2: Math.max(0, Math.min(GRID_COLS - 1, anchorC + dirX)),
        aimDir: 'UP',
        isParry: true,
      };
    }

    const r1 = anchorR;
    const c1 = anchorC;
    let r2 = r1;
    let c2 = c1;

    if (aimDir === 'DOWN' || aimDir === 'UP') {
      if (dirX === 0) return null;
      c2 = c1 + dirX;
      if (reach >= 2 && c2 >= 0 && c2 < GRID_COLS) {
        const mid = this.getCell(r1, c2);
        if (mid.kind === 'RIVET' || mid.kind === 'MONOLITH') {
          c2 = c1 + dirX * 2;
        }
      }
    } else {
      if (dirY !== 0) {
        r2 = r1 + dirY;
      } else if (dirX !== 0) {
        const candC = c1 + dirX;
        if (candC !== curCol && candC >= 0 && candC < GRID_COLS) {
          c2 = candC;
        } else {
          r2 = r1 - 1;
        }
      } else {
        return null;
      }
    }

    if (c1 < 0 || c1 >= GRID_COLS || c2 < 0 || c2 >= GRID_COLS || r1 < 0 || r2 < 0) return null;
    return { r1, c1, r2, c2, aimDir, isParry: false };
  }

  public tryDirectionalSwapAtCell(
    anchorR: number,
    anchorC: number,
    dirX: -1 | 0 | 1,
    dirY: -1 | 0 | 1
  ): boolean {
    if (this.finished || this.pendingStory || this.pendingElevator || this.pendingCinematic || this.swapCooldown > 0) return false;
    const target = this.getDirectionalSwapTarget(anchorR, anchorC, dirX, dirY);
    if (!target) return false;

    this.aimDir = target.aimDir;
    if (target.aimDir === 'LEFT') this.facing = -1;
    else if (target.aimDir === 'RIGHT') this.facing = 1;

    if (target.isParry && this.coyoteCrushTimer > 0) {
      return this.executeKineticParry(dirX < 0 ? -1 : 1);
    }

    const cell1 = this.getCell(target.r1, target.c1);
    const cell2 = this.getCell(target.r2, target.c2);
    if (cell1.state === 'EMPTY' && cell2.state === 'EMPTY') return false;
    if (
      cell1.state === 'IGNITING' ||
      cell2.state === 'IGNITING' ||
      cell1.state === 'DETONATING' ||
      cell2.state === 'DETONATING'
    ) {
      return false;
    }
    if (!isSwappableKind(cell1.kind) || !isSwappableKind(cell2.kind)) {
      soundEngine.playThermalDud();
      return false;
    }

    this.performSwap(target.r1, target.c1, target.r2, target.c2);
    this.playerActionsInRun++;
    return true;
  }

  public hasIgnitingBlocks(): boolean {
    const startR = Math.max(this.minPrunedRow, Math.floor(this.py) - 16);
    const endR = Math.floor(this.py) + 18;
    for (let r = startR; r <= endR; r++) {
      const row = this.grid.get(r);
      if (!row) continue;
      for (let c = 0; c < GRID_COLS; c++) {
        if (row[c].state === 'IGNITING') return true;
      }
    }
    return false;
  }

  public triggerForceDetonate(): boolean {
    if (this.finished || this.pendingStory || this.pendingElevator || this.pendingCinematic || this.hasOvercharge('OC_RUNAWAY')) return false;
    return this.forceDetonateAll();
  }

  public handleCellTap(targetR: number, targetC: number): 'DETONATE' | 'DRILL' | 'NONE' {
    if (this.finished || this.pendingStory || this.pendingElevator || this.pendingCinematic) return 'NONE';
    const cell = this.getCell(targetR, targetC);
    if (cell.kind === 'ELEVATOR_GATE') {
      return this.tryInteractElevatorGate(targetR, targetC) ? 'DRILL' : 'NONE';
    }
    if (cell.state === 'IGNITING') {
      return this.detonateConnectedGroup(targetR, targetC) ? 'DETONATE' : 'NONE';
    }
    return this.aimAndActAtCell(targetR, targetC, 'DRILL') ? 'DRILL' : 'NONE';
  }

  public triggerDownwardDrill(): boolean {
    if (this.finished || this.pendingStory || this.pendingElevator || this.pendingCinematic || this.playerState === 'falling') return false;
    this.aimDir = 'DOWN';
    const pRow = Math.max(0, this.gridRow);
    const pCol = Math.max(0, Math.min(GRID_COLS - 1, this.gridCol));
    const drilled = this.tryPlayerDrill(pRow, pCol);
    if (drilled) {
      this.checkImmediatePlayerFall();
    }
    return drilled;
  }

  public triggerStepMove(dir: -1 | 1, allowClimb = true): boolean {
    if (this.finished || this.pendingStory || this.pendingElevator || this.pendingCinematic) return false;
    this.activityPulseFrames = 90;
    if (this.isClimbing) {
      if (Math.abs(this.py - (this.targetRow + 1)) <= 0.35 && Math.abs(this.px - this.targetCol) <= 0.35) {
        this.px = this.targetCol;
        this.py = this.targetRow + 1;
        this.gridCol = this.targetCol;
        this.gridRow = this.targetRow;
        this.isClimbing = false;
      } else {
        return false;
      }
    }
    this.facing = dir;
    const phasesIgniting = this.getChassisDef().phasesThroughIgniting;
    const isColPassable = (rowIdx: number, colIdx: number): boolean => {
      if (colIdx < 0 || colIdx >= GRID_COLS || rowIdx < 0) return false;
      return isPassableForPlayer(this.getCell(rowIdx, colIdx), phasesIgniting);
    };

    const nextCol = this.targetCol + dir;
    if (nextCol < 0 || nextCol >= GRID_COLS) return false;

    if (this.playerState === 'falling') {
      const checkTopRow = Math.max(0, Math.floor(this.py - 0.85));
      const checkBotRow = Math.max(0, Math.floor(this.py - 0.05));
      if (isColPassable(checkTopRow, nextCol) && isColPassable(checkBotRow, nextCol)) {
        this.targetCol = nextCol;
        this.gridCol = nextCol;
        return true;
      }
      return false;
    }

    if (isColPassable(this.targetRow, nextCol)) {
      this.targetCol = nextCol;
      this.gridCol = nextCol;
      this.playerState = 'moving';
      this.lateralHoldFrames = 0;
      this.aimDir = 'DOWN';
      soundEngine.playStep();
      this.checkImmediatePlayerFall();
      return true;
    }

    if (this.canClimbStep(dir, allowClimb)) {
      this.px = this.targetCol;
      this.py = this.targetRow + 1;
      this.isClimbing = true;
      this.targetCol = nextCol;
      this.targetRow -= 1;
      this.gridCol = this.targetCol;
      this.gridRow = this.targetRow;
      this.playerState = 'moving';
      this.lateralHoldFrames = 0;
      this.aimDir = 'DOWN';
      this.squashX = 0.82;
      this.squashY = 1.24;
      this.spawnParticles(nextCol + 0.5, this.targetRow + 1, '#A1A1AA', 5);
      soundEngine.playClimb();
      return true;
    }

    this.aimDir = dir < 0 ? 'LEFT' : 'RIGHT';
    return false;
  }

  public turnInPlace(dir: -1 | 1, aim?: AimDir): boolean {
    if (this.finished || this.pendingStory || this.pendingElevator || this.pendingCinematic) return false;
    this.facing = dir;
    this.aimDir = aim ?? (dir < 0 ? 'LEFT' : 'RIGHT');
    this.lastMoveInputDir = 0;
    this.dasHoldFrames = 0;
    this.dasRepeatCounter = 0;
    this.squashX = 0.86;
    this.squashY = 1.12;
    this.turnFeedbackTimer = 16;
    soundEngine.playUiClick();
    return true;
  }

  public flipFacingInPlace(): boolean {
    return this.turnInPlace(this.facing === 1 ? -1 : 1);
  }

  public triggerDirectionalDash(dir: -1 | 1): boolean {
    if (this.finished || this.pendingStory || this.pendingElevator || this.pendingCinematic || this.isClimbing) return false;
    this.facing = dir;
    const dashed = this.tryPlayerDash(
      {
        left: dir < 0,
        right: dir > 0,
        up: false,
        down: false,
        drillPressed: false,
        swapLeftPressed: false,
        swapRightPressed: false,
        slamHeld: false,
        detonatePressed: false,
        rerollPressed: false,
        dashPressed: true,
        overdrivePressed: false,
      },
      dir
    );
    if (dashed) {
      this.playerActionsInRun++;
      this.lastMoveInputDir = 0;
      this.dasHoldFrames = 0;
      this.dasRepeatCounter = 0;
      this.checkImmediatePlayerFall();
    }
    return dashed;
  }

  private getAimOffset(): [number, number] {
    switch (this.aimDir) {
      case 'UP':
        return [-1, 0];
      case 'LEFT':
        return [0, -1];
      case 'RIGHT':
        return [0, 1];
      default:
        return [1, 0];
    }
  }

  private tryPlayerDrill(pRow: number, pCol: number): boolean {
    const [dr, dc] = this.getAimOffset();
    let tr = pRow + dr;
    let tc = pCol + dc;
    // Direct drill hit against any nearby enemy in aim direction!
    const strikeX = this.px + 0.5 + dc * 0.95;
    const strikeY = this.py - 0.5 + dr * 0.95;
    let hitEnemy = false;
    const keptEnemies: EnemyEntity[] = [];
    for (const ent of this.enemies.entities) {
      if (Math.hypot(ent.x - strikeX, ent.y - 0.5 - strikeY) <= 0.95) {
        hitEnemy = true;
        const combatBonus =
          Math.ceil((this.getRigUpgrades().combatTier || 0) / 2) + (this.hasRelic('REL_XENO_HUNTER') ? 1 : 0);
        const drillDmg =
          (this.overdriveTimer > 0 ? 5 : 1 + Math.floor((this.getRigUpgrades().drillTier || 0) / 2)) + combatBonus;
        const drillIsoMult =
          (1 + (this.getRigUpgrades().combatTier || 0) * 0.1) * (this.hasRelic('REL_XENO_HUNTER') ? 1.5 : 1);
        const died = this.enemies.damageEnemy(ent, drillDmg, 'DRILL', (dc || this.facing) * 3.5, {
          onEnemyKilled: (killedEnt, method) => {
            const spec = ENEMY_SPECS[killedEnt.species];
            const rewardIso = Math.round(spec.isoReward * drillIsoMult);
            this.addIsotopes(rewardIso);
            this.addMaterial(spec.matDrop, 1);
            this.addOverdrive(9);
            this.addStyle('ENEMY_KILL', 55);
            this.spawnParticles(killedEnt.x, killedEnt.y - 0.5, spec.accentColor, 12);
            this.addFloatingText(killedEnt.x, killedEnt.y - 1.1, `${spec.name.toUpperCase()}!`, `+${rewardIso} ISO`, spec.accentColor);
            soundEngine.playDetonate(method === 'CRUSH' ? 3 : 2, Math.floor(killedEnt.x));
          },
        });
        if (!died) {
          this.spawnParticles(ent.x, ent.y - 0.5, ent.shieldFront ? '#FACC15' : '#FB7185', 6);
          soundEngine.playDrill(ent.shieldFront, this.getRigUpgrades().drillTier);
          if (ent.shieldFront) {
            this.addFloatingText(ent.x, ent.y - 1.1, 'ESCUDO FRONTAL', 'USA GARFIO [G]', '#FACC15');
          }
          keptEnemies.push(ent);
        }
      } else {
        keptEnemies.push(ent);
      }
    }
    this.enemies.entities = keptEnemies;
    if (hitEnemy) {
      this.setActionPose('DRILL_STRIKE', 10);
      this.triggerShake(2.8, 5);
    }

    let target = tc >= 0 && tc < GRID_COLS && tr >= 0 ? this.getCell(tr, tc) : null;

    // Fallback: if aiming sideways at empty air, drill block beneath feet if present
    if ((!target || target.state === 'EMPTY') && (this.aimDir === 'LEFT' || this.aimDir === 'RIGHT')) {
      const below = this.getCell(pRow + 1, pCol);
      if (below.state !== 'EMPTY') {
        tr = pRow + 1;
        tc = pCol;
        target = below;
      }
    }

    if (!target || tc < 0 || tc >= GRID_COLS || tr < 0) return hitEnemy;
    if (target.state === 'EMPTY' || target.state === 'DETONATING') return hitEnemy;

    // Immune while IGNITING (GDD 3.2): automatic fuse handles detonation cleanly
    if (target.state === 'IGNITING') return false;

    // Elevator Gate interactive prompt (never broken by drill!)
    if (target.kind === 'ELEVATOR_GATE') {
      this.activityPulseFrames = 90;
      this.tryInteractElevatorGate(tr, tc);
      return true;
    }

    // Rivet & Monolith immune to Drill
    if (target.kind === 'RIVET' || target.kind === 'MONOLITH' || target.kind === 'PHASE_KEY') {
      soundEngine.playThermalDud();
      this.spawnParticles(tc + 0.5, tr + 0.5, '#9AA5B1', 4);
      return true;
    }

    // Breach Seal?
    if (target.kind === 'BREACH_SEAL' && this.activeBreach && !this.activeBreach.resolved) {
      this.resolveBreachChoice(target.breachOptionIndex ?? 0);
      return true;
    }

    // Bifurcation Seal?
    if (target.kind === 'BIFURCATION_SEAL' && this.activeBifurcation && !this.activeBifurcation.resolved) {
      this.resolveBifurcationChoice(target.bifurcationSide || 'LEFT');
      return true;
    }

    // Co-op mutual vertical leash: P1 cannot dig downward 5+ rows below active partner
    if (this.coopPartner && this.coopPartner.state !== 'downed' && tr > pRow) {
      const p2Row = Math.max(0, Math.floor(this.coopPartner.py - 0.45));
      if (pRow - p2Row >= 5) {
        soundEngine.playThermalDud();
        if (this.frameCount % 25 === 0) {
          this.addFloatingText(this.px + 0.5, this.py - 1.2, 'ESPERA AL COMPAÑERO', `LÍMITE 5m (${this.coopPartner.label})`, '#FACC15');
        }
        return false;
      }
    }

    this.activityPulseFrames = 90;
    this.playerActionsInRun++;
    this.drillAt(tr, tc, true);
    if (tr === pRow + 1 && tc === pCol) {
      this.targetCol = pCol;
      this.gridCol = pCol;
    }
    if (this.tutorialStep > 0) this.tutorialDrills++;
    return true;
  }

  private drillAt(r: number, c: number, fromPlayer = false, allowPierce = true): void {
    const cell = this.getCell(r, c);
    if (cell.state === 'EMPTY' || cell.state === 'IGNITING') return;
    if (cell.kind === 'ELEVATOR_GATE') {
      this.tryInteractElevatorGate(r, c);
      return;
    }

    this.clearCoyoteCrushIfAt(r, c);
    const upg = this.getRigUpgrades();
    const isOverdrive = this.overdriveTimer > 0;
    const [pDr, pDc] = this.getAimOffset();

    if (fromPlayer) {
      this.activityPulseFrames = 90;
      this.setActionPose('DRILL_STRIKE', 10);
      this.camKickX = pDc * 1.6;
      this.camKickY = pDr * 1.6;
    }

    // Lyra · Cadencia subtle rhythm bonus (strictly rate-limited +0.35% O2 / 28 frames)
    if (fromPlayer && this.config.chassis === 'MKIV_METRONOMO') {
      if (soundEngine.isOnBeat()) {
        this.metronomeOnBeatFlash = 14;
        this.lastActionOnBeat = true;
        if (this.frameCount - this.lyraLastBeatHealFrame >= 28) {
          this.lyraLastBeatHealFrame = this.frameCount;
          this.oxygen = Math.min(this.maxOxygen, this.oxygen + 0.35);
        }
        this.addStyle('BEAT', 18);
      } else {
        this.lastActionOnBeat = false;
      }
    }

    const tryOverdrivePierce = () => {
      if (!isOverdrive || !allowPierce || !fromPlayer) return;
      const pr = r + pDr;
      const pc = c + pDc;
      if (pc >= 0 && pc < GRID_COLS && pr >= 0) {
        const next = this.getCell(pr, pc);
        if (
          next.state !== 'EMPTY' &&
          next.state !== 'IGNITING' &&
          next.kind !== 'RIVET' &&
          next.kind !== 'MONOLITH' &&
          next.kind !== 'BEDROCK' &&
          next.kind !== 'BREACH_SEAL' &&
          next.kind !== 'BIFURCATION_SEAL' &&
          next.kind !== 'ELEVATOR_GATE'
        ) {
          this.drillAt(pr, pc, true, false);
        }
      }
      // PYRO_OVERHEAT extra cross spark during Overdrive!
      if (this.hasModule('PYRO_OVERHEAT')) {
        const offsets = this.hasModuleMk2('PYRO_OVERHEAT')
          ? [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ]
          : [[pDr * 2, pDc * 2]];
        for (const [odr, odc] of offsets) {
          const xr = r + odr;
          const xc = c + odc;
          if (xc >= 0 && xc < GRID_COLS && xr >= 0) {
            const xCell = this.getCell(xr, xc);
            if (xCell.state !== 'EMPTY' && xCell.kind !== 'RIVET' && xCell.kind !== 'MONOLITH' && xCell.kind !== 'BEDROCK' && xCell.kind !== 'ELEVATOR_GATE') {
              this.drillAt(xr, xc, false, false);
              this.fx.spawnShockArc(c + 0.5, r + 0.5, xc + 0.5, xr + 0.5, '#FACC15');
            }
          }
        }
      }
    };

    // OC_TESLA_COIL lightning arc on any player drill
    if (fromPlayer && this.hasOvercharge('OC_TESLA_COIL')) {
      for (let tr = Math.max(this.minPrunedRow, r - 2); tr <= r + 2; tr++) {
        for (let tc = Math.max(0, c - 2); tc <= Math.min(GRID_COLS - 1, c + 2); tc++) {
          if (tr === r && tc === c) continue;
          const nb = this.getCell(tr, tc);
          if (nb.kind === 'CONDUCTOR' || nb.kind === 'SHOCK_MINE') {
            this.fx.spawnShockArc(c + 0.5, r + 0.5, tc + 0.5, tr + 0.5, '#FDE047');
            if (nb.kind === 'SHOCK_MINE') {
              this.disarmShockMine(tr, tc);
            } else {
              nb.hp -= 1;
              nb.hitFlash = 4;
              if (nb.hp <= 0) {
                this.setCell(tr, tc, makeEmptyCell());
                this.emitDestruction(tr, tc, '#FACC15', 45, 'CONDUCTOR');
              }
            }
          }
        }
      }
    }

    // Volatile Slag (Alquimia de Basalto)
    if (cell.kind === 'SLAG' && cell.isVolatileSlag) {
      this.setCell(r, c, makeEmptyCell());
      this.triggerBlastArea(r, c, 2, true); // 5x5 blast!
      if (this.hasModuleMk2('PAR_ALCHEMY')) {
        this.oxygen = Math.min(this.maxOxygen, this.oxygen + 10);
      }
      this.slagDestroyed++;
      this.fx.spawnDrillFlash(r, c, this.aimDir, '#A3E635', true);
      this.addFloatingText(c + 0.5, r, 'ESCORIA VOLÁTIL 5×5!', undefined, '#A3E635');
      soundEngine.playDetonate(3);
      this.recomputeClustersAndSupport();
      return;
    }

    if (cell.kind === 'BEDROCK') {
      if (!cell.maxHp) cell.maxHp = 14;
      const dmg = isOverdrive ? 4 : upg.drillTier >= 4 ? 2 : 1;
      cell.hp -= dmg;
      cell.hitFlash = 5;
      soundEngine.playDrill(true, upg.drillTier, c, 'SLAG');
      soundEngine.pulseActivity(0.18);
      this.spawnParticles(c + 0.5, r + 0.5, isOverdrive ? '#FACC15' : '#94A3B8', 7);
      this.fx.spawnDrillFlash(r, c, this.aimDir, isOverdrive ? '#FACC15' : '#CBD5E1', true);
      this.fx.spawnDrillJet(c + 0.5, r + 0.5, this.aimDir, '#94A3B8', true);
      this.triggerShake(3.6, 5);
      this.lastDrillEvent = { id: ++this.drillEventSeq, r, c, color: '#94A3B8', isSlag: true };
      if (cell.hp <= 0) {
        this.setCell(r, c, makeEmptyCell());
        this.addMaterial('titanio', 2);
        this.addMaterial('ferrita', 1);
        this.addIsotopes(25);
        this.emitDestruction(r, c, '#CBD5E1', 120, 'BEDROCK');
        this.addFloatingText(c + 0.5, r - 0.1, 'ROCA MADRE FRACTURADA', '+2 TITANIO · +25 ISO', '#FACC15');
        this.recomputeClustersAndSupport();
      }
      return;
    }

    if (cell.kind === 'SLAG') {
      const tungsten = this.hasModule('PAR_TUNGSTEN');
      const rigSlagBonus = upg.drillTier >= 5 ? 2 : upg.drillTier >= 2 ? 1 : 0;
      const dmg = isOverdrive || this.hasModuleMk2('PAR_TUNGSTEN') ? 99 : (tungsten ? 3 : 1) + rigSlagBonus;
      cell.hp -= dmg;
      cell.hitFlash = 4;
      soundEngine.playDrill(true, upg.drillTier);
      soundEngine.pulseActivity(0.16);
      this.spawnParticles(c + 0.5, r + 0.5, isOverdrive ? '#FACC15' : upg.drillTier >= 1 ? '#38BDF8' : '#6B7280', 8 + upg.drillTier * 2);
      this.fx.spawnDrillFlash(r, c, this.aimDir, isOverdrive ? '#FACC15' : '#F97316', true);
      this.fx.spawnDrillJet(c + 0.5, r + 0.5, this.aimDir, isOverdrive ? '#FACC15' : '#F97316', true);
      this.triggerShake(3.2, 5);
      this.lastDrillEvent = {
        id: ++this.drillEventSeq,
        r,
        c,
        color: '#F97316',
        isSlag: true,
      };

      if (!this.hasModule('PAR_LUNG') && !isOverdrive) {
        this.oxygen = Math.max(0, this.oxygen - 4); // 4% O2 cost per manual hit
      }

      if (tungsten) {
        this.forceWobbleColumn(c - 1, r);
        this.forceWobbleColumn(c + 1, r);
      }

      if (cell.hp <= 0) {
        this.breakSlag(r, c);
        if (upg.drillTier >= 3) {
          for (const sc of [c - 1, c + 1]) {
            if (sc >= 0 && sc < GRID_COLS) {
              const adj = this.getCell(r, sc);
              if (adj.kind === 'SLAG' && adj.state !== 'EMPTY') {
                adj.hp -= 1;
                adj.hitFlash = 4;
                this.spawnParticles(sc + 0.5, r + 0.5, '#FACC15', 5);
                if (adj.hp <= 0) this.breakSlag(r, sc);
              }
            }
          }
        }
        tryOverdrivePierce();
        this.recomputeClustersAndSupport();
      }
      return;
    }

    if (cell.kind === 'CONDUCTOR') {
      cell.hp -= isOverdrive ? 99 : 1;
      cell.hitFlash = 4;
      soundEngine.playDrill(true, upg.drillTier);
      this.spawnParticles(c + 0.5, r + 0.5, '#F97316', 7);
      this.fx.spawnDrillFlash(r, c, this.aimDir, '#FACC15', false);
      this.triggerShake(2.4, 4);
      this.lastDrillEvent = {
        id: ++this.drillEventSeq,
        r,
        c,
        color: '#FACC15',
        isSlag: false,
      };
      if (cell.hp <= 0) {
        this.setCell(r, c, makeEmptyCell());
        this.emitDestruction(r, c, '#FACC15', 45, 'CONDUCTOR');
        tryOverdrivePierce();
        this.recomputeClustersAndSupport();
      }
      return;
    }

    if (cell.kind === 'GEODE') {
      this.breakGeode(r, c);
      this.fx.spawnDrillFlash(r, c, this.aimDir, '#FACC15', false);
      this.lastDrillEvent = { id: ++this.drillEventSeq, r, c, color: '#FACC15', isSlag: false };
      tryOverdrivePierce();
      this.recomputeClustersAndSupport();
      return;
    }

    if (cell.kind === 'CRYO_VENT') {
      this.breakCryoVent(r, c);
      this.fx.spawnDrillFlash(r, c, this.aimDir, '#67E8F9', false);
      this.lastDrillEvent = { id: ++this.drillEventSeq, r, c, color: '#67E8F9', isSlag: false };
      tryOverdrivePierce();
      this.recomputeClustersAndSupport();
      return;
    }

    if (cell.kind === 'MAGMA_NODE') {
      this.triggerMagmaNode(r, c);
      this.lastDrillEvent = { id: ++this.drillEventSeq, r, c, color: '#FB7185', isSlag: true };
      this.recomputeClustersAndSupport();
      return;
    }

    if (cell.kind === 'GAS_POCKET') {
      this.triggerGasPocket(r, c);
      this.fx.spawnDrillFlash(r, c, this.aimDir, '#A3E635', true);
      this.lastDrillEvent = { id: ++this.drillEventSeq, r, c, color: '#A3E635', isSlag: true };
      this.recomputeClustersAndSupport();
      return;
    }

    if (cell.kind === 'ACID_VAT') {
      this.triggerAcidMelt(r, c);
      this.fx.spawnDrillFlash(r, c, this.aimDir, '#4ADE80', false);
      this.lastDrillEvent = { id: ++this.drillEventSeq, r, c, color: '#4ADE80', isSlag: false };
      this.recomputeClustersAndSupport();
      return;
    }

    if (cell.kind === 'GRAV_WELL') {
      this.breakGravWell(r, c);
      this.fx.spawnDrillFlash(r, c, this.aimDir, '#C084FC', false);
      this.lastDrillEvent = { id: ++this.drillEventSeq, r, c, color: '#C084FC', isSlag: false };
      tryOverdrivePierce();
      this.recomputeClustersAndSupport();
      return;
    }

    if (cell.kind === 'SHOCK_MINE') {
      this.disarmShockMine(r, c);
      this.fx.spawnDrillFlash(r, c, this.aimDir, '#FACC15', false);
      this.lastDrillEvent = { id: ++this.drillEventSeq, r, c, color: '#FACC15', isSlag: false };
      tryOverdrivePierce();
      this.recomputeClustersAndSupport();
      return;
    }

    if (cell.kind === 'TREASURE_CACHE') {
      this.openTreasureCache(r, c);
      this.fx.spawnDrillFlash(r, c, this.aimDir, '#FACC15', false);
      this.lastDrillEvent = { id: ++this.drillEventSeq, r, c, color: '#FACC15', isSlag: false };
      tryOverdrivePierce();
      this.recomputeClustersAndSupport();
      return;
    }

    if (cell.kind === 'ARTIFACT_POD') {
      this.collectArtifactPod(r, c);
      this.fx.spawnDrillFlash(r, c, this.aimDir, '#FACC15', false);
      this.lastDrillEvent = { id: ++this.drillEventSeq, r, c, color: '#FACC15', isSlag: false };
      tryOverdrivePierce();
      this.recomputeClustersAndSupport();
      return;
    }

    if (cell.kind === 'BOUNCE_PAD') {
      this.setCell(r, c, makeEmptyCell());
      this.oxygen = Math.min(this.maxOxygen, this.oxygen + 4);
      soundEngine.playDrill(false, upg.drillTier);
      soundEngine.playSteamHiss(c);
      this.fx.spawnCellularBurst(c + 0.5, r + 0.5, 'STEAM', '#BAE6FD', 10, 0.12);
      this.emitDestruction(r, c, '#38BDF8', 35, 'BOUNCE_PAD');
      this.addMaterial('cuarzo', 1);
      this.addFloatingText(c + 0.5, r - 0.1, 'VÁLVULA +4% O₂', undefined, '#38BDF8');
      tryOverdrivePierce();
      this.recomputeClustersAndSupport();
      return;
    }

    if (cell.kind === 'RESONANCE_VEIN') {
      this.triggerResonanceVein(r, c);
      tryOverdrivePierce();
      this.recomputeClustersAndSupport();
      return;
    }

    if (cell.kind === 'SUPPORT_BEAM') {
      this.breakSupportBeam(r, c);
      tryOverdrivePierce();
      return;
    }

    if (cell.kind === 'PRISM_CORE') {
      this.setCell(r, c, makeEmptyCell());
      this.addOverdrive(15);
      this.addResonance(20);
      this.addIsotopes(15);
      this.addMaterial(r >= 1000 ? 'ignita' : 'cuarzo', 1);
      this.emitDestruction(r, c, '#F472B6', 90, 'PRISM_CORE');
      this.fx.spawnCellularBurst(c + 0.5, r + 0.5, 'SPARK', '#F472B6', 14, 0.14);
      soundEngine.playGeodeBreak();
      this.addFloatingText(c + 0.5, r - 0.1, 'PRISMA +15 ISO', '+OVR · +RESONANCIA', '#F472B6');
      tryOverdrivePierce();
      this.recomputeClustersAndSupport();
      return;
    }

    if (cell.kind === 'PYRITE_CHARGE') {
      this.triggerPyriteCharge(r, c);
      this.fx.spawnDrillFlash(r, c, this.aimDir, '#F97316', true);
      this.lastDrillEvent = { id: ++this.drillEventSeq, r, c, color: '#F97316', isSlag: false };
      tryOverdrivePierce();
      this.recomputeClustersAndSupport();
      return;
    }

    if (cell.kind === 'MAGNET_COIL') {
      cell.hp -= isOverdrive ? 99 : 1;
      cell.hitFlash = 5;
      soundEngine.playDrill(true, upg.drillTier);
      this.fx.spawnDrillFlash(r, c, this.aimDir, '#38BDF8', false);
      this.lastDrillEvent = { id: ++this.drillEventSeq, r, c, color: '#38BDF8', isSlag: true };
      if (cell.hp <= 0) {
        this.setCell(r, c, makeEmptyCell());
        this.addMaterial('titanio', 1);
        this.addOverdrive(18);
        this.tacticalCooldown = Math.max(0, this.tacticalCooldown - Math.round(this.tacticalMaxCooldown * 0.22));
        this.addIsotopes(8);
        this.emitDestruction(r, c, '#38BDF8', 75, 'MAGNET_COIL');
        this.fx.spawnCellularBurst(c + 0.5, r + 0.5, 'SPARK', '#38BDF8', 14, 0.14);
        this.addFloatingText(c + 0.5, r - 0.1, 'BOBINA +1 TITANIO', '+CARGA TÁCTICA · +8 ISO', '#38BDF8');
        tryOverdrivePierce();
        this.recomputeClustersAndSupport();
      }
      return;
    }

    if (cell.kind === 'CRYO_SLAG') {
      cell.hp -= isOverdrive ? 99 : 1;
      cell.hitFlash = 5;
      soundEngine.playDrill(true, upg.drillTier);
      this.fx.spawnDrillFlash(r, c, this.aimDir, '#67E8F9', false);
      this.lastDrillEvent = { id: ++this.drillEventSeq, r, c, color: '#67E8F9', isSlag: true };
      if (cell.hp <= 0) {
        this.breakCryoSlag(r, c);
        tryOverdrivePierce();
        this.recomputeClustersAndSupport();
      }
      return;
    }

    if (cell.kind === 'SEISMIC_BELL') {
      cell.hp -= isOverdrive ? 99 : 1;
      cell.hitFlash = 6;
      const destroyed = cell.hp <= 0;
      this.ringSeismicBell(r, c, destroyed);
      this.fx.spawnDrillFlash(r, c, this.aimDir, '#FBBF24', false);
      this.lastDrillEvent = { id: ++this.drillEventSeq, r, c, color: '#FBBF24', isSlag: !destroyed };
      if (destroyed) tryOverdrivePierce();
      this.recomputeClustersAndSupport();
      return;
    }

    if (cell.kind === 'BIO_SPORE') {
      this.harvestBioSpore(r, c);
      this.fx.spawnDrillFlash(r, c, this.aimDir, '#4ADE80', false);
      this.lastDrillEvent = { id: ++this.drillEventSeq, r, c, color: '#4ADE80', isSlag: false };
      tryOverdrivePierce();
      this.recomputeClustersAndSupport();
      return;
    }

    if (cell.kind === 'HEAVY_ORE') {
      const heavyDmg = isOverdrive ? 99 : upg.drillTier >= 2 ? 2 : 1;
      cell.hp -= heavyDmg;
      cell.hitFlash = 5;
      const stratum = this.getStratumForRow(r);
      const colHex = cell.color >= 0 ? stratum.blockColors[cell.color] : '#94A3B8';
      soundEngine.playDrill(cell.hp > 0, upg.drillTier, c, 'HEAVY_ORE');
      this.fx.spawnDrillFlash(r, c, this.aimDir, isOverdrive ? '#FACC15' : colHex, cell.hp > 0);
      this.lastDrillEvent = { id: ++this.drillEventSeq, r, c, color: colHex, isSlag: cell.hp > 0 };
      if (cell.hp <= 0) {
        this.setCell(r, c, makeEmptyCell());
        this.addMaterial('ferrita', 1);
        this.addMaterial('cuarzo', 1);
        this.addOverdrive(10);
        this.addResonance(14);
        this.spawnParticles(c + 0.5, r + 0.5, colHex, 14);
        this.emitDestruction(r, c, colHex, 60, 'HEAVY_ORE');
        this.addFloatingText(c + 0.5, r - 0.1, 'MENA ×2!', '+FERRITA · +CUARZO', colHex);
        tryOverdrivePierce();
        this.recomputeClustersAndSupport();
      } else {
        this.spawnParticles(c + 0.5, r + 0.5, '#CBD5E1', 5);
        this.triggerShake(2.6, 4);
      }
      return;
    }

    if (cell.kind === 'POROUS_SPONGE') {
      const stratum = this.getStratumForRow(r);
      const colHex = cell.color >= 0 ? stratum.blockColors[cell.color] : '#FDBA74';
      this.setCell(r, c, makeEmptyCell());
      this.oxygen = Math.min(this.maxOxygen, this.oxygen + 5);
      this.addMaterial('cuarzo', 1);
      soundEngine.playDrill(false, upg.drillTier, c, 'POROUS_SPONGE');
      this.fx.spawnCellularBurst(c + 0.5, r + 0.5, 'CRYO', '#BAE6FD', 10, 0.11);
      this.fx.spawnDrillFlash(r, c, this.aimDir, colHex, false);
      this.lastDrillEvent = { id: ++this.drillEventSeq, r, c, color: colHex, isSlag: false };
      this.emitDestruction(r, c, colHex, 30, 'POROUS_SPONGE');
      this.addFloatingText(c + 0.5, r - 0.1, 'PÓMEZ +5% O₂', undefined, '#67E8F9');
      tryOverdrivePierce();
      this.recomputeClustersAndSupport();
      return;
    }

    if (cell.kind === 'OXYGEN') {
      this.collectOxygenCapsule(r, c);
      return;
    }

    if (cell.kind === 'CRYSTAL') {
      this.breakCrystal(r, c);
      this.fx.spawnDrillFlash(r, c, this.aimDir, '#4AC6E8', false);
      this.lastDrillEvent = {
        id: ++this.drillEventSeq,
        r,
        c,
        color: '#4AC6E8',
        isSlag: false,
      };
      this.triggerShake(2.4, 4);
      tryOverdrivePierce();
      this.recomputeClustersAndSupport();
      return;
    }

    // Normal block destruction (0 hitstop!)
    const stratum = this.getStratumForRow(r);
    const colHex = cell.color >= 0 ? stratum.blockColors[cell.color] : '#9CA3AF';
    const cellKind = cell.kind || 'SOLID';
    this.setCell(r, c, makeEmptyCell());
    soundEngine.playDrill(false, upg.drillTier, c, cellKind);
    soundEngine.pulseActivity(0.2);
    this.addStyle('DRILL', 12);
    this.spawnParticles(c + 0.5, r + 0.5, colHex, 8 + upg.drillTier * 2);
    if (upg.drillTier >= 1 || isOverdrive) {
      this.fx.spawnCellularBurst(c + 0.5, r + 0.5, 'SPARK', isOverdrive || upg.drillTier >= 3 ? '#FACC15' : '#38BDF8', 5, 0.11);
    }
    this.fx.spawnDrillFlash(r, c, this.aimDir, isOverdrive ? '#FACC15' : colHex, false);
    this.fx.spawnDrillJet(c + 0.5, r + 0.5, this.aimDir, isOverdrive ? '#FACC15' : colHex, false);
    this.triggerShake(2.2, 4);
    this.lastDrillEvent = {
      id: ++this.drillEventSeq,
      r,
      c,
      color: colHex,
      isSlag: false,
    };
    this.emitDestruction(r, c, colHex, 25, cellKind);
    this.squashX = 1.15;
    this.squashY = 0.85;
    tryOverdrivePierce();
    this.recomputeClustersAndSupport();
  }

  private forceWobbleColumn(c: number, centerR: number): void {
    if (c < 0 || c >= GRID_COLS) return;
    for (let r = centerR - 2; r <= centerR + 2; r++) {
      const cell = this.getCell(r, c);
      if (cell.state === 'SOLID' && cell.kind !== 'RIVET' && cell.kind !== 'MONOLITH' && cell.kind !== 'BEDROCK') {
        cell.state = 'WOBBLE';
        cell.wobbleMax = this.getCurrentWobbleFrames(r);
        cell.wobbleTimer = Math.floor(cell.wobbleMax * 0.5);
      }
    }
  }

  private breakSlag(r: number, c: number): void {
    this.setCell(r, c, makeEmptyCell());
    this.slagDestroyed++;
    const isoBonus = this.hasModuleMk2('PAR_LEECH') ? 6 : this.hasModule('PAR_LEECH') ? 4 : 2;
    this.addIsotopes(isoBonus);
    if (this.rng.next() < 0.35) this.addMaterial('ferrita', 1);
    if (this.hasModule('PAR_LUNG')) {
      const heal = this.hasModuleMk2('PAR_LUNG') ? 7 : 4;
      this.oxygen = Math.min(this.maxOxygen, this.oxygen + heal);
      this.addFloatingText(c + 0.5, r, `+${heal}% O₂`, undefined, '#A3E635');
    }
    this.emitDestruction(r, c, '#F97316', 75, 'SLAG');
    this.spawnParticles(c + 0.5, r + 0.5, '#9CA3AF', 10);
  }

  private breakCrystal(r: number, c: number, playerCaused = true): void {
    this.setCell(r, c, makeEmptyCell());
    this.spawnParticles(c + 0.5, r + 0.5, '#4AC6E8', 12);
    soundEngine.playDrill(false);
    this.emitDestruction(r, c, '#4AC6E8', 45, 'CRYSTAL', playerCaused);
    if (this.hasModule('QUA_PRISM')) {
      const heal = this.hasModuleMk2('QUA_PRISM') ? 8 : 4;
      this.oxygen = Math.min(this.maxOxygen, this.oxygen + heal);
      this.addFloatingText(c + 0.5, r, `+${heal}% O₂`, undefined, '#4AC6E8');
    }
  }

  private breakGeode(r: number, c: number): void {
    this.setCell(r, c, makeEmptyCell());
    this.geodesBroken++;
    let mult = this.activeMutators.includes('CRYSTAL_FAULT') ? 2 : 1;
    if (this.overdriveTimer > 0) mult *= 1.5;
    if (this.hasModule('PAR_SCAVENGER')) mult *= 1.75;
    const totalIso = Math.round((12 + (this.hasRelic('REL_GEODE_COMPASS') ? 10 : 0)) * mult);
    this.fx.spawnIsotopeOrbs(c + 0.5, r + 0.5, totalIso, 5, '#FACC15');
    this.addMaterial('cuarzo', 1);
    if (this.rng.next() < 0.65) this.addMaterial('ferrita', 1);
    if (r >= 1500 && this.rng.next() < 0.4) this.addMaterial('eter', 1);
    if (r >= 2500) this.addMaterial('alabastro', 1);
    this.addOverdrive(8);
    this.spawnParticles(c + 0.5, r + 0.5, '#FACC15', 14);
    this.fx.spawnCellularBurst(c + 0.5, r + 0.5, 'SPARK', '#F472B6', 10, 0.13);
    this.fx.spawnLight(c + 0.5, r + 0.5, 2.8, '#FACC15', 16, 0.44);
    soundEngine.playGeodeBreak();
    soundEngine.pulseActivity(0.24);
    this.emitDestruction(r, c, '#FACC15', 80, 'GEODE');
    this.addFloatingText(c + 0.5, r - 0.1, `GEODA +${totalIso} ISO`, '+CUARZO · +15% OVR', '#FACC15');
  }

  private triggerResonanceVein(r: number, c: number): void {
    const cell = this.getCell(r, c);
    if (cell.state === 'EMPTY') return;
    this.setCell(r, c, makeEmptyCell());
    this.recordMineralStats('RESONANCE_VEIN', r);
    this.addOverdrive(26);
    this.addResonance(28);
    this.addMaterial('cuarzo', 1);
    this.addIsotopes(6);
    this.addStyle('RESONANCE_VEIN', 50);

    for (let sc = Math.max(0, c - 3); sc <= Math.min(GRID_COLS - 1, c + 3); sc++) {
      if (sc === c) continue;
      const side = this.getCell(r, sc);
      if (side.state === 'EMPTY') continue;
      if (side.kind === 'SLAG') {
        side.hp -= 2;
        side.hitFlash = 6;
        if (side.hp <= 0) this.breakSlag(r, sc);
      } else if (side.kind === 'CRYSTAL') {
        this.breakCrystal(r, sc);
      }
    }

    this.fx.spawnBlastWave({
      x: c + 0.5,
      y: r + 0.5,
      radius: 0.4,
      maxRadius: 3.4,
      life: 14,
      maxLife: 14,
      color: '#FDE047',
      isHorizontalWave: true,
    });
    this.fx.spawnLight(c + 0.5, r + 0.5, 3.0, '#FDE047', 16, 0.46);
    this.fx.spawnCellularBurst(c + 0.5, r + 0.5, 'SPARK', '#FEF08A', 16, 0.14);
    soundEngine.playDetonate(2, c);
    this.emitDestruction(r, c, '#FDE047', 85, 'RESONANCE_VEIN');
    this.addFloatingText(c + 0.5, r - 0.1, 'VETA PIEZOELÉCTRICA!', 'ONDA -2 HP · +CARGA', '#FDE047');
  }

  private breakSupportBeam(r: number, c: number): void {
    const cell = this.getCell(r, c);
    if (cell.state === 'EMPTY') return;
    this.setCell(r, c, makeEmptyCell());
    this.recordMineralStats('SUPPORT_BEAM', r);
    const iso = this.addIsotopes(5);
    this.addMaterial('ferrita', 1);
    this.addStyle('BEAM_CUT', 35);
    this.fx.spawnCellularBurst(c + 0.5, r + 0.5, 'SPARK', '#FB923C', 14, 0.13);
    soundEngine.playDrill(true, 1);
    this.triggerShake(3.2, 6);
    this.emitDestruction(r, c, '#FB923C', 65, 'SUPPORT_BEAM');
    this.addFloatingText(c + 0.5, r - 0.1, `PUNTAL +${iso} ISO`, '+FERRITA · SOPORTE LIBERADO', '#FB923C');
    this.recomputeClustersAndSupport();
  }

  private shatterOverheadBlock(r: number, c: number, isPerfect: boolean): void {
    const cell = this.getCell(r, c);
    if (cell.state === 'EMPTY') return;
    const bKind = cell.kind || 'SOLID';
    this.setCell(r, c, makeEmptyCell());

    this.invulnTimer = Math.max(this.invulnTimer, 4);
    this.triggerShake(isPerfect ? 4.8 : 3.2, 7);
    this.addCamTrauma(isPerfect ? 0.35 : 0.22);
    this.hitstopFrames = Math.max(this.hitstopFrames, isPerfect ? 3 : 2);
    soundEngine.playParry();
    this.fx.spawnParrySlash(this.px + 0.5, this.py - 0.75, this.facing || 1);
    this.fx.spawnLight(c + 0.5, Math.max(0, this.py - 0.8), 2.8, isPerfect ? '#FACC15' : '#38BDF8', 16, 0.48);
    this.fx.spawnCellularBurst(c + 0.5, Math.max(0, this.py - 0.8), 'SPARK', isPerfect ? '#FACC15' : '#38BDF8', 18, 0.16);
    this.emitDestruction(r, c, isPerfect ? '#FACC15' : '#38BDF8', isPerfect ? 90 : 45, bKind);
    this.addStyle(isPerfect ? 'PERFECT_COUNTER' : 'GUARD_COUNTER', isPerfect ? 65 : 30);
    if (isPerfect) {
      this.addOverdrive(14);
      this.addResonance(16);
      const mk2O2 = this.hasModuleMk2('BAL_OVERHEAD_BREAKER') ? 6 : 0;
      if (mk2O2 > 0) this.oxygen = Math.min(this.maxOxygen, this.oxygen + mk2O2);
      this.addFloatingText(
        this.px + 0.5,
        this.py - 1.35,
        'CONTRAATAQUE PERFECTO!',
        mk2O2 > 0 ? `+6% O₂ · +CARGA` : '0% O₂ · +CARGA',
        '#FACC15',
        1.15
      );
    } else {
      this.addFloatingText(this.px + 0.5, this.py - 1.35, 'BLOQUEO AÉREO!', '-6% O₂', '#38BDF8');
    }
    this.recomputeClustersAndSupport();
  }

  public triggerOverheadCounter(): 'PERFECT' | 'GUARD' | 'DODGE' | 'WHIFF' | 'COOLDOWN' {
    if (this.finished || this.pendingStory) return 'COOLDOWN';
    if (this.overheadCounterCooldown > 0) {
      soundEngine.playThermalDud();
      this.addFloatingText(this.px + 0.5, this.py - 1.2, 'ENFRIANDO...', undefined, '#94A3B8');
      return 'COOLDOWN';
    }

    const pRow = Math.max(0, Math.floor(this.py - 0.45));
    const pCol = Math.max(0, Math.min(GRID_COLS - 1, this.gridCol));
    const isBreaker = this.hasModule('BAL_OVERHEAD_BREAKER');

    // Parry incoming enemy projectiles or close predators first if in range!
    const parriedHostiles = this.enemies.tryParryAroundPlayer(this.px, this.py, 2.2, this.facing, {
      onEnemyKilled: (kEnt) => {
        const spec = ENEMY_SPECS[kEnt.species];
        this.addIsotopes(spec.isoReward);
        this.addMaterial(spec.matDrop, 1);
      },
      onText: (x, y, t, s, col) => this.addFloatingText(x, y, t, s, col || '#FACC15'),
    });
    if (parriedHostiles > 0) {
      this.parries += parriedHostiles;
      this.playerActionsInRun++;
      this.setActionPose('PARRY_SLASH', 14);
      this.triggerCinematicMoment('DESVÍO CINÉTICO', 'IMPACTO REVERTIDO', '#FACC15', 0.45, 0.06, 3, 0);
      soundEngine.playParry();
      this.addOverdrive(20);
      return 'PERFECT';
    }

    let targetR = -1;
    let targetCell: Cell | null = null;
    let distRows = 99;

    if (this.coyoteCrushTimer > 0 && this.coyoteCrushCellPos) {
      targetR = this.coyoteCrushCellPos.r;
      targetCell = this.getCell(this.coyoteCrushCellPos.r, this.coyoteCrushCellPos.c);
      distRows = 0;
    } else {
      for (let rr = pRow - 1; rr >= Math.max(this.minPrunedRow, pRow - 5); rr--) {
        const cell = this.getCell(rr, pCol);
        if (cell.state === 'FALLING') {
          targetR = rr;
          targetCell = cell;
          distRows = Math.max(0, pRow - (rr + cell.fallOffset));
          break;
        }
      }
    }

    if (targetCell && targetR >= 0) {
      const hitC = this.coyoteCrushCellPos ? this.coyoteCrushCellPos.c : pCol;
      const stackedMass = this.countStackedFallingMassAbove(targetR, hitC);
      if (stackedMass >= 2) {
        this.overheadCounterCooldown = 28;
        this.aimDir = 'UP';
        soundEngine.playThermalDud();
        this.addFloatingText(this.px + 0.5, this.py - 1.25, '¡DERRUMBE IMPARABLE!', `×${stackedMass} BLOQUES`, '#F43F5E');
        if (this.coyoteCrushTimer > 0 || distRows <= 0.65) {
          this.coyoteCrushTimer = 0;
          this.coyoteCrushCellPos = null;
          this.lastCrushInfo = `Derrumbe múltiple (×${stackedMass})`;
          this.triggerDeath('APLASTAMIENTO');
        }
        return 'WHIFF';
      }

      if (targetCell.kind === 'MONOLITH' || targetCell.kind === 'RIVET' || targetCell.kind === 'BREACH_SEAL') {
        if (this.coyoteCrushTimer > 0 || distRows <= 0.65) {
          const firstDir: -1 | 1 = this.facing < 0 ? -1 : 1;
          const secondDir: -1 | 1 = firstDir === 1 ? -1 : 1;
          for (const d of [firstDir, secondDir] as const) {
            const nc = pCol + d;
            if (nc >= 0 && nc < GRID_COLS && this.getCell(pRow, nc).state === 'EMPTY') {
              this.targetCol = nc;
              this.gridCol = nc;
              this.px = nc;
              this.facing = d;
              this.coyoteCrushTimer = 0;
              this.coyoteCrushCellPos = null;
              this.invulnTimer = Math.max(this.invulnTimer, 6);
              this.addStyle('DODGE_PARRY', 55);
              soundEngine.playDash();
              this.addFloatingText(nc + 0.5, this.py - 1.2, 'ESQUIVA LATERAL!', 'ROCA INDESTRUCTIBLE', '#38BDF8');
              return 'DODGE';
            }
          }
        }
      }

      if (this.coyoteCrushTimer > 0 || distRows <= 0.65) {
        const isPerfect = this.coyoteCrushTimer > 0 || distRows <= 0.45;
        const o2Cost = isPerfect ? 0 : isBreaker ? 2 : 4;
        if (o2Cost > 0 && this.overdriveTimer <= 0) {
          this.oxygen = Math.max(0, this.oxygen - o2Cost);
        }
        this.coyoteCrushTimer = 0;
        this.coyoteCrushCellPos = null;
        this.overheadGuardTimer = 0;
        this.parries++;
        this.playerActionsInRun++;
        this.shatterOverheadBlock(targetR, hitC, isPerfect);
        this.overheadCounterHeat = 0;
        this.overheadHeatDecayTimer = 0;
        this.overheadCounterCooldown = 8;
        return isPerfect ? 'PERFECT' : 'GUARD';
      }

      // Swiped too early before contact: whiff & punish mistiming
      if (this.overdriveTimer <= 0) {
        this.oxygen = Math.max(0, this.oxygen - 3);
      }
      this.overheadCounterCooldown = 28;
      this.aimDir = 'UP';
      soundEngine.playThermalDud();
      this.addFloatingText(this.px + 0.5, this.py - 1.2, 'MUY PRONTO -3% O₂', undefined, '#FACC15');
      return 'WHIFF';
    }

    // Blind whiff costs a bit of oxygen & locks counter briefly
    if (this.overdriveTimer <= 0) {
      this.oxygen = Math.max(0, this.oxygen - 3);
    }
    this.overheadCounterCooldown = 36;
    this.aimDir = 'UP';
    soundEngine.playThermalDud();
    this.addFloatingText(this.px + 0.5, this.py - 1.2, 'SIN IMPACTO -3% O₂', undefined, '#94A3B8');
    return 'WHIFF';
  }

  private breakCryoVent(r: number, c: number): void {
    this.setCell(r, c, makeEmptyCell());
    this.oxygenFreezeTimer = Math.max(this.oxygenFreezeTimer, 240);
    this.oxygen = Math.min(this.maxOxygen, this.oxygen + 6);
    this.addMaterial('cuarzo', 1);
    let thermalSteam = false;
    for (const [dr, dc] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nr = r + dr;
      const nc = c + dc;
      if (nc >= 0 && nc < GRID_COLS && nr >= 0) {
        const adj = this.getCell(nr, nc);
        if (adj.kind === 'SLAG' && adj.state !== 'EMPTY') {
          adj.hp = Math.min(1, adj.hp);
          adj.hitFlash = 6;
          thermalSteam = true;
        } else if (adj.kind === 'MAGMA_NODE' && adj.state !== 'EMPTY') {
          this.setCell(nr, nc, makeEmptyCell());
          this.addMaterial('ignita', 1);
          this.emitDestruction(nr, nc, '#67E8F9', 95, 'MAGMA_NODE');
          this.fx.spawnCellularBurst(nc + 0.5, nr + 0.5, 'STEAM', '#E0F2FE', 14, 0.12);
          thermalSteam = true;
        }
      }
    }
    this.fx.spawnBlastWave({
      x: c + 0.5,
      y: r + 0.5,
      radius: 0.3,
      maxRadius: 2.2,
      life: 14,
      maxLife: 14,
      color: '#67E8F9',
    });
    this.fx.spawnLight(c + 0.5, r + 0.5, 2.5, '#67E8F9', 14, 0.38);
    this.fx.spawnCellularBurst(c + 0.5, r + 0.5, 'CRYO', '#A5F3FC', 12, 0.12);
    this.fx.spawnCellularBurst(c + 0.5, r + 0.3, 'STEAM', '#F0F9FF', thermalSteam ? 14 : 7, 0.08);
    this.fluids.emitSplash(c + 0.5, r + 0.5, F_CRYO, 14);
    soundEngine.playCryoVent(c);
    if (thermalSteam) {
      soundEngine.playSteamHiss(c);
      this.addStyle('CRYO_REACT', 45);
      // Buoyant thermal steam updraft lifts player slightly if close
      if (Math.hypot(this.px - c, this.py - (r + 1)) <= 1.8) {
        this.vy = Math.min(this.vy, -8.5);
        this.playerState = 'falling';
        this.playerFallRows = 0;
      }
    }
    this.emitDestruction(r, c, '#67E8F9', 60, 'CRYO_VENT');
    this.addFloatingText(
      c + 0.5,
      r - 0.1,
      thermalSteam ? 'REACCIÓN CRIO-VAPOR!' : 'CRIO-PULSO +6% O₂',
      thermalSteam ? 'ESCORIA QUEBRADIZA · VAPOR' : 'DRENAJE PAUSADO 4s',
      '#67E8F9'
    );
  }

  private triggerMagmaNode(r: number, c: number): void {
    const cell = this.getCell(r, c);
    if (cell.state === 'EMPTY') return;
    this.setCell(r, c, makeEmptyCell());
    this.addOverdrive(this.hasModule('PYRO_GAS_SPARK') ? 10 : 5);
    this.addMaterial('ignita', 1);
    if (this.hasModuleMk2('PYRO_GAS_SPARK')) {
      this.oxygen = Math.min(this.maxOxygen, this.oxygen + 12);
    }
    this.emitDestruction(r, c, '#FB7185', 90, 'MAGMA_NODE');
    const radius = this.hasModule('PYRO_GAS_SPARK') ? 2 : 1;
    this.triggerBlastArea(r, c, radius, this.hasModuleMk2('PYRO_GAS_SPARK'), -1);
    this.fx.spawnBlastWave({
      x: c + 0.5,
      y: r + 0.5,
      radius: 0.4,
      maxRadius: 1.8 + radius * 1.1,
      life: 14,
      maxLife: 14,
      color: '#FB7185',
    });
    this.fx.spawnLight(c + 0.5, r + 0.5, 3.0, '#FB7185', 16, 0.45);
    this.fx.applyShockwaveToParticles(c + 0.5, r + 0.5, 3.8, 2.6);
    this.fx.spawnCellularBurst(c + 0.5, r + 0.5, 'EMBER', '#FB923C', 16, 0.14);
    this.fluids.emitSplash(c + 0.5, r + 0.5, F_LAVA, 16);
    soundEngine.playDetonate(3, c);
    soundEngine.pulseActivity(0.28);
    this.addStyle('MAGMA_BLAST', 40);
    this.triggerShake(5.5, 8);
    this.addCamTrauma(0.42);
    this.chromaFlashFrames = Math.max(this.chromaFlashFrames, 1);
    this.addFloatingText(c + 0.5, r - 0.1, 'NÓDULO MAGMÁTICO!', `+IGNITA · PULSO`, '#FB7185');
  }

  private triggerGasPocket(r: number, c: number): void {
    const cell = this.getCell(r, c);
    if (cell.state === 'EMPTY') return;
    this.setCell(r, c, makeEmptyCell());
    this.addMaterial('ignita', 1);
    this.addOverdrive(this.hasModule('PYRO_GAS_SPARK') ? 10 : 4);
    if (this.hasModuleMk2('PYRO_GAS_SPARK')) {
      this.oxygen = Math.min(this.maxOxygen, this.oxygen + 12);
    }
    this.emitDestruction(r, c, '#84CC16', 75, 'GAS_POCKET');
    const radius = this.hasModule('PYRO_GAS_SPARK') ? 2 : 1;
    this.triggerBlastArea(r, c, radius, this.hasModuleMk2('PYRO_GAS_SPARK'), -1);
    this.fx.spawnBlastWave({
      x: c + 0.5,
      y: r + 0.5,
      radius: 0.4,
      maxRadius: 2.0 + radius,
      life: 15,
      maxLife: 15,
      color: '#84CC16',
    });
    this.fx.spawnLight(c + 0.5, r + 0.5, 3.2, '#A3E635', 16, 0.48);
    this.fx.applyShockwaveToParticles(c + 0.5, r + 0.5, 4.0, 2.8);
    this.fx.spawnCellularBurst(c + 0.5, r + 0.5, 'TOXIC', '#BEF264', 18, 0.14);
    this.fluids.emitSplash(c + 0.5, r + 0.5, F_MIASMA, 18);
    soundEngine.playGasExplode(c);
    soundEngine.pulseActivity(0.28);
    this.addStyle('GAS_CHAIN', 45);
    this.triggerShake(5.2, 8);
    this.addCamTrauma(0.45);
    this.addFloatingText(c + 0.5, r - 0.1, 'BOLSA DE GAS!', 'DETONACIÓN QUÍMICA', '#A3E635');
  }

  private triggerAcidMelt(r: number, c: number): void {
    const cell = this.getCell(r, c);
    if (cell.state === 'EMPTY') return;
    this.setCell(r, c, makeEmptyCell());
    this.addMaterial('ignita', 1);
    this.emitDestruction(r, c, '#4ADE80', 65, 'ACID_VAT');
    soundEngine.playAcidMelt(c);
    this.fx.spawnLight(c + 0.5, r + 0.5, 2.4, '#4ADE80', 16, 0.4);
    this.fx.spawnCellularBurst(c + 0.5, r + 0.5, 'ACID', '#4ADE80', 18, 0.12);
    this.fluids.emitSplash(c + 0.5, r + 0.5, F_ACID, 18);

    let melted = 0;
    let lowestRow = r;
    for (let mr = r + 1; mr <= r + 3; mr++) {
      const target = this.getCell(mr, c);
      if (target.state === 'EMPTY') {
        lowestRow = mr;
        continue;
      }
      if (
        target.kind === 'RIVET' ||
        target.kind === 'MONOLITH' ||
        target.kind === 'BREACH_SEAL' ||
        target.kind === 'BIFURCATION_SEAL' ||
        target.kind === 'ELEVATOR_GATE'
      ) {
        break;
      }
      if (target.kind === 'SLAG') this.breakSlag(mr, c);
      else {
        const mKind = target.kind || 'SOLID';
        this.setCell(mr, c, makeEmptyCell());
        this.emitDestruction(mr, c, '#4ADE80', 35, mKind);
      }
      melted++;
      lowestRow = mr;
      this.acidMelts++;
      if (this.hasModule('PAR_ACID_SIPHON')) {
        const heal = this.hasModuleMk2('PAR_ACID_SIPHON') ? 7 : 4;
        const iso = this.hasModuleMk2('PAR_ACID_SIPHON') ? 5 : 3;
        this.oxygen = Math.min(this.maxOxygen, this.oxygen + heal);
        this.addIsotopes(iso);
      }
      if (this.hasRelic('REL_ACID_PLATING')) {
        this.oxygen = Math.min(this.maxOxygen, this.oxygen + 5);
      }
    }
    // Leave persistent corrosive puddle resting on top of lowest melted cavity
    let floorRow = lowestRow + 1;
    while (floorRow < lowestRow + 8 && this.getCell(floorRow, c).state === 'EMPTY') {
      floorRow++;
    }
    if (this.getCell(floorRow, c).state !== 'EMPTY') {
      if (this.acidPuddles.length > 16) this.acidPuddles.shift();
      this.acidPuddles.push({ r: floorRow, c, timer: 240, maxTimer: 240 });
    }
    this.addStyle('ACID_MELT', 35);
    this.addFloatingText(c + 0.5, r - 0.1, `ÁCIDO CORROSIVO ×${melted}`, 'CHARCO CORROSIVO ACTIVO', '#4ADE80');
  }

  private breakGravWell(r: number, c: number): void {
    this.setCell(r, c, makeEmptyCell());
    this.addMaterial('eter', 1);
    this.emitDestruction(r, c, '#C084FC', 85, 'GRAV_WELL');
    this.fx.spawnCellularBurst(c + 0.5, r + 0.5, 'VOID_SPARK', '#E879F9', 16, 0.14);
    this.fx.spawnLight(c + 0.5, r + 0.5, 2.8, '#C084FC', 15, 0.42);
    this.fx.applyImpulseToCables(c + 0.5, r + 0.5, 4.0, -2.5);
    this.fx.spawnBlastWave({
      x: c + 0.5,
      y: r + 0.5,
      radius: 0.3,
      maxRadius: 2.6,
      life: 14,
      maxLife: 14,
      color: '#C084FC',
    });
    soundEngine.playSwap(c);
    this.addStyle('GRAV_IMPLODE', 45);
    this.addFloatingText(c + 0.5, r - 0.1, '+1 ÉTER CUÁNTICO', 'IMPLOSIÓN', '#C084FC');
  }

  private disarmShockMine(r: number, c: number): void {
    const cell = this.getCell(r, c);
    if (cell.state === 'EMPTY') return;
    this.setCell(r, c, makeEmptyCell());
    const ovrGain = this.hasModule('PAR_MINE_HARVEST') ? 18 : 10;
    this.addOverdrive(ovrGain);
    this.addMaterial('titanio', 1);
    if (this.hasModuleMk2('PAR_MINE_HARVEST')) {
      this.kineticShields += 1;
    }
    this.emitDestruction(r, c, '#FACC15', 95, 'SHOCK_MINE');
    this.fx.spawnCellularBurst(c + 0.5, r + 0.5, 'SPARK', '#FEF08A', 12, 0.12);
    soundEngine.playBounce();
    this.addFloatingText(c + 0.5, r - 0.1, 'MINA DESARMADA!', `+${ovrGain}% OVR · +1 TITANIO`, '#FACC15');
  }

  private openTreasureCache(r: number, c: number): void {
    this.setCell(r, c, makeEmptyCell());
    this.cachesOpened++;
    let bonusMult = this.hasRelic('REL_GEODE_COMPASS') || this.hasModule('PAR_SCAVENGER') ? 1.5 : 1;
    if (this.hasModule('QUA_VAULT_SENSE')) bonusMult *= 1.25;
    const iso = this.addIsotopes(Math.round(35 * bonusMult));
    this.addMaterial('ferrita', 3);
    this.addMaterial('cuarzo', 2);
    this.addMaterial(r >= 1500 ? 'eter' : 'titanio', 2);
    if (r >= 2500) this.addMaterial('alabastro', 2);

    this.kineticShields += this.hasModuleMk2('QUA_VAULT_SENSE') ? 2 : 1;
    this.fx.spawnIsotopeOrbs(c + 0.5, r + 0.5, 10, 5, '#FACC15');
    this.fx.spawnCellularBurst(c + 0.5, r + 0.5, 'SPARK', '#FACC15', 18, 0.15);
    soundEngine.playTreasureOpen();
    this.emitDestruction(r, c, '#FACC15', 150, 'TREASURE_CACHE');
    this.addFloatingText(c + 0.5, r - 0.1, `COFRE +${iso} ISO!`, '+ESCUDO · +MATERIALES', '#FACC15', 1.15);
  }

  private triggerPyriteCharge(r: number, c: number): void {
    const cell = this.getCell(r, c);
    if (cell.state === 'EMPTY') return;
    this.setCell(r, c, makeEmptyCell());
    this.addOverdrive(10);
    this.addStyle('PYRITE_BLAST', 30);
    this.addMaterial('ignita', 1);
    this.emitDestruction(r, c, '#F97316', 85, 'PYRITE_CHARGE');
    soundEngine.playDetonate(2, c);
    this.fx.spawnCellularBurst(c + 0.5, r + 0.5, 'EMBER', '#F97316', 16, 0.15);
    this.fx.spawnBlastWave({
      x: c + 0.5,
      y: r + 0.5,
      radius: 0.3,
      maxRadius: 2.6,
      life: 14,
      maxLife: 14,
      color: '#F97316',
    });
    this.triggerShake(3.4, 6);
    this.addFloatingText(c + 0.5, r - 0.1, 'PIRITA DETONADA!', '+CHISPA EN CRUZ', '#F97316');

    for (const [dr, dc] of [
      [-1, 0],
      [1, 0],
      [2, 0],
      [0, -1],
      [0, 1],
    ]) {
      const nr = r + dr;
      const nc = c + dc;
      if (nc < 0 || nc >= GRID_COLS || nr < 0) continue;
      const adj = this.getCell(nr, nc);
      if (adj.state === 'EMPTY' || adj.kind === 'ELEVATOR_GATE') continue;
      if (adj.kind === 'SLAG') {
        adj.hp -= 2;
        adj.hitFlash = 5;
        if (adj.hp <= 0) this.breakSlag(nr, nc);
      } else if (adj.kind === 'HEAVY_ORE') {
        adj.hp -= 2;
        adj.hitFlash = 5;
        if (adj.hp <= 0) {
          this.setCell(nr, nc, makeEmptyCell());
          this.addMaterial('ferrita', 1);
          this.emitDestruction(nr, nc, '#94A3B8', 60, 'HEAVY_ORE');
        }
      } else {
        this.blastCell(nr, nc, false, adj.color);
      }
    }
  }

  private breakCryoSlag(r: number, c: number): void {
    const cell = this.getCell(r, c);
    if (cell.state === 'EMPTY') return;
    this.setCell(r, c, makeEmptyCell());
    this.oxygen = Math.min(this.maxOxygen, this.oxygen + 8);
    this.oxygenFreezeTimer = Math.max(this.oxygenFreezeTimer, 180);
    this.addMaterial('ferrita', 1);
    soundEngine.playDrill(false, 2, c, 'CRYO_SLAG');
    this.emitDestruction(r, c, '#67E8F9', 65, 'CRYO_SLAG');
    this.fx.spawnCellularBurst(c + 0.5, r + 0.5, 'CRYO', '#67E8F9', 16, 0.14);
    for (let rr = Math.max(0, r - 2); rr <= r + 2; rr++) {
      for (let cc = Math.max(0, c - 2); cc <= Math.min(GRID_COLS - 1, c + 2); cc++) {
        const adj = this.getCell(rr, cc);
        if (adj.kind === 'SHOCK_MINE' && adj.mineArmed) {
          adj.mineArmed = false;
          adj.mineTimer = 0;
        } else if (adj.state === 'IGNITING') {
          adj.fuseTimer += 90;
        }
      }
    }
    this.addFloatingText(c + 0.5, r - 0.1, 'ESCORIA HELADA!', 'O₂ CONGELADO 3s · +8% O₂', '#67E8F9');
  }

  private ringSeismicBell(r: number, c: number, destroyed: boolean): void {
    const cell = this.getCell(r, c);
    if (cell.state === 'EMPTY') return;
    let iso = 0;
    if (destroyed) {
      this.setCell(r, c, makeEmptyCell());
      iso = this.addIsotopes(10);
      this.addResonance(25);
      this.addStyle('SEISMIC_BELL', 45);
      this.emitDestruction(r, c, '#FBBF24', 95, 'SEISMIC_BELL');
    } else {
      this.addResonance(12);
    }
    soundEngine.playSeismicSeal();
    this.fx.spawnBlastWave({
      x: c + 0.5,
      y: r + 0.5,
      radius: 0.4,
      maxRadius: 3.8,
      life: 16,
      maxLife: 16,
      color: '#FBBF24',
    });
    this.fx.spawnCellularBurst(c + 0.5, r + 0.5, 'SPARK', '#FDE047', 14, 0.14);
    if (this.activeGuardian) {
      this.activeGuardian.actionCooldown += 75;
    }
    for (let rr = Math.max(0, r - 2); rr <= r + 2; rr++) {
      for (let cc = Math.max(0, c - 2); cc <= Math.min(GRID_COLS - 1, c + 2); cc++) {
        if (rr === r && cc === c) continue;
        const adj = this.getCell(rr, cc);
        if (adj.state === 'EMPTY') continue;
        if (adj.kind === 'SHOCK_MINE') {
          adj.mineArmed = false;
          adj.mineTimer = 0;
        } else if (adj.kind === 'SLAG') {
          adj.hp -= 1;
          adj.hitFlash = 5;
          if (adj.hp <= 0) this.breakSlag(rr, cc);
        } else if (adj.kind === 'HEAVY_ORE') {
          adj.hp -= 1;
          adj.hitFlash = 5;
        } else if (adj.state === 'SOLID' && adj.kind === 'SOLID') {
          adj.state = 'WOBBLE';
          adj.wobbleMax = this.getCurrentWobbleFrames(rr);
          adj.wobbleTimer = Math.floor(adj.wobbleMax * 0.4);
        }
      }
    }
    this.addFloatingText(
      c + 0.5,
      r - 0.1,
      destroyed ? `CAMPANA +${iso} ISO!` : 'PULSO SÍSMICO!',
      'MINAS ATURDIDAS · ROCA AGRIETADA',
      '#FBBF24'
    );
  }

  private harvestBioSpore(r: number, c: number): void {
    const cell = this.getCell(r, c);
    if (cell.state === 'EMPTY') return;
    this.setCell(r, c, makeEmptyCell());
    this.oxygen = Math.min(this.maxOxygen, this.oxygen + 16);
    this.tacticalCooldown = Math.max(0, this.tacticalCooldown - Math.round(this.tacticalMaxCooldown * 0.15));
    this.addMaterial('cuarzo', 1);
    this.addStyle('BIO_HARVEST', 30);
    soundEngine.playOxygenPickup();
    this.emitDestruction(r, c, '#4ADE80', 60, 'BIO_SPORE');
    this.fx.spawnCellularBurst(c + 0.5, r + 0.5, 'ACID', '#4ADE80', 14, 0.13);
    this.fluids.emitSplash(c + 0.5, r + 0.5, F_MIASMA, 10);
    this.fx.spawnLight(c + 0.5, r + 0.5, 3.2, '#4ADE80', 22, 0.4);
    this.addFloatingText(c + 0.5, r - 0.1, 'ESPORA COSECHADA!', '+16% O₂ · +15% TÁCTICA', '#4ADE80');
  }

  public collectArtifactPod(r: number, c: number): void {
    const cell = this.getCell(r, c);
    if (cell.state === 'EMPTY') return;
    const stratum = this.getStratumForRow(r);
    const art =
      ARTIFACTS.find((a) => a.id === cell.artifactId) ||
      ARTIFACTS.find((a) => a.stratumId === stratum.id) ||
      ARTIFACTS[0];
    this.setCell(r, c, makeEmptyCell());
    this.playerActionsInRun++;

    const alreadyOwned =
      (this.config.archive.discoveredArtifacts || []).includes(art.id) ||
      this.discoveredArtifacts.includes(art.id);
    if (!this.discoveredArtifacts.includes(art.id)) {
      this.discoveredArtifacts.push(art.id);
    }

    const scanMult = this.hasRelic('REL_ARTIFACT_SCANNER') ? 1.35 : 1;
    const bonusIso = this.addIsotopes(Math.round(art.findBonusIso * scanMult));
    this.addMaterial(art.findBonusMat, alreadyOwned ? 2 : 1);
    this.awardSkillXp(320);
    this.addResonance(12);
    this.addOverdrive(10);
    this.addStyle('ARTIFACT', 120);
    this.fx.spawnLight(c + 0.5, r + 0.5, 3.6, art.color, 24, 0.58);
    this.fx.spawnCellularBurst(c + 0.5, r + 0.5, 'SPARK', art.accent, 22, 0.18);
    this.fx.spawnIsotopeOrbs(c + 0.5, r + 0.5, Math.min(20, Math.round(art.findBonusIso * 0.4)), 5, art.color);
    soundEngine.playArtifactFound();
    soundEngine.pulseActivity(0.35);
    this.emitDestruction(r, c, art.color, 250, 'ARTIFACT_POD');

    const matNames: Record<MaterialId, string> = {
      ferrita: 'Ferrita',
      cuarzo: 'Cuarzo',
      ignita: 'Ignita',
      titanio: 'Titanio',
      eter: 'Éter',
      alabastro: 'Alabastro',
    };
    const bonusText = `+${bonusIso} ISO · +${matNames[art.findBonusMat]} · +25% RESO`;
    this.recentArtifactBanner = {
      id: art.id,
      name: art.name,
      rarity: alreadyOwned ? `ECO · ${art.rarity}` : art.rarity,
      color: art.color,
      bonusText,
      timer: 220,
    };
    this.addFloatingText(
      c + 0.5,
      r - 0.15,
      alreadyOwned ? `ECO DE ARTEFACTO!` : `¡ARTEFACTO HALLADO!`,
      `${art.name} · +${bonusIso} ISO`,
      art.color,
      1.2
    );
    this.triggerOperatorBanter('artifact', true);
  }

  public addResonance(amount: number): void {
    if (this.finished || this.config.mode === 'DUEL') return;
    const prev = this.resonanceCharge;
    this.resonanceCharge = Math.min(100, this.resonanceCharge + amount * this.chargeSpeedMult * 0.22);
    if (prev < 100 && this.resonanceCharge >= 100) {
      soundEngine.playComboTierUp(6);
      this.addFloatingText(
        this.px + 0.5,
        this.py - 1.4,
        `${this.getChassisDef().signatureName?.toUpperCase() || 'RESONANCIA'} LISTA!`,
        'PULSA [F] PARA ACTIVAR',
        this.getChassisDef().accentColor,
        1.1
      );
    }
  }

  public triggerOperatorResonance(): boolean {
    if (this.finished || this.pendingStory || this.pendingElevator || this.pendingCinematic || this.resonanceCharge < 100) return false;
    this.resonanceCharge = 0;
    this.resonanceUsed++;
    const def = this.getChassisDef();
    const pRow = Math.max(0, this.gridRow);
    const pCol = Math.max(0, Math.min(GRID_COLS - 1, this.gridCol));

    soundEngine.playResonanceBurst();
    soundEngine.pulseActivity(0.45);
    this.addStyle('RESONANCE', 65);
    this.triggerShake(5.5, 9);
    this.addCamTrauma(0.45);
    this.fx.spawnLight(this.px + 0.5, this.py - 0.5, 3.8, def.accentColor, 20, 0.55);
    this.fx.spawnBlastWave({
      x: this.px + 0.5,
      y: this.py - 0.5,
      radius: 0.35,
      maxRadius: 3.4,
      life: 16,
      maxLife: 16,
      color: def.accentColor,
    });
    this.fx.applyShockwaveToParticles(this.px + 0.5, this.py - 0.5, 4.0, 3.2);

    switch (def.id) {
      case 'MKI_VERTICE': {
        this.oxygen = Math.min(this.maxOxygen, this.oxygen + 6);
        for (let rr = pRow - 1; rr <= pRow + 1; rr++) {
          for (let cc = Math.max(0, pCol - 1); cc <= Math.min(GRID_COLS - 1, pCol + 1); cc++) {
            const c = this.getCell(rr, cc);
            if (c.kind === 'SLAG') {
              c.hp -= 2;
              c.hitFlash = 6;
              if (c.hp <= 0) this.breakSlag(rr, cc);
            }
          }
        }
        this.addFloatingText(this.px + 0.5, this.py - 1.3, 'DESCARGA DE VÁLVULA!', '+6% O₂ · -2 HP ESCORIA', def.accentColor, 1.15);
        break;
      }
      case 'MKI_BRISA': {
        this.vy = Math.min(this.vy, -5.5);
        this.playerFallRows = 0;
        this.invulnTimer = Math.max(this.invulnTimer, 96);
        for (let rr = Math.max(this.minPrunedRow, pRow - 4); rr < pRow; rr++) {
          const wCell = this.getCell(rr, pCol);
          if (wCell.state === 'WOBBLE') wCell.state = 'SOLID';
        }
        this.overdrive = Math.min(100, this.overdrive + 10);
        this.addFloatingText(this.px + 0.5, this.py - 1.3, 'CORRIENTE ASCENDENTE!', '1,6s INVULN · TECHO FIJO · +10% OVR', def.accentColor, 1.15);
        break;
      }
      case 'MKII_ESPECTRO': {
        const stratum = this.getStratumForRow(pRow + 1);
        const targetCol = this.rng.int(0, Math.max(1, stratum.colorCount) - 1);
        let changed = 0;
        for (let rr = pRow + 1; rr <= pRow + 2 && changed < 3; rr++) {
          for (let cc = Math.max(0, pCol - 1); cc <= Math.min(GRID_COLS - 1, pCol + 1) && changed < 3; cc++) {
            const cell = this.getCell(rr, cc);
            if (cell.state === 'SOLID' && cell.kind === 'SOLID') {
              cell.color = targetCol;
              changed++;
            }
          }
        }
        this.addFloatingText(this.px + 0.5, this.py - 1.3, 'ARMONIZACIÓN CROMÁTICA!', `${changed} BLOQUES SINCRO`, def.accentColor, 1.15);
        break;
      }
      case 'MKIII_YUNQUE': {
        for (let rr = pRow; rr <= pRow + 1; rr++) {
          for (let cc = 0; cc < GRID_COLS; cc++) {
            const cell = this.getCell(rr, cc);
            if (cell.kind === 'SLAG') {
              cell.hp -= 2;
              cell.hitFlash = 6;
              if (cell.hp <= 0) this.breakSlag(rr, cc);
            } else if (cell.kind === 'SHOCK_MINE') {
              this.disarmShockMine(rr, cc);
            }
          }
        }
        this.addFloatingText(this.px + 0.5, this.py - 1.3, 'GOLPE DE FRAGUA!', 'ONDAS CONTRA ESCORIA', def.accentColor, 1.15);
        break;
      }
      case 'MKVII_PIRO': {
        const stratum = this.getStratumForRow(pRow + 1);
        let bestColor = 0;
        for (let cc = Math.max(0, pCol - 1); cc <= Math.min(GRID_COLS - 1, pCol + 1); cc++) {
          const cand = this.getCell(pRow + 1, cc);
          if (cand.kind === 'SOLID' && cand.color >= 0) {
            bestColor = cand.color;
            break;
          }
        }
        for (let cc = Math.max(0, pCol - 1); cc <= Math.min(GRID_COLS - 1, pCol + 1); cc++) {
          const cell = this.getCell(pRow + 1, cc);
          if (cell.state === 'SOLID' && (cell.kind === 'SOLID' || cell.kind === 'PHASE')) {
            cell.kind = 'SOLID';
            cell.color = bestColor % Math.max(1, stratum.colorCount);
          }
        }
        for (let rr = Math.max(this.minPrunedRow, pRow - 10); rr <= pRow + 14; rr++) {
          const row = this.grid.get(rr);
          if (!row) continue;
          for (let cc = 0; cc < GRID_COLS; cc++) {
            if (row[cc].state === 'IGNITING') row[cc].fuseTimer += 48;
          }
        }
        this.addFloatingText(this.px + 0.5, this.py - 1.3, 'IGNI-IGNICIÓN!', '3 BLOQUES · +0,8s MECHAS', def.accentColor, 1.15);
        break;
      }
      case 'MKIV_METRONOMO': {
        this.oxygenFreezeTimer = Math.max(this.oxygenFreezeTimer, 150);
        this.addStyle('RESONANCE_BEAT', 65);
        this.comboTimerFrames = Math.max(this.comboTimerFrames, this.comboMaxTimerFrames);
        this.addFloatingText(this.px + 0.5, this.py - 1.3, 'CADENCIA CERO!', 'O₂ PAUSADO 2,5s · +ESTILO', def.accentColor, 1.15);
        break;
      }
      case 'MKV_TITAN': {
        if (this.kineticShields < 2) this.kineticShields += 1;
        this.invulnTimer = Math.max(this.invulnTimer, 60);
        for (let rr = Math.max(this.minPrunedRow, pRow - 4); rr < pRow; rr++) {
          const cell = this.getCell(rr, pCol);
          if (cell.state === 'WOBBLE') cell.state = 'SOLID';
        }
        this.addFloatingText(this.px + 0.5, this.py - 1.3, 'BASTIÓN ABISAL!', '+1 ESCUDO (MÁX. 2) · TECHO FIJO', def.accentColor, 1.15);
        break;
      }
      case 'MKVI_QUANTUM': {
        let pulledO2 = 0;
        for (let rr = Math.max(this.minPrunedRow, pRow - 3); rr <= pRow + 3; rr++) {
          for (let cc = Math.max(0, pCol - 3); cc <= Math.min(GRID_COLS - 1, pCol + 3); cc++) {
            const qCell = this.getCell(rr, cc);
            if (qCell.kind === 'OXYGEN' && qCell.state !== 'EMPTY' && qCell.state !== 'DETONATING') {
              this.collectOxygenCapsule(rr, cc);
              pulledO2++;
            }
          }
        }
        this.overdrive = Math.min(100, this.overdrive + 12);
        this.addFloatingText(
          this.px + 0.5,
          this.py - 1.3,
          'PULSO ENTRELAZADO!',
          pulledO2 > 0 ? `+12% OVR · ${pulledO2} O₂` : '+12% OVERDRIVE',
          def.accentColor,
          1.15
        );
        break;
      }
    }

    this.recomputeClustersAndSupport();
    this.checkIgnitions(2);
    this.checkImmediatePlayerFall();
    this.resonanceCharge = 0;
    return true;
  }

  public triggerOperatorTactical(): boolean {
    if (this.finished || this.pendingStory || this.pendingElevator || this.pendingCinematic || this.tacticalCooldown > 0) return false;
    const def = this.getChassisDef();
    this.tacticalCooldown = this.tacticalMaxCooldown;
    this.activityPulseFrames = 90;
    const pRow = Math.max(0, this.gridRow);
    const pCol = Math.max(0, Math.min(GRID_COLS - 1, this.gridCol));

    soundEngine.playResonanceBurst();
    soundEngine.pulseActivity(0.32);
    this.addStyle('TACTICAL', 40);
    this.triggerShake(4.0, 6);
    this.fx.spawnLight(this.px + 0.5, this.py - 0.5, 3.0, def.accentColor, 16, 0.45);

    switch (def.id) {
      case 'MKI_VERTICE': {
        for (let rr = Math.max(this.minPrunedRow, pRow - 4); rr < pRow; rr++) {
          const wCell = this.getCell(rr, pCol);
          if (wCell.state === 'WOBBLE') wCell.state = 'SOLID';
        }
        const adjTargets: [number, number][] = [
          [pRow + 1, pCol],
          [pRow, pCol + (this.facing >= 0 ? 1 : -1)],
          [pRow, pCol - (this.facing >= 0 ? 1 : -1)],
        ];
        for (const [tr, tc] of adjTargets) {
          if (tc < 0 || tc >= GRID_COLS || tr < 0) continue;
          const target = this.getCell(tr, tc);
          if (
            target.state !== 'EMPTY' &&
            target.kind !== 'RIVET' &&
            target.kind !== 'MONOLITH' &&
            target.kind !== 'BREACH_SEAL' &&
            target.kind !== 'BIFURCATION_SEAL' &&
            target.kind !== 'ELEVATOR_GATE'
          ) {
            this.drillAt(tr, tc, false, false);
            break;
          }
        }
        this.addFloatingText(this.px + 0.5, this.py - 1.3, 'ANCLA DE VÁLVULA!', 'TECHO FIJO · 1 BLOQUE ROTO', def.accentColor);
        break;
      }
      case 'MKII_ESPECTRO': {
        const oppCol = GRID_COLS - 1 - pCol;
        if (oppCol !== pCol) {
          const c1 = this.getCell(pRow + 1, pCol);
          const c2 = this.getCell(pRow + 1, oppCol);
          if (isSwappableKind(c1.kind) && isSwappableKind(c2.kind)) {
            this.setCell(pRow + 1, pCol, { ...c2, fallOffset: 0, fallDistance: 0 });
            this.setCell(pRow + 1, oppCol, { ...c1, fallOffset: 0, fallDistance: 0 });
            this.fx.spawnSwapTrail(pRow + 1, pCol, pRow + 1, oppCol, '#38BDF8', '#A78BFA');
          }
        }
        this.invulnTimer = Math.max(this.invulnTimer, 30);
        this.addFloatingText(this.px + 0.5, this.py - 1.3, 'PULSO DE INVERSIÓN!', 'ESPEJO · 0,5s INVULN', def.accentColor);
        break;
      }
      case 'MKI_BRISA': {
        // Pure mobility dorsal jetpack: elevate 1-3 clean rows upward (zero O2 heal or freeze)
        const phasesIgniting = def.phasesThroughIgniting;
        let climbRows = 0;
        for (let step = 1; step <= 3; step++) {
          const upR = pRow - step;
          if (upR < 0) break;
          const upCell = this.getCell(upR, pCol);
          if (isPassableForPlayer(upCell, phasesIgniting)) {
            climbRows = step;
          } else {
            break;
          }
        }
        if (climbRows > 0) {
          this.targetRow = pRow - climbRows;
          this.gridRow = this.targetRow;
          this.py = this.targetRow + 1;
        }
        this.vy = -4.5;
        this.playerFallRows = 0;
        this.playerState = 'moving';
        this.isFallingPlayer = false;
        this.fx.spawnCellularBurst(this.px + 0.5, this.py - 0.2, 'SPARK', '#38BDF8', 14, 0.14);
        soundEngine.playDash();
        this.addFloatingText(this.px + 0.5, this.py - 1.3, 'IMPULSO VERTICAL!', `JETPACK +${climbRows} FILAS`, def.accentColor);
        break;
      }
      case 'MKIII_YUNQUE': {
        for (let rr = Math.max(0, pRow - 1); rr <= pRow + 2; rr++) {
          for (let cc = Math.max(0, pCol - 2); cc <= Math.min(GRID_COLS - 1, pCol + 2); cc++) {
            const c = this.getCell(rr, cc);
            if (c.kind === 'SLAG' || c.kind === 'CRYO_SLAG') {
              c.hp -= 2;
              c.hitFlash = 6;
              if (c.hp <= 0) {
                if (c.kind === 'CRYO_SLAG') this.breakCryoSlag(rr, cc);
                else this.breakSlag(rr, cc);
              }
            }
          }
        }
        this.addFloatingText(this.px + 0.5, this.py - 1.3, 'CUÑA DE CARBURO!', '-2 HP A ESCORIA CERCANA', def.accentColor);
        break;
      }
      case 'MKIV_METRONOMO': {
        this.oxygenFreezeTimer = Math.max(this.oxygenFreezeTimer, 90);
        this.comboTimerFrames = Math.max(this.comboTimerFrames, this.comboMaxTimerFrames);
        this.addFloatingText(this.px + 0.5, this.py - 1.3, 'ACORDE SENSORIAL!', 'PAUSA O₂ 1,5s · COMBO RENOVADO', def.accentColor);
        break;
      }
      case 'MKV_TITAN': {
        this.overheadGuardTimer = Math.max(this.overheadGuardTimer, 132);
        this.addFloatingText(this.px + 0.5, this.py - 1.3, 'DOMO HIDRÁULICO!', 'ESCUDO SUPERIOR 2,2s', def.accentColor);
        break;
      }
      case 'MKVI_QUANTUM': {
        for (let rr = Math.max(this.minPrunedRow, pRow - 4); rr < pRow; rr++) {
          const wCell = this.getCell(rr, pCol);
          if (wCell.state === 'WOBBLE') wCell.state = 'SOLID';
        }
        const stratum = this.getStratumForRow(pRow + 1);
        const modColors = Math.max(2, stratum.colorCount);
        const c1 = pCol;
        const c2 = Math.max(0, Math.min(GRID_COLS - 1, pCol + (this.facing >= 0 ? 1 : -1)));
        const refCell = this.getCell(pRow + 1, c1);
        const targetCol = refCell.color >= 0 ? refCell.color : this.rng.int(0, modColors - 1);
        for (const cc of [c1, c2]) {
          const b = this.getCell(pRow + 1, cc);
          if (b.state === 'SOLID' && (b.kind === 'SOLID' || b.kind === 'PHASE')) {
            b.kind = 'SOLID';
            b.color = targetCol % modColors;
          }
        }
        this.addFloatingText(this.px + 0.5, this.py - 1.3, 'DESFASE LOCAL!', 'TECHO FIJO · 2 BLOQUES SINCRO', def.accentColor);
        break;
      }
      case 'MKVII_PIRO': {
        for (let rr = Math.max(this.minPrunedRow, pRow - 10); rr <= pRow + 14; rr++) {
          const row = this.grid.get(rr);
          if (!row) continue;
          for (let cc = 0; cc < GRID_COLS; cc++) {
            if (row[cc].state === 'IGNITING') row[cc].fuseTimer += 66;
          }
        }
        const emberCol2 = Math.max(0, Math.min(GRID_COLS - 1, pCol + (this.facing >= 0 ? 1 : -1)));
        this.emberCells.push({ r: pRow + 1, c: pCol, timer: 150 });
        if (emberCol2 !== pCol) this.emberCells.push({ r: pRow + 1, c: emberCol2, timer: 150 });
        this.addFloatingText(this.px + 0.5, this.py - 1.3, 'ESTABILIZADOR DE MECHA!', '+1,1s MECHAS · 2 BRASAS', def.accentColor);
        break;
      }
    }
    this.recomputeClustersAndSupport();
    this.checkIgnitions();
    this.checkImmediatePlayerFall();
    return true;
  }

  private triggerOperatorBanter(
    kind: 'start' | 'deep' | 'chain' | 'artifact' | 'lastBreath',
    force = false
  ): void {
    if (this.config.mode === 'DUEL' || this.pendingStory) return;
    if (!force && this.frameCount - this.lastBanterFrame < 540) return;
    const def = this.getChassisDef();
    const text = def.banter?.[kind];
    if (!text) return;
    this.lastBanterFrame = this.frameCount;
    const speakerMap: Partial<Record<ChassisId, StorySpeaker>> = {
      MKI_VERTICE: 'KAI',
      MKII_ESPECTRO: 'KAI',
      MKI_BRISA: 'VANCE',
      MKIV_METRONOMO: 'VANCE',
      MKIII_YUNQUE: 'SOLER',
      MKVII_PIRO: 'SOLER',
      MKV_TITAN: 'SOLER',
      MKVI_QUANTUM: 'ARQUITECTO',
    };
    this.activeTicker = {
      speaker: speakerMap[def.id] || 'KAI',
      name: `${def.name} · Radio`,
      text,
      color: def.accentColor,
      timer: 260,
    };
  }

  private collectOxygenCapsule(r: number, c: number): void {
    const target = this.getCell(r, c);
    if (target.state === 'EMPTY' || target.state === 'DETONATING' || target.kind !== 'OXYGEN') {
      return;
    }
    this.setCell(r, c, makeEmptyCell());
    this.recordMineralStats('OXYGEN', r);
    this.o2CapsulesCollected++;
    if (this.tutorialStep > 0) this.tutorialO2Collected++;
    const heal = 16 + (this.getChassisDef().o2CapsuleBonus ?? 0);
    this.oxygen = Math.min(this.maxOxygen, this.oxygen + heal);
    if (this.coopPartner && this.coopPartner.state !== 'downed') {
      const p2Heal = Math.round(heal * 0.6);
      this.coopPartner.oxygen = Math.min(this.coopPartner.maxOxygen, this.coopPartner.oxygen + p2Heal);
    }
    if (this.hasRelic('REL_CRYO_VALVE')) {
      this.oxygenFreezeTimer = Math.max(this.oxygenFreezeTimer, 120);
    }
    if (this.rng.next() < 0.25) this.addMaterial('cuarzo', 1);
    if (this.inLastBreath) {
      this.inLastBreath = false;
      this.lastBreathTimer = 0;
      this.oxygen = Math.max(this.oxygen, 15);
    }
    soundEngine.playOxygenPickup();
    soundEngine.pulseActivity(0.18);
    this.fx.spawnLight(c + 0.5, r + 0.5, 2.6, '#38BDF8', 14, 0.42);
    this.spawnParticles(c + 0.5, r + 0.5, '#38BDF8', 14);
    this.addFloatingText(c + 0.5, r, `+${heal}% O₂`, undefined, '#38BDF8');
    this.recomputeClustersAndSupport();
  }

  private getSwapReach(): number {
    let reach = this.getChassisDef().baseSwapReach;
    const tetherTier = this.getRigUpgrades().tetherTier || 0;
    if (tetherTier >= 2) reach += tetherTier >= 4 ? 2 : 1;
    if (this.hasModule('QUA_REACH') || this.getSynergyTier('CUANTICO') >= 1) reach += 1;
    return Math.min(5, reach);
  }

  public trySwapCellsAt(r1: number, c1: number, r2: number, c2: number): boolean {
    if (this.finished || this.pendingStory || this.pendingElevator || this.pendingCinematic || this.swapCooldown > 0) return false;
    const curRow = Math.max(0, this.gridRow);
    const curCol = Math.max(0, this.gridCol);
    const reach = this.getSwapReach();
    if (Math.max(Math.abs(r1 - curRow), Math.abs(c1 - curCol)) > reach + 1) return false;
    if (c1 < 0 || c1 >= GRID_COLS || c2 < 0 || c2 >= GRID_COLS || r1 < 0 || r2 < 0) return false;
    const cell1 = this.getCell(r1, c1);
    const cell2 = this.getCell(r2, c2);
    if (cell1.state === 'EMPTY' && cell2.state === 'EMPTY') return false;
    if (cell1.state === 'IGNITING' || cell2.state === 'IGNITING' || cell1.state === 'DETONATING' || cell2.state === 'DETONATING') {
      return false;
    }
    if (!isSwappableKind(cell1.kind) || !isSwappableKind(cell2.kind)) {
      soundEngine.playThermalDud();
      return false;
    }
    this.performSwap(r1, c1, r2, c2);
    this.activeTetherBeam = {
      fromX: this.px + 0.5,
      fromY: this.py - 0.5,
      toX: c2 + 0.5,
      toY: r2 + 0.5,
      kind: 'SWAP',
      life: 10,
      maxLife: 10,
      color: '#38BDF8',
    };
    return true;
  }

  public triggerDirectionalTether(): boolean {
    if (this.finished || this.pendingStory || this.pendingElevator || this.pendingCinematic || this.tetherCooldown > 0) return false;
    const curRow = Math.max(0, this.gridRow);
    const curCol = Math.max(0, Math.min(GRID_COLS - 1, this.gridCol));
    const maxRange = this.getTetherRange();

    // 1. Prioritize locking enemy in aim direction if available!
    const enemyHit = this.enemies.findTetherTarget(this.px, this.py, this.aimDir, maxRange);
    if (enemyHit) {
      return this.triggerTetherAt(Math.floor(enemyHit.y - 0.5), Math.floor(enemyHit.x));
    }

    const [dr, dc] = this.getAimOffset();
    const stepCap = Math.max(2, Math.floor(maxRange));

    // 2. When aiming horizontally or vertically up, cast along aim line
    if (this.aimDir !== 'DOWN') {
      for (let dist = 1; dist <= stepCap; dist++) {
        const tr = curRow + dr * dist;
        const tc = curCol + dc * dist;
        if (tc < 0 || tc >= GRID_COLS || tr < this.minPrunedRow) break;
        const cell = this.getCell(tr, tc);
        if (cell.state !== 'EMPTY') {
          return this.triggerTetherAt(tr, tc);
        }
      }
      // If aiming UP in an open pit with no direct center rock, check diagonal scalable ledges!
      if (this.aimDir === 'UP') {
        const ledgeDirs = [this.facing, (this.facing * -1) as -1 | 1];
        for (const ld of ledgeDirs) {
          for (let upDist = 1; upDist <= Math.min(3, stepCap); upDist++) {
            const lr = curRow - upDist;
            const lc = curCol + ld;
            if (lc < 0 || lc >= GRID_COLS || lr < this.minPrunedRow + 1) continue;
            if (this.getTetherMaterialStatus(lr, lc).ok && this.getCell(lr - 1, lc).state === 'EMPTY') {
              return this.triggerTetherAt(lr, lc);
            }
          }
        }
      }
      return false;
    }

    // 3. When aiming DOWN: extract block directly beneath feet into a safe pocket, or pull nearby O2/rock
    const belowCell = this.getCell(curRow + 1, curCol);
    if (belowCell.state !== 'EMPTY') {
      return this.triggerTetherAt(curRow + 1, curCol);
    }
    return false;
  }

  public triggerTetherAt(targetR: number, targetC: number, forcedMode: GrappleMode = 'AUTO'): boolean {
    if (this.finished || this.pendingStory || this.pendingElevator || this.pendingCinematic || this.tetherCooldown > 0) return false;
    const curRow = Math.max(0, this.gridRow);
    const curCol = Math.max(0, Math.min(GRID_COLS - 1, this.gridCol));
    const tetherTier = this.getRigUpgrades().tetherTier || 0;
    const maxRange = this.getTetherRange();
    const dist = Math.hypot(targetC - curCol, targetR - curRow);
    if (dist > maxRange + 0.45) {
      this.addFloatingText(targetC + 0.5, targetR, 'FUERA DE ALCANCE', undefined, '#94A3B8');
      return false;
    }

    const staminaCost = tetherTier >= 4 ? 20 : 26;

    // Check enemy near target coordinates first
    const hitEnemy = this.enemies.entities.find(
      (e) => Math.hypot(e.x - (targetC + 0.5), e.y - 0.5 - (targetR + 0.5)) <= 1.15
    );
    if (hitEnemy) {
      if (this.climbStamina < 22) {
        soundEngine.playThermalDud();
        this.addFloatingText(this.px + 0.5, this.py - 1.1, 'SIN ESTAMINA', undefined, '#F43F5E');
        return false;
      }
      this.tetherCooldown = this.tetherMaxCooldown;
      const o2Cost = tetherTier >= 4 ? 1 : 2;
      if (this.oxygen > 1) this.oxygen = Math.max(1, this.oxygen - o2Cost);
      this.climbStamina = Math.max(0, this.climbStamina - staminaCost);
      this.climbStaminaDelay = Math.max(this.climbStaminaDelay, 60);
      this.setActionPose('TETHER_CAST', 12);
      const pullDir = Math.sign(this.px + 0.5 - hitEnemy.x) || 1;
      const combatTier = this.getRigUpgrades().combatTier || 0;
      const tetherDmg = 2 + Math.ceil(combatTier / 2) + (this.hasRelic('REL_XENO_HUNTER') ? 1 : 0);
      const tetherIsoMult = (1 + combatTier * 0.1) * (this.hasRelic('REL_XENO_HUNTER') ? 1.5 : 1);
      const died = this.enemies.damageEnemy(hitEnemy, tetherDmg, 'TETHER', pullDir * 4.5, {
        onEnemyKilled: (killedEnt) => {
          const spec = ENEMY_SPECS[killedEnt.species];
          this.addIsotopes(Math.round(spec.isoReward * tetherIsoMult));
          this.addMaterial(spec.matDrop, 1);
          this.addOverdrive(8);
          this.spawnParticles(killedEnt.x, killedEnt.y - 0.5, spec.accentColor, 12);
        },
      });
      if (!died && this.hasRelic('REL_TETHER_WINCH')) {
        hitEnemy.state = 'STUNNED';
        hitEnemy.stateTimer = Math.max(hitEnemy.stateTimer || 0, 108);
      }
      this.enemies.entities = this.enemies.entities.filter((e) => e.hp > 0);
      this.activeTetherBeam = {
        fromX: this.px + 0.5,
        fromY: this.py - 0.5,
        toX: hitEnemy.x,
        toY: hitEnemy.y - 0.5,
        kind: 'ENEMY',
        life: 14,
        maxLife: 14,
        color: '#FACC15',
      };
      this.playerActionsInRun++;
      soundEngine.playSwap(targetC);
      if (!died) {
        this.addFloatingText(hitEnemy.x, hitEnemy.y - 1.2, 'ESCUDO ARRANCADO', 'ATURDIDO', '#FACC15');
      }
      return true;
    }

    if (targetC < 0 || targetC >= GRID_COLS || targetR < this.minPrunedRow) return false;
    const matStatus = this.getTetherMaterialStatus(targetR, targetC);
    const targetCell = this.getCell(targetR, targetC);

    // Fail safely when block material lacks anchor consistency or is hazardous (never fling player!)
    if (!matStatus.ok) {
      this.tetherCooldown = Math.max(this.tetherCooldown, 48);
      this.activeTetherBeam = {
        fromX: this.px + 0.5,
        fromY: this.py - 0.5,
        toX: targetC + 0.5,
        toY: targetR + 0.5,
        kind: 'GRAPPLE',
        life: 8,
        maxLife: 8,
        color: '#F43F5E',
      };
      soundEngine.playThermalDud();
      this.spawnParticles(targetC + 0.5, targetR + 0.5, '#F43F5E', 6);
      if (matStatus.mode === 'HAZARD') {
        if (this.oxygen > 1) this.oxygen = Math.max(1, this.oxygen - 2);
        this.hurtFlashTimer = 6;
      }
      this.addFloatingText(targetC + 0.5, targetR - 0.2, matStatus.reason || 'SIN AGARRE', undefined, '#F43F5E');
      return false;
    }

    if (this.climbStamina < 22) {
      soundEngine.playThermalDud();
      this.addFloatingText(this.px + 0.5, this.py - 1.1, 'SIN ESTAMINA', undefined, '#F43F5E');
      return false;
    }

    // Oxygen capsule remote reel straight to player (requires clear tether consistency)
    if (matStatus.mode === 'OXYGEN') {
      this.tetherCooldown = Math.round(this.tetherMaxCooldown * 0.85);
      const o2Cost = tetherTier >= 4 ? 1 : 2;
      if (this.oxygen > 1) this.oxygen = Math.max(1, this.oxygen - o2Cost);
      this.climbStamina = Math.max(0, this.climbStamina - Math.round(staminaCost * 0.7));
      this.climbStaminaDelay = Math.max(this.climbStaminaDelay, 50);
      this.setActionPose('TETHER_CAST', 12);
      this.activeTetherBeam = {
        fromX: this.px + 0.5,
        fromY: this.py - 0.5,
        toX: targetC + 0.5,
        toY: targetR + 0.5,
        kind: 'PULL',
        life: 12,
        maxLife: 12,
        color: '#38BDF8',
      };
      this.collectOxygenCapsule(targetR, targetC);
      return true;
    }

    const phasesIgniting = this.getChassisDef().phasesThroughIgniting;

    // 0. Explicit Bidirectional Zip-On-Top / Position-In-Front (drag toward block / upward)
    if (forcedMode === 'ZIP_ONTOP') {
      const topRow = targetR - 1;
      const maxClimbRows = tetherTier >= 2 ? 3 : 2;
      const headClear = isPassableForPlayer(this.getCell(Math.max(0, curRow - 1), curCol), phasesIgniting);
      const canClimbTop =
        topRow >= this.minPrunedRow &&
        isPassableForPlayer(this.getCell(topRow, targetC), phasesIgniting) &&
        curRow - topRow <= maxClimbRows &&
        (topRow >= curRow || headClear);

      let destRow = -1;
      let destCol = -1;
      let feedbackLabel = 'IMPULSO AL BLOQUE';

      if (canClimbTop) {
        destRow = topRow;
        destCol = targetC;
      } else {
        const approachDir: -1 | 1 = targetC > curCol ? -1 : targetC < curCol ? 1 : (this.facing === 1 ? -1 : 1);
        const frontCandidates: [number, number][] = [
          [targetR, targetC + approachDir],
          [targetR - 1, targetC + approachDir],
          [curRow, targetC + approachDir],
          [targetR, targetC - approachDir],
        ];
        for (const [fr, fc] of frontCandidates) {
          if (fc < 0 || fc >= GRID_COLS || fr < this.minPrunedRow) continue;
          if (fr === curRow && fc === curCol) continue;
          if (!isPassableForPlayer(this.getCell(fr, fc), phasesIgniting)) continue;
          if (curRow - fr > maxClimbRows) continue;
          if (fr < curRow && !headClear) continue;
          destRow = fr;
          destCol = fc;
          feedbackLabel = 'POSICIONADO DELANTE';
          break;
        }
      }

      if (destRow < 0 || destCol < 0) {
        soundEngine.playThermalDud();
        if (topRow >= this.minPrunedRow && curRow - topRow > maxClimbRows) {
          this.addFloatingText(targetC + 0.5, targetR, 'DEMASIADO ALTO · MEJORA GARFIO', undefined, '#FACC15');
        } else {
          this.addFloatingText(targetC + 0.5, targetR - 0.2, 'SIN ESPACIO LIBRE', undefined, '#F43F5E');
        }
        return false;
      }

      const o2Cost = tetherTier >= 4 ? 1 : 2;
      this.tetherCooldown = this.tetherMaxCooldown;
      if (this.oxygen > 1) this.oxygen = Math.max(1, this.oxygen - o2Cost);
      this.climbStamina = Math.max(0, this.climbStamina - staminaCost);
      this.climbStaminaDelay = Math.max(this.climbStaminaDelay, 60);
      this.isClimbing = true;
      this.isWallClinging = false;
      this.playerState = 'moving';
      this.isFallingPlayer = false;
      this.playerFallRows = 0;
      this.vy = 0;
      if (targetC !== destCol) {
        this.facing = targetC > destCol ? 1 : -1;
      } else if (targetC !== curCol) {
        this.facing = targetC > curCol ? 1 : -1;
      }
      this.targetCol = destCol;
      this.targetRow = destRow;
      this.gridCol = destCol;
      this.gridRow = destRow;
      this.setActionPose('GRAPPLE_REEL', 14);
      if (matStatus.mode === 'FRAGILE_ANCHOR') {
        targetCell.state = 'WOBBLE';
        targetCell.wobbleMax = this.getCurrentWobbleFrames(targetR);
        targetCell.wobbleTimer = Math.floor(targetCell.wobbleMax * 0.5);
      }
      this.activeTetherBeam = {
        fromX: this.px + 0.5,
        fromY: this.py - 0.5,
        toX: targetC + 0.5,
        toY: targetR + 0.2,
        kind: 'GRAPPLE',
        life: 14,
        maxLife: 14,
        color: '#38BDF8',
      };
      this.spawnParticles(targetC + 0.5, targetR + 0.2, '#38BDF8', 8);
      soundEngine.playClimb();
      this.addFloatingText(destCol + 0.5, destRow - 0.1, feedbackLabel, undefined, '#38BDF8');
      return true;
    }

    // 1. Auto Grapple-Climb / Precision Ledge Vault (skipped when forced PULL_TO_FRONT)
    const isElevatedSideLedge =
      targetR === curRow && Math.abs(targetC - curCol) === 1 && targetR - 1 >= this.minPrunedRow && this.getCell(targetR - 1, targetC).state === 'EMPTY';

    if (forcedMode === 'AUTO' && (targetR < curRow || isElevatedSideLedge)) {
      const maxClimbRows = tetherTier >= 2 ? 3 : 2;
      if (curRow - targetR > maxClimbRows) {
        soundEngine.playThermalDud();
        this.addFloatingText(targetC + 0.5, targetR, 'DEMASIADO ALTO · MEJORA GARFIO', undefined, '#FACC15');
        return false;
      }

      const o2Cost = tetherTier >= 4 ? 1 : 2;

      // Case A: Safe direct vault onto a solid ledge top if (targetR - 1, targetC) is passable
      if (
        targetC !== curCol &&
        targetR - 1 >= this.minPrunedRow &&
        isPassableForPlayer(this.getCell(targetR - 1, targetC), phasesIgniting) &&
        Math.abs(targetC - curCol) <= 2
      ) {
        const destRow = targetR - 1;
        // Verify head clearance directly above player before ascending
        if (destRow < curRow && !isPassableForPlayer(this.getCell(Math.max(0, curRow - 1), curCol), phasesIgniting)) {
          soundEngine.playThermalDud();
          this.addFloatingText(curCol + 0.5, curRow - 0.5, 'TECHO BLOQUEADO', undefined, '#F43F5E');
          return false;
        }
        this.tetherCooldown = this.tetherMaxCooldown;
        if (this.oxygen > 1) this.oxygen = Math.max(1, this.oxygen - o2Cost);
        this.climbStamina = Math.max(0, this.climbStamina - staminaCost);
        this.climbStaminaDelay = Math.max(this.climbStaminaDelay, 60);
        this.isClimbing = true;
        this.isWallClinging = false;
        this.playerState = 'moving';
        this.isFallingPlayer = false;
        this.playerFallRows = 0;
        this.vy = 0;
        this.facing = targetC > curCol ? 1 : -1;
        this.targetCol = targetC;
        this.targetRow = destRow;
        this.gridCol = targetC;
        this.gridRow = destRow;
        this.setActionPose('GRAPPLE_REEL', 14);
        if (matStatus.mode === 'FRAGILE_ANCHOR') {
          targetCell.state = 'WOBBLE';
          targetCell.wobbleMax = this.getCurrentWobbleFrames(targetR);
          targetCell.wobbleTimer = Math.floor(targetCell.wobbleMax * 0.5);
        }
        this.activeTetherBeam = {
          fromX: this.px + 0.5,
          fromY: this.py - 0.5,
          toX: targetC + 0.5,
          toY: targetR + 0.3,
          kind: 'GRAPPLE',
          life: 14,
          maxLife: 14,
          color: '#38BDF8',
        };
        this.spawnParticles(targetC + 0.5, targetR + 0.3, '#38BDF8', 8);
        soundEngine.playClimb();
        return true;
      }

      // Case B: Controlled vertical reel straight up open shaft (NEVER sideways flinging!)
      if (!isPassableForPlayer(this.getCell(Math.max(0, curRow - 1), curCol), phasesIgniting)) {
        soundEngine.playThermalDud();
        this.addFloatingText(curCol + 0.5, curRow - 0.5, 'TECHO BLOQUEADO', undefined, '#F43F5E');
        return false;
      }

      this.tetherCooldown = this.tetherMaxCooldown;
      if (this.oxygen > 1) this.oxygen = Math.max(1, this.oxygen - o2Cost);
      this.climbStamina = Math.max(0, this.climbStamina - staminaCost);
      this.climbStaminaDelay = Math.max(this.climbStaminaDelay, 60);
      this.setActionPose('GRAPPLE_REEL', 16);
      this.targetCol = curCol;
      this.gridCol = curCol;
      this.playerState = 'falling';
      this.isFallingPlayer = true;
      this.playerFallRows = 0;
      const liftRows = Math.max(1, curRow - targetR);
      this.vy = -Math.min(13.2, 9.2 + liftRows * 1.4);
      if (matStatus.mode === 'FRAGILE_ANCHOR') {
        targetCell.state = 'WOBBLE';
        targetCell.wobbleMax = this.getCurrentWobbleFrames(targetR);
        targetCell.wobbleTimer = Math.floor(targetCell.wobbleMax * 0.5);
      }
      this.activeTetherBeam = {
        fromX: this.px + 0.5,
        fromY: this.py - 0.5,
        toX: targetC + 0.5,
        toY: targetR + 0.9,
        kind: 'GRAPPLE',
        life: 16,
        maxLife: 16,
        color: '#38BDF8',
      };
      this.spawnParticles(targetC + 0.5, targetR + 0.9, '#38BDF8', 8);
      soundEngine.playClimb();
      return true;
    }

    // 2. Extraction / Bidirectional Pull-To-Front (zero self-flinging, zero free stats!)
    const canExtractKind =
      isSwappableKind(targetCell.kind) ||
      (tetherTier >= 5 && targetCell.kind === 'SLAG');
    if (
      !canExtractKind ||
      targetCell.kind === 'RIVET' ||
      targetCell.kind === 'MONOLITH' ||
      targetCell.kind === 'BEDROCK' ||
      targetCell.kind === 'ELEVATOR_GATE'
    ) {
      soundEngine.playThermalDud();
      this.addFloatingText(targetC + 0.5, targetR - 0.2, 'BLOQUE INAMOVIBLE', undefined, '#94A3B8');
      return false;
    }

    let destR = -1;
    let destC = -1;

    if (forcedMode === 'PULL_TO_FRONT') {
      const dirFromPlayer = targetC !== curCol ? Math.sign(targetC - curCol) : this.facing || 1;
      const frontC = curCol + dirFromPlayer;
      const pullCandidates: [number, number][] = [];
      if (frontC >= 0 && frontC < GRID_COLS) {
        pullCandidates.push([curRow, frontC]);
        pullCandidates.push([curRow + 1, frontC]);
      }
      const stepC = targetC === curCol ? 0 : Math.sign(curCol - targetC);
      const stepR = stepC === 0 ? Math.sign(curRow - targetR) : 0;
      if (stepC !== 0 || stepR !== 0) {
        pullCandidates.push([targetR + stepR, targetC + stepC]);
      }
      for (const side of [this.facing, (this.facing * -1) as -1 | 1]) {
        pullCandidates.push([targetR, targetC + side]);
      }
      for (const [cr, cc] of pullCandidates) {
        if (cr === curRow && cc === curCol) continue;
        if (cr === targetR && cc === targetC) continue;
        if (cc < 0 || cc >= GRID_COLS || cr < this.minPrunedRow) continue;
        if (this.getCell(cr, cc).state === 'EMPTY') {
          destR = cr;
          destC = cc;
          break;
        }
      }
    } else if (targetR === curRow + 1 && targetC === curCol) {
      // Extracting block directly below feet into a strictly EMPTY adjacent pocket (NEVER into player's tile!)
      const sideA = Math.max(0, Math.min(GRID_COLS - 1, curCol + this.facing));
      const sideB = Math.max(0, Math.min(GRID_COLS - 1, curCol - this.facing));
      const candidates: [number, number][] = [
        [curRow, sideA],
        [curRow, sideB],
        [curRow + 1, sideA],
        [curRow + 1, sideB],
      ];
      for (const [cr, cc] of candidates) {
        if (cr === curRow && cc === curCol) continue;
        if (cc < 0 || cc >= GRID_COLS || cr < this.minPrunedRow) continue;
        if (this.getCell(cr, cc).state === 'EMPTY') {
          destR = cr;
          destC = cc;
          break;
        }
      }
    } else {
      // Distant block 1-step pull toward an EMPTY cell (NEVER into player's own tile!)
      const stepC = targetC === curCol ? 0 : Math.sign(curCol - targetC);
      const stepR = stepC === 0 ? Math.sign(curRow - targetR) : 0;
      const candR = targetR + stepR;
      const candC = targetC + stepC;
      if (candC >= 0 && candC < GRID_COLS && candR >= this.minPrunedRow) {
        if (!(candR === curRow && candC === curCol) && this.getCell(candR, candC).state === 'EMPTY') {
          destR = candR;
          destC = candC;
        } else {
          // If direct vector points onto player tile, extract laterally to an adjacent empty tile instead
          for (const side of [this.facing, (this.facing * -1) as -1 | 1]) {
            const altC = targetC + side;
            if (altC >= 0 && altC < GRID_COLS && !(targetR === curRow && altC === curCol) && this.getCell(targetR, altC).state === 'EMPTY') {
              destR = targetR;
              destC = altC;
              break;
            }
          }
        }
      }
    }

    if (destR < 0 || destC < 0) {
      soundEngine.playThermalDud();
      this.addFloatingText(targetC + 0.5, targetR - 0.2, 'SIN HUECO LIBRE', undefined, '#94A3B8');
      return false;
    }

    this.tetherCooldown = this.tetherMaxCooldown;
    const o2Cost = tetherTier >= 4 ? 1 : 2;
    if (this.oxygen > 1) this.oxygen = Math.max(1, this.oxygen - o2Cost);
    this.climbStamina = Math.max(0, this.climbStamina - staminaCost);
    this.climbStaminaDelay = Math.max(this.climbStaminaDelay, 60);
    this.performSwap(targetR, targetC, destR, destC, true);
    this.setActionPose('TETHER_CAST', 12);
    const beamColor = forcedMode === 'PULL_TO_FRONT' ? '#FACC15' : '#A3E635';
    this.activeTetherBeam = {
      fromX: this.px + 0.5,
      fromY: this.py - 0.5,
      toX: destC + 0.5,
      toY: destR + 0.5,
      kind: 'PULL',
      life: 14,
      maxLife: 14,
      color: beamColor,
    };
    this.checkImmediatePlayerFall();
    this.addFloatingText(destC + 0.5, destR - 0.2, forcedMode === 'PULL_TO_FRONT' ? 'BLOQUE ATRAÍDO' : 'EXTRAÍDO', undefined, beamColor);
    this.playerActionsInRun++;
    return true;
  }

  public getSwapPair(pRow: number, pCol: number, dir: -1 | 1): { r1: number; c1: number; r2: number; c2: number } | null {
    const [dr, dc] = this.getAimOffset();
    let r1 = pRow + dr;
    let c1 = pCol + dc;

    const reach = this.getSwapReach();
    if (reach >= 2 && this.getCell(r1, c1).state === 'EMPTY') {
      const extR = r1 + dr;
      const extC = c1 + dc;
      if (extC >= 0 && extC < GRID_COLS && extR >= 0 && this.getCell(extR, extC).state !== 'EMPTY') {
        r1 = extR;
        c1 = extC;
      }
    }

    let r2 = r1;
    let c2 = c1;
    if (this.aimDir === 'DOWN' || this.aimDir === 'UP') {
      c2 = c1 + dir;
      if (reach >= 2 && c2 >= 0 && c2 < GRID_COLS) {
        const mid = this.getCell(r1, c2);
        if (mid.kind === 'RIVET' || mid.kind === 'MONOLITH') {
          c2 = c1 + dir * 2;
        }
      }
    } else {
      // Aiming left/right wall: dir -1 = up, dir +1 = down
      r2 = r1 + dir;
    }

    if (c1 < 0 || c1 >= GRID_COLS || c2 < 0 || c2 >= GRID_COLS || r1 < 0 || r2 < 0) return null;
    return { r1, c1, r2, c2 };
  }

  private tryPlayerSwap(pRow: number, pCol: number, dir: -1 | 1): boolean {
    const pair = this.getSwapPair(pRow, pCol, dir);
    if (!pair) return false;
    const { r1, c1, r2, c2 } = pair;
    const cell1 = this.getCell(r1, c1);
    const cell2 = this.getCell(r2, c2);

    if (cell1.state === 'EMPTY' && cell2.state === 'EMPTY') return false;
    if (cell1.state === 'IGNITING' || cell2.state === 'IGNITING' || cell1.state === 'DETONATING' || cell2.state === 'DETONATING') {
      return false;
    }
    if (!isSwappableKind(cell1.kind) || !isSwappableKind(cell2.kind)) {
      soundEngine.playThermalDud();
      return false;
    }

    this.performSwap(r1, c1, r2, c2);
    this.playerActionsInRun++;
    return true;
  }

  private performSwap(r1: number, c1: number, r2: number, c2: number, silentStats = false): void {
    const cell1 = this.getCell(r1, c1);
    const cell2 = this.getCell(r2, c2);
    const stratum = this.getStratumForRow(r1);
    const col1 = cell1.color >= 0 ? stratum.blockColors[cell1.color] : '#38BDF8';
    const col2 = cell2.color >= 0 ? stratum.blockColors[cell2.color] : '#38BDF8';

    // Swap positions in grid
    const next1 = { ...cell2, fallOffset: 0, fallDistance: 0 };
    const next2 = { ...cell1, fallOffset: 0, fallDistance: 0 };

    if (next1.state !== 'EMPTY') {
      next1.swapFromCol = c2;
      next1.swapFromRow = r2;
      next1.swapProgress = 0;
      next1.state = 'SWAPPING';
    }
    if (next2.state !== 'EMPTY') {
      next2.swapFromCol = c1;
      next2.swapFromRow = r1;
      next2.swapProgress = 0;
      next2.state = 'SWAPPING';
    }

    this.setCell(r1, c1, next1);
    this.setCell(r2, c2, next2);
    this.clearCoyoteCrushIfAt(r1, c1);
    this.clearCoyoteCrushIfAt(r2, c2);

    this.setActionPose('SWAP_CAST', 8);
    this.activityPulseFrames = 90;
    this.lastSwapFrame = this.frameCount;
    this.fx.spawnSwapTrail(r1, c1, r2, c2, col1, col2);
    this.fx.spawnLight((c1 + c2 + 1) * 0.5, (r1 + r2 + 1) * 0.5, 2.2, '#38BDF8', 10, 0.34);
    this.swapCooldown = this.overdriveTimer > 0 || this.hasModuleMk2('QUA_REACH') ? 0 : 2;
    soundEngine.playSwap(c1);
    soundEngine.pulseActivity(0.14);
    if (!silentStats) {
      this.addResonance(
        this.hasModule('QUA_RESONANCE') ? (this.hasModuleMk2('QUA_RESONANCE') ? 4.5 : 2.6) : 1.0
      );
      if (this.hasModule('QUA_RESONANCE')) {
        this.addOverdrive(this.hasModuleMk2('QUA_RESONANCE') ? 3 : 2);
      }
      this.addStyle('SWAP', 12);
    }
    if (this.getSynergyTier('CUANTICO') >= 2 && this.frameCount % 8 === 0) {
      for (let qr = Math.max(this.minPrunedRow, r1 - 3); qr <= r1 + 3; qr++) {
        for (let qc = 0; qc < GRID_COLS; qc++) {
          const o = this.getCell(qr, qc);
          if (o.kind === 'OXYGEN' && o.state === 'SOLID') {
            this.collectOxygenCapsule(qr, qc);
            qr = r1 + 99;
            break;
          }
        }
      }
    }
    this.squashX = 1.12;
    this.squashY = 0.9;

    if (this.config.chassis === 'MKIV_METRONOMO') {
      if (soundEngine.isOnBeat()) {
        this.metronomeOnBeatFlash = 14;
        this.lastActionOnBeat = true;
        if (this.frameCount - this.lyraLastBeatHealFrame >= 28) {
          this.lyraLastBeatHealFrame = this.frameCount;
          this.oxygen = Math.min(this.maxOxygen, this.oxygen + 0.35);
        }
        this.addStyle('BEAT', 18);
      } else {
        this.lastActionOnBeat = false;
      }
    }

    // Disarm armed/dormant Shock Mines when safely swapped!
    if (next1.kind === 'SHOCK_MINE' || next2.kind === 'SHOCK_MINE') {
      if (next1.kind === 'SHOCK_MINE') this.disarmShockMine(r1, c1);
      if (next2.kind === 'SHOCK_MINE') this.disarmShockMine(r2, c2);
    }

    // REL_ALCHEMIST_RING: every 20 swaps transmutes adjacent Slag into Geode
    if (this.hasRelic('REL_ALCHEMIST_RING')) {
      this.swapTransmuteCounter++;
      if (this.swapTransmuteCounter >= 20) {
        this.swapTransmuteCounter = 0;
        outer: for (let sr = r1 - 2; sr <= r1 + 2; sr++) {
          for (let sc = 0; sc < GRID_COLS; sc++) {
            const scell = this.getCell(sr, sc);
            if (scell.kind === 'SLAG') {
              scell.kind = 'GEODE';
              scell.hp = 1;
              this.addFloatingText(sc + 0.5, sr, 'TRANSMUTACIÓN ALQUÍMICA', 'ESCORIA → GEODA', '#FB7185');
              break outer;
            }
          }
        }
      }
    }

    // Secret Phase Key Check: swapped into rightmost column 8 in Stratum I
    if (
      (next1.kind === 'PHASE_KEY' && c1 === GRID_COLS - 1) ||
      (next2.kind === 'PHASE_KEY' && c2 === GRID_COLS - 1)
    ) {
      const keyR = next1.kind === 'PHASE_KEY' ? r1 : r2;
      this.setCell(keyR, GRID_COLS - 1, makeEmptyCell());
      this.hasAlphaFragment = true;
      this.discoveredCodex.add('SECRET_PHASE_KEY');
      this.addFloatingText(GRID_COLS - 1, keyR, 'FRAGMENTO ALFA OBTENIDO', 'SECRETO DESPERTADO', '#FFFFFF');
      soundEngine.playSeismicSeal();
    }

    // Eco de Permuta (QUA_ECHO): if two same-color blocks sandwich a different block
    if (this.hasModule('QUA_ECHO')) {
      this.checkEchoSwap(r1, c1);
      this.checkEchoSwap(r2, c2);
    }
  }

  private checkEchoSwap(r: number, c: number): void {
    const center = this.getCell(r, c);
    if (center.state === 'EMPTY' || center.color < 0) return;
    // Check c-2 and c having same color with different c-1
    if (c >= 2) {
      const left2 = this.getCell(r, c - 2);
      const mid = this.getCell(r, c - 1);
      if (left2.color === center.color && mid.state !== 'EMPTY' && mid.color !== center.color && mid.kind !== 'RIVET') {
        this.setCell(r, c - 1, makeEmptyCell());
        this.spawnParticles(c - 0.5, r + 0.5, '#C084FC', 10);
      }
    }
    if (c <= GRID_COLS - 3) {
      const right2 = this.getCell(r, c + 2);
      const mid = this.getCell(r, c + 1);
      if (right2.color === center.color && mid.state !== 'EMPTY' && mid.color !== center.color && mid.kind !== 'RIVET') {
        this.setCell(r, c + 1, makeEmptyCell());
        this.spawnParticles(c + 1.5, r + 0.5, '#C084FC', 10);
      }
    }
  }

  private executeKineticParry(dir: -1 | 1): boolean {
    if (!this.coyoteCrushCellPos) return false;
    const { r, c } = this.coyoteCrushCellPos;
    const aggressor = this.getCell(r, c);
    if (aggressor.state === 'EMPTY') return false;
    if (this.countStackedFallingMassAbove(r, c) >= 2) return false;

    const targetCol = c + dir;
    if (targetCol < 0 || targetCol >= GRID_COLS) return false;
    const sideCell = this.getCell(r, targetCol);
    if (sideCell.kind === 'RIVET' || sideCell.kind === 'MONOLITH') return false;

    // Clean column swap!
    this.setCell(r, targetCol, { ...aggressor, state: 'SOLID', fallOffset: 0, fallDistance: 0 });
    this.setCell(r, c, { ...sideCell });

    this.coyoteCrushTimer = 0;
    this.coyoteCrushCellPos = null;
    this.parries++;
    this.playerActionsInRun++;
    this.discoveredCodex.add('MECH_PARRY');
    this.unlockLoreFragment('LORE_06_PARRY');

    // Hitstop + Pure White Flash + Sub-bass + Parry Slash!
    this.hitstopFrames = 4;
    this.whiteFlashFrames = 2;
    this.chromaFlashFrames = 2;
    this.triggerCinematicMoment('CONTRAATAQUE PERFECTO', 'CORTE CINÉTICO', '#FACC15', 0.42, 0.06, 4, 0);
    this.addCamTrauma(0.55);
    this.camKickX = dir * 3.5;
    this.setActionPose('PARRY_SLASH', 14);
    this.fx.spawnParrySlash(targetCol + 0.5, r + 0.5, dir);
    this.fx.spawnLight(targetCol + 0.5, r + 0.5, 3.2, '#38BDF8', 16, 0.48);
    this.fx.applyShockwaveToParticles(targetCol + 0.5, r + 0.5, 4.2, 3.8);
    this.triggerShake(6, 8);
    this.enemies.tryParryAroundPlayer(this.px, this.py, 2.4, dir, {
      onEnemyKilled: (kEnt) => {
        const spec = ENEMY_SPECS[kEnt.species];
        this.addIsotopes(spec.isoReward);
        this.addMaterial(spec.matDrop, 1);
      },
      onText: (x, y, t, s, col) => this.addFloatingText(x, y, t, s, col || '#FACC15'),
    });
    this.addOverdrive(35);
    this.addStyle('PARRY', 75);
    this.awardSkillXp(40);
    soundEngine.playParry();
    soundEngine.pulseActivity(0.38);

    // Parry damages Pendulum OR Crystal-lance Warden directly!
    if (this.activeGuardian && (this.activeGuardian.id === 'PENDULUM' || aggressor.kind === 'CRYSTAL')) {
      this.damageGuardian(1);
    }

    // Oxygen & Shield bonuses
    let o2Gain = this.hasOvercharge('OC_ANAEROBIC') ? 25 : 8;
    if (this.hasModuleMk2('BAL_COUNTER')) o2Gain += 15;
    this.oxygen = Math.min(this.maxOxygen, this.oxygen + o2Gain);
    this.invulnTimer = Math.max(this.invulnTimer, 6);
    this.swapCooldown = 0;

    if (this.hasRelic('REL_PARRY_LENS')) {
      this.addIsotopes(12);
    }

    if (this.hasModuleMk2('QUA_FLUX') && this.parries % 4 === 0) {
      this.kineticShields++;
    }

    // Contraataque Sísmico (BAL_COUNTER): push row laterally outward away from player!
    if (this.hasModule('BAL_COUNTER')) {
      for (let col = 1; col < c; col++) {
        const cell = this.getCell(r, col);
        if (cell.state !== 'EMPTY' && isSwappableKind(cell.kind) && this.getCell(r, col - 1).state === 'EMPTY') {
          this.setCell(r, col - 1, { ...cell, swapFromCol: col, swapFromRow: r, swapProgress: 0, state: 'SWAPPING' });
          this.setCell(r, col, makeEmptyCell());
        }
      }
      for (let col = GRID_COLS - 2; col > c; col--) {
        const cell = this.getCell(r, col);
        if (cell.state !== 'EMPTY' && isSwappableKind(cell.kind) && this.getCell(r, col + 1).state === 'EMPTY') {
          this.setCell(r, col + 1, { ...cell, swapFromCol: col, swapFromRow: r, swapProgress: 0, state: 'SWAPPING' });
          this.setCell(r, col, makeEmptyCell());
        }
      }
      this.fx.spawnBlastWave({
        x: c + 0.5,
        y: r + 0.5,
        radius: 0.4,
        maxRadius: 4.5,
        life: 12,
        maxLife: 12,
        color: '#4AC6E8',
        isHorizontalWave: true,
      });
      if (this.hasModuleMk2('BAL_COUNTER')) {
        for (let col = 0; col < GRID_COLS; col++) {
          const cell = this.getCell(r, col);
          if (cell.kind === 'SLAG') {
            this.breakSlag(r, col);
          }
        }
      }
    }

    // Push Stratum VI ceiling up!
    if (this.inStratum6) {
      this.stratum6CeilingRow -= 6;
    }

    // Damage Pendulum Guardian if active!
    if (this.activeGuardian?.id === 'PENDULUM') {
      this.damageGuardian(1);
    }

    // Duel counter garbage send!
    if (this.config.mode === 'DUEL' && aggressor.isGarbage && this.config.onGarbageSend) {
      this.config.onGarbageSend(2);
    }

    this.addFloatingText(targetCol + 0.5, r, 'CORTE CINÉTICO!', `+${o2Gain}% O₂`, '#FFFFFF');
    this.spawnParticles(targetCol + 0.5, r + 0.5, '#FFFFFF', 22);

    this.recomputeClustersAndSupport();
    // If moved block completes 4+, ignite directly at x2!
    this.checkIgnitions(2);
    return true;
  }

  private handlePlayerCrushed(): void {
    if (this.invulnTimer > 0) return;
    const clearImpactingFallback = () => {
      const pr = Math.floor(this.py - 0.45);
      const pc = Math.max(0, Math.min(GRID_COLS - 1, Math.round(this.px)));
      for (const rr of [pr - 1, pr]) {
        const blk = this.getCell(rr, pc);
        if (this.isLethalFallingBlock(blk)) {
          this.setCell(rr, pc, makeEmptyCell());
          this.fx.spawnBlockShatter(rr, pc, '#38BDF8', blk.kind || 'SOLID', 2);
        }
      }
      this.recomputeClustersAndSupport();
    };
    const armorShockwave = () => {
      if (this.getRigUpgrades().armorTier >= 3) {
        const cr = Math.max(0, this.gridRow);
        const cc = Math.max(0, Math.min(GRID_COLS - 1, this.gridCol));
        this.triggerBlastArea(cr, cc, 1, false);
        this.recomputeClustersAndSupport();
      }
    };
    if (this.anvilShieldAvailable) {
      this.anvilShieldAvailable = false;
      this.invulnTimer = 45;
      clearImpactingFallback();
      armorShockwave();
      this.addFloatingText(this.px + 0.5, this.py - 1, 'BLINDAJE YUNQUE', 'IMPACTO ABSORBIDO', '#F59E0B');
      soundEngine.playParry();
      return;
    }
    if (this.kineticShields > 0) {
      this.kineticShields--;
      this.invulnTimer = 45;
      clearImpactingFallback();
      armorShockwave();
      this.addFloatingText(this.px + 0.5, this.py - 1, 'ESCUDO CINÉTICO', 'IMPACTO ABSORBIDO', '#38BDF8');
      soundEngine.playParry();
      return;
    }
    this.triggerDeath('APLASTAMIENTO');
  }

  private updateCells(slamHeld: boolean): void {
    const startR = Math.max(this.minPrunedRow, Math.floor(this.py) - 18);
    const endR = Math.floor(this.py) + 22;

    // 1. Update SWAPPING transitions (4 frames) & decay hitFlash / landBounce / bounceAnim
    const pRowPre = Math.floor(this.py - 0.45);
    const pColPre = Math.round(this.px);
    let anySwapFinished = false;
    for (let r = startR; r <= endR; r++) {
      const row = this.grid.get(r);
      if (!row) continue;
      for (let c = 0; c < GRID_COLS; c++) {
        const cell = row[c];
        if (cell.hitFlash && cell.hitFlash > 0) cell.hitFlash--;
        if (cell.bounceAnim && cell.bounceAnim > 0) cell.bounceAnim--;
        if (cell.landBounce && cell.landBounce > 0) {
          cell.landBounce *= 0.78;
          if (cell.landBounce < 0.03) cell.landBounce = 0;
        }
        if (cell.state === 'SWAPPING') {
          cell.swapProgress += 1 / SWAP_DURATION_FRAMES;
          if (cell.swapProgress >= 1) {
            cell.swapProgress = 0;
            cell.state = cell.wobbleTimer > 0 ? 'WOBBLE' : 'SOLID';
            anySwapFinished = true;
          }
        }
        // SHOCK_MINE arming & detonation countdown when player approaches within Manhattan dist 2
        if (cell.kind === 'SHOCK_MINE' && cell.state === 'SOLID') {
          const dist = Math.abs(r - pRowPre) + Math.abs(c - pColPre);
          if (!cell.mineArmed && dist <= 2) {
            cell.mineArmed = true;
            cell.mineTimer = 72;
            soundEngine.playMineBeep();
          } else if (cell.mineArmed && cell.mineTimer !== undefined) {
            cell.mineTimer--;
            if (cell.mineTimer === 48 || cell.mineTimer === 24 || cell.mineTimer === 10) {
              soundEngine.playMineBeep();
            }
            if (cell.mineTimer <= 0) {
              this.setCell(r, c, makeEmptyCell());
              soundEngine.playMineZap();
              this.fx.spawnShockArc(Math.max(0.5, c - 1.5), r + 0.5, Math.min(GRID_COLS - 0.5, c + 2.5), r + 0.5, '#E11D48');
              const immuneToMine =
                this.invulnTimer > 0 ||
                this.overdriveTimer > 0 ||
                this.hasRelic('REL_ACID_PLATING') ||
                this.getRigUpgrades().armorTier >= 5;
              if (!immuneToMine && Math.abs(r - pRowPre) <= 1 && Math.abs(c - pColPre) <= 2) {
                if (this.kineticShields > 0) {
                  this.kineticShields--;
                  this.addFloatingText(this.px + 0.5, this.py - 1, 'ESCUDO VS MINA', undefined, '#38BDF8');
                } else {
                  this.oxygen = Math.max(0, this.oxygen - 12);
                  this.triggerShake(4.5, 8);
                  this.addFloatingText(this.px + 0.5, this.py - 1, 'DESCARGA -12% O₂', undefined, '#E11D48');
                }
              }
              anySwapFinished = true;
            }
          }
        }
        // GRAV_WELL physical vortex pull on debris/isotopes + O2 pods
        if (cell.kind === 'GRAV_WELL' && cell.state === 'SOLID') {
          if (this.frameCount % 2 === 0) {
            this.fx.applyGravityWellPull(c + 0.5, r + 0.5, 4.2);
          }
          if (this.frameCount % 12 === 0) {
            const pullR = this.hasModule('QUA_GRAV_INVERT') ? 3 : 1;
            const movedO2 = new Set<number>();
            for (let gc = Math.max(0, c - pullR); gc <= Math.min(GRID_COLS - 1, c + pullR); gc++) {
              if (gc === c) continue;
              const nb = this.getCell(r, gc);
              if (nb.kind === 'OXYGEN' && nb.state === 'SOLID' && !movedO2.has(nb.id)) {
                const step = gc < c ? 1 : -1;
                if (this.getCell(r, gc + step).state === 'EMPTY') {
                  movedO2.add(nb.id);
                  this.setCell(r, gc + step, { ...nb, fallOffset: 0, fallDistance: 0 });
                  this.setCell(r, gc, makeEmptyCell());
                }
              }
            }
          }
        }
      }
    }

    if (anySwapFinished) {
      this.recomputeClustersAndSupport();
      this.checkIgnitions();
    }

    // 2. Update CRYSTAL break timers (0.4s = 24 frames when weight rests on them)
    for (let r = startR; r <= endR; r++) {
      const row = this.grid.get(r);
      if (!row) continue;
      for (let c = 0; c < GRID_COLS; c++) {
        const cell = row[c];
        if (cell.kind === 'CRYSTAL' && cell.state === 'SOLID') {
          const above = this.getCell(r - 1, c);
          if (above.state !== 'EMPTY' && (above.state === 'SOLID' || above.state === 'WOBBLE' || above.state === 'FALLING')) {
            cell.crystalTriggered = true;
          }
          if (cell.crystalTriggered) {
            cell.crystalTimer++;
            if (cell.crystalTimer >= 24) {
              this.breakCrystal(r, c, this.playerActionsInRun > 0);
              this.recomputeClustersAndSupport();
            }
          }
        }
      }
    }

    // 3. Update WOBBLE timers -> FALLING (with DDA pace scaling & stone crumbs)
    const ddaSpeed = 1 + (this.dynamicDescentSpeedMult - 1) * 0.45;
    const wobbleStep =
      (slamHeld && this.hasModule('BAL_SEISMIC_SLAM') ? (this.hasModuleMk2('BAL_SEISMIC_SLAM') ? 2.2 : 1.55) : 1) *
      ddaSpeed;
    for (let r = endR; r >= startR; r--) {
      const row = this.grid.get(r);
      if (!row) continue;
      for (let c = 0; c < GRID_COLS; c++) {
        const cell = row[c];
        if (cell.state === 'WOBBLE') {
          cell.wobbleTimer += wobbleStep;
          if (cell.wobbleTimer % 12 < 1) {
            soundEngine.playWobbleTick();
            this.fx.spawnCellularPixel(
              c + 0.2 + Math.random() * 0.6,
              r + 0.95,
              (Math.random() - 0.5) * 0.03,
              0.02 + Math.random() * 0.025,
              'SAND',
              '#A1A1AA',
              1.4,
              20
            );
          }
          if (cell.wobbleTimer >= cell.wobbleMax) {
            const phys = this.getBlockMaterialPhysics(cell.kind);
            cell.state = 'FALLING';
            cell.fallOffset = 0;
            cell.fallDistance = 0;
            cell.fallSpeed = phys.initSpeed * ddaSpeed;
            // Cohesively detach unsupported blocks stacked directly above in the same column!
            for (let ur = r - 1; ur >= startR; ur--) {
              const upCell = this.getCell(ur, c);
              if (upCell.state !== 'WOBBLE') break;
              upCell.state = 'FALLING';
              upCell.fallOffset = 0;
              upCell.fallDistance = 0;
              upCell.fallSpeed = cell.fallSpeed;
            }
          }
        }
      }
    }

    // 4. Update FALLING blocks with cohesive multi-block & material-based gravitational physics
    const hyperMult = this.hasOvercharge('OC_HYPER_GRAV') ? 1.5 : 1;
    const baseMaxFall = (slamHeld ? FALL_SPEED_SLAM : FALL_SPEED_NORMAL) * hyperMult * (1 + (this.dynamicDescentSpeedMult - 1) * 0.48);
    const baseGravity = (slamHeld ? 190 : 96) * hyperMult * this.dynamicDescentSpeedMult;
    const pRow = Math.floor(this.py - 0.45);
    const pCol = Math.round(this.px);
    const playerTop = this.py - 0.86;
    const pt = this.coopPartner && this.coopPartner.state !== 'downed' ? this.coopPartner : null;
    const ptRow = pt ? Math.max(0, Math.floor(pt.py - 0.45)) : -99;
    const ptCol = pt ? Math.max(0, Math.min(GRID_COLS - 1, Math.round(pt.px))) : -99;
    const ptTop = pt ? pt.py - 0.86 : -99;

    let anyLanded = false;
    for (let r = endR; r >= startR; r--) {
      const row = this.grid.get(r);
      if (!row) continue;
      for (let c = 0; c < GRID_COLS; c++) {
        const cell = row[c];
        if (cell.state !== 'FALLING') continue;

        // Hold crushing cell compressed against player's top shield during Coyote Crush window
        let pinnedOnOperator = false;
        if (
          this.coyoteCrushTimer > 0 &&
          this.coyoteCrushCellPos &&
          this.coyoteCrushCellPos.r === r &&
          this.coyoteCrushCellPos.c === c
        ) {
          if (pRow > r + 1 || Math.abs(this.px - c) >= 0.38 || this.py - 0.08 < r || !this.isLethalFallingBlock(cell)) {
            this.coyoteCrushTimer = 0;
            this.coyoteCrushCellPos = null;
            cell.crushWarnFrames = 0;
          } else {
            cell.fallOffset = Math.min(Math.max(0.36, cell.fallOffset || 0.55), Math.max(0.36, playerTop - r));
            cell.crushWarnFrames = this.coyoteCrushTimer;
            pinnedOnOperator = true;
          }
        }
        if (
          pt &&
          pt.coyoteTimer > 0 &&
          pt.coyoteCellPos &&
          pt.coyoteCellPos.r === r &&
          pt.coyoteCellPos.c === c
        ) {
          if (ptRow > r + 1 || Math.abs(pt.px - c) >= 0.4 || pt.py - 0.08 < r || !this.isLethalFallingBlock(cell)) {
            pt.coyoteTimer = 0;
            pt.coyoteCellPos = null;
          } else {
            cell.fallOffset = Math.min(Math.max(0.36, cell.fallOffset || 0.55), Math.max(0.36, ptTop - r));
            cell.crushWarnFrames = Math.max(cell.crushWarnFrames || 0, pt.coyoteTimer);
            pinnedOnOperator = true;
          }
        }
        if (pinnedOnOperator) continue;

        // Check if Ember ignites falling block
        const emberIdx = this.emberCells.findIndex((e) => e.r === r && e.c === c);
        if (emberIdx >= 0 && cell.kind === 'SOLID') {
          this.emberCells.splice(emberIdx, 1);
          cell.state = 'IGNITING';
          cell.fallOffset = 0;
          cell.fallDistance = 0;
          cell.crushWarnFrames = 0;
          cell.chainLevel = this.hasModuleMk2('PYRO_EMBER') ? 2 : 1;
          cell.fuseMax = IGNITE_FUSE_FRAMES[0];
          cell.fuseTimer = cell.fuseMax;
          continue;
        }

        // Player Coyote Crush collision check (strict physical overhead contact; 2+ stacked = lethal)
        if (
          c === pCol &&
          Math.abs(this.px - c) < 0.4 &&
          r === pRow - 1 &&
          cell.fallOffset > 0.35 &&
          this.coyoteCrushTimer === 0 &&
          this.invulnTimer === 0 &&
          this.getCell(r + 1, c).state === 'EMPTY' &&
          this.isLethalFallingBlock(cell)
        ) {
          const stackedMass = this.countStackedFallingMassAbove(r, c);
          if (stackedMass >= 2) {
            this.coyoteCrushTimer = 0;
            this.coyoteCrushCellPos = null;
            this.lastCrushInfo = `Derrumbe múltiple (×${stackedMass})`;
            this.triggerDeath('APLASTAMIENTO');
            return;
          }
          this.coyoteCrushTimer = this.getEffectiveParryFrames();
          this.coyoteCrushCellPos = { r, c };
          cell.crushWarnFrames = this.coyoteCrushTimer;
          soundEngine.playParryTension();
          continue;
        }

        // Partner Coyote Crush collision check (strict physical overhead contact; 2+ stacked = lethal)
        if (
          pt &&
          pt.state !== 'downed' &&
          c === ptCol &&
          Math.abs(pt.px - c) < 0.4 &&
          r === ptRow - 1 &&
          cell.fallOffset > 0.35 &&
          pt.coyoteTimer === 0 &&
          pt.invulnTimer === 0 &&
          this.getCell(r + 1, c).state === 'EMPTY' &&
          this.isLethalFallingBlock(cell)
        ) {
          const stackedMass = this.countStackedFallingMassAbove(r, c);
          if (stackedMass >= 2) {
            this.setCell(r, c, makeEmptyCell());
            this.recomputeClustersAndSupport();
            this.downPartner('APLASTAMIENTO');
            if (this.finished) return;
            continue;
          }
          pt.coyoteTimer = this.getEffectiveParryFrames();
          pt.coyoteCellPos = { r, c };
          cell.crushWarnFrames = Math.max(cell.crushWarnFrames || 0, pt.coyoteTimer);
          soundEngine.playParryTension();
          continue;
        }

        // Material-specific real gravitational acceleration
        const phys = this.getBlockMaterialPhysics(cell.kind);
        const maxFallSpd = baseMaxFall * phys.maxFallMult;
        const blockGravity = baseGravity * phys.gravMult;
        cell.fallSpeed = Math.min(maxFallSpd, (cell.fallSpeed ?? phys.initSpeed) + blockGravity * DT);
        const fallRate = cell.fallSpeed * DT;

        const below = this.getCell(r + 1, c);
        const blockedByGuardian = this.activeGuardian && r + 1 >= this.activeGuardian.arenaRow;

        if (below.state === 'EMPTY' && !blockedByGuardian) {
          cell.fallOffset += fallRate;
          let curRowIdx = r;
          let stepsMoved = 0;
          while (cell.fallOffset >= 1 && stepsMoved < 2) {
            const nextR = curRowIdx + 1;
            // Intercept fast-falling block right BEFORE stepping into player's body row!
            if (
              c === pCol &&
              Math.abs(this.px - c) < 0.4 &&
              nextR === pRow &&
              this.isLethalFallingBlock(cell) &&
              this.coyoteCrushTimer === 0 &&
              this.invulnTimer === 0
            ) {
              const stackedMass = this.countStackedFallingMassAbove(curRowIdx, c);
              if (stackedMass >= 2) {
                this.coyoteCrushTimer = 0;
                this.coyoteCrushCellPos = null;
                this.lastCrushInfo = `Derrumbe múltiple (×${stackedMass})`;
                this.triggerDeath('APLASTAMIENTO');
                return;
              }
              cell.fallOffset = 0.72;
              this.coyoteCrushTimer = this.getEffectiveParryFrames();
              this.coyoteCrushCellPos = { r: curRowIdx, c };
              cell.crushWarnFrames = this.coyoteCrushTimer;
              soundEngine.playParryTension();
              break;
            }
            if (
              pt &&
              pt.state !== 'downed' &&
              c === ptCol &&
              Math.abs(pt.px - c) < 0.4 &&
              nextR === ptRow &&
              this.isLethalFallingBlock(cell) &&
              pt.coyoteTimer === 0 &&
              pt.invulnTimer === 0
            ) {
              const stackedMass = this.countStackedFallingMassAbove(curRowIdx, c);
              if (stackedMass >= 2) {
                this.setCell(curRowIdx, c, makeEmptyCell());
                this.recomputeClustersAndSupport();
                this.downPartner('APLASTAMIENTO');
                if (this.finished) return;
                break;
              }
              cell.fallOffset = 0.72;
              pt.coyoteTimer = this.getEffectiveParryFrames();
              pt.coyoteCellPos = { r: curRowIdx, c };
              cell.crushWarnFrames = Math.max(cell.crushWarnFrames || 0, pt.coyoteTimer);
              soundEngine.playParryTension();
              break;
            }
            const targetBelow = this.getCell(nextR, c);
            if (targetBelow.state === 'EMPTY' && !(this.activeGuardian && nextR >= this.activeGuardian.arenaRow)) {
              cell.fallOffset -= 1;
              cell.fallDistance += 1;
              const movedCell: Cell = { ...cell };
              this.setCell(nextR, c, movedCell);
              this.setCell(curRowIdx, c, makeEmptyCell());

              if (this.coyoteCrushCellPos && this.coyoteCrushCellPos.r === curRowIdx && this.coyoteCrushCellPos.c === c) {
                this.coyoteCrushCellPos.r = nextR;
              }
              if (pt && pt.coyoteCellPos && pt.coyoteCellPos.r === curRowIdx && pt.coyoteCellPos.c === c) {
                pt.coyoteCellPos.r = nextR;
              }
              curRowIdx = nextR;
              stepsMoved++;

              // Check direct head impact after moving down
              if (
                c === pCol &&
                Math.abs(this.px - c) < 0.4 &&
                nextR === pRow &&
                this.isLethalFallingBlock(movedCell) &&
                this.coyoteCrushTimer === 0 &&
                this.invulnTimer === 0
              ) {
                const stackedMass = this.countStackedFallingMassAbove(nextR, c);
                if (stackedMass >= 2) {
                  this.coyoteCrushTimer = 0;
                  this.coyoteCrushCellPos = null;
                  this.lastCrushInfo = `Derrumbe múltiple (×${stackedMass})`;
                  this.triggerDeath('APLASTAMIENTO');
                  return;
                }
                this.coyoteCrushTimer = this.getEffectiveParryFrames();
                this.coyoteCrushCellPos = { r: nextR, c };
                movedCell.crushWarnFrames = this.coyoteCrushTimer;
                soundEngine.playParryTension();
                break;
              }
              if (
                pt &&
                pt.state !== 'downed' &&
                c === ptCol &&
                Math.abs(pt.px - c) < 0.4 &&
                nextR === ptRow &&
                this.isLethalFallingBlock(movedCell) &&
                pt.coyoteTimer === 0 &&
                pt.invulnTimer === 0
              ) {
                const stackedMass = this.countStackedFallingMassAbove(nextR, c);
                if (stackedMass >= 2) {
                  this.setCell(nextR, c, makeEmptyCell());
                  this.recomputeClustersAndSupport();
                  this.downPartner('APLASTAMIENTO');
                  if (this.finished) return;
                  break;
                }
                pt.coyoteTimer = this.getEffectiveParryFrames();
                pt.coyoteCellPos = { r: nextR, c };
                movedCell.crushWarnFrames = Math.max(movedCell.crushWarnFrames || 0, pt.coyoteTimer);
                soundEngine.playParryTension();
                break;
              }
            } else if (targetBelow.state === 'FALLING' && !(this.activeGuardian && nextR >= this.activeGuardian.arenaRow)) {
              const curCellRef = this.getCell(curRowIdx, c);
              curCellRef.fallOffset = Math.min(0.96, targetBelow.fallOffset);
              curCellRef.fallSpeed = Math.min(curCellRef.fallSpeed || phys.initSpeed, targetBelow.fallSpeed || phys.initSpeed);
              break;
            } else {
              const curCellRef = this.getCell(curRowIdx, c);
              curCellRef.fallOffset = 0;
              curCellRef.crushWarnFrames = 0;
              if (curCellRef.fallDistance >= 1) {
                this.spawnParticles(c + 0.5, curRowIdx + 1, '#A1A1AA', 4);
                if (curCellRef.fallDistance >= 3) this.triggerShake(2.2, 4);
              }
              curCellRef.fallSpeed = 0;
              this.clearCoyoteCrushIfAt(curRowIdx, c);
              this.clearCoyoteCrushIfAt(nextR, c);
              this.onFallingBlockImpact(curRowIdx, c, curCellRef, nextR, c, targetBelow, slamHeld);
              anyLanded = true;
              break;
            }
          }
        } else if (below.state === 'FALLING' && !blockedByGuardian) {
          cell.fallSpeed = Math.min(cell.fallSpeed, below.fallSpeed || phys.initSpeed);
          cell.fallOffset = Math.min(0.96, Math.min(cell.fallOffset + fallRate, below.fallOffset));
        } else {
          cell.fallOffset = 0;
          cell.crushWarnFrames = 0;
          if (cell.fallDistance >= 1) {
            this.spawnParticles(c + 0.5, r + 1, '#A1A1AA', 4);
            if (cell.fallDistance >= 3) this.triggerShake(2.2, 4);
          }
          cell.fallSpeed = 0;
          this.clearCoyoteCrushIfAt(r, c);
          this.clearCoyoteCrushIfAt(r + 1, c);
          this.onFallingBlockImpact(r, c, cell, r + 1, c, below, slamHeld);
          anyLanded = true;
        }
      }
    }

    if (anyLanded) {
      this.recomputeClustersAndSupport();
      this.checkIgnitions();
    }

    // 5. Update Telekinetic O2 Attraction (QUA_TELE)
    if (this.hasModule('QUA_TELE')) {
      const range = this.hasModuleMk2('QUA_TELE') ? 2 : 0;
      const movedTeleO2 = new Set<number>();
      for (let dr = -range; dr <= range; dr++) {
        const rr = pRow + dr;
        for (let c = 0; c < GRID_COLS; c++) {
          const cell = this.getCell(rr, c);
          if (cell.kind === 'OXYGEN' && cell.state === 'SOLID' && c !== pCol && !movedTeleO2.has(cell.id)) {
            const step = c < pCol ? 1 : -1;
            if (this.getCell(rr, c + step).state === 'EMPTY' && this.frameCount % 8 === 0) {
              movedTeleO2.add(cell.id);
              this.setCell(rr, c + step, { ...cell, fallOffset: 0, fallDistance: 0 });
              this.setCell(rr, c, makeEmptyCell());
            }
          }
        }
      }
    }

    // 5b. MAGNET_COIL passive electromagnetic O2 pull toward player
    if (this.frameCount % 12 === 0) {
      let hasActiveMagnetCoil = false;
      for (let mr = Math.max(this.minPrunedRow, pRow - 5); mr <= pRow + 5 && !hasActiveMagnetCoil; mr++) {
        const mRow = this.grid.get(mr);
        if (!mRow) continue;
        for (let mc = 0; mc < GRID_COLS; mc++) {
          if (mRow[mc].kind === 'MAGNET_COIL' && mRow[mc].state === 'SOLID') {
            hasActiveMagnetCoil = true;
            break;
          }
        }
      }
      if (hasActiveMagnetCoil) {
        for (let rr = Math.max(this.minPrunedRow, pRow - 3); rr <= pRow + 3; rr++) {
          for (let c = 0; c < GRID_COLS; c++) {
            const o2Cell = this.getCell(rr, c);
            if (o2Cell.kind === 'OXYGEN' && o2Cell.state === 'SOLID' && c !== pCol) {
              const step = c < pCol ? 1 : -1;
              if (this.getCell(rr, c + step).state === 'EMPTY') {
                this.setCell(rr, c + step, { ...o2Cell, fallOffset: 0, fallDistance: 0 });
                this.setCell(rr, c, makeEmptyCell());
                break;
              }
            }
          }
        }
      }
    }

    // 6. Update IGNITING fuses & DETONATING frames
    for (let r = startR; r <= endR; r++) {
      const row = this.grid.get(r);
      if (!row) continue;
      for (let c = 0; c < GRID_COLS; c++) {
        const cell = row[c];
        if (cell.state === 'IGNITING') {
          cell.fuseTimer--;
          cell.meltProgress = Math.min(1, 1 - Math.max(0, cell.fuseTimer) / Math.max(1, cell.fuseMax || 1));
          if (this.frameCount % 3 === 0) {
            const stratumMelt = this.getStratumForRow(r);
            const mCol = cell.color >= 0 ? stratumMelt.blockColors[cell.color] : '#FB923C';
            this.fx.spawnMeltDrip(r, c, mCol);
          }
          if (cell.fuseTimer <= 0) {
            cell.state = 'DETONATING';
            cell.detonateTimer = DETONATING_FRAMES;
          }
        } else if (cell.state === 'DETONATING') {
          cell.detonateTimer--;
          if (cell.detonateTimer <= 0) {
            this.resolveCellDetonation(r, c, cell);
          }
        }
      }
    }

    // 7. Update Ember residual tiles (PYRO_EMBER)
    for (let i = this.emberCells.length - 1; i >= 0; i--) {
      this.emberCells[i].timer--;
      if (this.emberCells[i].timer <= 0) {
        this.emberCells.splice(i, 1);
      }
    }
  }

  private crushObjectByFallingBlock(
    r: number,
    c: number,
    falling: Cell,
    belowR: number,
    belowC: number,
    title: string,
    subtext: string | undefined,
    burstColor: string
  ): void {
    this.setCell(belowR, belowC, makeEmptyCell());
    this.spawnParticles(belowC + 0.5, belowR + 0.5, burstColor, 10);
    this.addFloatingText(belowC + 0.5, belowR, title, subtext, '#EF4444');
    const crushedAdvance: Cell = {
      ...falling,
      fallOffset: 0,
      fallDistance: falling.fallDistance + 1,
    };
    this.setCell(r, c, makeEmptyCell());
    const underCrushed = this.getCell(belowR + 1, belowC);
    const blockedUnder = Boolean(this.activeGuardian && belowR + 1 >= this.activeGuardian.arenaRow);
    if (underCrushed.state === 'EMPTY' && !blockedUnder) {
      crushedAdvance.state = 'FALLING';
    } else {
      crushedAdvance.state = 'SOLID';
      crushedAdvance.fallDistance = 0;
      crushedAdvance.wobbleTimer = 0;
    }
    this.setCell(belowR, belowC, crushedAdvance);
  }

  private onFallingBlockImpact(
    r: number,
    c: number,
    falling: Cell,
    belowR: number,
    belowC: number,
    below: Cell,
    slamHeld: boolean
  ): void {
    const canCrushFragile = falling.kind !== 'OXYGEN' && falling.kind !== 'EXTRACTION_TUBE';

    // 1. Fragile world objects / capsules crushed by falling block are completely wiped (no collectible remnants)
    if (canCrushFragile) {
      if (below.kind === 'OXYGEN' && !this.hasModuleMk2('QUA_TELE')) {
        this.crushObjectByFallingBlock(r, c, falling, belowR, belowC, 'O₂ DESTRUIDA', undefined, '#38BDF8');
        return;
      }
      if (below.kind === 'EXTRACTION_TUBE') {
        this.crushObjectByFallingBlock(r, c, falling, belowR, belowC, 'TUBO DESTRUIDO', undefined, '#A3E635');
        return;
      }
      if (below.kind === 'TREASURE_CACHE') {
        this.crushObjectByFallingBlock(r, c, falling, belowR, belowC, 'COFRE DESTRUIDO', undefined, '#FACC15');
        return;
      }
      if (below.kind === 'ARTIFACT_POD') {
        this.crushObjectByFallingBlock(r, c, falling, belowR, belowC, 'ARTEFACTO DESTRUIDO', undefined, '#FDE047');
        return;
      }
      if (below.kind === 'GHOST_ECHO') {
        this.crushObjectByFallingBlock(r, c, falling, belowR, belowC, 'ECO DESTRUIDO', undefined, '#E5E7EB');
        return;
      }
      if (below.kind === 'BOUNCE_PAD') {
        soundEngine.playSteamHiss(belowC);
        this.fx.spawnCellularBurst(belowC + 0.5, belowR + 0.5, 'STEAM', '#BAE6FD', 10, 0.1);
        this.crushObjectByFallingBlock(r, c, falling, belowR, belowC, 'VÁLVULA DESTRUIDA', undefined, '#BAE6FD');
        return;
      }
      if (below.kind === 'BIO_SPORE') {
        if (this.playerActionsInRun > 0) this.recordMineralStats('BIO_SPORE', belowR);
        this.acidPuddles.push({ r: belowR, c: belowC, timer: 240, maxTimer: 240 });
        soundEngine.playAcidMelt(belowC);
        this.fx.spawnCellularBurst(belowC + 0.5, belowR + 0.5, 'ACID', '#4ADE80', 16, 0.14);
        this.crushObjectByFallingBlock(r, c, falling, belowR, belowC, 'ESPORA DESTRUIDA', 'BILIS CORROSIVA 4s', '#4ADE80');
        return;
      }
    }

    // 2. Martillo de Vacío (BAL_HAMMER): Slam + fell 3+ rows drills block underneath
    if (
      slamHeld &&
      this.hasModule('BAL_HAMMER') &&
      falling.kind !== 'OXYGEN' &&
      falling.fallDistance >= 3 &&
      below.kind !== 'RIVET' &&
      below.kind !== 'MONOLITH' &&
      below.state !== 'IGNITING'
    ) {
      this.setCell(belowR, belowC, makeEmptyCell());
      this.spawnParticles(belowC + 0.5, belowR + 0.5, '#4AC6E8', 8);
      if (this.hasModuleMk2('BAL_HAMMER')) {
        const below2 = this.getCell(belowR + 1, belowC);
        if (below2.state !== 'EMPTY' && below2.kind !== 'RIVET' && below2.kind !== 'MONOLITH') {
          this.setCell(belowR + 1, belowC, makeEmptyCell());
        }
      }
      falling.state = 'FALLING';
      falling.fallDistance = 0;
      return;
    }

    // 2b-bis. PYRITE_CHARGE detonates in a cross blast when crushed or after falling onto floor!
    if (
      (below.kind === 'PYRITE_CHARGE' && falling.kind !== 'OXYGEN') ||
      (falling.kind === 'PYRITE_CHARGE' && falling.fallDistance >= 1)
    ) {
      if (falling.kind === 'PYRITE_CHARGE') this.triggerPyriteCharge(r, c);
      if (below.kind === 'PYRITE_CHARGE' && this.getCell(belowR, belowC).kind === 'PYRITE_CHARGE') {
        this.triggerPyriteCharge(belowR, belowC);
      }
      return;
    }

    // 2c. GRAVEL Avalanche diagonal slide when landing on solid block (never slide onto/above player head!)
    if (falling.kind === 'GRAVEL') {
      const pRowG = Math.floor(this.py - 0.45);
      const pColG = Math.round(this.px);
      const firstDir = (r + c) % 2 === 0 ? 1 : -1;
      for (const dir of [firstDir, -firstDir] as const) {
        const sc = c + dir;
        if (sc === pColG && r + 1 >= pRowG - 3 && r + 1 <= pRowG && Math.abs(this.px - sc) < 0.75) {
          continue;
        }
        if (
          sc >= 0 &&
          sc < GRID_COLS &&
          this.getCell(r, sc).state === 'EMPTY' &&
          this.getCell(r + 1, sc).state === 'EMPTY'
        ) {
          this.setCell(r + 1, sc, { ...falling, fallOffset: 0, fallDistance: falling.fallDistance + 1, state: 'FALLING' });
          this.setCell(r, c, makeEmptyCell());
          return;
        }
      }
    }

    // BAL_AVALANCHE: falling Gravel or Crystal 3+ rows releases seismic burst
    if (
      this.hasModule('BAL_AVALANCHE') &&
      (falling.kind === 'GRAVEL' || falling.kind === 'CRYSTAL') &&
      falling.fallDistance >= 3
    ) {
      this.fx.spawnBlastWave({ x: c + 0.5, y: r + 1, radius: 0.2, maxRadius: 2.2, life: 10, maxLife: 10, color: '#F59E0B' });
      if (this.hasModuleMk2('BAL_AVALANCHE')) {
        this.score += 150;
        if (below.state === 'SOLID' && below.kind !== 'RIVET' && below.kind !== 'MONOLITH') {
          this.drillAt(belowR, belowC, false, false);
        }
      }
    }

    // 2d. Active Acid Puddle reaction: falling block landing on acid dissolves!
    if (
      falling.kind !== 'OXYGEN' &&
      falling.kind !== 'RIVET' &&
      falling.kind !== 'MONOLITH' &&
      falling.kind !== 'BREACH_SEAL' &&
      falling.kind !== 'BIFURCATION_SEAL'
    ) {
      const puddleIdx = this.acidPuddles.findIndex((p) => p.r === belowR && p.c === belowC && p.timer > 0);
      if (puddleIdx >= 0) {
        const pKind = falling.kind || 'SOLID';
        this.setCell(r, c, makeEmptyCell());
        this.acidMelts++;
        soundEngine.playAcidMelt(c);
        this.fx.spawnCellularBurst(c + 0.5, r + 0.7, 'ACID', '#4ADE80', 14, 0.12);
        this.emitDestruction(r, c, '#4ADE80', 80, pKind);
        this.addStyle('ACID_TRAP', 55);
        return;
      }
    }

    // 3. Impact on IGNITING block -> Feed or Thermal Dud!
    if (below.state === 'IGNITING' && falling.kind !== 'OXYGEN') {
      if (
        falling.kind === 'PRISM_CORE' ||
        (isColoredClusterKind(falling.kind) && falling.color === below.color)
      ) {
        // Feed the flame!
        falling.state = 'IGNITING';
        falling.fallOffset = 0;
        falling.fallDistance = 0;
        falling.chainLevel = below.chainLevel + (falling.kind === 'PRISM_CORE' ? 2 : 1);
        this.applyFuseCurve(falling);
        this.setIgnitionGroupChain(belowR, belowC, falling.chainLevel);
        soundEngine.playIgnite(falling.chainLevel);
        return;
      } else {
        // THERMAL DUD (Ahogamiento Térmico)!
        this.triggerThermalDud(r, c, falling, belowR, belowC);
        return;
      }
    }

    // Material-based dynamic impacts (Heavy crush, Viscous fluid splash, Brittle crystal shatter)
    const fPhys = this.getBlockMaterialPhysics(falling.kind);
    if (
      fPhys.crushPower >= 2 &&
      falling.fallDistance >= 2 &&
      (below.kind === 'CRYSTAL' || below.kind === 'POROUS_SPONGE' || below.kind === 'BIO_SPORE') &&
      below.state !== 'EMPTY'
    ) {
      const belowKind = below.kind;
      this.setCell(belowR, belowC, makeEmptyCell());
      this.spawnParticles(belowC + 0.5, belowR + 0.5, belowKind === 'CRYSTAL' ? '#67E8F9' : '#A3E635', 10);
      this.emitDestruction(belowR, belowC, '#CBD5E1', 25, belowKind);
      falling.state = 'FALLING';
      falling.fallSpeed = Math.max(fPhys.initSpeed, (falling.fallSpeed || fPhys.initSpeed) * 0.85);
      return;
    }

    if (falling.fallDistance >= 2 && (falling.kind === 'MAGMA_NODE' || falling.kind === 'ACID_VAT')) {
      const spillKind = falling.kind === 'MAGMA_NODE' ? F_LAVA : F_ACID;
      this.fluids.emitSplash(c + 0.5, r + 0.85, spillKind, 10);
    }

    if (falling.kind === 'CRYSTAL' && falling.fallDistance >= 3) {
      this.setCell(r, c, makeEmptyCell());
      this.addMaterial('cuarzo', 1);
      this.spawnParticles(c + 0.5, r + 0.5, '#67E8F9', 12);
      this.emitDestruction(r, c, '#67E8F9', 35, 'CRYSTAL', this.playerActionsInRun > 0);
      return;
    }

    if (falling.fallDistance >= 1) {
      falling.landBounce = Math.min(1, 0.35 + falling.fallDistance * 0.2);
      const stratum = this.getStratumForRow(r);
      const puffColor = falling.color >= 0 ? stratum.blockColors[falling.color] : '#A1A1AA';
      this.fx.spawnCellularPixel(c + 0.1, r + 0.96, -0.05, -0.02, 'SAND', puffColor, 1.5, 24);
      this.fx.spawnCellularPixel(c + 0.9, r + 0.96, 0.05, -0.02, 'SAND', puffColor, 1.5, 24);
      if (falling.fallDistance >= 2) {
        this.camKickY = Math.min(4, this.camKickY + 1.8);
      }
    }

    falling.state = 'SOLID';
    falling.fallDistance = 0;
    falling.wobbleTimer = 0;
  }

  private triggerThermalDud(r: number, c: number, falling: Cell, targetR: number, targetC: number): void {
    this.discoveredCodex.add('MECH_THERMAL_DUD');
    soundEngine.playThermalDud();

    // Check Secret Step 2: Fragmento Alfa + x3 Ignition + Conductor Thermal Dud -> Lanza de Singularidad!
    const targetCell = this.getCell(targetR, targetC);
    if (
      this.hasAlphaFragment &&
      !this.hasSingularityLance &&
      falling.kind === 'CONDUCTOR' &&
      targetCell.chainLevel >= 3
    ) {
      this.hasSingularityLance = true;
      this.addFloatingText(c + 0.5, r, 'LANZA DE SINGULARIDAD FORJADA', 'EL FONDO AGUARDA', '#FACC15');
      soundEngine.playSeismicSeal();
    }

    const volatile = this.hasModule('PAR_ALCHEMY');
    const convertToSlag = (cell: Cell) => {
      cell.state = 'SOLID';
      cell.kind = 'SLAG';
      cell.color = -1;
      cell.hp = this.getChassisDef().slagHits;
      cell.isVolatileSlag = volatile;
      cell.chainLevel = 0;
    };

    convertToSlag(falling);

    // Flood-fill all connected IGNITING cells and solidify into SLAG!
    const visited = new Set<string>();
    const queue: [number, number][] = [[targetR, targetC]];
    visited.add(`${targetR},${targetC}`);
    while (queue.length > 0) {
      const [cr, cc] = queue.shift()!;
      const cell = this.getCell(cr, cc);
      convertToSlag(cell);
      this.spawnParticles(cc + 0.5, cr + 0.5, volatile ? '#A3E635' : '#52525B', 5);

      const dirs = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];
      for (const [dr, dc] of dirs) {
        const nr = cr + dr;
        const nc = cc + dc;
        const key = `${nr},${nc}`;
        if (!visited.has(key) && nc >= 0 && nc < GRID_COLS && nr >= 0) {
          const n = this.getCell(nr, nc);
          if (n.state === 'IGNITING') {
            visited.add(key);
            queue.push([nr, nc]);
          }
        }
      }
    }

    // Ascension VIII: Thermal Dud infects adjacent solid blocks too
    if (this.config.ascension >= 8) {
      const adj = this.getCell(targetR, targetC + 1);
      if (adj.state === 'SOLID' && adj.kind === 'SOLID') convertToSlag(adj);
    }

    this.addFloatingText(
      c + 0.5,
      r,
      volatile ? 'ALQUIMIA DE ESCORIA' : 'AHOGAMIENTO TÉRMICO',
      undefined,
      volatile ? '#A3E635' : '#9CA3AF'
    );
  }

  private setIgnitionGroupChain(startR: number, startC: number, newChain: number): void {
    const visited = new Set<string>();
    const queue: [number, number][] = [[startR, startC]];
    visited.add(`${startR},${startC}`);
    while (queue.length > 0) {
      const [cr, cc] = queue.shift()!;
      const cell = this.getCell(cr, cc);
      cell.chainLevel = Math.max(cell.chainLevel, newChain);
      this.applyFuseCurve(cell);
      for (const [dr, dc] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nr = cr + dr;
        const nc = cc + dc;
        const key = `${nr},${nc}`;
        if (!visited.has(key) && nc >= 0 && nc < GRID_COLS && nr >= 0) {
          const n = this.getCell(nr, nc);
          if (n.state === 'IGNITING') {
            visited.add(key);
            queue.push([nr, nc]);
          }
        }
      }
    }
  }

  private applyFuseCurve(cell: Cell): void {
    const idx = Math.min(Math.max(0, cell.chainLevel - 1), IGNITE_FUSE_FRAMES.length - 1);
    let frames = IGNITE_FUSE_FRAMES[idx] + (this.getChassisDef().fuseBonusFrames ?? 0);
    if (this.hasModuleMk2('PYRO_DIAG')) frames += 15;
    if (this.config.chassis === 'MKIV_METRONOMO' && this.lastActionOnBeat) {
      frames += 7;
    }
    if (this.hasOvercharge('OC_RUNAWAY')) frames = Math.floor(frames * 0.5);
    cell.fuseMax = frames;
    cell.fuseTimer = frames;
  }

  public detonateConnectedGroup(startR: number, startC: number): boolean {
    if (startC < 0 || startC >= GRID_COLS || startR < this.minPrunedRow) return false;
    const seed = this.getCell(startR, startC);
    if (seed.state !== 'IGNITING') return false;
    const dirs = this.hasModule('PYRO_DIAG')
      ? [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
          [1, 1],
          [1, -1],
          [-1, 1],
          [-1, -1],
        ]
      : [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ];
    const visited = new Set<string>([`${startR},${startC}`]);
    const queue: [number, number][] = [[startR, startC]];
    let triggered = false;
    while (queue.length > 0) {
      const [cr, cc] = queue.shift()!;
      const cur = this.getCell(cr, cc);
      if (cur.state !== 'IGNITING') continue;
      cur.state = 'DETONATING';
      cur.detonateTimer = 2;
      triggered = true;
      for (const [dr, dc] of dirs) {
        const nr = cr + dr;
        const nc = cc + dc;
        const k = `${nr},${nc}`;
        if (nc >= 0 && nc < GRID_COLS && nr >= this.minPrunedRow && !visited.has(k)) {
          if (this.getCell(nr, nc).state === 'IGNITING') {
            visited.add(k);
            queue.push([nr, nc]);
          }
        }
      }
    }
    if (triggered) {
      this.playerActionsInRun++;
      soundEngine.playSwap();
    }
    return triggered;
  }

  private fractureStructuralRock(r: number, c: number, dmg: number, baseColor: number): void {
    if (c < 0 || c >= GRID_COLS || r < 0) return;
    const adj = this.getCell(r, c);
    if (adj.state === 'EMPTY' || adj.state === 'IGNITING' || adj.state === 'DETONATING') return;
    if (adj.kind === 'MONOLITH' && baseColor >= 0 && adj.monolithColor === baseColor) {
      this.setCell(r, c, makeEmptyCell());
      this.isotopes += 45;
      this.anomalyCores += 1;
      this.addFloatingText(c + 0.5, r, 'MONOLITO FRACTURADO!', '+1 NÚCLEO', '#FACC15');
      soundEngine.playSeismicSeal();
    } else if (adj.kind === 'SLAG') {
      adj.hp -= dmg;
      adj.hitFlash = 5;
      this.spawnParticles(c + 0.5, r + 0.5, '#F97316', 5);
      if (adj.hp <= 0) this.breakSlag(r, c);
    } else if (adj.kind === 'HEAVY_ORE') {
      adj.hp -= dmg;
      adj.hitFlash = 5;
      this.spawnParticles(c + 0.5, r + 0.5, '#94A3B8', 5);
      if (adj.hp <= 0) {
        this.setCell(r, c, makeEmptyCell());
        this.addMaterial('ferrita', 2);
        this.emitDestruction(r, c, '#CBD5E1', 65, 'HEAVY_ORE');
      }
    } else if (adj.kind === 'BEDROCK') {
      if (!adj.maxHp) adj.maxHp = 14;
      adj.hp -= dmg * 2;
      adj.hitFlash = 5;
      this.spawnParticles(c + 0.5, r + 0.5, '#94A3B8', 6);
      if (adj.hp <= 0) {
        this.setCell(r, c, makeEmptyCell());
        this.addMaterial('titanio', 2);
        this.emitDestruction(r, c, '#CBD5E1', 110, 'BEDROCK');
      }
    }
  }

  private forceDetonateAll(): boolean {
    const startR = Math.max(this.minPrunedRow, Math.floor(this.py) - 18);
    const endR = Math.floor(this.py) + 22;
    let triggered = false;
    for (let r = startR; r <= endR; r++) {
      const row = this.grid.get(r);
      if (!row) continue;
      for (let c = 0; c < GRID_COLS; c++) {
        if (row[c].state === 'IGNITING') {
          row[c].state = 'DETONATING';
          row[c].detonateTimer = 2;
          triggered = true;
        }
      }
    }
    if (triggered) {
      this.playerActionsInRun++;
      soundEngine.playSwap();
    }
    return triggered;
  }

  private resolveCellDetonation(r: number, c: number, cell: Cell): void {
    let chain = Math.max(1, cell.chainLevel);
    if (this.hasOvercharge('OC_RUNAWAY')) chain += 1;
    if (chain > this.maxChain) this.maxChain = chain;

    const stratum = this.getStratumForRow(r);
    const colHex = cell.color >= 0 ? stratum.blockColors[cell.color] : '#F97316';
    const baseColor = cell.color;

    // Collect full connected DETONATING / IGNITING group to resolve cleanly together
    const group: [number, number][] = [];
    const visited = new Set<string>();
    const queue: [number, number][] = [[r, c]];
    visited.add(`${r},${c}`);
    while (queue.length > 0) {
      const [cr, cc] = queue.shift()!;
      group.push([cr, cc]);
      const cur = this.getCell(cr, cc);
      if (cur.chainLevel > chain) chain = cur.chainLevel + (this.hasOvercharge('OC_RUNAWAY') ? 1 : 0);
      for (const [dr, dc] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nr = cr + dr;
        const nc = cc + dc;
        const key = `${nr},${nc}`;
        if (!visited.has(key) && nc >= 0 && nc < GRID_COLS && nr >= 0) {
          const n = this.getCell(nr, nc);
          if (n.state === 'DETONATING' || n.state === 'IGNITING') {
            visited.add(key);
            queue.push([nr, nc]);
          }
        }
      }
    }

    // Clear group cells & emit combo destruction events
    for (const [gr, gc] of group) {
      this.clearCoyoteCrushIfAt(gr, gc);
      const grpKind = this.getCell(gr, gc).kind || 'SOLID';
      this.setCell(gr, gc, makeEmptyCell());
      this.spawnParticles(gc + 0.5, gr + 0.5, colHex, 9);
      this.emitDestruction(gr, gc, colHex, 35 * chain, grpKind);
      if (this.hasModule('PYRO_EMBER') && (chain >= 2 || this.hasModuleMk2('PYRO_EMBER'))) {
        this.emberCells.push({ r: gr, c: gc, timer: this.hasModuleMk2('PYRO_EMBER') ? 210 : 150 });
      }
    }

    // Surgical Tactical Detonation: clears only the connected vein (zero area color-wipes or free shields)
    const groupSize = group.length;
    const isMass = groupSize >= 6;
    if (this.tutorialStep === 0) {
      const puzzleXp =
        Math.round(Math.pow(Math.max(1, groupSize - 2), 1.85) * 9 * Math.min(4, chain)) +
        (groupSize >= 8 ? 45 : 0);
      this.awardSkillXp(puzzleXp);
    }

    let o2Reward = groupSize >= 8 ? 10 : groupSize >= 6 ? 6 : 3;
    const novaActive = this.hasModule('PYRO_NOVA');
    const fractureDmg = groupSize >= 8 ? 2 : groupSize >= 6 ? 1 : novaActive ? (this.hasModuleMk2('PYRO_NOVA') ? 2 : 1) : 0;

    if (this.hasModule('PYRO_CATALYST') && (chain >= 2 || groupSize >= 6)) {
      o2Reward += this.hasModuleMk2('PYRO_CATALYST') ? 6 : 3;
    }

    // Trigger directly adjacent MAGMA_NODE / GAS_POCKET / PYRITE_CHARGE / thermite SLAG
    const thermite = this.hasModule('PYRO_THERMITE');
    const fracturedCoords = new Set<string>();
    for (const [gr, gc] of group) {
      this.enemies.applyChainBlast(gr, gc, groupSize >= 8 ? 2.6 : groupSize >= 6 ? 2.1 : 1.7, chain, {
        onEnemyKilled: (killedEnt) => {
          const spec = ENEMY_SPECS[killedEnt.species];
          this.addIsotopes(spec.isoReward);
          this.addMaterial(spec.matDrop, 1);
          this.spawnParticles(killedEnt.x, killedEnt.y - 0.5, spec.accentColor, 14);
        },
      });
      for (const [dr, dc] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nr = gr + dr;
        const nc = gc + dc;
        if (nc >= 0 && nc < GRID_COLS && nr >= 0) {
          const adj = this.getCell(nr, nc);
          if (adj.kind === 'MAGMA_NODE') this.triggerMagmaNode(nr, nc);
          else if (adj.kind === 'GAS_POCKET') this.triggerGasPocket(nr, nc);
          else if (adj.kind === 'PYRITE_CHARGE') this.triggerPyriteCharge(nr, nc);
          else if (thermite && adj.kind === 'SLAG') {
            this.breakSlag(nr, nc);
            if (this.hasModuleMk2('PYRO_THERMITE')) this.addOverdrive(5);
          } else if (fractureDmg > 0 && !fracturedCoords.has(`${nr},${nc}`)) {
            fracturedCoords.add(`${nr},${nc}`);
            this.fractureStructuralRock(nr, nc, fractureDmg, baseColor);
          }
        }
      }
    }

    // Overcharge: Inverse Gravity (lifts blocks above 3 rows!)
    if (this.hasOvercharge('OC_INVERSE_GRAV') && chain >= 3) {
      for (let lr = r - 6; lr <= r - 1; lr++) {
        for (let lc = Math.max(0, c - 2); lc <= Math.min(GRID_COLS - 1, c + 2); lc++) {
          const lCell = this.getCell(lr, lc);
          const dest = this.getCell(lr - 2, lc);
          if (lCell.state === 'SOLID' && lCell.kind !== 'RIVET' && dest.state === 'EMPTY') {
            this.setCell(lr - 2, lc, { ...lCell, state: 'FALLING' });
            this.setCell(lr, lc, makeEmptyCell());
          }
        }
      }
    }

    // Oxygen + Last Breath revival + Player 0.25s explosion immunity
    this.oxygen = Math.min(this.maxOxygen, this.oxygen + o2Reward);
    if (this.inLastBreath && chain >= 2) {
      this.inLastBreath = false;
      this.lastBreathTimer = 0;
      this.oxygen = Math.max(this.oxygen, 15);
      this.addFloatingText(this.px + 0.5, this.py - 1, 'ÚLTIMO ALIENTO SALVADO!', undefined, '#38BDF8');
    }

    const distToPlayer = Math.hypot(c - this.px, r - this.py);
    if (distToPlayer <= 3.5) {
      this.invulnTimer = Math.max(this.invulnTimer, 15); // 0.25s debris immunity
    }

    // Isotopes, Overdrive & Guardian Damage
    if (chain === 2) this.addIsotopes(4, true);
    else if (chain >= 3) this.addIsotopes(chain * 5, true);
    this.addOverdrive(chain * 3.5);
    if (this.activeGuardian) {
      if (this.activeGuardian.id === 'WARDEN') {
        let hit = false;
        for (const anchor of this.activeGuardian.loomAnchors) {
          if (anchor.hp > 0 && Math.abs(anchor.row - r) <= 3 && Math.abs(anchor.col - c) <= 3) {
            anchor.hp = 0;
            this.damageGuardian(1);
            hit = true;
          }
        }
        if (!hit && chain >= 2) this.damageGuardian(1);
      } else if (this.activeGuardian.id === 'LOOM' && chain >= 2) {
        for (const anchor of this.activeGuardian.loomAnchors) {
          if (anchor.hp > 0 && Math.abs(anchor.row - r) <= 3 && Math.abs(anchor.col - c) <= 3) {
            anchor.hp = 0;
            this.damageGuardian(1);
          }
        }
      } else if (this.activeGuardian.id === 'FORGE' && chain >= 2) {
        this.damageGuardian(1);
      } else if (this.activeGuardian.id === 'PENDULUM' && chain >= 3) {
        this.damageGuardian(1);
      } else if (this.activeGuardian.id === 'ARCHITECT' && chain >= 2) {
        this.damageGuardian(1);
      } else if (this.activeGuardian.id === 'CHRONOLITH') {
        let anchorHit = false;
        for (const anchor of this.activeGuardian.loomAnchors) {
          if (anchor.hp > 0 && Math.abs(anchor.row - r) <= 3 && Math.abs(anchor.col - c) <= 3) {
            anchor.hp = 0;
            this.damageGuardian(1);
            anchorHit = true;
          }
        }
        if (!anchorHit && chain >= 3) this.damageGuardian(1);
      }
    }

    // Stratum VI Living Ceiling Pushback
    if (this.inStratum6 && chain >= 3) {
      this.stratum6CeilingRow -= chain * 2.2;
    }

    // Co-op Synergy bonus when both operators clear clusters nearby!
    if (
      this.coopPartner &&
      this.coopPartner.state !== 'downed' &&
      this.p1DownedTimer === 0 &&
      Math.abs(this.py - this.coopPartner.py) <= 6.5
    ) {
      this.oxygen = Math.min(this.maxOxygen, this.oxygen + 5);
      this.coopPartner.oxygen = Math.min(this.coopPartner.maxOxygen, this.coopPartner.oxygen + 5);
      this.coopSynergyCount++;
      this.addFloatingText(c + 0.5, r - 0.3, 'SINERGIA CO-OP +5% O₂', undefined, '#22D3EE');
    }

    // Duel Garbage Attack!
    if (this.config.mode === 'DUEL' && chain >= 2 && this.config.onGarbageSend) {
      this.config.onGarbageSend(chain - 1);
    }

    // Juice: Hitstop + Shake + Camera Zoom/Chroma + Lights + Cables + Spatial Sound
    soundEngine.playDetonate(chain, c);
    soundEngine.pulseActivity(0.32 + Math.min(0.4, chain * 0.05));
    this.addResonance(Math.min(12, 3.6 * chain));
    if (chain >= 3) {
      this.triggerOperatorBanter('chain');
    }
    this.addStyle(chain >= 2 ? 'CHAIN_BLAST' : 'DETONATE', 25 * chain);
    this.checkFeverProgress('CHAIN', chain);
    this.fx.spawnLight(c + 0.5, r + 0.5, 2.5 + chain * 0.8, colHex, 16, 0.45);
    this.fx.applyShockwaveToParticles(c + 0.5, r + 0.5, 3.4 + chain * 0.5, 2.5 + chain * 0.6);

    if (this.hasModule('PYRO_SOLAR_LANCE') && chain >= 3) {
      const span = this.hasModuleMk2('PYRO_SOLAR_LANCE') ? 4 : 2;
      this.fx.spawnBlastWave({
        x: c + 0.5,
        y: r + 0.5,
        radius: 0.5,
        maxRadius: span,
        life: 14,
        maxLife: 14,
        color: '#FB923C',
        isVerticalBeam: true,
      });
      for (let sr = r + 1; sr <= r + span; sr++) {
        const sc = this.getCell(sr, c);
        if (sc.state !== 'EMPTY' && sc.kind !== 'RIVET' && sc.kind !== 'MONOLITH' && sc.kind !== 'BREACH_SEAL' && sc.kind !== 'BIFURCATION_SEAL') {
          if (sc.kind === 'SLAG' && this.hasModuleMk2('PYRO_SOLAR_LANCE')) this.breakSlag(sr, c);
          else if (sc.kind === 'ARTIFACT_POD') this.collectArtifactPod(sr, c);
          else if (sc.kind !== 'SLAG') {
            this.setCell(sr, c, makeEmptyCell());
            this.emitDestruction(sr, c, '#FB923C', 45, sc.kind || 'SOLID');
          }
        }
      }
    }

    const pyroTier = this.getSynergyTier('PIROLITICO');
    if (pyroTier >= 1) {
      // Pirolítico Synergy: detonations crack adjacent Slag & trigger nearby Gas Pockets
      for (const [dr, dc] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const adj = this.getCell(r + dr, c + dc);
        if (adj.kind === 'GAS_POCKET') this.triggerGasPocket(r + dr, c + dc);
        else if (adj.kind === 'SLAG') {
          adj.hp -= pyroTier;
          adj.hitFlash = 5;
          if (adj.hp <= 0) this.breakSlag(r + dr, c + dc);
        }
      }
      if (pyroTier >= 2 && chain >= 2) {
        this.triggerBlastArea(r, c, 1, false, -1);
      }
    }
    const paraTier = this.getSynergyTier('PARASITO');
    if (paraTier >= 1 && chain >= 3) {
      this.oxygen = Math.min(this.maxOxygen, this.oxygen + 4);
    }
    if (paraTier >= 2 && chain >= 4) {
      const emptyIdx = this.belt.findIndex((b) => b === null);
      if (emptyIdx >= 0) {
        this.belt[emptyIdx] = 'GAD_O2_CELL';
        this.addFloatingText(this.px + 0.5, this.py - 1.3, 'PARÁSITO 4+: +ARTILUGIO O₂!', undefined, '#A3E635');
      }
    }

    if (chain >= 2) {
      this.hitstopFrames = Math.min(4, chain);
      this.triggerShake(chain >= 3 ? 6 : 3.5, 9);
      this.addCamTrauma(Math.min(0.65, chain * 0.16));
      if (chain >= 3) {
        this.chromaFlashFrames = Math.max(this.chromaFlashFrames, 2);
        this.pulseCamZoom(chain >= 4 ? 0.065 : 0.04);
      }
    }
    this.blastWaves.push({
      x: c + 0.5,
      y: r + 0.5,
      radius: 0.4,
      maxRadius: 1.8 + chain * 0.85,
      life: 14,
      maxLife: 14,
      color: colHex,
    });
    this.fx.spawnCellularBurst(c + 0.5, r + 0.5, 'EMBER', colHex, 8 + chain * 4, 0.14);

    const label = chain >= 4 ? `×${chain} SUPERCRÍTICO!` : chain >= 2 ? `×${chain}` : isMass ? 'MASA' : '';
    if (label) {
      this.addFloatingText(c + 0.5, r + 0.2, label, `+${o2Reward}% O₂`, colHex);
    }

    this.recomputeClustersAndSupport();
  }

  private triggerBlastArea(centerR: number, centerC: number, radius: number, destroyRivets: boolean, colorIdx = -1): void {
    for (let dr = -radius; dr <= radius; dr++) {
      for (let dc = -radius; dc <= radius; dc++) {
        this.blastCell(centerR + dr, centerC + dc, destroyRivets, colorIdx);
      }
    }
  }

  private blastCell(r: number, c: number, destroyRivets: boolean, blastColor = -1): void {
    if (c < 0 || c >= GRID_COLS || r < 0) return;
    const cell = this.getCell(r, c);
    if (cell.state === 'EMPTY') return;
    this.clearCoyoteCrushIfAt(r, c);
    if (cell.kind === 'BREACH_SEAL' || cell.kind === 'BIFURCATION_SEAL' || cell.kind === 'OXYGEN' || cell.kind === 'ELEVATOR_GATE') return;

    if (cell.kind === 'MONOLITH') {
      if (blastColor >= 0 && cell.monolithColor === blastColor) {
        this.setCell(r, c, makeEmptyCell());
        this.isotopes += 45;
        this.anomalyCores += 1;
        this.addFloatingText(c + 0.5, r, 'MONOLITO FRACTURADO!', '+1 NÚCLEO', '#FACC15');
        soundEngine.playSeismicSeal();
      }
      return;
    }

    if (cell.kind === 'GHOST_ECHO') {
      const recoveredId = cell.echoModuleId;
      this.setCell(r, c, makeEmptyCell());
      if (recoveredId && this.modules.length < 6) {
        this.modules.push({ id: recoveredId, mk2: false });
        const def = MODULES.find((m) => m.id === recoveredId);
        this.addFloatingText(c + 0.5, r, 'ECO RECUPERADO', def?.name || recoveredId, '#E5E7EB');
      }
      return;
    }

    if (cell.kind === 'RIVET' && !destroyRivets) return;
    if (cell.kind === 'BEDROCK') {
      if (!cell.maxHp) cell.maxHp = 14;
      cell.hp -= destroyRivets ? 7 : 4;
      cell.hitFlash = 5;
      this.spawnParticles(c + 0.5, r + 0.5, '#94A3B8', 8);
      if (cell.hp <= 0) {
        this.setCell(r, c, makeEmptyCell());
        this.addMaterial('titanio', 2);
        this.emitDestruction(r, c, '#CBD5E1', 110, 'BEDROCK');
      }
      return;
    }
    if (cell.kind === 'SLAG') {
      this.breakSlag(r, c);
      return;
    }
    if (cell.kind === 'CRYSTAL') {
      this.breakCrystal(r, c);
      return;
    }
    if (cell.kind === 'GEODE') {
      this.breakGeode(r, c);
      return;
    }
    if (cell.kind === 'CRYO_VENT') {
      this.breakCryoVent(r, c);
      return;
    }
    if (cell.kind === 'MAGMA_NODE') {
      this.triggerMagmaNode(r, c);
      return;
    }
    if (cell.kind === 'GAS_POCKET') {
      this.triggerGasPocket(r, c);
      return;
    }
    if (cell.kind === 'ACID_VAT') {
      this.triggerAcidMelt(r, c);
      return;
    }
    if (cell.kind === 'GRAV_WELL') {
      this.breakGravWell(r, c);
      return;
    }
    if (cell.kind === 'SHOCK_MINE') {
      this.disarmShockMine(r, c);
      return;
    }
    if (cell.kind === 'TREASURE_CACHE') {
      this.openTreasureCache(r, c);
      return;
    }
    if (cell.kind === 'ARTIFACT_POD') {
      this.collectArtifactPod(r, c);
      return;
    }
    if (cell.kind === 'RESONANCE_VEIN') {
      this.triggerResonanceVein(r, c);
      return;
    }
    if (cell.kind === 'SUPPORT_BEAM') {
      this.breakSupportBeam(r, c);
      return;
    }
    if (cell.kind === 'PRISM_CORE') {
      this.setCell(r, c, makeEmptyCell());
      this.addOverdrive(15);
      this.addResonance(20);
      this.addIsotopes(12);
      this.emitDestruction(r, c, '#F472B6', 90, 'PRISM_CORE');
      this.fx.spawnCellularBurst(c + 0.5, r + 0.5, 'SPARK', '#F472B6', 12, 0.14);
      return;
    }
    if (cell.kind === 'PYRITE_CHARGE') {
      this.triggerPyriteCharge(r, c);
      return;
    }
    if (cell.kind === 'MAGNET_COIL') {
      this.setCell(r, c, makeEmptyCell());
      this.addMaterial('titanio', 1);
      this.addOverdrive(15);
      this.tacticalCooldown = Math.max(0, this.tacticalCooldown - Math.round(this.tacticalMaxCooldown * 0.2));
      this.emitDestruction(r, c, '#38BDF8', 75, 'MAGNET_COIL');
      this.fx.spawnCellularBurst(c + 0.5, r + 0.5, 'SPARK', '#38BDF8', 12, 0.14);
      return;
    }
    if (cell.kind === 'CRYO_SLAG') {
      this.breakCryoSlag(r, c);
      return;
    }
    if (cell.kind === 'SEISMIC_BELL') {
      this.ringSeismicBell(r, c, true);
      return;
    }
    if (cell.kind === 'BIO_SPORE') {
      this.harvestBioSpore(r, c);
      return;
    }
    if (cell.kind === 'HEAVY_ORE') {
      this.setCell(r, c, makeEmptyCell());
      this.addMaterial('ferrita', 1);
      this.emitDestruction(r, c, '#94A3B8', 60, 'HEAVY_ORE');
      this.spawnParticles(c + 0.5, r + 0.5, '#CBD5E1', 8);
      return;
    }
    if (cell.kind === 'POROUS_SPONGE') {
      this.setCell(r, c, makeEmptyCell());
      this.oxygen = Math.min(this.maxOxygen, this.oxygen + 5);
      this.emitDestruction(r, c, '#FDBA74', 35, 'POROUS_SPONGE');
      this.fx.spawnCellularBurst(c + 0.5, r + 0.5, 'CRYO', '#BAE6FD', 8, 0.11);
      return;
    }
    if (cell.state !== 'IGNITING' && cell.state !== 'DETONATING') {
      const blastKind = cell.kind || 'SOLID';
      this.setCell(r, c, makeEmptyCell());
      this.emitDestruction(r, c, '#F97316', 30, blastKind);
      this.spawnParticles(c + 0.5, r + 0.5, '#F97316', 5);
    }
  }

  private recomputeClustersAndSupport(): void {
    const startR = Math.max(this.minPrunedRow, Math.floor(this.py) - 22);
    const endR = Math.min(this.maxGeneratedRow, Math.floor(this.py) + 25);

    // Assign cluster IDs to orthogonally connected same-color SOLID/WOBBLE blocks
    let nextCluster = 1;
    const clusterCells = new Map<number, [number, number][]>();

    for (let r = startR; r <= endR; r++) {
      const row = this.grid.get(r);
      if (!row) continue;
      for (let c = 0; c < GRID_COLS; c++) {
        row[c].clusterId = 0;
        row[c].nearMatch = false;
      }
    }

    for (let r = startR; r <= endR; r++) {
      const row = this.grid.get(r);
      if (!row) continue;
      for (let c = 0; c < GRID_COLS; c++) {
        const cell = row[c];
        if (
          cell.state === 'EMPTY' ||
          cell.state === 'FALLING' ||
          cell.state === 'SWAPPING' ||
          cell.state === 'DETONATING' ||
          cell.clusterId !== 0
        ) {
          continue;
        }

        const cid = nextCluster++;
        const list: [number, number][] = [];
        const isStickyColor = isColoredClusterKind(cell.kind) && cell.state !== 'IGNITING';

        if (!isStickyColor) {
          cell.clusterId = cid;
          list.push([r, c]);
          clusterCells.set(cid, list);
          continue;
        }

        // BFS same-color sticky cluster
        const queue: [number, number][] = [[r, c]];
        cell.clusterId = cid;
        while (queue.length > 0) {
          const [cr, cc] = queue.shift()!;
          list.push([cr, cc]);
          for (const [dr, dc] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ]) {
            const nr = cr + dr;
            const nc = cc + dc;
            if (nr < startR || nr > endR || nc < 0 || nc >= GRID_COLS) continue;
            const n = this.getCell(nr, nc);
            if (
              n.clusterId === 0 &&
              (n.state === 'SOLID' || n.state === 'WOBBLE') &&
              isColoredClusterKind(n.kind) &&
              n.color === cell.color
            ) {
              n.clusterId = cid;
              queue.push([nr, nc]);
            }
          }
        }
        clusterCells.set(cid, list);
      }
    }

    // Bottom-up iterative support check
    const supportedClusters = new Set<number>();
    const isCellSupported = (r: number, c: number): boolean => {
      const cell = this.getCell(r, c);
      if (cell.state === 'EMPTY' || cell.state === 'FALLING') return false;
      if (
        cell.kind === 'RIVET' ||
        cell.kind === 'BEDROCK' ||
        cell.kind === 'SUPPORT_BEAM' ||
        cell.kind === 'MONOLITH' ||
        cell.kind === 'BREACH_SEAL' ||
        cell.kind === 'BIFURCATION_SEAL' ||
        cell.kind === 'ELEVATOR_GATE' ||
        cell.state === 'IGNITING' ||
        cell.state === 'SWAPPING'
      ) {
        return true;
      }
      if (r >= endR) return true; // rests on generated bedrock
      return supportedClusters.has(cell.clusterId);
    };

    // Sequential bottom-up fixed-point convergence across full active shaft
    let changed = true;
    let safetyPasses = 0;
    while (changed && safetyPasses < 24) {
      changed = false;
      safetyPasses++;
      for (let r = endR; r >= startR; r--) {
        for (let c = 0; c < GRID_COLS; c++) {
          const cell = this.getCell(r, c);
          if (cell.clusterId === 0 || supportedClusters.has(cell.clusterId)) continue;
          if (
            cell.kind === 'RIVET' ||
            cell.kind === 'BEDROCK' ||
            cell.kind === 'SUPPORT_BEAM' ||
            cell.kind === 'MONOLITH' ||
            cell.kind === 'BREACH_SEAL' ||
            cell.kind === 'BIFURCATION_SEAL' ||
            cell.kind === 'ELEVATOR_GATE' ||
            cell.state === 'IGNITING' ||
            cell.state === 'SWAPPING' ||
            r >= endR
          ) {
            supportedClusters.add(cell.clusterId);
            changed = true;
            continue;
          }
          if (isCellSupported(r + 1, c)) {
            supportedClusters.add(cell.clusterId);
            changed = true;
          }
        }
      }
    }

    const pRowNow = Math.floor(this.py - 0.45);
    const pColNow = Math.round(this.px);

    // Apply WOBBLE vs SOLID transitions cleanly & flag 3-cluster harmonic tension
    for (const [cid, cells] of clusterCells.entries()) {
      const hasSupport = supportedClusters.has(cid);
      const isNearMatch =
        cells.length === 3 &&
        cells.every(([rr, cc]) => {
          const k = this.getCell(rr, cc).kind;
          return isColoredClusterKind(k);
        });
      for (const [r, c] of cells) {
        const cell = this.getCell(r, c);
        cell.nearMatch = isNearMatch;
        if (cell.state === 'IGNITING' || cell.state === 'DETONATING' || cell.state === 'SWAPPING' || cell.state === 'FALLING') {
          continue;
        }
        if (hasSupport) {
          if (cell.state === 'WOBBLE') {
            cell.state = 'SOLID';
            cell.wobbleTimer = 0;
          }
        } else {
          if (cell.state === 'SOLID') {
            const phys = this.getBlockMaterialPhysics(cell.kind);
            const below = this.getCell(r + 1, c);
            const inOverheadCone = Math.abs(c - pColNow) <= 1 && r < pRowNow && pRowNow - r <= 10;
            if (!inOverheadCone && phys.wobbleMult <= 0) {
              cell.state = 'FALLING';
              cell.fallOffset = 0;
              cell.fallDistance = 0;
              cell.fallSpeed = phys.initSpeed;
            } else if (!inOverheadCone && below.state === 'FALLING') {
              cell.state = 'FALLING';
              cell.fallOffset = 0;
              cell.fallDistance = 0;
              cell.fallSpeed = below.fallSpeed ?? phys.initSpeed;
            } else {
              cell.state = 'WOBBLE';
              cell.wobbleMax = Math.max(
                inOverheadCone ? 18 : 10,
                Math.round(this.getCurrentWobbleFrames(r) * Math.max(phys.wobbleMult, inOverheadCone ? 0.48 : 0))
              );
              cell.wobbleTimer = 0;
            }
          }
        }
      }
    }
  }

  public applySequentialTerrainGravity(): void {
    this.recomputeClustersAndSupport();
    const startR = Math.max(this.minPrunedRow, Math.floor(this.py) - 20);
    const endR = Math.min(this.maxGeneratedRow - 1, Math.floor(this.py) + 24);
    const pRowNow = Math.floor(this.py - 0.45);
    const pColNow = Math.round(this.px);

    // Sequential bottom-to-top cascade for non-sticky blocks directly above empty/falling space
    // (sticky same-color SOLID/PHASE clusters retain horizontal cantilever support per GDD)
    for (let r = endR; r >= startR; r--) {
      for (let c = 0; c < GRID_COLS; c++) {
        const cell = this.getCell(r, c);
        if (cell.state !== 'SOLID') continue;
        const isSticky = isColoredClusterKind(cell.kind);
        if (isSticky) continue;
        if (
          cell.kind === 'RIVET' ||
          cell.kind === 'BEDROCK' ||
          cell.kind === 'SUPPORT_BEAM' ||
          cell.kind === 'MONOLITH' ||
          cell.kind === 'BREACH_SEAL' ||
          cell.kind === 'BIFURCATION_SEAL' ||
          cell.kind === 'ELEVATOR_GATE'
        ) continue;
        const below = this.getCell(r + 1, c);
        if (below.state === 'EMPTY' || below.state === 'FALLING') {
          const phys = this.getBlockMaterialPhysics(cell.kind);
          const inOverheadCone = Math.abs(c - pColNow) <= 1 && r < pRowNow && pRowNow - r <= 10;
          if (!inOverheadCone && (phys.wobbleMult <= 0 || below.state === 'FALLING')) {
            cell.state = 'FALLING';
            cell.fallOffset = 0;
            cell.fallDistance = 0;
            cell.fallSpeed = below.state === 'FALLING' ? (below.fallSpeed ?? phys.initSpeed) : phys.initSpeed;
          } else {
            cell.state = 'WOBBLE';
            cell.wobbleMax = Math.max(
              inOverheadCone ? 18 : 10,
              Math.round(this.getCurrentWobbleFrames(r) * Math.max(phys.wobbleMult, inOverheadCone ? 0.48 : 0))
            );
            cell.wobbleTimer = 0;
          }
        }
      }
    }
  }

  private checkIgnitions(forcedBaseChain = 1): void {
    const startR = Math.max(this.minPrunedRow, Math.floor(this.py) - 10);
    const endR = Math.min(this.maxGeneratedRow, Math.floor(this.py) + 12);
    const useDiagonal = this.hasModule('PYRO_DIAG');

    const dirs = useDiagonal
      ? [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
        [1, 1],
        [1, -1],
        [-1, 1],
        [-1, -1],
      ]
      : [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];

    const visited = new Set<string>();
    const armedKeys = new Set<string>();
    for (let r = startR; r <= endR; r++) {
      for (let c = 0; c < GRID_COLS; c++) {
        const key = `${r},${c}`;
        if (visited.has(key)) continue;
        const start = this.getCell(r, c);
        if (
          (start.state !== 'SOLID' && start.state !== 'IGNITING' && start.state !== 'WOBBLE') ||
          !isColoredClusterKind(start.kind) ||
          start.color < 0
        ) {
          continue;
        }

        const color = start.color;
        const group: [number, number][] = [];
        const prisms: [number, number][] = [];
        const conductors: [number, number][] = [];
        const queue: [number, number, number][] = [[r, c, color]];
        visited.add(key);

        let hasExistingIgniting = false;
        let maxExistingChain = 0;

        while (queue.length > 0) {
          const [cr, cc, branchColor] = queue.shift()!;
          const cur = this.getCell(cr, cc);
          if (cur.kind === 'CONDUCTOR') {
            conductors.push([cr, cc]);
          } else if (cur.kind === 'PRISM_CORE') {
            prisms.push([cr, cc]);
            if (cur.state === 'IGNITING') {
              hasExistingIgniting = true;
              maxExistingChain = Math.max(maxExistingChain, cur.chainLevel);
            }
          } else {
            group.push([cr, cc]);
            if (cur.state === 'IGNITING') {
              hasExistingIgniting = true;
              maxExistingChain = Math.max(maxExistingChain, cur.chainLevel);
            }
          }

          for (const [dr, dc] of dirs) {
            const nr = cr + dr;
            const nc = cc + dc;
            const nKey = `${nr},${nc}`;
            if (nr < startR || nr > endR || nc < 0 || nc >= GRID_COLS || visited.has(nKey)) continue;
            const n = this.getCell(nr, nc);
            if (n.state !== 'SOLID' && n.state !== 'IGNITING' && n.state !== 'WOBBLE') continue;

            // Conductor bridges same-color ignitions; PRISM_CORE bridges any color as wildcard!
            if (n.kind === 'CONDUCTOR') {
              visited.add(nKey);
              queue.push([nr, nc, branchColor]);
            } else if (n.kind === 'PRISM_CORE') {
              visited.add(nKey);
              queue.push([nr, nc, -1]);
            } else if (isColoredClusterKind(n.kind) && n.color >= 0 && (branchColor === -1 || n.color === branchColor)) {
              visited.add(nKey);
              queue.push([nr, nc, n.color]);
            }
          }
        }

        const massThreshold =
          this.hasModule('PYRO_MASS') && (color === 0 || (this.hasModuleMk2('PYRO_MASS') && color === 1)) ? 3 : 4;

        if (group.length + prisms.length >= massThreshold) {
          for (const [gr, gc] of group) armedKeys.add(`${gr},${gc}`);
          for (const [pr, pc] of prisms) armedKeys.add(`${pr},${pc}`);
          for (const [cr, cc] of conductors) armedKeys.add(`${cr},${cc}`);
          const anyUnignited =
            group.some(([gr, gc]) => this.getCell(gr, gc).state !== 'IGNITING') ||
            prisms.some(([pr, pc]) => this.getCell(pr, pc).state !== 'IGNITING');
          if (anyUnignited) {
            const prismBonus = prisms.length > 0 ? 1 : 0;
            const newChain = (hasExistingIgniting ? maxExistingChain + 1 : forcedBaseChain) + prismBonus;
            for (const [gr, gc] of group) {
              const cell = this.getCell(gr, gc);
              cell.state = 'IGNITING';
              cell.chainLevel = newChain;
              this.applyFuseCurve(cell);
            }
            for (const [pr, pc] of prisms) {
              const pCell = this.getCell(pr, pc);
              pCell.state = 'IGNITING';
              pCell.chainLevel = newChain;
              this.applyFuseCurve(pCell);
            }
            for (const [cr, cc] of conductors) {
              const cCell = this.getCell(cr, cc);
              cCell.state = 'IGNITING';
              cCell.color = color;
              cCell.chainLevel = newChain;
              this.applyFuseCurve(cCell);
            }
            soundEngine.playIgnite(newChain);
            this.addOverdrive(5 * newChain + prisms.length * 8);
            const connectedSize = group.length + prisms.length;
            const recentSwap = this.frameCount - this.lastSwapFrame <= 18;
            if (recentSwap && this.tutorialStep === 0) {
              this.addIsotopes(4, true);
              this.addStyle('SWAP_PUZZLE', 25);
              this.addFloatingText(c + 0.5, r - 0.6, 'PERMUTA TÁCTICA! +4 ISO', undefined, '#C084FC');
            } else if (!hasExistingIgniting && connectedSize >= 6 && Math.abs(r - this.py) <= 6) {
              this.addFloatingText(
                c + 0.5,
                r - 0.35,
                `IGNICIÓN ×${connectedSize}`,
                undefined,
                '#FACC15'
              );
            }
            if (prisms.length > 0) {
              this.addFloatingText(c + 0.5, r - 0.3, `PRISMA ×${newChain}!`, 'PUENTE CROMÁTICO', '#F472B6');
            }
            if (this.tutorialStep > 0) this.tutorialIgnitions++;
          }
        }
      }
    }

    // Disarm any stale IGNITING cell that no longer meets cluster mass threshold
    for (let r = startR; r <= endR; r++) {
      const row = this.grid.get(r);
      if (!row) continue;
      for (let c = 0; c < GRID_COLS; c++) {
        const cell = row[c];
        if (cell.state === 'IGNITING' && !armedKeys.has(`${r},${c}`)) {
          cell.state = 'SOLID';
          cell.chainLevel = 1;
          cell.meltProgress = 0;
        }
      }
    }
  }

  private updateOxygen(): void {
    this.oxygenStateLabel = null;
    if (this.p1DownedTimer > 0) return;
    // Pause O2 drain during Tutorial, Breach Chamber, Bifurcation, Stratum VI, or Anaerobics with active ignition
    if (this.tutorialStep > 0) return;
    if (this.inStratum6) return;
    if (this.activeBreach && !this.activeBreach.resolved && Math.abs(this.py - this.activeBreach.yRow) <= 6) return;
    if (this.activeBifurcation && !this.activeBifurcation.resolved && Math.abs(this.py - this.activeBifurcation.yRow) <= 6) return;

    if (this.oxygenFreezeTimer > 0) return;
    if (this.overdriveTimer > 0) return;

    if (this.hasOvercharge('OC_ANAEROBIC')) {
      if (this.hasAnyActiveIgnition()) return;
    }

    const stratum = this.getStratumForRow(this.depthMeters);
    let drainPerSec = stratum.oxygenDrain * Math.max(0.75, 1 - this.getRigUpgrades().tankTier * 0.04);
    const warmupMult =
      this.config.mode === 'CAMPAIGN' && this.depthMeters < 80
        ? 0.86 + (this.depthMeters / 80) * 0.14
        : 1;
    drainPerSec *= warmupMult;
    if (this.depthMeters >= 150) {
      drainPerSec *= 1 + Math.min(0.45, ((this.depthMeters - 150) / 400) * 0.35);
    }
    if (this.hasRelic('REL_CRYO_VALVE')) drainPerSec *= 0.85;
    if (this.hasOvercharge('OC_GOLD_FEVER')) drainPerSec *= 1.25;
    if (this.activeMutators.includes('LOW_O2_DRAIN')) drainPerSec *= 0.72;
    if (this.config.ascension >= 4) drainPerSec *= 1.15;
    if (this.activeHazard?.type === 'COMPACTION_WAVE' && this.activeHazard.warningTimer === 0) {
      drainPerSec *= 1.24;
    }

    // Stratum III Conductor adjacency doubles drain!
    const pRow = Math.floor(this.py - 0.01);
    const pCol = Math.round(this.px);
    for (const [dr, dc] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      if (this.getCell(pRow + dr, pCol + dc).kind === 'CONDUCTOR') {
        drainPerSec *= 1.85;
        break;
      }
    }

    if (this.isSubmergedInWater) {
      const fluidSealTier = this.getRigUpgrades().fluidSealTier || 0;
      const hydroMult =
        Math.max(0.55, 1 - fluidSealTier * 0.08) * (this.hasRelic('REL_HYDRO_MEMBRANE') ? 0.72 : 1);
      drainPerSec *= 2.85 * hydroMult;
      this.oxygenStateLabel = 'SUMERGIDO · SIN AIRE';
    } else if (this.isWallClinging) {
      const climbMult = this.getRigLevel() >= 50 ? 1.5 : 1.65;
      drainPerSec *= climbMult;
      this.oxygenStateLabel = 'ESFUERZO ESCALADA';
    }

    const pfAtmo = this.fluids.sampleAtWorld(this.px, this.py);
    if (pfAtmo.count >= 2 && pfAtmo.kind === F_MIASMA) {
      drainPerSec *= 1.6;
      if (!this.oxygenStateLabel) this.oxygenStateLabel = 'MIASMA TÓXICO';
    } else if (pfAtmo.count >= 2 && pfAtmo.kind === F_CRYO) {
      drainPerSec *= 0.78;
      if (!this.oxygenStateLabel) this.oxygenStateLabel = 'FRÍO METABÓLICO';
    } else if (!this.isSubmergedInWater && !this.isWallClinging) {
      let openSides = 0;
      for (const [dr, dc] of [
        [-1, 0],
        [0, -1],
        [0, 1],
      ]) {
        const rr = pRow + dr;
        const cc = pCol + dc;
        if (cc >= 0 && cc < GRID_COLS && rr >= 0) {
          const cAdj = this.getCell(rr, cc);
          if (cAdj.state === 'EMPTY' && this.fluids.sampleAtWorld(cc, rr + 0.5).count < 3) {
            openSides++;
          }
        }
      }
      if (openSides >= 2) {
        drainPerSec *= 0.86;
      } else if (openSides === 0 && this.depthMeters >= 1200) {
        drainPerSec *= 1.15;
        this.oxygenStateLabel = 'AIRE VICIADO';
      }
    }

    this.oxygen = Math.max(0, this.oxygen - drainPerSec * DT);
    soundEngine.setLowOxygen(this.oxygen < 25);

    if (this.oxygen <= 0) {
      if (!this.inLastBreath) {
        this.inLastBreath = true;
        this.lastBreathTimer = LAST_BREATH_FRAMES;
        this.addFloatingText(this.px + 0.5, this.py - 1.5, 'ÚLTIMO ALIENTO!', 'PROVOCA x2+ O TOMA O₂', '#EF4444');
        this.triggerOperatorBanter('lastBreath', true);
      } else {
        this.lastBreathTimer--;
        if (this.lastBreathTimer <= 0) {
          this.triggerDeath('ASFIXIA');
        }
      }
    } else {
      this.inLastBreath = false;
      this.lastBreathTimer = 0;
    }
  }

  private hasAnyActiveIgnition(): boolean {
    const startR = Math.max(this.minPrunedRow, Math.floor(this.py) - 14);
    const endR = Math.floor(this.py) + 16;
    for (let r = startR; r <= endR; r++) {
      const row = this.grid.get(r);
      if (!row) continue;
      for (let c = 0; c < GRID_COLS; c++) {
        if (row[c].state === 'IGNITING') return true;
      }
    }
    return false;
  }

  private stepFeverAndPuddles(): void {
    // Decay acid puddles
    for (let i = this.acidPuddles.length - 1; i >= 0; i--) {
      this.acidPuddles[i].timer--;
      if (this.acidPuddles[i].timer <= 0) {
        this.acidPuddles.splice(i, 1);
      }
    }

    // Active Fever Micro-Event countdown & completion check
    if (this.activeFever) {
      this.activeFever.timer--;
      if (this.activeFever.type === 'GOLD_RUSH') {
        this.activeFever.progress = this.activeFever.maxTimer - this.activeFever.timer;
      }
      if (this.activeFever.progress >= this.activeFever.target && this.activeFever.type !== 'GOLD_RUSH') {
        // Complete Fever Challenge Jackpot!
        const rewIso = 65;
        this.addIsotopes(rewIso);
        this.addMaterial(this.depthMeters >= 1500 ? 'titanio' : 'cuarzo', 2);
        this.kineticShields++;
        this.addOverdrive(35);
        this.addStyle('FEVER_CLEAR', 120);
        soundEngine.playTreasureOpen();
        this.fx.spawnLight(this.px + 0.5, this.py - 0.5, 4.0, '#FACC15', 22, 0.55);
        this.fx.addFloatingText(
          this.px + 0.5,
          this.py - 1.6,
          `¡FIEBRE SUPERADA! +${rewIso} ISO`,
          '+2 MATERIALES · +1 ESCUDO',
          '#FACC15',
          1.25
        );
        this.activeFever = null;
      } else if (this.activeFever.timer <= 0) {
        if (this.activeFever.type === 'GOLD_RUSH') {
          this.fx.addFloatingText(this.px + 0.5, this.py - 1.3, 'VETA AGOTADA', undefined, '#FBBF24');
        }
        this.activeFever = null;
      }
    }
  }

  private checkFeverProgress(kind: 'CHAIN' | 'DRILL', amount: number): void {
    if (!this.activeFever) return;
    if (this.activeFever.type === 'FLASH_CHAIN' && kind === 'CHAIN' && amount >= 2) {
      this.activeFever.progress++;
    } else if (this.activeFever.type === 'FLASH_DRILL' && kind === 'DRILL') {
      this.activeFever.progress += amount;
    } else if (this.activeFever.type === 'OVERPRESSURE' && kind === 'CHAIN' && amount >= 3) {
      this.activeFever.progress++;
    }
  }

  private maybeStartFeverEvent(curRow: number): void {
    if (
      this.activeFever ||
      this.activeGuardian ||
      this.tutorialStep > 0 ||
      this.config.mode === 'DUEL' ||
      curRow < this.nextFeverDepth
    ) {
      return;
    }
    this.nextFeverDepth = curRow + 185 + this.rng.int(0, 45);
    // Avoid overlapping Breach / Boss zone
    if (Math.abs(curRow - this.nextBreachRow) <= 18) return;

    const types: FeverEventType[] = ['GOLD_RUSH', 'FLASH_CHAIN', 'FLASH_DRILL', 'OVERPRESSURE'];
    const picked = types[(Math.floor(curRow / 180) + this.rng.int(0, 3)) % types.length];
    if (picked === 'GOLD_RUSH') {
      this.activeFever = {
        type: 'GOLD_RUSH',
        title: 'VETA MADRE DÓRADA',
        subtitle: '×1.5 Puntos e Isótopos durante 14s',
        color: '#FACC15',
        timer: 840,
        maxTimer: 840,
        progress: 0,
        target: 840,
      };
    } else if (picked === 'FLASH_CHAIN') {
      this.activeFever = {
        type: 'FLASH_CHAIN',
        title: 'RETO: DOBLE CADENA',
        subtitle: 'Detona 2 cadenas ×2+ antes que acabe',
        color: '#38BDF8',
        timer: 960,
        maxTimer: 960,
        progress: 0,
        target: 2,
      };
    } else if (picked === 'FLASH_DRILL') {
      this.activeFever = {
        type: 'FLASH_DRILL',
        title: 'FRENESÍ EXCAVADOR',
        subtitle: 'Destruye 20 bloques en 14s',
        color: '#FB923C',
        timer: 840,
        maxTimer: 840,
        progress: 0,
        target: 20,
      };
    } else {
      this.activeFever = {
        type: 'OVERPRESSURE',
        title: 'SOBREPRESIÓN CRÍTICA',
        subtitle: 'Ejecuta 1 cadena ×3+ por botín épico',
        color: '#F43F5E',
        timer: 900,
        maxTimer: 900,
        progress: 0,
        target: 1,
      };
    }
    soundEngine.playFeverStart();
    this.pulseCamZoom(0.035);
    this.fx.addFloatingText(
      4.5,
      Math.max(2, curRow - 1.5),
      `⚡ ${this.activeFever.title}`,
      this.activeFever.subtitle,
      this.activeFever.color,
      1.2
    );
  }

  private updateDepthEvents(): void {
    const curRow = Math.floor(this.py);
    this.depthMeters = Math.max(this.depthMeters, curRow);
    if (curRow > this.maxDepthReached) {
      this.maxDepthReached = curRow;
    }
    if (this.personalBestRow > 0 && !this.personalBestBroken && this.depthMeters >= this.personalBestRow) {
      this.personalBestBroken = true;
      const bonus = this.addIsotopes(15);
      this.addStyle('NEW_RECORD', 100);
      soundEngine.playBiomeTransition(this.currentStratumId);
      this.addFloatingText(
        this.px + 0.5,
        this.py - 1.4,
        '¡RÉCORD PERSONAL SUPERADO!',
        `${this.depthMeters}M · +${bonus} ISO`,
        '#FACC15',
        1.25
      );
    }
    this.maybeStartFeverEvent(curRow);

    // Steady Isotope depth extraction every 25m
    if (this.maxDepthReached >= this.lastIsotopeDepthMilestone + 25) {
      this.lastIsotopeDepthMilestone += 25;
      const gained = this.addIsotopes(3);
      this.addFloatingText(this.px + 0.5, this.py - 1.2, `+${gained} ISO`, undefined, '#FBBF24');
    }

    // Track Stratum Codex discovery & Biome Transition milestones
    const stratum = this.getStratumForRow(curRow);
    if (stratum.id !== this.currentStratumId) {
      this.currentStratumId = stratum.id;
      this.lastBiomeMilestoneRow = curRow;
      this.discoveredCodex.add(`STRATUM_${stratum.id}`);
      if (stratum.id >= 2) this.unlockLoreFragment('LORE_05_CRISTAL');
      if (stratum.id >= 3) this.unlockLoreFragment('LORE_07_CONDUCTOR');
      if (stratum.id >= 4) this.unlockLoreFragment('LORE_08_PRESION');
      if (stratum.id >= 5) this.unlockLoreFragment('LORE_09_FASE');
      if (stratum.id >= 6) this.unlockLoreFragment('LORE_10_ALABASTRO');
      if (stratum.id >= 8) this.unlockLoreFragment('LORE_35_CAMARA_CERO');
      this.lastBiomeTransition = {
        id: ++this.biomeTransitionSeq,
        milestoneDepth: stratum.depthStart || curRow,
        stratumId: stratum.id,
        name: stratum.name,
        subtitle: stratum.subtitle,
        primaryColor: stratum.blockColors[0] || '#38BDF8',
        secondaryColor: stratum.blockColors[1] || '#FACC15',
        bgColor: stratum.bg,
      };
      soundEngine.playBiomeTransition(stratum.id);
      this.triggerOperatorBanter('deep');
      this.triggerShake(4.2, 10);
      this.addFloatingText(
        4.5,
        Math.max(2, curRow - 1.5),
        `BIOMA ${stratum.name.toUpperCase()}`,
        `${stratum.subtitle.toUpperCase()} · ${stratum.depthStart}m`,
        stratum.blockColors[0] || '#FACC15'
      );
      if (this.config.mode === 'CAMPAIGN' && stratum.id >= 2 && !this.enteredStrataCinematics.has(stratum.id)) {
        this.enteredStrataCinematics.add(stratum.id);
        this.enqueueCinematic({
          id: `CINE_STRATUM_${stratum.id}_${this.config.seed}`,
          kind: 'STRATUM_THRESHOLD',
          title: stratum.name.toUpperCase(),
          subtitle: stratum.subtitle,
          lines: [
            `Cota ${curRow}m alcanzada. Presión litostática y composición térmica alteradas.`,
            `${stratum.subtitle}. Ajusta tu cadencia y reserva oxígeno para este horizonte.`,
          ],
          accentColor: stratum.blockColors[0] || '#38BDF8',
          depth: curRow,
          stratumId: stratum.id,
          chassisId: this.config.chassis,
        });
      }
    }

    if (curRow >= 400) this.unlockLoreFragment('LORE_28_REYES_MEMO');
    if (curRow >= 1600) this.unlockLoreFragment('LORE_31_CORO_PACTO');
    if (curRow >= 3200) this.unlockLoreFragment('LORE_32_DIRECTOR_OMEGA');
    if (curRow >= 350 || this.config.reconstructedFromElevator) this.unlockLoreFragment('LORE_34_BIOIMPRESION');

    // Campaign Depth Storytelling beats
    if (this.config.mode === 'CAMPAIGN' && !this.pendingStory) {
      for (const tx of STORY_TRANSMISSIONS) {
        if (tx.triggerDepth !== undefined && this.depthMeters >= tx.triggerDepth && !this.triggeredStoryIds.has(tx.id)) {
          this.presentStoryTransmission(tx);
          break;
        }
      }
    }

    // SPRINT 500m Victory!
    if (this.config.mode === 'SPRINT_500' && this.depthMeters >= 500) {
      this.triggerVictory(false);
      return;
    }

    // TRIAL non-boss-rush depth Victory!
    if (this.config.mode === 'TRIAL' && this.config.trialId && this.config.trialId !== 'BOSS_RUSH') {
      const tDef = TRIAL_DEFS.find((t) => t.id === this.config.trialId);
      if (tDef && this.depthMeters >= tDef.goalDepth) {
        this.triggerVictory(false);
        return;
      }
    }

    // Stratum VIII Cámara Cero Peak Victory (5,010m fallback after Chronolith)
    if (this.depthMeters >= 5010 && this.defeatedGuardians.has(5000)) {
      this.triggerVictory(true);
      return;
    }

    // 1. Seismic Seal every 100m
    if (curRow >= this.nextSeismicSealRow) {
      this.triggerSeismicSeal(this.nextSeismicSealRow);
      this.nextSeismicSealRow += 100;
    }

    // 2. Breach Chamber activation when approaching Breach row
    if (
      (this.config.mode === 'CAMPAIGN' || this.config.mode === 'ENDLESS') &&
      !this.activeBreach &&
      curRow >= this.nextBreachRow - 6 &&
      curRow <= this.nextBreachRow
    ) {
      this.rollBreachOptions(this.nextBreachRow);
    }

    // 3. Bifurcation activation at 615m / 1915m
    if (
      this.config.mode === 'CAMPAIGN' &&
      !this.activeBifurcation &&
      (this.nextBifurcationRow === 615 || this.nextBifurcationRow === 1915) &&
      curRow >= this.nextBifurcationRow - 6 &&
      curRow <= this.nextBifurcationRow
    ) {
      this.createBifurcationOffer(this.nextBifurcationRow);
    }

    // 4. Guardian Triggers (Campaign 600..5000m, or Boss Rush Trial 120..600m)
    if (!this.activeGuardian) {
      const bossRows: readonly number[] =
        this.config.mode === 'TRIAL' && this.config.trialId === 'BOSS_RUSH'
          ? [120, 240, 360, 480, 600]
          : this.config.mode === 'CAMPAIGN'
            ? CAMPAIGN_BOSS_ROWS
            : [];
      for (const gRow of bossRows) {
        if (!this.defeatedGuardians.has(gRow) && curRow >= gRow - 10 && curRow < gRow) {
          this.startGuardianEncounter(gRow);
          break;
        }
      }
    }

    this.updateDynamicCampaignDirector(curRow);
  }

  private updateDynamicCampaignDirector(curRow: number): void {
    if (this.directorLowO2Cooldown > 0) this.directorLowO2Cooldown--;
    if (this.directorHighStreakCooldown > 0) this.directorHighStreakCooldown--;
    if (this.config.mode === 'DUEL' || this.activeGuardian || this.pendingStory) return;

    const canPlacePocketAt = (rr: number, cc: number): boolean => {
      const ex = this.getCell(rr, cc);
      return (
        ex.kind !== 'RIVET' &&
        ex.kind !== 'MONOLITH' &&
        ex.kind !== 'BREACH_SEAL' &&
        ex.kind !== 'BIFURCATION_SEAL' &&
        ex.kind !== 'ELEVATOR_GATE' &&
        ex.kind !== 'ARTIFACT_POD' &&
        ex.kind !== 'TREASURE_CACHE'
      );
    };

    if (
      (this.config.mode === 'CAMPAIGN' || this.config.mode === 'ENDLESS') &&
      curRow >= 45 &&
      this.oxygen <= 16 &&
      this.directorLowO2Cooldown <= 0 &&
      this.directorMercyDropsUsed < 2
    ) {
      this.directorMode = 'MERCY_DROP';
      this.directorLowO2Cooldown = 1800;
      this.directorMercyDropsUsed++;
      this.generateRowsUpTo(curRow + 8);
      if (canPlacePocketAt(curRow + 5, 4)) {
        const o2 = makeEmptyCell();
        o2.state = 'SOLID';
        o2.kind = 'OXYGEN';
        o2.color = -1;
        o2.hp = 1;
        this.setCell(curRow + 5, 4, o2);
      }
      if (canPlacePocketAt(curRow + 6, 3)) {
        const spore = makeEmptyCell();
        spore.state = 'SOLID';
        spore.kind = 'BIO_SPORE';
        spore.color = -1;
        spore.hp = 1;
        this.setCell(curRow + 6, 3, spore);
      }
      if (canPlacePocketAt(curRow + 6, 5)) {
        const sponge = makeEmptyCell();
        sponge.state = 'SOLID';
        sponge.kind = 'POROUS_SPONGE';
        sponge.color = 0;
        sponge.hp = 1;
        this.setCell(curRow + 6, 5, sponge);
      }
      this.tryTriggerStoryByEvent('DIRECTOR_LOW_O2');
      this.addFloatingText(4.5, curRow + 2.2, 'DIRECTOR: CÁPSULA O₂', '+ESPORA Y PÓMEZ ABAJO', '#38BDF8', 1.1);
      return;
    }

    if (
      (this.config.mode === 'CAMPAIGN' || this.config.mode === 'ENDLESS') &&
      curRow >= 90 &&
      (this.styleRank === 'S' || this.styleRank === 'SS' || this.styleRank === 'SSS' || this.maxChain >= 3) &&
      this.directorHighStreakCooldown <= 0 &&
      this.directorApexWavesUsed < 5
    ) {
      this.directorMode = 'APEX_CHALLENGE';
      this.directorHighStreakCooldown = 2100;
      this.directorApexWavesUsed++;
      this.generateRowsUpTo(curRow + 9);
      if (canPlacePocketAt(curRow + 6, 4)) {
        const prism = makeEmptyCell();
        prism.state = 'SOLID';
        prism.kind = 'PRISM_CORE';
        prism.color = -1;
        prism.hp = 1;
        this.setCell(curRow + 6, 4, prism);
      }
      if (canPlacePocketAt(curRow + 7, 3)) {
        const bell = makeEmptyCell();
        bell.state = 'SOLID';
        bell.kind = 'SEISMIC_BELL';
        bell.color = -1;
        bell.hp = 2;
        this.setCell(curRow + 7, 3, bell);
      }
      if (canPlacePocketAt(curRow + 7, 5)) {
        const ore = makeEmptyCell();
        ore.state = 'SOLID';
        ore.kind = 'HEAVY_ORE';
        ore.color = 0;
        ore.hp = 3;
        this.setCell(curRow + 7, 5, ore);
      }
      this.tryTriggerStoryByEvent('DIRECTOR_HIGH_STREAK');
      this.addFloatingText(4.5, curRow + 2.2, 'DIRECTOR: VETA ÉLITE S+', '+PRISMA · +CAMPANA · +MENA', '#FACC15', 1.15);
      return;
    }

    if (this.directorMode === 'MERCY_DROP' && this.oxygen >= 50) {
      this.directorMode = 'EQUILIBRIUM';
    } else if (
      this.directorMode === 'APEX_CHALLENGE' &&
      this.directorHighStreakCooldown < 1200 &&
      this.styleRank !== 'S' &&
      this.styleRank !== 'SS' &&
      this.styleRank !== 'SSS'
    ) {
      this.directorMode = 'EQUILIBRIUM';
    }
  }

  private triggerSeismicSeal(sealRow: number): void {
    soundEngine.playSeismicSeal();
    this.oxygen = Math.min(this.maxOxygen, this.oxygen + 20);
    this.isotopes += 25;
    this.anvilShieldAvailable = this.hasRelic('REL_GRAV_ANCHOR');

    // Vaporize accumulated slag above player!
    for (let r = Math.max(this.minPrunedRow, sealRow - 16); r <= sealRow; r++) {
      const row = this.grid.get(r);
      if (!row) continue;
      for (let c = 0; c < GRID_COLS; c++) {
        if (row[c].kind === 'SLAG') {
          this.setCell(r, c, makeEmptyCell());
          this.spawnParticles(c + 0.5, r + 0.5, '#F59E0B', 4);
        }
      }
    }
    this.addFloatingText(4.5, sealRow - 2, `SELLO SÍSMICO ${sealRow}m`, '+20% O₂ · ESCORIA PURGADA', '#FBBF24');
  }

  private rollBreachOptions(breachRow: number): void {
    const pool = this.getAvailableModulePool();
    const ownedIds = new Set(this.modules.map((m) => m.id));
    const fullSlots = this.modules.length >= 6;

    const options: { moduleId: string; isUpgrade: boolean; isOvercharge?: boolean }[] = [];
    const candidates = fullSlots
      ? pool.filter((m) => ownedIds.has(m.id) && !this.hasModuleMk2(m.id))
      : pool.filter((m) => !ownedIds.has(m.id));

    const source = candidates.length >= 3 ? candidates : pool;
    const shuffled = [...source].sort(() => this.rng.next() - 0.5);

    for (let i = 0; i < 3; i++) {
      if (i === 2 && this.rng.next() < 0.25 && this.overcharges.length < 2) {
        const ocAvail = OVERCHARGES.filter((o) => !this.overcharges.includes(o.id));
        if (ocAvail.length > 0) {
          options.push({ moduleId: this.rng.pick(ocAvail).id, isUpgrade: false, isOvercharge: true });
          continue;
        }
      }
      const picked = shuffled[i % shuffled.length];
      options.push({
        moduleId: picked.id,
        isUpgrade: ownedIds.has(picked.id),
      });
    }

    this.activeBreach = {
      options,
      resolved: false,
      yRow: breachRow,
    };
  }

  private resolveBreachChoice(optionIdx: number): void {
    if (!this.activeBreach || this.activeBreach.resolved) return;
    const chosen = this.activeBreach.options[optionIdx];
    if (!chosen) return;

    if (chosen.isOvercharge) {
      this.overcharges.push(chosen.moduleId);
      const oc = OVERCHARGES.find((o) => o.id === chosen.moduleId);
      this.addFloatingText(4.5, this.activeBreach.yRow - 1, `SOBRECARGA: ${oc?.name}`, oc?.benefit, '#E11D48');
    } else {
      const existing = this.modules.find((m) => m.id === chosen.moduleId);
      if (existing) {
        existing.mk2 = true;
      } else if (this.modules.length < 6) {
        this.modules.push({ id: chosen.moduleId, mk2: false });
      } else {
        this.modules[0] = { id: chosen.moduleId, mk2: false };
      }
      const def = MODULES.find((m) => m.id === chosen.moduleId);
      this.addFloatingText(
        4.5,
        this.activeBreach.yRow - 1,
        existing ? `${def?.name} MK-II` : `${def?.name}`,
        def?.shortDesc,
        '#38BDF8'
      );
    }

    // Open chosen crystal breach gate across 13 cols (0-3, 4-8, 9-12), lock the other two
    const sealRow = this.activeBreach.yRow;
    for (let c = 0; c < GRID_COLS; c++) {
      const gateIdx = c < 4 ? 0 : c <= 8 ? 1 : 2;
      if (gateIdx === optionIdx) {
        this.setCell(sealRow, c, makeEmptyCell());
      } else {
        const lock = makeEmptyCell();
        lock.state = 'SOLID';
        lock.kind = 'RIVET';
        lock.hp = 99;
        this.setCell(sealRow, c, lock);
      }
    }

    this.activeBreach.resolved = true;
    this.activeBreach = null;
    if (this.config.mode === 'CAMPAIGN') {
      const nextCampaignBreach = CAMPAIGN_BREACH_ROWS.find((rowIdx) => rowIdx > sealRow);
      this.nextBreachRow = nextCampaignBreach ?? 99999;
    } else {
      this.nextBreachRow += 500;
    }
    soundEngine.playSeismicSeal();
    for (const syn of this.getArchetypeSynergies()) {
      const key = `${syn.archetype}_${syn.tier}`;
      if (syn.tier >= 1 && !this.notifiedSynergies.has(key)) {
        this.notifiedSynergies.add(key);
        soundEngine.playSynergyActivate();
        this.addStyle('SYNERGY', 60 * syn.tier);
        this.fx.addFloatingText(CENTER_COL + 0.5, sealRow - 2.2, `★ ${syn.label.toUpperCase()}`, syn.desc, '#A3E635', 1.15);
      }
    }
    this.recomputeClustersAndSupport();
  }

  private createBifurcationOffer(row: number): void {
    const isFirst = row < 1000;
    this.activeBifurcation = {
      yRow: row,
      resolved: false,
      leftTitle: isFirst ? 'Falla Cristalina' : 'Veta Piroclástica',
      leftDesc: isFirst ? '+Cristales · ×2 Isótopos' : '+Escoria densa · +15% O₂',
      leftMutator: isFirst ? 'CRYSTAL_FAULT' : 'HEAVY_SLAG',
      rightTitle: isFirst ? 'Conducto Presurizado' : 'Cámara Estable',
      rightDesc: isFirst ? '-28% Drenaje O₂ · Wobble rápido' : 'Física estándar · +1 Reroll',
      rightMutator: isFirst ? 'LOW_O2_DRAIN' : 'FAST_WOBBLE',
    };
  }

  private resolveBifurcationChoice(side: 'LEFT' | 'RIGHT'): void {
    if (!this.activeBifurcation || this.activeBifurcation.resolved) return;
    const mut = side === 'LEFT' ? this.activeBifurcation.leftMutator : this.activeBifurcation.rightMutator;
    const title = side === 'LEFT' ? this.activeBifurcation.leftTitle : this.activeBifurcation.rightTitle;
    this.activeMutators = [mut];
    if (mut === 'HEAVY_SLAG') {
      this.oxygen = Math.min(this.maxOxygen, this.oxygen + 15);
      this.addFloatingText(CENTER_COL + 0.5, this.activeBifurcation.yRow - 2, '+15% O₂ · VETA PIROCLÁSTICA', undefined, '#FACC15');
    }
    if (side === 'RIGHT' && this.activeBifurcation.yRow >= 1000) {
      this.rerollsRemaining++;
    }

    const r = this.activeBifurcation.yRow;
    for (let c = 0; c < GRID_COLS; c++) {
      if ((side === 'LEFT' && c < CENTER_COL) || (side === 'RIGHT' && c > CENTER_COL)) {
        this.setCell(r, c, makeEmptyCell());
      } else {
        const lock = makeEmptyCell();
        lock.state = 'SOLID';
        lock.kind = 'RIVET';
        lock.hp = 99;
        this.setCell(r, c, lock);
      }
    }

    this.activeBifurcation.resolved = true;
    this.activeBifurcation = null;
    this.nextBifurcationRow = r < 1000 ? 1915 : 99999;
    this.addFloatingText(CENTER_COL + 0.5, r - 1, `RUTA: ${title}`, undefined, '#FBBF24');
    soundEngine.playSeismicSeal();
    this.recomputeClustersAndSupport();
  }

  private startGuardianEncounter(arenaRow: number): void {
    this.oxygen = Math.min(this.maxOxygen, this.oxygen + 35);
    const isBossRush = this.config.mode === 'TRIAL' && this.config.trialId === 'BOSS_RUSH';
    const role = isBossRush
      ? arenaRow === 120
        ? 'WARDEN'
        : arenaRow === 240
          ? 'LOOM'
          : arenaRow === 360
            ? 'FORGE'
            : arenaRow === 480
              ? 'PENDULUM'
              : 'ARCHITECT'
      : arenaRow === 600
        ? 'WARDEN'
        : arenaRow === 1250 || arenaRow === 4450
          ? 'LOOM'
          : arenaRow === 1900
            ? 'FORGE'
            : arenaRow === 2550
              ? 'PENDULUM'
              : arenaRow === 3200
                ? 'ARCHITECT'
                : 'CHRONOLITH';

    if (role === 'WARDEN') {
      this.discoveredCodex.add('GUARDIAN_WARDEN');
      this.activeGuardian = {
        id: 'WARDEN',
        name: 'CENTINELA DE CUARZO',
        hp: 3,
        maxHp: 3,
        arenaRow,
        timerFrames: 0,
        actionCooldown: 200,
        pendulumCol: CENTER_COL,
        pendulumDir: 1,
        loomAnchors: [
          { row: arenaRow - 3, col: 2, hp: 1 },
          { row: arenaRow - 5, col: GRID_COLS - 3, hp: 1 },
          { row: arenaRow - 2, col: CENTER_COL, hp: 1 },
        ],
        laserWarningRow: null,
        laserWarningTimer: 0,
        ceilingRow: arenaRow - 12,
        hitFlashTimer: 0,
        phase: 1,
        attackCols: [],
        attackWarnTimer: 0,
      };
      this.addFloatingText(CENTER_COL + 0.5, arenaRow - 5, 'GUARDIÁN: CENTINELA DE CUARZO', 'ROMPE SUS 3 NÚCLEOS O DETONA ×2+', '#38BDF8');
      this.tryTriggerStoryByEvent('WARDEN_INTRO');
    } else if (role === 'LOOM') {
      const isMk2 = arenaRow === 4450;
      this.discoveredCodex.add('GUARDIAN_LOOM');
      this.activeGuardian = {
        id: 'LOOM',
        name: isMk2 ? 'ECO DEL TELAR · MK-II' : 'EL TELAR',
        hp: isMk2 ? 5 : 3,
        maxHp: isMk2 ? 5 : 3,
        arenaRow,
        timerFrames: 0,
        actionCooldown: isMk2 ? 190 : 240,
        pendulumCol: CENTER_COL,
        pendulumDir: 1,
        loomAnchors: [
          { row: arenaRow - 4, col: 1, hp: 1 },
          { row: arenaRow - 6, col: GRID_COLS - 2, hp: 1 },
          { row: arenaRow - 2, col: CENTER_COL, hp: 1 },
        ],
        laserWarningRow: null,
        laserWarningTimer: 0,
        ceilingRow: arenaRow - 12,
        hitFlashTimer: 0,
        phase: 1,
        attackCols: [],
        attackWarnTimer: 0,
      };
      this.addFloatingText(
        CENTER_COL + 0.5,
        arenaRow - 5,
        isMk2 ? 'ECO DEL TELAR · MK-II' : 'GUARDIÁN: EL TELAR',
        'DETONA ×2+ JUNTO A LOS 3 ANCLAJES',
        '#F59E0B'
      );
      if (!isMk2) {
        this.tryTriggerStoryByEvent('LOOM_INTRO');
      }
    } else if (role === 'FORGE') {
      this.discoveredCodex.add('GUARDIAN_FORGE');
      this.activeGuardian = {
        id: 'FORGE',
        name: 'LA FRAGUA GEMELA',
        hp: 4,
        maxHp: 4,
        arenaRow,
        timerFrames: 0,
        actionCooldown: 220,
        pendulumCol: CENTER_COL,
        pendulumDir: 1,
        loomAnchors: [],
        laserWarningRow: null,
        laserWarningTimer: 0,
        ceilingRow: arenaRow - 12,
        hitFlashTimer: 0,
        phase: 1,
        attackCols: [],
        attackWarnTimer: 0,
      };
      this.addFloatingText(CENTER_COL + 0.5, arenaRow - 5, 'GUARDIÁN: LA FRAGUA GEMELA', 'DETONA CADENAS ×2+ ENTRE LOS PISTONES', '#F97316');
      this.tryTriggerStoryByEvent('FORGE_INTRO');
    } else if (role === 'PENDULUM') {
      this.discoveredCodex.add('GUARDIAN_PENDULUM');
      this.activeGuardian = {
        id: 'PENDULUM',
        name: 'EL PÉNDULO',
        hp: 4,
        maxHp: 4,
        arenaRow,
        timerFrames: 0,
        actionCooldown: 180,
        pendulumCol: CENTER_COL,
        pendulumDir: 1,
        loomAnchors: [],
        laserWarningRow: null,
        laserWarningTimer: 0,
        ceilingRow: arenaRow - 12,
        hitFlashTimer: 0,
        phase: 1,
        attackCols: [],
        attackWarnTimer: 0,
      };
      this.addFloatingText(CENTER_COL + 0.5, arenaRow - 5, 'GUARDIÁN: EL PÉNDULO', 'DAÑA CON CORTES CINÉTICOS O ×3+', '#E11D48');
      this.tryTriggerStoryByEvent('PENDULUM_INTRO');
    } else if (role === 'ARCHITECT') {
      this.discoveredCodex.add('GUARDIAN_SEAL');
      this.activeGuardian = {
        id: 'ARCHITECT',
        name: 'EL SELLO DEL ARQUITECTO',
        hp: 5,
        maxHp: 5,
        arenaRow,
        timerFrames: 0,
        actionCooldown: 200,
        pendulumCol: CENTER_COL,
        pendulumDir: 1,
        loomAnchors: [],
        laserWarningRow: null,
        laserWarningTimer: 0,
        ceilingRow: arenaRow - 12,
        hitFlashTimer: 0,
        phase: 1,
        attackCols: [],
        attackWarnTimer: 0,
      };
      this.addFloatingText(CENTER_COL + 0.5, arenaRow - 5, 'EL SELLO DEL ARQUITECTO', 'DETONA ×2+ BAJO EL TECHO DESCENDENTE', '#FFFFFF');
      this.tryTriggerStoryByEvent('ARCHITECT_INTRO');
    } else {
      this.discoveredCodex.add('GUARDIAN_CHRONOLITH');
      this.activeGuardian = {
        id: 'CHRONOLITH',
        name: 'EL CRONOLITO ABSOLUTO',
        hp: 7,
        maxHp: 7,
        arenaRow,
        timerFrames: 0,
        actionCooldown: 165,
        pendulumCol: CENTER_COL,
        pendulumDir: 1,
        loomAnchors: [
          { row: arenaRow - 3, col: 2, hp: 1 },
          { row: arenaRow - 3, col: GRID_COLS - 3, hp: 1 },
          { row: arenaRow - 6, col: CENTER_COL, hp: 1 },
        ],
        laserWarningRow: null,
        laserWarningTimer: 0,
        ceilingRow: arenaRow - 12,
        hitFlashTimer: 0,
        phase: 1,
        attackCols: [],
        attackWarnTimer: 0,
      };
      this.addFloatingText(CENTER_COL + 0.5, arenaRow - 5, 'JEFE FINAL: EL CRONOLITO ABSOLUTO', 'DETONA LOS 7 PILARES DE RESONANCIA', '#F472B6');
      this.tryTriggerStoryByEvent('CHRONOLITH_INTRO');
    }
    if (this.config.mode === 'CAMPAIGN' && this.activeGuardian) {
      const isFinal = this.activeGuardian.id === 'CHRONOLITH';
      this.enqueueCinematic({
        id: `CINE_BOSS_${arenaRow}_${this.config.seed}`,
        kind: isFinal ? 'FINAL_CHRONOLITH' : 'BOSS_CONFRONTATION',
        title: this.activeGuardian.name,
        subtitle: `SELLO DE CONTENCIÓN · ${arenaRow}m`,
        lines: [
          isFinal
            ? 'Núcleo primario del Cronolito al descubierto en Cámara Cero. Toda la red sísmica converge aquí.'
            : `Entidad Guardiana detectada bloqueando la cota ${arenaRow}m.`,
          'Fractura sus anclajes con cadenas ×2+ o golpes cinéticos para abrir el descenso.',
        ],
        accentColor: isFinal ? '#F472B6' : '#F43F5E',
        depth: arenaRow,
        bossId: this.activeGuardian.id,
        chassisId: this.config.chassis,
      });
    }
    soundEngine.playSeismicSeal();
  }

  private updateGuardian(): void {
    const g = this.activeGuardian;
    if (!g) return;
    g.timerFrames++;
    g.actionCooldown--;
    if (g.hitFlashTimer > 0) g.hitFlashTimer--;

    const stratum = this.getStratumForRow(g.arenaRow);
    const isP2 = g.phase === 2;

    // Resolve shared telegraphed column barrage attacks
    if (g.attackWarnTimer > 0) {
      g.attackWarnTimer--;
      if (g.attackWarnTimer <= 0 && g.attackCols.length > 0) {
        const dropR = Math.max(this.minPrunedRow + 1, g.arenaRow - 8);
        soundEngine.playBossAttack();
        this.addCamTrauma(0.32);
        this.fx.applyImpulseToCables(CENTER_COL + 0.5, dropR + 2, 5.0, 2.5);
        for (const ac of g.attackCols) {
          if (ac < 0 || ac >= GRID_COLS) continue;
          const proj = makeEmptyCell();
          proj.state = 'FALLING';
          proj.hp = 1;
          if (g.id === 'WARDEN') {
            proj.kind = 'CRYSTAL';
            proj.color = 0;
          } else if (g.id === 'CHRONOLITH') {
            proj.kind = 'GRAV_WELL';
            proj.color = -1;
          } else if (g.id === 'FORGE') {
            proj.kind = 'MAGMA_NODE';
            proj.color = -1;
          } else {
            proj.kind = 'SOLID';
            proj.color = this.rng.int(0, Math.max(1, stratum.colorCount) - 1);
          }
          if (this.getCell(dropR, ac).state === 'EMPTY') {
            this.setCell(dropR, ac, proj);
          }
        }
        g.attackCols = [];
      }
    }

    // Periodically drop helpful colored blocks + O2 from ceiling to keep the fight flowing!
    if (g.timerFrames % 125 === 0) {
      const dropR = Math.max(this.minPrunedRow + 1, g.arenaRow - 9);
      for (let i = 0; i < 3; i++) {
        const c = this.rng.int(0, GRID_COLS - 1);
        if (this.getCell(dropR, c).state === 'EMPTY') {
          const b = makeEmptyCell();
          b.state = 'FALLING';
          b.kind = i === 0 && this.oxygen < 45 ? 'OXYGEN' : 'SOLID';
          b.color = b.kind === 'OXYGEN' ? -1 : this.rng.int(0, stratum.colorCount - 1);
          b.hp = 1;
          this.setCell(dropR, c, b);
        }
      }
    }

    if (g.id === 'WARDEN') {
      if (g.timerFrames % (isP2 ? 42 : 60) === 0) {
        g.pendulumCol += g.pendulumDir;
        if (g.pendulumCol >= GRID_COLS - 2) g.pendulumDir = -1;
        if (g.pendulumCol <= 1) g.pendulumDir = 1;
      }
      if (g.actionCooldown <= 0) {
        g.actionCooldown = isP2 ? 220 : 300;
        const count = isP2 ? 3 : 2;
        g.attackCols = Array.from({ length: count }, (_, idx) => (g.pendulumCol + idx * 3) % GRID_COLS);
        g.attackWarnTimer = isP2 ? 55 : 70;
      }
    } else if (g.id === 'LOOM') {
      if (g.laserWarningRow !== null) {
        g.laserWarningTimer--;
        if (g.laserWarningTimer <= 0) {
          const weldColor = this.rng.int(0, stratum.colorCount - 1);
          for (let c = 0; c < GRID_COLS; c++) {
            const cell = this.getCell(g.laserWarningRow, c);
            if (cell.state !== 'EMPTY' && cell.kind === 'SOLID') {
              cell.color = weldColor;
            }
          }
          g.laserWarningRow = null;
          this.recomputeClustersAndSupport();
          this.checkIgnitions();
        }
      } else if (g.actionCooldown <= 0) {
        g.actionCooldown = isP2 ? 240 : 340;
        g.laserWarningRow = g.arenaRow - this.rng.int(2, 5);
        g.laserWarningTimer = isP2 ? 55 : 75;
      }
    } else if (g.id === 'FORGE') {
      if (g.laserWarningRow !== null) {
        g.laserWarningTimer--;
        if (g.laserWarningTimer <= 0) {
          const drops = isP2 ? 2 : 1;
          for (let i = 0; i < drops; i++) {
            const cNode = this.rng.int(1, GRID_COLS - 2);
            const mn = makeEmptyCell();
            mn.state = 'FALLING';
            mn.kind = 'MAGMA_NODE';
            mn.hp = 1;
            this.setCell(Math.max(this.minPrunedRow + 1, g.arenaRow - 8), cNode, mn);
          }
          g.laserWarningRow = null;
        }
      } else if (g.actionCooldown <= 0) {
        g.actionCooldown = isP2 ? 190 : 260;
        g.laserWarningRow = g.arenaRow - this.rng.int(2, 4);
        g.laserWarningTimer = 60;
        if (isP2) {
          g.attackCols = [2, GRID_COLS - 3];
          g.attackWarnTimer = 60;
        }
      }
    } else if (g.id === 'PENDULUM') {
      if (g.timerFrames % (isP2 ? 34 : 48) === 0) {
        g.pendulumCol += g.pendulumDir;
        if (g.pendulumCol >= GRID_COLS - 2) g.pendulumDir = -1;
        if (g.pendulumCol <= 1) g.pendulumDir = 1;
      }
      if (g.actionCooldown <= 0) {
        g.actionCooldown = isP2 ? 170 : 240;
        g.attackCols = isP2 ? [g.pendulumCol, Math.max(0, Math.min(GRID_COLS - 1, this.gridCol))] : [g.pendulumCol];
        g.attackWarnTimer = 58;
      }
    } else if (g.id === 'ARCHITECT') {
      if (g.timerFrames % (isP2 ? 68 : 90) === 0) {
        g.ceilingRow += isP2 ? 0.42 : 0.35;
        if (g.ceilingRow >= this.py - 0.5) {
          this.lastCrushInfo = 'Techo del Arquitecto';
          this.triggerDeath('APLASTAMIENTO');
        }
      }
    } else if (g.id === 'CHRONOLITH') {
      if (g.timerFrames % (isP2 ? 38 : 54) === 0) {
        g.pendulumCol += g.pendulumDir;
        if (g.pendulumCol >= GRID_COLS - 2) g.pendulumDir = -1;
        if (g.pendulumCol <= 1) g.pendulumDir = 1;
      }
      if (g.timerFrames % (isP2 ? 85 : 120) === 0) {
        this.shiftPhaseBlocks();
      }
      if (g.actionCooldown <= 0) {
        g.actionCooldown = isP2 ? 180 : 250;
        g.attackCols = isP2 ? [2, CENTER_COL, GRID_COLS - 3] : [3, GRID_COLS - 4];
        g.attackWarnTimer = 65;
      }
    }
  }

  private damageGuardian(amount: number): void {
    const g = this.activeGuardian;
    if (!g) return;
    const totalDmg = amount + (this.hasRelic('REL_ARCHITECT_SHARD') ? 1 : 0);
    g.hp -= totalDmg;
    g.hitFlashTimer = 10;
    soundEngine.playParry();
    this.addStyle('BOSS_HIT', 70);
    this.triggerShake(7.5, 12);
    this.addCamTrauma(0.6);
    this.pulseCamZoom(0.055);
    this.chromaFlashFrames = 2;
    this.fx.spawnLight(4.5, g.arenaRow - 4, 4.5, '#FACC15', 16, 0.5);
    this.fx.applyImpulseToCables(4.5, g.arenaRow - 4, 6.0, 3.8);

    if (g.hp > 0 && g.phase === 1 && g.hp <= Math.ceil(g.maxHp / 2)) {
      g.phase = 2;
      soundEngine.playBossPhase2();
      this.addCamTrauma(0.85);
      this.pulseCamZoom(0.08);
      this.hitstopFrames = Math.max(this.hitstopFrames, 4);
      this.addFloatingText(4.5, g.arenaRow - 5, '¡FASE 2 · ENFURECIDO!', 'PATRONES ACELERADOS', '#F43F5E', 1.3);
    }
    if (g.hp <= 0) {
      const arenaRow = g.arenaRow;
      const bossId = g.id;
      this.defeatedGuardians.add(arenaRow);
      this.activeGuardian = null;
      this.bossesDefeated++;
      this.anomalyCores += 1;
      this.addIsotopes(100);
      this.awardSkillXp(600);
      this.addMaterial(arenaRow >= 2000 ? 'eter' : 'titanio', 3);
      if (arenaRow >= 2500) this.addMaterial('alabastro', 3);
      this.oxygen = Math.min(this.maxOxygen, this.oxygen + 40);
      this.chromaFlashFrames = 3;
      this.camZoom = 1.06;

      // Open arena floor!
      for (let c = 0; c < GRID_COLS; c++) {
        this.setCell(arenaRow, c, makeEmptyCell());
      }

      if (this.config.mode === 'TRIAL' && this.config.trialId === 'BOSS_RUSH' && arenaRow === 600) {
        this.triggerVictory(true);
        return;
      }

      if (bossId === 'CHRONOLITH') {
        this.tryTriggerStoryByEvent('CHRONOLITH_DEFEAT');
        this.triggerVictory(true);
        return;
      }

      if (bossId === 'ARCHITECT') {
        if (this.hasSingularityLance || this.deepDescentUnlocked) {
          this.inStratum6 = true;
          this.stratum6CeilingRow = Math.max(3192, arenaRow - 12);
          this.discoveredCodex.add('STRATUM_6');
          this.tryTriggerStoryByEvent('ARCHITECT_DEFEAT');
          this.addFloatingText(CENTER_COL + 0.5, 3196, 'FRACTURA DEL FONDO ABIERTA', 'RUMBO A CÁMARA CERO (5.000m)', '#FACC15');
        } else {
          this.tryTriggerStoryByEvent('ARCHITECT_DEFEAT');
          if (!this.pendingStory) {
            this.triggerVictory(false);
          }
        }
      } else {
        if (bossId === 'WARDEN') this.tryTriggerStoryByEvent('WARDEN_DEFEAT');
        else if (bossId === 'LOOM' && arenaRow === 4450) {
          this.addMaterial('alabastro', 4);
          this.addFloatingText(CENTER_COL + 0.5, arenaRow - 2, 'ECO SELLADO · RUMBO A 5.000M', '+4 ALABASTRO · +1 NÚCLEO', '#A3E635');
        } else if (bossId === 'LOOM') this.tryTriggerStoryByEvent('LOOM_DEFEAT');
        else if (bossId === 'FORGE') this.tryTriggerStoryByEvent('FORGE_DEFEAT');
        else if (bossId === 'PENDULUM') this.tryTriggerStoryByEvent('PENDULUM_DEFEAT');
        if (!(bossId === 'LOOM' && arenaRow === 4450)) {
          this.addFloatingText(CENTER_COL + 0.5, arenaRow - 2, 'GUARDIÁN DERROTADO!', '+1 NÚCLEO · +MATERIALES', '#A3E635');
        }
      }
      soundEngine.playSeismicSeal();
    }
  }

  private getBlockCrushLabel(kind: Cell['kind']): string {
    switch (kind) {
      case 'GRAVEL':
        return 'Grava en avalancha';
      case 'HEAVY_ORE':
        return 'Mena Pesada';
      case 'CRYSTAL':
        return 'Cristal Fracturado';
      case 'SLAG':
        return 'Escoria Sólida';
      case 'CRYO_SLAG':
        return 'Escoria Criogénica';
      case 'MAGMA_NODE':
        return 'Nódulo de Magma';
      case 'ACID_VAT':
        return 'Contenedor Ácido';
      case 'PHASE':
        return 'Bloque de Fase';
      default:
        return 'Bloque Mineral';
    }
  }

  private triggerDeath(cause: 'APLASTAMIENTO' | 'ASFIXIA' | 'SINGULARIDAD'): void {
    if (this.finished) return;
    if (this.coopPartner && !this.coopDownedFinalizing && this.coopPartner.state !== 'downed') {
      if (this.p1DownedTimer === 0) {
        this.p1DownedTimer = 1080;
        this.p1ReviveProgress = 0;
        this.p1DownedCause = cause;
        this.coyoteCrushTimer = 0;
        this.coyoteCrushCellPos = null;
        this.invulnTimer = 24;
        const pRow = Math.max(0, Math.floor(this.py - 0.45));
        const pCol = Math.max(0, Math.min(GRID_COLS - 1, Math.round(this.px)));
        for (const rr of [pRow - 1, pRow]) {
          const blk = this.getCell(rr, pCol);
          if (this.isLethalFallingBlock(blk)) {
            this.setCell(rr, pCol, makeEmptyCell());
          }
        }
        soundEngine.playFallImpact(0.95, pCol);
        this.addFloatingText(
          this.px + 0.5,
          this.py - 1.2,
          '¡P1 ABATIDO!',
          `ESPERANDO A ${this.coopPartner.label}`,
          '#F43F5E'
        );
        this.recomputeClustersAndSupport();
      }
      return;
    }
    this.finished = true;
    this.chromaFlashFrames = 4;
    soundEngine.playDeath();
    soundEngine.setLowOxygen(false);

    // Black box saves 50% of unbanked isotopes + 100% banked in elevators
    const saved = this.isotopesBanked + Math.floor(this.isotopes * 0.5);
    const xpEarned = Math.round(this.runXpEarned * 0.65);

    this.summary = {
      victory: false,
      secretEnding: false,
      causeOfDeath: cause,
      deathDetail: cause === 'APLASTAMIENTO' ? (this.lastCrushInfo ?? 'Impacto vertical') : undefined,
      depthMeters: this.maxDepthReached,
      durationSeconds: Math.round(this.frameCount / 60),
      maxChain: this.maxChain,
      maxCombo: this.maxComboMultiplier,
      parries: this.parries,
      slagDestroyed: this.slagDestroyed,
      isotopesEarned: this.isotopes + this.isotopesBanked,
      isotopesSaved: saved,
      anomalyCoresEarned: this.anomalyCores,
      xpEarned,
      mineralStats: { ...this.runMineralStats },
      discoveredLore: Array.from(this.discoveredLore),
      materialsEarned: { ...this.materialsEarned },
      materialsBanked: { ...this.bankedMaterials },
      elevatorsBuilt: [...this.builtElevatorsInRun],
      trialId: this.config.trialId,
      bossesDefeated: this.bossesDefeated,
      geodesBroken: this.geodesBroken,
      bouncesTriggered: this.bouncesTriggered,
      acidMelts: this.acidMelts,
      gadgetsUsed: this.gadgetsUsed,
      cachesOpened: this.cachesOpened,
      o2CapsulesCollected: this.o2CapsulesCollected,
      seenStoryIds: Array.from(this.triggeredStoryIds),
      storyChoicesMade: { ...this.storyChoicesMade },
      consumedBeltSlots: [...this.consumedBeltSlots],
      peakStyleRank: this.peakStyleRank,
      fallImpacts: this.fallImpacts,
      discoveredArtifacts: [...this.discoveredArtifacts],
      resonanceUsed: this.resonanceUsed,
      enemiesKilled: this.enemies.totalKills,
      enemiesCrushed: this.enemies.totalCrushes,
      enemyStats: { ...this.enemies.runStats },
      seed: this.config.seed,
      mode: this.config.mode,
      chassis: this.config.chassis,
      ascension: this.config.ascension,
      modules: [...this.modules],
      overcharges: [...this.overcharges],
      newUnlocks: [],
    };
  }

  private triggerVictory(secretEnding: boolean): void {
    if (this.finished) return;
    this.finished = true;
    soundEngine.playSeismicSeal();
    soundEngine.setLowOxygen(false);

    let trialBonus = 0;
    if (this.config.mode === 'TRIAL' && this.config.trialId) {
      const tDef = TRIAL_DEFS.find((t) => t.id === this.config.trialId);
      if (tDef) {
        trialBonus = tDef.rewardIso;
        for (const [k, v] of Object.entries(tDef.rewardMats)) {
          this.addMaterial(k as MaterialId, v || 0);
        }
      }
    }

    const saved = this.isotopesBanked + this.isotopes + trialBonus + (secretEnding ? 300 : 150);
    const xpEarned = Math.round(this.runXpEarned + (secretEnding ? 2200 : 1200));
    this.summary = {
      victory: true,
      secretEnding,
      causeOfDeath: 'VICTORIA',
      depthMeters: this.maxDepthReached,
      durationSeconds: Math.round(this.frameCount / 60),
      maxChain: this.maxChain,
      maxCombo: this.maxComboMultiplier,
      parries: this.parries,
      slagDestroyed: this.slagDestroyed,
      isotopesEarned: saved,
      isotopesSaved: saved,
      anomalyCoresEarned: this.anomalyCores + (secretEnding ? 3 : 1),
      xpEarned,
      mineralStats: { ...this.runMineralStats },
      discoveredLore: Array.from(this.discoveredLore),
      materialsEarned: { ...this.materialsEarned },
      materialsBanked: { ...this.bankedMaterials },
      elevatorsBuilt: [...this.builtElevatorsInRun],
      trialId: this.config.trialId,
      bossesDefeated: this.bossesDefeated,
      geodesBroken: this.geodesBroken,
      bouncesTriggered: this.bouncesTriggered,
      acidMelts: this.acidMelts,
      gadgetsUsed: this.gadgetsUsed,
      cachesOpened: this.cachesOpened,
      o2CapsulesCollected: this.o2CapsulesCollected,
      seenStoryIds: Array.from(this.triggeredStoryIds),
      storyChoicesMade: { ...this.storyChoicesMade },
      consumedBeltSlots: [...this.consumedBeltSlots],
      peakStyleRank: this.peakStyleRank,
      fallImpacts: this.fallImpacts,
      discoveredArtifacts: [...this.discoveredArtifacts],
      resonanceUsed: this.resonanceUsed,
      enemiesKilled: this.enemies.totalKills,
      enemiesCrushed: this.enemies.totalCrushes,
      enemyStats: { ...this.enemies.runStats },
      seed: this.config.seed,
      mode: this.config.mode,
      chassis: this.config.chassis,
      ascension: this.config.ascension,
      modules: [...this.modules],
      overcharges: [...this.overcharges],
      newUnlocks: [],
    };
  }

  private pruneRowsAbove(minRow: number): void {
    while (this.minPrunedRow < minRow) {
      this.grid.delete(this.minPrunedRow);
      this.rowMeta.delete(this.minPrunedRow);
      this.minPrunedRow++;
    }
  }

  private triggerShake(intensity: number, frames: number): void {
    this.shakeTimer = frames;
    this.shakeX = (Math.random() - 0.5) * intensity * 2;
    this.shakeY = (Math.random() - 0.5) * intensity * 2;
  }

  public spawnParticles(x: number, y: number, color: string, count: number): void {
    this.fx.spawnDebrisBurst(x, y, color, Math.max(3, Math.round(count * 0.75)));
    this.fx.spawnCellularBurst(x, y, 'SPARK', color, Math.max(2, Math.round(count * 0.5)), 0.1);
  }

  public addFloatingText(
    x: number,
    y: number,
    text: string,
    subtext: string | undefined,
    color: string,
    scale = 1
  ): void {
    this.fx.addFloatingText(x, y, text, subtext, color, scale);
  }

  private updateFX(): void {
    this.fx.update({
      getCell: (r, c) => this.getCell(r, c),
      minPrunedRow: this.minPrunedRow,
      maxGeneratedRow: this.maxGeneratedRow,
      cameraRow: this.cameraRow,
      px: this.px,
      py: this.py,
      vx: this.vx,
      vy: this.vy,
      facing: this.facing,
      isFalling: this.playerState === 'falling',
      isDashing: this.actionPose === 'DASH',
      frameCount: this.frameCount,
      chassis: this.config.chassis,
      cosmetics: this.getEquippedCosmetics(),
      magnetBonus: this.getChassisDef().magnetBonus ?? 0,
      onCollectIsotope: (amount, ox, oy) => {
        this.isotopes += amount;
        this.isotopePickupStreak++;
        soundEngine.playIsotopePickup(this.isotopePickupStreak);
        this.fx.spawnCellularBurst(ox, oy, 'SPARK', '#FEF08A', 4, 0.08);
      },
    });
  }
}

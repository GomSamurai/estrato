import {
  ActiveContractState,
  ArchiveSave,
  ArtifactId,
  ChassisId,
  CosmeticId,
  CosmeticSlot,
  EnemySpeciesId,
  GadgetId,
  MaterialBag,
  MaterialId,
  MineralRecord,
  OperatorCosmetics,
  OperatorMasteryRecord,
  OperatorProfile,
  RelicId,
  RigUpgrades,
  RunSummary,
  VisualSettings,
} from '../types/game';
import { CHASSIS_LIST, LORE_FRAGMENTS, MODULES } from '../data/catalog';
import { APEX_LV100_COSMETICS, DEFAULT_OPERATOR_COSMETICS, getCosmeticDef } from '../data/cosmetics';
import { ARTIFACT_MILESTONES, ARTIFACTS } from '../data/collectibles';
import { getReconstructionCost } from '../data/elevators';
import {
  CHALLENGES,
  CONTRACT_POOL,
  EMPTY_MATERIAL_BAG,
  GADGETS,
  RELICS,
  rollInitialContracts,
} from '../data/crafting';

const STORAGE_KEY = 'estrato_archive_v1';
const VISUAL_STORAGE_KEY = 'estrato_visual_v1';
const VISUAL_DEFAULTS_VERSION = 2;

export function getDefaultVisualSettings(): VisualSettings {
  return {
    crtMode: 'SUBTLE',
    screenShake: 1,
    pixelGlow: true,
    musicVolume: 0.78,
    sfxVolume: 0.9,
    touchControlMode: 'GESTURES',
    swipeDownDrill: true,
    skipIntro: false,
    visualDefaultsVersion: VISUAL_DEFAULTS_VERSION,
  };
}

export function loadVisualSettings(): VisualSettings {
  try {
    const raw = localStorage.getItem(VISUAL_STORAGE_KEY);
    if (!raw) return getDefaultVisualSettings();
    const parsed = JSON.parse(raw) as Partial<VisualSettings>;
    const crtMode =
      parsed.crtMode === 'OFF' || parsed.crtMode === 'SUBTLE' || parsed.crtMode === 'ARCADE'
        ? parsed.crtMode
        : 'SUBTLE';
    const screenShake =
      typeof parsed.screenShake === 'number' ? Math.max(0, Math.min(1.5, parsed.screenShake)) : 1;
    const pixelGlow = typeof parsed.pixelGlow === 'boolean' ? parsed.pixelGlow : true;
    const musicVolume =
      typeof parsed.musicVolume === 'number' && !Number.isNaN(parsed.musicVolume)
        ? Math.max(0, Math.min(1, parsed.musicVolume))
        : 0.78;
    const sfxVolume =
      typeof parsed.sfxVolume === 'number' && !Number.isNaN(parsed.sfxVolume)
        ? Math.max(0, Math.min(1, parsed.sfxVolume))
        : 0.9;
    const hasV2 = typeof parsed.visualDefaultsVersion === 'number' && parsed.visualDefaultsVersion >= VISUAL_DEFAULTS_VERSION;
    const touchControlMode = !hasV2
      ? 'GESTURES'
      : parsed.touchControlMode === 'HYBRID'
        ? 'HYBRID'
        : 'GESTURES';
    const swipeDownDrill = typeof parsed.swipeDownDrill === 'boolean' ? parsed.swipeDownDrill : true;
    const skipIntro = typeof parsed.skipIntro === 'boolean' ? parsed.skipIntro : false;
    const cameraAnchorY =
      typeof parsed.cameraAnchorY === 'number' && Number.isFinite(parsed.cameraAnchorY)
        ? Math.max(0.38, Math.min(0.72, Number(parsed.cameraAnchorY.toFixed(2))))
        : undefined;
    const base: VisualSettings = {
      crtMode,
      screenShake,
      pixelGlow,
      musicVolume,
      sfxVolume,
      touchControlMode,
      swipeDownDrill,
      skipIntro,
      visualDefaultsVersion: VISUAL_DEFAULTS_VERSION,
    };
    return cameraAnchorY !== undefined ? { ...base, cameraAnchorY } : base;
  } catch {
    return getDefaultVisualSettings();
  }
}

export function saveVisualSettings(s: VisualSettings): void {
  try {
    localStorage.setItem(
      VISUAL_STORAGE_KEY,
      JSON.stringify({ ...s, visualDefaultsVersion: VISUAL_DEFAULTS_VERSION })
    );
  } catch {
    // Ignore quota errors
  }
}

const DEFAULT_UNLOCKED_MODULES = MODULES.filter((m) => !m.unlockCost).map((m) => m.id);

export const MAX_OPERATOR_LEVEL = 100;

export function getXpForNextLevel(level: number): number {
  if (level <= 0) return 0;
  return Math.round(350 * Math.pow(level, 2.35));
}

export function getLevelFromXp(xp: number): number {
  const safeXp = Math.max(0, xp);
  let lv = Math.min(MAX_OPERATOR_LEVEL, 1 + Math.floor(Math.pow(safeXp / 350, 1 / 2.35)));
  while (lv < MAX_OPERATOR_LEVEL && safeXp >= getXpForNextLevel(lv)) {
    lv++;
  }
  while (lv > 1 && safeXp < getXpForNextLevel(lv - 1)) {
    lv--;
  }
  return lv;
}

export function getDefaultMaterials(): MaterialBag {
  return {
    ferrita: 12,
    cuarzo: 6,
    ignita: 0,
    titanio: 0,
    eter: 0,
    alabastro: 0,
  };
}

export function getDefaultGadgetInventory(): Record<GadgetId, number> {
  return {
    GAD_O2_CELL: 1,
    GAD_SEISMIC_CHARGE: 0,
    GAD_CRYO_BOMB: 0,
    GAD_PHASE_SWAP: 0,
    GAD_REPAIR_SHIELD: 0,
    GAD_OVERDRIVE_INJ: 0,
    GAD_SONAR_PULSE: 0,
    GAD_RESONANCE_CELL: 0,
    GAD_CRYO_SIPHON: 0,
    GAD_EMP_PULSE: 0,
    GAD_ACID_FLASK: 0,
    GAD_GRAPPLE_ANCHOR: 0,
  };
}

export function getDefaultRigUpgrades(): RigUpgrades {
  return {
    drillTier: 0,
    thrusterTier: 0,
    tankTier: 0,
    armorTier: 0,
    capacitorTier: 0,
    magnetTier: 0,
    tetherTier: 0,
    fluidSealTier: 0,
    combatTier: 0,
  };
}

export function normalizeRigUpgrades(raw?: Partial<RigUpgrades> | null): RigUpgrades {
  const def = getDefaultRigUpgrades();
  return {
    drillTier: raw?.drillTier ?? def.drillTier,
    thrusterTier: raw?.thrusterTier ?? def.thrusterTier,
    tankTier: raw?.tankTier ?? def.tankTier,
    armorTier: raw?.armorTier ?? def.armorTier,
    capacitorTier: raw?.capacitorTier ?? def.capacitorTier,
    magnetTier: raw?.magnetTier ?? def.magnetTier,
    tetherTier: raw?.tetherTier ?? def.tetherTier,
    fluidSealTier: raw?.fluidSealTier ?? def.fluidSealTier,
    combatTier: raw?.combatTier ?? def.combatTier,
  };
}

export function getDefaultOperatorProfile(chassisId: ChassisId = 'MKI_VERTICE'): OperatorProfile {
  const starterBelt: (GadgetId | null)[] =
    chassisId === 'MKI_VERTICE' ? ['GAD_O2_CELL', null, null] : [null, null, null];
  const starterInv = getDefaultGadgetInventory();
  if (chassisId !== 'MKI_VERTICE') {
    starterInv.GAD_O2_CELL = 0;
  }
  const baseOwned: CosmeticId[] = ['COS_CAPE_NONE', 'COS_HEAD_NONE', 'COS_AURA_NONE', 'COS_TRAIL_NONE'];
  return {
    xp: 0,
    level: 1,
    rigUpgrades: getDefaultRigUpgrades(),
    craftedRelics: [],
    equippedRelics: [],
    gadgetInventory: starterInv,
    equippedBelt: starterBelt,
    ownedCosmetics: [...baseOwned],
    equippedCosmetics: { ...DEFAULT_OPERATOR_COSMETICS },
    runs: 0,
    maxDepth: 0,
    blocksDestroyed: 0,
    enemiesEliminated: 0,
    resonanceUses: 0,
  };
}

export function normalizeOperatorProfile(
  raw: Partial<OperatorProfile> | undefined,
  chassisId: ChassisId
): OperatorProfile {
  const base = getDefaultOperatorProfile(chassisId);
  if (!raw) return base;
  const xp = typeof raw.xp === 'number' && Number.isFinite(raw.xp) ? Math.max(0, raw.xp) : base.xp;
  const hydratedBelt: (GadgetId | null)[] = [null, null, null];
  if (Array.isArray(raw.equippedBelt)) {
    for (let i = 0; i < 3; i++) {
      hydratedBelt[i] = (raw.equippedBelt[i] as GadgetId | null) ?? null;
    }
  } else {
    hydratedBelt[0] = base.equippedBelt[0];
  }
  const level = getLevelFromXp(xp);
  const ownedSet = new Set<CosmeticId>([
    'COS_CAPE_NONE',
    'COS_HEAD_NONE',
    'COS_AURA_NONE',
    'COS_TRAIL_NONE',
    ...(Array.isArray(raw.ownedCosmetics) ? (raw.ownedCosmetics as CosmeticId[]) : []),
    ...(level >= MAX_OPERATOR_LEVEL ? APEX_LV100_COSMETICS : []),
  ]);
  const eqRaw = raw.equippedCosmetics;
  const equippedCosmetics: OperatorCosmetics = {
    cape: eqRaw?.cape && ownedSet.has(eqRaw.cape) ? eqRaw.cape : DEFAULT_OPERATOR_COSMETICS.cape,
    headgear: eqRaw?.headgear && ownedSet.has(eqRaw.headgear) ? eqRaw.headgear : DEFAULT_OPERATOR_COSMETICS.headgear,
    aura: eqRaw?.aura && ownedSet.has(eqRaw.aura) ? eqRaw.aura : DEFAULT_OPERATOR_COSMETICS.aura,
    trail: eqRaw?.trail && ownedSet.has(eqRaw.trail) ? eqRaw.trail : DEFAULT_OPERATOR_COSMETICS.trail,
  };
  return {
    xp,
    level,
    rigUpgrades: normalizeRigUpgrades(raw.rigUpgrades),
    craftedRelics: Array.isArray(raw.craftedRelics) ? Array.from(new Set(raw.craftedRelics)) : [...base.craftedRelics],
    equippedRelics: Array.isArray(raw.equippedRelics) ? [...raw.equippedRelics] : [...base.equippedRelics],
    gadgetInventory: raw.gadgetInventory ? { ...getDefaultGadgetInventory(), ...raw.gadgetInventory } : { ...base.gadgetInventory },
    equippedBelt: hydratedBelt,
    ownedCosmetics: Array.from(ownedSet),
    equippedCosmetics,
    runs: typeof raw.runs === 'number' ? raw.runs : 0,
    maxDepth: typeof raw.maxDepth === 'number' ? raw.maxDepth : 0,
    blocksDestroyed: typeof raw.blocksDestroyed === 'number' ? raw.blocksDestroyed : 0,
    enemiesEliminated: typeof raw.enemiesEliminated === 'number' ? raw.enemiesEliminated : 0,
    resonanceUses: typeof raw.resonanceUses === 'number' ? raw.resonanceUses : 0,
  };
}

export function getOperatorProfile(archive: ArchiveSave, chassisId: ChassisId = archive.selectedChassis): OperatorProfile {
  const stored = archive.operators?.[chassisId];
  if (stored) return normalizeOperatorProfile(stored, chassisId);
  if (chassisId === archive.selectedChassis) {
    return normalizeOperatorProfile(
      {
        xp: archive.xp,
        level: archive.rigLevel,
        rigUpgrades: archive.rigUpgrades,
        craftedRelics: archive.craftedRelics,
        equippedRelics: archive.equippedRelics,
        gadgetInventory: archive.gadgetInventory,
        equippedBelt: archive.equippedBelt,
        runs: archive.operatorMastery?.[chassisId]?.runs || 0,
        maxDepth: archive.operatorMastery?.[chassisId]?.maxDepth || 0,
        blocksDestroyed: archive.operatorMastery?.[chassisId]?.blocks || 0,
        resonanceUses: archive.operatorMastery?.[chassisId]?.resonanceUses || 0,
      },
      chassisId
    );
  }
  return getDefaultOperatorProfile(chassisId);
}

export function syncSelectedOperatorMirrors(archive: ArchiveSave): ArchiveSave {
  const active = getOperatorProfile(archive, archive.selectedChassis);
  return {
    ...archive,
    xp: active.xp,
    rigLevel: active.level,
    rigUpgrades: normalizeRigUpgrades(active.rigUpgrades),
    craftedRelics: [...active.craftedRelics],
    equippedRelics: [...active.equippedRelics],
    gadgetInventory: { ...active.gadgetInventory },
    equippedBelt: [...active.equippedBelt],
  };
}

export function updateOperatorProfile(
  archive: ArchiveSave,
  chassisId: ChassisId,
  updater: (prev: OperatorProfile) => OperatorProfile
): ArchiveSave {
  const prev = getOperatorProfile(archive, chassisId);
  const nextOp = normalizeOperatorProfile(updater(prev), chassisId);
  const nextArchive: ArchiveSave = {
    ...archive,
    operators: {
      ...(archive.operators || {}),
      [chassisId]: nextOp,
    },
  };
  return syncSelectedOperatorMirrors(nextArchive);
}

export function selectOperatorChassis(archive: ArchiveSave, chassisId: ChassisId): ArchiveSave {
  if (!archive.unlockedChassis.includes(chassisId)) return archive;
  const profile = getOperatorProfile(archive, chassisId);
  const next = syncSelectedOperatorMirrors({
    ...archive,
    selectedChassis: chassisId,
    operators: {
      ...(archive.operators || {}),
      [chassisId]: profile,
    },
  });
  saveArchive(next);
  return next;
}

export function buyOperatorUpgrade(
  archive: ArchiveSave,
  chassisId: ChassisId,
  key: keyof RigUpgrades,
  cost: number,
  reqDepth = 0
): ArchiveSave | null {
  const profile = getOperatorProfile(archive, chassisId);
  const curTier = profile.rigUpgrades[key] ?? 0;
  if (curTier >= 5 || getBestDepth(archive) < reqDepth || archive.isotopes < cost) return null;
  const next = updateOperatorProfile(
    {
      ...archive,
      isotopes: archive.isotopes - cost,
    },
    chassisId,
    (p) => ({
      ...p,
      rigUpgrades: {
        ...p.rigUpgrades,
        [key]: curTier + 1,
      },
    })
  );
  saveArchive(next);
  return next;
}

export function buyOperatorFieldKit(
  archive: ArchiveSave,
  chassisId: ChassisId,
  isoCost: number,
  gadgetsToAdd: Partial<Record<GadgetId, number>>
): ArchiveSave | null {
  if (archive.isotopes < isoCost) return null;
  const maxSlots = getMaxBeltSlots(archive);
  const next = updateOperatorProfile(
    {
      ...archive,
      isotopes: archive.isotopes - isoCost,
    },
    chassisId,
    (p) => {
      const inv = { ...p.gadgetInventory };
      const belt = [...p.equippedBelt];
      for (const [gidKey, qty] of Object.entries(gadgetsToAdd)) {
        const gid = gidKey as GadgetId;
        const addAmt = Math.max(0, qty || 0);
        if (addAmt <= 0) continue;
        inv[gid] = Math.min(9, (inv[gid] || 0) + addAmt);
        if (!belt.slice(0, maxSlots).includes(gid)) {
          const emptyIdx = belt.slice(0, maxSlots).indexOf(null);
          if (emptyIdx >= 0) belt[emptyIdx] = gid;
        }
      }
      return {
        ...p,
        gadgetInventory: inv,
        equippedBelt: belt,
      };
    }
  );
  saveArchive(next);
  return next;
}

export function getDefaultArchive(): ArchiveSave {
  const initialOp = getDefaultOperatorProfile('MKI_VERTICE');
  const secondOp = getDefaultOperatorProfile('MKI_BRISA');
  return {
    isotopes: 25,
    anomalyCores: 0,
    xp: initialOp.xp,
    rigLevel: initialOp.level,
    rigUpgrades: { ...initialOp.rigUpgrades },
    unlockedChassis: ['MKI_VERTICE', 'MKI_BRISA'],
    selectedChassis: 'MKI_VERTICE',
    unlockedModules: [...DEFAULT_UNLOCKED_MODULES],
    banishedModules: [],
    infra: {
      reroll: 1,
      banish: 0,
      initialInjection: 0,
      salvageCapsule: 0,
      elevatorUnlock: 0,
      beltSlots: 0,
      relicSlots: 0,
      supplyDrop: 0,
    },
    discoveredCodex: ['STRATUM_1'],
    discoveredLore: ['LORE_01_BITACORA'],
    mineralStats: {},
    totalRuns: 0,
    totalBlocksDestroyed: 0,
    bestCombo: 1,
    maxDepthCampaign: 0,
    maxDepthEndless: 0,
    bestSprintSeconds: null,
    campaignWins: 0,
    maxAscensionUnlocked: 1,
    totalSlagDestroyed: 0,
    totalParries: 0,
    bestChain: 0,
    lastDeathEcho: null,
    dailyCompletedDate: null,
    dailyBestDepth: 0,
    tutorialCompleted: false,
    materials: getDefaultMaterials(),
    craftedRelics: [...initialOp.craftedRelics],
    equippedRelics: [...initialOp.equippedRelics],
    gadgetInventory: { ...initialOp.gadgetInventory },
    equippedBelt: [...initialOp.equippedBelt],
    seenStoryIds: [],
    storyChoices: {},
    unlockedChapters: 1,
    claimedChallenges: [],
    challengeProgress: {},
    activeContracts: rollInitialContracts(),
    completedTrials: [],
    skipSeenDialogues: false,
    discoveredArtifacts: [],
    claimedArtifactMilestones: [],
    architectCrownUnlocked: false,
    operatorMastery: {},
    unlockedElevators: [],
    corporateKitClaimed: false,
    seenCinematicIds: [],
    reconstructionsCompleted: 0,
    operators: {
      MKI_VERTICE: initialOp,
      MKI_BRISA: secondOp,
    },
    discoveredEnemies: {},
  };
}

export function loadArchive(): ArchiveSave {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return getDefaultArchive();
    const parsed = JSON.parse(raw) as Partial<ArchiveSave>;
    const base = getDefaultArchive();
    const xp = typeof parsed.xp === 'number' ? parsed.xp : base.xp;
    const mergedMinerals: Record<string, MineralRecord> = {};
    if (parsed.mineralStats && typeof parsed.mineralStats === 'object') {
      for (const [k, v] of Object.entries(parsed.mineralStats)) {
        if (v && typeof v.destroyed === 'number') {
          mergedMinerals[k] = {
            destroyed: v.destroyed,
            deepestRow: typeof v.deepestRow === 'number' ? v.deepestRow : 0,
          };
        }
      }
    }
    const maxCampaign = typeof parsed.maxDepthCampaign === 'number' ? parsed.maxDepthCampaign : 0;
    const derivedChapters = Math.max(
      typeof parsed.unlockedChapters === 'number' ? parsed.unlockedChapters : 1,
      maxCampaign >= 4450
        ? 8
        : maxCampaign >= 3850
          ? 7
          : maxCampaign >= 3200
            ? 6
            : maxCampaign >= 2550
              ? 5
              : maxCampaign >= 1900
                ? 4
                : maxCampaign >= 1250
                  ? 3
                  : maxCampaign >= 600
                    ? 2
                    : 1
    );

    const hydratedBelt: (GadgetId | null)[] = [null, null, null];
    if (Array.isArray(parsed.equippedBelt)) {
      for (let i = 0; i < 3; i++) {
        hydratedBelt[i] = (parsed.equippedBelt[i] as GadgetId | null) ?? null;
      }
    } else {
      hydratedBelt[0] = base.equippedBelt[0];
    }

    const unlockedList = Array.from(new Set([...base.unlockedChassis, ...(parsed.unlockedChassis || [])]));
    const selectedChassis: ChassisId =
      parsed.selectedChassis && unlockedList.includes(parsed.selectedChassis)
        ? parsed.selectedChassis
        : base.selectedChassis;

    const migratedOperators: Partial<Record<ChassisId, OperatorProfile>> = {};
    if (parsed.operators && typeof parsed.operators === 'object') {
      for (const chId of Object.keys(parsed.operators) as ChassisId[]) {
        migratedOperators[chId] = normalizeOperatorProfile(parsed.operators[chId], chId);
      }
    } else {
      migratedOperators[selectedChassis] = normalizeOperatorProfile(
        {
          xp,
          level: getLevelFromXp(xp),
          rigUpgrades: parsed.rigUpgrades,
          craftedRelics: parsed.craftedRelics,
          equippedRelics: parsed.equippedRelics,
          gadgetInventory: parsed.gadgetInventory,
          equippedBelt: hydratedBelt,
          runs: parsed.operatorMastery?.[selectedChassis]?.runs || 0,
          maxDepth: parsed.operatorMastery?.[selectedChassis]?.maxDepth || 0,
          blocksDestroyed: parsed.operatorMastery?.[selectedChassis]?.blocks || 0,
          resonanceUses: parsed.operatorMastery?.[selectedChassis]?.resonanceUses || 0,
        },
        selectedChassis
      );
    }
    for (const chId of unlockedList) {
      if (!migratedOperators[chId]) {
        const mast = parsed.operatorMastery?.[chId];
        migratedOperators[chId] = normalizeOperatorProfile(
          mast
            ? {
                runs: mast.runs,
                maxDepth: mast.maxDepth,
                blocksDestroyed: mast.blocks,
                resonanceUses: mast.resonanceUses,
              }
            : undefined,
          chId
        );
      }
    }

    const hydratedArchive: ArchiveSave = {
      ...base,
      ...parsed,
      xp,
      rigLevel: getLevelFromXp(xp),
      rigUpgrades: normalizeRigUpgrades(parsed.rigUpgrades),
      infra: { ...base.infra, ...(parsed.infra || {}) },
      unlockedChassis: unlockedList,
      selectedChassis,
      unlockedModules: Array.from(new Set([...DEFAULT_UNLOCKED_MODULES, ...(parsed.unlockedModules || [])])),
      discoveredCodex: Array.from(new Set([...base.discoveredCodex, ...(parsed.discoveredCodex || [])])),
      discoveredLore: Array.from(new Set([...base.discoveredLore, ...(parsed.discoveredLore || [])])),
      mineralStats: mergedMinerals,
      materials: parsed.materials ? { ...EMPTY_MATERIAL_BAG, ...parsed.materials } : getDefaultMaterials(),
      craftedRelics: Array.isArray(parsed.craftedRelics) ? parsed.craftedRelics : [],
      equippedRelics: Array.isArray(parsed.equippedRelics) ? parsed.equippedRelics : [],
      gadgetInventory: parsed.gadgetInventory
        ? { ...getDefaultGadgetInventory(), ...parsed.gadgetInventory }
        : getDefaultGadgetInventory(),
      equippedBelt: hydratedBelt,
      seenStoryIds: Array.isArray(parsed.seenStoryIds) ? parsed.seenStoryIds : [],
      storyChoices: parsed.storyChoices && typeof parsed.storyChoices === 'object' ? parsed.storyChoices : {},
      unlockedChapters: derivedChapters,
      claimedChallenges: Array.isArray(parsed.claimedChallenges) ? parsed.claimedChallenges : [],
      challengeProgress:
        parsed.challengeProgress && typeof parsed.challengeProgress === 'object' ? parsed.challengeProgress : {},
      activeContracts:
        Array.isArray(parsed.activeContracts) && parsed.activeContracts.length > 0
          ? parsed.activeContracts
          : rollInitialContracts(),
      completedTrials: Array.isArray(parsed.completedTrials) ? parsed.completedTrials : [],
      skipSeenDialogues: Boolean(parsed.skipSeenDialogues),
      discoveredArtifacts: Array.isArray(parsed.discoveredArtifacts)
        ? (Array.from(new Set(parsed.discoveredArtifacts)) as ArtifactId[])
        : [],
      claimedArtifactMilestones: Array.isArray(parsed.claimedArtifactMilestones)
        ? parsed.claimedArtifactMilestones
        : [],
      architectCrownUnlocked: Boolean(parsed.architectCrownUnlocked),
      operatorMastery:
        parsed.operatorMastery && typeof parsed.operatorMastery === 'object' ? parsed.operatorMastery : {},
      unlockedElevators: Array.isArray(parsed.unlockedElevators)
        ? Array.from(new Set(parsed.unlockedElevators.filter((n) => typeof n === 'number' && n > 0))).sort(
            (a, b) => a - b
          )
        : [],
      corporateKitClaimed: Boolean(parsed.corporateKitClaimed),
      seenCinematicIds: Array.isArray(parsed.seenCinematicIds) ? parsed.seenCinematicIds : [],
      reconstructionsCompleted:
        typeof parsed.reconstructionsCompleted === 'number' ? parsed.reconstructionsCompleted : 0,
      operators: migratedOperators,
      discoveredEnemies:
        parsed.discoveredEnemies && typeof parsed.discoveredEnemies === 'object' ? parsed.discoveredEnemies : {},
    };
    return syncSelectedOperatorMirrors(hydratedArchive);
  } catch {
    return getDefaultArchive();
  }
}

export function saveArchive(data: ArchiveSave): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore quota errors
  }
}

export function getMaxRelicSlots(archive: ArchiveSave): number {
  return Math.min(3, 1 + (archive.infra?.relicSlots || 0));
}

export function getMaxBeltSlots(archive: ArchiveSave): number {
  return Math.min(3, 1 + (archive.infra?.beltSlots || 0));
}

export function getBestDepth(archive: ArchiveSave): number {
  return Math.max(archive.maxDepthCampaign || 0, archive.maxDepthEndless || 0);
}

export function canAffordMaterials(bag: MaterialBag, cost: Partial<MaterialBag>): boolean {
  for (const [k, amt] of Object.entries(cost)) {
    const id = k as MaterialId;
    if ((bag[id] || 0) < (amt || 0)) return false;
  }
  return true;
}

export function subtractMaterials(bag: MaterialBag, cost: Partial<MaterialBag>): MaterialBag {
  const next = { ...bag };
  for (const [k, amt] of Object.entries(cost)) {
    const id = k as MaterialId;
    next[id] = Math.max(0, (next[id] || 0) - (amt || 0));
  }
  return next;
}

export function addMaterialsToBag(bag: MaterialBag, delta: Partial<MaterialBag>): MaterialBag {
  const next = { ...bag };
  for (const [k, amt] of Object.entries(delta)) {
    const id = k as MaterialId;
    next[id] = (next[id] || 0) + (amt || 0);
  }
  return next;
}

export function craftRelic(
  archive: ArchiveSave,
  relicId: RelicId,
  targetChassis: ChassisId = archive.selectedChassis
): ArchiveSave | null {
  const def = RELICS.find((r) => r.id === relicId);
  if (!def) return null;
  const profile = getOperatorProfile(archive, targetChassis);
  if (profile.craftedRelics.includes(relicId)) return null;
  if (getBestDepth(archive) < (def.minDepth ?? 0)) return null;
  if (archive.isotopes < def.isoCost || !canAffordMaterials(archive.materials, def.matCost)) return null;

  const maxSlots = getMaxRelicSlots(archive);
  const autoEquip = profile.equippedRelics.length < maxSlots;
  const next = updateOperatorProfile(
    {
      ...archive,
      isotopes: archive.isotopes - def.isoCost,
      materials: subtractMaterials(archive.materials, def.matCost),
    },
    targetChassis,
    (p) => ({
      ...p,
      craftedRelics: [...p.craftedRelics, relicId],
      equippedRelics: autoEquip ? [...p.equippedRelics, relicId] : [...p.equippedRelics],
    })
  );
  saveArchive(next);
  return next;
}

export function toggleEquipRelic(
  archive: ArchiveSave,
  relicId: RelicId,
  targetChassis: ChassisId = archive.selectedChassis
): ArchiveSave {
  const profile = getOperatorProfile(archive, targetChassis);
  if (!profile.craftedRelics.includes(relicId)) return archive;
  const equipped = [...profile.equippedRelics];
  const idx = equipped.indexOf(relicId);
  if (idx >= 0) {
    equipped.splice(idx, 1);
  } else {
    const maxSlots = getMaxRelicSlots(archive);
    if (equipped.length >= maxSlots) {
      equipped.shift();
    }
    equipped.push(relicId);
  }
  const next = updateOperatorProfile(archive, targetChassis, (p) => ({
    ...p,
    equippedRelics: equipped,
  }));
  saveArchive(next);
  return next;
}

export function craftGadget(
  archive: ArchiveSave,
  gadgetId: GadgetId,
  targetChassis: ChassisId = archive.selectedChassis
): ArchiveSave | null {
  const def = GADGETS.find((g) => g.id === gadgetId);
  if (!def) return null;
  if (getBestDepth(archive) < (def.minDepth ?? 0)) return null;
  const profile = getOperatorProfile(archive, targetChassis);
  const owned = profile.gadgetInventory[gadgetId] || 0;
  if (owned >= def.maxStack) return null;
  if (archive.isotopes < def.isoCost || !canAffordMaterials(archive.materials, def.matCost)) return null;

  const belt = [...profile.equippedBelt];
  const maxSlots = getMaxBeltSlots(archive);
  if (!belt.slice(0, maxSlots).includes(gadgetId)) {
    const emptyIdx = belt.slice(0, maxSlots).indexOf(null);
    if (emptyIdx >= 0) {
      belt[emptyIdx] = gadgetId;
    }
  }

  const next = updateOperatorProfile(
    {
      ...archive,
      isotopes: archive.isotopes - def.isoCost,
      materials: subtractMaterials(archive.materials, def.matCost),
    },
    targetChassis,
    (p) => ({
      ...p,
      gadgetInventory: {
        ...p.gadgetInventory,
        [gadgetId]: (p.gadgetInventory[gadgetId] || 0) + 1,
      },
      equippedBelt: belt,
    })
  );
  saveArchive(next);
  return next;
}

export function setBeltSlot(
  archive: ArchiveSave,
  slotIdx: number,
  gadgetId: GadgetId | null,
  targetChassis: ChassisId = archive.selectedChassis
): ArchiveSave {
  const maxSlots = getMaxBeltSlots(archive);
  if (slotIdx < 0 || slotIdx >= maxSlots) return archive;
  const profile = getOperatorProfile(archive, targetChassis);
  if (gadgetId && (profile.gadgetInventory[gadgetId] || 0) <= 0) return archive;
  const belt = [...profile.equippedBelt];
  belt[slotIdx] = gadgetId;
  const next = updateOperatorProfile(archive, targetChassis, (p) => ({
    ...p,
    equippedBelt: belt,
  }));
  saveArchive(next);
  return next;
}

export function getChallengeProgressValue(archive: ArchiveSave, key: string): number {
  switch (key) {
    case 'bestDepth':
      return Math.max(archive.maxDepthCampaign || 0, archive.maxDepthEndless || 0);
    case 'totalBlocks':
      return archive.totalBlocksDestroyed || 0;
    case 'totalSlag':
      return archive.totalSlagDestroyed || 0;
    case 'totalParries':
      return archive.totalParries || 0;
    case 'bestCombo':
      return archive.bestCombo || 1;
    case 'bestChain':
      return archive.bestChain || 0;
    case 'relicsCrafted':
      return (archive.craftedRelics || []).length;
    case 'artifactsFound':
      return (archive.discoveredArtifacts || []).length;
    default:
      return archive.challengeProgress?.[key] || 0;
  }
}

export function getOperatorMasteryRank(rec?: OperatorMasteryRecord): {
  rank: number;
  title: string;
  nextBlocks: number;
} {
  const blocks = rec?.blocks || 0;
  if (blocks >= 1600) return { rank: 5, title: 'Leyenda Subterránea', nextBlocks: 1600 };
  if (blocks >= 800) return { rank: 4, title: 'Maestro del Pozo', nextBlocks: 1600 };
  if (blocks >= 350) return { rank: 3, title: 'Veterano de Sondeo', nextBlocks: 800 };
  if (blocks >= 120) return { rank: 2, title: 'Explorador de Vetas', nextBlocks: 350 };
  return { rank: 1, title: 'Recluta de Descenso', nextBlocks: 120 };
}

export function claimArtifactMilestone(archive: ArchiveSave, milestoneId: string): ArchiveSave | null {
  const claimed = new Set(archive.claimedArtifactMilestones || []);
  if (claimed.has(milestoneId)) return null;
  const def = ARTIFACT_MILESTONES.find((m) => m.id === milestoneId);
  if (!def) return null;
  const count = (archive.discoveredArtifacts || []).length;
  if (count < def.required) return null;

  const nextInventory = { ...(archive.gadgetInventory || getDefaultGadgetInventory()) };
  for (const [k, v] of Object.entries(def.rewardGadgets || {})) {
    const gid = k as GadgetId;
    const cap = GADGETS.find((g) => g.id === gid)?.maxStack || 9;
    nextInventory[gid] = Math.min(cap, (nextInventory[gid] || 0) + (v || 0));
  }

  const nextLore = new Set(archive.discoveredLore || ['LORE_01_BITACORA']);
  if (def.isGrandPrize) {
    nextLore.add('LORE_24_CORONA_ARQUITECTO');
  }

  const next: ArchiveSave = {
    ...archive,
    isotopes: archive.isotopes + def.rewardIso,
    anomalyCores: archive.anomalyCores + def.rewardCores,
    materials: addMaterialsToBag(archive.materials || EMPTY_MATERIAL_BAG, def.rewardMats),
    gadgetInventory: nextInventory,
    claimedArtifactMilestones: [...claimed, milestoneId],
    architectCrownUnlocked: Boolean(archive.architectCrownUnlocked || def.isGrandPrize),
    discoveredLore: Array.from(nextLore),
  };
  saveArchive(next);
  return next;
}

export function claimChallengeReward(archive: ArchiveSave, challengeId: string): ArchiveSave | null {
  if (archive.claimedChallenges.includes(challengeId)) return null;
  const def = CHALLENGES.find((c) => c.id === challengeId);
  if (!def) return null;
  if (getChallengeProgressValue(archive, def.progressKey) < def.target) return null;

  const next: ArchiveSave = {
    ...archive,
    isotopes: archive.isotopes + def.rewardIso,
    anomalyCores: archive.anomalyCores + (def.rewardCores || 0),
    materials: addMaterialsToBag(archive.materials, def.rewardMats),
    claimedChallenges: [...archive.claimedChallenges, challengeId],
  };
  saveArchive(next);
  return next;
}

export function claimContractReward(archive: ArchiveSave, contractId: string): ArchiveSave | null {
  const st = archive.activeContracts.find((c) => c.id === contractId);
  if (!st || !st.completed || st.claimed) return null;
  const def = CONTRACT_POOL.find((c) => c.id === contractId);
  if (!def) return null;

  const updatedContracts: ActiveContractState[] = archive.activeContracts.map((c) =>
    c.id === contractId ? { ...c, claimed: true } : c
  );

  const next: ArchiveSave = {
    ...archive,
    isotopes: archive.isotopes + def.rewardIso,
    materials: addMaterialsToBag(archive.materials, def.rewardMats),
    activeContracts: updatedContracts,
  };
  saveArchive(next);
  return next;
}

export function refreshCompletedContracts(archive: ArchiveSave): ArchiveSave {
  const activeIds = archive.activeContracts.filter((c) => !c.claimed).map((c) => c.id);
  const rolled = rollInitialContracts(activeIds);
  let rIdx = 0;
  const nextContracts = archive.activeContracts.map((c) => {
    if (!c.claimed) return c;
    const replacement = rolled[rIdx % rolled.length];
    rIdx++;
    return replacement;
  });
  const next: ArchiveSave = { ...archive, activeContracts: nextContracts };
  saveArchive(next);
  return next;
}

export function applyRunResultToArchive(
  current: ArchiveSave,
  summary: RunSummary,
  discoveredInRun: string[],
  isDaily: boolean,
  dailyDateStr: string
): { updated: ArchiveSave; newUnlocks: string[] } {
  const opPrev = getOperatorProfile(current, summary.chassis);
  const prevLevel = opPrev.level || getLevelFromXp(opPrev.xp || 0);
  const baseEarnedXp = summary.xpEarned ?? 0;
  const earnedXp = prevLevel >= 25 ? Math.round(baseEarnedXp * 1.04) : baseEarnedXp;
  const nextOpXp = (opPrev.xp || 0) + earnedXp;
  const nextLevel = getLevelFromXp(nextOpXp);

  // Merge mineral stats from this run
  const mergedMinerals: Record<string, MineralRecord> = {};
  for (const [k, v] of Object.entries(current.mineralStats || {})) {
    mergedMinerals[k] = { ...v };
  }
  let runTotalBlocks = 0;
  if (summary.mineralStats) {
    for (const [kind, rec] of Object.entries(summary.mineralStats)) {
      runTotalBlocks += rec.destroyed;
      const prev = mergedMinerals[kind];
      mergedMinerals[kind] = {
        destroyed: (prev?.destroyed || 0) + rec.destroyed,
        deepestRow: Math.max(prev?.deepestRow || 0, rec.deepestRow),
      };
    }
  }

  // Merge earned + banked materials (100% banked + 100% on victory or 75% on death)
  const rawEarned = summary.materialsEarned || EMPTY_MATERIAL_BAG;
  const rawBanked = summary.materialsBanked || EMPTY_MATERIAL_BAG;
  const salvageEarned: Partial<MaterialBag> = {};
  for (const k of Object.keys(rawEarned) as MaterialId[]) {
    const val = rawEarned[k] || 0;
    if (val > 0) {
      salvageEarned[k] = summary.victory ? val : Math.max(1, Math.ceil(val * 0.75));
    }
  }
  const withBanked = addMaterialsToBag(current.materials || EMPTY_MATERIAL_BAG, rawBanked);
  const nextMaterials = addMaterialsToBag(withBanked, salvageEarned);

  // Deduct used belt consumables strictly from THIS operator's inventory and belt
  const nextInventory = { ...(opPrev.gadgetInventory || getDefaultGadgetInventory()) };
  if (summary.consumedBeltSlots && summary.consumedBeltSlots.length > 0) {
    for (const gid of summary.consumedBeltSlots) {
      nextInventory[gid] = Math.max(0, (nextInventory[gid] || 0) - 1);
    }
  }
  const nextBelt = [...(opPrev.equippedBelt || [null, null, null])].map((gid) =>
    gid && (nextInventory[gid] || 0) > 0 ? gid : null
  );

  // Compute newly discovered lore fragments (strictly gated on real activity in THIS run!)
  const prevLore = new Set(current.discoveredLore || ['LORE_01_BITACORA']);
  const runLore = new Set([...prevLore, ...(summary.discoveredLore || [])]);
  const runActive =
    runTotalBlocks > 0 ||
    summary.parries > 0 ||
    (summary.enemiesKilled || 0) > 0 ||
    (summary.discoveredArtifacts?.length || 0) > 0 ||
    (summary.gadgetsUsed || 0) > 0 ||
    summary.depthMeters >= 40;
  const runMins = summary.mineralStats || {};

  if (runActive) {
    if (summary.maxChain >= 4 || ((summary.maxCombo || 1) >= 6 && runTotalBlocks >= 15)) {
      runLore.add('LORE_04_CADENA');
    }
    if ((runMins.SOLID?.destroyed || 0) >= 40) {
      runLore.add('LORE_02_VETA_ROJA');
    }
    if (summary.parries >= 2) {
      runLore.add('LORE_06_PARRY');
    }
    if ((summary.bouncesTriggered || 0) >= 2 || (runMins.GRAVEL?.destroyed || 0) >= 8) {
      runLore.add('LORE_11_GRAVA');
    }
    if ((summary.acidMelts || 0) >= 3 || (runMins.GAS_POCKET?.destroyed || 0) >= 3) {
      runLore.add('LORE_12_QUIMICA');
    }
    if ((summary.cachesOpened || 0) >= 1) {
      runLore.add('LORE_13_BOVEDAS');
    }
    if ((summary.gadgetsUsed || 0) >= 2) {
      runLore.add('LORE_14_FORJA');
    }
    if ((summary.bossesDefeated || 0) >= 1) {
      runLore.add('LORE_15_GUARDIANES');
    }
    if (summary.depthMeters >= 3000) {
      runLore.add('LORE_16_CRONOLITO');
    }
    if ((summary.acidMelts || 0) >= 4 || summary.depthMeters >= 450) {
      runLore.add('LORE_36_ACUIFEROS');
    }
    if ((summary.enemiesKilled || 0) >= 3) {
      runLore.add('LORE_37_DRONES_EVASIVOS');
    }
    if ((summary.enemiesCrushed || 0) >= 2 || summary.depthMeters >= 700) {
      runLore.add('LORE_38_ZAPADORES_TRAMPA');
    }
    if (summary.depthMeters >= 1100 || (summary.enemiesKilled || 0) >= 6) {
      runLore.add('LORE_39_MIMICOS_FAUNA');
    }
    if (summary.depthMeters >= 1900) {
      runLore.add('LORE_40_ESPECTRO_FASE');
    }
    if (summary.depthMeters >= 2800) {
      runLore.add('LORE_41_ARCONTE');
    }
  }

  // Merge discovered Artifacts & Operator Mastery
  const prevArtifacts = new Set<ArtifactId>(current.discoveredArtifacts || []);
  const nextArtifacts = new Set<ArtifactId>(prevArtifacts);
  for (const artId of summary.discoveredArtifacts || []) {
    nextArtifacts.add(artId);
  }
  const prevMastery = current.operatorMastery || {};
  const chPrev = prevMastery[summary.chassis] || { runs: 0, maxDepth: 0, blocks: 0, resonanceUses: 0 };
  const nextMastery: Partial<Record<ChassisId, OperatorMasteryRecord>> = {
    ...prevMastery,
    [summary.chassis]: {
      runs: chPrev.runs + 1,
      maxDepth: Math.max(chPrev.maxDepth, summary.depthMeters),
      blocks: chPrev.blocks + runTotalBlocks,
      resonanceUses: chPrev.resonanceUses + (summary.resonanceUsed || 0),
    },
  };

  if (runActive) {
    if (nextArtifacts.size >= 1) runLore.add('LORE_17_COLAPSO_2149');
    if ((current.totalRuns || 0) + 1 >= 5 && summary.depthMeters >= 150) runLore.add('LORE_18_PRIMERA_BRIGADA');
    if (nextArtifacts.size >= 3) runLore.add('LORE_19_ARTEFACTOS_RELIC');
    if ((summary.resonanceUsed || 0) >= 1) runLore.add('LORE_20_RESONANCIA_OPERADOR');
    if (nextArtifacts.size >= 6 || (Object.keys(nextMastery).length >= 2 && summary.depthMeters >= 200)) {
      runLore.add('LORE_21_VANGUARDIA_NORA_BRAM');
    }
    if (nextArtifacts.size >= 8 || summary.depthMeters >= 1200) runLore.add('LORE_22_IGNIS_MANTO');
    if (nextArtifacts.size >= 10 || summary.depthMeters >= 1500) runLore.add('LORE_23_ORSON_CONTENCION');
  }

  // Merge challenge progress
  const nextProgress = { ...(current.challengeProgress || {}) };
  nextProgress.geodesBroken = (nextProgress.geodesBroken || 0) + (summary.geodesBroken || 0);
  nextProgress.bouncesTriggered = (nextProgress.bouncesTriggered || 0) + (summary.bouncesTriggered || 0);
  nextProgress.acidMelts = (nextProgress.acidMelts || 0) + (summary.acidMelts || 0);
  nextProgress.cachesOpened = (nextProgress.cachesOpened || 0) + (summary.cachesOpened || 0);
  nextProgress.bossesDefeated = (nextProgress.bossesDefeated || 0) + (summary.bossesDefeated || 0);
  nextProgress.gadgetsUsed = (nextProgress.gadgetsUsed || 0) + (summary.gadgetsUsed || 0);
  nextProgress.resonanceUsed = (nextProgress.resonanceUsed || 0) + (summary.resonanceUsed || 0);
  nextProgress.artifactsFound = nextArtifacts.size;

  // Advance rotating contracts
  const nextContracts: ActiveContractState[] = (current.activeContracts || []).map((st) => {
    if (st.claimed || st.completed) return st;
    const def = CONTRACT_POOL.find((d) => d.id === st.id);
    if (!def) return st;
    let delta = 0;
    let isMaxMetric = false;
    switch (def.metric) {
      case 'DEPTH':
        delta = summary.depthMeters;
        break;
      case 'SLAG':
        delta = summary.slagDestroyed;
        break;
      case 'GEODES':
        delta = summary.geodesBroken || 0;
        break;
      case 'PARRIES':
        delta = summary.parries;
        break;
      case 'COMBO':
        delta = summary.maxCombo || 1;
        isMaxMetric = true;
        break;
      case 'CHAIN':
        delta = summary.maxChain;
        isMaxMetric = true;
        break;
      case 'BOUNCES':
        delta = summary.bouncesTriggered || 0;
        break;
      case 'CACHES':
        delta = summary.cachesOpened || 0;
        break;
    }
    const nextVal = isMaxMetric ? Math.max(st.progress, delta) : st.progress + delta;
    return {
      ...st,
      progress: Math.min(def.target, nextVal),
      completed: nextVal >= def.target,
    };
  });

  // Unlock chapters by depth reached (8 chapters spanning 0..5,000m)
  const chapterFromDepth =
    summary.depthMeters >= 4450
      ? 8
      : summary.depthMeters >= 3850
        ? 7
        : summary.depthMeters >= 3200
          ? 6
          : summary.depthMeters >= 2550
            ? 5
            : summary.depthMeters >= 1900
              ? 4
              : summary.depthMeters >= 1250
                ? 3
                : summary.depthMeters >= 600
                  ? 2
                  : 1;

  const mergedEnemies: Partial<Record<EnemySpeciesId, { seen: number; killed: number; crushed: number }>> = {
    ...(current.discoveredEnemies || {}),
  };
  if (summary.enemyStats) {
    for (const [spKey, rec] of Object.entries(summary.enemyStats)) {
      const sp = spKey as EnemySpeciesId;
      if (!rec) continue;
      const prevE = mergedEnemies[sp] || { seen: 0, killed: 0, crushed: 0 };
      mergedEnemies[sp] = {
        seen: prevE.seen + (rec.seen || 0),
        killed: prevE.killed + (rec.killed || 0),
        crushed: prevE.crushed + (rec.crushed || 0),
      };
    }
  }

  const nextOpProfile: OperatorProfile = normalizeOperatorProfile(
    {
      ...opPrev,
      xp: nextOpXp,
      level: nextLevel,
      gadgetInventory: nextInventory,
      equippedBelt: nextBelt,
      runs: opPrev.runs + 1,
      maxDepth: Math.max(opPrev.maxDepth, summary.depthMeters),
      blocksDestroyed: opPrev.blocksDestroyed + runTotalBlocks,
      enemiesEliminated: opPrev.enemiesEliminated + (summary.enemiesKilled || 0),
      resonanceUses: opPrev.resonanceUses + (summary.resonanceUsed || 0),
    },
    summary.chassis
  );

  const next: ArchiveSave = syncSelectedOperatorMirrors({
    ...current,
    unlockedChassis: [...current.unlockedChassis],
    unlockedModules: [...current.unlockedModules],
    discoveredCodex: Array.from(new Set([...current.discoveredCodex, ...discoveredInRun])),
    discoveredLore: Array.from(runLore),
    mineralStats: mergedMinerals,
    totalRuns: (current.totalRuns || 0) + 1,
    totalBlocksDestroyed: (current.totalBlocksDestroyed || 0) + runTotalBlocks,
    bestCombo: Math.max(current.bestCombo || 1, summary.maxCombo || 1),
    materials: nextMaterials,
    seenStoryIds: Array.from(new Set([...(current.seenStoryIds || []), ...(summary.seenStoryIds || [])])),
    storyChoices: { ...(current.storyChoices || {}), ...(summary.storyChoicesMade || {}) },
    unlockedChapters: Math.max(current.unlockedChapters || 1, chapterFromDepth),
    challengeProgress: nextProgress,
    activeContracts: nextContracts,
    completedTrials: [...(current.completedTrials || [])],
    discoveredArtifacts: Array.from(nextArtifacts),
    claimedArtifactMilestones: [...(current.claimedArtifactMilestones || [])],
    architectCrownUnlocked: Boolean(current.architectCrownUnlocked),
    operatorMastery: nextMastery,
    unlockedElevators: Array.from(
      new Set([...(current.unlockedElevators || []), ...(summary.elevatorsBuilt || [])])
    ).sort((a, b) => a - b),
    corporateKitClaimed: Boolean(
      current.corporateKitClaimed || (summary.elevatorsBuilt || []).includes(350)
    ),
    seenCinematicIds: [...(current.seenCinematicIds || [])],
    reconstructionsCompleted: current.reconstructionsCompleted || 0,
    operators: {
      ...(current.operators || {}),
      [summary.chassis]: nextOpProfile,
    },
    discoveredEnemies: mergedEnemies,
  });

  const newUnlocks: string[] = [];
  if (nextLevel > prevLevel) {
    const chName = CHASSIS_LIST.find((c) => c.id === summary.chassis)?.callsign || 'Operador';
    newUnlocks.push(`${chName}: Nivel ${nextLevel} alcanzado`);
    if (prevLevel < MAX_OPERATOR_LEVEL && nextLevel >= MAX_OPERATOR_LEVEL) {
      newUnlocks.push(`${chName}: NIVEL 100 ÁPICE · Habilidad Suprema y Set Mítico Áureo desbloqueados`);
    }
  }

  for (const artId of nextArtifacts) {
    if (!prevArtifacts.has(artId)) {
      const def = ARTIFACTS.find((a) => a.id === artId);
      if (def) {
        newUnlocks.push(`Artefacto hallado: ${def.name}`);
      }
    }
  }

  for (const fragId of runLore) {
    if (!prevLore.has(fragId)) {
      const def = LORE_FRAGMENTS.find((f) => f.id === fragId);
      if (def) {
        newUnlocks.push(`Archivo recuperado: ${def.title}`);
      }
    }
  }

  next.isotopes += summary.isotopesSaved;
  next.anomalyCores += summary.anomalyCoresEarned;
  next.totalSlagDestroyed += summary.slagDestroyed;
  next.totalParries += summary.parries;
  if (summary.maxChain > next.bestChain) next.bestChain = summary.maxChain;

  if (summary.mode === 'CAMPAIGN') {
    if (summary.depthMeters > next.maxDepthCampaign) {
      next.maxDepthCampaign = summary.depthMeters;
    }
    if (summary.victory) {
      next.campaignWins += 1;
      if (summary.ascension >= next.maxAscensionUnlocked && next.maxAscensionUnlocked < 10) {
        next.maxAscensionUnlocked += 1;
        newUnlocks.push(`Protocolo de Profundidad Nivel ${next.maxAscensionUnlocked}`);
      }
    }
  } else if (summary.mode === 'ENDLESS') {
    if (summary.depthMeters > next.maxDepthEndless) {
      next.maxDepthEndless = summary.depthMeters;
    }
  } else if (summary.mode === 'SPRINT_500' && summary.victory) {
    if (next.bestSprintSeconds === null || summary.durationSeconds < next.bestSprintSeconds) {
      next.bestSprintSeconds = summary.durationSeconds;
    }
  } else if (summary.mode === 'TRIAL' && summary.victory && summary.trialId) {
    if (!next.completedTrials.includes(summary.trialId)) {
      next.completedTrials.push(summary.trialId);
      newUnlocks.push(`Prueba de Élite completada: ${summary.trialId}`);
    }
  }

  // Merge newly built in-situ elevators into newUnlocks notifications
  for (const elDepth of summary.elevatorsBuilt || []) {
    if (!(current.unlockedElevators || []).includes(elDepth)) {
      newUnlocks.push(`Ascensor construido: Estación ${elDepth}m`);
    }
  }

  if (isDaily) {
    next.dailyCompletedDate = dailyDateStr;
    if (summary.depthMeters > next.dailyBestDepth) {
      next.dailyBestDepth = summary.depthMeters;
    }
  }

  // Ghost Echo persistence on death
  if (!summary.victory && summary.modules.length > 0 && summary.depthMeters >= 60) {
    const lostModule = summary.modules[summary.modules.length - 1];
    next.lastDeathEcho = {
      depth: summary.depthMeters,
      moduleId: lostModule.id,
    };
  } else if (summary.victory) {
    next.lastDeathEcho = null;
  }

  // Chassis unlocks
  const unlockChassis = (id: ChassisId, label: string) => {
    if (!next.unlockedChassis.includes(id)) {
      next.unlockedChassis.push(id);
      newUnlocks.push(`Personaje desbloqueado: ${label}`);
    }
  };

  if (summary.depthMeters >= 900) {
    unlockChassis('MKII_ESPECTRO', 'Sable · Espectro');
  }
  if (next.totalSlagDestroyed >= 450 && (getBestDepth(next) >= 1100 || summary.depthMeters >= 1100)) {
    unlockChassis('MKIII_YUNQUE', 'Bram · Yunque');
  }
  if ((summary.maxChain >= 5 && getBestDepth(next) >= 1500) || summary.depthMeters >= 1800) {
    unlockChassis('MKVII_PIRO', 'Ignis · Crisol');
  }
  if ((summary.parries >= 10 && getBestDepth(next) >= 2100) || summary.depthMeters >= 2400) {
    unlockChassis('MKIV_METRONOMO', 'Lyra · Cadencia');
  }
  if ((nextProgress.bossesDefeated || 0) >= 4 || summary.depthMeters >= 3200) {
    unlockChassis('MKV_TITAN', 'Orson · Titán');
  }
  if (summary.depthMeters >= 4000) {
    unlockChassis('MKVI_QUANTUM', 'Vex · Cuántico');
  }

  saveArchive(next);
  return { updated: next, newUnlocks };
}

export function recordBuiltElevator(
  archive: ArchiveSave,
  depth: number,
  archiveIsoSpent: number,
  archiveMatSpent: Partial<MaterialBag>,
  isCorporateFunded = false
): ArchiveSave {
  const nextElevators = Array.from(new Set([...(archive.unlockedElevators || []), depth])).sort(
    (a, b) => a - b
  );
  const nextLore = new Set(archive.discoveredLore || ['LORE_01_BITACORA']);
  nextLore.add('LORE_33_ASCENSORES');
  const next: ArchiveSave = {
    ...archive,
    isotopes: Math.max(0, archive.isotopes - Math.max(0, archiveIsoSpent)),
    materials: subtractMaterials(archive.materials || EMPTY_MATERIAL_BAG, archiveMatSpent),
    unlockedElevators: nextElevators,
    corporateKitClaimed: Boolean(archive.corporateKitClaimed || isCorporateFunded || depth === 350),
    discoveredLore: Array.from(nextLore),
  };
  saveArchive(next);
  return next;
}

export function canAffordBodyReconstruction(archive: ArchiveSave, depth: number): boolean {
  if (depth <= 0) return true;
  if (!(archive.unlockedElevators || []).includes(depth)) return false;
  const cost = getReconstructionCost(depth, archive.infra?.elevatorUnlock || 0);
  return (
    archive.isotopes >= cost.isoCost &&
    canAffordMaterials(archive.materials || EMPTY_MATERIAL_BAG, cost.matCost)
  );
}

export function payBodyReconstruction(archive: ArchiveSave, depth: number): ArchiveSave | null {
  if (depth <= 0) return archive;
  if (!canAffordBodyReconstruction(archive, depth)) return null;
  const cost = getReconstructionCost(depth, archive.infra?.elevatorUnlock || 0);
  const nextLore = new Set(archive.discoveredLore || ['LORE_01_BITACORA']);
  nextLore.add('LORE_34_BIOIMPRESION');
  const next: ArchiveSave = {
    ...archive,
    isotopes: Math.max(0, archive.isotopes - cost.isoCost),
    materials: subtractMaterials(archive.materials || EMPTY_MATERIAL_BAG, cost.matCost),
    reconstructionsCompleted: (archive.reconstructionsCompleted || 0) + 1,
    discoveredLore: Array.from(nextLore),
  };
  saveArchive(next);
  return next;
}

export function markCinematicSeen(archive: ArchiveSave, cinematicId: string): ArchiveSave {
  const prev = archive.seenCinematicIds || [];
  if (prev.includes(cinematicId)) return archive;
  const next: ArchiveSave = {
    ...archive,
    seenCinematicIds: [...prev, cinematicId],
  };
  saveArchive(next);
  return next;
}

export function buyChassisUnlock(archive: ArchiveSave, id: ChassisId): ArchiveSave | null {
  const def = CHASSIS_LIST.find((c) => c.id === id);
  if (!def) return null;
  if (archive.unlockedChassis.includes(id)) return null;
  if (getBestDepth(archive) < (def.minDepth ?? 0)) return null;
  const cost = def.unlockIsoCost ?? 0;
  if (cost <= 0 || archive.isotopes < cost) return null;
  const freshOp = getOperatorProfile(archive, id);
  const next = syncSelectedOperatorMirrors({
    ...archive,
    isotopes: archive.isotopes - cost,
    unlockedChassis: [...archive.unlockedChassis, id],
    selectedChassis: id,
    operators: {
      ...(archive.operators || {}),
      [id]: freshOp,
    },
  });
  saveArchive(next);
  return next;
}

const SLOT_FIELD_MAP: Record<CosmeticSlot, keyof OperatorCosmetics> = {
  CAPE: 'cape',
  HEADGEAR: 'headgear',
  AURA: 'aura',
  TRAIL: 'trail',
};

export function buyOperatorCosmetic(
  archive: ArchiveSave,
  chassisId: ChassisId,
  cosmeticId: CosmeticId
): ArchiveSave | null {
  const def = getCosmeticDef(cosmeticId);
  if (!def) return null;
  const profile = getOperatorProfile(archive, chassisId);
  const owned = new Set(profile.ownedCosmetics || []);
  if (owned.has(cosmeticId)) return null;
  if (def.minLevel && profile.level < def.minLevel) return null;
  if (getBestDepth(archive) < def.minDepth || archive.isotopes < def.isoCost) return null;

  owned.add(cosmeticId);
  const slotField = SLOT_FIELD_MAP[def.slot];
  const prevEq = profile.equippedCosmetics || { ...DEFAULT_OPERATOR_COSMETICS };
  const next = updateOperatorProfile(
    {
      ...archive,
      isotopes: archive.isotopes - def.isoCost,
    },
    chassisId,
    (p) => ({
      ...p,
      ownedCosmetics: Array.from(owned),
      equippedCosmetics: {
        ...prevEq,
        [slotField]: cosmeticId,
      },
    })
  );
  saveArchive(next);
  return next;
}

export function equipOperatorCosmetic(
  archive: ArchiveSave,
  chassisId: ChassisId,
  cosmeticId: CosmeticId
): ArchiveSave {
  const def = getCosmeticDef(cosmeticId);
  if (!def) return archive;
  const profile = getOperatorProfile(archive, chassisId);
  const owned = new Set(profile.ownedCosmetics || []);
  if (!owned.has(cosmeticId) && (def.isoCost > 0 || (def.minLevel ?? 0) > 0)) return archive;

  const slotField = SLOT_FIELD_MAP[def.slot];
  const prevEq = profile.equippedCosmetics || { ...DEFAULT_OPERATOR_COSMETICS };
  const next = updateOperatorProfile(archive, chassisId, (p) => ({
    ...p,
    equippedCosmetics: {
      ...prevEq,
      [slotField]: cosmeticId,
    },
  }));
  saveArchive(next);
  return next;
}

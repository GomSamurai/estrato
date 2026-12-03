import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, Lock, RefreshCw, Sparkles } from 'lucide-react';
import {
  ARCHETYPE_COLORS,
  CHASSIS_LIST,
  CODEX_ENTRIES,
  LORE_FRAGMENTS,
  MINERAL_SPECS,
  MODULES,
  RIG_UPGRADES,
  STRATA,
} from '../../../src/data/catalog';
import {
  ARCHITECT_EPILOGUE,
  ARTIFACT_MILESTONES,
  ARTIFACTS,
  getArtifactPermanentBonuses,
} from '../../../src/data/collectibles';
import { CHALLENGES, CONTRACT_POOL, GADGETS, MATERIALS, RELICS } from '../../../src/data/crafting';
import { COSMETICS, DEFAULT_OPERATOR_COSMETICS, getCosmeticDef, getCosmeticsBySlot } from '../../../src/data/cosmetics';
import { ELEVATOR_STATIONS, getReconstructionCost } from '../../../src/data/elevators';
import { ENEMY_SPECIES_ORDER, ENEMY_SPECS } from '../../../src/data/enemies';
import { CAMPAIGN_CHAPTERS, NPC_DOSSIERS, SPEAKER_PROFILES } from '../../../src/data/story';
import { soundEngine } from '../../../src/engine/audio';
import { createScarfNodes, stepScarfNodes } from '../../../src/engine/fx';
import {
  getArtifactIconSprite,
  getCharacterPortraitSprite,
  getEnemyPixelSprite,
  getExoRigPixelSprite,
  getMaterialIconSprite,
} from '../../../src/engine/pixelArt';
import { drawCharacterAccessory, drawExoRigAvatar } from '../../../src/engine/renderer';
import {
  buyChassisUnlock,
  buyOperatorCosmetic,
  buyOperatorFieldKit,
  buyOperatorUpgrade,
  canAffordBodyReconstruction,
  canAffordMaterials,
  claimArtifactMilestone,
  claimChallengeReward,
  claimContractReward,
  craftGadget,
  craftRelic,
  equipOperatorCosmetic,
  getBestDepth,
  getChallengeProgressValue,
  getMaxBeltSlots,
  getMaxRelicSlots,
  getOperatorMasteryRank,
  getOperatorProfile,
  getXpForNextLevel,
  MAX_OPERATOR_LEVEL,
  refreshCompletedContracts,
  saveArchive,
  selectOperatorChassis,
  setBeltSlot,
  toggleEquipRelic,
} from '../../../src/storage/archive';
import {
  ArchiveSave,
  ArtifactId,
  ChassisId,
  CosmeticId,
  CosmeticSlot,
  GadgetId,
  MaterialBag,
  MaterialId,
  RigUpgrades,
} from '../../../src/types/game';
import { triggerHaptic } from '../haptics';

export type MobileHubTab =
  | 'SHOP'
  | 'CHASSIS'
  | 'STYLE'
  | 'FORGE'
  | 'CALIBRATION'
  | 'CATALOG'
  | 'CHALLENGES'
  | 'CAMPAIGN'
  | 'ARTIFACTS'
  | 'DISCOVERIES';

interface MobileHubProps {
  archive: ArchiveSave;
  initialTab?: MobileHubTab;
  hapticsEnabled: boolean;
  onUpdateArchive: (next: ArchiveSave) => void;
  onBack: () => void;
  onLaunchRun: () => void;
  onLaunchChapter: (startDepth: number) => void;
}

const MatThumb: React.FC<{ id: MaterialId; size?: number }> = ({ id, size = 18 }) => {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(getMaterialIconSprite(id), 0, 0, size, size);
  }, [id, size]);
  return <canvas ref={ref} width={size} height={size} style={{ width: size, height: size }} className="pixel-canvas shrink-0" />;
};

const ArtifactMiniThumb: React.FC<{ artifactId: ArtifactId; discovered: boolean; size?: number }> = ({
  artifactId,
  discovered,
  size = 36,
}) => {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(getArtifactIconSprite(artifactId), 0, 0, size, size);
    if (!discovered) {
      ctx.globalCompositeOperation = 'source-atop';
      ctx.fillStyle = 'rgba(10, 11, 16, 0.88)';
      ctx.fillRect(0, 0, size, size);
      ctx.globalCompositeOperation = 'source-over';
    }
  }, [artifactId, discovered, size]);
  return (
    <canvas
      ref={ref}
      width={size}
      height={size}
      style={{ width: size, height: size }}
      className="pixel-canvas shrink-0 border-2 border-[#262834] bg-[#0B0C10]"
    />
  );
};

const MobileOpCardSprite: React.FC<{
  chassisId: ChassisId;
  upgrades: RigUpgrades;
  rigLevel: number;
  locked: boolean;
}> = ({ chassisId, upgrades, rigLevel, locked }) => {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const scarfRef = useRef(createScarfNodes(0, 0, 6));
  useEffect(() => {
    let id = 0;
    let lastDraw = 0;
    const renderOp = (now: number) => {
      const c = ref.current;
      if (c) {
        const ctx = c.getContext('2d');
        if (ctx) {
          ctx.imageSmoothingEnabled = false;
          ctx.clearRect(0, 0, 56, 56);
          const t = now / 1000;
          const f = Math.floor(t * 6) & 7;
          if (!locked) {
            stepScarfNodes(scarfRef.current, 0, 0, 1, 2.2, 1.5, t, false, chassisId);
            drawCharacterAccessory(ctx, scarfRef.current, 24, 24, 30, false, chassisId, t);
          }
          const spr = getExoRigPixelSprite({
            chassis: chassisId,
            upgrades,
            rigLevel,
            pose: locked ? 'IDLE' : 'WALK',
            animFrame: f,
            aimDir: 'DOWN',
            facing: 1,
            tintColor: locked ? '#27272A' : undefined,
          });
          ctx.drawImage(spr, 2, 2, 52, 52);
        }
      }
    };
    renderOp(0);
    if (locked) return;
    const draw = (now: number) => {
      if (now - lastDraw >= 110) {
        lastDraw = now;
        renderOp(now);
      }
      id = requestAnimationFrame(draw);
    };
    id = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(id);
  }, [
    chassisId,
    locked,
    rigLevel,
    upgrades.drillTier,
    upgrades.thrusterTier,
    upgrades.tankTier,
    upgrades.armorTier,
    upgrades.capacitorTier,
    upgrades.magnetTier,
    upgrades.tetherTier,
  ]);
  return (
    <canvas
      ref={ref}
      width={56}
      height={56}
      className="w-14 h-14 border-2 border-[#262834] bg-[#0B0C10] pixel-canvas shrink-0"
    />
  );
};

const CostPills: React.FC<{ bag: MaterialBag; cost: Partial<MaterialBag> }> = ({ bag, cost }) => (
  <div className="flex flex-wrap gap-1.5">
    {(Object.entries(cost) as [MaterialId, number][]).map(([mId, need]) => {
      if (!need) return null;
      const have = bag[mId] || 0;
      const ok = have >= need;
      return (
        <span
          key={mId}
          className={`inline-flex items-center gap-1 px-1.5 py-0.5 border text-[10px] font-mono ${
            ok ? 'border-[#2E3829] bg-[#131A10] text-[#A3E635]' : 'border-[#382328] bg-[#1A1012] text-[#FDA4AF]'
          }`}
        >
          <MatThumb id={mId} size={13} />
          <span>
            {have}/{need}
          </span>
        </span>
      );
    })}
  </div>
);

export const MobileHub: React.FC<MobileHubProps> = ({
  archive,
  initialTab = 'SHOP',
  hapticsEnabled,
  onUpdateArchive,
  onBack,
  onLaunchRun,
  onLaunchChapter,
}) => {
  const [tab, setTab] = useState<MobileHubTab>(initialTab);
  const [cosmeticSlot, setCosmeticSlot] = useState<CosmeticSlot>('CAPE');
  const [activeBeltPicker, setActiveBeltPicker] = useState(0);
  const previewRef = useRef<HTMLCanvasElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const scarfRef = useRef(createScarfNodes(0, 0, 6));

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [tab]);

  const commit = (next: ArchiveSave) => {
    saveArchive(next);
    onUpdateArchive(next);
  };

  const activeOp = getOperatorProfile(archive, archive.selectedChassis);
  const rigUpgrades: RigUpgrades = activeOp.rigUpgrades;
  const equippedCosmetics = activeOp.equippedCosmetics || DEFAULT_OPERATOR_COSMETICS;
  const rigLevel = Math.max(1, activeOp.level || 1);
  const activeChassis = CHASSIS_LIST.find((c) => c.id === archive.selectedChassis) || CHASSIS_LIST[0];
  const maxRelicSlots = getMaxRelicSlots(archive);
  const maxBeltSlots = getMaxBeltSlots(archive);

  const prevLevelXp = rigLevel <= 1 ? 0 : getXpForNextLevel(rigLevel - 1);
  const nextLevelXp = getXpForNextLevel(rigLevel);
  const xpPct =
    rigLevel >= MAX_OPERATOR_LEVEL
      ? 100
      : Math.max(0, Math.min(100, Math.round((((activeOp.xp || 0) - prevLevelXp) / Math.max(1, nextLevelXp - prevLevelXp)) * 100)));

  useEffect(() => {
    if (tab !== 'SHOP' && tab !== 'STYLE') return;
    let id = 0;
    const draw = (now: number) => {
      const c = previewRef.current;
      if (c) {
        const ctx = c.getContext('2d');
        if (ctx) {
          ctx.imageSmoothingEnabled = false;
          ctx.clearRect(0, 0, 128, 128);
          const t = now / 1000;
          stepScarfNodes(
            scarfRef.current,
            0,
            0,
            1,
            2.8,
            0.2,
            t,
            false,
            archive.selectedChassis,
            equippedCosmetics.cape
          );

          if (equippedCosmetics.trail && equippedCosmetics.trail !== 'COS_TRAIL_NONE') {
            const paletteMap: Record<string, string[]> = {
              COS_TRAIL_DUST_GOLD: ['#F59E0B', '#FEF08A'],
              COS_TRAIL_CRYO_MIST: ['#38BDF8', '#E0F2FE'],
              COS_TRAIL_MAGMA_DROPS: ['#EA580C', '#FACC15'],
              COS_TRAIL_PLASMA_ARC: ['#C084FC', '#38BDF8'],
              COS_TRAIL_STARLIGHT: ['#F472B6', '#FEF08A', '#38BDF8'],
              COS_TRAIL_APEX_GOLD: ['#FEF08A', '#FACC15', '#FB7185'],
            };
            const cols = paletteMap[equippedCosmetics.trail] || ['#38BDF8'];
            for (let p = 0; p < 8; p++) {
              const phase = (t * 2 + p * 0.27) % 1;
              const px = Math.round(54 - phase * 42 + Math.sin(t * 6 + p * 1.5) * 4);
              const py = Math.round(68 + Math.cos(t * 5 + p * 2) * 9 - phase * 10);
              ctx.fillStyle = cols[p % cols.length];
              ctx.globalAlpha = Math.max(0.15, 1 - phase);
              ctx.fillRect(px, py, 3, 3);
            }
            ctx.globalAlpha = 1;
          }

          drawCharacterAccessory(
            ctx,
            scarfRef.current,
            54,
            58,
            52,
            false,
            archive.selectedChassis,
            t,
            equippedCosmetics.cape,
            2,
            false
          );
          ctx.save();
          ctx.translate(64, 62);
          drawExoRigAvatar(ctx, {
            chassis: archive.selectedChassis,
            upgrades: rigUpgrades,
            rigLevel,
            timeSec: t,
            cellSize: 64,
            aimAngle: Math.PI * 0.5,
            facing: 1,
            aimDir: 'DOWN',
            pose: 'IDLE',
            hasShield: rigUpgrades.armorTier >= 2 || (activeChassis.starterShields || 0) > 0,
            anvilShield: (archive.equippedRelics || []).includes('REL_GRAV_ANCHOR'),
            oxygenRatio: 1,
            showO2Ring: true,
            cosmetics: equippedCosmetics,
          });
          ctx.restore();
        }
      }
      id = requestAnimationFrame(draw);
    };
    id = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(id);
  }, [
    tab,
    archive.selectedChassis,
    rigLevel,
    rigUpgrades.drillTier,
    rigUpgrades.thrusterTier,
    rigUpgrades.tankTier,
    rigUpgrades.armorTier,
    rigUpgrades.tetherTier,
    rigUpgrades.fluidSealTier,
    rigUpgrades.combatTier,
    activeChassis.starterShields,
    equippedCosmetics.cape,
    equippedCosmetics.headgear,
    equippedCosmetics.aura,
    equippedCosmetics.trail,
  ]);

  const buyRig = (key: keyof RigUpgrades, cost: number) => {
    const upgDef = RIG_UPGRADES.find((u) => u.key === key);
    const reqDepth = upgDef ? (upgDef.minDepths?.[rigUpgrades[key] ?? 0] ?? 0) : 0;
    const next = buyOperatorUpgrade(archive, archive.selectedChassis, key, cost, reqDepth);
    if (!next) return;
    soundEngine.init();
    soundEngine.playSeismicSeal();
    triggerHaptic(16, hapticsEnabled);
    onUpdateArchive(next);
  };

  const buyKit = (cost: number, items: Partial<Record<GadgetId, number>>) => {
    const next = buyOperatorFieldKit(archive, archive.selectedChassis, cost, items);
    if (!next) return;
    soundEngine.init();
    soundEngine.playSeismicSeal();
    triggerHaptic(16, hapticsEnabled);
    onUpdateArchive(next);
  };

  const buyInfra = (
    key: 'reroll' | 'banish' | 'initialInjection' | 'salvageCapsule' | 'elevatorUnlock' | 'relicSlots' | 'beltSlots' | 'supplyDrop',
    cost: number,
    maxLevel: number
  ) => {
    if (archive.isotopes < cost || (archive.infra[key] || 0) >= maxLevel) return;
    soundEngine.init();
    soundEngine.playSeismicSeal();
    triggerHaptic(16, hapticsEnabled);
    commit({
      ...archive,
      isotopes: archive.isotopes - cost,
      infra: { ...archive.infra, [key]: (archive.infra[key] || 0) + 1 },
    });
  };

  const claimableCount =
    CHALLENGES.filter((c) => !archive.claimedChallenges.includes(c.id) && getChallengeProgressValue(archive, c.progressKey) >= c.target).length +
    (archive.activeContracts || []).filter((c) => c.completed && !c.claimed).length;
  const discoveredArt = archive.discoveredArtifacts || [];
  const claimedArtMilestones = archive.claimedArtifactMilestones || [];
  const claimableArtCount = ARTIFACT_MILESTONES.filter(
    (m) => discoveredArt.length >= m.required && !claimedArtMilestones.includes(m.id)
  ).length;

  return (
    <div className="h-dvh w-full bg-[#0E0F14] text-[#F2EFE9] flex flex-col overflow-hidden safe-pt safe-pb">
      {/* Header */}
      <header className="shrink-0 bg-[#12131A] border-b-2 border-[#262834]">
        <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 border-b border-[#1D1F2A]">
          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick();
              onBack();
            }}
            className="pixel-btn px-2.5 py-1.5 font-pixel text-[10px] text-[#A1A1AA] flex items-center gap-1 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Inicio
          </button>

          <div className="flex items-center gap-2 font-mono text-xs tabular-nums">
            <span className="text-[#FACC15] font-bold">{archive.isotopes} ISO</span>
            <span className="text-[#C084FC] font-bold">{archive.anomalyCores} NÚCL</span>
          </div>

          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick();
              onLaunchRun();
            }}
            className="pixel-btn-primary px-3 py-1.5 font-pixel text-[10px] font-bold text-white cursor-pointer"
          >
            Descender
          </button>
        </div>

        {/* Scrollable Mobile Tabs */}
        <nav className="px-3 py-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar bg-[#0B0C10]">
          {(
            [
              ['SHOP', 'Equipo'],
              ['CHASSIS', `Personajes (${archive.unlockedChassis.length}/${CHASSIS_LIST.length})`],
              ['STYLE', 'Estética'],
              ['FORGE', 'Taller'],
              ['CALIBRATION', 'Infra'],
              ['CATALOG', 'Módulos'],
              ['CHALLENGES', `Retos${claimableCount > 0 ? ` (${claimableCount}!)` : ''}`],
              ['CAMPAIGN', 'Campaña'],
              ['ARTIFACTS', `Artefactos (${discoveredArt.length}/14)${claimableArtCount > 0 ? ` (${claimableArtCount}!)` : ''}`],
              ['DISCOVERIES', 'Códice'],
            ] as [MobileHubTab, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                soundEngine.playUiClick();
                triggerHaptic(8, hapticsEnabled);
                setTab(id);
              }}
              className={`shrink-0 px-3 py-1.5 border-2 font-pixel text-[10px] cursor-pointer ${
                tab === id
                  ? 'border-[#EE4E34] bg-[#241517] text-[#FACC15]'
                  : 'border-[#232530] bg-[#14151C] text-[#A1A1AA]'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>
      </header>

      {/* Scrollable Body */}
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto px-3.5 py-4 pb-10 space-y-4">
        {tab === 'SHOP' && (
          <div className="space-y-4">
            <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-1">
              {CHASSIS_LIST.filter((c) => archive.unlockedChassis.includes(c.id)).map((c) => {
                const prof = getOperatorProfile(archive, c.id);
                const isSel = c.id === archive.selectedChassis;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onUpdateArchive(selectOperatorChassis(archive, c.id))}
                    className={`shrink-0 px-2.5 py-1 border font-pixel text-[9px] flex items-center gap-1 cursor-pointer ${
                      isSel ? 'border-[#FACC15] bg-[#1F1A10] text-white' : 'border-[#2B2D38] bg-[#12131A] text-[#A1A1AA]'
                    }`}
                  >
                    <span style={{ color: c.accentColor }}>●</span>
                    <span>{c.callsign}</span>
                    <span className="text-[#38BDF8]">N{prof.level}</span>
                  </button>
                );
              })}
            </div>
            <div className="pixel-panel p-3.5 flex items-center gap-3.5 bg-[#12131A]">
              <canvas
                ref={previewRef}
                width={128}
                height={128}
                className="w-24 h-24 shrink-0 border border-[#262834] bg-[#0B0C10] pixel-canvas"
              />
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="font-pixel text-[9px]" style={{ color: activeChassis.accentColor }}>
                  {activeChassis.code} · NIVEL {rigLevel} / {MAX_OPERATOR_LEVEL}
                </div>
                <div className="font-display text-xl font-bold text-white truncate">{activeChassis.name}</div>
                <div className="h-2 bg-[#09090B] border border-[#2B2D38]">
                  <div className="h-full bg-[#38BDF8]" style={{ width: `${xpPct}%` }} />
                </div>
                <div className="font-mono text-[10px] text-[#A1A1AA]">{activeChassis.stats}</div>
              </div>
            </div>

            {RIG_UPGRADES.map((upg) => {
              const tier = rigUpgrades[upg.key] || 0;
              const maxed = tier >= 5;
              const cost = maxed ? 0 : upg.costs[tier];
              const reqDepth = maxed ? 0 : (upg.minDepths?.[tier] ?? 0);
              const depthOk = getBestDepth(archive) >= reqDepth;
              const ok = !maxed && depthOk && archive.isotopes >= cost;
              const info = upg.tiers[tier] || upg.tiers[0];
              const nextInfo = maxed ? null : upg.tiers[tier + 1];
              return (
                <div key={upg.key} className="pixel-panel p-4 space-y-2.5">
                  <div className="flex items-center justify-between font-pixel text-[10px]">
                    <span className="text-[#71717A]">{upg.slotLabel}</span>
                    <span className="text-[#FACC15]">GRADO {tier}/5</span>
                  </div>
                  <div className="font-display text-xl font-bold text-white">{upg.name}</div>
                  <div className="text-xs text-[#38BDF8]">{info.title}</div>
                  <div className="text-xs text-[#D4D4D8]">{info.physical}</div>
                  {nextInfo && <div className="text-[11px] text-[#A1A1AA]">Siguiente: {nextInfo.physical}</div>}
                  <div className="pt-2 border-t border-[#232530] flex items-center justify-between gap-2">
                    <span className="font-pixel text-xs text-[#FACC15]">{maxed ? 'MÁXIMO' : `${cost} ISO`}</span>
                    {!maxed && (
                      <button
                        type="button"
                        disabled={!ok}
                        onClick={() => buyRig(upg.key, cost)}
                        className={`px-4 py-2 font-pixel text-[10px] font-bold cursor-pointer ${
                          ok ? 'pixel-btn-primary text-white' : 'bg-[#20222C] border-2 border-[#2B2D38] text-[#71717A]'
                        }`}
                      >
                        {!depthOk ? `REQ. ${reqDepth}M` : 'MEJORAR'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}

            <div className="pixel-panel p-4 space-y-3 bg-[#101117]">
              <div>
                <div className="font-pixel text-[9px] text-[#A3E635]">
                  SUMINISTROS · {activeChassis.callsign}
                </div>
                <div className="font-display text-lg font-bold text-white">Kits de Campo del Operador</div>
              </div>
              <div className="space-y-2">
                {[
                  {
                    id: 'MKIT_SURV',
                    name: 'Kit Supervivencia (+O₂ +Ancla)',
                    cost: 140,
                    items: { GAD_O2_CELL: 1, GAD_GRAPPLE_ANCHOR: 1 } as Partial<Record<GadgetId, number>>,
                  },
                  {
                    id: 'MKIT_CHEM',
                    name: 'Kit Bio-Químico (+Crio +Ácido)',
                    cost: 180,
                    items: { GAD_CRYO_SIPHON: 1, GAD_ACID_FLASK: 1 } as Partial<Record<GadgetId, number>>,
                  },
                  {
                    id: 'MKIT_XENO',
                    name: 'Kit Anti-Xeno (+EMP +Égida)',
                    cost: 210,
                    items: { GAD_EMP_PULSE: 1, GAD_REPAIR_SHIELD: 1 } as Partial<Record<GadgetId, number>>,
                  },
                ].map((kit) => {
                  const canBuy = archive.isotopes >= kit.cost;
                  return (
                    <div key={kit.id} className="p-2.5 border border-[#232530] bg-[#14151C] flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-display text-sm font-bold text-white truncate">{kit.name}</div>
                        <div className="font-pixel text-[9px] text-[#FACC15]">{kit.cost} ISO</div>
                      </div>
                      <button
                        type="button"
                        disabled={!canBuy}
                        onClick={() => buyKit(kit.cost, kit.items)}
                        className={`px-3 py-1.5 font-pixel text-[9px] font-bold shrink-0 cursor-pointer ${
                          canBuy ? 'pixel-btn-primary text-white' : 'bg-[#20222C] border border-[#2B2D38] text-[#71717A]'
                        }`}
                      >
                        COMPRAR
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {tab === 'CHASSIS' && (
          <div className="space-y-3.5">
            {CHASSIS_LIST.map((c) => {
              const unlocked = archive.unlockedChassis.includes(c.id);
              const selected = archive.selectedChassis === c.id;
              const reqDepth = c.minDepth ?? 0;
              const depthOk = getBestDepth(archive) >= reqDepth;
              const canBuy = !unlocked && depthOk && (c.unlockIsoCost ?? 0) > 0 && archive.isotopes >= (c.unlockIsoCost ?? 0);
              const masteryRec = archive.operatorMastery?.[c.id];
              const mastery = getOperatorMasteryRank(masteryRec);
              const opProf = getOperatorProfile(archive, c.id);
              return (
                <div
                  key={c.id}
                  className={`pixel-panel p-4 space-y-3 ${selected ? 'bg-[#1F1517]' : !unlocked ? 'opacity-85' : ''}`}
                  style={selected ? { borderColor: c.accentColor } : undefined}
                >
                  <div className="flex items-start gap-3">
                    <MobileOpCardSprite
                      chassisId={c.id}
                      upgrades={opProf.rigUpgrades}
                      rigLevel={opProf.level}
                      locked={!unlocked}
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-2 font-pixel text-[9px]">
                        <span style={{ color: c.accentColor }}>{c.role} · NIV.{opProf.level}</span>
                        {selected ? (
                          <span className="text-[#FACC15] flex items-center gap-1">
                            <Check className="w-3 h-3" /> ACTIVO
                          </span>
                        ) : !unlocked ? (
                          <span className="text-[#71717A] flex items-center gap-1">
                            <Lock className="w-3 h-3" /> BLOQ.
                          </span>
                        ) : null}
                      </div>
                      <h2 className="font-display text-xl font-bold text-white">{c.name}</h2>
                      {c.origin && <div className="font-mono text-[10px] text-[#8E92A4]">{c.origin}</div>}
                      <p className="text-xs text-[#D4D4D8]">{c.bio || c.summary}</p>
                      {c.motto && <p className="text-[11px] italic text-[#A1A1AA]">{c.motto}</p>}
                    </div>
                  </div>
                  <div className="p-2.5 bg-[#0B0C10] border border-[#262834] text-xs">
                    <span className="font-pixel text-[9px] mr-1.5" style={{ color: c.accentColor }}>
                      {c.traitTitle}:
                    </span>
                    <span className="text-[#E4E4E7]">{c.traitDesc}</span>
                  </div>
                  {c.signatureName && (
                    <div className="p-2.5 bg-[#0D1520] border border-[#38BDF8]/35 text-xs">
                      <span className="font-pixel text-[9px] text-[#38BDF8] mr-1.5">
                        ✦ {c.signatureName}:
                      </span>
                      <span className="text-[#E4E4E7]">{c.signatureDesc}</span>
                    </div>
                  )}
                  {c.tacticalName && (
                    <div className="p-2.5 bg-[#0F1B12] border border-[#A3E635]/35 text-xs">
                      <span className="font-pixel text-[9px] text-[#A3E635] mr-1.5">
                        ◈ TÁCTICA ({c.tacticalCooldownSec || 14}s) · {c.tacticalName}:
                      </span>
                      <span className="text-[#E4E4E7]">{c.tacticalDesc}</span>
                    </div>
                  )}
                  <div className="font-mono text-[10px] text-[#FACC15]">
                    Rango {mastery.rank} · {mastery.title} ({opProf.runs} runs · {opProf.maxDepth}m · {opProf.enemiesEliminated} bajas)
                  </div>
                  {unlocked && c.personalLogs && c.personalLogs.length > 0 && (
                    <div className="space-y-1 pt-1 border-t border-[#232530]">
                      {c.personalLogs.map((log, li) => {
                        const open = opProf.level >= log.minLevel && Math.max(opProf.maxDepth, getBestDepth(archive)) >= log.minDepth;
                        return (
                          <div key={li} className="p-2 bg-[#0B0C10] border border-[#232530] text-[10px]">
                            <div className="font-pixel text-[8px] text-[#38BDF8]">{log.title}</div>
                            <div className={open ? 'text-[#D4D4D8] mt-0.5' : 'text-[#52525B] mt-0.5'}>
                              {open ? log.body : `Req. Niv.${log.minLevel} · ${log.minDepth}m`}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] text-[#71717A]">{c.unlockRequirement}</span>
                    {unlocked && !selected && (
                      <button
                        type="button"
                        onClick={() => {
                          soundEngine.playUiClick();
                          triggerHaptic(12, hapticsEnabled);
                          onUpdateArchive(selectOperatorChassis(archive, c.id));
                        }}
                        className="pixel-btn px-3.5 py-2 font-pixel text-[10px] text-white cursor-pointer shrink-0"
                      >
                        ELEGIR
                      </button>
                    )}
                    {!unlocked && (c.unlockIsoCost ?? 0) > 0 && (
                      <button
                        type="button"
                        disabled={!canBuy}
                        onClick={() => {
                          const next = buyChassisUnlock(archive, c.id);
                          if (next) {
                            soundEngine.init();
                            soundEngine.playCraftSuccess();
                            triggerHaptic(18, hapticsEnabled);
                            onUpdateArchive(next);
                          }
                        }}
                        className={`px-3 py-2 font-pixel text-[10px] border-2 shrink-0 cursor-pointer ${
                          canBuy ? 'pixel-btn-gold text-white' : 'border-[#232530] bg-[#101117] text-[#52525B]'
                        }`}
                      >
                        {!depthOk ? `REQ. ${reqDepth}m · ${c.unlockIsoCost} ISO` : `${c.unlockIsoCost} ISO`}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}

          </div>
        )}

        {tab === 'FORGE' && (
          <div className="space-y-5">
            <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-1">
              {CHASSIS_LIST.filter((c) => archive.unlockedChassis.includes(c.id)).map((c) => {
                const prof = getOperatorProfile(archive, c.id);
                const isSel = c.id === archive.selectedChassis;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onUpdateArchive(selectOperatorChassis(archive, c.id))}
                    className={`shrink-0 px-2.5 py-1 border font-pixel text-[9px] flex items-center gap-1 cursor-pointer ${
                      isSel ? 'border-[#FACC15] bg-[#1F1A10] text-white' : 'border-[#2B2D38] bg-[#12131A] text-[#A1A1AA]'
                    }`}
                  >
                    <span style={{ color: c.accentColor }}>●</span>
                    <span>{c.callsign}</span>
                    <span className="text-[#38BDF8]">N{prof.level}</span>
                  </button>
                );
              })}
            </div>
            <div className="grid grid-cols-3 gap-2">
              {MATERIALS.map((mat) => (
                <div key={mat.id} className="pixel-panel p-2 flex items-center gap-2">
                  <MatThumb id={mat.id} size={20} />
                  <div className="min-w-0">
                    <div className="font-pixel text-[8px] truncate" style={{ color: mat.accent }}>
                      {mat.name.split(' ')[0].toUpperCase()}
                    </div>
                    <div className="font-mono text-xs font-bold text-white">{archive.materials[mat.id] || 0}</div>
                  </div>
                </div>
              ))}
            </div>

            <div className="space-y-2.5">
              <div className="font-pixel text-[10px] text-[#FACC15]">RELIQUIAS PASIVAS ({maxRelicSlots} ranuras)</div>
              {RELICS.map((rel) => {
                const crafted = archive.craftedRelics.includes(rel.id);
                const equipped = archive.equippedRelics.includes(rel.id);
                const relDepthOk = getBestDepth(archive) >= (rel.minDepth ?? 0);
                const canAfford =
                  !crafted && relDepthOk && archive.isotopes >= rel.isoCost && canAffordMaterials(archive.materials, rel.matCost);
                return (
                  <div key={rel.id} className={`pixel-panel p-3.5 space-y-2.5 ${equipped ? 'border-[#FACC15]' : ''}`}>
                    <div className="flex items-center justify-between text-[10px] font-pixel">
                      <span style={{ color: rel.color }}>{rel.glyph} {rel.name}</span>
                      <span className="text-[#A1A1AA]">{equipped ? 'EQUIPADA' : crafted ? 'FORJADA' : `${rel.isoCost} ISO`}</span>
                    </div>
                    <p className="text-xs text-[#D4D4D8]">{rel.desc}</p>
                    {!crafted && <CostPills bag={archive.materials} cost={rel.matCost} />}
                    {crafted ? (
                      <button
                        type="button"
                        onClick={() => {
                          soundEngine.playUiClick();
                          onUpdateArchive(toggleEquipRelic(archive, rel.id));
                        }}
                        className={`w-full py-2 font-pixel text-[10px] cursor-pointer ${
                          equipped ? 'pixel-btn-gold text-[#FACC15]' : 'pixel-btn text-white'
                        }`}
                      >
                        {equipped ? 'DESEQUIPAR' : 'EQUIPAR'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={!canAfford}
                        onClick={() => {
                          soundEngine.init();
                          const next = craftRelic(archive, rel.id);
                          if (next) {
                            soundEngine.playCraftSuccess();
                            triggerHaptic(18, hapticsEnabled);
                            onUpdateArchive(next);
                          }
                        }}
                        className={`w-full py-2 font-pixel text-[10px] cursor-pointer ${
                          canAfford ? 'pixel-btn-primary text-white' : 'bg-[#20222C] border-2 border-[#2B2D38] text-[#71717A]'
                        }`}
                      >
                        {!relDepthOk ? `REQ. ${rel.minDepth}m · FORJAR` : `FORJAR · ${rel.isoCost} ISO`}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="space-y-2.5 pt-2 border-t border-[#232530]">
              <div className="flex items-center justify-between">
                <span className="font-pixel text-[10px] text-[#38BDF8]">CINTURÓN TÁCTICO ({maxBeltSlots} ranuras)</span>
                <div className="flex gap-1">
                  {[0, 1, 2].map((slot) => (
                    <button
                      key={slot}
                      type="button"
                      disabled={slot >= maxBeltSlots}
                      onClick={() => setActiveBeltPicker(slot)}
                      className={`px-2 py-1 border font-pixel text-[9px] ${
                        slot >= maxBeltSlots
                          ? 'opacity-40 border-[#232530] text-[#52525B]'
                          : activeBeltPicker === slot
                          ? 'border-[#38BDF8] text-[#38BDF8] bg-[#0F1B26]'
                          : 'border-[#2B2D38] text-[#A1A1AA]'
                      }`}
                    >
                      [{slot + 1}]
                    </button>
                  ))}
                </div>
              </div>
              {GADGETS.map((gad) => {
                const owned = archive.gadgetInventory[gad.id] || 0;
                const gadDepthOk = getBestDepth(archive) >= (gad.minDepth ?? 0);
                const canAfford =
                  owned < gad.maxStack &&
                  gadDepthOk &&
                  archive.isotopes >= gad.isoCost &&
                  canAffordMaterials(archive.materials, gad.matCost);
                const inSlot = archive.equippedBelt[activeBeltPicker] === gad.id;
                return (
                  <div key={gad.id} className="pixel-panel p-3.5 space-y-2">
                    <div className="flex items-center justify-between text-[10px] font-pixel">
                      <span style={{ color: gad.color }}>{gad.glyph} {gad.name}</span>
                      <span className="text-white">{owned}/{gad.maxStack}</span>
                    </div>
                    <p className="text-xs text-[#D4D4D8]">{gad.desc}</p>
                    <CostPills bag={archive.materials} cost={gad.matCost} />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={!canAfford}
                        onClick={() => {
                          soundEngine.init();
                          const next = craftGadget(archive, gad.id);
                          if (next) {
                            soundEngine.playCraftSuccess();
                            onUpdateArchive(next);
                          }
                        }}
                        className={`flex-1 py-2 font-pixel text-[10px] ${
                          canAfford ? 'pixel-btn-primary text-white' : 'bg-[#20222C] border-2 border-[#2B2D38] text-[#71717A]'
                        }`}
                      >
                        {!gadDepthOk ? `REQ. ${gad.minDepth}m · CREAR` : `CREAR · ${gad.isoCost} ISO`}
                      </button>
                      {owned > 0 && activeBeltPicker < maxBeltSlots && (
                        <button
                          type="button"
                          onClick={() => {
                            soundEngine.playUiClick();
                            onUpdateArchive(setBeltSlot(archive, activeBeltPicker, inSlot ? null : gad.id));
                          }}
                          className={`px-3 py-2 font-pixel text-[10px] ${
                            inSlot ? 'pixel-btn-gold text-[#FACC15]' : 'pixel-btn text-white'
                          }`}
                        >
                          {inSlot ? `QUITAR` : `A [${activeBeltPicker + 1}]`}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {tab === 'CALIBRATION' && (
          <div className="space-y-3">
            {[
              { key: 'relicSlots' as const, title: 'Ranuras de Reliquia', desc: 'Aumenta reliquias equipables (1 → 3).', level: archive.infra.relicSlots || 0, max: 2, cost: 170 + (archive.infra.relicSlots || 0) * 200 },
              { key: 'beltSlots' as const, title: 'Ranuras de Cinturón', desc: 'Desbloquea ranuras tácticas [2] y [3].', level: archive.infra.beltSlots || 0, max: 2, cost: 145 + (archive.infra.beltSlots || 0) * 170 },
              { key: 'elevatorUnlock' as const, title: 'Bio-Impresora Eficiente', desc: '-10% coste para reconstruir cuerpo en ascensores (máx -30%).', level: archive.infra.elevatorUnlock || 0, max: 3, cost: [450, 1200, 2600][archive.infra.elevatorUnlock || 0] ?? 2600 },
              { key: 'supplyDrop' as const, title: 'Suministros de Despliegue', desc: '+5% O₂ máx/niv y Escudo inicial a Nv.2.', level: archive.infra.supplyDrop || 0, max: 3, cost: 125 + (archive.infra.supplyDrop || 0) * 120 },
              { key: 'reroll' as const, title: 'Re-calibración de Brecha', desc: 'Rotar los 3 módulos ofrecidos en Brechas.', level: archive.infra.reroll, max: 3, cost: 115 + archive.infra.reroll * 100 },
              { key: 'banish' as const, title: 'Descarte de Planos', desc: 'Bloquea módulos no deseados del mazo.', level: archive.infra.banish, max: 3, cost: 145 + archive.infra.banish * 110 },
              { key: 'initialInjection' as const, title: 'Inyección Inicial', desc: 'Arranca cada run con 1 Módulo acoplado.', level: archive.infra.initialInjection, max: 1, cost: 250 },
              { key: 'salvageCapsule' as const, title: 'Cápsula de Salvamento', desc: 'Tubos de extracción de Isótopos en el pozo.', level: archive.infra.salvageCapsule, max: 1, cost: 215 },
            ].map((item) => {
              const maxed = item.level >= item.max;
              const ok = !maxed && archive.isotopes >= item.cost;
              return (
                <div key={item.key} className="pixel-panel p-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-pixel text-[9px] text-[#8E92A4]">NIVEL {item.level}/{item.max}</div>
                    <div className="font-display text-lg font-bold text-white">{item.title}</div>
                    <div className="text-xs text-[#A1A1AA]">{item.desc}</div>
                  </div>
                  {!maxed ? (
                    <button
                      type="button"
                      disabled={!ok}
                      onClick={() => buyInfra(item.key, item.cost, item.max)}
                      className={`px-3 py-2 font-pixel text-[10px] shrink-0 ${
                        ok ? 'pixel-btn-primary text-white' : 'bg-[#20222C] border-2 border-[#2B2D38] text-[#71717A]'
                      }`}
                    >
                      {item.cost} ISO
                    </button>
                  ) : (
                    <span className="font-pixel text-[10px] text-[#A3E635] shrink-0">MÁX</span>
                  )}
                </div>
              );
            })}

          </div>
        )}

        {tab === 'CATALOG' && (
          <div className="space-y-2.5">
            {MODULES.map((m) => {
              const unlocked = archive.unlockedModules.includes(m.id);
              const col = ARCHETYPE_COLORS[m.archetype];
              const reqDepth = m.minDepth ?? 0;
              const modDepthOk = getBestDepth(archive) >= reqDepth;
              const modCost = m.unlockCost || 0;
              const canBuyMod = modDepthOk && archive.isotopes >= modCost;
              return (
                <div key={m.id} className={`pixel-panel p-3.5 space-y-1.5 ${!unlocked ? 'opacity-80' : ''}`}>
                  <div className="flex items-center justify-between font-pixel text-[9px]">
                    <span style={{ color: col }}>{m.archetype}</span>
                    {unlocked ? (
                      <span className="text-[#A3E635]">ACTIVO</span>
                    ) : (
                      <span className="text-[#FACC15]">{m.unlockCost || 90} ISO</span>
                    )}
                  </div>
                  <div className="font-display text-lg font-bold text-white">{m.glyph} {m.name}</div>
                  <p className="text-xs text-[#D4D4D8]">{m.shortDesc}</p>
                  {!unlocked && m.unlockCost && (
                    <button
                      type="button"
                      disabled={!canBuyMod}
                      onClick={() => {
                        if (!canBuyMod) return;
                        soundEngine.playSeismicSeal();
                        commit({
                          ...archive,
                          isotopes: archive.isotopes - m.unlockCost!,
                          unlockedModules: [...archive.unlockedModules, m.id],
                        });
                      }}
                      className={`w-full py-1.5 font-pixel text-[10px] ${
                        canBuyMod ? 'pixel-btn-gold text-[#FACC15]' : 'bg-[#20222C] border-2 border-[#2B2D38] text-[#71717A]'
                      }`}
                    >
                      {!modDepthOk ? `REQ. ${reqDepth}m · ${m.unlockCost} ISO` : `DESBLOQUEAR · ${m.unlockCost} ISO`}
                    </button>
                  )}
                </div>
              );
            })}

          </div>
        )}

        {tab === 'CHALLENGES' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <span className="font-pixel text-[10px] text-[#38BDF8]">CONTRATOS ACTIVOS</span>
              {(archive.activeContracts || []).some((c) => c.claimed) && (
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.playUiClick();
                    onUpdateArchive(refreshCompletedContracts(archive));
                  }}
                  className="pixel-btn px-2.5 py-1 font-pixel text-[9px] text-white flex items-center gap-1"
                >
                  <RefreshCw className="w-3 h-3" /> Rotar
                </button>
              )}
            </div>
            {(archive.activeContracts || []).map((st) => {
              const def = CONTRACT_POOL.find((d) => d.id === st.id);
              if (!def) return null;
              return (
                <div key={st.id} className="pixel-panel p-3.5 space-y-2">
                  <div className="flex justify-between font-pixel text-[9px]">
                    <span className="text-[#38BDF8]">+{def.rewardIso} ISO</span>
                    <span className="text-white">{Math.min(def.target, st.progress)}/{def.target}</span>
                  </div>
                  <div className="font-display text-lg font-bold text-white">{def.title}</div>
                  <p className="text-xs text-[#A1A1AA]">{def.desc}</p>
                  {!st.claimed && st.completed && (
                    <button
                      type="button"
                      onClick={() => {
                        const next = claimContractReward(archive, st.id);
                        if (next) {
                          soundEngine.playCraftSuccess();
                          onUpdateArchive(next);
                        }
                      }}
                      className="pixel-btn-gold w-full py-2 font-pixel text-[10px] text-[#FACC15]"
                    >
                      COBRAR RECOMPENSA
                    </button>
                  )}
                </div>
              );
            })}

            <div className="font-pixel text-[10px] text-[#FACC15] pt-2 border-t border-[#232530]">
              HITOS ({archive.claimedChallenges.length}/{CHALLENGES.length})
            </div>
            {CHALLENGES.map((ch) => {
              const claimed = archive.claimedChallenges.includes(ch.id);
              const cur = Math.min(ch.target, getChallengeProgressValue(archive, ch.progressKey));
              const ready = !claimed && cur >= ch.target;
              return (
                <div key={ch.id} className={`pixel-panel p-3.5 space-y-2 ${claimed ? 'opacity-60' : ''}`}>
                  <div className="flex justify-between font-pixel text-[9px]">
                    <span className={ready ? 'text-[#A3E635]' : 'text-[#8E92A4]'}>
                      {claimed ? 'COMPLETADO' : ready ? 'LISTO' : `${cur}/${ch.target}`}
                    </span>
                    <span className="text-[#FACC15]">+{ch.rewardIso} ISO</span>
                  </div>
                  <div className="font-display text-lg font-bold text-white">{ch.title}</div>
                  <p className="text-xs text-[#A1A1AA]">{ch.desc}</p>
                  {ready && (
                    <button
                      type="button"
                      onClick={() => {
                        const next = claimChallengeReward(archive, ch.id);
                        if (next) {
                          soundEngine.playCraftSuccess();
                          onUpdateArchive(next);
                        }
                      }}
                      className="pixel-btn-gold w-full py-2 font-pixel text-[10px] text-[#FACC15]"
                    >
                      RECLAMAR
                    </button>
                  )}
                </div>
              );
            })}

          </div>
        )}

        {tab === 'CAMPAIGN' && (
          <div className="space-y-3">
            {CAMPAIGN_CHAPTERS.map((ch) => {
              const unlocked = archive.unlockedChapters >= ch.id;
              const deployDepth = ch.depthStart === 0 ? 0 : ELEVATOR_STATIONS[ch.id - 2]?.depth ?? ch.depthStart;
              const elevatorBuilt = deployDepth === 0 || (archive.unlockedElevators || []).includes(deployDepth);
              const canAfford = deployDepth === 0 || canAffordBodyReconstruction(archive, deployDepth);
              const reconCost = deployDepth > 0 ? getReconstructionCost(deployDepth, archive.infra.elevatorUnlock || 0) : null;
              return (
                <div
                  key={ch.id}
                  className={`pixel-panel p-3.5 space-y-2 ${!unlocked ? 'opacity-65' : ''}`}
                  style={{ borderLeftWidth: 4, borderLeftColor: unlocked ? ch.accentColor : '#2B2D38' }}
                >
                  <div className="font-pixel text-[9px]" style={{ color: ch.accentColor }}>
                    {ch.depthStart}m–{ch.depthEnd}m · JEFE: {ch.bossName}
                  </div>
                  <div className="font-display text-xl font-bold text-white">{ch.name}</div>
                  <p className="text-xs text-[#D4D4D8]">{ch.synopsis}</p>
                  {elevatorBuilt && canAfford ? (
                    <button
                      type="button"
                      onClick={() => {
                        soundEngine.playUiClick();
                        onLaunchChapter(deployDepth);
                      }}
                      className="pixel-btn-primary w-full py-2 font-pixel text-[10px] text-white flex items-center justify-center gap-1.5"
                    >
                      <Sparkles className="w-3.5 h-3.5" />{' '}
                      {deployDepth === 0 ? 'DESPLEGAR EN 0m' : `BIO-IMPRIMIR EN ${deployDepth}m (${reconCost?.isoCost || 0} ISO)`}
                    </button>
                  ) : (
                    <div className="text-[10px] font-mono text-[#71717A]">
                      {elevatorBuilt
                        ? `Sin materiales para bio-impresión (${reconCost?.isoCost || 0} ISO)`
                        : `Excava y ensambla el ascensor de ${deployDepth}m en Campaña`}
                    </div>
                  )}
                </div>
              );
            })}

          </div>
        )}

        {tab === 'DISCOVERIES' && (
          <div className="space-y-4">
            <div className="font-pixel text-[10px] text-[#C084FC]">
              DOSSIERS Y FACCIÓN HELIOS ({NPC_DOSSIERS.length})
            </div>
            {NPC_DOSSIERS.map((npc) => {
              const unlocked = getBestDepth(archive) >= npc.unlockDepth || npc.unlockDepth === 0;
              const prof = SPEAKER_PROFILES[npc.speaker];
              return (
                <div key={npc.speaker} className={`pixel-panel p-3 space-y-1.5 ${!unlocked ? 'opacity-65' : ''}`}>
                  <div className="flex items-start gap-2.5">
                    <canvas
                      ref={(el) => {
                        if (!el) return;
                        const ctx = el.getContext('2d');
                        if (!ctx) return;
                        ctx.imageSmoothingEnabled = false;
                        ctx.clearRect(0, 0, 36, 36);
                        ctx.globalAlpha = unlocked ? 1 : 0.3;
                        ctx.drawImage(getCharacterPortraitSprite(npc.speaker, 0), 0, 0, 36, 36);
                        ctx.globalAlpha = 1;
                      }}
                      width={36}
                      height={36}
                      className="w-9 h-9 pixel-canvas border border-[#2B2D38] shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-display text-base font-bold text-white truncate">
                          {unlocked ? npc.callsign : `Señal Cifrada (${npc.unlockDepth}m)`}
                        </span>
                        <span className="font-pixel text-[8px] shrink-0" style={{ color: prof.color }}>
                          {prof.freq}
                        </span>
                      </div>
                      <div className="text-[10px] font-mono text-[#A1A1AA]">
                        {unlocked ? `${npc.role} · ${npc.faction}` : `Desbloquea alcanzando ${npc.unlockDepth}m`}
                      </div>
                    </div>
                  </div>
                  {unlocked && (
                    <>
                      <p className="text-xs text-[#D4D4D8]">{npc.summary}</p>
                      <p className="text-[11px] text-[#FDE68A] border-l-2 border-[#F59E0B] pl-2">
                        Expediente secreto: {npc.secretNote}
                      </p>
                    </>
                  )}
                </div>
              );
            })}

            <div className="font-pixel text-[10px] text-[#FACC15] pt-2 border-t border-[#232530]">
              MINERALES Y BLOQUES ({MINERAL_SPECS.length})
            </div>
            {MINERAL_SPECS.map((sp) => {
              const count = archive.mineralStats?.[sp.kind]?.destroyed || 0;
              return (
                <div key={sp.kind} className="pixel-panel p-3 space-y-1">
                  <div className="flex justify-between text-xs font-bold text-white">
                    <span>{sp.name}</span>
                    <span className="font-mono text-[#38BDF8]">{count} rotos</span>
                  </div>
                  <p className="text-xs text-[#A1A1AA]">{sp.note}</p>
                </div>
              );
            })}
            <div className="font-pixel text-[10px] text-[#38BDF8] pt-2 border-t border-[#232530]">
              BITÁCORA ({(archive.discoveredLore || []).length}/{LORE_FRAGMENTS.length})
            </div>
            {LORE_FRAGMENTS.map((frag) => {
              const found = (archive.discoveredLore || ['LORE_01_BITACORA']).includes(frag.id);
              return (
                <div key={frag.id} className={`pixel-panel p-3 space-y-1 ${!found ? 'opacity-60' : ''}`}>
                  <div className="font-pixel text-[9px] text-[#FACC15]">
                    {found ? `${frag.author} · ${frag.depthLabel}` : 'BLOQUEADO'}
                  </div>
                  <div className="font-display text-base font-bold text-white">{found ? frag.title : 'Registro sellado'}</div>
                  {found && <p className="text-xs text-[#D4D4D8]">{frag.excerpt}</p>}
                </div>
              );
            })}
            <div className="font-pixel text-[10px] text-[#F43F5E] pt-2 border-t border-[#232530]">
              XENOBIOLOGÍA Y AMENAZAS ({ENEMY_SPECIES_ORDER.length})
            </div>
            {ENEMY_SPECIES_ORDER.map((spId) => {
              const spec = ENEMY_SPECS[spId];
              const rec = archive.discoveredEnemies?.[spId];
              const seen = Boolean(rec && rec.seen > 0);
              return (
                <div key={spId} className={`pixel-panel p-3 flex items-start gap-2.5 ${!seen ? 'opacity-70' : ''}`}>
                  <canvas
                    ref={(el) => {
                      if (!el) return;
                      const ctx = el.getContext('2d');
                      if (!ctx) return;
                      ctx.imageSmoothingEnabled = false;
                      ctx.clearRect(0, 0, 40, 40);
                      ctx.drawImage(getEnemyPixelSprite(spId, 'PATROL', 0, 1, false), 2, 2, 36, 36);
                    }}
                    width={40}
                    height={40}
                    className="w-10 h-10 bg-[#0D0E14] border border-[#2B2D38] pixel-canvas shrink-0"
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex justify-between font-pixel text-[8px]">
                      <span style={{ color: spec.accentColor }}>{spec.iqLabel}</span>
                      <span className="text-[#A1A1AA]">{spec.minDepth}m+</span>
                    </div>
                    <div className="font-display text-base font-bold text-white">{spec.name}</div>
                    <p className="text-[11px] text-[#D4D4D8]">{spec.autopsyLore}</p>
                    <div className="text-[10px] text-[#FACC15]">{spec.weakness}</div>
                  </div>
                </div>
              );
            })}
            <div className="font-pixel text-[10px] text-[#A3E635] pt-2 border-t border-[#232530]">
              CÓDICE ({CODEX_ENTRIES.length})
            </div>
            {CODEX_ENTRIES.map((cx) => (
              <div key={cx.id} className="pixel-panel p-3 space-y-1">
                <div className="font-display text-base font-bold text-white">{cx.title}</div>
                <p className="text-xs text-[#A1A1AA]">{cx.note}</p>
              </div>
            ))}
          </div>
        )}

        {tab === 'ARTIFACTS' &&
          (() => {
            const bonuses = getArtifactPermanentBonuses(archive);
            const collectedCount = discoveredArt.length;
            return (
              <div className="space-y-4">
                <div className="pixel-panel p-3.5 bg-[#12101E] border-[#C084FC] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-pixel text-[10px] text-[#E9D5FF]">
                      MUSEO DEL ARCHIVO · {collectedCount}/14
                    </span>
                    {bonuses.hasArchitectCrown && (
                      <span className="font-pixel text-[9px] text-[#FACC15]">👑 CORONA ACTIVA</span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px] text-white">
                    <span>O₂ Máx: +{bonuses.maxO2BonusPct}%</span>
                    <span>ISO: ×{bonuses.isoBonusMult.toFixed(2)}</span>
                    <span>Carga: ×{bonuses.chargeSpeedMult.toFixed(2)}</span>
                    <span>Escudos: +{bonuses.starterShieldBonus}</span>
                  </div>
                </div>

                <div className="font-pixel text-[10px] text-[#FACC15]">PREMIOS POR COLECCIÓN</div>
                {ARTIFACT_MILESTONES.map((ms) => {
                  const isClaimed = claimedArtMilestones.includes(ms.id);
                  const unlocked = collectedCount >= ms.required;
                  const pct = Math.min(100, Math.round((collectedCount / ms.required) * 100));
                  return (
                    <div
                      key={ms.id}
                      className={`pixel-panel p-3.5 space-y-2 ${
                        ms.isGrandPrize
                          ? 'border-[#FACC15] bg-[#1B170C]'
                          : unlocked && !isClaimed
                          ? 'border-[#A3E635] bg-[#121C10]'
                          : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className={`font-pixel text-[9px] ${ms.isGrandPrize ? 'text-[#FACC15]' : 'text-[#38BDF8]'}`}>
                            {Math.min(collectedCount, ms.required)}/{ms.required} ARTEFACTOS
                          </div>
                          <div className="font-display text-lg font-bold text-white">{ms.title}</div>
                        </div>
                        {isClaimed ? (
                          <span className="font-pixel text-[9px] text-[#A3E635] shrink-0">RECLAMADO</span>
                        ) : unlocked ? (
                          <button
                            type="button"
                            onClick={() => {
                              const next = claimArtifactMilestone(archive, ms.id);
                              if (next) {
                                soundEngine.init();
                                soundEngine.playArtifactFound();
                                triggerHaptic(22, hapticsEnabled);
                                onUpdateArchive(next);
                              }
                            }}
                            className="pixel-btn-gold px-2.5 py-1.5 font-pixel text-[9px] font-bold text-white shrink-0"
                          >
                            RECLAMAR
                          </button>
                        ) : null}
                      </div>
                      <div className="h-1.5 bg-[#09090B] border border-[#2B2D38] overflow-hidden">
                        <div
                          className="h-full"
                          style={{
                            width: `${pct}%`,
                            backgroundColor: ms.isGrandPrize ? '#FACC15' : unlocked ? '#A3E635' : '#C084FC',
                          }}
                        />
                      </div>
                      <div className="font-mono text-[11px] text-[#FACC15]">
                        +{ms.rewardIso} ISO · +{ms.rewardCores} Núcl.
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {(Object.entries(ms.rewardMats) as [MaterialId, number][]).map(([mId, qty]) => {
                          if (!qty) return null;
                          return (
                            <span
                              key={mId}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 border border-[#2E3846] bg-[#10131C] text-[10px] font-mono text-white"
                            >
                              <MatThumb id={mId} size={13} /> +{qty}
                            </span>
                          );
                        })}
                        {(Object.entries(ms.rewardGadgets || {}) as [GadgetId, number][]).map(([gId, qty]) => {
                          const gad = GADGETS.find((g) => g.id === gId);
                          if (!qty || !gad) return null;
                          return (
                            <span
                              key={gId}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 border text-[10px] font-mono bg-[#10131C]"
                              style={{ borderColor: gad.color, color: gad.color }}
                            >
                              {gad.glyph} {gad.shortCode} ×{qty}
                            </span>
                          );
                        })}
                      </div>
                      <p className="text-[11px] text-[#D4D4D8]">{ms.permBonusDesc}</p>
                    </div>
                  );
                })}

                {archive.architectCrownUnlocked && (
                  <div className="pixel-panel p-3.5 border-2 border-[#FACC15] bg-[#16130A] space-y-2">
                    <div className="font-pixel text-[9px] text-[#FACC15]">{ARCHITECT_EPILOGUE.subtitle}</div>
                    <div className="font-display text-lg font-bold text-white">{ARCHITECT_EPILOGUE.title}</div>
                    {ARCHITECT_EPILOGUE.lines.map((line, i) => (
                      <p key={i} className="text-xs text-[#F4EFE4] leading-relaxed">
                        {line}
                      </p>
                    ))}
                  </div>
                )}

                <div className="font-pixel text-[10px] text-[#C084FC] pt-1">GALERÍA (I–VII)</div>
                {ARTIFACTS.map((art) => {
                  const found = discoveredArt.includes(art.id);
                  const stratum = STRATA.find((s) => s.id === art.stratumId) || STRATA[0];
                  return (
                    <div
                      key={art.id}
                      className={`pixel-panel p-3 flex items-start gap-3 ${!found ? 'opacity-70' : ''}`}
                      style={found ? { borderColor: art.color } : undefined}
                    >
                      <ArtifactMiniThumb artifactId={art.id} discovered={found} size={38} />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center justify-between gap-2 font-pixel text-[8px]">
                          <span style={{ color: found ? art.color : '#71717A' }}>
                            {art.code} · {stratum.name}
                          </span>
                          <span style={{ color: found ? art.color : '#71717A' }}>{art.rarity}</span>
                        </div>
                        <div className="font-display text-base font-bold text-white">
                          {found ? art.name : 'Reliquia sin identificar'}
                        </div>
                        <p className="text-xs text-[#D4D4D8]">
                          {found
                            ? art.lore
                            : `Emite señal en ${stratum.name} (${stratum.depthStart}–${stratum.depthEnd}m).`}
                        </p>
                        {found && <p className="text-[11px] italic text-[#FACC15]">{art.quote}</p>}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()}

        {tab === 'STYLE' &&
          (() => {
            const bestDepth = getBestDepth(archive);
            const owned = new Set<CosmeticId>(activeOp.ownedCosmetics || []);
            const slotLabels: [CosmeticSlot, string][] = [
              ['CAPE', 'Capas'],
              ['HEADGEAR', 'Cascos'],
              ['AURA', 'Auras'],
              ['TRAIL', 'Estelas'],
            ];
            const slotItems = getCosmeticsBySlot(cosmeticSlot);
            const equippedIds: Record<CosmeticSlot, CosmeticId> = {
              CAPE: equippedCosmetics.cape,
              HEADGEAR: equippedCosmetics.headgear,
              AURA: equippedCosmetics.aura,
              TRAIL: equippedCosmetics.trail,
            };
            return (
              <div className="space-y-4">
                <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-1">
                  {CHASSIS_LIST.filter((c) => archive.unlockedChassis.includes(c.id)).map((c) => {
                    const isSel = c.id === archive.selectedChassis;
                    const prof = getOperatorProfile(archive, c.id);
                    const ownedExtras = Math.max(0, (prof.ownedCosmetics?.length || 4) - 4);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          soundEngine.playUiClick();
                          triggerHaptic(8, hapticsEnabled);
                          onUpdateArchive(selectOperatorChassis(archive, c.id));
                        }}
                        className={`shrink-0 px-2.5 py-1.5 border-2 text-left cursor-pointer ${
                          isSel ? 'border-[#EE4E34] bg-[#241517]' : 'border-[#232530] bg-[#14151C]'
                        }`}
                      >
                        <div className="font-pixel text-[9px] text-white">{c.callsign}</div>
                        <div className="font-mono text-[9px] text-[#38BDF8]">{ownedExtras} pzas</div>
                      </button>
                    );
                  })}
                </div>

                <div className="pixel-panel p-3.5 flex items-center gap-3.5">
                  <canvas
                    ref={previewRef}
                    width={128}
                    height={128}
                    className="w-24 h-24 bg-[#0D0E14] border border-[#232530] pixel-canvas shrink-0"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="font-display text-lg font-bold text-white">
                      Estética · {activeChassis.callsign}
                    </div>
                    <div className="font-mono text-[10px] text-[#38BDF8]">
                      Cota máx: -{bestDepth}m · {COSMETICS.length - 4} piezas físicas
                    </div>
                    <div className="grid grid-cols-2 gap-1 text-[10px] font-mono pt-1">
                      {slotLabels.map(([sKey, sName]) => {
                        const def = getCosmeticDef(equippedIds[sKey]);
                        return (
                          <div key={sKey} className="truncate text-[#A1A1AA]">
                            {sName}: <span style={{ color: def?.color || '#fff' }}>{def?.name || 'Base'}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-4 gap-1.5">
                  {slotLabels.map(([sKey, sName]) => (
                    <button
                      key={sKey}
                      type="button"
                      onClick={() => {
                        soundEngine.playUiClick();
                        triggerHaptic(8, hapticsEnabled);
                        setCosmeticSlot(sKey);
                      }}
                      className={`py-1.5 border-2 font-pixel text-[9px] cursor-pointer ${
                        cosmeticSlot === sKey
                          ? 'border-[#FACC15] bg-[#1E1A0E] text-[#FACC15]'
                          : 'border-[#232530] bg-[#14151C] text-[#A1A1AA]'
                      }`}
                    >
                      {sName}
                    </button>
                  ))}
                </div>

                <div className="space-y-2.5">
                  {slotItems.map((item) => {
                    const isOwned = owned.has(item.id);
                    const isEquipped = equippedIds[item.slot] === item.id;
                    const depthLocked = item.minDepth > bestDepth && !isOwned;
                    const levelLocked = (item.minLevel ?? 0) > rigLevel && !isOwned;
                    const canAfford = archive.isotopes >= item.isoCost;
                    return (
                      <div
                        key={item.id}
                        className={`pixel-panel p-3.5 space-y-2 ${
                          isEquipped ? 'border-[#FACC15] bg-[#19160D]' : depthLocked || levelLocked ? 'opacity-75' : ''
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span
                                className="w-2.5 h-2.5 border border-white/30 shrink-0"
                                style={{ backgroundColor: item.color }}
                              />
                              <div className="font-display text-base font-bold text-white truncate">{item.name}</div>
                            </div>
                            <div className="font-mono text-[10px] text-[#A1A1AA] mt-0.5">{item.desc}</div>
                            <div className="font-mono text-[10px] text-[#38BDF8] mt-0.5">⚡ {item.physicsNote}</div>
                          </div>
                          <span className="font-pixel text-[8px] text-[#FACC15] shrink-0">{item.rarity}</span>
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#232530]">
                          <span className="font-mono text-[11px] text-[#FACC15]">
                            {(item.minLevel ?? 0) >= 100
                              ? 'ÁPICE NIV. 100'
                              : item.isoCost === 0
                                ? 'INCLUIDO'
                                : `${item.isoCost} ISO`}
                            {item.minDepth > 0 ? ` · -${item.minDepth}m` : ''}
                            {(item.minLevel ?? 0) > 0 && (item.minLevel ?? 0) < 100 ? ` · Niv.${item.minLevel}` : ''}
                          </span>
                          {isEquipped ? (
                            <span className="font-pixel text-[9px] text-[#FACC15]">EQUIPADO</span>
                          ) : isOwned ? (
                            <button
                              type="button"
                              onClick={() => {
                                const next = equipOperatorCosmetic(archive, archive.selectedChassis, item.id);
                                if (!next) return;
                                soundEngine.init();
                                soundEngine.playUiClick();
                                triggerHaptic(10, hapticsEnabled);
                                onUpdateArchive(next);
                              }}
                              className="pixel-btn px-3 py-1 border border-[#38BDF8] text-[#38BDF8] font-pixel text-[9px]"
                            >
                              EQUIPAR
                            </button>
                          ) : levelLocked ? (
                            <span className="font-pixel text-[8px] text-[#FACC15]">NIV.{item.minLevel} ÁPICE</span>
                          ) : depthLocked ? (
                            <span className="font-pixel text-[8px] text-[#71717A]">COTA -{item.minDepth}M</span>
                          ) : (
                            <button
                              type="button"
                              disabled={!canAfford}
                              onClick={() => {
                                const next = buyOperatorCosmetic(archive, archive.selectedChassis, item.id);
                                if (!next) return;
                                soundEngine.init();
                                soundEngine.playSeismicSeal();
                                triggerHaptic(18, hapticsEnabled);
                                onUpdateArchive(next);
                              }}
                              className={`px-3 py-1 font-pixel text-[9px] border-2 ${
                                canAfford
                                  ? 'pixel-btn-primary text-white border-[#EE4E34]'
                                  : 'border-[#2B2D38] bg-[#14151C] text-[#52525B]'
                              }`}
                            >
                              COMPRAR
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}
      </div>
    </div>
  );
};

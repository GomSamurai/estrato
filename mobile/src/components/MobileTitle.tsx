import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, ChevronDown, ChevronUp, Lock, Settings, Shuffle, SlidersHorizontal, Unlock, Volume2, VolumeX } from 'lucide-react';
import { CHASSIS_LIST, STRATA } from '../../../src/data/catalog';
import { GADGETS, RELICS, TRIAL_DEFS } from '../../../src/data/crafting';
import { getReconstructionCost } from '../../../src/data/elevators';
import { soundEngine } from '../../../src/engine/audio';
import { getExoRigPixelSprite } from '../../../src/engine/pixelArt';
import { renderTitleDiorama } from '../../../src/engine/renderer';
import { TacticalGuideModal } from '../../../src/components/TacticalGuideModal';
import { getOperatorProfile } from '../../../src/storage/archive';
import { ArchiveSave, ChassisId, GameMode, MaterialId, RigUpgrades, TrialId, VisualSettings } from '../../../src/types/game';
import { triggerHaptic } from '../haptics';
import { MobileHubTab } from './MobileHub';

interface MobileTitleProps {
  mode: GameMode;
  onSelectMode: (m: GameMode) => void;
  trialId: TrialId;
  onSelectTrial: (id: TrialId) => void;
  seed: string;
  onChangeSeed: (s: string) => void;
  onRandomSeed: () => void;
  seedLocked?: boolean;
  onToggleSeedLock?: () => void;
  isDaily: boolean;
  onToggleDaily: () => void;
  ascension: number;
  onChangeAscension: (a: number) => void;
  startDepth: number;
  onChangeStartDepth: (d: number) => void;
  archive: ArchiveSave;
  tutorialEnabled: boolean;
  onToggleTutorial: () => void;
  onToggleSkipDialogues: () => void;
  soundEnabled: boolean;
  onToggleSound: () => void;
  visualSettings: VisualSettings;
  hapticsEnabled: boolean;
  onOpenControls: () => void;
  onSelectChassis: (id: ChassisId) => void;
  onStartGame: () => void;
  onOpenHub: (tab: MobileHubTab) => void;
}

const MobileOpThumb: React.FC<{
  chassisId: ChassisId;
  upgrades: RigUpgrades;
  rigLevel: number;
  selected: boolean;
  locked: boolean;
}> = ({ chassisId, upgrades, rigLevel, selected, locked }) => {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    let id = 0;
    let lastDraw = 0;
    const drawFrame = (f: number) => {
      const c = ref.current;
      if (!c) return;
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, 44, 44);
      const spr = getExoRigPixelSprite({
        chassis: chassisId,
        upgrades,
        rigLevel,
        pose: selected ? 'WALK' : 'IDLE',
        animFrame: f,
        aimDir: 'DOWN',
        facing: 1,
        tintColor: locked ? '#27272A' : undefined,
      });
      ctx.drawImage(spr, 0, 0, 44, 44);
    };
    drawFrame(0);
    if (!selected || locked) return;
    const draw = (now: number) => {
      if (now - lastDraw >= 100) {
        lastDraw = now;
        drawFrame(Math.floor((now / 1000) * 8) & 7);
      }
      id = requestAnimationFrame(draw);
    };
    id = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(id);
  }, [
    chassisId,
    selected,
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
      width={44}
      height={44}
      className="w-11 h-11 pixel-canvas shrink-0 bg-[#0B0C10] border border-[#232530]"
    />
  );
};

export const MobileTitle: React.FC<MobileTitleProps> = ({
  mode,
  onSelectMode,
  trialId,
  onSelectTrial,
  seed,
  onChangeSeed,
  onRandomSeed,
  seedLocked = false,
  onToggleSeedLock,
  isDaily,
  onToggleDaily,
  ascension,
  onChangeAscension,
  startDepth,
  onChangeStartDepth,
  archive,
  tutorialEnabled,
  onToggleTutorial,
  onToggleSkipDialogues,
  soundEnabled,
  onToggleSound,
  visualSettings,
  hapticsEnabled,
  onOpenControls,
  onSelectChassis,
  onStartGame,
  onOpenHub,
}) => {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const dioramaRef = useRef<HTMLCanvasElement | null>(null);
  const activeChassis = CHASSIS_LIST.find((c) => c.id === archive.selectedChassis) || CHASSIS_LIST[0];
  const activeOp = getOperatorProfile(archive, activeChassis.id);
  const rigUpgrades = activeOp.rigUpgrades;
  const rigLevel = Math.max(1, activeOp.level || 1);
  const touchMode = visualSettings.touchControlMode === 'HYBRID' ? 'HYBRID' : 'GESTURES';

  useEffect(() => {
    let animId = 0;
    const renderLoop = (now: number) => {
      const canvas = dioramaRef.current;
      if (canvas) {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const rect = canvas.getBoundingClientRect();
        const tw = Math.max(1, Math.floor(rect.width * dpr));
        const th = Math.max(1, Math.floor(rect.height * dpr));
        if (Math.abs(canvas.width - tw) > 1 || Math.abs(canvas.height - th) > 1) {
          canvas.width = tw;
          canvas.height = th;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          renderTitleDiorama(
            ctx,
            rect.width,
            rect.height,
            now / 1000,
            archive.selectedChassis,
            rigUpgrades,
            rigLevel,
            activeOp.equippedCosmetics
          );
        }
      }
      animId = requestAnimationFrame(renderLoop);
    };
    animId = requestAnimationFrame(renderLoop);
    return () => cancelAnimationFrame(animId);
  }, [
    archive.selectedChassis,
    rigLevel,
    rigUpgrades.drillTier,
    rigUpgrades.thrusterTier,
    rigUpgrades.tankTier,
    rigUpgrades.armorTier,
    activeOp.equippedCosmetics,
  ]);

  const tapFeedback = (fn: () => void) => () => {
    soundEngine.init();
    soundEngine.playUiClick();
    triggerHaptic(10, hapticsEnabled);
    fn();
  };

  return (
    <div className="h-dvh w-full bg-[#0E0F14] text-[#F2EFE9] flex flex-col overflow-hidden safe-pt safe-pb">
      {/* Top Stratum Pixel Crown */}
      <div className="h-1 w-full grid grid-cols-5 shrink-0">
        {STRATA[0].blockColors.map((col, i) => (
          <div key={i} style={{ backgroundColor: col }} />
        ))}
      </div>

      {/* Compact Mobile Header */}
      <header className="px-2.5 py-2 border-b-2 border-[#262834] bg-[#12131A] flex items-center justify-between gap-1.5 shrink-0 min-w-0 overflow-hidden">
        <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
          <div className="px-1.5 py-0.5 bg-[#D94126] border border-[#F97316] font-pixel text-[11px] font-bold text-white shadow-[0_2px_0_#7F1D1D] whitespace-nowrap shrink-0">
            ESTRATO
          </div>
          <span className="font-mono text-[10px] text-[#FACC15] font-bold tabular-nums truncate">
            {archive.isotopes} ISO
          </span>
          <span className="font-mono text-[10px] text-[#38BDF8] tabular-nums whitespace-nowrap shrink-0">
            Niv.{rigLevel}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={tapFeedback(() => setShowGuide(true))}
            aria-label="Manual Táctico"
            className="pixel-btn px-2 py-1 font-pixel text-[9px] text-[#A3E635] flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>Guía</span>
          </button>
          <button
            type="button"
            onClick={tapFeedback(onOpenControls)}
            aria-label="Ajustes y controles"
            className="pixel-btn px-2 py-1 font-pixel text-[9px] text-[#38BDF8] flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Settings className="w-3.5 h-3.5" />
            <span>Ajustes</span>
          </button>
          <button
            type="button"
            onClick={() => {
              soundEngine.init();
              onToggleSound();
            }}
            aria-label={soundEnabled ? 'Silenciar audio' : 'Activar audio'}
            className="pixel-btn p-1.5 text-[#A1A1AA] hover:text-white cursor-pointer shrink-0"
          >
            {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Scrollable Middle Workspace */}
      <main className="flex-1 min-h-0 overflow-y-auto px-3.5 py-3 space-y-4">
        {/* Live Pixel Diorama Hero Banner */}
        <div className="pixel-panel p-1.5 bg-[#12131A]">
          <div className="relative h-[138px] w-full bg-[#0B0C10] border border-[#262834] overflow-hidden">
            <canvas ref={dioramaRef} className="absolute inset-0 w-full h-full block pixel-canvas" />
            <div className="absolute inset-x-0 bottom-0 p-2.5 bg-gradient-to-t from-[#0B0C10]/95 via-[#0B0C10]/70 to-transparent flex items-end justify-between gap-2">
              <div className="min-w-0">
                <div className="font-pixel text-[9px]" style={{ color: activeChassis.accentColor }}>
                  {activeChassis.traitTitle}
                </div>
                <div className="font-display text-lg font-bold text-white leading-tight truncate">
                  {activeChassis.name}
                </div>
              </div>
              <div className="text-right font-mono text-[10px] text-[#A1A1AA] shrink-0">
                <div>Récord {archive.maxDepthCampaign}m</div>
                <div className="text-[#38BDF8]">{activeChassis.maxOxygen}% O₂</div>
              </div>
            </div>
            <button
              type="button"
              onClick={tapFeedback(() => onOpenHub('ARTIFACTS'))}
              className="absolute top-2 right-2 px-2 py-1 border border-[#C084FC]/70 bg-[#12101E]/90 font-pixel text-[8px] text-[#E9D5FF] cursor-pointer"
            >
              ✦ {(archive.discoveredArtifacts || []).length}/14{archive.architectCrownUnlocked ? ' 👑' : ''}
            </button>
          </div>
        </div>

        {/* Horizontal Swipeable Operator Roster */}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-pixel text-[10px] text-[#A1A1AA]">
              OPERADORES ({archive.unlockedChassis.length}/{CHASSIS_LIST.length})
            </span>
            <button
              type="button"
              onClick={tapFeedback(() => onOpenHub('CHASSIS'))}
              className="font-pixel text-[9px] text-[#38BDF8] cursor-pointer"
            >
              Ver Todos →
            </button>
          </div>
          <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
            {CHASSIS_LIST.map((ch) => {
              const unlocked = archive.unlockedChassis.includes(ch.id);
              const selected = archive.selectedChassis === ch.id;
              const opProf = getOperatorProfile(archive, ch.id);
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={tapFeedback(() => {
                    if (unlocked) onSelectChassis(ch.id);
                    else onOpenHub('CHASSIS');
                  })}
                  className={`shrink-0 w-[134px] p-2 border-2 text-left flex items-center gap-2 cursor-pointer ${
                    selected
                      ? 'bg-[#1D1820]'
                      : unlocked
                      ? 'border-[#2B2D38] bg-[#14151C]'
                      : 'border-[#22242E] bg-[#101116] opacity-75'
                  }`}
                  style={selected ? { borderColor: ch.accentColor } : undefined}
                >
                  <MobileOpThumb
                    chassisId={ch.id}
                    upgrades={opProf.rigUpgrades}
                    rigLevel={opProf.level}
                    selected={selected}
                    locked={!unlocked}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-display text-sm font-bold text-white truncate">{ch.callsign}</span>
                      {!unlocked ? (
                        <Lock className="w-3 h-3 text-[#71717A] shrink-0" />
                      ) : (
                        <span className="font-mono text-[9px] text-[#A1A1AA] shrink-0">N{opProf.level}</span>
                      )}
                    </div>
                    <div className="text-[10px] font-mono truncate" style={{ color: unlocked ? ch.accentColor : '#71717A' }}>
                      {unlocked ? (selected ? 'ACTIVO' : ch.isStarter ? 'INICIAL' : 'LISTO') : `${ch.unlockIsoCost} ISO`}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
          <div className="px-2.5 py-2 bg-[#12131A] border border-[#232530] space-y-1 text-[11px] text-[#D4D4D8]">
            <div>
              <span className="font-pixel text-[8px] mr-1.5" style={{ color: activeChassis.accentColor }}>
                {activeChassis.traitTitle}:
              </span>
              <span>{activeChassis.traitDesc}</span>
            </div>
            <div className="grid grid-cols-1 gap-0.5 pt-1 border-t border-[#232530] text-[10px]">
              <div className="text-[#BAE6FD]">
                <span className="font-pixel text-[8px] mr-1" style={{ color: activeChassis.accentColor }}>
                  ✦ {activeChassis.signatureName || 'Resonancia'}:
                </span>
                <span>{activeChassis.signatureDesc}</span>
              </div>
              <div className="text-[#BEF264]">
                <span className="font-pixel text-[8px] text-[#A3E635] mr-1">
                  ◈ {activeChassis.tacticalName || 'Táctica'}:
                </span>
                <span>{activeChassis.tacticalDesc}</span>
              </div>
            </div>
          </div>
        </section>

        {/* Mode Grid (2x2 clean mobile cards) */}
        <section className="space-y-2">
          <span className="font-pixel text-[10px] text-[#A1A1AA] block">MODO DE EXPEDICIÓN</span>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                ['CAMPAIGN', 'Campaña 5.000m', '8 capítulos · Historia'],
                ['ENDLESS', 'Abismo Infinito', 'Récord sin límite'],
                ['SPRINT_500', 'Sprint 500m', 'Contrarreloj rápido'],
                ['TRIAL', 'Pruebas Élite', '4 retos tácticos'],
              ] as [GameMode, string, string][]
            ).map(([mId, label, sub]) => (
              <button
                key={mId}
                type="button"
                onClick={tapFeedback(() => onSelectMode(mId))}
                className={`p-2.5 text-left border-2 cursor-pointer ${
                  mode === mId ? 'border-[#EE4E34] bg-[#211516]' : 'border-[#2B2D38] bg-[#14151C]'
                }`}
              >
                <div className="font-display text-base font-bold text-white leading-tight">{label}</div>
                <div className="text-[10px] text-[#8E92A4] mt-0.5">{sub}</div>
              </button>
            ))}
            <button
              type="button"
              onClick={tapFeedback(() => onSelectMode('DUEL'))}
              className={`col-span-2 p-2.5 text-left border-2 cursor-pointer flex items-center justify-between gap-2 ${
                mode === 'DUEL' ? 'border-[#38BDF8] bg-[#0F1B26]' : 'border-[#2B2D38] bg-[#14151C]'
              }`}
            >
              <div>
                <div className="font-display text-base font-bold text-white leading-tight">
                  Dobles · Versus y Co-op
                </div>
                <div className="text-[10px] text-[#38BDF8] mt-0.5">
                  Bot IA Offline · Sala Online por código · Pozo compartido y PiP
                </div>
              </div>
              <span className="font-pixel text-[8px] px-2 py-1 border border-[#38BDF8]/60 text-[#38BDF8] shrink-0">
                2P / IA
              </span>
            </button>
          </div>

          {mode === 'TRIAL' && (
            <div className="grid grid-cols-1 gap-2 pt-1">
              {TRIAL_DEFS.map((t) => {
                const selected = trialId === t.id;
                const done = (archive.completedTrials || []).includes(t.id);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={tapFeedback(() => onSelectTrial(t.id))}
                    className={`p-2.5 text-left border-2 cursor-pointer flex items-center justify-between gap-2 ${
                      selected ? 'border-[#FACC15] bg-[#1E1A0E]' : 'border-[#2B2D38] bg-[#111218]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-display text-sm font-bold text-white">{t.name}</div>
                      <div className="text-[10px] text-[#A1A1AA] truncate">{t.rules[0] || t.subtitle}</div>
                    </div>
                    <span className={`font-pixel text-[9px] shrink-0 ${done ? 'text-[#A3E635]' : 'text-[#FACC15]'}`}>
                      {done ? '✓ HECHA' : `+${t.rewardIso} ISO`}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Active Relics & Belt summary strip */}
        <div className="pixel-panel px-3 py-2 bg-[#12131A] flex items-center justify-between gap-2 text-[10px] font-mono">
          <div className="truncate text-[#FACC15]">
            RELIQUIAS ({activeChassis.callsign.toUpperCase()}):{' '}
            {activeOp.equippedRelics.length === 0
              ? 'Ninguna'
              : activeOp.equippedRelics
                  .map((rid) => RELICS.find((r) => r.id === rid)?.glyph || '◆')
                  .join(' ')}
          </div>
          <div className="flex items-center gap-1 shrink-0 text-[#38BDF8]">
            {[0, 1, 2].map((slot) => {
              const gid = activeOp.equippedBelt?.[slot];
              const g = gid ? GADGETS.find((x) => x.id === gid) : null;
              return (
                <span key={slot} className="px-1.5 py-0.5 border border-[#2B2D38] bg-[#0B0C10]">
                  {g ? g.glyph : '—'}
                </span>
              );
            })}
          </div>
        </div>

        {/* Collapsible Seed / Campaign Depth / Options drawer */}
        <section className="pixel-panel bg-[#12131A] overflow-hidden">
          <button
            type="button"
            onClick={tapFeedback(() => setShowAdvanced((v) => !v))}
            className="w-full px-3.5 py-2.5 flex items-center justify-between font-pixel text-[10px] text-[#D4D4D8] cursor-pointer"
          >
            <span className="flex items-center gap-1.5">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#38BDF8]" />
              Opciones de Pozo ({isDaily ? 'DIARIA' : seedLocked ? `FIJA · ${seed}` : 'SEMILLA ALEATORIA'})
            </span>
            {showAdvanced ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>

          {showAdvanced && (
            <div className="p-3.5 pt-2 border-t border-[#232530] space-y-3 text-xs">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={seed}
                  disabled={isDaily}
                  onChange={(e) => onChangeSeed(e.target.value.toUpperCase())}
                  className="min-w-0 flex-1 bg-[#0B0C10] border-2 border-[#2B2D38] px-2.5 py-1.5 font-mono text-xs text-white"
                />
                <button
                  type="button"
                  disabled={isDaily}
                  onClick={tapFeedback(onRandomSeed)}
                  aria-label="Nueva semilla"
                  className="pixel-btn p-2 text-[#A1A1AA] cursor-pointer"
                >
                  <Shuffle className="w-3.5 h-3.5" />
                </button>
                {onToggleSeedLock && (
                  <button
                    type="button"
                    disabled={isDaily}
                    onClick={tapFeedback(onToggleSeedLock)}
                    className={`px-2 py-1.5 border-2 font-pixel text-[9px] cursor-pointer flex items-center gap-1 ${
                      seedLocked ? 'border-[#38BDF8] bg-[#0F1B26] text-[#38BDF8]' : 'border-[#2B2D38] text-[#A1A1AA]'
                    }`}
                  >
                    {seedLocked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                    {seedLocked ? 'Fija' : 'Aleat.'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={tapFeedback(onToggleDaily)}
                  className={`px-2.5 py-1.5 border-2 font-pixel text-[9px] cursor-pointer ${
                    isDaily ? 'border-[#FACC15] text-[#FACC15]' : 'border-[#2B2D38] text-[#A1A1AA]'
                  }`}
                >
                  Diaria
                </button>
              </div>
              <div className="font-mono text-[10px] text-[#71717A]">
                {isDaily
                  ? 'Semilla diaria global activa.'
                  : seedLocked
                    ? `Semilla fijada (${seed}). Desactívala para generar mapas distintos.`
                    : 'Cada partida nueva genera una semilla y bloques distintos.'}
              </div>

              {mode === 'CAMPAIGN' && (
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={ascension}
                    onChange={(e) => onChangeAscension(Number(e.target.value))}
                    className="bg-[#0B0C10] border-2 border-[#2B2D38] px-2 py-1.5 font-mono text-xs text-white"
                  >
                    {Array.from({ length: archive.maxAscensionUnlocked }).map((_, i) => (
                      <option key={i + 1} value={i + 1}>
                        Nivel {i + 1}
                      </option>
                    ))}
                  </select>
                  {(archive.unlockedElevators || []).length > 0 && (() => {
                    const builtList = [0, ...[...(archive.unlockedElevators || [])].sort((a, b) => a - b)];
                    const bioDisc = archive.infra?.elevatorUnlock || 0;
                    return (
                      <select
                        value={startDepth}
                        onChange={(e) => onChangeStartDepth(Number(e.target.value))}
                        className="bg-[#0B0C10] border-2 border-[#2B2D38] px-2 py-1.5 font-mono text-[11px] text-white"
                      >
                        {builtList.map((d) => {
                          const cost = d === 0 ? null : getReconstructionCost(d, bioDisc);
                          const canAfford =
                            !cost ||
                            (archive.isotopes >= cost.isoCost &&
                              Object.entries(cost.matCost).every(
                                ([k, n]) => (archive.materials?.[k as MaterialId] || 0) >= (n || 0)
                              ));
                          return (
                            <option key={d} value={d} disabled={!canAfford}>
                              {d === 0 ? '0m (Gratis)' : `${d}m (${cost!.isoCost} ISO${canAfford ? '' : ' · SIN MATS'})`}
                            </option>
                          );
                        })}
                      </select>
                    );
                  })()}
                </div>
              )}

              <div className="flex flex-col gap-2">
                <label className="flex items-center gap-2 text-xs text-[#D4D4D8]">
                  <input
                    type="checkbox"
                    checked={tutorialEnabled}
                    onChange={onToggleTutorial}
                    className="w-4 h-4 accent-[#D94126]"
                  />
                  <span>Tutorial inicial guiado (3 pasos)</span>
                </label>
                {mode === 'CAMPAIGN' && (
                  <label className="flex items-center gap-2 text-xs text-[#D4D4D8]">
                    <input
                      type="checkbox"
                      checked={Boolean(archive.skipSeenDialogues)}
                      onChange={onToggleSkipDialogues}
                      className="w-4 h-4 accent-[#38BDF8]"
                    />
                    <span>Saltar diálogos ya vistos</span>
                  </label>
                )}
              </div>
            </div>
          )}
        </section>
      </main>

      {/* Sticky Ergonomic Thumb-Zone Launch Bar */}
      <footer className="px-3.5 py-2.5 border-t-2 border-[#262834] bg-[#12131A] flex items-stretch gap-2 shrink-0">
        <button
          type="button"
          onClick={tapFeedback(() => onOpenHub('SHOP'))}
          className="pixel-btn-gold px-4 py-3 font-pixel text-[11px] font-bold text-[#FACC15] cursor-pointer shrink-0"
        >
          TIENDA
        </button>
        <button
          type="button"
          onClick={tapFeedback(onStartGame)}
          className="pixel-btn-primary flex-1 py-3 font-pixel text-sm font-bold text-white tracking-wider cursor-pointer"
        >
          ▶ {mode === 'DUEL' ? 'ABRIR SALA DOBLES' : 'DESCENDER'}
        </button>
      </footer>
      <TacticalGuideModal
        isOpen={showGuide}
        onClose={() => setShowGuide(false)}
        isMobile
      />
    </div>
  );
};


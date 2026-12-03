import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, Pause, Play, RotateCcw, SlidersHorizontal, Volume2, VolumeX } from 'lucide-react';
import { TacticalGuideModal } from '../../../src/components/TacticalGuideModal';
import { InRunCinematicOverlay } from '../../../src/components/InRunCinematicOverlay';
import { StorySceneCanvas } from '../../../src/components/StorySceneCanvas';
import { ARCHETYPE_COLORS, CHASSIS_LIST, MODULES, OVERCHARGES, RIG_UPGRADES } from '../../../src/data/catalog';
import { ARTIFACTS } from '../../../src/data/collectibles';
import { EMPTY_MATERIAL_BAG, GADGETS, MATERIALS, RELICS, TRIAL_DEFS } from '../../../src/data/crafting';
import { ELEVATOR_STATIONS, getReconstructionCost } from '../../../src/data/elevators';
import { SPEAKER_PROFILES } from '../../../src/data/story';
import { soundEngine } from '../../../src/engine/audio';
import { getBestDepth, getOperatorProfile } from '../../../src/storage/archive';
import {
  generatePostRunDebrief,
  generateStratumVoiceTransmission,
  isGeminiActive,
  PostRunDebrief,
} from '../../../src/services/geminiAi';
import { getArtifactIconSprite, getCharacterPortraitSprite, getMaterialIconSprite } from '../../../src/engine/pixelArt';
import {
  clampCameraAnchorY,
  DEFAULT_MOBILE_CAMERA_ANCHOR_Y,
  getPlayerScreenPos,
  MAX_CAMERA_ANCHOR_Y,
  MIN_CAMERA_ANCHOR_Y,
  renderSimulation,
  screenPointToGridCell,
} from '../../../src/engine/renderer';
import { BifurcationOffer, BreachOffer, EstratoSimulation, InputState } from '../../../src/engine/simulation';
import {
  ActiveFeverEvent,
  ArchiveSave,
  ArtifactId,
  ChassisId,
  DT,
  GameMode,
  GrappleDragPreview,
  GrappleMode,
  GRID_COLS,
  InRunCinematicEvent,
  MaterialBag,
  MaterialId,
  NearbyElevatorHint,
  OVERDRIVE_DURATION_FRAMES,
  PendingElevatorPrompt,
  RmbDragPreview,
  RunSummary,
  StorySpeaker,
  StoryTransmission,
  StyleRank,
  TouchControlMode,
  TrialId,
  VisualSettings,
} from '../../../src/types/game';
import { triggerHaptic } from '../haptics';

interface MobileGameCanvasProps {
  mode: GameMode;
  seed: string;
  chassis: ChassisId;
  ascension: number;
  startDepth?: number;
  reconstructedFromElevator?: boolean;
  trialId?: TrialId;
  skipSeenDialogues?: boolean;
  enableTutorial?: boolean;
  onTutorialComplete?: () => void;
  archive: ArchiveSave;
  visualSettings: VisualSettings;
  hapticsEnabled: boolean;
  soundEnabled: boolean;
  onToggleSound: () => void;
  onOpenControlsSheet: () => void;
  onUpdateVisualSettings: (next: VisualSettings) => void;
  onFinishRun: (summary: RunSummary, discoveredCodex: string[]) => string[];
  onElevatorBuilt?: (
    depth: number,
    archiveIsoSpent: number,
    archiveMatSpent: Partial<MaterialBag>,
    isCorporateFunded: boolean
  ) => void;
  onCinematicSeen?: (id: string) => void;
  onContinueFromElevator?: (depth: number) => void;
  onExitToTitle: () => void;
  onGoToHub: () => void;
  onRestartRun: () => void;
  onRegisterBackHandler?: (fn: (() => boolean) | null) => void;
}

interface MobileHudState {
  depth: number;
  stratumName: string;
  oxygen: number;
  maxOxygen: number;
  inLastBreath: boolean;
  oxygenStateLabel: string | null;
  isotopes: number;
  shields: number;
  rerolls: number;
  score: number;
  comboCount: number;
  comboMultiplier: number;
  comboTimerRatio: number;
  overdrive: number;
  overdriveTimer: number;
  overdriveMaxDuration: number;
  dashReadyRatio: number;
  styleRank: StyleRank;
  peakStyleRank: StyleRank;
  inStratum6: boolean;
  tutorialStep: 0 | 1 | 2 | 3;
  belt: (typeof GADGETS[number]['id'] | null)[];
  modules: { id: string; mk2: boolean }[];
  materialsEarned: MaterialBag;
  guardian: { name: string; hp: number; maxHp: number; phase: 1 | 2 } | null;
  activeFever: ActiveFeverEvent | null;
  activeBreach: BreachOffer | null;
  activeBifurcation: BifurcationOffer | null;
  pendingStory: StoryTransmission | null;
  hasIgniting: boolean;
  isFallingPlayer: boolean;
  resonanceCharge: number;
  tacticalReadyRatio: number;
  tetherReadyRatio: number;
  overheadDangerDist: number;
  hasArchitectCrown: boolean;
  artifactNearby: boolean;
  recentArtifactBanner: {
    id: ArtifactId;
    name: string;
    rarity: string;
    color: string;
    bonusText: string;
    timer: number;
  } | null;
  discoveredArtifactsCount: number;
  pendingElevator: PendingElevatorPrompt | null;
  nearbyElevatorHint: NearbyElevatorHint | null;
  pendingCinematic: InRunCinematicEvent | null;
  bankedMaterials: MaterialBag;
  combinedIsotopesPool: number;
  combinedMaterialsPool: MaterialBag;
}

function computeBidirectionalGrappleMode(
  sim: EstratoSimulation,
  targetR: number,
  targetC: number,
  dx: number,
  dy: number,
  cellSize: number
): GrappleMode {
  const dist = Math.hypot(dx, dy);
  if (dist < Math.max(14, cellSize * 0.3)) return 'AUTO';
  const vx = targetC - sim.gridCol;
  const vy = targetR - sim.gridRow;
  const vLen = Math.hypot(vx, vy);
  if (vLen < 0.01) {
    if (dy <= -Math.max(14, cellSize * 0.34)) return 'ZIP_ONTOP';
    if (dy >= Math.max(14, cellSize * 0.34)) return 'PULL_TO_FRONT';
    return 'AUTO';
  }
  const dot = (dx * vx + dy * vy) / (dist * vLen);
  if (dot >= 0.22 || (dy <= -Math.max(16, cellSize * 0.36) && Math.abs(dy) >= Math.abs(dx) * 0.65)) {
    return 'ZIP_ONTOP';
  }
  if (dot <= -0.22) {
    return 'PULL_TO_FRONT';
  }
  return 'AUTO';
}

function computeTouchSwapDirection(
  sim: EstratoSimulation,
  anchorR: number,
  anchorC: number,
  dx: number,
  dy: number,
  cellSize: number
): {
  dirX: -1 | 0 | 1;
  dirY: -1 | 0 | 1;
  preview: RmbDragPreview | null;
  threshold: number;
} {
  const threshold = Math.max(20, cellSize * 0.48);
  const dr = anchorR - Math.max(0, sim.gridRow);
  let dirX: -1 | 0 | 1 = 0;
  let dirY: -1 | 0 | 1 = 0;

  if (dr !== 0) {
    if (Math.abs(dx) >= 4 || Math.abs(dx) >= Math.abs(dy) * 0.45) {
      dirX = dx >= 0 ? 1 : -1;
    } else {
      dirX = sim.facing;
    }
  } else if (Math.abs(dy) > Math.abs(dx) * 1.15) {
    dirY = dy >= 0 ? 1 : -1;
  } else {
    dirX = dx >= 0 ? 1 : -1;
  }

  const target = sim.getDirectionalSwapTarget(anchorR, anchorC, dirX, dirY);
  const progress = Math.min(1, Math.hypot(dx, dy) / threshold);
  const preview: RmbDragPreview | null = target
    ? {
        r: target.r1,
        c: target.c1,
        targetR: target.r2,
        targetC: target.c2,
        dirX: target.c2 !== target.c1 ? (target.c2 > target.c1 ? 1 : -1) : 0,
        dirY: target.r2 !== target.r1 ? (target.r2 > target.r1 ? 1 : -1) : 0,
        progress,
      }
    : null;
  return { dirX, dirY, preview, threshold };
}

const PortraitMini: React.FC<{ speaker: StorySpeaker; frame: number }> = ({ speaker, frame }) => {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, 56, 56);
    ctx.drawImage(getCharacterPortraitSprite(speaker, frame), 0, 0, 56, 56);
  }, [speaker, frame]);
  return (
    <canvas
      ref={ref}
      width={56}
      height={56}
      className="w-14 h-14 border-2 border-[#2B2D38] bg-[#0B0C10] pixel-canvas shrink-0"
    />
  );
};

const MatMini: React.FC<{ id: MaterialId }> = ({ id }) => {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, 16, 16);
    ctx.drawImage(getMaterialIconSprite(id), 0, 0, 16, 16);
  }, [id]);
  return <canvas ref={ref} width={16} height={16} className="w-4 h-4 pixel-canvas shrink-0" />;
};

const ArtifactMiniIcon: React.FC<{ artifactId: ArtifactId; size?: number }> = ({ artifactId, size = 20 }) => {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(getArtifactIconSprite(artifactId), 0, 0, c.width, c.height);
  }, [artifactId]);
  return <canvas ref={ref} width={size} height={size} className="pixel-canvas shrink-0" style={{ width: size, height: size }} />;
};

export const MobileGameCanvas: React.FC<MobileGameCanvasProps> = ({
  mode,
  seed,
  chassis,
  ascension,
  startDepth = 0,
  reconstructedFromElevator = false,
  trialId,
  skipSeenDialogues = false,
  enableTutorial = false,
  onTutorialComplete,
  archive,
  visualSettings,
  hapticsEnabled,
  soundEnabled,
  onToggleSound,
  onOpenControlsSheet,
  onUpdateVisualSettings,
  onFinishRun,
  onElevatorBuilt,
  onCinematicSeen,
  onContinueFromElevator,
  onExitToTitle,
  onGoToHub,
  onRestartRun,
  onRegisterBackHandler,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const frameBoxRef = useRef<HTMLDivElement | null>(null);
  const simRef = useRef<EstratoSimulation | null>(null);
  const pausedRef = useRef(false);
  const visualSettingsRef = useRef<VisualSettings>(visualSettings);
  visualSettingsRef.current = visualSettings;
  const hapticsRef = useRef(hapticsEnabled);
  hapticsRef.current = hapticsEnabled;

  const touchMode: TouchControlMode = visualSettings.touchControlMode === 'HYBRID' ? 'HYBRID' : 'GESTURES';
  const touchModeRef = useRef<TouchControlMode>(touchMode);
  touchModeRef.current = touchMode;

  const [paused, setPaused] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [grappleAimActive, setGrappleAimActive] = useState(false);
  const grappleAimRef = useRef(false);
  grappleAimRef.current = grappleAimActive;
  const longPressTimerRef = useRef<number | null>(null);
  const clearLongPressTimer = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };
  const [hudInfoBanner, setHudInfoBanner] = useState<{ title: string; desc: string; color: string } | null>(null);
  const hudInfoTimerRef = useRef<number | null>(null);
  const lastDockTouchMsRef = useRef(0);
  const showHudInfo = (title: string, desc: string, color = '#38BDF8') => {
    setHudInfoBanner({ title, desc, color });
    if (hudInfoTimerRef.current !== null) window.clearTimeout(hudInfoTimerRef.current);
    hudInfoTimerRef.current = window.setTimeout(() => setHudInfoBanner(null), 4200);
  };
  const [summary, setSummary] = useState<RunSummary | null>(null);
  const [debrief, setDebrief] = useState<PostRunDebrief | null>(null);
  const [storyRevealChars, setStoryRevealChars] = useState(999);
  const [portraitFrame, setPortraitFrame] = useState(0);
  const storyDoneRef = useRef(true);
  const storyIntervalRef = useRef<number | null>(null);
  const completeStoryText = (totalLen?: number) => {
    if (storyIntervalRef.current !== null) {
      window.clearInterval(storyIntervalRef.current);
      storyIntervalRef.current = null;
    }
    storyDoneRef.current = true;
    setStoryRevealChars(totalLen ?? 99999);
    setPortraitFrame(0);
  };
  const syncNarrativeHud = () => {
    const sim = simRef.current;
    if (!sim) return;
    setHud((prev) => ({
      ...prev,
      pendingStory: sim.pendingStory,
      pendingCinematic: sim.pendingCinematic
        ? { ...sim.pendingCinematic, lines: [...sim.pendingCinematic.lines] }
        : null,
    }));
  };
  const [sliderNub, setSliderNub] = useState<{ x: number; y: number; active: boolean }>({ x: 0, y: 0, active: false });
  const [biomeBanner, setBiomeBanner] = useState<{
    name: string;
    subtitle: string;
    primaryColor: string;
    secondaryColor: string;
  } | null>(null);

  const [hud, setHud] = useState<MobileHudState>({
    depth: startDepth,
    stratumName: 'I. Corteza',
    oxygen: 100,
    maxOxygen: 100,
    inLastBreath: false,
    oxygenStateLabel: null,
    isotopes: 0,
    shields: 0,
    rerolls: archive.infra.reroll,
    score: 0,
    comboCount: 0,
    comboMultiplier: 1,
    comboTimerRatio: 0,
    overdrive: 0,
    overdriveTimer: 0,
    overdriveMaxDuration: OVERDRIVE_DURATION_FRAMES,
    dashReadyRatio: 1,
    styleRank: 'D',
    peakStyleRank: 'D',
    inStratum6: false,
    tutorialStep: enableTutorial && startDepth === 0 ? 1 : 0,
    belt: [...(getOperatorProfile(archive, chassis).equippedBelt || [null, null, null])],
    modules: [],
    materialsEarned: { ...EMPTY_MATERIAL_BAG },
    guardian: null,
    activeFever: null,
    activeBreach: null,
    activeBifurcation: null,
    pendingStory: null,
    hasIgniting: false,
    isFallingPlayer: false,
    resonanceCharge: 0,
    tacticalReadyRatio: 1,
    tetherReadyRatio: 1,
    overheadDangerDist: 99,
    hasArchitectCrown: Boolean(archive.architectCrownUnlocked),
    artifactNearby: false,
    recentArtifactBanner: null,
    discoveredArtifactsCount: archive.discoveredArtifacts?.length || 0,
    pendingElevator: null,
    nearbyElevatorHint: null,
    pendingCinematic: null,
    bankedMaterials: { ...EMPTY_MATERIAL_BAG },
    combinedIsotopesPool: archive.isotopes || 0,
    combinedMaterialsPool: { ...archive.materials },
  });

  const dragPreviewRef = useRef<RmbDragPreview | null>(null);
  const grappleDragPreviewRef = useRef<GrappleDragPreview | null>(null);
  const lastBiomeIdRef = useRef(0);
  const lastDrillIdRef = useRef(0);
  const lastFallImpactsRef = useRef(0);
  const drillShakeRef = useRef<{ timer: number; intensity: number }>({ timer: 0, intensity: 0 });
  const touchInputRef = useRef({ left: false, right: false, up: false, down: false, slam: false });
  const edgeQueue = useRef({
    drill: false,
    detonate: false,
    reroll: false,
    dash: false,
    overdrive: false,
    tether: false,
  });
  const canvasTouchRef = useRef<{
    id: number;
    mode: 'BLOCK' | 'FREE' | 'DOWN_DRILL' | 'WALL_CLIMB' | 'WALK_HOLD' | 'TURN_AIM' | 'GRAPPLE_DRAG' | 'DONE';
    startX: number;
    startY: number;
    startTime: number;
    anchorR: number;
    anchorC: number;
    cellSize: number;
    side: -1 | 1;
    onCharacter: boolean;
    lastTurnAim?: string;
    fired: boolean;
    airBrakeFired: boolean;
    dashFlicked: boolean;
    downDrillAnchorY: number;
    downDrillCount: number;
  } | null>(null);
  const lastFreeTapRef = useRef<{ time: number; side: -1 | 1; x: number; y: number }>({
    time: 0,
    side: 1,
    x: 0,
    y: 0,
  });
  const sliderTouchRef = useRef<{ id: number; startY: number; width: number; left: number } | null>(null);

  useEffect(() => {
    if (!onRegisterBackHandler) return;
    onRegisterBackHandler(() => {
      if (simRef.current?.finished) return false;
      pausedRef.current = !pausedRef.current;
      setPaused(pausedRef.current);
      return true;
    });
    return () => onRegisterBackHandler(null);
  }, [onRegisterBackHandler]);

  useEffect(() => {
    window.__estratoOnAppPause = () => {
      if (simRef.current && !simRef.current.finished) {
        pausedRef.current = true;
        setPaused(true);
        soundEngine.setLowOxygen(false);
      }
    };
    return () => {
      window.__estratoOnAppPause = undefined;
    };
  }, []);

  useEffect(() => {
    if (storyIntervalRef.current !== null) {
      window.clearInterval(storyIntervalRef.current);
      storyIntervalRef.current = null;
    }
    const st = hud.pendingStory;
    if (!st) {
      storyDoneRef.current = true;
      return;
    }
    const total = st.lines.join('\n').length;
    setStoryRevealChars(0);
    setPortraitFrame(0);
    storyDoneRef.current = false;
    let count = 0;
    let tick = 0;
    storyIntervalRef.current = window.setInterval(() => {
      if (storyDoneRef.current) {
        if (storyIntervalRef.current !== null) {
          window.clearInterval(storyIntervalRef.current);
          storyIntervalRef.current = null;
        }
        return;
      }
      tick++;
      if (count < total) {
        count = Math.min(total, count + 3);
        setStoryRevealChars(count);
        if (tick % 4 === 0) soundEngine.playDialogueBlip(st.speaker);
      }
      if (count >= total) {
        storyDoneRef.current = true;
        setPortraitFrame(0);
        if (storyIntervalRef.current !== null) {
          window.clearInterval(storyIntervalRef.current);
          storyIntervalRef.current = null;
        }
      } else if (tick % 6 === 0) {
        setPortraitFrame((f) => (f + 1) & 1);
      }
    }, 12);
    return () => {
      if (storyIntervalRef.current !== null) {
        window.clearInterval(storyIntervalRef.current);
        storyIntervalRef.current = null;
      }
    };
  }, [hud.pendingStory?.id]);

  useEffect(() => {
    const sim = new EstratoSimulation({
      mode,
      seed,
      chassis,
      ascension,
      startDepth,
      reconstructedFromElevator,
      trialId,
      skipSeenDialogues,
      enableTutorial: enableTutorial && startDepth === 0,
      onTutorialComplete,
      onElevatorBuilt,
      archive,
    });
    simRef.current = sim;
    pausedRef.current = false;
    setPaused(false);
    setSummary(null);
    setDebrief(null);
    lastDrillIdRef.current = 0;
    lastBiomeIdRef.current = 0;
    lastFallImpactsRef.current = 0;

    let animId = 0;
    let lastTime = performance.now();
    let acc = 0;
    let hudTick = 0;
    let finishedSent = false;
    const aiMilestonesHit = new Set<number>();

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      if (!pausedRef.current && !sim.finished) {
        sim.cinematicSlowMoEnabled = visualSettingsRef.current.cinematicSlowMo !== false;
        acc += dt * sim.getEffectiveTimeScale();
        while (acc >= DT) {
          const ti = touchInputRef.current;
          const input: InputState = {
            left: ti.left,
            right: ti.right,
            up: ti.up,
            down: ti.down,
            drillPressed: edgeQueue.current.drill,
            swapLeftPressed: false,
            swapRightPressed: false,
            slamHeld: ti.slam,
            detonatePressed: edgeQueue.current.detonate,
            rerollPressed: edgeQueue.current.reroll,
            dashPressed: edgeQueue.current.dash,
            overdrivePressed: edgeQueue.current.overdrive,
            tetherPressed: edgeQueue.current.tether,
          };
          edgeQueue.current.drill = false;
          edgeQueue.current.detonate = false;
          edgeQueue.current.reroll = false;
          edgeQueue.current.dash = false;
          edgeQueue.current.overdrive = false;
          edgeQueue.current.tether = false;

          if (sim.beginTickAndCheckInputs(input)) {
            sim.stepGridMovementWithLerp(input);
            sim.stepTerrainState(input.slamHeld);
            sim.checkImmediatePlayerFall();
            sim.finishTickWorldEvents();
          }

          acc -= DT;

          if (sim.finished && sim.summary && !finishedSent) {
            finishedSent = true;
            const unlocks = onFinishRun(sim.summary, Array.from(sim.discoveredCodex));
            const finalSummary = { ...sim.summary, newUnlocks: unlocks };
            setSummary(finalSummary);
            void generatePostRunDebrief(finalSummary, getBestDepth(archive)).then(setDebrief);
            triggerHaptic(36, hapticsRef.current);
            break;
          }

          if (isGeminiActive() && !sim.finished && !sim.pendingStory) {
            for (const m of [150, 350, 600]) {
              if (sim.depthMeters >= m && !aiMilestonesHit.has(m)) {
                aiMilestonesHit.add(m);
                const strat = sim.getStratumForRow(sim.depthMeters);
                const chDef = sim.getChassisDef();
                void generateStratumVoiceTransmission({
                  depth: sim.depthMeters,
                  stratumName: strat.name,
                  chassisName: chDef.name,
                  oxygenPct: Math.round(sim.oxygen),
                  submerged: sim.isSubmergedInWater,
                  styleRank: sim.styleRank,
                  causeHint: sim.oxygenStateLabel ?? undefined,
                }).then((tx) => {
                  if (!sim.finished) {
                    sim.activeTicker = {
                      speaker: 'CORO_ABISAL',
                      name: tx.speakerName,
                      text: tx.text,
                      color: tx.fromAi ? '#C084FC' : '#38BDF8',
                      timer: 340,
                    };
                  }
                });
                break;
              }
            }
          }
        }
      }

      const drillEv = sim.lastDrillEvent;
      if (drillEv && drillEv.id !== lastDrillIdRef.current) {
        lastDrillIdRef.current = drillEv.id;
        drillShakeRef.current = { timer: drillEv.isSlag ? 8 : 5, intensity: drillEv.isSlag ? 4 : 2.2 };
        triggerHaptic(drillEv.isSlag ? 14 : 7, hapticsRef.current);
      }

      if (sim.fallImpacts > lastFallImpactsRef.current) {
        lastFallImpactsRef.current = sim.fallImpacts;
        triggerHaptic(28, hapticsRef.current);
      }

      const biomeEv = sim.lastBiomeTransition;
      if (biomeEv && biomeEv.id !== lastBiomeIdRef.current) {
        lastBiomeIdRef.current = biomeEv.id;
        setBiomeBanner({
          name: biomeEv.name,
          subtitle: biomeEv.subtitle,
          primaryColor: biomeEv.primaryColor,
          secondaryColor: biomeEv.secondaryColor,
        });
        window.setTimeout(() => setBiomeBanner(null), 2800);
      }

      const canvas = canvasRef.current;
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
          renderSimulation(
            ctx,
            sim,
            rect.width,
            rect.height,
            now / 1000,
            null,
            {
              ...visualSettingsRef.current,
              cameraAnchorY: clampCameraAnchorY(
                visualSettingsRef.current.cameraAnchorY,
                DEFAULT_MOBILE_CAMERA_ANCHOR_Y
              ),
            },
            dragPreviewRef.current,
            grappleAimRef.current,
            grappleDragPreviewRef.current
          );
        }
      }

      hudTick++;
      if (hudTick >= 4) {
        hudTick = 0;
        const stratum = sim.getStratumForRow(sim.depthMeters);
        const dashMax = Math.max(1, sim.dashMaxCooldown);
        setHud({
          depth: sim.depthMeters,
          stratumName: stratum.name,
          oxygen: Math.round(sim.oxygen),
          maxOxygen: sim.maxOxygen,
          inLastBreath: sim.inLastBreath,
          oxygenStateLabel: sim.oxygenStateLabel,
          isotopes: sim.isotopes,
          shields: sim.kineticShields + (sim.anvilShieldAvailable ? 1 : 0),
          rerolls: sim.rerollsRemaining,
          score: sim.score,
          comboCount: sim.comboCount,
          comboMultiplier: sim.comboMultiplier,
          comboTimerRatio: sim.comboTimerRatio,
          overdrive: Math.round(sim.overdrive),
          overdriveTimer: sim.overdriveTimer,
          overdriveMaxDuration: sim.getOverdriveMaxDuration(),
          dashReadyRatio: Math.max(0, Math.min(1, 1 - sim.dashCooldown / dashMax)),
          styleRank: sim.styleRank,
          peakStyleRank: sim.peakStyleRank,
          inStratum6: sim.inStratum6,
          tutorialStep: sim.tutorialStep,
          belt: [...sim.belt],
          modules: [...sim.modules],
          materialsEarned: { ...sim.materialsEarned },
          guardian: sim.activeGuardian
            ? {
                name: sim.activeGuardian.name,
                hp: sim.activeGuardian.hp,
                maxHp: sim.activeGuardian.maxHp,
                phase: sim.activeGuardian.phase,
              }
            : null,
          activeFever: sim.activeFever ? { ...sim.activeFever } : null,
          activeBreach:
            sim.activeBreach && !sim.activeBreach.resolved
              ? { ...sim.activeBreach, options: sim.activeBreach.options.map((o) => ({ ...o })) }
              : null,
          activeBifurcation:
            sim.activeBifurcation && !sim.activeBifurcation.resolved ? { ...sim.activeBifurcation } : null,
          pendingStory: sim.pendingStory,
          hasIgniting: sim.hasIgnitingBlocks(),
          isFallingPlayer: sim.playerState === 'falling',
          resonanceCharge: Math.round(sim.resonanceCharge),
          tacticalReadyRatio: sim.getTacticalReadyRatio(),
          tetherReadyRatio: Math.max(0, Math.min(1, 1 - sim.tetherCooldown / Math.max(1, sim.tetherMaxCooldown))),
          overheadDangerDist: sim.overheadDangerDist,
          hasArchitectCrown: sim.hasArchitectCrown,
          artifactNearby: sim.artifactNearby,
          recentArtifactBanner: sim.recentArtifactBanner ? { ...sim.recentArtifactBanner } : null,
          discoveredArtifactsCount: sim.discoveredArtifacts.length,
          pendingElevator: sim.pendingElevator ? { ...sim.pendingElevator, matCost: { ...sim.pendingElevator.matCost } } : null,
          nearbyElevatorHint: sim.nearbyElevatorHint ? { ...sim.nearbyElevatorHint } : null,
          pendingCinematic: sim.pendingCinematic ? { ...sim.pendingCinematic, lines: [...sim.pendingCinematic.lines] } : null,
          bankedMaterials: { ...sim.bankedMaterials },
          combinedIsotopesPool: sim.getCombinedIsotopesPool(),
          combinedMaterialsPool: sim.getCombinedMaterialsPool(),
        });
      }

      animId = requestAnimationFrame(loop);
    };

    animId = requestAnimationFrame(loop);
    return () => {
      clearLongPressTimer();
      cancelAnimationFrame(animId);
      soundEngine.setLowOxygen(false);
    };
  }, [mode, seed, chassis, ascension, startDepth, trialId, skipSeenDialogues, reconstructedFromElevator]);

  const getTouchById = (list: React.TouchList, id: number): React.Touch | null => {
    for (let i = 0; i < list.length; i++) {
      if (list[i].identifier === id) return list[i];
    }
    return null;
  };

  const handleCanvasTouchStart = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (pausedRef.current || summary) return;
    const sim = simRef.current;
    const canvas = canvasRef.current;
    if (!sim || !canvas || canvasTouchRef.current) return;
    const touch = e.changedTouches[0];
    if (!touch) return;
    e.preventDefault();
    soundEngine.init();

    const rect = canvas.getBoundingClientRect();
    const anchorY = clampCameraAnchorY(visualSettingsRef.current.cameraAnchorY, DEFAULT_MOBILE_CAMERA_ANCHOR_Y);
    const hit = screenPointToGridCell(touch.clientX, touch.clientY, rect, sim, anchorY);
    const playerPos = getPlayerScreenPos(rect, sim, anchorY);
    const screenSide: -1 | 1 = touch.clientX < playerPos.x ? -1 : 1;
    const isOnCharacter =
      Math.hypot(touch.clientX - playerPos.x, touch.clientY - playerPos.y) <= Math.max(26, playerPos.cellSize * 0.68);
    clearLongPressTimer();

    // Directed Grapple Aim Mode: touch block/enemy & slide without lifting finger (toward player = PULL, toward block/up = ZIP)
    if (grappleAimRef.current && hit) {
      const targetCell = sim.getCell(hit.r, hit.c);
      const hasEnemyAt = sim.enemies.entities.some(
        (en) => Math.hypot(en.x - (hit.c + 0.5), en.y - 0.5 - (hit.r + 0.5)) <= 1.15
      );
      if (targetCell.state !== 'EMPTY' || hasEnemyAt) {
        dragPreviewRef.current = null;
        grappleDragPreviewRef.current = {
          targetR: hit.r,
          targetC: hit.c,
          mode: 'AUTO',
          valid: true,
          label: 'DESLIZA ←/→',
        };
        triggerHaptic(12, hapticsRef.current);
        canvasTouchRef.current = {
          id: touch.identifier,
          mode: 'GRAPPLE_DRAG',
          startX: touch.clientX,
          startY: touch.clientY,
          startTime: performance.now(),
          anchorR: hit.r,
          anchorC: hit.c,
          cellSize: hit.cellSize,
          side: screenSide,
          onCharacter: isOnCharacter,
          fired: true,
          airBrakeFired: false,
          dashFlicked: false,
          downDrillAnchorY: touch.clientY,
          downDrillCount: 0,
        };
      } else {
        setGrappleAimActive(false);
        triggerHaptic(8, hapticsRef.current);
        canvasTouchRef.current = {
          id: touch.identifier,
          mode: 'DONE',
          startX: touch.clientX,
          startY: touch.clientY,
          startTime: performance.now(),
          anchorR: hit.r,
          anchorC: hit.c,
          cellSize: hit.cellSize,
          side: screenSide,
          onCharacter: isOnCharacter,
          fired: true,
          airBrakeFired: false,
          dashFlicked: false,
          downDrillAnchorY: touch.clientY,
          downDrillCount: 0,
        };
      }
      return;
    }

    if (hit && sim.getCell(hit.r, hit.c).state === 'IGNITING') {
      if (!sim.detonateConnectedGroup(hit.r, hit.c)) sim.triggerForceDetonate();
      triggerHaptic(14, hapticsRef.current);
      canvasTouchRef.current = {
        id: touch.identifier,
        mode: 'DONE',
        startX: touch.clientX,
        startY: touch.clientY,
        startTime: performance.now(),
        anchorR: hit.r,
        anchorC: hit.c,
        cellSize: hit.cellSize,
        side: screenSide,
        onCharacter: isOnCharacter,
        fired: true,
        airBrakeFired: false,
        dashFlicked: false,
        downDrillAnchorY: touch.clientY,
        downDrillCount: 0,
      };
      return;
    }

    const hitCell = hit ? sim.getCell(hit.r, hit.c) : null;
    const isCoyoteOverhead = Boolean(
      hit && sim.coyoteCrushTimer > 0 && hit.r === Math.max(0, sim.gridRow) - 1 && hit.c === sim.gridCol
    );
    const isAdjacent =
      hit &&
      hitCell &&
      (hitCell.state !== 'EMPTY' || isCoyoteOverhead) &&
      (sim.getDirectionalSwapTarget(hit.r, hit.c, 1, 0) ||
        sim.getDirectionalSwapTarget(hit.r, hit.c, -1, 0) ||
        sim.getDirectionalSwapTarget(hit.r, hit.c, 0, -1) ||
        sim.getDirectionalSwapTarget(hit.r, hit.c, 0, 1));

    if (isAdjacent && hit) {
      canvasTouchRef.current = {
        id: touch.identifier,
        mode: 'BLOCK',
        startX: touch.clientX,
        startY: touch.clientY,
        startTime: performance.now(),
        anchorR: hit.r,
        anchorC: hit.c,
        cellSize: hit.cellSize,
        side: screenSide,
        onCharacter: isOnCharacter,
        fired: false,
        airBrakeFired: false,
        dashFlicked: false,
        downDrillAnchorY: touch.clientY,
        downDrillCount: 0,
      };
      const distT = Math.hypot(hit.c - sim.gridCol, hit.r - sim.gridRow);
      if (isOnCharacter) {
        const touchId = touch.identifier;
        longPressTimerRef.current = window.setTimeout(() => {
          const cur = canvasTouchRef.current;
          const liveSim = simRef.current;
          if (!cur || cur.id !== touchId || cur.fired || !liveSim || pausedRef.current || liveSim.finished) return;
          cur.mode = 'TURN_AIM';
          cur.fired = true;
          dragPreviewRef.current = null;
          triggerHaptic(10, hapticsRef.current);
        }, 190);
      } else if (distT <= sim.getTetherRange() + 0.45 && sim.tetherCooldown <= 0) {
        const touchId = touch.identifier;
        const rT = hit.r;
        const cT = hit.c;
        longPressTimerRef.current = window.setTimeout(() => {
          const cur = canvasTouchRef.current;
          const liveSim = simRef.current;
          if (!cur || cur.id !== touchId || cur.fired || !liveSim || pausedRef.current || liveSim.finished) return;
          cur.mode = 'GRAPPLE_DRAG';
          cur.fired = true;
          cur.anchorR = rT;
          cur.anchorC = cT;
          dragPreviewRef.current = null;
          grappleDragPreviewRef.current = { targetR: rT, targetC: cT, mode: 'AUTO', valid: true, label: 'DESLIZA ←/→' };
          triggerHaptic(12, hapticsRef.current);
        }, 230);
      }
      return;
    }

    const now = performance.now();
    if (
      !isOnCharacter &&
      now - lastFreeTapRef.current.time < 360 &&
      lastFreeTapRef.current.side === screenSide &&
      Math.hypot(touch.clientX - lastFreeTapRef.current.x, touch.clientY - lastFreeTapRef.current.y) < 88
    ) {
      const dashed = sim.triggerDirectionalDash(screenSide);
      if (dashed) {
        triggerHaptic(14, hapticsRef.current);
      }
      lastFreeTapRef.current = { time: 0, side: 1, x: 0, y: 0 };
      canvasTouchRef.current = {
        id: touch.identifier,
        mode: 'DONE',
        startX: touch.clientX,
        startY: touch.clientY,
        startTime: now,
        anchorR: hit?.r ?? Math.max(0, sim.gridRow + 1),
        anchorC: hit?.c ?? sim.gridCol,
        cellSize: hit?.cellSize ?? playerPos.cellSize,
        side: screenSide,
        onCharacter: false,
        fired: true,
        airBrakeFired: false,
        dashFlicked: true,
        downDrillAnchorY: touch.clientY,
        downDrillCount: 0,
      };
      return;
    }

    canvasTouchRef.current = {
      id: touch.identifier,
      mode: 'FREE',
      startX: touch.clientX,
      startY: touch.clientY,
      startTime: now,
      anchorR: hit?.r ?? Math.max(0, sim.gridRow + 1),
      anchorC: hit?.c ?? sim.gridCol,
      cellSize: hit?.cellSize ?? playerPos.cellSize,
      side: screenSide,
      onCharacter: isOnCharacter,
      fired: false,
      airBrakeFired: false,
      dashFlicked: false,
      downDrillAnchorY: touch.clientY,
      downDrillCount: 0,
    };
    if (isOnCharacter) {
      const touchId = touch.identifier;
      longPressTimerRef.current = window.setTimeout(() => {
        const cur = canvasTouchRef.current;
        const liveSim = simRef.current;
        if (!cur || cur.id !== touchId || cur.fired || !liveSim || pausedRef.current || liveSim.finished) return;
        cur.mode = 'TURN_AIM';
        cur.fired = true;
        dragPreviewRef.current = null;
        triggerHaptic(10, hapticsRef.current);
      }, 190);
    } else if (hit && sim.tetherCooldown <= 0) {
      const hasEnemyAt = sim.enemies.entities.some(
        (en) => Math.hypot(en.x - (hit.c + 0.5), en.y - 0.5 - (hit.r + 0.5)) <= 1.15
      );
      const reachableTile =
        Math.hypot(hit.c - sim.gridCol, hit.r - sim.gridRow) <= sim.getTetherRange() + 0.45 &&
        ((hitCell && hitCell.state !== 'EMPTY') || hasEnemyAt);
      if (reachableTile) {
        const touchId = touch.identifier;
        const rT = hit.r;
        const cT = hit.c;
        longPressTimerRef.current = window.setTimeout(() => {
          const cur = canvasTouchRef.current;
          const liveSim = simRef.current;
          if (!cur || cur.id !== touchId || cur.fired || !liveSim || pausedRef.current || liveSim.finished) return;
          cur.mode = 'GRAPPLE_DRAG';
          cur.fired = true;
          cur.anchorR = rT;
          cur.anchorC = cT;
          dragPreviewRef.current = null;
          grappleDragPreviewRef.current = { targetR: rT, targetC: cT, mode: 'AUTO', valid: true, label: 'DESLIZA ←/→' };
          triggerHaptic(12, hapticsRef.current);
        }, 230);
      }
    }
  };

  const handleCanvasTouchMove = (e: React.TouchEvent<HTMLCanvasElement>) => {
    const g = canvasTouchRef.current;
    const sim = simRef.current;
    if (!g || !sim || pausedRef.current || sim.finished) return;
    const touch = getTouchById(e.touches, g.id);
    if (!touch) return;
    e.preventDefault();

    const dx = touch.clientX - g.startX;
    const dy = touch.clientY - g.startY;
    const dist = Math.hypot(dx, dy);
    if (dist >= 10) clearLongPressTimer();
    const swipeDownEnabled = visualSettingsRef.current.swipeDownDrill !== false;
    const drillStepPx = Math.max(26, Math.round(g.cellSize * 0.72));

    if (g.mode === 'TURN_AIM') {
      touchInputRef.current.left = false;
      touchInputRef.current.right = false;
      touchInputRef.current.up = false;
      touchInputRef.current.slam = false;
      if (dist >= 12) {
        if (Math.abs(dx) >= Math.abs(dy)) {
          const dir: -1 | 1 = dx > 0 ? 1 : -1;
          const aimKey = dir < 0 ? 'LEFT' : 'RIGHT';
          if (g.lastTurnAim !== aimKey) {
            sim.turnInPlace(dir, aimKey);
            g.lastTurnAim = aimKey;
            triggerHaptic(8, hapticsRef.current);
          }
        } else {
          const aimKey = dy < 0 ? 'UP' : 'DOWN';
          if (g.lastTurnAim !== aimKey) {
            sim.aimDir = aimKey;
            sim.turnFeedbackTimer = 16;
            soundEngine.playUiClick();
            g.lastTurnAim = aimKey;
            triggerHaptic(8, hapticsRef.current);
          }
        }
      }
      return;
    }

    if (g.mode === 'GRAPPLE_DRAG') {
      const gMode = computeBidirectionalGrappleMode(sim, g.anchorR, g.anchorC, dx, dy, g.cellSize);
      grappleDragPreviewRef.current = {
        targetR: g.anchorR,
        targetC: g.anchorC,
        mode: gMode,
        valid: true,
        label: gMode === 'ZIP_ONTOP' ? 'ESCALAR / IR' : gMode === 'PULL_TO_FRONT' ? 'ATRAER' : 'DESLIZA ←/→',
      };
      return;
    }

    if (g.mode === 'WALL_CLIMB') {
      touchInputRef.current.up = true;
      touchInputRef.current.left = false;
      touchInputRef.current.right = false;
      touchInputRef.current.slam = false;
      return;
    }

    if (g.mode === 'WALK_HOLD') {
      const holdDir: -1 | 1 = dx >= 0 ? 1 : -1;
      touchInputRef.current.left = holdDir === -1;
      touchInputRef.current.right = holdDir === 1;
      touchInputRef.current.up = dy <= -Math.max(24, g.cellSize * 0.6);
      touchInputRef.current.slam = false;
      return;
    }

    if (g.mode === 'DOWN_DRILL') {
      touchInputRef.current.left = false;
      touchInputRef.current.right = false;
      touchInputRef.current.up = false;
      touchInputRef.current.slam = false;
      if (touch.clientY < g.downDrillAnchorY) {
        g.downDrillAnchorY = touch.clientY;
      } else if (touch.clientY - g.downDrillAnchorY >= drillStepPx && sim.playerState !== 'falling') {
        if (sim.triggerDownwardDrill()) {
          triggerHaptic(9, hapticsRef.current);
        }
        g.downDrillAnchorY = touch.clientY;
        g.downDrillCount++;
      }
      return;
    }

    if (g.mode === 'BLOCK' && !g.fired) {
      if (dist < 6) {
        dragPreviewRef.current = null;
        return;
      }
      const { dirX, dirY, preview, threshold } = computeTouchSwapDirection(
        sim,
        g.anchorR,
        g.anchorC,
        dx,
        dy,
        g.cellSize
      );
      dragPreviewRef.current = preview;
      if (dist >= threshold && preview) {
        if (sim.tryDirectionalSwapAtCell(g.anchorR, g.anchorC, dirX, dirY)) {
          triggerHaptic(12, hapticsRef.current);
        }
        g.fired = true;
        dragPreviewRef.current = null;
      } else if (!preview && swipeDownEnabled && sim.playerState !== 'falling' && dy >= drillStepPx && dy > Math.abs(dx) * 1.35) {
        g.mode = 'DOWN_DRILL';
        dragPreviewRef.current = null;
        touchInputRef.current.left = false;
        touchInputRef.current.right = false;
        touchInputRef.current.up = false;
        touchInputRef.current.slam = false;
        if (sim.triggerDownwardDrill()) {
          triggerHaptic(10, hapticsRef.current);
        }
        g.downDrillAnchorY = touch.clientY;
        g.downDrillCount = 1;
      }
    } else if (g.mode === 'FREE') {
      const curRow = Math.max(0, sim.gridRow);
      const curCol = Math.max(0, Math.min(GRID_COLS - 1, sim.gridCol));
      const wallL = curCol === 0 || sim.getCell(curRow, curCol - 1).state !== 'EMPTY';
      const wallR = curCol === GRID_COLS - 1 || sim.getCell(curRow, curCol + 1).state !== 'EMPTY';
      const upSwipePx = Math.max(24, Math.round(g.cellSize * 0.55));
      const sideSwipePx = Math.max(24, Math.round(g.cellSize * 0.52));

      const crushDanger = sim.coyoteCrushTimer > 0 || (sim.overheadDangerCol && sim.overheadDangerDist <= 2.2);
      if (touchModeRef.current === 'GESTURES' && dy <= -upSwipePx && Math.abs(dy) > Math.abs(dx) * 1.2) {
        if (sim.coyoteCrushTimer > 0 || (sim.overheadDangerDist <= 1.35 && sim.overheadStackedCount === 1)) {
          if (!g.airBrakeFired) {
            sim.triggerOverheadCounter();
            g.airBrakeFired = true;
            g.fired = true;
            triggerHaptic(18, hapticsRef.current);
          }
        } else if (!crushDanger && (wallL || wallR) && sim.climbStamina > 12) {
          g.mode = 'WALL_CLIMB';
          g.fired = true;
          touchInputRef.current.up = true;
          touchInputRef.current.left = false;
          touchInputRef.current.right = false;
          triggerHaptic(10, hapticsRef.current);
          return;
        } else if (sim.playerState === 'falling' && !g.airBrakeFired) {
          edgeQueue.current.dash = true;
          g.airBrakeFired = true;
          g.fired = true;
          triggerHaptic(14, hapticsRef.current);
        }
      } else if (
        touchModeRef.current === 'GESTURES' &&
        !g.dashFlicked &&
        sim.playerState !== 'falling' &&
        Math.abs(dx) >= sideSwipePx &&
        Math.abs(dx) > Math.abs(dy) * 1.3
      ) {
        const moveDir: -1 | 1 = dx > 0 ? 1 : -1;
        g.mode = 'WALK_HOLD';
        g.fired = true;
        sim.triggerStepMove(moveDir, true);
        touchInputRef.current.left = moveDir === -1;
        touchInputRef.current.right = moveDir === 1;
        triggerHaptic(8, hapticsRef.current);
        return;
      } else if (sim.playerState === 'falling') {
        if (Math.abs(dx) >= 20 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          touchInputRef.current.left = dx < 0;
          touchInputRef.current.right = dx > 0;
        }
        if (dy >= 24 && dy > Math.abs(dx) * 1.25) touchInputRef.current.slam = true;
        if (dy <= -28 && Math.abs(dy) > Math.abs(dx) * 1.25 && !g.airBrakeFired) {
          edgeQueue.current.dash = true;
          g.airBrakeFired = true;
          triggerHaptic(14, hapticsRef.current);
        }
      } else if (swipeDownEnabled && !g.dashFlicked && dy >= drillStepPx && dy > Math.abs(dx) * 1.35) {
        g.mode = 'DOWN_DRILL';
        touchInputRef.current.left = false;
        touchInputRef.current.right = false;
        touchInputRef.current.up = false;
        touchInputRef.current.slam = false;
        if (sim.triggerDownwardDrill()) {
          triggerHaptic(10, hapticsRef.current);
        }
        g.downDrillAnchorY = touch.clientY;
        g.downDrillCount = 1;
        return;
      }
    }
  };

  const handleCanvasTouchEnd = (e: React.TouchEvent<HTMLCanvasElement>) => {
    const g = canvasTouchRef.current;
    if (!g) return;
    const touch = getTouchById(e.changedTouches, g.id);
    if (!touch) return;
    e.preventDefault();
    clearLongPressTimer();

    const sim = simRef.current;
    const dx = touch.clientX - g.startX;
    const dy = touch.clientY - g.startY;
    const dist = Math.hypot(dx, dy);

    if (g.mode === 'GRAPPLE_DRAG' && sim && !pausedRef.current && !sim.finished) {
      const gMode = computeBidirectionalGrappleMode(sim, g.anchorR, g.anchorC, dx, dy, g.cellSize);
      const fired = sim.triggerTetherAt(g.anchorR, g.anchorC, gMode);
      setGrappleAimActive(false);
      triggerHaptic(fired ? 18 : 8, hapticsRef.current);
    } else if (g.mode === 'TURN_AIM' && sim && !pausedRef.current && !sim.finished) {
      if (dist < 12 && !g.lastTurnAim) {
        sim.flipFacingInPlace();
        triggerHaptic(8, hapticsRef.current);
      }
      lastFreeTapRef.current = { time: 0, side: 1, x: 0, y: 0 };
    } else if (g.mode === 'BLOCK' && !g.fired && sim && !pausedRef.current && !sim.finished) {
      if (dist >= 12) {
        const { dirX, dirY } = computeTouchSwapDirection(sim, g.anchorR, g.anchorC, dx, dy, g.cellSize);
        if (sim.tryDirectionalSwapAtCell(g.anchorR, g.anchorC, dirX, dirY)) {
          triggerHaptic(12, hapticsRef.current);
        }
      } else {
        const res = sim.handleCellTap(g.anchorR, g.anchorC);
        if (res === 'DETONATE') triggerHaptic(14, hapticsRef.current);
      }
    } else if (g.mode === 'FREE' && !g.dashFlicked && sim && !pausedRef.current && !sim.finished) {
      const swipeStepPx = Math.max(22, Math.round(g.cellSize * 0.45));
      if (touchModeRef.current === 'GESTURES' && Math.abs(dx) >= swipeStepPx && Math.abs(dx) > Math.abs(dy) * 1.1) {
        const moveDir: -1 | 1 = dx > 0 ? 1 : -1;
        if (sim.triggerStepMove(moveDir, true)) {
          triggerHaptic(8, hapticsRef.current);
        }
        lastFreeTapRef.current = { time: 0, side: 1, x: 0, y: 0 };
      } else if (
        touchModeRef.current === 'GESTURES' &&
        dy <= -swipeStepPx &&
        Math.abs(dy) > Math.abs(dx) * 1.25 &&
        !g.airBrakeFired
      ) {
        if (sim.coyoteCrushTimer > 0 || (sim.overheadDangerDist <= 1.35 && sim.overheadStackedCount === 1)) {
          const counterRes = sim.triggerOverheadCounter();
          if (counterRes === 'PERFECT' || counterRes === 'GUARD' || counterRes === 'DODGE') {
            triggerHaptic(18, hapticsRef.current);
          }
        } else if (sim.playerState !== 'falling') {
          if (sim.canClimbStep(sim.facing, true)) {
            if (sim.triggerStepMove(sim.facing, true)) {
              triggerHaptic(8, hapticsRef.current);
            }
          } else {
            sim.aimDir = 'UP';
            sim.turnFeedbackTimer = 14;
          }
        }
        lastFreeTapRef.current = { time: 0, side: 1, x: 0, y: 0 };
      } else if (dist < 16 && performance.now() - g.startTime < 280) {
        if (g.onCharacter) {
          sim.flipFacingInPlace();
          triggerHaptic(8, hapticsRef.current);
          lastFreeTapRef.current = { time: 0, side: 1, x: 0, y: 0 };
        } else {
          sim.turnInPlace(g.side);
          triggerHaptic(6, hapticsRef.current);
          lastFreeTapRef.current = { time: performance.now(), side: g.side, x: touch.clientX, y: touch.clientY };
        }
      }
    }

    dragPreviewRef.current = null;
    grappleDragPreviewRef.current = null;
    canvasTouchRef.current = null;
    if (!sliderTouchRef.current) {
      touchInputRef.current = { left: false, right: false, up: false, down: false, slam: false };
    }
  };

  const updateSlider = (touch: React.Touch, meta: { startY: number; width: number; left: number }) => {
    const halfW = Math.max(40, meta.width * 0.42);
    const normX = Math.max(-1, Math.min(1, (touch.clientX - (meta.left + meta.width * 0.5)) / halfW));
    const dy = touch.clientY - meta.startY;
    touchInputRef.current.left = normX <= -0.18;
    touchInputRef.current.right = normX >= 0.18;
    touchInputRef.current.up = dy <= -18;
    touchInputRef.current.slam = dy >= 18;
    setSliderNub({ x: normX, y: Math.max(-1, Math.min(1, dy / 28)), active: true });
  };

  const onSliderStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const t = e.changedTouches[0];
    if (!t) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const meta = { id: t.identifier, startY: t.clientY, width: rect.width, left: rect.left };
    sliderTouchRef.current = meta;
    updateSlider(t, meta);
  };

  const onSliderMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const meta = sliderTouchRef.current;
    if (!meta) return;
    const t = getTouchById(e.touches, meta.id);
    if (!t) return;
    e.preventDefault();
    updateSlider(t, meta);
  };

  const onSliderEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const meta = sliderTouchRef.current;
    if (!meta) return;
    const t = getTouchById(e.changedTouches, meta.id);
    if (!t) return;
    e.preventDefault();
    sliderTouchRef.current = null;
    touchInputRef.current = { left: false, right: false, up: false, down: false, slam: false };
    setSliderNub({ x: 0, y: 0, active: false });
  };

  const togglePause = () => {
    if (summary) return;
    soundEngine.playUiClick();
    pausedRef.current = !pausedRef.current;
    setPaused(pausedRef.current);
  };

  const o2Pct = Math.max(0, Math.min(100, Math.round((hud.oxygen / Math.max(1, hud.maxOxygen)) * 100)));
  const isOdActive = hud.overdriveTimer > 0;
  const odPct = isOdActive
    ? Math.max(0, Math.min(100, Math.round((hud.overdriveTimer / Math.max(1, hud.overdriveMaxDuration)) * 100)))
    : Math.max(0, Math.min(100, hud.overdrive));
  const styleColors: Record<StyleRank, string> = {
    D: '#71717A',
    C: '#38BDF8',
    B: '#A3E635',
    A: '#FACC15',
    S: '#FB923C',
    SS: '#F43F5E',
    SSS: '#E879F9',
  };
  const chassisDef = CHASSIS_LIST.find((c) => c.id === chassis) || CHASSIS_LIST[0];
  const trialDef = trialId ? TRIAL_DEFS.find((t) => t.id === trialId) : null;

  return (
    <div className="h-dvh w-full bg-[#0B0C10] text-[#F2EFE9] flex flex-col overflow-hidden safe-pt safe-pb select-none">
      {/* Compact Top Mobile HUD */}
      <header className="px-2.5 py-1.5 bg-[#12131A] border-b-2 border-[#262834] shrink-0 space-y-1.5 z-20">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={togglePause}
              aria-label={paused ? 'Reanudar' : 'Pausa'}
              className="pixel-btn p-1.5 text-white cursor-pointer"
            >
              {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            </button>
            <div className="leading-tight min-w-0">
              <div className="font-mono text-sm font-bold text-white tabular-nums">
                {String(hud.depth).padStart(4, '0')}m{' '}
                <span className="text-[10px] font-normal text-[#A1A1AA]">
                  {trialDef ? trialDef.name : hud.stratumName}
                </span>
              </div>
              <div className="font-mono text-[10px] text-[#8E92A4] truncate">
                {hud.score.toLocaleString('es-ES')} pts
                {hud.comboMultiplier > 1 && <span className="text-[#FACC15] ml-1.5">×{hud.comboMultiplier}</span>}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <span
              className="px-1.5 py-0.5 border font-pixel text-[10px] bg-[#0B0C10]"
              style={{ borderColor: styleColors[hud.styleRank], color: styleColors[hud.styleRank] }}
            >
              {hud.styleRank}
            </span>
            <span className="font-mono text-xs font-bold text-[#FACC15] tabular-nums">{hud.isotopes}</span>
            <button
              type="button"
              onClick={() => {
                soundEngine.playUiClick();
                pausedRef.current = true;
                setPaused(true);
                setShowGuide(true);
              }}
              aria-label="Manual Táctico"
              className="pixel-btn p-1.5 text-[#A3E635] cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onToggleSound}
              aria-label="Audio"
              className="pixel-btn p-1.5 text-[#A1A1AA] cursor-pointer"
            >
              {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {/* Slim Vital Bars: O2 + Shields + Overdrive */}
        <div className="grid grid-cols-12 items-center gap-2">
          <div className="col-span-6 space-y-0.5">
            <div className="flex justify-between font-mono text-[9px] gap-1">
              <span className={hud.inLastBreath ? 'text-[#F43F5E] font-bold animate-pulse' : 'text-[#38BDF8]'}>
                {hud.inLastBreath ? 'ÚLTIMO ALIENTO' : `O₂ ${hud.oxygen}%`}
                {hud.oxygenStateLabel && !hud.inLastBreath ? (
                  <span className="ml-1 text-[8px] text-[#FACC15]">{hud.oxygenStateLabel}</span>
                ) : null}
              </span>
              {hud.shields > 0 && <span className="text-[#A3E635]">🛡️×{hud.shields}</span>}
            </div>
            <div className="h-2 bg-[#09090B] border border-[#2B2D38] overflow-hidden">
              <div
                className="h-full pixel-bar-seg"
                style={{
                  width: `${o2Pct}%`,
                  backgroundColor: hud.inLastBreath ? '#E11D48' : o2Pct <= 25 ? '#F43F5E' : '#38BDF8',
                }}
              />
            </div>
          </div>

          <div className="col-span-6 space-y-0.5">
            <div className="flex justify-between font-mono text-[9px] gap-1">
              <span className={isOdActive || odPct >= 100 ? 'text-[#FACC15] font-bold' : 'text-[#A1A1AA]'}>
                {isOdActive ? 'OVERDRIVE!' : `OVR ${odPct}%`}
              </span>
              <span
                className="truncate"
                style={{ color: hud.resonanceCharge >= 100 ? chassisDef.accentColor : '#8E92A4' }}
              >
                ✦ {hud.resonanceCharge}% · {chassisDef.callsign}
              </span>
            </div>
            <div className="h-2 bg-[#09090B] border border-[#2B2D38] overflow-hidden">
              <div
                className="h-full pixel-bar-seg"
                style={{
                  width: `${odPct}%`,
                  backgroundColor: isOdActive ? '#FFFFFF' : odPct >= 100 ? '#FACC15' : '#D97706',
                }}
              />
            </div>
          </div>
        </div>

        {/* Guardian HP / Fever Compact Strip */}
        {(hud.guardian || hud.activeFever) && (
          <div className="flex items-center justify-between gap-2 px-2 py-1 bg-[#18141E] border border-[#382848] text-[10px] font-mono">
            {hud.guardian ? (
              <>
                <span className="text-[#FDA4AF] font-bold truncate">
                  {hud.guardian.name} {hud.guardian.phase === 2 ? '· FASE 2' : ''}
                </span>
                <span className="text-white shrink-0">HP {hud.guardian.hp}/{hud.guardian.maxHp}</span>
              </>
            ) : hud.activeFever ? (
              <>
                <span className="font-bold truncate" style={{ color: hud.activeFever.color }}>
                  {hud.activeFever.title}
                </span>
                <span className="text-white shrink-0">
                  {hud.activeFever.progress}/{hud.activeFever.target}
                </span>
              </>
            ) : null}
          </div>
        )}
      </header>

      {/* Center Playfield Shaft */}
      <div className="relative flex-1 min-h-0 flex flex-col items-center justify-center px-1.5 pt-1">
        <div
          ref={frameBoxRef}
          className="relative w-full h-full max-w-[500px] border-2 border-[#2B2D38] bg-[#0B0C10] overflow-hidden"
        >
          <canvas
            ref={canvasRef}
            onTouchStart={handleCanvasTouchStart}
            onTouchMove={handleCanvasTouchMove}
            onTouchEnd={handleCanvasTouchEnd}
            onTouchCancel={handleCanvasTouchEnd}
            className="absolute inset-0 w-full h-full block pixel-canvas touch-game-surface"
          />

          {/* Tutorial Banner */}
          {hud.tutorialStep > 0 && !paused && !summary && (
            <div className="absolute top-2 left-2 right-2 z-10 pointer-events-none">
              <div className="pixel-panel px-3 py-2 flex items-start justify-between gap-2 bg-[#12131A]/95">
                <div className="text-[11px] text-white leading-snug">
                  <div className="font-pixel text-[9px] text-[#FACC15] mb-0.5">TUTORIAL {hud.tutorialStep}/3</div>
                  {hud.tutorialStep === 1 && 'Toca el bloque marcado bajo tus pies para perforarlo.'}
                  {hud.tutorialStep === 2 && 'Mantén pulsado y desliza el bloque para unir 4 iguales y encender la mecha.'}
                  {hud.tutorialStep === 3 && 'Desciende para recoger la cápsula de O₂ (+20%).'}
                </div>
                <button
                  type="button"
                  onClick={() => simRef.current?.skipTutorial()}
                  className="pixel-btn pointer-events-auto px-2 py-1 font-pixel text-[9px] text-[#D4D4D8] shrink-0"
                >
                  Saltar
                </button>
              </div>
            </div>
          )}

          {/* Artifact Proximity Radar & Discovery Toast */}
          {!paused && !summary && !hud.pendingStory && (
            <>
              {hud.artifactNearby && !hud.recentArtifactBanner && (
                <div className="absolute top-2 left-1/2 -translate-x-1/2 z-10 pointer-events-none select-none">
                  <div className="px-2.5 py-1 border-2 border-[#FACC15] bg-[#1E1A0E]/92 font-pixel text-[8px] text-[#FACC15] animate-pulse whitespace-nowrap">
                    ✦ ARTEFACTO CERCA
                  </div>
                </div>
              )}
              {hud.recentArtifactBanner && (
                <div className="absolute top-2 left-2 right-2 z-20 pointer-events-none select-none">
                  <div
                    className="pixel-panel bg-[#12131A]/96 px-3 py-2 flex items-center gap-2.5"
                    style={{
                      borderColor: hud.recentArtifactBanner.color,
                      boxShadow: `0 0 18px ${hud.recentArtifactBanner.color}55`,
                    }}
                  >
                    <ArtifactMiniIcon artifactId={hud.recentArtifactBanner.id} size={24} />
                    <div className="min-w-0 flex-1">
                      <div className="font-pixel text-[8px]" style={{ color: hud.recentArtifactBanner.color }}>
                        ARTEFACTO · {hud.recentArtifactBanner.rarity}
                      </div>
                      <div className="font-display text-base font-bold text-white leading-tight truncate">
                        {hud.recentArtifactBanner.name}
                      </div>
                      <div className="font-mono text-[10px] text-[#A3E635] truncate">
                        {hud.recentArtifactBanner.bonusText}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}

          {/* Biome Banner */}
          {biomeBanner && !paused && !summary && hud.tutorialStep === 0 && (
            <div className="absolute top-2 left-2 right-2 z-10 pointer-events-none">
              <div className="pixel-panel px-3 py-2 bg-[#12131A]/95 text-center" style={{ borderColor: biomeBanner.primaryColor }}>
                <div className="font-display text-lg font-bold text-white">{biomeBanner.name}</div>
                <div className="text-[10px] text-[#A1A1AA]">{biomeBanner.subtitle}</div>
              </div>
            </div>
          )}

          {/* Breach Cards (Mobile-sized) */}
          {hud.activeBreach && !paused && !summary && !hud.pendingStory && (
            <div className="absolute top-2 left-2 right-2 z-10 pointer-events-none space-y-1">
              <div className="pixel-panel px-2 py-1 bg-[#0E1018]/92 flex items-center justify-between">
                <span className="font-pixel text-[8px] text-[#38BDF8]">BRECHA {hud.activeBreach.yRow}m</span>
                {hud.rerolls > 0 && (
                  <button
                    type="button"
                    onTouchStart={(e) => {
                      e.preventDefault();
                      edgeQueue.current.reroll = true;
                    }}
                    onClick={() => (edgeQueue.current.reroll = true)}
                    className="pointer-events-auto pixel-btn px-2 py-0.5 font-pixel text-[8px] text-[#FACC15]"
                  >
                    RE-CALIBRAR ({hud.rerolls})
                  </button>
                )}
              </div>
              <div className="grid grid-cols-3 gap-1">
                {hud.activeBreach.options.map((opt, idx) => {
                  const mod = opt.isOvercharge ? null : MODULES.find((m) => m.id === opt.moduleId);
                  const oc = opt.isOvercharge ? OVERCHARGES.find((o) => o.id === opt.moduleId) : null;
                  const col = opt.isOvercharge ? '#E11D48' : mod ? ARCHETYPE_COLORS[mod.archetype] : '#38BDF8';
                  return (
                    <div key={`${opt.moduleId}-${idx}`} className="pixel-panel p-1.5 bg-[#0E1018]/95 space-y-0.5" style={{ borderColor: col }}>
                      <div className="font-pixel text-[7px] truncate" style={{ color: col }}>
                        {opt.isOvercharge ? 'SOBRECARGA' : opt.isUpgrade ? 'MK-II' : mod?.archetype || 'MOD'}
                      </div>
                      <div className="font-display text-[11px] font-bold text-white leading-tight truncate">
                        {mod ? `${mod.glyph} ${mod.name}` : oc ? `${oc.glyph} ${oc.name}` : opt.moduleId}
                      </div>
                      <div className="text-[9px] text-[#D4D4D8] leading-tight line-clamp-2">
                        {mod ? (opt.isUpgrade ? mod.mk2Desc : mod.shortDesc) : oc ? oc.benefit : ''}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Bifurcation Cards */}
          {hud.activeBifurcation && !paused && !summary && !hud.pendingStory && !hud.activeBreach && (
            <div className="absolute top-2 left-2 right-2 z-10 pointer-events-none grid grid-cols-2 gap-1.5">
              <div className="pixel-panel p-2 bg-[#0E1018]/95 border-[#4AC6E8]">
                <div className="font-pixel text-[8px] text-[#4AC6E8]">◀ IZQ</div>
                <div className="font-display text-xs font-bold text-white">{hud.activeBifurcation.leftTitle}</div>
                <div className="text-[9px] text-[#D4D4D8]">{hud.activeBifurcation.leftDesc}</div>
              </div>
              <div className="pixel-panel p-2 bg-[#0E1018]/95 border-[#FBBF24]">
                <div className="font-pixel text-[8px] text-[#FBBF24]">DER ▶</div>
                <div className="font-display text-xs font-bold text-white">{hud.activeBifurcation.rightTitle}</div>
                <div className="text-[9px] text-[#D4D4D8]">{hud.activeBifurcation.rightDesc}</div>
              </div>
            </div>
          )}

          {/* Top-Right Non-Blocking Detonate Pill */}
          {!paused && !summary && !hud.pendingStory && !hud.pendingElevator && !hud.pendingCinematic && hud.hasIgniting && (
            <div className="absolute top-2 right-2 z-20 pointer-events-auto">
              <button
                type="button"
                onTouchStart={(e) => {
                  e.preventDefault();
                  simRef.current?.triggerForceDetonate();
                  triggerHaptic(14, hapticsRef.current);
                }}
                onClick={() => simRef.current?.triggerForceDetonate()}
                className="pixel-btn px-3 py-1.5 border-[#FB923C] bg-[#24130C]/95 font-pixel text-[10px] text-[#FED7AA] shadow-lg animate-pulse"
              >
                DETONAR 🔥
              </button>
            </div>
          )}

          {/* Non-Blocking Nearby Elevator Signal Pill */}
          {!paused && !summary && !hud.pendingStory && !hud.pendingElevator && !hud.pendingCinematic && hud.nearbyElevatorHint && (() => {
            const eh = hud.nearbyElevatorHint;
            const sideTxt = eh.side === 'LEFT' ? '◀ OESTE' : eh.side === 'RIGHT' ? 'ESTE ▶' : '▼ CENTRO';
            const distTxt = eh.distanceMeters === 0 ? 'AQUÍ' : eh.distanceMeters > 0 ? `-${eh.distanceMeters}m` : `+${Math.abs(eh.distanceMeters)}m`;
            return (
              <div className="absolute top-2 left-1/2 -translate-x-1/2 z-15 pointer-events-none select-none max-w-[94%]">
                <div
                  className={`px-2.5 py-1 border-2 font-pixel text-[8px] flex items-center gap-1.5 shadow-md whitespace-nowrap ${
                    eh.built
                      ? 'border-[#A3E635] bg-[#101C12]/95 text-[#BEF264]'
                      : eh.hidden
                        ? 'border-[#FACC15] bg-[#1D180B]/95 text-[#FEF08A] animate-pulse'
                        : 'border-[#38BDF8] bg-[#0B1726]/95 text-[#BAE6FD]'
                  }`}
                >
                  <span>{eh.built ? '▣ ACTIVO' : eh.hidden ? '◈ OCULTO' : '▣ ASCENSOR'}</span>
                  <span className="text-white tabular-nums">{eh.depth}m ({distTxt})</span>
                  <span className="text-[#FACC15]">{sideTxt}</span>
                </div>
              </div>
            );
          })()}

          {/* In-Situ Elevator Construction Modal */}
          {hud.pendingElevator && !paused && !summary && !hud.pendingStory && !hud.pendingCinematic && (() => {
            const pe = hud.pendingElevator;
            const isoOk = hud.combinedIsotopesPool >= pe.isoCost;
            const matEntries = Object.entries(pe.matCost) as [MaterialId, number][];
            const matsOk = matEntries.every(([k, need]) => (hud.combinedMaterialsPool[k] || 0) >= (need || 0));
            const canBuild = isoOk && matsOk;
            return (
              <div className="absolute inset-0 z-45 bg-[#090B10]/92 flex items-center justify-center p-3 overflow-y-auto">
                <div className="pixel-panel w-full max-w-sm p-3.5 bg-[#101420] border-[#38BDF8] space-y-3">
                  <div>
                    <div className="font-pixel text-[8px] text-[#38BDF8]">
                      {pe.isCorporateFunded ? 'KIT INICIAL DE DIRECCIÓN' : pe.hidden ? 'COMPUERTA OCULTA HALLADA' : 'NODO DE ASCENSOR'}
                    </div>
                    <h3 className="font-display text-xl font-bold text-white mt-0.5">
                      {pe.name} · {pe.depth}m
                    </h3>
                  </div>
                  <p className="text-[11px] text-[#D4D4D8] leading-snug border-y border-[#232638] py-2">{pe.loreNote}</p>
                  <div className="space-y-1.5 bg-[#0B0D14] border border-[#232638] p-2.5">
                    <div className="font-pixel text-[8px] text-[#8E92A4]">COSTE (EXPEDICIÓN + ARCHIVO)</div>
                    <div className="flex flex-wrap gap-1.5 font-mono text-[10px]">
                      {pe.isoCost > 0 && (
                        <span className={`px-1.5 py-0.5 border ${isoOk ? 'border-[#A3E635]/60 text-[#A3E635]' : 'border-[#F43F5E] text-[#FDA4AF]'}`}>
                          {hud.combinedIsotopesPool}/{pe.isoCost} ISO
                        </span>
                      )}
                      {matEntries.map(([mId, need]) => {
                        const have = hud.combinedMaterialsPool[mId] || 0;
                        const ok = have >= need;
                        return (
                          <span key={mId} className={`inline-flex items-center gap-1 px-1.5 py-0.5 border ${ok ? 'border-[#A3E635]/60 text-white' : 'border-[#F43F5E] text-[#FDA4AF]'}`}>
                            <MatMini id={mId} /> {mId}: {have}/{need}
                          </span>
                        );
                      })}
                    </div>
                    {!canBuild && (
                      <div className="text-[10px] text-[#FDA4AF] font-mono">
                        Sin reservas suficientes: mina minerales cerca antes de ensamblar.
                      </div>
                    )}
                  </div>
                  <div className="flex flex-col gap-2">
                    <button
                      type="button"
                      disabled={!canBuild}
                      onClick={() => {
                        simRef.current?.resolveElevatorPrompt(true);
                        triggerHaptic(18, hapticsRef.current);
                      }}
                      className={`w-full py-2.5 font-pixel text-[11px] font-bold ${
                        canBuild ? 'pixel-btn-primary text-white' : 'pixel-btn opacity-45 text-[#71717A]'
                      }`}
                    >
                      Ensamblar (+35% O₂ · Guardar 100%)
                    </button>
                    <button
                      type="button"
                      onClick={() => simRef.current?.resolveElevatorPrompt(false)}
                      className="pixel-btn w-full py-2 font-pixel text-[10px] text-[#A1A1AA]"
                    >
                      Seguir descendiendo
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* In-Run Pixel-Art Cinematic Overlay */}
          {hud.pendingCinematic && !paused && !summary && (
            <InRunCinematicOverlay
              compact
              event={hud.pendingCinematic}
              onDismiss={() => {
                const seenId = simRef.current?.dismissCinematic();
                if (seenId) onCinematicSeen?.(seenId);
                syncNarrativeHud();
              }}
            />
          )}

          {/* Story Transmission Modal */}
          {hud.pendingStory && !paused && !summary && (() => {
            const st = hud.pendingStory;
            const prof = SPEAKER_PROFILES[st.speaker] || SPEAKER_PROFILES.VANCE;
            const total = st.lines.join('\n').length;
            const isTyping = storyRevealChars < total;
            const hasChoices = Boolean(st.choices && st.choices.length > 0);
            let rem = storyRevealChars;
            const shownLines = st.lines.map((ln) => {
              if (rem <= 0) return '';
              const s = ln.slice(0, rem);
              rem -= s.length + 1;
              return s;
            });
            const handleQuickAdvance = () => {
              if (isTyping) {
                completeStoryText(total);
              } else if (!hasChoices) {
                simRef.current?.dismissStoryImmediately();
                syncNarrativeHud();
              }
            };
            return (
              <div
                className="absolute inset-0 bg-[#0B0C10]/85 story-scanlines z-30 flex items-end p-3 overflow-y-auto"
                onClick={handleQuickAdvance}
              >
                <div
                  className="pixel-panel w-full p-3.5 space-y-2.5 bg-[#11131C]/98"
                  style={{ borderColor: prof.color }}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleQuickAdvance();
                  }}
                >
                  <StorySceneCanvas
                    speaker={st.speaker}
                    chapter={st.chapter}
                    storyId={st.id}
                    accentColor={prof.color}
                  />
                  <div className="flex items-start gap-3">
                    <PortraitMini speaker={st.speaker} frame={portraitFrame} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <div className="font-pixel text-[10px] truncate" style={{ color: prof.color }}>{prof.name}</div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            completeStoryText(total);
                            if (!hasChoices) {
                              simRef.current?.dismissStoryImmediately();
                              syncNarrativeHud();
                            }
                          }}
                          className="pixel-btn px-2.5 py-1 font-pixel text-[8px] text-[#D4D4D8] shrink-0"
                        >
                          {hasChoices ? 'VER TODO ⏭' : 'SALTAR ⏭'}
                        </button>
                      </div>
                      <div className="font-display text-base font-bold text-white leading-tight mt-0.5">{st.title}</div>
                    </div>
                  </div>
                  <div className="text-xs text-[#E4E4E7] leading-relaxed space-y-1.5 border-y border-[#232530] py-2">
                    {shownLines.map((ln, idx) => (ln ? <p key={idx}>{ln}</p> : null))}
                  </div>
                  {st.choices && st.choices.length > 0 ? (
                    <div className="space-y-1.5">
                      {st.choices.map((ch) => (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            completeStoryText(total);
                            simRef.current?.resolvePendingStory(ch.id);
                            syncNarrativeHud();
                          }}
                          className="w-full p-2.5 text-left border-2 border-[#2B2D38] bg-[#161822] text-xs text-white"
                        >
                          <div className="font-bold">{ch.label}</div>
                          <div className="text-[10px] text-[#38BDF8]">{ch.rewardText}</div>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (isTyping) {
                          completeStoryText(total);
                        } else {
                          simRef.current?.dismissStoryImmediately();
                          syncNarrativeHud();
                        }
                      }}
                      className="pixel-btn-primary w-full py-2.5 font-pixel text-xs font-bold text-white"
                    >
                      {isTyping ? 'COMPLETAR TEXTO' : 'CONTINUAR'}
                    </button>
                  )}
                </div>
              </div>
            );
          })()}

            {/* Mobile Pause Sheet */}
          {paused && !summary && (
            <div className="absolute inset-0 bg-[#0E0F14]/80 z-30 flex flex-col p-3 overflow-y-auto overscroll-contain touch-pan-y">
              <div className="pixel-panel w-full max-w-sm p-4 space-y-3 bg-[#12131A]/98 my-auto mx-auto">
                <div>
                  <div className="font-pixel text-[9px] text-[#FACC15]">
                    {String(hud.depth).padStart(4, '0')}m · {hud.stratumName}
                  </div>
                  <h2 className="font-display text-3xl font-bold text-white">Pausa</h2>
                </div>

                {/* Live Camera Action-Zone Slider */}
                {(() => {
                  const anchorVal = clampCameraAnchorY(
                    visualSettings.cameraAnchorY,
                    DEFAULT_MOBILE_CAMERA_ANCHOR_Y
                  );
                  const anchorPct = Math.round(anchorVal * 100);
                  const zoneLabel =
                    anchorPct <= 48 ? 'Vista Arriba' : anchorPct <= 63 ? 'Zona Pulgares' : 'Alcance Bajo';
                  return (
                    <div className="space-y-1.5 border-t border-[#232530] pt-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-pixel text-[9px] text-[#FACC15]">ALTURA DE CÁMARA</span>
                        <span className="font-mono text-[11px] text-[#38BDF8] tabular-nums">
                          {anchorPct}% · {zoneLabel}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={Math.round(MIN_CAMERA_ANCHOR_Y * 100)}
                        max={Math.round(MAX_CAMERA_ANCHOR_Y * 100)}
                        value={anchorPct}
                        onChange={(e) =>
                          onUpdateVisualSettings({
                            ...visualSettings,
                            cameraAnchorY: Number(e.target.value) / 100,
                          })
                        }
                        className="w-full accent-[#FACC15]"
                      />
                      <div className="grid grid-cols-3 gap-1">
                        {[
                          { label: 'Arriba 42%', val: 0.42 },
                          { label: 'Pulgares 60%', val: 0.60 },
                          { label: 'Bajo 68%', val: 0.68 },
                        ].map((preset) => {
                          const active = Math.abs(anchorPct - Math.round(preset.val * 100)) <= 1;
                          return (
                            <button
                              key={preset.label}
                              type="button"
                              onClick={() => {
                                soundEngine.playUiClick();
                                onUpdateVisualSettings({ ...visualSettings, cameraAnchorY: preset.val });
                              }}
                              className={`py-1 px-1 border font-pixel text-[8px] cursor-pointer ${
                                active
                                  ? 'border-[#FACC15] bg-[#1E1A0E] text-[#FACC15]'
                                  : 'border-[#2B2D38] text-[#A1A1AA]'
                              }`}
                            >
                              {preset.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}

                {/* Quick Mobile Touch Mode Switch */}
                <div className="space-y-1.5 border-t border-[#232530] pt-2.5">
                  <div className="font-pixel text-[9px] text-[#8E92A4]">CONTROL TÁCTIL</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateVisualSettings({ ...visualSettings, touchControlMode: 'GESTURES' })
                      }
                      className={`py-2 px-2 border-2 font-pixel text-[9px] cursor-pointer ${
                        touchMode === 'GESTURES'
                          ? 'border-[#FACC15] bg-[#1E1A0E] text-[#FACC15]'
                          : 'border-[#2B2D38] text-[#A1A1AA]'
                      }`}
                    >
                      Gestual (Principal)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateVisualSettings({ ...visualSettings, touchControlMode: 'HYBRID' })
                      }
                      className={`py-2 px-2 border-2 font-pixel text-[9px] cursor-pointer ${
                        touchMode === 'HYBRID'
                          ? 'border-[#38BDF8] bg-[#0F1B26] text-[#38BDF8]'
                          : 'border-[#2B2D38] text-[#A1A1AA]'
                      }`}
                    >
                      Híbrido Pulgar
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      soundEngine.playUiClick();
                      onUpdateVisualSettings({
                        ...visualSettings,
                        swipeDownDrill: visualSettings.swipeDownDrill === false,
                      });
                    }}
                    className={`w-full py-1.5 px-2.5 border font-pixel text-[9px] flex items-center justify-between cursor-pointer ${
                      visualSettings.swipeDownDrill !== false
                        ? 'border-[#F97316] bg-[#21130C] text-[#FDBA74]'
                        : 'border-[#2B2D38] bg-[#14151C] text-[#A1A1AA]'
                    }`}
                  >
                    <span>DESLIZAR ↓ PICAR ABAJO</span>
                    <span>{visualSettings.swipeDownDrill !== false ? 'ON' : 'OFF'}</span>
                  </button>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        soundEngine.playUiClick();
                        onUpdateVisualSettings({
                          ...visualSettings,
                          cinematicSlowMo: visualSettings.cinematicSlowMo === false,
                        });
                      }}
                      className="pixel-btn py-1.5 px-2 font-pixel text-[9px] text-[#FACC15] cursor-pointer"
                    >
                      CÁM. LENTA: {visualSettings.cinematicSlowMo !== false ? 'ON' : 'OFF'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        soundEngine.playUiClick();
                        onUpdateVisualSettings({
                          ...visualSettings,
                          fluidParticles: visualSettings.fluidParticles === false,
                        });
                      }}
                      className="pixel-btn py-1.5 px-2 font-pixel text-[9px] text-[#38BDF8] cursor-pointer"
                    >
                      FLUIDOS FX: {visualSettings.fluidParticles !== false ? 'ON' : 'OFF'}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      soundEngine.playUiClick();
                      setShowGuide(true);
                    }}
                    className="pixel-btn w-full py-2 font-pixel text-[10px] text-[#A3E635] flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    Manual Táctico (Guía Animada)
                  </button>
                  <button
                    type="button"
                    onClick={onOpenControlsSheet}
                    className="pixel-btn w-full py-2 font-pixel text-[10px] text-[#D4D4D8] flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 text-[#38BDF8]" />
                    Audio, Vibración y Pantalla
                  </button>
                </div>

                {/* Ficha Táctica del Operador */}
                <div className="p-2.5 bg-[#0E1017] border border-[#232530] space-y-1.5 text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-pixel text-[9px] text-[#38BDF8]">FICHA TÁCTICA · {chassisDef.callsign}</span>
                    <span className="font-mono text-[9px] text-[#8E92A4]">{chassisDef.role}</span>
                  </div>
                  <div className="text-[#D4D4D8]">
                    <strong style={{ color: chassisDef.accentColor }}>{chassisDef.traitTitle}:</strong> {chassisDef.traitDesc}
                  </div>
                  <div className="text-[#BAE6FD]">
                    <strong style={{ color: chassisDef.accentColor }}>✦ {chassisDef.signatureName || 'Resonancia'}:</strong>{' '}
                    {chassisDef.signatureDesc}
                  </div>
                  <div className="text-[#BEF264]">
                    <strong className="text-[#A3E635]">◈ {chassisDef.tacticalName || 'Táctica'}:</strong>{' '}
                    {chassisDef.tacticalDesc}
                  </div>
                  {hud.belt.some(Boolean) && (
                    <div className="pt-1 border-t border-[#232530] space-y-1">
                      <div className="font-pixel text-[8px] text-[#FACC15]">GADGETS EN CINTURÓN</div>
                      {hud.belt.map((gid, slot) => {
                        const g = gid ? GADGETS.find((x) => x.id === gid) : null;
                        if (!g) return null;
                        return (
                          <div key={slot} className="text-[10px] text-[#D4D4D8]">
                            <span style={{ color: g.color }}>{g.glyph} {g.name}:</span> {g.desc}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={togglePause}
                    className="pixel-btn-primary w-full py-3 font-pixel text-xs font-bold text-white"
                  >
                    Reanudar
                  </button>
                  <button
                    type="button"
                    onClick={onRestartRun}
                    className="pixel-btn w-full py-2.5 font-pixel text-xs text-white"
                  >
                    Reiniciar semilla
                  </button>
                  <button
                    type="button"
                    onClick={onExitToTitle}
                    className="w-full py-2 font-pixel text-xs text-[#A1A1AA]"
                  >
                    Salir al Inicio
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Mobile Black Box Run Summary */}
          {summary && (() => {
            const finalMats = summary.materialsEarned || hud.materialsEarned;
            const matDrops = MATERIALS.filter((m) => (finalMats[m.id] || 0) > 0);
            const peakRank = summary.peakStyleRank || hud.peakStyleRank;
            const upgState = getOperatorProfile(archive, chassis).rigUpgrades;
            const affordableNow: string[] = [];
            for (const u of RIG_UPGRADES) {
              const cur = upgState[u.key] ?? 0;
              if (cur < 5 && archive.isotopes >= u.costs[cur]) {
                affordableNow.push(`${u.name} Nv.${cur + 1}`);
              }
            }
            for (const r of RELICS) {
              if ((archive.craftedRelics || []).includes(r.id)) continue;
              const matOk = Object.entries(r.matCost).every(
                ([k, v]) => (archive.materials?.[k as MaterialId] || 0) >= (v || 0)
              );
              if (matOk && archive.isotopes >= r.isoCost) affordableNow.push(`Reliquia: ${r.name}`);
            }
            return (
              <div className="absolute inset-0 bg-[#0E0F14]/96 z-40 overflow-y-auto p-3.5">
                <div className="pixel-panel p-4 space-y-3.5 max-w-md mx-auto">
                  <div>
                    <div className="font-pixel text-[9px] text-[#FACC15]">
                      {summary.victory ? 'SECUENCIA COMPLETADA' : `CAJA NEGRA · ${summary.causeOfDeath}`}
                    </div>
                    <h2 className="font-display text-3xl font-bold text-white">
                      {summary.victory ? 'Expedición Completada' : 'Fin del Descenso'}
                    </h2>
                    <div className="flex flex-wrap items-center gap-2 mt-1 font-mono text-[10px] text-[#A1A1AA]">
                      {summary.deathDetail && (
                        <span className="text-[#FDA4AF]">Impacto: {summary.deathDetail}</span>
                      )}
                      {summary.deathDetail && <span>·</span>}
                      <span>Semilla: {summary.seed}</span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 py-2.5 border-y border-[#232530] text-xs font-mono">
                    <div>
                      <div className="text-[9px] text-[#71717A]">COTA / PUNTOS</div>
                      <div className="text-base font-bold text-white">{summary.depthMeters}m</div>
                      <div className="text-[#38BDF8]">{hud.score.toLocaleString('es-ES')}</div>
                    </div>
                    <div>
                      <div className="text-[9px] text-[#71717A]">BOTÍN Y ESTILO</div>
                      <div className="text-base font-bold text-[#FBBF24]">+{summary.isotopesSaved} ISO</div>
                      <div style={{ color: styleColors[peakRank] }}>Estilo {peakRank}</div>
                    </div>
                  </div>

                  {matDrops.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {matDrops.map((m) => (
                        <span key={m.id} className="inline-flex items-center gap-1 px-2 py-1 bg-[#0B0C10] border border-[#262834] text-xs font-mono">
                          <MatMini id={m.id} /> +{finalMats[m.id]}
                        </span>
                      ))}
                    </div>
                  )}

                  {(summary.discoveredArtifacts?.length || 0) > 0 && (
                    <div className="p-2.5 border border-[#FACC15] bg-[#1E1A0E]/80 space-y-1.5 text-xs">
                      <div className="font-pixel text-[9px] text-[#FACC15]">ARTEFACTOS HALLADOS</div>
                      <div className="flex flex-wrap gap-2">
                        {(summary.discoveredArtifacts || []).map((artId) => {
                          const art = ARTIFACTS.find((a) => a.id === artId);
                          if (!art) return null;
                          return (
                            <span key={artId} className="inline-flex items-center gap-1.5 font-mono" style={{ color: art.color }}>
                              <ArtifactMiniIcon artifactId={artId} size={16} />
                              <span className="font-bold">{art.name}</span>
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {summary.newUnlocks.length > 0 && (
                    <div className="p-2.5 border border-[#A3E635] bg-[#A3E635]/10 space-y-1 text-xs">
                      <div className="font-pixel text-[9px] text-[#A3E635]">DESBLOQUEOS</div>
                      {summary.newUnlocks.map((u) => (
                        <div key={u} className="text-white">★ {u}</div>
                      ))}
                    </div>
                  )}

                  {debrief && (
                    <div className="p-2.5 border border-[#C084FC]/70 bg-[#140F24]/90 space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-pixel text-[9px] text-[#C084FC]">{debrief.missionTitle}</span>
                        <span className="font-pixel text-[7px] px-1 py-0.5 border border-[#C084FC]/60 text-[#E9D5FF]">
                          {debrief.fromAi ? 'IA GEMINI' : 'LOCAL'}
                        </span>
                      </div>
                      <div className="text-[#E4E4E7] leading-snug">{debrief.diagnosis}</div>
                      <div className="font-mono text-[10px] text-[#38BDF8]">↳ {debrief.nextTip}</div>
                    </div>
                  )}

                  {affordableNow.length > 0 && (
                    <div className="p-2.5 border border-[#FACC15] bg-[#FACC15]/10 text-xs">
                      <div className="font-pixel text-[9px] text-[#FACC15]">¡LISTO EN LA TIENDA ({affordableNow.length})!</div>
                      <div className="text-white font-mono mt-0.5">{affordableNow[0]}</div>
                    </div>
                  )}

                  {!summary.victory && mode === 'CAMPAIGN' && (() => {
                    const builtElevs = Array.from(
                      new Set([...(archive.unlockedElevators || []), ...(summary.elevatorsBuilt || [])])
                    ).sort((a, b) => b - a);
                    const bioDiscount = archive.infra?.elevatorUnlock || 0;
                    return (
                      <div className="p-2.5 border-2 border-[#38BDF8]/60 bg-[#0B1422] space-y-2 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-pixel text-[9px] text-[#38BDF8]">BIO-IMPRESIÓN · ASCENSORES</span>
                          {bioDiscount > 0 && <span className="font-mono text-[9px] text-[#A3E635]">-{bioDiscount * 10}%</span>}
                        </div>
                        {builtElevs.length === 0 ? (
                          <div className="text-[11px] text-[#94A3B8]">
                            Sin ascensores sellados aún. Alcanza <strong className="text-white">350m</strong> con el kit inicial.
                          </div>
                        ) : (
                          <div className="space-y-1.5 max-h-36 overflow-y-auto">
                            {builtElevs.map((elevDepth) => {
                              const stInfo = ELEVATOR_STATIONS.find((s) => s.depth === elevDepth);
                              const cost = getReconstructionCost(elevDepth, bioDiscount);
                              const isoOk = archive.isotopes >= cost.isoCost;
                              const matOk = Object.entries(cost.matCost).every(
                                ([k, need]) => (archive.materials?.[k as MaterialId] || 0) >= (need || 0)
                              );
                              const canRecon = isoOk && matOk && Boolean(onContinueFromElevator);
                              return (
                                <div key={elevDepth} className="p-2 border border-[#26324A] bg-[#101829] space-y-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-bold text-white truncate">{elevDepth}m · {stInfo?.name || 'Estación'}</span>
                                    {canRecon ? (
                                      <button
                                        type="button"
                                        onClick={() => onContinueFromElevator?.(elevDepth)}
                                        className="pixel-btn-primary px-2 py-1 font-pixel text-[8px] text-white shrink-0"
                                      >
                                        Reconstruir
                                      </button>
                                    ) : (
                                      <span className="font-pixel text-[8px] text-[#FDA4AF] shrink-0">BLOQUEADO</span>
                                    )}
                                  </div>
                                  <div className="flex flex-wrap gap-1.5 font-mono text-[9px]">
                                    <span className={isoOk ? 'text-[#A3E635]' : 'text-[#FDA4AF]'}>
                                      {archive.isotopes}/{cost.isoCost} ISO
                                    </span>
                                    {Object.entries(cost.matCost).map(([mId, need]) => {
                                      const have = archive.materials?.[mId as MaterialId] || 0;
                                      return (
                                        <span key={mId} className={have >= (need || 0) ? 'text-[#A3E635]' : 'text-[#FDA4AF]'}>
                                          {mId}:{have}/{need}
                                        </span>
                                      );
                                    })}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={onRestartRun}
                      className="pixel-btn-primary py-3 font-pixel text-xs font-bold text-white flex items-center justify-center gap-1.5"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Repetir
                    </button>
                    <button
                      type="button"
                      onClick={onGoToHub}
                      className="pixel-btn-gold py-3 font-pixel text-xs font-bold text-[#FACC15]"
                    >
                      Tienda
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}

          {grappleAimActive && !paused && !summary && (
            <div
              onClick={() => setGrappleAimActive(false)}
              className="absolute bottom-2 inset-x-2 z-20 px-2.5 py-1 bg-[#082F49]/95 border border-[#38BDF8] text-[10px] font-pixel text-[#E0F2FE] flex items-center justify-between gap-2 cursor-pointer"
            >
              <span className="truncate">⛓ GARFIO: TOCA BLOQUE Y DESLIZA SIN SOLTAR</span>
              <span className="text-[#FACC15] shrink-0">CANCELAR ✕</span>
            </div>
          )}

          {/* Floating Non-Shifting HUD Explainer Overlay inside Viewport */}
          {hudInfoBanner && !paused && !summary && (
            <div
              className="absolute bottom-2 left-2 right-2 z-25 pointer-events-auto"
              onTouchStart={(e) => {
                e.stopPropagation();
                e.preventDefault();
                setHudInfoBanner(null);
              }}
              onClick={(e) => {
                e.stopPropagation();
                setHudInfoBanner(null);
              }}
            >
              <div
                className="px-2.5 py-1.5 bg-[#0D0E14]/95 border text-[10px] leading-snug flex items-start justify-between gap-2 shadow-[0_6px_18px_rgba(0,0,0,0.72)]"
                style={{ borderColor: hudInfoBanner.color }}
              >
                <div className="min-w-0">
                  <span className="font-pixel text-[8px] mr-1.5" style={{ color: hudInfoBanner.color }}>
                    {hudInfoBanner.title}:
                  </span>
                  <span className="text-[#E4E4E7]">{hudInfoBanner.desc}</span>
                </div>
                <span className="font-pixel text-[8px] text-[#71717A] shrink-0">✕</span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Fixed Zero-Overlap Bottom Tactical Action Dock */}
      {!paused && !summary && (
        <div className="w-full max-w-[500px] mx-auto px-2 pt-1.5 pb-1 flex items-center justify-between gap-1.5 shrink-0 touch-game-surface">
          <div className="flex items-center gap-1 flex-1 min-w-0 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onTouchStart={(e) => {
                e.preventDefault();
                lastDockTouchMsRef.current = performance.now();
                if (odPct >= 100 && !isOdActive) {
                  edgeQueue.current.overdrive = true;
                  setHudInfoBanner(null);
                  triggerHaptic(20, hapticsRef.current);
                }
              }}
              onClick={() => {
                if (performance.now() - lastDockTouchMsRef.current < 400) return;
                if (odPct >= 100 && !isOdActive) {
                  edgeQueue.current.overdrive = true;
                  setHudInfoBanner(null);
                }
              }}
              className={`relative overflow-hidden pixel-btn px-2 py-1.5 font-pixel text-[9px] shrink-0 cursor-pointer ${
                odPct >= 100 && !isOdActive
                  ? 'border-[#FACC15] text-[#FACC15] animate-pulse'
                  : isOdActive
                    ? 'border-[#FFFFFF] text-white'
                    : 'border-[#2B2D38] text-[#A1A1AA]'
              }`}
            >
              <span
                className="absolute inset-y-0 left-0 bg-[#FACC15]/20"
                style={{ width: `${odPct}%` }}
              />
              <span className="relative z-10">{isOdActive ? 'OVR!' : `⚡ ${odPct}%`}</span>
            </button>

            <button
              type="button"
              onTouchStart={(e) => {
                e.preventDefault();
                lastDockTouchMsRef.current = performance.now();
                if (hud.resonanceCharge >= 100 && simRef.current?.triggerOperatorResonance()) {
                  setHudInfoBanner(null);
                  triggerHaptic(22, hapticsRef.current);
                }
              }}
              onClick={() => {
                if (performance.now() - lastDockTouchMsRef.current < 400) return;
                if (hud.resonanceCharge >= 100 && simRef.current?.triggerOperatorResonance()) {
                  setHudInfoBanner(null);
                }
              }}
              className={`relative overflow-hidden pixel-btn px-2 py-1.5 font-pixel text-[9px] shrink-0 cursor-pointer ${
                hud.resonanceCharge >= 100 ? 'animate-pulse text-white' : 'border-[#2B2D38] text-[#A1A1AA]'
              }`}
              style={hud.resonanceCharge >= 100 ? { borderColor: chassisDef.accentColor, color: chassisDef.accentColor } : undefined}
            >
              <span
                className="absolute inset-y-0 left-0 opacity-25"
                style={{ width: `${Math.min(100, hud.resonanceCharge)}%`, backgroundColor: chassisDef.accentColor }}
              />
              <span className="relative z-10">✦ {hud.resonanceCharge}%</span>
            </button>

            <button
              type="button"
              onTouchStart={(e) => {
                e.preventDefault();
                lastDockTouchMsRef.current = performance.now();
                if (hud.tacticalReadyRatio >= 1 && simRef.current?.triggerOperatorTactical()) {
                  setHudInfoBanner(null);
                  triggerHaptic(18, hapticsRef.current);
                }
              }}
              onClick={() => {
                if (performance.now() - lastDockTouchMsRef.current < 400) return;
                if (hud.tacticalReadyRatio >= 1 && simRef.current?.triggerOperatorTactical()) {
                  setHudInfoBanner(null);
                }
              }}
              className={`relative overflow-hidden pixel-btn px-2 py-1.5 font-pixel text-[9px] shrink-0 cursor-pointer ${
                hud.tacticalReadyRatio >= 1
                  ? 'border-[#A3E635] text-[#A3E635] animate-pulse'
                  : 'border-[#2B2D38] text-[#A1A1AA]'
              }`}
            >
              <span
                className="absolute inset-y-0 left-0 bg-[#A3E635]/20"
                style={{ width: `${Math.round(hud.tacticalReadyRatio * 100)}%` }}
              />
              <span className="relative z-10">◈ {Math.round(hud.tacticalReadyRatio * 100)}%</span>
            </button>

            <button
              type="button"
              onTouchStart={(e) => {
                e.preventDefault();
                lastDockTouchMsRef.current = performance.now();
                if (hud.tetherReadyRatio >= 1) {
                  setGrappleAimActive((prev) => !prev);
                  triggerHaptic(14, hapticsRef.current);
                } else {
                  showHudInfo('GARFIO RECARGANDO', `Espera al 100% (${Math.round(hud.tetherReadyRatio * 100)}%) o mantén pulsado sobre roca consistente.`, '#38BDF8');
                }
              }}
              onClick={() => {
                if (performance.now() - lastDockTouchMsRef.current < 400) return;
                if (hud.tetherReadyRatio >= 1) {
                  setGrappleAimActive((prev) => !prev);
                } else {
                  showHudInfo('GARFIO RECARGANDO', `Espera al 100% (${Math.round(hud.tetherReadyRatio * 100)}%) o mantén pulsado sobre roca consistente.`, '#38BDF8');
                }
              }}
              className={`relative overflow-hidden pixel-btn px-2 py-1.5 font-pixel text-[9px] shrink-0 cursor-pointer ${
                grappleAimActive
                  ? 'border-[#FACC15] bg-[#1E1A0E] text-[#FACC15] animate-pulse'
                  : hud.tetherReadyRatio >= 1
                    ? 'border-[#38BDF8] text-[#38BDF8]'
                    : 'border-[#2B2D38] text-[#71717A]'
              }`}
            >
              <span
                className="absolute inset-y-0 left-0 bg-[#38BDF8]/18"
                style={{ width: `${Math.round(hud.tetherReadyRatio * 100)}%` }}
              />
              <span className="relative z-10">{grappleAimActive ? '⛓ CANCEL' : '⛓ GARFIO'}</span>
            </button>

            {hud.belt.map((gid, slot) => {
              const g = gid ? GADGETS.find((x) => x.id === gid) : null;
              if (!g) return null;
              return (
                <button
                  key={slot}
                  type="button"
                  onTouchStart={(e) => {
                    e.preventDefault();
                    lastDockTouchMsRef.current = performance.now();
                    simRef.current?.useBeltGadget(slot);
                    triggerHaptic(12, hapticsRef.current);
                  }}
                  onClick={() => {
                    if (performance.now() - lastDockTouchMsRef.current < 400) return;
                    simRef.current?.useBeltGadget(slot);
                  }}
                  className="pixel-btn px-2 py-1.5 text-[9px] font-mono text-white bg-[#12131A] shrink-0 cursor-pointer"
                  style={{ borderColor: g.color }}
                  title={`${g.name}: ${g.desc}`}
                >
                  {g.glyph}
                </button>
              );
            })}

            <button
              type="button"
              onTouchStart={(e) => {
                e.preventDefault();
                lastDockTouchMsRef.current = performance.now();
                soundEngine.playUiClick();
                if (hudInfoBanner) {
                  setHudInfoBanner(null);
                } else {
                  showHudInfo(
                    `HABILIDADES · ${chassisDef.name}`,
                    `⚡ Overdrive (corta 1 golpe) · ✦ ${chassisDef.signatureName || 'Resonancia'}: ${chassisDef.signatureDesc} · ◈ ${chassisDef.tacticalName || 'Táctica'}: ${chassisDef.tacticalDesc} · Pulsa 📖 arriba para el Manual.`,
                    '#38BDF8'
                  );
                }
              }}
              onClick={() => {
                if (performance.now() - lastDockTouchMsRef.current < 400) return;
                soundEngine.playUiClick();
                if (hudInfoBanner) {
                  setHudInfoBanner(null);
                } else {
                  showHudInfo(
                    `HABILIDADES · ${chassisDef.name}`,
                    `⚡ Overdrive (corta 1 golpe) · ✦ ${chassisDef.signatureName || 'Resonancia'}: ${chassisDef.signatureDesc} · ◈ ${chassisDef.tacticalName || 'Táctica'}: ${chassisDef.tacticalDesc} · Pulsa 📖 arriba para el Manual.`,
                    '#38BDF8'
                  );
                }
              }}
              aria-label="Explicación del HUD"
              className="pixel-btn px-1.5 py-1.5 font-pixel text-[9px] border-[#38BDF8]/60 text-[#38BDF8] shrink-0 cursor-pointer"
            >
              ?
            </button>
          </div>

          {touchMode === 'GESTURES' && (
            <button
              type="button"
              onTouchStart={(e) => {
                e.preventDefault();
                edgeQueue.current.dash = true;
                triggerHaptic(14, hapticsRef.current);
              }}
              onClick={() => (edgeQueue.current.dash = true)}
              className={`pixel-btn px-3 py-1.5 font-pixel text-[9px] relative overflow-hidden shrink-0 ${
                hud.isFallingPlayer
                  ? 'border-[#F43F5E] bg-[#2A1018] text-[#FDA4AF]'
                  : hud.dashReadyRatio >= 1
                    ? 'border-[#38BDF8] bg-[#0F1B26] text-[#38BDF8]'
                    : 'border-[#2B2D38] bg-[#12131A] text-[#71717A]'
              }`}
            >
              <span
                className="absolute inset-y-0 left-0 bg-[#38BDF8]/20"
                style={{ width: `${Math.round(hud.dashReadyRatio * 100)}%` }}
              />
              <span className="relative z-10">{hud.isFallingPlayer ? 'FRENO ✦' : 'DASH'}</span>
            </button>
          )}
        </div>
      )}

      {/* Bottom Ergonomic Touch Zone */}
      {touchMode === 'HYBRID' ? (
        <div className="w-full max-w-[500px] mx-auto px-2 py-2 flex items-stretch gap-2 shrink-0 touch-game-surface">
          <div
            onTouchStart={onSliderStart}
            onTouchMove={onSliderMove}
            onTouchEnd={onSliderEnd}
            onTouchCancel={onSliderEnd}
            className="relative flex-1 min-h-[58px] pixel-panel bg-[#101219] border-[#2E3242] flex items-center justify-between px-3 overflow-hidden touch-game-surface"
          >
            <span className="font-mono text-xs text-[#71717A]">◀</span>
            <div className="text-center pointer-events-none leading-tight">
              <div className="font-pixel text-[9px] text-[#A1A1AA]">PULGAR</div>
              <div className="font-mono text-[9px] text-[#52525B]">▲ Subir · ▼ Slam</div>
            </div>
            <span className="font-mono text-xs text-[#71717A]">▶</span>
            <div
              className={`absolute top-1/2 left-1/2 w-10 h-10 -ml-5 -mt-5 border-2 pointer-events-none flex items-center justify-center ${
                sliderNub.active
                  ? 'border-[#38BDF8] bg-[#38BDF8]/25 text-white'
                  : 'border-[#3F4354] bg-[#1B1E29]/80 text-[#71717A]'
              }`}
              style={{
                transform: `translate3d(${Math.round(sliderNub.x * 52)}px, ${Math.round(sliderNub.y * 10)}px, 0)`,
              }}
            >
              <span className="font-pixel text-[10px]">◆</span>
            </div>
          </div>

          <div className="flex items-stretch gap-1.5 shrink-0">
            <button
              type="button"
              onTouchStart={(e) => {
                e.preventDefault();
                edgeQueue.current.dash = true;
                triggerHaptic(14, hapticsRef.current);
              }}
              onClick={() => (edgeQueue.current.dash = true)}
              className={`pixel-btn px-3 min-w-[70px] flex flex-col items-center justify-center relative overflow-hidden touch-game-surface ${
                hud.isFallingPlayer
                  ? 'border-[#F43F5E] text-[#FDA4AF]'
                  : hud.dashReadyRatio >= 1
                  ? 'border-[#38BDF8] text-[#38BDF8]'
                  : 'text-[#71717A]'
              }`}
            >
              <span
                className="absolute inset-y-0 left-0 bg-[#38BDF8]/20"
                style={{ width: `${Math.round(hud.dashReadyRatio * 100)}%` }}
              />
              <span className="relative z-10 font-pixel text-[10px]">
                {hud.isFallingPlayer ? 'FRENO' : 'DASH'}
              </span>
              <span className="relative z-10 font-mono text-[9px]">
                {hud.isFallingPlayer ? 'AÉREO' : `${Math.round(hud.dashReadyRatio * 100)}%`}
              </span>
            </button>

            <button
              type="button"
              onTouchStart={(e) => {
                e.preventDefault();
                edgeQueue.current.drill = true;
                triggerHaptic(8, hapticsRef.current);
              }}
              onClick={() => (edgeQueue.current.drill = true)}
              className="pixel-btn-primary px-3.5 min-w-[70px] font-pixel text-[11px] font-bold text-white touch-game-surface"
            >
              PICAR
            </button>
          </div>
        </div>
      ) : (
        <div className="px-3 py-1 text-center font-mono text-[10px] text-[#71717A] shrink-0">
          TAP izq/der o piloto: Girar · Mantener+arrastrar piloto: Apuntar · Doble tap izq/der: Dash · Deslizar ◀/▶: Mover
        </div>
      )}
      <TacticalGuideModal isOpen={showGuide} onClose={() => setShowGuide(false)} isMobile />
    </div>
  );
};

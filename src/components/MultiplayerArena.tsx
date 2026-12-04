import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bot,
  Check,
  Copy,
  Maximize2,
  Minimize2,
  Monitor,
  RotateCcw,
  Users,
  Volume2,
  VolumeX,
  Wifi,
} from 'lucide-react';
import { CHASSIS_LIST } from '../data/catalog';
import { soundEngine } from '../engine/audio';
import { computeBotDecision, encodeCompactViewport } from '../engine/coopBot';
import {
  EstratoNetRoom,
  generateRoomCode,
  NetConnectionStatus,
  normalizeRoomCode,
} from '../engine/netMultiplayer';
import {
  clampCameraAnchorY,
  DEFAULT_MOBILE_CAMERA_ANCHOR_Y,
  DEFAULT_PC_CAMERA_ANCHOR_Y,
  getPlayerScreenPos,
  renderCoopGuestViewport,
  renderRivalMiniMonitor,
  renderSimulation,
  screenPointToCoopGuestCell,
  screenPointToGridCell,
} from '../engine/renderer';
import { generateRandomSeedCode } from '../engine/rng';
import { EstratoSimulation, InputState, PartnerCellAction } from '../engine/simulation';
import {
  ArchiveSave,
  BotDifficulty,
  ChassisId,
  CompactViewportSnapshot,
  DT,
  GrappleDragPreview,
  GrappleMode,
  GRID_COLS,
  MultiplayerConnection,
  MultiplayerSubMode,
  RmbDragPreview,
  VisualSettings,
} from '../types/game';

interface MultiplayerArenaProps {
  seed: string;
  chassis: ChassisId;
  archive: ArchiveSave;
  visualSettings: VisualSettings;
  isMobile?: boolean;
  hapticsEnabled?: boolean;
  initialRoomCode?: string;
  initialSubMode?: MultiplayerSubMode;
  onCycleCrtMode?: () => void;
  soundEnabled: boolean;
  onToggleSound: () => void;
  onExit: () => void;
}

function emptyInput(): InputState {
  return {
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
}

function computeMpGrappleMode(
  colFrom: number,
  rowFrom: number,
  targetR: number,
  targetC: number,
  dx: number,
  dy: number,
  cellSize: number
): GrappleMode {
  const dist = Math.hypot(dx, dy);
  if (dist < Math.max(14, cellSize * 0.3)) return 'AUTO';
  const vx = targetC - colFrom;
  const vy = targetR - rowFrom;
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
  if (dot <= -0.22) return 'PULL_TO_FRONT';
  return 'AUTO';
}

export const MultiplayerArena: React.FC<MultiplayerArenaProps> = ({
  seed: baseSeed,
  chassis,
  archive,
  visualSettings,
  isMobile = false,
  hapticsEnabled = false,
  initialRoomCode,
  initialSubMode,
  onCycleCrtMode,
  soundEnabled,
  onToggleSound,
  onExit,
}) => {
  const initialNormalizedRoom = initialRoomCode ? normalizeRoomCode(initialRoomCode) : '';
  const [phase, setPhase] = useState<'LOBBY' | 'PLAYING'>('LOBBY');
  const [subMode, setSubMode] = useState<MultiplayerSubMode>(initialSubMode || 'COOP');
  const [connection, setConnection] = useState<MultiplayerConnection>(
    initialNormalizedRoom ? 'ONLINE' : 'BOT'
  );
  const [botDiff, setBotDiff] = useState<BotDifficulty>('GEOLOGO');

  // Online room state
  const [roomCode, setRoomCode] = useState<string>(initialNormalizedRoom || '');
  const [joinInput, setJoinInput] = useState<string>(initialNormalizedRoom || '');
  const [netRole, setNetRole] = useState<'HOST' | 'GUEST'>(initialNormalizedRoom ? 'GUEST' : 'HOST');
  const [netStatus, setNetStatus] = useState<NetConnectionStatus>('IDLE');
  const [peerCallsign, setPeerCallsign] = useState<string>('');
  const [peerChassis, setPeerChassis] = useState<ChassisId>('MKI_BRISA');
  const [copiedLink, setCopiedLink] = useState(false);

  // Match state
  const [matchSeed, setMatchSeed] = useState<string>(baseSeed);
  const [runKey, setRunKey] = useState<number>(0);
  const [pipMode, setPipMode] = useState<'NORMAL' | 'EXPANDED' | 'MINI'>('NORMAL');
  const [grappleAimActive, setGrappleAimActive] = useState(false);
  const grappleAimRef = useRef(false);
  grappleAimRef.current = grappleAimActive;

  const [resultState, setResultState] = useState<{
    title: string;
    subtitle: string;
    color: string;
    statsLine: string;
  } | null>(null);

  const [hud, setHud] = useState({
    p1Depth: 0,
    p1O2: 100,
    p1Od: 0,
    p1Score: 0,
    p1Downed: 0,
    p2Depth: 0,
    p2O2: 100,
    p2Score: 0,
    p2Downed: 0,
    synergies: 0,
    rescues: 0,
    sentGarbage: 0,
    recvGarbage: 0,
    timeLeftSec: 120,
    respawnBanner: 0,
  });

  const myChassisDef = CHASSIS_LIST.find((c) => c.id === chassis) || CHASSIS_LIST[0];
  const vibrate = (ms: number) => {
    if (hapticsEnabled && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(ms);
      } catch {
        // Ignore vibrate block
      }
    }
  };

  // Refs for canvases & real-time sync
  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const rivalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const visualSettingsRef = useRef<VisualSettings>(visualSettings);
  visualSettingsRef.current = visualSettings;

  const sim1Ref = useRef<EstratoSimulation | null>(null);
  const sim2Ref = useRef<EstratoSimulation | null>(null);
  const rivalSnapRef = useRef<CompactViewportSnapshot | null>(null);
  const coopGuestSnapRef = useRef<CompactViewportSnapshot | null>(null);

  // Network room manager & queues
  const netRef = useRef<EstratoNetRoom | null>(null);
  const pendingGarbageRef = useRef<number>(0);
  const pendingRemoteCoopInputRef = useRef<InputState>(emptyInput());
  const pendingRemoteCoopActionsRef = useRef<PartnerCellAction[]>([]);
  const guestOutboundActionsRef = useRef<PartnerCellAction[]>([]);
  const remoteDeadRef = useRef<boolean>(false);
  const remoteTimedScoreRef = useRef<{ score: number; depth: number }>({ score: 0, depth: 0 });
  const rivalAttackFlashRef = useRef<number>(0);

  // Input & touch state
  const keysHeld = useRef<Set<string>>(new Set());
  const p1Edge = useRef({ drill: false, swapL: false, swapR: false, detonate: false, dash: false, overdrive: false, tether: false });
  const p2Edge = useRef({ drill: false, swapL: false, swapR: false, detonate: false, dash: false, overdrive: false });
  const touchHeld = useRef<{ left: boolean; right: boolean; up: boolean; down: boolean; slam: boolean }>({
    left: false,
    right: false,
    up: false,
    down: false,
    slam: false,
  });
  const touchGestureRef = useRef<{
    id: number;
    mode: 'FREE' | 'BLOCK' | 'GRAPPLE_DRAG' | 'TURN_AIM' | 'DOWN_DRILL' | 'DONE';
    startX: number;
    startY: number;
    startTime: number;
    anchorR: number;
    anchorC: number;
    cellSize: number;
    side: -1 | 1;
    onChar: boolean;
    fired: boolean;
    airBrake: boolean;
    lastTurnAim?: string;
    downAnchorY: number;
  } | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const lastFreeTapRef = useRef<{ time: number; side: -1 | 1; x: number; y: number }>({ time: 0, side: 1, x: 0, y: 0 });
  const dragPreviewRef = useRef<RmbDragPreview | null>(null);
  const grapplePreviewRef = useRef<GrappleDragPreview | null>(null);

  const subModeRef = useRef(subMode);
  subModeRef.current = subMode;
  const connectionRef = useRef(connection);
  connectionRef.current = connection;
  const netRoleRef = useRef(netRole);
  netRoleRef.current = netRole;

  // Cleanup network on unmount
  useEffect(() => {
    return () => {
      netRef.current?.destroy();
      netRef.current = null;
    };
  }, []);

  const connectOnlineRoom = (targetCode: string, role: 'HOST' | 'GUEST') => {
    const clean = normalizeRoomCode(targetCode);
    if (!clean) return;
    if (!netRef.current) netRef.current = new EstratoNetRoom();

    setRoomCode(clean);
    setNetRole(role);
    setPeerCallsign('');
    netRef.current.connect(
      clean,
      {
        role,
        chassis,
        callsign: myChassisDef.callsign,
        subMode: role === 'HOST' ? subModeRef.current : undefined,
        ready: true,
      },
      {
        onStatusChange: (st) => {
          setNetStatus(st);
          if (st === 'CONNECTED') {
            soundEngine.playSeismicSeal();
          }
        },
        onPeerHello: (hello) => {
          setPeerCallsign(hello.callsign || 'OPERADOR');
          setPeerChassis(hello.chassis || 'MKI_BRISA');
          if (hello.role === 'HOST' && hello.subMode && role === 'GUEST') {
            setSubMode(hello.subMode);
          }
        },
        onStart: (startPayload) => {
          setSubMode(startPayload.subMode);
          setMatchSeed(startPayload.seed);
          setResultState(null);
          coopGuestSnapRef.current = null;
          rivalSnapRef.current = null;
          remoteDeadRef.current = false;
          remoteTimedScoreRef.current = { score: 0, depth: 0 };
          setRunKey((k) => k + 1);
          setPhase('PLAYING');
        },
        onRematch: (rematchPayload) => {
          setSubMode(rematchPayload.subMode);
          setMatchSeed(rematchPayload.seed);
          setResultState(null);
          coopGuestSnapRef.current = null;
          rivalSnapRef.current = null;
          remoteDeadRef.current = false;
          remoteTimedScoreRef.current = { score: 0, depth: 0 };
          setRunKey((k) => k + 1);
          setPhase('PLAYING');
        },
        onVersusSnap: (snap) => {
          rivalSnapRef.current = snap;
          remoteTimedScoreRef.current = { score: snap.score, depth: snap.depth };
        },
        onVersusEvent: (evt) => {
          if (evt.kind === 'GARBAGE' && evt.amount && evt.amount > 0) {
            pendingGarbageRef.current += evt.amount;
          } else if (evt.kind === 'PARRY_RETURN' && evt.amount && evt.amount > 0) {
            pendingGarbageRef.current += evt.amount;
          } else if (evt.kind === 'DEAD') {
            remoteDeadRef.current = true;
          }
        },
        onCoopInput: (payload) => {
          pendingRemoteCoopInputRef.current = payload.input;
          if (payload.cellAction) {
            pendingRemoteCoopActionsRef.current.push(payload.cellAction);
          }
        },
        onCoopSnap: (snap) => {
          coopGuestSnapRef.current = snap;
        },
      }
    );
  };

  // Auto-join if URL provided ?room=XXXX
  useEffect(() => {
    if (initialNormalizedRoom) {
      connectOnlineRoom(initialNormalizedRoom, 'GUEST');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-broadcast host subMode change while waiting in lobby
  useEffect(() => {
    if (connection === 'ONLINE' && netRole === 'HOST' && netStatus === 'CONNECTED') {
      netRef.current?.sendHello({
        role: 'HOST',
        chassis,
        callsign: myChassisDef.callsign,
        subMode,
        ready: true,
      });
    }
  }, [subMode, connection, netRole, netStatus, chassis, myChassisDef.callsign]);

  const startLocalOrOnlineMatch = () => {
    soundEngine.init();
    soundEngine.playUiClick();
    const freshSeed = generateRandomSeedCode();
    setMatchSeed(freshSeed);
    setResultState(null);
    coopGuestSnapRef.current = null;
    rivalSnapRef.current = null;
    remoteDeadRef.current = false;
    remoteTimedScoreRef.current = { score: 0, depth: 0 };
    pendingGarbageRef.current = 0;

    if (connection === 'ONLINE') {
      if (netStatus !== 'CONNECTED') return;
      netRef.current?.sendStart({ seed: freshSeed, subMode });
    }
    setRunKey((k) => k + 1);
    setPhase('PLAYING');
  };

  const triggerRematch = () => {
    soundEngine.playUiClick();
    const freshSeed = generateRandomSeedCode();
    setMatchSeed(freshSeed);
    setResultState(null);
    coopGuestSnapRef.current = null;
    rivalSnapRef.current = null;
    remoteDeadRef.current = false;
    remoteTimedScoreRef.current = { score: 0, depth: 0 };
    pendingGarbageRef.current = 0;
    if (connection === 'ONLINE') {
      netRef.current?.sendRematch({ seed: freshSeed, subMode });
    }
    setRunKey((k) => k + 1);
  };

  // Main 60 FPS Multiplayer Loop (Playing Phase)
  useEffect(() => {
    if (phase !== 'PLAYING') return;
    soundEngine.init();

    const isOnlineGuestCoop = connection === 'ONLINE' && netRole === 'GUEST' && subMode === 'COOP';
    const isCoopMode = subMode === 'COOP';
    const isTimedVersus = subMode === 'VERSUS_TIMED';

    let sentGarbage = 0;
    let recvGarbage = 0;
    let localTimedDeaths = 0;
    let botTimedDeaths = 0;
    let respawnTimer1 = 0;
    let respawnTimer2 = 0;
    let timedFramesLeft = 120 * 60;

    let sim1: EstratoSimulation | null = null;
    let sim2: EstratoSimulation | null = null;

    if (!isOnlineGuestCoop) {
      sim1 = new EstratoSimulation({
        mode: isCoopMode ? 'ENDLESS' : 'DUEL',
        seed: `${matchSeed}-MP`,
        chassis,
        ascension: 1,
        archive,
        skipSeenDialogues: true,
        enableTutorial: false,
        onGarbageSend: !isCoopMode
          ? (amt) => {
              sentGarbage += amt;
              rivalAttackFlashRef.current = Math.max(rivalAttackFlashRef.current, amt);
              if (connection === 'ONLINE') {
                netRef.current?.sendVersusEvent({ kind: 'GARBAGE', amount: amt });
              } else if (sim2) {
                sim2.injectGarbageRows(amt);
                recvGarbage += 0; // local tracking stays per player
              }
            }
          : undefined,
      });
      if (isCoopMode) {
        const partnerLabel =
          connection === 'BOT' ? 'BOT' : connection === 'ONLINE' ? (peerCallsign || 'P2') : 'P2';
        const p2Ch: ChassisId = connection === 'ONLINE' ? peerChassis : 'MKI_BRISA';
        sim1.enableCoopPartner(p2Ch, partnerLabel);
      }
      sim1Ref.current = sim1;

      if (!isCoopMode && connection !== 'ONLINE') {
        sim2 = new EstratoSimulation({
          mode: 'DUEL',
          seed: `${matchSeed}-MP`,
          chassis: connection === 'BOT' ? 'MKI_BRISA' : 'MKI_VERTICE',
          ascension: 1,
          archive,
          skipSeenDialogues: true,
          enableTutorial: false,
          onGarbageSend: (amt) => {
            recvGarbage += amt;
            sim1?.injectGarbageRows(amt);
          },
        });
        sim2Ref.current = sim2;
      } else {
        sim2Ref.current = null;
      }
    } else {
      sim1Ref.current = null;
      sim2Ref.current = null;
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault();
      }
      if (!e.repeat) {
        if (e.code === 'Space' || e.code === 'KeyJ') p1Edge.current.drill = true;
        if (e.code === 'KeyQ') p1Edge.current.swapL = true;
        if (e.code === 'KeyE') p1Edge.current.swapR = true;
        if (e.code === 'KeyF') p1Edge.current.detonate = true;
        if (e.code === 'KeyC') p1Edge.current.dash = true;
        if (e.code === 'KeyX') p1Edge.current.overdrive = true;
        if (e.code === 'KeyT') p1Edge.current.tether = true;
        if ((e.code === 'KeyW' || e.code === 'ArrowUp') && sim1 && !isOnlineGuestCoop) {
          if (sim1.coyoteCrushTimer > 0 || (sim1.overheadDangerDist <= 1.35 && sim1.overheadStackedCount === 1)) {
            sim1.triggerOverheadCounter();
          }
        }

        // P2 Local Arrows
        if (e.code === 'Enter' || e.code === 'Numpad0') p2Edge.current.drill = true;
        if (e.code === 'KeyU' || e.code === 'Comma') p2Edge.current.swapL = true;
        if (e.code === 'KeyO' || e.code === 'Period') p2Edge.current.swapR = true;
        if (e.code === 'KeyK') p2Edge.current.detonate = true;
        if (e.code === 'Slash' || e.code === 'KeyM') p2Edge.current.dash = true;
        if (e.code === 'KeyL') p2Edge.current.overdrive = true;
      }
      keysHeld.current.add(e.code);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysHeld.current.delete(e.code);
    };
    const onBlur = () => keysHeld.current.clear();

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);

    let animId = 0;
    let lastTime = performance.now();
    let acc = 0;
    let tickCount = 0;
    let ended = false;

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      if (!ended) {
        acc += dt;
        while (acc >= DT) {
          tickCount++;
          acc -= DT;

          const held = keysHeld.current;
          const ti = touchHeld.current;
          const localInput: InputState = {
            left: held.has('KeyA') || held.has('ArrowLeft') || ti.left,
            right: held.has('KeyD') || held.has('ArrowRight') || ti.right,
            up: held.has('KeyW') || held.has('ArrowUp') || ti.up,
            down: held.has('KeyS') || held.has('ArrowDown') || ti.down,
            drillPressed: p1Edge.current.drill,
            swapLeftPressed: p1Edge.current.swapL,
            swapRightPressed: p1Edge.current.swapR,
            slamHeld: held.has('ShiftLeft') || ti.slam,
            detonatePressed: p1Edge.current.detonate,
            rerollPressed: false,
            dashPressed: p1Edge.current.dash,
            overdrivePressed: p1Edge.current.overdrive,
            tetherPressed: p1Edge.current.tether,
          };
          p1Edge.current = { drill: false, swapL: false, swapR: false, detonate: false, dash: false, overdrive: false, tether: false };

          if (isOnlineGuestCoop) {
            // Online Co-op Guest streams inputs to Host at 30 Hz or on any edge/action
            const hasEdge =
              localInput.drillPressed ||
              localInput.swapLeftPressed ||
              localInput.swapRightPressed ||
              localInput.detonatePressed ||
              localInput.dashPressed ||
              localInput.tetherPressed ||
              guestOutboundActionsRef.current.length > 0;
            if (hasEdge || tickCount % 2 === 0) {
              const nextAct = guestOutboundActionsRef.current.shift();
              netRef.current?.sendCoopInput({ input: localInput, cellAction: nextAct });
            }

            const gSnap = coopGuestSnapRef.current;
            if (gSnap?.finished && !ended) {
              ended = true;
              setResultState({
                title: 'Expedición Co-op Finalizada',
                subtitle: `Ambos operadores cayeron a -${gSnap.depth}m`,
                color: '#F43F5E',
                statsLine: `Profundidad -${gSnap.depth}m · Puntos ${gSnap.score} · Sinergias ${gSnap.synergies || 0}`,
              });
            }
            continue;
          }

          if (!sim1) continue;

          // Inject pending online garbage into P1 sim (Versus)
          if (!isCoopMode && pendingGarbageRef.current > 0) {
            const gAmt = pendingGarbageRef.current;
            pendingGarbageRef.current = 0;
            recvGarbage += gAmt;
            sim1.injectGarbageRows(gAmt);
          }

          // P1 simulation tick (unless temporarily waiting timed respawn)
          if (respawnTimer1 > 0) {
            respawnTimer1--;
            if (respawnTimer1 === 0) sim1.respawnForTimedMode();
          } else {
            sim1.step(localInput);
          }

          // Co-op Partner step
          if (isCoopMode && sim1.coopPartner) {
            let p2In = emptyInput();
            let p2Act: PartnerCellAction | undefined;
            if (connection === 'BOT') {
              const dec = computeBotDecision(sim1, 'COOP', botDiff, tickCount, true);
              p2In = dec.input;
              p2Act = dec.cellAction;
            } else if (connection === 'ONLINE') {
              p2In = pendingRemoteCoopInputRef.current;
              p2Act = pendingRemoteCoopActionsRef.current.shift();
            } else {
              // Local 2P Arrows
              p2In = {
                ...emptyInput(),
                left: held.has('ArrowLeft'),
                right: held.has('ArrowRight'),
                up: held.has('ArrowUp'),
                down: held.has('ArrowDown'),
                drillPressed: p2Edge.current.drill,
                swapLeftPressed: p2Edge.current.swapL,
                swapRightPressed: p2Edge.current.swapR,
                slamHeld: held.has('ShiftRight'),
                detonatePressed: p2Edge.current.detonate,
                dashPressed: p2Edge.current.dash,
                overdrivePressed: p2Edge.current.overdrive,
              };
              p2Edge.current = { drill: false, swapL: false, swapR: false, detonate: false, dash: false, overdrive: false };
            }
            sim1.stepCoopPartner(p2In, p2Act);
          }

          // Local/Bot Versus rival sim2 tick
          if (!isCoopMode && sim2) {
            if (respawnTimer2 > 0) {
              respawnTimer2--;
              if (respawnTimer2 === 0) sim2.respawnForTimedMode();
            } else {
              const in2 =
                connection === 'BOT'
                  ? computeBotDecision(sim2, 'VERSUS', botDiff, tickCount, false).input
                  : {
                      ...emptyInput(),
                      left: held.has('ArrowLeft'),
                      right: held.has('ArrowRight'),
                      up: held.has('ArrowUp'),
                      down: held.has('ArrowDown'),
                      drillPressed: p2Edge.current.drill,
                      swapLeftPressed: p2Edge.current.swapL,
                      swapRightPressed: p2Edge.current.swapR,
                      slamHeld: held.has('ShiftRight'),
                      detonatePressed: p2Edge.current.detonate,
                      dashPressed: p2Edge.current.dash,
                      overdrivePressed: p2Edge.current.overdrive,
                    };
              p2Edge.current = { drill: false, swapL: false, swapR: false, detonate: false, dash: false, overdrive: false };
              sim2.step(in2);
            }
            if (tickCount % 3 === 0) {
              rivalSnapRef.current = encodeCompactViewport(sim2, sim2.py - 0.5, 9, {
                p1Label: connection === 'BOT' ? 'BOT' : 'P2',
                attackFlash: rivalAttackFlashRef.current,
              });
              rivalAttackFlashRef.current = 0;
            }
          }

          // Stream Online snapshots (~18 Hz Co-op, ~15 Hz Versus)
          if (connection === 'ONLINE' && netRef.current?.isConnected()) {
            if (isCoopMode && tickCount % 3 === 0 && sim1.coopPartner) {
              const cSnap = encodeCompactViewport(sim1, sim1.coopPartner.py - 0.5, 11, {
                p1Label: myChassisDef.callsign.slice(0, 6),
              });
              netRef.current.sendCoopSnap(cSnap);
            } else if (!isCoopMode && tickCount % 4 === 0) {
              const timedScore = Math.max(0, sim1.depthMeters * 12 + sim1.score + sim1.parries * 250 - localTimedDeaths * 150);
              const vSnap = encodeCompactViewport(sim1, sim1.py - 0.5, 9, {
                p1Label: myChassisDef.callsign.slice(0, 6),
                attackFlash: rivalAttackFlashRef.current,
              });
              vSnap.score = isTimedVersus ? timedScore : sim1.score;
              rivalAttackFlashRef.current = 0;
              netRef.current.sendVersusSnap(vSnap);
            }
          }

          // End conditions
          if (isCoopMode) {
            if (sim1.finished && !ended) {
              ended = true;
              if (connection === 'ONLINE' && sim1.coopPartner) {
                netRef.current?.sendCoopSnap(
                  encodeCompactViewport(sim1, sim1.coopPartner.py - 0.5, 11, { p1Label: myChassisDef.callsign.slice(0, 6) })
                );
              }
              setResultState({
                title: 'Expedición Co-op Finalizada',
                subtitle: `Profundidad máxima alcanzada: -${sim1.maxDepthReached}m`,
                color: '#22D3EE',
                statsLine: `Puntos ${sim1.score} · Sinergias ${sim1.coopSynergyCount} · Rescates ${sim1.coopRescueCount}`,
              });
            }
          } else if (isTimedVersus) {
            if (sim1.finished && respawnTimer1 === 0) {
              localTimedDeaths++;
              respawnTimer1 = 140;
            }
            if (sim2 && sim2.finished && respawnTimer2 === 0) {
              botTimedDeaths++;
              respawnTimer2 = 140;
            }
            timedFramesLeft--;
            if (timedFramesLeft <= 0 && !ended) {
              ended = true;
              const p1Pts = Math.max(0, sim1.maxDepthReached * 12 + sim1.score + sim1.parries * 250 - localTimedDeaths * 150);
              const p2Pts = sim2
                ? Math.max(0, sim2.maxDepthReached * 12 + sim2.score + sim2.parries * 250 - botTimedDeaths * 150)
                : remoteTimedScoreRef.current.score;
              const win = p1Pts >= p2Pts;
              setResultState({
                title: win ? '¡Victoria por Puntos!' : 'Derrota en Contrarreloj',
                subtitle: `Tú: ${p1Pts} pts vs Rival: ${p2Pts} pts`,
                color: win ? '#FACC15' : '#F43F5E',
                statsLine: `Tu cota: -${sim1.maxDepthReached}m · Ataques enviados: ${sentGarbage}`,
              });
            }
          } else {
            // VERSUS SURVIVAL
            if (sim1.finished && !ended) {
              ended = true;
              if (connection === 'ONLINE') netRef.current?.sendVersusEvent({ kind: 'DEAD' });
              setResultState({
                title: connection === 'BOT' ? 'Victoria del Bot IA' : 'Victoria del Rival',
                subtitle: `Tu Exo-Rig cayó a -${sim1.maxDepthReached}m`,
                color: '#F43F5E',
                statsLine: `Ataques enviados: ${sentGarbage} · Recibidos: ${recvGarbage}`,
              });
            } else if (((sim2 && sim2.finished) || (connection === 'ONLINE' && remoteDeadRef.current)) && !ended) {
              ended = true;
              setResultState({
                title: '¡Victoria Sísmica!',
                subtitle: `El rival colapsó antes que tú (-${sim1.maxDepthReached}m)`,
                color: '#FACC15',
                statsLine: `Ataques enviados: ${sentGarbage} · Parries: ${sim1.parries}`,
              });
            }
          }
        }
      }

      // Render main & rival canvases cleanly
      const mainCanvas = mainCanvasRef.current;
      if (mainCanvas) {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const rect = mainCanvas.getBoundingClientRect();
        const w = Math.max(1, Math.floor(rect.width * dpr));
        const h = Math.max(1, Math.floor(rect.height * dpr));
        if (mainCanvas.width !== w || mainCanvas.height !== h) {
          mainCanvas.width = w;
          mainCanvas.height = h;
        }
        const ctx = mainCanvas.getContext('2d');
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          if (isOnlineGuestCoop && coopGuestSnapRef.current) {
            renderCoopGuestViewport(
              ctx,
              coopGuestSnapRef.current,
              rect.width,
              rect.height,
              now / 1000,
              visualSettingsRef.current,
              dragPreviewRef.current,
              grapplePreviewRef.current
            );
          } else if (sim1) {
            renderSimulation(
              ctx,
              sim1,
              rect.width,
              rect.height,
              now / 1000,
              dragPreviewRef.current,
              visualSettingsRef.current,
              null,
              grappleAimRef.current,
              grapplePreviewRef.current
            );
          }
        }
      }

      const rivalCanvas = rivalCanvasRef.current;
      if (rivalCanvas && !isCoopMode) {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const rect = rivalCanvas.getBoundingClientRect();
        const w = Math.max(1, Math.floor(rect.width * dpr));
        const h = Math.max(1, Math.floor(rect.height * dpr));
        if (rivalCanvas.width !== w || rivalCanvas.height !== h) {
          rivalCanvas.width = w;
          rivalCanvas.height = h;
        }
        const ctx = rivalCanvas.getContext('2d');
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          if (!isMobile && sim2) {
            renderSimulation(ctx, sim2, rect.width, rect.height, now / 1000, null, visualSettingsRef.current);
          } else if (rivalSnapRef.current) {
            renderRivalMiniMonitor(ctx, rivalSnapRef.current, rect.width, rect.height, now / 1000, {
              accentColor: '#F4604F',
              label: connection === 'ONLINE' ? (peerCallsign || 'RIVAL') : connection === 'BOT' ? botDiff : 'P2',
            });
          } else if (sim2) {
            renderSimulation(ctx, sim2, rect.width, rect.height, now / 1000, null, visualSettingsRef.current);
          }
        }
      }

      // Sync HUD every 6 frames (~10 Hz)
      if (tickCount % 6 === 0) {
        if (isOnlineGuestCoop && coopGuestSnapRef.current) {
          const gs = coopGuestSnapRef.current;
          setHud({
            p1Depth: gs.depth,
            p1O2: gs.p1.o2,
            p1Od: gs.od,
            p1Score: gs.score,
            p1Downed: gs.downedP1 || gs.p1.downed || 0,
            p2Depth: gs.depth,
            p2O2: gs.p2?.o2 ?? 100,
            p2Score: gs.score,
            p2Downed: gs.p2?.downed ?? 0,
            synergies: gs.synergies || 0,
            rescues: 0,
            sentGarbage: 0,
            recvGarbage: 0,
            timeLeftSec: 120,
            respawnBanner: 0,
          });
        } else if (sim1) {
          const p1Timed = isTimedVersus
            ? Math.max(0, sim1.depthMeters * 12 + sim1.score + sim1.parries * 250 - localTimedDeaths * 150)
            : sim1.score;
          const p2Timed = sim2 && isTimedVersus
            ? Math.max(0, sim2.depthMeters * 12 + sim2.score + sim2.parries * 250 - botTimedDeaths * 150)
            : remoteTimedScoreRef.current.score;
          setHud({
            p1Depth: sim1.depthMeters,
            p1O2: Math.round(sim1.oxygen),
            p1Od: Math.round(sim1.overdrive),
            p1Score: p1Timed,
            p1Downed: sim1.p1DownedTimer > 0 ? Math.ceil(sim1.p1DownedTimer / 60) : 0,
            p2Depth: sim1.coopPartner
              ? Math.max(0, Math.round(sim1.coopPartner.py))
              : sim2
                ? sim2.depthMeters
                : remoteTimedScoreRef.current.depth,
            p2O2: sim1.coopPartner
              ? Math.round(sim1.coopPartner.oxygen)
              : sim2
                ? Math.round(sim2.oxygen)
                : rivalSnapRef.current?.o2 ?? 100,
            p2Score: p2Timed,
            p2Downed: sim1.coopPartner?.state === 'downed' ? Math.ceil(sim1.coopPartner.downedTimer / 60) : 0,
            synergies: sim1.coopSynergyCount,
            rescues: sim1.coopRescueCount,
            sentGarbage,
            recvGarbage,
            timeLeftSec: Math.max(0, Math.ceil(timedFramesLeft / 60)),
            respawnBanner: respawnTimer1 > 0 ? Math.ceil(respawnTimer1 / 60) : 0,
          });
        }
      }

      animId = requestAnimationFrame(loop);
    };

    animId = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
    };
  }, [phase, runKey, matchSeed, subMode, connection, botDiff, chassis, archive, peerCallsign, peerChassis, myChassisDef.callsign]);

  // Canvas pointer & touch helpers (Unified for Solo/Host & Online Co-op Guest)
  const isOnlineGuestCoop = connection === 'ONLINE' && netRole === 'GUEST' && subMode === 'COOP';

  const getTouchById = (list: React.TouchList, id: number): React.Touch | null => {
    for (let i = 0; i < list.length; i++) {
      if (list[i].identifier === id) return list[i];
    }
    return null;
  };

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const dispatchGuestOrLocalCellAction = (act: PartnerCellAction) => {
    if (isOnlineGuestCoop) {
      guestOutboundActionsRef.current.push(act);
    } else {
      const sim = sim1Ref.current;
      if (!sim) return;
      if (act.type === 'DRILL_AT') sim.handleCellTap(act.r, act.c);
      else if (act.type === 'SWAP_AT') sim.tryDirectionalSwapAtCell(act.r, act.c, act.dx, act.dy);
      else if (act.type === 'TETHER_AT') sim.triggerTetherAt(act.r, act.c, act.mode || 'AUTO');
      else if (act.type === 'DETONATE') {
        if (act.r !== undefined && act.c !== undefined) sim.detonateConnectedGroup(act.r, act.c);
        else sim.triggerForceDetonate();
      } else if (act.type === 'DASH') sim.triggerDirectionalDash(act.dir);
      else if (act.type === 'PARRY') sim.triggerOverheadCounter();
    }
  };

  const handleCanvasTouchStart = (e: React.TouchEvent<HTMLCanvasElement>) => {
    const canvas = mainCanvasRef.current;
    if (!canvas || touchGestureRef.current || resultState) return;
    const touch = e.changedTouches[0];
    if (!touch) return;
    e.preventDefault();
    soundEngine.init();
    clearLongPress();

    const rect = canvas.getBoundingClientRect();
    const anchorY = clampCameraAnchorY(
      visualSettingsRef.current.cameraAnchorY,
      isMobile ? DEFAULT_MOBILE_CAMERA_ANCHOR_Y : DEFAULT_PC_CAMERA_ANCHOR_Y
    );

    let hit: { r: number; c: number; cellSize: number } | null = null;
    let pPos: { x: number; y: number; cellSize: number } = { x: rect.left + rect.width * 0.5, y: rect.top + rect.height * anchorY, cellSize: 28 };
    let actorRow = 0;
    let actorCol = 0;

    if (isOnlineGuestCoop && coopGuestSnapRef.current) {
      const gHit = screenPointToCoopGuestCell(touch.clientX, touch.clientY, rect, coopGuestSnapRef.current, anchorY);
      const actor = coopGuestSnapRef.current.p2 || coopGuestSnapRef.current.p1;
      actorRow = Math.max(0, Math.floor(actor.py - 0.45));
      actorCol = Math.max(0, Math.min(GRID_COLS - 1, Math.round(actor.px)));
      if (gHit) {
        hit = { r: gHit.r, c: gHit.c, cellSize: gHit.cellSize };
        pPos = { x: gHit.playerX, y: gHit.playerY, cellSize: gHit.cellSize };
      }
    } else if (sim1Ref.current) {
      const sim = sim1Ref.current;
      hit = screenPointToGridCell(touch.clientX, touch.clientY, rect, sim, anchorY);
      pPos = getPlayerScreenPos(rect, sim, anchorY);
      actorRow = Math.max(0, sim.gridRow);
      actorCol = Math.max(0, Math.min(GRID_COLS - 1, sim.gridCol));
    }

    const screenSide: -1 | 1 = touch.clientX < pPos.x ? -1 : 1;
    const isOnChar = Math.hypot(touch.clientX - pPos.x, touch.clientY - pPos.y) <= Math.max(26, pPos.cellSize * 0.68);

    // Bidirectional Grapple aim + drag without lifting
    if (grappleAimRef.current && hit) {
      grapplePreviewRef.current = { targetR: hit.r, targetC: hit.c, mode: 'AUTO', valid: true, label: 'DESLIZA ←/→' };
      vibrate(12);
      touchGestureRef.current = {
        id: touch.identifier,
        mode: 'GRAPPLE_DRAG',
        startX: touch.clientX,
        startY: touch.clientY,
        startTime: performance.now(),
        anchorR: hit.r,
        anchorC: hit.c,
        cellSize: hit.cellSize,
        side: screenSide,
        onChar: isOnChar,
        fired: true,
        airBrake: false,
        downAnchorY: touch.clientY,
      };
      return;
    }

    // Block close to operator -> swap/drill
    const isNear = hit && Math.hypot(hit.c - actorCol, hit.r - actorRow) <= 2.2 && !isOnChar;
    if (isNear && hit) {
      touchGestureRef.current = {
        id: touch.identifier,
        mode: 'BLOCK',
        startX: touch.clientX,
        startY: touch.clientY,
        startTime: performance.now(),
        anchorR: hit.r,
        anchorC: hit.c,
        cellSize: hit.cellSize,
        side: screenSide,
        onChar: false,
        fired: false,
        airBrake: false,
        downAnchorY: touch.clientY,
      };
      if (Math.hypot(hit.c - actorCol, hit.r - actorRow) <= 5.5) {
        const tid = touch.identifier;
        const hr = hit.r;
        const hc = hit.c;
        longPressTimerRef.current = window.setTimeout(() => {
          const cur = touchGestureRef.current;
          if (!cur || cur.id !== tid || cur.fired) return;
          cur.mode = 'GRAPPLE_DRAG';
          cur.fired = true;
          grapplePreviewRef.current = { targetR: hr, targetC: hc, mode: 'AUTO', valid: true, label: 'DESLIZA ←/→' };
          vibrate(12);
        }, 240);
      }
      return;
    }

    // Double tap left/right -> Directional Dash
    const now = performance.now();
    if (
      !isOnChar &&
      now - lastFreeTapRef.current.time < 360 &&
      lastFreeTapRef.current.side === screenSide &&
      Math.hypot(touch.clientX - lastFreeTapRef.current.x, touch.clientY - lastFreeTapRef.current.y) < 88
    ) {
      dispatchGuestOrLocalCellAction({ type: 'DASH', dir: screenSide });
      vibrate(14);
      lastFreeTapRef.current = { time: 0, side: 1, x: 0, y: 0 };
      touchGestureRef.current = {
        id: touch.identifier,
        mode: 'DONE',
        startX: touch.clientX,
        startY: touch.clientY,
        startTime: now,
        anchorR: hit?.r ?? actorRow,
        anchorC: hit?.c ?? actorCol,
        cellSize: pPos.cellSize,
        side: screenSide,
        onChar: false,
        fired: true,
        airBrake: false,
        downAnchorY: touch.clientY,
      };
      return;
    }

    touchGestureRef.current = {
      id: touch.identifier,
      mode: 'FREE',
      startX: touch.clientX,
      startY: touch.clientY,
      startTime: now,
      anchorR: hit?.r ?? actorRow,
      anchorC: hit?.c ?? actorCol,
      cellSize: hit?.cellSize ?? pPos.cellSize,
      side: screenSide,
      onChar: isOnChar,
      fired: false,
      airBrake: false,
      downAnchorY: touch.clientY,
    };
  };

  const handleCanvasTouchMove = (e: React.TouchEvent<HTMLCanvasElement>) => {
    const g = touchGestureRef.current;
    if (!g) return;
    const touch = getTouchById(e.touches, g.id);
    if (!touch) return;
    e.preventDefault();

    const dx = touch.clientX - g.startX;
    const dy = touch.clientY - g.startY;
    const dist = Math.hypot(dx, dy);
    if (dist >= 10) clearLongPress();

    const sim = sim1Ref.current;
    const actorCol = isOnlineGuestCoop && coopGuestSnapRef.current
      ? Math.round((coopGuestSnapRef.current.p2 || coopGuestSnapRef.current.p1).px)
      : sim?.gridCol ?? 0;
    const actorRow = isOnlineGuestCoop && coopGuestSnapRef.current
      ? Math.floor((coopGuestSnapRef.current.p2 || coopGuestSnapRef.current.p1).py - 0.45)
      : sim?.gridRow ?? 0;

    if (g.mode === 'GRAPPLE_DRAG') {
      const gm = computeMpGrappleMode(actorCol, actorRow, g.anchorR, g.anchorC, dx, dy, g.cellSize);
      grapplePreviewRef.current = {
        targetR: g.anchorR,
        targetC: g.anchorC,
        mode: gm,
        valid: true,
        label: gm === 'ZIP_ONTOP' ? 'ESCALAR / IR' : gm === 'PULL_TO_FRONT' ? 'ATRAER' : 'DESLIZA ←/→',
      };
      return;
    }

    if (g.mode === 'BLOCK' && !g.fired) {
      if (dist >= Math.max(20, g.cellSize * 0.48)) {
        const dirX: -1 | 0 | 1 = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 1 : -1) : 0;
        const dirY: -1 | 0 | 1 = Math.abs(dy) > Math.abs(dx) ? (dy > 0 ? 1 : -1) : 0;
        dispatchGuestOrLocalCellAction({ type: 'SWAP_AT', r: g.anchorR, c: g.anchorC, dx: dirX, dy: dirY });
        vibrate(12);
        g.fired = true;
        dragPreviewRef.current = null;
      }
      return;
    }

    if (g.mode === 'FREE') {
      const stepPx = Math.max(22, Math.round(g.cellSize * 0.48));
      if (dy <= -stepPx && Math.abs(dy) > Math.abs(dx) * 1.25 && !g.airBrake) {
        g.airBrake = true;
        if (isOnlineGuestCoop) {
          dispatchGuestOrLocalCellAction({ type: 'PARRY' });
        } else if (sim && (sim.coyoteCrushTimer > 0 || (sim.overheadDangerDist <= 1.35 && sim.overheadStackedCount === 1))) {
          sim.triggerOverheadCounter();
        } else {
          touchHeld.current.up = true;
        }
        vibrate(14);
      } else if (dy >= stepPx && dy > Math.abs(dx) * 1.3) {
        touchHeld.current.down = true;
        touchHeld.current.slam = true;
        if (touch.clientY - g.downAnchorY >= stepPx) {
          g.downAnchorY = touch.clientY;
          p1Edge.current.drill = true;
        }
      } else if (Math.abs(dx) >= stepPx && Math.abs(dx) > Math.abs(dy) * 1.15) {
        touchHeld.current.left = dx < 0;
        touchHeld.current.right = dx > 0;
      }
    }
  };

  const handleCanvasTouchEnd = (e: React.TouchEvent<HTMLCanvasElement>) => {
    const g = touchGestureRef.current;
    if (!g) return;
    const touch = getTouchById(e.changedTouches, g.id);
    if (!touch) return;
    e.preventDefault();
    clearLongPress();

    const dx = touch.clientX - g.startX;
    const dy = touch.clientY - g.startY;
    const dist = Math.hypot(dx, dy);

    const sim = sim1Ref.current;
    const actorCol = isOnlineGuestCoop && coopGuestSnapRef.current
      ? Math.round((coopGuestSnapRef.current.p2 || coopGuestSnapRef.current.p1).px)
      : sim?.gridCol ?? 0;
    const actorRow = isOnlineGuestCoop && coopGuestSnapRef.current
      ? Math.floor((coopGuestSnapRef.current.p2 || coopGuestSnapRef.current.p1).py - 0.45)
      : sim?.gridRow ?? 0;

    if (g.mode === 'GRAPPLE_DRAG') {
      const gm = computeMpGrappleMode(actorCol, actorRow, g.anchorR, g.anchorC, dx, dy, g.cellSize);
      dispatchGuestOrLocalCellAction({ type: 'TETHER_AT', r: g.anchorR, c: g.anchorC, mode: gm });
      setGrappleAimActive(false);
      vibrate(14);
    } else if (g.mode === 'BLOCK' && !g.fired) {
      if (dist >= 12) {
        const dirX: -1 | 0 | 1 = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 1 : -1) : 0;
        const dirY: -1 | 0 | 1 = Math.abs(dy) > Math.abs(dx) ? (dy > 0 ? 1 : -1) : 0;
        dispatchGuestOrLocalCellAction({ type: 'SWAP_AT', r: g.anchorR, c: g.anchorC, dx: dirX, dy: dirY });
      } else {
        dispatchGuestOrLocalCellAction({ type: 'DRILL_AT', r: g.anchorR, c: g.anchorC });
      }
      vibrate(10);
    } else if (g.mode === 'FREE' && dist < 16 && performance.now() - g.startTime < 280) {
      if (g.onChar && sim && !isOnlineGuestCoop) {
        sim.flipFacingInPlace();
      } else if (!g.onChar) {
        if (sim && !isOnlineGuestCoop) sim.turnInPlace(g.side);
        lastFreeTapRef.current = { time: performance.now(), side: g.side, x: touch.clientX, y: touch.clientY };
      }
    }

    touchHeld.current = { left: false, right: false, up: false, down: false, slam: false };
    dragPreviewRef.current = null;
    grapplePreviewRef.current = null;
    touchGestureRef.current = null;
  };

  const handleCanvasMouseClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (resultState || phase !== 'PLAYING') return;
    const canvas = mainCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const anchorY = clampCameraAnchorY(
      visualSettings.cameraAnchorY,
      isMobile ? DEFAULT_MOBILE_CAMERA_ANCHOR_Y : DEFAULT_PC_CAMERA_ANCHOR_Y
    );
    if (isOnlineGuestCoop && coopGuestSnapRef.current) {
      const hit = screenPointToCoopGuestCell(e.clientX, e.clientY, rect, coopGuestSnapRef.current, anchorY);
      if (hit) {
        if (e.shiftKey || grappleAimRef.current) {
          dispatchGuestOrLocalCellAction({ type: 'TETHER_AT', r: hit.r, c: hit.c, mode: 'AUTO' });
          setGrappleAimActive(false);
        } else {
          dispatchGuestOrLocalCellAction({ type: 'DRILL_AT', r: hit.r, c: hit.c });
        }
      }
    } else if (sim1Ref.current) {
      const hit = screenPointToGridCell(e.clientX, e.clientY, rect, sim1Ref.current, anchorY);
      if (hit) {
        if (e.shiftKey || grappleAimRef.current) {
          sim1Ref.current.triggerTetherAt(hit.r, hit.c);
          setGrappleAimActive(false);
        } else {
          sim1Ref.current.handleCellTap(hit.r, hit.c);
        }
      }
    }
  };

  const shareInviteLink = async () => {
    if (!roomCode) return;
    const url = `${window.location.origin}${window.location.pathname}?room=${roomCode}&mp=${subMode}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    }
  };

  // ==================== LOBBY SCREEN ====================
  if (phase === 'LOBBY') {
    return (
      <div className="min-h-screen w-full bg-[#0E0F14] text-[#F2EFE9] flex flex-col">
        <header className="h-12 px-4 border-b-2 border-[#262834] bg-[#12131A] flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick();
              netRef.current?.destroy();
              onExit();
            }}
            className="pixel-btn px-2.5 py-1 flex items-center gap-1.5 text-xs font-pixel text-[#A1A1AA] hover:text-white cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Salir
          </button>
          <span className="font-pixel text-xs sm:text-sm font-bold text-[#FACC15]">
            DOBLES · VERSUS & CO-OP
          </span>
          <button
            type="button"
            onClick={onToggleSound}
            className="pixel-btn p-1.5 text-[#A1A1AA] hover:text-white cursor-pointer"
          >
            {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>
        </header>

        <main className="flex-1 overflow-y-auto px-4 py-5 max-w-2xl w-full mx-auto space-y-5">
          {/* Sub-mode cards */}
          <section className="space-y-2">
            <div className="font-pixel text-[10px] text-[#A1A1AA]">1. MODALIDAD DE PARTIDA</div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {(
                [
                  ['COOP', 'Cooperativo', 'Mismo pozo compartido · rescates mutuos y sinergias', '#22D3EE'],
                  ['VERSUS_SURVIVAL', 'Duelo Sísmico', 'Supervivencia · envía escoria al rival con cadenas', '#EE4E34'],
                  ['VERSUS_TIMED', 'Contrarreloj 2:00', 'Puntuación máxima en 120s con reaparición', '#FACC15'],
                ] as [MultiplayerSubMode, string, string, string][]
              ).map(([id, title, desc, col]) => {
                const active = subMode === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      soundEngine.playUiClick();
                      setSubMode(id);
                    }}
                    className={`p-3 text-left border-2 cursor-pointer transition-colors ${
                      active ? 'bg-[#171923]' : 'border-[#2B2D38] bg-[#12131A]'
                    }`}
                    style={active ? { borderColor: col } : undefined}
                  >
                    <div className="font-display text-base font-bold text-white">{title}</div>
                    <div className="text-[11px] text-[#A1A1AA] mt-0.5 leading-snug">{desc}</div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Rival / Partner Type */}
          <section className="space-y-2.5">
            <div className="font-pixel text-[10px] text-[#A1A1AA]">2. COMPAÑERO O RIVAL</div>
            <div className={`grid ${isMobile ? 'grid-cols-2' : 'grid-cols-3'} gap-2`}>
              <button
                type="button"
                onClick={() => {
                  soundEngine.playUiClick();
                  netRef.current?.destroy();
                  setNetStatus('IDLE');
                  setConnection('BOT');
                }}
                className={`p-3 border-2 flex items-center justify-center gap-2 font-pixel text-[10px] cursor-pointer ${
                  connection === 'BOT' ? 'border-[#A3E635] bg-[#141F13] text-[#A3E635]' : 'border-[#2B2D38] bg-[#12131A] text-[#A1A1AA]'
                }`}
              >
                <Bot className="w-4 h-4" />
                OFFLINE · BOT IA
              </button>
              <button
                type="button"
                onClick={() => {
                  soundEngine.playUiClick();
                  setConnection('ONLINE');
                }}
                className={`p-3 border-2 flex items-center justify-center gap-2 font-pixel text-[10px] cursor-pointer ${
                  connection === 'ONLINE' ? 'border-[#38BDF8] bg-[#0F1B26] text-[#38BDF8]' : 'border-[#2B2D38] bg-[#12131A] text-[#A1A1AA]'
                }`}
              >
                <Wifi className="w-4 h-4" />
                ONLINE · CÓDIGO
              </button>
              {!isMobile && (
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.playUiClick();
                    netRef.current?.destroy();
                    setNetStatus('IDLE');
                    setConnection('LOCAL');
                  }}
                  className={`p-3 border-2 flex items-center justify-center gap-2 font-pixel text-[10px] cursor-pointer ${
                    connection === 'LOCAL' ? 'border-[#FACC15] bg-[#1F1B0E] text-[#FACC15]' : 'border-[#2B2D38] bg-[#12131A] text-[#A1A1AA]'
                  }`}
                >
                  <Users className="w-4 h-4" />
                  2P LOCAL (PC)
                </button>
              )}
            </div>

            {connection === 'BOT' && (
              <div className="pixel-panel p-4 bg-[#12131A] space-y-3">
                <div className="font-pixel text-[9px] text-[#A3E635]">NIVEL DEL BOT ALGORÍTMICO (SIN INTERNET)</div>
                <div className="grid grid-cols-3 gap-2">
                  {(['NOVATO', 'GEOLOGO', 'ARQUITECTO'] as BotDifficulty[]).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => {
                        soundEngine.playUiClick();
                        setBotDiff(d);
                      }}
                      className={`py-2 px-2 border-2 font-pixel text-[9px] cursor-pointer ${
                        botDiff === d
                          ? 'border-[#FACC15] bg-[#241E0E] text-[#FACC15]'
                          : 'border-[#2B2D38] bg-[#0B0C10] text-[#A1A1AA]'
                      }`}
                    >
                      {d === 'GEOLOGO' ? 'GEÓLOGO' : d}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={startLocalOrOnlineMatch}
                  className="pixel-btn-primary w-full py-3 font-pixel text-xs font-bold text-white cursor-pointer"
                >
                  ▶ INICIAR {subMode === 'COOP' ? 'CO-OP' : 'VERSUS'} CONTRA BOT
                </button>
              </div>
            )}

            {connection === 'LOCAL' && !isMobile && (
              <div className="pixel-panel p-4 bg-[#12131A] space-y-3">
                <div className="text-xs text-[#D4D4D8] font-mono">
                  P1: WASD + Espacio (picar) + Q/E + F + C (dash) · P2: Flechas + Enter (picar) + U/O + K + M (dash)
                </div>
                <button
                  type="button"
                  onClick={startLocalOrOnlineMatch}
                  className="pixel-btn-primary w-full py-3 font-pixel text-xs font-bold text-white cursor-pointer"
                >
                  ▶ INICIAR PARTIDA LOCAL 2P
                </button>
              </div>
            )}

            {connection === 'ONLINE' && (
              <div className="pixel-panel p-4 bg-[#12131A] space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Host create */}
                  <div className="p-3 border border-[#2B2D38] bg-[#0B0C10] space-y-2.5">
                    <div className="font-pixel text-[9px] text-[#38BDF8]">CREAR SALA (ANFITRIÓN)</div>
                    <button
                      type="button"
                      onClick={() => {
                        soundEngine.playUiClick();
                        const code = generateRoomCode();
                        connectOnlineRoom(code, 'HOST');
                      }}
                      className="pixel-btn w-full py-2 font-pixel text-[10px] border-[#38BDF8] text-[#38BDF8] cursor-pointer"
                    >
                      GENERAR CÓDIGO NUEVO
                    </button>
                    {netRole === 'HOST' && roomCode && (
                      <div className="space-y-2 pt-1">
                        <div className="flex items-center justify-between gap-2 bg-[#14151C] border border-[#38BDF8]/50 px-3 py-2">
                          <span className="font-mono text-lg font-bold tracking-widest text-[#FACC15]">
                            {roomCode}
                          </span>
                          <button
                            type="button"
                            onClick={shareInviteLink}
                            className="pixel-btn px-2 py-1 font-pixel text-[8px] text-white flex items-center gap-1 cursor-pointer"
                          >
                            {copiedLink ? <Check className="w-3 h-3 text-[#A3E635]" /> : <Copy className="w-3 h-3" />}
                            {copiedLink ? 'COPIADO' : 'ENLACE'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Guest join */}
                  <div className="p-3 border border-[#2B2D38] bg-[#0B0C10] space-y-2.5">
                    <div className="font-pixel text-[9px] text-[#FACC15]">UNIRSE CON CÓDIGO</div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        maxLength={8}
                        value={joinInput}
                        onChange={(e) => setJoinInput(normalizeRoomCode(e.target.value))}
                        placeholder="EJ: 4K7B"
                        className="min-w-0 flex-1 bg-[#14151C] border-2 border-[#2B2D38] px-2.5 py-1.5 font-mono text-sm text-white uppercase tracking-widest"
                      />
                      <button
                        type="button"
                        disabled={joinInput.length < 3}
                        onClick={() => {
                          soundEngine.playUiClick();
                          connectOnlineRoom(joinInput, 'GUEST');
                        }}
                        className="pixel-btn px-3 py-1.5 font-pixel text-[9px] border-[#FACC15] text-[#FACC15] disabled:opacity-40 cursor-pointer"
                      >
                        ENTRAR
                      </button>
                    </div>
                  </div>
                </div>

                {/* Live Online Room Status Banner */}
                <div className="px-3 py-2 border border-[#262834] bg-[#0E1017] flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                  <div>
                    Estado:{' '}
                    <span
                      className={
                        netStatus === 'CONNECTED'
                          ? 'text-[#A3E635]'
                          : netStatus === 'WAITING'
                            ? 'text-[#FACC15]'
                            : 'text-[#A1A1AA]'
                      }
                    >
                      {netStatus === 'CONNECTED'
                        ? `CONECTADO (${peerCallsign || 'OPERADOR'} · ${netRole})`
                        : netStatus === 'WAITING'
                          ? `ESPERANDO JUGADOR EN SALA ${roomCode}...`
                          : netStatus === 'DISCONNECTED'
                            ? 'DESCONECTADO / BUSCANDO...'
                            : 'CREA O INTRODUCE UN CÓDIGO'}
                    </span>
                  </div>
                  {netRole === 'HOST' && netStatus === 'CONNECTED' && (
                    <button
                      type="button"
                      onClick={startLocalOrOnlineMatch}
                      className="pixel-btn-primary px-4 py-2 font-pixel text-[10px] font-bold text-white cursor-pointer"
                    >
                      ▶ INICIAR PARTIDA
                    </button>
                  )}
                  {netRole === 'GUEST' && netStatus === 'CONNECTED' && (
                    <span className="font-pixel text-[9px] text-[#38BDF8] animate-pulse">
                      ESPERANDO AL ANFITRIÓN...
                    </span>
                  )}
                </div>
              </div>
            )}
          </section>
        </main>
      </div>
    );
  }

  // ==================== ACTIVE MATCH ARENA ====================
  const isCoop = subMode === 'COOP';
  const depthDiff = hud.p1Depth - hud.p2Depth;
  const pipDimensions =
    pipMode === 'EXPANDED'
      ? 'w-[184px] h-[278px]'
      : pipMode === 'NORMAL'
        ? 'w-[136px] h-[206px]'
        : 'w-auto h-auto';

  return (
    <div className="h-[100dvh] w-full bg-[#0E0F14] text-[#F2EFE9] flex flex-col overflow-hidden select-none">
      {/* Top Match Bar */}
      <header className="px-3 py-1.5 border-b-2 border-[#262834] bg-[#12131A] flex items-center justify-between gap-2 shrink-0 text-[11px] font-mono">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick();
              setPhase('LOBBY');
            }}
            className="pixel-btn px-2 py-1 font-pixel text-[9px] text-[#A1A1AA] hover:text-white shrink-0 cursor-pointer"
          >
            ← SALA
          </button>
          <span className="font-pixel text-[9px] text-[#FACC15] truncate">
            {isCoop ? 'CO-OP POZO COMPARTIDO' : subMode === 'VERSUS_TIMED' ? `CONTRARRELOJ ${hud.timeLeftSec}s` : 'DUELO SÍSMICO'}
          </span>
        </div>

        <div className="flex items-center gap-3 tabular-nums shrink-0">
          {isCoop ? (
            <>
              <span className="text-[#EE4E34]">P1 O₂:{hud.p1O2}%</span>
              <span className="text-[#22D3EE]">
                {connection === 'BOT' ? 'BOT' : 'P2'} O₂:{hud.p2O2}%
              </span>
              <span className="hidden sm:inline text-[#A3E635]">SIN:{hud.synergies}</span>
            </>
          ) : (
            <>
              <span className="text-[#38BDF8]">TÚ:-{hud.p1Depth}m · O₂ {hud.p1O2}%</span>
              <span className="text-[#F4604F]">
                RIVAL:-{hud.p2Depth}m {depthDiff >= 0 ? `(+${depthDiff}m)` : `(${depthDiff}m)`}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onCycleCrtMode && (
            <button
              type="button"
              onClick={onCycleCrtMode}
              className="hidden sm:flex pixel-btn px-2 py-1 font-pixel text-[9px] text-[#D4D4D8] items-center gap-1 cursor-pointer"
            >
              <Monitor className="w-3 h-3 text-[#38BDF8]" />
            </button>
          )}
          <button type="button" onClick={onToggleSound} className="pixel-btn p-1 text-[#A1A1AA] cursor-pointer">
            {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
          </button>
        </div>
      </header>

      {/* Main Playfield */}
      <main
        className={`flex-1 min-h-0 relative flex ${
          !isCoop && !isMobile ? 'grid grid-cols-2 gap-4 max-w-5xl w-full mx-auto px-4 py-2' : 'justify-center'
        }`}
      >
        {/* Player 1 / Shared Co-op Viewport */}
        <div
          className={`relative h-full ${
            !isCoop && !isMobile ? 'border-2 border-[#2B2D38] bg-[#0B0C10]' : 'w-full max-w-[460px] bg-[#0B0C10]'
          } overflow-hidden`}
        >
          <canvas
            ref={mainCanvasRef}
            onClick={handleCanvasMouseClick}
            onTouchStart={handleCanvasTouchStart}
            onTouchMove={handleCanvasTouchMove}
            onTouchEnd={handleCanvasTouchEnd}
            onTouchCancel={handleCanvasTouchEnd}
            className="w-full h-full block pixel-canvas touch-none"
          />

          {/* Co-op Downed Rescue Alert */}
          {isCoop && (hud.p1Downed > 0 || hud.p2Downed > 0) && !resultState && (
            <div className="absolute top-2 inset-x-3 z-10 pointer-events-none">
              <div className="px-3 py-1.5 bg-[#2A0E16]/95 border-2 border-[#F43F5E] font-pixel text-[9px] text-white text-center animate-pulse">
                {hud.p1Downed > 0
                  ? `¡P1 ABATIDO (${hud.p1Downed}s)! COMPAÑERO ACÉRCATE A REANIMAR`
                  : `¡COMPAÑERO ABATIDO (${hud.p2Downed}s)! ACÉRCATE A REANIMARLO`}
              </div>
            </div>
          )}

          {/* Timed Versus Respawn Banner */}
          {hud.respawnBanner > 0 && !resultState && (
            <div className="absolute inset-x-4 top-1/3 z-20 p-3 bg-[#0F172A]/95 border-2 border-[#38BDF8] text-center pointer-events-none">
              <div className="font-pixel text-xs text-[#38BDF8]">REAPARECIENDO EN {hud.respawnBanner}s...</div>
              <div className="font-mono text-[10px] text-[#FDA4AF] mt-1">-150 PTS PENALIZACIÓN</div>
            </div>
          )}

          {/* MOBILE VERSUS: Floating Live Rival CRT PiP Monitor */}
          {!isCoop && isMobile && !resultState && (
            <div
              onClick={() =>
                setPipMode((m) => (m === 'NORMAL' ? 'EXPANDED' : m === 'EXPANDED' ? 'MINI' : 'NORMAL'))
              }
              className={`absolute top-2 right-2 z-20 flex flex-col border-2 border-[#F4604F]/85 bg-[#090B10]/95 shadow-[0_0_16px_rgba(244,96,79,0.28)] cursor-pointer overflow-hidden transition-all ${pipDimensions}`}
            >
              <div className="px-1.5 py-0.5 bg-[#191217] border-b border-[#F4604F]/40 flex items-center justify-between gap-2 text-[8px] font-pixel shrink-0">
                <span className="text-[#F4604F] truncate">
                  {connection === 'BOT' ? 'BOT' : peerCallsign || 'RIVAL'} · -{hud.p2Depth}m
                </span>
                {pipMode === 'EXPANDED' ? (
                  <Minimize2 className="w-2.5 h-2.5 text-[#A1A1AA] shrink-0" />
                ) : (
                  <Maximize2 className="w-2.5 h-2.5 text-[#A1A1AA] shrink-0" />
                )}
              </div>
              {pipMode !== 'MINI' && (
                <div className="relative flex-1 min-h-0 w-full">
                  <canvas ref={rivalCanvasRef} className="w-full h-full block pixel-canvas" />
                </div>
              )}
            </div>
          )}
        </div>

        {/* PC VERSUS: Full-height Live Rival Shaft Right Panel */}
        {!isCoop && !isMobile && (
          <div className="flex flex-col min-h-0 border-2 border-[#F4604F]/40 bg-[#0B0C10] overflow-hidden">
            <div className="px-3 py-1 bg-[#141118] border-b border-[#262834] flex items-center justify-between text-[10px] font-mono">
              <span className="font-pixel text-[9px] text-[#F4604F]">
                {connection === 'BOT'
                  ? `BOT IA (${botDiff})`
                  : connection === 'ONLINE'
                    ? `RIVAL ONLINE: ${peerCallsign || 'P2'}`
                    : 'P2 LOCAL (FLECHAS)'}
              </span>
              <span className="text-[#FACC15]">
                -{hud.p2Depth}m · O₂ {hud.p2O2}% {subMode === 'VERSUS_TIMED' ? `· ${hud.p2Score} pts` : ''}
              </span>
            </div>
            <div className="flex-1 min-h-0 relative">
              <canvas ref={rivalCanvasRef} className="w-full h-full block pixel-canvas" />
            </div>
          </div>
        )}

        {/* Result Modal Overlay */}
        {resultState && (
          <div className="absolute inset-0 bg-[#090A0F]/90 flex items-center justify-center z-30 p-4">
            <div className="pixel-panel p-6 max-w-sm w-full text-center space-y-4 bg-[#12131A]">
              <div className="font-pixel text-[10px] text-[#A1A1AA]">INFORME DE OPERACIÓN DOBLES</div>
              <h2 className="font-display text-3xl font-bold" style={{ color: resultState.color }}>
                {resultState.title}
              </h2>
              <p className="text-xs text-[#E4E4E7]">{resultState.subtitle}</p>
              <div className="p-2.5 bg-[#0B0C10] border border-[#262834] font-mono text-[11px] text-[#38BDF8]">
                {resultState.statsLine}
              </div>
              <div className="flex gap-2.5">
                <button
                  type="button"
                  onClick={triggerRematch}
                  className="pixel-btn-primary flex-1 py-2.5 font-pixel text-[10px] font-bold text-white flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Revancha
                </button>
                <button
                  type="button"
                  onClick={() => setPhase('LOBBY')}
                  className="pixel-btn flex-1 py-2.5 font-pixel text-[10px] text-white cursor-pointer"
                >
                  Sala
                </button>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Mobile Compact Bottom Tactical Dock */}
      {isMobile && (
        <footer className="px-3 py-2 border-t-2 border-[#262834] bg-[#12131A] flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onTouchStart={(e) => {
              e.preventDefault();
              setGrappleAimActive((v) => !v);
              vibrate(8);
            }}
            onClick={() => setGrappleAimActive((v) => !v)}
            className={`pixel-btn px-3 py-2 font-pixel text-[9px] ${
              grappleAimActive ? 'border-[#FACC15] bg-[#241E0E] text-[#FACC15]' : 'border-[#38BDF8] text-[#38BDF8]'
            }`}
          >
            ⛓ GARFIO
          </button>
          <button
            type="button"
            onTouchStart={(e) => {
              e.preventDefault();
              p1Edge.current.detonate = true;
              if (isOnlineGuestCoop) dispatchGuestOrLocalCellAction({ type: 'DETONATE' });
              vibrate(10);
            }}
            className="pixel-btn px-3 py-2 font-pixel text-[9px] border-[#FB923C] text-[#FDBA74]"
          >
            🔥 DETONAR
          </button>
          <button
            type="button"
            onTouchStart={(e) => {
              e.preventDefault();
              p1Edge.current.dash = true;
              vibrate(10);
            }}
            className="pixel-btn px-3 py-2 font-pixel text-[9px] border-[#A3E635] text-[#A3E635]"
          >
            ≫ DASH
          </button>
          <button
            type="button"
            onTouchStart={(e) => {
              e.preventDefault();
              p1Edge.current.drill = true;
              vibrate(8);
            }}
            className="pixel-btn-primary px-4 py-2 font-pixel text-[9px] font-bold text-white"
          >
            PICAR
          </button>
        </footer>
      )}
    </div>
  );
};


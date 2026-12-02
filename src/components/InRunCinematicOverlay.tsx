import React, { useEffect, useRef, useState } from 'react';
import { FastForward } from 'lucide-react';
import { CHASSIS_LIST, STRATA } from '../data/catalog';
import { soundEngine } from '../engine/audio';
import { getElevatorGateSprite, getExoRigPixelSprite } from '../engine/pixelArt';
import { InRunCinematicEvent, RigPose } from '../types/game';

interface InRunCinematicOverlayProps {
  event: InRunCinematicEvent;
  onDismiss: () => void;
  compact?: boolean;
}

export const InRunCinematicOverlay: React.FC<InRunCinematicOverlayProps> = ({
  event,
  onDismiss,
  compact = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fullText = event.lines.join('\n');
  const [revealChars, setRevealChars] = useState(0);
  const doneRef = useRef(false);

  useEffect(() => {
    doneRef.current = false;
    setRevealChars(0);
    let count = 0;
    const id = window.setInterval(() => {
      count = Math.min(fullText.length, count + 3);
      setRevealChars(count);
      if (count % 9 === 0) soundEngine.playDialogueBlip(event.speaker || 'VANCE');
      if (count >= fullText.length) {
        doneRef.current = true;
        window.clearInterval(id);
      }
    }, 12);
    return () => window.clearInterval(id);
  }, [event.id, fullText.length]);

  useEffect(() => {
    let raf = 0;
    let tick = 0;
    const render = () => {
      tick++;
      const c = canvasRef.current;
      if (c) {
        const ctx = c.getContext('2d');
        if (ctx) {
          ctx.imageSmoothingEnabled = false;
          const W = 240;
          const H = 120;

          const stratum =
            (event.stratumId ? STRATA.find((s) => s.id === event.stratumId) : undefined) ||
            STRATA.find((s) => event.depth >= s.depthStart && event.depth < s.depthEnd) ||
            STRATA[STRATA.length - 1] ||
            STRATA[0];

          const chassisId = event.chassisId || 'MKI_VERTICE';
          const accent = event.accentColor || stratum.blockColors[0] || '#38BDF8';
          const anim4 = Math.floor(tick / 10) & 3;

          // 1. Subterranean layered pixel backdrop
          ctx.fillStyle = '#07080D';
          ctx.fillRect(0, 0, W, H);
          ctx.fillStyle = stratum.bg;
          ctx.fillRect(0, 12, W, H - 24);

          // Parallax wall ribs
          ctx.fillStyle = '#11131D';
          ctx.fillRect(0, 0, 26, H);
          ctx.fillRect(W - 26, 0, 26, H);
          const scrollY = event.kind === 'SURFACE_DROP' || event.kind === 'STRATUM_THRESHOLD' ? (tick * 2) % 24 : 0;
          ctx.fillStyle = '#1F2334';
          for (let y = -24 + scrollY; y < H; y += 24) {
            ctx.fillRect(4, y, 18, 6);
            ctx.fillRect(W - 22, y, 18, 6);
          }

          // Horizon ground beam for grounded scenes
          if (event.kind !== 'SURFACE_DROP') {
            ctx.fillStyle = '#181A26';
            ctx.fillRect(26, H - 22, W - 52, 22);
            ctx.fillStyle = accent;
            ctx.fillRect(26, H - 22, W - 52, 2);
          }

          // Floating atmospheric specks
          for (let i = 0; i < 14; i++) {
            const px = (i * 37 + (event.kind === 'SURFACE_DROP' ? 0 : tick)) % (W - 60) + 30;
            const py = ((i * 23 - tick * (event.kind === 'SURFACE_DROP' ? 2 : 1)) % H + H) % H;
            ctx.fillStyle = i % 3 === 0 ? accent : '#475569';
            ctx.fillRect(Math.floor(px), Math.floor(py), 2, 2);
          }

          let rigPose: RigPose = 'IDLE';
          let rigX = 96;
          let rigY = H - 64;

          if (event.kind === 'SURFACE_DROP') {
            rigPose = 'FALL';
            rigY = 34 + Math.round(Math.sin(tick * 0.14) * 4);
            // Drop pod frame & thrusters
            ctx.fillStyle = '#1E2433';
            ctx.fillRect(88, rigY - 12, 64, 52);
            ctx.fillStyle = accent;
            ctx.fillRect(88, rigY - 12, 64, 3);
            ctx.fillStyle = tick % 4 < 2 ? '#FACC15' : '#FB923C';
            ctx.fillRect(96, rigY - 22 - (tick % 6), 10, 10 + (tick % 6));
            ctx.fillRect(134, rigY - 22 - (tick % 6), 10, 10 + (tick % 6));
          } else if (event.kind === 'ELEVATOR_BUILT') {
            rigPose = 'DRILL_STRIKE';
            rigX = 64;
            rigY = H - 66;
            const gateSprite = getElevatorGateSprite(true, anim4);
            // Shaft rail lines
            ctx.fillStyle = '#38BDF8';
            ctx.fillRect(142, 0, 2, H - 22);
            ctx.fillRect(182, 0, 2, H - 22);
            ctx.drawImage(gateSprite, 138, H - 70, 48, 48);
            // Welding sparks
            ctx.fillStyle = tick % 6 < 3 ? '#FACC15' : '#A3E635';
            ctx.fillRect(128 + (tick % 8), H - 46 - (tick % 5), 3, 3);
            ctx.fillRect(132 - (tick % 6), H - 52 + (tick % 7), 2, 2);
          } else if (event.kind === 'BODY_RECONSTRUCTION') {
            rigPose = 'IDLE';
            rigX = 102;
            rigY = H - 66;
            const gateSprite = getElevatorGateSprite(true, anim4);
            ctx.drawImage(gateSprite, 40, H - 68, 44, 44);
            // Bio-printer matrix frame around operator
            ctx.strokeStyle = '#38BDF8';
            ctx.lineWidth = 2;
            ctx.strokeRect(94, H - 74, 52, 52);
            const scanY = H - 72 + ((tick * 1.5) % 48);
            ctx.fillStyle = accent;
            ctx.fillRect(92, Math.floor(scanY), 56, 2);
          } else if (event.kind === 'STRATUM_THRESHOLD') {
            rigPose = 'FALL';
            rigX = 102;
            rigY = 38 + Math.round(Math.sin(tick * 0.12) * 3);
            // Stratified crystalline formations along floor
            for (let k = 0; k < 5; k++) {
              ctx.fillStyle = stratum.blockColors[k % stratum.blockColors.length] || accent;
              const bx = 38 + k * 34;
              const bh = 10 + ((k * 7) % 14);
              ctx.fillRect(bx, H - 22 - bh, 18, bh);
            }
          } else if (event.kind === 'BOSS_CONFRONTATION') {
            rigPose = 'PARRY_SLASH';
            rigX = 52;
            rigY = H - 66;
            // Looming geometric guardian monolith on right
            const pulse = Math.round(Math.sin(tick * 0.1) * 3);
            ctx.fillStyle = '#27121E';
            ctx.fillRect(142, 22 + pulse, 52, 68);
            ctx.fillStyle = accent;
            ctx.fillRect(142, 22 + pulse, 52, 4);
            ctx.fillRect(156, 40 + pulse, 24, 12);
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(164, 44 + pulse, 8, 4);
          } else if (event.kind === 'FINAL_CHRONOLITH') {
            rigPose = 'PARRY_SLASH';
            rigX = 48;
            rigY = H - 66;
            // Temporal spire & concentric rings at 5000m
            const pulseR = 14 + (tick % 36);
            ctx.strokeStyle = '#F472B6';
            ctx.lineWidth = 2;
            ctx.strokeRect(166 - pulseR / 2, 52 - pulseR / 2, pulseR, pulseR);
            ctx.fillStyle = '#2D1236';
            ctx.fillRect(150, 14, 34, 84);
            ctx.fillStyle = '#F472B6';
            ctx.fillRect(156, 20, 22, 72);
            ctx.fillStyle = '#FEF08A';
            ctx.fillRect(164, 32, 6, 44);
          }

          const rigSprite = getExoRigPixelSprite({
            chassis: chassisId,
            upgrades: {
              drillTier: 2,
              thrusterTier: 1,
              tankTier: 1,
              armorTier: 1,
              capacitorTier: 0,
              magnetTier: 0,
            },
            rigLevel: 5,
            pose: rigPose,
            animFrame: anim4,
            aimDir: 'DOWN',
            facing: 1,
            overdriveActive: event.kind === 'FINAL_CHRONOLITH',
          });
          ctx.drawImage(rigSprite, rigX, rigY, 44, 44);
        }
      }
      raf = window.requestAnimationFrame(render);
    };
    raf = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(raf);
  }, [event]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Space' || e.code === 'Enter' || e.code === 'Escape' || e.code === 'Tab') {
        e.preventDefault();
        if (e.code === 'Escape' || e.code === 'Tab') {
          onDismiss();
        } else if (!doneRef.current) {
          doneRef.current = true;
          setRevealChars(fullText.length);
        } else {
          onDismiss();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullText.length, onDismiss]);

  const handleAdvance = () => {
    if (!doneRef.current) {
      doneRef.current = true;
      setRevealChars(fullText.length);
      return;
    }
    onDismiss();
  };

  const chassisName = CHASSIS_LIST.find((c) => c.id === event.chassisId)?.callsign;

  return (
    <div
      className="absolute inset-0 z-50 bg-[#07080D]/92 flex items-center justify-center p-3 sm:p-5"
      onClick={handleAdvance}
    >
      <div
        className={`pixel-panel w-full ${compact ? 'max-w-sm p-3.5' : 'max-w-md p-4 sm:p-5'} bg-[#10121C] space-y-3`}
        style={{ borderColor: event.accentColor }}
        onClick={(e) => {
          e.stopPropagation();
          handleAdvance();
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="font-pixel text-[9px] tracking-wider uppercase" style={{ color: event.accentColor }}>
              {event.subtitle}
              {chassisName ? ` · ${chassisName}` : ''}
            </div>
            <h3 className={`font-display ${compact ? 'text-lg' : 'text-xl'} font-bold text-white leading-tight mt-0.5`}>
              {event.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDismiss();
            }}
            className="pixel-btn px-2 py-1 text-[9px] font-pixel text-[#A1A1AA] hover:text-white flex items-center gap-1 shrink-0 cursor-pointer"
          >
            <FastForward className="w-3 h-3" /> Saltar
          </button>
        </div>

        <div className="w-full border-2 border-[#232638] bg-[#06070B] overflow-hidden">
          <canvas
            ref={canvasRef}
            width={240}
            height={120}
            className="w-full block pixel-canvas"
            style={{ imageRendering: 'pixelated', aspectRatio: '2 / 1' }}
          />
        </div>

        <div className="min-h-[60px] p-2.5 bg-[#0B0C12] border border-[#232638] text-xs sm:text-sm text-[#E4E4E7] leading-relaxed whitespace-pre-line font-mono">
          {fullText.slice(0, revealChars)}
          {revealChars < fullText.length && <span className="animate-pulse text-[#FACC15]">▌</span>}
        </div>

        <div className="flex items-center justify-between pt-1">
          <span className="font-mono text-[10px] text-[#71717A] tabular-nums">{event.depth}m</span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleAdvance();
            }}
            className="pixel-btn-primary px-4 py-1.5 font-pixel text-[10px] text-white cursor-pointer"
          >
            {revealChars < fullText.length ? 'Completar' : compact ? 'Continuar ▶' : 'Continuar [Enter]'}
          </button>
        </div>
      </div>
    </div>
  );
};

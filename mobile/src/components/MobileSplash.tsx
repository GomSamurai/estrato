import React, { useEffect, useRef } from 'react';
import { CHASSIS_LIST, STRATA } from '../../../src/data/catalog';
import { soundEngine } from '../../../src/engine/audio';
import { renderTitleDiorama } from '../../../src/engine/renderer';
import { getOperatorProfile } from '../../../src/storage/archive';
import { ArchiveSave } from '../../../src/types/game';
import { triggerHaptic } from '../haptics';

interface MobileSplashProps {
  archive: ArchiveSave;
  hapticsEnabled: boolean;
  onEnter: () => void;
}

export const MobileSplash: React.FC<MobileSplashProps> = ({ archive, hapticsEnabled, onEnter }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeChassis = CHASSIS_LIST.find((c) => c.id === archive.selectedChassis) || CHASSIS_LIST[0];
  const opProfile = getOperatorProfile(archive, activeChassis.id);
  const rigUpgrades = opProfile.rigUpgrades;
  const rigLevel = opProfile.level;

  useEffect(() => {
    let animId = 0;
    const renderLoop = (now: number) => {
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
          renderTitleDiorama(
            ctx,
            rect.width,
            rect.height,
            now / 1000,
            archive.selectedChassis,
            rigUpgrades,
            rigLevel,
            opProfile.equippedCosmetics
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
    opProfile.equippedCosmetics,
  ]);

  const handleStart = () => {
    soundEngine.init();
    soundEngine.playSeismicSeal();
    triggerHaptic(18, hapticsEnabled);
    onEnter();
  };

  return (
    <div
      onClick={handleStart}
      className="relative h-dvh w-full bg-[#0E0F14] overflow-hidden flex flex-col justify-between safe-pt safe-pb select-none cursor-pointer touch-game-surface"
    >
      {/* Top 5-color stratum strip */}
      <div className="h-1.5 w-full grid grid-cols-5 shrink-0 z-20">
        {STRATA[0].blockColors.map((col, i) => (
          <div key={i} style={{ backgroundColor: col }} />
        ))}
      </div>

      {/* Live Full-Screen Subterranean Pixel Diorama */}
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full block pixel-canvas opacity-80" />
      <div className="absolute inset-0 bg-gradient-to-b from-[#0E0F14]/85 via-[#0E0F14]/25 to-[#0E0F14]/95 pointer-events-none" />

      {/* Top Emblem */}
      <div className="relative z-10 px-5 pt-6 text-center space-y-2 pointer-events-none">
        <div className="inline-block px-3 py-1 bg-[#D94126] border-2 border-[#F97316] font-pixel text-xs font-bold tracking-widest text-white shadow-[0_3px_0_#7F1D1D]">
          EDICIÓN MÓVIL
        </div>
        <h1 className="font-display text-6xl font-bold tracking-tight text-white drop-shadow-[0_4px_0_#09090B]">
          ESTRATO
        </h1>
        <p className="font-pixel text-[11px] tracking-[0.2em] text-[#FACC15]">DESCENSO CINÉTICO</p>
      </div>

      {/* Bottom Launch Callout */}
      <div className="relative z-10 px-5 pb-6 space-y-4">
        <div className="pixel-panel px-4 py-2.5 bg-[#12131A]/90 flex items-center justify-between text-xs font-mono">
          <span className="text-[#A1A1AA]">OPERADOR ACTIVO</span>
          <span className="font-bold" style={{ color: activeChassis.accentColor }}>
            {activeChassis.name} · NIV.{rigLevel}
          </span>
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            handleStart();
          }}
          className="pixel-btn-primary w-full py-4 font-pixel text-sm font-bold text-white tracking-wider animate-pulse cursor-pointer"
        >
          TOCAR PARA INICIAR
        </button>

        <div className="text-center font-mono text-[10px] text-[#71717A]">
          3.500m · 7 Estratos · 8 Operadores · Audio Dinámico
        </div>
      </div>
    </div>
  );
};


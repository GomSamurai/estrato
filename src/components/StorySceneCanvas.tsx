import React, { useEffect, useRef } from 'react';
import { StorySpeaker } from '../types/game';

interface StorySceneCanvasProps {
  speaker: StorySpeaker;
  chapter: number;
  storyId?: string;
  accentColor?: string;
  className?: string;
}

type SceneArchetype =
  | 'SURFACE_RIG'
  | 'BIO_SPORES'
  | 'BLACK_BOX'
  | 'CRYO_VAULT'
  | 'MAGMA_FORGE'
  | 'PENDULUM_ABYSS'
  | 'ALABASTER_CHOIR'
  | 'CHRONOLITH_ZERO';

function pickSceneArchetype(speaker: StorySpeaker, chapter: number, storyId = ''): SceneArchetype {
  if (storyId.includes('PROLOGUE') || storyId.includes('SURFACE')) return 'SURFACE_RIG';
  if (storyId.includes('BIO') || speaker === 'DR_LINDQVIST') {
    return chapter >= 3 ? 'CRYO_VAULT' : 'BIO_SPORES';
  }
  if (storyId.includes('VORONIN') || speaker === 'ECHO_01') {
    return chapter >= 4 ? 'PENDULUM_ABYSS' : 'BLACK_BOX';
  }
  if (speaker === 'REYES' || storyId.includes('CRYO')) return 'CRYO_VAULT';
  if (speaker === 'CORO_ABISAL' || chapter === 6 || chapter === 7) return 'ALABASTER_CHOIR';
  if (speaker === 'ARQUITECTO' || chapter >= 8 || storyId.includes('CHRONOLITH')) return 'CHRONOLITH_ZERO';
  if (chapter === 4 || chapter === 5) return 'PENDULUM_ABYSS';
  if (chapter === 3 || speaker === 'SOLER') return 'MAGMA_FORGE';
  return 'SURFACE_RIG';
}

export const StorySceneCanvas: React.FC<StorySceneCanvasProps> = ({
  speaker,
  chapter,
  storyId = '',
  accentColor = '#38BDF8',
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;

    const W = 320;
    const H = 140;
    const scene = pickSceneArchetype(speaker, chapter, storyId);

    const motes = Array.from({ length: 28 }, (_, i) => ({
      x: (i * 47 + 19) % W,
      y: (i * 31 + 11) % H,
      vx: ((i % 3) - 1) * 0.25 + 0.08,
      vy: scene === 'MAGMA_FORGE' ? -(0.35 + (i % 4) * 0.14) : 0.22 + (i % 4) * 0.12,
      size: i % 5 === 0 ? 2 : 1,
    }));

    let rafId = 0;
    let lastDraw = 0;
    let tick = 0;

    const renderFrame = (now: number) => {
      rafId = requestAnimationFrame(renderFrame);
      if (now - lastDraw < 40) return; // ~25 FPS low-heat crisp pixel animation
      lastDraw = now;
      tick++;

      const pulse = Math.sin(tick * 0.09);
      const slow = Math.sin(tick * 0.035);

      // Deep noir background gradient
      const bg = ctx.createLinearGradient(0, 0, 0, H);
      if (scene === 'ALABASTER_CHOIR') {
        bg.addColorStop(0, '#0B0B12');
        bg.addColorStop(1, '#1E1B2E');
      } else if (scene === 'MAGMA_FORGE') {
        bg.addColorStop(0, '#0C0708');
        bg.addColorStop(1, '#2B100A');
      } else if (scene === 'CRYO_VAULT') {
        bg.addColorStop(0, '#050C16');
        bg.addColorStop(1, '#0F243A');
      } else if (scene === 'CHRONOLITH_ZERO') {
        bg.addColorStop(0, '#040407');
        bg.addColorStop(1, '#1A0B24');
      } else {
        bg.addColorStop(0, '#05060A');
        bg.addColorStop(1, '#10141F');
      }
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      // Textured basalt walls framing left & right edges
      ctx.fillStyle = '#090A0F';
      for (let y = 0; y < H; y += 8) {
        const lw = 18 + Math.round(Math.sin(y * 0.12) * 5);
        const rw = 18 + Math.round(Math.cos(y * 0.11) * 5);
        ctx.fillRect(0, y, lw, 8);
        ctx.fillRect(W - rw, y, rw, 8);
      }

      if (scene === 'SURFACE_RIG') {
        // Shaft silhouette walls & tension cables
        ctx.fillStyle = '#182132';
        ctx.fillRect(42, 0, 14, H);
        ctx.fillRect(W - 56, 0, 14, H);
        ctx.fillStyle = '#263449';
        for (let y = (tick % 16) - 16; y < H; y += 16) {
          ctx.fillRect(45, y, 8, 6);
          ctx.fillRect(W - 53, y, 8, 6);
        }
        // Spotlight volumetric cones
        ctx.fillStyle = 'rgba(250, 204, 21, 0.08)';
        ctx.beginPath();
        ctx.moveTo(92, 0);
        ctx.lineTo(148, H);
        ctx.lineTo(188, H);
        ctx.lineTo(224, 0);
        ctx.closePath();
        ctx.fill();

        // Winch cables & descending Exo-Pod
        const podY = 54 + Math.round(slow * 8);
        ctx.fillStyle = '#475569';
        ctx.fillRect(156, 0, 2, podY);
        ctx.fillRect(162, 0, 2, podY);
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(142, podY, 36, 30);
        ctx.fillStyle = '#F59E0B';
        ctx.fillRect(144, podY + 2, 32, 4);
        ctx.fillStyle = pulse > 0 ? '#EF4444' : '#7F1D1D';
        ctx.fillRect(144, podY + 24, 4, 3);
        ctx.fillRect(172, podY + 24, 4, 3);
        ctx.fillStyle = '#38BDF8';
        ctx.fillRect(150, podY + 10, 20, 8);
        // Thruster exhaust flickering beneath pod
        const flameH = 12 + (tick % 5) * 3;
        ctx.fillStyle = '#F97316';
        ctx.fillRect(152, podY + 30, 16, flameH);
        ctx.fillStyle = '#FEF08A';
        ctx.fillRect(156, podY + 30, 8, Math.max(4, flameH - 5));
      } else if (scene === 'BIO_SPORES') {
        // Dark ribbed fungal pockets breathing in the stone
        for (let i = 0; i < 6; i++) {
          const cx = 62 + i * 38;
          const cy = 86 + (i % 2) * 18;
          const rad = 11 + Math.round(Math.sin(tick * 0.1 + i) * 3);
          ctx.fillStyle = '#064E3B';
          ctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
          ctx.fillStyle = '#10B981';
          ctx.fillRect(cx - rad + 4, cy - rad + 4, rad * 2 - 8, rad * 2 - 8);
          ctx.fillStyle = pulse > 0 ? '#A7F3D0' : '#34D399';
          ctx.fillRect(cx - 3, cy - 3, 6, 6);
        }
        // Horizontal sonar sweep trace
        const scanX = (tick * 4) % W;
        ctx.fillStyle = 'rgba(74, 222, 128, 0.16)';
        ctx.fillRect(scanX, 0, 12, H);
      } else if (scene === 'BLACK_BOX') {
        // Half-buried busted Exo-Rig helm + pulsing SOS Morse rings
        ctx.fillStyle = '#1F2937';
        ctx.fillRect(50, 92, 220, 48);
        ctx.fillStyle = '#334155';
        ctx.fillRect(136, 70, 44, 34);
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(144, 78, 28, 12);
        // Cracked visor flicker
        ctx.fillStyle = tick % 14 < 3 ? '#F43F5E' : '#881337';
        ctx.fillRect(148, 82, 14, 4);
        // Expanding radio distress rings
        for (let r = 0; r < 3; r++) {
          const rad = ((tick * 2 + r * 26) % 78) + 8;
          ctx.strokeStyle = `rgba(244, 63, 94, ${Math.max(0, 1 - rad / 82) * 0.65})`;
          ctx.lineWidth = 1.5;
          ctx.strokeRect(158 - rad, 84 - rad * 0.55, rad * 2, rad * 1.1);
        }
      } else if (scene === 'CRYO_VAULT') {
        // Heavy containment bulkhead + frozen silhouette from 1974 inside ice slab
        ctx.fillStyle = '#0F2942';
        ctx.fillRect(110, 18, 100, 104);
        ctx.fillStyle = '#1E3A5F';
        ctx.fillRect(120, 26, 80, 88);
        // Frozen antique helmet inside glass
        ctx.fillStyle = '#64748B';
        ctx.fillRect(146, 46, 28, 32);
        ctx.fillStyle = '#0284C7';
        ctx.fillRect(150, 56, 20, 10);
        // Sweep scanner beam
        const beamY = 26 + ((tick * 2) % 88);
        ctx.fillStyle = 'rgba(103, 232, 249, 0.45)';
        ctx.fillRect(118, beamY, 84, 3);
        // Crimson security light
        ctx.fillStyle = pulse > 0 ? '#EF4444' : '#450A0A';
        ctx.fillRect(92, 20, 8, 8);
        ctx.fillRect(220, 20, 8, 8);
      } else if (scene === 'MAGMA_FORGE') {
        // Rising heat & hydraulic pistons pounding basalt anvil
        const pistonDrop = Math.abs(Math.sin(tick * 0.08)) * 32;
        ctx.fillStyle = '#451A03';
        ctx.fillRect(0, 112, W, 28);
        ctx.fillStyle = '#EA580C';
        ctx.fillRect(36, 118, W - 72, 10);
        ctx.fillStyle = '#FEF08A';
        ctx.fillRect(72, 121, W - 144, 3);
        // Twin pistons
        ctx.fillStyle = '#334155';
        ctx.fillRect(88, 0, 28, 36 + Math.round(pistonDrop));
        ctx.fillRect(W - 116, 0, 28, 36 + Math.round(32 - pistonDrop));
        ctx.fillStyle = '#F97316';
        ctx.fillRect(86, 32 + Math.round(pistonDrop), 32, 6);
        ctx.fillRect(W - 118, 32 + Math.round(32 - pistonDrop), 32, 6);
      } else if (scene === 'PENDULUM_ABYSS') {
        // Giant swinging blade pendulum across ribbed abyss
        const angle = Math.sin(tick * 0.055) * 0.65;
        const px = 160 + Math.sin(angle) * 76;
        const py = 10 + Math.cos(angle) * 84;
        ctx.strokeStyle = '#64748B';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(160, 0);
        ctx.lineTo(px, py);
        ctx.stroke();
        ctx.fillStyle = '#E11D48';
        ctx.fillRect(px - 14, py - 8, 28, 16);
        ctx.fillStyle = '#FFF1F2';
        ctx.fillRect(px - 6, py - 3, 12, 6);
      } else if (scene === 'ALABASTER_CHOIR') {
        // Monumental curved alabaster pillars & levitating obsidian shards
        ctx.fillStyle = '#E2E8F0';
        for (let i = 0; i < 4; i++) {
          ctx.fillRect(58 + i * 62, 14, 10, 112);
          ctx.fillStyle = '#94A3B8';
          ctx.fillRect(68 + i * 62, 14, 4, 112);
          ctx.fillStyle = '#E2E8F0';
        }
        for (let s = 0; s < 5; s++) {
          const sx = 64 + s * 48;
          const sy = 56 + Math.round(Math.sin(tick * 0.08 + s) * 10);
          ctx.fillStyle = '#09090B';
          ctx.fillRect(sx - 5, sy - 10, 10, 20);
          ctx.fillStyle = accentColor;
          ctx.fillRect(sx - 2, sy - 5, 4, 10);
        }
      } else {
        // CHRONOLITH_ZERO: Concentric rotating time-lock rings & dark core pupil
        const cx = 160;
        const cy = 70;
        for (let ring = 0; ring < 4; ring++) {
          const rad = 18 + ring * 13;
          ctx.strokeStyle = ring % 2 === 0 ? '#F472B6' : '#FACC15';
          ctx.lineWidth = 2;
          const start = tick * (0.04 * (ring % 2 === 0 ? 1 : -1)) + ring;
          ctx.beginPath();
          ctx.arc(cx, cy, rad, start, start + Math.PI * 1.45);
          ctx.stroke();
        }
        ctx.fillStyle = '#000000';
        ctx.fillRect(cx - 8, cy - 8, 16, 16);
        ctx.fillStyle = pulse > 0 ? '#FFFFFF' : '#F472B6';
        ctx.fillRect(cx - 2, cy - 2, 4, 4);
      }

      // Drifting foreground dust / embers / ash motes
      for (const m of motes) {
        m.x = (m.x + m.vx + W) % W;
        m.y = (m.y + m.vy + H) % H;
        ctx.fillStyle =
          scene === 'MAGMA_FORGE'
            ? '#FB923C'
            : scene === 'BIO_SPORES'
              ? '#6EE7B7'
              : scene === 'CRYO_VAULT'
                ? '#BAE6FD'
                : 'rgba(226, 232, 240, 0.55)';
        ctx.fillRect(Math.round(m.x), Math.round(m.y), m.size, m.size);
      }

      // Crisp phosphor CRT scanlines & frame stamp
      ctx.fillStyle = 'rgba(0, 0, 0, 0.24)';
      for (let y = 0; y < H; y += 3) {
        ctx.fillRect(0, y, W, 1);
      }
      ctx.fillStyle = 'rgba(0, 0, 0, 0.48)';
      ctx.fillRect(0, H - 14, W, 14);
      ctx.fillStyle = accentColor;
      ctx.fillRect(6, H - 9, 4, 4);
      ctx.font = 'bold 8px monospace';
      ctx.fillStyle = '#94A3B8';
      ctx.fillText(`TELEMETRÍA · CAP. 0${Math.max(1, chapter)} · POZO 09`, 14, H - 4);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [speaker, chapter, storyId, accentColor]);

  return (
    <canvas
      ref={canvasRef}
      width={320}
      height={140}
      className={`w-full h-auto block rounded-lg border border-white/15 bg-black shadow-inner ${className}`}
      style={{ imageRendering: 'pixelated' }}
    />
  );
};


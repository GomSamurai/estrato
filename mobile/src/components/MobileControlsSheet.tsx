import React, { useState } from 'react';
import { MoveVertical, Settings, Sparkles, Volume2, X } from 'lucide-react';
import {
  GEMINI_MODEL_PRESETS,
  GeminiAiConfig,
  loadGeminiConfig,
  saveGeminiConfig,
  testGeminiConnection,
} from '../../../src/services/geminiAi';
import { soundEngine } from '../../../src/engine/audio';
import {
  clampCameraAnchorY,
  DEFAULT_MOBILE_CAMERA_ANCHOR_Y,
  MAX_CAMERA_ANCHOR_Y,
  MIN_CAMERA_ANCHOR_Y,
} from '../../../src/engine/renderer';
import { TouchControlMode, VisualSettings } from '../../../src/types/game';
import { triggerHaptic } from '../haptics';

interface MobileControlsSheetProps {
  visualSettings: VisualSettings;
  onUpdateVisualSettings: (next: VisualSettings) => void;
  hapticsEnabled: boolean;
  onToggleHaptics: (enabled: boolean) => void;
  onClose: () => void;
}

export const MobileControlsSheet: React.FC<MobileControlsSheetProps> = ({
  visualSettings,
  onUpdateVisualSettings,
  hapticsEnabled,
  onToggleHaptics,
  onClose,
}) => {
  const touchMode: TouchControlMode = visualSettings.touchControlMode === 'HYBRID' ? 'HYBRID' : 'GESTURES';
  const swipeDownDrill = visualSettings.swipeDownDrill !== false;
  const [geminiCfg, setGeminiCfg] = useState<GeminiAiConfig>(() => loadGeminiConfig());
  const [geminiStatus, setGeminiStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [geminiTesting, setGeminiTesting] = useState(false);
  const [detectedModels, setDetectedModels] = useState<string[]>([]);

  const updateGemini = (patch: Partial<GeminiAiConfig>) => {
    setGeminiCfg(saveGeminiConfig(patch));
    setGeminiStatus(null);
  };

  const setTouchMode = (mode: TouchControlMode) => {
    soundEngine.init();
    soundEngine.playUiClick();
    triggerHaptic(12, hapticsEnabled);
    onUpdateVisualSettings({ ...visualSettings, touchControlMode: mode });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#08090D]/90 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="pixel-panel w-full max-w-lg max-h-[88dvh] flex flex-col bg-[#12131A] safe-pb overflow-hidden">
        <div className="px-4 py-3 border-b-2 border-[#262834] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <Settings className="w-4 h-4 text-[#38BDF8]" />
            <h2 className="font-display text-xl font-bold text-white">Ajustes y Controles</h2>
          </div>
          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick();
              onClose();
            }}
            aria-label="Cerrar ajustes"
            className="pixel-btn p-2 text-[#A1A1AA] hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
          {/* Touch Control Mode Selector (Gestures Primary vs Hybrid) */}
          <div className="space-y-2.5">
            <div className="font-pixel text-[10px] text-[#FACC15]">ESTILO DE CONTROL TÁCTIL</div>

            <button
              type="button"
              onClick={() => setTouchMode('GESTURES')}
              className={`w-full p-3.5 text-left border-2 space-y-1 cursor-pointer ${
                touchMode === 'GESTURES' ? 'border-[#FACC15] bg-[#1E1A0E]' : 'border-[#2B2D38] bg-[#14151C]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-display text-lg font-bold text-white">
                  Modo Gestual · Principal (Recomendado)
                </span>
                {touchMode === 'GESTURES' && (
                  <span className="pixel-badge border-[#FACC15] text-[#FACC15]">ACTIVO</span>
                )}
              </div>
              <p className="text-xs text-[#D4D4D8] leading-relaxed">
                Máxima visibilidad vertical sin barra inferior: toca brevemente a izquierda/derecha (o sobre el piloto)
                para <strong>girar/apuntar sin moverte</strong>; mantén (~0,2s) sobre el piloto y arrastra para apuntar
                con precisión; <strong>doble tap</strong> a izquierda o derecha del piloto para <strong>Dash</strong>;
                desliza lateral para caminar, tap en bloque para picar y arrastra bloque para permutar.
              </p>
            </button>

            <button
              type="button"
              onClick={() => setTouchMode('HYBRID')}
              className={`w-full p-3.5 text-left border-2 space-y-1 cursor-pointer ${
                touchMode === 'HYBRID' ? 'border-[#38BDF8] bg-[#0F1B26]' : 'border-[#2B2D38] bg-[#14151C]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-display text-lg font-bold text-white">
                  Modo Híbrido Pulgar · Barra Inferior
                </span>
                {touchMode === 'HYBRID' && (
                  <span className="pixel-badge border-[#38BDF8] text-[#38BDF8]">ACTIVO</span>
                )}
              </div>
              <p className="text-xs text-[#D4D4D8] leading-relaxed">
                Franja inferior ergonómica con <strong>slider suave para el pulgar izquierdo</strong> (mover lados,
                arriba para escalar y abajo para Slam) + botones grandes de <strong>DASH / FRENO</strong> y{' '}
                <strong>PICAR</strong>, más gestos directos sobre cualquier bloque del pozo.
              </p>
            </button>
          </div>

          {/* Toggleable Swipe-Down Block-by-Block Drill */}
          <div className="pixel-panel p-3.5 bg-[#101117] space-y-2">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="font-pixel text-[10px] text-[#FB923C]">DESLIZAR ↓ PARA PICAR BLOQUE A BLOQUE</div>
                <p className="text-xs text-[#A1A1AA] mt-0.5 leading-snug">
                  Arrastra el dedo hacia abajo por la pantalla para perforar cada bloque bajo tus pies. En el aire
                  mantiene el Slam.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  soundEngine.init();
                  soundEngine.playUiClick();
                  triggerHaptic(12, hapticsEnabled);
                  onUpdateVisualSettings({ ...visualSettings, swipeDownDrill: !swipeDownDrill });
                }}
                className={`pixel-btn px-3 py-2 font-pixel text-[10px] shrink-0 cursor-pointer ${
                  swipeDownDrill ? 'border-[#F97316] bg-[#21130C] text-[#FDBA74]' : 'text-[#A1A1AA]'
                }`}
              >
                {swipeDownDrill ? 'ACTIVADO' : 'DESACT.'}
              </button>
            </div>
          </div>

          {/* Direct Pozo Gestures */}
          <div className="pixel-panel p-3 bg-[#0D0E14] space-y-1.5 text-[11px] font-mono">
            <div className="font-pixel text-[9px] text-[#38BDF8]">EN EL POZO (SIEMPRE ACTIVOS)</div>
            <div className="flex justify-between">
              <span className="text-[#A1A1AA]">Tap bloque / arrastrar ↓</span>
              <span className="text-white">Perforar</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#A1A1AA]">Arrastrar bloque (izq/der)</span>
              <span className="text-[#38BDF8]">Permutar / Parry</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#A1A1AA]">Tap bloque en ignición</span>
              <span className="text-[#FB923C]">Detonar ya</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#A1A1AA]">Tap izq/der o mantener en piloto</span>
              <span className="text-[#FACC15]">Girar/Apuntar sin moverse</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#A1A1AA]">Doble tap izq/der del piloto</span>
              <span className="text-[#38BDF8]">Dash direccional</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#A1A1AA]">⛓ GARFIO + tocar bloque y deslizar sin soltar</span>
              <span className="text-[#38BDF8] text-right">Hacia piloto: Atraer · Hacia bloque/↑: Subir o ir delante</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#A1A1AA]">Mantener 0,25s en bloque + deslizar</span>
              <span className="text-[#FACC15] text-right">Garfio directo sin botón</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#A1A1AA]">Deslizar ↑ al contacto exacto (1 bloque)</span>
              <span className="text-[#F43F5E] text-right">Parry aéreo (2+ apilados = letal)</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#A1A1AA]">Deslizar ↑ junto a pared</span>
              <span className="text-[#A3E635]">Escalar con pitones</span>
            </div>
          </div>

          {/* Camera Vertical Action-Zone Slider */}
          {(() => {
            const anchorVal = clampCameraAnchorY(
              visualSettings.cameraAnchorY,
              DEFAULT_MOBILE_CAMERA_ANCHOR_Y
            );
            const anchorPct = Math.round(anchorVal * 100);
            const zoneBadge =
              anchorPct <= 48 ? 'ALTO · MÁS VISIÓN' : anchorPct <= 63 ? 'PULGARES · ÓPTIMO' : 'BAJO · ALCANCE MÁX';
            return (
              <div className="pixel-panel p-3.5 space-y-2.5 bg-[#101117]">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-pixel text-[10px] text-[#FACC15]">
                    <MoveVertical className="w-3.5 h-3.5 text-[#38BDF8]" />
                    ZONA DE ACCIÓN (CÁMARA)
                  </div>
                  <span className="pixel-badge border-[#38BDF8] text-[#38BDF8] tabular-nums">
                    {anchorPct}% · {zoneBadge}
                  </span>
                </div>

                <div className="flex items-center gap-3">
                  {/* Miniature phone-screen vertical action preview */}
                  <div className="relative w-11 h-20 border-2 border-[#38BDF8]/50 bg-[#090B10] shrink-0 overflow-hidden">
                    <div className="h-2.5 bg-[#1B1F2B] border-b border-[#2D3347]" />
                    <div
                      className="absolute inset-x-0.5 h-0.5 bg-[#FACC15]/80 transition-all"
                      style={{ top: `${anchorPct}%` }}
                    />
                    <div
                      className="absolute left-1/2 -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 bg-[#EE4E34] border border-white transition-all"
                      style={{ top: `${anchorPct}%` }}
                    />
                    <div className="absolute inset-x-0 bottom-0 h-2 bg-[#161923] border-t border-[#262B3A]" />
                  </div>

                  <div className="flex-1 space-y-2">
                    <div className="flex items-center gap-2 font-mono text-[11px]">
                      <span className="text-[#8E92A4]">Arriba</span>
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
                        className="flex-1 accent-[#FACC15]"
                      />
                      <span className="text-[#8E92A4]">Abajo</span>
                    </div>
                    <p className="text-[11px] text-[#A1A1AA] leading-snug">
                      Bájala para alcanzar bloques cómodamente con los pulgares · Súbela para anticipar más filas abajo.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { label: 'Arriba (42%)', val: 0.42 },
                    { label: 'Pulgares (60%)', val: 0.60 },
                    { label: 'Bajo (68%)', val: 0.68 },
                  ].map((preset) => {
                    const active = Math.abs(anchorPct - Math.round(preset.val * 100)) <= 1;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          soundEngine.init();
                          soundEngine.playUiClick();
                          triggerHaptic(10, hapticsEnabled);
                          onUpdateVisualSettings({ ...visualSettings, cameraAnchorY: preset.val });
                        }}
                        className={`py-1.5 px-1.5 border font-pixel text-[9px] cursor-pointer ${
                          active
                            ? 'border-[#FACC15] bg-[#1E1A0E] text-[#FACC15]'
                            : 'border-[#2B2D38] bg-[#14151C] text-[#D4D4D8]'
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

          {/* Audio, Haptics & Visuals */}
          <div className="pixel-panel p-3.5 space-y-3 bg-[#101117]">
            <div className="flex items-center gap-1.5 font-pixel text-[10px] text-[#8E92A4]">
              <Volume2 className="w-3.5 h-3.5 text-[#FACC15]" />
              AUDIO, HÁPTICA Y PANTALLA
            </div>

            <div className="space-y-2.5 text-xs font-mono">
              <div className="flex items-center justify-between gap-3">
                <span className="text-[#A1A1AA] w-16 shrink-0">Música</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round((visualSettings.musicVolume ?? 0.78) * 100)}
                  onChange={(e) =>
                    onUpdateVisualSettings({
                      ...visualSettings,
                      musicVolume: Number(e.target.value) / 100,
                    })
                  }
                  className="flex-1 accent-[#FACC15]"
                />
                <span className="text-white w-9 text-right tabular-nums">
                  {Math.round((visualSettings.musicVolume ?? 0.78) * 100)}%
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-[#A1A1AA] w-16 shrink-0">Efectos</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round((visualSettings.sfxVolume ?? 0.9) * 100)}
                  onChange={(e) =>
                    onUpdateVisualSettings({
                      ...visualSettings,
                      sfxVolume: Number(e.target.value) / 100,
                    })
                  }
                  className="flex-1 accent-[#38BDF8]"
                />
                <span className="text-white w-9 text-right tabular-nums">
                  {Math.round((visualSettings.sfxVolume ?? 0.9) * 100)}%
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  const next = !hapticsEnabled;
                  onToggleHaptics(next);
                  triggerHaptic(18, next);
                }}
                className="pixel-btn py-2 px-2 font-pixel text-[9px] text-white cursor-pointer"
              >
                VIBRAR: {hapticsEnabled ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const order: Array<VisualSettings['crtMode']> = ['SUBTLE', 'ARCADE', 'OFF'];
                  const next = order[(order.indexOf(visualSettings.crtMode) + 1) % order.length];
                  onUpdateVisualSettings({ ...visualSettings, crtMode: next });
                }}
                className="pixel-btn py-2 px-2 font-pixel text-[9px] text-white cursor-pointer"
              >
                CRT: {visualSettings.crtMode === 'SUBTLE' ? 'SUTIL' : visualSettings.crtMode}
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateVisualSettings({ ...visualSettings, pixelGlow: !visualSettings.pixelGlow })
                }
                className="pixel-btn py-2 px-2 font-pixel text-[9px] text-white cursor-pointer"
              >
                LUZ: {visualSettings.pixelGlow ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateVisualSettings({
                    ...visualSettings,
                    screenShake: visualSettings.screenShake > 0 ? 0 : 1,
                  })
                }
                className="pixel-btn py-2 px-2 font-pixel text-[9px] text-white cursor-pointer"
              >
                SHAKE: {visualSettings.screenShake > 0 ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateVisualSettings({
                    ...visualSettings,
                    cinematicSlowMo: visualSettings.cinematicSlowMo === false,
                  })
                }
                className="pixel-btn py-2 px-2 font-pixel text-[9px] text-white cursor-pointer col-span-2"
              >
                CÁMARA LENTA: {visualSettings.cinematicSlowMo !== false ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateVisualSettings({
                    ...visualSettings,
                    fluidParticles: visualSettings.fluidParticles === false,
                  })
                }
                className="pixel-btn py-2 px-2 font-pixel text-[9px] text-white cursor-pointer col-span-2"
              >
                FLUIDOS FX: {visualSettings.fluidParticles !== false ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateVisualSettings({ ...visualSettings, skipIntro: !visualSettings.skipIntro })
                }
                className="pixel-btn py-2 px-2 font-pixel text-[9px] text-white cursor-pointer col-span-2 sm:col-span-4"
              >
                INTRO AL INICIAR: {visualSettings.skipIntro ? 'OFF' : 'ON'}
              </button>
            </div>
          </div>

          {/* Optional Gemini AI Layer */}
          <div className="pixel-panel p-3.5 space-y-2.5 bg-[#101117] border-[#7C3AED]/50">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-pixel text-[10px] text-[#C084FC]">
                <Sparkles className="w-3.5 h-3.5" />
                IA GEMINI (OPCIONAL)
              </div>
              <button
                type="button"
                onClick={() => updateGemini({ enabled: !geminiCfg.enabled })}
                className={`pixel-btn px-2 py-1 font-pixel text-[8px] ${
                  geminiCfg.enabled ? 'border-[#A3E635] text-[#A3E635]' : 'text-[#71717A]'
                }`}
              >
                {geminiCfg.enabled ? 'ACTIVA' : 'OFF'}
              </button>
            </div>
            <p className="font-mono text-[10px] text-[#A1A1AA]">
              Solo local en tu móvil. Sin clave o red funciona 100% offline.
            </p>
            <div className="flex gap-1.5">
              <input
                type="password"
                value={geminiCfg.apiKey}
                onChange={(e) => updateGemini({ apiKey: e.target.value })}
                placeholder="API Key Gemini (AIza...)"
                className="w-full px-2 py-1.5 bg-[#09090B] border border-[#2B2D38] text-[11px] font-mono text-white outline-none"
              />
              {geminiCfg.apiKey && (
                <button
                  type="button"
                  onClick={() => updateGemini({ apiKey: '', enabled: false })}
                  className="pixel-btn px-2 py-1 font-pixel text-[8px] text-[#F43F5E] shrink-0"
                >
                  BORRAR
                </button>
              )}
            </div>
            <input
              type="text"
              value={geminiCfg.proxyUrl}
              onChange={(e) => updateGemini({ proxyUrl: e.target.value })}
              placeholder="Proxy opcional (ej: https://.../api/gemini)"
              className="w-full px-2 py-1.5 bg-[#09090B] border border-[#2B2D38] text-[11px] font-mono text-white outline-none"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                <select
                  value={geminiCfg.model}
                  onChange={(e) => {
                    soundEngine.playUiClick();
                    updateGemini({ model: e.target.value });
                  }}
                  className="w-full max-w-[190px] px-2 py-1 bg-[#09090B] border border-[#2B2D38] font-mono text-[10px] text-[#38BDF8] outline-none"
                >
                  {Array.from(
                    new Set([
                      'auto',
                      ...detectedModels,
                      ...GEMINI_MODEL_PRESETS.filter((m) => m !== 'auto'),
                      ...(geminiCfg.model && geminiCfg.model !== 'auto' ? [geminiCfg.model] : []),
                    ])
                  ).map((m) => (
                    <option key={m} value={m}>
                      {m === 'auto' ? 'AUTO (detectar)' : m}
                    </option>
                  ))}
                </select>
                {geminiCfg.model === 'auto' && geminiCfg.resolvedModel && (
                  <span className="font-mono text-[9px] text-[#A3E635] truncate">
                    {geminiCfg.resolvedModel}
                  </span>
                )}
              </div>
              <button
                type="button"
                disabled={geminiTesting}
                onClick={async () => {
                  setGeminiTesting(true);
                  const res = await testGeminiConnection(geminiCfg);
                  if (res.availableModels && res.availableModels.length > 0) {
                    setDetectedModels(res.availableModels);
                  }
                  setGeminiCfg(loadGeminiConfig());
                  setGeminiStatus({ ok: res.ok, message: res.message });
                  setGeminiTesting(false);
                }}
                className="pixel-btn px-2.5 py-1 border border-[#C084FC] font-pixel text-[8px] text-[#C084FC] disabled:opacity-50 shrink-0"
              >
                {geminiTesting ? 'PROBANDO...' : 'PROBAR'}
              </button>
            </div>
            {geminiStatus && (
              <div className={`font-mono text-[10px] ${geminiStatus.ok ? 'text-[#A3E635]' : 'text-[#FB7185]'}`}>
                {geminiStatus.message}
              </div>
            )}
          </div>
        </div>

        <div className="p-3.5 border-t-2 border-[#262834] bg-[#0D0E14] shrink-0">
          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick();
              onClose();
            }}
            className="pixel-btn-primary w-full py-3 font-pixel text-xs font-bold text-white cursor-pointer"
          >
            Guardar y Volver
          </button>
        </div>
      </div>
    </div>
  );
};


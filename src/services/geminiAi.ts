import { generateRandomSeedCode } from '../engine/rng';
import { RunSummary } from '../types/game';

export type GeminiModelId = 'gemini-2.5-flash' | 'gemini-2.5-flash-lite';

export interface GeminiAiConfig {
  enabled: boolean;
  apiKey: string;
  proxyUrl: string;
  model: GeminiModelId;
}

export interface StratumVoiceContext {
  depth: number;
  stratumName: string;
  chassisName: string;
  oxygenPct: number;
  submerged: boolean;
  styleRank: string;
  causeHint?: string;
}

export interface StratumVoiceTransmission {
  speakerName: string;
  text: string;
  fromAi: boolean;
}

export interface PostRunDebrief {
  missionTitle: string;
  diagnosis: string;
  nextTip: string;
  suggestedSeed: string;
  fromAi: boolean;
}

const GEMINI_STORAGE_KEY = 'estrato_gemini_config_v1';

const DEFAULT_GEMINI_CONFIG: GeminiAiConfig = {
  enabled: false,
  apiKey: '',
  proxyUrl: '',
  model: 'gemini-2.5-flash',
};

function sanitizeConfig(raw: Partial<GeminiAiConfig> | null | undefined): GeminiAiConfig {
  const model: GeminiModelId =
    raw?.model === 'gemini-2.5-flash-lite' ? 'gemini-2.5-flash-lite' : 'gemini-2.5-flash';
  return {
    enabled: Boolean(raw?.enabled),
    apiKey: typeof raw?.apiKey === 'string' ? raw.apiKey.trim() : '',
    proxyUrl: typeof raw?.proxyUrl === 'string' ? raw.proxyUrl.trim() : '',
    model,
  };
}

export function loadGeminiConfig(): GeminiAiConfig {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_GEMINI_CONFIG };
    const raw = localStorage.getItem(GEMINI_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_GEMINI_CONFIG };
    return sanitizeConfig(JSON.parse(raw) as Partial<GeminiAiConfig>);
  } catch {
    return { ...DEFAULT_GEMINI_CONFIG };
  }
}

export function saveGeminiConfig(cfg: Partial<GeminiAiConfig>): GeminiAiConfig {
  const merged = sanitizeConfig({ ...loadGeminiConfig(), ...cfg });
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(GEMINI_STORAGE_KEY, JSON.stringify(merged));
    }
  } catch {
    // Ignore storage quota / headless errors
  }
  return merged;
}

export function isGeminiActive(cfg: GeminiAiConfig = loadGeminiConfig()): boolean {
  return Boolean(cfg.enabled && (cfg.apiKey.length >= 10 || cfg.proxyUrl.length > 0));
}

function stripMarkdownJson(rawText: string): string {
  const trimmed = rawText.trim();
  if (trimmed.startsWith('```')) {
    return trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  return trimmed;
}

async function callGeminiJson<T>(
  prompt: string,
  cfg: GeminiAiConfig = loadGeminiConfig(),
  timeoutMs = 8000
): Promise<T | null> {
  if (!isGeminiActive(cfg)) return null;
  if (typeof fetch === 'undefined') return null;

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer =
    controller !== null ? setTimeout(() => controller.abort(), Math.max(1500, timeoutMs)) : null;

  try {
    let response: Response;
    if (cfg.proxyUrl) {
      response = await fetch(cfg.proxyUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: cfg.model, prompt }),
        signal: controller?.signal,
      });
    } else {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${cfg.model}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
      response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.75,
            maxOutputTokens: 280,
          },
        }),
        signal: controller?.signal,
      });
    }

    if (!response.ok) return null;
    const payload = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      text?: string;
    };
    const rawText =
      payload?.candidates?.[0]?.content?.parts?.[0]?.text ?? payload?.text ?? '';
    if (!rawText) return null;
    return JSON.parse(stripMarkdownJson(rawText)) as T;
  } catch {
    return null;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

export async function testGeminiConnection(
  cfg: GeminiAiConfig = loadGeminiConfig()
): Promise<{ ok: boolean; message: string }> {
  if (!cfg.apiKey && !cfg.proxyUrl) {
    return { ok: false, message: 'Introduce una API Key de Gemini o URL de proxy primero.' };
  }
  const forcedCfg: GeminiAiConfig = { ...cfg, enabled: true };
  const res = await callGeminiJson<{ ping?: string }>(
    'Responde exclusivamente en JSON con {"ping":"ESTRATO_OK"}.',
    forcedCfg,
    7000
  );
  if (res && typeof res.ping === 'string') {
    return { ok: true, message: `Conexión verificada (${cfg.model}).` };
  }
  return {
    ok: false,
    message: 'No se pudo conectar con Gemini (revisa clave, modelo o conexión). El modo offline sigue activo.',
  };
}

function buildOfflineVoiceTransmission(ctx: StratumVoiceContext): StratumVoiceTransmission {
  if (ctx.submerged) {
    return {
      speakerName: 'VOZ DEL ESTRATO',
      text: `Nivel hídrico crítico a -${ctx.depth}m. El casco ${ctx.chassisName} pierde estanqueidad: busca bolsa de aire o asciende con garfio.`,
      fromAi: false,
    };
  }
  if (ctx.oxygenPct <= 25) {
    return {
      speakerName: 'ARCHIVO CENTRAL',
      text: `Reserva de O₂ al ${ctx.oxygenPct}% en ${ctx.stratumName}. Arma y detona una veta limpia antes de perforar escoria ciega.`,
      fromAi: false,
    };
  }
  if (ctx.depth >= 600) {
    return {
      speakerName: 'VOZ DEL ESTRATO',
      text: `-${ctx.depth}m cruzados (${ctx.stratumName}). La roca ya recuerda cada corte: conserva tu estamina de garfio.`,
      fromAi: false,
    };
  }
  if (ctx.depth >= 350) {
    return {
      speakerName: 'ARCHIVO CENTRAL',
      text: `Umbral de -350m superado con rango ${ctx.styleRank}. A partir de aquí ningún derrumbe perdona errores de ruta.`,
      fromAi: false,
    };
  }
  return {
    speakerName: 'VOZ DEL ESTRATO',
    text: `Cota -${ctx.depth}m en ${ctx.stratumName}. La veta reactiva espera ignición táctica; el pozo empieza a cerrar sus galerías.`,
    fromAi: false,
  };
}

export async function generateStratumVoiceTransmission(
  ctx: StratumVoiceContext,
  cfg: GeminiAiConfig = loadGeminiConfig()
): Promise<StratumVoiceTransmission> {
  const fallback = buildOfflineVoiceTransmission(ctx);
  if (!isGeminiActive(cfg)) return fallback;

  const prompt = [
    'Eres la IA narrativa táctica de ESTRATO, un videojuego subterráneo oscuro, exigente y geológico.',
    `Telemetría actual: cota=-${ctx.depth}m, estrato="${ctx.stratumName}", chasis="${ctx.chassisName}", oxígeno=${ctx.oxygenPct}%, sumergido=${ctx.submerged ? 'sí' : 'no'}, rangoEstilo=${ctx.styleRank}${ctx.causeHint ? `, estado="${ctx.causeHint}"` : ''}.`,
    'Escribe una única transmisión breve de radio subterránea en español (máximo 140 caracteres en text, tono adulto, tenso y técnico).',
    'Responde en JSON exacto: {"speakerName":"VOZ DEL ESTRATO"|"ARCHIVO CENTRAL","text":"..."}',
  ].join('\n');

  const ai = await callGeminiJson<{ speakerName?: string; text?: string }>(prompt, cfg, 6000);
  if (ai?.text && typeof ai.text === 'string' && ai.text.trim().length > 4) {
    return {
      speakerName: ai.speakerName?.trim() || 'VOZ DEL ESTRATO',
      text: ai.text.trim().slice(0, 175),
      fromAi: true,
    };
  }
  return fallback;
}

function buildOfflinePostRunDebrief(summary: RunSummary, bestDepth: number): PostRunDebrief {
  const suggestedSeed = generateRandomSeedCode();
  if (summary.victory) {
    return {
      missionTitle: 'EXPEDICIÓN SELLADA',
      diagnosis: `Descenso completado hasta -${summary.depthMeters}m con cadena máx ×${summary.maxChain} y ${summary.parries} parries cinéticos.`,
      nextTip: `Prueba ascensión superior o limpia cámaras tácticas con semilla ${suggestedSeed}.`,
      suggestedSeed,
      fromAi: false,
    };
  }

  let diagnosis = `Bajada truncada a -${summary.depthMeters}m (mejor marca: -${Math.max(bestDepth, summary.depthMeters)}m).`;
  let nextTip = 'Prepara vetas de 4+ bloques sin precipitar derrumbes y usa el garfio bidireccional para recolocar bloques.';
  let missionTitle = 'REVISIÓN DE CAJA NEGRA';

  if (summary.causeOfDeath === 'APLASTAMIENTO') {
    missionTitle = 'COLAPSO ESTRUCTURAL';
    diagnosis = `Aplastamiento a -${summary.depthMeters}m${summary.deathDetail ? ` (${summary.deathDetail})` : ''}. Vigila pilares de carga antes de picar bajo techo inestable.`;
    nextTip =
      summary.parries > 0
        ? 'Buen reflejo en parries; combina desvíos laterales con extracciones de garfio (arrastrar hacia ti).'
        : 'Antes de cavar en vertical, comprueba si hay grava o mena pesada encima y usa parry lateral (←/→) o salto en bloqueo.';
  } else if (summary.causeOfDeath === 'ASFIXIA') {
    missionTitle = 'RESERVA DE O₂ AGOTADA';
    diagnosis = `Asfixia a -${summary.depthMeters}m. Las vetas pequeñas ya no regalan oxígeno infinito ni limpian la pantalla solas.`;
    nextTip = 'Evita quedar sumergido en agua bajo techo, arma vetas de 6+ bloques y mejora Tanque + Traje Hidro.';
  } else if (summary.causeOfDeath === 'SINGULARIDAD') {
    missionTitle = 'BRECHA DE SINGULARIDAD';
    diagnosis = `El techo vivo del Estrato VI interceptó el descenso a -${summary.depthMeters}m.`;
    nextTip = 'Prioriza rutas rápidas en escoria con detonaciones quirúrgicas de grupos cargados.';
  }

  return {
    missionTitle,
    diagnosis,
    nextTip,
    suggestedSeed,
    fromAi: false,
  };
}

export async function generatePostRunDebrief(
  summary: RunSummary,
  bestDepth: number,
  cfg: GeminiAiConfig = loadGeminiConfig()
): Promise<PostRunDebrief> {
  const fallback = buildOfflinePostRunDebrief(summary, bestDepth);
  if (!isGeminiActive(cfg)) return fallback;

  const prompt = [
    'Eres el analista táctico de la Caja Negra de ESTRATO (juego subterráneo adulto y difícil donde las combinaciones detonan quirúrgicamente sin barrer la pantalla).',
    `Resumen de incursión: victoria=${summary.victory ? 'sí' : 'no'}, causa="${summary.causeOfDeath}"${summary.deathDetail ? ` (${summary.deathDetail})` : ''}, profundidad=-${summary.depthMeters}m, récord=-${bestDepth}m, duración=${summary.durationSeconds}s, cadenaMáx=${summary.maxChain}, parries=${summary.parries}, enemigosAbatidos=${summary.enemiesKilled || 0}, chasis="${summary.chassis}".`,
    'Genera un análisis breve, inmersivo y práctico en español.',
    'Responde en JSON exacto: {"missionTitle":"... (máx 35 chars)","diagnosis":"... (máx 170 chars)","nextTip":"... (máx 150 chars)"}',
  ].join('\n');

  const ai = await callGeminiJson<{
    missionTitle?: string;
    diagnosis?: string;
    nextTip?: string;
  }>(prompt, cfg, 7500);

  if (ai?.diagnosis && ai?.nextTip) {
    return {
      missionTitle: (ai.missionTitle || fallback.missionTitle).trim().slice(0, 42).toUpperCase(),
      diagnosis: ai.diagnosis.trim().slice(0, 210),
      nextTip: ai.nextTip.trim().slice(0, 180),
      suggestedSeed: fallback.suggestedSeed,
      fromAi: true,
    };
  }
  return fallback;
}


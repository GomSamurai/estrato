import { generateRandomSeedCode } from '../engine/rng';
import { RunSummary } from '../types/game';

export type GeminiModelId = string;

export const GEMINI_MODEL_PRESETS: readonly string[] = [
  'auto',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
];

const FALLBACK_MODEL_QUEUE: readonly string[] = [
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
];

const RETIRED_GEMINI_MODELS = new Set([
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash',
]);

const VALID_GEMINI_MODEL_RE = /^gemini-[a-z0-9._-]{2,64}$/i;
const INCOMPATIBLE_MODEL_RE =
  /(embedding|imagen|veo|tts|audio|live|aqa|robotics|computer-use|deep-research|transcribe|image|vision|bisect|gemma)/i;

export interface GeminiAiConfig {
  enabled: boolean;
  apiKey: string;
  proxyUrl: string;
  model: GeminiModelId;
  resolvedModel?: string;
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
  model: 'auto',
};

function sanitizeModelId(rawModel: unknown): GeminiModelId {
  const trimmed = typeof rawModel === 'string' ? rawModel.trim() : '';
  if (!trimmed || trimmed === 'auto' || RETIRED_GEMINI_MODELS.has(trimmed)) {
    return 'auto';
  }
  return VALID_GEMINI_MODEL_RE.test(trimmed) ? trimmed : 'auto';
}

function sanitizeConfig(raw: Partial<GeminiAiConfig> | null | undefined): GeminiAiConfig {
  const model = sanitizeModelId(raw?.model);
  const resolved =
    typeof raw?.resolvedModel === 'string' && VALID_GEMINI_MODEL_RE.test(raw.resolvedModel.trim())
      ? raw.resolvedModel.trim()
      : undefined;
  return {
    enabled: Boolean(raw?.enabled),
    apiKey: typeof raw?.apiKey === 'string' ? raw.apiKey.trim() : '',
    proxyUrl: typeof raw?.proxyUrl === 'string' ? raw.proxyUrl.trim() : '',
    model,
    ...(resolved ? { resolvedModel: resolved } : {}),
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
  const prev = loadGeminiConfig();
  const nextRaw: Partial<GeminiAiConfig> = { ...prev, ...cfg };
  if (cfg.apiKey !== undefined && cfg.apiKey.trim() !== prev.apiKey && cfg.resolvedModel === undefined) {
    delete nextRaw.resolvedModel;
  }
  if (cfg.model !== undefined && cfg.model.trim() !== prev.model && cfg.resolvedModel === undefined) {
    delete nextRaw.resolvedModel;
  }
  const merged = sanitizeConfig(nextRaw);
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

function scoreGeminiModel(id: string): number {
  const m = id.match(/gemini-(\d+)(?:\.(\d+))?/i);
  const major = m ? Number(m[1]) : 0;
  const minor = m && m[2] ? Number(m[2]) : 0;
  let score = major * 100 + minor * 10;
  if (/2\.0|2\.5/.test(id)) score -= 100;
  if (/flash/i.test(id)) score += 40;
  else if (/pro/i.test(id)) score += 10;
  if (/flash-lite/i.test(id)) score += 6;
  else if (/flash/i.test(id)) score += 10;
  if (/preview/i.test(id)) score -= 5;
  if (/exp/i.test(id)) score -= 12;
  return score;
}

export async function discoverAvailableGeminiModels(
  apiKey: string,
  timeoutMs = 6000
): Promise<{ models: string[]; error?: string }> {
  if (!apiKey || typeof fetch === 'undefined') {
    return { models: [] };
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer =
    controller !== null ? setTimeout(() => controller.abort(), Math.max(1500, timeoutMs)) : null;

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}&pageSize=100`,
      { signal: controller?.signal }
    );
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const errPayload = (await res.json()) as { error?: { message?: string } };
        if (errPayload?.error?.message) detail = `HTTP ${res.status}: ${errPayload.error.message}`;
      } catch {
        // Keep HTTP code
      }
      return { models: [], error: detail };
    }

    const payload = (await res.json()) as {
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
    };
    const filtered = (payload.models || [])
      .filter((entry) => {
        if (!entry.supportedGenerationMethods?.includes('generateContent')) return false;
        const id = (entry.name || '').replace(/^models\//, '');
        return VALID_GEMINI_MODEL_RE.test(id) && !INCOMPATIBLE_MODEL_RE.test(id);
      })
      .map((entry) => (entry.name || '').replace(/^models\//, ''))
      .sort((a, b) => scoreGeminiModel(b) - scoreGeminiModel(a));

    return { models: Array.from(new Set(filtered)) };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Error de red';
    return { models: [], error: msg };
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

interface GeminiCandidatePayload {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string; thought?: boolean }>;
    };
  }>;
  text?: string;
  resolvedModel?: string;
}

function extractJsonText(payload: GeminiCandidatePayload): string {
  const parts = payload?.candidates?.[0]?.content?.parts;
  let raw = '';
  if (Array.isArray(parts) && parts.length > 0) {
    const nonThought = parts
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text as string)
      .join('');
    raw =
      nonThought ||
      parts
        .filter((p) => typeof p.text === 'string')
        .map((p) => p.text as string)
        .join('');
  } else if (typeof payload?.text === 'string') {
    raw = payload.text;
  }

  let cleaned = raw.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }
  return cleaned;
}

function isModelUnavailableError(status: number, detail: string): boolean {
  if (status === 404) return true;
  return (
    status === 400 &&
    /not found|not supported|deprecated|no longer available|invalid.*model|retired/i.test(detail)
  );
}

type RequestOnceResult<T> =
  | { ok: true; data: T; modelUsed: string }
  | { ok: false; status: number; isModelError: boolean; errorDetail: string };

async function requestGeminiOnce<T>(
  modelId: string,
  prompt: string,
  cfg: GeminiAiConfig,
  timeoutMs: number
): Promise<RequestOnceResult<T>> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer =
    controller !== null ? setTimeout(() => controller.abort(), Math.max(1500, timeoutMs)) : null;

  try {
    let response: Response;
    if (cfg.proxyUrl) {
      response = await fetch(cfg.proxyUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: modelId || 'auto', prompt }),
        signal: controller?.signal,
      });
    } else {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
      response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.75,
            maxOutputTokens: 1024,
          },
        }),
        signal: controller?.signal,
      });
    }

    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      try {
        const errBody = (await response.json()) as { error?: { message?: string } | string };
        const msg = typeof errBody?.error === 'string' ? errBody.error : errBody?.error?.message;
        if (msg) detail = `HTTP ${response.status}: ${msg}`;
      } catch {
        // Keep HTTP code
      }
      return {
        ok: false,
        status: response.status,
        isModelError: isModelUnavailableError(response.status, detail),
        errorDetail: detail,
      };
    }

    const payload = (await response.json()) as GeminiCandidatePayload;
    const jsonStr = extractJsonText(payload);
    if (!jsonStr) {
      return {
        ok: false,
        status: 200,
        isModelError: false,
        errorDetail: 'Respuesta vacía de Gemini sin contenido JSON',
      };
    }
    const parsed = JSON.parse(jsonStr) as T;
    return {
      ok: true,
      data: parsed,
      modelUsed: payload.resolvedModel || modelId,
    };
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.name === 'AbortError'
          ? 'Tiempo de espera agotado'
          : err.message
        : 'Error de red o JSON inválido';
    return {
      ok: false,
      status: 0,
      isModelError: false,
      errorDetail: msg,
    };
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

export async function callGeminiJsonDetailed<T>(
  prompt: string,
  cfg: GeminiAiConfig = loadGeminiConfig(),
  timeoutMs = 8000
): Promise<{ ok: boolean; data: T | null; modelUsed?: string; availableModels?: string[]; errorDetail?: string }> {
  if (!isGeminiActive(cfg)) {
    return { ok: false, data: null, errorDetail: 'IA desactivada o sin API Key/Proxy' };
  }
  if (typeof fetch === 'undefined') {
    return { ok: false, data: null, errorDetail: 'Fetch no disponible en este entorno' };
  }

  if (cfg.proxyUrl) {
    const proxyRes = await requestGeminiOnce<T>(cfg.model || 'auto', prompt, cfg, timeoutMs);
    if (proxyRes.ok) {
      return { ok: true, data: proxyRes.data, modelUsed: proxyRes.modelUsed };
    }
    return { ok: false, data: null, errorDetail: proxyRes.errorDetail };
  }

  let availableModels: string[] | undefined;
  const tried = new Set<string>();
  const initialCandidate =
    cfg.model && cfg.model !== 'auto'
      ? cfg.model
      : cfg.resolvedModel && VALID_GEMINI_MODEL_RE.test(cfg.resolvedModel)
        ? cfg.resolvedModel
        : null;

  let lastError = 'No se pudo conectar con Gemini';

  if (initialCandidate) {
    tried.add(initialCandidate);
    const first = await requestGeminiOnce<T>(initialCandidate, prompt, cfg, timeoutMs);
    if (first.ok) {
      if (first.modelUsed !== cfg.resolvedModel && loadGeminiConfig().apiKey === cfg.apiKey) {
        saveGeminiConfig({ resolvedModel: first.modelUsed });
      }
      return { ok: true, data: first.data, modelUsed: first.modelUsed };
    }
    lastError = first.errorDetail;
    if (!first.isModelError) {
      return { ok: false, data: null, errorDetail: lastError };
    }
  }

  const disc = await discoverAvailableGeminiModels(cfg.apiKey, Math.min(5000, timeoutMs));
  if (disc.models.length > 0) {
    availableModels = disc.models;
  } else if (disc.error) {
    return { ok: false, data: null, errorDetail: disc.error };
  }

  const queue = [...(availableModels || []), ...FALLBACK_MODEL_QUEUE].filter((id) => !tried.has(id)).slice(0, 3);
  for (const candidate of queue) {
    tried.add(candidate);
    const attempt = await requestGeminiOnce<T>(candidate, prompt, cfg, timeoutMs);
    if (attempt.ok) {
      if (loadGeminiConfig().apiKey === cfg.apiKey) {
        saveGeminiConfig({ resolvedModel: attempt.modelUsed });
      }
      return {
        ok: true,
        data: attempt.data,
        modelUsed: attempt.modelUsed,
        availableModels,
      };
    }
    lastError = attempt.errorDetail;
    if (!attempt.isModelError) {
      return { ok: false, data: null, errorDetail: lastError, availableModels };
    }
  }

  return { ok: false, data: null, errorDetail: lastError, availableModels };
}

async function callGeminiJson<T>(
  prompt: string,
  cfg: GeminiAiConfig = loadGeminiConfig(),
  timeoutMs = 8000
): Promise<T | null> {
  const res = await callGeminiJsonDetailed<T>(prompt, cfg, timeoutMs);
  return res.ok ? res.data : null;
}

export async function testGeminiConnection(
  cfg: GeminiAiConfig = loadGeminiConfig()
): Promise<{ ok: boolean; message: string; resolvedModel?: string; availableModels?: string[] }> {
  if (!cfg.apiKey && !cfg.proxyUrl) {
    return { ok: false, message: 'Introduce una API Key de Gemini o URL de proxy primero.' };
  }

  let availableModels: string[] | undefined;
  if (!cfg.proxyUrl && cfg.apiKey) {
    const disc = await discoverAvailableGeminiModels(cfg.apiKey, 5000);
    if (disc.error) {
      return {
        ok: false,
        message: `Error Gemini (${disc.error}). El modo offline sigue activo.`,
      };
    }
    if (disc.models.length > 0) {
      availableModels = disc.models;
    }
  }

  const testModel =
    cfg.model === 'auto' && availableModels && availableModels.length > 0
      ? availableModels[0]
      : cfg.model;

  const forcedCfg: GeminiAiConfig = {
    ...cfg,
    enabled: true,
    model: testModel,
    resolvedModel: undefined,
  };

  const res = await callGeminiJsonDetailed<{ ping?: string }>(
    'Responde exclusivamente en JSON con {"ping":"ESTRATO_OK"}.',
    forcedCfg,
    7000
  );

  const mergedModels = res.availableModels || availableModels;

  if (res.ok && res.data && typeof res.data.ping === 'string') {
    const used = res.modelUsed || (mergedModels && mergedModels[0]) || cfg.model;
    saveGeminiConfig({
      apiKey: cfg.apiKey,
      proxyUrl: cfg.proxyUrl,
      model: cfg.model === 'auto' ? 'auto' : used,
      resolvedModel: used,
    });
    return {
      ok: true,
      message: `Conexión verificada (${used}).`,
      resolvedModel: used,
      availableModels: mergedModels,
    };
  }

  return {
    ok: false,
    message: `Error Gemini (${res.errorDetail || 'sin respuesta'}). El modo offline sigue activo.`,
    availableModels: mergedModels,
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


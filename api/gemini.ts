// Optional Vercel Serverless Proxy for Gemini AI features.
// Reads GEMINI_API_KEY from server environment variables so no secret is exposed in client builds.

const VALID_MODEL_RE = /^gemini-[a-z0-9._-]{2,64}$/i;
const INCOMPATIBLE_MODEL_RE =
  /(embedding|imagen|veo|tts|audio|live|aqa|robotics|computer-use|deep-research|transcribe|image|vision|bisect|gemma)/i;
const FALLBACK_MODELS = ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'];

interface ServerlessReq {
  method?: string;
  body?: unknown;
}

interface ServerlessRes {
  status: (code: number) => { json: (payload: unknown) => void };
  setHeader?: (name: string, value: string) => void;
}

function scoreModelCandidate(id: string): number {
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

async function discoverBestFlashModels(apiKey: string): Promise<string[]> {
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}&pageSize=100`
    );
    if (!res.ok) return [...FALLBACK_MODELS];
    const data = (await res.json()) as {
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
    };
    const found = (data.models || [])
      .filter((entry) => {
        if (!entry.supportedGenerationMethods?.includes('generateContent')) return false;
        const id = (entry.name || '').replace(/^models\//, '');
        return VALID_MODEL_RE.test(id) && !INCOMPATIBLE_MODEL_RE.test(id);
      })
      .map((entry) => (entry.name || '').replace(/^models\//, ''))
      .sort((a, b) => scoreModelCandidate(b) - scoreModelCandidate(a));
    return found.length > 0 ? found : [...FALLBACK_MODELS];
  } catch {
    return [...FALLBACK_MODELS];
  }
}

function isModelError(status: number, message: string): boolean {
  if (status === 404) return true;
  return (
    status === 400 &&
    /not found|not supported|deprecated|no longer available|invalid.*model|retired/i.test(message)
  );
}

export default async function handler(req: ServerlessReq, res: ServerlessRes): Promise<void> {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    res.status(503).json({ error: 'GEMINI_API_KEY not configured on server' });
    return;
  }

  let parsedBody: { model?: string; prompt?: string } = {};
  if (typeof req.body === 'string') {
    try {
      parsedBody = JSON.parse(req.body) as { model?: string; prompt?: string };
    } catch {
      res.status(400).json({ error: 'Invalid JSON body' });
      return;
    }
  } else if (req.body && typeof req.body === 'object') {
    parsedBody = req.body as { model?: string; prompt?: string };
  }

  const prompt = typeof parsedBody.prompt === 'string' ? parsedBody.prompt.trim() : '';
  if (!prompt || prompt.length > 2500) {
    res.status(400).json({ error: 'Prompt missing or exceeds 2500 chars' });
    return;
  }

  const requested = typeof parsedBody.model === 'string' ? parsedBody.model.trim() : 'auto';
  const useAuto =
    !requested ||
    requested === 'auto' ||
    requested === 'gemini-2.5-flash' ||
    requested === 'gemini-2.5-flash-lite' ||
    requested === 'gemini-2.0-flash';

  const queue: string[] = [];
  if (!useAuto && VALID_MODEL_RE.test(requested)) {
    queue.push(requested);
  } else {
    queue.push(...(await discoverBestFlashModels(apiKey)).slice(0, 3));
  }

  try {
    let lastStatus = 502;
    let lastError = 'Gemini upstream error';
    const tried = new Set<string>();

    for (let i = 0; i < queue.length; i++) {
      const candidate = queue[i];
      if (!candidate || tried.has(candidate)) continue;
      tried.add(candidate);

      const upstream = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(candidate)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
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
        }
      );

      if (upstream.ok) {
        const data = (await upstream.json()) as Record<string, unknown>;
        res.status(200).json({ ...data, resolvedModel: candidate });
        return;
      }

      lastStatus = upstream.status;
      try {
        const errPayload = (await upstream.json()) as { error?: { message?: string } };
        if (errPayload?.error?.message) lastError = errPayload.error.message;
      } catch {
        lastError = `HTTP ${upstream.status}`;
      }

      if (isModelError(upstream.status, lastError)) {
        if (i === 0 && !useAuto) {
          const discovered = await discoverBestFlashModels(apiKey);
          for (const d of discovered.slice(0, 3)) {
            if (!tried.has(d)) queue.push(d);
          }
        }
        continue;
      }

      res.status(upstream.status).json({ error: lastError });
      return;
    }

    res.status(lastStatus).json({ error: lastError });
  } catch {
    res.status(502).json({ error: 'Failed to reach Gemini upstream' });
  }
}


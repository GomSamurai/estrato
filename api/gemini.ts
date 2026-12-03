// Optional Vercel Serverless Proxy for Gemini AI features.
// Reads GEMINI_API_KEY from server environment variables so no secret is exposed in client builds.

const ALLOWED_MODELS = new Set(['gemini-2.5-flash', 'gemini-2.5-flash-lite']);

interface ServerlessReq {
  method?: string;
  body?: unknown;
}

interface ServerlessRes {
  status: (code: number) => { json: (payload: unknown) => void };
  setHeader?: (name: string, value: string) => void;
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

  const model =
    typeof parsedBody.model === 'string' && ALLOWED_MODELS.has(parsedBody.model)
      ? parsedBody.model
      : 'gemini-2.5-flash';

  try {
    const upstream = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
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
      }
    );

    if (!upstream.ok) {
      res.status(upstream.status).json({ error: 'Gemini upstream error' });
      return;
    }

    const data = await upstream.json();
    res.status(200).json(data);
  } catch {
    res.status(502).json({ error: 'Failed to reach Gemini upstream' });
  }
}


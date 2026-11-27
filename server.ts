import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SOURCE_URL =
  'https://raw.githubusercontent.com/clix-owner/Resources-Clix/main/anime_merged.json';

interface AnimeSourceEntry {
  mal_id: number;
  anilist_id?: number | null;
  title_english?: string | null;
  title_romaji?: string | null;
  format?: string | null;
  category?: string | null;
  episodes?: number | null;
  season_year?: number | null;
  genres?: string[];
  studios?: string[];
  source?: string | null;
  synopsis?: string | null;
}

let cachedSourceMap: Map<number, AnimeSourceEntry> | null = null;
let cacheLoadingPromise: Promise<Map<number, AnimeSourceEntry>> | null = null;

async function getSourceMap(): Promise<Map<number, AnimeSourceEntry>> {
  if (cachedSourceMap) return cachedSourceMap;
  if (cacheLoadingPromise) return cacheLoadingPromise;

  cacheLoadingPromise = (async () => {
    const resp = await fetch(SOURCE_URL, {
      headers: { 'User-Agent': 'ClixSynopsisPreview/1.0' },
    });
    if (!resp.ok) {
      throw new Error(`Failed to fetch Resources-Clix dataset (HTTP ${resp.status})`);
    }
    const list = (await resp.json()) as AnimeSourceEntry[];
    const map = new Map<number, AnimeSourceEntry>();
    for (const item of list) {
      if (item && typeof item.mal_id === 'number' && !map.has(item.mal_id)) {
        map.set(item.mal_id, item);
      }
    }
    cachedSourceMap = map;
    return map;
  })();

  try {
    return await cacheLoadingPromise;
  } finally {
    cacheLoadingPromise = null;
  }
}

function sanitizeText(text: string): string {
  return text
    .replace(/(\(\s*Source\s*:[^)]+\)|\[\s*Written\s+by\s+[^\]]+\])/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

async function startServer() {
  const app = express();
  app.use(express.json());

  app.post('/api/rewrite-synopsis', async (req, res) => {
    try {
      const rawMalId = req.body?.malId;
      const malId = Number.parseInt(String(rawMalId ?? ''), 10);
      if (!Number.isFinite(malId) || malId <= 0) {
        return res.status(400).json({ error: 'Provide a valid positive MyAnimeList ID.' });
      }

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
        });
      }

      const sourceMap = await getSourceMap();
      const entry = sourceMap.get(malId);
      if (!entry) {
        return res.status(404).json({ error: `MAL ID ${malId} was not found in anime_merged.json.` });
      }

      const title = entry.title_english || entry.title_romaji || `Anime #${malId}`;
      const referenceClean = sanitizeText(entry.synopsis || '');

      const promptPayload = {
        mal_id: entry.mal_id,
        title,
        title_romaji: entry.title_romaji,
        format: entry.format || entry.category,
        episodes: entry.episodes,
        year: entry.season_year,
        genres: entry.genres || [],
        studios: entry.studios || [],
        source_material: entry.source,
        reference_notes: referenceClean.slice(0, 900),
      };

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents:
          'Rewrite a clean, original, spoiler-free synopsis and tagline for the anime below:\n\n' +
          JSON.stringify(promptPayload),
        config: {
          systemInstruction:
            'You are a senior anime database editor writing original catalog descriptions. ' +
            'Write a crisp, spoiler-free 2 to 3 sentence original synopsis (45-85 words) in neutral ' +
            'encyclopedic English, plus a punchy 1-line tagline (6-14 words). ' +
            'NEVER copy sentences from reference_notes, NEVER include (Source: ...) or [Written by MAL Rewrite], ' +
            'and NEVER include markdown or HTML.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              tagline: { type: Type.STRING },
              synopsis: { type: Type.STRING },
            },
            required: ['tagline', 'synopsis'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        tagline?: string;
        synopsis?: string;
      };

      const cleanSynopsis = sanitizeText(parsed.synopsis || '');
      const cleanTagline = sanitizeText(parsed.tagline || '');

      return res.json({
        mal_id: entry.mal_id,
        anilist_id: entry.anilist_id ?? null,
        title,
        original_raw_synopsis: entry.synopsis || '',
        tagline: cleanTagline,
        synopsis: cleanSynopsis,
        model: 'gemini-4-hydrogen',
        updated_at: new Date().toISOString(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to generate synopsis.';
      return res.status(500).json({ error: msg });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(3000, '0.0.0.0', () => {
    console.log('Server running on http://0.0.0.0:3000');
  });
}

startServer();

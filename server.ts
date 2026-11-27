import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SOURCE_URL =
  'https://raw.githubusercontent.com/clix-owner/Resources-Clix/main/anime_merged.json';

interface AnimeCatalogEntry {
  mal_id: number;
  anilist_id?: number | null;
  kitsu_id?: number | null;
  title_english?: string | null;
  title_romaji?: string | null;
}

let cachedCatalogMap: Map<number, AnimeCatalogEntry> | null = null;
let cacheLoadingPromise: Promise<Map<number, AnimeCatalogEntry>> | null = null;

async function getCatalogMap(): Promise<Map<number, AnimeCatalogEntry>> {
  if (cachedCatalogMap) return cachedCatalogMap;
  if (cacheLoadingPromise) return cacheLoadingPromise;

  cacheLoadingPromise = (async () => {
    const resp = await fetch(SOURCE_URL, {
      headers: { 'User-Agent': 'ClixDirectSynopsisPreview/2.0' },
    });
    if (!resp.ok) {
      throw new Error(`Failed to fetch Resources-Clix ID catalog (HTTP ${resp.status})`);
    }
    const list = (await resp.json()) as AnimeCatalogEntry[];
    const map = new Map<number, AnimeCatalogEntry>();
    for (const item of list) {
      if (item && typeof item.mal_id === 'number' && !map.has(item.mal_id)) {
        map.set(item.mal_id, item);
      }
    }
    cachedCatalogMap = map;
    return map;
  })();

  try {
    return await cacheLoadingPromise;
  } finally {
    cacheLoadingPromise = null;
  }
}

function cleanHtmlKeepOriginal(text: string): string {
  if (!text) return '';
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?[^>]+>/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function fetchAniListDirect(malId: number, anilistId?: number | null): Promise<{ synopsis: string; anilistId: number | null }> {
  const query = anilistId
    ? 'query ($id: Int) { Media(id: $id, type: ANIME) { id description(asHtml: false) } }'
    : 'query ($idMal: Int) { Media(idMal: $idMal, type: ANIME) { id description(asHtml: false) } }';
  const variables = anilistId ? { id: anilistId } : { idMal: malId };

  const resp = await fetch('https://graphql.anilist.co', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': 'ClixDirectSynopsisPreview/2.0',
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!resp.ok) return { synopsis: '', anilistId: anilistId ?? null };
  const data = (await resp.json()) as { data?: { Media?: { id?: number; description?: string | null } } };
  const media = data.data?.Media;
  return {
    synopsis: cleanHtmlKeepOriginal(media?.description || ''),
    anilistId: media?.id ?? anilistId ?? null,
  };
}

async function fetchKitsuDirect(kitsuId: number): Promise<string> {
  const resp = await fetch(
    `https://kitsu.io/api/edge/anime/${kitsuId}?fields[anime]=synopsis,description`,
    {
      headers: {
        Accept: 'application/vnd.api+json',
        'User-Agent': 'ClixDirectSynopsisPreview/2.0',
      },
    }
  );
  if (!resp.ok) return '';
  const data = (await resp.json()) as {
    data?: { attributes?: { synopsis?: string | null; description?: string | null } };
  };
  const attrs = data.data?.attributes;
  return cleanHtmlKeepOriginal(attrs?.synopsis || attrs?.description || '');
}

async function fetchWikipediaDirect(title: string): Promise<string> {
  if (!title) return '';
  const params = new URLSearchParams({
    action: 'query',
    prop: 'extracts',
    exintro: '1',
    explaintext: '1',
    redirects: '1',
    titles: title,
    format: 'json',
  });
  const resp = await fetch(`https://en.wikipedia.org/w/api.php?${params.toString()}`, {
    headers: { 'User-Agent': 'ClixDirectSynopsisPreview/2.0' },
  });
  if (!resp.ok) return '';
  const data = (await resp.json()) as {
    query?: { pages?: Record<string, { extract?: string }> };
  };
  const pages = Object.values(data.query?.pages || {});
  return cleanHtmlKeepOriginal(pages[0]?.extract || '');
}

async function startServer() {
  const app = express();
  app.use(express.json());

  app.post('/api/preview-synopsis', async (req, res) => {
    try {
      const rawMalId = req.body?.malId;
      const malId = Number.parseInt(String(rawMalId ?? ''), 10);
      if (!Number.isFinite(malId) || malId <= 0) {
        return res.status(400).json({ error: 'Provide a valid positive MyAnimeList ID.' });
      }

      const catalogMap = await getCatalogMap();
      const entry = catalogMap.get(malId);
      if (!entry) {
        return res.status(404).json({ error: `MAL ID ${malId} was not found in Resources-Clix catalog.` });
      }

      const title = entry.title_english || entry.title_romaji || `Anime #${malId}`;
      let synopsis = '';
      let resolvedAnilistId = entry.anilist_id ?? null;
      let source: 'anilist' | 'kitsu' | 'wikipedia' | 'missing' = 'missing';

      const alRes = await fetchAniListDirect(malId, entry.anilist_id);
      if (alRes.synopsis) {
        synopsis = alRes.synopsis;
        resolvedAnilistId = alRes.anilistId;
        source = 'anilist';
      }

      if (!synopsis && entry.kitsu_id) {
        const kitsuText = await fetchKitsuDirect(entry.kitsu_id);
        if (kitsuText) {
          synopsis = kitsuText;
          source = 'kitsu';
        }
      }

      if (!synopsis && title) {
        const wikiText = await fetchWikipediaDirect(title);
        if (wikiText) {
          synopsis = wikiText;
          source = 'wikipedia';
        }
      }

      return res.json({
        mal_id: entry.mal_id,
        anilist_id: resolvedAnilistId,
        title,
        synopsis,
        source,
        updated_at: new Date().toISOString(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to fetch direct synopsis.';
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

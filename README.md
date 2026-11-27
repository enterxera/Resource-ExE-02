# Direct Anime Synopses Dataset (AniList + Kitsu + Wikipedia)

Automated, **100% free, zero-API-key** repository that fetches anime synopses directly from open public APIs for every ID in [`clix-owner/Resources-Clix`](https://github.com/clix-owner/Resources-Clix) (+ [`Fribb/anime-lists`](https://github.com/Fribb/anime-lists)) without AI rewriting or copying MAL descriptions.

## Direct Data Sources

1. **AniList GraphQL (`graphql.anilist.co`)**: Primary direct source (50 anime per batch, respecting `X-RateLimit-Remaining`).
2. **Kitsu REST API (`kitsu.io`)**: Secondary fallback for entries missing a description on AniList (20 anime per batch).
3. **Wikidata + English Wikipedia API**: Tertiary fallback for notable titles not covered by AniList or Kitsu.
4. **TMDB API *(Optional)***: Used automatically as a 4th fallback only if you add an optional `TMDB_API_KEY` secret.

## Output Schema (`data/synopses.json`)

```json
{
  "52991": {
    "mal_id": 52991,
    "anilist_id": 154587,
    "title": "Frieren: Beyond Journey's End",
    "synopsis": "The adventure is over but life goes on for an elf mage just beginning to learn what living is all about...",
    "source": "anilist",
    "updated_at": "2026-11-27T07:35:00Z"
  }
}
```

## Setup on GitHub

1. Push this repository to GitHub (or use **Download Repo ZIP**).
2. No API keys or AI Secrets are required (optional `TMDB_API_KEY` may be added for extra fallback).
3. Under **Settings → Actions → General → Workflow permissions**, select **Read and write permissions**.
4. Open **Actions → Sync Direct Anime Synopses** and click **Run workflow** (first full pass completes in ~20–25 minutes; daily `03:00 UTC` runs finish in seconds).

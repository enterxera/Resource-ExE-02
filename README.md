# Clean Original Anime Synopses Dataset

Automated repository generating **clean, original, spoiler-free, copyright-safe anime synopses and taglines** for every entry in [`clix-owner/Resources-Clix`](https://github.com/clix-owner/Resources-Clix) without `(Source: ANN)` or `[Written by MAL Rewrite]` attributions.

## Supported Free AI Providers (Zero Credit Card Required)

The generator works out of the box with whichever secret(s) you configure in GitHub Actions, with automatic provider failover and key rotation:

1. **Mistral AI (`MISTRAL_API_KEY`) — Recommended Default**
   - Uses Mistral's **Free Experiment Plan** (1 billion tokens/month free, 1 req/sec, 500K tokens/min, no credit card).
   - Default model: `mistral-small-latest`.
2. **Groq (`GROQ_API_KEY`) — Optional Fallback**
   - Free tier (30 RPM / 1,000 RPD), `llama-3.3-70b-versatile`.
3. **Google Gemini (`GEMINI_API_KEY`) — Optional Fallback**
   - Free tier, `gemini-3.5-flash-lite`.

## How It Works

1. **Priority Queue:** Processes currently airing, upcoming, and highest-popularity anime first.
2. **Batched Generation:** Groups 20 anime per JSON-mode request (~5,000 anime in ~10–12 minutes at 250 batches/run).
3. **Resumable Checkpoints:** Saves `data/synopses.json`, `data/synopses.json.gz`, and `data/stats.json` every 10 batches. If a run hits any API quota limit, it commits all generated entries cleanly and resumes automatically on the next scheduled run.
4. **Daily Automation (`03:00 UTC`):** Picks up newly added anime from `Resources-Clix` and continues backfilling remaining entries.

## Output Schema (`data/synopses.json`)

```json
{
  "52991": {
    "mal_id": 52991,
    "anilist_id": 154587,
    "title": "Frieren: Beyond Journey's End",
    "tagline": "An immortal elf retraces old footsteps to understand fleeting human lives.",
    "synopsis": "After a decade-long quest to defeat the Demon King alongside her human companions, the nearly immortal elven mage Frieren outlives the comrades she once barely understood. Haunted by regret over missed moments, she sets out on a new journey across the northern lands to learn what makes brief mortal connections meaningful.",
    "provider": "mistral",
    "model": "mistral-small-latest",
    "updated_at": "2026-11-27T07:00:00Z"
  }
}
```

## Setup on GitHub

1. Push this repository to a **new** GitHub repo (or use **Download Repo ZIP**).
2. Create a free Mistral API key at [console.mistral.ai](https://console.mistral.ai/) (Experiment Plan).
3. Under **Settings → Secrets and variables → Actions**, add **`MISTRAL_API_KEY`** (and optionally `GROQ_API_KEY` or `GEMINI_API_KEY` as backups).
4. Under **Settings → Actions → General → Workflow permissions**, select **Read and write permissions**.
5. Open the **Actions** tab, select **Generate Clean Anime Synopses**, and click **Run workflow** (set `max_batches` to `250` for ~5,000 anime/run, or `0` to process everything in one pass).

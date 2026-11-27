#!/usr/bin/env python3
"""
Generate Clean, Original, Copyright-Safe Anime Synopses for all anime in
clix-owner/Resources-Clix/anime_merged.json.

Replaces copyrighted MAL/ANN descriptions (e.g. "(Source: ANN)", "[Written by MAL Rewrite]")
with fresh, spoiler-free 2-3 sentence editorial synopses and 1-line taglines.

Supported Providers (100% standard library HTTP, zero pip packages required):
  1. Mistral AI (MISTRAL_API_KEY / MISTRAL_API_KEYS) - Default & recommended
     Free Experiment Plan: 1B tokens/month, 1 req/sec, 500K tokens/min, no card needed.
  2. Groq (GROQ_API_KEY / GROQ_API_KEYS) - Automatic fallback
  3. Google Gemini (GEMINI_API_KEY / GEMINI_API_KEYS) - Automatic fallback

Features:
  - Prioritizes currently airing, upcoming, and most popular anime first
  - Batches 20 anime per JSON-mode request for high throughput
  - Rotates multiple comma-separated keys & fails over across configured providers
  - Saves atomic checkpoints every 10 batches to data/synopses.json (+ .json.gz)
  - Gracefully handles quota/429 limits by saving progress and exiting 0 so
    GitHub Actions commits all newly generated synopses without losing work
"""

from __future__ import annotations

import argparse
import gzip
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

SOURCE_URL = os.environ.get(
    "SOURCE_ANIME_JSON_URL",
    "https://raw.githubusercontent.com/clix-owner/Resources-Clix/main/anime_merged.json",
)
MISTRAL_MODEL = os.environ.get("MISTRAL_MODEL", "mistral-small-latest").strip() or "mistral-small-latest"
GROQ_MODEL = os.environ.get("GROQ_MODEL", "llama-3.3-70b-versatile").strip() or "llama-3.3-70b-versatile"
GEMINI_MODEL = os.environ.get("GEMINI_MODEL", "gemini-3.5-flash-lite").strip() or "gemini-3.5-flash-lite"

USER_AGENT = "ClixSynopsisGenerator/2.0 (https://github.com/clix-owner)"

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
OUTPUT_JSON = DATA_DIR / "synopses.json"
OUTPUT_GZ = DATA_DIR / "synopses.json.gz"
STATS_JSON = DATA_DIR / "stats.json"

SYSTEM_INSTRUCTION = (
    "You are a senior anime database editor writing original catalog descriptions. "
    "For each anime item provided, write:\n"
    "1. 'synopsis': A crisp, engaging, spoiler-free 2 to 3 sentence original description "
    "(45-85 words) in neutral encyclopedic English. Describe the core premise, setting, "
    "and central conflict using your own original wording. NEVER copy sentences from the "
    "reference text, NEVER include '(Source: ...)' or '[Written by MAL Rewrite]', NEVER "
    "mention spoilers, and NEVER include markdown or HTML.\n"
    "2. 'tagline': A punchy single-line hook (6-14 words) summarizing the premise.\n"
    "If the reference synopsis is missing or empty, write an accurate premise using the "
    "title, format, genres, studios, season/year, and source material without inventing fake plot twists."
)

SOURCE_TAG_RE = re.compile(
    r"(\(\s*Source\s*:[^)]+\)|\[\s*Written\s+by\s+[^\]]+\])",
    flags=re.IGNORECASE,
)


@dataclass
class ProviderSlot:
    provider: str  # "mistral" | "groq" | "gemini"
    model: str
    api_key: str
    key_label: str
    min_delay: float


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def sanitize_text(text: str) -> str:
    cleaned = SOURCE_TAG_RE.sub("", text or "")
    cleaned = re.sub(r"<[^>]+>", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def fetch_source_anime(url: str) -> dict[int, dict[str, Any]]:
    print(f"[1/4] Downloading source dataset from {url} ...")
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=120) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    if not isinstance(data, list):
        raise ValueError("Expected anime_merged.json to be a JSON array")

    unique: dict[int, dict[str, Any]] = {}
    for item in data:
        mal_id = item.get("mal_id")
        if mal_id is None:
            continue
        mal_id = int(mal_id)
        if mal_id not in unique:
            unique[mal_id] = item
    print(f"      Loaded {len(unique):,} unique anime entries.")
    return unique


def load_existing() -> dict[str, dict[str, Any]]:
    if OUTPUT_JSON.exists():
        print(f"      Loading existing dataset from {OUTPUT_JSON} ...")
        with OUTPUT_JSON.open("r", encoding="utf-8") as f:
            return json.load(f)
    if OUTPUT_GZ.exists():
        print(f"      Loading existing dataset from {OUTPUT_GZ} ...")
        with gzip.open(OUTPUT_GZ, "rt", encoding="utf-8") as f:
            return json.load(f)
    return {}


def priority_key(item: dict[str, Any]) -> tuple[int, int, int]:
    status = (item.get("status") or "").lower()
    status_rank = 0 if status == "currently_airing" else (1 if status == "not_yet_aired" else 2)
    pop = item.get("popularity")
    pop_rank = int(pop) if isinstance(pop, (int, float)) and pop > 0 else 999999
    year = int(item.get("season_year") or 0)
    return (status_rank, pop_rank, -year)


def build_compact_batch(batch: list[dict[str, Any]]) -> list[dict[str, Any]]:
    compact = []
    for it in batch:
        ref = sanitize_text(it.get("synopsis") or "")
        compact.append(
            {
                "mal_id": int(it["mal_id"]),
                "title": it.get("title_english") or it.get("title_romaji") or f"Anime #{it['mal_id']}",
                "title_romaji": it.get("title_romaji"),
                "format": it.get("format") or it.get("category"),
                "episodes": it.get("episodes"),
                "year": it.get("season_year"),
                "genres": it.get("genres") or [],
                "studios": it.get("studios") or [],
                "source_material": it.get("source"),
                "reference_notes": ref[:900],
            }
        )
    return compact


def build_openai_prompt(batch: list[dict[str, Any]]) -> str:
    compact = build_compact_batch(batch)
    return (
        "Rewrite an original, clean, spoiler-free synopsis and tagline for every anime below.\n"
        "Respond with a single JSON object shaped exactly as:\n"
        '{"items":[{"mal_id":123,"tagline":"...","synopsis":"..."}]}\n'
        "Every input mal_id MUST appear once in items.\n\n"
        + json.dumps(compact, ensure_ascii=False)
    )


def build_gemini_prompt(batch: list[dict[str, Any]]) -> str:
    compact = build_compact_batch(batch)
    return (
        "Rewrite an original, clean, spoiler-free synopsis and tagline for each anime below.\n"
        "Return a JSON array of objects matching the schema.\n\n"
        + json.dumps(compact, ensure_ascii=False)
    )


def extract_items_list(parsed: Any) -> list[dict[str, Any]]:
    if isinstance(parsed, list):
        return [x for x in parsed if isinstance(x, dict)]
    if isinstance(parsed, dict):
        for key in ("items", "results", "anime", "synopses", "data"):
            val = parsed.get(key)
            if isinstance(val, list):
                return [x for x in val if isinstance(x, dict)]
        # Fallback if model returned a map keyed by mal_id
        out = []
        for k, v in parsed.items():
            if isinstance(v, dict):
                item = dict(v)
                if "mal_id" not in item and str(k).isdigit():
                    item["mal_id"] = int(k)
                out.append(item)
        return out
    return []


def strip_code_fences(text: str) -> str:
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    return cleaned.strip()


def call_openai_compatible_batch(
    endpoint: str,
    provider_name: str,
    model: str,
    api_key: str,
    batch: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], bool]:
    payload: dict[str, Any] = {
        "model": model,
        "temperature": 0.45,
        "max_tokens": 4096,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": SYSTEM_INSTRUCTION},
            {"role": "user", "content": build_openai_prompt(batch)},
        ],
    }

    body = json.dumps(payload).encode("utf-8")
    max_attempts = 4

    for attempt in range(1, max_attempts + 1):
        req = urllib.request.Request(
            endpoint,
            data=body,
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {api_key}",
                "User-Agent": USER_AGENT,
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=120) as resp:
                raw = json.loads(resp.read().decode("utf-8"))
            choices = raw.get("choices") or []
            if not choices:
                return [], False
            text = strip_code_fences(str(choices[0].get("message", {}).get("content") or ""))
            if not text:
                return [], False
            parsed = json.loads(text)
            return extract_items_list(parsed), False
        except urllib.error.HTTPError as err:
            err_body = ""
            try:
                err_body = err.read().decode("utf-8", errors="ignore")
            except Exception:
                pass
            if err.code == 429:
                retry_after = err.headers.get("Retry-After") if err.headers else None
                try:
                    header_wait = float(retry_after) if retry_after else 0.0
                except ValueError:
                    header_wait = 0.0
                wait_s = max(header_wait, 6.0 * attempt if provider_name == "mistral" else 15.0 * attempt)
                print(
                    f"      {provider_name.title()} HTTP 429 (attempt {attempt}/{max_attempts}), "
                    f"waiting {wait_s:.0f}s ..."
                )
                if attempt == max_attempts:
                    return [], True
                time.sleep(wait_s)
            elif err.code in (401, 402, 403):
                print(f"      {provider_name.title()} auth/quota HTTP {err.code}: {err_body[:200]}")
                return [], True
            elif err.code >= 500:
                wait_s = 5.0 * attempt
                print(
                    f"      {provider_name.title()} HTTP {err.code} "
                    f"(attempt {attempt}/{max_attempts}), retrying in {wait_s:.0f}s ..."
                )
                time.sleep(wait_s)
            else:
                raise RuntimeError(f"{provider_name.title()} HTTP {err.code}: {err_body[:400]}")
        except json.JSONDecodeError as exc:
            wait_s = 3.0 * attempt
            print(f"      {provider_name.title()} JSON parse error ({exc}), retrying in {wait_s:.0f}s ...")
            time.sleep(wait_s)
        except Exception as exc:
            wait_s = 4.0 * attempt
            print(f"      {provider_name.title()} batch error ({exc}), retrying in {wait_s:.0f}s ...")
            time.sleep(wait_s)

    return [], False


def call_gemini_batch(model: str, api_key: str, batch: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], bool]:
    endpoint = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    payload = {
        "systemInstruction": {"parts": [{"text": SYSTEM_INSTRUCTION}]},
        "contents": [{"role": "user", "parts": [{"text": build_gemini_prompt(batch)}]}],
        "generationConfig": {
            "responseMimeType": "application/json",
            "responseSchema": {
                "type": "ARRAY",
                "items": {
                    "type": "OBJECT",
                    "properties": {
                        "mal_id": {"type": "INTEGER"},
                        "tagline": {"type": "STRING"},
                        "synopsis": {"type": "STRING"},
                    },
                    "required": ["mal_id", "tagline", "synopsis"],
                },
            },
        },
    }

    body = json.dumps(payload).encode("utf-8")
    max_attempts = 4

    for attempt in range(1, max_attempts + 1):
        req = urllib.request.Request(
            endpoint,
            data=body,
            headers={
                "Content-Type": "application/json",
                "x-goog-api-key": api_key,
                "User-Agent": USER_AGENT,
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=90) as resp:
                raw = json.loads(resp.read().decode("utf-8"))
            candidates = raw.get("candidates") or []
            if not candidates:
                return [], False
            parts = candidates[0].get("content", {}).get("parts") or []
            text = "".join(p.get("text", "") for p in parts).strip()
            if not text:
                return [], False
            parsed = json.loads(text)
            return extract_items_list(parsed), False
        except urllib.error.HTTPError as err:
            err_body = ""
            try:
                err_body = err.read().decode("utf-8", errors="ignore")
            except Exception:
                pass
            if err.code == 429:
                wait_s = 15.0 * attempt if ("quota" in err_body.lower() or "daily" in err_body.lower()) else 20.0 * attempt
                print(f"      Gemini HTTP 429 (attempt {attempt}/{max_attempts}), waiting {wait_s:.0f}s ...")
                if attempt == max_attempts:
                    return [], True
                time.sleep(wait_s)
            elif err.code in (401, 403):
                print(f"      Gemini auth HTTP {err.code}: {err_body[:200]}")
                return [], True
            elif err.code >= 500:
                wait_s = 5.0 * attempt
                print(f"      Gemini HTTP {err.code} (attempt {attempt}/{max_attempts}), retrying in {wait_s:.0f}s ...")
                time.sleep(wait_s)
            else:
                raise RuntimeError(f"Gemini HTTP {err.code}: {err_body[:400]}")
        except Exception as exc:
            wait_s = 4.0 * attempt
            print(f"      Gemini batch error ({exc}), retrying in {wait_s:.0f}s ...")
            time.sleep(wait_s)

    return [], False


def call_slot(slot: ProviderSlot, batch: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], bool]:
    if slot.provider == "mistral":
        return call_openai_compatible_batch(
            "https://api.mistral.ai/v1/chat/completions",
            "mistral",
            slot.model,
            slot.api_key,
            batch,
        )
    if slot.provider == "groq":
        return call_openai_compatible_batch(
            "https://api.groq.com/openai/v1/chat/completions",
            "groq",
            slot.model,
            slot.api_key,
            batch,
        )
    return call_gemini_batch(slot.model, slot.api_key, batch)


def split_keys(raw: str) -> list[str]:
    return [k.strip() for k in (raw or "").split(",") if k.strip()]


def build_provider_slots(preferred_provider: str) -> list[ProviderSlot]:
    mistral_keys = split_keys(os.environ.get("MISTRAL_API_KEYS") or os.environ.get("MISTRAL_API_KEY") or "")
    groq_keys = split_keys(os.environ.get("GROQ_API_KEYS") or os.environ.get("GROQ_API_KEY") or "")
    gemini_keys = split_keys(os.environ.get("GEMINI_API_KEYS") or os.environ.get("GEMINI_API_KEY") or "")

    pools: dict[str, list[ProviderSlot]] = {
        "mistral": [
            ProviderSlot("mistral", MISTRAL_MODEL, k, f"mistral#{i + 1}", 1.15)
            for i, k in enumerate(mistral_keys)
        ],
        "groq": [
            ProviderSlot("groq", GROQ_MODEL, k, f"groq#{i + 1}", 2.2)
            for i, k in enumerate(groq_keys)
        ],
        "gemini": [
            ProviderSlot("gemini", GEMINI_MODEL, k, f"gemini#{i + 1}", 4.5)
            for i, k in enumerate(gemini_keys)
        ],
    }

    pref = preferred_provider.lower().strip()
    if pref in ("mistral", "groq", "gemini"):
        return pools[pref]

    # Auto order: Mistral first (1B tokens/mo free), then Groq, then Gemini
    return pools["mistral"] + pools["groq"] + pools["gemini"]


def save_outputs(records: dict[str, dict[str, Any]], total_source: int, active_model: str) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    ordered = {
        k: records[k]
        for k in sorted(records.keys(), key=lambda x: int(x) if x.isdigit() else 0)
    }

    tmp_json = DATA_DIR / "synopses.json.tmp"
    with tmp_json.open("w", encoding="utf-8") as f:
        json.dump(ordered, f, ensure_ascii=False, separators=(",", ":"))
    tmp_json.replace(OUTPUT_JSON)

    tmp_gz = DATA_DIR / "synopses.json.gz.tmp"
    with gzip.open(tmp_gz, "wt", encoding="utf-8") as f:
        json.dump(ordered, f, ensure_ascii=False, separators=(",", ":"))
    tmp_gz.replace(OUTPUT_GZ)

    stats = {
        "updated_at": utc_now_iso(),
        "model": active_model,
        "source_total_anime": total_source,
        "generated_synopses": len(ordered),
        "remaining_anime": max(0, total_source - len(ordered)),
        "coverage_percent": round((len(ordered) / total_source) * 100, 2) if total_source else 0.0,
    }
    with STATS_JSON.open("w", encoding="utf-8") as f:
        json.dump(stats, f, indent=2)


def chunked(items: list[Any], size: int) -> list[list[Any]]:
    return [items[i : i + size] for i in range(0, len(items), size)]


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(line_buffering=True)

    parser = argparse.ArgumentParser(description="Generate clean original anime synopses")
    parser.add_argument(
        "--provider",
        choices=["auto", "mistral", "groq", "gemini"],
        default=os.environ.get("AI_PROVIDER", "auto").strip().lower() or "auto",
        help="AI provider (default: auto -> Mistral, then Groq, then Gemini)",
    )
    parser.add_argument("--batch-size", type=int, default=20, help="Anime per API request")
    parser.add_argument("--max-batches", type=int, default=250, help="Max batches per run (0 = unlimited)")
    parser.add_argument(
        "--delay",
        type=float,
        default=-1.0,
        help="Seconds between requests (-1 = auto per provider: 1.15s Mistral, 2.2s Groq, 4.5s Gemini)",
    )
    parser.add_argument("--force", action="store_true", help="Regenerate even if synopsis already exists")
    args = parser.parse_args()

    slots = build_provider_slots(args.provider)
    if not slots:
        print(
            "Error: No AI API key secret is set. Add MISTRAL_API_KEY (recommended free 1B tokens/month), "
            "GROQ_API_KEY, or GEMINI_API_KEY under Repository Settings -> Secrets and variables -> Actions.",
            file=sys.stderr,
        )
        return 1

    slot_index = 0
    active_slot = slots[slot_index]

    source_by_mal = fetch_source_anime(SOURCE_URL)
    existing = load_existing()

    pending: list[dict[str, Any]] = []
    for mal_id, meta in source_by_mal.items():
        key = str(mal_id)
        if args.force or key not in existing or not existing[key].get("synopsis"):
            pending.append(meta)

    pending.sort(key=priority_key)
    batches = chunked(pending, max(1, args.batch_size))
    if args.max_batches > 0:
        batches = batches[: args.max_batches]

    print(
        f"[2/4] Sync plan -> existing={len(existing):,}, total_pending={len(pending):,}, "
        f"batches_this_run={len(batches):,}, active={active_slot.provider}/{active_slot.model} "
        f"(available_slots={len(slots)})"
    )

    if not batches:
        print("[3/4] All anime already have clean synopses. Updating stats ...")
        save_outputs(existing, len(source_by_mal), active_slot.model)
        return 0

    records = dict(existing)
    generated_now = 0

    for idx, batch in enumerate(batches, start=1):
        results, quota_hit = call_slot(active_slot, batch)
        while quota_hit and slot_index + 1 < len(slots):
            slot_index += 1
            active_slot = slots[slot_index]
            print(f"      Switching to next provider/key: {active_slot.key_label} ({active_slot.model}) ...")
            results, quota_hit = call_slot(active_slot, batch)

        by_id: dict[int, dict[str, Any]] = {}
        for r in results:
            if isinstance(r, dict) and r.get("mal_id") is not None:
                try:
                    by_id[int(r["mal_id"])] = r
                except (TypeError, ValueError):
                    continue

        for item in batch:
            mal_id = int(item["mal_id"])
            res = by_id.get(mal_id)
            if not res:
                continue
            synopsis = sanitize_text(str(res.get("synopsis") or ""))
            tagline = sanitize_text(str(res.get("tagline") or ""))
            if len(synopsis) < 25:
                continue
            records[str(mal_id)] = {
                "mal_id": mal_id,
                "anilist_id": int(item["anilist_id"]) if item.get("anilist_id") else None,
                "title": item.get("title_english") or item.get("title_romaji") or "",
                "tagline": tagline,
                "synopsis": synopsis,
                "provider": active_slot.provider,
                "model": active_slot.model,
                "updated_at": utc_now_iso(),
            }
            generated_now += 1

        if idx % 10 == 0 or idx == len(batches) or quota_hit:
            print(f"[3/4] Progress: {idx}/{len(batches)} batches ({generated_now:,} generated). Saving checkpoint ...")
            save_outputs(records, len(source_by_mal), active_slot.model)

        if quota_hit:
            print("      All configured provider quotas reached. Saved all progress cleanly; next run will resume.")
            break

        if idx < len(batches):
            wait_s = args.delay if args.delay >= 0 else active_slot.min_delay
            if wait_s > 0:
                time.sleep(wait_s)

    print("[4/4] Writing final dataset & stats ...")
    save_outputs(records, len(source_by_mal), active_slot.model)
    print(f"      Done. Generated {generated_now:,} new synopses (total {len(records):,}/{len(source_by_mal):,}).")
    return 0


if __name__ == "__main__":
    sys.exit(main())

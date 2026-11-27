#!/usr/bin/env python3
"""
Direct Multi-Source Anime Synopses Sync (Zero AI / Zero Required API Keys).

Uses clix-owner/Resources-Clix/anime_merged.json (+ Fribb/anime-lists for extra IDs)
purely as the anime ID catalog, then fetches synopses DIRECTLY from open public APIs:
  1. AniList GraphQL (graphql.anilist.co, 50 anime/batch via idMal_in & id_in)
  2. Kitsu REST API (kitsu.io/api/edge/anime, 20 anime/batch via kitsu_id)
  3. Wikidata P4086 + English Wikipedia extracts API (50 pages/batch)
  4. Optional TMDB TV/Movie overview (if TMDB_API_KEY env var is configured)

Features:
  - Resumable cache: reads existing data/synopses.json and only fetches missing/new anime
  - Respects AniList X-RateLimit-Remaining / Retry-After headers automatically
  - Saves atomic checkpoints every 25 batches to data/synopses.json (+ .json.gz)
  - Exits 0 cleanly so GitHub Actions commits all progress
"""

from __future__ import annotations

import argparse
import gzip
import html
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

SOURCE_URL = os.environ.get(
    "SOURCE_ANIME_JSON_URL",
    "https://raw.githubusercontent.com/clix-owner/Resources-Clix/main/anime_merged.json",
)
FRIBB_URL = "https://raw.githubusercontent.com/Fribb/anime-lists/master/anime-list-full.json"
ANILIST_URL = "https://graphql.anilist.co"
KITSU_URL = "https://kitsu.io/api/edge/anime"
WIKIDATA_SPARQL_URL = "https://query.wikidata.org/sparql"
WIKIPEDIA_API_URL = "https://en.wikipedia.org/w/api.php"
TMDB_API_KEY = os.environ.get("TMDB_API_KEY", "").strip()

USER_AGENT = "ClixDirectSynopsisSync/2.0 (https://github.com/clix-owner)"

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
OUTPUT_JSON = DATA_DIR / "synopses.json"
OUTPUT_GZ = DATA_DIR / "synopses.json.gz"
STATS_JSON = DATA_DIR / "stats.json"


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def clean_html_keep_original(text: str) -> str:
    """Decode HTML entities and replace <br> tags without rewriting original text."""
    if not text:
        return ""
    cleaned = html.unescape(text)
    cleaned = re.sub(r"<br\s*/?>", "\n", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"</?[^>]+>", "", cleaned)
    lines = [re.sub(r"[ \t]+", " ", line).strip() for line in cleaned.splitlines()]
    out_lines: list[str] = []
    prev_blank = False
    for line in lines:
        if not line:
            if not prev_blank and out_lines:
                out_lines.append("")
            prev_blank = True
        else:
            out_lines.append(line)
            prev_blank = False
    return "\n".join(out_lines).strip()


def safe_int(val: Any) -> int | None:
    if isinstance(val, bool) or val is None:
        return None
    if isinstance(val, int):
        return val
    if isinstance(val, float):
        return int(val)
    if isinstance(val, str):
        s = val.strip()
        if s.isdigit():
            return int(s)
    return None


def extract_tmdb_ref(val: Any) -> tuple[int, str | None] | None:
    """Handle int, numeric str, or dicts like {'tv': 30991} / {'movie': [11299]}."""
    direct = safe_int(val)
    if direct:
        return (direct, None)
    if isinstance(val, dict):
        for media_type in ("tv", "movie"):
            raw = val.get(media_type)
            if isinstance(raw, list) and raw:
                tid = safe_int(raw[0])
                if tid:
                    return (tid, media_type)
            else:
                tid = safe_int(raw)
                if tid:
                    return (tid, media_type)
    return None


def fetch_catalog() -> dict[int, dict[str, Any]]:
    print(f"[1/5] Downloading master anime ID catalog from {SOURCE_URL} ...")
    req = urllib.request.Request(SOURCE_URL, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=120) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    if not isinstance(data, list):
        raise ValueError("Expected anime_merged.json to be a JSON array")

    catalog: dict[int, dict[str, Any]] = {}
    for item in data:
        if not isinstance(item, dict):
            continue
        mid = safe_int(item.get("mal_id"))
        if mid is None:
            continue
        if mid not in catalog:
            tmdb_ref = extract_tmdb_ref(item.get("themoviedb_id"))
            pop_raw = item.get("popularity")
            catalog[mid] = {
                "mal_id": mid,
                "anilist_id": safe_int(item.get("anilist_id")),
                "kitsu_id": safe_int(item.get("kitsu_id")),
                "tmdb_id": tmdb_ref[0] if tmdb_ref else None,
                "tmdb_type": tmdb_ref[1] if tmdb_ref else None,
                "format": str(item.get("format") or item.get("category") or "").upper(),
                "title": str(item.get("title_english") or item.get("title_romaji") or ""),
                "status": str(item.get("status") or "").lower(),
                "popularity": int(pop_raw) if isinstance(pop_raw, (int, float)) else 999999,
            }

    # Enrich missing cross-reference IDs from Fribb/anime-lists
    try:
        req_fribb = urllib.request.Request(FRIBB_URL, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req_fribb, timeout=60) as resp:
            fribb = json.loads(resp.read().decode("utf-8"))
        for row in fribb:
            if not isinstance(row, dict):
                continue
            mid = safe_int(row.get("mal_id"))
            if mid is None or mid not in catalog:
                continue
            entry = catalog[mid]
            if not entry["anilist_id"]:
                entry["anilist_id"] = safe_int(row.get("anilist_id"))
            if not entry["kitsu_id"]:
                entry["kitsu_id"] = safe_int(row.get("kitsu_id"))
            if not entry["tmdb_id"]:
                tmdb_ref = extract_tmdb_ref(row.get("themoviedb_id"))
                if tmdb_ref:
                    entry["tmdb_id"] = tmdb_ref[0]
                    entry["tmdb_type"] = tmdb_ref[1]
    except Exception as exc:
        print(f"      Note: Fribb enrichment skipped ({exc}).")

    print(f"      Loaded {len(catalog):,} unique anime IDs.")
    return catalog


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


def chunked(items: list[Any], size: int) -> list[list[Any]]:
    return [items[i : i + size] for i in range(0, len(items), size)]


def priority_key(entry: dict[str, Any]) -> tuple[int, int]:
    st = entry.get("status") or ""
    rank = 0 if st == "currently_airing" else (1 if st == "not_yet_aired" else 2)
    pop = entry.get("popularity") or 999999
    return (rank, pop if pop > 0 else 999999)


def save_outputs(records: dict[str, dict[str, Any]], total_catalog: int) -> None:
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

    by_source: dict[str, int] = {}
    for rec in ordered.values():
        src = str(rec.get("source") or "unknown")
        by_source[src] = by_source.get(src, 0) + 1

    stats = {
        "updated_at": utc_now_iso(),
        "source_total_anime": total_catalog,
        "total_with_synopsis": len(ordered),
        "remaining_without_synopsis": max(0, total_catalog - len(ordered)),
        "coverage_percent": round((len(ordered) / total_catalog) * 100, 2) if total_catalog else 0.0,
        "by_source": by_source,
    }
    with STATS_JSON.open("w", encoding="utf-8") as f:
        json.dump(stats, f, indent=2)


def fetch_anilist_batch(query: str, variables: dict[str, Any]) -> tuple[list[dict[str, Any]], float]:
    payload = json.dumps({"query": query, "variables": variables}).encode("utf-8")
    for attempt in range(1, 5):
        req = urllib.request.Request(
            ANILIST_URL,
            data=payload,
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json",
                "User-Agent": USER_AGENT,
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                remaining = resp.headers.get("X-RateLimit-Remaining")
                body = json.loads(resp.read().decode("utf-8"))
            media = (body.get("data") or {}).get("Page", {}).get("media") or []
            delay = 2.1
            if remaining is not None and remaining.isdigit() and int(remaining) <= 2:
                delay = 8.0
            return media, delay
        except urllib.error.HTTPError as err:
            if err.code == 429:
                retry_after = float(err.headers.get("Retry-After") or (20 * attempt))
                print(f"      AniList 429 rate limit, waiting {retry_after:.0f}s ...")
                time.sleep(retry_after + 1.0)
            elif err.code >= 500:
                time.sleep(4.0 * attempt)
            else:
                return [], 2.1
        except Exception as exc:
            print(f"      AniList batch error ({exc}), retrying ...")
            time.sleep(3.0 * attempt)
    return [], 2.1


def sync_from_anilist(
    pending: list[dict[str, Any]],
    records: dict[str, dict[str, Any]],
    total_catalog: int,
    max_batches: int,
) -> int:
    if not pending:
        return 0

    query_mal = """
    query ($ids: [Int]) {
      Page(page: 1, perPage: 50) {
        media(idMal_in: $ids, type: ANIME) {
          id
          idMal
          description(asHtml: false)
        }
      }
    }
    """
    batches = chunked(pending, 50)
    if max_batches > 0:
        batches = batches[:max_batches]

    print(f"[2/5] Fetching directly from AniList ({len(pending):,} pending in {len(batches)} batches) ...")
    added = 0
    now_iso = utc_now_iso()

    for idx, batch in enumerate(batches, start=1):
        mal_ids = [e["mal_id"] for e in batch]
        by_mal = {e["mal_id"]: e for e in batch}
        media_list, delay = fetch_anilist_batch(query_mal, {"ids": mal_ids})

        for m in media_list:
            mid = m.get("idMal")
            if not mid:
                continue
            mid = int(mid)
            desc = clean_html_keep_original(str(m.get("description") or ""))
            if not desc:
                continue
            entry = by_mal.get(mid) or {}
            records[str(mid)] = {
                "mal_id": mid,
                "anilist_id": int(m["id"]) if m.get("id") else entry.get("anilist_id"),
                "title": entry.get("title") or "",
                "synopsis": desc,
                "source": "anilist",
                "updated_at": now_iso,
            }
            added += 1

        if idx % 25 == 0 or idx == len(batches):
            print(f"      AniList progress: {idx}/{len(batches)} batches (+{added:,} saved). Checkpointing ...")
            save_outputs(records, total_catalog)

        if idx < len(batches):
            time.sleep(delay)

    # Second pass by anilist_id for entries where idMal isn't linked on AniList
    missing_with_al = [
        e for e in pending
        if str(e["mal_id"]) not in records and e.get("anilist_id")
    ]
    if missing_with_al:
        query_al = """
        query ($ids: [Int]) {
          Page(page: 1, perPage: 50) {
            media(id_in: $ids, type: ANIME) {
              id
              description(asHtml: false)
            }
          }
        }
        """
        al_batches = chunked(missing_with_al, 50)
        print(f"      AniList ID pass: {len(missing_with_al):,} entries in {len(al_batches)} batches ...")
        for idx, batch in enumerate(al_batches, start=1):
            by_al = {int(e["anilist_id"]): e for e in batch if e.get("anilist_id")}
            media_list, delay = fetch_anilist_batch(query_al, {"ids": list(by_al.keys())})
            for m in media_list:
                al_id = m.get("id")
                if not al_id:
                    continue
                entry = by_al.get(int(al_id))
                if not entry:
                    continue
                desc = clean_html_keep_original(str(m.get("description") or ""))
                if not desc:
                    continue
                mid = int(entry["mal_id"])
                records[str(mid)] = {
                    "mal_id": mid,
                    "anilist_id": int(al_id),
                    "title": entry.get("title") or "",
                    "synopsis": desc,
                    "source": "anilist",
                    "updated_at": now_iso,
                }
                added += 1
            if idx < len(al_batches):
                time.sleep(delay)
        save_outputs(records, total_catalog)

    print(f"      AniList added {added:,} synopses.")
    return added


def sync_from_kitsu(
    catalog: dict[int, dict[str, Any]],
    records: dict[str, dict[str, Any]],
    total_catalog: int,
) -> int:
    missing = [e for mid, e in catalog.items() if str(mid) not in records and e.get("kitsu_id")]
    if not missing:
        return 0

    missing.sort(key=priority_key)
    batches = chunked(missing, 20)
    print(f"[3/5] Fetching remaining synopses from Kitsu ({len(missing):,} entries in {len(batches)} batches) ...")
    added = 0
    now_iso = utc_now_iso()

    for idx, batch in enumerate(batches, start=1):
        by_kid = {int(e["kitsu_id"]): e for e in batch if e.get("kitsu_id")}
        ids_param = ",".join(str(k) for k in by_kid.keys())
        url = f"{KITSU_URL}?filter[id]={ids_param}&fields[anime]=synopsis,description&page[limit]=20"
        for attempt in range(1, 3):
            req = urllib.request.Request(
                url,
                headers={"Accept": "application/vnd.api+json", "User-Agent": USER_AGENT},
            )
            try:
                with urllib.request.urlopen(req, timeout=30) as resp:
                    body = json.loads(resp.read().decode("utf-8"))
                for item in body.get("data") or []:
                    kid = int(item.get("id") or 0)
                    entry = by_kid.get(kid)
                    if not entry:
                        continue
                    attrs = item.get("attributes") or {}
                    desc = clean_html_keep_original(str(attrs.get("synopsis") or attrs.get("description") or ""))
                    if not desc:
                        continue
                    mid = int(entry["mal_id"])
                    records[str(mid)] = {
                        "mal_id": mid,
                        "anilist_id": entry.get("anilist_id"),
                        "title": entry.get("title") or "",
                        "synopsis": desc,
                        "source": "kitsu",
                        "updated_at": now_iso,
                    }
                    added += 1
                break
            except Exception:
                time.sleep(1.5 * attempt)

        if idx % 25 == 0 or idx == len(batches):
            save_outputs(records, total_catalog)
        if idx < len(batches):
            time.sleep(0.35)

    print(f"      Kitsu added {added:,} synopses.")
    return added


def fetch_wikidata_wikipedia_map() -> dict[int, str]:
    sparql = """
    SELECT ?malId ?enTitle WHERE {
      ?item wdt:P4086 ?malId .
      ?article schema:about ?item ;
               schema:isPartOf <https://en.wikipedia.org/> ;
               schema:name ?enTitle .
    }
    """
    url = WIKIDATA_SPARQL_URL + "?" + urllib.parse.urlencode({"query": sparql, "format": "json"})
    req = urllib.request.Request(
        url,
        headers={
            "Accept": "application/sparql-results+json",
            "User-Agent": USER_AGENT,
        },
    )
    with urllib.request.urlopen(req, timeout=90) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    mapping: dict[int, str] = {}
    for row in (data.get("results") or {}).get("bindings") or []:
        mal_val = (row.get("malId") or {}).get("value")
        title_val = (row.get("enTitle") or {}).get("value")
        if mal_val and title_val and str(mal_val).isdigit():
            mapping[int(mal_val)] = str(title_val)
    return mapping


def sync_from_wikipedia(
    catalog: dict[int, dict[str, Any]],
    records: dict[str, dict[str, Any]],
    total_catalog: int,
) -> int:
    missing_ids = {mid for mid in catalog if str(mid) not in records}
    if not missing_ids:
        return 0

    print("[4/5] Querying Wikidata -> English Wikipedia for remaining entries ...")
    try:
        wiki_map = fetch_wikidata_wikipedia_map()
    except Exception as exc:
        print(f"      Wikipedia/Wikidata step skipped ({exc}).")
        return 0

    targets = [(mid, wiki_map[mid]) for mid in missing_ids if mid in wiki_map]
    if not targets:
        print("      No extra Wikipedia matches needed.")
        return 0

    batches = chunked(targets, 20)
    added = 0
    now_iso = utc_now_iso()

    for idx, batch in enumerate(batches, start=1):
        titles_param = "|".join(t for _, t in batch)
        params = urllib.parse.urlencode(
            {
                "action": "query",
                "prop": "extracts",
                "exintro": "1",
                "explaintext": "1",
                "redirects": "1",
                "titles": titles_param,
                "format": "json",
            }
        )
        req = urllib.request.Request(f"{WIKIPEDIA_API_URL}?{params}", headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            query_obj = data.get("query") or {}
            norm_map = {n["from"]: n["to"] for n in (query_obj.get("normalized") or [])}
            redir_map = {r["from"]: r["to"] for r in (query_obj.get("redirects") or [])}
            extract_by_title: dict[str, str] = {}
            for page in (query_obj.get("pages") or {}).values():
                t = page.get("title")
                ex = clean_html_keep_original(str(page.get("extract") or ""))
                if t and ex and len(ex) >= 40:
                    extract_by_title[t] = ex

            for mid, orig_title in batch:
                resolved = norm_map.get(orig_title, orig_title)
                resolved = redir_map.get(resolved, resolved)
                extract = extract_by_title.get(resolved) or extract_by_title.get(orig_title)
                if extract:
                    entry = catalog[mid]
                    records[str(mid)] = {
                        "mal_id": mid,
                        "anilist_id": entry.get("anilist_id"),
                        "title": entry.get("title") or "",
                        "synopsis": extract,
                        "source": "wikipedia",
                        "updated_at": now_iso,
                    }
                    added += 1
        except Exception:
            pass

        if idx < len(batches):
            time.sleep(0.25)

    save_outputs(records, total_catalog)
    print(f"      Wikipedia added {added:,} synopses.")
    return added


def sync_from_tmdb(
    catalog: dict[int, dict[str, Any]],
    records: dict[str, dict[str, Any]],
    total_catalog: int,
) -> int:
    if not TMDB_API_KEY:
        print("[5/5] TMDB_API_KEY not set — skipping optional TMDB fallback.")
        return 0

    missing = [e for mid, e in catalog.items() if str(mid) not in records and e.get("tmdb_id")]
    if not missing:
        return 0

    missing.sort(key=priority_key)
    print(f"[5/5] Checking optional TMDB fallback ({len(missing):,} entries) ...")
    added = 0
    now_iso = utc_now_iso()

    for idx, entry in enumerate(missing, start=1):
        tmdb_id = entry["tmdb_id"]
        kind = entry.get("tmdb_type") or ("movie" if entry.get("format") == "MOVIE" else "tv")
        for media_type in (kind, "tv" if kind == "movie" else "movie"):
            url = f"https://api.themoviedb.org/3/{media_type}/{tmdb_id}?api_key={urllib.parse.quote(TMDB_API_KEY)}&language=en-US"
            try:
                req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
                with urllib.request.urlopen(req, timeout=20) as resp:
                    body = json.loads(resp.read().decode("utf-8"))
                overview = clean_html_keep_original(str(body.get("overview") or ""))
                if overview:
                    mid = int(entry["mal_id"])
                    records[str(mid)] = {
                        "mal_id": mid,
                        "anilist_id": entry.get("anilist_id"),
                        "title": entry.get("title") or "",
                        "synopsis": overview,
                        "source": "tmdb",
                        "updated_at": now_iso,
                    }
                    added += 1
                    break
            except Exception:
                continue
        if idx % 25 == 0:
            save_outputs(records, total_catalog)
        time.sleep(0.05)

    save_outputs(records, total_catalog)
    print(f"      TMDB added {added:,} synopses.")
    return added


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(line_buffering=True)

    parser = argparse.ArgumentParser(description="Direct AniList + Kitsu + Wikipedia anime synopsis sync")
    parser.add_argument("--max-batches", type=int, default=0, help="Max AniList 50-item batches per run (0 = all)")
    parser.add_argument("--force", action="store_true", help="Refetch all synopses from scratch")
    args = parser.parse_args()

    catalog = fetch_catalog()
    records = {} if args.force else load_existing()

    pending = [entry for mid, entry in catalog.items() if str(mid) not in records or not records[str(mid)].get("synopsis")]
    pending.sort(key=priority_key)

    print(f"      Existing cached: {len(records):,} | Pending lookup: {len(pending):,}")

    sync_from_anilist(pending, records, len(catalog), args.max_batches)
    sync_from_kitsu(catalog, records, len(catalog))
    sync_from_wikipedia(catalog, records, len(catalog))
    sync_from_tmdb(catalog, records, len(catalog))

    save_outputs(records, len(catalog))
    print(f"Done. Total synopses saved: {len(records):,}/{len(catalog):,}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

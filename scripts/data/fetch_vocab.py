#!/usr/bin/env python3
"""Download the official HSK 3.0 word list and trim it to levels 1–6.

Source: hsk3-vocabulary v2026.11.7 (CC BY 4.0) by Yujay — hanzidrill.com/open-data.
Word list from 《中文水平考试 HSK 考试大纲》 (CLEC, 2025; in force July 2026).

Output: src/data/hsk-words.json — 5,400 compact records:
  { id, h (hanzi), p (pinyin), e (English), l (level),
    ez / ep / ee (example zh / pinyin / en), t (topic tags) }
"""

from __future__ import annotations

import json
import sys
import time
import urllib.request
from collections import Counter
from pathlib import Path

PRIMARY_URL = "https://raw.githubusercontent.com/itsyujay/hsk3-vocabulary/v2026.11.7/dist/hsk3_words.json"
FALLBACK_URL = "https://hanzidrill.com/downloads/hsk3_words.json"
OUT_PATH = Path(__file__).resolve().parents[2] / "src" / "data" / "hsk-words.json"
EXPECTED = {1: 300, 2: 200, 3: 500, 4: 1000, 5: 1600, 6: 1800}


def fetch(url: str, attempts: int = 3) -> bytes:
    last_error: Exception | None = None
    for attempt in range(1, attempts + 1):
        try:
            request = urllib.request.Request(
                url, headers={"User-Agent": "ka-hsk-flashcards-data-build/1.0"}
            )
            with urllib.request.urlopen(request, timeout=60) as response:
                return response.read()
        except Exception as error:  # noqa: BLE001 - retry any network error
            last_error = error
            print(f"  attempt {attempt}/{attempts} failed for {url}: {error}", file=sys.stderr)
            if attempt < attempts:
                time.sleep(2 * attempt)
    raise RuntimeError(f"Could not download {url}: {last_error}")


def main() -> int:
    raw: bytes | None = None
    for url in (PRIMARY_URL, FALLBACK_URL):
        try:
            raw = fetch(url)
            print(f"Downloaded {len(raw):,} bytes from {url}")
            break
        except RuntimeError as error:
            print(f"Warning: {error}", file=sys.stderr)
    if raw is None:
        print("All vocabulary sources failed.", file=sys.stderr)
        return 1

    source = json.loads(raw.decode("utf-8"))
    rows = [row for row in source if row.get("level") in EXPECTED]
    rows.sort(key=lambda row: row["no"])

    records = [
        {
            "id": int(row["no"]),
            "h": row["hanzi"],
            "p": row["pinyin"],
            "e": row["en"],
            "l": row["level"],
            "ez": row["example_zh"],
            "ep": row["example_pinyin"],
            "ee": row["example_en"],
            "t": row.get("topic_tags") or [],
        }
        for row in rows
    ]

    counts = Counter(record["l"] for record in records)
    assert len(records) == sum(EXPECTED.values()), f"Expected 5,400 words, got {len(records)}"
    assert counts == Counter(EXPECTED), f"Unexpected level counts: {counts}"
    assert [record["id"] for record in records] == list(range(1, 5401)), "IDs must be 1..5400"
    assert all(all([r["h"], r["p"], r["e"], r["ez"], r["ep"], r["ee"]]) for r in records)
    assert records[0]["h"] == "爱", "First official word should be 爱"

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(
        json.dumps(records, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )
    size_kb = OUT_PATH.stat().st_size / 1024
    print(f"Wrote {len(records):,} words to {OUT_PATH.relative_to(OUT_PATH.parents[2])} ({size_kb:.0f} KB)")
    print("Levels:", dict(sorted(counts.items())))
    print("First word:", records[0]["h"], records[0]["p"], "—", records[0]["e"])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

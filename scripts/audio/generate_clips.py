#!/usr/bin/env python3
"""
Generate natural Mandarin clips for Kǎ with Microsoft Edge neural TTS.

Usage:
  python scripts/audio/generate_clips.py --level 1 --concurrency 10
  python scripts/audio/generate_clips.py --all

Clips are cached by word id in scripts/audio-work/clips/<id>.mp3, so re-runs
only fetch missing or broken clips. Requires: edge-tts (7.4.2 tested).
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import random
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WORDS_PATH = ROOT / "src/data/hsk-words.json"
DEFAULT_OUT = ROOT / "scripts/audio-work/clips"
VOICE = "zh-CN-XiaoxiaoNeural"
RATE = "-4%"

LEVEL_RANGES = {1: (1, 300), 2: (301, 500), 3: (501, 1000), 4: (1001, 2000), 5: (2001, 3600), 6: (3601, 5400)}


def looks_valid(path: Path) -> bool:
    try:
        if path.stat().st_size < 1200:
            return False
        with path.open("rb") as fh:
            head = fh.read(3)
        return head[:3] == b"ID3" or head[0] == 0xFF
    except OSError:
        return False


async def synth_one(edge_tts, sem: asyncio.Semaphore, wid: int, text: str, out_dir: Path, voice: str, rate: str) -> tuple[int, str | None]:
    target = out_dir / f"{wid}.mp3"
    if looks_valid(target):
        return wid, None

    attempts = 5
    for attempt in range(1, attempts + 1):
        try:
            async with sem:
                async def run():
                    comm = edge_tts.Communicate(text, voice, rate=rate)
                    chunks = []
                    async for chunk in comm.stream():
                        if chunk.get("type") == "audio":
                            chunks.append(chunk["data"])
                    return b"".join(chunks)

                data = await asyncio.wait_for(run(), timeout=25)
            if len(data) < 1200 or not (data[:3] == b"ID3" or data[0] == 0xFF):
                raise RuntimeError(f"short/invalid audio ({len(data)} bytes)")
            tmp = out_dir / f".{wid}.{os.getpid()}.part"
            tmp.write_bytes(data)
            os.replace(tmp, target)
            return wid, None
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001 - network service can fail many ways
            if attempt == attempts:
                return wid, f"{type(exc).__name__}: {exc}"[:220]
            await asyncio.sleep(0.8 * attempt + random.random() * 0.7)
    return wid, "retries exhausted"


async def generate(words: list[dict], out_dir: Path, concurrency: int, voice: str, rate: str) -> list[tuple[int, str]]:
    import edge_tts

    out_dir.mkdir(parents=True, exist_ok=True)
    pending = [w for w in words if not looks_valid(out_dir / f"{w['id']}.mp3")]
    total = len(pending)
    if total == 0:
        print(f"all {len(words)} clips already cached", flush=True)
        return []

    sem = asyncio.Semaphore(concurrency)
    queue: asyncio.Queue[dict] = asyncio.Queue()
    for w in pending:
        queue.put_nowait(w)

    failures: list[tuple[int, str]] = []
    done = 0
    started = time.time()
    lock = asyncio.Lock()

    async def worker():
        nonlocal done
        while True:
            try:
                w = queue.get_nowait()
            except asyncio.QueueEmpty:
                return
            wid, err = await synth_one(edge_tts, sem, int(w["id"]), str(w["h"]), out_dir, voice, rate)
            async with lock:
                done += 1
                if err:
                    failures.append((wid, err))
                    print(f"  ! {wid} {w['h']}: {err}", flush=True)
                if done % 25 == 0 or done == total:
                    elapsed = max(time.time() - started, 0.001)
                    rate_n = done / elapsed
                    left = (total - done) / rate_n if rate_n else 0
                    print(f"  {done}/{total} clips · {rate_n:.1f}/s · ~{left:.0f}s left", flush=True)
            queue.task_done()

    workers = [asyncio.create_task(worker()) for _ in range(min(concurrency, total))]
    await asyncio.gather(*workers)
    return failures


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--level", type=int, choices=[1, 2, 3, 4, 5, 6])
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--concurrency", type=int, default=9)
    ap.add_argument("--voice", default=VOICE)
    ap.add_argument("--rate", default=RATE)
    ap.add_argument("--out", default=str(DEFAULT_OUT))
    ap.add_argument("--limit", type=int, default=0, help="debug: only first N words in selection")
    args = ap.parse_args()

    if not args.all and not args.level:
        ap.error("pass --level N or --all")

    words = json.loads(WORDS_PATH.read_text(encoding="utf-8"))
    levels = [1, 2, 3, 4, 5, 6] if args.all else [args.level]
    out_dir = Path(args.out)

    all_failures: list[tuple[int, str]] = []
    for level in levels:
        lo, hi = LEVEL_RANGES[level]
        subset = [w for w in words if lo <= int(w["id"]) <= hi]
        if args.limit:
            subset = subset[: args.limit]
        missing_before = sum(1 for w in subset if not looks_valid(out_dir / f"{w['id']}.mp3"))
        print(f"HSK {level}: {len(subset)} words, {missing_before} missing", flush=True)
        failures = asyncio.run(generate(subset, out_dir, args.concurrency, args.voice, args.rate))
        for wid, err in failures:
            all_failures.append((wid, err))
        remaining = [w for w in subset if not looks_valid(out_dir / f"{w['id']}.mp3")]
        if remaining:
            ids = ", ".join(str(w["id"]) for w in remaining[:30])
            print(f"HSK {level}: {len(remaining)} clips still missing ({ids}{'…' if len(remaining) > 30 else ''})", flush=True)
            return 2
        print(f"HSK {level}: all {len(subset)} clips ready", flush=True)

    if all_failures:
        (ROOT / "scripts/audio-work/failures.log").write_text(
            "\n".join(f"{wid}\t{err}" for wid, err in all_failures) + "\n", encoding="utf-8"
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""
Generate natural Mandarin clips for Kǎ with Microsoft Edge neural TTS.

Usage:
  python scripts/audio/generate_clips.py --level 1 --concurrency 10
  python scripts/audio/generate_clips.py --all

Most words are spoken as-is. Words listed in scripts/audio/pronunciation-map.json
use a corrected text (homophone for a polyphonic character) or are cut out of a
natural carrier phrase with Edge word-boundary timings so the reading and tone
match the pinyin in src/data/hsk-words.json.

Clips are cached by word id in scripts/audio-work/clips-v3/<id>.mp3, so re-runs
only fetch missing or broken clips. Requires: edge-tts (7.4.2 tested),
imageio-ffmpeg, numpy.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import random
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WORDS_PATH = ROOT / "src/data/hsk-words.json"
PRON_MAP_PATH = ROOT / "scripts/audio/pronunciation-map.json"
DEFAULT_OUT = ROOT / "scripts/audio-work/clips-v3"
VOICE = "zh-CN-XiaoxiaoNeural"
RATE = "-4%"
SR = 24_000
BITRATE = "64k"

LEVEL_RANGES = {1: (1, 300), 2: (301, 500), 3: (501, 1000), 4: (1001, 2000), 5: (2001, 3600), 6: (3601, 5400)}


def looks_valid(path: Path) -> bool:
    try:
        if path.stat().st_size < 800:
            return False
        with path.open("rb") as fh:
            head = fh.read(3)
        return head[:3] == b"ID3" or head[0] == 0xFF
    except OSError:
        return False


def _ffmpeg() -> str:
    import imageio_ffmpeg

    return imageio_ffmpeg.get_ffmpeg_exe()


def _decode_pcm(mp3: bytes) -> "object":
    """Decode MP3 bytes to mono 24 kHz float32 PCM."""
    import numpy as np

    proc = subprocess.run(
        [_ffmpeg(), "-v", "error", "-i", "pipe:0", "-f", "s16le", "-ac", "1", "-ar", str(SR), "-"],
        input=mp3,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=True,
    )
    pcm = np.frombuffer(proc.stdout, dtype="<i2").astype(np.float32) / 32768.0
    if pcm.size == 0:
        raise RuntimeError("decoded audio is empty")
    return pcm


def _encode_mp3(pcm: "object") -> bytes:
    """Encode mono 24 kHz float32 PCM to a raw MP3 stream."""
    import numpy as np

    samples = np.clip(np.asarray(pcm) * 32768.0, -32768, 32767).astype("<i2")
    proc = subprocess.run(
        [
            _ffmpeg(), "-y", "-v", "error",
            "-f", "s16le", "-ar", str(SR), "-ac", "1", "-i", "pipe:0",
            "-c:a", "libmp3lame", "-b:a", BITRATE, "-ar", str(SR), "-ac", "1",
            "-write_xing", "0", "-id3v2_version", "0", "-f", "mp3", "pipe:1",
        ],
        input=samples.tobytes(),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=True,
    )
    if len(proc.stdout) < 400:
        raise RuntimeError(f"encoded clip too small ({len(proc.stdout)} bytes)")
    return proc.stdout


def _find_event(events: list[dict], label: str) -> dict:
    for event in events:
        if event.get("text") == label:
            return event
    raise RuntimeError(f"word boundary {label!r} not found in {[e.get('text') for e in events]}")


def _valley_end(pcm, start: float, end: float, hi: float) -> float:
    """End a single-syllable cut at the quiet gap before the next syllable.

    Looks at the last part of the target span for an energy minimum that is at
    least ~7 dB below the span median (a stop closure or the tail of a coda).
    Returns `hi` unchanged when no clear gap exists, so voiced continuations
    (e.g. 冲 before 你) are not cut short.
    """
    import numpy as np

    win, hop = int(0.025 * SR), int(0.005 * SR)
    a = int(round((start + 0.45 * max(0.0, hi - start)) * SR))
    b = int(round(hi * SR))
    if b - a < win * 4:
        return hi
    rms, centers = [], []
    cursor = a
    while cursor + win <= b:
        frame = pcm[cursor:cursor + win]
        rms.append(float(np.sqrt(np.mean(frame * frame))))
        centers.append((cursor + win / 2) / SR)
        cursor += hop
    if len(rms) < 4:
        return hi
    median = float(np.median(rms))
    idx = int(np.argmin(rms))
    if median <= 0.0 or rms[idx] > 0.45 * median:
        return hi
    return min(hi, centers[idx] + 0.02)


def _valley_split(pcm, start: float, end: float) -> float:
    """Find the quietest point between the two syllables of a spoken span.

    Edge word boundaries often start a little before the audible speech, so
    first find the active (non-silent) region, then look for an energy valley
    in the middle of that active region.
    """
    import numpy as np

    first = max(0, int((start - 0.05) * SR))
    last = min(int(pcm.size), int((end + 0.04) * SR))
    span = pcm[first:last]
    active = np.flatnonzero(np.abs(span) > 0.008)
    if active.size == 0:
        return (start + end) / 2
    a = first + int(active[0])
    b = first + int(active[-1]) + 1
    if b - a < int(0.08 * SR):
        return (start + end) / 2
    win = int(0.03 * SR)
    hop = int(0.01 * SR)
    energies: list[float] = []
    centers: list[int] = []
    cursor = a
    while cursor + win <= b:
        frame = pcm[cursor : cursor + win]
        energies.append(float(np.sqrt(np.mean(frame * frame))))
        centers.append(cursor + win // 2)
        cursor += hop
    if len(energies) < 5:
        return (a + b) / (2 * SR)
    smoothed = [
        float(np.mean(energies[max(0, i - 1) : min(len(energies), i + 2)]))
        for i in range(len(energies))
    ]
    lo = int(len(smoothed) * 0.28)
    hi = max(lo + 1, int(len(smoothed) * 0.72))
    index = lo + int(np.argmin(smoothed[lo:hi]))
    return centers[index] / SR


def _cut_carrier(audio: bytes, events: list[dict], take: dict) -> bytes:
    """Slice the target word or syllable out of a carrier phrase.

    Edge word-boundary timestamps run ahead of the audible audio: the first
    word is always reported at ~0.10 s while the first sound lands near
    0.19-0.20 s. The lead varies a little per utterance, so measure it from
    the utterance itself before trusting any boundary. Without this shift the
    cut lands mid-sound and the clip ends with a hard click.
    """
    import numpy as np

    pcm = _decode_pcm(audio)
    audible = np.flatnonzero(np.abs(pcm) > 0.004)
    ordered = sorted(events, key=lambda e: int(e["offset"]))
    lead = (audible[0] / SR - int(ordered[0]["offset"]) / 1e7) if audible.size else 0.09
    lead = min(max(lead, 0.0), 0.16)

    event = _find_event(events, str(take["label"]))
    start = int(event["offset"]) / 1e7 + lead
    end = start + int(event["duration"]) / 1e7
    following = sorted(
        int(e["offset"]) / 1e7 + lead for e in ordered if int(e["offset"]) > int(event["offset"])
    )
    part = take.get("part")
    if part:
        split = _valley_split(pcm, start, end)
        if part == "first":
            lo, hi = start - 0.03, split + 0.015
        elif part == "last":
            lo, hi = split - 0.015, end + 0.04
        else:
            raise RuntimeError(f"unknown take.part {part!r}")
    else:
        lo, hi = start - 0.03, end + 0.04
        if following:
            # A single syllable that is not the last word of the carrier can
            # run straight into the next syllable (着 in 看着办, 得 in 得走了).
            # Never read past the next word's start, and when the neighbour
            # starts with a stop or affricate, end at the quiet closure before
            # it instead of clipping the vowel or dragging the next onset in.
            hi = min(hi, following[0] - 0.01)
            if take.get("valley_end"):
                hi = min(hi, _valley_end(pcm, start, end, hi))
    lo = max(0.0, lo)
    hi = min(pcm.size / SR, hi)
    a, b = int(round(lo * SR)), int(round(hi * SR))
    segment = pcm[a:b]
    if segment.size < int(0.05 * SR):
        raise RuntimeError(f"carrier slice too short ({segment.size} samples)")
    # Trim only the digital silence at the edges; never cut into the sound.
    active = np.flatnonzero(np.abs(segment) > 0.004)
    if active.size == 0:
        raise RuntimeError("carrier slice is silent")
    trim_head = max(0, int(active[0]) - int(0.02 * SR))
    trim_tail = min(segment.size, int(active[-1]) + int(0.035 * SR))
    segment = segment[trim_head:trim_tail].astype(np.float32).copy()
    # Soft edges: no clicks, and a longer fade-out so a final nasal or vowel
    # tail never stops at full level.
    fade_in = min(int(0.008 * SR), segment.size // 4)
    fade_out = min(int(0.018 * SR), segment.size // 3)
    if fade_in > 1:
        segment[:fade_in] *= np.linspace(0.0, 1.0, fade_in, dtype=np.float32)
    if fade_out > 1:
        segment[-fade_out:] *= np.linspace(1.0, 0.0, fade_out, dtype=np.float32)
    return _encode_mp3(segment)


async def _fetch(edge_tts, text: str, voice: str, rate: str, boundary: str):
    comm = edge_tts.Communicate(text, voice, rate=rate, boundary=boundary)
    audio = bytearray()
    events: list[dict] = []
    async for chunk in comm.stream():
        if chunk.get("type") == "audio":
            audio.extend(chunk["data"])
        elif chunk.get("type") == "WordBoundary":
            events.append(chunk)
    return bytes(audio), events


async def synth_one(
    edge_tts,
    sem: asyncio.Semaphore,
    wid: int,
    text: str,
    out_dir: Path,
    voice: str,
    rate: str,
    take: dict | None = None,
) -> tuple[int, str | None]:
    target = out_dir / f"{wid}.mp3"
    if looks_valid(target):
        return wid, None

    attempts = 5
    for attempt in range(1, attempts + 1):
        try:
            async with sem:

                async def run():
                    data, events = await _fetch(
                        edge_tts, text, voice, rate, "WordBoundary" if take else "SentenceBoundary"
                    )
                    if take:
                        if not events:
                            raise RuntimeError("carrier returned no word boundaries")
                        return _cut_carrier(data, events, take)
                    return data

                data = await asyncio.wait_for(run(), timeout=35)
            if len(data) < 800 or not (data[:3] == b"ID3" or data[0] == 0xFF):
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


async def generate(
    words: list[dict],
    pron: dict[str, dict],
    out_dir: Path,
    concurrency: int,
    voice: str,
    rate: str,
) -> list[tuple[int, str]]:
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
            entry = pron.get(str(w["id"])) or {}
            text = str(entry.get("say") or w["h"])
            take = entry.get("take")
            wid, err = await synth_one(
                edge_tts, sem, int(w["id"]), text, out_dir, voice, rate, take
            )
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
    ap.add_argument("--concurrency", type=int, default=10)
    ap.add_argument("--voice", default=VOICE)
    ap.add_argument("--rate", default=RATE)
    ap.add_argument("--out", default=str(DEFAULT_OUT))
    ap.add_argument("--limit", type=int, default=0, help="debug: only first N words in selection")
    args = ap.parse_args()

    if not args.all and not args.level:
        ap.error("pass --level N or --all")

    words = json.loads(WORDS_PATH.read_text(encoding="utf-8"))
    pron: dict[str, dict] = {}
    if PRON_MAP_PATH.exists():
        pron = json.loads(PRON_MAP_PATH.read_text(encoding="utf-8"))
    else:
        print(f"warning: {PRON_MAP_PATH} missing; using plain word text", flush=True)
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
        failures = asyncio.run(generate(subset, pron, out_dir, args.concurrency, args.voice, args.rate))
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

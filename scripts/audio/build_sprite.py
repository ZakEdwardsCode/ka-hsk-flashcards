#!/usr/bin/env python3
"""
Stitch cached word clips into small MP3 chunks for one HSK level and update
src/data/audio-map.json (schema v2) with exact per-chunk [start, end] timings.

Usage: python scripts/audio/build_sprite.py --level 1

Why chunks: a whole HSK level decoded to floating-point PCM is up to ~143 MB
for HSK 6. Chunks stay <= 120 s and <= 150 clips, so the browser decodes at
most ~11.5 MB at a time, the first tap on any level fetches a small file and a
long decode is less likely to fail on a phone.

Timeline: each clip is decoded to mono 24 kHz PCM, lightly trimmed, padded with
80 ms silence on both sides, grouped into chunks in word-id order, then each
chunk is concatenated and encoded once at 64 kbps mono. The silence padding
absorbs MP3 encoder delay, so speech never gets clipped.
Requires: imageio-ffmpeg, numpy.
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import imageio_ffmpeg
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
WORDS_PATH = ROOT / "src/data/hsk-words.json"
MANIFEST_PATH = ROOT / "src/data/audio-map.json"
CLIPS_DIR = ROOT / "scripts/audio-work/clips-v3"
AUDIO_DIR = ROOT / "public/audio"
VOICE = "zh-CN-XiaoxiaoNeural"

LEVEL_RANGES = {1: (1, 300), 2: (301, 500), 3: (501, 1000), 4: (1001, 2000), 5: (2001, 3600), 6: (3601, 5400)}
SR = 24_000
PAD_SEC = 0.08
PAD = int(SR * PAD_SEC)
TRIM_MARGIN = int(SR * 0.03)   # keep 30 ms around first/last audible sample
SILENCE_LEVEL = 150            # ~ -46 dBFS; low enough for soft consonants
BITRATE = "64k"
MAX_CHUNK_SECONDS = 120.0
MAX_CHUNK_CLIPS = 150

FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()


def decode_clip(wid: int) -> tuple[int, np.ndarray]:
    path = CLIPS_DIR / f"{wid}.mp3"
    proc = subprocess.run(
        [FFMPEG, "-v", "error", "-i", str(path), "-f", "s16le", "-ac", "1", "-ar", str(SR), "-"],
        check=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    samples = np.frombuffer(proc.stdout, dtype="<i2").astype(np.int32)
    if samples.size == 0:
        raise RuntimeError(f"empty decode for clip {wid}")
    active = np.flatnonzero(np.abs(samples) > SILENCE_LEVEL)
    if active.size:
        start = max(0, int(active[0]) - TRIM_MARGIN)
        end = min(samples.size, int(active[-1]) + 1 + TRIM_MARGIN)
        samples = samples[start:end]
    padded = np.concatenate(
        [np.zeros(PAD, dtype=np.int32), samples, np.zeros(PAD, dtype=np.int32)]
    ).astype("<i2")
    return wid, padded


def probe_duration(path: Path) -> float:
    proc = subprocess.run(
        [FFMPEG, "-hide_banner", "-i", str(path), "-f", "null", "-"],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    for line in proc.stderr.splitlines():
        if "Duration:" in line:
            stamp = line.split("Duration:")[1].split(",")[0].strip()
            hh, mm, ss = stamp.split(":")
            return int(hh) * 3600 + int(mm) * 60 + float(ss)
    raise RuntimeError(f"could not read duration of {path}")


def plan_chunks(
    ids: list[int],
    lengths: dict[int, int],
    max_seconds: float,
    max_clips: int,
) -> list[list[int]]:
    """Greedy, order-preserving split by padded duration and clip count."""
    max_samples = int(round(max_seconds * SR))
    chunks: list[list[int]] = []
    current: list[int] = []
    current_samples = 0
    for wid in ids:
        size = lengths[wid]
        over_time = current and current_samples + size > max_samples
        over_count = len(current) >= max_clips
        if current and (over_time or over_count):
            chunks.append(current)
            current = []
            current_samples = 0
        current.append(wid)
        current_samples += size
    if current:
        chunks.append(current)
    return chunks


def build_chunk(
    level: int,
    part: int,
    ids: list[int],
    arrays: dict[int, np.ndarray],
    work: Path,
) -> dict:
    """Encode one chunk MP3 and return its manifest fragment."""
    pcm_path = work / f"hsk-{level}-{part}.pcm"
    tmp_mp3 = AUDIO_DIR / f".hsk-{level}-{part}.tmp.mp3"
    out_path = AUDIO_DIR / f"hsk-{level}-{part}.mp3"

    clips: dict[str, list[float]] = {}
    cursor = 0
    with pcm_path.open("wb") as pcm:
        for wid in ids:
            arr = arrays[wid]
            start = cursor / SR
            end = (cursor + arr.size) / SR
            clips[str(wid)] = [round(start, 3), round(end, 3)]
            cursor += arr.size
            pcm.write(arr.tobytes())

    pcm_duration = cursor / SR
    cmd = [
        FFMPEG, "-y", "-v", "error",
        "-f", "s16le", "-ar", str(SR), "-ac", "1", "-i", str(pcm_path),
        "-c:a", "libmp3lame", "-b:a", BITRATE, "-ar", str(SR), "-ac", "1",
        "-write_xing", "0", "-id3v2_version", "0",
        str(tmp_mp3),
    ]
    subprocess.run(cmd, check=True)
    os.replace(tmp_mp3, out_path)
    pcm_path.unlink(missing_ok=True)

    decoded = probe_duration(out_path)
    if decoded + 0.35 < pcm_duration:
        raise RuntimeError(
            f"HSK {level} part {part}: encoded duration {decoded:.2f}s shorter than timeline {pcm_duration:.2f}s"
        )
    duration = round(max(decoded, pcm_duration) + 0.05, 3)
    last_end = round(cursor / SR, 3)
    if last_end > decoded + 0.08:
        raise RuntimeError(
            f"HSK {level} part {part}: last clip ends at {last_end:.3f}s beyond decoded audio {decoded:.3f}s"
        )

    size_mb = out_path.stat().st_size / 1_000_000
    print(
        f"  part {part}: ids {ids[0]}–{ids[-1]} · {len(ids)} clips · timeline {last_end:.2f}s · "
        f"decoded {decoded:.2f}s · {size_mb:.2f} MB",
        flush=True,
    )
    return {
        "src": f"/audio/hsk-{level}-{part}.mp3",
        "duration": duration,
        "clips": clips,
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--level", type=int, required=True, choices=[1, 2, 3, 4, 5, 6])
    ap.add_argument("--max-seconds", type=float, default=MAX_CHUNK_SECONDS)
    ap.add_argument("--max-clips", type=int, default=MAX_CHUNK_CLIPS)
    args = ap.parse_args()
    level = args.level

    words = json.loads(WORDS_PATH.read_text(encoding="utf-8"))
    lo, hi = LEVEL_RANGES[level]
    ids = [int(w["id"]) for w in words if lo <= int(w["id"]) <= hi]

    missing = [wid for wid in ids if not (CLIPS_DIR / f"{wid}.mp3").exists()]
    if missing:
        print(f"HSK {level}: {len(missing)} clips missing, not building chunks (first: {missing[:12]})", flush=True)
        return 2

    AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    work = ROOT / "scripts/audio-work"
    work.mkdir(parents=True, exist_ok=True)

    print(f"HSK {level}: decoding {len(ids)} cached clips…", flush=True)
    arrays: dict[int, np.ndarray] = {}
    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = [pool.submit(decode_clip, wid) for wid in ids]
        for fut in as_completed(futures):
            wid, arr = fut.result()
            arrays[wid] = arr

    lengths = {wid: int(arrays[wid].size) for wid in ids}
    total_seconds = sum(lengths.values()) / SR
    groups = plan_chunks(ids, lengths, args.max_seconds, args.max_clips)
    print(
        f"HSK {level}: {len(ids)} clips · {total_seconds:.2f}s → {len(groups)} chunk(s) "
        f"(≤{args.max_seconds:g}s, ≤{args.max_clips} clips each)",
        flush=True,
    )

    chunks: list[dict] = []
    for part, group in enumerate(groups, start=1):
        chunks.append(build_chunk(level, part, group, arrays, work))

    # Remove the old single-file sprite and any stale part files for this level.
    keep = {Path(chunk["src"]).name for chunk in chunks}
    for candidate in sorted(AUDIO_DIR.glob(f"hsk-{level}*.mp3")):
        if candidate.name not in keep:
            candidate.unlink()
            print(f"  removed stale {candidate.name}", flush=True)

    manifest: dict = {"version": 2, "voice": VOICE, "levels": {}}
    if MANIFEST_PATH.exists():
        try:
            loaded = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
            if isinstance(loaded, dict) and isinstance(loaded.get("levels"), dict):
                for key, value in loaded["levels"].items():
                    # Only carry over schema-v2 levels; v1 entries are replaced per level.
                    if isinstance(value, dict) and isinstance(value.get("chunks"), list):
                        manifest["levels"][key] = value
        except Exception:  # noqa: BLE001
            pass
    manifest["version"] = 2
    manifest["voice"] = VOICE
    manifest["levels"][str(level)] = {
        "duration": round(sum(chunk["duration"] for chunk in chunks), 3),
        "chunks": chunks,
    }
    manifest["levels"] = {
        k: manifest["levels"][k] for k in sorted(manifest["levels"], key=lambda x: int(x))
    }
    tmp_manifest = MANIFEST_PATH.with_suffix(".json.tmp")
    tmp_manifest.write_text(
        json.dumps(manifest, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )
    os.replace(tmp_manifest, MANIFEST_PATH)

    total_bytes = sum((AUDIO_DIR / Path(c["src"]).name).stat().st_size for c in chunks)
    sizes = [c["duration"] for c in chunks]
    print(
        f"HSK {level}: OK · {len(ids)} clips in {len(chunks)} chunk(s) · "
        f"chunk durations {min(sizes):.1f}–{max(sizes):.1f}s · {total_bytes / 1_000_000:.2f} MB total",
        flush=True,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())

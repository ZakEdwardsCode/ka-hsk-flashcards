#!/usr/bin/env python3
"""
Validate Kǎ's chunked voice sprites (audio-map schema v2) against the word list.

Usage:
  python scripts/audio/validate_audio.py            # final: every HSK 1–6 word required
  python scripts/audio/validate_audio.py --allow-partial

Checks chunk files, id coverage (each word exactly once, in order), chunk size
limits (≤ 300 clips and ≤ ~240 s), monotonic [start, end] timings inside each
chunk, decoded duration, waveform energy of every clip, and that no stale
single-file sprites or unreferenced MP3s remain.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

import imageio_ffmpeg
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
WORDS_PATH = ROOT / "src/data/hsk-words.json"
MANIFEST_PATH = ROOT / "src/data/audio-map.json"
PUBLIC = ROOT / "public"
FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
SR = 24_000
LEVEL_RANGES = {1: (1, 300), 2: (301, 500), 3: (501, 1000), 4: (1001, 2000), 5: (2001, 3600), 6: (3601, 5400)}
MAX_CHUNK_CLIPS = 300
MAX_CHUNK_TIMELINE_SEC = 240.1   # 240 s PCM + rounding of millisecond timings


def decode(path: Path) -> np.ndarray:
    proc = subprocess.run(
        [FFMPEG, "-v", "error", "-i", str(path), "-f", "s16le", "-ac", "1", "-ar", str(SR), "-"],
        check=True,
        stdout=subprocess.PIPE,
    )
    return np.frombuffer(proc.stdout, dtype="<i2").astype(np.int32)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--allow-partial", action="store_true")
    args = ap.parse_args()

    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    levels = manifest.get("levels", {})
    problems: list[str] = []
    total_clips = 0
    total_bytes = 0
    max_buffer_mb = 0.0
    max_chunk_timeline = 0.0
    referenced_files: set[str] = set()

    expected_all = set(range(1, 5401))
    present_all: set[int] = set()

    if manifest.get("version") != 2:
        problems.append(f"manifest version is {manifest.get('version')!r}, expected 2")

    for level, (lo, hi) in LEVEL_RANGES.items():
        key = str(level)
        if key not in levels:
            if not args.allow_partial:
                problems.append(f"HSK {level}: missing from manifest")
            print(f"HSK {level}: — not built yet —")
            continue

        entry = levels[key]
        chunks = entry.get("chunks") if isinstance(entry, dict) else None
        if not isinstance(chunks, list) or not chunks:
            problems.append(f"HSK {level}: no chunks list")
            print(f"HSK {level}: FAIL no chunks list")
            continue

        expected_ids = list(range(lo, hi + 1))
        cursor = lo
        level_ids: list[int] = []
        level_bytes = 0
        level_timeline = 0.0
        level_chunk_durations = 0.0
        level_max_timeline = 0.0
        level_max_buffer_mb = 0.0
        level_clip_count = 0
        level_active: list[float] = []
        level_bad_chunks: list[str] = []

        print(f"HSK {level}: {len(chunks)} chunk(s)")

        for part, chunk in enumerate(chunks, start=1):
            prefix = f"HSK {level} part {part}"
            chunk_problems: list[str] = []

            if not isinstance(chunk, dict):
                problems.append(f"{prefix}: not an object")
                level_bad_chunks.append(prefix)
                continue

            src_rel = chunk.get("src")
            expected_src = f"/audio/hsk-{level}-{part}.mp3"
            if src_rel != expected_src:
                chunk_problems.append(f"src {src_rel!r} != {expected_src!r}")
            src = PUBLIC / str(src_rel).lstrip("/")
            referenced_files.add(src.name)
            if not src.exists():
                chunk_problems.append(f"file missing {src}")
                problems.extend(f"{prefix}: {p}" for p in chunk_problems)
                level_bad_chunks.append(prefix)
                print(f"  part {part}/{len(chunks)}: FAIL missing {src.name}")
                continue

            clips = chunk.get("clips")
            if not isinstance(clips, dict) or not clips:
                chunk_problems.append("clips missing/empty")
                clips = {}

            got_ids: list[int] = []
            for raw_id in clips.keys():
                try:
                    got_ids.append(int(raw_id))
                except (TypeError, ValueError):
                    chunk_problems.append(f"non-numeric clip key {raw_id!r}")
            got_ids.sort()

            if len(got_ids) > MAX_CHUNK_CLIPS:
                chunk_problems.append(f"{len(got_ids)} clips exceeds limit {MAX_CHUNK_CLIPS}")
            if got_ids:
                if got_ids != list(range(got_ids[0], got_ids[0] + len(got_ids))):
                    chunk_problems.append("clip ids are not contiguous")
                if got_ids[0] != cursor:
                    chunk_problems.append(f"expected first id {cursor}, got {got_ids[0]}")
                elif got_ids[-1] > hi:
                    chunk_problems.append(f"ids run past HSK level end {hi}")
                cursor = got_ids[-1] + 1

            level_ids.extend(got_ids)
            decoded = decode(src)
            decoded_dur = decoded.size / SR
            max_peak = int(np.abs(decoded).max()) if decoded.size else 0
            last_end = 0.0
            first_clip = True

            for wid in got_ids:
                pair = clips.get(str(wid))
                if not isinstance(pair, list) or len(pair) != 2:
                    chunk_problems.append(f"{wid}: no clip")
                    continue
                try:
                    start, end = float(pair[0]), float(pair[1])
                except (TypeError, ValueError):
                    chunk_problems.append(f"{wid}: non-numeric timing {pair}")
                    continue
                if not (0 <= start < end):
                    chunk_problems.append(f"{wid}: bad range {pair}")
                    continue
                if first_clip and start > 0.011:
                    chunk_problems.append(f"{wid}: first clip starts at {start:.3f}s, expected 0")
                first_clip = False
                if start + 0.0005 < last_end:
                    chunk_problems.append(f"{wid}: overlaps previous ({start} < {last_end})")
                if end - start < 0.18 or end - start > 9.0:
                    chunk_problems.append(f"{wid}: odd length {end - start:.2f}s")
                last_end = max(last_end, end)

                a = int(round(start * SR))
                b = min(int(round(end * SR)), decoded.size)
                if b - a < 100:
                    chunk_problems.append(f"{wid}: outside decoded audio")
                    continue
                window = decoded[a:b]
                active = np.flatnonzero(np.abs(window) > 260)
                if active.size == 0:
                    chunk_problems.append(f"{wid}: silent clip")
                    continue
                level_active.append(float((active[-1] - active[0] + 1) / SR))

            chunk_timeline = last_end
            if chunk_timeline > MAX_CHUNK_TIMELINE_SEC:
                chunk_problems.append(
                    f"timeline {chunk_timeline:.2f}s exceeds {MAX_CHUNK_TIMELINE_SEC:.1f}s limit"
                )
            if chunk_timeline > decoded_dur + 0.08:
                chunk_problems.append(
                    f"last clip ends at {chunk_timeline:.3f}s beyond audio {decoded_dur:.3f}s"
                )
            if max_peak < 2000:
                chunk_problems.append(f"audio peak very low ({max_peak})")

            duration_field = chunk.get("duration")
            if not isinstance(duration_field, (int, float)):
                chunk_problems.append("duration field missing/non-numeric")
                duration_field = decoded_dur
            else:
                duration_field = float(duration_field)
                if duration_field + 0.12 < chunk_timeline:
                    chunk_problems.append(
                        f"duration {duration_field:.3f}s shorter than timeline {chunk_timeline:.3f}s"
                    )
                if abs(duration_field - decoded_dur) > 0.35:
                    chunk_problems.append(
                        f"duration {duration_field:.3f}s disagrees with decoded {decoded_dur:.3f}s"
                    )

            buffer_mb = decoded_dur * SR * 4 / 1_000_000
            max_buffer_mb = max(max_buffer_mb, buffer_mb)
            level_max_buffer_mb = max(level_max_buffer_mb, buffer_mb)
            max_chunk_timeline = max(max_chunk_timeline, chunk_timeline)
            level_max_timeline = max(level_max_timeline, chunk_timeline)
            level_timeline += chunk_timeline
            level_chunk_durations += duration_field
            level_bytes += src.stat().st_size
            level_clip_count += len(got_ids)

            for p in chunk_problems:
                problems.append(f"{prefix}: {p}")
            if chunk_problems:
                level_bad_chunks.append(prefix)

            status = "OK" if not chunk_problems else "CHECK"
            if got_ids:
                id_label = f"ids {got_ids[0]}–{got_ids[-1]}"
            else:
                id_label = "no ids"
            print(
                f"  part {part}/{len(chunks)}: {status} · {id_label} · {len(got_ids)} clips · "
                f"timeline {chunk_timeline:.2f}s · decoded {decoded_dur:.2f}s · "
                f"{src.stat().st_size / 1_000_000:.2f} MB · buffer {buffer_mb:.1f} MB"
            )

        if level_ids != expected_ids:
            missing = sorted(set(expected_ids) - set(level_ids))[:10]
            extra = sorted(set(level_ids) - set(expected_ids))[:10]
            problems.append(
                f"HSK {level}: id coverage mismatch (missing {missing}, extra {extra}, got {len(level_ids)}/{len(expected_ids)})"
            )
        present_all.update(level_ids)
        total_clips += level_clip_count
        total_bytes += level_bytes

        level_duration = entry.get("duration") if isinstance(entry, dict) else None
        if not isinstance(level_duration, (int, float)):
            problems.append(f"HSK {level}: level duration missing/non-numeric")
        else:
            level_duration = float(level_duration)
            if abs(level_duration - level_chunk_durations) > 0.3:
                problems.append(
                    f"HSK {level}: level duration {level_duration:.3f}s != sum of chunks {level_chunk_durations:.3f}s"
                )
            if level_duration + 0.15 < level_timeline:
                problems.append(
                    f"HSK {level}: level duration {level_duration:.3f}s shorter than clip timelines {level_timeline:.3f}s"
                )

        med = float(np.median(level_active)) if level_active else 0.0
        status = "OK" if level_ids == expected_ids and not level_bad_chunks else "CHECK"
        print(
            f"  → HSK {level}: {status} · {len(chunks)} part(s) · {level_clip_count}/{len(expected_ids)} clips · "
            f"{level_bytes / 1_000_000:.2f} MB · ≤{level_max_timeline:.2f}s per chunk · "
            f"≤{level_max_buffer_mb:.1f} MB decoded · speech median {med:.2f}s"
        )

    # Final coverage, stale files and on-disk reconciliation.
    if not args.allow_partial and present_all != expected_all:
        problems.append(f"manifest covers {len(present_all)}/5400 words")
    if manifest.get("voice") != "zh-CN-XiaoxiaoNeural":
        problems.append(f"unexpected voice: {manifest.get('voice')}")

    audio_dir = PUBLIC / "audio"
    old_sprites = sorted(p.name for p in audio_dir.glob("hsk-[1-6].mp3")) if audio_dir.exists() else []
    if old_sprites:
        problems.append(f"old single-file sprites still present: {old_sprites}")
    disk_mp3 = {p.name for p in audio_dir.glob("*.mp3")} if audio_dir.exists() else set()
    total_mp3 = sum(p.stat().st_size for p in audio_dir.glob("*.mp3")) if audio_dir.exists() else 0
    if not args.allow_partial:
        extras = sorted(disk_mp3 - referenced_files)
        if extras:
            problems.append(f"unreferenced MP3 files on disk: {extras}")
        missing_refs = sorted(referenced_files - disk_mp3)
        if missing_refs:
            problems.append(f"referenced MP3 files missing on disk: {missing_refs}")
        if total_bytes and abs(total_mp3 - total_bytes) > 1024:
            problems.append(
                f"on-disk bytes {total_mp3} differ from manifest chunks {total_bytes}; unreferenced files?"
            )

    chunk_total = sum(len(e.get("chunks", [])) for e in levels.values() if isinstance(e, dict))
    print(
        f"\nTOTAL: {total_clips} clips verified · {chunk_total} chunks · "
        f"{total_mp3 / 1_000_000:.2f} MB on disk · max chunk timeline {max_chunk_timeline:.2f}s · "
        f"max decoded buffer {max_buffer_mb:.1f} MB"
    )
    if problems:
        print("\nPROBLEMS:")
        for p in problems:
            print(" -", p)
        return 1
    print("ALL CHECKS PASSED")
    return 0


if __name__ == "__main__":
    sys.exit(main())

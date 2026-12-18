# Kǎ voice pipeline

Natural Mandarin for all 5,400 HSK 3.0 words (levels 1–6), generated with
Microsoft Edge neural TTS voice **zh-CN-XiaoxiaoNeural** at rate **-4%**.

Edge TTS ignores SSML phonemes and reads bare hanzi with citation tones, so
polyphonic characters (着, 得, 地, 了, 切, 冲 …) and neutral-tone particles get
the wrong reading. `pronunciation-map.json` fixes this at the source: for the
affected words, `generate_clips.py` speaks a checked alternative phrase
(homophone swap, or a short carrier phrase that puts the character in the
right context) and either uses it whole or cuts out the correct syllable using
Edge `WordBoundary` events and an energy-valley split.

## Pronunciation map

`pronunciation-map.json` is checked in (242 entries) and keyed by word id:

```json
"1924": { "say": "着急啊", "take": { "label": "着急", "part": "first" } },
"990": { "say": "孩子们", "take": { "label": "孩子", "part": "last" } },
"302": { "say": "爱耗" }
```

- `say` — the text actually sent to TTS.
- `take` — absent means use the whole `say` clip. Otherwise keep the event
  named `label`, optionally only its `first` or `last` syllable.
- Without `take.part`, a word is usually a homophone swap of the same length
  and tones (e.g. 爱好 → 爱耗) so prosody and duration stay natural.
- Neutral-tone particles (的, 地, 得, 了, 着, 过, 吗, 吧, 啊, 呢, 们, 子, 头 …)
  are cut from carrier phrases.
- Neutral syllables inside normal words and 一/不 tone sandhi are left to the
  voice; the map only overrides readings the voice gets wrong. A few
  polyphones with no common homophone (了 liǎo, 仔, 便 pián, 难 nàn, 着 zháo
  in some compounds, …) are deliberately kept as-is.

Rebuild the map (needs `pypinyin`):

```bash
/tmp/ttsenv/bin/python scripts/audio/build_pronunciation_map.py
```

## Output (audio-map schema v2)

- `public/audio/hsk-{level}-{part}.mp3` — 21 small MP3 chunks across the six
  levels (mono, 24 kHz, 64 kbps, encoded once with `libmp3lame`). Every chunk
  holds **≤ 300 clips and ≤ 240 s** of audio:
  - HSK 1: 1 part · HSK 2: 1 part · HSK 3: 2 parts · HSK 4: 4 parts ·
    HSK 5: 6 parts · HSK 6: 7 parts.
- `src/data/audio-map.json` — per-chunk `src` + `duration` and per-word
  `[start, end]` timings in seconds:
  ```json
  {
    "version": 2,
    "voice": "zh-CN-XiaoxiaoNeural",
    "levels": {
      "6": {
        "duration": 1486.2,
        "chunks": [
          { "src": "/audio/hsk-6-1.mp3", "duration": 239.52, "clips": { "3601": [0.0, 0.616] } }
        ]
      }
    }
  }
  ```
- Clip = 30 ms trim margin + 120 ms silence on both sides. The padding absorbs
  MP3 encoder delay, so slices never cut speech. The runtime player is
  `src/lib/audio.ts`.

Chunking keeps decoded memory small: the largest chunk is ~240 s of 24 kHz mono
float PCM (~23 MB) instead of a 100+ MB whole-level buffer. The player decodes
only the chunk that holds the requested word, keeps just that one chunk cached,
and `preloadLevel(level)` warms a level's first chunk only when no chunk of that
level is cached (so repeated card changes never evict the active chunk).

The service worker caches `/audio/` under a versioned cache name. Bump
`CACHE_VERSION` in `public/sw.js` whenever the audio changes so installed apps
drop old clips.

## Reproduce

```bash
python3 -m venv /tmp/ttsenv
/tmp/ttsenv/bin/pip install edge-tts==7.4.2 imageio-ffmpeg numpy pypinyin
bash scripts/audio/build_all.sh          # resumable; clips cached by word id
/tmp/ttsenv/bin/python scripts/audio/validate_audio.py
```

Or one level at a time:

```bash
/tmp/ttsenv/bin/python scripts/audio/generate_clips.py --level 1 --concurrency 10
/tmp/ttsenv/bin/python scripts/audio/build_sprite.py --level 1
```

`scripts/audio-work/` holds checkpoints, logs and temporary PCM and is
gitignored; raw clips live in `scripts/audio-work/clips-v3/` (v3 = pronunciation
map + carriers). Re-running `generate_clips.py` only fetches missing or broken
clips (`--out DIR` writes elsewhere, `--force` refetches). `build_sprite.py`
waits until every clip for a level exists, chunks the level by padded duration
(≤ 240 s) and clip count (≤ 300), atomically replaces that level's chunk files
+ manifest entry, and removes any stale part files or old single-file
`hsk-{level}.mp3` sprite. `--max-seconds` / `--max-clips` can override the
limits for experiments.

## Scripts

- `build_pronunciation_map.py` — scans the word list with `pypinyin`, picks
  homophone swaps / carrier phrases for problem readings and writes
  `pronunciation-map.json`. Needs `pypinyin` (not needed at build time; the
  JSON is checked in).
- `generate_clips.py` — async edge-tts fetch with retries, pronunciation-map
  handling, `WordBoundary` carrier cutting, validation and per-level progress
  logs. Requests `WordBoundary` events and retries on missing events.
- `build_sprite.py` — decodes cached clips to PCM, trims, pads, groups into
  chunks, encodes one 64 kbps MP3 per chunk and updates the v2 manifest.
- `validate_audio.py` — checks chunk files, ids and ordering, ≤ 300 clips and
  ≤ 240 s limits per chunk, monotonic timings, decoded duration, waveform
  energy of every clip, absence of old single-file sprites, and that no
  unreferenced MP3s remain. `--allow-partial` validates built levels only.
- `build_all.sh` — full ordered run (HSK 1 first) with retry passes.
- `audio-smoke.test.ts` + `vitest.audio.config.mts` — playback-engine smoke tests
  with fake browser audio APIs: `npx vitest run --config scripts/audio/vitest.audio.config.mts`.

Voice playback falls back to the browser's zh-CN speech voice whenever a
chunk or clip is unavailable.

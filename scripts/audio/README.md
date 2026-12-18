# Kǎ voice pipeline

Natural Mandarin for all 5,400 HSK 3.0 words (levels 1–6), generated with
Microsoft Edge neural TTS voice **zh-CN-XiaoxiaoNeural** at rate **-4%**.

Edge TTS ignores SSML phonemes and reads bare hanzi with citation tones, so
polyphonic characters (着, 得, 地, 了, 切, 冲 …), neutral-tone particles and a
few characters whose first dictionary reading differs from the word list
(差 chà, 倒 dào, 将 jiāng, 数 shù, 量 liàng, 吐 tǔ, 粘 zhān, 折 zhé, 着凉
zháoliáng …) get the wrong reading. `pronunciation-map.json` fixes this at
the source: for the affected words, `generate_clips.py` speaks a checked
alternative phrase (homophone swap, or a short carrier phrase that puts the
character in the right context) and either uses it whole or cuts out the
correct part using Edge `WordBoundary` events.

Carrier cutting is calibrated: Edge word-boundary timestamps run ~70–100 ms
earlier than the audible audio, so `_cut_carrier` measures that lead from each
utterance, adds 30–40 ms seams around the event span, splits multi-syllable
events at their energy valley (`part: first / last`), optionally stops a
single syllable at the quiet gap before the next word (`valley_end`), then
trims to the audible samples with 8/18 ms fades. This removes the old clipped
starts and hard-cut endings.

## Pronunciation map

`pronunciation-map.json` is checked in (249 entries) and keyed by word id:

```json
"1924": { "say": "着急", "take": { "label": "着急", "part": "first" } },
"990": { "say": "孩子", "take": { "label": "孩子", "part": "last" } },
"490": { "say": "看着办", "take": { "label": "着", "valley_end": true } },
"302": { "say": "爱耗" }
```

- `say` — the text actually sent to TTS.
- `take` — absent means use the whole `say` clip. Otherwise keep the event
  named `label`, optionally only its `first` or `last` syllable, or end a
  single-syllable take at the energy gap before the next word (`valley_end`).
- Without `take`, a word is usually a homophone swap of the same length and
  tones (e.g. 爱好 → 爱耗) so prosody and duration stay natural. The 8 single
  characters above use a single-reading homophone; `SINGLE_OVERRIDES` in
  `build_pronunciation_map.py` lists them.
- Neutral-tone particles (的, 地, 得, 了, 着, 过, 吗, 吧, 啊, 呢, 们, 子, 头 …)
  and words whose final neutral syllable Edge reads with a full tone in
  isolation (网上, 地方, 打扮, 舍不得, 比方, 人家, 哪个, 筷子) are cut from
  carrier phrases. 332 地 and 333 得 reuse the neutral 的 from 对的; 4486 嘛
  reuses 吗 from 可以吗.
- `KEEP_PLAIN` lists words where an older homophone swap was harmful and the
  plain word is already correct (漂亮, 答应, 父子, 长处, 供应, 给予, 结实,
  踏实, 相应, 相声).
- Neutral syllables inside other words and 一/不 tone sandhi are left to the
  voice; the map only overrides readings the voice gets wrong. A few
  polyphones with no common homophone (了 liǎo, 仔, 便 pián, 难 nàn, 着 zháo
  in compounds like 着急/着火, …) are deliberately kept as-is.

Rebuild the map (needs `pypinyin`):

```bash
/tmp/ttsenv/bin/python scripts/audio/build_pronunciation_map.py
```

## Output (audio-map schema v2)

- `public/audio/hsk-{level}-{part}.mp3` — 38 small MP3 chunks across the six
  levels (mono, 24 kHz, 64 kbps, encoded once with `libmp3lame`). Every chunk
  holds **≤ 150 clips and ≤ 120 s** of audio (~31 MB in total):
  - HSK 1: 2 parts · HSK 2: 2 parts · HSK 3: 4 parts · HSK 4: 7 parts ·
    HSK 5: 11 parts · HSK 6: 12 parts.
- `src/data/audio-map.json` — per-chunk `src` + `duration` and per-word
  `[start, end]` timings in seconds:
  ```json
  {
    "version": 2,
    "voice": "zh-CN-XiaoxiaoNeural",
    "levels": {
      "1": {
        "duration": 200.55,
        "chunks": [
          { "src": "/audio/hsk-1-1.mp3", "duration": 97.47, "clips": { "1": [0.0, 0.572] } }
        ]
      }
    }
  }
  ```
- Clip = 30 ms trim margin + 80 ms silence on both sides. The padding absorbs
  MP3 encoder delay, so slices never cut speech. The runtime player is
  `src/lib/audio.ts`.

Chunking keeps decoded memory small: the largest chunk is ~120 s of 24 kHz mono
float PCM (~11.5 MB) instead of a 100+ MB whole-level buffer. The player decodes
only the chunk that holds the requested word (with a 12 s decode timeout and one
retry) and keeps up to two decoded chunks in LRU order so the playing chunk is
never evicted; `preloadLevel(level)` warms a level's first chunk only when no
chunk of that level is cached.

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
(≤ 120 s) and clip count (≤ 150), atomically replaces that level's chunk files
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
- `validate_audio.py` — checks chunk files, ids and ordering, ≤ 150 clips and
  ≤ 120 s limits per chunk, monotonic timings, decoded duration, waveform
  energy of every clip, absence of old single-file sprites, and that no
  unreferenced MP3s remain. `--allow-partial` validates built levels only.
- `build_all.sh` — full ordered run (HSK 1 first) with retry passes.
- `audio-smoke.test.ts` + `vitest.audio.config.mts` — playback-engine smoke tests
  with fake browser audio APIs: `npx vitest run --config scripts/audio/vitest.audio.config.mts`.

Voice playback falls back to the browser's zh-CN speech voice whenever a
chunk or clip is unavailable.

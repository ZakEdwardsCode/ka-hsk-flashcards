#!/usr/bin/env bash
# Generate every HSK 1–6 clip and build chunked sprites (<=240s, <=300 clips each). Resumable.
# Long job: run with nohup (see scripts/audio/README.md).
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PY="${PY:-/tmp/ttsenv/bin/python}"
CONC="${CONC:-9}"
cd "$ROOT" || exit 1
mkdir -p scripts/audio-work/logs

echo "=== audio build started $(date -u +%FT%TZ) (concurrency $CONC) ==="
for pass in 1 2 3; do
  echo "--- pass $pass ---"
  remaining=0
  for L in 1 2 3 4 5 6; do
    if "$PY" scripts/audio/generate_clips.py --level "$L" --concurrency "$CONC"; then
      "$PY" scripts/audio/build_sprite.py --level "$L" || remaining=1
    else
      remaining=1
    fi
  done
  [ "$remaining" -eq 0 ] && break
  echo "--- pass $pass had missing clips; retrying ---"
  sleep 3
done
echo "=== audio build finished $(date -u +%FT%TZ) ==="

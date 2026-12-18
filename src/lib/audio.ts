import audioMap from "@/data/audio-map.json";
import type { HskLevel, WordEntry } from "@/lib/types";

/**
 * Mandarin voice for Kǎ.
 *
 * Primary path: pre-generated Xiaoxiao neural clips grouped into small MP3
 * chunks (<= ~240 s and <= 300 clips each) per HSK level. Only the chunk that
 * holds the requested word is fetched and decoded, then the word plays from
 * its [start, end] slice in src/data/audio-map.json. Keeping chunks small caps
 * decoded PCM at ~25 MB on phones.
 *
 * Fallback: the browser's zh-CN speech voice when a clip or the Web Audio
 * stack is unavailable. Every function is SSR-safe and never throws.
 */

type ChunkAudio = {
  src: string;
  duration: number;
  clips: Record<string, [number, number]>;
};

type LevelAudio = {
  duration: number;
  chunks: ChunkAudio[];
};

type AudioMapShape = {
  version: number;
  voice: string;
  levels: Record<string, LevelAudio>;
};

type ClipLocation = {
  chunkKey: string;
  src: string;
  start: number;
  end: number;
};

type ChunkPointer = { chunkKey: string; src: string };

export type PlayWordOptions = {
  signal?: AbortSignal;
  onStart?: () => void;
  onEnd?: () => void;
};

export type PlayWordResult = {
  ok: boolean;
  source: "neural" | "browser" | "none";
};

type ActivePlay = {
  token: number;
  kind: "neural" | "browser";
  onEnd?: () => void;
  ended: boolean;
  source?: AudioBufferSourceNode;
  timeout?: ReturnType<typeof setTimeout>;
  signal?: AbortSignal;
  abortHandler?: () => void;
};

const MANIFEST = audioMap as unknown as AudioMapShape;

let sharedContext: AudioContext | null = null;
let decodeContext: OfflineAudioContext | null = null;
let activePlay: ActivePlay | null = null;
let playToken = 0;
let unlocked = false;

type AudioSessionNavigator = Navigator & { audioSession?: { type?: string } };

/**
 * iPhones mute Web Audio when the ring/silent switch is on. Declaring the
 * page's audio as media playback (Safari 16.4+) lets word clips play anyway.
 * Safe no-op everywhere else, including Chrome and Firefox.
 */
function preferPlaybackSession(): void {
  if (typeof navigator === "undefined") return;
  const session = (navigator as AudioSessionNavigator).audioSession;
  if (!session) return;
  try {
    if (session.type !== "playback") session.type = "playback";
  } catch {
    /* The Audio Session API is an optional enhancement. */
  }
}

// Tiny, SSR-safe index derived from the manifest: every word id points at the
// chunk that contains its clip, and each level knows its first chunk for preload.
const clipsById = new Map<number, ClipLocation>();
const firstChunkByLevel = new Map<number, ChunkPointer>();

(function indexManifest(): void {
  const levels = MANIFEST.levels ?? {};
  for (const [levelKey, entry] of Object.entries(levels)) {
    const chunks = Array.isArray(entry?.chunks) ? entry.chunks : [];
    chunks.forEach((chunk, index) => {
      if (!chunk || typeof chunk.src !== "string") return;
      const chunkKey = `${levelKey}:${index}`;
      if (index === 0) {
        const numericLevel = Number(levelKey);
        if (Number.isFinite(numericLevel)) {
          firstChunkByLevel.set(numericLevel, { chunkKey, src: chunk.src });
        }
      }
      const clips = chunk.clips ?? {};
      for (const [id, pair] of Object.entries(clips)) {
        const numericId = Number(id);
        if (!Number.isFinite(numericId) || !Array.isArray(pair) || pair.length < 2) continue;
        if (!clipsById.has(numericId)) {
          clipsById.set(numericId, {
            chunkKey,
            src: chunk.src,
            start: Number(pair[0]),
            end: Number(pair[1]),
          });
        }
      }
    });
  }
})();

// Only one decoded chunk is kept in memory. Each chunk is <= ~240 s of 24 kHz
// mono PCM (~23 MB as float32), so phones never hold a whole HSK level at once.
// Old decoded buffers become collectable as soon as no source is playing them.
const bufferCache = new Map<string, Promise<AudioBuffer | null>>();
const abortHandlers = new WeakMap<AbortSignal, () => void>();

/* ── Web Audio plumbing ─────────────────────────────────────── */

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  preferPlaybackSession();
  if (sharedContext && sharedContext.state !== "closed") return sharedContext;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    // Matching the 24 kHz clips saves half the memory on phones that mix at
    // 48 kHz. Older browsers that reject the option simply fall back.
    sharedContext = new Ctor({ sampleRate: 24000, latencyHint: "interactive" });
  } catch {
    try {
      sharedContext = new Ctor();
    } catch {
      return null;
    }
  }
  return sharedContext;
}

function getDecodeContext(fallback: AudioContext): BaseAudioContext {
  if (typeof window === "undefined") return fallback;
  if (decodeContext) return decodeContext;
  const Ctor =
    window.OfflineAudioContext ??
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;
  if (Ctor) {
    try {
      decodeContext = new Ctor(1, 1, 24000);
      return decodeContext;
    } catch {
      /* fall through to the live context */
    }
  }
  return fallback;
}

function decodeBuffer(context: BaseAudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise<AudioBuffer>((resolve, reject) => {
    let settled = false;
    try {
      const maybePromise = context.decodeAudioData(
        data,
        (buffer) => {
          if (settled) return;
          settled = true;
          resolve(buffer);
        },
        (error) => {
          if (settled) return;
          settled = true;
          reject(error instanceof Error ? error : new Error("Could not decode audio"));
        },
      );
      // Older Safari returns a promise; callback form returns undefined.
      if (maybePromise && typeof maybePromise.then === "function") {
        maybePromise.then(
          (buffer) => {
            if (settled) return;
            settled = true;
            resolve(buffer);
          },
          (error) => {
            if (settled) return;
            settled = true;
            reject(error);
          },
        );
      }
    } catch (error) {
      reject(error);
    }
  });
}

function loadChunkBuffer(
  chunkKey: string,
  src: string,
  context: AudioContext,
): Promise<AudioBuffer | null> {
  const cached = bufferCache.get(chunkKey);
  if (cached) return cached;

  // Keep only the chunk being requested. Any other decoded chunk becomes
  // collectable as soon as its last source node finishes.
  for (const key of Array.from(bufferCache.keys())) {
    if (key !== chunkKey) bufferCache.delete(key);
  }

  let request: Promise<AudioBuffer | null>;
  const holder: { promise: Promise<AudioBuffer | null> } = { promise: Promise.resolve(null) };
  request = (async (): Promise<AudioBuffer | null> => {
    try {
      const response = await fetch(src);
      if (!response.ok) throw new Error(`Audio request failed: ${response.status}`);
      const data = await response.arrayBuffer();
      const decoder = getDecodeContext(context);
      try {
        return await decodeBuffer(decoder, data);
      } catch (error) {
        if (decoder !== context) return await decodeBuffer(context, data);
        throw error;
      }
    } catch {
      // Drop the failed promise so a later tap can try again (for example
      // after the network comes back). Only remove our own entry, never a
      // newer request for the same chunk.
      if (bufferCache.get(chunkKey) === holder.promise) bufferCache.delete(chunkKey);
      return null;
    }
  })();
  holder.promise = request;

  bufferCache.set(chunkKey, request);
  return request;
}

/* ── Active playback bookkeeping ────────────────────────────── */

function settlePlay(play: ActivePlay, stopHardware: boolean): void {
  if (play.ended) return;
  play.ended = true;

  if (play.timeout) {
    clearTimeout(play.timeout);
    play.timeout = undefined;
  }
  if (play.signal && play.abortHandler) {
    play.signal.removeEventListener("abort", play.abortHandler);
    abortHandlers.delete(play.signal);
  }
  if (activePlay === play) activePlay = null;

  if (play.kind === "neural") {
    const source = play.source;
    if (source) {
      source.onended = null;
      if (stopHardware) {
        try {
          source.stop();
        } catch {
          /* already stopped */
        }
      }
      try {
        source.disconnect();
      } catch {
        /* already disconnected */
      }
    }
  } else if (stopHardware && typeof window !== "undefined" && window.speechSynthesis) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      /* ignore */
    }
  }

  try {
    play.onEnd?.();
  } catch {
    /* user callbacks must not break playback */
  }
}

/** Stops whatever is speaking and fires its onEnd once. */
export function stopAudio(): void {
  playToken += 1;
  if (activePlay) settlePlay(activePlay, true);
}

/* ── Browser speech fallback ────────────────────────────────── */

function voiceScore(voice: SpeechSynthesisVoice): number {
  const name = `${voice.name} ${voice.voiceURI}`.toLowerCase();
  const lang = voice.lang.toLowerCase().replace("_", "-");
  let score = 0;
  if (lang.startsWith("zh-cn") || lang.startsWith("zh-hans") || lang === "zh") score += 6;
  else if (lang.startsWith("zh")) score += 2;
  else return -1;

  if (name.includes("xiaoxiao")) score += 8;
  if (name.includes("tingting") || name.includes("ting-ting")) score += 7;
  if (name.includes("meijia") || name.includes("mei-jia")) score += 6;
  if (name.includes("sinji") || name.includes("sin-ji")) score += 5;
  if (name.includes("google")) score += 4;
  if (name.includes("普通话") || name.includes("mandarin")) score += 3;
  if (name.includes("premium") || name.includes("enhanced")) score += 2;
  if (voice.localService) score += 1;
  return score;
}

function pickChineseVoice(synth: SpeechSynthesis): SpeechSynthesisVoice | null {
  let voices: SpeechSynthesisVoice[] = [];
  try {
    voices = synth.getVoices() ?? [];
  } catch {
    return null;
  }
  let best: SpeechSynthesisVoice | null = null;
  let bestScore = -1;
  for (const voice of voices) {
    const score = voiceScore(voice);
    if (score > bestScore) {
      best = voice;
      bestScore = score;
    }
  }
  return bestScore >= 0 ? best : null;
}

function speakWithBrowser(
  word: Pick<WordEntry, "h">,
  options: PlayWordOptions,
  token: number,
): PlayWordResult {
  if (typeof window === "undefined") return { ok: false, source: "none" };
  const synth = window.speechSynthesis;
  const Utterance = window.SpeechSynthesisUtterance;
  if (!synth || !Utterance) return { ok: false, source: "none" };

  preferPlaybackSession();
  try {
    const utterance = new Utterance(word.h);
    utterance.lang = "zh-CN";
    utterance.rate = 0.85;
    utterance.pitch = 1;
    utterance.volume = 1;
    const voice = pickChineseVoice(synth);
    if (voice) utterance.voice = voice;

    try {
      synth.cancel();
    } catch {
      /* ignore */
    }

    const play: ActivePlay = {
      token,
      kind: "browser",
      onEnd: options.onEnd,
      ended: false,
      signal: options.signal,
    };

    const finish = () => settlePlay(play, false);
    utterance.onend = finish;
    utterance.onerror = finish;

    activePlay = play;

    // Safety net for browsers that never fire onend (background tabs, missing
    // voices). Mandarin speech runs roughly 3–5 characters per second.
    const estimateMs = (1400 + Array.from(word.h).length * 620) + 2500;
    play.timeout = setTimeout(() => {
      if (activePlay === play) settlePlay(play, true);
    }, estimateMs);

    if (options.signal) {
      const onAbort = () => {
        if (activePlay === play) {
          playToken += 1;
          settlePlay(play, true);
        }
      };
      abortHandlers.set(options.signal, onAbort);
      options.signal.addEventListener("abort", onAbort, { once: true });
    }

    try {
      options.onStart?.();
    } catch {
      /* ignore callback errors */
    }

    synth.speak(utterance);
    return { ok: true, source: "browser" };
  } catch {
    if (activePlay && activePlay.token === token) settlePlay(activePlay, false);
    return { ok: false, source: "none" };
  }
}

/* ── Public API ─────────────────────────────────────────────── */

/**
 * Call synchronously inside the first real tap or key press. It claims the
 * audio session for playback and starts a one-sample silent buffer so iOS
 * unlocks Web Audio for every later tap, including in the installed app.
 */
export function unlockAudio(): void {
  if (typeof window === "undefined") return;
  preferPlaybackSession();
  const context = getAudioContext();
  if (!context) return;
  if (context.state === "suspended") {
    try {
      void context.resume().catch(() => undefined);
    } catch {
      /* ignore */
    }
  }
  if (unlocked) return;
  unlocked = true;
  try {
    const buffer = context.createBuffer(1, 1, 24000);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    source.start(0);
  } catch {
    /* ignore */
  }
}

/**
 * Plays the Mandarin word. Resolves once playback has started (or once the
 * fallback decided it cannot start). onStart/onEnd fire exactly once for a
 * started clip, including when it is stopped by a newer call or stopAudio().
 */
export async function playWord(
  word: Pick<WordEntry, "id" | "h" | "l">,
  options: PlayWordOptions = {},
): Promise<PlayWordResult> {
  if (typeof window === "undefined") return { ok: false, source: "none" };

  // Must run in the tap call stack, before any fetch or decode await.
  preferPlaybackSession();

  const signal = options.signal;
  if (signal?.aborted) return { ok: false, source: "none" };

  const token = ++playToken;
  if (activePlay) settlePlay(activePlay, true);

  // Create/resume the context synchronously inside the tap call stack so iOS
  // unlocks audio before any network/decode await.
  const context = getAudioContext();
  if (context && context.state === "suspended") {
    try {
      void context.resume().catch(() => undefined);
    } catch {
      /* ignore */
    }
  }

  const clip = clipsById.get(word.id);

  if (context && clip) {
    const buffer = await loadChunkBuffer(clip.chunkKey, clip.src, context);
    if (token !== playToken || signal?.aborted) return { ok: false, source: "none" };

    if (buffer) {
      try {
        if (context.state === "suspended") {
          try {
            await context.resume();
          } catch {
            /* try to start anyway */
          }
        }
        if (token !== playToken || signal?.aborted) return { ok: false, source: "none" };

        const start = Math.max(0, Math.min(clip.start, Math.max(0, buffer.duration - 0.04)));
        const end = Math.min(clip.end, buffer.duration);
        const duration = Math.max(0.08, end - start);

        const source = context.createBufferSource();
        source.buffer = buffer;
        const gain = context.createGain();
        gain.gain.value = 1;
        source.connect(gain);
        gain.connect(context.destination);

        const play: ActivePlay = {
          token,
          kind: "neural",
          onEnd: options.onEnd,
          ended: false,
          source,
          signal,
        };
        activePlay = play;

        source.onended = () => {
          if (play.ended) return;
          settlePlay(play, false);
        };

        // If onended never arrives (suspended page, odd Web Audio state), the
        // timer settles the UI state shortly after the clip should be over.
        play.timeout = setTimeout(() => {
          if (activePlay === play) settlePlay(play, true);
        }, (duration + 0.4) * 1000);

        if (signal) {
          const onAbort = () => {
            if (activePlay === play) {
              playToken += 1;
              settlePlay(play, true);
            }
          };
          abortHandlers.set(signal, onAbort);
          signal.addEventListener("abort", onAbort, { once: true });
        }

        try {
          options.onStart?.();
        } catch {
          /* ignore callback errors */
        }

        try {
          source.start(0, start, duration);
          return { ok: true, source: "neural" };
        } catch {
          settlePlay(play, true);
          // Fall through to the browser voice below.
        }
      } catch {
        // Fall through to the browser voice below.
      }
    }
  }

  if (token !== playToken || signal?.aborted) return { ok: false, source: "none" };
  return speakWithBrowser(word, options, token);
}

/**
 * Warms the first chunk of a level so the first tap is instant. Once any chunk
 * of that level is cached (for example a later part the learner is studying),
 * this is a no-op so repeated card changes never evict the active chunk.
 */
export function preloadLevel(level: HskLevel): void {
  if (typeof window === "undefined") return;
  const prefix = `${level}:`;
  for (const key of bufferCache.keys()) {
    if (key.startsWith(prefix)) return;
  }
  const first = firstChunkByLevel.get(level);
  if (!first) return;
  const context = getAudioContext();
  if (!context) return;
  void loadChunkBuffer(first.chunkKey, first.src, context).catch(() => undefined);
}

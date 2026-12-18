import audioMap from "@/data/audio-map.json";
import type { HskLevel, WordEntry } from "@/lib/types";

/**
 * Mandarin voice for Kǎ.
 *
 * Primary path: pre-generated Xiaoxiao neural clips grouped into small MP3
 * chunks (<= 120 s and <= 150 clips each) per HSK level. Only the chunk that
 * holds the requested word is fetched and decoded, then the word plays from
 * its [start, end] slice in src/data/audio-map.json. Up to two decoded chunks
 * are kept in memory so preloading never evicts the chunk that is playing.
 *
 * Reliability on iPhone (installed PWA):
 * - iOS puts an AudioContext into a non-standard "interrupted" state after a
 *   phone call, Siri, screen lock or app switch — and some WebKit versions
 *   leave it "running" while producing silence after backgrounding. Every tap
 *   checks the real state, resumes synchronously inside the tap, rebuilds the
 *   context when it was interrupted/backgrounded, and retries on a fresh
 *   context when resume does not take effect. Decoded buffers are kept across
 *   context rebuilds because an AudioBuffer can play on any context.
 * - Chunk fetches time out and retry once; decode failures also retry once.
 *
 * Fallback: the browser's zh-CN speech voice when a clip or the Web Audio
 * stack is unavailable. It is only used when a Chinese voice actually exists,
 * so an English voice never reads hanzi. Every function is SSR-safe and never
 * throws.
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

type CacheEntry = {
  chunkKey: string;
  promise: Promise<AudioBuffer | null>;
};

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
  chunkKey?: string;
};

const MANIFEST = audioMap as unknown as AudioMapShape;

/** Decoded chunks kept in memory. Two lets a preload sit beside the playing chunk. */
const MAX_CACHED_CHUNKS = 2;
/** A stalled mobile request must not hang playback forever. */
const FETCH_TIMEOUT_MS = 8000;
/** How long to wait for a context resume before rebuilding it. */
const RESUME_TIMEOUT_MS = 600;
/** How long to wait for async speechSynthesis voices before giving up. */
const BROWSER_VOICE_WAIT_MS = 350;
/** Fetch+decode attempts for one chunk (first try + one retry). */
const LOAD_ATTEMPTS = 2;
/** A decode that never calls back must not hang playback forever. */
const DECODE_TIMEOUT_MS = 12000;

let sharedContext: AudioContext | null = null;
let decodeContext: OfflineAudioContext | null = null;
let activePlay: ActivePlay | null = null;
let playToken = 0;
let activeChunkKey: string | null = null;
/**
 * Set after an interruption or after the page returns from the background.
 * The next tap then builds a fresh AudioContext synchronously inside the
 * gesture, which is the only reliable recovery on iOS.
 */
let needsFreshContext = false;
/** The resume() promise started synchronously inside the current tap. */
let gestureResume: Promise<void> | null = null;
let globalGuardsInstalled = false;

const contextGuards = new WeakSet<object>();
const primedContexts = new WeakSet<object>();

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

/* ── Audio context lifecycle (iOS safe) ─────────────────────── */

function contextState(context: BaseAudioContext): string {
  // Safari adds "interrupted", which is not in the DOM lib typings.
  return String((context as { state?: unknown }).state ?? "");
}

function contextIsRunning(context: BaseAudioContext): boolean {
  return contextState(context) === "running";
}

function invokeResume(context: AudioContext): Promise<void> {
  try {
    const result = context.resume();
    if (result && typeof (result as Promise<void>).then === "function") {
      return result as Promise<void>;
    }
    return Promise.resolve();
  } catch (error) {
    return Promise.reject(error);
  }
}

function closeContextQuietly(context: AudioContext | null): void {
  if (!context) return;
  try {
    const closing = context.close();
    if (closing && typeof (closing as Promise<void>).catch === "function") {
      void (closing as Promise<void>).catch(() => undefined);
    }
  } catch {
    /* already closed or unsupported */
  }
}

function primeContext(context: AudioContext): void {
  if (primedContexts.has(context)) return;
  primedContexts.add(context);
  try {
    const buffer = context.createBuffer(1, 1, 24000);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    source.start(0);
  } catch {
    /* unlocking is a best-effort enhancement */
  }
}

function attachContextGuards(context: AudioContext): void {
  if (contextGuards.has(context)) return;
  contextGuards.add(context);
  try {
    context.addEventListener("statechange", () => {
      const state = contextState(context);
      // Any interruption (call, Siri, route change, lock) leaves iOS in
      // "interrupted" or worse. Mark the context for replacement on the next
      // tap instead of trusting a stuck resume().
      if (state === "interrupted" || state === "closed") {
        needsFreshContext = true;
      }
    });
  } catch {
    /* minimal environments (tests) may not implement events */
  }
}

function installGlobalGuards(): void {
  if (globalGuardsInstalled || typeof window === "undefined") return;
  globalGuardsInstalled = true;
  try {
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener("visibilitychange", () => {
        // Returning from the background or a locked screen: WebKit can leave
        // the old context interrupted, or "running" but silent. Rebuild it
        // inside the next tap. (Do not resume here; iOS wants a gesture.)
        if (document.visibilityState === "visible") {
          needsFreshContext = true;
          preferPlaybackSession();
        }
      });
    }
    if (typeof window.addEventListener === "function") {
      window.addEventListener("pageshow", () => {
        needsFreshContext = true;
      });
      window.addEventListener("focus", () => {
        // Harmless best-effort resume on browsers that allow it greedily.
        if (sharedContext && !contextIsRunning(sharedContext)) {
          void invokeResume(sharedContext).catch(() => undefined);
        }
      });
    }
  } catch {
    /* guards are optional */
  }
}

function createAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    // Matching the 24 kHz clips saves half the memory on phones that mix at
    // 48 kHz. Older browsers that reject the option simply fall back.
    return new Ctor({ sampleRate: 24000, latencyHint: "interactive" });
  } catch {
    try {
      return new Ctor();
    } catch {
      return null;
    }
  }
}

function getAudioContext(): AudioContext | null {
  installGlobalGuards();
  preferPlaybackSession();
  if (sharedContext && contextState(sharedContext) !== "closed") return sharedContext;
  const context = createAudioContext();
  if (!context) return null;
  sharedContext = context;
  attachContextGuards(context);
  return context;
}

/**
 * Replaces the shared context with a fresh one. Decoded AudioBuffers stay in
 * the cache and remain playable on the new context. Call inside a tap when
 * possible so iOS unlocks the new context with that gesture.
 */
function rebuildContext(): AudioContext | null {
  const old = sharedContext;
  sharedContext = null;
  needsFreshContext = false;
  gestureResume = null;
  const fresh = getAudioContext();
  if (old && old !== fresh) closeContextQuietly(old);
  if (fresh) {
    if (!contextIsRunning(fresh)) {
      const resume = invokeResume(fresh);
      // Keep an observed rejection from becoming an unhandled rejection; the
      // original promise is kept so waitUntilRunning can react to the failure.
      resume.catch(() => undefined);
      gestureResume = resume;
    }
    primeContext(fresh);
  }
  return fresh;
}

/**
 * Runs synchronously in the tap call stack, before any fetch or decode await.
 * Creates, rebuilds or resumes the context as needed. All non-running states
 * (suspended, interrupted, anything unknown) are treated the same way.
 */
function ensureTapContext(): AudioContext | null {
  installGlobalGuards();
  preferPlaybackSession();

  if (sharedContext && (needsFreshContext || contextState(sharedContext) === "closed")) {
    return rebuildContext();
  }

  const context = getAudioContext();
  if (!context) return null;
  if (!contextIsRunning(context)) {
    // Must happen synchronously inside the gesture, before any await.
    const resume = invokeResume(context);
    resume.catch(() => undefined);
    gestureResume = resume;
    primeContext(context);
  }
  return context;
}

/**
 * Waits until the context is running. Uses the resume already started inside
 * the tap; retries resume once if the first call resolved without effect, and
 * resolves false quickly when resume is rejected.
 */
function waitUntilRunning(
  context: AudioContext,
  initialResume: Promise<void> | null,
  timeoutMs: number = RESUME_TIMEOUT_MS,
): Promise<boolean> {
  if (contextIsRunning(context)) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let retried = false;

    const finish = (value: boolean) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try {
        context.removeEventListener("statechange", onState);
      } catch {
        /* ignore */
      }
      resolve(value);
    };
    const onState = () => {
      if (contextIsRunning(context)) finish(true);
    };
    try {
      context.addEventListener("statechange", onState);
    } catch {
      /* ignore */
    }
    timer = setTimeout(() => finish(contextIsRunning(context)), timeoutMs);

    const afterResume = () => {
      if (settled) return;
      if (contextIsRunning(context)) {
        finish(true);
        return;
      }
      if (retried) return; // still waiting for a later statechange or the timer
      retried = true;
      let again: Promise<void>;
      try {
        again = invokeResume(context);
      } catch {
        finish(false);
        return;
      }
      again.then(
        () => {
          if (contextIsRunning(context)) finish(true);
        },
        () => finish(false),
      );
    };

    if (initialResume) {
      initialResume.then(afterResume, () => finish(false));
    } else {
      let first: Promise<void>;
      try {
        first = invokeResume(context);
      } catch {
        finish(false);
        return;
      }
      first.then(afterResume, () => finish(false));
    }
  });
}

/* ── Web Audio plumbing ─────────────────────────────────────── */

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
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error("Audio decode timed out"));
    }, DECODE_TIMEOUT_MS);
    const succeed = (buffer: AudioBuffer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(buffer);
    };
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error instanceof Error ? error : new Error("Could not decode audio"));
    };
    try {
      const maybePromise = context.decodeAudioData(data, succeed, fail);
      // Older Safari returns a promise; callback form returns undefined.
      if (maybePromise && typeof maybePromise.then === "function") {
        maybePromise.then(succeed, fail);
      }
    } catch (error) {
      fail(error);
    }
  });
}

async function fetchChunk(src: string): Promise<Response> {
  if (typeof fetch !== "function") throw new Error("Audio fetch unavailable");
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  if (controller) {
    timer = setTimeout(() => {
      try {
        controller.abort();
      } catch {
        /* ignore */
      }
    }, FETCH_TIMEOUT_MS);
  }
  try {
    return await fetch(src, controller ? { signal: controller.signal } : undefined);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function delay(ms: number): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function fetchAndDecodeChunk(
  src: string,
  context: AudioContext,
): Promise<AudioBuffer | null> {
  for (let attempt = 1; attempt <= LOAD_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetchChunk(src);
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
      if (attempt < LOAD_ATTEMPTS) await delay(150);
    }
  }
  return null;
}

// Only the two most recently used decoded chunks are kept in memory. Each
// chunk is <= ~120 s of 24 kHz mono PCM (~11.5 MB as float32), so phones never
// hold a whole HSK level at once. The chunk that is playing is never evicted.
const bufferCache = new Map<string, CacheEntry>();
const abortHandlers = new WeakMap<AbortSignal, () => void>();

function touchCacheEntry(entry: CacheEntry): void {
  if (bufferCache.get(entry.chunkKey) !== entry) return;
  bufferCache.delete(entry.chunkKey);
  bufferCache.set(entry.chunkKey, entry);
}

function evictOldChunks(keepKey: string): void {
  while (bufferCache.size > MAX_CACHED_CHUNKS) {
    let removed = false;
    for (const key of Array.from(bufferCache.keys())) {
      if (key === keepKey || key === activeChunkKey) continue;
      bufferCache.delete(key);
      removed = true;
      break;
    }
    if (!removed) break;
  }
}

function loadChunkBuffer(
  chunkKey: string,
  src: string,
  context: AudioContext,
): Promise<AudioBuffer | null> {
  const cached = bufferCache.get(chunkKey);
  if (cached) {
    touchCacheEntry(cached);
    return cached.promise;
  }

  const entry: CacheEntry = { chunkKey, promise: Promise.resolve(null) };
  const request = fetchAndDecodeChunk(src, context);
  entry.promise = request;
  bufferCache.set(chunkKey, entry);
  evictOldChunks(chunkKey);

  void request.then((buffer) => {
    // Drop the failed entry so a later tap can try again. Never remove a
    // newer request for the same chunk.
    if (buffer === null && bufferCache.get(chunkKey) === entry) {
      bufferCache.delete(chunkKey);
    }
  });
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
  if (play.chunkKey && play.chunkKey === activeChunkKey) activeChunkKey = null;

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

function pickChineseVoice(
  voices: SpeechSynthesisVoice[],
): SpeechSynthesisVoice | null {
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

function readVoices(synth: SpeechSynthesis): SpeechSynthesisVoice[] {
  try {
    return synth.getVoices() ?? [];
  } catch {
    return [];
  }
}

/**
 * Some browsers fill speechSynthesis.getVoices() asynchronously. Wait briefly
 * for the voiceschanged event so a real Chinese voice can be chosen (or the
 * fallback can be refused when no Chinese voice is installed).
 */
async function waitForVoices(synth: SpeechSynthesis): Promise<SpeechSynthesisVoice[]> {
  const immediate = readVoices(synth);
  if (immediate.length > 0 || typeof synth.addEventListener !== "function") return immediate;
  await new Promise<void>((resolve) => {
    let done = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = () => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      try {
        synth.removeEventListener("voiceschanged", onChanged);
      } catch {
        /* ignore */
      }
      resolve();
    };
    const onChanged = () => finish();
    timer = setTimeout(finish, BROWSER_VOICE_WAIT_MS);
    try {
      synth.addEventListener("voiceschanged", onChanged);
    } catch {
      finish();
    }
  });
  return readVoices(synth);
}

async function speakWithBrowser(
  word: Pick<WordEntry, "h">,
  options: PlayWordOptions,
  token: number,
): Promise<PlayWordResult> {
  if (typeof window === "undefined") return { ok: false, source: "none" };
  const synth = window.speechSynthesis;
  const Utterance = window.SpeechSynthesisUtterance;
  if (!synth || !Utterance) return { ok: false, source: "none" };

  preferPlaybackSession();
  const voices = await waitForVoices(synth);
  if (token !== playToken || options.signal?.aborted) return { ok: false, source: "none" };

  let voice: SpeechSynthesisVoice | null = null;
  if (voices.length > 0) {
    voice = pickChineseVoice(voices);
    // Never let an English (or other) voice read Chinese characters: on
    // iPhone that sounds like gibberish and is worse than silence.
    if (!voice) return { ok: false, source: "none" };
  }

  try {
    const utterance = new Utterance(word.h);
    utterance.lang = "zh-CN";
    utterance.rate = 0.85;
    utterance.pitch = 1;
    utterance.volume = 1;
    if (voice) utterance.voice = voice;

    // iOS speechSynthesis can drop an utterance when cancel() is called right
    // before speak() even though nothing was speaking. Only cancel if needed.
    const busy = Boolean(synth.speaking || synth.pending);
    if (busy) {
      try {
        synth.cancel();
      } catch {
        /* ignore */
      }
    }
    try {
      if (synth.paused && typeof synth.resume === "function") synth.resume();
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
    const estimateMs = 1400 + Array.from(word.h).length * 620 + 2500;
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
      play.abortHandler = onAbort;
      abortHandlers.set(options.signal, onAbort);
      options.signal.addEventListener("abort", onAbort, { once: true });
    }

    try {
      synth.speak(utterance);
    } catch {
      // Nothing started, so no callbacks fired yet: clean up quietly.
      if (activePlay === play) activePlay = null;
      if (play.timeout) clearTimeout(play.timeout);
      if (options.signal && play.abortHandler) {
        options.signal.removeEventListener("abort", play.abortHandler);
      }
      return { ok: false, source: "none" };
    }

    try {
      options.onStart?.();
    } catch {
      /* ignore callback errors */
    }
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
  const context = ensureTapContext();
  if (!context) return;
  primeContext(context);
}

/**
 * Starts the neural clip on the shared context and wires callbacks. Returns
 * false (without firing any callback) when the source cannot be started, so
 * the caller can try the browser voice instead.
 */
function startNeuralPlay(
  context: AudioContext,
  clip: ClipLocation,
  buffer: AudioBuffer,
  options: PlayWordOptions,
  token: number,
): boolean {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (token !== playToken || options.signal?.aborted) return false;
    if (!contextIsRunning(context)) return false;

    const bufferDuration =
      typeof buffer.duration === "number" && Number.isFinite(buffer.duration)
        ? buffer.duration
        : clip.end;
    const start = Math.max(0, Math.min(clip.start, Math.max(0, bufferDuration - 0.02)));
    const end = Math.min(clip.end, bufferDuration);
    const duration = Math.max(0.02, end - start);

    let source: AudioBufferSourceNode | null = null;
    try {
      source = context.createBufferSource();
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
        signal: options.signal,
        chunkKey: clip.chunkKey,
      };

      source.onended = () => {
        if (activePlay === play) settlePlay(play, false);
      };

      try {
        source.start(0, start, duration);
      } catch {
        // The source did not start and no callback has fired yet. Retry once
        // on a still-running context, otherwise fall back to the browser voice.
        try {
          source.onended = null;
          source.disconnect();
        } catch {
          /* ignore */
        }
        continue;
      }

      activePlay = play;
      activeChunkKey = clip.chunkKey;
      touchActiveChunk();

      // If onended never arrives (suspended page, odd Web Audio state), the
      // timer settles the UI shortly after the clip should be over.
      play.timeout = setTimeout(() => {
        if (activePlay === play) settlePlay(play, true);
      }, (duration + 0.5) * 1000 + 150);

      if (options.signal) {
        const onAbort = () => {
          if (activePlay === play) {
            playToken += 1;
            settlePlay(play, true);
          }
        };
        play.abortHandler = onAbort;
        abortHandlers.set(options.signal, onAbort);
        options.signal.addEventListener("abort", onAbort, { once: true });
      }

      try {
        options.onStart?.();
      } catch {
        /* ignore callback errors */
      }
      return true;
    } catch {
      try {
        source?.disconnect();
      } catch {
        /* ignore */
      }
    }
  }
  return false;
}

/** Keeps the playing chunk at the recent end of the LRU cache. */
function touchActiveChunk(): void {
  if (!activeChunkKey) return;
  const entry = bufferCache.get(activeChunkKey);
  if (entry) touchCacheEntry(entry);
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

  // Synchronously create/rebuild/resume the context inside the tap gesture.
  let context = ensureTapContext();
  const tapResume = gestureResume;
  const clip = clipsById.get(word.id);

  if (context && clip) {
    let buffer = await loadChunkBuffer(clip.chunkKey, clip.src, context);
    if (token !== playToken || signal?.aborted) return { ok: false, source: "none" };

    if (buffer) {
      // Make sure the context is actually running before starting a source;
      // starting on an interrupted/suspended context is silent on iOS.
      let running = await waitUntilRunning(context, tapResume);
      if (token !== playToken || signal?.aborted) return { ok: false, source: "none" };

      if (!running) {
        // WebKit sometimes leaves a context stuck. Rebuild it and retry on a
        // fresh context; the decoded buffer can be played on any context.
        const fresh = rebuildContext();
        const freshResume = gestureResume;
        if (fresh) {
          running = await waitUntilRunning(fresh, freshResume);
          if (running) context = fresh;
        }
        if (token !== playToken || signal?.aborted) return { ok: false, source: "none" };
      }

      if (running && startNeuralPlay(context, clip, buffer, options, token)) {
        return { ok: true, source: "neural" };
      }
    }
  }

  if (token !== playToken || signal?.aborted) return { ok: false, source: "none" };
  return speakWithBrowser(word, options, token);
}

/**
 * Warms the first chunk of a level so the first tap is instant. Once any chunk
 * of that level is cached or loading (for example a later part the learner is
 * studying), this is a no-op so repeated card changes never evict the active
 * chunk.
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

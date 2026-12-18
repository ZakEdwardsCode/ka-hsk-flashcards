/**
 * Playback-engine smoke tests with tiny fake browser APIs.
 * Run: npx vitest run --config scripts/audio/vitest.audio.config.mts
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import audioMap from "@/data/audio-map.json";

type AnyObj = Record<string, any>;
type ClipPair = [number, number];

function clipOf(clips: object, id: string | number): ClipPair {
  return (clips as unknown as Record<string, ClipPair>)[String(id)];
}

function resetEnvironment() {
  delete (globalThis as AnyObj).window;
  delete (globalThis as AnyObj).document;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
  vi.useRealTimers();
}

beforeEach(resetEnvironment);
afterEach(resetEnvironment);

type FakeContextSpec = {
  initialState?: string;
  resume?: (ctx: AnyObj) => Promise<void> | void;
};

function installFakeWebAudio(
  options: {
    bufferDuration?: (src: string) => number;
    contexts?: FakeContextSpec[];
    decodeFails?: boolean;
    fetchFailure?: (callIndex: number) => boolean;
    fetchGate?: Promise<void>;
    withWindowEvents?: boolean;
  } = {},
) {
  const fetched: string[] = [];
  const decoded: string[] = [];
  const sources: AnyObj[] = [];
  const contexts: AnyObj[] = [];
  const specs = options.contexts ?? [];
  let latestSrc = "";
  let contextCount = 0;

  const rawFetch = vi.fn(async (_url: string) => ({
    ok: true,
    arrayBuffer: async () => new ArrayBuffer(32),
  }));

  class FakeSource {
    buffer: AnyObj | null = null;
    onended: (() => void) | null = null;
    connect = vi.fn();
    disconnect = vi.fn();
    start = vi.fn();
    stop = vi.fn();
    constructor(public context: AnyObj) {
      sources.push(this);
    }
  }

  class FakeAudioContext {
    state = "running";
    sampleRate = 24000;
    destination = {};
    listeners = new Map<string, Set<() => void>>();
    resumeSpec: ((ctx: AnyObj) => Promise<void> | void) | null = null;
    createBuffer = vi.fn(() => ({}));
    close = vi.fn(async () => {
      this.state = "closed";
    });
    resume = vi.fn(async () => {
      if (this.resumeSpec) {
        await this.resumeSpec(this);
        return;
      }
      if (this.state !== "running") {
        this.state = "running";
        this.dispatch("statechange");
      }
    });
    createBufferSource() {
      return new FakeSource(this);
    }
    createGain() {
      return { gain: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() };
    }
    addEventListener(type: string, fn: () => void) {
      let set = this.listeners.get(type);
      if (!set) {
        set = new Set<() => void>();
        this.listeners.set(type, set);
      }
      set.add(fn);
    }
    removeEventListener(type: string, fn: () => void) {
      this.listeners.get(type)?.delete(fn);
    }
    dispatch(type: string) {
      for (const fn of Array.from(this.listeners.get(type) ?? [])) fn();
    }
    decodeAudioData(
      _data: ArrayBuffer,
      success?: (b: AnyObj) => void,
      failure?: (e: unknown) => void,
    ) {
      decoded.push(latestSrc);
      if (options.decodeFails) {
        failure?.(new Error("decode failed"));
        return Promise.reject(new Error("decode failed"));
      }
      const buffer = { duration: options.bufferDuration?.(latestSrc) ?? 10_000 };
      success?.(buffer);
      return Promise.resolve(buffer);
    }
    constructor(public contextOptions?: AnyObj) {
      const spec = specs[contextCount] ?? {};
      contextCount += 1;
      this.state = spec.initialState ?? "running";
      this.resumeSpec = spec.resume ?? null;
      contexts.push(this);
    }
  }

  const fetchSpy = vi.fn(async (url: string) => {
    fetched.push(url);
    latestSrc = url;
    if (options.fetchFailure?.(fetched.length)) {
      throw new Error("network down");
    }
    if (options.fetchGate) await options.fetchGate;
    return rawFetch(url);
  });
  vi.stubGlobal("fetch", fetchSpy);

  const win: AnyObj = { AudioContext: FakeAudioContext };
  if (options.withWindowEvents) {
    win.addEventListener = vi.fn();
    win.removeEventListener = vi.fn();
  }
  (globalThis as AnyObj).window = win;

  return { fetchSpy, fetched, decoded, sources, contexts };
}

function installFakeDocument() {
  const listeners = new Map<string, Set<() => void>>();
  const doc: AnyObj = {
    visibilityState: "visible",
    addEventListener(type: string, fn: () => void) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set<() => void>();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: () => void) {
      listeners.get(type)?.delete(fn);
    },
    emit(type: string) {
      for (const fn of Array.from(listeners.get(type) ?? [])) fn();
    },
  };
  (globalThis as AnyObj).document = doc;
  return doc;
}

/** Sources that played real clips (3-arg start), excluding silent unlock primes. */
function realSources(sources: AnyObj[]): AnyObj[] {
  return sources.filter((source) =>
    source.start.mock.calls.some((call: unknown[]) => call.length >= 3),
  );
}

function installFakeSpeech(voices: AnyObj[]) {
  const utterances: AnyObj[] = [];
  class FakeUtterance {
    lang = "";
    rate = 1;
    pitch = 1;
    volume = 1;
    voice: AnyObj | null = null;
    onend: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(public text: string) {
      utterances.push(this);
    }
  }
  const synth = {
    cancel: vi.fn(),
    speak: vi.fn(),
    resume: vi.fn(),
    speaking: false,
    pending: false,
    paused: false,
    getVoices: () => voices,
  };
  const win = (globalThis as AnyObj).window as AnyObj;
  win.speechSynthesis = synth;
  win.SpeechSynthesisUtterance = FakeUtterance;
  return { synth, utterances };
}

describe("playWord — chunked neural sprites", () => {
  it("decodes one chunk, plays mapped slices, stops the previous clip and fires callbacks once", async () => {
    const level1 = audioMap.levels["1"];
    const chunk1 = level1.chunks[0];
    const env = installFakeWebAudio({ bufferDuration: () => chunk1.duration });
    const audio = await import("@/lib/audio");
    const events1: string[] = [];
    const events2: string[] = [];
    const events3: string[] = [];

    const res1 = await audio.playWord(
      { id: 1, h: "爱", l: 1 },
      { onStart: () => events1.push("start"), onEnd: () => events1.push("end") },
    );
    expect(res1).toEqual({ ok: true, source: "neural" });
    expect(env.fetchSpy).toHaveBeenCalledTimes(1);
    expect(env.fetched).toEqual([chunk1.src]);
    expect(env.sources).toHaveLength(1);

    const clip = clipOf(chunk1.clips, 1);
    const [when, offset, duration] = env.sources[0].start.mock.calls[0];
    expect(when).toBe(0);
    expect(offset).toBeCloseTo(clip[0], 5);
    expect(duration).toBeCloseTo(clip[1] - clip[0], 5);
    expect(events1).toEqual(["start"]);

    // Starting another word in the same chunk reuses the decoded buffer.
    const res2 = await audio.playWord(
      { id: 2, h: "八", l: 1 },
      { onStart: () => events2.push("start"), onEnd: () => events2.push("end") },
    );
    expect(res2).toEqual({ ok: true, source: "neural" });
    expect(env.fetchSpy).toHaveBeenCalledTimes(1);
    expect(env.sources[0].stop).toHaveBeenCalledTimes(1);
    expect(env.sources[0].disconnect).toHaveBeenCalled();
    expect(events1).toEqual(["start", "end"]);
    expect(events2).toEqual(["start"]);
    const clip2 = clipOf(chunk1.clips, 2);
    expect(env.sources[1].start.mock.calls[0][1]).toBeCloseTo(clip2[0], 5);

    // stopAudio ends the second clip; calling it again must not duplicate onEnd.
    audio.stopAudio();
    audio.stopAudio();
    expect(events2).toEqual(["start", "end"]);
    expect(env.sources[1].stop).toHaveBeenCalledTimes(1);

    // Natural end via onended settles the third clip.
    const res3 = await audio.playWord(
      { id: 3, h: "爸爸", l: 1 },
      { onStart: () => events3.push("start"), onEnd: () => events3.push("end") },
    );
    expect(res3).toEqual({ ok: true, source: "neural" });
    expect(events3).toEqual(["start"]);
    env.sources[2].onended?.();
    expect(events3).toEqual(["start", "end"]);
    expect(audio.stopAudio).toBeTypeOf("function");
  });

  it("plays the right chunk offsets and keeps two decoded chunks in LRU order", async () => {
    const level3 = audioMap.levels["3"];
    expect(level3.chunks.length).toBeGreaterThan(1);
    const chunkA = level3.chunks[0];
    const chunkB = level3.chunks[1];
    const chunkC = audioMap.levels["4"].chunks[0];
    const idA = Number(Object.keys(chunkA.clips)[0]);
    const idB = Number(Object.keys(chunkB.clips)[0]);
    const idC = Number(Object.keys(chunkC.clips)[0]);
    const clipA = clipOf(chunkA.clips, idA);
    const clipB = clipOf(chunkB.clips, idB);
    const clipC = clipOf(chunkC.clips, idC);

    // The fake context hands out the decoded duration of whichever chunk is
    // being loaded, proving the slice stays inside that chunk's buffer.
    const env = installFakeWebAudio({
      bufferDuration: (src) =>
        src === chunkA.src
          ? chunkA.duration
          : src === chunkB.src
            ? chunkB.duration
            : chunkC.duration,
    });
    const audio = await import("@/lib/audio");

    const first = await audio.playWord({ id: idA, h: "阿", l: 3 });
    expect(first).toEqual({ ok: true, source: "neural" });
    expect(env.fetched).toEqual([chunkA.src]);
    expect(env.sources[0].start.mock.calls[0][1]).toBeCloseTo(clipA[0], 5);
    expect(env.sources[0].start.mock.calls[0][2]).toBeCloseTo(clipA[1] - clipA[0], 5);

    const second = await audio.playWord({ id: idB, h: "阿", l: 3 });
    expect(second).toEqual({ ok: true, source: "neural" });
    expect(env.fetched).toEqual([chunkA.src, chunkB.src]);
    expect(env.sources[0].stop).toHaveBeenCalledTimes(1);
    expect(env.sources[1].start.mock.calls[0][1]).toBeCloseTo(clipB[0], 5);
    expect(env.sources[1].start.mock.calls[0][2]).toBeCloseTo(clipB[1] - clipB[0], 5);

    // Two chunks fit in memory: going back to A does not refetch it.
    const backToA = await audio.playWord({ id: idA, h: "阿", l: 3 });
    expect(backToA).toEqual({ ok: true, source: "neural" });
    expect(env.fetched).toEqual([chunkA.src, chunkB.src]);
    expect(env.sources[2].start.mock.calls[0][1]).toBeCloseTo(clipA[0], 5);

    // A third chunk evicts the least recently used one (B, since A was reused).
    const third = await audio.playWord({ id: idC, h: "阿", l: 4 });
    expect(third).toEqual({ ok: true, source: "neural" });
    expect(env.fetched).toEqual([chunkA.src, chunkB.src, chunkC.src]);
    expect(env.sources[3].start.mock.calls[0][1]).toBeCloseTo(clipC[0], 5);

    // A and C are still cached; B must be fetched again.
    await audio.playWord({ id: idA, h: "阿", l: 3 });
    expect(env.fetched).toEqual([chunkA.src, chunkB.src, chunkC.src]);
    const refetchedB = await audio.playWord({ id: idB, h: "阿", l: 3 });
    expect(refetchedB).toEqual({ ok: true, source: "neural" });
    expect(env.fetched).toEqual([chunkA.src, chunkB.src, chunkC.src, chunkB.src]);
  });

  it("preloads a level's first chunk and never thrashes once a chunk of that level is cached", async () => {
    const level = audioMap.levels["6"];
    const firstChunk = level.chunks[0];
    const secondChunk = level.chunks[1];
    const idB = Number(Object.keys(secondChunk.clips)[0]);
    const clipB = clipOf(secondChunk.clips, idB);
    const env = installFakeWebAudio({
      bufferDuration: (src) =>
        src === firstChunk.src ? firstChunk.duration : secondChunk.duration,
    });
    const audio = await import("@/lib/audio");

    audio.preloadLevel(6);
    await vi.waitFor(() => expect(env.fetched).toEqual([firstChunk.src]));
    await vi.waitFor(() => expect(env.decoded).toEqual([firstChunk.src]));

    // A word in a later chunk loads that chunk (both stay cached), then
    // repeated preloads for HSK 6 must not refetch or evict.
    const played = await audio.playWord({ id: idB, h: "阿", l: 6 });
    expect(played).toEqual({ ok: true, source: "neural" });
    expect(env.fetched).toEqual([firstChunk.src, secondChunk.src]);
    expect(env.sources[0].start.mock.calls[0][1]).toBeCloseTo(clipB[0], 5);

    audio.preloadLevel(6);
    audio.preloadLevel(6);
    await Promise.resolve();
    await Promise.resolve();
    expect(env.fetched).toEqual([firstChunk.src, secondChunk.src]);

    const again = await audio.playWord({ id: idB, h: "阿", l: 6 });
    expect(again).toEqual({ ok: true, source: "neural" });
    expect(env.fetched).toEqual([firstChunk.src, secondChunk.src]);
    expect(env.sources[1].start.mock.calls[0][1]).toBeCloseTo(clipB[0], 5);
  });

  it("never evicts the playing chunk when another level is preloaded", async () => {
    const level6 = audioMap.levels["6"];
    const chunkB = level6.chunks[1];
    const idB = Number(Object.keys(chunkB.clips)[0]);
    const clipB = clipOf(chunkB.clips, idB);
    const level5First = audioMap.levels["5"].chunks[0];
    const level4First = audioMap.levels["4"].chunks[0];
    const env = installFakeWebAudio({ bufferDuration: () => 10_000 });
    const audio = await import("@/lib/audio");

    const played = await audio.playWord({ id: idB, h: "阿", l: 6 });
    expect(played).toEqual({ ok: true, source: "neural" });
    expect(env.fetched).toEqual([chunkB.src]);

    // Preloads for other levels add chunks; the LRU cache evicts the
    // preloaded chunks first and keeps the one that is playing.
    audio.preloadLevel(5);
    await vi.waitFor(() => expect(env.fetched).toContain(level5First.src));
    audio.preloadLevel(4);
    await vi.waitFor(() => expect(env.fetched).toContain(level4First.src));

    const replay = await audio.playWord({ id: idB, h: "阿", l: 6 });
    expect(replay).toEqual({ ok: true, source: "neural" });
    expect(env.fetched).toEqual([chunkB.src, level5First.src, level4First.src]);
    const last = env.sources.at(-1);
    expect(last?.start.mock.calls[0][1]).toBeCloseTo(clipB[0], 5);
  });

  it("retries a failed chunk fetch once and then plays the neural clip", async () => {
    const chunk1 = audioMap.levels["1"].chunks[0];
    const env = installFakeWebAudio({ fetchFailure: (call) => call === 1 });
    const audio = await import("@/lib/audio");

    const res = await audio.playWord({ id: 1, h: "爱", l: 1 });
    expect(res).toEqual({ ok: true, source: "neural" });
    expect(env.fetchSpy).toHaveBeenCalledTimes(2);
    expect(env.fetched).toEqual([chunk1.src, chunk1.src]);
    expect(env.sources).toHaveLength(1);
    expect(env.sources[0].start).toHaveBeenCalledTimes(1);
  });

  it("stops quietly when stopAudio is called while the chunk is still loading", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const env = installFakeWebAudio({ fetchGate: gate });
    const audio = await import("@/lib/audio");
    const events: string[] = [];

    const pending = audio.playWord(
      { id: 1, h: "爱", l: 1 },
      { onStart: () => events.push("start"), onEnd: () => events.push("end") },
    );
    expect(env.fetched).toHaveLength(1);
    audio.stopAudio();
    release();

    await expect(pending).resolves.toEqual({ ok: false, source: "none" });
    expect(env.sources).toHaveLength(0);
    expect(events).toEqual([]);
  });
});

describe("playWord — iPhone context recovery", () => {
  it("resumes an interrupted context synchronously inside the tap and plays", async () => {
    const chunk1 = audioMap.levels["1"].chunks[0];
    let fetchedAtResume = -1;
    const env = installFakeWebAudio({
      contexts: [
        {
          initialState: "interrupted",
          resume: (ctx) => {
            fetchedAtResume = env.fetched.length;
            ctx.state = "running";
            ctx.dispatch("statechange");
          },
        },
      ],
    });
    const audio = await import("@/lib/audio");

    const res = await audio.playWord({ id: 1, h: "爱", l: 1 });
    expect(res).toEqual({ ok: true, source: "neural" });
    // resume() ran before any fetch await, inside the tap call stack.
    expect(fetchedAtResume).toBe(0);
    expect(env.contexts[0].resume).toHaveBeenCalled();
    expect(env.contexts[0].state).toBe("running");
    expect(env.fetched).toEqual([chunk1.src]);
    const played = realSources(env.sources);
    expect(played).toHaveLength(1);
    expect(played[0].context).toBe(env.contexts[0]);
  });

  it("rebuilds a fresh AudioContext when resume is rejected and plays there", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const env = installFakeWebAudio({
      fetchGate: gate,
      contexts: [
        {
          initialState: "interrupted",
          resume: () => Promise.reject(new Error("cannot resume")),
        },
        {
          initialState: "suspended",
          resume: (ctx) => {
            ctx.state = "running";
            ctx.dispatch("statechange");
          },
        },
      ],
    });
    const audio = await import("@/lib/audio");

    const pending = audio.playWord({ id: 1, h: "爱", l: 1 });
    await Promise.resolve();
    release();
    const res = await pending;

    expect(res).toEqual({ ok: true, source: "neural" });
    expect(env.contexts).toHaveLength(2);
    expect(env.contexts[0].close).toHaveBeenCalled();
    const played = realSources(env.sources);
    expect(played).toHaveLength(1);
    expect(played[0].context).toBe(env.contexts[1]);
    expect(played[0].start).toHaveBeenCalledTimes(1);
  });

  it("rebuilds the context on the next tap after returning from the background and reuses decoded audio", async () => {
    const chunk1 = audioMap.levels["1"].chunks[0];
    const doc = installFakeDocument();
    const env = installFakeWebAudio({ withWindowEvents: true });
    const audio = await import("@/lib/audio");

    const first = await audio.playWord({ id: 1, h: "爱", l: 1 });
    expect(first).toEqual({ ok: true, source: "neural" });
    expect(env.contexts).toHaveLength(1);

    // Background the PWA (screen lock / app switch), then return.
    doc.visibilityState = "hidden";
    doc.emit("visibilitychange");
    doc.visibilityState = "visible";
    doc.emit("visibilitychange");

    const second = await audio.playWord({ id: 1, h: "爱", l: 1 });
    expect(second).toEqual({ ok: true, source: "neural" });
    expect(env.contexts).toHaveLength(2);
    expect(env.contexts[0].close).toHaveBeenCalled();
    // The decoded chunk survives the rebuild: no second network request.
    expect(env.fetched).toEqual([chunk1.src]);
    const played = realSources(env.sources);
    expect(played).toHaveLength(2);
    expect(played[0].context).toBe(env.contexts[0]);
    expect(played[1].context).toBe(env.contexts[1]);
    expect(played[1].start.mock.calls[0][1]).toBeCloseTo(clipOf(chunk1.clips, 1)[0], 5);
  });

  it("rebuilds the context on the next tap after the context reports interrupted", async () => {
    const env = installFakeWebAudio({ withWindowEvents: true });
    const audio = await import("@/lib/audio");

    await audio.playWord({ id: 1, h: "爱", l: 1 });
    const first = env.contexts[0];
    first.state = "interrupted";
    first.dispatch("statechange");

    // Without any visibilitychange (for example a phone call or Siri).
    const res = await audio.playWord({ id: 1, h: "爱", l: 1 });
    expect(res).toEqual({ ok: true, source: "neural" });
    expect(env.contexts).toHaveLength(2);
    expect(first.close).toHaveBeenCalled();
    const played = realSources(env.sources);
    expect(played.at(-1)?.context).toBe(env.contexts[1]);
  });

  it("unlockAudio resumes an interrupted context and primes it synchronously", async () => {
    const env = installFakeWebAudio({
      contexts: [{ initialState: "interrupted" }],
    });
    const audio = await import("@/lib/audio");

    audio.unlockAudio();
    expect(env.contexts[0].resume).toHaveBeenCalled();
    expect(env.contexts[0].state).toBe("running");
    expect(env.contexts[0].createBuffer).toHaveBeenCalledWith(1, 1, 24000);
  });
});

describe("playWord — browser fallback and haptics", () => {
  it("falls back to the Chinese browser voice when decoding fails, after one retry", async () => {
    const env = installFakeWebAudio({ decodeFails: true });
    const { synth, utterances } = installFakeSpeech([
      { name: "Microsoft Xiaoxiao Online", lang: "zh-CN", voiceURI: "x", localService: false },
    ]);
    const audio = await import("@/lib/audio");
    const events: string[] = [];
    const res = await audio.playWord(
      { id: 1, h: "爱", l: 1 },
      { onStart: () => events.push("start"), onEnd: () => events.push("end") },
    );
    expect(res).toEqual({ ok: true, source: "browser" });
    expect(env.fetchSpy).toHaveBeenCalledTimes(2);
    expect(synth.speak).toHaveBeenCalledTimes(1);
    expect(utterances.at(-1)?.text).toBe("爱");
    expect(utterances.at(-1)?.lang).toBe("zh-CN");
    expect(utterances.at(-1)?.rate).toBe(0.85);
    expect(utterances.at(-1)?.voice?.name).toContain("Xiaoxiao");
    expect(events).toEqual(["start"]);
    utterances.at(-1)?.onend?.();
    expect(events).toEqual(["start", "end"]);
  });

  it("does not fall back to an English voice when no Chinese voice exists", async () => {
    installFakeWebAudio({ fetchFailure: () => true });
    const { synth } = installFakeSpeech([
      { name: "Samantha", lang: "en-US", voiceURI: "en", localService: true },
    ]);
    const audio = await import("@/lib/audio");
    const events: string[] = [];
    const res = await audio.playWord(
      { id: 1, h: "爱", l: 1 },
      { onStart: () => events.push("start"), onEnd: () => events.push("end") },
    );
    expect(res).toEqual({ ok: false, source: "none" });
    expect(synth.speak).not.toHaveBeenCalled();
    expect(events).toEqual([]);
  });

  it("uses the browser voice when Web Audio is absent, respects abort, and never double-fires onEnd", async () => {
    const voices = [
      { name: "English", lang: "en-US", voiceURI: "en", localService: true },
      { name: "Tingting", lang: "zh-CN", voiceURI: "zh", localService: true },
      { name: "Meijia", lang: "zh-TW", voiceURI: "tw", localService: true },
    ];
    // Web Audio absent: no AudioContext at all.
    (globalThis as AnyObj).window = {};
    const { synth, utterances } = installFakeSpeech(voices);

    const audio = await import("@/lib/audio");
    const events1: string[] = [];
    const events2: string[] = [];
    const res1 = await audio.playWord(
      { id: 10, h: "茶", l: 1 },
      { onStart: () => events1.push("start"), onEnd: () => events1.push("end") },
    );
    expect(res1).toEqual({ ok: true, source: "browser" });
    expect(utterances.at(-1)?.voice?.name).toBe("Tingting");
    expect(events1).toEqual(["start"]);

    // A new word cancels the first one and fires its onEnd exactly once.
    const res2 = await audio.playWord(
      { id: 11, h: "吃", l: 1 },
      { onStart: () => events2.push("start"), onEnd: () => events2.push("end") },
    );
    expect(res2).toEqual({ ok: true, source: "browser" });
    expect(events1).toEqual(["start", "end"]);
    expect(events2).toEqual(["start"]);

    // Aborting ends the active browser utterance.
    const controller = new AbortController();
    const events3: string[] = [];
    const res3 = await audio.playWord(
      { id: 12, h: "好", l: 1 },
      { signal: controller.signal, onStart: () => events3.push("start"), onEnd: () => events3.push("end") },
    );
    expect(res3).toEqual({ ok: true, source: "browser" });
    controller.abort();
    expect(events3).toEqual(["start", "end"]);
    expect(events2).toEqual(["start", "end"]);

    // A pre-aborted signal does not speak.
    const dead = new AbortController();
    dead.abort();
    const countBefore = synth.speak.mock.calls.length;
    const res4 = await audio.playWord({ id: 13, h: "你", l: 1 }, { signal: dead.signal });
    expect(res4).toEqual({ ok: false, source: "none" });
    expect(synth.speak.mock.calls.length).toBe(countBefore);
  });

  it("vibrate uses named patterns, respects the toggle, and stays silent without support", async () => {
    const vibrateSpy = vi.fn(() => true);
    vi.stubGlobal("navigator", { vibrate: vibrateSpy });
    const haptics = await import("@/lib/haptics");
    haptics.vibrate("tickGot");
    expect(vibrateSpy).toHaveBeenLastCalledWith(7);
    haptics.vibrate("got");
    expect(vibrateSpy).toHaveBeenLastCalledWith([8, 22, 10, 22, 26]);
    haptics.vibrate("retry");
    expect(vibrateSpy).toHaveBeenLastCalledWith([24, 44, 34]);
    haptics.vibrate("goal");
    expect(vibrateSpy).toHaveBeenLastCalledWith([12, 34, 12, 34, 14, 40, 42]);
    haptics.vibrate("retry", false);
    expect(vibrateSpy).toHaveBeenLastCalledWith(0);
    expect(vibrateSpy).toHaveBeenCalledTimes(5);

    vi.stubGlobal("navigator", {});
    expect(() => haptics.vibrate("flip")).not.toThrow();
  });
});

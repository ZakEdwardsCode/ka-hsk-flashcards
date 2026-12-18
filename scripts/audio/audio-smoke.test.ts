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
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
  vi.useRealTimers();
}

beforeEach(resetEnvironment);
afterEach(resetEnvironment);

function installFakeWebAudio(options: { bufferDuration?: (src: string) => number } = {}) {
  const fetched: string[] = [];
  const decoded: string[] = [];
  const sources: AnyObj[] = [];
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
    constructor() {
      sources.push(this);
    }
  }

  class FakeAudioContext {
    state = "running";
    sampleRate = 24000;
    destination = {};
    currentSrc = "";
    constructor(public contextOptions?: AnyObj) {}
    resume = vi.fn(async () => undefined);
    createBufferSource() {
      return new FakeSource();
    }
    createGain() {
      return { gain: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() };
    }
    decodeAudioData(_data: ArrayBuffer, success?: (b: AnyObj) => void) {
      decoded.push(this.currentSrc);
      const buffer = { duration: options.bufferDuration?.(this.currentSrc) ?? 10_000 };
      success?.(buffer);
      return Promise.resolve(buffer);
    }
  }

  // Track which URL is currently being fetched/decoded so a test can hand out
  // chunk-specific decoded durations through decodeAudioData above.
  const fetchSpy = vi.fn(async (url: string) => {
    fetched.push(url);
    const result = await rawFetch(url);
    const instance = (globalThis as AnyObj).__fakeContext as FakeAudioContext | undefined;
    if (instance) instance.currentSrc = url;
    return result;
  });
  vi.stubGlobal("fetch", fetchSpy);

  class TrackedAudioContext extends FakeAudioContext {
    constructor(contextOptions?: AnyObj) {
      super(contextOptions);
      (globalThis as AnyObj).__fakeContext = this;
    }
  }
  (globalThis as AnyObj).window = { AudioContext: TrackedAudioContext };

  return { fetchSpy, fetched, decoded, sources };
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

  it("routes words to the right chunk, plays that chunk's offsets and evicts other decoded chunks", async () => {
    const level = audioMap.levels["3"];
    expect(level.chunks.length).toBeGreaterThan(1);
    const chunkA = level.chunks[0];
    const chunkB = level.chunks[1];
    const idA = Number(Object.keys(chunkA.clips)[0]);
    const idB = Number(Object.keys(chunkB.clips)[0]);
    const clipA = clipOf(chunkA.clips, idA);
    const clipB = clipOf(chunkB.clips, idB);

    // The fake context hands out the decoded duration of whichever chunk is
    // being loaded, proving the slice stays inside that chunk's buffer.
    const env = installFakeWebAudio({
      bufferDuration: (src) => (src === chunkA.src ? chunkA.duration : chunkB.duration),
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

    // Chunk A was evicted when chunk B loaded, so coming back fetches it again.
    const back = await audio.playWord({ id: idA, h: "阿", l: 3 });
    expect(back).toEqual({ ok: true, source: "neural" });
    expect(env.fetched).toEqual([chunkA.src, chunkB.src, chunkA.src]);
    expect(env.sources[2].start.mock.calls[0][1]).toBeCloseTo(clipA[0], 5);
  });

  it("preloads a level's first chunk and never thrashes once a chunk of that level is cached", async () => {
    const level = audioMap.levels["6"];
    const firstChunk = level.chunks[0];
    const secondChunk = level.chunks[1];
    const idB = Number(Object.keys(secondChunk.clips)[0]);
    const clipB = clipOf(secondChunk.clips, idB);
    const env = installFakeWebAudio({ bufferDuration: (src) => (src === firstChunk.src ? firstChunk.duration : secondChunk.duration) });
    const audio = await import("@/lib/audio");

    audio.preloadLevel(6);
    await vi.waitFor(() => expect(env.fetched).toEqual([firstChunk.src]));
    await vi.waitFor(() => expect(env.decoded).toEqual([firstChunk.src]));

    // A word in a later chunk loads that chunk (evicting the preloaded first
    // chunk), then repeated preloads for HSK 6 must not evict it again.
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

  it("falls back to the browser voice when decoding fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })));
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
      getVoices: () => [{ name: "Microsoft Xiaoxiao Online", lang: "zh-CN", voiceURI: "x", localService: false }],
    };
    class FailingAudioContext {
      state = "running";
      resume = vi.fn(async () => undefined);
      createGain() {
        return { gain: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() };
      }
      decodeAudioData(_data: ArrayBuffer, _ok?: (b: unknown) => void, err?: (e: unknown) => void) {
        err?.(new Error("decode failed"));
        return Promise.reject(new Error("decode failed"));
      }
    }
    (globalThis as AnyObj).window = {
      AudioContext: FailingAudioContext,
      speechSynthesis: synth,
      SpeechSynthesisUtterance: FakeUtterance,
    };

    const audio = await import("@/lib/audio");
    const events: string[] = [];
    const res = await audio.playWord(
      { id: 1, h: "爱", l: 1 },
      { onStart: () => events.push("start"), onEnd: () => events.push("end") },
    );
    expect(res).toEqual({ ok: true, source: "browser" });
    expect(synth.speak).toHaveBeenCalledTimes(1);
    expect(utterances.at(-1)?.text).toBe("爱");
    expect(utterances.at(-1)?.lang).toBe("zh-CN");
    expect(utterances.at(-1)?.rate).toBe(0.85);
    expect(utterances.at(-1)?.voice?.name).toContain("Xiaoxiao");
    expect(events).toEqual(["start"]);
    utterances.at(-1)?.onend?.();
    expect(events).toEqual(["start", "end"]);
  });
});

describe("playWord — browser fallback and haptics", () => {
  it("uses the browser voice when Web Audio is absent, respects abort, and never double-fires onEnd", async () => {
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
    const voices = [
      { name: "English", lang: "en-US", voiceURI: "en", localService: true },
      { name: "Tingting", lang: "zh-CN", voiceURI: "zh", localService: true },
      { name: "Meijia", lang: "zh-TW", voiceURI: "tw", localService: true },
    ];
    const synth = { cancel: vi.fn(), speak: vi.fn(), getVoices: () => voices };
    (globalThis as AnyObj).window = { speechSynthesis: synth, SpeechSynthesisUtterance: FakeUtterance };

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

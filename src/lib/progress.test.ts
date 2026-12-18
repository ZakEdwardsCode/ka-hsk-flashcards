import { describe, expect, it } from "vitest";

import {
  addDaysToKey,
  applyAnswer,
  createDefaultState,
  DAILY_GOAL,
  DAY_MS,
  getBankWords,
  getDailyGoal,
  getDisplayStreak,
  getDueCount,
  getLevelProgress,
  getMasteryCounts,
  getMasteryKey,
  getMasteryLevel,
  getNextReviewAt,
  getRecentDays,
  getStats,
  markCelebrated,
  pickNextCardId,
  RETRY_SOON_MS,
  sanitizeState,
  shouldCelebrate,
  toDateKey,
  type MasteryFilter,
} from "@/lib/progress";
import type { Answer, AnswerOutcome, AppState, WordProgress } from "@/lib/types";
import { getWord, getWordsByLevel, HSK_LEVELS, LEVEL_COUNTS } from "@/lib/vocab";

/* ── Fixtures & helpers ─────────────────────────────────────── */

const NOW = new Date(2026, 11, 17, 10, 0, 0, 0).getTime(); // local Dec 17 2026, 10:00
const TODAY = "2026-12-17";
const MIN = 60_000;

function dayAt(day: number, hour = 10): number {
  return new Date(2026, 11, day, hour, 0, 0, 0).getTime();
}

function tenIds(start: number): number[] {
  return Array.from({ length: 10 }, (_, index) => start + index);
}

function applyMany(
  state: AppState,
  ids: number[],
  result: Answer,
  now: number,
): { state: AppState; outcome: AnswerOutcome | null } {
  let current = state;
  let outcome: AnswerOutcome | null = null;
  for (const id of ids) {
    outcome = applyAnswer(current, id, result, now);
    current = outcome.state;
  }
  return { state: current, outcome };
}

/** Hand-built bank entry for selector/ordering tests. */
function bankWord(id: number, overrides: Partial<WordProgress> = {}): WordProgress {
  const level = overrides.level ?? 1;
  return {
    id,
    attempts: 1,
    correct: level === 1 ? 0 : 1,
    wrong: level === 1 ? 1 : 0,
    streak: level === 3 ? 3 : level === 2 ? 1 : 0,
    level,
    last: level === 1 ? "retry" : "got",
    lastAt: NOW - 1000,
    dueAt: NOW,
    addedAt: NOW - 1000,
    history: [level === 1 ? "retry" : "got"],
    ...overrides,
  };
}

function withWords(state: AppState, entries: WordProgress[]): AppState {
  const words = { ...state.words };
  for (const entry of entries) words[String(entry.id)] = entry;
  return { ...state, words };
}

const L2 = getWordsByLevel(2);
const L3 = getWordsByLevel(3);
const L4 = getWordsByLevel(4);
const FIRST_L2 = L2[0].id;
const SECOND_L2 = L2[1].id;
const FIRST_L3 = L3[0].id;
const FIRST_L4 = L4[0].id;

/* ── Default state & calendar helpers ───────────────────────── */

describe("createDefaultState", () => {
  it("returns the documented fresh state", () => {
    expect(createDefaultState(NOW)).toEqual({
      version: 1,
      words: {},
      settings: { sound: true, haptics: true },
      streak: 0,
      bestStreak: 0,
      lastGoalDate: null,
      celebratedDate: null,
      totalAnswered: 0,
      totalCorrect: 0,
      days: {},
      scope: "all",
      updatedAt: NOW,
    });
  });

  it("returns independent objects each call", () => {
    const a = createDefaultState(NOW);
    const b = createDefaultState(NOW);
    a.words["1"] = bankWord(1);
    a.settings.sound = false;
    a.days[TODAY] = { answered: 2, correct: 1, goalMet: false };
    expect(b.words).toEqual({});
    expect(b.settings.sound).toBe(true);
    expect(b.days).toEqual({});
  });

  it("exports stable constants", () => {
    expect(DAILY_GOAL).toBe(10);
    expect(DAY_MS).toBe(86_400_000);
    expect(RETRY_SOON_MS).toBe(600_000);
  });
});

describe("calendar day helpers", () => {
  it("formats local dates, including late evening and early morning", () => {
    expect(toDateKey(new Date(2026, 11, 17, 23, 59, 59).getTime())).toBe("2026-12-17");
    expect(toDateKey(new Date(2026, 11, 17, 0, 0, 1).getTime())).toBe("2026-12-17");
    expect(toDateKey(new Date(2026, 0, 1, 0, 0, 0).getTime())).toBe("2026-01-01");
    expect(toDateKey(new Date(2024, 1, 29, 12, 0, 0).getTime())).toBe("2024-02-29");
  });

  it("adds days across months, years and leap days", () => {
    expect(addDaysToKey("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysToKey("2026-01-01", -1)).toBe("2025-12-31");
    expect(addDaysToKey("2024-02-28", 1)).toBe("2024-02-29");
    expect(addDaysToKey("2024-02-28", 2)).toBe("2024-03-01");
    expect(addDaysToKey("2024-02-29", 1)).toBe("2024-03-01");
    expect(addDaysToKey("2025-02-28", 1)).toBe("2025-03-01");
    expect(addDaysToKey("2025-03-01", -1)).toBe("2025-02-28");
    expect(addDaysToKey("2026-12-17", 0)).toBe("2026-12-17");
    expect(addDaysToKey("2026-12-17", -30)).toBe("2026-11-17");
  });

  it("leaves malformed or impossible date keys unchanged", () => {
    expect(addDaysToKey("not-a-date", 1)).toBe("not-a-date");
    expect(addDaysToKey("2026-02-30", 1)).toBe("2026-02-30");
    expect(addDaysToKey("2026-13-01", 1)).toBe("2026-13-01");
    expect(addDaysToKey("2026-12-17", Number.NaN)).toBe("2026-12-17");
  });
});

describe("getRecentDays", () => {
  it("returns the last seven local days, oldest first, filling gaps with zero", () => {
    const base = createDefaultState(NOW);
    const state: AppState = {
      ...base,
      days: {
        [TODAY]: { answered: 12, correct: 9, goalMet: true },
        "2026-12-14": { answered: 10, correct: 6, goalMet: true },
        "2026-12-13": { answered: 3, correct: 1, goalMet: false },
      },
    };

    const recent = getRecentDays(state, NOW, 7);
    expect(recent.map((day) => day.key)).toEqual([
      "2026-12-11",
      "2026-12-12",
      "2026-12-13",
      "2026-12-14",
      "2026-12-15",
      "2026-12-16",
      "2026-12-17",
    ]);
    expect(recent[0]).toEqual({ key: "2026-12-11", answered: 0, correct: 0, goalMet: false });
    expect(recent[2]).toEqual({ key: "2026-12-13", answered: 3, correct: 1, goalMet: false });
    expect(recent[3]).toEqual({ key: "2026-12-14", answered: 10, correct: 6, goalMet: true });
    expect(recent[4]).toEqual({ key: "2026-12-15", answered: 0, correct: 0, goalMet: false });
    expect(recent[6]).toEqual({ key: "2026-12-17", answered: 12, correct: 9, goalMet: true });
  });

  it("supports custom lengths and empty ranges", () => {
    const base = createDefaultState(NOW);
    const state: AppState = {
      ...base,
      days: { [TODAY]: { answered: 4, correct: 3, goalMet: false } },
    };
    expect(getRecentDays(state, NOW, 1)).toEqual([
      { key: TODAY, answered: 4, correct: 3, goalMet: false },
    ]);
    expect(getRecentDays(state, NOW, 2).map((day) => day.key)).toEqual(["2026-12-16", TODAY]);
    expect(getRecentDays(state, NOW, 0)).toEqual([]);
    expect(getRecentDays(state, NOW, -3)).toEqual([]);
    expect(getRecentDays(state, NOW)).toHaveLength(7);
  });
});

/* ── Answering cards ────────────────────────────────────────── */

describe("applyAnswer — first answers", () => {
  it("adds a word to the bank on the first got, without mutating input", () => {
    const initial = createDefaultState(NOW - 5000);
    const snapshot = structuredClone(initial);
    const out = applyAnswer(initial, 1, "got", NOW);

    expect(initial).toEqual(snapshot);
    expect(out.progress).toEqual({
      id: 1,
      attempts: 1,
      correct: 1,
      wrong: 0,
      streak: 1,
      level: 2,
      last: "got",
      lastAt: NOW,
      dueAt: NOW + 1 * DAY_MS,
      addedAt: NOW,
      history: ["got"],
    });
    expect(out.masteredJustNow).toBe(false);
    expect(out.goalJustMet).toBe(false);
    expect(out.streakJustBumped).toBe(false);

    expect(out.state.words["1"]).toBe(out.progress);
    expect(out.state.words).not.toBe(initial.words);
    expect(out.state.totalAnswered).toBe(1);
    expect(out.state.totalCorrect).toBe(1);
    expect(out.state.streak).toBe(0);
    expect(out.state.lastGoalDate).toBeNull();
    expect(out.state.scope).toBe("all");
    expect(out.state.updatedAt).toBe(NOW);
    expect(out.state.days).toEqual({
      [TODAY]: { answered: 1, correct: 1, goalMet: false },
    });
  });

  it("adds a word as Learning on the first retry with a ten-minute retest", () => {
    const initial = createDefaultState(NOW - 5000);
    const snapshot = structuredClone(initial);
    const out = applyAnswer(initial, 2, "retry", NOW);

    expect(initial).toEqual(snapshot);
    expect(out.progress).toEqual({
      id: 2,
      attempts: 1,
      correct: 0,
      wrong: 1,
      streak: 0,
      level: 1,
      last: "retry",
      lastAt: NOW,
      dueAt: NOW + RETRY_SOON_MS,
      addedAt: NOW,
      history: ["retry"],
    });
    expect(out.masteredJustNow).toBe(false);
    expect(out.goalJustMet).toBe(false);
    expect(out.state.totalAnswered).toBe(1);
    expect(out.state.totalCorrect).toBe(0);
    expect(out.state.days[TODAY]).toEqual({ answered: 1, correct: 0, goalMet: false });
  });

  it("rejects unknown words and unknown results", () => {
    expect(() => applyAnswer(createDefaultState(), 0, "got", NOW)).toThrow(RangeError);
    expect(() => applyAnswer(createDefaultState(), 999999, "got", NOW)).toThrow(RangeError);
    expect(() => applyAnswer(createDefaultState(), 1, "maybe" as Answer, NOW)).toThrow(RangeError);
  });
});

describe("applyAnswer — mastery and spaced retests", () => {
  it("moves Remembered → Mastered at three correct in a row and spaces later retests", () => {
    let state = createDefaultState(NOW - 10_000);
    const expectedDays = [1, 3, 7, 16, 35, 75, 150, 150];

    for (let index = 0; index < expectedDays.length; index += 1) {
      const at = NOW + index * 1000;
      const out = applyAnswer(state, 1, "got", at);
      state = out.state;
      const streak = index + 1;

      expect(out.progress.streak).toBe(streak);
      expect(out.progress.level).toBe(streak >= 3 ? 3 : 2);
      expect(out.progress.attempts).toBe(streak);
      expect(out.progress.correct).toBe(streak);
      expect(out.progress.wrong).toBe(0);
      expect(out.progress.last).toBe("got");
      expect(out.progress.lastAt).toBe(at);
      expect(out.progress.dueAt).toBe(at + expectedDays[index] * DAY_MS);
      expect(out.progress.addedAt).toBe(NOW);
      expect(out.masteredJustNow).toBe(streak === 3);
    }
  });

  it("drops a mastered word back to Learning on retry, then regains mastery after three gots", () => {
    let state = createDefaultState(NOW - 10_000);
    for (let index = 0; index < 3; index += 1) {
      state = applyAnswer(state, 2, "got", NOW + index * 1000).state;
    }
    expect(state.words["2"]).toMatchObject({ level: 3, streak: 3, addedAt: NOW });

    const resetAt = NOW + 10_000;
    const reset = applyAnswer(state, 2, "retry", resetAt);
    expect(reset.progress).toEqual({
      id: 2,
      attempts: 4,
      correct: 3,
      wrong: 1,
      streak: 0,
      level: 1,
      last: "retry",
      lastAt: resetAt,
      dueAt: resetAt + RETRY_SOON_MS,
      addedAt: NOW,
      history: ["got", "got", "got", "retry"],
    });
    expect(reset.masteredJustNow).toBe(false);
    expect(reset.state.words["2"]).toEqual(reset.progress);
    expect(reset.state.totalAnswered).toBe(4);
    expect(reset.state.totalCorrect).toBe(3);

    // One correct answer brings it back to standard green (Remembered).
    const green = applyAnswer(reset.state, 2, "got", resetAt + 1000);
    expect(green.progress).toMatchObject({
      attempts: 5,
      correct: 4,
      wrong: 1,
      streak: 1,
      level: 2,
      last: "got",
      dueAt: resetAt + 1000 + 1 * DAY_MS,
      addedAt: NOW,
      history: ["got", "got", "got", "retry", "got"],
    });
    expect(green.masteredJustNow).toBe(false);

    const second = applyAnswer(green.state, 2, "got", resetAt + 2000);
    expect(second.progress).toMatchObject({ streak: 2, level: 2, dueAt: resetAt + 2000 + 3 * DAY_MS });
    expect(second.masteredJustNow).toBe(false);

    const third = applyAnswer(second.state, 2, "got", resetAt + 3000);
    expect(third.progress).toMatchObject({ streak: 3, level: 3, dueAt: resetAt + 3000 + 7 * DAY_MS });
    expect(third.masteredJustNow).toBe(true);
  });

  it("keeps a Learning word in Learning on repeated retries", () => {
    let state = applyAnswer(createDefaultState(), 3, "retry", NOW).state;
    state = applyAnswer(state, 3, "retry", NOW + 1000).state;
    expect(state.words["3"]).toEqual({
      id: 3,
      attempts: 2,
      correct: 0,
      wrong: 2,
      streak: 0,
      level: 1,
      last: "retry",
      lastAt: NOW + 1000,
      dueAt: NOW + 1000 + RETRY_SOON_MS,
      addedAt: NOW,
      history: ["retry", "retry"],
    });
  });

  it("keeps only the newest eight answers in history, oldest → newest", () => {
    const sequence: Answer[] = [
      "got",
      "retry",
      "got",
      "got",
      "retry",
      "retry",
      "got",
      "got",
      "got",
      "got",
    ];
    let state = createDefaultState(NOW - 100_000);
    let lastAt = NOW;
    sequence.forEach((result, index) => {
      lastAt = NOW + index * 1000;
      state = applyAnswer(state, 1, result, lastAt).state;
    });

    const progress = state.words["1"];
    expect(progress.attempts).toBe(10);
    expect(progress.correct).toBe(7);
    expect(progress.wrong).toBe(3);
    expect(progress.streak).toBe(4);
    expect(progress.level).toBe(3);
    expect(progress.history).toEqual(sequence.slice(-8));
    expect(progress.history).toHaveLength(8);
    expect(progress.dueAt).toBe(lastAt + 16 * DAY_MS);
  });
});

/* ── Daily goal, streak & celebration ───────────────────────── */

describe("daily goal and streak", () => {
  it("meets the goal on the tenth card and starts a one-day streak", () => {
    const start = createDefaultState(NOW - 60_000);
    let state = start;
    let outcome: AnswerOutcome | null = null;

    for (let index = 0; index < 9; index += 1) {
      outcome = applyAnswer(state, 1 + index, index % 2 === 0 ? "got" : "retry", NOW);
      state = outcome.state;
      expect(outcome.goalJustMet).toBe(false);
      expect(outcome.streakJustBumped).toBe(false);
    }

    expect(getDailyGoal(state, NOW)).toEqual({
      answered: 9,
      correct: 5,
      goal: 10,
      remaining: 1,
      pct: 0.9,
      met: false,
    });
    expect(state.streak).toBe(0);
    expect(state.bestStreak).toBe(0);

    // Tenth card: a retry still counts toward the daily goal.
    outcome = applyAnswer(state, 10, "retry", NOW);
    state = outcome.state;
    expect(outcome.goalJustMet).toBe(true);
    expect(outcome.streakJustBumped).toBe(true);
    expect(outcome.state.streak).toBe(1);
    expect(outcome.state.bestStreak).toBe(1);
    expect(outcome.state.lastGoalDate).toBe(TODAY);
    expect(outcome.state.days[TODAY]).toEqual({ answered: 10, correct: 5, goalMet: true });
    expect(outcome.state.totalAnswered).toBe(10);
    expect(outcome.state.totalCorrect).toBe(5);
    expect(getDailyGoal(state, NOW)).toEqual({
      answered: 10,
      correct: 5,
      goal: 10,
      remaining: 0,
      pct: 1,
      met: true,
    });
    expect(getDisplayStreak(state, NOW)).toBe(1);

    // Extra cards on the same day never bump the streak again.
    outcome = applyAnswer(state, 11, "got", NOW + 1000);
    state = outcome.state;
    expect(outcome.goalJustMet).toBe(false);
    expect(outcome.streakJustBumped).toBe(false);
    expect(outcome.state.streak).toBe(1);
    expect(outcome.state.bestStreak).toBe(1);
    expect(outcome.state.lastGoalDate).toBe(TODAY);
    expect(outcome.state.days[TODAY]).toEqual({ answered: 11, correct: 6, goalMet: true });
  });

  it("increments the streak when yesterday's goal was met and today's goal is completed", () => {
    let state = createDefaultState(dayAt(16) - 60_000);
    state = applyMany(state, tenIds(1), "got", dayAt(16)).state;
    state = applyMany(state, [11], "got", dayAt(16) + 1000).state; // extra card yesterday
    expect(state.streak).toBe(1);
    expect(state.lastGoalDate).toBe("2026-12-16");

    const today = dayAt(17);
    // Before today's goal the streak is still alive and visible.
    expect(getDisplayStreak(state, today)).toBe(1);

    const firstNine = applyMany(state, tenIds(12).slice(0, 9), "got", today);
    expect(firstNine.outcome?.goalJustMet).toBe(false);
    expect(firstNine.state.streak).toBe(1);
    expect(firstNine.state.lastGoalDate).toBe("2026-12-16");
    expect(getDisplayStreak(firstNine.state, today)).toBe(1);

    const tenth = applyAnswer(firstNine.state, 21, "got", today + 5000);
    expect(tenth.goalJustMet).toBe(true);
    expect(tenth.streakJustBumped).toBe(true);
    expect(tenth.state.streak).toBe(2);
    expect(tenth.state.bestStreak).toBe(2);
    expect(tenth.state.lastGoalDate).toBe(TODAY);
    expect(getDisplayStreak(tenth.state, today)).toBe(2);

    const extra = applyAnswer(tenth.state, 22, "got", today + 6000);
    expect(extra.goalJustMet).toBe(false);
    expect(extra.state.streak).toBe(2);
    expect(extra.state.bestStreak).toBe(2);
  });

  it("resets the streak to 1 after a missed day, while bestStreak is kept", () => {
    let state = createDefaultState(dayAt(16) - 60_000);
    state = applyMany(state, tenIds(1), "got", dayAt(16)).state; // streak 1
    state = applyMany(state, tenIds(11), "got", dayAt(17)).state; // streak 2
    expect(state.streak).toBe(2);
    expect(state.bestStreak).toBe(2);

    // Dec 18 is skipped.
    const returning = dayAt(19);
    expect(getDisplayStreak(state, returning)).toBe(0);

    const firstNine = applyMany(state, tenIds(21).slice(0, 9), "got", returning);
    expect(firstNine.outcome?.goalJustMet).toBe(false);
    expect(firstNine.state.streak).toBe(2); // stored, but displayed as 0 until goal
    expect(getDisplayStreak(firstNine.state, returning)).toBe(0);

    const tenth = applyAnswer(firstNine.state, 30, "got", returning + 1000);
    expect(tenth.goalJustMet).toBe(true);
    expect(tenth.streakJustBumped).toBe(true);
    expect(tenth.state.streak).toBe(1);
    expect(tenth.state.bestStreak).toBe(2);
    expect(tenth.state.lastGoalDate).toBe("2026-12-19");
    expect(getDisplayStreak(tenth.state, returning)).toBe(1);
  });

  it("raises bestStreak when a new streak passes the previous best", () => {
    const seeded: AppState = {
      ...createDefaultState(dayAt(16) - 1000),
      streak: 3,
      bestStreak: 3,
      lastGoalDate: "2026-12-16",
    };
    const result = applyMany(seeded, tenIds(1), "got", dayAt(17));
    expect(result.outcome?.goalJustMet).toBe(true);
    expect(result.state.streak).toBe(4);
    expect(result.state.bestStreak).toBe(4);

    const higherBest: AppState = { ...seeded, bestStreak: 10 };
    const second = applyMany(higherBest, tenIds(11), "got", dayAt(17));
    expect(second.state.streak).toBe(4);
    expect(second.state.bestStreak).toBe(10);
  });
});

describe("getDisplayStreak", () => {
  const base = createDefaultState(NOW);

  it("counts a streak whose last goal was today or yesterday", () => {
    expect(getDisplayStreak(base, NOW)).toBe(0);
    expect(getDisplayStreak({ ...base, streak: 4, lastGoalDate: TODAY }, NOW)).toBe(4);
    expect(getDisplayStreak({ ...base, streak: 4, lastGoalDate: "2026-12-16" }, NOW)).toBe(4);
  });

  it("returns zero once a full day was missed or no goal was ever met", () => {
    expect(getDisplayStreak({ ...base, streak: 4, lastGoalDate: "2026-12-15" }, NOW)).toBe(0);
    expect(getDisplayStreak({ ...base, streak: 4, lastGoalDate: null }, NOW)).toBe(0);
    expect(getDisplayStreak({ ...base, streak: 4, lastGoalDate: "2026-12-18" }, NOW)).toBe(0);
  });
});

describe("getDailyGoal", () => {
  it("reports zero progress for a fresh day", () => {
    expect(getDailyGoal(createDefaultState(NOW), NOW)).toEqual({
      answered: 0,
      correct: 0,
      goal: DAILY_GOAL,
      remaining: 10,
      pct: 0,
      met: false,
    });
  });

  it("reports partial, met and over-goal progress", () => {
    const base = createDefaultState(NOW);
    const partial: AppState = {
      ...base,
      days: { [TODAY]: { answered: 4, correct: 3, goalMet: false } },
    };
    expect(getDailyGoal(partial, NOW)).toEqual({
      answered: 4,
      correct: 3,
      goal: 10,
      remaining: 6,
      pct: 0.4,
      met: false,
    });

    const exactlyTen: AppState = {
      ...base,
      days: { [TODAY]: { answered: 10, correct: 7, goalMet: false } },
    };
    expect(getDailyGoal(exactlyTen, NOW)).toEqual({
      answered: 10,
      correct: 7,
      goal: 10,
      remaining: 0,
      pct: 1,
      met: true,
    });

    const over: AppState = {
      ...base,
      days: { [TODAY]: { answered: 15, correct: 12, goalMet: true } },
    };
    expect(getDailyGoal(over, NOW)).toEqual({
      answered: 15,
      correct: 12,
      goal: 10,
      remaining: 0,
      pct: 1,
      met: true,
    });
  });

  it("only reads the log for the local day of now", () => {
    const base = createDefaultState(NOW);
    const state: AppState = {
      ...base,
      days: { "2026-12-16": { answered: 10, correct: 8, goalMet: true } },
    };
    expect(getDailyGoal(state, NOW).answered).toBe(0);
    expect(getDailyGoal(state, dayAt(16)).answered).toBe(10);
  });
});

describe("celebration flag", () => {
  it("fires once when today's goal is completed and is marked shown", () => {
    const nine = applyMany(createDefaultState(NOW - 1000), tenIds(1).slice(0, 9), "got", NOW).state;
    expect(shouldCelebrate(nine, NOW)).toBe(false);

    const tenth = applyAnswer(nine, 10, "got", NOW);
    expect(shouldCelebrate(tenth.state, NOW)).toBe(true);
    expect(shouldCelebrate({ ...tenth.state, celebratedDate: TODAY }, NOW)).toBe(false);

    const snapshot = structuredClone(tenth.state);
    const marked = markCelebrated(tenth.state, NOW + 5000);
    expect(tenth.state).toEqual(snapshot); // input untouched
    expect(marked).not.toBe(tenth.state);
    expect(marked.celebratedDate).toBe(TODAY);
    expect(marked.updatedAt).toBe(NOW + 5000);
    expect(marked.words).toBe(tenth.state.words);
    expect(shouldCelebrate(marked, NOW)).toBe(false);
    expect(shouldCelebrate(marked, NOW + 5000)).toBe(false);

    // Extra answers do not make it fire again.
    const extra = applyAnswer(marked, 11, "got", NOW + 6000);
    expect(shouldCelebrate(extra.state, NOW + 6000)).toBe(false);
  });

  it("fires again on a later day with ten answers, even if goalMet was not stored", () => {
    const doneYesterday: AppState = {
      ...createDefaultState(dayAt(16) - 1000),
      celebratedDate: "2026-12-16",
    };
    const nextDay = dayAt(17);
    const result = applyMany(doneYesterday, tenIds(1), "got", nextDay);
    expect(shouldCelebrate(result.state, nextDay)).toBe(true);

    const unlabeled: AppState = {
      ...result.state,
      days: {
        ...result.state.days,
        [TODAY]: { answered: 10, correct: 6, goalMet: false },
      },
    };
    expect(shouldCelebrate(unlabeled, nextDay)).toBe(true);
    expect(
      shouldCelebrate({ ...unlabeled, days: { [TODAY]: { answered: 9, correct: 9, goalMet: true } } }, nextDay),
    ).toBe(false);
  });

  it("markCelebrated always returns a new state with updatedAt", () => {
    const base = createDefaultState(NOW);
    const marked = markCelebrated(base, NOW + 1234);
    expect(marked).not.toBe(base);
    expect(marked.celebratedDate).toBe(TODAY);
    expect(marked.updatedAt).toBe(NOW + 1234);
    expect(base.celebratedDate).toBeNull();
    expect(base.updatedAt).toBe(NOW);
  });
});

/* ── Next-card selection ────────────────────────────────────── */

describe("pickNextCardId", () => {
  it("starts at the first official word on a fresh journey", () => {
    expect(pickNextCardId(createDefaultState(NOW), NOW)).toBe(1);
    expect(getWord(1)?.h).toBe("爱");
  });

  it("walks new words in official order as they are answered", () => {
    let state = createDefaultState(NOW - 1000);
    expect(pickNextCardId(state, NOW)).toBe(1);
    state = applyAnswer(state, 1, "got", NOW).state;
    expect(pickNextCardId(state, NOW)).toBe(2);
    state = applyAnswer(state, 2, "retry", NOW).state;
    expect(pickNextCardId(state, NOW)).toBe(3); // retry is queued for 10 minutes later
    state = applyAnswer(state, 3, "got", NOW).state;
    expect(pickNextCardId(state, NOW)).toBe(4);
  });

  it("shows a queued session retry first — even before it is due", () => {
    let state = applyAnswer(createDefaultState(), 1, "retry", NOW).state;
    expect(pickNextCardId(state, NOW)).toBe(2);
    expect(pickNextCardId(state, NOW, [1])).toBe(1);
    expect(pickNextCardId(state, NOW + RETRY_SOON_MS, [])).toBe(1); // due exactly now
    expect(pickNextCardId(state, NOW + RETRY_SOON_MS - 1, [])).toBe(2);
  });

  it("accepts only the first retryQueue entry when it is a real word id", () => {
    const fresh = createDefaultState(NOW);
    expect(pickNextCardId(fresh, NOW, [0])).toBe(1);
    expect(pickNextCardId(fresh, NOW, [999999])).toBe(1);
    expect(pickNextCardId(fresh, NOW, [1.5])).toBe(1);

    // id 1 already answered and not due: an invalid queue head falls through to word 2.
    const state = applyAnswer(fresh, 1, "got", NOW).state;
    expect(pickNextCardId(state, NOW, [999999, 1])).toBe(2);

    // A valid word id is returned even if it is not in the bank yet.
    expect(pickNextCardId(fresh, NOW, [5])).toBe(5);
  });

  it("puts Learning reviews before Remembered reviews, then earliest dueAt, then lowest id", () => {
    const state = withWords(createDefaultState(NOW), [
      bankWord(5, { level: 2, dueAt: NOW - 300 }),
      bankWord(20, { level: 2, dueAt: NOW - 1000 }),
      bankWord(3, { level: 1, dueAt: NOW - 50 }),
      bankWord(10, { level: 1, dueAt: NOW - 100 }),
    ]);
    expect(pickNextCardId(state, NOW)).toBe(10);

    const noLearning = withWords(createDefaultState(NOW), [
      bankWord(8, { level: 2, dueAt: NOW - 20 }),
      bankWord(5, { level: 3, dueAt: NOW - 300 }),
      bankWord(20, { level: 2, dueAt: NOW - 1000 }),
    ]);
    expect(pickNextCardId(noLearning, NOW)).toBe(20);
  });

  it("breaks dueAt ties with the lowest official id", () => {
    const state = withWords(createDefaultState(NOW), [
      bankWord(7, { level: 1, dueAt: NOW - 100 }),
      bankWord(4, { level: 1, dueAt: NOW - 100 }),
      bankWord(9, { level: 1, dueAt: NOW - 100 }),
    ]);
    expect(pickNextCardId(state, NOW)).toBe(4);
  });

  it("prefers any due review over a brand-new word", () => {
    const state = applyAnswer(createDefaultState(NOW - 1000), 1, "retry", NOW - 1000).state;
    expect(pickNextCardId(state, NOW - 999)).toBe(2); // not due yet
    expect(pickNextCardId(state, NOW - 1000 + RETRY_SOON_MS)).toBe(1); // now due, beats word 2
  });

  it("ignores future retests and picks new words instead", () => {
    const state = applyAnswer(createDefaultState(NOW - 1000), 1, "got", NOW - 1000).state;
    expect(state.words["1"].dueAt).toBe(NOW - 1000 + DAY_MS);
    expect(pickNextCardId(state, NOW)).toBe(2);
  });

  it("mixes due reviews and new words across all HSK levels in 'all' scope", () => {
    // HSK 2 word answered 20 minutes ago and retried → overdue.
    const state = applyAnswer(createDefaultState(NOW - DAY_MS), FIRST_L2, "retry", NOW - 20 * MIN).state;
    expect(state.scope).toBe("all");
    expect(pickNextCardId(state, NOW)).toBe(FIRST_L2); // due review comes before unseen word 1
  });

  it("respects a specific level scope for reviews and new words", () => {
    const fresh: AppState = { ...createDefaultState(NOW), scope: 2 };
    expect(pickNextCardId(fresh, NOW)).toBe(FIRST_L2);

    // Overdue HSK 1 review is ignored while studying HSK 2.
    const hsk1Due = applyAnswer(createDefaultState(NOW - DAY_MS), 1, "retry", NOW - 20 * MIN).state;
    const scoped: AppState = { ...hsk1Due, scope: 2 };
    expect(pickNextCardId(scoped, NOW)).toBe(FIRST_L2);

    // Overdue HSK 2 review wins inside the HSK 2 scope.
    const hsk2Due = applyAnswer(createDefaultState(NOW - DAY_MS), SECOND_L2, "retry", NOW - 20 * MIN).state;
    expect(pickNextCardId({ ...hsk2Due, scope: 2 }, NOW)).toBe(SECOND_L2);

    const hsk3Scope: AppState = { ...createDefaultState(NOW), scope: 3 };
    expect(pickNextCardId(hsk3Scope, NOW)).toBe(FIRST_L3);
  });

  it("returns null when a scope has no unseen or due words, even if other levels are untouched", () => {
    const words: Record<string, WordProgress> = {};
    for (const word of getWordsByLevel(1)) {
      words[String(word.id)] = bankWord(word.id, {
        level: 2,
        streak: 1,
        dueAt: NOW + DAY_MS,
        history: ["got"],
      });
    }
    const state: AppState = { ...createDefaultState(NOW), words, scope: 1 };
    expect(pickNextCardId(state, NOW)).toBeNull();
    expect(pickNextCardId({ ...state, scope: "all" }, NOW)).toBe(FIRST_L2);
  });
});

/* ── Due counts & next review time ──────────────────────────── */

describe("getDueCount and getNextReviewAt", () => {
  const tracked = withWords(createDefaultState(NOW), [
    bankWord(1, { level: 1, dueAt: NOW - 100 }),
    bankWord(2, { level: 2, dueAt: NOW }),
    bankWord(3, { level: 2, dueAt: NOW + 1 }),
    bankWord(FIRST_L2, { level: 1, dueAt: NOW - 50 }),
  ]);

  it("counts due words with dueAt <= now", () => {
    expect(getDueCount(tracked, NOW, "all")).toBe(3); // ids 1, 2 and FIRST_L2
    expect(getDueCount(tracked, NOW - 101, "all")).toBe(0);
    expect(getDueCount(tracked, NOW - 100, "all")).toBe(1);
    expect(getDueCount(tracked, NOW + 1, "all")).toBe(4);
    expect(getDueCount(createDefaultState(NOW), NOW)).toBe(0);
  });

  it("respects the requested scope, defaulting to state.scope", () => {
    expect(getDueCount(tracked, NOW, 1)).toBe(2);
    expect(getDueCount(tracked, NOW, 2)).toBe(1);
    expect(getDueCount(tracked, NOW, 3)).toBe(0);

    const hsk2Scope: AppState = { ...tracked, scope: 2 };
    expect(getDueCount(hsk2Scope, NOW)).toBe(1);
    expect(getDueCount(hsk2Scope, NOW, 1)).toBe(2);
    expect(getDueCount(hsk2Scope, NOW, "all")).toBe(3);
  });

  it("returns the earliest dueAt across the scope, including future reviews", () => {
    expect(getNextReviewAt(tracked, "all")).toBe(NOW - 100);
    expect(getNextReviewAt(tracked, 1)).toBe(NOW - 100);
    expect(getNextReviewAt(tracked, 2)).toBe(NOW - 50);
    expect(getNextReviewAt(tracked, 3)).toBeNull();
    expect(getNextReviewAt(createDefaultState(NOW))).toBeNull();

    const hsk2Scope: AppState = { ...tracked, scope: 2 };
    expect(getNextReviewAt(hsk2Scope)).toBe(NOW - 50);
    expect(getNextReviewAt(hsk2Scope, 2)).toBe(NOW - 50);

    const futureOnly = applyAnswer(createDefaultState(NOW), 1, "got", NOW).state;
    expect(getDueCount(futureOnly, NOW)).toBe(0);
    expect(getNextReviewAt(futureOnly)).toBe(NOW + DAY_MS);
  });
});

/* ── Bank, counts, stats & levels ───────────────────────────── */

describe("mastery helpers", () => {
  it("maps progress to levels and keys", () => {
    expect(getMasteryLevel(undefined)).toBe(0);
    expect(getMasteryLevel(null)).toBe(0);
    expect(getMasteryKey(undefined)).toBe("new");
    expect(getMasteryKey(null)).toBe("new");

    for (const [level, key] of [
      [0, "new"],
      [1, "learning"],
      [2, "remembered"],
      [3, "mastered"],
    ] as const) {
      const progress = level === 0 ? undefined : bankWord(1, { level });
      expect(getMasteryLevel(progress)).toBe(level);
      expect(getMasteryKey(progress)).toBe(key);
    }
  });
});

describe("getBankWords and getMasteryCounts", () => {
  function buildBank(): AppState {
    let state = createDefaultState(NOW - 100_000);
    state = applyAnswer(state, 3, "got", NOW - 5000).state; // remembered
    state = applyAnswer(state, 1, "retry", NOW - 4000).state; // learning
    state = applyAnswer(state, 2, "got", NOW - 3000).state;
    state = applyAnswer(state, 2, "got", NOW - 2000).state;
    state = applyAnswer(state, 2, "got", NOW - 1000).state; // mastered
    state = applyAnswer(state, 4, "got", NOW - 500).state; // remembered
    return state;
  }

  it("is empty and all-zero before any card is answered", () => {
    const fresh = createDefaultState(NOW);
    expect(getMasteryCounts(fresh)).toEqual({ all: 0, learning: 0, remembered: 0, mastered: 0 });
    expect(getBankWords(fresh)).toEqual([]);
  });

  it("returns answered words in official id order and counts each mastery state", () => {
    const state = buildBank();
    expect(getMasteryCounts(state)).toEqual({
      all: 4,
      learning: 1,
      remembered: 2,
      mastered: 1,
    });

    const all = getBankWords(state);
    expect(all.map((entry) => entry.word.id)).toEqual([1, 2, 3, 4]);
    expect(all.map((entry) => entry.progress.level)).toEqual([1, 3, 2, 2]);
    for (const entry of all) {
      expect(entry.word).toBe(getWord(entry.word.id));
      expect(entry.progress).toBe(state.words[String(entry.word.id)]);
    }
  });

  it("filters by exact mastery level", () => {
    const state = buildBank();
    const idsFor = (filter: MasteryFilter) =>
      getBankWords(state, filter).map((entry) => entry.word.id);

    expect(idsFor("all")).toEqual([1, 2, 3, 4]);
    expect(idsFor("learning")).toEqual([1]);
    expect(idsFor("remembered")).toEqual([3, 4]);
    expect(idsFor("mastered")).toEqual([2]);
  });

  it("searches hanzi, English and pinyin with or without tones/case", () => {
    let state = createDefaultState(NOW - 10_000);
    state = applyAnswer(state, 3, "got", NOW - 3000).state; // 爸爸 bàba — father; dad
    state = applyAnswer(state, 1, "retry", NOW - 2000).state; // 爱 ài — to love; to be fond of
    state = applyAnswer(state, 2, "got", NOW - 1000).state; // 八 bā — eight

    const ids = (query: string, filter: MasteryFilter = "all") =>
      getBankWords(state, filter, query).map((entry) => entry.word.id);

    expect(ids("")).toEqual([1, 2, 3]);
    expect(ids("   ")).toEqual([1, 2, 3]);
    expect(ids("ai")).toEqual([1]);
    expect(ids("AI")).toEqual([1]);
    expect(ids("ài")).toEqual([1]);
    expect(ids("爱")).toEqual([1]);
    expect(ids("love")).toEqual([1]);
    expect(ids("LOVE")).toEqual([1]);
    expect(ids("ba")).toEqual([2, 3]);
    expect(ids("BABA")).toEqual([3]);
    expect(ids("father")).toEqual([3]);
    expect(ids("八")).toEqual([2]);
    expect(ids("zzzz")).toEqual([]);

    // Search composes with mastery filters.
    expect(ids("ai", "learning")).toEqual([1]);
    expect(ids("ai", "remembered")).toEqual([]);
    expect(ids("ba", "remembered")).toEqual([2, 3]);
    expect(ids("baba", "remembered")).toEqual([3]);
    expect(getMasteryCounts(state)).toEqual({
      all: 3,
      learning: 1,
      remembered: 2,
      mastered: 0,
    });
  });
});

describe("getStats", () => {
  it("returns all zeros for a fresh state", () => {
    expect(getStats(createDefaultState(NOW), NOW)).toEqual({
      seen: 0,
      learning: 0,
      remembered: 0,
      mastered: 0,
      due: 0,
      accuracy: 0,
      totalAnswered: 0,
      totalCorrect: 0,
      todayAnswered: 0,
      streak: 0,
      bestStreak: 0,
      goalMet: false,
    });
  });

  it("summarises the whole bank and does not let scope narrow due/stats", () => {
    let state = createDefaultState(NOW - 3 * DAY_MS);
    state = applyAnswer(state, 1, "retry", NOW - 20 * MIN).state; // today; overdue learning
    state = applyAnswer(state, 2, "got", NOW - 1000).state; // today; future review
    state = applyAnswer(state, 3, "got", NOW - 3000).state;
    state = applyAnswer(state, 3, "got", NOW - 2900).state;
    state = applyAnswer(state, 3, "got", NOW - 2800).state; // today; mastered
    state = applyAnswer(state, FIRST_L2, "got", NOW - 2 * DAY_MS).state; // overdue remembered

    // Stored streak/scope values that differ from the active scope.
    const decorated: AppState = {
      ...state,
      scope: 2,
      streak: 3,
      bestStreak: 5,
      lastGoalDate: "2026-12-16", // yesterday relative to NOW
    };

    expect(getStats(decorated, NOW)).toEqual({
      seen: 4,
      learning: 1,
      remembered: 2,
      mastered: 1,
      due: 2, // id 1 + FIRST_L2 — including the HSK 1 word despite scope 2
      accuracy: 5 / 6,
      totalAnswered: 6,
      totalCorrect: 5,
      todayAnswered: 5,
      streak: 3,
      bestStreak: 5,
      goalMet: false,
    });
  });

  it("reports today's completed goal and counts cards, not XP", () => {
    let state = createDefaultState(NOW - 1000);
    state = applyMany(state, tenIds(1), "got", NOW).state;
    expect(getStats(state, NOW)).toEqual({
      seen: 10,
      learning: 0,
      remembered: 10,
      mastered: 0,
      due: 0,
      accuracy: 1,
      totalAnswered: 10,
      totalCorrect: 10,
      todayAnswered: 10,
      streak: 1,
      bestStreak: 1,
      goalMet: true,
    });
  });
});

describe("getLevelProgress", () => {
  it("describes six empty levels with official totals", () => {
    const progress = getLevelProgress(createDefaultState(NOW));
    expect(progress).toHaveLength(6);
    expect(progress.map((entry) => entry.level)).toEqual(HSK_LEVELS);
    expect(progress.map((entry) => entry.total)).toEqual(
      HSK_LEVELS.map((level) => LEVEL_COUNTS[level]),
    );
    expect(progress.map((entry) => entry.total)).toEqual([300, 200, 500, 1000, 1600, 1800]);
    expect(progress.every((entry) => entry.seen === 0)).toBe(true);
  });

  it("counts seen/learning/remembered/mastered per level", () => {
    let state = createDefaultState(NOW - 10_000);
    state = applyAnswer(state, 1, "retry", NOW).state; // HSK 1 learning
    state = applyAnswer(state, 2, "got", NOW).state; // HSK 1 remembered
    state = applyAnswer(state, 3, "got", NOW + 1).state;
    state = applyAnswer(state, 3, "got", NOW + 2).state;
    state = applyAnswer(state, 3, "got", NOW + 3).state; // HSK 1 mastered
    state = applyAnswer(state, FIRST_L2, "retry", NOW + 4).state; // HSK 2 learning
    state = applyAnswer(state, FIRST_L3, "got", NOW + 5).state; // HSK 3 remembered
    state = applyAnswer(state, FIRST_L4, "got", NOW + 6).state;
    state = applyAnswer(state, FIRST_L4, "got", NOW + 7).state;
    state = applyAnswer(state, FIRST_L4, "got", NOW + 8).state; // HSK 4 mastered

    expect(getLevelProgress(state)).toEqual([
      { level: 1, total: 300, seen: 3, learning: 1, remembered: 1, mastered: 1 },
      { level: 2, total: 200, seen: 1, learning: 1, remembered: 0, mastered: 0 },
      { level: 3, total: 500, seen: 1, learning: 0, remembered: 1, mastered: 0 },
      { level: 4, total: 1000, seen: 1, learning: 0, remembered: 0, mastered: 1 },
      { level: 5, total: 1600, seen: 0, learning: 0, remembered: 0, mastered: 0 },
      { level: 6, total: 1800, seen: 0, learning: 0, remembered: 0, mastered: 0 },
    ]);
  });
});

/* ── sanitizeState ──────────────────────────────────────────── */

describe("sanitizeState", () => {
  it("rejects non-objects and unknown versions", () => {
    for (const raw of [null, undefined, 0, 1, "state", true, [], [1, 2, 3]]) {
      expect(sanitizeState(raw, NOW)).toBeNull();
    }
    expect(sanitizeState({ version: 2 }, NOW)).toBeNull();
    expect(sanitizeState({ version: 4, words: {} }, NOW)).toBeNull();
    expect(sanitizeState({ version: "1" }, NOW)).toBeNull();
    expect(sanitizeState({ version: 0 }, NOW)).toBeNull();
  });

  it("fills a completely empty object with the default state", () => {
    expect(sanitizeState({}, NOW)).toEqual(createDefaultState(NOW));
  });

  it("round-trips a rich valid state exactly, including a JSON clone", () => {
    let state = createDefaultState(NOW - 12 * DAY_MS);
    const twoDaysAgo = NOW - 2 * DAY_MS;
    const yesterday = NOW - DAY_MS;

    for (let index = 0; index < 10; index += 1) {
      state = applyAnswer(state, 1 + index, index % 3 === 0 ? "retry" : "got", twoDaysAgo + index * 1000).state;
    }
    for (let index = 0; index < 10; index += 1) {
      state = applyAnswer(state, 11 + index, "got", yesterday + index * 1000).state;
    }
    state = markCelebrated(state, yesterday + 20_000);
    for (let index = 0; index < 4; index += 1) {
      state = applyAnswer(state, 21, "got", NOW + index * 1000).state;
    }
    state = {
      ...state,
      settings: { sound: false, haptics: false },
      scope: 3,
      bestStreak: 6,
    };

    const snapshot = structuredClone(state);
    expect(sanitizeState(structuredClone(state), NOW + 50_000)).toEqual(state);
    expect(sanitizeState(JSON.parse(JSON.stringify(state)), NOW + 50_000)).toEqual(state);
    expect(state).toEqual(snapshot); // sanitizer does not mutate its input
  });

  it("keeps valid words and repairs malformed top-level fields", () => {
    const raw = {
      words: {
        "1": {
          id: 1,
          attempts: 1,
          correct: 1,
          wrong: 0,
          streak: 1,
          level: 2,
          last: "got",
          history: ["got"],
        },
        "3": {
          id: 3,
          attempts: 2,
          correct: 0,
          wrong: 2,
          streak: 0,
          level: 1,
          last: "retry",
          history: ["retry", "retry"],
        },
      },
      settings: { sound: "loud", haptics: false },
      streak: -5,
      bestStreak: 2,
      scope: 9,
      totalAnswered: -3,
      totalCorrect: Number.POSITIVE_INFINITY,
      lastGoalDate: "2026-02-30",
      celebratedDate: "2026-12-17",
      updatedAt: "today",
      days: {
        "2026-12-17": { answered: 10, correct: 99, goalMet: false },
        "2026-12-16": { answered: 3, correct: -2, goalMet: true },
        "2026-02-30": { answered: 5, correct: 5, goalMet: false },
        bad: { answered: 5, correct: 5, goalMet: true },
        "2026-12-15": { answered: 0, correct: 0, goalMet: false },
        "2026-12-14": "nope",
        "2026-12-13": { answered: "7", correct: 2, goalMet: true },
      },
    };
    const snapshot = structuredClone(raw);
    const state = sanitizeState(raw, NOW);
    expect(state).not.toBeNull();
    expect(raw).toEqual(snapshot);

    const expectedWord1: WordProgress = {
      id: 1,
      attempts: 1,
      correct: 1,
      wrong: 0,
      streak: 1,
      level: 2,
      last: "got",
      lastAt: NOW,
      dueAt: NOW,
      addedAt: NOW,
      history: ["got"],
    };
    const expectedWord3: WordProgress = {
      id: 3,
      attempts: 2,
      correct: 0,
      wrong: 2,
      streak: 0,
      level: 1,
      last: "retry",
      lastAt: NOW,
      dueAt: NOW,
      addedAt: NOW,
      history: ["retry", "retry"],
    };

    expect(state).toEqual({
      version: 1,
      words: { "1": expectedWord1, "3": expectedWord3 },
      settings: { sound: true, haptics: false },
      streak: 0,
      bestStreak: 2,
      lastGoalDate: null,
      celebratedDate: "2026-12-17",
      totalAnswered: 3, // fallback to summed attempts
      totalCorrect: 1, // fallback to summed correct
      days: {
        "2026-12-17": { answered: 10, correct: 10, goalMet: true },
        "2026-12-16": { answered: 3, correct: 0, goalMet: false },
      },
      scope: "all",
      updatedAt: NOW,
    });
  });

  it("drops words with invalid keys, ids, mismatched ids or non-object values", () => {
    const good = {
      id: 2,
      attempts: 1,
      correct: 1,
      wrong: 0,
      streak: 1,
      level: 2,
      last: "got",
      history: ["got"],
    };
    const raw = {
      version: 1,
      words: {
        "0": { ...good, id: 0 },
        "5401": { ...good, id: 5401 },
        "999999": { ...good, id: 999999 },
        "abc": good,
        "01": { ...good, id: 1 },
        "1.5": { ...good, id: 1.5 },
        "4": { ...good, id: 5 }, // mismatched id
        "5": "not an object",
        "6": null,
        "7": [],
        "2": good,
      },
      totalAnswered: 50,
      totalCorrect: 40,
    };

    const state = sanitizeState(raw, NOW);
    expect(state?.words["2"]).toMatchObject({
      id: 2,
      attempts: 1,
      correct: 1,
      level: 2,
      streak: 1,
      last: "got",
      history: ["got"],
    });
    expect(Object.keys(state?.words ?? {})).toEqual(["2"]);
    // Explicit totals remain when they are valid, even if larger than the kept bank.
    expect(state?.totalAnswered).toBe(50);
    expect(state?.totalCorrect).toBe(40);
  });

  it("treats non-object words/days/settings as missing", () => {
    const state = sanitizeState(
      { version: 1, words: [], days: "none", settings: null, scope: null },
      NOW,
    );
    expect(state).toEqual(createDefaultState(NOW));
  });

  it("rebuilds partial progress from history and filters/caps invalid history items", () => {
    const raw = {
      version: 1,
      words: {
        "4": { history: ["got", "retry", "got"] },
        "5": {
          history: ["retry", "bogus", 7, null, "got", "retry", "got", "got", "got", "got", "got", "retry"],
        },
        "6": { history: ["bogus", 42], attempts: 4, correct: 2, wrong: 2, last: "retry" },
        "7": { attempts: 0, history: [] },
        "8": {},
      },
    };
    const state = sanitizeState(raw, NOW);
    expect(Object.keys(state?.words ?? {})).toEqual(["4", "5", "6"]);

    expect(state?.words["4"]).toEqual({
      id: 4,
      attempts: 3,
      correct: 2,
      wrong: 1,
      streak: 1, // last history item is got; missing streak becomes 1
      level: 2,
      last: "got",
      lastAt: NOW,
      dueAt: NOW,
      addedAt: NOW,
      history: ["got", "retry", "got"],
    });

    // Valid items only, then keep the newest eight.
    expect(state?.words["5"].history).toEqual([
      "got",
      "retry",
      "got",
      "got",
      "got",
      "got",
      "got",
      "retry",
    ]);
    expect(state?.words["5"].attempts).toBe(8);
    expect(state?.words["5"].correct).toBe(6);
    expect(state?.words["5"].wrong).toBe(2);
    expect(state?.words["5"].last).toBe("retry");
    expect(state?.words["5"].level).toBe(1);
    expect(state?.words["5"].streak).toBe(0);

    // Invalid history leaves the explicit counts intact.
    expect(state?.words["6"].history).toEqual([]);
    expect(state?.words["6"]).toMatchObject({
      attempts: 4,
      correct: 2,
      wrong: 2,
      streak: 0,
      level: 1,
      last: "retry",
    });
  });

  it("canonicalises level/streak/last inconsistencies", () => {
    const raw = {
      version: 1,
      words: {
        "1": { attempts: 2, correct: 2, wrong: 0, streak: 2, level: 99, last: "got" },
        "2": { attempts: 3, correct: 2, wrong: 1, streak: 5, level: 3, last: "retry" },
        "3": { attempts: 3, correct: 3, wrong: 0, streak: 7, level: 1, last: "got" },
        "4": { attempts: 1, correct: 1, wrong: 0, streak: 0, level: 2, last: "wat" },
        "5": { attempts: 1, correct: 0, wrong: 1, streak: 4, level: 3, last: null },
        "6": { attempts: 1, correct: 1, wrong: 0, streak: 5, level: null, last: null },
      },
    };
    const state = sanitizeState(raw, NOW);
    expect(state?.words["1"]).toMatchObject({ level: 2, streak: 2, last: "got" });
    expect(state?.words["2"]).toMatchObject({ level: 1, streak: 0, last: "retry" });
    expect(state?.words["3"]).toMatchObject({ level: 3, streak: 7, last: "got" });
    expect(state?.words["4"]).toMatchObject({ level: 2, streak: 1, last: "got" });
    expect(state?.words["5"]).toMatchObject({ level: 1, streak: 0, last: "retry" });
    expect(state?.words["6"]).toMatchObject({ level: 3, streak: 5, last: "got" });
  });

  it("clamps out-of-range numbers and repairs invalid timestamps", () => {
    const raw = {
      version: 1,
      words: {
        "1": {
          id: 1,
          attempts: -5,
          correct: 9_999_999_999,
          wrong: 9_999_999_999,
          streak: 2.9,
          level: 2,
          last: "got",
          lastAt: -100,
          dueAt: 9e15,
          addedAt: Number.POSITIVE_INFINITY,
          history: ["got"],
        },
        "2": {
          id: 2,
          attempts: 3,
          correct: 2,
          wrong: 1,
          streak: Number.NaN,
          level: 1,
          last: "retry",
          lastAt: NOW - 5000,
          dueAt: Number.NaN,
          addedAt: NOW - 9000,
          history: ["got", "got", "retry"],
        },
      },
      streak: 1e99,
      bestStreak: Number.NaN,
      totalAnswered: 1e99,
      totalCorrect: 1e99,
      days: {
        "2026-12-17": { answered: 1e99, correct: 1e99, goalMet: false },
      },
      updatedAt: Number.POSITIVE_INFINITY,
    };
    const state = sanitizeState(raw, NOW);

    // Counts are clamped to the ceiling and kept proportional.
    expect(state?.words["1"].attempts).toBe(1_000_000_000);
    expect(state?.words["1"].correct).toBe(500_000_000);
    expect(state?.words["1"].wrong).toBe(500_000_000);
    expect(state?.words["1"].streak).toBe(2);
    expect(state?.words["1"].level).toBe(2);
    expect(state?.words["1"].lastAt).toBe(NOW);
    expect(state?.words["1"].addedAt).toBe(NOW);
    expect(state?.words["1"].dueAt).toBe(NOW);

    expect(state?.words["2"]).toMatchObject({
      attempts: 3,
      correct: 2,
      wrong: 1,
      streak: 0,
      level: 1,
      last: "retry",
      lastAt: NOW - 5000,
      addedAt: NOW - 9000,
      dueAt: NOW - 5000,
    });

    expect(state?.streak).toBe(1_000_000_000);
    expect(state?.bestStreak).toBe(1_000_000_000);
    expect(state?.totalAnswered).toBe(1_000_000_000);
    expect(state?.totalCorrect).toBe(1_000_000_000);
    expect(state?.days["2026-12-17"]).toEqual({
      answered: 1_000_000_000,
      correct: 1_000_000_000,
      goalMet: true,
    });
    expect(state?.updatedAt).toBe(NOW);
  });

  it("never undercuts totals below valid word sums and never exceeds totalAnswered in correct", () => {
    const word = {
      attempts: 4,
      correct: 3,
      wrong: 1,
      streak: 2,
      level: 2,
      last: "got",
      history: ["got", "got"],
    };
    const state = sanitizeState(
      {
        version: 1,
        words: { "1": word, "2": { ...word, id: 2 } },
        totalAnswered: 2,
        totalCorrect: 99,
      },
      NOW,
    );
    expect(state?.totalAnswered).toBe(8);
    expect(state?.totalCorrect).toBe(8); // raw 99 is capped at totalAnswered
  });

  it("returns sanitized state that composes with applyAnswer afterwards", () => {
    const repaired = sanitizeState(
      {
        version: 1,
        words: {
          "1": { attempts: 1, correct: 1, wrong: 0, streak: 1, level: 2, last: "got", history: ["got"] },
        },
      },
      NOW,
    );
    expect(repaired).not.toBeNull();
    const out = applyAnswer(repaired!, 2, "got", NOW + 1000);
    expect(out.progress.level).toBe(2);
    expect(out.state.words["1"].addedAt).toBe(NOW);
    expect(out.state.totalAnswered).toBe(2);
    expect(out.state.totalCorrect).toBe(2);
    expect(sanitizeState(out.state, NOW + 2000)).toEqual(out.state);
  });
});

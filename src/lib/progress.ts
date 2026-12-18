import type {
  Answer,
  AnswerOutcome,
  AppState,
  DailyLog,
  HskLevel,
  MasteryKey,
  MasteryLevel,
  Scope,
  WordEntry,
  WordProgress,
} from "@/lib/types";
import {
  getFirstUnseenWordId,
  getWord,
  HSK_LEVELS,
  LEVEL_COUNTS,
  matchesQuery,
  WORDS,
} from "@/lib/vocab";

/* ──────────────────────────────────────────────────────────────
   Constants
   ────────────────────────────────────────────────────────────── */

export const DAILY_GOAL = 10;
export const DAY_MS = 86_400_000;
/** A forgotten word comes back after ten minutes (or sooner this session). */
export const RETRY_SOON_MS = 10 * 60_000;

/** Days until the next retest, indexed by consecutive correct answers (1..7+). */
const REVIEW_SPACING_DAYS = [1, 3, 7, 16, 35, 75, 150] as const;
const MASTERY_STREAK = 3;
const HISTORY_LIMIT = 8;
const MAX_COUNT = 1_000_000_000;
const MAX_TIMESTAMP = 8_640_000_000_000_000;

export type MasteryFilter = "all" | "learning" | "remembered" | "mastered";

type BankEntry = { word: WordEntry; progress: WordProgress };

/* ──────────────────────────────────────────────────────────────
   Small pure helpers
   ────────────────────────────────────────────────────────────── */

function safeNow(now?: number): number {
  return typeof now === "number" && Number.isFinite(now) ? now : Date.now();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isBankLevel(level: unknown): level is 1 | 2 | 3 {
  return level === 1 || level === 2 || level === 3;
}

function isHskLevel(value: unknown): value is HskLevel {
  return value === 1 || value === 2 || value === 3 || value === 4 || value === 5 || value === 6;
}

function isScope(value: unknown): value is Scope {
  return value === "all" || isHskLevel(value);
}

function activeScope(scope: Scope | undefined, fallback: Scope): Scope {
  if (scope === undefined) return isScope(fallback) ? fallback : "all";
  return isScope(scope) ? scope : isScope(fallback) ? fallback : "all";
}

function inScope(word: WordEntry, scope: Scope): boolean {
  return scope === "all" || word.l === scope;
}

function toCount(value: unknown, fallback = 0): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return fallback;
  return Math.min(Math.floor(value), MAX_COUNT);
}

function toTimestamp(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > MAX_TIMESTAMP) {
    return fallback;
  }
  return value;
}

function clampHistory(items: Answer[]): Answer[] {
  return items.slice(-HISTORY_LIMIT);
}

/* ──────────────────────────────────────────────────────────────
   Local calendar days (never UTC — streaks follow the learner's day)
   ────────────────────────────────────────────────────────────── */

function formatLocalDate(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

type DateParts = { year: number; month: number; day: number };

function parseDateKey(key: unknown): DateParts | null {
  if (typeof key !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  // Noon avoids DST edges and setFullYear handles years below 100 correctly.
  const date = new Date(2000, 0, 1, 12, 0, 0, 0);
  date.setFullYear(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

function isDateKey(value: unknown): value is string {
  return parseDateKey(value) !== null;
}

function dateFromParts(parts: DateParts): Date {
  const date = new Date(2000, 0, 1, 12, 0, 0, 0);
  date.setFullYear(parts.year, parts.month - 1, parts.day);
  return date;
}

/** Local calendar day of `now` as YYYY-MM-DD. */
export function toDateKey(now: number = Date.now()): string {
  return formatLocalDate(new Date(safeNow(now)));
}

/** Add calendar days to a YYYY-MM-DD key without UTC drift. */
export function addDaysToKey(key: string, amount: number): string {
  const parts = parseDateKey(key);
  if (!parts || typeof amount !== "number" || !Number.isFinite(amount)) return key;
  const date = dateFromParts(parts);
  date.setDate(date.getDate() + Math.trunc(amount));
  return formatLocalDate(date);
}

/** Daily logs for the last `days` days, oldest first, ending today. */
export function getRecentDays(
  state: AppState,
  now: number = Date.now(),
  days = 7,
): Array<{ key: string; answered: number; correct: number; goalMet: boolean }> {
  const wanted =
    typeof days === "number" && Number.isFinite(days) ? Math.min(Math.floor(days), 3650) : 7;
  if (wanted <= 0) return [];
  const todayKey = toDateKey(now);
  return Array.from({ length: wanted }, (_, index) => {
    const key = addDaysToKey(todayKey, index - (wanted - 1));
    const log = state.days[key];
    return {
      key,
      answered: log ? log.answered : 0,
      correct: log ? log.correct : 0,
      goalMet: log ? log.goalMet : false,
    };
  });
}

/* ──────────────────────────────────────────────────────────────
   State creation & repair
   ────────────────────────────────────────────────────────────── */

export function createDefaultState(now: number = Date.now()): AppState {
  const timestamp = safeNow(now);
  return {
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
    updatedAt: timestamp,
  };
}

function sanitizeProgress(
  id: number,
  raw: Record<string, unknown>,
  now: number,
): WordProgress | null {
  // If an id is supplied inside the entry it must agree with the map key.
  if (raw.id !== undefined && raw.id !== id) return null;

  const rawHistory = Array.isArray(raw.history) ? raw.history : [];
  const history = clampHistory(
    rawHistory.filter((item): item is Answer => item === "got" || item === "retry"),
  );

  let correct = toCount(raw.correct, 0);
  let wrong = toCount(raw.wrong, 0);
  const rawAttempts = toCount(raw.attempts, 0);

  // A partial save may only carry recent history. Rebuild minimal counts from it.
  if (correct === 0 && wrong === 0 && history.length > 0) {
    correct = history.reduce<number>((total, item) => total + (item === "got" ? 1 : 0), 0);
    wrong = history.length - correct;
  }

  // Counts cannot exceed the attempt ceiling while preserving their ratio.
  if (correct + wrong > MAX_COUNT) {
    const total = correct + wrong;
    correct = Math.floor((correct / total) * MAX_COUNT);
    wrong = MAX_COUNT - correct;
  }
  const attempts = Math.min(MAX_COUNT, Math.max(rawAttempts, correct + wrong));
  if (attempts <= 0) return null;

  const rawLevel = isBankLevel(raw.level) ? raw.level : null;
  const rawStreak = toCount(raw.streak, 0);

  // Last answer: explicit value → last history item → infer from counts/
  // streak/level. Counts showing only misses outrank a contradictory streak.
  let last: Answer;
  if (raw.last === "got" || raw.last === "retry") {
    last = raw.last;
  } else if (history.length > 0) {
    last = history[history.length - 1];
  } else if (correct === 0 && wrong > 0) {
    last = "retry";
  } else if (rawStreak > 0 || rawLevel === 2 || rawLevel === 3) {
    last = "got";
  } else if (correct > 0 && wrong === 0) {
    last = "got";
  } else {
    last = "retry";
  }

  // Keep streak and mastery consistent with the latest answer:
  // retry → Learning with no streak; got → Remembered, or Mastered at 3+.
  let streak: number;
  let level: MasteryLevel;
  if (last === "retry") {
    streak = 0;
    level = 1;
  } else {
    streak = rawStreak > 0 ? rawStreak : rawLevel === 3 ? MASTERY_STREAK : 1;
    level = streak >= MASTERY_STREAK ? 3 : 2;
  }

  const lastAt = toTimestamp(raw.lastAt, now);
  const addedAt = toTimestamp(raw.addedAt, lastAt);
  const dueAt = toTimestamp(raw.dueAt, lastAt);

  return {
    id,
    attempts,
    correct,
    wrong,
    streak,
    level,
    last,
    lastAt,
    dueAt,
    addedAt,
    history,
  };
}

/**
 * Defensive repair for stored or synced state. Returns null only for
 * unusable input (non-objects or an unknown schema version). Valid words,
 * days and settings are preserved; malformed pieces are repaired or dropped.
 */
export function sanitizeState(raw: unknown, now: number = Date.now()): AppState | null {
  if (!isRecord(raw)) return null;
  if (raw.version !== undefined && raw.version !== 1) return null;

  const timestamp = safeNow(now);

  // Words
  const words: Record<string, WordProgress> = {};
  if (isRecord(raw.words)) {
    for (const [key, value] of Object.entries(raw.words)) {
      if (!/^[1-9]\d*$/.test(key) || !isRecord(value)) continue;
      const id = Number(key);
      if (!Number.isSafeInteger(id) || !getWord(id)) continue;
      const progress = sanitizeProgress(id, value, timestamp);
      if (progress) words[key] = progress;
    }
  }

  // Daily logs
  const days: Record<string, DailyLog> = {};
  if (isRecord(raw.days)) {
    for (const [key, value] of Object.entries(raw.days)) {
      if (!isDateKey(key) || !isRecord(value)) continue;
      const answered = toCount(value.answered, 0);
      if (answered <= 0) continue;
      const correct = Math.min(answered, toCount(value.correct, 0));
      days[key] = { answered, correct, goalMet: answered >= DAILY_GOAL };
    }
  }

  // Settings
  const rawSettings = isRecord(raw.settings) ? raw.settings : {};
  const settings = {
    sound: typeof rawSettings.sound === "boolean" ? rawSettings.sound : true,
    haptics: typeof rawSettings.haptics === "boolean" ? rawSettings.haptics : true,
  };

  // Totals fall back to (and never undercut) the valid bank entries.
  let sumAttempts = 0;
  let sumCorrect = 0;
  for (const progress of Object.values(words)) {
    sumAttempts = Math.min(MAX_COUNT, sumAttempts + progress.attempts);
    sumCorrect = Math.min(MAX_COUNT, sumCorrect + progress.correct);
  }
  const totalAnswered = Math.max(toCount(raw.totalAnswered, 0), sumAttempts);
  const totalCorrect = Math.min(
    totalAnswered,
    Math.max(toCount(raw.totalCorrect, 0), sumCorrect),
  );

  const streak = toCount(raw.streak, 0);
  const bestStreak = Math.max(toCount(raw.bestStreak, 0), streak);

  return {
    version: 1,
    words,
    settings,
    streak,
    bestStreak,
    lastGoalDate: isDateKey(raw.lastGoalDate) ? raw.lastGoalDate : null,
    celebratedDate: isDateKey(raw.celebratedDate) ? raw.celebratedDate : null,
    totalAnswered,
    totalCorrect,
    days,
    scope: isScope(raw.scope) ? raw.scope : "all",
    updatedAt: toTimestamp(raw.updatedAt, timestamp),
  };
}

/* ──────────────────────────────────────────────────────────────
   Answering a card
   ────────────────────────────────────────────────────────────── */

function spacingDays(streak: number): number {
  const index = Math.min(Math.max(streak, 1), REVIEW_SPACING_DAYS.length) - 1;
  return REVIEW_SPACING_DAYS[index];
}

/**
 * Apply one got/retry answer. Pure: returns a new state and never mutates
 * the state passed in.
 */
export function applyAnswer(
  state: AppState,
  wordId: number,
  result: Answer,
  now: number = Date.now(),
): AnswerOutcome {
  if (result !== "got" && result !== "retry") {
    throw new RangeError(`Unknown answer: ${String(result)}`);
  }
  if (!Number.isInteger(wordId) || !getWord(wordId)) {
    throw new RangeError(`Unknown word id: ${String(wordId)}`);
  }

  const timestamp = safeNow(now);
  const key = String(wordId);
  const previous = state.words[key];
  const previousLevel: MasteryLevel = previous ? previous.level : 0;

  const base: WordProgress = {
    id: wordId,
    attempts: previous ? previous.attempts : 0,
    correct: previous ? previous.correct : 0,
    wrong: previous ? previous.wrong : 0,
    streak: previous ? previous.streak : 0,
    level: previousLevel,
    last: previous ? previous.last : "retry",
    lastAt: previous ? previous.lastAt : timestamp,
    dueAt: previous ? previous.dueAt : timestamp,
    addedAt: previous ? previous.addedAt : timestamp,
    history: previous ? previous.history : [],
  };

  let progress: WordProgress;
  if (result === "got") {
    const streak = base.streak + 1;
    const level: MasteryLevel = streak >= MASTERY_STREAK ? 3 : 2;
    progress = {
      ...base,
      attempts: base.attempts + 1,
      correct: base.correct + 1,
      streak,
      level,
      last: "got",
      lastAt: timestamp,
      dueAt: timestamp + spacingDays(streak) * DAY_MS,
      history: clampHistory([...base.history, "got"]),
    };
  } else {
    progress = {
      ...base,
      attempts: base.attempts + 1,
      wrong: base.wrong + 1,
      streak: 0,
      level: 1,
      last: "retry",
      lastAt: timestamp,
      dueAt: timestamp + RETRY_SOON_MS,
      history: clampHistory([...base.history, "retry"]),
    };
  }

  const masteredJustNow = progress.level === 3 && previousLevel !== 3;

  // Daily log & streak ────────────────────────────────────────
  const todayKey = toDateKey(timestamp);
  const previousDay: DailyLog = state.days[todayKey] ?? {
    answered: 0,
    correct: 0,
    goalMet: false,
  };
  const wasGoalMet = previousDay.goalMet || previousDay.answered >= DAILY_GOAL;
  const answeredToday = previousDay.answered + 1;
  const correctToday = previousDay.correct + (result === "got" ? 1 : 0);
  const goalMet = wasGoalMet || answeredToday >= DAILY_GOAL;
  const goalJustMet = !wasGoalMet && goalMet;

  let streak = state.streak;
  let bestStreak = state.bestStreak;
  let lastGoalDate = state.lastGoalDate;
  let streakJustBumped = false;

  if (goalJustMet) {
    const yesterdayKey = addDaysToKey(todayKey, -1);
    streak = state.lastGoalDate === yesterdayKey ? state.streak + 1 : 1;
    bestStreak = Math.max(state.bestStreak, streak);
    lastGoalDate = todayKey;
    streakJustBumped = true;
  }

  const nextState: AppState = {
    ...state,
    words: { ...state.words, [key]: progress },
    days: {
      ...state.days,
      [todayKey]: { answered: answeredToday, correct: correctToday, goalMet },
    },
    streak,
    bestStreak,
    lastGoalDate,
    totalAnswered: state.totalAnswered + 1,
    totalCorrect: state.totalCorrect + (result === "got" ? 1 : 0),
    updatedAt: timestamp,
  };

  return { state: nextState, progress, goalJustMet, streakJustBumped, masteredJustNow };
}

/* ──────────────────────────────────────────────────────────────
   Mastery labels & selectors
   ────────────────────────────────────────────────────────────── */

export function getMasteryLevel(progress?: WordProgress | null): MasteryLevel {
  if (!progress) return 0;
  return isBankLevel(progress.level) ? progress.level : 0;
}

export function getMasteryKey(progress?: WordProgress | null): MasteryKey {
  switch (getMasteryLevel(progress)) {
    case 1:
      return "learning";
    case 2:
      return "remembered";
    case 3:
      return "mastered";
    default:
      return "new";
  }
}

function collectDue(state: AppState, now: number, scope: Scope): BankEntry[] {
  const due: BankEntry[] = [];
  for (const word of WORDS) {
    if (!inScope(word, scope)) continue;
    const progress = state.words[String(word.id)];
    if (!progress || !isBankLevel(progress.level)) continue;
    if (progress.dueAt <= now) due.push({ word, progress });
  }
  return due;
}

/**
 * The next card:
 *   1. a waiting session retry (retryQueue[0], if it is a real word),
 *   2. otherwise the most urgent due review in scope (Learning first, then
 *      earliest dueAt, then lowest official id),
 *   3. otherwise the first unseen word in scope,
 *   4. otherwise null — all caught up.
 */
export function pickNextCardId(
  state: AppState,
  now: number = Date.now(),
  retryQueue: number[] = [],
): number | null {
  const timestamp = safeNow(now);
  const queue = Array.isArray(retryQueue) ? retryQueue : [];
  const first = queue[0];
  if (typeof first === "number" && Number.isInteger(first) && getWord(first)) {
    return first;
  }

  const scope = activeScope(state.scope, "all");
  const due = collectDue(state, timestamp, scope);
  if (due.length > 0) {
    due.sort((a, b) => {
      const pa = a.progress.level === 1 ? 0 : 1;
      const pb = b.progress.level === 1 ? 0 : 1;
      if (pa !== pb) return pa - pb;
      if (a.progress.dueAt !== b.progress.dueAt) return a.progress.dueAt - b.progress.dueAt;
      return a.word.id - b.word.id;
    });
    return due[0].word.id;
  }

  return getFirstUnseenWordId(state, scope);
}

/** Number of answered words in scope whose retest is due at `now`. */
export function getDueCount(
  state: AppState,
  now: number = Date.now(),
  scope?: Scope,
): number {
  const timestamp = safeNow(now);
  const resolved = activeScope(scope, state.scope);
  let count = 0;
  for (const word of WORDS) {
    if (!inScope(word, resolved)) continue;
    const progress = state.words[String(word.id)];
    if (!progress || !isBankLevel(progress.level)) continue;
    if (progress.dueAt <= timestamp) count += 1;
  }
  return count;
}

/** Earliest retest time among answered words in scope, or null if none. */
export function getNextReviewAt(state: AppState, scope?: Scope): number | null {
  const resolved = activeScope(scope, state.scope);
  let earliest: number | null = null;
  for (const word of WORDS) {
    if (!inScope(word, resolved)) continue;
    const progress = state.words[String(word.id)];
    if (!progress || !isBankLevel(progress.level)) continue;
    if (earliest === null || progress.dueAt < earliest) earliest = progress.dueAt;
  }
  return earliest;
}

/** Today's progress toward the daily card goal. pct is a 0..1 fraction. */
export function getDailyGoal(
  state: AppState,
  now: number = Date.now(),
): {
  answered: number;
  correct: number;
  goal: number;
  remaining: number;
  pct: number;
  met: boolean;
} {
  const log = state.days[toDateKey(now)];
  const answered = toCount(log?.answered, 0);
  const correct = Math.min(answered, toCount(log?.correct, 0));
  const remaining = Math.max(0, DAILY_GOAL - answered);
  const pct = Math.min(1, answered / DAILY_GOAL);
  return { answered, correct, goal: DAILY_GOAL, remaining, pct, met: answered >= DAILY_GOAL };
}

/**
 * Current streak for display. A streak stays alive through today before the
 * goal is met, but it no longer counts once a full day was missed.
 */
export function getDisplayStreak(state: AppState, now: number = Date.now()): number {
  const todayKey = toDateKey(now);
  const yesterdayKey = addDaysToKey(todayKey, -1);
  if (state.lastGoalDate === todayKey || state.lastGoalDate === yesterdayKey) {
    return toCount(state.streak, 0);
  }
  return 0;
}

/** True when today's goal is done and the celebration was not shown yet. */
export function shouldCelebrate(state: AppState, now: number = Date.now()): boolean {
  const todayKey = toDateKey(now);
  const log = state.days[todayKey];
  return Boolean(log && log.answered >= DAILY_GOAL && state.celebratedDate !== todayKey);
}

/** Remember that today's celebration was shown. Pure; updates updatedAt. */
export function markCelebrated(state: AppState, now: number = Date.now()): AppState {
  const timestamp = safeNow(now);
  return { ...state, celebratedDate: toDateKey(timestamp), updatedAt: timestamp };
}

/* ──────────────────────────────────────────────────────────────
   Bank, stats & level progress
   ────────────────────────────────────────────────────────────── */

function filterLevel(filter: MasteryFilter): 1 | 2 | 3 | null {
  switch (filter) {
    case "learning":
      return 1;
    case "remembered":
      return 2;
    case "mastered":
      return 3;
    default:
      return null;
  }
}

export function getMasteryCounts(state: AppState): {
  all: number;
  learning: number;
  remembered: number;
  mastered: number;
} {
  const counts = { all: 0, learning: 0, remembered: 0, mastered: 0 };
  for (const word of WORDS) {
    const level = getMasteryLevel(state.words[String(word.id)]);
    if (level === 1) {
      counts.learning += 1;
      counts.all += 1;
    } else if (level === 2) {
      counts.remembered += 1;
      counts.all += 1;
    } else if (level === 3) {
      counts.mastered += 1;
      counts.all += 1;
    }
  }
  return counts;
}

/** Answered words in official order, optionally filtered and searched. */
export function getBankWords(
  state: AppState,
  filter: MasteryFilter = "all",
  query: string = "",
): BankEntry[] {
  const wantedLevel = ["all", "learning", "remembered", "mastered"].includes(filter)
    ? filterLevel(filter)
    : null;
  const text = typeof query === "string" ? query : "";
  const result: BankEntry[] = [];

  for (const word of WORDS) {
    const progress = state.words[String(word.id)];
    if (!progress) continue;
    const level = getMasteryLevel(progress);
    if (level === 0) continue;
    if (wantedLevel !== null && level !== wantedLevel) continue;
    if (text.trim() && !matchesQuery(word, text)) continue;
    result.push({ word, progress });
  }
  return result;
}

/** Overall stats. Scope never narrows these — they cover the whole bank. */
export function getStats(
  state: AppState,
  now: number = Date.now(),
): {
  seen: number;
  learning: number;
  remembered: number;
  mastered: number;
  due: number;
  accuracy: number;
  totalAnswered: number;
  totalCorrect: number;
  todayAnswered: number;
  streak: number;
  bestStreak: number;
  goalMet: boolean;
} {
  const timestamp = safeNow(now);
  let learning = 0;
  let remembered = 0;
  let mastered = 0;

  for (const word of WORDS) {
    const level = getMasteryLevel(state.words[String(word.id)]);
    if (level === 1) learning += 1;
    else if (level === 2) remembered += 1;
    else if (level === 3) mastered += 1;
  }

  const seen = learning + remembered + mastered;
  const totalAnswered = toCount(state.totalAnswered, 0);
  const totalCorrect = Math.min(totalAnswered, toCount(state.totalCorrect, 0));
  const today = getDailyGoal(state, timestamp);

  return {
    seen,
    learning,
    remembered,
    mastered,
    due: getDueCount(state, timestamp, "all"),
    accuracy: totalAnswered > 0 ? totalCorrect / totalAnswered : 0,
    totalAnswered,
    totalCorrect,
    todayAnswered: today.answered,
    streak: getDisplayStreak(state, timestamp),
    bestStreak: toCount(state.bestStreak, 0),
    goalMet: today.met,
  };
}

/** Per-level journey progress for HSK 1–6. Always covers every word. */
export function getLevelProgress(state: AppState): Array<{
  level: HskLevel;
  total: number;
  seen: number;
  learning: number;
  remembered: number;
  mastered: number;
}> {
  const buckets = new Map<HskLevel, { learning: number; remembered: number; mastered: number }>();
  for (const level of HSK_LEVELS) buckets.set(level, { learning: 0, remembered: 0, mastered: 0 });

  for (const word of WORDS) {
    const level = getMasteryLevel(state.words[String(word.id)]);
    if (level === 0) continue;
    const bucket = buckets.get(word.l);
    if (!bucket) continue;
    if (level === 1) bucket.learning += 1;
    else if (level === 2) bucket.remembered += 1;
    else if (level === 3) bucket.mastered += 1;
  }

  return HSK_LEVELS.map((level) => {
    const bucket = buckets.get(level)!;
    return {
      level,
      total: LEVEL_COUNTS[level],
      seen: bucket.learning + bucket.remembered + bucket.mastered,
      learning: bucket.learning,
      remembered: bucket.remembered,
      mastered: bucket.mastered,
    };
  });
}

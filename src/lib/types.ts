/**
 * Shared data contracts for Kǎ.
 * Every feature works against these types. Do not rename fields without
 * updating CONTRACTS.md and all consumers.
 */

export type HskLevel = 1 | 2 | 3 | 4 | 5 | 6;

/** "all" = the official HSK 1 → 6 journey. A level studies only that level. */
export type Scope = HskLevel | "all";

/** got = swipe right / "I remember". retry = swipe left / "Not yet". */
export type Answer = "got" | "retry";

/** 0 new · 1 learning · 2 remembered (standard green) · 3 mastered */
export type MasteryLevel = 0 | 1 | 2 | 3;
export type MasteryKey = "new" | "learning" | "remembered" | "mastered";

export type WordEntry = {
  /** Official HSK number, 1–5400. Stable primary key. */
  id: number;
  /** Simplified Chinese headword. */
  h: string;
  /** Pinyin with tone marks. */
  p: string;
  /** English definition. */
  e: string;
  /** HSK level 1–6. */
  l: HskLevel;
  /** Example sentence in Chinese. */
  ez: string;
  /** Example sentence pinyin. */
  ep: string;
  /** Example sentence English. */
  ee: string;
  /** Topic tags, e.g. ["family", "emotion"]. */
  t: string[];
};

export type WordProgress = {
  id: number;
  /** Total swipes on this word. */
  attempts: number;
  correct: number;
  wrong: number;
  /** Consecutive correct answers. Resets to 0 on a retry. */
  streak: number;
  level: MasteryLevel;
  last: Answer;
  lastAt: number;
  dueAt: number;
  addedAt: number;
  /** Oldest → newest, at most the last 8 answers. */
  history: Answer[];
};

export type DailyLog = {
  answered: number;
  correct: number;
  goalMet: boolean;
};

export type AppSettings = {
  sound: boolean;
  haptics: boolean;
};

export type AppState = {
  version: 1;
  /** Keyed by String(word.id). Only words that have been answered are present. */
  words: Record<string, WordProgress>;
  settings: AppSettings;
  /** Current streak in days. Use getDisplayStreak(state, now) for UI. */
  streak: number;
  bestStreak: number;
  /** Local YYYY-MM-DD of the last completed daily goal. */
  lastGoalDate: string | null;
  /** Local YYYY-MM-DD for which the daily celebration was already shown. */
  celebratedDate: string | null;
  totalAnswered: number;
  totalCorrect: number;
  /** Local YYYY-MM-DD → answers logged that day. */
  days: Record<string, DailyLog>;
  scope: Scope;
  updatedAt: number;
};

export type AnswerOutcome = {
  state: AppState;
  progress: WordProgress;
  goalJustMet: boolean;
  streakJustBumped: boolean;
  masteredJustNow: boolean;
};

export type SyncStatus = "local" | "syncing" | "synced" | "error";

/** Automatic cloud backup (recovery-code based, no sign-in needed). */
export type BackupStatus = "idle" | "saving" | "saved" | "error" | "unavailable";

export type BackupInfo = {
  /** The recovery code for this device, or null before storage is read. */
  code: string | null;
  status: BackupStatus;
  lastBackedUpAt: number | null;
};

export type BackupRestoreError = "invalid_code" | "not_found" | "not_configured" | "failed";

export type BackupRestoreResult = { ok: true } | { ok: false; error: BackupRestoreError };

export type AuthUser = {
  id: string;
  name: string;
  email: string | null;
  imageUrl: string | null;
};

export type SignInProvider = "google" | "apple";

export type SignInResult = {
  ok: boolean;
  error?: "not_configured" | "failed";
};

export type AuthContextValue = {
  /** True when Clerk keys are configured in this environment. */
  configured: boolean;
  /** True once Clerk (or local fallback) finished loading. */
  ready: boolean;
  user: AuthUser | null;
  signIn: (provider: SignInProvider) => Promise<SignInResult>;
  signOut: () => Promise<void>;
};

export type KaContextValue = {
  state: AppState;
  /** False during the first local read; views show their quiet skeleton. */
  loaded: boolean;
  /** The card to study right now, or null when caught up. */
  currentCardId: number | null;
  currentWord: WordEntry | null;
  /** IDs waiting to come back this session. First element is next. */
  retryQueue: number[];
  /** Apply got/retry to the current card and move on. */
  answer: (result: Answer) => void;
  /** Mark today's daily-goal celebration as shown. */
  markCelebrated: () => void;
  updateSettings: (patch: Partial<AppSettings>) => void;
  setScope: (scope: Scope) => void;
  resetProgress: () => void;
  auth: AuthContextValue;
  sync: {
    status: SyncStatus;
    lastSyncedAt: number | null;
  };
  /** Automatic cloud backup of the current device's progress. */
  backup: BackupInfo;
  /** Replace this device's progress with the cloud copy for a recovery code. */
  restoreBackup: (code: string) => Promise<BackupRestoreResult>;
};

export type TabKey = "today" | "bank" | "you";

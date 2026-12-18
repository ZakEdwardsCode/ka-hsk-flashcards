"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { useAuthContext } from "@/components/providers/AuthProvider";
import {
  BACKUP_ENDPOINT,
  generateBackupCode,
  normalizeBackupCode,
  readStoredBackupCode,
  writeStoredBackupCode,
} from "@/lib/backup";
import {
  applyAnswer,
  createDefaultState,
  markCelebrated as markCelebratedState,
  pickNextCardId,
  sanitizeState,
} from "@/lib/progress";
import {
  GUEST_STORAGE_KEY,
  readStoredState,
  removeStoredState,
  storageKeyFor,
  writeStoredState,
} from "@/lib/storage";
import type {
  Answer,
  AppSettings,
  AppState,
  BackupInfo,
  BackupRestoreResult,
  BackupStatus,
  KaContextValue,
  Scope,
  SyncStatus,
} from "@/lib/types";
import { getWord } from "@/lib/vocab";

const KaContext = createContext<KaContextValue | null>(null);

const PROGRESS_ENDPOINT = "/api/progress";
const LOCAL_WRITE_DELAY_MS = 300;
const CLOUD_WRITE_DELAY_MS = 900;
const CLOUD_RETRY_DELAY_MS = 250;
const CLOCK_TICK_MS = 30_000;
const INITIAL_FETCH_TIMEOUT_MS = 8_000;
const RETRY_QUEUE_LIMIT = 12;
const BEACON_MAX_BYTES = 60_000;

type IdentityStatus = "idle" | "initializing" | "ready";
type PendingWrite = { key: string; state: AppState };
/** Keeps a just-retried card from showing again immediately when no other retry is queued. */
type RetryHold = { id: number; remaining: number };

function nextTimestamp(previousUpdatedAt: number): number {
  const wallClock = Date.now();
  return wallClock > previousUpdatedAt ? wallClock : previousUpdatedAt + 1;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readJsonSafe(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch {
    return null;
  }
}

/** Count down a held retry as other cards are answered; drop it if it was answered. */
function advanceHold(hold: RetryHold | null, answeredId: number, queue: number[]): RetryHold | null {
  if (!hold) return null;
  if (answeredId === hold.id) return null;
  if (!queue.includes(hold.id)) return null;
  return { id: hold.id, remaining: Math.max(0, hold.remaining - 1) };
}

/**
 * Pick the next card, letting two other cards go by before a held retry comes
 * back. If nothing else is available, the held card returns right away.
 */
function pickWithHold(
  state: AppState,
  now: number,
  queue: number[],
  hold: RetryHold | null,
): { id: number | null; hold: RetryHold | null } {
  if (hold && hold.remaining > 0 && queue.length > 0 && queue[0] === hold.id) {
    const alternative = pickNextCardId(state, now, []);
    if (alternative !== null) return { id: alternative, hold };
    return { id: queue[0], hold: null };
  }
  return { id: pickNextCardId(state, now, queue), hold: null };
}

/**
 * Local-first progress store + optional cloud sync.
 *
 * - Guest saves live under one key; each signed-in account gets its own cache
 *   key (`ka:v1:progress:<userId>`) and its own row in Postgres, so progress
 *   can never leak between accounts on a shared device.
 * - The visible card is pinned until answered, so a ticking clock can surface
 *   due reviews while caught up without swapping a card mid-thought.
 */
export function KaProvider({ children }: { children: ReactNode }) {
  const auth = useAuthContext();
  const authReady = auth.ready;
  const userId = auth.user?.id ?? null;

  const [state, setState] = useState<AppState>(() => createDefaultState(0));
  const [loaded, setLoaded] = useState(false);
  const [retryQueue, setRetryQueue] = useState<number[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("local");
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [backupCode, setBackupCode] = useState<string | null>(null);
  const [backupStatus, setBackupStatus] = useState<BackupStatus>("idle");
  const [lastBackedUpAt, setLastBackedUpAt] = useState<number | null>(null);

  const stateRef = useRef<AppState>(state);
  const loadedRef = useRef(false);
  const queueRef = useRef<number[]>([]);
  const activeIdRef = useRef<number | null>(null);
  const retryHoldRef = useRef<RetryHold | null>(null);
  /** `null` = guest, string = Clerk user id. */
  const identityRef = useRef<string | null>(null);
  const identityStatusRef = useRef<IdentityStatus>("idle");
  /** Incremented on every identity switch so stale async work is ignored. */
  const epochRef = useRef(0);
  /** Incremented on every local state change (used to detect races). */
  const revisionRef = useRef(0);

  const persistTimerRef = useRef<number | null>(null);
  const pendingWriteRef = useRef<PendingWrite | null>(null);

  const syncTimerRef = useRef<number | null>(null);
  const dirtyRef = useRef(false);
  const inFlightRef = useRef(false);
  const cloudDisabledRef = useRef(false);
  const flushCloudRef = useRef<() => Promise<void>>(async () => {});

  const backupCodeRef = useRef<string | null>(null);
  const backupTimerRef = useRef<number | null>(null);
  const backupDirtyRef = useRef(false);
  const backupInFlightRef = useRef(false);
  const backupDisabledRef = useRef(false);
  /** Bumped on restore so stale uploads from before the restore are ignored. */
  const backupEpochRef = useRef(0);
  const backupFlushRef = useRef<() => Promise<void>>(async () => {});

  /* ── View / queue helpers ──────────────────────────────────── */

  const showState = useCallback((next: AppState, queue: number[], at: number) => {
    stateRef.current = next;
    setState(next);
    queueRef.current = queue;
    setRetryQueue(queue);
    const nextId = pickNextCardId(next, at, queue);
    activeIdRef.current = nextId;
    setActiveId(nextId);
    loadedRef.current = true;
    setLoaded(true);
    setNow(at);
  }, []);

  /* ── Local persistence (debounced) ─────────────────────────── */

  const flushLocalWrite = useCallback(() => {
    if (typeof window !== "undefined" && persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    const pending = pendingWriteRef.current;
    if (!pending) return;
    pendingWriteRef.current = null;
    writeStoredState(pending.key, pending.state);
  }, []);

  const queueLocalWrite = useCallback(
    (next: AppState) => {
      pendingWriteRef.current = { key: storageKeyFor(identityRef.current), state: next };
      if (persistTimerRef.current !== null) window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = window.setTimeout(() => {
        persistTimerRef.current = null;
        flushLocalWrite();
      }, LOCAL_WRITE_DELAY_MS);
    },
    [flushLocalWrite],
  );

  /* ── Cloud upload (debounced, latest-wins) ─────────────────── */

  const scheduleCloudFlush = useCallback((delay: number = CLOUD_WRITE_DELAY_MS) => {
    if (!identityRef.current || identityStatusRef.current !== "ready" || cloudDisabledRef.current) {
      return;
    }
    dirtyRef.current = true;
    setSyncStatus("syncing");
    if (syncTimerRef.current !== null) window.clearTimeout(syncTimerRef.current);
    syncTimerRef.current = window.setTimeout(() => {
      syncTimerRef.current = null;
      void flushCloudRef.current();
    }, delay);
  }, []);

  const flushCloudUpload = useCallback(async (): Promise<void> => {
    const currentUserId = identityRef.current;
    if (
      !currentUserId ||
      identityStatusRef.current !== "ready" ||
      cloudDisabledRef.current ||
      !dirtyRef.current ||
      inFlightRef.current
    ) {
      return;
    }

    const epoch = epochRef.current;
    const snapshot = stateRef.current;
    dirtyRef.current = false;
    inFlightRef.current = true;
    setSyncStatus("syncing");

    let status = 0;
    try {
      const response = await fetch(PROGRESS_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ state: snapshot }),
        cache: "no-store",
      });
      status = response.status;
    } catch {
      status = 0;
    }

    if (epochRef.current !== epoch || identityRef.current !== currentUserId) return;
    inFlightRef.current = false;

    if (status >= 200 && status < 300) {
      setLastSyncedAt(Date.now());
      if (dirtyRef.current) {
        // Newer answers arrived while this POST was in flight.
        if (syncTimerRef.current !== null) window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = window.setTimeout(() => {
          syncTimerRef.current = null;
          void flushCloudRef.current();
        }, CLOUD_RETRY_DELAY_MS);
        setSyncStatus("syncing");
      } else {
        setSyncStatus("synced");
      }
      return;
    }

    if (status === 503) {
      // Cloud save is not configured on this deployment: keep playing locally.
      cloudDisabledRef.current = true;
      dirtyRef.current = false;
      setSyncStatus("local");
      return;
    }

    dirtyRef.current = true;
    setSyncStatus("error");
  }, []);

  useEffect(() => {
    flushCloudRef.current = flushCloudUpload;
  }, [flushCloudUpload]);

  /* ── Automatic cloud backup (recovery code, no sign-in) ────── */

  const flushBackupUpload = useCallback(async (): Promise<void> => {
    const code = backupCodeRef.current;
    if (
      !code ||
      backupDisabledRef.current ||
      !backupDirtyRef.current ||
      backupInFlightRef.current
    ) {
      return;
    }

    const epoch = backupEpochRef.current;
    const snapshot = stateRef.current;
    backupDirtyRef.current = false;
    backupInFlightRef.current = true;
    setBackupStatus("saving");

    let status = 0;
    try {
      const response = await fetch(BACKUP_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, state: snapshot }),
        cache: "no-store",
      });
      status = response.status;
    } catch {
      status = 0;
    }

    if (epoch !== backupEpochRef.current) return;
    backupInFlightRef.current = false;
    if (backupCodeRef.current !== code) return;

    if (status >= 200 && status < 300) {
      setLastBackedUpAt(Date.now());
      if (backupDirtyRef.current) {
        setBackupStatus("saving");
        if (backupTimerRef.current !== null) window.clearTimeout(backupTimerRef.current);
        backupTimerRef.current = window.setTimeout(() => {
          backupTimerRef.current = null;
          void backupFlushRef.current();
        }, CLOUD_RETRY_DELAY_MS);
      } else {
        setBackupStatus("saved");
      }
      return;
    }

    if (status === 503) {
      // This deployment has no backup database: keep playing locally.
      backupDisabledRef.current = true;
      backupDirtyRef.current = false;
      setBackupStatus("unavailable");
      return;
    }

    backupDirtyRef.current = true;
    setBackupStatus("error");
  }, []);

  useEffect(() => {
    backupFlushRef.current = flushBackupUpload;
  }, [flushBackupUpload]);

  const scheduleBackup = useCallback((delay: number = CLOUD_WRITE_DELAY_MS) => {
    if (!backupCodeRef.current || backupDisabledRef.current) return;
    backupDirtyRef.current = true;
    setBackupStatus("saving");
    if (backupTimerRef.current !== null) window.clearTimeout(backupTimerRef.current);
    backupTimerRef.current = window.setTimeout(() => {
      backupTimerRef.current = null;
      void backupFlushRef.current();
    }, delay);
  }, []);

  // Each device gets one recovery code, stored beside its progress.
  useEffect(() => {
    let code = readStoredBackupCode();
    if (!code) {
      code = generateBackupCode();
      writeStoredBackupCode(code);
    }
    backupCodeRef.current = code;
    setBackupCode(code);
    return () => {
      if (backupTimerRef.current !== null) {
        window.clearTimeout(backupTimerRef.current);
        backupTimerRef.current = null;
      }
    };
  }, []);

  // Upload progress that was saved before backup existed as soon as the app loads.
  useEffect(() => {
    if (!loaded) return;
    if (!backupCodeRef.current || backupDisabledRef.current) return;
    const current = stateRef.current;
    if (current.totalAnswered > 0 || Object.keys(current.words).length > 0) {
      scheduleBackup(500);
    }
  }, [loaded, scheduleBackup]);

  /* ── Local mutations ───────────────────────────────────────── */

  const commitLocal = useCallback(
    (next: AppState) => {
      revisionRef.current += 1;
      stateRef.current = next;
      setState(next);
      queueLocalWrite(next);
      scheduleBackup();
      if (identityRef.current && !cloudDisabledRef.current) {
        if (identityStatusRef.current === "ready") {
          scheduleCloudFlush();
        } else {
          dirtyRef.current = true;
        }
      }
    },
    [queueLocalWrite, scheduleBackup, scheduleCloudFlush],
  );

  const answer = useCallback(
    (result: Answer) => {
      if (!loadedRef.current) return;
      const id = activeIdRef.current;
      if (id === null) return;

      const previous = stateRef.current;
      const timestamp = nextTimestamp(previous.updatedAt);

      let outcome;
      try {
        outcome = applyAnswer(previous, id, result, timestamp);
      } catch {
        return;
      }

      let nextQueue = queueRef.current.filter((item) => item !== id);
      if (result === "retry") {
        const insertAt = Math.min(2, nextQueue.length);
        nextQueue = [
          ...nextQueue.slice(0, insertAt),
          id,
          ...nextQueue.slice(insertAt),
        ].slice(0, RETRY_QUEUE_LIMIT);
      }

      queueRef.current = nextQueue;
      setRetryQueue(nextQueue);

      let nextHold = advanceHold(retryHoldRef.current, id, nextQueue);
      let nextId: number | null;

      if (result === "retry" && nextQueue[0] === id) {
        // The retry queue had nothing else in it. Hold this card back for two
        // other cards rather than showing the exact same card twice in a row.
        const alternative = pickNextCardId(outcome.state, timestamp, []);
        if (alternative !== null) {
          nextHold = { id, remaining: 2 };
          nextId = alternative;
        } else {
          nextHold = null;
          nextId = id;
        }
      } else {
        const picked = pickWithHold(outcome.state, timestamp, nextQueue, nextHold);
        nextId = picked.id;
        nextHold = picked.hold;
      }

      retryHoldRef.current = nextHold;
      activeIdRef.current = nextId;
      setActiveId(nextId);
      setNow(timestamp);

      commitLocal(outcome.state);
    },
    [commitLocal],
  );

  const markCelebrated = useCallback(() => {
    if (!loadedRef.current) return;
    const previous = stateRef.current;
    const timestamp = nextTimestamp(previous.updatedAt);
    const next = markCelebratedState(previous, timestamp);
    if (next.celebratedDate === previous.celebratedDate) return;
    commitLocal(next);
  }, [commitLocal]);

  const updateSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      if (!loadedRef.current) return;
      const previous = stateRef.current;
      const nextSettings: AppSettings = { ...previous.settings };
      if (typeof patch.sound === "boolean") nextSettings.sound = patch.sound;
      if (typeof patch.haptics === "boolean") nextSettings.haptics = patch.haptics;
      if (
        nextSettings.sound === previous.settings.sound &&
        nextSettings.haptics === previous.settings.haptics
      ) {
        return;
      }
      const timestamp = nextTimestamp(previous.updatedAt);
      commitLocal({ ...previous, settings: nextSettings, updatedAt: timestamp });
    },
    [commitLocal],
  );

  const setScope = useCallback(
    (scope: Scope) => {
      if (!loadedRef.current) return;
      const previous = stateRef.current;
      if (previous.scope === scope) return;
      const timestamp = nextTimestamp(previous.updatedAt);
      const next: AppState = { ...previous, scope, updatedAt: timestamp };

      queueRef.current = [];
      retryHoldRef.current = null;
      setRetryQueue([]);
      const nextId = pickNextCardId(next, timestamp, []);
      activeIdRef.current = nextId;
      setActiveId(nextId);
      setNow(timestamp);

      commitLocal(next);
    },
    [commitLocal],
  );

  const resetProgress = useCallback(() => {
    if (!loadedRef.current) return;
    const previous = stateRef.current;
    const timestamp = nextTimestamp(previous.updatedAt);
    const fresh = createDefaultState(timestamp);
    const next: AppState = {
      ...fresh,
      settings: { ...previous.settings },
      updatedAt: timestamp,
    };

    queueRef.current = [];
    retryHoldRef.current = null;
    setRetryQueue([]);
    const nextId = pickNextCardId(next, timestamp, []);
    activeIdRef.current = nextId;
    setActiveId(nextId);
    setNow(timestamp);

    commitLocal(next);
  }, [commitLocal]);

  const restoreBackup = useCallback(
    async (input: string): Promise<BackupRestoreResult> => {
      const code = normalizeBackupCode(input);
      if (!code) return { ok: false, error: "invalid_code" };

      backupEpochRef.current += 1;
      let response: Response;
      try {
        response = await fetch(BACKUP_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code }),
          cache: "no-store",
        });
      } catch {
        return { ok: false, error: "failed" };
      }

      let body: unknown = null;
      try {
        body = (await response.json()) as unknown;
      } catch {
        body = null;
      }

      if (response.status === 503) return { ok: false, error: "not_configured" };
      if (!response.ok || !isRecord(body)) return { ok: false, error: "failed" };
      if (body.state === null || body.state === undefined) {
        return { ok: false, error: "not_found" };
      }

      const restored = sanitizeState(body.state, Date.now());
      if (!restored) return { ok: false, error: "failed" };

      // Stop any upload for the old code before switching to the restored one.
      if (backupTimerRef.current !== null) {
        window.clearTimeout(backupTimerRef.current);
        backupTimerRef.current = null;
      }
      backupInFlightRef.current = false;
      backupDirtyRef.current = false;
      backupDisabledRef.current = false;
      backupCodeRef.current = code;
      writeStoredBackupCode(code);
      setBackupCode(code);
      setBackupStatus("saved");
      setLastBackedUpAt(Date.now());

      retryHoldRef.current = null;
      queueRef.current = [];
      setRetryQueue([]);
      showState(restored, [], Date.now());

      // Save the restored state locally and drop any pending older local write.
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
      pendingWriteRef.current = null;
      revisionRef.current += 1;
      writeStoredState(storageKeyFor(identityRef.current), restored);

      if (
        identityRef.current &&
        identityStatusRef.current === "ready" &&
        !cloudDisabledRef.current
      ) {
        scheduleCloudFlush();
      }

      return { ok: true };
    },
    [scheduleCloudFlush, showState],
  );

  /* ── Identity initialization + cloud reconciliation ────────── */

  useEffect(() => {
    if (!authReady) return;

    // Save anything still queued for the previous identity, then drop its timers.
    flushLocalWrite();
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    inFlightRef.current = false;
    dirtyRef.current = false;
    cloudDisabledRef.current = false;
    revisionRef.current = 0;

    const epoch = ++epochRef.current;
    let cancelled = false;
    let controller: AbortController | null = null;

    identityRef.current = userId;
    identityStatusRef.current = "idle";

    loadedRef.current = false;
    setLoaded(false);
    activeIdRef.current = null;
    setActiveId(null);
    queueRef.current = [];
    retryHoldRef.current = null;
    setRetryQueue([]);
    setLastSyncedAt(null);
    setNow(Date.now());

    if (!userId) {
      // Guest: synchronous local read, no network, no waiting.
      const saved = readStoredState(GUEST_STORAGE_KEY);
      const initial = saved ?? createDefaultState(Date.now());
      identityStatusRef.current = "ready";
      showState(initial, [], Date.now());
      setSyncStatus("local");
      return () => {
        cancelled = true;
        if (epochRef.current === epoch) epochRef.current += 1;
      };
    }

    const userKey = storageKeyFor(userId);

    const uploadInitial = async (
      targetState: AppState,
      clearGuestOnSuccess: boolean,
    ): Promise<void> => {
      if (cancelled || epochRef.current !== epoch) return;
      identityStatusRef.current = "ready";
      const revisionBeforePost = revisionRef.current;
      dirtyRef.current = false;

      let status = 0;
      try {
        const res = await fetch(PROGRESS_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ state: targetState }),
          cache: "no-store",
        });
        status = res.status;
      } catch {
        status = 0;
      }
      if (cancelled || epochRef.current !== epoch) return;

      if (status >= 200 && status < 300) {
        // Save the freshest local state, even if an answer arrived mid-upload.
        writeStoredState(userKey, stateRef.current);
        if (clearGuestOnSuccess) removeStoredState(GUEST_STORAGE_KEY);
        setLastSyncedAt(Date.now());
        if (revisionRef.current !== revisionBeforePost) {
          dirtyRef.current = true;
          setSyncStatus("syncing");
          if (syncTimerRef.current !== null) window.clearTimeout(syncTimerRef.current);
          syncTimerRef.current = window.setTimeout(() => {
            syncTimerRef.current = null;
            void flushCloudRef.current();
          }, CLOUD_RETRY_DELAY_MS);
        } else {
          setSyncStatus("synced");
        }
        return;
      }

      if (status === 503) {
        cloudDisabledRef.current = true;
        dirtyRef.current = false;
        setSyncStatus("local");
        return;
      }

      dirtyRef.current = true;
      setSyncStatus("error");
    };

    const initializeAccount = async (): Promise<void> => {
      identityStatusRef.current = "initializing";
      const cache = readStoredState(userKey);
      const guest = readStoredState(GUEST_STORAGE_KEY);

      // Show this account's cached state immediately when we have it. With no
      // cache, wait for the cloud read so we never flash someone else's guest
      // card or let a fresh answer race with the initial merge.
      if (cache) showState(cache, [], Date.now());
      setSyncStatus("syncing");

      const revisionAtStart = revisionRef.current;
      controller = new AbortController();
      const timeoutId = window.setTimeout(
        () => controller?.abort(),
        INITIAL_FETCH_TIMEOUT_MS,
      );

      let response: Response | null = null;
      let body: unknown = null;
      try {
        response = await fetch(PROGRESS_ENDPOINT, {
          method: "GET",
          headers: { Accept: "application/json" },
          cache: "no-store",
          signal: controller.signal,
        });
        body = await readJsonSafe(response);
      } catch {
        response = null;
        body = null;
      } finally {
        window.clearTimeout(timeoutId);
      }

      if (cancelled || epochRef.current !== epoch) return;

      // Network error or timeout.
      if (!response) {
        if (!cache) {
          const fallback = guest ?? createDefaultState(Date.now());
          showState(fallback, [], Date.now());
        }
        identityStatusRef.current = "ready";
        setSyncStatus("error");
        return;
      }

      // Cloud save is not configured (Clerk or Neon env missing).
      if (response.status === 503) {
        cloudDisabledRef.current = true;
        if (!cache) {
          const fallback = guest ?? createDefaultState(Date.now());
          showState(fallback, [], Date.now());
        }
        identityStatusRef.current = "ready";
        dirtyRef.current = false;
        setSyncStatus("local");
        return;
      }

      if (!response.ok || !isRecord(body)) {
        if (!cache) {
          const fallback = guest ?? createDefaultState(Date.now());
          showState(fallback, [], Date.now());
        }
        identityStatusRef.current = "ready";
        setSyncStatus("error");
        return;
      }

      const remoteRaw = body.state;
      let remote: AppState | null = null;
      if (remoteRaw !== null && remoteRaw !== undefined) {
        remote = sanitizeState(remoteRaw, Date.now());
      }

      const mutatedDuringFetch =
        revisionRef.current !== revisionAtStart || dirtyRef.current;

      if (remote) {
        // Fresh local answers made during the fetch win over the remote copy.
        if (mutatedDuringFetch) {
          await uploadInitial(stateRef.current, false);
          return;
        }
        // A newer offline cache from this same account wins over remote.
        if (cache && cache.updatedAt > remote.updatedAt) {
          await uploadInitial(cache, false);
          return;
        }
        // Remote wins.
        identityStatusRef.current = "ready";
        dirtyRef.current = false;
        showState(remote, [], Date.now());
        writeStoredState(userKey, remote);
        setSyncStatus("synced");
        setLastSyncedAt(Date.now());
        return;
      }

      // Remote has no saved state yet. Seed it with the newest of this
      // account's cache and any guest progress. Guest data is cleared only
      // after the upload succeeds.
      let source: AppState | null = null;
      let clearGuestOnSuccess = false;

      if (mutatedDuringFetch) {
        source = stateRef.current;
      } else if (guest && (!cache || guest.updatedAt > cache.updatedAt)) {
        source = guest;
        clearGuestOnSuccess = true;
      } else if (cache) {
        source = cache;
      }

      if (source) {
        if (stateRef.current !== source) showState(source, [], Date.now());
        await uploadInitial(source, clearGuestOnSuccess);
        return;
      }

      // Brand-new account, no local data: cloud is reachable and empty.
      identityStatusRef.current = "ready";
      dirtyRef.current = false;
      showState(createDefaultState(Date.now()), [], Date.now());
      setSyncStatus("synced");
      setLastSyncedAt(Date.now());
    };

    void initializeAccount();

    return () => {
      cancelled = true;
      controller?.abort();
      if (epochRef.current === epoch) epochRef.current += 1;
    };
  }, [authReady, userId, flushLocalWrite, showState]);

  /* ── Clock: surface due reviews without any user action ────── */

  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const interval = window.setInterval(tick, CLOCK_TICK_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") tick();
    };
    window.addEventListener("focus", tick);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", tick);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // Only auto-fill a card when caught up; never swap the visible card.
  useEffect(() => {
    if (!loaded || activeId !== null) return;
    const candidate = pickNextCardId(state, now, retryQueue);
    if (candidate !== null) {
      retryHoldRef.current = null;
      activeIdRef.current = candidate;
      setActiveId(candidate);
    }
  }, [loaded, activeId, state, now, retryQueue]);

  /* ── Flush local writes + best-effort cloud save on exit ───── */

  useEffect(() => {
    const flushOnExit = () => {
      flushLocalWrite();
      const backupCode = backupCodeRef.current;
      if (backupCode && backupDirtyRef.current && !backupDisabledRef.current) {
        try {
          const backupPayload = JSON.stringify({ code: backupCode, state: stateRef.current });
          if (
            backupPayload.length <= BEACON_MAX_BYTES &&
            typeof navigator !== "undefined" &&
            typeof navigator.sendBeacon === "function"
          ) {
            navigator.sendBeacon(
              BACKUP_ENDPOINT,
              new Blob([backupPayload], { type: "application/json" }),
            );
          }
        } catch {
          /* Best effort only; the debounced backup still owns normal saves. */
        }
      }
      if (!identityRef.current || cloudDisabledRef.current || !dirtyRef.current) return;
      try {
        const payload = JSON.stringify({ state: stateRef.current });
        if (payload.length > BEACON_MAX_BYTES) return;
        if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
          navigator.sendBeacon(
            PROGRESS_ENDPOINT,
            new Blob([payload], { type: "application/json" }),
          );
        }
      } catch {
        /* Best effort only; the debounced save still owns normal sync. */
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushOnExit();
    };
    const onOnline = () => {
      setNow(Date.now());
      if (
        backupCodeRef.current &&
        backupDirtyRef.current &&
        !backupDisabledRef.current
      ) {
        void backupFlushRef.current();
      }
      if (
        identityRef.current &&
        identityStatusRef.current === "ready" &&
        dirtyRef.current &&
        !cloudDisabledRef.current
      ) {
        void flushCloudRef.current();
      }
    };

    window.addEventListener("pagehide", flushOnExit);
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      window.removeEventListener("pagehide", flushOnExit);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisibility);
      flushLocalWrite();
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
    };
  }, [flushLocalWrite]);

  /* ── Context value ─────────────────────────────────────────── */

  const currentWord = useMemo(() => {
    if (!loaded || activeId === null) return null;
    return getWord(activeId) ?? null;
  }, [loaded, activeId]);

  const currentCardId = currentWord ? currentWord.id : null;

  const sync = useMemo(
    () => ({ status: syncStatus, lastSyncedAt }),
    [syncStatus, lastSyncedAt],
  );

  const backup = useMemo<BackupInfo>(
    () => ({ code: backupCode, status: backupStatus, lastBackedUpAt }),
    [backupCode, backupStatus, lastBackedUpAt],
  );

  const value = useMemo<KaContextValue>(
    () => ({
      state,
      loaded,
      currentCardId,
      currentWord,
      retryQueue,
      answer,
      markCelebrated,
      updateSettings,
      setScope,
      resetProgress,
      auth,
      sync,
      backup,
      restoreBackup,
    }),
    [
      state,
      loaded,
      currentCardId,
      currentWord,
      retryQueue,
      answer,
      markCelebrated,
      updateSettings,
      setScope,
      resetProgress,
      auth,
      sync,
      backup,
      restoreBackup,
    ],
  );

  return <KaContext.Provider value={value}>{children}</KaContext.Provider>;
}

export function useKa(): KaContextValue {
  const value = useContext(KaContext);
  if (!value) {
    throw new Error("useKa must be used inside <KaProvider>.");
  }
  return value;
}

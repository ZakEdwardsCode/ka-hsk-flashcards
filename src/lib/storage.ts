import { sanitizeState } from "@/lib/progress";
import type { AppState } from "@/lib/types";

/** Local-only guest save. Cleared only after a successful first upload. */
export const GUEST_STORAGE_KEY = "ka:v1:progress:guest";

/** Storage key scoped to an identity so accounts never share progress. */
export function storageKeyFor(userId: string | null | undefined): string {
  return userId ? `ka:v1:progress:${userId}` : GUEST_STORAGE_KEY;
}

/** Read + repair a saved state. Never throws (private mode, bad JSON, quota). */
export function readStoredState(key: string, now: number = Date.now()): AppState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return sanitizeState(JSON.parse(raw) as unknown, now);
  } catch {
    return null;
  }
}

/** Persist a state. Returns false when storage is blocked or full. */
export function writeStoredState(key: string, state: AppState): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(key, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function removeStoredState(key: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* Storage is unavailable; nothing to clear. */
  }
}

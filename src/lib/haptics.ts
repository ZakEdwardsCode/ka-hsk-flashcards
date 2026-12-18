/**
 * Tactile feedback for supported devices (Chrome and other Chromium browsers
 * on Android). iPhones do not expose the Vibration API to web apps, so every
 * call is a safe no-op there. Patterns are short and distinct: a light tick
 * when a swipe passes the point of no return, a soft double thud for a
 * forgotten card, a crisp rising triple for a remembered one.
 */

export type HapticName =
  | "tap"
  | "flip"
  | "select"
  | "tickGot"
  | "tickRetry"
  | "got"
  | "retry"
  | "goal";

const PATTERNS: Record<HapticName, number | number[]> = {
  tap: 6,
  flip: 9,
  select: 7,
  tickGot: 7,
  tickRetry: 6,
  got: [8, 22, 10, 22, 26],
  retry: [24, 44, 34],
  goal: [12, 34, 12, 34, 14, 40, 42],
};

export function vibrate(name: HapticName, enabled = true): void {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
  try {
    if (!enabled) {
      navigator.vibrate(0);
      return;
    }
    const pattern = PATTERNS[name] ?? PATTERNS.tap;
    navigator.vibrate(pattern);
  } catch {
    /* vibration is a progressive enhancement */
  }
}

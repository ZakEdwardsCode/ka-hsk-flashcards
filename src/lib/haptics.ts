/**
 * Light tactile feedback for supported devices (Android Chrome and other
 * browsers that implement the Vibration API). iOS Safari does not expose it,
 * so every call is a safe no-op there.
 */

export type HapticName = "tap" | "flip" | "got" | "retry" | "goal" | "select";

const PATTERNS: Record<HapticName, number | number[]> = {
  tap: 8,
  flip: 12,
  select: 6,
  retry: 22,
  got: [10, 32, 16],
  goal: [12, 36, 12, 36, 26],
};

export function vibrate(name: HapticName, enabled = true): void {
  if (!enabled) return;
  try {
    if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
    const pattern = PATTERNS[name] ?? PATTERNS.tap;
    navigator.vibrate(pattern);
  } catch {
    /* vibration is a progressive enhancement */
  }
}

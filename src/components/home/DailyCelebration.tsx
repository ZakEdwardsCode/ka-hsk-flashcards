"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Flame, X } from "lucide-react";

import { SealMark } from "@/components/Brand";
import { CardMotif } from "@/components/CardMotif";
import { cn } from "@/lib/cn";
import { getDailyGoal, getDisplayStreak, toDateKey } from "@/lib/progress";
import type { AppState } from "@/lib/types";

import styles from "./overlays.module.css";

type DailyCelebrationProps = {
  open: boolean;
  state: AppState;
  now: number;
  onClose: () => void;
};

type ConfettiStyle = CSSProperties & {
  "--left": string;
  "--drift": string;
  "--spin": string;
  "--dur": string;
  "--delay": string;
  "--w": string;
  "--h": string;
  "--radius": string;
  "--color": string;
};

type ConfettiPiece = {
  left: number;
  drift: number;
  spin: number;
  duration: number;
  delay: number;
  width: number;
  height: number;
  radius: string;
  color: string;
};

const CONFETTI_COLORS = [
  "#f05d3a",
  "#f4c34f",
  "#2e9b6b",
  "#b5d6f0",
  "#d8c9f2",
  "#f6ce63",
  "#ffad8c",
  "#cddba7",
  "#1c2a23",
];

function seededRandom(seed: number) {
  let state = seed % 4294967296;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

function buildConfetti(): ConfettiPiece[] {
  const random = seededRandom(20261217);
  return Array.from({ length: 36 }, (_, index) => {
    const shape = index % 4;
    const base = 6 + Math.round(random() * 5);

    if (shape === 0) {
      return {
        left: 2 + random() * 96,
        drift: -80 + random() * 160,
        spin: 280 + random() * 520,
        duration: 2.9 + random() * 1.7,
        delay: random() * 2.4,
        width: 8,
        height: 8,
        radius: "999px",
        color: CONFETTI_COLORS[Math.floor(random() * CONFETTI_COLORS.length)],
      };
    }
    if (shape === 1) {
      return {
        left: 2 + random() * 96,
        drift: -70 + random() * 140,
        spin: 360 + random() * 540,
        duration: 2.8 + random() * 1.8,
        delay: random() * 2.4,
        width: 5,
        height: 16 + Math.round(random() * 5),
        radius: "999px",
        color: CONFETTI_COLORS[Math.floor(random() * CONFETTI_COLORS.length)],
      };
    }
    return {
      left: 2 + random() * 96,
      drift: -90 + random() * 180,
      spin: 240 + random() * 600,
      duration: 2.7 + random() * 1.9,
      delay: random() * 2.4,
      width: base,
      height: base + 5 + Math.round(random() * 5),
      radius: "2.5px",
      color: CONFETTI_COLORS[Math.floor(random() * CONFETTI_COLORS.length)],
    };
  });
}

export function DailyCelebration({ open, state, now, onClose }: DailyCelebrationProps) {
  const reduce = useReducedMotion() ?? false;
  const [mounted, setMounted] = useState(false);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const pieces = useMemo(buildConfetti, []);

  useEffect(() => {
    setMounted(true);
    setHost(document.getElementById("ka-frame") ?? document.body);
  }, []);

  useEffect(() => {
    if (!open) return;
    const focusTimer = window.setTimeout(() => {
      primaryRef.current?.focus({ preventScroll: true });
    }, 360);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  if (!mounted || !host) return null;

  const goal = getDailyGoal(state, now);
  const todayLog = state.days[toDateKey(now)] ?? { answered: 0, correct: 0, goalMet: false };
  const todayAnswered = todayLog.answered;
  const todayCorrect = todayLog.correct;
  const streak = getDisplayStreak(state, now);

  const dotCount = goal.goal;
  const rememberedDots = Math.min(todayCorrect, dotCount);
  const revisitDots = Math.max(0, dotCount - rememberedDots);

  const subline =
    streak > 0
      ? `You remembered ${todayCorrect} of ${todayAnswered} today. That's ${streak} ${
          streak === 1 ? "day" : "days"
        } in a row.`
      : `You remembered ${todayCorrect} of ${todayAnswered} today. A little more Chinese, tucked away.`;

  return createPortal(
    <AnimatePresence>
      {open ? (
        <motion.div
          key="daily-celebration"
          className={cn(styles.celebrate, reduce && styles.celebrateReduced)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="celebration-title"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.22 }}
        >
          {!reduce ? (
            <div className={styles.confetti} aria-hidden="true">
              {pieces.map((piece, index) => {
                const style: ConfettiStyle = {
                  "--left": `${piece.left}%`,
                  "--drift": `${piece.drift}px`,
                  "--spin": `${piece.spin}deg`,
                  "--dur": `${piece.duration}s`,
                  "--delay": `${piece.delay}s`,
                  "--w": `${piece.width}px`,
                  "--h": `${piece.height}px`,
                  "--radius": piece.radius,
                  "--color": piece.color,
                };
                return (
                  <span
                    key={index}
                    className={styles.confettiPiece}
                    style={style}
                  />
                );
              })}
            </div>
          ) : null}

          <div className={styles.celebrateOrb} aria-hidden="true" />
          <div className={styles.celebrateDots} aria-hidden="true" />

          <div className={styles.celebrateTop}>
            <span className={styles.celebrateBrand}>
              <SealMark size={29} />
              <span className={styles.celebrateBrandText}>kǎ</span>
            </span>
            <button
              type="button"
              className={styles.celebrateClose}
              onClick={onClose}
              aria-label="Close celebration"
            >
              <X size={18} strokeWidth={2.4} aria-hidden="true" />
            </button>
          </div>

          <motion.div
            className={styles.celebrateBody}
            initial={reduce ? false : { opacity: 0, y: 20, scale: 0.955 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ type: "spring", stiffness: 270, damping: 24, mass: 0.85, delay: 0.06 }}
          >
            <div className={styles.celebrateBadge} aria-hidden="true">
              <CardMotif
                motif="sun"
                color="#b77a0b"
                fill="#ffedb5"
                className={styles.celebrateBadgeMotif}
              />
            </div>

            <span className={styles.celebrateEyebrow}>Daily ten complete</span>
            <h2 id="celebration-title" className={styles.celebrateTitle}>
              Ten cards done.
            </h2>
            <p className={styles.celebrateSub}>{subline}</p>

            <div
              className={styles.resultDots}
              role="img"
              aria-label={`${rememberedDots} remembered, ${revisitDots} to revisit`}
            >
              {Array.from({ length: dotCount }, (_, index) => (
                <span
                  key={index}
                  className={cn(
                    styles.resultDot,
                    index < rememberedDots ? styles.resultDotGot : styles.resultDotAgain,
                  )}
                />
              ))}
            </div>
            <div className={styles.resultLegend} aria-hidden="true">
              <span>
                <i className={styles.legendGot} />
                {rememberedDots} remembered
              </span>
              <span>
                <i className={styles.legendAgain} />
                {revisitDots} to revisit
              </span>
            </div>

            <div className={styles.celebrateStats}>
              <div className={styles.celebrateStat}>
                <span className={styles.celebrateStatLabel}>Remembered today</span>
                <strong className={styles.celebrateStatValue}>{todayCorrect}</strong>
              </div>
              <span className={styles.celebrateStatDivider} aria-hidden="true" />
              <div className={styles.celebrateStat}>
                <span className={styles.celebrateStatLabel}>Day streak</span>
                <strong className={cn(styles.celebrateStatValue, styles.celebrateStreak)}>
                  <Flame size={19} strokeWidth={2.2} fill="currentColor" aria-hidden="true" />
                  {streak}
                </strong>
              </div>
            </div>
          </motion.div>

          <div className={styles.celebrateActions}>
            <button
              ref={primaryRef}
              type="button"
              className={cn("btn-primary", styles.celebratePrimary)}
              onClick={onClose}
            >
              Keep going
            </button>
            <button
              type="button"
              className={cn("btn-quiet", styles.celebrateQuiet)}
              onClick={onClose}
            >
              See you tomorrow
            </button>
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    host,
  );
}

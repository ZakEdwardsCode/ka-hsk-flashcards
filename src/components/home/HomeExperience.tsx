"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  ArrowUpRight,
  Check,
  CheckCheck,
  ChevronDown,
  Clock,
  Flame,
  Layers,
  RotateCcw,
  X,
} from "lucide-react";

import { Wordmark } from "@/components/Brand";
import { CardMotif } from "@/components/CardMotif";
import { InstallGuide } from "@/components/InstallGuide";
import { useKa } from "@/components/providers/KaProvider";
import { playWord, preloadLevel, stopAudio } from "@/lib/audio";
import { cn } from "@/lib/cn";
import { vibrate } from "@/lib/haptics";
import {
  DAY_MS,
  getDailyGoal,
  getDisplayStreak,
  getDueCount,
  getNextReviewAt,
  shouldCelebrate,
} from "@/lib/progress";
import { CARD_PALETTES, LEVEL_LABELS } from "@/lib/theme";
import type { Answer, Scope, TabKey, WordEntry } from "@/lib/types";

import { DailyCelebration } from "./DailyCelebration";
import { CardSurface, StudyCard } from "./Flashcard";
import { LevelSheet } from "./LevelSheet";
import styles from "./home.module.css";

type ExitingCard = {
  uid: number;
  word: WordEntry;
  flipped: boolean;
  dir: 1 | -1;
  fromX: number;
  velocity: number;
};

type ToastState = { id: number } | null;

type Spark = {
  left: number;
  top: number;
  x: number;
  y: number;
  size: number;
  bar?: boolean;
  rotate: number;
  duration: number;
  delay: number;
  color: string;
};

// Remembered: bright sparks that lift up and to the right.
const GOT_SPARKS: Spark[] = [
  { left: 52, top: 34, x: 54, y: -72, size: 10, rotate: 120, duration: 0.5, delay: 0, color: "#2e9b6b" },
  { left: 44, top: 48, x: 96, y: -24, size: 7, bar: true, rotate: 70, duration: 0.46, delay: 0.02, color: "#edb93f" },
  { left: 60, top: 28, x: 112, y: -92, size: 8, rotate: 200, duration: 0.56, delay: 0.03, color: "#0e5f49" },
  { left: 50, top: 60, x: 132, y: 18, size: 6, rotate: 180, duration: 0.5, delay: 0.05, color: "#f4c34f" },
  { left: 66, top: 46, x: 160, y: -44, size: 9, rotate: 220, duration: 0.52, delay: 0.01, color: "#2e9b6b" },
  { left: 38, top: 36, x: 38, y: -108, size: 6, rotate: 140, duration: 0.54, delay: 0.04, color: "#f4c34f" },
  { left: 58, top: 66, x: 84, y: 74, size: 7, bar: true, rotate: 240, duration: 0.5, delay: 0.06, color: "#0e5f49" },
  { left: 70, top: 30, x: 70, y: -128, size: 5, rotate: 160, duration: 0.6, delay: 0.02, color: "#2e9b6b" },
  { left: 46, top: 24, x: 24, y: -58, size: 5, rotate: 100, duration: 0.42, delay: 0.03, color: "#fffcf6" },
];

// Forgot it: heavier, warmer pieces that drop down and to the left.
const FORGOT_SPARKS: Spark[] = [
  { left: 48, top: 48, x: 48, y: 64, size: 9, rotate: 120, duration: 0.46, delay: 0, color: "#d0533f" },
  { left: 56, top: 56, x: 88, y: 92, size: 7, bar: true, rotate: 80, duration: 0.5, delay: 0.02, color: "#db8a28" },
  { left: 42, top: 58, x: 68, y: 38, size: 6, rotate: 180, duration: 0.42, delay: 0.04, color: "#d0533f" },
  { left: 60, top: 40, x: 118, y: 128, size: 8, rotate: 200, duration: 0.54, delay: 0.03, color: "#c84223" },
  { left: 48, top: 64, x: 36, y: 110, size: 5, rotate: 160, duration: 0.5, delay: 0.05, color: "#db8a28" },
  { left: 38, top: 44, x: 54, y: 76, size: 6, rotate: 140, duration: 0.52, delay: 0.01, color: "#8a5a3a" },
];

const GOT_EASE: [number, number, number, number] = [0.18, 0.89, 0.32, 1];
const FORGOT_EASE: [number, number, number, number] = [0.45, 0, 0.9, 0.62];

function SwipeBurst({ dir, reduce }: { dir: 1 | -1; reduce: boolean }) {
  if (reduce) return null;
  const sparks = dir === 1 ? GOT_SPARKS : FORGOT_SPARKS;

  return (
    <div className={styles.burst} aria-hidden="true">
      <motion.span
        className={cn(
          styles.burstRing,
          dir === 1 ? styles.burstRingGot : styles.burstRingForgot,
        )}
        initial={{ opacity: 0, scale: 0.86 }}
        animate={{ opacity: [0, 0.8, 0], scale: [0.86, 1.12] }}
        transition={{ duration: 0.4, ease: "easeOut" }}
      />
      {sparks.map((spark, index) => (
        <motion.span
          key={index}
          className={cn(styles.spark, spark.bar && styles.sparkBar)}
          style={{
            left: `${spark.left}%`,
            top: `${spark.top}%`,
            width: spark.size,
            height: spark.bar ? spark.size * 2.6 : spark.size,
            background: spark.color,
          }}
          initial={{ x: 0, y: 0, scale: 0.4, opacity: 0, rotate: 0 }}
          animate={{
            x: spark.x * dir,
            y: spark.y,
            scale: [0.4, 1.05, 0.5],
            opacity: [0, 1, 0],
            rotate: spark.rotate * dir,
          }}
          transition={{
            duration: spark.duration,
            delay: spark.delay,
            ease: "easeOut",
          }}
        />
      ))}
    </div>
  );
}

function scopeLabel(scope: Scope): string {
  return scope === "all" ? "All levels" : (LEVEL_LABELS[scope] ?? `HSK ${scope}`);
}

function formatNextReview(dueAt: number | null, now: number): string {
  if (dueAt === null || !Number.isFinite(dueAt)) return "Nothing due yet";
  const diff = dueAt - now;
  if (diff <= 30_000) return "Ready now";
  const minutes = Math.ceil(diff / 60_000);
  if (minutes < 60) return `Next review in ${minutes} min`;
  const hours = Math.round(diff / 3_600_000);
  if (hours < 24) return `Next review in ${hours} ${hours === 1 ? "hour" : "hours"}`;
  const days = Math.round(diff / DAY_MS);
  if (days <= 1) return "Next review tomorrow";
  return `Next review in ${days} days`;
}

function HomeSkeleton() {
  return (
    <div className={styles.home} aria-busy="true" aria-label="Loading your cards">
      <header className={styles.header}>
        <div className={styles.skBrand}>
          <span className={cn("skeleton", styles.skSeal)} />
          <span className={cn("skeleton", styles.skWordmark)} />
        </div>
        <span className={cn("skeleton", styles.skStreak)} />
      </header>

      <div className={styles.daily}>
        <div className={styles.dailyTop}>
          <span className={cn("skeleton", styles.skLabel)} />
          <span className={cn("skeleton", styles.skCount)} />
        </div>
        <span className={cn("skeleton", styles.skTrack)} />
      </div>

      <div className={styles.metaRow}>
        <span className={cn("skeleton", styles.skScope)} />
        <span className={cn("skeleton", styles.skContext)} />
      </div>

      <section className={styles.deckArea} aria-hidden="true">
        <div className={styles.stage}>
          <div className={cn("skeleton", styles.skCard)} />
        </div>
      </section>

      <div className={styles.actionsWrap} aria-hidden="true">
        <div className={styles.actions}>
          <span className={cn("skeleton", styles.skAction)} />
          <span className={cn("skeleton", styles.skAction)} />
        </div>
        <span className={cn("skeleton", styles.skHint)} />
      </div>
    </div>
  );
}

function CaughtUp({
  nextReviewText,
  onPickLevel,
  onOpenBank,
}: {
  nextReviewText: string;
  onPickLevel: () => void;
  onOpenBank?: () => void;
}) {
  const honey = CARD_PALETTES[0];
  return (
    <div className={styles.caughtUp}>
      <CardMotif
        motif="sun"
        color={honey.deep}
        fill={honey.accent}
        className={styles.caughtUpMotif}
      />
      <span className={styles.caughtUpBadge} aria-hidden="true">
        <CheckCheck size={21} strokeWidth={2.4} />
      </span>
      <span className={styles.caughtUpEyebrow}>Deck clear</span>
      <h2 className={styles.caughtUpTitle}>All caught up.</h2>
      <p className={styles.caughtUpText}>
        You&apos;ve been through every card in this patch. They&apos;ll find you again when
        they&apos;re ready.
      </p>
      <span className={styles.nextReview}>
        <Clock size={14} strokeWidth={2.3} aria-hidden="true" />
        {nextReviewText}
      </span>
      <button
        type="button"
        className={cn(styles.caughtUpBtn, "pressable")}
        onClick={onPickLevel}
      >
        Pick another level
      </button>
      {onOpenBank ? (
        <button type="button" className={styles.caughtUpLink} onClick={onOpenBank}>
          See your word bank
          <ArrowUpRight size={14} strokeWidth={2.4} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

export function HomeExperience({ onNavigate }: { onNavigate?: (tab: TabKey) => void }) {
  const { state, loaded, currentWord, answer, markCelebrated, setScope } = useKa();
  const reduce = useReducedMotion() ?? false;

  const [now, setNow] = useState<number>(() => Date.now());
  const [round, setRound] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [levelOpen, setLevelOpen] = useState(false);
  const [celebrationOpen, setCelebrationOpen] = useState(false);
  const [toast, setToast] = useState<ToastState>(null);
  const [exiting, setExiting] = useState<ExitingCard | null>(null);
  const [lastResult, setLastResult] = useState<Answer | null>(null);

  const flippedRef = useRef(false);
  const busyRef = useRef(false);
  const playTokenRef = useRef(0);
  const toastIdRef = useRef(0);
  const uidRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);
  const exitingRef = useRef<ExitingCard | null>(null);
  const soundRef = useRef(state.settings.sound);
  const hapticsRef = useRef(state.settings.haptics);

  exitingRef.current = exiting;
  soundRef.current = state.settings.sound;
  hapticsRef.current = state.settings.haptics;

  // Keep date-based selectors fresh while the app stays open.
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  // Stop any sound and timers when leaving Today.
  useEffect(() => {
    return () => {
      playTokenRef.current += 1;
      stopAudio();
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const cardIdentity = currentWord ? `${currentWord.id}:${round}:${state.scope}` : "none";

  // Every new card starts quiet and flipped to the front. Warm its audio.
  useEffect(() => {
    playTokenRef.current += 1;
    stopAudio();
    setPlaying(false);
    flippedRef.current = false;
    if (currentWord && soundRef.current) preloadLevel(currentWord.l);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardIdentity]);

  // Turning sound off immediately silences any clip in flight.
  useEffect(() => {
    if (!state.settings.sound) {
      playTokenRef.current += 1;
      stopAudio();
      setPlaying(false);
    }
  }, [state.settings.sound]);

  // Let the outgoing snapshot fly, then unlock the deck.
  useEffect(() => {
    if (!exiting) {
      busyRef.current = false;
      return;
    }
    const uid = exiting.uid;
    const timer = window.setTimeout(
      () => {
        setExiting((cur) => (cur && cur.uid === uid ? null : cur));
      },
      reduce ? 140 : 340,
    );
    return () => window.clearTimeout(timer);
  }, [exiting, reduce]);

  const daily = getDailyGoal(state, now);
  const streak = getDisplayStreak(state, now);
  const dueCount = getDueCount(state, now, state.scope);
  const scope = state.scope;
  const label = scopeLabel(scope);
  const celebrateDue = loaded && shouldCelebrate(state, now);

  const currentProgress = currentWord ? state.words[String(currentWord.id)] : undefined;
  const contextLabel = currentWord
    ? currentProgress
      ? dueCount > 1
        ? `Review · ${dueCount} due`
        : "Review"
      : "New word"
    : "All clear";
  const nextReviewAt = currentWord ? null : getNextReviewAt(state, scope);

  // Daily celebration: wait for any swipe animation or open sheet to settle.
  useEffect(() => {
    if (!loaded || !celebrateDue) {
      if (!celebrateDue) setCelebrationOpen(false);
      return;
    }
    if (levelOpen) return;

    const delay = exitingRef.current ? 470 : 380;
    const timer = window.setTimeout(() => {
      setCelebrationOpen(true);
      vibrate("goal", hapticsRef.current);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [loaded, celebrateDue, levelOpen]);

  const requestPlay = useCallback((word: WordEntry) => {
    if (!soundRef.current) return;
    const token = ++playTokenRef.current;
    setPlaying(true);

    void playWord(word, {
      onStart: () => {
        if (playTokenRef.current === token) setPlaying(true);
      },
      onEnd: () => {
        if (playTokenRef.current === token) setPlaying(false);
      },
    })
      .then((result) => {
        if (playTokenRef.current === token && !result.ok) setPlaying(false);
      })
      .catch(() => {
        if (playTokenRef.current === token) setPlaying(false);
      });
  }, []);

  const handleFlipChange = useCallback((value: boolean) => {
    flippedRef.current = value;
  }, []);

  const commit = useCallback(
    (result: Answer, fromX = 0, velocity = 0) => {
      if (busyRef.current || !currentWord) return;
      busyRef.current = true;

      const dir: 1 | -1 = result === "got" ? 1 : -1;
      playTokenRef.current += 1;
      stopAudio();
      setPlaying(false);
      vibrate(result, hapticsRef.current);

      const uid = ++uidRef.current;
      setExiting({
        uid,
        word: currentWord,
        flipped: flippedRef.current,
        dir,
        fromX,
        velocity,
      });
      setLastResult(result);
      flippedRef.current = false;
      setRound((value) => value + 1);
      answer(result);

      if (result === "retry") {
        const toastId = ++toastIdRef.current;
        setToast({ id: toastId });
        if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = window.setTimeout(() => {
          setToast((cur) => (cur && cur.id === toastId ? null : cur));
        }, 1700);
      } else {
        setToast(null);
        if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      }
    },
    [answer, currentWord],
  );

  const openLevelSheet = useCallback(() => {
    if (busyRef.current) return;
    vibrate("tap", hapticsRef.current);
    setLevelOpen(true);
  }, []);

  const closeLevelSheet = useCallback(() => {
    setLevelOpen(false);
  }, []);

  const selectScope = useCallback(
    (next: Scope) => {
      vibrate("select", hapticsRef.current);
      setLevelOpen(false);
      setScope(next);
    },
    [setScope],
  );

  const closeCelebration = useCallback(() => {
    setCelebrationOpen(false);
    markCelebrated();
    vibrate("tap", hapticsRef.current);
  }, [markCelebrated]);

  // Keyboard shortcuts: ← forgot it, → remembered, Space/Enter taps the card.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!loaded || !currentWord || exiting || levelOpen || celebrationOpen) return;

      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      if (event.key === "ArrowRight") {
        event.preventDefault();
        commit("got");
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        commit("retry");
        return;
      }
      if (event.key === " " || event.key === "Enter") {
        if (event.defaultPrevented) return;
        const interactive = target?.closest(
          "button, a, input, textarea, select, [role='button']",
        );
        if (interactive) return;
        event.preventDefault();
        document.querySelector<HTMLElement>("[data-study-card='true']")?.click();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [loaded, currentWord, exiting, levelOpen, celebrationOpen, commit]);

  if (!loaded) {
    return <HomeSkeleton />;
  }

  const canAnswer = Boolean(currentWord) && !exiting && !celebrationOpen;
  const displayedAnswered = Math.min(daily.answered, daily.goal);
  const progressPercent = Math.max(
    daily.answered > 0 ? 6 : 0,
    Math.round(Math.min(1, daily.pct) * 100),
  );
  const showActions = Boolean(currentWord);
  const exitBoost = exiting
    ? Math.min(1, Math.max(0, (Math.abs(exiting.velocity) - 520) / 1500))
    : 0;
  const exitDuration = reduce
    ? 0.12
    : (exiting?.dir === 1 ? 0.28 : 0.33) * (1 - 0.18 * exitBoost);

  return (
    <>
      <div className={styles.home}>
        <header className={styles.header}>
          <Wordmark size={32} />
          <div className={styles.headerActions}>
            <InstallGuide />
            <button
              type="button"
              className={styles.streakChip}
              onClick={() => onNavigate?.("you")}
              aria-label={
                streak > 0
                  ? `${streak} day streak. Open your progress`
                  : "Start your streak. Open your progress"
              }
            >
              <span className={styles.streakIcon} aria-hidden="true">
                <Flame size={13} strokeWidth={2.2} fill="currentColor" />
              </span>
              {streak > 0 ? (
                <span className={styles.streakText}>
                  <strong className="tabular">{streak}</strong> day streak
                </span>
              ) : (
                <span className={styles.streakText}>Start streak</span>
              )}
            </button>
          </div>
        </header>

        <section className={styles.daily} aria-label="Daily card goal">
          <div className={styles.dailyTop}>
            <span className={styles.dailyLabel}>
              Today
              {daily.met ? (
                <span className={styles.goalMetTag}>
                  <Check size={11} strokeWidth={3} aria-hidden="true" />
                  Goal met
                </span>
              ) : null}
            </span>
            <span className={styles.dailyCount}>
              <strong className="tabular">{displayedAnswered}</strong>
              <span>
                {" "}
                / {daily.goal} cards
              </span>
            </span>
          </div>
          <div
            className={cn(styles.progressTrack, daily.met && styles.progressTrackMet)}
            role="progressbar"
            aria-label="Daily flashcard goal"
            aria-valuemin={0}
            aria-valuemax={daily.goal}
            aria-valuenow={displayedAnswered}
            aria-valuetext={`${displayedAnswered} of ${daily.goal} cards today`}
          >
            <motion.span
              className={cn(styles.progressFill, daily.met && styles.progressFillMet)}
              initial={false}
              animate={{ width: `${progressPercent}%` }}
              transition={
                reduce
                  ? { duration: 0 }
                  : { type: "spring", stiffness: 170, damping: 24, mass: 0.8 }
              }
            />
            {daily.met ? (
              <span className={styles.progressCheck} aria-hidden="true">
                <Check size={10} strokeWidth={3.6} />
              </span>
            ) : null}
          </div>
        </section>

        <div className={styles.metaRow}>
          <button
            type="button"
            className={cn(styles.scopeChip, "pressable")}
            onClick={openLevelSheet}
            disabled={Boolean(exiting) || celebrationOpen}
            aria-haspopup="dialog"
            aria-expanded={levelOpen}
            aria-label={`Study deck: ${label}. Change level`}
          >
            <Layers size={14} strokeWidth={2.2} aria-hidden="true" />
            <span>{label}</span>
            <ChevronDown size={14} strokeWidth={2.5} aria-hidden="true" />
          </button>

          <div className={styles.metaRight}>
            <AnimatePresence mode="wait" initial={false}>
              {toast ? (
                <motion.span
                  key={`toast-${toast.id}`}
                  className={styles.toast}
                  role="status"
                  initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.94 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -4, scale: 0.96 }}
                  transition={{ duration: 0.16, ease: "easeOut" }}
                >
                  <RotateCcw size={13} strokeWidth={2.6} aria-hidden="true" />
                  Back in a few cards
                </motion.span>
              ) : (
                <motion.span
                  key={`context-${contextLabel}`}
                  className={styles.contextChip}
                  initial={reduce ? false : { opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reduce ? { opacity: 0 } : { opacity: 0, y: -4 }}
                  transition={{ duration: 0.14, ease: "easeOut" }}
                >
                  <span
                    className={cn(
                      styles.contextDot,
                      currentWord && currentProgress
                        ? styles.contextDotReview
                        : styles.contextDotNew,
                    )}
                    aria-hidden="true"
                  />
                  {contextLabel}
                </motion.span>
              )}
            </AnimatePresence>
          </div>
        </div>

        <section className={styles.deckArea} aria-label="Flashcard deck">
          <div className={styles.stage}>
            {currentWord ? (
              <StudyCard
                key={`${currentWord.id}-${round}-${scope}`}
                word={currentWord}
                playing={playing}
                soundOn={state.settings.sound}
                hapticsOn={state.settings.haptics}
                disabled={Boolean(exiting) || celebrationOpen || levelOpen}
                enterFrom={lastResult}
                onPlay={requestPlay}
                onCommit={commit}
                onFlipChange={handleFlipChange}
              />
            ) : (
              <CaughtUp
                nextReviewText={formatNextReview(nextReviewAt, now)}
                onPickLevel={openLevelSheet}
                onOpenBank={onNavigate ? () => onNavigate("bank") : undefined}
              />
            )}

            {exiting ? (
              <motion.div
                key={exiting.uid}
                className={styles.exitLayer}
                aria-hidden="true"
                initial={
                  reduce
                    ? { opacity: 1 }
                    : {
                        x: exiting.fromX,
                        y: 0,
                        rotate: exiting.fromX * 0.05,
                        opacity: 1,
                        scale: 1,
                      }
                }
                animate={
                  reduce
                    ? { opacity: 0 }
                    : exiting.dir === 1
                      ? {
                          // Remembered: a light, fast launch up and to the right.
                          x: 640,
                          y: -24,
                          rotate: 17,
                          opacity: 0,
                          scale: 1.035,
                        }
                      : {
                          // Forgot it: a heavier drop down and to the left.
                          x: -560,
                          y: 28,
                          rotate: -19,
                          opacity: 0,
                          scale: 0.94,
                        }
                }
                transition={
                  reduce
                    ? { duration: 0.12 }
                    : {
                        duration: exitDuration,
                        ease: exiting.dir === 1 ? GOT_EASE : FORGOT_EASE,
                      }
                }
              >
                <CardSurface
                  word={exiting.word}
                  flipped={exiting.flipped}
                  soundOn={state.settings.sound}
                  snapshot
                />
                <SwipeBurst dir={exiting.dir} reduce={reduce} />
              </motion.div>
            ) : null}
          </div>
        </section>

        <div
          className={styles.actionsWrap}
          data-hidden={!showActions ? "true" : undefined}
          aria-hidden={!showActions || undefined}
        >
          <div className={styles.actions}>
            <button
              type="button"
              className={cn(styles.actionBtn, styles.actionForgot)}
              onClick={() => commit("retry")}
              disabled={!canAnswer}
              aria-label="Forgot it — I did not remember. Swipe left."
            >
              <span className={styles.actionIcon} aria-hidden="true">
                <X size={15} strokeWidth={2.9} />
              </span>
              <span className={styles.actionText}>Forgot it</span>
            </button>

            <button
              type="button"
              className={cn(styles.actionBtn, styles.actionGot)}
              onClick={() => commit("got")}
              disabled={!canAnswer}
              aria-label="Remembered — I remember. Swipe right."
            >
              <span className={styles.actionIcon} aria-hidden="true">
                <Check size={15} strokeWidth={2.9} />
              </span>
              <span className={styles.actionText}>Remembered</span>
            </button>
          </div>
          <p className={styles.gestureHint} aria-hidden="true">
            Swipe left if you forgot it <span>·</span> right if you remembered
          </p>
        </div>

        <span className={styles.srOnly} role="status" aria-live="polite">
          {exiting
            ? exiting.dir === 1
              ? `${exiting.word.h} remembered and added to your bank.`
              : `${exiting.word.h} forgotten. It will come back soon.`
            : currentWord
              ? `Card ${currentWord.h}, ${currentWord.p}.`
              : "All caught up."}
        </span>
      </div>

      <LevelSheet open={levelOpen} state={state} onClose={closeLevelSheet} onSelect={selectScope} />
      <DailyCelebration
        open={celebrationOpen}
        state={state}
        now={now}
        onClose={closeCelebration}
      />
    </>
  );
}

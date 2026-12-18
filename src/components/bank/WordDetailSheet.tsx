"use client";

import { useRef, type ReactNode } from "react";
import { Check, Clock3, RotateCcw, Star, Volume2, VolumeX, X } from "lucide-react";

import { CardMotif } from "@/components/CardMotif";
import { Sheet } from "@/components/Sheet";
import { DAY_MS, getMasteryKey, getMasteryLevel } from "@/lib/progress";
import { cardPaletteFor, LEVEL_LABELS, MASTERY_STYLES } from "@/lib/theme";
import type { Answer, WordEntry, WordProgress } from "@/lib/types";

import styles from "./WordDetailSheet.module.css";

type WordDetailSheetProps = {
  open: boolean;
  word: WordEntry | null;
  progress: WordProgress | null;
  playing: boolean;
  soundOn: boolean;
  onClose: () => void;
  onPlay: () => void;
};

const MASTERY_STEPS = [
  { level: 1, label: "Learning" },
  { level: 2, label: "Remembered" },
  { level: 3, label: "Mastered" },
] as const;

const MASTERED_STREAK = 3;

function renderExample(sentence: string, headword: string): ReactNode {
  const index = headword ? sentence.indexOf(headword) : -1;
  if (index < 0) return sentence;
  return (
    <>
      {sentence.slice(0, index)}
      <mark className={styles.highlight}>{headword}</mark>
      {sentence.slice(index + headword.length)}
    </>
  );
}

function getReviewInfo(dueAt: number, now: number): { text: string; ready: boolean } {
  const diff = dueAt - now;
  if (diff <= 0) return { text: "Ready to review now", ready: true };

  const minutes = Math.max(1, Math.ceil(diff / 60_000));
  if (minutes < 60) {
    return {
      text: `Next check in ${minutes} ${minutes === 1 ? "minute" : "minutes"}`,
      ready: false,
    };
  }

  const hours = Math.max(1, Math.round(minutes / 60));
  if (hours < 24) {
    return {
      text: `Next check in ${hours} ${hours === 1 ? "hour" : "hours"}`,
      ready: false,
    };
  }

  const days = Math.max(1, Math.round(diff / DAY_MS));
  if (days === 1) return { text: "Next check tomorrow", ready: false };
  return { text: `Next check in ${days} days`, ready: false };
}

function getLadderHelper(level: number, streak: number): string {
  if (level >= 3) {
    return "Three in a row. It still comes back now and then to stay fresh.";
  }
  if (level === 2) {
    const left = Math.max(1, MASTERED_STREAK - streak);
    return left === 1
      ? "One more correct answer in a row unlocks Mastered."
      : `${left} more correct answers in a row unlock Mastered.`;
  }
  return "Get it right to reach Remembered. Three in a row unlocks Mastered.";
}

function historyLabel(history: Answer[]): string {
  if (history.length === 0) return "No answers yet.";
  const words = history.map((answer) => (answer === "got" ? "correct" : "retried"));
  return `Recent answers, oldest to newest: ${words.join(", ")}.`;
}

/** Poster, example and mastery record for one word. Slides in over the dock. */
export function WordDetailSheet({
  open,
  word,
  progress,
  playing,
  soundOn,
  onClose,
  onPlay,
}: WordDetailSheetProps) {
  // Keep the last content so the sheet slides out with its contents intact.
  const lastShown = useRef<{ word: WordEntry; progress: WordProgress } | null>(null);
  if (word && progress) lastShown.current = { word, progress };
  const shown = word && progress ? { word, progress } : lastShown.current;
  const isOpen = open && Boolean(word && progress);

  if (!shown) {
    return (
      <Sheet open={false} onClose={onClose} labelledBy="word-detail-title">
        {null}
      </Sheet>
    );
  }

  const { word: w, progress: p } = shown;
  const palette = cardPaletteFor(w);
  const masteryKey = getMasteryKey(p);
  const masteryStyle = MASTERY_STYLES[masteryKey === "new" ? "learning" : masteryKey];
  const ladderLevel = Math.min(3, Math.max(1, getMasteryLevel(p)));
  const fillWidth = ladderLevel === 1 ? "0%" : ladderLevel === 2 ? "50%" : "100%";
  const accuracy = Math.round((p.correct / Math.max(1, p.attempts)) * 100);
  const review = getReviewInfo(p.dueAt, Date.now());
  const history = p.history.slice(-8);
  const emptySlots = Math.max(0, 8 - history.length);
  const hanziLen = Math.min(4, Math.max(1, w.h.length));
  const helper = getLadderHelper(ladderLevel, p.streak);

  return (
    <Sheet open={isOpen} onClose={onClose} labelledBy="word-detail-title">
      <div className={styles.detailTop}>
        <span className={styles.detailKicker}>
          <span className={styles.detailKickerMark} aria-hidden="true" />
          Word details
        </span>
        <button
          type="button"
          className={styles.detailClose}
          onClick={onClose}
          aria-label="Close word details"
        >
          <X size={19} strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>

      <div className={styles.detailScroll}>
        <button
          type="button"
          className={`${styles.poster}${playing ? ` ${styles.posterPlaying}` : ""}`}
          style={{ background: palette.bg }}
          onClick={onPlay}
          aria-label={
            !soundOn
              ? "Sound is off. Turn it on in You to hear this word."
              : playing
                ? `Stop pronunciation of ${w.h}`
                : `Hear pronunciation of ${w.h}`
          }
          aria-pressed={playing}
        >
          <span className={styles.posterBadges}>
            <span className={styles.levelBadge}>{LEVEL_LABELS[w.l]}</span>
            <span className={styles.masteryBadge}>
              <span
                className={styles.masteryDot}
                style={{ background: masteryStyle.fg }}
                aria-hidden="true"
              />
              {masteryStyle.label}
            </span>
          </span>

          <CardMotif
            motif={palette.motif}
            color={palette.deep}
            fill={palette.accent}
            className={styles.posterMotif}
          />

          <span
            id="word-detail-title"
            className={styles.posterHanzi}
            data-len={hanziLen}
            lang="zh-CN"
          >
            {w.h}
          </span>
          <span className={styles.posterPinyin}>{w.p}</span>

          <span className={styles.posterFoot}>
            <span className={styles.posterHint}>
              {!soundOn ? "Sound is off" : playing ? "Playing aloud" : "Tap to hear"}
            </span>
            <span className={styles.posterSpeaker} aria-hidden="true">
              {soundOn ? (
                <Volume2 size={20} strokeWidth={2.2} />
              ) : (
                <VolumeX size={20} strokeWidth={2.2} />
              )}
            </span>
          </span>
        </button>

        <div className={styles.meaningBlock}>
          <div className={styles.meaningEyebrow}>Meaning</div>
          <p className={styles.definition}>{w.e}</p>
        </div>

        <div className={styles.example}>
          <div className={styles.exampleEyebrow}>
            <span className={styles.exampleQuote} aria-hidden="true">
              &ldquo;
            </span>
            In a sentence
          </div>
          <p className={styles.exampleZh} lang="zh-CN">
            {renderExample(w.ez, w.h)}
          </p>
          <p className={styles.examplePinyin}>{w.ep}</p>
          <p className={styles.exampleEn}>{w.ee}</p>
        </div>

        <section className={styles.record} aria-label="Your record for this word">
          <div className={styles.recordHead}>
            <h3 className={styles.recordTitle}>Your record</h3>
            <span
              className={`${styles.reviewPill}${review.ready ? ` ${styles.reviewPillReady}` : ""}`}
            >
              <Clock3 size={12} strokeWidth={2.2} aria-hidden="true" />
              {review.text}
            </span>
          </div>

          <div className={styles.statGrid}>
            <div className={styles.stat}>
              <span className={`${styles.statValue} ${styles.statValueGreen}`}>{p.correct}</span>
              <span className={styles.statLabel}>Remembered</span>
            </div>
            <div className={styles.stat}>
              <span className={`${styles.statValue} ${styles.statValueAmber}`}>{p.wrong}</span>
              <span className={styles.statLabel}>Missed</span>
            </div>
            <div className={styles.stat}>
              <span className={styles.statValue}>{p.streak}</span>
              <span className={styles.statLabel}>In a row</span>
            </div>
            <div className={styles.stat}>
              <span className={styles.statValue}>{accuracy}%</span>
              <span className={styles.statLabel}>Accuracy</span>
            </div>
          </div>

          <div className={styles.ladderBlock}>
            <div className={styles.subLabel}>Mastery path</div>
            <div className={styles.ladderWrap}>
              <div className={styles.ladderTrack} aria-hidden="true">
                <div className={styles.ladderFill} style={{ width: fillWidth }} />
              </div>
              <ol className={styles.ladderSteps}>
                {MASTERY_STEPS.map((step) => {
                  const reached = ladderLevel >= step.level;
                  const current = ladderLevel === step.level;
                  return (
                    <li
                      key={step.level}
                      className={styles.ladderStep}
                      data-step={step.level}
                      data-reached={reached}
                      data-current={current}
                      aria-current={current ? "step" : undefined}
                    >
                      <span className={styles.ladderDot} aria-hidden="true">
                        {reached ? (
                          <Check size={12} strokeWidth={3} />
                        ) : step.level === 3 ? (
                          <Star size={11} strokeWidth={2.2} />
                        ) : (
                          step.level
                        )}
                      </span>
                      <span className={styles.ladderLabel}>{step.label}</span>
                    </li>
                  );
                })}
              </ol>
            </div>
            <p className={styles.ladderHelper}>{helper}</p>
          </div>

          <div className={styles.historyBlock}>
            <div className={styles.historyHead}>
              <span className={styles.subLabel}>Recent answers</span>
              <span className={styles.historyMeta}>newest on the right</span>
            </div>
            <div
              className={styles.historyRow}
              role="img"
              aria-label={historyLabel(history)}
            >
              {Array.from({ length: emptySlots }).map((_, index) => (
                <span
                  key={`empty-${index}`}
                  className={`${styles.historyDot} ${styles.historyEmpty}`}
                  aria-hidden="true"
                />
              ))}
              {history.map((answer, index) => (
                <span
                  key={`${answer}-${index}`}
                  className={`${styles.historyDot} ${
                    answer === "got" ? styles.historyGot : styles.historyRetry
                  }`}
                  aria-hidden="true"
                >
                  {answer === "got" ? (
                    <Check size={13} strokeWidth={2.9} />
                  ) : (
                    <RotateCcw size={12.5} strokeWidth={2.5} />
                  )}
                </span>
              ))}
            </div>
          </div>
        </section>
      </div>
    </Sheet>
  );
}

"use client";

import { Star, Volume2, VolumeX } from "lucide-react";

import { cn } from "@/lib/cn";
import type { MasteryKey, WordEntry, WordProgress } from "@/lib/types";

import styles from "./BankView.module.css";

type BankRowProps = {
  word: WordEntry;
  progress: WordProgress;
  mastery: MasteryKey;
  playing: boolean;
  soundOn: boolean;
  onOpen: (id: number) => void;
  onPlay: (word: WordEntry) => void;
};

/** One tactile dictionary shelf row: open for detail, speaker to hear it. */
export function BankRow({
  word,
  progress,
  mastery,
  playing,
  soundOn,
  onOpen,
  onPlay,
}: BankRowProps) {
  const triesLabel = `${progress.correct} correct of ${progress.attempts} ${
    progress.attempts === 1 ? "try" : "tries"
  }`;

  const speakerLabel = !soundOn
    ? `Sound is off. Turn it on in You to hear ${word.h}`
    : playing
      ? `Stop pronunciation of ${word.h}`
      : `Hear pronunciation of ${word.h}`;

  return (
    <div className={styles.row} data-mastery-row={mastery}>
      <button
        type="button"
        className={styles.rowMain}
        onClick={() => onOpen(word.id)}
        aria-haspopup="dialog"
        aria-label={`${word.h}, ${word.p}: ${word.e}. ${triesLabel}. Open word details.`}
      >
        <span className={styles.marker} data-mastery={mastery} aria-hidden="true">
          {mastery === "mastered" ? (
            <Star size={11} strokeWidth={2.2} fill="currentColor" />
          ) : (
            <span className={styles.markerDot} />
          )}
        </span>

        <span className={styles.wordBlock}>
          <span className={styles.wordLine}>
            <span className={styles.rowHanzi} lang="zh-CN">
              {word.h}
            </span>
            <span className={styles.rowPinyin}>{word.p}</span>
          </span>
          <span className={styles.rowMeaning}>{word.e}</span>
        </span>

        <span className={styles.accuracy} title={triesLabel} aria-hidden="true">
          {progress.correct}/{progress.attempts}
        </span>
      </button>

      <button
        type="button"
        className={cn(
          styles.speaker,
          playing && styles.speakerPlaying,
          !soundOn && styles.speakerMuted,
        )}
        onClick={(event) => {
          event.stopPropagation();
          onPlay(word);
        }}
        aria-label={speakerLabel}
        aria-pressed={playing}
        title={soundOn ? (playing ? "Playing" : "Hear it") : "Sound is off in You"}
      >
        {playing ? (
          <span className={styles.bars} aria-hidden="true">
            <span className={styles.bar} />
            <span className={styles.bar} />
            <span className={styles.bar} />
          </span>
        ) : soundOn ? (
          <Volume2 size={18} strokeWidth={2.1} aria-hidden="true" />
        ) : (
          <VolumeX size={18} strokeWidth={2.1} aria-hidden="true" />
        )}
      </button>
    </div>
  );
}

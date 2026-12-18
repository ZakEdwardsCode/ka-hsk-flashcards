"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  motion,
  useAnimationControls,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from "motion/react";
import { Sparkles, Volume2, VolumeX } from "lucide-react";

import { CardMotif } from "@/components/CardMotif";
import { cn } from "@/lib/cn";
import { vibrate } from "@/lib/haptics";
import { cardPaletteFor, LEVEL_LABELS } from "@/lib/theme";
import type { Answer, WordEntry } from "@/lib/types";

import styles from "./Flashcard.module.css";

type Palette = ReturnType<typeof cardPaletteFor>;

function paletteStyle(palette: Palette): CSSProperties {
  return {
    "--card-bg": palette.bg,
    "--card-deep": palette.deep,
    "--card-accent": palette.accent,
    "--card-ink": "#1c2a23",
  } as CSSProperties;
}

function HighlightSentence({ sentence, word }: { sentence: string; word: string }) {
  const index = sentence.indexOf(word);
  if (index === -1) return <>{sentence}</>;
  return (
    <>
      {sentence.slice(0, index)}
      <mark className={styles.highlight}>{word}</mark>
      {sentence.slice(index + word.length)}
    </>
  );
}

function CardTop({
  word,
  playing,
  soundOn,
}: {
  word: WordEntry;
  playing: boolean;
  soundOn: boolean;
}) {
  return (
    <div className={styles.cardTop}>
      <span className={styles.levelBadge}>{LEVEL_LABELS[word.l] ?? `HSK ${word.l}`}</span>
      <span
        className={cn(styles.audioBadge, playing && styles.audioBadgePlaying)}
        aria-hidden="true"
      >
        {playing ? (
          <span className={styles.equalizer}>
            <i />
            <i />
            <i />
            <i />
          </span>
        ) : soundOn ? (
          <Volume2 size={17} strokeWidth={2.25} />
        ) : (
          <VolumeX size={17} strokeWidth={2.25} />
        )}
      </span>
    </div>
  );
}

export type CardSurfaceProps = {
  word: WordEntry;
  flipped?: boolean;
  playing?: boolean;
  soundOn?: boolean;
  /** Static, non-interactive copy used for the flying swipe snapshot. */
  snapshot?: boolean;
};

/**
 * The poster itself: paper tone, motif, flipping faces.
 * Purely visual so it can be reused for the live card and the exit snapshot.
 */
export function CardSurface({
  word,
  flipped = false,
  playing = false,
  soundOn = true,
  snapshot = false,
}: CardSurfaceProps) {
  const palette = cardPaletteFor(word);
  const length = Array.from(word.h).length;
  const hanziClass =
    length >= 4
      ? styles.hanziLen4
      : length === 3
        ? styles.hanziLen3
        : length === 2
          ? styles.hanziLen2
          : styles.hanziLen1;

  return (
    <div
      className={cn(styles.cardSurface, snapshot && styles.snapshot)}
      style={paletteStyle(palette)}
      aria-hidden={snapshot || undefined}
    >
      <CardMotif
        motif={palette.motif}
        color={palette.deep}
        fill={palette.accent}
        className={styles.motif}
      />
      <div className={styles.pattern} aria-hidden="true" />

      <div className={styles.flipScene}>
        <div className={cn(styles.flipper, flipped && styles.flipped)}>
          {/* Front */}
          <div className={cn(styles.face, styles.front)} aria-hidden={flipped}>
            <CardTop word={word} playing={playing} soundOn={soundOn} />

            <div className={styles.frontCenter}>
              <span className={cn(styles.hanzi, hanziClass)} lang="zh-Hans">
                {word.h}
              </span>
              <span className={styles.pinyin} lang="zh-Latn-pinyin">
                {word.p}
              </span>
            </div>

            <div className={styles.frontFoot}>
              <span className={styles.tapHint}>
                <Sparkles size={14} strokeWidth={2.4} aria-hidden="true" />
                Tap to reveal &amp; hear
              </span>
            </div>
          </div>

          {/* Back */}
          <div className={cn(styles.face, styles.back)} aria-hidden={!flipped}>
            <CardTop word={word} playing={playing} soundOn={soundOn} />

            <div className={styles.backBody}>
              <span className={styles.backPinyin} lang="zh-Latn-pinyin">
                {word.p}
              </span>
              <h2 className={styles.meaning}>{word.e}</h2>

              <div className={styles.example}>
                <p className={styles.exampleZh} lang="zh-Hans">
                  <HighlightSentence sentence={word.ez} word={word.h} />
                </p>
                <p className={styles.examplePinyin} lang="zh-Latn-pinyin">
                  {word.ep}
                </p>
                <p className={styles.exampleEn}>{word.ee}</p>
              </div>
            </div>

            <div className={styles.backFoot}>
              <span className={styles.tapHint}>
                <Volume2 size={13} strokeWidth={2.3} aria-hidden="true" />
                Tap again to hear it
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export type StudyCardProps = {
  word: WordEntry;
  playing: boolean;
  soundOn: boolean;
  hapticsOn: boolean;
  disabled?: boolean;
  onPlay: (word: WordEntry) => void;
  onCommit: (result: Answer, fromX?: number) => void;
  onFlipChange?: (flipped: boolean) => void;
};

/**
 * Interactive card: tap to flip + play, drag to preview a stamp, release to
 * swipe. The parent handles what happens after a commit.
 */
export function StudyCard({
  word,
  playing,
  soundOn,
  hapticsOn,
  disabled = false,
  onPlay,
  onCommit,
  onFlipChange,
}: StudyCardProps) {
  const [flipped, setFlipped] = useState(false);
  const reduce = useReducedMotion() ?? false;
  const x = useMotionValue(0);
  const rotateZ = useTransform(x, [-260, 0, 260], [-7, 0, 7]);

  const againOpacity = useTransform(x, [-140, -36, 0], [1, 0.9, 0]);
  const againScale = useTransform(x, [-140, -36, 0], [1, 0.88, 0.72]);
  const gotOpacity = useTransform(x, [0, 36, 140], [0, 0.9, 1]);
  const gotScale = useTransform(x, [0, 36, 140], [0.72, 0.88, 1]);

  const bounce = useAnimationControls();
  const draggedRef = useRef(false);
  const dragResetTimer = useRef<number | null>(null);

  useEffect(() => {
    setFlipped(false);
    onFlipChange?.(false);
  }, [word.id, onFlipChange]);

  useEffect(() => {
    return () => {
      if (dragResetTimer.current) window.clearTimeout(dragResetTimer.current);
    };
  }, []);

  const bounceCard = () => {
    if (reduce) return;
    void bounce.start({
      scale: [1, 0.972, 1.014, 1],
      transition: { duration: 0.36, ease: "easeOut" },
    });
  };

  const handleTap = () => {
    if (disabled || draggedRef.current) return;

    if (!flipped) {
      setFlipped(true);
      onFlipChange?.(true);
      vibrate("flip", hapticsOn);
      bounceCard();
      onPlay(word);
      return;
    }

    vibrate("tap", hapticsOn);
    bounceCard();
    onPlay(word);
  };

  const ariaLabel = flipped
    ? `${word.h}, ${word.p}. ${word.e}. Tap again to hear it. Swipe left to retry, or right if you remember.`
    : `Flashcard ${word.h}, ${word.p}. Tap to hear the word and reveal the meaning. Swipe left to retry, or right if you remember.`;

  return (
    <motion.div
      className={cn(styles.dragLayer, disabled && styles.disabled)}
      style={{ x, rotate: rotateZ }}
      drag={disabled ? false : "x"}
      dragConstraints={{ left: 0, right: 0 }}
      dragElastic={0.84}
      dragMomentum={false}
      onDragStart={() => {
        draggedRef.current = true;
      }}
      onDragEnd={(_, info) => {
        if (dragResetTimer.current) window.clearTimeout(dragResetTimer.current);
        dragResetTimer.current = window.setTimeout(() => {
          draggedRef.current = false;
        }, 140);

        if (disabled) return;
        const offset = info.offset.x;
        const velocity = info.velocity.x;
        if (offset > 84 || velocity > 520) onCommit("got", offset);
        else if (offset < -84 || velocity < -520) onCommit("retry", offset);
      }}
      initial={reduce ? false : { opacity: 0, y: 16, scale: 0.955 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: "spring", stiffness: 330, damping: 28, mass: 0.85 }}
    >
      <motion.div
        className={styles.bounceLayer}
        animate={bounce}
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-label={ariaLabel}
        aria-disabled={disabled || undefined}
        data-study-card="true"
        onClick={handleTap}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            event.stopPropagation();
            handleTap();
          }
        }}
      >
        <CardSurface word={word} flipped={flipped} playing={playing} soundOn={soundOn} />

        <div className={cn(styles.stampWrap, styles.stampAgainWrap)} aria-hidden="true">
          <motion.span
            className={cn(styles.stamp, styles.stampAgain)}
            style={{ opacity: againOpacity, scale: againScale }}
          >
            Again
          </motion.span>
        </div>

        <div className={cn(styles.stampWrap, styles.stampGotWrap)} aria-hidden="true">
          <motion.span
            className={cn(styles.stamp, styles.stampGot)}
            style={{ opacity: gotOpacity, scale: gotScale }}
          >
            Got it
          </motion.span>
        </div>
      </motion.div>
    </motion.div>
  );
}

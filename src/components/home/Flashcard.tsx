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
          <Volume2 size={14} strokeWidth={2.25} />
        ) : (
          <VolumeX size={14} strokeWidth={2.25} />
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
                <Sparkles size={13} strokeWidth={2.4} aria-hidden="true" />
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
                <Volume2 size={12} strokeWidth={2.3} aria-hidden="true" />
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
  /** How the previous card was answered, so the new card can settle in kind. */
  enterFrom?: Answer | null;
  onPlay: (word: WordEntry) => void;
  onCommit: (result: Answer, fromX?: number, velocity?: number) => void;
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
  enterFrom = null,
  onPlay,
  onCommit,
  onFlipChange,
}: StudyCardProps) {
  const [flipped, setFlipped] = useState(false);
  const reduce = useReducedMotion() ?? false;
  const x = useMotionValue(0);
  const tilt = useTransform(x, [-300, -150, 0, 150, 300], [-13, -6.5, 0, 6.5, 13]);
  const lift = useTransform(x, [-170, 0, 170], [1.045, 1, 1.045]);

  // Stamps pop in early, overshoot past full size, then sit proudly while the
  // card is dragged further.
  const forgotOpacity = useTransform(x, [-132, -72, -22, 0], [1, 1, 0.8, 0]);
  const forgotScale = useTransform(x, [-132, -72, -22, 0], [1.13, 1.08, 0.74, 0.5]);
  const rememberedOpacity = useTransform(x, [0, 22, 72, 132], [0, 0.8, 1, 1]);
  const rememberedScale = useTransform(x, [0, 22, 72, 132], [0.5, 0.74, 1.08, 1.13]);
  const auraRemember = useTransform(x, [10, 96], [0, 1]);
  const auraForgot = useTransform(x, [-96, -10], [1, 0]);

  const enterInitial =
    enterFrom === "got"
      ? { opacity: 0, y: 34, scale: 0.86 }
      : enterFrom === "retry"
        ? { opacity: 0, y: -22, scale: 0.93 }
        : { opacity: 0, y: 22, scale: 0.92 };
  const enterTransition =
    enterFrom === "got"
      ? { type: "spring" as const, stiffness: 300, damping: 19, mass: 0.85 }
      : enterFrom === "retry"
        ? { type: "spring" as const, stiffness: 240, damping: 24, mass: 0.9 }
        : { type: "spring" as const, stiffness: 300, damping: 24, mass: 0.85 };

  const bounce = useAnimationControls();
  const draggedRef = useRef(false);
  const armedRef = useRef<-1 | 0 | 1>(0);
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
      scale: [1, 0.962, 1.024, 1],
      transition: { duration: 0.4, ease: "easeOut" },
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
    ? `${word.h}, ${word.p}. ${word.e}. Tap again to hear it. Swipe left if you forgot it, or right if you remembered.`
    : `Flashcard ${word.h}, ${word.p}. Tap to hear the word and reveal the meaning. Swipe left if you forgot it, or right if you remembered.`;

  return (
    <motion.div
      className={cn(styles.dragLayer, disabled && styles.disabled)}
      style={{ x, rotate: tilt }}
      drag={disabled ? false : "x"}
      dragConstraints={{ left: 0, right: 0 }}
      dragElastic={0.86}
      dragMomentum={false}
      onDragStart={() => {
        draggedRef.current = true;
        armedRef.current = 0;
      }}
      onDrag={(_, info) => {
        // A tiny tick as the stamp crosses the point of no return.
        const offset = info.offset.x;
        const next: -1 | 0 | 1 = offset > 56 ? 1 : offset < -56 ? -1 : 0;
        if (next === armedRef.current) return;
        armedRef.current = next;
        if (next === 1) vibrate("tickGot", hapticsOn);
        else if (next === -1) vibrate("tickRetry", hapticsOn);
      }}
      onDragEnd={(_, info) => {
        if (dragResetTimer.current) window.clearTimeout(dragResetTimer.current);
        dragResetTimer.current = window.setTimeout(() => {
          draggedRef.current = false;
        }, 140);

        const wasArmed = armedRef.current !== 0;
        armedRef.current = 0;
        if (disabled) return;
        const offset = info.offset.x;
        const velocity = info.velocity.x;
        if (offset > 76 || velocity > 500) onCommit("got", offset, velocity);
        else if (offset < -76 || velocity < -500) onCommit("retry", offset, velocity);
        else if (wasArmed) vibrate("tap", hapticsOn);
      }}
      initial={reduce ? false : enterInitial}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={reduce ? { duration: 0.01 } : enterTransition}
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
        <motion.div className={styles.tiltLayer} style={{ scale: lift }}>
          <motion.span
            className={cn(styles.aura, styles.auraRemember)}
            style={{ opacity: auraRemember }}
            aria-hidden="true"
          />
          <motion.span
            className={cn(styles.aura, styles.auraForgot)}
            style={{ opacity: auraForgot }}
            aria-hidden="true"
          />

          <CardSurface word={word} flipped={flipped} playing={playing} soundOn={soundOn} />

          <div className={cn(styles.stampWrap, styles.stampForgotWrap)} aria-hidden="true">
            <motion.span
              className={cn(styles.stamp, styles.stampForgot)}
              style={{ opacity: forgotOpacity, scale: forgotScale }}
            >
              Forgot it
            </motion.span>
          </div>

          <div className={cn(styles.stampWrap, styles.stampRememberedWrap)} aria-hidden="true">
            <motion.span
              className={cn(styles.stamp, styles.stampRemembered)}
              style={{ opacity: rememberedOpacity, scale: rememberedScale }}
            >
              Remembered
            </motion.span>
          </div>
        </motion.div>
      </motion.div>
    </motion.div>
  );
}

"use client";

import { ArrowRight } from "lucide-react";

import { CardMotif } from "@/components/CardMotif";
import { cn } from "@/lib/cn";
import { CARD_PALETTES } from "@/lib/theme";

import styles from "./BankView.module.css";

type BankEmptyProps = {
  onStudy: () => void;
};

const [honey, mint, , , lilac] = CARD_PALETTES;

/** First-run empty shelf. Built entirely from paper cards and motifs. */
export function BankEmpty({ onStudy }: BankEmptyProps) {
  return (
    <section className={styles.empty} aria-labelledby="bank-empty-title">
      <div className={styles.emptyArt} aria-hidden="true">
        <span className={styles.emptyHalo} />
        <span className={styles.emptyRing} />

        <div
          className={cn(styles.emptyCard, styles.emptyCardBack)}
          style={{ background: lilac.bg }}
        >
          <CardMotif
            motif={lilac.motif}
            color={lilac.deep}
            fill={lilac.accent}
            className={styles.emptyMotif}
          />
        </div>

        <div
          className={cn(styles.emptyCard, styles.emptyCardMid)}
          style={{ background: mint.bg }}
        >
          <CardMotif
            motif={mint.motif}
            color={mint.deep}
            fill={mint.accent}
            className={styles.emptyMotif}
          />
        </div>

        <div
          className={cn(styles.emptyCard, styles.emptyCardFront)}
          style={{ background: honey.bg }}
        >
          <span className={styles.emptyCardLevel}>HSK 1</span>
          <span className={styles.emptyCardHanzi} lang="zh-CN">
            爱
          </span>
          <span className={styles.emptyCardPinyin}>ài</span>
          <CardMotif
            motif={honey.motif}
            color={honey.deep}
            fill={honey.accent}
            className={styles.emptyMotif}
          />
        </div>

        <span className={styles.emptyBadge}>
          <ArrowRight size={19} strokeWidth={2.5} />
        </span>

        <span className={cn(styles.emptySpark, styles.emptySparkA)}>✦</span>
        <span className={cn(styles.emptySpark, styles.emptySparkB)}>✦</span>
        <span className={cn(styles.emptySpark, styles.emptySparkC)}>✦</span>
      </div>

      <h2 id="bank-empty-title" className={styles.emptyTitle}>
        Your bank is waiting.
      </h2>
      <p className={styles.emptyCopy}>
        Swipe right when you remember. Swipe left and it comes back until it sticks.
      </p>

      <button type="button" className={cn("btn-primary", styles.emptyCta)} onClick={onStudy}>
        Study your first card
        <ArrowRight size={17} strokeWidth={2.4} aria-hidden="true" />
      </button>

      <p className={styles.emptyFoot}>
        <span className={styles.emptyFootDot} aria-hidden="true" />
        Every word you meet lands here.
      </p>
    </section>
  );
}

"use client";

import { Check, ChevronRight, Layers, X } from "lucide-react";

import { Sheet } from "@/components/Sheet";
import { cn } from "@/lib/cn";
import { getLevelProgress } from "@/lib/progress";
import { LEVEL_LABELS } from "@/lib/theme";
import type { AppState, Scope } from "@/lib/types";

import styles from "./overlays.module.css";

type LevelSheetProps = {
  open: boolean;
  state: AppState;
  onClose: () => void;
  onSelect: (scope: Scope) => void;
};

export function LevelSheet({ open, state, onClose, onSelect }: LevelSheetProps) {
  const levels = getLevelProgress(state);
  const totalSeen = levels.reduce((sum, level) => sum + level.seen, 0);
  const totalWords = levels.reduce((sum, level) => sum + level.total, 0);
  const allPercent = totalWords > 0 ? Math.round((totalSeen / totalWords) * 100) : 0;
  const allSelected = state.scope === "all";
  const formatCount = (value: number) => value.toLocaleString("en-US");

  return (
    <Sheet
      open={open}
      onClose={onClose}
      labelledBy="level-sheet-title"
      panelClassName={styles.levelPanel}
    >
      <div className={styles.sheetHead}>
        <div className={styles.sheetHeadText}>
          <span className={styles.sheetEyebrow}>Study deck</span>
          <h2 id="level-sheet-title" className={styles.sheetTitle}>
            Where do you want to study?
          </h2>
        </div>
        <button
          type="button"
          className={styles.sheetClose}
          onClick={onClose}
          aria-label="Close level picker"
        >
          <X size={18} strokeWidth={2.4} aria-hidden="true" />
        </button>
      </div>

      <div className={styles.levelList}>
        <button
          type="button"
          className={cn(styles.levelRow, styles.allRow, allSelected && styles.levelRowActive)}
          onClick={() => onSelect("all")}
          aria-pressed={allSelected}
        >
          <span
            className={cn(styles.levelNum, styles.allNum, allSelected && styles.levelNumActive)}
            aria-hidden="true"
          >
            <Layers size={18} strokeWidth={2.2} />
          </span>
          <span className={styles.levelInfo}>
            <span className={styles.levelName}>All levels</span>
            <span className={styles.levelSub}>HSK 1 → 6, in order</span>
            <span className={styles.levelBar} aria-hidden="true">
              <span className={styles.levelBarFill} style={{ width: `${allPercent}%` }} />
            </span>
          </span>
          <span className={styles.levelRight}>
            <span className={styles.levelCount}>
              <strong>{formatCount(totalSeen)}</strong> / {formatCount(totalWords)}
            </span>
            {allSelected ? (
              <span className={styles.levelCheck} aria-hidden="true">
                <Check size={14} strokeWidth={3.2} />
              </span>
            ) : (
              <ChevronRight size={16} strokeWidth={2.2} className={styles.levelChev} aria-hidden="true" />
            )}
          </span>
        </button>

        {levels.map((entry) => {
          const selected = state.scope === entry.level;
          const percent =
            entry.total > 0 ? Math.min(100, Math.round((entry.seen / entry.total) * 100)) : 0;

          return (
            <button
              key={entry.level}
              type="button"
              className={cn(styles.levelRow, selected && styles.levelRowActive)}
              onClick={() => onSelect(entry.level)}
              aria-pressed={selected}
            >
              <span
                className={cn(styles.levelNum, selected && styles.levelNumActive)}
                aria-hidden="true"
              >
                {entry.level}
              </span>
              <span className={styles.levelInfo}>
                <span className={styles.levelName}>{LEVEL_LABELS[entry.level]}</span>
                <span className={styles.levelSub}>
                  {formatCount(entry.total)} words
                  {entry.mastered > 0 ? ` · ${formatCount(entry.mastered)} mastered` : ""}
                </span>
                <span className={styles.levelBar} aria-hidden="true">
                  <span className={styles.levelBarFill} style={{ width: `${percent}%` }} />
                </span>
              </span>
              <span className={styles.levelRight}>
                <span className={styles.levelCount}>
                  <strong>{formatCount(entry.seen)}</strong> / {formatCount(entry.total)}
                </span>
                {selected ? (
                  <span className={styles.levelCheck} aria-hidden="true">
                    <Check size={14} strokeWidth={3.2} />
                  </span>
                ) : (
                  <ChevronRight
                    size={16}
                    strokeWidth={2.2}
                    className={styles.levelChev}
                    aria-hidden="true"
                  />
                )}
              </span>
            </button>
          );
        })}
      </div>

      <p className={styles.levelFoot}>
        All levels follows the official list in order. Pick one level to stay in its patch.
      </p>
    </Sheet>
  );
}

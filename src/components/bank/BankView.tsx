"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  ChevronDown,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from "lucide-react";

import { useKa } from "@/components/providers/KaProvider";
import { playWord, stopAudio } from "@/lib/audio";
import { cn } from "@/lib/cn";
import { vibrate } from "@/lib/haptics";
import {
  getBankWords,
  getMasteryCounts,
  getMasteryKey,
  getStats,
  type MasteryFilter,
} from "@/lib/progress";
import { LEVEL_LABELS, MASTERY_STYLES } from "@/lib/theme";
import type { HskLevel, TabKey, WordEntry } from "@/lib/types";
import { getWord, HSK_LEVELS } from "@/lib/vocab";

import { BankEmpty } from "./BankEmpty";
import { BankRow } from "./BankRow";
import { WordDetailSheet } from "./WordDetailSheet";
import styles from "./BankView.module.css";

const PAGE_SIZE = 48;

const FILTERS: Array<{ key: MasteryFilter; label: string }> = [
  { key: "all", label: "All" },
  { key: "learning", label: "Learning" },
  { key: "remembered", label: "Remembered" },
  { key: "mastered", label: "Mastered" },
];

const DOT_COLOR: Record<MasteryFilter, string> = {
  all: "#f05d3a",
  learning: MASTERY_STYLES.learning.fg,
  remembered: MASTERY_STYLES.remembered.fg,
  mastered: MASTERY_STYLES.mastered.fg,
};

const ACTIVE_DOT_COLOR: Record<MasteryFilter, string> = {
  all: "#fffaf1",
  learning: "#f1aa52",
  remembered: "#77d2aa",
  mastered: "#98e2cc",
};

const EMPTY_FILTER_TITLE: Record<Exclude<MasteryFilter, "all">, string> = {
  learning: "All clear.",
  remembered: "Nothing remembered yet.",
  mastered: "Mastery takes three.",
};

const EMPTY_FILTER_COPY: Record<Exclude<MasteryFilter, "all">, string> = {
  learning: "Nothing needs a retry right now. Words you miss will wait here.",
  remembered: "Swipe right on a card you know and it lands here in green.",
  mastered: "Three correct answers in a row earns the deep green. Keep going.",
};

type BankViewProps = {
  onNavigate?: (tab: TabKey) => void;
};

function BankSkeleton() {
  return (
    <div aria-hidden="true">
      <div className={styles.controls}>
        <div className={cn("skeleton", styles.searchSkeleton)} />
        <div className={styles.chipSkeletons}>
          {[0, 1, 2, 3].map((index) => (
            <span key={index} className={cn("skeleton", styles.chipSkeleton)} />
          ))}
        </div>
        <div className={styles.skeletonGroups}>
          {[0, 1].map((group) => (
            <div key={group}>
              <div className={cn("skeleton", styles.skeletonGroupHeader)} />
              <div className={styles.skeletonRows}>
                {[0, 1, 2].map((row) => (
                  <div key={row} className={styles.skeletonRow}>
                    <span className={cn("skeleton", styles.skeletonMarker)} />
                    <span className={styles.skeletonLines}>
                      <span className={cn("skeleton", styles.skeletonLineWide)} />
                      <span className={cn("skeleton", styles.skeletonLineNarrow)} />
                    </span>
                    <span className={cn("skeleton", styles.skeletonSpeaker)} />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Bank tab: every word met so far, grouped by HSK level, searchable and
 * filterable by mastery. Tapping a row opens its poster and full record.
 */
export function BankView({ onNavigate }: BankViewProps) {
  const { state, loaded } = useKa();

  const [filter, setFilter] = useState<MasteryFilter>("all");
  const [query, setQuery] = useState("");
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [playingId, setPlayingId] = useState<number | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const filtersRef = useRef<HTMLDivElement>(null);

  const soundOn = state.settings.sound;
  const hapticsOn = state.settings.haptics;

  const counts = useMemo(() => getMasteryCounts(state), [state]);
  const stats = useMemo(() => getStats(state), [state]);
  const words = useMemo(() => getBankWords(state, filter, query), [state, filter, query]);

  const visibleWords = useMemo(() => words.slice(0, visibleLimit), [words, visibleLimit]);

  const groups = useMemo(() => {
    const byLevel = new Map<HskLevel, typeof visibleWords>();
    for (const item of visibleWords) {
      const existing = byLevel.get(item.word.l);
      if (existing) existing.push(item);
      else byLevel.set(item.word.l, [item]);
    }
    return HSK_LEVELS.filter((level) => byLevel.has(level)).map((level) => ({
      level,
      items: byLevel.get(level) ?? [],
    }));
  }, [visibleWords]);

  const totalsByLevel = useMemo(() => {
    const totals = new Map<HskLevel, number>();
    for (const item of words) {
      totals.set(item.word.l, (totals.get(item.word.l) ?? 0) + 1);
    }
    return totals;
  }, [words]);

  // A new search or filter starts back at the first page.
  useEffect(() => {
    setVisibleLimit(PAGE_SIZE);
  }, [filter, query]);

  // Never leave a clip running after leaving the tab.
  useEffect(() => {
    return () => {
      stopAudio();
    };
  }, []);

  // Let a plain mouse wheel travel sideways along the chip row on desktop.
  useEffect(() => {
    const el = filtersRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      if (el.scrollWidth <= el.clientWidth) return;
      const before = el.scrollLeft;
      el.scrollLeft += event.deltaY;
      if (el.scrollLeft !== before) event.preventDefault();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [loaded, counts.all]);

  const closeDetail = useCallback(() => {
    stopAudio();
    setPlayingId(null);
    setSelectedId(null);
  }, []);

  // If progress is replaced while the sheet is open, close it cleanly.
  useEffect(() => {
    if (selectedId !== null && loaded && !state.words[String(selectedId)]) {
      stopAudio();
      setPlayingId(null);
      setSelectedId(null);
    }
  }, [loaded, selectedId, state.words]);

  const handlePlay = useCallback(
    async (word: WordEntry) => {
      vibrate("tap", hapticsOn);
      if (!soundOn) return;

      if (playingId === word.id) {
        stopAudio();
        setPlayingId(null);
        return;
      }

      setPlayingId(word.id);
      try {
        const result = await playWord(word, {
          onEnd: () =>
            setPlayingId((current) => (current === word.id ? null : current)),
        });
        if (!result.ok) {
          setPlayingId((current) => (current === word.id ? null : current));
        }
      } catch {
        setPlayingId((current) => (current === word.id ? null : current));
      }
    },
    [hapticsOn, playingId, soundOn],
  );

  const openDetail = useCallback(
    (id: number) => {
      vibrate("select", hapticsOn);
      stopAudio();
      setPlayingId(null);
      setSelectedId(id);
    },
    [hapticsOn],
  );

  const clearSearch = useCallback(() => {
    vibrate("tap", hapticsOn);
    setQuery("");
    searchRef.current?.focus();
  }, [hapticsOn]);

  const showAll = useCallback(() => {
    vibrate("tap", hapticsOn);
    setQuery("");
    setFilter("all");
  }, [hapticsOn]);

  const goStudy = useCallback(() => {
    vibrate("select", hapticsOn);
    onNavigate?.("today");
  }, [hapticsOn, onNavigate]);

  const selectedWord = selectedId !== null ? (getWord(selectedId) ?? null) : null;
  const selectedProgress =
    selectedId !== null ? (state.words[String(selectedId)] ?? null) : null;
  const detailOpen = Boolean(selectedWord && selectedProgress);

  const handleDetailPlay = useCallback(() => {
    if (selectedWord) void handlePlay(selectedWord);
  }, [handlePlay, selectedWord]);

  const trimmedQuery = query.trim();
  const activeFilterLabel = FILTERS.find((item) => item.key === filter)?.label ?? "All";
  const remaining = Math.max(0, words.length - visibleLimit);
  const hasMore = remaining > 0;
  const moreCount = Math.min(PAGE_SIZE, remaining);

  const subtitle =
    counts.all === 0 ? (
      "Every word you study lands here."
    ) : (
      <>
        <strong>{stats.seen}</strong> {stats.seen === 1 ? "word" : "words"} in your bank{" "}
        <span aria-hidden="true">·</span> <strong>{stats.mastered}</strong> mastered
      </>
    );

  return (
    <div className={styles.bank}>
      <header className={styles.header}>
        <div className={styles.eyebrowRow}>
          <span className="eyebrow">Your collection</span>
          <span className={styles.eyebrowRule} aria-hidden="true" />
        </div>
        <div className={styles.titleRow}>
          <h1 className={styles.title}>Word bank</h1>
          <div className={styles.deckMark} aria-hidden="true">
            <span className={cn(styles.deckCard, styles.deckCardA)} />
            <span className={cn(styles.deckCard, styles.deckCardB)} />
            <span className={cn(styles.deckCard, styles.deckCardC)}>
              <Sparkles size={13} strokeWidth={2.3} />
            </span>
          </div>
        </div>
        <p className={styles.subtitle}>
          {loaded ? (
            subtitle
          ) : (
            <span
              className={cn("skeleton", styles.subtitleSkeleton)}
              aria-hidden="true"
            />
          )}
        </p>
      </header>

      <p className={styles.srOnly} role="status" aria-live="polite">
        {!loaded
          ? "Loading your word bank."
          : counts.all === 0
            ? "Your word bank is empty."
            : `${words.length} ${words.length === 1 ? "word" : "words"} shown.`}
      </p>

      {!loaded ? <BankSkeleton /> : null}

      {loaded && counts.all === 0 ? <BankEmpty onStudy={goStudy} /> : null}

      {loaded && counts.all > 0 ? (
        <>
          <div className={styles.controls}>
            <form
              className={styles.searchForm}
              role="search"
              aria-label="Search your word bank"
              onSubmit={(event) => {
                event.preventDefault();
                searchRef.current?.blur();
              }}
            >
              <Search
                size={18}
                strokeWidth={2.2}
                className={styles.searchIcon}
                aria-hidden="true"
              />
              <input
                ref={searchRef}
                type="search"
                className={styles.searchInput}
                placeholder="Search 汉字, pinyin or English"
                aria-label="Search by Hanzi, pinyin or English"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                maxLength={60}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                enterKeyHint="search"
              />
              {query ? (
                <button
                  type="button"
                  className={styles.clearSearch}
                  onClick={clearSearch}
                  aria-label="Clear search"
                >
                  <X size={16} strokeWidth={2.5} aria-hidden="true" />
                </button>
              ) : null}
            </form>

            <div
              ref={filtersRef}
              className={styles.filters}
              role="group"
              aria-label="Filter words by mastery"
            >
              {FILTERS.map((item) => {
                const active = filter === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    className={cn(
                      styles.filterChip,
                      active && styles.filterChipActive,
                    )}
                    aria-pressed={active}
                    onClick={() => {
                      if (active) return;
                      vibrate("select", hapticsOn);
                      setFilter(item.key);
                    }}
                  >
                    <span
                      className={styles.filterDot}
                      style={{
                        background: active
                          ? ACTIVE_DOT_COLOR[item.key]
                          : DOT_COLOR[item.key],
                      }}
                      aria-hidden="true"
                    />
                    {item.label}
                    <span className={styles.filterCount}>{counts[item.key]}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className={styles.listArea}>
            {words.length === 0 ? (
              <div className={styles.noResults}>
                <div className={styles.noResultsIcon} aria-hidden="true">
                  {trimmedQuery ? (
                    <Search size={23} strokeWidth={2.2} />
                  ) : (
                    <Sparkles size={22} strokeWidth={2.1} />
                  )}
                </div>

                {trimmedQuery ? (
                  <>
                    <h2 className={styles.noResultsTitle}>No matches yet.</h2>
                    <p className={styles.noResultsCopy}>
                      Nothing {filter === "all" ? "in your bank " : `in ${activeFilterLabel} `}
                      matches <strong>&ldquo;{trimmedQuery}&rdquo;</strong>. Try a Hanzi
                      character, pinyin or an English word.
                    </p>
                    <div className={styles.noResultsActions}>
                      <button
                        type="button"
                        className={styles.solidBtn}
                        onClick={clearSearch}
                      >
                        Clear search
                      </button>
                      {filter !== "all" ? (
                        <button
                          type="button"
                          className={styles.ghostBtn}
                          onClick={showAll}
                        >
                          Show all words
                        </button>
                      ) : null}
                    </div>
                  </>
                ) : filter !== "all" ? (
                  <>
                    <h2 className={styles.noResultsTitle}>
                      {EMPTY_FILTER_TITLE[filter]}
                    </h2>
                    <p className={styles.noResultsCopy}>
                      {EMPTY_FILTER_COPY[filter]}
                    </p>
                    <div className={styles.noResultsActions}>
                      {filter === "learning" ? (
                        <>
                          <button
                            type="button"
                            className={styles.solidBtn}
                            onClick={showAll}
                          >
                            Show all words
                          </button>
                          <button
                            type="button"
                            className={styles.ghostBtn}
                            onClick={goStudy}
                          >
                            Study a card
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            className={styles.solidBtn}
                            onClick={goStudy}
                          >
                            Study a card
                            <ArrowRight size={15} strokeWidth={2.4} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className={styles.ghostBtn}
                            onClick={showAll}
                          >
                            Show all words
                          </button>
                        </>
                      )}
                    </div>
                  </>
                ) : null}
              </div>
            ) : (
              <>
                <div className={styles.groups}>
                  {groups.map((group) => {
                    const totalInLevel = totalsByLevel.get(group.level) ?? group.items.length;
                    return (
                      <section
                        key={group.level}
                        className={styles.group}
                        aria-labelledby={`bank-level-${group.level}`}
                      >
                        <div className={styles.groupHeader}>
                          <h2
                            id={`bank-level-${group.level}`}
                            className={styles.groupTitle}
                          >
                            {LEVEL_LABELS[group.level]}
                          </h2>
                          <span className={styles.groupCount}>
                            {totalInLevel} {totalInLevel === 1 ? "word" : "words"}
                          </span>
                        </div>
                        <ul className={styles.rows}>
                          {group.items.map(({ word, progress }) => (
                            <li key={word.id}>
                              <BankRow
                                word={word}
                                progress={progress}
                                mastery={getMasteryKey(progress)}
                                playing={playingId === word.id}
                                soundOn={soundOn}
                                onOpen={openDetail}
                                onPlay={handlePlay}
                              />
                            </li>
                          ))}
                        </ul>
                      </section>
                    );
                  })}
                </div>

                {hasMore ? (
                  <button
                    type="button"
                    className={styles.showMore}
                    onClick={() => {
                      vibrate("tap", hapticsOn);
                      setVisibleLimit((limit) => limit + PAGE_SIZE);
                    }}
                  >
                    <ChevronDown size={16} strokeWidth={2.4} aria-hidden="true" />
                    Show {moreCount} more {moreCount === 1 ? "word" : "words"}
                    <span className={styles.showMoreCount}>
                      {visibleLimit} of {words.length}
                    </span>
                  </button>
                ) : null}

                <div className={styles.nudge}>
                  <span className={styles.nudgeIcon} aria-hidden="true">
                    <RotateCcw size={15} strokeWidth={2.4} />
                  </span>
                  <p>
                    <strong>A retry comes back.</strong>
                    Words you miss return in about 10 minutes, then keep circling until they
                    stick.
                  </p>
                </div>
              </>
            )}
          </div>

          <WordDetailSheet
            open={detailOpen}
            word={selectedWord}
            progress={selectedProgress}
            playing={Boolean(selectedWord && playingId === selectedWord.id)}
            soundOn={soundOn}
            onClose={closeDetail}
            onPlay={handleDetailPlay}
          />
        </>
      ) : null}
    </div>
  );
}

"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ArrowRight,
  CalendarDays,
  CircleCheck,
  Flame,
  Layers,
  LibraryBig,
  RotateCcw,
  Star,
  Vibrate,
  Volume2,
  X,
} from "lucide-react";

import { CardMotif } from "@/components/CardMotif";
import { SealMark } from "@/components/Brand";
import { useKa } from "@/components/providers/KaProvider";
import { Sheet } from "@/components/Sheet";
import { cn } from "@/lib/cn";
import { vibrate } from "@/lib/haptics";
import {
  getDailyGoal,
  getDisplayStreak,
  getLevelProgress,
  getMasteryCounts,
  getRecentDays,
  getStats,
} from "@/lib/progress";
import { LEVEL_LABELS } from "@/lib/theme";
import type { TabKey } from "@/lib/types";
import { TOTAL_WORDS, VOCAB_META } from "@/lib/vocab";

import { AccountCard } from "./AccountCard";
import { BackupCard } from "./BackupCard";
import styles from "./ProfileView.module.css";

type ProfileViewProps = {
  onNavigate?: (tab: TabKey) => void;
};

const WEEK_LETTERS = ["S", "M", "T", "W", "T", "F", "S"];
const WEEK_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function parseDateKey(key: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

function weekdayLetter(key: string): string {
  const date = parseDateKey(key);
  return date ? WEEK_LETTERS[date.getDay()] : "·";
}

function weekdayLong(key: string): string {
  const date = parseDateKey(key);
  return date ? WEEK_NAMES[date.getDay()] : key;
}

function monthDayShort(key: string): string {
  const date = parseDateKey(key);
  if (!date) return key;
  return `${MONTH_NAMES[date.getMonth()].slice(0, 3)} ${date.getDate()}`;
}

function formatCount(value: number): string {
  const safe = Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
  return safe.toLocaleString("en-US");
}

function percentOf(part: number, whole: number): number {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0 || part <= 0) return 0;
  return Math.min(100, (part / whole) * 100);
}

function ProfileSkeleton() {
  return (
    <div className={styles.page} aria-busy="true" aria-label="Loading your progress">
      <header className={styles.header}>
        <div className={styles.headerTop}>
          <span className="eyebrow">Your pace</span>
        </div>
        <div className={cn("skeleton", styles.skHeading)} />
        <div className={cn("skeleton", styles.skSub)} />
      </header>

      <section className={styles.accountCard} aria-hidden="true">
        <div className={styles.skIdentity}>
          <div className={cn("skeleton", styles.skAvatar)} />
          <div className={styles.skStack}>
            <div className={cn("skeleton", styles.skTitle)} />
            <div className={cn("skeleton", styles.skText)} />
          </div>
        </div>
        <div className={styles.skForm}>
          <div className={cn("skeleton", styles.skButton)} />
          <div className={cn("skeleton", styles.skButton)} />
        </div>
      </section>

      <div className={cn("skeleton", styles.skStreak)} />
      <div className={styles.statsGrid} aria-hidden="true">
        {[0, 1, 2, 3].map((item) => (
          <div key={item} className={cn("skeleton", styles.skStat)} />
        ))}
      </div>
    </div>
  );
}

export function ProfileView({ onNavigate }: ProfileViewProps) {
  const { state, loaded, auth, sync, updateSettings, resetProgress } = useKa();

  const [now, setNow] = useState<number | null>(null);
  const [resetOpen, setResetOpen] = useState(false);

  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const closeReset = useCallback(() => setResetOpen(false), []);

  if (!loaded || now === null) {
    return <ProfileSkeleton />;
  }

  const stats = getStats(state, now);
  const displayStreak = getDisplayStreak(state, now);
  const goal = getDailyGoal(state, now);
  const week = getRecentDays(state, now, 7);
  const levels = getLevelProgress(state);
  const masteryCounts = getMasteryCounts(state);

  const hapticsOn = state.settings.haptics;
  const soundOn = state.settings.sound;

  const accuracyPct =
    stats.totalAnswered > 0 && Number.isFinite(stats.accuracy)
      ? Math.min(
          100,
          Math.max(
            0,
            Math.round((stats.accuracy <= 1 ? stats.accuracy : stats.accuracy / 100) * 100),
          ),
        )
      : null;
  const accuracyLabel = accuracyPct === null ? "—" : `${accuracyPct}%`;

  const todayKey = week.length > 0 ? week[week.length - 1].key : "";
  const todayIndex = week.length - 1;

  const headerDate = new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(new Date(now));

  const bestLabel =
    stats.bestStreak > 0
      ? `Best · ${formatCount(stats.bestStreak)} ${stats.bestStreak === 1 ? "day" : "days"}`
      : "Best · 0 days";

  const streakCaption = goal.met
    ? "Daily ten complete — today’s streak is safe."
    : displayStreak > 0
      ? `${goal.answered} of ${goal.goal} cards today · finish ten to keep the streak.`
      : goal.answered > 0
        ? `${goal.answered} of ${goal.goal} cards today · ${goal.remaining} to go.`
        : "No cards yet today. One is enough to begin.";

  const chartTotal = week.reduce((sum, day) => sum + day.answered, 0);
  const chartScaleMax = Math.max(10, ...week.map((day) => day.answered));
  const goalDays = week.filter((day) => day.goalMet).length;
  const chartSummary = `Cards answered in the last seven days: ${week
    .map((day) => `${weekdayLong(day.key)} ${day.answered}`)
    .join(", ")}.`;

  const chartHint =
    chartTotal === 0
      ? "Your first card starts the first bar."
      : goalDays === 0
        ? "Ten cards in a day turns a bar dark."
        : `${goalDays} of the last 7 days hit the daily ten.`;

  const overviewPct = percentOf(masteryCounts.all, TOTAL_WORDS);

  function handleSoundToggle() {
    vibrate("select", hapticsOn);
    updateSettings({ sound: !soundOn });
  }

  function handleHapticsToggle() {
    const next = !hapticsOn;
    vibrate("select", next || hapticsOn);
    updateSettings({ haptics: next });
  }

  function openReset() {
    vibrate("tap", hapticsOn);
    setResetOpen(true);
  }

  function confirmReset() {
    resetProgress();
    setResetOpen(false);
    vibrate("select", hapticsOn);
  }

  return (
    <>
      <div className={styles.page}>
        <header className={styles.header}>
          <div className={styles.headerTop}>
            <span className="eyebrow">Your pace</span>
            <span className={styles.dateChip}>
              <CalendarDays size={13} strokeWidth={2.2} aria-hidden="true" />
              <span>{headerDate}</span>
            </span>
          </div>
          <h1 className={styles.title}>You</h1>
          <p className={styles.subtitle}>A quiet look at how it’s going.</p>
        </header>

        <AccountCard
          ready={auth.ready}
          auth={auth}
          sync={sync}
          hapticsEnabled={hapticsOn}
        />

        <BackupCard now={now} />

        {/* ── Streak hero ─────────────────────────────────────── */}
        <section className={styles.streakCard} aria-labelledby="streak-heading">
          <CardMotif
            motif="sun"
            className={styles.streakMotif}
            color="#fff8ec"
            fill="rgba(240,93,58,0.62)"
          />
          <div className={styles.streakBody}>
            <div className={styles.streakTop}>
              <h2 id="streak-heading" className={styles.streakLabel}>
                <span className={styles.flameBadge} aria-hidden="true">
                  <Flame size={14} strokeWidth={2} fill="currentColor" />
                </span>
                <span>Current streak</span>
              </h2>
              <span className={styles.bestPill}>{bestLabel}</span>
            </div>

            <div className={styles.streakMain}>
              <span className={styles.streakNumber}>{formatCount(displayStreak)}</span>
              <span className={styles.streakUnit}>day streak</span>
            </div>

            <ol className={styles.weekStrip} aria-label="Last seven days">
              {week.map((day, index) => {
                const isToday = index === todayIndex;
                const done = day.goalMet;
                const spoken = `${weekdayLong(day.key)}, ${monthDayShort(day.key)}${isToday ? ", today" : ""}: ${day.answered} ${day.answered === 1 ? "card" : "cards"}, daily ten ${done ? "complete" : "not yet complete"}`;

                return (
                  <li
                    key={day.key}
                    className={cn(styles.weekDay, isToday && styles.weekToday)}
                  >
                    <span className={styles.srOnly}>{spoken}</span>
                    <span className={styles.weekLetter} aria-hidden="true">
                      {weekdayLetter(day.key)}
                    </span>
                    <span
                      className={cn(styles.weekCircle, done && styles.weekCircleDone)}
                      aria-hidden="true"
                    >
                      {done ? (
                        <Flame size={15} strokeWidth={1.8} fill="currentColor" />
                      ) : day.answered > 0 || isToday ? (
                        <span className={styles.dayDot} />
                      ) : null}
                    </span>
                    <span className={styles.weekCount} aria-hidden="true">
                      {day.answered > 0 ? formatCount(day.answered) : "·"}
                    </span>
                  </li>
                );
              })}
            </ol>

            <p className={cn(styles.streakCaption, goal.met && styles.captionDone)}>
              {goal.met ? (
                <CircleCheck size={14} strokeWidth={2.4} aria-hidden="true" />
              ) : (
                <span className={styles.captionDot} aria-hidden="true" />
              )}
              <span>{streakCaption}</span>
            </p>
          </div>
        </section>

        {/* ── Four quiet numbers ──────────────────────────────── */}
        <section className={styles.statsGrid} aria-label="Your numbers">
          <div className={styles.statTile}>
            <div className={styles.statTop}>
              <span
                className={cn(styles.statIcon, styles.statIconSwiped)}
                aria-hidden="true"
              >
                <Layers size={15} strokeWidth={2.2} />
              </span>
              <span className={styles.statLabel}>Cards swiped</span>
            </div>
            <span className={cn(styles.statValue, "tabular")}>
              {formatCount(stats.totalAnswered)}
            </span>
          </div>

          <div className={styles.statTile}>
            <div className={styles.statTop}>
              <span
                className={cn(styles.statIcon, styles.statIconAccuracy)}
                aria-hidden="true"
              >
                <CircleCheck size={15} strokeWidth={2.2} />
              </span>
              <span className={styles.statLabel}>Accuracy</span>
            </div>
            <span className={cn(styles.statValue, "tabular")}>{accuracyLabel}</span>
          </div>

          <div className={styles.statTile}>
            <div className={styles.statTop}>
              <span
                className={cn(styles.statIcon, styles.statIconBank)}
                aria-hidden="true"
              >
                <LibraryBig size={15} strokeWidth={2.2} />
              </span>
              <span className={styles.statLabel}>In your bank</span>
            </div>
            <span className={cn(styles.statValue, "tabular")}>
              {formatCount(stats.seen)}
            </span>
          </div>

          <div className={styles.statTile}>
            <div className={styles.statTop}>
              <span
                className={cn(styles.statIcon, styles.statIconMastered)}
                aria-hidden="true"
              >
                <Star size={15} strokeWidth={2} fill="currentColor" />
              </span>
              <span className={styles.statLabel}>Mastered</span>
            </div>
            <span
              className={cn(styles.statValue, styles.statValueMastered, "tabular")}
            >
              {formatCount(stats.mastered)}
            </span>
          </div>
        </section>

        {/* ── Last seven days ─────────────────────────────────── */}
        <section className={styles.panelCard} aria-labelledby="week-chart-title">
          <div className={styles.cardHead}>
            <h2 id="week-chart-title" className={styles.cardTitle}>
              Cards, last 7 days
            </h2>
            <span className={styles.cardMeta}>
              {formatCount(chartTotal)} {chartTotal === 1 ? "card" : "cards"}
            </span>
          </div>

          <figure className={styles.chartFigure}>
            <div className={styles.chart} role="img" aria-label={chartSummary}>
              {week.map((day, index) => {
                const isToday = day.key === todayKey && index === todayIndex;
                const height =
                  day.answered > 0
                    ? Math.max(7, Math.round((day.answered / chartScaleMax) * 84))
                    : 3;
                const tone = isToday
                  ? styles.barToday
                  : day.goalMet
                    ? styles.barGoal
                    : day.answered > 0
                      ? styles.barMuted
                      : styles.barZero;

                return (
                  <div
                    key={day.key}
                    className={cn(styles.barCol, day.answered === 0 && styles.barColZero)}
                    aria-hidden="true"
                  >
                    <span className={styles.barValue}>
                      {day.answered > 0 ? formatCount(day.answered) : "0"}
                    </span>
                    <span className={styles.barPlot}>
                      <span
                        className={cn(styles.bar, tone)}
                        style={{
                          height: `${height}px`,
                          animationDelay: `${index * 45}ms`,
                        }}
                      />
                    </span>
                    <span
                      className={cn(styles.barLabel, isToday && styles.barTodayLabel)}
                    >
                      {weekdayLetter(day.key)}
                    </span>
                  </div>
                );
              })}
            </div>

            <figcaption className={styles.chartFoot}>
              <span className={styles.chartHint}>{chartHint}</span>
              {chartTotal === 0 && onNavigate ? (
                <button
                  type="button"
                  className={styles.chartStart}
                  onClick={() => onNavigate("today")}
                >
                  <span>Start a card</span>
                  <ArrowRight size={13} strokeWidth={2.4} aria-hidden="true" />
                </button>
              ) : null}
            </figcaption>
          </figure>
        </section>

        {/* ── The whole official list ─────────────────────────── */}
        <section className={styles.panelCard} aria-labelledby="journey-title">
          <div className={styles.cardHead}>
            <h2 id="journey-title" className={styles.cardTitle}>
              HSK journey
            </h2>
            <span className={styles.cardMeta}>
              {formatCount(masteryCounts.all)} / {formatCount(TOTAL_WORDS)}
            </span>
          </div>

          <div
            className={styles.overviewTrack}
            role="progressbar"
            aria-label="Words met across all six levels"
            aria-valuemin={0}
            aria-valuemax={TOTAL_WORDS}
            aria-valuenow={masteryCounts.all}
            aria-valuetext={`${formatCount(masteryCounts.all)} of ${formatCount(TOTAL_WORDS)} words met`}
          >
            <span
              className={styles.overviewFill}
              style={{
                width: `${overviewPct}%`,
                minWidth: masteryCounts.all > 0 ? 5 : 0,
              }}
            />
          </div>

          <ul className={styles.levelList}>
            {levels.map((level) => {
              const isCurrent = state.scope === level.level;
              const levelName = LEVEL_LABELS[level.level] ?? `HSK ${level.level}`;

              return (
                <li
                  key={level.level}
                  className={cn(styles.levelRow, isCurrent && styles.levelRowCurrent)}
                >
                  <div className={styles.levelTop}>
                    <div className={styles.levelNameWrap}>
                      <span className={styles.levelName}>{levelName}</span>
                      {isCurrent ? (
                        <span className={styles.studyingPill}>Studying</span>
                      ) : null}
                    </div>
                    <span className={styles.levelCount}>
                      <strong>{formatCount(level.seen)}</strong> /{" "}
                      {formatCount(level.total)}
                    </span>
                  </div>

                  <div className={styles.levelTrack} aria-hidden="true">
                    {level.learning > 0 ? (
                      <span
                        className={cn(styles.levelSeg, styles.segLearning)}
                        style={{
                          width: `${percentOf(level.learning, level.total)}%`,
                          minWidth: 4,
                        }}
                      />
                    ) : null}
                    {level.remembered > 0 ? (
                      <span
                        className={cn(styles.levelSeg, styles.segRemembered)}
                        style={{
                          width: `${percentOf(level.remembered, level.total)}%`,
                          minWidth: 4,
                        }}
                      />
                    ) : null}
                    {level.mastered > 0 ? (
                      <span
                        className={cn(styles.levelSeg, styles.segMastered)}
                        style={{
                          width: `${percentOf(level.mastered, level.total)}%`,
                          minWidth: 4,
                        }}
                      />
                    ) : null}
                  </div>

                  {level.seen === 0 ? (
                    <p className={styles.metaEmpty}>
                      {formatCount(level.total)} words waiting
                    </p>
                  ) : (
                    <div className={styles.levelMeta}>
                      {level.mastered > 0 ? (
                        <span className={cn(styles.metaItem, styles.metaMastered)}>
                          <span className={styles.metaDot} aria-hidden="true" />
                          {formatCount(level.mastered)} mastered
                        </span>
                      ) : null}
                      {level.remembered > 0 ? (
                        <span className={cn(styles.metaItem, styles.metaRemembered)}>
                          <span className={styles.metaDot} aria-hidden="true" />
                          {formatCount(level.remembered)} remembered
                        </span>
                      ) : null}
                      {level.learning > 0 ? (
                        <span className={cn(styles.metaItem, styles.metaLearning)}>
                          <span className={styles.metaDot} aria-hidden="true" />
                          {formatCount(level.learning)} learning
                        </span>
                      ) : null}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        {/* ── Settings ────────────────────────────────────────── */}
        <section className={styles.settingsCard} aria-labelledby="settings-title">
          <div className={styles.settingsHead}>
            <h2 id="settings-title" className={styles.cardTitle}>
              Settings
            </h2>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={soundOn}
            aria-labelledby="setting-sound-name"
            aria-describedby="setting-sound-desc"
            className={styles.settingRow}
            onClick={handleSoundToggle}
          >
            <span className={styles.settingLeft}>
              <span
                className={cn(styles.settingIcon, soundOn && styles.settingIconOn)}
                aria-hidden="true"
              >
                <Volume2 size={16} strokeWidth={2.2} />
              </span>
              <span className={styles.settingText}>
                <span id="setting-sound-name" className={styles.settingName}>
                  Sound
                </span>
                <span id="setting-sound-desc" className={styles.settingDesc}>
                  Hear every word on tap
                </span>
              </span>
            </span>
            <span
              className={cn(styles.toggleTrack, soundOn && styles.toggleOn)}
              aria-hidden="true"
            >
              <span className={styles.toggleThumb} />
            </span>
          </button>

          <button
            type="button"
            role="switch"
            aria-checked={hapticsOn}
            aria-labelledby="setting-haptics-name"
            aria-describedby="setting-haptics-desc"
            className={styles.settingRow}
            onClick={handleHapticsToggle}
          >
            <span className={styles.settingLeft}>
              <span
                className={cn(styles.settingIcon, hapticsOn && styles.settingIconOn)}
                aria-hidden="true"
              >
                <Vibrate size={16} strokeWidth={2.2} />
              </span>
              <span className={styles.settingText}>
                <span id="setting-haptics-name" className={styles.settingName}>
                  Haptics
                </span>
                <span id="setting-haptics-desc" className={styles.settingDesc}>
                  Little taps and buzzes
                </span>
              </span>
            </span>
            <span
              className={cn(styles.toggleTrack, hapticsOn && styles.toggleOn)}
              aria-hidden="true"
            >
              <span className={styles.toggleThumb} />
            </span>
          </button>

          <div className={styles.resetRow}>
            <button type="button" className={styles.resetButton} onClick={openReset}>
              <RotateCcw size={14} strokeWidth={2.2} aria-hidden="true" />
              <span>Reset progress…</span>
            </button>
          </div>
        </section>

        <footer className={styles.footer}>
          <div className={styles.footerBrand}>
            <SealMark size={20} />
            <span>kǎ — one card at a time.</span>
          </div>
          <p className={styles.footerLine}>
            HSK 3.0 vocabulary · {formatCount(TOTAL_WORDS)} words · levels 1–6
          </p>
          <p className={styles.footerLine}>
            Word data:{" "}
            <a
              className={styles.footerLink}
              href={VOCAB_META.creditUrl}
              target="_blank"
              rel="noreferrer"
            >
              hsk3-vocabulary by Yujay (hanzidrill.com/open-data)
            </a>
            ,{" "}
            <a
              className={styles.footerLink}
              href={VOCAB_META.licenseUrl}
              target="_blank"
              rel="noreferrer"
            >
              CC BY 4.0
            </a>
            .
          </p>
        </footer>
      </div>

      <Sheet
        open={resetOpen}
        onClose={closeReset}
        labelledBy="reset-title"
        panelClassName={styles.resetSheet}
      >
        <button
          type="button"
          className={styles.sheetClose}
          onClick={closeReset}
          aria-label="Close reset dialog"
        >
          <X size={17} strokeWidth={2.3} aria-hidden="true" />
        </button>
        <div className={styles.sheetBody}>
          <span className={styles.sheetIcon} aria-hidden="true">
            <RotateCcw size={22} strokeWidth={2.1} />
          </span>
          <h2 id="reset-title" className={styles.sheetTitle}>
            Start fresh?
          </h2>
          <p className={styles.sheetText}>
            This clears every card in your bank, your streak and all your stats
            {auth.user ? " in your account and on this device" : " on this device"}. It
            can’t be undone.
          </p>
          <div className={styles.sheetActions}>
            <button
              type="button"
              className={cn("btn-primary", styles.sheetPrimary)}
              onClick={closeReset}
            >
              Keep my cards
            </button>
            <button type="button" className={styles.sheetDanger} onClick={confirmReset}>
              Reset everything
            </button>
          </div>
        </div>
      </Sheet>
    </>
  );
}

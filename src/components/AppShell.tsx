"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Layers, LibraryBig, UserRound } from "lucide-react";

import { BankView } from "@/components/bank/BankView";
import { unlockAudio } from "@/lib/audio";
import { CardMotif } from "@/components/CardMotif";
import { HomeExperience } from "@/components/home/HomeExperience";
import { ProfileView } from "@/components/profile/ProfileView";
import { cn } from "@/lib/cn";
import { CARD_PALETTES } from "@/lib/theme";
import type { TabKey } from "@/lib/types";

import styles from "./AppShell.module.css";

const TABS: Array<{
  key: TabKey;
  label: string;
  icon: typeof Layers;
}> = [
  { key: "today", label: "Today", icon: Layers },
  { key: "bank", label: "Bank", icon: LibraryBig },
  { key: "you", label: "You", icon: UserRound },
];

const SAMPLE_CARDS = [
  { hanzi: "爱", pinyin: "ài", meaning: "to love", level: 1, palette: CARD_PALETTES[0] },
  { hanzi: "谢谢", pinyin: "xièxie", meaning: "thank you", level: 1, palette: CARD_PALETTES[6] },
  { hanzi: "朋友", pinyin: "péngyou", meaning: "friend", level: 1, palette: CARD_PALETTES[3] },
];

export function AppShell() {
  const [tab, setTab] = useState<TabKey>("today");
  const go = (next: TabKey) => setTab(next);

  // Unlock Web Audio inside the first real touch or key press. This is what
  // lets iPhone Safari and the installed app play clips on every later tap.
  useEffect(() => {
    let done = false;
    const unlock = () => {
      if (done) return;
      done = true;
      unlockAudio();
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("touchstart", unlock, true);
      window.removeEventListener("keydown", unlock, true);
    };
    window.addEventListener("pointerdown", unlock, true);
    window.addEventListener("touchstart", unlock, true);
    window.addEventListener("keydown", unlock, true);
    return () => {
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("touchstart", unlock, true);
      window.removeEventListener("keydown", unlock, true);
    };
  }, []);

  return (
    <div className={styles.shell}>
      <aside className={styles.aside} aria-hidden="true">
        <div className={styles.asideOrbA} />
        <div className={styles.asideOrbB} />

        <div className={styles.asideInner}>
          <div className={styles.kicker}>
            <span className={styles.kickerDot} />
            HSK 1–6 · 5,400 official words
          </div>

          <h1 className={styles.heroTitle}>
            One card
            <br />
            <span className={styles.heroAccent}>at a time.</span>
          </h1>

          <p className={styles.heroLede}>
            A small, joyful way to learn Mandarin. Tap to hear it. Swipe right if you remember. We bring
            the tricky ones back until they stick.
          </p>

          <div className={styles.deck} aria-hidden="true">
            {SAMPLE_CARDS.map((card, index) => (
              <div
                key={card.hanzi}
                className={cn(styles.sample, styles[`sample${index}`])}
                style={{ background: card.palette.bg }}
              >
                <CardMotif
                  motif={card.palette.motif}
                  color={card.palette.deep}
                  fill={card.palette.accent}
                  className={styles.sampleMotif}
                />
                <span className={styles.sampleLevel}>HSK {card.level}</span>
                <span className={styles.sampleHanzi}>{card.hanzi}</span>
                <span className={styles.samplePinyin}>{card.pinyin}</span>
                <span className={styles.sampleMeaning}>{card.meaning}</span>
              </div>
            ))}
            <span className={styles.deckCaption}>
              <span className={styles.deckSpark}>✦</span> swipe · tap · remember
            </span>
          </div>

          <ul className={styles.points}>
            <li>
              <span>01</span> Real Mandarin voice on every card
            </li>
            <li>
              <span>02</span> Smart retests for words you forget
            </li>
            <li>
              <span>03</span> No XP. Just cards and a daily streak.
            </li>
          </ul>
        </div>

        <div className={styles.asideFoot}>
          <span className={styles.footSeal}>卡</span>
          <span>kǎ — a tiny HSK habit</span>
        </div>
      </aside>

      <div className={styles.device}>
        <div id="ka-frame" className={styles.frame}>
          <div className={styles.content}>
            {/* No initial={false} here: it would also suppress the mount animations of
                every motion child inside the tab (card entry, swipe exit, bursts). */}
            <AnimatePresence mode="wait">
              <motion.div
                key={tab}
                className={styles.panel}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              >
                {tab === "today" && <HomeExperience onNavigate={go} />}
                {tab === "bank" && <BankView onNavigate={go} />}
                {tab === "you" && <ProfileView onNavigate={go} />}
              </motion.div>
            </AnimatePresence>
          </div>

          <nav className={styles.dockWrap} aria-label="Primary">
            <div className={styles.dock}>
              {TABS.map(({ key, label, icon: Icon }) => {
                const active = tab === key;
                return (
                  <button
                    key={key}
                    type="button"
                    className={cn(styles.navItem, active && styles.navItemActive)}
                    aria-current={active ? "page" : undefined}
                    onClick={() => setTab(key)}
                  >
                    {active ? (
                      <motion.span
                        layoutId="ka-nav-pill"
                        className={styles.navPill}
                        transition={{ type: "spring", stiffness: 420, damping: 34 }}
                      />
                    ) : null}
                    <Icon size={17} strokeWidth={2.2} aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </nav>
        </div>
      </div>
    </div>
  );
}

import type { MasteryKey, WordEntry } from "@/lib/types";

export type Motif = "sun" | "sprout" | "wave" | "cloud" | "moon" | "arch" | "spark" | "bloom";

export type CardPalette = {
  key: string;
  name: string;
  /** Card stock color. */
  bg: string;
  /** Deep tone for stamps, dots and details on the card. */
  deep: string;
  /** Light highlight used in the motif. */
  accent: string;
  motif: Motif;
};

/** Ten tactile paper tones. Text on every card is --ink (#1c2a23). */
export const CARD_PALETTES: CardPalette[] = [
  { key: "honey", name: "Honey", bg: "#F6CE63", deep: "#B77A0B", accent: "#FFEDB5", motif: "sun" },
  { key: "mint", name: "Mint", bg: "#BDE3CE", deep: "#2F8E69", accent: "#E8F7EE", motif: "sprout" },
  { key: "peach", name: "Peach", bg: "#FFAD8C", deep: "#C95634", accent: "#FFE0D2", motif: "wave" },
  { key: "sky", name: "Sky", bg: "#B5D6F0", deep: "#3E7FB2", accent: "#E4F2FC", motif: "cloud" },
  { key: "lilac", name: "Lilac", bg: "#D8C9F2", deep: "#7758B5", accent: "#F0E9FC", motif: "moon" },
  { key: "cream", name: "Oat", bg: "#FBF0D7", deep: "#A37C33", accent: "#FFFFFF", motif: "arch" },
  { key: "coral", name: "Coral", bg: "#FF8772", deep: "#B33B26", accent: "#FFD1C6", motif: "spark" },
  { key: "sage", name: "Sage", bg: "#CDDBA7", deep: "#6F8B35", accent: "#EDF4D9", motif: "bloom" },
];

/**
 * Deterministic “vibe” per word: consecutive cards always differ, and the
 * first card (爱, id 1, level 1) lands on Honey with a sun motif.
 */
export function cardPaletteFor(word: Pick<WordEntry, "id" | "l">): CardPalette {
  const index = (word.id - 1 + (word.l - 1) * 2) % CARD_PALETTES.length;
  return CARD_PALETTES[index];
}

export const MASTERY_STYLES: Record<
  MasteryKey,
  { label: string; short: string; fg: string; bg: string; text: string; description: string }
> = {
  new: {
    label: "New",
    short: "New",
    fg: "#8A8F86",
    bg: "#ECE7DB",
    text: "#5E665F",
    description: "Not studied yet.",
  },
  learning: {
    label: "Learning",
    short: "Learning",
    fg: "#DB8A28",
    bg: "#FFE9CF",
    text: "#8C4A08",
    description: "Needs another pass. It comes back soon.",
  },
  remembered: {
    label: "Remembered",
    short: "Remembered",
    fg: "#2E9B6B",
    bg: "#D9F0E2",
    text: "#155C3F",
    description: "You got it. It will be retested in a few days.",
  },
  mastered: {
    label: "Mastered",
    short: "Mastered",
    fg: "#0E5F49",
    bg: "#C7E8DC",
    text: "#093F30",
    description: "Three correct in a row. Still checked now and then.",
  },
};

export const LEVEL_LABELS: Record<number, string> = {
  1: "HSK 1",
  2: "HSK 2",
  3: "HSK 3",
  4: "HSK 4",
  5: "HSK 5",
  6: "HSK 6",
};

import rawWords from "@/data/hsk-words.json";
import type { AppState, HskLevel, Scope, WordEntry } from "@/lib/types";

/**
 * Official HSK 3.0 vocabulary through level 6.
 * Word list: 《中文水平考试 HSK 考试大纲》 (CLEC, 2025).
 * Definitions, examples and derived fields: hsk3-vocabulary by Yujay
 * (hanzidrill.com/open-data), CC BY 4.0.
 */
export const WORDS = rawWords as WordEntry[];

export const TOTAL_WORDS = WORDS.length;

export const LEVEL_COUNTS: Record<HskLevel, number> = {
  1: 300,
  2: 200,
  3: 500,
  4: 1000,
  5: 1600,
  6: 1800,
};

export const HSK_LEVELS: HskLevel[] = [1, 2, 3, 4, 5, 6];

export const VOCAB_META = {
  edition: "HSK 3.0 (2025 syllabus, in force July 2026)",
  version: "2026.11.7",
  count: TOTAL_WORDS,
  credit: "HSK 3.0 word data: hsk3-vocabulary by Yujay (hanzidrill.com/open-data), CC BY 4.0",
  creditUrl: "https://hanzidrill.com/open-data",
  licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
} as const;

const byId = new Map<number, WordEntry>();
for (const word of WORDS) byId.set(word.id, word);

const byLevel: Record<HskLevel, WordEntry[]> = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
for (const word of WORDS) byLevel[word.l].push(word);

export function getWord(id: number): WordEntry | undefined {
  return byId.get(id);
}

export function getWordsByLevel(level: HskLevel): WordEntry[] {
  return byLevel[level];
}

/**
 * First word in official order that has never been answered inside the scope.
 * "all" walks the whole list: HSK 1 first, then HSK 2, … HSK 6.
 */
export function getFirstUnseenWordId(
  state: Pick<AppState, "words">,
  scope: Scope = "all",
): number | null {
  const list = scope === "all" ? WORDS : byLevel[scope];
  for (const word of list) {
    if (!state.words[String(word.id)]) return word.id;
  }
  return null;
}

/** Strip tone marks so "ai" finds "ài". */
export function foldPinyin(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ü/g, "v")
    .replace(/[·\s/|]/g, "")
    .toLowerCase();
}

/** Local search across hanzi, pinyin (with or without tones) and English. */
export function matchesQuery(word: WordEntry, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (word.h.includes(q)) return true;
  if (word.e.toLowerCase().includes(q)) return true;
  return foldPinyin(word.p).includes(foldPinyin(q));
}

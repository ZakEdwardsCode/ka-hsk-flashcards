#!/usr/bin/env python3
"""Build scripts/audio/pronunciation-map.json for the Kǎ voice pipeline.

Edge neural TTS reads a bare Chinese word in isolation. That is fine for most
words, but it picks the wrong reading for many polyphonic characters (只 zhī,
行 háng, 乐 yuè, ...) and reads single neutral-tone particles (的, 地, 得, 了,
着, 过, 吗, ...) like full-tone syllables. It also picks the wrong reading for
a few characters even when pypinyin's first reading agrees with the word bank
(差 chà, 倒 dào, 数 shù, ...). This script builds a small map that tells
generate_clips.py what to say for those words:

  * homophone swaps: replace a polyphonic character with a common character
    that has exactly one reading, matching the pinyin in hsk-words.json.
    Example: 音乐 -> 音月 (yuè), 银行 -> 银航 (háng), 长处 -> 常处 (cháng).
    The sounds, including the tone, stay the same; only the reading is fixed.
  * carrier phrases: for neutral-tone particles and a few readings with no
    homophone (着 zháo, 切 qiē, 得 děi, 冲 chòng, 子 zi, 头 tou, ...), speak a
    natural phrase and cut the target syllable out with Edge word boundaries.
    Example: 的 from 对的, 得 from 说得好, 着 zháo from 着急啊.

Tone-5 syllables inside normal words are left alone: Edge already reads them
with natural neutral tone in context (爸爸, 朋友, 东西 ...). Tone sandhi on 一
and 不 is left to the voice as well (一半 yíbàn, 不错 búcuò).

Run from the repo root (needs `pip install pypinyin`):
  python scripts/audio/build_pronunciation_map.py
"""
from __future__ import annotations

import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

try:
    from pypinyin import Style, pinyin
    from pypinyin.constants import PINYIN_DICT
except ImportError:  # pragma: no cover - developer tool only
    print("Install pypinyin first: pip install pypinyin", file=sys.stderr)
    raise SystemExit(1)

ROOT = Path(__file__).resolve().parents[2]
WORDS_PATH = ROOT / "src/data/hsk-words.json"
MAP_PATH = ROOT / "scripts/audio/pronunciation-map.json"

# ── Tone-mark helpers ────────────────────────────────────────────────────────

TONE_MARKS: dict[str, tuple[str, int]] = {
    "ā": ("a", 1), "á": ("a", 2), "ǎ": ("a", 3), "à": ("a", 4),
    "ē": ("e", 1), "é": ("e", 2), "ě": ("e", 3), "è": ("e", 4),
    "ī": ("i", 1), "í": ("i", 2), "ǐ": ("i", 3), "ì": ("i", 4),
    "ō": ("o", 1), "ó": ("o", 2), "ǒ": ("o", 3), "ò": ("o", 4),
    "ū": ("u", 1), "ú": ("u", 2), "ǔ": ("u", 3), "ù": ("u", 4),
    "ǖ": ("v", 1), "ǘ": ("v", 2), "ǚ": ("v", 3), "ǜ": ("v", 4), "ü": ("v", 5),
    "ń": ("n", 2), "ň": ("n", 3), "ǹ": ("n", 4),
}


def to_tone3(syllable: str) -> str:
    """'cháng' -> 'chang2', 'de' -> 'de5'."""
    syllable = syllable.strip().lower()
    for index, char in enumerate(syllable):
        if char in TONE_MARKS:
            base, tone = TONE_MARKS[char]
            return syllable[:index] + base + syllable[index + 1 :] + str(tone)
    return syllable + "5"


def letters(text: str) -> str:
    """Pinyin letters only (tone marks and separators removed)."""
    text = text.lower().replace("’", "").replace("'", "").replace("-", "").replace(" ", "")
    if "/" in text:
        text = text.split("/")[0]
    return "".join(TONE_MARKS[c][0] if c in TONE_MARKS else c for c in text)


def default_reading(char: str) -> str | None:
    """The most common reading of a character according to pypinyin."""
    value = PINYIN_DICT.get(ord(char))
    if not value:
        return None
    return to_tone3(value.split(",")[0])


def all_readings(char: str) -> set[str]:
    readings = set()
    value = PINYIN_DICT.get(ord(char))
    if value:
        readings.update(to_tone3(part) for part in value.split(","))
    try:
        for reading in pinyin(char, style=Style.TONE3, heteronym=True, neutral_tone_with_five=True)[0]:
            readings.add(reading)
    except Exception:  # noqa: BLE001 - optional extra readings
        pass
    return readings


# ── Chosen homophones ────────────────────────────────────────────────────────
# (character, wanted tone-3 reading) -> common character that has only that
# reading. These were chosen by hand from common HSK-level characters.
PICKS: dict[tuple[str, str], str] = {
    # single-character words (also usable inside compounds)
    ("只", "zhi1"): "知",
    ("长", "chang2"): "常",
    ("教", "jiao1"): "交",
    ("还", "huan2"): "环",
    ("脏", "zang1"): "赃",
    ("啊", "a1"): "阿",
    ("背", "bei1"): "杯",
    ("重", "chong2"): "虫",
    ("待", "dai1"): "呆",
    ("干", "gan1"): "肝",
    ("空", "kong4"): "控",
    ("量", "liang2"): "良",
    ("弹", "tan2"): "谈",
    ("为", "wei2"): "围",
    ("血", "xie3"): "写",
    ("种", "zhong4"): "众",
    ("唉", "ai4"): "爱",
    ("处", "chu3"): "储",
    ("当", "dang4"): "档",
    ("倒", "dao3"): "岛",
    ("行", "hang2"): "航",
    ("好", "hao4"): "耗",
    ("划", "hua2"): "滑",
    ("系", "ji4"): "记",
    ("看", "kan1"): "刊",
    ("扇", "shan1"): "山",
    ("数", "shu3"): "暑",
    ("调", "tiao2"): "条",
    ("呀", "ya1"): "压",
    ("炸", "zha2"): "闸",
    ("挣", "zheng4"): "证",
    ("盛", "cheng2"): "成",
    ("结", "jie1"): "接",
    ("尽", "jin4"): "进",
    ("卷", "juan4"): "倦",
    ("落", "la4"): "辣",
    ("露", "lou4"): "漏",
    ("铺", "pu1"): "扑",
    ("曲", "qu3"): "取",
    ("撒", "sa3"): "洒",
    ("散", "san3"): "伞",
    ("吐", "tu4"): "兔",
    ("哇", "wa1"): "挖",
    ("中", "zhong4"): "众",
    ("转", "zhuan4"): "赚",
    # compound-word readings
    ("假", "jia4"): "架",
    ("应", "ying4"): "硬",
    ("子", "zi3"): "紫",
    ("相", "xiang4"): "象",
    ("差", "cha1"): "叉",
    ("分", "fen4"): "份",
    ("都", "du1"): "督",
    ("似", "si4"): "四",
    ("兴", "xing4"): "性",
    ("乐", "yue4"): "月",
    ("的", "di4"): "第",
    ("间", "jian4"): "见",
    ("角", "jue2"): "决",
    ("强", "qiang3"): "抢",
    ("少", "shao4"): "绍",
    ("率", "shuai4"): "帅",
    ("吧", "ba1"): "巴",
    ("薄", "bo2"): "博",
    ("差", "chai1"): "拆",
    ("称", "chen4"): "衬",
    ("答", "da1"): "搭",
    ("的", "di2"): "敌",
    ("冠", "guan4"): "惯",
    ("几", "ji1"): "机",
    ("给", "ji3"): "己",
    ("觉", "jiao4"): "叫",
    ("禁", "jin1"): "金",
    ("会", "kuai4"): "快",
    ("累", "lei3"): "垒",
    ("没", "mo4"): "默",
    ("漂", "piao4"): "票",
    ("舍", "she4"): "设",
    ("踏", "ta1"): "塌",
    ("同", "tong4"): "痛",
    ("要", "yao1"): "腰",
    ("与", "yu4"): "预",
    ("晕", "yun4"): "运",
    ("载", "zai3"): "宰",
    ("仔", "zai3"): "宰",
    ("椎", "zhui1"): "追",
}

# Words whose reading needs a carrier phrase because Edge reads the bare text
# with the wrong tone/reading (neutral-tone particles and words, and 着凉):
# the target is cut out of a natural spoken phrase using Edge WordBoundary
# timings. 332 地 and 333 得 reuse the clean neutral "de" from 对的; 4486 嘛
# reuses "ma" from 可以吗.   present: part: "first" / "last" splits the word
# boundary at its energy valley.
CARRIERS: dict[int, tuple[str, dict[str, str]]] = {
    # single neutral-tone particles and readings with no plain homophone
    4: ("走吧", {"label": "吧"}),
    30: ("对的", {"label": "的"}),
    108: ("好了", {"label": "了"}),
    115: ("可以吗", {"label": "吗"}),
    124: ("孩子们", {"label": "们"}),
    144: ("为什么呢", {"label": "呢"}),
    301: ("好啊", {"label": "啊"}),
    332: ("对的", {"label": "的"}),  # 地 de — same neutral particle sound
    333: ("对的", {"label": "的"}),  # 得 de — same neutral particle sound
    351: ("去过", {"label": "过"}),
    490: ("看着办", {"label": "着", "valley_end": True}),  # 办 starts with a stop closure
    587: ("得走了", {"label": "得", "valley_end": True}),  # 走 starts with a stop closure
    990: ("孩子", {"label": "孩子", "part": "last"}),
    3147: ("木头", {"label": "木头", "part": "last"}),
    4412: ("好啦", {"label": "啦"}),
    4486: ("可以吗", {"label": "吗"}),  # 嘛 ma — same neutral particle sound
    1924: ("着急", {"label": "着急", "part": "first"}),  # 着 zháo
    2877: ("切菜", {"label": "切菜", "part": "first"}),  # 切 qiē
    3779: ("冲劲十足", {"label": "冲劲", "part": "first"}),  # 冲 chòng
    # words whose final neutral syllable Edge reads with a full tone in isolation
    450: ("在网上", {"label": "网上"}),  # 网上 at phrase end, no next-syllable bleed
    591: ("这个好地方", {"label": "地方"}),
    2213: ("她喜欢打扮", {"label": "打扮"}),
    2970: ("我舍不得", {"label": "舍不得"}),
    3649: ("打个比方", {"label": "比方"}),
    4695: ("人家都去了", {"label": "人家"}),
    132: ("你喜欢哪个", {"label": "哪个"}),
    741: ("用筷子吃饭", {"label": "筷子"}),
    # 着凉 zháoliáng — in isolation Edge reads zhuó/zhāo
    3477: ("别着凉", {"label": "着凉"}),
}

# Single-character cards where Edge picks a different reading/tone than the
# word bank even though pypinyin's first reading matches the word bank.
# Checked acoustically against single-reading homophones (2026-12).
SINGLE_OVERRIDES: dict[int, str] = {
    551: "岔",   # 差 chà (Edge reads chā)
    1141: "到",  # 倒 dào (Edge reads dǎo)
    1356: "江",  # 将 jiāng (Edge reads jiàng)
    1692: "树",  # 数 shù (Edge reads shǔ)
    2719: "亮",  # 量 liàng (Edge reads liáng)
    4934: "土",  # 吐 tǔ (Edge reads tù)
    5256: "沾",  # 粘 zhān (Edge reads nián)
    5275: "哲",  # 折 zhé (Edge reads shé)
}

# Words where an older homophone swap was harmful and Edge already reads the
# plain word correctly (verified acoustically: 4 swaps changed another tone,
# 4 neutralised a neutral syllable, 2 were identical to plain).
KEEP_PLAIN: set[int] = {
    158,   # 漂亮 piàoliang — 票亮 loses the neutral 亮
    1111,  # 答应 dāying — 搭应 loses the neutral 应
    1212,  # 父子 fùzǐ — 父紫 makes 父 fǔ
    2108,  # 长处 chángchù — 常处 makes 处 chǔ
    4066,  # 供应 gōngyìng — 供硬 makes 供 gòng
    4221,  # 给予 jǐyǔ — plain already reads jǐyǔ
    4283,  # 结实 jiēshi — 接实 loses the neutral 实
    4855,  # 踏实 tāshi — plain already reads tāshi
    5038,  # 相应 xiāngyìng — 相硬 makes 相 xiàng
    5043,  # 相声 xiàngsheng — 象声 loses the neutral 声
}

# Multi-character words whose pypinyin context reading differs from the word
# bank in a way the letter alignment below cannot see.
MULTI_OVERRIDES: dict[int, str] = {
    4323: "颈追",  # 颈椎 jǐngzhuī (not chuí)
    4371: "看四",  # 看似 kànsì (not shì)
}

# Compound words that Edge reads correctly from context and that have no
# common homophone (着急, 着火, 了解, 便宜, 挑战, 恶心, 理发, 灾难, 模样, 更换, ...)
# are left unchanged; 着凉 was wrong and now uses CARRIERS.


def main() -> int:
    words: list[dict] = json.loads(WORDS_PATH.read_text(encoding="utf-8"))
    out: dict[str, dict] = {}
    stats: Counter[str] = Counter()

    for word in words:
        wid = int(word["id"])
        hanzi: str = word["h"]
        pinyin_text: str = word["p"]

        if wid in CARRIERS:
            say, take = CARRIERS[wid]
            out[str(wid)] = {"say": say, "take": take}
            stats["carrier"] += 1
            continue

        if wid in KEEP_PLAIN:
            stats["keep_plain"] += 1
            continue

        if wid in SINGLE_OVERRIDES:
            say = SINGLE_OVERRIDES[wid]
            assert say != hanzi, wid
            out[str(wid)] = {"say": say}
            stats["single_override"] += 1
            continue

        if wid in MULTI_OVERRIDES:
            say = MULTI_OVERRIDES[wid]
            assert say != hanzi, wid
            out[str(wid)] = {"say": say}
            stats["override"] += 1
            continue

        if len(hanzi) == 1:
            if "/" in pinyin_text or hanzi in "嗯哦谁熟":
                continue
            intended = to_tone3(pinyin_text)
            if intended.endswith("5"):
                raise AssertionError(f"neutral single character {wid} {hanzi} {pinyin_text} has no carrier")
            default = default_reading(hanzi)
            if len(all_readings(hanzi)) > 1 and intended != default:
                pick = PICKS.get((hanzi, intended))
                if not pick:
                    raise AssertionError(f"no homophone for single {wid} {hanzi} {intended}")
                out[str(wid)] = {"say": pick}
                stats["single_homophone"] += 1
            continue

        # Multi-character words: align the word bank pinyin with pypinyin's
        # context-aware syllable split. Skip erhua/irregular cases.
        context = [r[0] if r else "" for r in pinyin(hanzi, style=Style.NORMAL, heteronym=False, errors="ignore")]
        raw = re.sub(r"[’'\- ]", "", pinyin_text.lower())
        if "/" in raw:
            raw = raw.split("/")[0]
        if "".join(context) != letters(pinyin_text) or len(context) != len(hanzi):
            continue
        syllables: list[str] = []
        cursor = 0
        for piece in context:
            syllables.append(to_tone3(raw[cursor : cursor + len(piece)]))
            cursor += len(piece)

        chars = list(hanzi)
        changed = False
        for index, (char, intended) in enumerate(zip(chars, syllables)):
            if intended.endswith("5") or char in "一不":
                continue
            default = default_reading(char)
            if len(all_readings(char)) > 1 and intended != default:
                pick = PICKS.get((char, intended))
                if pick:
                    chars[index] = pick
                    changed = True
                    stats["compound_homophone"] += 1
                else:
                    stats[f"kept_{char}_{intended}"] += 1
        if changed:
            say = "".join(chars)
            assert say != hanzi, (wid, hanzi)
            out[str(wid)] = {"say": say}

    # Every single character that is polyphonic with a non-default reading must
    # be covered by a carrier or a homophone.
    for word in words:
        if len(word["h"]) != 1 or "/" in word["p"] or word["h"] in "嗯哦谁熟":
            continue
        intended = to_tone3(word["p"])
        if intended.endswith("5"):
            assert int(word["id"]) in CARRIERS, (word["id"], word["h"], word["p"])
            continue
        default = default_reading(word["h"])
        if len(all_readings(word["h"])) > 1 and intended != default:
            assert str(word["id"]) in out, f"missing single {word['id']} {word['h']} {intended}"
    for wid in CARRIERS:
        assert str(wid) in out, wid

    MAP_PATH.write_text(
        json.dumps(out, ensure_ascii=False, indent=1, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    print(f"Wrote {len(out)} pronunciation entries to {MAP_PATH.relative_to(ROOT)}")
    print("Stats:", ", ".join(f"{k}={v}" for k, v in sorted(stats.items())))
    for wid in ("1", "3", "30", "302", "587", "990", "1002", "1086", "1924", "3147", "3779", "4282"):
        if wid in out:
            word = next(w for w in words if str(w["id"]) == wid)
            print(f"  {wid:>4} {word['h']} ({word['p']}) -> {out[wid]}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

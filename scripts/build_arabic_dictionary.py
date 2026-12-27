#!/usr/bin/env python3
"""Build a 10,000-entry Arabic-English dictionary from AWN4 and OEWN 2024."""

import argparse
import gzip
import json
import re
import unicodedata
import xml.etree.ElementTree as ET
from collections import defaultdict
from pathlib import Path

TARGET_ENTRIES = 10_000
ARABIC_WORD = re.compile(r"^[\u0621-\u063a\u0641-\u064a\u0671-\u06d3\u064b-\u065f\u0670]+$")
DIACRITICS = {
    "\u064b", "\u064c", "\u064d", "\u064e", "\u064f", "\u0650", "\u0651",
    "\u0652", "\u0653", "\u0654", "\u0655", "\u0656", "\u0657", "\u0658",
    "\u0659", "\u065a", "\u065b", "\u065c", "\u065d", "\u065e", "\u065f",
    "\u0670",
}
ARABIC_NORMALIZATION = str.maketrans({
    "أ": "ا",
    "إ": "ا",
    "آ": "ا",
    "ٱ": "ا",
    "ى": "ي",
})
TRANSLITERATION = {
    "ء": "ʾ", "آ": "ʾā", "أ": "ʾa", "إ": "ʾi", "ؤ": "ʾu", "ئ": "ʾi",
    "ا": "ā", "ب": "b", "ة": "a", "ت": "t", "ث": "th", "ج": "j",
    "ح": "ḥ", "خ": "kh", "د": "d", "ذ": "dh", "ر": "r", "ز": "z",
    "س": "s", "ش": "sh", "ص": "ṣ", "ض": "ḍ", "ط": "ṭ", "ظ": "ẓ",
    "ع": "ʿ", "غ": "gh", "ف": "f", "ق": "q", "ك": "k", "ل": "l",
    "م": "m", "ن": "n", "ه": "h", "و": "w", "ى": "ā", "ي": "y",
    "َ": "a", "ُ": "u", "ِ": "i", "ً": "an", "ٌ": "un", "ٍ": "in",
    "ّ": "", "ْ": "", "ٰ": "ā", "ـ": "",
}
PARTS_OF_SPEECH = {
    "n": "Nouns",
    "v": "Verbs",
    "a": "Adjectives",
    "s": "Adjectives",
    "r": "Adverbs",
}


def normalize_word(word: str) -> str:
    normalized = unicodedata.normalize("NFKC", word)
    normalized = "".join(character for character in normalized if character not in DIACRITICS)
    return normalized.translate(ARABIC_NORMALIZATION)


def transliterate(word: str) -> str:
    output = []
    for character in unicodedata.normalize("NFKC", word):
        if character in TRANSLITERATION:
            output.append(TRANSLITERATION[character])
        elif character in DIACRITICS:
            continue
    return "".join(output)


def english_definitions(path: Path) -> dict[str, str]:
    definitions = {}
    with gzip.open(path, "rb") as source:
        for _, synset in ET.iterparse(source, events=("end",)):
            if synset.tag == "Synset":
                ili = synset.get("ili")
                definition = synset.findtext("Definition", "").strip()
                if ili and definition:
                    definitions[ili] = definition
                synset.clear()
    return definitions


def arabic_synset_ilis(path: Path) -> dict[str, str]:
    ilis = {}
    with gzip.open(path, "rb") as source:
        for _, synset in ET.iterparse(source, events=("end",)):
            if synset.tag == "Synset":
                ili = synset.get("ili")
                if ili:
                    ilis[synset.get("id")] = ili
                synset.clear()
    return ilis


def build_entries(arabic_path: Path, english_path: Path) -> list[dict[str, str]]:
    en_definitions = english_definitions(english_path)
    ar_ilis = arabic_synset_ilis(arabic_path)
    candidates = defaultdict(lambda: {"forms": [], "definitions": [], "pos": "n"})

    with gzip.open(arabic_path, "rb") as source:
        for _, entry in ET.iterparse(source, events=("end",)):
            if entry.tag != "LexicalEntry":
                continue
            lemma = entry.find("Lemma")
            if lemma is None or lemma.get("script") != "Arab":
                entry.clear()
                continue
            written_form = lemma.get("writtenForm", "").strip()
            if not ARABIC_WORD.fullmatch(written_form):
                entry.clear()
                continue

            definitions = []
            for sense in entry.findall("Sense"):
                ili = ar_ilis.get(sense.get("synset"))
                definition = en_definitions.get(ili)
                if definition and definition not in definitions:
                    definitions.append(definition)
            if not definitions:
                entry.clear()
                continue

            key = normalize_word(written_form)
            candidate = candidates[key]
            candidate["forms"].append(written_form)
            candidate["definitions"].extend(
                definition for definition in definitions if definition not in candidate["definitions"]
            )
            candidate["pos"] = lemma.get("partOfSpeech", "n")
            entry.clear()

    entries = []
    for key, candidate in candidates.items():
        written_form = min(
            candidate["forms"],
            key=lambda form: (sum(character in DIACRITICS for character in form), len(form), form),
        )
        pos = candidate["pos"]
        entries.append({
            "arabic": written_form,
            "transliteration": transliterate(written_form),
            "meaning": " / ".join(candidate["definitions"][:2]),
            "category": PARTS_OF_SPEECH.get(pos, "Other"),
            "type": "Word",
            "sourceId": key,
            "senseCount": len(candidate["definitions"]),
        })

    entries.sort(key=lambda entry: (-entry["senseCount"], entry["arabic"]))
    if len(entries) < TARGET_ENTRIES:
        raise ValueError(f"Only {len(entries)} distinct Arabic entries have linked English definitions.")

    selected = entries[:TARGET_ENTRIES]
    for entry in selected:
        del entry["sourceId"]
        del entry["senseCount"]
    return selected


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--arabic", type=Path, required=True, help="Path to AWN4 awn4.xml.gz")
    parser.add_argument("--english", type=Path, required=True, help="Path to OEWN 2024 english-wordnet-2024.xml.gz")
    parser.add_argument("--output", type=Path, default=Path("data/arabic-words-10000.json"))
    args = parser.parse_args()

    entries = build_entries(args.arabic, args.english)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(
        json.dumps(entries, ensure_ascii=False, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )
    print(f"Wrote {len(entries):,} Arabic dictionary entries to {args.output}")


if __name__ == "__main__":
    main()

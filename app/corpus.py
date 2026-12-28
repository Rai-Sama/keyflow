import hashlib
import json
import os
import random
import re
import urllib.request
import urllib.error
from typing import Any, Dict, List, Optional, Tuple

from app import database as db

DATA_DIR = os.path.join(os.path.dirname(__file__), "data")
CORPORA_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), "corpora")

PROSE_FILE = os.path.join(DATA_DIR, "prose_corpus.txt")
DEV_FILE = os.path.join(DATA_DIR, "dev_corpus.txt")

# Natural numeric & special-character enrichments when user toggles them on
NUMBER_INSERTS = [
    "in 1984", "about 42 percent", "nearly 1,250 meters", "around 7:30",
    "for 18 months", "over 360 days", "between 15 and 24", "roughly 98.6 degrees",
    "across 12 regions", "by 2030", "at 640 kilometers", "nearly 3.5 million",
    "under 45 minutes", "within 90 seconds", "across 8 chapters", "at 108 beats",
]

SPECIAL_WRAPPERS = [
    lambda w: f'"{w}"',
    lambda w: f"({w})",
    lambda w: f"{w} —",
    lambda w: f"{w};",
    lambda w: f"{w}:",
    lambda w: f"[{w}]",
    lambda w: f"'{w}'",
]

SPECIAL_TOKENS = ["&", "%", "$", "/", "#", "@", "~", "+", "="]


def _hash_text(text: str) -> str:
    return hashlib.sha1(text.strip().encode("utf-8")).hexdigest()[:16]


def _clean_whitespace(text: str) -> str:
    text = text.replace("‘", "'").replace("’", "'")
    text = text.replace("“", '"').replace("”", '"')
    text = text.replace("—", " - ").replace("–", "-")
    text = text.replace("…", "...")
    text = re.sub(r"[^\x20-\x7E\n]", " ", text)
    text = re.sub(r"[ \t]+", " ", text)
    return text.strip()


def _split_into_sentences(raw_text: str) -> List[str]:
    text = _clean_whitespace(raw_text)
    if not text:
        return []
    # Split paragraphs then sentences
    paragraphs = re.split(r"\n\s*\n", text)
    results: List[str] = []
    for para in paragraphs:
        para_single = re.sub(r"\s+", " ", para).strip()
        if not para_single:
            continue
        # Split on sentence boundaries while keeping punctuation
        parts = re.split(r'(?<=[.!?])\s+(?=[A-Z"\'(\[])', para_single)
        buf = ""
        for p in parts:
            p = p.strip()
            if not p:
                continue
            # Filter out header/TOC noise
            if len(p) < 25:
                buf = (buf + " " + p).strip() if buf else p
                continue
            if buf:
                p = buf + " " + p
                buf = ""
            # Keep natural typing-friendly sentence lengths
            if 35 <= len(p) <= 280:
                results.append(p)
            elif len(p) > 280:
                # Soft-wrap long sentences at commas/semicolons
                chunks = re.split(r"(?<=[,;:])\s+", p)
                cur = ""
                for ch in chunks:
                    if len(cur) + len(ch) + 1 <= 220:
                        cur = (cur + " " + ch).strip() if cur else ch
                    else:
                        if len(cur) >= 35:
                            results.append(cur)
                        cur = ch
                if len(cur) >= 35:
                    results.append(cur)
        if len(buf) >= 35:
            results.append(buf)
    return results


class CorpusManager:
    def __init__(self) -> None:
        db.init_db()
        self.prose_sentences: List[Tuple[str, str]] = []  # (hash, text)
        self.dev_snippets: List[Tuple[str, str]] = []
        self.custom_sources: List[Dict[str, Any]] = []
        self.reload()

    def reload(self) -> Dict[str, Any]:
        prose_seen = set()
        self.prose_sentences = []
        self.custom_sources = []

        # 1. Bundled prose
        if os.path.exists(PROSE_FILE):
            with open(PROSE_FILE, "r", encoding="utf-8", errors="ignore") as f:
                sents = _split_into_sentences(f.read())
                for s in sents:
                    h = _hash_text(s)
                    if h not in prose_seen:
                        prose_seen.add(h)
                        self.prose_sentences.append((h, s))
                self.custom_sources.append({"name": "Bundled Prose", "sentences": len(sents), "type": "bundled"})

        # 2. User corpora/*.txt and *.md
        if os.path.isdir(CORPORA_DIR):
            for fname in sorted(os.listdir(CORPORA_DIR)):
                if fname.lower() == "readme.txt":
                    continue
                if not fname.lower().endswith((".txt", ".md")):
                    continue
                fpath = os.path.join(CORPORA_DIR, fname)
                if not os.path.isfile(fpath):
                    continue
                try:
                    with open(fpath, "r", encoding="utf-8", errors="ignore") as f:
                        raw = f.read()
                    # Strip markdown syntax lightly if .md
                    if fname.lower().endswith(".md"):
                        raw = re.sub(r"```.*?```", " ", raw, flags=re.DOTALL)
                        raw = re.sub(r"[#*_>`]+", " ", raw)
                    sents = _split_into_sentences(raw)
                    added = 0
                    for s in sents:
                        h = _hash_text(s)
                        if h not in prose_seen:
                            prose_seen.add(h)
                            self.prose_sentences.append((h, s))
                            added += 1
                    self.custom_sources.append({"name": fname, "sentences": added, "type": "custom"})
                except OSError:
                    continue

        # 3. Bundled dev snippets
        dev_seen = set()
        self.dev_snippets = []
        if os.path.exists(DEV_FILE):
            with open(DEV_FILE, "r", encoding="utf-8", errors="ignore") as f:
                for line in f:
                    s = _clean_whitespace(line)
                    if len(s) >= 20:
                        h = _hash_text(s)
                        if h not in dev_seen:
                            dev_seen.add(h)
                            self.dev_snippets.append((h, s))

        return self.stats()

    def stats(self) -> Dict[str, Any]:
        seen = db.get_seen_hashes()
        total_prose = len(self.prose_sentences)
        seen_prose = sum(1 for h, _ in self.prose_sentences if h in seen)
        return {
            "prose_sentences": total_prose,
            "dev_snippets": len(self.dev_snippets),
            "seen_count": seen_prose,
            "unseen_prose": max(0, total_prose - seen_prose),
            "sources": self.custom_sources,
        }

    def _transform_sentence(
        self,
        sentence: str,
        uppercase: bool,
        punctuation: bool,
        numbers: bool,
        special: bool,
        developer: bool,
    ) -> str:
        text = sentence
        if developer:
            # Developer snippets keep their natural symbols/case unless uppercase explicitly off
            if not uppercase:
                text = text.lower()
            return text

        # Prose transformations
        if numbers and not re.search(r"\d", text):
            words = text.split(" ")
            if len(words) > 6:
                insert_pos = random.randint(2, min(len(words) - 2, 10))
                phrase = random.choice(NUMBER_INSERTS)
                words.insert(insert_pos, phrase)
                text = " ".join(words)

        if special:
            words = text.split(" ")
            if len(words) > 5:
                idx = random.randint(1, len(words) - 2)
                w_clean = re.sub(r"[^a-zA-Z0-9]", "", words[idx])
                if len(w_clean) >= 3:
                    wrapper = random.choice(SPECIAL_WRAPPERS)
                    words[idx] = wrapper(w_clean)
                if random.random() < 0.45:
                    tok = random.choice(SPECIAL_TOKENS)
                    pos = random.randint(2, len(words) - 1)
                    if tok in ("&", "/", "+", "="):
                        words.insert(pos, tok)
                    else:
                        words[pos] = f"{tok}{words[pos]}"
                text = " ".join(words)

        if not punctuation and not special:
            text = re.sub(r"[^a-zA-Z0-9\s]", "", text)
            text = re.sub(r"\s+", " ", text).strip()

        if not uppercase:
            text = text.lower()

        return text

    def generate_text(
        self,
        count: int = 4,
        uppercase: bool = True,
        punctuation: bool = True,
        numbers: bool = False,
        special: bool = False,
        developer: bool = False,
    ) -> Dict[str, Any]:
        pool = self.dev_snippets if developer else self.prose_sentences
        if not pool:
            return {"text": "No corpus sentences loaded. Add text files to the corpora folder.", "sentences_used": 0}

        seen = db.get_seen_hashes()
        unseen = [(h, s) for h, s in pool if h not in seen]

        # If pool is nearly exhausted, reset seen history for fresh rotation
        if len(unseen) < count:
            # Sort by oldest last_seen so least-recently-used appear first
            pool_sorted = sorted(pool, key=lambda item: seen.get(item[0], 0))
            candidates = pool_sorted[: max(count * 3, 12)]
            random.shuffle(candidates)
            picked = candidates[:count]
        else:
            picked = random.sample(unseen, min(count, len(unseen)))

        db.mark_seen_hashes([h for h, _ in picked])
        transformed = [
            self._transform_sentence(s, uppercase, punctuation, numbers, special, developer)
            for _, s in picked
        ]
        return {
            "text": " ".join(transformed),
            "sentences_used": len(transformed),
            "pool_size": len(pool),
            "remaining_unseen": max(0, len(unseen) - len(picked)),
        }

    def generate_targeted_drill(
        self,
        target_chars: List[str],
        target_bigrams: List[str],
        count: int = 4,
        developer: bool = False,
        uppercase: bool = True,
        punctuation: bool = True,
    ) -> Dict[str, Any]:
        pool = self.dev_snippets if developer else self.prose_sentences
        if not pool:
            return {"text": "", "matched_targets": [], "source": "corpus"}

        # If no explicit targets yet, fall back to common tricky letters
        chars_lower = [c.lower() for c in target_chars if len(c) == 1]
        bigrams_lower = [b.lower() for b in target_bigrams if len(b) == 2]
        if not chars_lower and not bigrams_lower:
            chars_lower = ["q", "z", "x", "p", "b", "v", "k"]

        seen = db.get_seen_hashes()
        scored: List[Tuple[float, str, str]] = []

        for h, s in pool:
            sl = s.lower()
            length = max(len(sl), 1)
            char_hits = sum(sl.count(c) for c in chars_lower)
            bigram_hits = sum(sl.count(bg) for bg in bigrams_lower)
            density = ((char_hits * 1.5) + (bigram_hits * 4.0)) / (length / 20.0)
            # Small recency penalty so we don't repeat the exact same sentence every drill
            recency_penalty = 0.65 if h in seen else 1.0
            jitter = random.uniform(0.92, 1.08)
            final_score = density * recency_penalty * jitter
            scored.append((final_score, h, s))

        scored.sort(key=lambda x: x[0], reverse=True)
        top_slice = scored[: max(count * 4, 16)]
        picked = random.sample(top_slice, min(count, len(top_slice)))

        db.mark_seen_hashes([h for _, h, _ in picked])
        transformed = [
            self._transform_sentence(s, uppercase, punctuation, False, False, developer)
            for _, _, s in picked
        ]
        return {
            "text": " ".join(transformed),
            "source": "corpus",
            "target_chars": chars_lower,
            "target_bigrams": bigrams_lower,
        }

    def generate_ollama_drill(
        self,
        target_chars: List[str],
        target_bigrams: List[str],
        model: str = "qwen2.5-coder:7b",
        developer: bool = False,
    ) -> Dict[str, Any]:
        targets_desc = ", ".join(target_chars[:8]) if target_chars else "p, q, z, x, v"
        bigrams_desc = ", ".join(target_bigrams[:6]) if target_bigrams else "qu, th, pr"
        style = (
            "realistic clean Python/SQL/JavaScript code lines (plain ASCII, single-line statements separated by spaces)"
            if developer
            else "one natural, engaging English paragraph of 3 to 4 complete sentences (plain ASCII, no bullet points, no markdown)"
        )
        prompt = (
            f"Write {style} for typing practice. "
            f"Naturally include a high frequency of these target characters: [{targets_desc}] "
            f"and these letter pairs: [{bigrams_desc}]. "
            f"Output ONLY the practice text itself, with no preamble or explanation."
        )
        body = json.dumps(
            {
                "model": model,
                "prompt": prompt,
                "stream": False,
                "options": {"temperature": 0.75, "num_predict": 160},
            }
        ).encode("utf-8")

        req = urllib.request.Request(
            "http://127.0.0.1:11434/api/generate",
            data=body,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=18) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                raw_text = _clean_whitespace(data.get("response", ""))
                raw_text = re.sub(r"\s+", " ", raw_text).strip()
                if len(raw_text) >= 40:
                    return {
                        "text": raw_text,
                        "source": f"ollama:{model}",
                        "target_chars": target_chars,
                        "target_bigrams": target_bigrams,
                    }
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError) as exc:
            fallback = self.generate_targeted_drill(
                target_chars=target_chars,
                target_bigrams=target_bigrams,
                count=4,
                developer=developer,
            )
            fallback["ollama_error"] = f"Local Ollama unavailable ({exc.__class__.__name__}); used offline corpus instead."
            return fallback

        return self.generate_targeted_drill(
            target_chars=target_chars,
            target_bigrams=target_bigrams,
            count=4,
            developer=developer,
        )


corpus_manager = CorpusManager()

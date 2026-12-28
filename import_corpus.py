#!/usr/bin/env python3
"""
Expand Keyflow's offline corpus with local text/markdown files or free Project Gutenberg classics.

Usage:
    python3 import_corpus.py --gutenberg
    python3 import_corpus.py --file /path/to/book.txt
"""
import argparse
import os
import shutil
import sys
import urllib.request

CORPORA_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "corpora")

GUTENBERG_BOOKS = {
    "sherlock_holmes.txt": "https://www.gutenberg.org/cache/epub/1661/pg1661.txt",
    "time_machine.txt": "https://www.gutenberg.org/cache/epub/35/pg35.txt",
    "meditations.txt": "https://www.gutenberg.org/cache/epub/2680/pg2680.txt",
    "around_the_world_80_days.txt": "https://www.gutenberg.org/cache/epub/103/pg103.txt",
}


def strip_gutenberg_boilerplate(text: str) -> str:
    start_marker = "*** START OF THE PROJECT GUTENBERG EBOOK"
    end_marker = "*** END OF THE PROJECT GUTENBERG EBOOK"
    s_idx = text.find(start_marker)
    if s_idx != -1:
        newline_idx = text.find("\n", s_idx)
        text = text[newline_idx + 1 :] if newline_idx != -1 else text
    e_idx = text.find(end_marker)
    if e_idx != -1:
        text = text[:e_idx]
    return text.strip()


def download_gutenberg() -> None:
    os.makedirs(CORPORA_DIR, exist_ok=True)
    for fname, url in GUTENBERG_BOOKS.items():
        dest = os.path.join(CORPORA_DIR, fname)
        if os.path.exists(dest):
            print(f"[skip] {fname} already exists.")
            continue
        print(f"[fetch] Downloading {fname} ...")
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "KeyflowCorpusFetcher/1.0"})
            with urllib.request.urlopen(req, timeout=20) as resp:
                raw = resp.read().decode("utf-8", errors="ignore")
            cleaned = strip_gutenberg_boilerplate(raw)
            with open(dest, "w", encoding="utf-8") as f:
                f.write(cleaned)
            print(f"[ok] Saved {fname} ({len(cleaned):,} chars)")
        except Exception as exc:
            print(f"[err] Failed to download {fname}: {exc}")


def import_local_file(path: str) -> None:
    if not os.path.isfile(path):
        print(f"[err] File not found: {path}")
        sys.exit(1)
    os.makedirs(CORPORA_DIR, exist_ok=True)
    dest = os.path.join(CORPORA_DIR, os.path.basename(path))
    shutil.copy2(path, dest)
    print(f"[ok] Copied {path} -> {dest}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Keyflow offline corpus expander")
    parser.add_argument("--gutenberg", action="store_true", help="Download 4 classic public-domain books (~15,000+ sentences)")
    parser.add_argument("--file", type=str, help="Copy a local .txt or .md file into corpora/")
    args = parser.parse_args()

    if not args.gutenberg and not args.file:
        parser.print_help()
        return

    if args.gutenberg:
        download_gutenberg()
    if args.file:
        import_local_file(args.file)

    print("Done! Restart Keyflow or click 'Reload Corpus' in the UI to index the new sentences.")


if __name__ == "__main__":
    main()

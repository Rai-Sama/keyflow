# Keyflow — Local Typing Studio for Linux

A fast, 100% offline-first typing practice app built with **FastAPI + SQLite + Vanilla JS/CSS**. Designed for low eye strain, zero-lag keystroke response, and actionable mistake/backtrack analytics.

## Quick Start (Linux Mint / Ubuntu)

```bash
unzip keyflow.zip
cd keyflow
chmod +x start.sh
./start.sh
```

`start.sh` automatically creates a `.venv`, installs the lightweight dependencies (`fastapi`, `uvicorn`, `pydantic`), starts the local server on `http://127.0.0.1:8765`, and opens it in a clean app window (Brave/Chrome/Chromium `--app` mode, or your default browser).

## Features

1. **Infinite Flow Mode**: Streams sensible, well-edited paragraphs infinitely with real-time Net WPM, Raw WPM, Accuracy, and Backtracks. Silently syncs keystroke telemetry to SQLite every 50 keystrokes.
2. **Timed Mode (`15s` / `30s` / `60s` / `120s`)**: Infinite text during the countdown, post-run breakdown card (including consistency & most-missed keys), and automatic session logging for historical WPM trends.
3. **Text Toggles (on both Infinite & Timed)**:
   - `Uppercase`, `Punctuation`, `Numbers`, `Special Characters`
   - Separate **`Developer`** toggle for realistic code idioms, SQL, Bash, CLI flags, brackets, and operators.
4. **Insights & Trends Page**:
   - Interactive 100% offline SVG WPM & Accuracy trend chart with mode/duration filters.
   - Interactive **QWERTY Keyboard Heatmap** (Composite Problem Score, Error %, Latency ms, Backtracks).
   - Top Problem Keys, Slowest Bigrams, Top Confusion Pairs (`Expected → Typed`), and Session History.
5. **Problem Areas Drill Page**:
   - Ranks real sentences from your corpus by density of your slowest/most-mistyped keys & bigrams (with optional target highlighting).
   - **Optional Local Ollama toggle**: Calls `http://127.0.0.1:11434/api/generate` if you want bespoke AI-generated paragraphs targeting specific keys, with automatic offline corpus fallback.
6. **Themes**: Switch between **Twilight Slate** (soft muted dark) and **Soft Parchment** (warm low-glare light).

## Expanding Your Offline Corpus (Zero Repetition)

Keyflow tracks seen sentences in SQLite so you cycle through the entire pool before anything repeats. To expand from the bundled starter corpus to **15,000+ unique sentences**:

```bash
# Download 4 classic public-domain books into corpora/
python3 import_corpus.py --gutenberg

# Or import any local .txt or .md file (articles, notes, ebooks)
python3 import_corpus.py --file ~/Documents/my_book.txt
```

You can also drop any `.txt` or `.md` files directly into `keyflow/corpora/` and click **Corpus → Reload Corpora Folder** in the top bar.

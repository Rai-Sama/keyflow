/* High-precision, zero-lag typing engine with smooth caret, infinite buffer, and keystroke telemetry */

class TypingEngine {
  constructor(config) {
    this.mode = config.mode; // 'infinite' | 'timed' | 'drill'
    this.cardEl = document.getElementById(config.cardId);
    this.viewportEl = document.getElementById(config.viewportId);
    this.textEl = document.getElementById(config.textId);
    this.caretEl = document.getElementById(config.caretId);
    this.fetchTextFn = config.fetchTextFn;
    this.onUpdateHud = config.onUpdateHud || (() => {});
    this.onComplete = config.onComplete || null;

    this.timeLimitSec = config.timeLimitSec || 0;
    this.options = {
      uppercase: true,
      punctuation: true,
      numbers: false,
      special: false,
      developer: false,
    };

    this.highlightTargets = new Set();
    this.highlightEnabled = false;

    this.chars = [];       // array of target characters
    this.spans = [];       // matching DOM spans
    this.states = [];      // 0 = untyped, 1 = correct, 2 = incorrect, 3 = corrected
    this.hadErrorAt = [];  // bool: whether index ever had a mistake before backtracking

    this.cursor = 0;
    this.started = false;
    this.finished = false;
    this.startTimeMs = 0;
    this.lastKeyTimeMs = 0;
    this.timerInterval = null;
    this.isFetchingMore = false;

    // Live counters
    this.totalKeystrokes = 0;
    this.mistakes = 0;
    this.backspaces = 0;
    this.correctedMistakes = 0;
    this.wpmSamples = [];
    this.lastSampleSec = 0;

    // Pending telemetry batch (flushed periodically or on session end)
    this.pendingTelemetry = this._emptyTelemetry();
    this.unsyncedKeys = 0;

    // Run-local mistakes for post-session summary
    this.runCharMistakes = {};

    this._bindEvents();
  }

  _emptyTelemetry() {
    return {
      char_stats: {},
      bigram_stats: {},
      confusion_pairs: {},
    };
  }

  _bindEvents() {
    this.cardEl.addEventListener("click", () => this.focus());
    this.cardEl.addEventListener("focus", () => this.cardEl.classList.add("focused"));
    this.cardEl.addEventListener("blur", () => {
      this.cardEl.classList.remove("focused");
      document.body.classList.remove("focus-typing");
    });

    window.addEventListener("resize", () => {
      if (window.Keyflow.activePage === this.mode) {
        this._updateCaretAndScroll();
      }
    });
  }

  focus() {
    if (!this.finished) {
      this.cardEl.focus({ preventScroll: true });
      this._updateCaretAndScroll();
    }
  }

  async reset(customText = null) {
    await this.flushTelemetry();
    this._stopTimer();

    this.chars = [];
    this.spans = [];
    this.states = [];
    this.hadErrorAt = [];
    this.cursor = 0;
    this.started = false;
    this.finished = false;
    this.startTimeMs = 0;
    this.lastKeyTimeMs = 0;
    this.totalKeystrokes = 0;
    this.mistakes = 0;
    this.backspaces = 0;
    this.correctedMistakes = 0;
    this.wpmSamples = [];
    this.lastSampleSec = 0;
    this.runCharMistakes = {};
    this.textEl.innerHTML = "";
    this.textEl.style.transform = "translateY(0px)";
    this.cardEl.classList.remove("typing-active");
    document.body.classList.remove("focus-typing");

    const initialText = customText !== null ? customText : await this.fetchTextFn(5);
    this.appendText(initialText);
    this._updateCaretAndScroll();
    this._emitHud();
  }

  appendText(newText) {
    if (!newText || !newText.trim()) return;
    const prefix = this.chars.length > 0 ? " " : "";
    const full = prefix + newText.trim();
    const frag = document.createDocumentFragment();

    for (let i = 0; i < full.length; i++) {
      const ch = full[i];
      const span = document.createElement("span");
      span.className = "ch";
      if (this.highlightEnabled && this.highlightTargets.has(ch.toLowerCase())) {
        span.classList.add("target-hl");
      }
      span.textContent = ch;
      frag.appendChild(span);
      this.chars.push(ch);
      this.spans.push(span);
      this.states.push(0);
      this.hadErrorAt.push(false);
    }
    this.textEl.appendChild(frag);
  }

  async _ensureBufferAhead() {
    if (this.isFetchingMore || this.finished) return;
    const remaining = this.chars.length - this.cursor;
    if (remaining < 180) {
      this.isFetchingMore = true;
      try {
        const more = await this.fetchTextFn(4);
        if (more && !this.finished) {
          this.appendText(more);
        }
      } catch (err) {
        console.error("Failed to fetch more text:", err);
      } finally {
        this.isFetchingMore = false;
      }
    }
  }

  handleKeyDown(e) {
    if (this.finished) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    // Ignore when typing inside an input/textarea
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;

    if (e.key === "Escape") {
      e.preventDefault();
      this.reset();
      return;
    }

    if (e.key === "Backspace") {
      e.preventDefault();
      this._handleBackspace();
      return;
    }

    if (e.key.length === 1) {
      e.preventDefault();
      this._handleCharInput(e.key);
    }
  }

  _startIfNeeded(now) {
    if (!this.started) {
      this.started = true;
      this.startTimeMs = now;
      this.lastKeyTimeMs = now;
      this.cardEl.classList.add("typing-active");
      this._startTimer();
    }
    if (window.Keyflow.settings.focusDim) {
      document.body.classList.add("focus-typing");
    }
  }

  _handleCharInput(typed) {
    if (this.cursor >= this.chars.length) return;
    const now = performance.now();
    this._startIfNeeded(now);

    const expected = this.chars[this.cursor];
    const latency = Math.min(Math.max(now - this.lastKeyTimeMs, 15), 2000);
    const validLatency = this.totalKeystrokes > 0 && latency < 1800;
    this.lastKeyTimeMs = now;
    this.totalKeystrokes++;

    const isCorrect = typed === expected;
    const span = this.spans[this.cursor];

    if (isCorrect) {
      if (this.hadErrorAt[this.cursor]) {
        this.states[this.cursor] = 3;
        span.className = "ch corrected" + (this._isTargetChar(expected) ? " target-hl" : "");
        this.correctedMistakes++;
      } else {
        this.states[this.cursor] = 1;
        span.className = "ch correct" + (this._isTargetChar(expected) ? " target-hl" : "");
      }
    } else {
      this.states[this.cursor] = 2;
      this.hadErrorAt[this.cursor] = true;
      this.mistakes++;
      span.className = "ch incorrect";
      this._shakeCaret();

      // Track run-local & global confusion
      this.runCharMistakes[expected] = (this.runCharMistakes[expected] || 0) + 1;
      const pairKey = `${expected}|||${typed}`;
      this.pendingTelemetry.confusion_pairs[pairKey] =
        (this.pendingTelemetry.confusion_pairs[pairKey] || 0) + 1;
    }

    // Record char telemetry
    this._recordCharStat(expected, isCorrect, validLatency ? latency : null, false);

    // Record bigram telemetry
    if (this.cursor > 0) {
      const prevChar = this.chars[this.cursor - 1];
      const bg = prevChar + expected;
      this._recordBigramStat(bg, isCorrect, validLatency ? latency : null);
    }

    this.cursor++;
    this.unsyncedKeys++;

    this._updateCaretAndScroll();
    this._emitHud();
    this._ensureBufferAhead();

    // Auto-flush telemetry in infinite / drill mode every 50 keystrokes
    if ((this.mode === "infinite" || this.mode === "drill") && this.unsyncedKeys >= 50) {
      this.flushTelemetry();
    }
  }

  _handleBackspace() {
    if (this.cursor <= 0) return;

    // Strict backspace: do not cross back over a completed space
    if (window.Keyflow.settings.strictBackspace) {
      const prevIdx = this.cursor - 1;
      if (this.chars[prevIdx] === " " && this.states[prevIdx] === 1) {
        return;
      }
    }

    this.cursor--;
    this.backspaces++;
    const targetChar = this.chars[this.cursor];
    this._recordCharStat(targetChar, false, null, true);

    this.states[this.cursor] = 0;
    const span = this.spans[this.cursor];
    span.className = "ch" + (this._isTargetChar(targetChar) ? " target-hl" : "");

    this._updateCaretAndScroll();
    this._emitHud();
  }

  _isTargetChar(ch) {
    return this.highlightEnabled && this.highlightTargets.has(ch.toLowerCase());
  }

  _recordCharStat(ch, isCorrect, latencyMs, isBackspace) {
    const map = this.pendingTelemetry.char_stats;
    if (!map[ch]) {
      map[ch] = { hits: 0, misses: 0, backspaces: 0, total_latency_ms: 0, latency_count: 0 };
    }
    if (isBackspace) {
      map[ch].backspaces += 1;
      return;
    }
    if (isCorrect) map[ch].hits += 1;
    else map[ch].misses += 1;
    if (latencyMs !== null) {
      map[ch].total_latency_ms += latencyMs;
      map[ch].latency_count += 1;
    }
  }

  _recordBigramStat(bg, isCorrect, latencyMs) {
    const map = this.pendingTelemetry.bigram_stats;
    if (!map[bg]) {
      map[bg] = { hits: 0, misses: 0, total_latency_ms: 0, latency_count: 0 };
    }
    if (isCorrect) map[bg].hits += 1;
    else map[bg].misses += 1;
    if (latencyMs !== null) {
      map[bg].total_latency_ms += latencyMs;
      map[bg].latency_count += 1;
    }
  }

  _shakeCaret() {
    this.caretEl.classList.add("shake");
    clearTimeout(this._shakeTimer);
    this._shakeTimer = setTimeout(() => this.caretEl.classList.remove("shake"), 130);
  }

  _updateCaretAndScroll() {
    const targetSpan = this.spans[this.cursor] || this.spans[this.spans.length - 1];
    if (!targetSpan) return;

    const lineHeight = parseFloat(getComputedStyle(this.textEl).lineHeight) || 54;
    const spanTop = targetSpan.offsetTop;
    const spanLeft =
      this.cursor < this.spans.length
        ? targetSpan.offsetLeft
        : targetSpan.offsetLeft + targetSpan.offsetWidth;

    // Keep active line on row 1 (middle of 3-line viewport) once user passes line 1
    const currentLine = Math.floor(spanTop / lineHeight);
    const scrollLines = Math.max(0, currentLine - 1);
    const scrollOffset = scrollLines * lineHeight;
    this.textEl.style.transform = `translateY(-${scrollOffset}px)`;

    const caretY = spanTop - scrollOffset + (lineHeight - 31) / 2;
    this.caretEl.style.transform = `translate3d(${spanLeft}px, ${caretY}px, 0)`;
  }

  _startTimer() {
    this._stopTimer();
    this.timerInterval = setInterval(() => {
      if (!this.started || this.finished) return;
      const elapsedSec = (performance.now() - this.startTimeMs) / 1000;

      // Sample WPM every 2 seconds for consistency calculation
      if (elapsedSec - this.lastSampleSec >= 2) {
        this.lastSampleSec = elapsedSec;
        const stats = this.computeStats();
        this.wpmSamples.push(stats.netWpm);
      }

      if (this.mode === "timed" && elapsedSec >= this.timeLimitSec) {
        this._finishTimedRun();
        return;
      }
      this._emitHud();
    }, 100);
  }

  _stopTimer() {
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
  }

  computeStats() {
    const elapsedSec = this.started ? Math.max((performance.now() - this.startTimeMs) / 1000, 0.2) : 0;
    const elapsedMin = elapsedSec / 60;

    let correctCount = 0;
    let currentUncorrected = 0;
    for (let i = 0; i < this.cursor; i++) {
      if (this.states[i] === 1 || this.states[i] === 3) correctCount++;
      else if (this.states[i] === 2) currentUncorrected++;
    }

    const rawWpm = elapsedMin > 0 ? Math.round((this.totalKeystrokes / 5) / elapsedMin) : 0;
    const netWpm = elapsedMin > 0 ? Math.max(0, Math.round(((correctCount - currentUncorrected) / 5) / elapsedMin)) : 0;
    const accuracy =
      this.totalKeystrokes > 0
        ? Math.max(0, Math.min(100, ((this.totalKeystrokes - this.mistakes) / this.totalKeystrokes) * 100))
        : 100;

    // Consistency (100 - CV%)
    let consistency = 100;
    if (this.wpmSamples.length >= 2) {
      const mean = this.wpmSamples.reduce((a, b) => a + b, 0) / this.wpmSamples.length;
      if (mean > 0) {
        const variance =
          this.wpmSamples.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / this.wpmSamples.length;
        const cv = (Math.sqrt(variance) / mean) * 100;
        consistency = Math.max(0, Math.min(100, Math.round(100 - cv)));
      }
    }

    const remainingSec = this.mode === "timed" ? Math.max(0, this.timeLimitSec - elapsedSec) : 0;

    return {
      elapsedSec,
      remainingSec,
      netWpm,
      rawWpm,
      accuracy: Number(accuracy.toFixed(1)),
      consistency,
      charsTyped: this.cursor,
      mistakes: this.mistakes,
      backspaces: this.backspaces,
      correctedMistakes: this.correctedMistakes,
      runCharMistakes: this.runCharMistakes,
    };
  }

  _emitHud() {
    this.onUpdateHud(this.computeStats());
  }

  async _finishTimedRun() {
    this.finished = true;
    this._stopTimer();
    document.body.classList.remove("focus-typing");

    const stats = this.computeStats();
    const telemetry = this.pendingTelemetry;
    this.pendingTelemetry = this._emptyTelemetry();
    this.unsyncedKeys = 0;

    try {
      await fetch("/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "timed",
          duration_sec: this.timeLimitSec,
          time_limit_sec: this.timeLimitSec,
          net_wpm: stats.netWpm,
          raw_wpm: stats.rawWpm,
          accuracy: stats.accuracy,
          consistency: stats.consistency,
          chars_typed: stats.charsTyped,
          mistakes: stats.mistakes,
          backspaces: stats.backspaces,
          corrected_mistakes: stats.correctedMistakes,
          opt_uppercase: this.options.uppercase,
          opt_punctuation: this.options.punctuation,
          opt_numbers: this.options.numbers,
          opt_special: this.options.special,
          opt_developer: this.options.developer,
          telemetry,
        }),
      });
    } catch (err) {
      console.error("Failed to save timed session:", err);
    }

    if (this.onComplete) this.onComplete(stats);
  }

  async saveManualSession() {
    if (!this.started || this.cursor < 10) {
      showToast("Type at least a few words before saving a run.");
      return;
    }
    const stats = this.computeStats();
    const telemetry = this.pendingTelemetry;
    this.pendingTelemetry = this._emptyTelemetry();
    this.unsyncedKeys = 0;

    try {
      await fetch("/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: this.mode,
          duration_sec: Number(stats.elapsedSec.toFixed(1)),
          time_limit_sec: 0,
          net_wpm: stats.netWpm,
          raw_wpm: stats.rawWpm,
          accuracy: stats.accuracy,
          consistency: stats.consistency,
          chars_typed: stats.charsTyped,
          mistakes: stats.mistakes,
          backspaces: stats.backspaces,
          corrected_mistakes: stats.correctedMistakes,
          opt_uppercase: this.options.uppercase,
          opt_punctuation: this.options.punctuation,
          opt_numbers: this.options.numbers,
          opt_special: this.options.special,
          opt_developer: this.options.developer,
          telemetry,
        }),
      });
      showToast(`Saved ${this.mode} run (${stats.netWpm} WPM · ${stats.accuracy}%)`);
    } catch (err) {
      showToast("Could not save session");
    }
    await this.reset();
  }

  async flushTelemetry() {
    if (this.unsyncedKeys === 0) return;
    const payload = this.pendingTelemetry;
    this.pendingTelemetry = this._emptyTelemetry();
    this.unsyncedKeys = 0;

    try {
      await fetch("/api/telemetry/flush", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const badge = document.getElementById("inf-sync-badge");
      if (badge && this.mode === "infinite") {
        badge.textContent = "Synced ✓";
        setTimeout(() => (badge.textContent = "Tracking"), 1500);
      }
    } catch (err) {
      console.error("Telemetry flush failed:", err);
    }
  }

  pauseAndFlush() {
    this._stopTimer();
    this.flushTelemetry();
  }
}

/* ---------- Initialize Infinite & Timed Engines ---------- */

function formatClock(sec) {
  const s = Math.floor(sec);
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem < 10 ? "0" : ""}${rem}`;
}

async function fetchStandardText(options, count = 4) {
  const params = new URLSearchParams({
    count: String(count),
    uppercase: String(options.uppercase),
    punctuation: String(options.punctuation),
    numbers: String(options.numbers),
    special: String(options.special),
    developer: String(options.developer),
  });
  const res = await fetch(`/api/text/generate?${params.toString()}`);
  const data = await res.json();
  return data.text || "";
}

document.addEventListener("DOMContentLoaded", () => {
  // Infinite engine
  const infEngine = new TypingEngine({
    mode: "infinite",
    cardId: "infinite-typing-card",
    viewportId: "infinite-viewport",
    textId: "infinite-text",
    caretId: "infinite-caret",
    fetchTextFn: (count) => fetchStandardText(infEngine.options, count),
    onUpdateHud: (st) => {
      document.getElementById("inf-wpm").textContent = st.netWpm;
      document.getElementById("inf-raw").textContent = st.rawWpm;
      document.getElementById("inf-acc").textContent = `${st.accuracy}%`;
      document.getElementById("inf-bs").textContent = st.backspaces;
      document.getElementById("inf-time").textContent = formatClock(st.elapsedSec);
    },
  });
  window.Keyflow.engines.infinite = infEngine;

  // Timed engine
  const timedEngine = new TypingEngine({
    mode: "timed",
    cardId: "timed-typing-card",
    viewportId: "timed-viewport",
    textId: "timed-text",
    caretId: "timed-caret",
    timeLimitSec: 30,
    fetchTextFn: (count) => fetchStandardText(timedEngine.options, count),
    onUpdateHud: (st) => {
      document.getElementById("timed-remaining").textContent = Math.ceil(st.remainingSec);
      document.getElementById("timed-wpm").textContent = st.netWpm;
      document.getElementById("timed-raw").textContent = st.rawWpm;
      document.getElementById("timed-acc").textContent = `${st.accuracy}%`;
      document.getElementById("timed-bs").textContent = st.backspaces;
    },
    onComplete: (st) => {
      document.getElementById("timed-typing-card").classList.add("hidden");
      document.getElementById("timed-hud").classList.add("hidden");
      document.getElementById("timed-footer").classList.add("hidden");
      const resCard = document.getElementById("timed-result-card");
      resCard.classList.remove("hidden");

      const modeTag = `Timed · ${timedEngine.timeLimitSec}s${timedEngine.options.developer ? " · Developer" : ""}`;
      document.getElementById("res-mode-tag").textContent = modeTag;
      document.getElementById("res-net-wpm").textContent = st.netWpm;
      document.getElementById("res-raw-wpm").textContent = st.rawWpm;
      document.getElementById("res-accuracy").textContent = `${st.accuracy}%`;
      document.getElementById("res-consistency").textContent = `${st.consistency}%`;
      document.getElementById("res-mistakes").textContent = st.mistakes;
      document.getElementById("res-backspaces").textContent = st.backspaces;

      const weakEntries = Object.entries(st.runCharMistakes)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6);
      const weakRow = document.getElementById("res-weak-keys");
      if (weakEntries.length > 0) {
        weakRow.innerHTML =
          `<span>Most missed this run:</span>` +
          weakEntries
            .map(([ch, cnt]) => `<span class="metric-key-badge">${ch === " " ? "Space" : ch} ×${cnt}</span>`)
            .join("");
      } else {
        weakRow.innerHTML = `<span style="color: var(--success)">Clean run — zero missed keys!</span>`;
      }
    },
  });
  window.Keyflow.engines.timed = timedEngine;

  function showTimedStage() {
    document.getElementById("timed-result-card").classList.add("hidden");
    document.getElementById("timed-typing-card").classList.remove("hidden");
    document.getElementById("timed-hud").classList.remove("hidden");
    document.getElementById("timed-footer").classList.remove("hidden");
  }

  // Option chips for Infinite & Timed
  document.querySelectorAll(".toggle-chip[data-mode]").forEach((chip) => {
    chip.addEventListener("click", () => {
      const mode = chip.dataset.mode;
      const opt = chip.dataset.opt;
      const eng = window.Keyflow.engines[mode];
      eng.options[opt] = !eng.options[opt];
      chip.classList.toggle("active", eng.options[opt]);
      if (mode === "timed") showTimedStage();
      eng.reset().then(() => eng.focus());
    });
  });

  // Time limit pills
  document.querySelectorAll(".time-selector .time-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      document.querySelectorAll(".time-selector .time-pill").forEach((p) => p.classList.remove("active"));
      pill.classList.add("active");
      timedEngine.timeLimitSec = Number(pill.dataset.time);
      showTimedStage();
      timedEngine.reset().then(() => timedEngine.focus());
    });
  });

  // Buttons
  document.getElementById("btnInfiniteReset").addEventListener("click", () => infEngine.reset().then(() => infEngine.focus()));
  document.getElementById("btnInfiniteSave").addEventListener("click", () => infEngine.saveManualSession());
  document.getElementById("btnTimedReset").addEventListener("click", () => {
    showTimedStage();
    timedEngine.reset().then(() => timedEngine.focus());
  });
  document.getElementById("btnTimedAgain").addEventListener("click", () => {
    showTimedStage();
    timedEngine.reset().then(() => timedEngine.focus());
  });
  document.getElementById("btnGoInsights").addEventListener("click", () => switchPage("insights"));

  // Global key routing to whichever typing page is active
  document.addEventListener("keydown", (e) => {
    const modalOpen = !document.getElementById("corpusModal").classList.contains("hidden");
    if (modalOpen) return;
    const active = window.Keyflow.activePage;
    const eng = window.Keyflow.engines[active];
    if (eng) {
      eng.handleKeyDown(e);
    }
  });

  // Initial load
  infEngine.reset().then(() => infEngine.focus());
  timedEngine.reset();
});

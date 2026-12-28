/* Problem Areas Drill page: auto-loads detected weak keys/bigrams, corpus-ranked + optional Ollama */

const drillState = {
  selectedChars: new Set(),
  selectedBigrams: new Set(),
  highlight: true,
  developer: false,
  useOllama: false,
  initialized: false,
};

let drillEngine = null;

function getEffectiveTargets() {
  const customRaw = (document.getElementById("drillCustomKeys").value || "").trim();
  const customChars = customRaw
    .split(/\s+/)
    .join("")
    .split("")
    .filter((c) => c.trim().length === 1);

  const chars = Array.from(new Set([...drillState.selectedChars, ...customChars]));
  const bigrams = Array.from(drillState.selectedBigrams);
  return { chars, bigrams };
}

async function fetchDrillText(count = 4) {
  const { chars, bigrams } = getEffectiveTargets();
  const model = (document.getElementById("drillOllamaModel").value || "qwen2.5-coder:7b").trim();

  if (drillState.useOllama) {
    document.getElementById("drill-source").textContent = "Ollama…";
  }

  const res = await fetch("/api/text/targeted", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      target_chars: chars,
      target_bigrams: bigrams,
      count,
      developer: drillState.developer,
      uppercase: true,
      punctuation: true,
      use_ollama: drillState.useOllama,
      ollama_model: model,
    }),
  });
  const data = await res.json();

  if (data.ollama_error) {
    showToast(data.ollama_error, 3500);
  }
  document.getElementById("drill-source").textContent =
    data.source && data.source.startsWith("ollama") ? "Ollama" : "Corpus";

  // Sync highlight set
  drillEngine.highlightEnabled = drillState.highlight;
  drillEngine.highlightTargets = new Set((data.target_chars || chars).map((c) => c.toLowerCase()));

  return data.text || "";
}

async function initDrillsPage() {
  try {
    const res = await fetch("/api/insights?mode=all&limit=10");
    const data = await res.json();

    const weakCharsEl = document.getElementById("drillWeakChars");
    const weakBigramsEl = document.getElementById("drillWeakBigrams");

    const topChars = (data.problem_chars || []).slice(0, 8);
    const topBigrams = (data.problem_bigrams || []).slice(0, 6);

    if (!drillState.initialized) {
      topChars.slice(0, 5).forEach((c) => drillState.selectedChars.add(c.char));
      topBigrams.slice(0, 4).forEach((b) => drillState.selectedBigrams.add(b.bigram));
    }

    if (topChars.length === 0) {
      weakCharsEl.innerHTML = `<span class="muted-sub small">No data yet — defaulting to tricky letters (q, z, x, p, v, k)</span>`;
    } else {
      weakCharsEl.innerHTML = topChars
        .map((c) => {
          const sel = drillState.selectedChars.has(c.char) ? "selected" : "";
          return `<button class="target-pill ${sel}" data-tchar="${c.char}" title="Err ${c.error_rate}% · ${Math.round(c.avg_ms)}ms">${c.char}</button>`;
        })
        .join("");
      weakCharsEl.querySelectorAll(".target-pill").forEach((btn) => {
        btn.addEventListener("click", () => {
          const ch = btn.dataset.tchar;
          if (drillState.selectedChars.has(ch)) drillState.selectedChars.delete(ch);
          else drillState.selectedChars.add(ch);
          btn.classList.toggle("selected");
        });
      });
    }

    if (topBigrams.length === 0) {
      weakBigramsEl.innerHTML = `<span class="muted-sub small">Type in Infinite or Timed mode to detect slow bigrams</span>`;
    } else {
      weakBigramsEl.innerHTML = topBigrams
        .map((b) => {
          const sel = drillState.selectedBigrams.has(b.bigram) ? "selected" : "";
          return `<button class="target-pill ${sel}" data-tbg="${b.bigram}" title="Err ${b.error_rate}% · ${Math.round(b.avg_ms)}ms">${b.bigram.replace(/ /g, "␣")}</button>`;
        })
        .join("");
      weakBigramsEl.querySelectorAll(".target-pill").forEach((btn) => {
        btn.addEventListener("click", () => {
          const bg = btn.dataset.tbg;
          if (drillState.selectedBigrams.has(bg)) drillState.selectedBigrams.delete(bg);
          else drillState.selectedBigrams.add(bg);
          btn.classList.toggle("selected");
        });
      });
    }

    if (!drillState.initialized) {
      drillState.initialized = true;
      await drillEngine.reset();
    }
    drillEngine.focus();
  } catch (err) {
    console.error("Failed to initialize drills:", err);
  }
}

window.initDrillsPage = initDrillsPage;

document.addEventListener("DOMContentLoaded", () => {
  drillEngine = new TypingEngine({
    mode: "drill",
    cardId: "drill-typing-card",
    viewportId: "drill-viewport",
    textId: "drill-text",
    caretId: "drill-caret",
    fetchTextFn: (count) => fetchDrillText(count),
    onUpdateHud: (st) => {
      document.getElementById("drill-wpm").textContent = st.netWpm;
      document.getElementById("drill-acc").textContent = `${st.accuracy}%`;
      document.getElementById("drill-bs").textContent = st.backspaces;
    },
  });
  window.Keyflow.engines.drills = drillEngine;

  document.getElementById("btnDrillGenerate").addEventListener("click", () => {
    drillEngine.reset().then(() => drillEngine.focus());
  });

  document.getElementById("btnDrillHighlight").addEventListener("click", (e) => {
    drillState.highlight = !drillState.highlight;
    e.currentTarget.classList.toggle("active", drillState.highlight);
    drillEngine.reset().then(() => drillEngine.focus());
  });

  document.getElementById("btnDrillDev").addEventListener("click", (e) => {
    drillState.developer = !drillState.developer;
    e.currentTarget.classList.toggle("active", drillState.developer);
    drillEngine.reset().then(() => drillEngine.focus());
  });

  document.getElementById("btnDrillOllama").addEventListener("click", (e) => {
    drillState.useOllama = !drillState.useOllama;
    e.currentTarget.classList.toggle("active", drillState.useOllama);
    document.getElementById("drillOllamaModel").classList.toggle("hidden", !drillState.useOllama);
    if (drillState.useOllama) {
      showToast("Local Ollama enabled — click Generate Drill to craft custom AI paragraphs");
    }
  });
});

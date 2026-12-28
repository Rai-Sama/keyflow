/* Global state, SPA navigation, theme switcher, corpus modal, and toasts */

window.Keyflow = {
  activePage: "infinite",
  settings: {
    theme: localStorage.getItem("kf_theme") || "dark",
    strictBackspace: localStorage.getItem("kf_strict_bs") === "true",
    focusDim: localStorage.getItem("kf_focus_dim") !== "false",
  },
  engines: {},
};

function showToast(msg, duration = 2600) {
  const container = document.getElementById("toastContainer");
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transform = "translateY(6px)";
    el.style.transition = "all 180ms ease";
    setTimeout(() => el.remove(), 200);
  }, duration);
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("kf_theme", theme);
  window.Keyflow.settings.theme = theme;
  const label = document.getElementById("themeLabel");
  const icon = document.getElementById("themeIcon");
  if (theme === "dark") {
    label.textContent = "Slate";
    icon.textContent = "◐";
  } else {
    label.textContent = "Parchment";
    icon.textContent = "☀";
  }
}

function switchPage(pageName) {
  // Flush any active typing telemetry before leaving
  const prevEngine = window.Keyflow.engines[window.Keyflow.activePage];
  if (prevEngine) {
    prevEngine.pauseAndFlush();
  }
  document.body.classList.remove("focus-typing");

  window.Keyflow.activePage = pageName;
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.page === pageName);
  });
  document.querySelectorAll(".page").forEach((sec) => {
    sec.classList.toggle("active", sec.id === `page-${pageName}`);
  });

  if (pageName === "insights" && window.loadInsights) {
    window.loadInsights();
  } else if (pageName === "drills" && window.initDrillsPage) {
    window.initDrillsPage();
  } else if (window.Keyflow.engines[pageName]) {
    setTimeout(() => window.Keyflow.engines[pageName].focus(), 60);
  }
}

async function fetchCorpusStats() {
  try {
    const res = await fetch("/api/health");
    const data = await res.json();
    const c = data.corpus;
    document.getElementById("corpusCountBadge").textContent = c.prose_sentences;

    const statsGrid = document.getElementById("modalCorpusStats");
    statsGrid.innerHTML = `
      <div class="corpus-stat-tile"><strong>${c.prose_sentences}</strong><span>Prose Sentences</span></div>
      <div class="corpus-stat-tile"><strong>${c.unseen_prose}</strong><span>Unseen Fresh</span></div>
      <div class="corpus-stat-tile"><strong>${c.dev_snippets}</strong><span>Dev Snippets</span></div>
    `;

    const sourcesList = document.getElementById("modalCorpusSources");
    sourcesList.innerHTML = (c.sources || [])
      .map(
        (s) => `
        <div class="metric-row">
          <span>${s.name}</span>
          <span class="metric-sub-stats">${s.sentences} sentences · ${s.type}</span>
        </div>`
      )
      .join("");
  } catch (err) {
    console.error("Failed to fetch corpus stats:", err);
  }
}

document.addEventListener("DOMContentLoaded", () => {
  applyTheme(window.Keyflow.settings.theme);

  // Nav tabs
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchPage(btn.dataset.page));
  });
  document.getElementById("brandHome").addEventListener("click", () => switchPage("infinite"));

  // Theme toggle
  document.getElementById("btnThemeToggle").addEventListener("click", () => {
    const next = window.Keyflow.settings.theme === "dark" ? "light" : "dark";
    applyTheme(next);
    // Re-render charts if on insights page so colors match theme
    if (window.Keyflow.activePage === "insights" && window.loadInsights) {
      window.loadInsights();
    }
  });

  // Restore focus dimming on mouse movement
  let mouseMoveTimer = null;
  document.addEventListener("mousemove", () => {
    if (document.body.classList.contains("focus-typing")) {
      document.body.classList.remove("focus-typing");
      clearTimeout(mouseMoveTimer);
    }
  });

  // Corpus & Settings modal
  const modal = document.getElementById("corpusModal");
  const optStrict = document.getElementById("optStrictBackspace");
  const optDim = document.getElementById("optFocusDim");
  optStrict.checked = window.Keyflow.settings.strictBackspace;
  optDim.checked = window.Keyflow.settings.focusDim;

  optStrict.addEventListener("change", () => {
    window.Keyflow.settings.strictBackspace = optStrict.checked;
    localStorage.setItem("kf_strict_bs", String(optStrict.checked));
  });
  optDim.addEventListener("change", () => {
    window.Keyflow.settings.focusDim = optDim.checked;
    localStorage.setItem("kf_focus_dim", String(optDim.checked));
  });

  document.getElementById("btnCorpusModal").addEventListener("click", () => {
    fetchCorpusStats();
    modal.classList.remove("hidden");
  });
  document.getElementById("btnCloseModal").addEventListener("click", () => {
    modal.classList.add("hidden");
  });
  modal.addEventListener("click", (e) => {
    if (e.target === modal) modal.classList.add("hidden");
  });

  document.getElementById("btnReloadCorpus").addEventListener("click", async () => {
    await fetch("/api/corpus/reload", { method: "POST" });
    await fetchCorpusStats();
    showToast("Corpus reloaded from corpora/ folder");
  });

  document.getElementById("btnResetSeen").addEventListener("click", async () => {
    await fetch("/api/corpus/reset-seen", { method: "POST" });
    await fetchCorpusStats();
    showToast("Seen sentence history reset");
  });

  document.getElementById("btnResetAllStats").addEventListener("click", async () => {
    if (!confirm("Delete all saved typing sessions, key heatmaps, and problem-area history?")) return;
    await fetch("/api/stats/reset", { method: "POST" });
    await fetchCorpusStats();
    if (window.Keyflow.activePage === "insights" && window.loadInsights) {
      window.loadInsights();
    }
    showToast("All statistics cleared");
  });

  fetchCorpusStats();
});

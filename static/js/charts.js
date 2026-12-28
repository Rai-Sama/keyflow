/* Insights page: 100% offline SVG trend chart, interactive keyboard heatmap, and problem analytics */

let insightsState = {
  filterMode: "timed",
  filterLimit: 0,
  heatmapMode: "problem",
  data: null,
};

const KB_ROWS = [
  ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "-", "="],
  ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p", "[", "]"],
  ["a", "s", "d", "f", "g", "h", "j", "k", "l", ";", "'"],
  ["z", "x", "c", "v", "b", "n", "m", ",", ".", "/"],
  [" "],
];

async function loadInsights() {
  try {
    const url = `/api/insights?mode=${insightsState.filterMode}&time_limit=${insightsState.filterLimit}&limit=120`;
    const res = await fetch(url);
    const data = await res.json();
    insightsState.data = data;
    renderKpis(data.summary);
    renderTrendChart(data.sessions);
    renderKeyboardHeatmap(data.char_metrics, data.summary.global_avg_ms);
    renderProblemLists(data);
    renderRecentSessions(data.recent_sessions);
  } catch (err) {
    console.error("Failed to load insights:", err);
  }
}

window.loadInsights = loadInsights;

function renderKpis(s) {
  document.getElementById("kpi-avg-wpm").textContent = s.total_sessions ? s.avg_wpm : "—";
  document.getElementById("kpi-sessions-sub").textContent = `${s.total_sessions} total (${s.timed_sessions} timed)`;
  document.getElementById("kpi-best-wpm").textContent = s.total_sessions ? s.best_wpm : "—";
  document.getElementById("kpi-avg-acc").textContent = s.total_sessions ? `${s.avg_accuracy}%` : "—";
  document.getElementById("kpi-mistakes-sub").textContent = `${s.total_mistakes.toLocaleString()} mistakes`;
  document.getElementById("kpi-bs-rate").textContent = s.total_chars ? `${s.backspace_rate}%` : "—";
  document.getElementById("kpi-bs-total").textContent = `${s.total_backspaces.toLocaleString()} backspaces`;
  document.getElementById("kpi-latency").textContent = s.total_chars ? `${Math.round(s.global_avg_ms)}ms` : "—";
  document.getElementById("kpi-chars-total").textContent = `${s.total_chars.toLocaleString()} chars logged`;
}

function renderTrendChart(sessions) {
  const container = document.getElementById("trendChartContainer");
  if (!sessions || sessions.length === 0) {
    container.innerHTML = `<div class="empty-state">No sessions match this filter yet. Complete a timed run to see your WPM trend!</div>`;
    return;
  }

  const cs = getComputedStyle(document.documentElement);
  const accent = cs.getPropertyValue("--accent").trim();
  const devAccent = cs.getPropertyValue("--dev-accent").trim();
  const success = cs.getPropertyValue("--success").trim();
  const textMuted = cs.getPropertyValue("--text-muted").trim();
  const borderCol = cs.getPropertyValue("--border-strong").trim();

  const W = Math.max(container.clientWidth || 760, 560);
  const H = 250;
  const pad = { top: 20, right: 44, bottom: 30, left: 42 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  const maxWpm = Math.max(40, ...sessions.map((s) => Math.max(s.net_wpm, s.raw_wpm))) * 1.12;
  const xPos = (i) =>
    sessions.length === 1 ? pad.left + plotW / 2 : pad.left + (i / (sessions.length - 1)) * plotW;
  const yWpm = (v) => pad.top + plotH - (v / maxWpm) * plotH;
  const yAcc = (v) => pad.top + plotH - (Math.max(0, Math.min(100, v)) / 100) * plotH;

  const netPts = sessions.map((s, i) => [xPos(i), yWpm(s.net_wpm)]);
  const rawPts = sessions.map((s, i) => [xPos(i), yWpm(s.raw_wpm)]);
  const accPts = sessions.map((s, i) => [xPos(i), yAcc(s.accuracy)]);

  const toPath = (pts) => pts.map((p, i) => `${i === 0 ? "M" : "L"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
  const areaPath =
    netPts.length > 1
      ? `${toPath(netPts)} L${netPts[netPts.length - 1][0].toFixed(1)},${(pad.top + plotH).toFixed(1)} L${netPts[0][0].toFixed(1)},${(pad.top + plotH).toFixed(1)} Z`
      : "";

  // Horizontal grid lines
  let gridSvg = "";
  for (let i = 0; i <= 4; i++) {
    const val = Math.round((maxWpm / 4) * i);
    const y = yWpm(val);
    gridSvg += `<line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="${borderCol}" stroke-dasharray="3,4" stroke-opacity="0.55" />`;
    gridSvg += `<text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" fill="${textMuted}" font-size="11" font-family="var(--font-mono)">${val}</text>`;
  }

  // Interactive points
  let dotsSvg = "";
  sessions.forEach((s, i) => {
    const [cx, cy] = netPts[i];
    dotsSvg += `<circle class="chart-dot" data-idx="${i}" cx="${cx}" cy="${cy}" r="4.5" fill="${accent}" stroke="var(--bg-elevated)" stroke-width="2" style="cursor:pointer" />`;
  });

  container.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" style="overflow:visible">
      <defs>
        <linearGradient id="wpmGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${accent}" stop-opacity="0.28"/>
          <stop offset="100%" stop-color="${accent}" stop-opacity="0.01"/>
        </linearGradient>
      </defs>
      ${gridSvg}
      ${areaPath ? `<path d="${areaPath}" fill="url(#wpmGrad)" />` : ""}
      <path d="${toPath(rawPts)}" fill="none" stroke="${devAccent}" stroke-width="1.6" stroke-dasharray="4,4" opacity="0.7" />
      <path d="${toPath(accPts)}" fill="none" stroke="${success}" stroke-width="1.6" opacity="0.65" />
      <path d="${toPath(netPts)}" fill="none" stroke="${accent}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />
      ${dotsSvg}
    </svg>
    <div class="chart-tooltip" id="chartTooltip"></div>
  `;

  const tooltip = document.getElementById("chartTooltip");
  container.querySelectorAll(".chart-dot").forEach((dot) => {
    dot.addEventListener("mouseenter", (e) => {
      const idx = Number(dot.dataset.idx);
      const s = sessions[idx];
      const dt = new Date(s.created_at * 1000).toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
      tooltip.innerHTML = `
        <div style="color:var(--text-muted);margin-bottom:4px">${dt} · ${s.mode}${s.time_limit_sec ? ` ${s.time_limit_sec}s` : ""}</div>
        <div><strong style="color:var(--accent)">${s.net_wpm} WPM</strong> (Raw ${s.raw_wpm})</div>
        <div>Acc: <strong style="color:var(--success)">${s.accuracy}%</strong> · BS: ${s.backspaces} · Err: ${s.mistakes}</div>
      `;
      const rect = container.getBoundingClientRect();
      const left = Math.min(Math.max(e.clientX - rect.left + 12, 10), rect.width - 210);
      const top = Math.max(e.clientY - rect.top - 72, 6);
      tooltip.style.left = `${left}px`;
      tooltip.style.top = `${top}px`;
      tooltip.style.opacity = "1";
    });
    dot.addEventListener("mouseleave", () => {
      tooltip.style.opacity = "0";
    });
  });
}

function renderKeyboardHeatmap(charMetrics, globalAvgMs) {
  const el = document.getElementById("keyboardHeatmap");
  const inspector = document.getElementById("heatmapInspector");

  // Merge upper/lower case onto the physical base key
  const keyMap = {};
  (charMetrics || []).forEach((cm) => {
    const k = cm.char.toLowerCase();
    if (!keyMap[k]) {
      keyMap[k] = { ...cm, char: k };
    } else {
      const prev = keyMap[k];
      const total = prev.total + cm.total;
      const misses = prev.misses + cm.misses;
      const backspaces = prev.backspaces + cm.backspaces;
      const avgMs = (prev.avg_ms * prev.total + cm.avg_ms * cm.total) / Math.max(total, 1);
      keyMap[k] = {
        char: k,
        hits: prev.hits + cm.hits,
        misses,
        backspaces,
        total,
        avg_ms: Number(avgMs.toFixed(1)),
        error_rate: Number(((misses / Math.max(total, 1)) * 100).toFixed(2)),
        backspace_rate: Number(((backspaces / Math.max(total, 1)) * 100).toFixed(2)),
        problem_score: Math.max(prev.problem_score, cm.problem_score),
      };
    }
  });

  const hmode = insightsState.heatmapMode;

  function heatColor(st) {
    if (!st || st.total < 2) return "";
    let ratio = 0;
    if (hmode === "error") ratio = Math.min(st.error_rate / 18, 1);
    else if (hmode === "latency") ratio = Math.min(Math.max((st.avg_ms - globalAvgMs * 0.75) / (globalAvgMs * 0.9), 0), 1);
    else if (hmode === "backtrack") ratio = Math.min(st.backspace_rate / 18, 1);
    else ratio = Math.min(st.problem_score / 38, 1);

    if (ratio < 0.18) return "rgba(116, 192, 148, 0.22)";
    if (ratio < 0.45) return "rgba(229, 169, 85, 0.24)";
    if (ratio < 0.72) return "rgba(229, 130, 85, 0.34)";
    return "rgba(224, 108, 117, 0.44)";
  }

  function subVal(st) {
    if (!st || st.total < 2) return "·";
    if (hmode === "error") return `${st.error_rate}%`;
    if (hmode === "latency") return `${Math.round(st.avg_ms)}ms`;
    if (hmode === "backtrack") return `${st.backspaces}`;
    return `${Math.round(st.problem_score)}`;
  }

  el.innerHTML = KB_ROWS.map(
    (row) =>
      `<div class="kb-row">` +
      row
        .map((k) => {
          const st = keyMap[k];
          const bg = heatColor(st);
          const label = k === " " ? "SPACE" : k.toUpperCase();
          return `<div class="kb-key ${k === " " ? "wide" : ""}" data-key="${k}" style="${bg ? `background:${bg}` : ""}">
            <span class="kb-key-label">${label}</span>
            <span class="kb-key-val">${subVal(st)}</span>
          </div>`;
        })
        .join("") +
      `</div>`
  ).join("");

  el.querySelectorAll(".kb-key").forEach((keyEl) => {
    keyEl.addEventListener("mouseenter", () => {
      const k = keyEl.dataset.key;
      const st = keyMap[k];
      const disp = k === " " ? "SPACE" : k.toUpperCase();
      if (!st) {
        inspector.textContent = `Key [${disp}] — No keystrokes recorded yet.`;
      } else {
        inspector.innerHTML = `Key <strong>[${disp}]</strong> · Total: ${st.total} · Error: <strong style="color:var(--error)">${st.error_rate}%</strong> (${st.misses}) · Backtracks: <strong>${st.backspaces}</strong> (${st.backspace_rate}%) · Avg Latency: <strong style="color:var(--accent)">${st.avg_ms}ms</strong>`;
      }
    });
  });
}

function renderProblemLists(data) {
  const keysEl = document.getElementById("listProblemKeys");
  const bgEl = document.getElementById("listProblemBigrams");
  const confEl = document.getElementById("listConfusionPairs");

  if (!data.problem_chars || data.problem_chars.length === 0) {
    keysEl.innerHTML = `<div class="empty-state">Type a little more to detect weak keys.</div>`;
  } else {
    keysEl.innerHTML = data.problem_chars
      .slice(0, 7)
      .map(
        (c) => `
      <div class="metric-row">
        <span class="metric-key-badge">${c.char === " " ? "Space" : c.char}</span>
        <span class="metric-sub-stats">
          <span>Err ${c.error_rate}%</span>
          <span>BS ${c.backspaces}</span>
          <span>${Math.round(c.avg_ms)}ms</span>
        </span>
      </div>`
      )
      .join("");
  }

  if (!data.problem_bigrams || data.problem_bigrams.length === 0) {
    bgEl.innerHTML = `<div class="empty-state">No bigram transitions detected yet.</div>`;
  } else {
    bgEl.innerHTML = data.problem_bigrams
      .slice(0, 7)
      .map(
        (b) => `
      <div class="metric-row">
        <span class="metric-key-badge">${b.bigram.replace(/ /g, "␣")}</span>
        <span class="metric-sub-stats">
          <span>Err ${b.error_rate}%</span>
          <span>${Math.round(b.avg_ms)}ms</span>
          <span>×${b.total}</span>
        </span>
      </div>`
      )
      .join("");
  }

  if (!data.confusion_pairs || data.confusion_pairs.length === 0) {
    confEl.innerHTML = `<div class="empty-state">No key confusion pairs recorded yet.</div>`;
  } else {
    confEl.innerHTML = data.confusion_pairs
      .slice(0, 7)
      .map(
        (p) => `
      <div class="metric-row">
        <span>
          <span class="metric-key-badge">${p.expected_char === " " ? "␣" : p.expected_char}</span>
          <span style="margin:0 6px;color:var(--text-muted)">→</span>
          <span class="metric-key-badge" style="color:var(--error)">${p.typed_char === " " ? "␣" : p.typed_char}</span>
        </span>
        <span class="metric-sub-stats"><strong>${p.count}×</strong></span>
      </div>`
      )
      .join("");
  }
}

function renderRecentSessions(rows) {
  const tbody = document.getElementById("recentSessionsBody");
  if (!rows || rows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:var(--text-muted);padding:24px">No saved sessions yet.</td></tr>`;
    return;
  }

  tbody.innerHTML = rows
    .map((r) => {
      const dt = new Date(r.created_at * 1000).toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
      const opts = [];
      if (r.opt_developer) opts.push("Dev");
      if (r.opt_numbers) opts.push("123");
      if (r.opt_special) opts.push("@#");
      if (!r.opt_uppercase) opts.push("lower");
      if (!r.opt_punctuation) opts.push("no-punct");

      return `
      <tr>
        <td>${dt}</td>
        <td><span class="mode-badge ${r.mode}">${r.mode}${r.time_limit_sec ? ` ${r.time_limit_sec}s` : ""}</span></td>
        <td style="color:var(--accent);font-weight:700">${r.net_wpm}</td>
        <td>${r.raw_wpm}</td>
        <td style="color:var(--success)">${r.accuracy}%</td>
        <td>${r.mistakes} err / ${r.backspaces} bs</td>
        <td style="color:var(--text-secondary)">${opts.join(", ") || "Standard"}</td>
        <td><button class="del-btn" data-id="${r.id}" title="Delete session">✕</button></td>
      </tr>`;
    })
    .join("");

  tbody.querySelectorAll(".del-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.id;
      await fetch(`/api/sessions/${id}`, { method: "DELETE" });
      showToast("Session deleted");
      loadInsights();
    });
  });
}

document.addEventListener("DOMContentLoaded", () => {
  document.querySelectorAll("#insightsFilterPills .time-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      document.querySelectorAll("#insightsFilterPills .time-pill").forEach((p) => p.classList.remove("active"));
      pill.classList.add("active");
      insightsState.filterMode = pill.dataset.filter;
      insightsState.filterLimit = Number(pill.dataset.limit);
      loadInsights();
    });
  });

  document.querySelectorAll("#heatmapModePills .time-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      document.querySelectorAll("#heatmapModePills .time-pill").forEach((p) => p.classList.remove("active"));
      pill.classList.add("active");
      insightsState.heatmapMode = pill.dataset.hmode;
      if (insightsState.data) {
        renderKeyboardHeatmap(insightsState.data.char_metrics, insightsState.data.summary.global_avg_ms);
      }
    });
  });

  document.getElementById("btnRefreshInsights").addEventListener("click", () => loadInsights());
  document.getElementById("btnDrillFromInsights").addEventListener("click", () => switchPage("drills"));
});

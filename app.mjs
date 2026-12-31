import {
  analyzeRecords,
  buildFinkSourcesUrl,
  FINK_PORTAL,
  MAX_BYTES,
  mjdToDateLabel,
  parseFinkJsonPreservingIds,
  RESEARCH_LIMITATIONS,
  validateCatalogId,
} from "./lib/rubin-triage.mjs";
import {
  FEATURED_RUBIN_OBJECTS,
  LABS_COMMIT,
  LABS_SKY_URL,
  PUBLISHED_PROXY_BENCHMARK,
  PUBLISHED_REPLAY_RECEIPT,
} from "./lib/published-receipts.mjs";

const BAND_COLORS = {
  u: "#a78bfa",
  g: "#38bdf8",
  r: "#34d399",
  i: "#fbbf24",
  z: "#fb923c",
  y: "#fb7185",
};

const state = {
  objectId: FEATURED_RUBIN_OBJECTS[0].id,
  selectedBand: null,
  analysis: null,
  receipt: null,
  loading: false,
  error: null,
};

const $ = (id) => document.getElementById(id);

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function fmtNum(n, digits = 1) {
  if (typeof n !== "number" || !Number.isFinite(n)) return "—";
  return n.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function buildShareUrl(objectId, band) {
  const url = new URL(window.location.href);
  url.searchParams.set("object", objectId);
  if (band) url.searchParams.set("band", band);
  else url.searchParams.delete("band");
  return url.toString();
}

function syncUrl(objectId, band) {
  const next = buildShareUrl(objectId, band);
  window.history.replaceState({}, "", next);
}

function renderPresets() {
  const host = $("preset-grid");
  if (!host) return;
  host.innerHTML = FEATURED_RUBIN_OBJECTS.map(
    (item) => `
    <button type="button" class="preset-btn" data-object-id="${item.id}" aria-pressed="${state.objectId === item.id}">
      <span class="preset-tag">${escapeHtml(item.tag)}</span>
      <span class="preset-id">${escapeHtml(item.id)}</span>
      <span class="preset-desc">${escapeHtml(item.summary)}</span>
    </button>
  `,
  ).join("");
  for (const btn of host.querySelectorAll(".preset-btn")) {
    btn.addEventListener("click", () => {
      const id = btn.dataset.objectId;
      $("object-id-input").value = id;
      fetchAndAnalyze(id);
    });
  }
}

function renderStaticReceipts() {
  const replayEl = $("replay-receipt-panel");
  if (replayEl) {
    replayEl.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi"><div class="kpi-label">Public Rows Replayed</div><div class="kpi-val">${PUBLISHED_REPLAY_RECEIPT.actual_rows}</div></div>
        <div class="kpi"><div class="kpi-label">Observed TAI Nights</div><div class="kpi-val">${PUBLISHED_REPLAY_RECEIPT.observed_bins}</div></div>
        <div class="kpi"><div class="kpi-label">MJD Span</div><div class="kpi-val">${PUBLISHED_REPLAY_RECEIPT.first_mjd_tai_bin}–${PUBLISHED_REPLAY_RECEIPT.last_mjd_tai_bin}</div></div>
        <div class="kpi"><div class="kpi-label">Proxy Benchmark Abstentions</div><div class="kpi-val">${PUBLISHED_PROXY_BENCHMARK.positive_abstain} / ${PUBLISHED_PROXY_BENCHMARK.cohort_objects}</div></div>
      </div>
      <p class="muted" style="margin: 8px 0 0; font-size: 0.88rem;">
        Frozen 2026-12-31 Nymrel Labs receipt (<a href="${LABS_SKY_URL}" target="_blank" rel="noopener">commit ${LABS_COMMIT.slice(0, 7)}</a>,
        SHA-256 <code class="mono">${PUBLISHED_REPLAY_RECEIPT.sha256.slice(0, 16)}…</code>).
        ${escapeHtml(PUBLISHED_PROXY_BENCHMARK.lesson)}
      </p>
    `;
  }
}

function renderLightCurveSvg(report) {
  const nights = report.nights;
  const W = 820;
  const H = 310;
  const pad = { l: 76, r: 28, t: 24, b: 44 };
  const pw = W - pad.l - pad.r;
  const ph = H - pad.t - pad.b;

  const days = nights.map((n) => n.day);
  const minDay = Math.min(...days);
  const maxDay = Math.max(...days);
  const daySpan = Math.max(1, maxDay - minDay);

  const yVals = [];
  for (const n of nights) {
    yVals.push(n.flux - n.error, n.flux + n.error);
  }
  if (report.metrics) {
    yVals.push(report.metrics.baseline_median_flux_njy);
  }
  const rawMinY = Math.min(...yVals);
  const rawMaxY = Math.max(...yVals);
  const yPad = Math.max(100, (rawMaxY - rawMinY) * 0.14);
  const minY = rawMinY - yPad;
  const maxY = rawMaxY + yPad;
  const ySpan = Math.max(1, maxY - minY);

  const sx = (d) => pad.l + ((d - minDay) / daySpan) * pw;
  const sy = (v) => pad.t + ph - ((v - minY) / ySpan) * ph;
  const color = BAND_COLORS[report.band] || "#38bdf8";

  const yTicks = 4;
  const gridLines = [];
  for (let i = 0; i <= yTicks; i++) {
    const val = minY + (ySpan * i) / yTicks;
    const y = sy(val);
    gridLines.push(
      `<line x1="${pad.l}" y1="${y.toFixed(1)}" x2="${W - pad.r}" y2="${y.toFixed(1)}" stroke="#1e2d4a" stroke-dasharray="3 4"/>`,
      `<text x="${pad.l - 10}" y="${(y + 4).toFixed(1)}" fill="#9eb2d4" font-size="11" font-family="ui-monospace, monospace" text-anchor="end">${fmtNum(val, 0)}</text>`,
    );
  }

  let baselineLayer = "";
  if (report.metrics) {
    const bm = report.metrics.baseline_median_flux_njy;
    const bs = Math.max(report.metrics.baseline_robust_scatter_njy, report.metrics.median_nightly_error_njy);
    const yMed = sy(bm);
    const yTop = sy(bm + bs);
    const yBot = sy(bm - bs);
    baselineLayer = `
      <rect x="${pad.l}" y="${Math.min(yTop, yBot).toFixed(1)}" width="${pw}" height="${Math.max(2, Math.abs(yBot - yTop)).toFixed(1)}" fill="rgba(56, 189, 248, 0.10)"/>
      <line x1="${pad.l}" y1="${yMed.toFixed(1)}" x2="${W - pad.r}" y2="${yMed.toFixed(1)}" stroke="#38bdf8" stroke-width="1.5" stroke-dasharray="6 4"/>
    `;
  }

  const recentSet = new Set(report.metrics ? report.metrics.recent_mjd_tai_bins : []);
  const pathPoints = nights.map((n) => `${sx(n.day).toFixed(1)},${sy(n.flux).toFixed(1)}`).join(" ");

  const pointsLayer = nights
    .map((n) => {
      const cx = sx(n.day);
      const cy = sy(n.flux);
      const yHi = sy(n.flux + n.error);
      const yLo = sy(n.flux - n.error);
      const isRecent = recentSet.has(n.day);
      const fill = isRecent && report.status === "candidate_requires_human_review" ? "#34d399" : color;
      return `
        <line x1="${cx.toFixed(1)}" y1="${yHi.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${yLo.toFixed(1)}" stroke="${fill}" stroke-opacity="0.65" stroke-width="1.6"/>
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${isRecent ? 5.5 : 4}" fill="${fill}" stroke="#070b14" stroke-width="1.5">
          <title>MJD ${n.day} (${mjdToDateLabel(n.day)}): ${fmtNum(n.flux, 1)} ± ${fmtNum(n.error, 1)} nJy (${n.rows.length} obs)</title>
        </circle>
      `;
    })
    .join("");

  const uniqueX = [minDay, Math.round((minDay + maxDay) / 2), maxDay].filter(
    (v, idx, arr) => arr.indexOf(v) === idx,
  );
  const xLabels = uniqueX
    .map((d, idx) => {
      const anchor = idx === 0 ? "start" : idx === uniqueX.length - 1 ? "end" : "middle";
      return `<text x="${sx(d).toFixed(1)}" y="${H - 12}" fill="#9eb2d4" font-size="11" font-family="ui-monospace, monospace" text-anchor="${anchor}">MJD ${d} (${mjdToDateLabel(d)})</text>`;
    })
    .join("");

  const titleText = `Rubin LSST ${report.band}-band difference-image flux light curve for diaObjectId ${report.object_id} across ${nights.length} TAI nights.`;

  return `
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(titleText)}">
      <title>${escapeHtml(titleText)}</title>
      <rect x="0" y="0" width="${W}" height="${H}" rx="8" fill="#09101f"/>
      ${gridLines.join("")}
      ${baselineLayer}
      <polyline fill="none" stroke="${color}" stroke-opacity="0.7" stroke-width="2" points="${pathPoints}"/>
      ${pointsLayer}
      ${xLabels}
      <text x="16" y="${H / 2}" fill="#758bb3" font-size="11" font-family="ui-monospace, monospace" transform="rotate(-90 16 ${H / 2})" text-anchor="middle">PSF Diff Flux (nJy)</text>
    </svg>
  `;
}

function downloadEvidenceCardPng(report) {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 630;
  const ctx = canvas.getContext("2d");

  const grad = ctx.createLinearGradient(0, 0, 1200, 630);
  grad.addColorStop(0, "#070b14");
  grad.addColorStop(1, "#0f1a33");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1200, 630);

  ctx.strokeStyle = "#24355a";
  ctx.lineWidth = 2;
  ctx.strokeRect(28, 28, 1144, 574);

  ctx.fillStyle = "#38bdf8";
  ctx.font = "700 20px ui-monospace, monospace";
  ctx.fillText("SKY HUNTER · NYMREL LABS · RUBIN LSST PUBLIC ALERT TRIAGE", 64, 82);

  ctx.fillStyle = "#eef4ff";
  ctx.font = "800 44px system-ui, sans-serif";
  ctx.fillText(`diaObjectId ${report.object_id}`, 64, 146);

  const badgeText =
    report.status === "candidate_requires_human_review"
      ? "CANDIDATE — REQUIRES HUMAN REVIEW (NOT A DISCOVERY CLAIM)"
      : report.status === "abstain_insufficient_coverage"
        ? "EXPLICIT ABSTENTION — INSUFFICIENT SAME-BAND COVERAGE (<7 NIGHTS)"
        : "SCORABLE — NO REPEATED >=5 SIGMA SHIFT";
  ctx.fillStyle =
    report.status === "candidate_requires_human_review"
      ? "#34d399"
      : report.status === "abstain_insufficient_coverage"
        ? "#fbbf24"
        : "#9eb2d4";
  ctx.font = "700 20px ui-monospace, monospace";
  ctx.fillText(badgeText, 64, 188);

  // Mini chart box
  const bx = 64, by = 220, bw = 1072, bh = 250;
  ctx.fillStyle = "#09101f";
  ctx.fillRect(bx, by, bw, bh);
  ctx.strokeStyle = "#24355a";
  ctx.strokeRect(bx, by, bw, bh);

  const nights = report.nights;
  if (nights.length > 0) {
    const days = nights.map((n) => n.day);
    const minD = Math.min(...days);
    const maxD = Math.max(...days);
    const spanD = Math.max(1, maxD - minD);
    const vals = nights.flatMap((n) => [n.flux - n.error, n.flux + n.error]);
    const minY = Math.min(...vals);
    const maxY = Math.max(...vals);
    const padY = Math.max(50, (maxY - minY) * 0.16);
    const y0 = minY - padY;
    const spanY = Math.max(1, maxY + padY - y0);

    const px = (d) => bx + 36 + ((d - minD) / spanD) * (bw - 72);
    const py = (v) => by + bh - 28 - ((v - y0) / spanY) * (bh - 56);

    if (report.metrics) {
      const my = py(report.metrics.baseline_median_flux_njy);
      ctx.save();
      ctx.setLineDash([8, 6]);
      ctx.strokeStyle = "#38bdf8";
      ctx.beginPath();
      ctx.moveTo(bx + 20, my);
      ctx.lineTo(bx + bw - 20, my);
      ctx.stroke();
      ctx.restore();
    }

    ctx.strokeStyle = BAND_COLORS[report.band] || "#38bdf8";
    ctx.lineWidth = 3;
    ctx.beginPath();
    nights.forEach((n, idx) => {
      const x = px(n.day);
      const y = py(n.flux);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    const recentSet = new Set(report.metrics ? report.metrics.recent_mjd_tai_bins : []);
    for (const n of nights) {
      const x = px(n.day);
      const y = py(n.flux);
      ctx.fillStyle = recentSet.has(n.day) ? "#34d399" : BAND_COLORS[report.band] || "#38bdf8";
      ctx.beginPath();
      ctx.arc(x, y, recentSet.has(n.day) ? 7 : 5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.fillStyle = "#eef4ff";
  ctx.font = "700 22px ui-monospace, monospace";
  const devStr = report.metrics ? `${fmtNum(report.metrics.min_abs_deviation, 2)} (heuristic)` : "N/A";
  const scoreStr = report.score !== null ? report.score.toFixed(3) : "Abstain";
  ctx.fillText(
    `Band: ${report.band}   |   Nights: ${report.night_count}   |   Obs: ${report.observation_count}   |   Min Dev: ${devStr}   |   Score: ${scoreStr}`,
    64,
    518,
  );

  ctx.fillStyle = "#9eb2d4";
  ctx.font = "500 16px system-ui, sans-serif";
  ctx.fillText(
    "Data: NSF–DOE Vera C. Rubin Observatory LSST public alerts via Fink broker (Möller et al. 2021, MNRAS 501, 3272). Not affiliated or endorsed.",
    64,
    556,
  );
  ctx.fillStyle = "#758bb3";
  ctx.font = "500 15px ui-monospace, monospace";
  ctx.fillText(
    `Receipt: ${state.receipt ? state.receipt.sha256.slice(0, 24) : "preview"} · ${state.receipt ? state.receipt.retrievedAt.slice(0, 19) + "Z" : ""}`,
    64,
    584,
  );

  const link = document.createElement("a");
  link.download = `sky-hunter-${report.object_id}-${report.band}.png`;
  link.href = canvas.toDataURL("image/png");
  link.click();
}

function renderResults() {
  const container = $("results-panel");
  if (!container) return;

  if (state.loading) {
    container.innerHTML = `
      <div class="status-banner" aria-busy="true">
        <span class="badge">Fetching live Rubin / Fink alerts…</span>
        <p class="muted" style="margin:0;">Querying <code class="mono">api.lsst.fink-portal.org</code> for <code class="mono">diaObjectId=${escapeHtml(state.objectId)}</code> (world-public <code class="mono">r:</code> LSST fields only).</p>
        <progress aria-label="Loading Rubin alert photometry"></progress>
      </div>
    `;
    return;
  }

  if (state.error) {
    container.innerHTML = `
      <div class="status-banner" data-state="error" role="alert">
        <span class="badge">Fetch Error</span>
        <p style="margin:0;">${escapeHtml(state.error)}</p>
        <p class="muted" style="margin:0;font-size:0.86rem;">Check the 64-bit Rubin <code class="mono">diaObjectId</code> or retry. Sky Hunter never invents photometry when upstream reads fail.</p>
      </div>
    `;
    return;
  }

  if (!state.analysis) return;

  const { summary, bandReports } = state.analysis;
  if (bandReports.length === 0) {
    container.innerHTML = `
      <div class="status-banner" data-state="abstain" role="status">
        <span class="badge badge-abstain">Abstain · Zero Qualifying Detections</span>
        <p style="margin:0;">Retrieved ${summary.total_input_rows} raw rows for <code class="mono">${escapeHtml(state.objectId)}</code>, but none passed the SNR ≥ 5 and non-glint gates (${summary.glint_excluded} glint, ${summary.low_snr_excluded} low-SNR, ${summary.malformed_excluded} malformed).</p>
      </div>
    `;
    return;
  }

  const active =
    bandReports.find((r) => r.band === state.selectedBand) ||
    bandReports.find((r) => r.status === "candidate_requires_human_review") ||
    bandReports.find((r) => r.historical_flags && r.historical_flags.length > 0) ||
    bandReports.reduce((best, cur) => (cur.night_count > best.night_count ? cur : best), bandReports[0]);
  state.selectedBand = active.band;
  syncUrl(state.objectId, active.band);

  const histFlags = active.historical_flags || [];
  const hasHist = histFlags.length > 0;
  const bannerState =
    active.status === "candidate_requires_human_review" || hasHist
      ? "candidate"
      : active.status === "abstain_insufficient_coverage"
        ? "abstain"
        : "neutral";
  const badgeClass =
    bannerState === "candidate"
      ? "badge badge-candidate"
      : bannerState === "abstain"
        ? "badge badge-abstain"
        : "badge badge-neutral";
  const badgeLabel =
    active.status === "candidate_requires_human_review"
      ? "Latest Window · Candidate Requires Human Review"
      : hasHist
        ? `Historical Replay · ${histFlags.length} Flag(s) (Latest Window ${active.status === "abstain_insufficient_coverage" ? "Abstain" : "Quiet"})`
        : active.status === "abstain_insufficient_coverage"
          ? "Abstain · Insufficient Coverage"
          : "Scorable · No Repeated Shift";

  const histLine = hasHist
    ? `<p style="margin:0;font-size:0.88rem;color:#a7f3d0;"><strong>Chronological no-lookahead replay:</strong> ${histFlags
        .map(
          (f) =>
            `MJD ${f.observed_through_mjd_tai_bin} (${mjdToDateLabel(f.observed_through_mjd_tai_bin)} · ${f.direction} · dev ${fmtNum(f.min_abs_deviation, 2)} · score ${f.score.toFixed(3)})`,
        )
        .join(" | ")}</p>`
    : "";

  const bandTabsHtml = bandReports
    .map(
      (r) => `
      <button type="button" class="band-tab" data-band="${r.band}" aria-pressed="${r.band === active.band}">
        ${r.band}-band (${r.night_count}n${r.status === "candidate_requires_human_review" || (r.historical_flags && r.historical_flags.length) ? " ★" : ""})
      </button>
    `,
    )
    .join("");

  const tableRowsHtml = [...active.nights]
    .reverse()
    .map((n) => {
      const relVals = n.rows.map((x) => x.reliability).filter((v) => v !== null);
      const relStr = relVals.length ? fmtNum(relVals.reduce((a, b) => a + b, 0) / relVals.length, 3) : "—";
      return `
        <tr>
          <th scope="row">MJD ${n.day} (${mjdToDateLabel(n.day)})</th>
          <td data-label="Median Flux (nJy)">${fmtNum(n.flux, 1)}</td>
          <td data-label="Median Err (nJy)">±${fmtNum(n.error, 1)}</td>
          <td data-label="Obs Count">${n.rows.length}</td>
          <td data-label="Mean Reliability">${relStr}</td>
        </tr>
      `;
    })
    .join("");

  container.innerHTML = `
    <div class="status-banner" data-state="${bannerState}" role="status">
      <span class="${badgeClass}">${badgeLabel}</span>
      <p style="margin:0;"><strong>Object ${escapeHtml(active.object_id)} · ${active.band}-band:</strong> ${escapeHtml(active.reason)}</p>
      ${histLine}
      <p class="muted" style="margin:0;font-size:0.84rem;">
        Live Fink fetch · ${summary.total_input_rows} rows (${summary.glint_excluded} glint excluded, ${summary.low_snr_excluded} SNR&lt;5 excluded) ·
        SHA-256 <code class="mono">${state.receipt ? state.receipt.sha256.slice(0, 16) : "—"}…</code>
      </p>
    </div>

    <div class="band-tabs" role="group" aria-label="Filter by LSST photometric band">
      ${bandTabsHtml}
    </div>

    <div class="kpi-grid">
      <div class="kpi"><div class="kpi-label">Same-Band Nights</div><div class="kpi-val">${active.night_count}</div></div>
      <div class="kpi"><div class="kpi-label">Baseline Median</div><div class="kpi-val">${active.metrics ? `${fmtNum(active.metrics.baseline_median_flux_njy, 1)} nJy` : "Abstain"}</div></div>
      <div class="kpi"><div class="kpi-label">Robust Scatter (MAD)</div><div class="kpi-val">${active.metrics ? `${fmtNum(active.metrics.baseline_robust_scatter_njy, 1)} nJy` : "Abstain"}</div></div>
      <div class="kpi"><div class="kpi-label">Min Deviation / Score</div><div class="kpi-val">${active.metrics ? `${fmtNum(active.metrics.min_abs_deviation, 2)} / ${active.score.toFixed(3)}` : "Abstain"}</div></div>
    </div>

    <figure class="chart-figure">
      ${renderLightCurveSvg(active)}
      <figcaption>
        Nightly median difference-image PSF flux in nJy (error bars show nightly median uncertainty; dashed cyan line marks the 90-day baseline median when ≥7 same-band nights exist).
        Candidate ranking is heuristic prioritization only — not a calibrated significance or discovery claim.
      </figcaption>
    </figure>

    <div class="share-bar">
      <button type="button" id="copy-share-link" class="btn btn-primary btn-sm">Copy Shareable Link</button>
      <button type="button" id="download-card-png" class="btn btn-sm">Download 1200×630 Evidence Card (PNG)</button>
      <a class="btn btn-sm" href="${FINK_PORTAL}${encodeURIComponent(active.object_id)}" target="_blank" rel="noopener">Open in Fink Portal ↗</a>
      <span id="share-feedback" class="muted mono" style="font-size:0.82rem;" aria-live="polite"></span>
    </div>

    <div tabindex="0" role="region" aria-labelledby="nightly-table-caption" class="table-wrapper">
      <table>
        <caption id="nightly-table-caption">Nightly aggregated ${active.band}-band Rubin LSST difference-image photometry for diaObjectId ${escapeHtml(active.object_id)}</caption>
        <thead>
          <tr>
            <th scope="col">TAI Night (MJD / Date)</th>
            <th scope="col">Median Flux (nJy)</th>
            <th scope="col">Median Err (nJy)</th>
            <th scope="col">Obs</th>
            <th scope="col">Mean Reliability</th>
          </tr>
        </thead>
        <tbody>
          ${tableRowsHtml}
        </tbody>
      </table>
    </div>
  `;

  for (const btn of container.querySelectorAll(".band-tab")) {
    btn.addEventListener("click", () => {
      state.selectedBand = btn.dataset.band;
      renderResults();
    });
  }

  $("copy-share-link")?.addEventListener("click", async () => {
    const shareUrl = buildShareUrl(active.object_id, active.band);
    try {
      await navigator.clipboard.writeText(shareUrl);
      $("share-feedback").textContent = "Copied share URL to clipboard.";
    } catch {
      $("share-feedback").textContent = shareUrl;
    }
  });

  $("download-card-png")?.addEventListener("click", () => {
    downloadEvidenceCardPng(active);
    $("share-feedback").textContent = "Saved deterministic 1200×630 PNG card.";
  });
}

async function fetchAndAnalyze(rawId, preferredBand = null) {
  let cleanId;
  try {
    cleanId = validateCatalogId(rawId);
  } catch (err) {
    state.error = err.message;
    state.loading = false;
    renderResults();
    return;
  }

  state.objectId = cleanId;
  state.selectedBand = preferredBand;
  state.loading = true;
  state.error = null;
  renderPresets();
  renderResults();

  const url = buildFinkSourcesUrl(cleanId);
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    const resp = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!resp.ok) {
      throw new Error(`Fink public API returned HTTP ${resp.status}.`);
    }
    const text = await resp.text();
    if (text.length > MAX_BYTES) {
      throw new Error("Response exceeded the 2 MB single-object safety cap.");
    }
    const parsed = parseFinkJsonPreservingIds(text);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      throw new Error(`No public Rubin LSST alert rows were returned for diaObjectId ${cleanId}.`);
    }
    const sha256 = await sha256Hex(text);
    state.analysis = analyzeRecords(parsed);
    state.receipt = {
      url,
      bytes: text.length,
      sha256,
      retrievedAt: new Date().toISOString(),
    };
    state.loading = false;
    renderResults();
  } catch (err) {
    state.loading = false;
    state.error = err.name === "AbortError" ? "Fink API request timed out after 15 seconds." : err.message;
    renderResults();
  }
}

function init() {
  renderStaticReceipts();
  const params = new URLSearchParams(window.location.search);
  const queryObj = params.get("object");
  const queryBand = params.get("band");

  const initialId = queryObj || FEATURED_RUBIN_OBJECTS[0].id;
  state.objectId = initialId;
  const input = $("object-id-input");
  if (input) input.value = initialId;

  const form = $("rubin-query-form");
  if (form) {
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      fetchAndAnalyze(input.value);
    });
  }

  const limList = $("limitations-list");
  if (limList) {
    limList.innerHTML = RESEARCH_LIMITATIONS.map((item) => `<li>${escapeHtml(item)}</li>`).join("");
  }

  renderPresets();
  fetchAndAnalyze(initialId, queryBand);
}

init();

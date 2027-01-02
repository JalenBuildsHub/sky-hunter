/**
 * Deterministic Rubin/Fink public light-curve candidate triage engine.
 * Faithful JavaScript port of nymrel/labs lanes/sky/lane.py (commit a54398a).
 *
 * Candidate prioritization only — never a discovery, novelty claim,
 * classification, or calibrated statistical probability.
 */

export const FINK_ENDPOINT = "https://api.lsst.fink-portal.org/api/v1/sources";
export const FINK_PORTAL = "https://lsst.fink-portal.org/";
export const FINK_COLUMNS =
  "r:diaObjectId,r:diaSourceId,r:midpointMjdTai,r:band,r:psfFlux,r:psfFluxErr,r:reliability,r:glint_trail";
export const MAX_BYTES = 2_000_000;
export const MAX_ROWS = 10_000;
export const MAX_OBJECTS = 8;
export const BANDS = new Set(["u", "g", "r", "i", "z", "y"]);

export const RESEARCH_LIMITATIONS = [
  "Candidate ranking only, not a discovery, novelty claim, classification, or calibrated probability.",
  "Alerts are detection-selected difference-image flux, not total stellar flux or a complete light curve; non-detections and forced photometry are absent.",
  "Same-band TAI MJD-night grouping approximates independent visits; detector/systematic correlations and season/cadence still matter.",
  "Early LSST reliability scores are incompletely calibrated; raw flags, difference-image cutouts, forced photometry, external catalogues and independent astronomer review are required.",
  "No moving-object linkage, orbital inference, exoplanet confirmation, or submitted observation.",
];

const MAX_INT64 = 9223372036854775807n;

/**
 * Validate a 64-bit Rubin catalog ID as an exact decimal string.
 * Rejects floats, booleans, signs, leading zeroes, and values above 2^63 - 1.
 */
export function validateCatalogId(value) {
  if (typeof value === "boolean" || (typeof value !== "string" && typeof value !== "number")) {
    throw new Error("Catalog ID must be a decimal string");
  }
  if (typeof value === "number" && !Number.isSafeInteger(value)) {
    throw new Error("Unsafe numeric catalog ID (pass 64-bit IDs as decimal strings)");
  }
  const s = String(value).trim();
  if (!/^[1-9][0-9]{0,18}$/.test(s)) {
    throw new Error("Invalid Rubin diaObjectId (expected 1-19 positive digits)");
  }
  if (BigInt(s) > MAX_INT64) {
    throw new Error("Catalog ID exceeds signed 64-bit integer limit");
  }
  return s;
}

/**
 * Parse raw Fink JSON text while preserving 64-bit diaObjectId / diaSourceId
 * digits as exact strings (IEEE-754 doubles corrupt 18-19 digit IDs).
 */
export function parseFinkJsonPreservingIds(jsonText) {
  const quoted = jsonText.replace(
    /("r:(?:diaObjectId|diaSourceId)"\s*:\s*)(-?\d+)\b/g,
    '$1"$2"',
  );
  return JSON.parse(quoted);
}

function parseFiniteNumber(value) {
  if (typeof value === "boolean" || value === null || value === undefined || value === "") {
    throw new Error("Non-numeric measurement");
  }
  const n = Number(value);
  if (!Number.isFinite(n)) {
    throw new Error("Non-finite measurement");
  }
  return n;
}

function parseFlag(value) {
  if (value === null || value === undefined) return null;
  if (value === true) return true;
  if (value === false) return false;
  const s = String(value).toLowerCase();
  if (s === "1" || s === "true" || s === "t") return true;
  if (s === "0" || s === "false" || s === "f") return false;
  throw new Error("Unknown boolean flag");
}

export function normalizeRow(record) {
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    throw new Error("Row is not an object");
  }
  const object_id = validateCatalogId(record["r:diaObjectId"]);
  const source_id = validateCatalogId(record["r:diaSourceId"]);
  const band = record["r:band"];
  if (typeof band !== "string" || !BANDS.has(band)) {
    throw new Error("Invalid band");
  }
  const mjd = parseFiniteNumber(record["r:midpointMjdTai"]);
  const flux = parseFiniteNumber(record["r:psfFlux"]);
  const error = parseFiniteNumber(record["r:psfFluxErr"]);
  if (mjd < 50_000 || mjd > 100_000 || !(error > 0 && error <= 1e20) || Math.abs(flux) > 1e20) {
    throw new Error("Out-of-range measurement");
  }
  let reliability = record["r:reliability"];
  if (reliability !== null && reliability !== undefined) {
    reliability = parseFiniteNumber(reliability);
    if (reliability < 0 || reliability > 1) {
      throw new Error("Invalid reliability");
    }
  } else {
    reliability = null;
  }
  const glint = parseFlag(record["r:glint_trail"]);
  return { object_id, source_id, band, mjd, flux, error, reliability, glint };
}

export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  if (n === 0) throw new Error("Cannot compute median of empty list");
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function groupNightly(points) {
  const byDay = new Map();
  for (const p of points) {
    const day = Math.floor(p.mjd);
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(p);
  }
  return [...byDay.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([day, rows]) => ({
      day,
      flux: median(rows.map((r) => r.flux)),
      error: median(rows.map((r) => r.error)),
      rows,
    }));
}

/**
 * Evaluate one (object_id, band) group with the exact frozen rules of lane.py.
 * Returns a detailed band report distinguishing:
 *  - "candidate_requires_human_review" (passes all coverage + repeated-deviation gates)
 *  - "abstain_insufficient_coverage" (<7 same-band nights, recent gap >7d, or <5 baseline nights in 90d)
 *  - "no_repeated_deviation" (scorable coverage, but recent two nights do not show >=5sigma same-sign shift)
 */
export function evaluateBand(oid, band, rows) {
  const nights = groupNightly(rows);
  const baseReport = {
    object_id: oid,
    band,
    night_count: nights.length,
    observation_count: rows.length,
    nights,
    source_url: `${FINK_PORTAL}${oid}`,
  };

  if (nights.length < 7) {
    return {
      ...baseReport,
      status: "abstain_insufficient_coverage",
      reason: `Only ${nights.length} same-band TAI night(s); frozen rule requires at least 7 same-band nights.`,
      score: null,
      metrics: null,
    };
  }

  const recent = nights.slice(-2);
  const lastDay = recent[recent.length - 1].day;
  if (recent[1].day - recent[0].day > 7) {
    return {
      ...baseReport,
      status: "abstain_insufficient_coverage",
      reason: `Recent two nights are ${recent[1].day - recent[0].day} days apart (max 7 days allowed).`,
      score: null,
      metrics: null,
    };
  }

  const prior = nights
    .slice(0, -2)
    .filter((n) => lastDay - n.day > 0 && lastDay - n.day <= 90)
    .slice(-20);

  if (prior.length < 5) {
    return {
      ...baseReport,
      status: "abstain_insufficient_coverage",
      reason: `Only ${prior.length} baseline night(s) within 90 days before MJD ${lastDay} (min 5 required).`,
      score: null,
      metrics: null,
    };
  }

  const baseline = median(prior.map((p) => p.flux));
  const mad = median(prior.map((p) => Math.abs(p.flux - baseline)));
  const robustScatter = 1.4826 * mad;
  const medianError = median(prior.map((p) => p.error));
  const deviations = recent.map(
    (n) => (n.flux - baseline) / Math.hypot(Math.max(robustScatter, medianError), n.error),
  );

  const sameSign = deviations[0] * deviations[1] > 0;
  const strength = Math.min(Math.abs(deviations[0]), Math.abs(deviations[1]));
  const direction = deviations[0] > 0 ? "increased" : "decreased";

  const metrics = {
    baseline_nights: prior.length,
    recent_mjd_tai_bins: recent.map((n) => n.day),
    baseline_median_flux_njy: baseline,
    baseline_robust_scatter_njy: robustScatter,
    median_nightly_error_njy: medianError,
    recent_deviations: deviations,
    min_abs_deviation: strength,
    direction,
  };

  if (!sameSign || strength < 5) {
    return {
      ...baseReport,
      status: "no_repeated_deviation",
      reason: !sameSign
        ? "Latest two nights moved in opposite directions relative to the historical median."
        : `Minimum standardized deviation is ${strength.toFixed(2)} (threshold is 5.00 across both recent nights).`,
      score: 0,
      metrics,
    };
  }

  const score = Number(Math.min(1.0, strength / 20.0).toFixed(6));
  return {
    ...baseReport,
    status: "candidate_requires_human_review",
    reason: `Repeated same-band flux ${direction} on MJD ${recent[0].day} and ${recent[1].day} (min deviation ${strength.toFixed(2)}).`,
    score,
    metrics,
    limitations: [...RESEARCH_LIMITATIONS],
  };
}

function rowsEqual(a, b) {
  return (
    a.object_id === b.object_id &&
    a.source_id === b.source_id &&
    a.band === b.band &&
    a.mjd === b.mjd &&
    a.flux === b.flux &&
    a.error === b.error &&
    a.reliability === b.reliability &&
    a.glint === b.glint
  );
}

/**
 * Deterministically normalize, filter, and evaluate raw Fink alert records.
 */
export function analyzeRecords(records) {
  if (!Array.isArray(records) || records.length > MAX_ROWS) {
    throw new Error("Records must be a bounded list (<= 10,000 rows)");
  }
  const normalized = new Map();
  const conflicts = new Set();
  let malformedCount = 0;

  for (const record of records) {
    let row;
    try {
      row = normalizeRow(record);
    } catch {
      malformedCount += 1;
      continue;
    }
    const existing = normalized.get(row.source_id);
    if (existing && !rowsEqual(existing, row)) {
      conflicts.add(row.source_id);
    }
    normalized.set(row.source_id, row);
  }

  let glintExcluded = 0;
  let lowSnrExcluded = 0;
  const byGroup = new Map();

  for (const [sid, row] of normalized.entries()) {
    if (conflicts.has(sid)) continue;
    if (row.glint === true) {
      glintExcluded += 1;
      continue;
    }
    if (Math.abs(row.flux) / row.error < 5) {
      lowSnrExcluded += 1;
      continue;
    }
    const key = `${row.object_id}:${row.band}`;
    if (!byGroup.has(key)) byGroup.set(key, { oid: row.object_id, band: row.band, rows: [] });
    byGroup.get(key).rows.push(row);
  }

  const bandReports = [...byGroup.values()]
    .sort((a, b) => a.oid.localeCompare(b.oid) || a.band.localeCompare(b.band))
    .map(({ oid, band, rows }) => {
      const report = evaluateBand(oid, band, rows);
      const historical_flags = replayBandHistory(oid, band, rows);
      return { ...report, historical_flags };
    });

  const candidates = bandReports
    .filter((r) => r.status === "candidate_requires_human_review")
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || a.band.localeCompare(b.band));

  return {
    summary: {
      total_input_rows: records.length,
      unique_valid_rows: normalized.size - conflicts.size,
      malformed_excluded: malformedCount,
      conflict_excluded: conflicts.size,
      glint_excluded: glintExcluded,
      low_snr_excluded: lowSnrExcluded,
      bands_evaluated: bandReports.length,
      flagged_bands: candidates.length,
      historical_replay_flags: bandReports.reduce((acc, b) => acc + b.historical_flags.length, 0),
    },
    bandReports,
    candidates,
  };
}

/**
 * Chronological no-lookahead replay across every observed TAI night prefix
 * (faithful port of nymrel/labs/lanes/sky/replay.py).
 */
export function replayBandHistory(oid, band, rows) {
  const nights = groupNightly(rows);
  const flags = [];
  for (let i = 6; i < nights.length; i += 1) {
    const prefixRows = nights.slice(0, i + 1).flatMap((n) => n.rows);
    const res = evaluateBand(oid, band, prefixRows);
    if (res.status === "candidate_requires_human_review") {
      flags.push({
        observed_through_mjd_tai_bin: nights[i].day,
        score: res.score,
        direction: res.metrics.direction,
        min_abs_deviation: res.metrics.min_abs_deviation,
        recent_mjd_tai_bins: res.metrics.recent_mjd_tai_bins,
      });
    }
  }
  return flags;
}

export function buildFinkSourcesUrl(objectId) {
  const id = validateCatalogId(objectId);
  const params = new URLSearchParams({
    diaObjectId: id,
    columns: FINK_COLUMNS,
    "output-format": "json",
  });
  return `${FINK_ENDPOINT}?${params.toString()}`;
}

/**
 * Convert Modified Julian Date (TAI) to an approximate UTC calendar string (YYYY-MM-DD).
 * Offset between MJD 40587 (1970-01-01) is exact for date display; TAI-UTC leap seconds
 * are ~37s and noted in UI metadata.
 */
export function mjdToDateLabel(mjd) {
  const unixMs = (mjd - 40587) * 86_400_000;
  const d = new Date(unixMs);
  if (Number.isNaN(d.getTime())) return `MJD ${Math.floor(mjd)}`;
  return d.toISOString().slice(0, 10);
}

/**
 * Reproducible blind-recovery & statistical rigor primitives for Sky Hunter.
 *
 * Covers:
 *  1. NASA/IPAC IRSA CatWISE2020 / multi-epoch WISE proper-motion dipole triage
 *     (Backyard Worlds: Planet 9 & cold Y-dwarf candidate prioritization).
 *  2. Benjamini-Hochberg False Discovery Rate (FDR) control with explicit
 *     accounting of honest abstentions outside the tested hypothesis family.
 *  3. Synthetic blind-recovery evaluation with exact Wilson 95% confidence intervals
 *     and strict provenance separation between real public catalogs and synthetic
 *     validation benchmarks.
 *  4. Deterministic canonical JSON + SHA-256 candidate dossier digest & verification.
 *
 * Candidate prioritization and calibration tooling only — never an automated
 * astronomical discovery claim, orbital solution, or confirmed classification.
 */

export const DOSSIER_SCHEMA_VERSION = "sky-hunter.candidate-dossier.v1";
export const SCIENTIFIC_CLAIM_POSTURE = "candidate_prioritization_only_not_discovery";

export const DATA_PROVENANCES = new Set([
  "public_rubin_fink_alert",
  "public_alerce_broker",
  "public_irsa_catwise2020",
  "synthetic_validation_benchmark",
]);

export const DIPOLE_LIMITATIONS = [
  "Candidate prioritization only — never an automated Planet 9, Y-dwarf, brown-dwarf, or transient discovery claim.",
  "Synthetic validation benchmarks measure pipeline sensitivity/FDR on injected signals and never constitute real astronomical detections.",
  "CatWISE2020 / WISE proper-motion dipoles require unWISE/NEOWISE epoch-by-epoch blink inspection, artifact/latent vetting, parallax validation, and independent astronomer follow-up.",
  "Gaussian tail p-values used for Benjamini-Hochberg ranking assume approximately calibrated astrometric uncertainties and ignore unmodeled systematic blends.",
];

export const DEFAULT_DIPOLE_CONFIG = Object.freeze({
  minBaselineYr: 2.0,
  minW2Snr: 5.0,
  minPmSnr: 5.0,
  minPmMasYr: 100.0,
  minColorW1W2: 1.5,
  minDipoleCosine: 0.85,
  minSpeedRatio: 0.5,
  maxSpeedRatio: 2.0,
});

const WILSON_Z_95 = 1.959963984540054;
const MAS_PER_DEG = 3_600_000;

function requireFinite(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${label} must be a finite number`);
  }
  return value;
}

function requirePositiveFinite(value, label) {
  const n = requireFinite(value, label);
  if (n <= 0) {
    throw new Error(`${label} must be > 0`);
  }
  return n;
}

/**
 * Complementary error function erfc(x) via Chebyshev rational approximation
 * (Numerical Recipes erfcc; fractional accuracy < 1.2e-7 across all x >= 0).
 */
export function erfc(x) {
  requireFinite(x, "erfc input");
  const z = Math.abs(x);
  if (z === 0) return 1;
  const t = 1 / (1 + 0.5 * z);
  const ans =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t *
          (1.00002368 +
            t *
              (0.37409196 +
                t *
                  (0.09678418 +
                    t *
                      (-0.18628806 +
                        t *
                          (0.27886807 +
                            t *
                              (-1.13520398 +
                                t *
                                  (1.48851587 +
                                    t * (-0.82215223 + t * 0.17087277)))))))),
    );
  const clamped = Math.min(1, Math.max(0, ans));
  return x >= 0 ? clamped : Math.min(2, Math.max(0, 2 - clamped));
}

/**
 * Two-sided standard-normal survival probability P(|Z| >= |z|).
 */
export function twoSidedNormalPValue(zScore) {
  const z = Math.abs(requireFinite(zScore, "zScore"));
  if (z === 0) return 1;
  return erfc(z / Math.SQRT2);
}

/**
 * Evaluate split-epoch angular displacement against catalog proper motion vector.
 * Returns cosine alignment and speed ratio to reject misaligned ghosts/blends.
 */
export function checkSplitEpochDipoleCoherence(candidate, totalPmMasYr) {
  const epochKeys = [
    "epoch1_ra_deg",
    "epoch1_dec_deg",
    "epoch2_ra_deg",
    "epoch2_dec_deg",
    "epoch_delta_yr",
  ];
  const presentCount = epochKeys.filter(
    (k) => candidate[k] !== undefined && candidate[k] !== null,
  ).length;
  if (presentCount === 0) {
    return { checked: false, aligned: true, cosine_alignment: null, speed_ratio: null };
  }
  if (presentCount !== epochKeys.length) {
    throw new Error(
      "Split-epoch astrometry requires all 5 fields: epoch1_ra_deg, epoch1_dec_deg, epoch2_ra_deg, epoch2_dec_deg, epoch_delta_yr",
    );
  }

  const ra1 = requireFinite(candidate.epoch1_ra_deg, "epoch1_ra_deg");
  const dec1 = requireFinite(candidate.epoch1_dec_deg, "epoch1_dec_deg");
  const ra2 = requireFinite(candidate.epoch2_ra_deg, "epoch2_ra_deg");
  const dec2 = requireFinite(candidate.epoch2_dec_deg, "epoch2_dec_deg");
  const dt = requirePositiveFinite(candidate.epoch_delta_yr, "epoch_delta_yr");
  if (ra1 < 0 || ra1 >= 360 || ra2 < 0 || ra2 >= 360 || dec1 < -90 || dec1 > 90 || dec2 < -90 || dec2 > 90) {
    throw new Error("Split-epoch sky coordinates out of range");
  }

  let dra = ra2 - ra1;
  if (dra > 180) dra -= 360;
  if (dra < -180) dra += 360;
  const ddec = dec2 - dec1;
  const meanDecRad = (((dec1 + dec2) / 2) * Math.PI) / 180;

  const empPmRa = (dra * Math.cos(meanDecRad) * MAS_PER_DEG) / dt;
  const empPmDec = (ddec * MAS_PER_DEG) / dt;
  const empSpeed = Math.hypot(empPmRa, empPmDec);

  if (totalPmMasYr === 0 || empSpeed === 0) {
    return {
      checked: true,
      aligned: totalPmMasYr === 0 && empSpeed === 0,
      cosine_alignment: totalPmMasYr === 0 && empSpeed === 0 ? 1 : 0,
      speed_ratio: totalPmMasYr === 0 ? null : 0,
      empirical_pm_mas_yr: empSpeed,
    };
  }

  const dot = candidate.pmra_mas_yr * empPmRa + candidate.pmdec_mas_yr * empPmDec;
  const cosine = Math.max(-1, Math.min(1, dot / (totalPmMasYr * empSpeed)));
  const speedRatio = empSpeed / totalPmMasYr;

  return {
    checked: true,
    aligned: null, // evaluated against config thresholds by caller
    cosine_alignment: Number(cosine.toFixed(6)),
    speed_ratio: Number(speedRatio.toFixed(6)),
    empirical_pm_mas_yr: Number(empSpeed.toFixed(3)),
  };
}

/**
 * Score a CatWISE2020 / multi-epoch WISE proper-motion dipole source.
 *
 * Status values:
 *  - "rejected_artifact_or_confusion": WISE W1/W2 cc_flags contamination or misaligned split-epoch dipole
 *  - "abstain_insufficient_baseline": epoch baseline < minBaselineYr or W2 SNR < minW2Snr
 *  - "candidate_requires_human_review": clean, sufficient baseline, high PM SNR + speed + cold W1-W2 / W1 dropout
 *  - "below_threshold": clean, scorable source that did not cross candidate thresholds (retained in FDR family)
 */
export function scoreProperMotionDipole(candidate, userConfig = {}) {
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    throw new Error("Dipole candidate must be an object");
  }
  const config = { ...DEFAULT_DIPOLE_CONFIG, ...userConfig };

  const id = typeof candidate.id === "string" ? candidate.id.trim() : "";
  if (!id) {
    throw new Error("Dipole candidate requires a non-empty string id");
  }

  const provenance = candidate.provenance;
  if (typeof provenance !== "string" || !DATA_PROVENANCES.has(provenance)) {
    throw new Error(
      `Invalid provenance "${String(provenance)}"; expected one of: ${[...DATA_PROVENANCES].join(", ")}`,
    );
  }

  const ra = requireFinite(candidate.ra_deg, "ra_deg");
  const dec = requireFinite(candidate.dec_deg, "dec_deg");
  if (ra < 0 || ra >= 360 || dec < -90 || dec > 90) {
    throw new Error("Sky coordinates out of valid range (ra in [0,360), dec in [-90,90])");
  }

  const pmra = requireFinite(candidate.pmra_mas_yr, "pmra_mas_yr");
  const pmdec = requireFinite(candidate.pmdec_mas_yr, "pmdec_mas_yr");
  const sigPmra = requirePositiveFinite(candidate.sig_pmra_mas_yr, "sig_pmra_mas_yr");
  const sigPmdec = requirePositiveFinite(candidate.sig_pmdec_mas_yr, "sig_pmdec_mas_yr");
  const baselineYr = requirePositiveFinite(candidate.epoch_baseline_yr, "epoch_baseline_yr");
  const w2Mag = requireFinite(candidate.w2_mag, "w2_mag");
  const w2Snr = requireFinite(candidate.w2_snr, "w2_snr");
  if (w2Snr < 0) {
    throw new Error("w2_snr must be >= 0");
  }

  const w1Dropout = candidate.w1_dropout === true;
  let w1Mag = null;
  let w1MinusW2 = null;
  if (!w1Dropout) {
    if (candidate.w1_mag !== undefined && candidate.w1_mag !== null) {
      w1Mag = requireFinite(candidate.w1_mag, "w1_mag");
      w1MinusW2 = Number((w1Mag - w2Mag).toFixed(4));
    }
  }

  const ccFlags = candidate.cc_flags === undefined || candidate.cc_flags === null ? "0000" : String(candidate.cc_flags);
  if (!/^[0-9a-zA-Z]{2,4}$/.test(ccFlags)) {
    throw new Error("cc_flags must be a 2-to-4 character WISE contamination flag string");
  }
  const w1w2Contaminated = ccFlags[0] !== "0" || ccFlags[1] !== "0";

  const totalPm = Math.hypot(pmra, pmdec);
  const sigmaPm =
    totalPm > 0
      ? Math.hypot(pmra * sigPmra, pmdec * sigPmdec) / totalPm
      : Math.max(sigPmra, sigPmdec);
  const pmSnr = totalPm / sigmaPm;

  const coherenceRaw = checkSplitEpochDipoleCoherence(candidate, totalPm);
  const coherenceAligned = !coherenceRaw.checked
    ? true
    : coherenceRaw.cosine_alignment >= config.minDipoleCosine &&
      coherenceRaw.speed_ratio !== null &&
      coherenceRaw.speed_ratio >= config.minSpeedRatio &&
      coherenceRaw.speed_ratio <= config.maxSpeedRatio;

  const coldColorPass = w1Dropout || (w1MinusW2 !== null && w1MinusW2 >= config.minColorW1W2);

  const metrics = {
    ra_deg: ra,
    dec_deg: dec,
    total_pm_mas_yr: Number(totalPm.toFixed(4)),
    sigma_pm_mas_yr: Number(sigmaPm.toFixed(4)),
    pm_snr: Number(pmSnr.toFixed(4)),
    epoch_baseline_yr: baselineYr,
    w1_mag: w1Mag,
    w2_mag: w2Mag,
    w2_snr: w2Snr,
    w1_dropout: w1Dropout,
    w1_minus_w2: w1MinusW2,
    cold_color_pass: coldColorPass,
    cc_flags: ccFlags,
    split_epoch_coherence: {
      ...coherenceRaw,
      aligned: coherenceAligned,
    },
  };

  const base = {
    id,
    provenance,
    is_synthetic_benchmark: provenance === "synthetic_validation_benchmark",
    claim_posture: SCIENTIFIC_CLAIM_POSTURE,
    metrics,
    limitations: [...DIPOLE_LIMITATIONS],
  };

  if (w1w2Contaminated) {
    return {
      ...base,
      status: "rejected_artifact_or_confusion",
      reason: `WISE W1/W2 contamination flag active (cc_flags="${ccFlags}").`,
      score: 0,
      p_value: null,
    };
  }

  if (baselineYr < config.minBaselineYr || w2Snr < config.minW2Snr) {
    return {
      ...base,
      status: "abstain_insufficient_baseline",
      reason:
        baselineYr < config.minBaselineYr
          ? `Epoch baseline ${baselineYr.toFixed(2)} yr is below frozen ${config.minBaselineYr.toFixed(2)} yr floor.`
          : `W2 SNR ${w2Snr.toFixed(2)} is below frozen ${config.minW2Snr.toFixed(2)} floor.`,
      score: null,
      p_value: null,
    };
  }

  if (!coherenceAligned) {
    return {
      ...base,
      status: "rejected_artifact_or_confusion",
      reason: `Split-epoch dipole vector misaligned (cosine ${coherenceRaw.cosine_alignment}, speed ratio ${coherenceRaw.speed_ratio}).`,
      score: 0,
      p_value: null,
    };
  }

  const pValue = twoSidedNormalPValue(pmSnr);
  const meetsCandidateGates =
    pmSnr >= config.minPmSnr && totalPm >= config.minPmMasYr && coldColorPass;

  if (!meetsCandidateGates) {
    const reasons = [];
    if (pmSnr < config.minPmSnr) reasons.push(`PM SNR ${pmSnr.toFixed(2)} < ${config.minPmSnr}`);
    if (totalPm < config.minPmMasYr) reasons.push(`PM ${totalPm.toFixed(1)} < ${config.minPmMasYr} mas/yr`);
    if (!coldColorPass) reasons.push(`W1-W2 color below cold threshold (${config.minColorW1W2} mag)`);
    return {
      ...base,
      status: "below_threshold",
      reason: `Clean scorable source did not cross candidate gates (${reasons.join("; ")}).`,
      score: 0,
      p_value: pValue,
    };
  }

  const score = Number(Math.min(1.0, pmSnr / 20.0).toFixed(6));
  return {
    ...base,
    status: "candidate_requires_human_review",
    reason: `Clean multi-epoch cold dipole (PM ${totalPm.toFixed(1)} ± ${sigmaPm.toFixed(1)} mas/yr, SNR ${pmSnr.toFixed(2)}). Requires blink & cutout vetting.`,
    score,
    p_value: pValue,
  };
}

/**
 * Benjamini-Hochberg (1995) step-up False Discovery Rate (FDR) control.
 *
 * Items with p_value === null (honest abstentions or pre-filtered artifacts) are
 * explicitly excluded from the tested family size m and never marked fdr_retained.
 */
export function applyBenjaminiHochberg(items, alpha = 0.05) {
  if (!Array.isArray(items)) {
    throw new Error("items must be an array");
  }
  requireFinite(alpha, "alpha");
  if (alpha <= 0 || alpha >= 1) {
    throw new Error("alpha must lie strictly in (0, 1)");
  }

  const tested = [];
  const excluded = [];

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (!item || typeof item !== "object" || typeof item.id !== "string" || !item.id.trim()) {
      throw new Error(`Item at index ${i} requires a non-empty string id`);
    }
    if (item.p_value === null || item.p_value === undefined) {
      excluded.push({ index: i, item });
      continue;
    }
    const p = requireFinite(item.p_value, `items[${i}].p_value`);
    if (p < 0 || p > 1) {
      throw new Error(`items[${i}].p_value must lie in [0, 1]`);
    }
    tested.push({ index: i, id: item.id, p, item });
  }

  const m = tested.length;
  tested.sort((a, b) => a.p - b.p || a.id.localeCompare(b.id) || a.index - b.index);

  const qValues = new Array(m);
  let runningMin = 1;
  for (let i = m - 1; i >= 0; i -= 1) {
    const rank = i + 1;
    const rawQ = Math.min(1, (tested[i].p * m) / rank);
    runningMin = Math.min(runningMin, rawQ);
    qValues[i] = runningMin;
  }

  let thresholdRankK = 0;
  for (let i = 0; i < m; i += 1) {
    const rank = i + 1;
    if (tested[i].p <= (rank / m) * alpha) {
      thresholdRankK = rank;
    }
  }

  const enrichedByIndex = new Array(items.length);
  for (let i = 0; i < m; i += 1) {
    const rank = i + 1;
    const { index, item } = tested[i];
    enrichedByIndex[index] = {
      ...item,
      bh_rank: rank,
      q_value: qValues[i],
      fdr_retained: rank <= thresholdRankK,
      claim_posture: SCIENTIFIC_CLAIM_POSTURE,
    };
  }
  for (const { index, item } of excluded) {
    enrichedByIndex[index] = {
      ...item,
      bh_rank: null,
      q_value: null,
      fdr_retained: false,
      claim_posture: SCIENTIFIC_CLAIM_POSTURE,
    };
  }

  return {
    alpha,
    total_count: items.length,
    tested_count: m,
    abstained_or_excluded_count: excluded.length,
    retained_count: thresholdRankK,
    threshold_rank_k: thresholdRankK,
    items: enrichedByIndex,
  };
}

/**
 * Exact Wilson score 95% binomial confidence interval.
 * Matches the Nymrel Labs benchmark convention (e.g., 0/3 -> upper bound 56.15%).
 */
export function wilsonInterval95(successes, trials) {
  if (!Number.isInteger(successes) || !Number.isInteger(trials) || trials < 0 || successes < 0 || successes > trials) {
    throw new Error("wilsonInterval95 requires integers with 0 <= successes <= trials");
  }
  if (trials === 0) {
    return { k: 0, n: 0, rate: null, lower: 0, upper: 1 };
  }
  const p = successes / trials;
  const z2 = WILSON_Z_95 * WILSON_Z_95;
  const denom = 1 + z2 / trials;
  const center = (p + z2 / (2 * trials)) / denom;
  const half = (WILSON_Z_95 / denom) * Math.sqrt((p * (1 - p)) / trials + z2 / (4 * trials * trials));
  return {
    k: successes,
    n: trials,
    rate: p,
    lower: successes === 0 ? 0 : Math.max(0, center - half),
    upper: successes === trials ? 1 : Math.min(1, center + half),
  };
}

/**
 * Evaluate a labeled SYNTHETIC blind-recovery benchmark cohort.
 * Strictly rejects any non-synthetic provenance so real catalog lookups can never
 * be misrepresented as ground-truth validation.
 */
export function evaluateBlindRecovery(cohort) {
  if (!Array.isArray(cohort)) {
    throw new Error("Blind-recovery cohort must be an array");
  }

  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  let abstainedPositives = 0;
  let abstainedNegatives = 0;

  for (let i = 0; i < cohort.length; i += 1) {
    const row = cohort[i];
    if (!row || typeof row !== "object") {
      throw new Error(`Cohort row ${i} must be an object`);
    }
    if (row.provenance !== "synthetic_validation_benchmark") {
      throw new Error(
        `Blind-recovery ground-truth evaluation requires provenance="synthetic_validation_benchmark" (got "${String(row.provenance)}")`,
      );
    }
    if (typeof row.injected_truth !== "boolean") {
      throw new Error(`Cohort row ${i} requires boolean injected_truth`);
    }

    const isAbstained =
      row.status === "abstain_insufficient_baseline" ||
      row.status === "abstain_insufficient_coverage";
    const isFlagged =
      row.status === "candidate_requires_human_review" && row.fdr_retained !== false;

    if (isAbstained) {
      if (row.injected_truth) abstainedPositives += 1;
      else abstainedNegatives += 1;
    } else if (row.injected_truth) {
      if (isFlagged) tp += 1;
      else fn += 1;
    } else if (isFlagged) {
      fp += 1;
    } else {
      tn += 1;
    }
  }

  const totalPositives = tp + fn + abstainedPositives;
  const scorablePositives = tp + fn;
  const flaggedTotal = tp + fp;

  return {
    provenance: "synthetic_validation_benchmark",
    claim_posture: SCIENTIFIC_CLAIM_POSTURE,
    total_count: cohort.length,
    tp,
    fp,
    tn,
    fn,
    abstained_positives: abstainedPositives,
    abstained_negatives: abstainedNegatives,
    scorable_recall: scorablePositives > 0 ? tp / scorablePositives : null,
    overall_recall: totalPositives > 0 ? tp / totalPositives : null,
    precision: flaggedTotal > 0 ? tp / flaggedTotal : null,
    empirical_fdr: flaggedTotal > 0 ? fp / flaggedTotal : 0,
    scorable_recall_wilson95: wilsonInterval95(tp, scorablePositives),
    overall_recall_wilson95: wilsonInterval95(tp, totalPositives),
  };
}

/**
 * Deterministic canonical JSON serializer with recursive lexicographic key sorting.
 * Fails closed on NaN, Infinity, BigInt, undefined, symbols, or functions.
 */
export function canonicalJson(value) {
  if (value === null) return "null";
  const kind = typeof value;
  if (kind === "boolean") return value ? "true" : "false";
  if (kind === "number") {
    if (!Number.isFinite(value)) {
      throw new Error("Canonical JSON forbids non-finite numbers (NaN/Infinity)");
    }
    return Object.is(value, -0) ? "0" : JSON.stringify(value);
  }
  if (kind === "string") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  }
  if (kind === "object") {
    const keys = Object.keys(value).sort();
    const parts = keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`);
    return `{${parts.join(",")}}`;
  }
  throw new Error(`Unsupported value type in canonical JSON: ${kind}`);
}

/**
 * Compute lowercase 64-character SHA-256 hex digest using Web Crypto (Node >=20 & browsers).
 */
export async function sha256Hex(text) {
  if (typeof text !== "string") {
    throw new Error("sha256Hex input must be a string");
  }
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Build a reproducible, tamper-evident candidate dossier with a deterministic SHA-256 digest.
 */
export async function buildCandidateDossier({ provenance, pipeline, payload, notes = [] }) {
  if (typeof provenance !== "string" || !DATA_PROVENANCES.has(provenance)) {
    throw new Error(
      `Dossier provenance must be one of: ${[...DATA_PROVENANCES].join(", ")}`,
    );
  }
  if (typeof pipeline !== "string" || !pipeline.trim()) {
    throw new Error("Dossier requires a non-empty pipeline identifier");
  }
  if (!Array.isArray(notes) || notes.some((n) => typeof n !== "string")) {
    throw new Error("Dossier notes must be an array of strings");
  }
  if (payload === undefined) {
    throw new Error("Dossier payload is required");
  }

  const envelope = {
    schema_version: DOSSIER_SCHEMA_VERSION,
    claim_posture: SCIENTIFIC_CLAIM_POSTURE,
    data_provenance: provenance,
    is_synthetic_benchmark: provenance === "synthetic_validation_benchmark",
    pipeline: pipeline.trim(),
    limitations: [...DIPOLE_LIMITATIONS],
    notes: [...notes],
    payload,
  };

  const payload_sha256 = await sha256Hex(canonicalJson(envelope));
  return { ...envelope, payload_sha256 };
}

/**
 * Recompute and verify a candidate dossier's canonical SHA-256 digest and scientific guardrails.
 */
export async function verifyDossierDigest(dossier) {
  const issues = [];
  if (!dossier || typeof dossier !== "object" || Array.isArray(dossier)) {
    return { ok: false, expected: null, actual: null, issues: ["Dossier must be an object"] };
  }
  if (dossier.schema_version !== DOSSIER_SCHEMA_VERSION) {
    issues.push(`Unexpected schema_version: ${String(dossier.schema_version)}`);
  }
  if (dossier.claim_posture !== SCIENTIFIC_CLAIM_POSTURE) {
    issues.push(`claim_posture must be "${SCIENTIFIC_CLAIM_POSTURE}"`);
  }
  if (!DATA_PROVENANCES.has(dossier.data_provenance)) {
    issues.push(`Unknown data_provenance: ${String(dossier.data_provenance)}`);
  }
  const expectedSynthetic = dossier.data_provenance === "synthetic_validation_benchmark";
  if (dossier.is_synthetic_benchmark !== expectedSynthetic) {
    issues.push("is_synthetic_benchmark disagrees with data_provenance");
  }
  if (!Array.isArray(dossier.limitations) || dossier.limitations.length === 0) {
    issues.push("Dossier must preserve non-empty scientific limitations");
  }
  if (typeof dossier.payload_sha256 !== "string" || !/^[0-9a-f]{64}$/.test(dossier.payload_sha256)) {
    issues.push("payload_sha256 must be a 64-character lowercase hex digest");
  }

  const { payload_sha256, ...envelope } = dossier;
  let actual = null;
  try {
    actual = await sha256Hex(canonicalJson(envelope));
  } catch (err) {
    issues.push(`Canonicalization failed: ${err.message}`);
  }
  if (actual !== null && actual !== payload_sha256) {
    issues.push("SHA-256 digest mismatch (dossier payload or metadata was modified)");
  }

  return {
    ok: issues.length === 0,
    expected: typeof payload_sha256 === "string" ? payload_sha256 : null,
    actual,
    issues,
  };
}

/**
 * Published aggregate receipts from https://github.com/nymrel/labs (commit a54398a, 2026-12-31).
 *
 * Strictly obeys nymrel/labs lanes/sky/sources.json release_policy:
 * contains ONLY published aggregate metrics, receipts, and object IDs — NEVER raw Fink dumps.
 * Visitors can fetch live public photometry directly from api.lsst.fink-portal.org on demand.
 */

export const LABS_COMMIT = "a54398a22a84a7395349ed32daa1d2ac6d3dbbb8";
export const LABS_SKY_URL = `https://github.com/nymrel/labs/tree/${LABS_COMMIT}/lanes/sky`;

export const FEATURED_RUBIN_OBJECTS = [
  {
    id: "313699514821640259",
    label: "313699514821640259",
    tag: "Replay Flag · i-band Brightening",
    summary:
      "Documented Rubin/Fink replay example. Historical no-lookahead replay flagged repeated i-band flux increase on MJD 61041–61043 (score 1.000, min dev 54.93).",
    replayBand: "i",
    replayStatus: "candidate_requires_human_review",
    replayScore: 1.0,
    replayMetrics: {
      baseline_nights: 7,
      recent_mjd_tai_bins: [61042, 61043],
      baseline_median_flux_njy: -7596.98,
      baseline_robust_scatter_njy: 594.83,
      min_abs_deviation: 56.02,
      direction: "increased",
    },
  },
  {
    id: "313761043604045880",
    label: "313761043604045880",
    tag: "Replay Flag · i-band Fade",
    summary:
      "Documented Rubin/Fink replay example. Historical no-lookahead replay flagged repeated i-band flux decrease on MJD 61389–61400 (score 0.601, min dev 12.01).",
    replayBand: "i",
    replayStatus: "candidate_requires_human_review",
    replayScore: 0.600623,
    replayMetrics: {
      baseline_nights: 7,
      recent_mjd_tai_bins: [61389, 61393],
      baseline_median_flux_njy: 15890.44,
      baseline_robust_scatter_njy: 425.24,
      min_abs_deviation: 12.01,
      direction: "decreased",
    },
  },
  {
    id: "170028510695916335",
    label: "170028510695916335",
    tag: "Frozen Cohort · Honest Abstention",
    summary:
      "Dec 2026 Fink TNS SN Ia proxy cohort (4 nights inside the frozen Dec 1–15 window); live full history still demonstrates explicit abstention whenever cadence/coverage fails the frozen gate.",
    replayBand: "r",
    replayStatus: "abstain_insufficient_coverage",
    replayScore: null,
    replayMetrics: null,
  },
];

export const PUBLISHED_REPLAY_RECEIPT = {
  retrieved_at_utc: "2026-12-31T08:04:48Z",
  sha256: "0c346fb2686c16e3591afb443e8892d29e4ddee5b5180ec7285273cb2391f29b",
  actual_rows: 911,
  observed_bins: 85,
  first_mjd_tai_bin: 60989,
  last_mjd_tai_bin: 61405,
  flag_count_not_independent_events: 4,
};

export const PUBLISHED_PROXY_BENCHMARK = {
  methodology: "rubin-event-window-v1",
  manifest_sha256: "568720be6d3b628dfa041ff67b75320b1b74730ccec170d550b1774e5a5ee02c",
  cohort_objects: 3,
  total_observations: 1053,
  positive_abstain: 3,
  coverage: "0 / 3 (Wilson 95% upper bound 56.15%)",
  scientific_status: "broker_tag_positive_recovery_proxy_only",
  lesson:
    "All 31 quality-passing band/day opportunities had at most 1–4 historical same-band nights (below the frozen 7-night minimum). A rigorous abstention is distinct from a true negative.",
};

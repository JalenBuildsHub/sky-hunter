import assert from "node:assert/strict";
import test from "node:test";
import {
  analyzeRecords,
  buildFinkSourcesUrl,
  evaluateBand,
  MAX_ROWS,
  mjdToDateLabel,
  parseFinkJsonPreservingIds,
  replayBandHistory,
  validateCatalogId,
} from "../lib/rubin-triage.mjs";
import {
  FEATURED_RUBIN_OBJECTS,
  LABS_COMMIT,
  PUBLISHED_PROXY_BENCHMARK,
  PUBLISHED_REPLAY_RECEIPT,
} from "../lib/published-receipts.mjs";

function makeRow(overrides = {}) {
  return {
    "r:diaObjectId": "313699514821640259",
    "r:diaSourceId": "100000000000000001",
    "r:midpointMjdTai": 61000.1,
    "r:band": "i",
    "r:psfFlux": 1000,
    "r:psfFluxErr": 50,
    "r:reliability": 0.95,
    "r:glint_trail": false,
    ...overrides,
  };
}

function makeBrighteningSequence(direction = 1) {
  return [
    ...Array.from({ length: 6 }, (_, idx) =>
      makeRow({
        "r:diaSourceId": String(100 + idx),
        "r:midpointMjdTai": 61000 + idx * 4 + 0.2,
        "r:psfFlux": 1000 + (idx % 2 === 0 ? 20 : -20),
        "r:psfFluxErr": 50,
      }),
    ),
    makeRow({
      "r:diaSourceId": "201",
      "r:midpointMjdTai": 61024.2,
      "r:psfFlux": 1000 + direction * 3500,
      "r:psfFluxErr": 80,
    }),
    makeRow({
      "r:diaSourceId": "202",
      "r:midpointMjdTai": 61025.3,
      "r:psfFlux": 1000 + direction * 3800,
      "r:psfFluxErr": 80,
    }),
  ];
}

test("64-bit Rubin catalog IDs stay exact strings without IEEE-754 corruption", () => {
  const raw =
    '[{"r:diaObjectId":313699514821640259,"r:diaSourceId":171413872243638287,"r:band":"i","r:midpointMjdTai":61042.1,"r:psfFlux":1200,"r:psfFluxErr":40,"r:reliability":0.9,"r:glint_trail":false}]';
  const parsed = parseFinkJsonPreservingIds(raw);
  assert.equal(parsed[0]["r:diaObjectId"], "313699514821640259");
  assert.equal(parsed[0]["r:diaSourceId"], "171413872243638287");
  assert.equal(validateCatalogId("313699514821640259"), "313699514821640259");
  assert.throws(() => validateCatalogId("0123"), /Invalid Rubin/);
  assert.throws(() => validateCatalogId("9999999999999999999"), /64-bit/);
  assert.throws(() => validateCatalogId(313699514821640259), /Unsafe numeric/);
  assert.throws(() => validateCatalogId(123.45), /Unsafe numeric/);
});

test("repeated same-band brightening triggers candidate_requires_human_review", () => {
  const rows = [
    ...Array.from({ length: 6 }, (_, idx) =>
      makeRow({
        "r:diaSourceId": String(100 + idx),
        "r:midpointMjdTai": 61000 + idx * 4 + 0.2,
        "r:psfFlux": 1000 + (idx % 2 === 0 ? 20 : -20),
        "r:psfFluxErr": 50,
      }),
    ),
    makeRow({ "r:diaSourceId": "201", "r:midpointMjdTai": 61041.2, "r:psfFlux": 4500, "r:psfFluxErr": 80 }),
    makeRow({ "r:diaSourceId": "202", "r:midpointMjdTai": 61042.3, "r:psfFlux": 4800, "r:psfFluxErr": 80 }),
  ];

  const out = analyzeRecords(rows);
  assert.equal(out.candidates.length, 1);
  assert.equal(out.candidates[0].status, "candidate_requires_human_review");
  assert.equal(out.candidates[0].metrics.direction, "increased");
  assert.ok(out.candidates[0].score > 0.5 && out.candidates[0].score <= 1.0);
});

test("repeated same-band fade (including negative difference flux) triggers decreased candidate", () => {
  const rows = [
    ...Array.from({ length: 6 }, (_, idx) =>
      makeRow({
        "r:diaSourceId": String(600 + idx),
        "r:midpointMjdTai": 61100 + idx * 3 + 0.1,
        "r:psfFlux": -1000,
        "r:psfFluxErr": 40,
      }),
    ),
    makeRow({ "r:diaSourceId": "610", "r:midpointMjdTai": 61120.2, "r:psfFlux": -3000, "r:psfFluxErr": 50 }),
    makeRow({ "r:diaSourceId": "611", "r:midpointMjdTai": 61121.3, "r:psfFlux": -3500, "r:psfFluxErr": 50 }),
  ];

  const out = analyzeRecords(rows);
  assert.equal(out.candidates.length, 1);
  assert.equal(out.candidates[0].metrics.direction, "decreased");
});

test("fewer than 7 same-band nights produces explicit abstention", () => {
  const rows = Array.from({ length: 5 }, (_, idx) =>
    makeRow({
      "r:diaSourceId": String(300 + idx),
      "r:midpointMjdTai": 61000 + idx * 2 + 0.1,
      "r:psfFlux": 5000,
      "r:psfFluxErr": 50,
    }),
  );
  const out = analyzeRecords(rows);
  assert.equal(out.candidates.length, 0);
  assert.equal(out.bandReports.length, 1);
  assert.equal(out.bandReports[0].status, "abstain_insufficient_coverage");
  assert.equal(out.bandReports[0].score, null);
});

test("same-night repeated visits collapse to one TAI night and do not inflate significance", () => {
  const rows = makeBrighteningSequence(1);
  rows[rows.length - 1]["r:midpointMjdTai"] = 61024.8; // same TAI night as 61024.2
  const out = analyzeRecords(rows);
  assert.equal(out.candidates.length, 0);
  assert.equal(out.bandReports[0].night_count, 7);
  assert.equal(out.bandReports[0].status, "no_repeated_deviation");
});

test("different photometric bands are never conflated into one light curve", () => {
  const rows = makeBrighteningSequence(1);
  rows[rows.length - 1]["r:band"] = "g";
  const out = analyzeRecords(rows);
  assert.equal(out.candidates.length, 0);
  assert.equal(out.bandReports.length, 2);
});

test("recent gap exceeding 7 days and stale baselines (>90 days) produce explicit abstention", () => {
  const gapRows = makeBrighteningSequence(1);
  gapRows[gapRows.length - 1]["r:midpointMjdTai"] = 61040.3; // 16 days after 61024.2
  const gapOut = analyzeRecords(gapRows);
  assert.equal(gapOut.candidates.length, 0);
  assert.equal(gapOut.bandReports[0].status, "abstain_insufficient_coverage");
  assert.match(gapOut.bandReports[0].reason, /max 7 days/);

  const staleRows = [
    ...Array.from({ length: 6 }, (_, idx) =>
      makeRow({
        "r:diaSourceId": String(700 + idx),
        "r:midpointMjdTai": 60800 + idx * 3,
        "r:psfFlux": 1000,
        "r:psfFluxErr": 40,
      }),
    ),
    makeRow({ "r:diaSourceId": "710", "r:midpointMjdTai": 61020.2, "r:psfFlux": 5000, "r:psfFluxErr": 60 }),
    makeRow({ "r:diaSourceId": "711", "r:midpointMjdTai": 61021.3, "r:psfFlux": 5200, "r:psfFluxErr": 60 }),
  ];
  const staleOut = analyzeRecords(staleRows);
  assert.equal(staleOut.candidates.length, 0);
  assert.equal(staleOut.bandReports[0].status, "abstain_insufficient_coverage");
  assert.match(staleOut.bandReports[0].reason, /within 90 days/);
});

test("glint flags, low-SNR detections, and conflicting source IDs are excluded", () => {
  const rows = [
    makeRow({ "r:diaSourceId": "401", "r:glint_trail": true }),
    makeRow({ "r:diaSourceId": "402", "r:psfFlux": 100, "r:psfFluxErr": 50 }), // SNR 2 < 5
    makeRow({ "r:diaSourceId": "403", "r:psfFlux": 1000, "r:psfFluxErr": 50 }),
    makeRow({ "r:diaSourceId": "403", "r:psfFlux": 2000, "r:psfFluxErr": 50 }), // conflicting duplicate
  ];
  const out = analyzeRecords(rows);
  assert.equal(out.summary.glint_excluded, 1);
  assert.equal(out.summary.low_snr_excluded, 1);
  assert.equal(out.summary.conflict_excluded, 1);
  assert.equal(out.bandReports.length, 0);
});

test("single outlier night followed by opposite sign does not trigger candidate flag", () => {
  const rows = [
    ...Array.from({ length: 5 }, (_, idx) =>
      makeRow({ "r:diaSourceId": String(500 + idx), "r:midpointMjdTai": 61000 + idx * 3, "r:psfFlux": 1000, "r:psfFluxErr": 50 }),
    ),
    makeRow({ "r:diaSourceId": "510", "r:midpointMjdTai": 61020, "r:psfFlux": 4000, "r:psfFluxErr": 50 }),
    makeRow({ "r:diaSourceId": "511", "r:midpointMjdTai": 61021, "r:psfFlux": -2000, "r:psfFluxErr": 50 }),
  ];
  const out = analyzeRecords(rows);
  assert.equal(out.candidates.length, 0);
  assert.equal(out.bandReports[0].status, "no_repeated_deviation");
});

test("analysis is invariant to input ordering and identical duplicate rows", () => {
  const rows = makeBrighteningSequence(1);
  const forward = analyzeRecords(rows);
  const permuted = analyzeRecords([...rows].reverse().concat([structuredClone(rows[rows.length - 1])]));
  assert.deepEqual(permuted.candidates, forward.candidates);
  assert.deepEqual(permuted.bandReports[0].metrics, forward.bandReports[0].metrics);
});

test("chronological replay enforces strict no-lookahead causality", () => {
  const rows = makeBrighteningSequence(1);
  const beforeSecondNight = analyzeRecords(rows.slice(0, -1));
  assert.equal(beforeSecondNight.bandReports[0].historical_flags.length, 0);

  const afterSecondNight = analyzeRecords(rows);
  assert.equal(afterSecondNight.bandReports[0].historical_flags.length, 1);
  const firstFlag = afterSecondNight.bandReports[0].historical_flags[0];
  assert.equal(firstFlag.observed_through_mjd_tai_bin, 61025);

  const withQuietFuture = [
    ...rows,
    makeRow({ "r:diaSourceId": "203", "r:midpointMjdTai": 61040.2, "r:psfFlux": 1005, "r:psfFluxErr": 50 }),
  ];
  const futureOut = analyzeRecords(withQuietFuture);
  assert.deepEqual(futureOut.bandReports[0].historical_flags, [firstFlag]);

  const directReplay = replayBandHistory("313699514821640259", "i", afterSecondNight.bandReports[0].nights.flatMap((n) => n.rows));
  assert.deepEqual(directReplay, [firstFlag]);
});

test("multiple objects remain isolated and MAX_ROWS cap fails closed", () => {
  const objA = makeBrighteningSequence(1);
  const objB = Array.from({ length: 8 }, (_, idx) =>
    makeRow({
      "r:diaObjectId": "313761043604045880",
      "r:diaSourceId": String(900 + idx),
      "r:midpointMjdTai": 61000 + idx * 3,
      "r:psfFlux": 1000,
      "r:psfFluxErr": 40,
    }),
  );
  const out = analyzeRecords([...objA, ...objB]);
  assert.equal(out.candidates.length, 1);
  assert.equal(out.candidates[0].object_id, "313699514821640259");

  assert.throws(() => analyzeRecords(new Array(MAX_ROWS + 1).fill({})), /bounded list/);
});

test("Fink URL builder strictly requests r: LSST columns only and MJD date formatter handles valid/invalid input", () => {
  const url = buildFinkSourcesUrl("313761043604045880");
  assert.ok(url.startsWith("https://api.lsst.fink-portal.org/api/v1/sources?"));
  assert.ok(url.includes("diaObjectId=313761043604045880"));
  assert.ok(url.includes("output-format=json"));
  assert.ok(!url.includes("f%3A") && !url.includes("v%3A"));

  assert.equal(mjdToDateLabel(40587), "1970-01-01");
  assert.equal(mjdToDateLabel(61041), "2026-01-01");
  assert.match(mjdToDateLabel(Number.NaN), /^MJD /);
});

test("published receipt metadata preserves valid 64-bit IDs and 64-hex SHA-256 digests", () => {
  assert.match(LABS_COMMIT, /^[0-9a-f]{40}$/);
  assert.match(PUBLISHED_REPLAY_RECEIPT.sha256, /^[0-9a-f]{64}$/);
  assert.match(PUBLISHED_PROXY_BENCHMARK.manifest_sha256, /^[0-9a-f]{64}$/);
  assert.equal(FEATURED_RUBIN_OBJECTS.length, 3);
  for (const obj of FEATURED_RUBIN_OBJECTS) {
    assert.equal(validateCatalogId(obj.id), obj.id);
  }
  assert.equal(typeof evaluateBand, "function");
});

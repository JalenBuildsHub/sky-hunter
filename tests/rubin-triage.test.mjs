import assert from "node:assert/strict";
import test from "node:test";
import {
  analyzeRecords,
  buildFinkSourcesUrl,
  evaluateBand,
  parseFinkJsonPreservingIds,
  validateCatalogId,
} from "../lib/rubin-triage.mjs";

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

test("64-bit Rubin catalog IDs stay exact strings without IEEE-754 corruption", () => {
  const raw = '[{"r:diaObjectId":313699514821640259,"r:diaSourceId":171413872243638287,"r:band":"i","r:midpointMjdTai":61042.1,"r:psfFlux":1200,"r:psfFluxErr":40,"r:reliability":0.9,"r:glint_trail":false}]';
  const parsed = parseFinkJsonPreservingIds(raw);
  assert.equal(parsed[0]["r:diaObjectId"], "313699514821640259");
  assert.equal(parsed[0]["r:diaSourceId"], "171413872243638287");
  assert.equal(validateCatalogId("313699514821640259"), "313699514821640259");
  assert.throws(() => validateCatalogId("0123"), /Invalid Rubin/);
  assert.throws(() => validateCatalogId("9999999999999999999"), /64-bit/);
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

test("Fink URL builder strictly requests r: LSST columns only", () => {
  const url = buildFinkSourcesUrl("313761043604045880");
  assert.ok(url.startsWith("https://api.lsst.fink-portal.org/api/v1/sources?"));
  assert.ok(url.includes("diaObjectId=313761043604045880"));
  assert.ok(url.includes("output-format=json"));
  assert.ok(!url.includes("f%3A") && !url.includes("v%3A"));
});

import assert from "node:assert/strict";
import test from "node:test";
import {
  applyBenjaminiHochberg,
  buildCandidateDossier,
  canonicalJson,
  erfc,
  evaluateBlindRecovery,
  SCIENTIFIC_CLAIM_POSTURE,
  scoreProperMotionDipole,
  twoSidedNormalPValue,
  verifyDossierDigest,
  wilsonInterval95,
} from "../lib/blind-recovery.mjs";

function makeSyntheticDipole(overrides = {}) {
  // Synthetic injected CatWISE2020-style cold dipole (never a real astronomical discovery)
  return {
    id: "SYNTH-CW-0001",
    provenance: "synthetic_validation_benchmark",
    ra_deg: 72.5,
    dec_deg: 18.25,
    pmra_mas_yr: 240,
    pmdec_mas_yr: -180, // total PM = 300 mas/yr
    sig_pmra_mas_yr: 22,
    sig_pmdec_mas_yr: 24,
    epoch_baseline_yr: 6.5,
    w1_mag: 18.9,
    w2_mag: 16.4, // W1 - W2 = 2.5 mag (cold Y/T-dwarf or outer Solar System regime)
    w2_snr: 11.4,
    w1_dropout: false,
    cc_flags: "0000",
    ...overrides,
  };
}

test("erfc and twoSidedNormalPValue match reference Gaussian tail probabilities", () => {
  assert.equal(erfc(0), 1);
  assert.equal(twoSidedNormalPValue(0), 1);
  assert.ok(Math.abs(twoSidedNormalPValue(1.9599639845) - 0.05) < 1e-6);
  assert.ok(Math.abs(twoSidedNormalPValue(3.0) - 0.002699796) < 1e-6);
  const p5 = twoSidedNormalPValue(5.0);
  assert.ok(p5 > 5.7e-7 && p5 < 5.8e-7);
  assert.ok(twoSidedNormalPValue(8.0) < twoSidedNormalPValue(5.0));
  assert.ok(twoSidedNormalPValue(8.0) > 0);
});

test("injected synthetic cold proper-motion dipole with aligned split epochs passes human-review triage", () => {
  // 300 mas/yr over 6.5 years: dra*cos(dec) = 1560 mas, ddec = -1170 mas
  const dt = 6.5;
  const dec1 = 18.25;
  const dec2 = dec1 + (-180 * dt) / 3_600_000;
  const meanDecRad = (((dec1 + dec2) / 2) * Math.PI) / 180;
  const ra1 = 72.5;
  const ra2 = ra1 + (240 * dt) / (3_600_000 * Math.cos(meanDecRad));

  const res = scoreProperMotionDipole(
    makeSyntheticDipole({
      epoch1_ra_deg: ra1,
      epoch1_dec_deg: dec1,
      epoch2_ra_deg: ra2,
      epoch2_dec_deg: dec2,
      epoch_delta_yr: dt,
    }),
  );

  assert.equal(res.status, "candidate_requires_human_review");
  assert.equal(res.claim_posture, SCIENTIFIC_CLAIM_POSTURE);
  assert.equal(res.is_synthetic_benchmark, true);
  assert.ok(Math.abs(res.metrics.total_pm_mas_yr - 300) < 0.01);
  assert.ok(res.metrics.pm_snr > 12);
  assert.equal(res.metrics.cold_color_pass, true);
  assert.equal(res.metrics.split_epoch_coherence.checked, true);
  assert.equal(res.metrics.split_epoch_coherence.aligned, true);
  assert.ok(res.metrics.split_epoch_coherence.cosine_alignment > 0.999);
  assert.ok(res.score > 0.5 && res.score <= 1.0);
  assert.ok(res.p_value > 0 && res.p_value < 1e-10);
});

test("W1-dropout cold dipole passes cold-color gate even without finite W1 magnitude", () => {
  const res = scoreProperMotionDipole(
    makeSyntheticDipole({
      id: "SYNTH-CW-DROPOUT",
      w1_mag: null,
      w1_dropout: true,
      w2_mag: 16.9,
      w2_snr: 8.5,
    }),
  );
  assert.equal(res.status, "candidate_requires_human_review");
  assert.equal(res.metrics.w1_dropout, true);
  assert.equal(res.metrics.w1_minus_w2, null);
  assert.equal(res.metrics.cold_color_pass, true);
});

test("short epoch baseline or low W2 SNR produces explicit abstention with null p-value", () => {
  const shortBaseline = scoreProperMotionDipole(
    makeSyntheticDipole({ id: "SYNTH-SHORT", epoch_baseline_yr: 1.2 }),
  );
  assert.equal(shortBaseline.status, "abstain_insufficient_baseline");
  assert.equal(shortBaseline.score, null);
  assert.equal(shortBaseline.p_value, null);

  const lowSnr = scoreProperMotionDipole(
    makeSyntheticDipole({ id: "SYNTH-LOWSNR", w2_snr: 3.4 }),
  );
  assert.equal(lowSnr.status, "abstain_insufficient_baseline");
  assert.equal(lowSnr.score, null);
  assert.equal(lowSnr.p_value, null);
});

test("WISE W1/W2 contamination flags and misaligned split-epoch ghosts are rejected as artifacts", () => {
  const spiked = scoreProperMotionDipole(
    makeSyntheticDipole({ id: "SYNTH-SPIKE", cc_flags: "d000" }),
  );
  assert.equal(spiked.status, "rejected_artifact_or_confusion");
  assert.equal(spiked.score, 0);
  assert.equal(spiked.p_value, null);

  const misaligned = scoreProperMotionDipole(
    makeSyntheticDipole({
      id: "SYNTH-GHOST",
      epoch1_ra_deg: 72.5,
      epoch1_dec_deg: 18.25,
      epoch2_ra_deg: 72.4995, // opposite direction to +240 mas/yr
      epoch2_dec_deg: 18.2504,
      epoch_delta_yr: 6.5,
    }),
  );
  assert.equal(misaligned.status, "rejected_artifact_or_confusion");
  assert.equal(misaligned.metrics.split_epoch_coherence.aligned, false);
  assert.equal(misaligned.p_value, null);
});

test("split-epoch RA wrap-around across 359.999 deg to 0.001 deg stays coherent", () => {
  const dt = 5.0;
  // +1440 mas/yr east at dec = 0 -> +7200 mas = +0.002 deg
  const res = scoreProperMotionDipole(
    makeSyntheticDipole({
      id: "SYNTH-WRAP",
      ra_deg: 359.999,
      dec_deg: 0,
      pmra_mas_yr: 1440,
      pmdec_mas_yr: 0,
      sig_pmra_mas_yr: 40,
      sig_pmdec_mas_yr: 40,
      epoch1_ra_deg: 359.999,
      epoch1_dec_deg: 0,
      epoch2_ra_deg: 0.001,
      epoch2_dec_deg: 0,
      epoch_delta_yr: dt,
    }),
  );
  assert.equal(res.status, "candidate_requires_human_review");
  assert.equal(res.metrics.split_epoch_coherence.aligned, true);
  assert.ok(res.metrics.split_epoch_coherence.cosine_alignment > 0.999);
});

test("stationary red background star returns below_threshold with valid p-value for FDR family", () => {
  const res = scoreProperMotionDipole(
    makeSyntheticDipole({
      id: "SYNTH-BG-STAR",
      pmra_mas_yr: 12,
      pmdec_mas_yr: -8,
      sig_pmra_mas_yr: 25,
      sig_pmdec_mas_yr: 25,
      w1_mag: 15.1,
      w2_mag: 15.0,
    }),
  );
  assert.equal(res.status, "below_threshold");
  assert.equal(res.score, 0);
  assert.ok(typeof res.p_value === "number" && res.p_value > 0.4 && res.p_value <= 1);
});

test("dipole scorer fails closed on invalid provenance or out-of-range coordinates", () => {
  assert.throws(
    () => scoreProperMotionDipole(makeSyntheticDipole({ provenance: "confirmed_discovery" })),
    /Invalid provenance/,
  );
  assert.throws(
    () => scoreProperMotionDipole(makeSyntheticDipole({ ra_deg: 360 })),
    /Sky coordinates/,
  );
  assert.throws(
    () => scoreProperMotionDipole(makeSyntheticDipole({ sig_pmra_mas_yr: 0 })),
    /must be > 0/,
  );
});

test("Benjamini-Hochberg FDR control computes exact q-values and excludes abstentions from m", () => {
  // Classic m = 5 tested vector + 2 abstained items
  const inputs = [
    { id: "H1", p_value: 0.001 },
    { id: "H2", p_value: 0.008 },
    { id: "H3", p_value: 0.039 },
    { id: "H4", p_value: 0.041 },
    { id: "H5", p_value: 0.4 },
    { id: "ABSTAIN-1", p_value: null },
    { id: "ABSTAIN-2", p_value: null },
  ];

  const out = applyBenjaminiHochberg(inputs, 0.05);
  assert.equal(out.total_count, 7);
  assert.equal(out.tested_count, 5);
  assert.equal(out.abstained_or_excluded_count, 2);
  // At alpha = 0.05: k=1 (0.001<=0.01), k=2 (0.008<=0.02), k=3 (0.039>0.03), k=4 (0.041>0.04), k=5 (0.4>0.05) -> k=2
  assert.equal(out.threshold_rank_k, 2);
  assert.equal(out.retained_count, 2);

  const byId = Object.fromEntries(out.items.map((x) => [x.id, x]));
  assert.equal(byId.H1.fdr_retained, true);
  assert.equal(byId.H2.fdr_retained, true);
  assert.equal(byId.H3.fdr_retained, false);
  assert.equal(byId.H4.fdr_retained, false);
  assert.equal(byId.H5.fdr_retained, false);
  assert.equal(byId["ABSTAIN-1"].fdr_retained, false);
  assert.equal(byId["ABSTAIN-1"].q_value, null);
  assert.equal(byId["ABSTAIN-1"].bh_rank, null);

  // q-value monotonicity: q1 = min(0.005, q2) = 0.005; q2 = 0.008*5/2 = 0.02; q3 = min(0.039*5/3=0.065, 0.041*5/4=0.05125) = 0.05125
  assert.ok(Math.abs(byId.H1.q_value - 0.005) < 1e-12);
  assert.ok(Math.abs(byId.H2.q_value - 0.02) < 1e-12);
  assert.ok(Math.abs(byId.H3.q_value - 0.05125) < 1e-12);
  assert.ok(Math.abs(byId.H4.q_value - 0.05125) < 1e-12);
  assert.ok(Math.abs(byId.H5.q_value - 0.4) < 1e-12);
});

test("end-to-end synthetic blind-recovery benchmark recovers injected dipoles while controlling FDR", () => {
  const injectedPositives = Array.from({ length: 5 }, (_, idx) => ({
    injected_truth: true,
    ...scoreProperMotionDipole(
      makeSyntheticDipole({
        id: `SYNTH-POS-${idx + 1}`,
        pmra_mas_yr: 200 + idx * 35,
        pmdec_mas_yr: -140 - idx * 20,
        sig_pmra_mas_yr: 20,
        sig_pmdec_mas_yr: 20,
      }),
    ),
  }));

  const abstainedPositive = {
    injected_truth: true,
    ...scoreProperMotionDipole(
      makeSyntheticDipole({
        id: "SYNTH-POS-THIN",
        epoch_baseline_yr: 0.9,
      }),
    ),
  };

  // Deterministic pseudo-random stationary background field (95 decoys, low PM SNR)
  const backgroundDecoys = Array.from({ length: 95 }, (_, idx) => {
    const pmra = ((idx * 17) % 41) - 20;
    const pmdec = ((idx * 29) % 41) - 20;
    return {
      injected_truth: false,
      ...scoreProperMotionDipole(
        makeSyntheticDipole({
          id: `SYNTH-BG-${String(idx + 1).padStart(3, "0")}`,
          pmra_mas_yr: pmra,
          pmdec_mas_yr: pmdec,
          sig_pmra_mas_yr: 25,
          sig_pmdec_mas_yr: 25,
          w1_mag: 15.2,
          w2_mag: 15.0,
        }),
      ),
    };
  });

  const allScored = [...injectedPositives, abstainedPositive, ...backgroundDecoys];
  const fdr = applyBenjaminiHochberg(allScored, 0.05);
  assert.equal(fdr.tested_count, 100);
  assert.equal(fdr.abstained_or_excluded_count, 1);

  const evalSummary = evaluateBlindRecovery(fdr.items);
  assert.equal(evalSummary.tp, 5);
  assert.equal(evalSummary.fp, 0);
  assert.equal(evalSummary.fn, 0);
  assert.equal(evalSummary.abstained_positives, 1);
  assert.equal(evalSummary.scorable_recall, 1.0);
  assert.ok(Math.abs(evalSummary.overall_recall - 5 / 6) < 1e-12);
  assert.equal(evalSummary.empirical_fdr, 0);
  assert.equal(evalSummary.precision, 1.0);
});

test("wilsonInterval95 reproduces published 0/3 Rubin proxy upper bound (56.15%)", () => {
  const zeroOfThree = wilsonInterval95(0, 3);
  assert.equal(zeroOfThree.rate, 0);
  assert.equal(zeroOfThree.lower, 0);
  assert.equal((zeroOfThree.upper * 100).toFixed(2), "56.15");

  const empty = wilsonInterval95(0, 0);
  assert.equal(empty.rate, null);
  assert.equal(empty.lower, 0);
  assert.equal(empty.upper, 1);

  const perfect = wilsonInterval95(10, 10);
  assert.equal(perfect.upper, 1);
  assert.ok(perfect.lower > 0.7 && perfect.lower < 0.75);
});

test("evaluateBlindRecovery refuses non-synthetic public catalog rows as ground truth", () => {
  const realCatalogRow = {
    injected_truth: true,
    ...scoreProperMotionDipole(
      makeSyntheticDipole({
        id: "CWISE-REAL-QUERY",
        provenance: "public_irsa_catwise2020",
      }),
    ),
  };
  assert.throws(
    () => evaluateBlindRecovery([realCatalogRow]),
    /synthetic_validation_benchmark/,
  );
});

test("canonicalJson and deterministic SHA-256 candidate dossier digest resist key shuffling and detect tampering", async () => {
  const payloadA = { z: 1, a: { second: [3, 2, 1], first: "ok" } };
  const payloadB = { a: { first: "ok", second: [3, 2, 1] }, z: 1 };
  assert.equal(canonicalJson(payloadA), canonicalJson(payloadB));
  assert.throws(() => canonicalJson({ x: Number.NaN }), /non-finite/);
  assert.throws(() => canonicalJson({ x: Number.POSITIVE_INFINITY }), /non-finite/);

  const d1 = await buildCandidateDossier({
    provenance: "synthetic_validation_benchmark",
    pipeline: "catwise2020-dipole-bh-v1",
    payload: payloadA,
    notes: ["Injected synthetic calibration run; not a real astronomical object."],
  });
  const d2 = await buildCandidateDossier({
    provenance: "synthetic_validation_benchmark",
    pipeline: "catwise2020-dipole-bh-v1",
    payload: payloadB,
    notes: ["Injected synthetic calibration run; not a real astronomical object."],
  });

  assert.match(d1.payload_sha256, /^[0-9a-f]{64}$/);
  assert.equal(d1.payload_sha256, d2.payload_sha256);
  assert.equal(d1.is_synthetic_benchmark, true);

  const verified = await verifyDossierDigest(d1);
  assert.equal(verified.ok, true);
  assert.deepEqual(verified.issues, []);

  // Tampering with payload or spoofing provenance from synthetic to real catalog must fail verification
  const tamperedPayload = structuredClone(d1);
  tamperedPayload.payload.z = 2;
  const vPayload = await verifyDossierDigest(tamperedPayload);
  assert.equal(vPayload.ok, false);
  assert.ok(vPayload.issues.some((m) => m.includes("SHA-256 digest mismatch")));

  const spoofedProvenance = structuredClone(d1);
  spoofedProvenance.data_provenance = "public_irsa_catwise2020";
  const vSpoof = await verifyDossierDigest(spoofedProvenance);
  assert.equal(vSpoof.ok, false);
  assert.ok(vSpoof.issues.some((m) => m.includes("is_synthetic_benchmark")));
});

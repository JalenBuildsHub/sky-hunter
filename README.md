# Sky Hunter

[![CI](https://github.com/JalenBuildsHub/sky-hunter/actions/workflows/ci.yml/badge.svg)](https://github.com/JalenBuildsHub/sky-hunter/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-38bdf8.svg)](./LICENSE)

Live, zero-dependency, static-first **Vera C. Rubin Observatory (LSST)** public alert light-curve explorer and deterministic candidate triage workbench, built on the frozen open-source method in [`nymrel/labs/lanes/sky`](https://github.com/nymrel/labs/tree/main/lanes/sky).

- **Live Explorer (GitHub Pages):** https://jalenbuildshub.github.io/sky-hunter/
- **Rubin Alert Field Guide:** https://jalenbuildshub.github.io/sky-hunter/guide/
- **Frozen Methodology & Rubin Data Policy:** https://jalenbuildshub.github.io/sky-hunter/methodology/
- **Custom Domain Target:** `skyhunter.nymrel.com` (ready once DNS CNAME points to `jalenbuildshub.github.io`)

## What Sky Hunter Provides

1. **Zero-Login Live Rubin / Fink Browser Lookup (`app.mjs`):**
   Queries world-public `r:` LSST alert columns on demand from `https://api.lsst.fink-portal.org/api/v1/sources` for any explicit 64-bit `diaObjectId` (bounded single-object GET, zero retries, zero bulk scraping, zero raw broker dumps committed to git).
2. **Frozen Deterministic Rubin Light-Curve Triage (`lib/rubin-triage.mjs`):**
   Exact JavaScript port of `nymrel/labs/lanes/sky/lane.py` & `replay.py` (commit `a54398a`): 64-bit exact string ID protection against IEEE-754 rounding, glint & low-SNR (`|flux|/err < 5`) filtering, conflicting duplicate exclusion, integer TAI nightly medians, 90-day robust MAD baseline, chronological no-lookahead replay, and explicit abstention whenever `< 7` same-band nights exist.
3. **Blind-Recovery & Statistical Rigor Primitives (`lib/blind-recovery.mjs`):**
   Pure-ESM, zero-dependency verification modules designed for reproducible multi-survey candidate vetting across Rubin public alert streams (Fink / ALeRCE) and NASA/IPAC IRSA CatWISE2020 proper-motion dipole searches (Planet 9 / cold Y-dwarf regime):
   - **Proper-motion dipole scoring (`scoreProperMotionDipole`):** Exact first-order proper-motion uncertainty propagation, cold `W1 - W2` / `W1`-dropout color gates, WISE `cc_flags` contamination rejection, split-epoch dipole vector cosine/speed coherence checks (including RA 0°/360° wrap-around), and explicit abstention on thin baselines (`< 2.0 yr`) or low W2 SNR (`< 5.0`).
   - **Benjamini–Hochberg FDR control (`applyBenjaminiHochberg`):** Exact step-up `q`-values and retention thresholds with honest abstentions explicitly excluded from hypothesis family size `m`.
   - **Synthetic blind-recovery evaluator (`evaluateBlindRecovery`, `wilsonInterval95`):** Computes recall, precision, empirical FDR, abstained positives, and exact Wilson 95% binomial confidence intervals (reproducing Nymrel Labs' `0 / 3 -> 56.15%` proxy upper bound).
   - **Tamper-evident candidate dossiers (`canonicalJson`, `buildCandidateDossier`, `verifyDossierDigest`):** Recursive key-sorted canonical JSON with deterministic Web Crypto SHA-256 digests that detect silent payload mutation or provenance spoofing.
4. **Shareable & Indexed Evidence Cards:**
   Deep-link URLs (`?object=<diaObjectId>&band=<band>`), downloadable 1200×630 PNG evidence cards carrying SHA-256 payload receipts, static 1200×630 OG card, `sitemap.xml`, `robots.txt`, `llms.txt`, and structured `WebApplication` / `SoftwareSourceCode` / `FAQPage` JSON-LD.

## Public Catalogs vs. Synthetic Validation Benchmarks

Sky Hunter strictly separates **real public astronomical data** from **synthetic validation benchmarks**:

| Provenance Tag | Scope | What It Represents |
| --- | --- | --- |
| `public_rubin_fink_alert` | Live Rubin LSST alerts queried from Fink (`r:` columns) | Real world-public observatory measurements; candidate triage only |
| `public_alerce_broker` | Public alert broker stream schema | Real public broker alerts; candidate triage only |
| `public_irsa_catwise2020` | NASA/IPAC IRSA CatWISE2020 / WISE public astrometry | Real public mid-IR catalog entries; dipole triage only |
| `synthetic_validation_benchmark` | Unit-test injected light curves and dipole fixtures | **Calibration/regression fixtures only — never real sky discoveries** |

`evaluateBlindRecovery()` enforces `provenance === "synthetic_validation_benchmark"` and fails closed if real catalog entries are ever passed as synthetic ground truth.

## Verify Locally

Requires Node.js 20+ (zero external npm packages):

```bash
node --test
```

The test suite verifies:
- `tests/rubin-triage.test.mjs` — Rubin/Fink 64-bit ID preservation, frozen MAD triage parity, abstention gates, and no-lookahead chronological replay.
- `tests/blind-recovery.test.mjs` — CatWISE2020 proper-motion dipole scoring, split-epoch alignment, Benjamini–Hochberg FDR control, Wilson 95% intervals, and SHA-256 candidate dossier digest verification.
- `tests/public-hygiene.test.mjs` — Automated zero-leak checks (workstation paths, credentials, raw dumps, PNG metadata chunks), HTML canonical/JSON-LD validation, and unsupported-discovery-claim guardrails.

## Attribution, Data Rights & Scientific Boundaries

- **Candidate prioritization only:** Nothing in Sky Hunter constitutes an automated discovery claim, orbital confirmation, astrophysical classification, or calibrated discovery probability. Independent cutout inspection, forced photometry, external catalog cross-matches, and astronomer review are always required.
- **Rubin Observatory & Fink:** Uses NSF–DOE Vera C. Rubin Observatory LSST public alert data through the Fink community broker (Möller et al. 2021, *MNRAS* 501(3), 3272–3288, [doi:10.1093/mnras/staa3602](https://doi.org/10.1093/mnras/staa3602)) under Rubin Data Policy (`DPOL-301`).
- **Additional public survey/broker references:** ALeRCE broker (Förster et al. 2021, *AJ* 161, 242) and NASA/IPAC IRSA CatWISE2020 catalog (Marocco et al. 2021, *ApJS* 253, 8).
- **Non-affiliation:** Sky Hunter is an independent open-source project by Nymrel (JalenBuilds LLC). It is not affiliated with or endorsed by Vera C. Rubin Observatory, NSF, DOE, Fink, ALeRCE, NASA, or IPAC/IRSA.
- **License:** Source code in this repository is licensed under the [MIT License](./LICENSE). Upstream public astronomical data remain governed by their original observatory and archive policies.

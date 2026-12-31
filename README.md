# Sky Hunter

Live, fast, static-first **Vera C. Rubin Observatory (LSST)** public alert light-curve explorer and deterministic candidate triage workbench, built on the frozen open-source method in [`nymrel/labs/lanes/sky`](https://github.com/nymrel/labs/tree/main/lanes/sky).

- **Live site (GitHub Pages):** https://jalenbuildshub.github.io/sky-hunter/
- **Custom domain target:** `skyhunter.nymrel.com` (ready once DNS CNAME points to `jalenbuildshub.github.io`)

## Features

- **Zero-login live Rubin/Fink browser lookup:** Queries world-public `r:` LSST alert columns directly from `https://api.lsst.fink-portal.org/api/v1/sources` (bounded single-object GET, no bulk scraping, no raw Fink dumps committed to git).
- **Deterministic candidate triage (`lib/rubin-triage.mjs`):** Exact JS port of `nymrel/labs/lanes/sky/lane.py` with 64-bit string ID safety, glint/low-SNR filtering, integer TAI nightly medians, 90-day robust MAD baseline, and explicit abstention when `< 7` same-band nights exist.
- **Shareable & indexed:** Deep-link URLs (`?object=<diaObjectId>&band=<band>`), downloadable 1200×630 PNG evidence cards with SHA-256 receipts, static 1200×630 OG card, `sitemap.xml`, `robots.txt`, `llms.txt`, and `WebApplication` / `SoftwareSourceCode` / `FAQPage` JSON-LD.

## Verify Locally

```bash
node --test tests/rubin-triage.test.mjs
```

## Attribution & Scientific Boundaries

Uses NSF–DOE Vera C. Rubin Observatory LSST public alert data through the Fink community broker (Möller et al. 2021, MNRAS 501(3), 3272–3288, [doi:10.1093/mnras/staa3602](https://doi.org/10.1093/mnras/staa3602)). Candidate triage only—never an automated discovery claim. Not affiliated with or endorsed by Rubin Observatory or Fink.

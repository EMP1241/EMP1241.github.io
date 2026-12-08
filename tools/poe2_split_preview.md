# King of Casuals static split experiment

Status: **local prototype only.** No changes to the production guide, required workflow, Pages settings, canonical hostname, or portfolio. This deliberately uses only Python's standard library and Node for verification.

## Run

From the repository root, choose a fresh scratch output outside the source tree:

```bash
tmp=$(mktemp -d)
python tools/prototype_poe2_split.py --source docs/poe2 --output "$tmp/guide"
node tools/check_poe2_split_preview.cjs docs/poe2 "$tmp/guide"
```

The tool also accepts a validated Pages artifact's `docs/poe2` directory as input. It copies the directory before modifying the preview; the original and production workflow are untouched.

## What changed

The preview emits an HTML shell plus two classic scripts, loaded in their existing order at the end of the document. Data and runtime use separate content-addressed filenames. The experiment intentionally does not introduce a framework, browser dependencies, or a new startup hook. It still needs the entire ledger during initial startup; this is separation, not deferred loading.

## Measured on the launch snapshot

Snapshot `3c0227f6aea8f660293ba06c72b1bf5c69a8c8a2`, 1,147 rows and eight versions:

| Artifact | Raw bytes | Gzip estimate |
| --- | ---: | ---: |
| Original HTML | 1,169,976 | 187,791 |
| Preview HTML shell | 133,053 | 27,528 |
| Ledger script | 952,037 | 134,361 |
| App script | 85,011 | 26,653 |
| Split cold total | 1,170,101 | 188,542 |

The shell is 89% smaller; the total for the core files on a cold visit is 751 estimated gzip bytes higher and has two additional requests. These are file measurements, not browser timings or CDN behavior. A ledger-only change changed the ledger filename but not the app filename. Actual caching gains depend on the HTTP cache policy.

The parity check executed existing logic before its browser bootstrap in a Node VM: guide data and version count, encoded deep links, exact support search, numerical manifest lookup, starter count, and restored local watchlist. It also compared shell markup outside the script region. This does not verify browser focus, initial paint, asset load failures, or 320/390 px layouts.

## Decision

Do not publish this split unchanged. Next experiment: keep the homepage data genuinely small and defer the full ledger until Patch History or Global Search, using explicit loading/error states and restoring direct hash routes. Measure cold and repeat visits against the current production-shaped build at phone widths, including offline/error recovery and the existing local watchlist. Only switch the build once old URLs, patch archive, exact search, saved state and rollback pass. Treat a new hostname as a separate release decision.

### Deferred-ledger data budget

`node tools/estimate_poe2_home_bootstrap.cjs docs/poe2/index.html` runs the existing highlight selector in a Node VM and estimates a payload carrying the eight patch descriptors, live counters, latest amendment, eight current highlights, ten starter choices, and currently verified inline-link targets. The current ledger object is 952,022 raw bytes / 134,619 estimated gzip bytes. The projected homepage model is 24,829 raw bytes / 7,589 estimated gzip bytes (94.4% less compressed data), not a whole-page estimate. The runtime still fetches all data in the prior split prototype. Wiring this partial model to the homepage and loading the archive on navigation are separate next steps.

### Compatibility budget

Run the same estimator with `--compatible` to also include the whole class dataset, all reference names, dated untouched notes, and a route map for every current ID with alias/withdrawn dictionaries. The measured candidate is **34,167 gzip bytes** instead of 134,619 for full ledger data (~75% less); the 7,589-byte result is the overview-only strategy, not the same compatibility budget. This still does not measure page or browser timing. The opt-in deferred preview below now tests that design against the guide's real data.


## Opt-in deferred ledger preview

The previous section is a data estimate. The new proof of concept emits an actual guide and waits to fetch its revision-checked full ledger until an entry or ledger view needs it. It is deliberately not wired into the production Pages workflow or served from a public path.

```bash
tmp=$(mktemp -d)
node tools/prototype_poe2_deferred.cjs docs/poe2 "$tmp/guide"
node tools/check_poe2_deferred_preview.cjs docs/poe2/index.html
```

Use a valid built guide as input if evaluating the numerical gem drawers. Run the preview over HTTPS or a local loopback origin for browser digest verification; do not open the file directly.

Measured with Node against production source commit `2b5da41ccdee2c9e25d31fab4d5c40da99eda0e9`:

| Core artifact | Bytes | Estimated gzip |
| --- | ---: | ---: |
| Regular guide HTML | 1,179,147 | 191,833 |
| Preview HTML (20 bootstrap rows, all route IDs) | 407,540 | 94,786 |
| Deferred full ledger (1,147 rows) | 842,846 | 112,567 |

Initial core payload fell 50.6%; loading both core files on a cold visit costs about 8.1% more compressed bytes. Neither is a page timing or cache measurement. Node checks passed deterministic generation, matching homepage highlights, stable IDs and aliases, no pre-request from overview/analytics/classes in the loader, one shared request, cancellation of late navigation, HTTP and digest rejection, and retry. [Isolated Chromium acceptance](https://github.com/EMP1241/EMP1241.github.io/actions/runs/48175682235) passed home parity and 320/390 widths, no full ledger fetch on Home/Classes/Analytics, a direct gem link, watchlist persistence, entry into Search/Archive, cancellation of delayed navigation, and exact-route retry. Async keyboard focus and a preview-specific multi-generation rollback check remain open.

[Cold-load profile](https://github.com/EMP1241/EMP1241.github.io/actions/runs/48175873595): 390 CSS px, 150 ms emulated latency, 200,000 bytes/sec down, 4x CPU slowdown, fresh browser context and caching disabled, three alternating runs per route. The fixture serves gzip on loopback and blocks external assets. Readiness is the first visible Latest note amendments link or the requested gem's numerical drawer summary (not the numerical response).

| Route | Regular guide median | Preview median | Change |
| --- | ---: | ---: | ---: |
| Home | 1,475 ms | 912 ms | 563 ms faster |
| Direct Feeding Frenzy II link | 1,579 ms | 2,244 ms | 665 ms slower |

Measured transfer from the built browser fixture: 191,966 to 94,919 gzip bytes for HTML, plus 112,567 bytes only on ledger routes. Keep this in draft: a useful homepage win does not justify a cold direct-link regression. Next investigate a smaller patch/entry payload while preserving exact hash links and global search. These are lab readouts, not real-device or production-CDN measurements.

## Official GGG data inputs

- [Official API reference](https://www.pathofexile.com/developer/docs/reference) and [data export list](https://www.pathofexile.com/developer/docs/data) do not document a full active/support gem or unique-property database. Continue ingesting versioned, verified patch sources, not undocumented calls.
- [Official PoE 2 passive-tree repository](https://github.com/grindinggear/poe2-skilltree-export) is a separate public versioned source, not an OAuth requirement. The verified `bd87e65` ref represents 0.5.5, not 1.0; pin a confirmed matching ref and retain release/commit provenance when 1.0 lands.
- [Currency Exchange](https://www.pathofexile.com/developer/docs/reference#currencyexchange) has a public PoE 2 historical hourly feed. Consider a separate optional build-time or cached widget, never as a gem-stat source or a dependency for loading the guide.
- [GGG developer onboarding](https://www.pathofexile.com/developer/docs/index#gettingstarted) says new application registration is not being processed. If that changes, assess the actual reader benefit of linking an account before adding any auth backend. Never place secrets in GitHub Pages or the repository.

## Direct-entry bundle sizing (draft)

`node tools/estimate_poe2_entry_bundles.cjs docs/poe2/index.html` measures deterministic hash partitioning over every canonical row. An optional fresh output path emits the 32 bundles and compact digest manifest. Generation checks every row round-trips unchanged, is in the correct bundle, and exists exactly once.

Source snapshot for comparable sizes: `2b5da41ccdee2c9e25d31fab4d5c40da99eda0e9`. The 1.0.0 patch alone holds 920 of 1,147 entries and 720,161 of 842,823 raw entry-array bytes (~85%). That makes per-patch partitioning a poor first step for popular launch links.

| Number of bundles | Home HTML + manifest (gzip) | Feeding Frenzy II path (gzip) | Largest direct-entry path (gzip) |
| --- | ---: | ---: | ---: |
| 16 | 95,769 B | 105,794 B | 109,245 B |
| 32 | 96,590 B | 101,835 B | 104,662 B |
| 64 | 98,117 B | 101,623 B | 102,919 B |

Start with 32: it stays inside both draft goals (98 KB homepage, 110 KB total direct link) even for the largest entry bundle. The 64-bundle plan saves very little on the example and exceeds the 98 KB homepage budget. These estimates include the digest manifest, but not additional preview UI code or numerical JSON. Runtime lookup, a reusable entry view, historical/alias links, asynchronous focus, and two-generation stale/retry behavior still need implementation and Chromium acceptance. Keep the full ledger for explicit Archive/Search/matching, not as a background follow-on from a shared entry.

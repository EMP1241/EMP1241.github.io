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

Run the same estimator with `--compatible` to also include the whole class dataset, all reference names, dated untouched notes, and a route map for every current ID with alias/withdrawn dictionaries. The measured candidate is **34,167 gzip bytes** instead of 134,619 for full ledger data (~75% less); the 7,589-byte result is the overview-only strategy, not the same compatibility budget. This still does not measure page or browser timing. The correct next step is a preview that respects these dependencies with zero initial full-ledger requests.

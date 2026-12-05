# Visual regression

`tools/qa-final.mjs` can compare current screenshots with a baseline using a
local PNG decoder (`tools/png-diff.mjs`), with no npm dependency.

## Capture a baseline

```bash
node tools/qa-final.mjs --widths 390,768,1280,1440 --out /tmp/oa-baseline
```

## Compare a new run

```bash
node tools/qa-final.mjs --widths 390,768,1280,1440 \
  --out /tmp/oa-current \
  --visual-baseline /tmp/oa-baseline/shots \
  --visual-threshold 0.5
```

The QA report gains a `visual/baseline` check and `results.visualDiff`. A
screenshot fails when the changed-pixel ratio exceeds `--visual-threshold`
(percent, default 0.5) or dimensions differ. New screenshots are reported but
do not fail.

## Update a baseline

```bash
node tools/visual-regression.mjs --update --baseline old/shots --current new/shots
```

`--update` is explicit: it copies current PNGs into the baseline and exits 0.
Never use it in a comparison CI job.

## Standalone

```bash
node tools/visual-regression.mjs --baseline old/shots --current new/shots \
  --threshold 0.5 --out /tmp/visual-diff.json
```

Add `--html /tmp/visual-diff.html` for a self-contained side-by-side report
with embedded baseline/current PNGs. Exit code 1 means at least one image
changed or could not be decoded.

## Format support

The decoder supports 8-bit non-interlaced PNG color types 0, 2, 3, 4 and 6,
all five PNG filters. Chromium screenshots use this subset. Unsupported PNGs
are reported as errors rather than silently considered equal.

## Tips

- Dynamic timestamps and data should be made deterministic before baselining.
- Keep a baseline per OS/browser version; font rasterization differs.
- Use a higher threshold for pages with live charts or randomized demo data.

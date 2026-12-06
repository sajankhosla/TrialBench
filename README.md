# TrialBench

Public benchmark and manuscript for evaluating AI agents on oncology clinical
trial design review.

TrialBench packages two checkable tasks:

1. **Citation verification** — whether structured numeric claims from a review
   can be matched to ClinicalTrials.gov or PubMed under a code-only checker.
2. **Seeded design review** — whether a system corrects deliberately planted
   defects in registry-derived design briefs.

The companion manuscript is under [`paper/`](paper/).

This repository is the **participant** package. Answer keys and the held-out
full seeded split are **not** included here; keep evaluator materials separate.

## Quick start

Use Node.js 24+.

1. Read track instructions under `tracks/` and generate submissions from
   `briefs.jsonl` only (`task.txt` + each record's `text`).
2. Score paired submissions:

```sh
node score.mjs citation existing.jsonl candidate.jsonl ./citation-results
node score.mjs seeded/pilot existing.jsonl candidate.jsonl ./seeded-results /path/to/evaluator
```

See [`BASELINES.md`](BASELINES.md) for reference results reported in the draft
paper (including the sealed v2 cohort used in the manuscript). The public
seeded inputs in this repository are the pilot split for external development.

## Manuscript

```sh
cd paper
tectonic main.tex
```

`paper/main.tex` is self-contained. An editable Word draft is also included.

## Citation

See [`CITATION.cff`](CITATION.cff). Fill in a permanent release URL and version
tag before formal citation.

## Provenance

Exported from [ClinDevOS](https://github.com/sajankhosla/ClinDevOS) with:

```sh
node evals/benchmark/export.mjs /path/to/TrialBench
```

License for redistribution of registry-derived text and code is to be confirmed
by the rights holder before a numbered release.

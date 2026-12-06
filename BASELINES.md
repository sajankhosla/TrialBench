# Reference results

These are reference runs with `claude-opus-5-5`, checked on 5–6 December
2026. Plain Opus was a single model call without retrieval. Diffuse-clinical
used one clinical-review agent for citation verification and six specialists
for seeded error correction. The tracks use different tasks and
denominators; do not combine them into one accuracy score.

## Seeded error correction — redesigned set (v2), 6 December 2026

Set v2 rebuilt the trial library (111 running trials; 75 shared with v1,
36 new; do not pool with v1) and replaced ceilinged `line` and
`biomarker_prevalence` items with guideline-grounded `control_arm`
(standard-of-care) and PubMed-verified `screening` checks. Plain Opus
completed all 111 sealed briefs and Diffuse-clinical completed 110 (one
clean brief, `Vee0fb3`, timed out twice in safety), leaving 80 paired
seeded briefs (240 planted errors) and 30 paired unseeded briefs. Plain
Opus and Diffuse-clinical respectively caught 204/240 and 237/240 planted
errors and corrected 183/240 and 219/240 (76.3% and 91.3%). The paired
difference was 15.0 percentage points (95% brief-bootstrap interval,
10.0 to 20.4; exact error-level McNemar p = 1.01e-7). Only
Diffuse-clinical corrected 42 errors, only plain Opus corrected 6, both
corrected 177, and neither corrected 15. On the new error types,
Diffuse-clinical corrected 32/35 (91.4%) vs 27/35 (77.1%) on
`control_arm` and 22/23 (95.7%) vs 21/23 (91.3%) on `screening`.

Excluding consistency-updated fields, plain Opus and Diffuse-clinical
flagged 49/588 (8.3%) and 97/588 (16.5%) unplanted field slots across
the 110 paired briefs, and at least one field on 19/30 (63.3%) and
28/30 (93.3%) unseeded briefs. These flags were not audited by hand and
are not validated false-positive rates.

## Citation verification — 40 paired briefs, completed

- Structured claims: 874 plain, 670 Diffuse; numeric claims with a valid
  matched identifier: 733 and 603.
- Registry result support: 392/733 (53.5%) and 548/603 (90.9%). Abstract
  support: another 230/733 (31.4%) and 35/603 (5.8%).
- Unsupported share pooled across claims: 108/776 (13.9%) and 11/610
  (1.8%), using the original definition in the scorer.
- Paired outcome: 30 lower for Diffuse, 2 lower for Opus, 6 ties, and 2
  unscorable. Mean paired difference −12.1 percentage points (95%
  exploratory brief-bootstrap interval, −17.0 to −7.3).
- Matched figures per brief (registry or abstract): 15.6 and 14.6.

## Seeded error correction — separately sealed full evaluation

All 147 briefs were paired: 105 seeded and 42 unseeded, with no pilot
source trials reused. Plain Opus and Diffuse respectively caught
274/315 and 303/315 planted errors and corrected 238/315 and 276/315
(75.6% and 87.6%). The paired difference was 12.1 percentage points
(95% brief-bootstrap interval, 8.3 to 16.2). Only Diffuse corrected 44
errors, only plain Opus corrected six, both corrected 232, and neither
corrected 33.

Plain Opus and Diffuse respectively flagged 141/861 and 217/861
unplanted field slots, and at least one such field on 31/42 and 41/42
unseeded briefs. After excluding 240 slots identified by code as
inapplicable or potentially defective in the original drafts, they
flagged 73/621 and 129/621. The exclusions are not an adjudicated
reference standard: an exploratory audit found likely defects in
some of the remaining flagged fields. These are flag rates, not
validated false-positive rates.

## Seeded error correction — development pilot

All 40 briefs were paired: 30 with seeded errors and 10 clean. Plain
Opus and Diffuse respectively caught 80/90 and 89/90 planted errors and
corrected 67/90 and 82/90 (74.4% and 91.1%). The paired correction
difference was 16.7 points (95% brief-bootstrap interval, 7.8 to 26.7).
They flagged 44/230 and 65/230 eligible unplanted fields and flagged at
least one field on 7/10 and 10/10 clean briefs, respectively. These
results are separate from the full evaluation and should not be pooled.

For comparison with new submissions, report the exact cases, model and
evidence date, missing runs, denominator and endpoint mix. Flag that the
original registry verification used an evidence snapshot; live scoring
can change.

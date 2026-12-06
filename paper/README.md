# Manuscript

`main.tex` is a self-contained draft: *Specialist Agent Skills for Clinical
Development versus an Out-of-the-Box Frontier Model: Supporting Oncology Trial
Design Optimisation*.

Author: Sajan Khosla, UCL Innovative Clinical Trials Unit, University College
London.

Build:

```sh
tectonic main.tex
# or: latexmk -pdf -interaction=nonstopmode -halt-on-error main.tex
```

Primary numerical sources for the sealed analysis are summarised in
[`../BASELINES.md`](../BASELINES.md). The participant benchmark package lives
at the repository root; the sealed v2 answer key is not published here.

`Specialist_Agent_Skills_Clinical_Development_draft.docx` is an editable export
for collaborative revision. Figure images under `word-assets/` are renders from
the PDF; update `main.tex` and re-export after figure edits.

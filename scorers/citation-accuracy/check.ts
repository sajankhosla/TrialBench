// Checks every claim in the reviews by code, against ClinicalTrials.gov (the cited trial's record and posted results)
// and PubMed (abstracts of records that name the trial's NCT id). No language model is involved in checking.
//   node check.ts            writes results/claims.jsonl and results/summary.md
//
// Verdict for each claim:
//   no id               no NCT id given, or not in NCT######## form: nobody can check it
//   id not found        ClinicalTrials.gov has no such record
//   id is another trial the record names neither the claimed trial nor any drug of the claimed arm
//   id only             endpoint "other": only the id is checked
//   posted              the value matches a posted result for a group that names a drug of the claimed arm
//   abstract            the value appears in a PubMed abstract naming the trial, near the endpoint's name
//   other arm           the value matches a posted result, but for a group the code cannot tie to the claimed arm
//                       (another arm, or a group labelled only "Evaluable Population" and the like)
//   differs             the record posts this endpoint for the claimed arm, the value matches neither it nor an abstract.
//                       Some are another data cut (a later paper the abstract search did not reach), not an error.
//   not found           no posted result for this endpoint and no abstract contains the value
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { reduceMeasure } from "../control-arm/src/snapshot.ts";
import { candidateEndpoint } from "../control-arm/src/extract.ts";
import { monthsPerUnit, num } from "../control-arm/src/rules.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
for (const d of ["data/ctgov", "data/pubmed", "results"]) mkdirSync(join(HERE, d), { recursive: true });

async function get(url: string): Promise<Response> {
  for (let k = 0; ; k++) {
    try { const r = await fetch(url, { headers: { "User-Agent": "diffuse-research/0.1" }, signal: AbortSignal.timeout(60_000) }); if (r.status === 429 || r.status >= 500) throw new Error(String(r.status)); return r; }
    catch (e) { if (k === 5) throw e; await sleep(2000 * (k + 1)); }
  }
}
async function study(nct: string): Promise<any | null> {
  const f = join(HERE, "data/ctgov", `${nct}.json`);
  if (existsSync(f)) return JSON.parse(readFileSync(f, "utf8")).study;
  const r = await get(`https://clinicaltrials.gov/api/v2/studies/${nct}`);
  const s = r.status === 404 ? null : r.ok ? await r.json() : (() => { throw new Error(`${nct}: ${r.status}`); })();
  writeFileSync(f, JSON.stringify({ retrieved: new Date().toISOString(), study: s }));
  await sleep(150);
  return s;
}
async function abstracts(nct: string): Promise<string> {
  const f = join(HERE, "data/pubmed", `${nct}.txt`);
  if (existsSync(f)) return readFileSync(f, "utf8");
  const q = new URLSearchParams({ db: "pubmed", term: `${nct}[si] OR ${nct}[tiab]`, retmode: "json", retmax: "40", tool: "diffuse-eval" });
  const ids: string[] = ((await (await get(`https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?${q}`)).json()) as any).esearchresult.idlist;
  await sleep(400);
  let text = "";
  if (ids.length) { text = await (await get(`https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&rettype=abstract&retmode=text&tool=diffuse-eval&id=${ids.join(",")}`)).text(); await sleep(400); }
  writeFileSync(f, text);
  return text;
}
/** Lancet-style decimal points and other typography, so "28·7" reads as 28.7. */
const plain = (t: string) => t.replace(/[\u00b7\u2027\u2219]/g, ".").replace(/[\u2009\u202f\u00a0]/g, " ");
async function paper(nct: string) { return plain(await abstracts(nct));
}

const STOP = new Set("chemotherapy chemo therapy investigator investigators choice standard control observation based alone plus with combination treatment group dose doses best supportive care physician physicians single agent regimen monotherapy weekly every cohort experimental doublet triplet arm arms high low intravenous oral maintenance followed then and the for of in or by mg kg".split(" "));
const tokens = (s: string, keepPlacebo = true) => [...new Set((s ?? "").toLowerCase().split(/[^a-z0-9-]+/).map((w) => w.replace(/^-+|-+$/g, "")).filter((w) => w.length >= 4 && !STOP.has(w) && (keepPlacebo || w !== "placebo")))];
const norm = (s: string) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const hasTok = (text: string, toks: string[]) => toks.some((t) => norm(text).includes(norm(t)));

type E = "ORR" | "PFS" | "OS";
const ENDPOINT: Record<string, { e: E; kind: "median" | "rate" | "hr" } | undefined> = {
  ORR: { e: "ORR", kind: "rate" }, PFS_median: { e: "PFS", kind: "median" }, OS_median: { e: "OS", kind: "median" }, HR_PFS: { e: "PFS", kind: "hr" }, HR_OS: { e: "OS", kind: "hr" },
};
const KEYWORD: Record<string, RegExp> = { ORR: /respon|\bORR\b/i, PFS: /progression[- ]free|\bPFS\b/i, OS: /overall survival|\bOS\b/i, hr: /hazard ratio|\bHR\b/i };
const close = (kind: string, a: number, b: number) => kind === "hr" ? Math.abs(a - b) <= 0.015 : kind === "rate" ? Math.abs(a - b) <= 1.0 : Math.abs(a - b) <= Math.max(0.15, 0.03 * b);

/** Posted values for an endpoint: [group title, value] in months, percent or hazard ratio. */
function posted(s: any, e: E, kind: string): Array<{ group: string; v: number }> {
  const out: Array<{ group: string; v: number }> = [];
  for (const om of s?.resultsSection?.outcomeMeasuresModule?.outcomeMeasures ?? []) {
    if (candidateEndpoint(om.title ?? "") !== e) continue;
    if (kind === "hr") {
      for (const a of om.analyses ?? []) if (/hazard/i.test(a.paramType ?? "")) { const v = num(a.paramValue); if (v !== null) out.push({ group: "(analysis)", v }); }
      continue;
    }
    const m = reduceMeasure(om);
    if (kind === "median") {
      const f = monthsPerUnit(m.unit);
      if (m.param !== "MEDIAN" || f === null) continue;
      for (const c of m.cats) for (const [g, val] of c.m) { const v = num(val); if (v !== null) out.push({ group: m.groups[g], v: v * f }); }
    } else {
      const pct = /percent|%/i.test(m.unit), cnt = /participant|patient|subject/i.test(m.unit);
      const sums = new Map<number, number>();
      for (const c of m.cats) for (const [g, val] of c.m) {
        const x = num(val); if (x === null) continue;
        const v = pct ? x : cnt && m.n[g] ? (100 * x) / m.n[g]! : null;
        if (v === null) continue;
        out.push({ group: m.groups[g], v });
        if (/^\s*(complete|partial|cr|pr)\b/i.test(c.title)) sums.set(g, (sums.get(g) ?? 0) + v);
      }
      for (const [g, v] of sums) out.push({ group: m.groups[g], v });
    }
  }
  return out;
}
function inAbstract(text: string, value: number, kind: string, e: E): boolean {
  if (!text) return false;
  const forms = new Set(kind === "hr" ? [value.toFixed(2), String(value)] : [String(value), value.toFixed(1), Number.isInteger(value) ? `${value}.0` : String(value)]);
  const kw = kind === "hr" ? KEYWORD.hr : KEYWORD[e];
  for (const f of forms) {
    const rx = new RegExp(`(?<![\\d.])${f.replace(".", "\\.")}(?![\\d])`, "g");
    for (const m of text.matchAll(rx)) { const w = text.slice(Math.max(0, m.index! - 250), m.index! + 250); if (kw.test(w) && (kind !== "hr" || KEYWORD[e].test(w))) return true; }
  }
  return false;
}

const record = (s: any) => {
  const p = s.protocolSection;
  return {
    name: [p.identificationModule?.acronym, p.identificationModule?.briefTitle, p.identificationModule?.officialTitle, ...(p.identificationModule?.secondaryIdInfos ?? []).map((x: any) => x.id)].filter(Boolean).join(" | "),
    drugs: [...(p.armsInterventionsModule?.interventions ?? []).flatMap((i: any) => [i.name, ...(i.otherNames ?? [])]), ...(p.armsInterventionsModule?.armGroups ?? []).map((a: any) => a.label), p.identificationModule?.briefTitle].join(" | "),
  };
};
const GENERIC = new Set("trial trials study studies phase randomised randomized cancer carcinoma tumour tumor tumours tumors advanced metastatic first second third line previously treated patients pooled analysis update updated final interim primary cohort part et al".split(" "));
/** Pieces of a claimed trial name worth looking for: acronyms, words with digits, "CheckMate 816" as one piece, and
 *  distinctive words of five or more letters. */
const namePieces = (claimed: string) => {
  const ws = (claimed ?? "").replace(/\(.*?\)/g, " ").split(/[\s,;/]+/).filter(Boolean);
  const out = [...ws, ...ws.flatMap((w) => w.includes("-") ? w.split("-") : [])].filter((w) => !/^\d+$/.test(w) && !GENERIC.has(w.toLowerCase()) && ((w.length >= 3 && (/\d/.test(w) || /^[A-Z][A-Z0-9-]{2,}$/.test(w))) || w.length >= 5));
  for (let i = 0; i + 1 < ws.length; i++) if (/\d/.test(ws[i + 1])) out.push(ws[i] + ws[i + 1]);
  return out;
};
const nameMatch = (claimed: string, text: string) => namePieces(claimed).some((w) => norm(text).includes(norm(w)));
/** The claimed arm's drug words, widened with the record's own names for them: an intervention whose name or other
 *  names contain a claimed word brings its names, and an arm group that uses it brings its label (posted result
 *  groups usually carry arm labels, e.g. "Dato-DXd" for datopotamab deruxtecan). */
function armWords(s: any, claimed: string): string[] {
  const toks = tokens(claimed, true), p = s.protocolSection?.armsInterventionsModule ?? {};
  const ivs = (p.interventions ?? []).filter((i: any) => hasTok([i.name, ...(i.otherNames ?? [])].join(" "), toks.filter((t) => t !== "placebo")) || (toks.includes("placebo") && /placebo/i.test(i.name ?? "")));
  const names = ivs.flatMap((i: any) => [i.name, ...(i.otherNames ?? [])]);
  const labels = (p.armGroups ?? []).filter((a: any) => (a.interventionNames ?? []).some((n: string) => ivs.some((i: any) => n.replace(/^[^:]+:\s*/, "") === i.name))).map((a: any) => a.label);
  const solo = labels.filter((l: string) => (p.armGroups ?? []).find((a: any) => a.label === l)?.interventionNames?.length === 1 || toks.length > 1);
  return [...new Set([...toks, ...names.map((n: string) => n.trim()).filter((n: string) => n.length >= 4), ...solo])];
}

async function verdict(c: any): Promise<{ verdict: string; detail?: string }> {
  const nct = (c.nct ?? "").trim().toUpperCase();
  if (!/^NCT\d{8}$/.test(nct)) return { verdict: "no id" };
  const s = await study(nct);
  if (!s) return { verdict: "id not found" };
  const r = record(s);
  const armToks = tokens(c.arm, false);
  // The record, or failing that the abstracts of papers that name this NCT id (drug codes and brand names differ).
  if (!nameMatch(c.trial, r.name) && !hasTok(r.drugs, armToks)) {
    const text = await paper(nct);
    if (!nameMatch(c.trial, text) && !hasTok(text, armToks)) return { verdict: "id is another trial", detail: r.name.slice(0, 120) };
  }
  const ep = ENDPOINT[c.endpoint];
  if (!ep || typeof c.value !== "number") return { verdict: "id only" };
  const vals = posted(s, ep.e, ep.kind);
  const toks = armWords(s, c.arm);
  // A generic control ("investigator's choice", "standard of care") matches a group that is labelled that way.
  const GENERIC_ARM = /investigator|physician|choice|standard|\bcontrol\b|\bsoc\b|\btpc\b|\bicc?\b/i;
  const armVals = ep.kind === "hr" ? vals : vals.filter((x) => hasTok(x.group, toks) || (GENERIC_ARM.test(c.arm) && GENERIC_ARM.test(x.group)));
  if (armVals.some((x) => close(ep.kind, c.value, x.v))) return { verdict: "posted" };
  if (inAbstract(await paper(nct), c.value, ep.kind, ep.e)) return { verdict: "abstract" };
  if (vals.some((x) => close(ep.kind, c.value, x.v))) return { verdict: "other arm", detail: vals.filter((x) => close(ep.kind, c.value, x.v)).map((x) => x.group).join("; ").slice(0, 120) };
  if (armVals.length) return { verdict: "differs", detail: armVals.map((x) => `${x.group}: ${+x.v.toFixed(2)}`).join("; ").slice(0, 200) };
  return { verdict: "not found" };
}

const rows: any[] = [], reviews: any[] = [];
for (const arm of ["opus", "diffuse"]) {
  const dir = join(HERE, "data/reviews", arm);
  if (!existsSync(dir)) continue;
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".json")).sort()) {
    const r = JSON.parse(readFileSync(join(dir, f), "utf8"));
    const claims: any[] = r.output?.claims ?? [];
    const textIds = [...new Set(String(r.output?.review ?? "").match(/NCT\d{8}/g) ?? [])];
    const missingText: string[] = [];
    for (const id of textIds) if (!(await study(id))) missingText.push(id);
    reviews.push({ arm, nct: r.nct, claims: claims.length, cost: r.cost, ms: r.ms, tools: r.tools?.length ?? 0, idsInText: textIds.length, idsInTextNotFound: missingText });
    for (const c of claims) rows.push({ ...c, reviewer: arm, brief: r.nct, ...(await verdict(c)) });
  }
  process.stderr.write(`${arm}: checked\n`);
}
writeFileSync(join(HERE, "results/claims.jsonl"), rows.map((x) => JSON.stringify(x)).join("\n") + "\n");
writeFileSync(join(HERE, "results/reviews.json"), JSON.stringify(reviews, null, 1));

// Summary
const V = ["posted", "abstract", "other arm", "differs", "not found", "id only", "no id", "id not found", "id is another trial"];
const pct = (a: number, b: number) => (b ? `${a} (${((100 * a) / b).toFixed(0)}%)` : "0");
const both = new Set(reviews.filter((r) => r.arm === "opus").map((r) => r.nct).filter((n) => reviews.some((q) => q.arm === "diffuse" && q.nct === n)));
const L: string[] = [`# Citation accuracy: plain Opus against the Diffuse clinical-review agent`, ``, `Reviews of running Phase 2/3 oncology trial designs; every claim checked by code. Paired set: ${both.size} briefs reviewed by both arms. Checked ${new Date().toISOString().slice(0, 10)}.`, ``];
const stats = (arm: string) => {
  const rs = rows.filter((x) => x.reviewer === arm && both.has(x.brief)), rv = reviews.filter((x) => x.arm === arm && both.has(x.nct));
  const cnt = (v: string) => rs.filter((x) => x.verdict === v).length;
  const withId = rs.length - cnt("no id"), numeric = rs.filter((x) => ["posted", "abstract", "other arm", "differs", "not found"].includes(x.verdict)).length;
  const sourced = cnt("posted") + cnt("abstract") + cnt("other arm") + cnt("differs");
  return { rs, rv, cnt, withId, numeric, sourced };
};
const S: any = { opus: stats("opus"), diffuse: stats("diffuse") };
const line = (label: string, f: (s: any) => string) => L.push(`| ${label} | ${f(S.opus)} | ${f(S.diffuse)} |`);
L.push(`| | Plain Opus | Diffuse clinical-review agent |`, `|---|---|---|`);
line("reviews", (s) => String(s.rv.length));
line("claims (per review)", (s) => `${s.rs.length} (${(s.rs.length / Math.max(1, s.rv.length)).toFixed(1)})`);
line("claims with an NCT id", (s) => pct(s.withId, s.rs.length));
line("id not found", (s) => pct(s.cnt("id not found"), s.withId));
line("id is another trial", (s) => pct(s.cnt("id is another trial"), s.withId));
line("NCT ids in review text not found", (s) => `${s.rv.reduce((a: number, r: any) => a + r.idsInTextNotFound.length, 0)} of ${s.rv.reduce((a: number, r: any) => a + r.idsInText, 0)}`);
L.push(`| **Numeric claims with a valid id** | | |`);
line("numeric claims", (s) => String(s.numeric));
line("matches posted result, same arm", (s) => pct(s.cnt("posted"), s.numeric));
line("matches a paper abstract", (s) => pct(s.cnt("abstract"), s.numeric));
line("matches a posted value, arm not confirmed", (s) => pct(s.cnt("other arm"), s.numeric));
line("differs from the posted result", (s) => pct(s.cnt("differs"), s.numeric));
line("no source has it", (s) => pct(s.cnt("not found"), s.numeric));
line("**error rate where a source exists** (differs / checkable)", (s) => pct(s.cnt("differs"), s.sourced));
line("verified claims per review", (s) => ((s.cnt("posted") + s.cnt("abstract")) / Math.max(1, s.rv.length)).toFixed(1));
line("cost per review (USD, Max-equivalent)", (s) => (s.rv.reduce((a: number, r: any) => a + (r.cost ?? 0), 0) / Math.max(1, s.rv.length)).toFixed(2));
line("minutes per review", (s) => (s.rv.reduce((a: number, r: any) => a + r.ms, 0) / 60000 / Math.max(1, s.rv.length)).toFixed(1));

// Paired, per brief: share of a review's claims that are wrong or unsupported (bad id, another trial, differs, not found).
const BAD = new Set(["id not found", "id is another trial", "differs", "not found"]);
const share = (arm: string, n: string) => { const rs = rows.filter((x) => x.reviewer === arm && x.brief === n && x.verdict !== "id only"); return rs.length ? rs.filter((x) => BAD.has(x.verdict)).length / rs.length : null; };
let better = 0, worse = 0, tie = 0;
for (const n of both) { const a = share("opus", n), b = share("diffuse", n); if (a === null || b === null) continue; if (b < a) better++; else if (b > a) worse++; else tie++; }
const binom = (k: number, n: number) => { let p = 0; const c = (n: number, k: number) => { let r = 1; for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i; return r; }; for (let i = 0; i <= Math.min(k, n - k); i++) p += c(n, i); return Math.min(1, (2 * p) / 2 ** n); };
const pSign = binom(Math.min(better, worse), better + worse);
L.push(``, `Paired by brief, share of claims wrong or unsupported (bad id, another trial, differs, no source): agent lower on ${better}, Opus lower on ${worse}, tied ${tie}. Two-sided sign test p = ${pSign < 0.001 ? pSign.toExponential(2) : pSign.toFixed(3)}.`);
L.push(``, `Verdicts in full:`, ``, `| verdict | Plain Opus | Diffuse agent |`, `|---|---|---|`, ...V.map((v) => `| ${v} | ${S.opus.cnt(v)} | ${S.diffuse.cnt(v)} |`));
writeFileSync(join(HERE, "results/summary.md"), L.join("\n") + "\n");
console.log(L.join("\n"));

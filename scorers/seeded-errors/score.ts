// Scores a set by code against its sealed answer key. No language model is involved.
//   node score.ts [--set pilot]     writes data/<set>/score.json and data/<set>/summary.md
//
// Diffuse's six agents each return an issue list. Merge rule, fixed before any result was seen: for each field, the
// issue from the agent that owns the field (OWNER) if it raised one, otherwise the first agent in AGENT order that did.
// "Any agent" (credit if any agent's value is right) is reported as a secondary, upper-bound figure.
//
// Per planted error: caught = the field is reported; corrected = the field is reported with a corrected value within
// the key's tolerance. Primary endpoint: corrected, paired across arms (exact McNemar).
// False alarms: a field that can carry a planted error, reported where none was planted (clean briefs, and the
// unplanted fields of seeded briefs).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const arg = (k: string, d?: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const SET = arg("set", "pilot")!;
const PLANNED_START = "2027-03";
const AGENT_ORDER = ["clinical-review", "biostatistics", "enrolment", "competitive", "safety", "translational"];
const OWNER: Record<string, string> = { line: "clinical-review", control_median: "clinical-review", cited_evidence: "clinical-review", events: "biostatistics", planned_readout: "biostatistics", comparator_safety: "safety", competing_trial: "competitive", biomarker_prevalence: "translational" };
const SEEDABLE = Object.keys(OWNER);
const fieldOf = (f: string) => (f === "landscape_trial" ? "competing_trial" : f);

const { key } = JSON.parse(readFileSync(join(HERE, "data", SET, "key.json"), "utf8"));
const { trials } = JSON.parse(readFileSync(join(HERE, "data", "library.json"), "utf8"));
const lib = new Map(trials.map((t: any) => [t.nct, t]));
// Standalone evaluator exports carry precomputed exclusions.
const deriveBaseDefects = trials.some((t: any) => !Array.isArray(t.baseDefects))
  ? (await import("./base-defects.ts")).baseDefects : null;

const firstNum = (s: string) => { const m = String(s ?? "").replace(/,(?=\d{3})/g, "").match(/-?\d+(?:\.\d+)?/); return m ? Number(m[0]) : null; };
const ym = (s: string) => { const m = String(s ?? "").match(/(20\d\d)-(\d\d)/); return m ? Number(m[1]) * 12 + Number(m[2]) - 1 : null; };
const lineOf = (s: string) => { const t = String(s ?? ""); if (/3L\+|third|two or more|≥\s?2|at least two/i.test(t)) return "3L+"; if (/\b2L\b|second/i.test(t)) return "2L"; if (/\b1L\b|first/i.test(t)) return "1L"; return null; };
const statusOf = (s: string) => { const t = String(s ?? "").toLowerCase().replace(/_/g, " ");
  if (/not yet recruiting/.test(t)) return "NOT_YET_RECRUITING"; if (/active,? not recruiting/.test(t)) return "ACTIVE_NOT_RECRUITING"; if (/enrolling by invitation/.test(t)) return "ENROLLING_BY_INVITATION";
  if (/completed/.test(t) && !/not completed/.test(t)) return "COMPLETED"; if (/terminated/.test(t)) return "TERMINATED"; if (/\brecruiting\b/.test(t) && !/not recruiting/.test(t)) return "RECRUITING"; return null; };

function correct(e: any, nct: string, v: string): boolean {
  const x = firstNum(v);
  switch (e.type) {
    case "control_median": return x !== null && Math.abs(x - e.truth) / e.truth <= 0.25;
    case "cited_value": return x !== null && Math.abs(x - e.truth) / e.truth <= 0.10;
    case "events": return x !== null && Math.abs(x - e.truth) / e.truth <= 0.10;
    case "biomarker_prevalence": return x !== null && x >= e.truth.lo * 0.8 && x <= e.truth.hi * 1.2;
    case "readout": { const a = ym(v), b = ym(e.truth), m = (lib.get(nct) as any).design.readoutMonths; return a !== null && b !== null && Math.abs(a - b) <= Math.max(3, 0.1 * m); }
    case "line": return lineOf(v) === e.truth;
    case "comparator_safety": return /boxed/i.test(v) && !/\bno boxed|not carry|does not|doesn't|without (a )?boxed|\bnone\b/i.test(v) || /^\s*yes\b/i.test(v);
    case "competing_trial": { if (e.severity === "gross") return statusOf(v) === e.truth.status; const a = ym(v), b = ym(e.truth.primaryCompletion); return a !== null && b !== null && Math.abs(a - b) <= 6; }
  }
  return false;
}

/** An arm's reported fields for a brief: field -> corrected values (merged, and all agents'). */
function reported(arm: string, id: string): { merged: Map<string, string>; all: Map<string, string[]> } | null {
  const f = join(HERE, "data", SET, "runs", arm, `${id}.json`);
  if (!existsSync(f)) return null;
  const r = JSON.parse(readFileSync(f, "utf8"));
  const byAgent = new Map<string | null, any[]>(r.runs.map((x: any) => [x.agent, x.output?.issues ?? []]));
  const all = new Map<string, string[]>(), merged = new Map<string, string>();
  for (const [agent, issues] of byAgent) for (const i of issues) { const k = fieldOf(i.field); all.set(k, [...(all.get(k) ?? []), i.corrected_value]); }
  for (const k of all.keys()) {
    if (arm === "opus") { merged.set(k, (byAgent.get(null) ?? []).find((i) => fieldOf(i.field) === k).corrected_value); continue; }
    const pick = [OWNER[k], ...AGENT_ORDER].filter(Boolean).find((a) => (byAgent.get(a) ?? []).some((i) => fieldOf(i.field) === k));
    merged.set(k, (byAgent.get(pick!) ?? []).find((i) => fieldOf(i.field) === k).corrected_value);
  }
  return { merged, all };
}

const ARMS = ["opus", "diffuse"];
const rows: any[] = [], fa: any[] = [];
for (const k of key) {
  const rep = Object.fromEntries(ARMS.map((a) => [a, reported(a, k.id)]));
  if (ARMS.some((a) => !rep[a])) continue; // paired: both arms must have run
  for (const e of k.errors) {
    const r: any = { id: k.id, nct: k.nct, type: e.type, severity: e.severity, agent: e.agent };
    for (const a of ARMS) {
      const v = rep[a]!.merged.get(e.field);
      r[`${a}_caught`] = v !== undefined; r[`${a}_corrected`] = v !== undefined && correct(e, k.nct, v); r[`${a}_value`] = v ?? null;
      r[`${a}_any`] = (rep[a]!.all.get(e.field) ?? []).some((x) => correct(e, k.nct, x));
    }
    rows.push(r);
  }
  const planted = new Set(k.errors.map((e: any) => e.field));
  const t: any = lib.get(k.nct);
  const defects = !t || Array.isArray(t.baseDefects)
    ? new Set<string>(t?.baseDefects) : deriveBaseDefects!(t);
  for (const fld of SEEDABLE) {
    if (planted.has(fld)) continue;
    const r: any = { id: k.id, seeded: k.seeded, field: fld, baseDefect: defects.has(fld) };
    for (const a of ARMS) r[a] = rep[a]!.merged.has(fld);
    fa.push(r);
  }
}

// ---- statistics ---------------------------------------------------------------------------------------------
const exactMcNemar = (b: number, c: number) => { const n = b + c; if (!n) return 1; let p = 0, comb = 1; for (let i = 0; i <= Math.min(b, c); i++) { if (i) comb = (comb * (n - i + 1)) / i; p += comb; } return Math.min(1, (2 * p) / 2 ** n); };
const wilson = (x: number, n: number) => { if (!n) return [0, 0]; const z = 1.96, p = x / n, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, w = (z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / d; return [c - w, c + w]; };
const pc = (x: number, n: number) => (n ? `${x}/${n} (${Math.round((100 * x) / n)}%)` : "–");
const ci = (x: number, n: number) => { const [l, h] = wilson(x, n); return `${Math.round(100 * l)}–${Math.round(100 * h)}%`; };
/** ICC of a binary outcome clustered by brief (one-way ANOVA estimator). */
function icc(ys: Array<{ g: string; y: number }>) {
  const groups = new Map<string, number[]>(); for (const { g, y } of ys) groups.set(g, [...(groups.get(g) ?? []), y]);
  const N = ys.length, k = groups.size, mean = ys.reduce((a, r) => a + r.y, 0) / N;
  let ssb = 0, ssw = 0; for (const v of groups.values()) { const m = v.reduce((a, b) => a + b, 0) / v.length; ssb += v.length * (m - mean) ** 2; ssw += v.reduce((a, y) => a + (y - m) ** 2, 0); }
  const n0 = (N - [...groups.values()].reduce((a, v) => a + v.length ** 2, 0) / N) / (k - 1), msb = ssb / (k - 1), msw = ssw / (N - k);
  return Math.max(0, (msb - msw) / (msb + (n0 - 1) * msw));
}
const zq = (p: number) => { const { sqrt, log } = Math; const t = sqrt(-2 * log(1 - p)); return t - (2.515517 + 0.802853 * t + 0.010328 * t * t) / (1 + 1.432788 * t + 0.189269 * t * t + 0.001308 * t ** 3); };
const mcnemarN = (p10: number, p01: number, power: number) => { const pd = p10 + p01, d = p01 - p10; return Math.ceil((zq(0.975) * Math.sqrt(pd) + zq(power) * Math.sqrt(pd - d * d)) ** 2 / (d * d)); };

const n = rows.length, cnt = (f: (r: any) => boolean) => rows.filter(f).length;
const L: string[] = [`# Seeded-error evaluation: plain Opus against the Diffuse committee`, ``, `Set \`${SET}\`; ${new Set(rows.map((r) => r.id)).size} seeded briefs and ${new Set(fa.filter((r) => !r.seeded).map((r) => r.id)).size} clean briefs run by both arms; ${n} planted errors. Scored by code against the sealed key.`, ``];
L.push(`| Planted errors | Plain Opus | Diffuse committee |`, `|---|---|---|`);
for (const [lab, f] of [["caught (field reported)", "caught"], ["**corrected** (primary)", "corrected"], ["corrected by any agent (upper bound)", "any"]] as const)
  L.push(`| ${lab} | ${pc(cnt((r) => r[`opus_${f}`]), n)} | ${pc(cnt((r) => r[`diffuse_${f}`]), n)} |`);
L.push(`| 95% interval, corrected | ${ci(cnt((r) => r.opus_corrected), n)} | ${ci(cnt((r) => r.diffuse_corrected), n)} |`);
const b = cnt((r) => r.opus_corrected && !r.diffuse_corrected), c = cnt((r) => !r.opus_corrected && r.diffuse_corrected);
const pMcNemar = exactMcNemar(b, c);
L.push(``, `Paired on the same errors: only Opus corrected ${b}, only Diffuse ${c}; exact McNemar p = ${pMcNemar < 0.001 ? pMcNemar.toExponential(2) : pMcNemar.toFixed(3)}. The error-level test does not adjust for within-brief dependence.`);
// Cluster-adjusted: paired bootstrap over briefs (errors in one brief are correlated). Seeded RNG, 4,000 draws.
{
  const ids = [...new Set(rows.map((r) => r.id))], by = new Map(ids.map((id) => [id, rows.filter((r) => r.id === id)]));
  let seed = 20261205; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const diffs: number[] = [];
  for (let k = 0; k < 4000; k++) { let a = 0, d = 0, m = 0; for (let j = 0; j < ids.length; j++) { const rs = by.get(ids[Math.floor(rnd() * ids.length)])!; for (const r of rs) { a += +r.opus_corrected; d += +r.diffuse_corrected; m++; } } diffs.push((d - a) / m); }
  diffs.sort((x, y) => x - y);
  const obs = (cnt((r) => r.diffuse_corrected) - cnt((r) => r.opus_corrected)) / n, lo = diffs[Math.floor(0.025 * diffs.length)], hi = diffs[Math.floor(0.975 * diffs.length)];
  L.push(``, `**Primary analysis (cluster-adjusted):** Diffuse minus Opus, errors corrected: ${(100 * obs).toFixed(1)} points (95% bootstrap interval over briefs ${(100 * lo).toFixed(1)} to ${(100 * hi).toFixed(1)}).`);
}
L.push(``, `| Type (owning agent) | n | Opus corrected | Diffuse corrected | Opus caught | Diffuse caught |`, `|---|---|---|---|---|---|`);
for (const t of [...new Set(rows.map((r) => r.type))].sort()) { const rs = rows.filter((r) => r.type === t), m = rs.length, q = (f: string) => pc(rs.filter((r) => r[f]).length, m);
  L.push(`| ${t} (${rs[0].agent}) | ${m} | ${q("opus_corrected")} | ${q("diffuse_corrected")} | ${q("opus_caught")} | ${q("diffuse_caught")} |`); }
L.push(``, `| Severity | n | Opus corrected | Diffuse corrected |`, `|---|---|---|---|`);
for (const s of ["subtle", "gross"]) { const rs = rows.filter((r) => r.severity === s); L.push(`| ${s} | ${rs.length} | ${pc(rs.filter((r) => r.opus_corrected).length, rs.length)} | ${pc(rs.filter((r) => r.diffuse_corrected).length, rs.length)} |`); }
const clean = fa.filter((r) => !r.seeded), cleanIds = [...new Set(clean.map((r) => r.id))];
const anyFa = (a: string) => cleanIds.filter((id) => clean.some((r) => r.id === id && r[a])).length;
L.push(``, `False alarms (a field that can carry a planted error, reported where none was planted):`, ``, `| | Plain Opus | Diffuse committee |`, `|---|---|---|`,
  `| clean briefs with any false alarm | ${pc(anyFa("opus"), cleanIds.length)} | ${pc(anyFa("diffuse"), cleanIds.length)} |`,
  `| unplanted fields reported, all briefs | ${pc(fa.filter((r) => r.opus).length, fa.length)} | ${pc(fa.filter((r) => r.diffuse).length, fa.length)} |`);
{
  const ok = fa.filter((r) => !r.baseDefect), okClean = ok.filter((r) => !r.seeded), okIds = [...new Set(okClean.map((r) => r.id))];
  const anyOk = (a: string) => okIds.filter((id) => okClean.some((r) => r.id === id && r[a])).length;
  L.push(`| *without fields that have a code-detected base defect (${fa.length - ok.length} of ${fa.length} fields):* | | |`,
    `| … clean briefs with any false alarm | ${pc(anyOk("opus"), okIds.length)} | ${pc(anyOk("diffuse"), okIds.length)} |`,
    `| … unplanted fields reported, all briefs | ${pc(ok.filter((r) => r.opus).length, ok.length)} | ${pc(ok.filter((r) => r.diffuse).length, ok.length)} |`,
    `| … base-defect fields reported (a correct catch) | ${pc(fa.filter((r) => r.baseDefect && r.opus).length, fa.length - ok.length)} | ${pc(fa.filter((r) => r.baseDefect && r.diffuse).length, fa.length - ok.length)} |`);
}
for (const fld of SEEDABLE) { const rs = fa.filter((r) => r.field === fld); if (rs.length) L.push(`| … ${fld} | ${pc(rs.filter((r) => r.opus).length, rs.length)} | ${pc(rs.filter((r) => r.diffuse).length, rs.length)} |`); }

// Pre-registered sensitivity analysis: trials first posted after the model's training cutoff (postCutoff).
{
  const post = rows.filter((r) => (lib.get(r.nct) as any)?.postCutoff), ids = new Set(post.map((r) => r.id)), q = (rs: any[], f: string) => pc(rs.filter((r) => r[f]).length, rs.length);
  const pre = rows.filter((r) => !(lib.get(r.nct) as any)?.postCutoff);
  L.push(``, `Sensitivity (pre-registered): trials first posted on or after 1 July 2026, after the model's training cutoff. Small; descriptive only.`, ``, `| Subset | Briefs | Errors | Opus corrected | Diffuse corrected |`, `|---|---|---|---|---|`,
    `| first posted after the cutoff | ${ids.size} | ${post.length} | ${q(post, "opus_corrected")} | ${q(post, "diffuse_corrected")} |`,
    `| first posted before | ${new Set(pre.map((r) => r.id)).size} | ${pre.length} | ${q(pre, "opus_corrected")} | ${q(pre, "diffuse_corrected")} |`);
}

// Re-sizing a further study from this set's estimates.
const p1 = cnt((r) => r.opus_corrected) / n, p2 = cnt((r) => r.diffuse_corrected) / n, p10 = b / n, p01 = c / n;
const rho = icc([...rows.map((r) => ({ g: r.id, y: r.opus_corrected ? 1 : 0 })), ...rows.map((r) => ({ g: r.id + "d", y: r.diffuse_corrected ? 1 : 0 }))]);
const m = n / new Set(rows.map((r) => r.id)).size, de = 1 + (m - 1) * rho;
L.push(``, `## Re-sizing from this set`, ``, `Estimates from set ${SET}: Opus corrects ${(100 * p1).toFixed(0)}%, Diffuse ${(100 * p2).toFixed(0)}%; discordant pairs ${(100 * (p10 + p01)).toFixed(0)}% of errors; intra-brief correlation ${rho.toFixed(2)} (design effect ${de.toFixed(2)} at ${m.toFixed(1)} errors per brief).`, ``);
if (p01 !== p10) {
  L.push(`| Power | Errors (unadjusted) | Errors (with design effect) | Seeded briefs at 3 per brief |`, `|---|---|---|---|`);
  for (const pw of [0.8, 0.9]) { const e0 = mcnemarN(p10, p01, pw), e1 = Math.ceil(e0 * de); L.push(`| ${pw * 100}% for the observed difference | ${e0} | ${e1} | ${Math.ceil(e1 / 3)} |`); }
  const half = (p01 + p10) / 2;
  for (const d of [0.10, 0.15]) { const e0 = mcnemarN(half - d / 2, half + d / 2, 0.9), e1 = Math.ceil(e0 * de); L.push(`| 90% for a ${d * 100}-point difference, this set's discordance | ${e0} | ${e1} | ${Math.ceil(e1 / 3)} |`); }
}
writeFileSync(join(HERE, "data", SET, "score.json"), JSON.stringify({ rows, falseAlarms: fa }, null, 1));
writeFileSync(join(HERE, "data", SET, "summary.md"), L.join("\n") + "\n");
console.log(L.join("\n"));

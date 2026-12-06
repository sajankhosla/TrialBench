// Extraction: from a trial's posted outcome measures to one control-arm value per endpoint (PROTOCOL.md,
// "Endpoints and extraction" and "Control arm"). Coded rules only. Anything the rules are not confident about is
// dropped and counted by reason.

import { drugKeys } from "../../phase2/src/names.ts";
import { assessor, classifyEndpoint, completeRoles, CONTROL_TYPES, isCompleteCategory, isOtherResponderCategory, isPartialCategory, isResponseRateTitle, monthsPerUnit, namesBothSurvivals, NOT_TIME_TO_EVENT, num, populationQualifier } from "./rules.ts";
import type { Arm, Intervention, Measure, Trial } from "./snapshot.ts";

export type Endpoint = "ORR" | "PFS" | "OS";
export const ENDPOINTS: Endpoint[] = ["ORR", "PFS", "OS"];
export const MIN_MONTHS = 0.1;
export const MAX_MONTHS = 240;

/** One control-arm value. Medians in months; response in percent. */
export interface ControlValue {
  endpoint: Endpoint;
  value: number;
  /** Posted lower and upper limits (months), whatever the record calls them; null for response. */
  lo: number | null;
  hi: number | null;
  /** True when the record says the limits are a 95% confidence interval. */
  limitsAre95CI: boolean;
  /** Number analysed in the control group. */
  n: number | null;
  /** Responders (response only; derived from the percentage when the record gives no count). */
  x: number | null;
  group: string;
  measureTitle: string;
  measureType: string;
  assessor: string | null;
  form: "median" | "percentage" | "count" | "CR+PR";
}
export type Drops = Record<string, number>;
const bump = (d: Drops, k: string) => { d[k] = (d[k] ?? 0) + 1; };

/** Which endpoint a measure title is a candidate for, before any confidence rule. */
export function candidateEndpoint(title: string): Endpoint | null {
  const e = classifyEndpoint(title);
  if (e === "OS" || e === "PFS") return e;
  if (e === null && isResponseRateTitle(title)) return "ORR";
  return null;
}

/** The single control group of a measure, or a reason it has none. */
function controlGroup(m: Measure, arms: Arm[]): number | string {
  if (m.groups.length < 2) return "single-group measure"; // added after the first audit: a lone group is a sub-study, not the randomised comparison
  const roles = completeRoles(m.groups, arms);
  const ix = roles.map((r, i) => (r === "control" ? i : -1)).filter((i) => i >= 0);
  if (ix.length === 0) return "no group maps to the control arm";
  if (ix.length > 1) return "more than one group maps to control";
  return ix[0];
}

function median(m: Measure, endpoint: Endpoint, arms: Arm[]): ControlValue | string {
  if (namesBothSurvivals(m.title)) return "title names both OS and PFS";
  if (m.param !== "MEDIAN") return "not a median";
  if (NOT_TIME_TO_EVENT.test(m.title)) return "rate or landmark title";
  const f = monthsPerUnit(m.unit);
  if (f === null) return "ambiguous unit";
  if (m.nClasses !== 1 || m.cats.length !== 1) return "split into classes or categories";
  if (populationQualifier(m.title)) return "sub-group title";
  const g = controlGroup(m, arms);
  if (typeof g === "string") return g;
  const row = m.cats[0].m.find((r) => r[0] === g);
  const v = row ? num(row[1]) : null;
  if (v === null) return "median missing or not estimable";
  const value = v * f;
  if (!(value >= MIN_MONTHS && value <= MAX_MONTHS)) return "median outside 0.1 to 240 months";
  const lo = num(row![2]);
  const hi = num(row![3]);
  const r2 = (x: number | null) => (x === null ? null : Math.round(x * f * 100) / 100);
  return { endpoint, value: Math.round(value * 100) / 100, lo: r2(lo), hi: r2(hi), limitsAre95CI: /95/.test(m.dispersion) && /confidence/i.test(m.dispersion), n: m.n[g], x: null, group: m.groups[g], measureTitle: m.title, measureType: m.type, assessor: assessor(m.title), form: "median" };
}

function response(m: Measure, arms: Arm[]): ControlValue | string {
  if (m.nClasses !== 1 || m.cats.length < 1) return "split into classes or categories";
  if (populationQualifier(m.title)) return "sub-group title";
  if (m.param !== "NUMBER" && m.param !== "COUNT_OF_PARTICIPANTS") return "not a rate or count";
  const u = m.unit.toLowerCase();
  const isPct = /percent|%/.test(u);
  const isProp = !isPct && /proportion|fraction/.test(u);
  const isCount = !isPct && !isProp && (m.param === "COUNT_OF_PARTICIPANTS" || /participant|patient|subject|responder|people|women|men\b/.test(u));
  if (!isPct && !isProp && !isCount) return "ambiguous unit";
  const g = controlGroup(m, arms);
  if (typeof g === "string") return g;
  const n = m.n[g];
  if (n === null || !(n > 0)) return "no number analysed";
  const at = (c: Measure["cats"][number]) => { const r = c.m.find((x) => x[0] === g); return r ? num(r[1]) : null; };
  let raw: number | null;
  let form: ControlValue["form"];
  if (m.cats.length === 1) {
    raw = at(m.cats[0]);
    form = isCount ? "count" : "percentage";
  } else {
    const cr = m.cats.filter((c) => isCompleteCategory(c.title));
    const pr = m.cats.filter((c) => isPartialCategory(c.title));
    if (cr.length !== 1 || pr.length !== 1 || m.cats.some((c) => isOtherResponderCategory(c.title))) return "categories are not a clean CR + PR";
    const a = at(cr[0]);
    const b = at(pr[0]);
    raw = a === null || b === null ? null : a + b;
    form = "CR+PR";
  }
  if (raw === null || raw < 0) return "rate missing";
  let pct: number;
  let x: number;
  if (isCount) {
    if (!Number.isInteger(raw)) return "ambiguous unit";
    if (raw > n) return "count above number analysed";
    x = raw; pct = (100 * raw) / n;
  } else {
    if (isProp && raw > 1) return "ambiguous unit";
    pct = isProp ? raw * 100 : raw;
    if (pct > 100) return "rate above 100%";
    x = Math.round((pct * n) / 100);
  }
  return { endpoint: "ORR", value: Math.round(pct * 100) / 100, lo: null, hi: null, limitsAre95CI: false, n, x, group: m.groups[g], measureTitle: m.title, measureType: m.type, assessor: assessor(m.title), form };
}

/** The agent's order when a trial reports an endpoint more than once: primary, then central review, then the largest number analysed. */
const preference = (v: ControlValue) => [v.measureType !== "PRIMARY" ? 1 : 0, v.assessor !== "BICR" ? 1 : 0, -(v.n ?? 0)];
function better(a: ControlValue, b: ControlValue): boolean {
  const pa = preference(a), pb = preference(b);
  for (let i = 0; i < pa.length; i++) if (pa[i] !== pb[i]) return pa[i] < pb[i];
  return false; // equal: the earlier-listed measure stays
}

export interface Extraction {
  /** Why the trial has no usable control arm at all, or null. */
  noControl: string | null;
  values: Partial<Record<Endpoint, ControlValue>>;
  /** Candidate measures per endpoint, and how many were dropped for each reason. */
  candidates: Record<Endpoint, number>;
  drops: Record<Endpoint, Drops>;
}
export function controlArm(arms: Arm[]): Arm | string {
  const ctl = arms.filter((a) => CONTROL_TYPES.has((a.type ?? "").toUpperCase()));
  const exp = arms.filter((a) => (a.type ?? "").toUpperCase() === "EXPERIMENTAL");
  if (ctl.length === 0) return "no registered control arm";
  if (ctl.length > 1) return "more than one registered control arm";
  if (exp.length === 0) return "no experimental arm";
  return ctl[0];
}
export function extract(t: Pick<Trial, "arms" | "measures">): Extraction {
  const out: Extraction = { noControl: null, values: {}, candidates: { ORR: 0, PFS: 0, OS: 0 }, drops: { ORR: {}, PFS: {}, OS: {} } };
  const ctl = controlArm(t.arms);
  if (typeof ctl === "string") { out.noControl = ctl; return out; }
  for (const m of t.measures) {
    const e = candidateEndpoint(m.title);
    if (!e) continue;
    out.candidates[e]++;
    const v = e === "ORR" ? response(m, t.arms) : median(m, e, t.arms);
    if (typeof v === "string") { bump(out.drops[e], v); continue; }
    const cur = out.values[e];
    if (!cur || better(v, cur)) out.values[e] = v;
  }
  return out;
}

// ---- control regimen --------------------------------------------------------------------------------------

/** Each drug as its list of name keys (names.ts). Two drugs are the same when their key lists share a key. */
export type Regimen = string[][];
const SPLIT = /\s*(?:\+|\/|;|,|\band\b|\bplus\b|\bwith\b|\bor\b)\s*/i;
export function regimenOf(arm: Arm, interventions: Intervention[]): Regimen {
  const byName = new Map(interventions.map((i) => [i.name.toLowerCase(), i]));
  const drugs: Regimen = [];
  const add = (keys: string[]) => { if (!drugs.some((d) => d.some((k) => keys.includes(k)))) drugs.push(keys); };
  for (const name of arm.interventions) {
    const iv = byName.get(name.toLowerCase()) ?? { type: "DRUG", name, other: [] };
    const whole = drugKeys(iv);
    if (whole) { add(whole.keys); continue; }
    // A combined name ("A + B") is not one drug: split it and take each part by its own name.
    const parts = iv.name.replace(/\([^)]*\)/g, " ").split(SPLIT).filter(Boolean);
    if (parts.length < 2) continue;
    for (const p of parts) { const d = drugKeys({ type: iv.type, name: p, other: [] }); if (d) add([d.keys[0]]); }
  }
  return drugs.sort((a, b) => a[0].localeCompare(b[0]));
}
const sameDrug = (a: string[], b: string[]) => a.some((k) => b.includes(k));
/** Share of `want` drugs found in `have`; null when `want` names no drug (the agent's regimen_overlap). */
export function regimenOverlap(want: Regimen, have: Regimen): number | null {
  if (!want.length) return null;
  return want.filter((d) => have.some((h) => sameDrug(d, h))).length / want.length;
}
export function sameRegimen(a: Regimen, b: Regimen): boolean {
  return a.length === b.length && a.every((d) => b.some((h) => sameDrug(d, h))) && b.every((d) => a.some((h) => sameDrug(d, h)));
}

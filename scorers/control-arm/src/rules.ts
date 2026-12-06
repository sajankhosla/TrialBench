// Coded text rules. Ported from the clinical-review agent's engine (agents/open-design-review/engine/ctgov.py,
// evidence.py, importer.py) so the benchmark tests that agent's own reading of a registry record.
// General wording only: no trial, drug or sponsor is named here.

export const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const STOP = new Set(["arm", "group", "plus", "and", "with", "the", "participants", "cohort", "dose", "drug"]);
export function toks(s: string | null | undefined): Set<string> {
  return new Set(((s ?? "").toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => w.length > 2 && !STOP.has(w)));
}

// ---- endpoints --------------------------------------------------------------------------------------------

// Order matters: the more specific label is tested before the one it contains.
const ENDPOINTS: Array<[string, RegExp]> = [
  ["PFS2", /progression[\s-]*free survival[\s-]*2\b|second progression|\bpfs[\s-]?2\b/],
  ["RPFS", /radiographic(?:al)?[\s-]+progression|\brpfs\b/],
  ["OS", /\boverall survival\b|\bos\b/],
  ["PFS", /progression[\s-]*free survival|\bpfs\b/],
  ["IDFS", /invasive disease[\s-]*free|\bidfs\b/],
  ["EFS", /event[\s-]*free survival|\befs\b/],
  ["DFS", /disease[\s-]*free survival|\bdfs\b/],
  ["RFS", /(?:relapse|recurrence)[\s-]*free survival|\brfs\b/],
  ["MFS", /metastas[ie]s[\s-]*free survival|\bmfs\b|\bdmfs\b/],
  ["TTP", /time to (?:disease )?progression|\bttp\b/],
  ["DOR", /duration of (?:objective )?response|\bdor\b/],
  ["TTF", /time to treatment failure|\bttf\b/],
];
export function classifyEndpoint(title: string): string | null {
  const t = (title ?? "").toLowerCase();
  for (const [code, rx] of ENDPOINTS) if (rx.test(t)) return code;
  return null;
}
/** A title that names both overall and progression-free survival cannot be assigned to one. */
export const namesBothSurvivals = (title: string) => { const t = title.toLowerCase(); return ENDPOINTS[2][1].test(t) && ENDPOINTS[3][1].test(t); };

// "follow-up" added after the second extraction audit: "median survival follow-up" is follow-up time, not survival.
export const NOT_TIME_TO_EVENT = /follow[\s-]?up|\brate\b|\bpercentage\b|\bproportion\b|probability|deteriorat|quality of life|\bat (?:\d+|one|two|three|five) (?:months?|years?)\b|\blandmark\b/i;

const SUBPOP = /\b(?:in|among|for)\s+(?:all\s+)?(?:the\s+)?(?:participants|patients|subjects|population|those)\b.{0,160}?\b(?:with|who|whose|positive|negative|high|low|expressing|≥|>=|<|>|cps|tps|pd-?l1|her2|egfr|alk|kras|brca|msi|tmb|hr\+|subgroup|stratum|region|asian|japanese|chinese)/i;
const ALL_COMERS = /\b(?:all (?:randomi[sz]ed )?(?:participants|patients|subjects)|intent[\s-]*to[\s-]*treat|\bitt\b|full analysis set|overall population|all[\s-]comers)\b/i;
/** The sub-group a measure title is restricted to, or null for the whole population. */
export function populationQualifier(title: string): string | null {
  const t = title ?? "";
  if (ALL_COMERS.test(t) && !/pd-?l1|cps|tps|positive|negative/i.test(t)) return null;
  const m = SUBPOP.exec(t);
  if (m) return t.slice(m.index).replace(/[ .;:)]+$/, "").slice(0, 140);
  // Added after the first extraction audit: a named sub-population ("- Biomarker Enriched Population",
  // "in Low Risk Patients", "by Subgroups") that the agent's pattern lets through.
  const named = NAMED_SUBPOP.exec(t);
  if (named) return named[0];
  const q = QUALIFIED.exec(t);
  if (q && q[1].trim().split(/\s+/).some((w) => !WHOLE_WORDS.has(w.toLowerCase().replace(/[^a-z-]/g, "")))) return q[0];
  return null;
}
const NAMED_SUBPOP = /\bsub-?(?:groups?|sets?|populations?)\b|\bbiomarker[\s-]+(?:enriched|positive|selected|high|low|evaluable)\b|\benriched population\b/i;
const QUALIFIED = /\b(?:in|among|for)\s+((?:[\w+-]+\s+){1,4}?)(?:participants|patients|subjects|population)\b/i;
/** Words that may sit between "in" and "participants" without naming a sub-group. */
const WHOLE_WORDS = new Set(["all", "the", "randomized", "randomised", "itt", "intent-to-treat", "intention-to-treat", "intent", "intention", "to", "treat", "treated", "enrolled", "evaluable", "efficacy", "full", "analysis", "set", "overall", "total", "study", "safety", "eligible", "adult", "modified", "mitt", "fas", "response", "response-evaluable", "each", "arm", "both", "arms", "treatment", "group", "groups", "and", "or", "of", "per-protocol", "per", "protocol", "cancer", ""]);

export function assessor(title: string): "BICR" | "investigator" | null {
  const t = (title ?? "").toLowerCase();
  if (/blinded independent|independent central|\bbicr\b|\bbirc\b|\bbiced\b|\bicr\b|\birc\b|\birf\b|\biir\b|central review|independent review|independent radiolog/.test(t)) return "BICR";
  return /investigator/.test(t) ? "investigator" : null;
}

/** Months per unit, or null when the unit names no time unit or more than one. */
export function monthsPerUnit(unit: string): number | null {
  const u = (unit ?? "").toLowerCase();
  const hits: number[] = [];
  if (/month/.test(u)) hits.push(1);
  if (/week/.test(u)) hits.push(12 / 52.18);
  if (/day/.test(u)) hits.push(12 / 365.25);
  if (/year/.test(u)) hits.push(12);
  return hits.length === 1 ? hits[0] : null;
}

/** A registry number, or null for missing and not-estimable codes. */
export function num(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim().replace(/,/g, "");
  if (!s || ["NA", "NR", "N/A", "NE"].includes(s.toUpperCase())) return null;
  if (!/^-?\d*\.?\d+(?:e-?\d+)?$/i.test(s)) return null;
  const x = Number(s);
  return Number.isFinite(x) && Math.abs(x) < 99999 ? x : null;
}

// ---- response rate (not in the agent: it benchmarks time-to-event endpoints only) ----------------------------

const ORR_NAME = /\bobjective(?:ly)?[\s-]+(?:tumou?r[\s-]+)?respon|\boverall[\s-]+(?:tumou?r[\s-]+)?respon|\borr\b|\bresponse rate\b|\bbest (?:overall |objective )?response\b|\b(?:cr|complete response|complete remission)\s*(?:\+|or|and|\/|plus)\s*(?:pr|partial response|partial remission)\b/i;
const ORR_NOT = /\blasts?\b|lasting|durable|sustained|\borr\d|duration|time to|patholog|\bpcr\b|\bpsa\b|prostate[\s-]specific|ca[\s-]?125|\bpain\b|h(?:a)?ematolog|molecular|cytogenetic|immun|antibod|serolog|vaccin|metabolic|\bpet\b|symptom|quality of life|nausea|vomit|emesis|disease control|clinical benefit|biochemical|intracranial|\bcns\b|\bbrain\b|minimal residual|\bmrd\b|stable disease|surviv|progression|toxicit|adverse|biomarker|\bctdna\b|skin|cutaneous|pruritus|bone|marrow|erythroid|platelet|neutrophil|transfusion|h(?:a)?emoglobin|pharmacokinetic/i;
const CR_ONLY = /\bcomplete (?:response|remission)\b/i;
const PARTIAL = /partial|objective|overall|\borr\b|\bpr\b/i;
export function isResponseRateTitle(title: string): boolean {
  const t = title ?? "";
  if (!ORR_NAME.test(t) || ORR_NOT.test(t)) return false;
  if (CR_ONLY.test(t) && !PARTIAL.test(t)) return false; // complete response alone is a different endpoint
  return true;
}
export const isCompleteCategory = (s: string) => /^\s*(?:complete (?:response|remission)|cr)(?:\s*\(cr\))?\s*$/i.test(s);
export const isPartialCategory = (s: string) => /^\s*(?:partial (?:response|remission)|pr)(?:\s*\(pr\))?\s*$/i.test(s);
/** Any other category that would also count as a responder: its presence makes a CR + PR sum unsafe. */
export const isOtherResponderCategory = (s: string) => /respon|remission|\bs?cr[a-z]?\b|\bn?pr\b|\bvgpr\b|\bmr\b/i.test(s) && !isCompleteCategory(s) && !isPartialCategory(s) && !/no[nt]?[\s-]*(?:respon|evaluable)|not (?:evaluable|assessed)|non-?respon/i.test(s);

// ---- line of therapy --------------------------------------------------------------------------------------

export type Line = "perioperative" | "neoadjuvant" | "adjuvant" | "maintenance" | "consolidation" | "3L+" | "2L" | "1L";
const LINE_RULES: Array<[Line, RegExp]> = [
  ["perioperative", /perioperative|peri-operative|neoadjuvant (?:and|plus|followed by|\+|\/) ?adjuvant/],
  ["neoadjuvant", /neo[\s-]?adjuvant|pre[\s-]?operative/],
  ["adjuvant", /\badjuvant\b|post[\s-]?operative|after (?:complete )?(?:surgical )?resection|resected/],
  ["maintenance", /\bmaintenance\b|switch maintenance/],
  ["consolidation", /consolidat|(?:after|following|post)[\s-]+(?:definitive |concurrent |platinum-based )*chemo-?radi|limited[\s-]stage/],
  ["3L+", /third[\s-]line|\b3l\b|(?:two|2) or more prior|at least (?:two|2) prior|(?:≥|>=)\s?2 prior|heavily pretreated|refractory to (?:all|standard)/],
  ["2L", /second[\s-]line|\b2l\b|previously treated|pre-?treated|after (?:failure|progression)|progress(?:ed|ion) (?:on|after|following)|refractory|relapsed|recurrent after|(?:one|1) prior (?:line|regimen)|at least (?:one|1) prior/],
  ["1L", /first[\s-]line|\b1l\b|previously untreated|treatment[\s-]na[iï]ve|untreated|no prior (?:systemic|chemotherapy|treatment)|newly diagnosed|frontline|front-line/],
];
const HISTORY = /(?:prior|previous(?:ly)?|after|following|during|within|received|receiving|completion of|relapsed?|recurr\w*|progress\w*)\s(?:[^.;]{0,60}?)(?:neo[\s-]?)?adjuvant[^.;]{0,40}/gi;
const ADVANCED = /metasta|advanced|unresectable|recurrent|relapsed|refractory/i;
const EARLY = new Set<string>(["adjuvant", "neoadjuvant", "perioperative"]);
/** First text is the title (stated deliberately); later texts are noisier and may not move an advanced-disease trial into an early setting. */
export function classifyLine(...texts: string[]): Line | null {
  const titleAdvanced = ADVANCED.test(texts[0] ?? "");
  for (let n = 0; n < texts.length; n++) {
    let t = (texts[n] ?? "").toLowerCase();
    if (!t) continue;
    if (n > 0) t = t.replace(HISTORY, " ");
    for (const [label, rx] of LINE_RULES) {
      if (rx.test(t)) {
        if (n > 0 && titleAdvanced && EARLY.has(label)) continue;
        return label;
      }
    }
  }
  return null;
}
const FAMILY: Record<string, string> = { "1L": "advanced", "2L": "advanced", "3L+": "advanced", maintenance: "advanced", consolidation: "locoregional", adjuvant: "early", neoadjuvant: "early", perioperative: "early" };
export type LineMatch = "same" | "adjacent" | "unstated" | "different";
export function lineMatch(trialLine: string | null, designLine: string | null): LineMatch {
  if (!designLine || !trialLine) return "unstated";
  if (trialLine === designLine) return "same";
  if (FAMILY[trialLine] && FAMILY[trialLine] === FAMILY[designLine]) {
    const pair = [trialLine, designLine];
    const within = (set: string[]) => pair.every((x) => set.includes(x));
    if (within(["2L", "3L+"]) || within(["1L", "maintenance"]) || within(["neoadjuvant", "perioperative", "adjuvant"])) return "adjacent";
  }
  return "different";
}
export type Setting = "first-line" | "later-line" | "maintenance" | "early" | "consolidation" | "unstated";
export function settingOf(line: string | null): Setting {
  if (line === "1L") return "first-line";
  if (line === "2L" || line === "3L+") return "later-line";
  if (line === "maintenance") return "maintenance";
  if (line === "consolidation") return "consolidation";
  if (line && EARLY.has(line)) return "early";
  return "unstated";
}

// ---- biomarkers -------------------------------------------------------------------------------------------

const DRIVER = /\b(?:alk|ros1|ret|met(?:ex14)?|ntrk|braf|kras(?:\s*g12c)?|egfr)\)?[\s-]*(?:positive|mutat|rearrang|fusion|amplif|exon|altered|gene|locus|tki|sensiti|\+)|\balk[\s-]*(?:inhibitor|translocation)|\bher2[\s-]*(?:positive|\+|amplif)|\bbrca[12]?[\s-]*(?:mut|positive)|\bmsi[\s-]*h|\bdmmr\b|\bpd-?l1[\s-]*(?:high|positive|≥|>=)|\bfgfr[234]?\b|\bcldn18|claudin/i;
/** The population is selected on a driver or marker, by what the trial says of itself. */
export const driverSelected = (populationText: string) => DRIVER.test(populationText ?? "");

const BIOMARKERS: Array<[string, RegExp]> = [
  ["triple-negative", /triple[\s-]*negative|\btnbc\b/],
  ["HER2-low", /her2[\s-]*low/],
  ["HER2-positive", /her2[\s-]*(?:positive|\+)|her2-overexpress/],
  ["HR-positive", /hormone receptor[\s-]*positive|\bhr[\s-]*(?:positive|\+)|er[\s-]*positive/],
  ["CLDN18.2-positive", /cldn18|claudin/],
  ["EGFR-mutated", /egfr[\s-]*(?:mutat|positive|sensiti)/],
  ["ALK-positive", /\balk[\s-]*(?:positive|rearrang|\+)/],
  ["KRAS G12C", /kras\s*g12c/],
  ["MSI-H/dMMR", /msi[\s-]*h|mismatch repair deficien|\bdmmr\b/],
  ["BRCA-mutated", /brca/],
  ["PD-L1-positive", /pd-?l1[\s-]*(?:positive|high|expressing)/],
  ["metastatic castration-resistant", /castration[\s-]*resistant|\bmcrpc\b/],
  ["HER2-negative", /her2[\s-]*(?:negative|-)/],
];
/** The one biomarker label the agent's importer gives a design, from the title and official title. */
export function biomarkerLabel(...texts: string[]): string {
  const t = texts.join(" ").toLowerCase();
  for (const [name, rx] of BIOMARKERS) if (rx.test(t)) return name;
  return "";
}
export function biomarkerPhrases(label: string): string[] {
  const out: string[] = [];
  for (const part of (label ?? "").split(/[;,/]| and /)) {
    const p = norm(part.replace(/\+/g, "positive").replace(/−/g, "negative"));
    if (p.length >= 4) { out.push(p); out.push(p.replace("hrpositive", "hormonereceptorpositive")); }
  }
  return [...new Set(out)];
}
/** Which biomarker labels a trial's population text names, by the agent's phrase matching. */
export function biomarkersNamed(populationText: string): string[] {
  const text = norm(populationText);
  return BIOMARKERS.map(([name]) => name).filter((name) => biomarkerPhrases(name).some((p) => text.includes(p)));
}

// ---- arm roles --------------------------------------------------------------------------------------------

export const CONTROL_TYPES = new Set(["ACTIVE_COMPARATOR", "PLACEBO_COMPARATOR", "SHAM_COMPARATOR", "NO_INTERVENTION"]);
const CONTROL_WORDS = /placebo|standard of care|\bsoc\b|investigator'?s? choice|physician'?s? choice|treatment of physician|\bcontrol\b|comparator|best supportive care|\bbsc\b|observation|chemotherapy alone|chemo alone|\bTPC\b/i;
export interface ArmLike { label: string; type: string | null; interventions: string[] }
export type Role = "control" | "experimental" | "unknown";

function armTokens(a: ArmLike): Set<string> {
  const label = (a.label ?? "").replace(/\bplacebo\b[^+,;/]*/gi, " ");
  const ivs = a.interventions.filter((x) => !/placebo|sham|dummy|vehicle/i.test(x));
  return new Set([...toks(label), ...toks(ivs.join(" "))]);
}
const union = (sets: Set<string>[]) => new Set(sets.flatMap((s) => [...s]));
const inter = (a: Set<string>, b: Set<string>) => new Set([...a].filter((x) => b.has(x)));
const minus = (a: Set<string>, b: Set<string>) => new Set([...a].filter((x) => !b.has(x)));

/** Role of one results group, by its title. An exact arm-label match decides first; then the agent's rules. */
export function armRole(groupTitle: string, arms: ArmLike[]): Role {
  const title = groupTitle ?? "";
  const n = norm(title);
  const exact = n ? arms.filter((a) => norm(a.label) === n) : [];
  if (exact.length === 1) {
    const t = (exact[0].type ?? "").toUpperCase();
    if (CONTROL_TYPES.has(t)) return "control";
    if (t === "EXPERIMENTAL") return "experimental";
  }
  if (/\bplacebo\b/i.test(title) && !/placebo[\s-]*(?:to|for)\b.*\+|matching placebo/i.test(title)) return "control";
  const exp = arms.filter((a) => (a.type ?? "").toUpperCase() === "EXPERIMENTAL");
  const ctl = arms.filter((a) => CONTROL_TYPES.has((a.type ?? "").toUpperCase()));
  const gt = toks(title);
  if (exp.length && ctl.length) {
    const expT = union(exp.map(armTokens));
    const ctlT = union(ctl.map(armTokens));
    const onlyExp = inter(gt, minus(expT, ctlT));
    const onlyCtl = inter(gt, minus(ctlT, expT));
    if (onlyExp.size && !onlyCtl.size) return "experimental";
    if (onlyCtl.size && !onlyExp.size) return "control";
    const beyond = minus(minus(gt, ctlT), new Set(["chemotherapy"]));
    if (gt.size && minus(expT, ctlT).size && inter(gt, ctlT).size && !beyond.size) return "control";
  }
  if (CONTROL_WORDS.test(title)) return "control";
  return "unknown";
}

/** The agent's completion step over the groups of one measure. Returns the role of each group title. */
export function completeRoles(groupTitles: string[], arms: ArmLike[]): Role[] {
  const titles = [...new Set(groupTitles)];
  let roles = new Map<string, Role>(titles.map((g) => [g, armRole(g, arms)]));
  const out = () => groupTitles.map((g) => roles.get(g)!);
  const placebo = titles.filter((g) => /\bplacebo\b|\bpbo\b/i.test(g ?? ""));
  if (titles.length >= 2 && placebo.length === 1) { roles = new Map(titles.map((g) => [g, g === placebo[0] ? "control" : "experimental"])); return out(); }
  if (titles.length >= 2 && titles.every((g) => roles.get(g) === "control")) { roles = new Map(titles.map((g) => [g, "unknown"])); return out(); }
  const types = arms.map((a) => (a.type ?? "").toUpperCase());
  const twoArm = types.length === 2 && types.filter((t) => t === "EXPERIMENTAL").length === 1 && types.filter((t) => CONTROL_TYPES.has(t)).length === 1;
  if (titles.length !== 2 || !twoArm) return out();
  const r = titles.map((g) => roles.get(g)!);
  const other: Record<string, Role> = { control: "experimental", experimental: "control" };
  const unknown = r.filter((x) => x === "unknown").length;
  if (unknown === 1) {
    const known = r.find((x) => x !== "unknown")!;
    roles = new Map(titles.map((g, i) => [g, r[i] === "unknown" ? other[known] : r[i]]));
  } else if (unknown === 2) {
    const chemo = titles.filter((g) => /^\s*(?:chemo(?:therapy)?|standard chemotherapy|chemotherapy alone)\s*$/i.test(g ?? ""));
    if (chemo.length === 1) roles = new Map(titles.map((g) => [g, g === chemo[0] ? "control" : "experimental"]));
  } else if (r[0] === r[1]) {
    roles = new Map(titles.map((g) => [g, "unknown"]));
  }
  return out();
}

// The suite's single source: one compact, dated snapshot of randomised oncology trials (Phase 2, 2/3, 3) that
// have posted results on ClinicalTrials.gov. Each record is streamed and reduced to its dates, design fields,
// arms, coded labels and the outcome measures that could be response or survival endpoints (titles, numbers
// analysed, values and limits only). Raw responses are never written to disk.
//
// Storage: <shared cache>/evals/control-arm-snapshot.jsonl.gz plus a manifest. While a pull is running, reduced
// rows and the next page token sit in a .partial file so an interrupted pull resumes; it is removed at the end.

import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { biomarkerLabel, biomarkersNamed, classifyLine, driverSelected } from "./rules.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, "..");
export const CACHE_ROOT = process.env.DIFFUSE_CACHE ?? resolve(HERE, "..", "..", "..", ".cache", "diffuse");
export const EVAL_DIR = join(CACHE_ROOT, "evals");
const FILE = join(EVAL_DIR, "control-arm-snapshot.jsonl.gz");
const MANIFEST = join(EVAL_DIR, "control-arm-snapshot.MANIFEST.json");
const PARTIAL = join(EVAL_DIR, "control-arm-snapshot.partial.jsonl");
const PARTIAL_STATE = join(EVAL_DIR, "control-arm-snapshot.partial.json");

export interface Intervention { type: string; name: string; other: string[] }
export interface Arm { label: string; type: string | null; interventions: string[] }
/** One posted outcome measure, reduced. `m` rows are [group index, value, lower limit, upper limit] as posted. */
export interface Measure {
  type: string; // PRIMARY, SECONDARY, ...
  title: string;
  param: string;
  /** What the posted limits are: "95% Confidence Interval", "Full Range", ... */
  dispersion: string;
  unit: string;
  groups: string[];
  /** Number analysed per group (participants), by group index. */
  n: Array<number | null>;
  nClasses: number;
  /** Categories of the single class; empty when the measure has more than one class. */
  cats: Array<{ title: string; m: Array<[number, string | null, string | null, string | null]> }>;
}
export interface Trial {
  nct: string;
  title: string;
  official: string;
  phase: "2" | "2/3" | "3";
  start: string | null; // YYYY-MM-DD (month-only dates take the 15th)
  firstSubmitted: string | null;
  /** OUTCOME side: never shown to a forecast of this trial. */ resultsPosted: string | null;
  sponsor: string;
  conditions: string[];
  purpose: string | null;
  /** Coded labels (rules.ts) from title, official title, conditions and brief summary. */
  line: string | null;
  driver: boolean;
  biomarker: string;
  biomarkersNamed: string[];
  arms: Arm[];
  interventions: Intervention[];
  /** OUTCOME */ measures: Measure[];
  /** How many posted outcome measures the record had in all. */
  measuresPosted: number;
}

const ONC = "(AREA[ConditionSearch]cancer OR AREA[ConditionSearch]neoplasm OR AREA[ConditionSearch]carcinoma OR AREA[ConditionSearch]lymphoma OR AREA[ConditionSearch]leukemia OR AREA[ConditionSearch]myeloma OR AREA[ConditionSearch]sarcoma OR AREA[ConditionSearch]melanoma OR AREA[ConditionSearch]tumor)";
export const QUERY = {
  "filter.advanced": `AREA[StudyType]INTERVENTIONAL AND AREA[Phase](PHASE2 OR PHASE3) AND AREA[DesignAllocation]RANDOMIZED AND AREA[ResultsFirstPostDate]RANGE[MIN,MAX] AND ${ONC}`,
  fields: "NCTId,BriefTitle,OfficialTitle,BriefSummary,Phase,StartDate,StudyFirstSubmitDate,ResultsFirstPostDate,LeadSponsorName,Condition,DesignPrimaryPurpose,DesignAllocation,ArmGroupLabel,ArmGroupType,ArmGroupInterventionName,InterventionType,InterventionName,InterventionOtherName,OutcomeMeasureType,OutcomeMeasureTitle,OutcomeMeasureParamType,OutcomeMeasureDispersionType,OutcomeMeasureUnitOfMeasure,OutcomeGroupId,OutcomeGroupTitle,OutcomeDenomUnits,OutcomeDenomCountGroupId,OutcomeDenomCountValue,OutcomeClassTitle,OutcomeCategoryTitle,OutcomeMeasurementGroupId,OutcomeMeasurementValue,OutcomeMeasurementLowerLimit,OutcomeMeasurementUpperLimit",
  pageSize: "50",
  countTotal: "true",
};

/** Measures whose title could be a response or survival endpoint. The extraction rules decide later. */
const CANDIDATE = /respon|remission|surviv|progress|\borr\b|\bpfs\b|\bos\b|\bcr\b/i;
const day = (d: string | undefined | null) => (d ? (d.length === 7 ? `${d}-15` : d) : null);
function phaseOf(p: string[] | undefined): Trial["phase"] | null {
  const s = new Set(p ?? []);
  if (s.has("PHASE1")) return null;
  if (s.has("PHASE2") && s.has("PHASE3")) return "2/3";
  if (s.has("PHASE3")) return "3";
  if (s.has("PHASE2")) return "2";
  return null;
}
export function reduceMeasure(om: any): Measure {
  const groups: Array<{ id: string; title: string }> = (om.groups ?? []).map((g: any) => ({ id: g.id, title: g.title ?? "" }));
  const ix = new Map(groups.map((g, i) => [g.id, i]));
  const denoms: any[] = om.denoms ?? [];
  const denom = denoms.find((d) => /participant|patient|subject/i.test(d.units ?? "")) ?? denoms[0];
  const n: Array<number | null> = groups.map(() => null);
  for (const c of denom?.counts ?? []) { const i = ix.get(c.groupId); const v = Number(c.value); if (i !== undefined && Number.isFinite(v)) n[i] = v; }
  const classes: any[] = om.classes ?? [];
  const cats = classes.length === 1
    ? (classes[0].categories ?? []).slice(0, 12).map((c: any) => ({
        title: String(c.title ?? classes[0].title ?? ""),
        m: (c.measurements ?? []).filter((x: any) => ix.has(x.groupId)).map((x: any) => [ix.get(x.groupId)!, x.value ?? null, x.lowerLimit ?? null, x.upperLimit ?? null] as [number, string | null, string | null, string | null]),
      }))
    : [];
  return { type: om.type ?? "", title: String(om.title ?? "").slice(0, 300), param: String(om.paramType ?? "").toUpperCase(), dispersion: String(om.dispersionType ?? ""), unit: String(om.unitOfMeasure ?? "").slice(0, 80), groups: groups.map((g) => g.title), n, nClasses: classes.length, cats };
}
export function reduce(study: any): Trial | null {
  const p = study.protocolSection ?? {};
  const phase = phaseOf(p.designModule?.phases);
  if (!phase || p.designModule?.designInfo?.allocation !== "RANDOMIZED") return null;
  const st = p.statusModule ?? {};
  const title: string = p.identificationModule?.briefTitle ?? "";
  const official: string = p.identificationModule?.officialTitle ?? "";
  const conditions: string[] = p.conditionsModule?.conditions ?? [];
  const summary: string = p.descriptionModule?.briefSummary ?? "";
  const population = [title, official, conditions.join(" "), summary.slice(0, 1500)].join(" ");
  const all: any[] = study.resultsSection?.outcomeMeasuresModule?.outcomeMeasures ?? [];
  return {
    nct: p.identificationModule.nctId,
    title, official, phase,
    start: day(st.startDateStruct?.date),
    firstSubmitted: day(st.studyFirstSubmitDate),
    resultsPosted: day(st.resultsFirstPostDateStruct?.date),
    sponsor: p.sponsorCollaboratorsModule?.leadSponsor?.name ?? "",
    conditions,
    purpose: p.designModule?.designInfo?.primaryPurpose ?? null,
    line: classifyLine(`${title} ${official} ${conditions.join(" ")}`, summary),
    driver: driverSelected(population),
    biomarker: biomarkerLabel(title, official),
    biomarkersNamed: biomarkersNamed(population),
    arms: (p.armsInterventionsModule?.armGroups ?? []).map((a: any) => ({ label: a.label ?? "", type: a.type ?? null, interventions: (a.interventionNames ?? []).map((n: string) => String(n).replace(/^[^:]+:\s*/, "")) })),
    interventions: (p.armsInterventionsModule?.interventions ?? []).map((i: any) => ({ type: i.type ?? "", name: i.name ?? "", other: i.otherNames ?? [] })),
    measures: all.filter((om) => CANDIDATE.test(om.title ?? "")).map(reduceMeasure),
    measuresPosted: all.length,
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function buildSnapshot(log: (s: string) => void = () => {}) {
  mkdirSync(EVAL_DIR, { recursive: true });
  let state: { token: string | undefined; total: number; streamed: number; rows: number; pages: number } = { token: undefined, total: 0, streamed: 0, rows: 0, pages: 0 };
  if (existsSync(PARTIAL) && existsSync(PARTIAL_STATE)) { state = JSON.parse(readFileSync(PARTIAL_STATE, "utf8")); log(`  resuming at ${state.rows} rows\n`); }
  else writeFileSync(PARTIAL, "");
  do {
    const u = new URL("https://clinicaltrials.gov/api/v2/studies");
    for (const [k, v] of Object.entries(QUERY)) u.searchParams.set(k, v);
    if (state.token) u.searchParams.set("pageToken", state.token);
    let body: any = null;
    for (let attempt = 0; attempt < 8 && !body; attempt++) {
      try {
        const res = await fetch(u, { headers: { "User-Agent": "diffuse-research/0.1" }, signal: AbortSignal.timeout(120_000) });
        if (!res.ok) throw new Error(`registry returned ${res.status}`); // 429 and 5xx: wait and retry below
        const text = await res.text();
        state.streamed += text.length;
        body = JSON.parse(text);
      } catch (e) {
        if (attempt === 7) throw e;
        await sleep(5000 * (attempt + 1));
      }
    }
    if (body.totalCount !== undefined) state.total = body.totalCount;
    const rows: string[] = [];
    for (const s of body.studies ?? []) { const t = reduce(s); if (t) rows.push(JSON.stringify(t)); }
    if (rows.length) appendFileSync(PARTIAL, rows.join("\n") + "\n");
    state.rows += rows.length;
    state.pages++;
    state.token = body.nextPageToken;
    writeFileSync(PARTIAL_STATE, JSON.stringify(state));
    log(`  ${state.rows} of ${state.total}`);
    await sleep(150);
  } while (state.token);
  const text = readFileSync(PARTIAL, "utf8").trimEnd();
  const gz = gzipSync(text, { level: 9 });
  writeFileSync(FILE, gz);
  const manifest = { retrieved: new Date().toISOString(), source: "https://clinicaltrials.gov/api/v2/studies", query: QUERY, registryTotal: state.total, rows: state.rows, pages: state.pages, bytesStreamed: state.streamed, bytesStored: gz.length };
  writeFileSync(MANIFEST, JSON.stringify(manifest, null, 1));
  rmSync(PARTIAL); rmSync(PARTIAL_STATE);
  return manifest;
}

let memo: Trial[] | null = null;
export function loadSnapshot(): Trial[] {
  if (memo) return memo;
  if (!existsSync(FILE)) throw new Error(`No snapshot at ${FILE}. Run: node src/cli.ts snapshot`);
  memo = gunzipSync(readFileSync(FILE)).toString("utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Trial);
  return memo;
}
export function snapshotManifest(): any {
  return existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, "utf8")) : null;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const m = await buildSnapshot((s) => process.stderr.write(`\r${s}`));
  process.stderr.write("\n");
  console.log(JSON.stringify(m, null, 1));
}

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const partial = args.includes("--allow-partial");
const cacheIndex = args.indexOf("--citation-cache");
const cache = cacheIndex < 0 ? undefined : args[cacheIndex + 1];
if (cacheIndex >= 0 && (!cache || cache.startsWith("--"))) throw new Error("--citation-cache requires a directory");
const [track, ref, comp, out, evaluator, ...extra] = args.filter((arg, index) =>
  arg !== "--allow-partial" && (cacheIndex < 0 || (index !== cacheIndex && index !== cacheIndex + 1)));
const citation = track === "citation";
const split = track === "seeded/pilot" ? "pilot" : track === "seeded/full" ? "full" : null;
if (!ref || !comp || !out || extra.length || (citation ? evaluator : !split || !evaluator || cache)) {
  throw new Error("Usage: node score.mjs citation|seeded/pilot|seeded/full REFERENCE.jsonl COMPARISON.jsonl NEW_OUTPUT_DIR [EVALUATOR_DIR] [--allow-partial] [--citation-cache DIR]");
}
const outputDir = resolve(out);
if (existsSync(outputDir)) throw new Error("Output directory must not exist.");
const read = (file) => readFileSync(file, "utf8");
const pretty = (value) => `${JSON.stringify(value, null, 2)}\n`;
const jsonl = (file) => read(file).split(/\r?\n/).flatMap((line, i) => {
  if (!line.trim()) return [];
  try { return [JSON.parse(line)]; }
  catch { throw new Error(`${file}:${i + 1}: invalid JSON`); }
});
const evaluatorSplit = citation ? null : join(resolve(evaluator), split);
const taskDir = join(here, "tracks", citation ? "citation" : "seeded");
const briefsFile = join(citation ? taskDir : split === "full" ? evaluatorSplit : join(taskDir, split), "briefs.jsonl");
const ids = jsonl(briefsFile).map(({ id }) => id);
const validId = citation ? /^NCT\d{8}$/ : /^B[0-9a-f]{6}$/;
const allowed = new Set(ids);
if (allowed.size !== ids.length || !ids.length || ids.some((id) => typeof id !== "string" || !validId.test(id))) throw new Error("Invalid benchmark brief IDs.");
const schema = JSON.parse(read(join(taskDir, "output.schema.json")));

// Supports the subset of JSON Schema used by these two contracts.
function validate(s, value, path) {
  if (s.type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${path}: expected object`);
    for (const key of s.required ?? []) {
      if (!Object.hasOwn(value, key)) throw new Error(`${path}: missing ${key}`);
    }
    for (const [key, prop] of Object.entries(s.properties ?? {})) {
      if (Object.hasOwn(value, key)) validate(prop, value[key], `${path}.${key}`);
    }
  } else if (s.type === "array") {
    if (!Array.isArray(value)) throw new Error(`${path}: expected array`);
    value.forEach((v, index) => validate(s.items, v, `${path}[${index}]`));
  } else if (typeof value !== s.type || (s.type === "number" && !Number.isFinite(value))) {
    throw new Error(`${path}: expected ${s.type}`);
  }
  if (s.enum && !s.enum.includes(value)) throw new Error(`${path}: unknown enum value ${value}`);
}

function submission(file) {
  const rows = new Map();
  for (const row of jsonl(file)) {
    if (!allowed.has(row?.id)) throw new Error(`${file}: unexpected brief ID ${row?.id}`);
    if (rows.has(row.id)) throw new Error(`${file}: duplicate brief ${row.id}`);
    validate(schema, row.output, `${file}:${row.id}.output`);
    for (const key of ["elapsedMs", "estimatedCostUsd"]) {
      if (Object.hasOwn(row, key) && (!Number.isFinite(row[key]) || row[key] < 0)) {
        throw new Error(`${file}:${row.id}: ${key} must be a non-negative number`);
      }
    }
    rows.set(row.id, row);
  }
  return rows;
}

const reference = submission(ref);
const comparison = submission(comp);
const pair = ids.filter((id) => reference.has(id) && comparison.has(id));
if (!pair.length || (!partial && pair.length !== ids.length)) {
  throw new Error(`Scorable pairs: ${pair.length}/${ids.length}. Supply complete submissions, or use --allow-partial for a nonempty snapshot.`);
}

if (!citation) {
  const seal = new Set(read(join(evaluatorSplit, "SEAL.md")).split(/\r?\n/));
  for (const [name, path] of [["briefs.jsonl", briefsFile], ["key.json", join(evaluatorSplit, "key.json")]]) {
    const hash = createHash("sha256").update(readFileSync(path)).digest("hex");
    if (!seal.has(`- ${name} ${hash}`)) throw new Error(`Evaluator seal mismatch: ${name}`);
  }
  const paired = new Set(pair);
  const { key } = JSON.parse(read(join(evaluatorSplit, "key.json")));
  if (!key.some((row) => paired.has(row.id) && row.errors.length)) {
    throw new Error("Seeded correction metrics require at least one paired brief with a planted error.");
  }
}

const scratch = mkdtempSync(join(tmpdir(), "clinical-eval-score-"));
try {
  cpSync(join(here, "scorers"), scratch, { recursive: true });
  const scorer = join(scratch, citation ? "citation-accuracy" : "seeded-errors");
  const data = join(scorer, "data");
  if (cache) {
    for (const name of ["ctgov", "pubmed"]) {
      const source = join(resolve(cache), name);
      if (existsSync(source)) cpSync(source, join(data, name), { recursive: true });
    }
  }
  const runRoot = citation ? join(data, "reviews") : join(data, split, "runs");
  for (const [arm, rows] of [["opus", reference], ["diffuse", comparison]]) {
    const folder = join(runRoot, arm);
    mkdirSync(folder, { recursive: true });
    for (const id of pair) {
      const { output, elapsedMs: ms, estimatedCostUsd: cost } = rows.get(id);
      const run = { output, ms: ms ?? 0, cost: cost ?? 0 };
      // A third-party system returns its final answer; no per-agent merge is implied.
      const payload = citation ? { nct: id, ...run } : {
        id, runs: [{ agent: arm === "opus" ? null : "clinical-review", ...run }],
      };
      writeFileSync(join(folder, `${id}.json`), pretty(payload));
    }
  }
  if (!citation) {
    cpSync(join(evaluatorSplit, "key.json"), join(data, split, "key.json"));
    cpSync(join(evaluatorSplit, "library.json"), join(data, "library.json"));
  }
  const result = spawnSync(process.execPath, citation ? [join(scorer, "check.ts")] :
    [join(scorer, "score.ts"), "--set", split], { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Scorer failed: ${result.signal ?? result.status}`);
  mkdirSync(outputDir);
  const resultDir = citation ? join(scorer, "results") : join(data, split);
  for (const file of citation ? ["claims.jsonl", "reviews.json", "summary.md"] : ["score.json", "summary.md"]) {
    cpSync(join(resultDir, file), join(outputDir, file));
  }
  if (citation) {
    for (const name of ["ctgov", "pubmed"]) cpSync(join(data, name), join(outputDir, "cache", name), { recursive: true });
  }
  const coverage = (rows) => ({
    submitted: rows.size,
    elapsedMs: pair.filter((id) => Object.hasOwn(rows.get(id), "elapsedMs")).length,
    estimatedCostUsd: pair.filter((id) => Object.hasOwn(rows.get(id), "estimatedCostUsd")).length,
  });
  writeFileSync(join(outputDir, "comparison.json"), pretty({
    track, totalBriefs: ids.length, pairedBriefs: pair.length, pairedIds: pair,
    reference: { scorerLabel: "opus", ...coverage(reference) },
    comparison: { scorerLabel: "diffuse", ...coverage(comparison) },
  }));
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

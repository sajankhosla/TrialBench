// Name handling and grouping rules. General wording only: no list of specific drugs lives here.

export const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Strip dose, route and formulation from an intervention name. */
export function cleanName(raw: string): string {
  let s = raw.replace(/\([^)]*\)/g, " ").replace(/\[[^\]]*\]/g, " ");
  s = s.replace(/\b\d+(\.\d+)?\s*(mg|mcg|µg|ug|g|ml|iu|units?|mg\/kg|mg\/m2|mg\/m\^2|%)\b.*$/i, " ");
  s = s.replace(/\b(tablets?|capsules?|injection|infusion|solution|oral|intravenous|subcutaneous|iv|sc|po|qd|bid|q\dw|daily|weekly|dose|low|high|arm|cohort|group|treatment|therapy|monotherapy|hydrochloride|hcl|sodium|mesylate|tosylate|maleate|acetate|phosphate|citrate|for)\b/gi, " ");
  return s.replace(/[,;:]+/g, " ").replace(/\s+/g, " ").trim();
}

const NOT_A_DRUG = /placebo|saline|best supportive|standard of care|observation|radiation|radiotherapy|surgery|sham|vehicle|dextrose|investigator.?s choice|physician.?s choice|chemotherapy$/i;
const DRUG_TYPES = new Set(["DRUG", "BIOLOGICAL", "GENETIC", "COMBINATION_PRODUCT"]);

/** Search keys for one intervention, or [] if it is not a single nameable drug. First key is the main name. */
export function drugKeys(iv: { type: string; name: string; other: string[] }): { name: string; keys: string[] } | null {
  if (!DRUG_TYPES.has(iv.type) || NOT_A_DRUG.test(iv.name)) return null;
  const clean = cleanName(iv.name);
  if (clean.length < 3 || /\b(and|plus|with|or)\b|\+|\//i.test(clean)) return null; // multi-drug names cannot be matched cleanly
  const keys = [key(clean)];
  for (const o of iv.other) {
    const c = cleanName(o);
    const k = key(c);
    if (k.length >= 4 && c.split(" ").length <= 3 && !NOT_A_DRUG.test(c) && !/\b(and|plus|with|or)\b|\+|\//i.test(c) && !keys.includes(k)) keys.push(k);
  }
  if (keys[0].length < 3) return null;
  return { name: clean, keys: keys.slice(0, 5) };
}

const TUMOUR_RULES: Array<[string, RegExp]> = [
  ["lung", /lung|nsclc|sclc|mesothelioma|thoracic/i],
  ["breast", /breast/i],
  ["myeloma", /myeloma|plasma cell/i],
  ["lymphoma", /lymphoma|hodgkin|waldenstr/i],
  ["leukaemia", /leuk(a)?emia|myelodysplas|myeloproliferat|myelofibrosis|\bmds\b|\baml\b|\bcll\b|\ball\b/i],
  ["colorectal", /colorectal|colon|rectal|rectum/i],
  ["gastric-oesophageal", /gastric|stomach|esophag|oesophag|gastroesophageal|\bgej\b/i],
  ["liver-biliary", /hepatocellular|liver|biliary|cholangio|gallbladder/i],
  ["pancreas", /pancrea/i],
  ["prostate", /prostat/i],
  ["urothelial-renal", /bladder|urothelial|renal cell|kidney/i],
  ["gynaecological", /ovar|cervi|endometri|uterine|fallopian|peritoneal/i],
  ["head-neck", /head and neck|oral|laryn|pharyn|nasophar|thyroid|salivary/i],
  ["cns", /glioma|glioblastoma|brain|astrocytoma|medulloblastoma|neuroblastoma|cns/i],
  ["melanoma-skin", /melanoma|skin|basal cell|merkel|squamous cell carcinoma of the skin/i],
  ["sarcoma", /sarcoma|gist\b|gastrointestinal stromal/i],
  ["solid-tumour-general", /solid tumo|advanced cancer|advanced malignan|neoplasms?$|metastatic cancer|cancer$/i],
];
/** Same grouping as the Enrolment agent, copied so the suite stands alone. */
export function tumourGroup(conditions: string[]): string {
  const text = conditions.join(" | ");
  for (const [name, rx] of TUMOUR_RULES) if (rx.test(text)) return name;
  return "other";
}

/** Molecule class from the INN stem (WHO INN stem book). Null when the name is a code or carries no stem. */
export function stemClass(name: string): "antibody" | "kinase_inhibitor" | "cell_therapy" | null {
  const n = name.toLowerCase().split(/\s+/)[0];
  if (/(mab|tug|bart|mig|ment)$/.test(n) && n.length > 6) return "antibody";
  if (/(tinib|rafenib|ciclib|lisib|sertib|metinib|parib|zomib)$/.test(n)) return "kinase_inhibitor";
  if (/(leucel|cel)$/.test(n) && n.length > 7) return "cell_therapy";
  return null;
}

export function stopClass(why: string | null): string | null {
  if (!why) return null;
  const w = why.toLowerCase();
  if (/accru|enrol|recruit|slow|feasib/.test(w)) return "accrual";
  if (/efficacy|futil|lack of (activity|response|benefit)|did not meet|no benefit|insufficient (activity|response|efficacy)|interim/.test(w)) return "efficacy";
  if (/safety|toxic|adverse|tolerab|risk/.test(w)) return "safety";
  if (/business|sponsor|strateg|fund|financ|portfolio|commercial|company|priorit|acquisi|licens/.test(w)) return "business";
  return "other";
}

export const addMonths = (d: string, m: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCMonth(x.getUTCMonth() + m); return x.toISOString().slice(0, 10); };
export const monthsBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / (30.4375 * 864e5);

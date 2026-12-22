/* eslint-disable @typescript-eslint/no-explicit-any */
/* Strategy area: pure helpers (no database, no browser). Tested in tests/strategy.test.ts.
 *
 * A "strategy pack" is a zip file: `strategy.json` (format below) plus the pictures it names (images/...).
 * It is how a whole strategy (summary, rules, setups, screenshots) moves in and out of EdgeLog,
 * so a user's own strategy never has to live in the app's code or repository.
 */

export const PACK_FORMAT = "edgelog-strategy";
export const PACK_VERSION = 1;
export const PACK_JSON = "strategy.json";

/** A titled line with optional body and rule references: workflow steps and glossary terms. */
export interface Item {
  title: string;
  body: string;
  refs: number[];
}

export interface PackRule {
  number: number;
  section: string;
  title: string;
  body: string;
  points: string[];
  figure: string | null; // file inside the pack
  figureCaption: string | null;
}

export interface PackShot {
  file: string;
  name: string;
  description: string;
}

export interface PackSetup {
  name: string;
  category: string;
  description: string;
  conditions: string[];
  entry: string;
  stop: string;
  target: string;
  refs: number[];
  shots: PackShot[];
}

export interface Pack {
  format: typeof PACK_FORMAT;
  version: number;
  strategy: {
    name: string;
    summary: string;
    principles: string[];
    workflow: Item[];
    glossary: Item[];
    openQuestions: string[];
  };
  rules: PackRule[];
  setups: PackSetup[];
}

/* ---------- small normalisers ---------- */

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);
const ints = (v: unknown): number[] => {
  if (typeof v === "string") return parseRefs(v);
  if (!Array.isArray(v)) return [];
  return [...new Set(v.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
};
const items = (v: unknown): Item[] =>
  Array.isArray(v)
    ? v
        .map((x: any) => (typeof x === "string" ? { title: x.trim(), body: "", refs: [] } : { title: str(x?.title ?? x?.term), body: str(x?.body ?? x?.meaning), refs: ints(x?.refs ?? x?.rules) }))
        .filter((x) => x.title)
    : [];

/** "7, 9-11" -> [7, 9, 10, 11]. Ignores anything that is not a positive whole number. Ranges are capped at 200 rules. */
export function parseRefs(text: string): number[] {
  const out = new Set<number>();
  for (const part of text.split(/[,\s;]+/)) {
    const m = part.match(/^(\d+)(?:-(\d+))?$/);
    if (!m) continue;
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    if (a < 1 || b < a || b - a > 200) continue;
    for (let n = a; n <= b; n++) out.add(n);
  }
  return [...out].sort((x, y) => x - y);
}

/** [7, 9, 10, 11, 13] -> "Rules 7, 9-11, 13"; [] -> "". */
export function refsLabel(refs: number[]): string {
  const r = [...new Set(refs)].sort((a, b) => a - b);
  if (!r.length) return "";
  const parts: string[] = [];
  for (let i = 0; i < r.length; ) {
    let j = i;
    while (j + 1 < r.length && r[j + 1] === r[j] + 1) j++;
    parts.push(j - i >= 2 ? `${r[i]}-${r[j]}` : j > i ? `${r[i]}, ${r[j]}` : `${r[i]}`);
    i = j + 1;
  }
  return (r.length === 1 ? "Rule " : "Rules ") + parts.join(", ");
}

/** Only plain relative paths inside the pack (no "..", no leading slash, no drive letters). */
export function safePackPath(p: string): string | null {
  const s = p.replace(/\\/g, "/").trim();
  if (!s || s.startsWith("/") || /^[a-z]:/i.test(s) || s.split("/").some((x) => x === ".." || x === "")) return null;
  return /\.(png|jpe?g|webp|gif)$/i.test(s) ? s : null;
}

/* ---------- reading a pack ---------- */

/** Validates and normalises strategy.json. Returns the pack, or the reasons it cannot be used. */
export function parsePack(json: unknown): { pack: Pack | null; problems: string[] } {
  const problems: string[] = [];
  const j: any = json;
  if (!j || typeof j !== "object") return { pack: null, problems: ["strategy.json is not a JSON object."] };
  if (j.format !== PACK_FORMAT) problems.push(`This is not an EdgeLog strategy pack (format should be "${PACK_FORMAT}").`);
  if (typeof j.version !== "number" || j.version > PACK_VERSION) problems.push(`Pack version ${j.version} is newer than this EdgeLog understands (${PACK_VERSION}).`);
  const name = str(j.strategy?.name);
  if (!name) problems.push("The strategy has no name.");
  if (problems.length) return { pack: null, problems };

  const rules: PackRule[] = [];
  const seenNumbers = new Set<number>();
  for (const r of Array.isArray(j.rules) ? j.rules : []) {
    const number = Number(r?.number);
    const title = str(r?.title);
    if (!Number.isInteger(number) || number < 1 || !title) {
      problems.push(`Skipped a rule without a number or title (${title || "untitled"}).`);
      continue;
    }
    if (seenNumbers.has(number)) {
      problems.push(`Rule ${number} appears twice; kept the first one.`);
      continue;
    }
    seenNumbers.add(number);
    const figure = r?.figure ? safePackPath(str(r.figure)) : null;
    if (r?.figure && !figure) problems.push(`Rule ${number}: ignored the picture "${str(r.figure)}" (not an image path inside the pack).`);
    rules.push({ number, section: str(r?.section), title, body: str(r?.body), points: strs(r?.points), figure, figureCaption: str(r?.figureCaption) || null });
  }
  rules.sort((a, b) => a.number - b.number);

  const setups: PackSetup[] = [];
  const seenNames = new Set<string>();
  for (const s of Array.isArray(j.setups) ? j.setups : []) {
    const sname = str(s?.name);
    if (!sname) {
      problems.push("Skipped a setup without a name.");
      continue;
    }
    const key = sname.toLowerCase();
    if (seenNames.has(key)) {
      problems.push(`Setup "${sname}" appears twice; kept the first one.`);
      continue;
    }
    seenNames.add(key);
    const shots: PackShot[] = [];
    for (const sh of Array.isArray(s?.shots) ? s.shots : []) {
      const file = safePackPath(str(sh?.file));
      if (!file) {
        problems.push(`Setup "${sname}": ignored a screenshot with no usable image path.`);
        continue;
      }
      shots.push({ file, name: str(sh?.name), description: str(sh?.description) });
    }
    setups.push({
      name: sname,
      category: str(s?.category) || "Entry",
      description: str(s?.description),
      conditions: strs(s?.conditions),
      entry: str(s?.entry),
      stop: str(s?.stop),
      target: str(s?.target),
      refs: ints(s?.refs),
      shots,
    });
  }

  const known = new Set(rules.map((r) => r.number));
  for (const s of setups) {
    const missing = s.refs.filter((n) => known.size && !known.has(n));
    if (missing.length) problems.push(`Setup "${s.name}" points to ${refsLabel(missing).toLowerCase()}, which the pack does not contain.`);
  }

  return {
    pack: {
      format: PACK_FORMAT,
      version: PACK_VERSION,
      strategy: {
        name,
        summary: str(j.strategy?.summary),
        principles: strs(j.strategy?.principles),
        workflow: items(j.strategy?.workflow),
        glossary: items(j.strategy?.glossary),
        openQuestions: strs(j.strategy?.openQuestions),
      },
      rules,
      setups,
    },
    problems,
  };
}

/** Every picture file the pack refers to (rules and setup screenshots), each once. */
export function packFiles(pack: Pack): string[] {
  const set = new Set<string>();
  pack.rules.forEach((r) => r.figure && set.add(r.figure));
  pack.setups.forEach((s) => s.shots.forEach((sh) => set.add(sh.file)));
  return [...set];
}

/* ---------- importing into existing data ---------- */

export interface ExistingSetup {
  id: string;
  name: string;
  strategyId: string | null;
}

/**
 * Which pack setups are new and which already exist (same name, any case).
 * An existing setup is updated in place, so trades already tagged with it keep the tag.
 * A same-named setup that belongs to a different strategy is left alone and reported.
 */
export function planSetupImport(existing: ExistingSetup[], incoming: PackSetup[], strategyId: string | null) {
  const byName = new Map(existing.map((e) => [e.name.trim().toLowerCase(), e]));
  const insert: PackSetup[] = [];
  const update: { id: string; setup: PackSetup }[] = [];
  const conflicts: string[] = [];
  for (const s of incoming) {
    const hit = byName.get(s.name.toLowerCase());
    if (!hit) insert.push(s);
    else if (hit.strategyId && strategyId && hit.strategyId !== strategyId) conflicts.push(s.name);
    else update.push({ id: hit.id, setup: s });
  }
  return { insert, update, conflicts };
}

/* ---------- showing ---------- */

/** Rules grouped by section, sections in the order their first rule appears. */
export function groupRules<T extends { number: number; section: string }>(rules: T[]): { section: string; rules: T[] }[] {
  const sorted = [...rules].sort((a, b) => a.number - b.number);
  const out: { section: string; rules: T[] }[] = [];
  for (const r of sorted) {
    const sec = r.section || "Rules";
    const g = out.find((x) => x.section === sec);
    if (g) g.rules.push(r);
    else out.push({ section: sec, rules: [r] });
  }
  return out;
}

/** Setups grouped by category in the order categories first appear when sorted by sort order then name. */
export function groupBySortOrder<T extends { category: string; sortOrder: number; name: string }>(list: T[]): { category: string; items: T[] }[] {
  const sorted = [...list].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  const out: { category: string; items: T[] }[] = [];
  for (const s of sorted) {
    const g = out.find((x) => x.category === s.category);
    if (g) g.items.push(s);
    else out.push({ category: s.category, items: [s] });
  }
  return out;
}

/** Simple text search across a setup's words (name, group, description, checklist, entry/stop/target). */
export function matchesSearch(s: { name: string; category: string; description: string; conditions: string[]; entry: string; stop: string; target: string }, q: string): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = [s.name, s.category, s.description, ...s.conditions, s.entry, s.stop, s.target].join(" ").toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** File name for a picture inside a pack: images/<slug>-<n>.<ext>. */
export function packImageName(label: string, n: number, contentType: string): string {
  const ext = /png/.test(contentType) ? "png" : /webp/.test(contentType) ? "webp" : /gif/.test(contentType) ? "gif" : "jpg";
  const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "image";
  return `images/${slug}-${n}.${ext}`;
}

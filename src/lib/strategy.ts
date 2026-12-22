/* eslint-disable @typescript-eslint/no-explicit-any */
import JSZip from "jszip";
import type { SupabaseClient } from "@supabase/supabase-js";
import { BUCKET } from "@/lib/journal";
import { PACK_FORMAT, PACK_JSON, PACK_VERSION, packFiles, packImageName, parsePack, planSetupImport, type Item, type Pack } from "@/lib/engine/strategy";

export type { Item } from "@/lib/engine/strategy";

export interface Strategy {
  id: string;
  name: string;
  summary: string;
  principles: string[];
  workflow: Item[];
  glossary: Item[];
  openQuestions: string[];
  sortOrder: number;
}

export interface Rule {
  id: string;
  strategyId: string;
  number: number;
  section: string;
  title: string;
  body: string;
  points: string[];
  figurePath: string | null;
  figureCaption: string | null;
}

export interface SetupFull {
  id: string;
  strategyId: string | null;
  name: string;
  category: string;
  description: string; // stored in setups.note (the journal's setup picker shows it as the hint)
  conditions: string[];
  entry: string;
  stop: string;
  target: string;
  refs: number[];
  sortOrder: number;
}

export interface Shot {
  id: string;
  setupId: string;
  path: string;
  name: string;
  description: string;
  sortOrder: number;
}

const asItems = (v: any): Item[] => (Array.isArray(v) ? v.map((x: any) => ({ title: String(x?.title ?? ""), body: String(x?.body ?? ""), refs: Array.isArray(x?.refs) ? x.refs.map(Number).filter((n: number) => n > 0) : [] })) : []);

export const rowToStrategy = (r: any): Strategy => ({
  id: r.id, name: r.name, summary: r.summary ?? "", principles: r.principles ?? [], workflow: asItems(r.workflow), glossary: asItems(r.glossary), openQuestions: r.open_questions ?? [], sortOrder: r.sort_order ?? 0,
});
export const rowToRule = (r: any): Rule => ({
  id: r.id, strategyId: r.strategy_id, number: r.number, section: r.section ?? "", title: r.title, body: r.body ?? "", points: r.points ?? [], figurePath: r.figure_path ?? null, figureCaption: r.figure_caption ?? null,
});
export const rowToSetupFull = (r: any): SetupFull => ({
  id: r.id, strategyId: r.strategy_id ?? null, name: r.name, category: r.category || "Entry", description: r.note ?? "", conditions: r.conditions ?? [], entry: r.entry_rule ?? "", stop: r.stop_rule ?? "", target: r.target_rule ?? "", refs: r.rule_refs ?? [], sortOrder: r.sort_order ?? 0,
});
export const rowToShot = (r: any): Shot => ({ id: r.id, setupId: r.setup_id, path: r.path, name: r.name ?? "", description: r.description ?? "", sortOrder: r.sort_order ?? 0 });

export const setupToRow = (s: Omit<SetupFull, "id">) => ({
  strategy_id: s.strategyId, name: s.name.trim(), category: s.category.trim() || "Entry", note: s.description.trim() || null, conditions: s.conditions.map((c) => c.trim()).filter(Boolean),
  entry_rule: s.entry.trim() || null, stop_rule: s.stop.trim() || null, target_rule: s.target.trim() || null, rule_refs: s.refs, sort_order: s.sortOrder,
});

export interface StrategyData {
  strategies: Strategy[];
  rules: Rule[];
  setups: SetupFull[];
  shots: Shot[];
}

/** Everything the Strategy page shows. `missing` names the SQL file to run when a table does not exist yet. */
export async function loadStrategyData(sb: SupabaseClient): Promise<{ data: StrategyData | null; missing: string | null; error: string | null }> {
  const [st, ru, se, sh] = await Promise.all([
    sb.from("strategies").select("*").order("sort_order").order("created_at"),
    sb.from("strategy_rules").select("*").order("number"),
    sb.from("setups").select("*").order("sort_order").order("name"),
    sb.from("setup_shots").select("*").order("sort_order").order("created_at"),
  ]);
  const err = st.error || ru.error || se.error || sh.error;
  if (err) {
    const m = err.message || "";
    if (/setups/.test(m) && /(exist|find)/.test(m) && !/strateg|shots/.test(m)) return { data: null, missing: "0004_candles_setups.sql", error: null };
    if (/(strateg|setup_shots|conditions|rule_refs|sort_order|entry_rule)/.test(m)) return { data: null, missing: "0009_strategy.sql", error: null };
    return { data: null, missing: null, error: m };
  }
  return {
    data: {
      strategies: (st.data ?? []).map(rowToStrategy),
      rules: (ru.data ?? []).map(rowToRule),
      setups: (se.data ?? []).map(rowToSetupFull),
      shots: (sh.data ?? []).map(rowToShot),
    },
    missing: null,
    error: null,
  };
}

/** Signed (temporary) links for private pictures, in batches. */
export async function signedUrls(sb: SupabaseClient, paths: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const list = [...new Set(paths.filter(Boolean))];
  for (let i = 0; i < list.length; i += 100) {
    const { data } = await sb.storage.from(BUCKET).createSignedUrls(list.slice(i, i + 100), 3600);
    (data ?? []).forEach((d: any) => { if (d.path && d.signedUrl) out[d.path] = d.signedUrl; });
  }
  return out;
}

const extOf = (file: { name?: string; type?: string }) => {
  const m = (file.name ?? "").match(/\.(png|jpe?g|webp|gif)$/i);
  if (m) return m[1].toLowerCase().replace("jpeg", "jpg");
  return /png/.test(file.type ?? "") ? "png" : /webp/.test(file.type ?? "") ? "webp" : /gif/.test(file.type ?? "") ? "gif" : "jpg";
};
const stamp = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Upload a setup screenshot and add its row. Returns the error message, if any. */
export async function addShot(sb: SupabaseClient, userId: string, setupId: string, file: Blob & { name?: string }, name: string, description: string, sortOrder: number): Promise<string | null> {
  const path = `${userId}/setups/${setupId}/${stamp()}.${extOf(file)}`;
  const up = await sb.storage.from(BUCKET).upload(path, file, { contentType: file.type || "image/jpeg" });
  if (up.error) return up.error.message;
  const { error } = await sb.from("setup_shots").insert({ user_id: userId, setup_id: setupId, path, name: name.trim(), description: description.trim() || null, sort_order: sortOrder });
  if (error) {
    await sb.storage.from(BUCKET).remove([path]);
    return error.message;
  }
  return null;
}

/** Upload (or replace) a rule's picture. */
export async function setRuleFigure(sb: SupabaseClient, userId: string, rule: Rule, file: Blob & { name?: string }): Promise<string | null> {
  const path = `${userId}/strategy/${rule.strategyId}/rule-${rule.number}-${stamp()}.${extOf(file)}`;
  const up = await sb.storage.from(BUCKET).upload(path, file, { contentType: file.type || "image/jpeg" });
  if (up.error) return up.error.message;
  const { error } = await sb.from("strategy_rules").update({ figure_path: path }).eq("id", rule.id);
  if (error) return error.message;
  if (rule.figurePath) await sb.storage.from(BUCKET).remove([rule.figurePath]);
  return null;
}

/** Delete a setup: untag it from every trade, remove its screenshots (files and rows), then the setup. */
export async function deleteSetup(sb: SupabaseClient, setupId: string, shots: Shot[]): Promise<string | null> {
  const { data: used } = await sb.from("trade_journal").select("trade_id, setup_ids").contains("setup_ids", [setupId]);
  for (const j of used ?? []) {
    await sb.from("trade_journal").update({ setup_ids: ((j as any).setup_ids as string[]).filter((x) => x !== setupId) }).eq("trade_id", (j as any).trade_id);
  }
  const paths = shots.filter((s) => s.setupId === setupId).map((s) => s.path);
  if (paths.length) await sb.storage.from(BUCKET).remove(paths);
  const { error } = await sb.from("setups").delete().eq("id", setupId);
  return error ? error.message : null;
}

/* ---------- strategy packs ---------- */

export interface ImportReport {
  strategyId: string;
  rules: number;
  setupsAdded: number;
  setupsUpdated: number;
  shots: number;
  notes: string[];
}

/**
 * Imports a strategy pack (.zip). A strategy with the same name is refreshed in place: its details and rules are
 * replaced, its setups are updated by name (so tagged trades keep their tags), screenshots with a name the setup
 * already has are not added twice.
 */
export async function importPack(sb: SupabaseClient, userId: string, file: Blob, onProgress: (msg: string) => void): Promise<ImportReport> {
  onProgress("Reading the pack…");
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(file);
  } catch {
    throw new Error("That file is not a zip. Choose the .zip strategy pack.");
  }
  const jsonFile = zip.file(PACK_JSON) ?? zip.file(new RegExp(`(^|/)${PACK_JSON}$`))[0];
  if (!jsonFile) throw new Error(`The pack has no ${PACK_JSON} inside.`);
  const root = jsonFile.name.slice(0, jsonFile.name.length - PACK_JSON.length);
  let json: unknown;
  try {
    json = JSON.parse(await jsonFile.async("string"));
  } catch {
    throw new Error(`${PACK_JSON} is not valid JSON.`);
  }
  const { pack, problems } = parsePack(json);
  if (!pack) throw new Error(problems.join(" "));
  const notes = [...problems];
  const missingFiles = packFiles(pack).filter((f) => !zip.file(root + f));
  if (missingFiles.length) notes.push(`${missingFiles.length} picture(s) named in the pack are not inside it and were skipped.`);
  const blobOf = async (f: string): Promise<Blob | null> => {
    const z = zip.file(root + f);
    if (!z) return null;
    const ext = f.split(".").pop()!.toLowerCase();
    const type = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : ext === "gif" ? "image/gif" : "image/jpeg";
    return new Blob([await z.async("arraybuffer")], { type });
  };

  // 1) strategy (by name)
  onProgress("Saving the strategy…");
  const { data: existingStrats, error: se } = await sb.from("strategies").select("id, name");
  if (se) throw new Error(se.message);
  const same = (existingStrats ?? []).find((s: any) => s.name.trim().toLowerCase() === pack.strategy.name.toLowerCase());
  const fields = { name: pack.strategy.name, summary: pack.strategy.summary || null, principles: pack.strategy.principles, workflow: pack.strategy.workflow, glossary: pack.strategy.glossary, open_questions: pack.strategy.openQuestions, updated_at: new Date().toISOString() };
  let strategyId: string;
  if (same) {
    strategyId = same.id;
    const { error } = await sb.from("strategies").update(fields).eq("id", strategyId);
    if (error) throw new Error(error.message);
    const { data: oldRules } = await sb.from("strategy_rules").select("figure_path").eq("strategy_id", strategyId);
    const oldFigs = (oldRules ?? []).map((r: any) => r.figure_path).filter(Boolean);
    await sb.from("strategy_rules").delete().eq("strategy_id", strategyId);
    if (oldFigs.length) await sb.storage.from(BUCKET).remove(oldFigs);
  } else {
    const { data, error } = await sb.from("strategies").insert({ ...fields, user_id: userId, sort_order: (existingStrats ?? []).length }).select("id").single();
    if (error) throw new Error(error.message);
    strategyId = data.id;
  }

  // 2) rules + pictures
  let r = 0;
  const ruleRows: any[] = [];
  for (const rule of pack.rules) {
    r++;
    let figure_path: string | null = null;
    if (rule.figure) {
      onProgress(`Uploading rule pictures… ${r}/${pack.rules.length}`);
      const blob = await blobOf(rule.figure);
      if (blob) {
        const path = `${userId}/strategy/${strategyId}/rule-${rule.number}-${stamp()}.${extOf({ name: rule.figure })}`;
        const up = await sb.storage.from(BUCKET).upload(path, blob, { contentType: blob.type });
        if (up.error) notes.push(`Rule ${rule.number}: picture not uploaded (${up.error.message}).`);
        else figure_path = path;
      }
    }
    ruleRows.push({ user_id: userId, strategy_id: strategyId, number: rule.number, section: rule.section, title: rule.title, body: rule.body, points: rule.points, figure_path, figure_caption: rule.figureCaption });
  }
  if (ruleRows.length) {
    const { error } = await sb.from("strategy_rules").insert(ruleRows);
    if (error) throw new Error(error.message);
  }

  // 3) setups (insert new, update same-named in place)
  onProgress("Saving setups…");
  const { data: exSetups, error: ee } = await sb.from("setups").select("id, name, strategy_id");
  if (ee) throw new Error(ee.message);
  const plan = planSetupImport((exSetups ?? []).map((s: any) => ({ id: s.id, name: s.name, strategyId: s.strategy_id ?? null })), pack.setups, strategyId);
  plan.conflicts.forEach((n) => notes.push(`A setup called "${n}" already belongs to another strategy, so the pack's version was skipped.`));
  const order = new Map(pack.setups.map((s, i) => [s.name.toLowerCase(), i]));
  const rowFor = (s: Pack["setups"][number]) => setupToRow({ strategyId, name: s.name, category: s.category, description: s.description, conditions: s.conditions, entry: s.entry, stop: s.stop, target: s.target, refs: s.refs, sortOrder: order.get(s.name.toLowerCase()) ?? 0 });
  const idByName = new Map<string, string>();
  for (const u of plan.update) {
    const { error } = await sb.from("setups").update(rowFor(u.setup)).eq("id", u.id);
    if (error) throw new Error(error.message);
    idByName.set(u.setup.name.toLowerCase(), u.id);
  }
  if (plan.insert.length) {
    const { data, error } = await sb.from("setups").insert(plan.insert.map((s) => ({ ...rowFor(s), user_id: userId }))).select("id, name");
    if (error) throw new Error(error.message);
    (data ?? []).forEach((d: any) => idByName.set(d.name.trim().toLowerCase(), d.id));
  }

  // 4) screenshots (skip names a setup already has)
  const setupIds = [...idByName.values()];
  const { data: exShots } = setupIds.length ? await sb.from("setup_shots").select("setup_id, name").in("setup_id", setupIds) : { data: [] as any[] };
  const have = new Set((exShots ?? []).map((s: any) => `${s.setup_id}|${(s.name ?? "").toLowerCase()}`));
  const total = pack.setups.reduce((n, s) => n + s.shots.length, 0);
  let done = 0, added = 0;
  for (const s of pack.setups) {
    const sid = idByName.get(s.name.toLowerCase());
    if (!sid) continue;
    for (const [i, sh] of s.shots.entries()) {
      done++;
      onProgress(`Uploading setup screenshots… ${done}/${total}`);
      if (sh.name && have.has(`${sid}|${sh.name.toLowerCase()}`)) continue;
      const blob = await blobOf(sh.file);
      if (!blob) continue;
      const err = await addShot(sb, userId, sid, Object.assign(blob, { name: sh.file }), sh.name, sh.description, i);
      if (err) notes.push(`"${s.name}": a screenshot was not uploaded (${err}).`);
      else added++;
    }
  }

  return { strategyId, rules: ruleRows.length, setupsAdded: plan.insert.length, setupsUpdated: plan.update.length, shots: added, notes };
}

/** Builds a strategy pack (.zip) of one strategy: details, rules, its setups and every picture. */
export async function exportPack(sb: SupabaseClient, data: StrategyData, strategyId: string, onProgress: (msg: string) => void): Promise<Blob> {
  const st = data.strategies.find((s) => s.id === strategyId);
  if (!st) throw new Error("Strategy not found.");
  const zip = new JSZip();
  let n = 0;
  const fetchInto = async (path: string, label: string): Promise<string | null> => {
    const { data: blob, error } = await sb.storage.from(BUCKET).download(path);
    if (error || !blob) return null;
    const name = packImageName(label, ++n, blob.type || "image/jpeg");
    zip.file(name, await blob.arrayBuffer());
    return name;
  };
  const rules = data.rules.filter((r) => r.strategyId === strategyId).sort((a, b) => a.number - b.number);
  const setups = data.setups.filter((s) => s.strategyId === strategyId).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  const packRules = [];
  for (const r of rules) {
    onProgress(`Packing rule ${r.number}…`);
    packRules.push({ number: r.number, section: r.section, title: r.title, body: r.body, points: r.points, figure: r.figurePath ? await fetchInto(r.figurePath, `rule-${r.number}`) : null, figureCaption: r.figureCaption });
  }
  const packSetups = [];
  for (const s of setups) {
    onProgress(`Packing "${s.name}"…`);
    const shots = [];
    for (const sh of data.shots.filter((x) => x.setupId === s.id).sort((a, b) => a.sortOrder - b.sortOrder)) {
      const file = await fetchInto(sh.path, s.name);
      if (file) shots.push({ file, name: sh.name, description: sh.description });
    }
    packSetups.push({ name: s.name, category: s.category, description: s.description, conditions: s.conditions, entry: s.entry, stop: s.stop, target: s.target, refs: s.refs, shots });
  }
  const pack = {
    format: PACK_FORMAT,
    version: PACK_VERSION,
    strategy: { name: st.name, summary: st.summary, principles: st.principles, workflow: st.workflow, glossary: st.glossary, openQuestions: st.openQuestions },
    rules: packRules,
    setups: packSetups,
  };
  zip.file(PACK_JSON, JSON.stringify(pack, null, 2));
  onProgress("Compressing…");
  return zip.generateAsync({ type: "blob" });
}

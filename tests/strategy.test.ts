import { test } from "node:test";
import assert from "node:assert/strict";
import { groupBySortOrder, groupRules, matchesSearch, packFiles, packImageName, parsePack, parseRefs, planSetupImport, refsLabel, safePackPath } from "../src/lib/engine/strategy.ts";

const minimal = {
  format: "edgelog-strategy",
  version: 1,
  strategy: { name: "  Test strategy ", summary: "Read structure.", principles: ["Closes, not wicks", ""], workflow: [{ title: "HTF bias", body: "Read 150-200 candles", refs: [1, 2] }, "Mark levels"], glossary: [{ term: "VH", meaning: "Valid high", rules: "2, 6" }], openQuestions: ["Bearish divergence?"] },
  rules: [
    { number: 2, section: "A. Structure", title: "Valid high", body: "Two red candles...", figure: "images/vh.jpg" },
    { number: 1, section: "A. Structure", title: "Timeframe" },
    { number: 7, section: "B. Levels", title: "A+", figure: "../etc/passwd.jpg" },
    { number: 7, section: "B. Levels", title: "Duplicate" },
    { title: "No number" },
  ],
  setups: [
    { name: "A+ bounce", category: "Level", refs: [7, 13], conditions: ["Confirmed low holds", " "], shots: [{ file: "images/a.jpg", name: "Bull" }, { file: "/abs.jpg" }] },
    { name: "a+ BOUNCE" },
    { name: "" },
  ],
};

test("parsePack normalises and reports problems without failing the whole pack", () => {
  const { pack, problems } = parsePack(minimal);
  assert.ok(pack);
  assert.equal(pack.strategy.name, "Test strategy");
  assert.deepEqual(pack.strategy.principles, ["Closes, not wicks"]);
  assert.deepEqual(pack.strategy.workflow, [{ title: "HTF bias", body: "Read 150-200 candles", refs: [1, 2] }, { title: "Mark levels", body: "", refs: [] }]);
  assert.deepEqual(pack.strategy.glossary, [{ title: "VH", body: "Valid high", refs: [2, 6] }]);
  assert.deepEqual(pack.rules.map((r) => r.number), [1, 2, 7]);
  assert.equal(pack.rules[1].figure, "images/vh.jpg");
  assert.equal(pack.rules[2].figure, null, "path escaping the pack is refused");
  assert.equal(pack.setups.length, 1);
  assert.deepEqual(pack.setups[0].conditions, ["Confirmed low holds"]);
  assert.equal(pack.setups[0].category, "Level");
  assert.equal(pack.setups[0].shots.length, 1);
  assert.ok(problems.some((p) => /Rule 7 appears twice/.test(p)));
  assert.ok(problems.some((p) => /without a number/.test(p)));
  assert.ok(problems.some((p) => /appears twice; kept the first/.test(p)));
  assert.ok(problems.some((p) => /rule 13, which the pack does not contain/.test(p)));
});

test("parsePack refuses other files and newer versions", () => {
  assert.equal(parsePack(null).pack, null);
  assert.equal(parsePack({ ...minimal, format: "other" }).pack, null);
  assert.equal(parsePack({ ...minimal, version: 99 }).pack, null);
  assert.equal(parsePack({ ...minimal, strategy: { name: " " } }).pack, null);
});

test("packFiles lists every picture once", () => {
  const { pack } = parsePack({ ...minimal, setups: [{ name: "x", shots: [{ file: "images/vh.jpg" }, { file: "images/b.png" }] }] });
  assert.deepEqual(packFiles(pack!).sort(), ["images/b.png", "images/vh.jpg"]);
});

test("rule references read and print like a person writes them", () => {
  assert.deepEqual(parseRefs("7, 9-11; 13 x 0 5-3"), [7, 9, 10, 11, 13]);
  assert.equal(refsLabel([]), "");
  assert.equal(refsLabel([7]), "Rule 7");
  assert.equal(refsLabel([13, 7, 9, 10, 11, 7]), "Rules 7, 9-11, 13");
  assert.equal(refsLabel([17, 18]), "Rules 17, 18");
});

test("safePackPath only allows images inside the pack", () => {
  assert.equal(safePackPath("images/a.JPG"), "images/a.JPG");
  assert.equal(safePackPath("images\\b.png"), "images/b.png");
  for (const bad of ["/a.png", "../a.png", "images/../../a.png", "c:/a.png", "images/a.exe", "", "images//a.png"]) assert.equal(safePackPath(bad), null, bad);
});

test("import updates same-named setups in place so tagged trades keep their tag", () => {
  const existing = [
    { id: "1", name: "A+ Bounce", strategyId: null },
    { id: "2", name: "Sweep", strategyId: "other" },
    { id: "3", name: "Mine", strategyId: "s1" },
  ];
  const mk = (name: string) => ({ name, category: "", description: "", conditions: [], entry: "", stop: "", target: "", refs: [], shots: [] });
  const plan = planSetupImport(existing, [mk("a+ bounce"), mk("Sweep"), mk("New one"), mk("MINE")], "s1");
  assert.deepEqual(plan.update.map((u) => u.id), ["1", "3"]);
  assert.deepEqual(plan.insert.map((s) => s.name), ["New one"]);
  assert.deepEqual(plan.conflicts, ["Sweep"]);
});

test("groupRules keeps sections in rule order", () => {
  const g = groupRules([{ number: 8, section: "B" }, { number: 1, section: "A" }, { number: 2, section: "A" }, { number: 9, section: "" }]);
  assert.deepEqual(g.map((x) => [x.section, x.rules.map((r) => r.number)]), [["A", [1, 2]], ["B", [8]], ["Rules", [9]]]);
});

test("groupBySortOrder follows the strategy's own order", () => {
  const g = groupBySortOrder([
    { category: "Trigger", sortOrder: 5, name: "Sweep" },
    { category: "Level", sortOrder: 1, name: "A+" },
    { category: "Level", sortOrder: 2, name: "TJL-1" },
    { category: "Trigger", sortOrder: 5, name: "FVG" },
  ]);
  assert.deepEqual(g.map((x) => [x.category, x.items.map((i) => i.name)]), [["Level", ["A+", "TJL-1"]], ["Trigger", ["FVG", "Sweep"]]]);
});

test("search matches every word anywhere in the setup", () => {
  const s = { name: "Strong sweep", category: "Trigger", description: "Sweep then strong move", conditions: ["Closes above the last selling area"], entry: "On close or pullback to FVG", stop: "", target: "" };
  assert.ok(matchesSearch(s, "sweep fvg"));
  assert.ok(matchesSearch(s, "  "));
  assert.ok(!matchesSearch(s, "sweep rsi"));
});

test("packImageName makes safe, typed file names", () => {
  assert.equal(packImageName("A+ (TJL-2) bounce!", 3, "image/png"), "images/a-tjl-2-bounce-3.png");
  assert.equal(packImageName("***", 1, "image/jpeg"), "images/image-1.jpg");
  assert.ok(safePackPath(packImageName("x", 1, "image/webp")));
});

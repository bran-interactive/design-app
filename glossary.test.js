const test = require("node:test");
const assert = require("node:assert/strict");
const G = require("./glossary.js");

const SAMPLE = [
  "# Sample",
  "",
  "The words of the sample; a **Box** holds a **Lid**.",
  "",
  "## Things",
  "",
  "**Box**:",
  "A thing with a **Lid**. DEC-00012 DEC-00003",
  "_Avoid_: crate",
  "_Today_: a bin (src/bin.js)",
  "",
  "**Lid**: <!-- also: lids', covered -->",
  "The top of a **Box**.",
  "",
  "**Hinge**:",
  "It turns.",
  "_Today_: none",
  "",
  "## Qualifiers",
  "",
  "- **top**: Always \"lid top\".",
  "- **side**: Never alone.",
  "",
  "## Out",
  "",
  "**Crate**:",
  "Out entirely. DEC-00040",
  ""
].join("\n");

const term = (m, name) => [].concat(...m.sections.map((s) => s.terms)).find((t) => t.name === name);

test("parse: title, intro, sections with terms, a bullet section", () => {
  const m = G.parse(SAMPLE);
  assert.deepEqual(m.title, { text: "Sample", line: 0 });
  assert.deepEqual(m.intro, { text: "The words of the sample; a **Box** holds a **Lid**.", from: 2, to: 2 });
  assert.deepEqual(m.sections.map((s) => [s.title, s.line, s.kind]), [["Things", 4, "terms"], ["Qualifiers", 18, "list"], ["Out", 23, "terms"]]);
  assert.deepEqual(m.raw, []);
  const box = term(m, "Box");
  assert.deepEqual(box, {
    name: "Box", also: [], definition: "A thing with a **Lid**.", codes: ["DEC-00012", "DEC-00003"], avoid: "crate", today: "a bin (src/bin.js)",
    line: 6, lines: { head: 6, def: 7, avoid: 8, today: 9 }
  });
  assert.deepEqual(term(m, "Lid").also, ["lids'", "covered"]);
  assert.deepEqual(term(m, "Hinge").lines, { head: 14, def: 15, avoid: -1, today: 16 });
  assert.deepEqual(m.sections[1].items, [{ word: "top", text: "Always \"lid top\".", line: 20 }, { word: "side", text: "Never alone.", line: 21 }]);
  assert.deepEqual(term(m, "Crate").codes, ["DEC-00040"]);
  assert.equal(term(m, "Crate").definition, "Out entirely.");
});

test("parse: a definition with no trailing codes keeps a code inside its text", () => {
  const m = G.parse("## S\n\n**A**:\nSee DEC-00001 here.\n");
  assert.equal(term(m, "A").definition, "See DEC-00001 here.");
  assert.deepEqual(term(m, "A").codes, []);
  const n = G.parse("## S\n\n**A**:\nDEC-00001 DEC-00002\n");
  assert.equal(term(n, "A").definition, "");
  assert.deepEqual(term(n, "A").codes, ["DEC-00001", "DEC-00002"]);
  assert.deepEqual(term(G.parse("## S\n\n**A**:\nxDEC-00001\n"), "A").codes, []);
  assert.deepEqual(term(G.parse("## S\n\n**A**:\nA word. DEC-00001 QUE-00002\n"), "A").codes, ["DEC-00001", "QUE-00002"]);
});

test("odd input never throws and keeps the lines it does not understand", () => {
  const odd = [
    "Text before any heading.",
    "# Title after it",
    "## S",
    "**NoDef**:",
    "",
    "**TwoLines**:",
    "First line.",
    "Second line.",
    "_Avoid_: x",
    "**Tight**:",
    "Right after.",
    "### A sub heading",
    "- not a bullet term",
    "_Today_: alone"
  ].join("\n");
  const m = G.parse(odd);
  assert.deepEqual(m.intro, { text: "Text before any heading.", from: 0, to: 0 });
  assert.deepEqual(m.raw, [{ line: 1, text: "# Title after it" }]);
  const s = m.sections[0];
  // A term stays open until a blank line: the Avoid after a second definition line and the Today after raw lines are its own.
  assert.deepEqual(s.terms.map((t) => [t.name, t.definition, t.avoid, t.today]), [["NoDef", "", "", ""], ["TwoLines", "First line.", "x", ""], ["Tight", "Right after.", "", "alone"]]);
  assert.deepEqual(s.parts.filter((p) => p.type === "raw").map((p) => p.text), ["Second line.", "### A sub heading", "- not a bullet term"]);
  // Every line is in the model once.
  const seen = new Set([m.title && m.title.line, m.intro.from].concat(m.raw.map((r) => r.line)));
  m.sections.forEach((x) => {
    seen.add(x.line);
    x.parts.forEach((p) => { if (p.type === "raw") seen.add(p.line); if (p.type === "item") seen.add(p.item.line); if (p.type === "term") Object.values(p.term.lines).forEach((l) => seen.add(l)); });
  });
  odd.split("\n").forEach((l, i) => { if (l.trim()) assert.ok(seen.has(i), "line " + i); });
  [null, undefined, "", "\n\n", "##", "**x**:", "- **a**:", "\r\n\r"].forEach((x) => assert.doesNotThrow(() => G.parse(x)));
  assert.equal(G.parse("").sections.length, 0);
});

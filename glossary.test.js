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

const lineOf = (text, s) => text.split(/\r?\n/).indexOf(s);
const term = (m, name) => [].concat(...m.sections.map((s) => s.terms)).find((t) => t.name === name);
// The lines of a and b that differ: the same count of lines, then the indexes where they differ.
function changed(a, b) {
  const x = a.split("\n"), y = b.split("\n");
  const out = [];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if (x[i] !== y[i]) out.push(i);
  return out;
}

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
});

test("set a term field: only that line changes", () => {
  const box = lineOf(SAMPLE, "**Box**:");
  let out = G.setTerm(SAMPLE, box, "name", "Big box");
  assert.deepEqual(changed(SAMPLE, out), [box]);
  assert.equal(out.split("\n")[box], "**Big box**:");
  out = G.setTerm(SAMPLE, box, "definition", "A new text.");
  assert.deepEqual(changed(SAMPLE, out), [box + 1]);
  assert.equal(out.split("\n")[box + 1], "A new text. DEC-00012 DEC-00003");
  out = G.setTerm(SAMPLE, box, "avoid", "bin, case");
  assert.equal(out.split("\n")[box + 2], "_Avoid_: bin, case");
  assert.deepEqual(changed(SAMPLE, out), [box + 2]);
  out = G.setTerm(SAMPLE, box, "today", "x");
  assert.deepEqual(changed(SAMPLE, out), [box + 3]);
});

test("rename keeps the also comment", () => {
  const lid = lineOf(SAMPLE, "**Lid**: <!-- also: lids', covered -->");
  const out = G.setTerm(SAMPLE, lid, "name", "Cap");
  assert.equal(out.split("\n")[lid], "**Cap**: <!-- also: lids', covered -->");
  assert.deepEqual(G.parse(out).sections[0].terms[1].also, ["lids'", "covered"]);
});

test("empty avoid or today removes the line; a new one goes in the template order", () => {
  const box = lineOf(SAMPLE, "**Box**:");
  const noAvoid = G.setTerm(SAMPLE, box, "avoid", "");
  assert.equal(noAvoid, SAMPLE.replace("_Avoid_: crate\n", ""));
  assert.equal(G.setTerm(noAvoid, box, "avoid", "crate"), SAMPLE);
  const noToday = G.setTerm(SAMPLE, box, "today", "");
  assert.equal(noToday, SAMPLE.replace("_Today_: a bin (src/bin.js)\n", ""));
  assert.equal(G.setTerm(noToday, box, "today", "a bin (src/bin.js)"), SAMPLE);
  // Hinge has a Today and no Avoid: the Avoid goes between the definition and the Today.
  const hinge = lineOf(SAMPLE, "**Hinge**:");
  const out = G.setTerm(SAMPLE, hinge, "avoid", "joint");
  assert.equal(out, SAMPLE.replace("It turns.\n_Today_: none", "It turns.\n_Avoid_: joint\n_Today_: none"));
  // Lid has neither: the Today goes after the definition.
  const lid = lineOf(SAMPLE, "**Lid**: <!-- also: lids', covered -->");
  assert.equal(G.setTerm(SAMPLE, lid, "today", "a cap"), SAMPLE.replace("The top of a **Box**.\n", "The top of a **Box**.\n_Today_: a cap\n"));
  // Removing a line that is not there changes nothing.
  assert.equal(G.setTerm(SAMPLE, lid, "avoid", ""), SAMPLE);
});

test("set the codes: at the end of the definition line, given order, one space between", () => {
  const box = lineOf(SAMPLE, "**Box**:");
  let out = G.setCodes(SAMPLE, box, ["DEC-00003", "DEC-00099", "DEC-00012"]);
  assert.deepEqual(changed(SAMPLE, out), [box + 1]);
  assert.equal(out.split("\n")[box + 1], "A thing with a **Lid**. DEC-00003 DEC-00099 DEC-00012");
  out = G.setCodes(SAMPLE, box, []);
  assert.equal(out.split("\n")[box + 1], "A thing with a **Lid**.");
  assert.equal(G.setCodes(out, box, ["DEC-00012", "DEC-00003"]), SAMPLE);
  const lid = lineOf(SAMPLE, "**Lid**: <!-- also: lids', covered -->");
  assert.equal(G.setCodes(SAMPLE, lid, ["DEC-00001"]).split("\n")[lid + 1], "The top of a **Box**. DEC-00001");
  assert.throws(() => G.setCodes(SAMPLE, box, ["DEC-1"]), /Not a decision code/);
  // An empty definition leaves the codes on the line; a new text goes before them.
  const bare = G.setTerm(SAMPLE, box, "definition", "");
  assert.equal(bare.split("\n")[box + 1], "DEC-00012 DEC-00003");
  assert.equal(G.setTerm(bare, box, "definition", "A thing with a **Lid**."), SAMPLE);
});

test("codes on a term with no definition line: a line of codes; then empty again removes it", () => {
  const text = "## S\n\n**A**:\n_Avoid_: b\n";
  const out = G.setCodes(text, 2, ["DEC-00005"]);
  assert.equal(out, "## S\n\n**A**:\nDEC-00005\n_Avoid_: b\n");
  assert.equal(G.setCodes(out, 2, []), text);
});

test("set the word or the text of a bullet item", () => {
  const top = lineOf(SAMPLE, "- **top**: Always \"lid top\".");
  let out = G.setItem(SAMPLE, top, "text", "Only on a lid.");
  assert.deepEqual(changed(SAMPLE, out), [top]);
  assert.equal(out.split("\n")[top], "- **top**: Only on a lid.");
  out = G.setItem(SAMPLE, top, "word", "upper");
  assert.equal(out.split("\n")[top], "- **upper**: Always \"lid top\".");
  assert.throws(() => G.setItem(SAMPLE, top, "word", " "), /needs a word/);
  assert.throws(() => G.setItem(SAMPLE, top + 2, "word", "x"), /No item/);
});

test("add a term at the end of a section: template form, blank line before and after", () => {
  const things = lineOf(SAMPLE, "## Things");
  const out = G.addTerm(SAMPLE, things, "Pin", "A small rod. DEC-00007");
  assert.equal(out, SAMPLE.replace("_Today_: none\n\n## Qualifiers", "_Today_: none\n\n**Pin**:\nA small rod. DEC-00007\n\n## Qualifiers"));
  const t = term(G.parse(out), "Pin");
  assert.deepEqual([t.definition, t.codes], ["A small rod.", ["DEC-00007"]]);
  // The last section of the file: the final newline stays.
  const end = G.addTerm(SAMPLE, lineOf(SAMPLE, "## Out"), "Bin", "Gone.");
  assert.equal(end, SAMPLE + "\n**Bin**:\nGone.\n");
  // A section with no blank line before the next heading.
  const tight = "## A\n**X**:\nx\n## B\n";
  assert.equal(G.addTerm(tight, 0, "Y", "y"), "## A\n**X**:\nx\n\n**Y**:\ny\n\n## B\n");
  // An empty section, a file with no final newline.
  assert.equal(G.addTerm("## A", 0, "Y", ""), "## A\n\n**Y**:");
  assert.throws(() => G.addTerm(SAMPLE, things, "", "x"), /needs a name/);
});

test("set a section title and the intro", () => {
  const q = lineOf(SAMPLE, "## Qualifiers");
  const out = G.setSection(SAMPLE, q, "Words with a qualifier");
  assert.deepEqual(changed(SAMPLE, out), [q]);
  assert.equal(out.split("\n")[q], "## Words with a qualifier");
  const intro = G.setIntro(SAMPLE, "New intro.");
  assert.deepEqual(changed(SAMPLE, intro), [2]);
  assert.equal(G.setIntro(intro, "The words of the sample; a **Box** holds a **Lid**."), SAMPLE);
  assert.equal(G.setIntro("# T\n\n## S\n", "Hi."), "# T\n\nHi.\n\n## S\n");
  assert.equal(G.setIntro("# T\n## S\n", "Hi."), "# T\n\nHi.\n\n## S\n");
  assert.equal(G.setIntro("# T\n\nOne\ntwo.\n\n## S\n", "One two."), "# T\n\nOne\ntwo.\n\n## S\n");
  assert.equal(G.setIntro("# T\n\nOne\ntwo.\n\n## S\n", "Three."), "# T\n\nThree.\n\n## S\n");
  assert.equal(G.setIntro("# T\n\nOne.\n\n## S\n", ""), "# T\n\n## S\n");
});

test("with the value it has, every edit returns the identical text", () => {
  const m = G.parse(SAMPLE);
  m.sections.forEach((s) => {
    assert.equal(G.setSection(SAMPLE, s.line, s.title), SAMPLE);
    s.terms.forEach((t) => {
      ["name", "definition", "avoid", "today"].forEach((f) => assert.equal(G.setTerm(SAMPLE, t.line, f, t[f === "name" ? "name" : f]), SAMPLE, t.name + " " + f));
      assert.equal(G.setCodes(SAMPLE, t.line, t.codes), SAMPLE);
    });
    s.items.forEach((x) => { assert.equal(G.setItem(SAMPLE, x.line, "word", x.word), SAMPLE); assert.equal(G.setItem(SAMPLE, x.line, "text", x.text), SAMPLE); });
  });
  assert.equal(G.setIntro(SAMPLE, m.intro.text), SAMPLE);
});

test("CRLF line ends and a missing final newline stay", () => {
  const crlf = SAMPLE.replace(/\n/g, "\r\n");
  const box = lineOf(SAMPLE, "**Box**:");
  const out = G.setTerm(crlf, box, "definition", "New.");
  assert.equal(out, crlf.replace("A thing with a **Lid**. DEC-00012", "New. DEC-00012"));
  const added = G.setTerm(crlf, lineOf(SAMPLE, "**Lid**: <!-- also: lids', covered -->"), "avoid", "cap");
  assert.ok(added.includes("The top of a **Box**.\r\n_Avoid_: cap\r\n"));
  assert.ok(!/[^\r]\n/.test(added));
  assert.equal(G.addTerm(crlf, lineOf(SAMPLE, "## Out"), "Bin", "Gone."), crlf + "\r\n**Bin**:\r\nGone.\r\n");
  const bare = "## S\n\n**A**:\nx\n_Today_: y";
  assert.equal(G.setTerm(bare, 2, "today", ""), "## S\n\n**A**:\nx");
  assert.equal(G.setTerm("## S\n\n**A**:\nx", 2, "today", "y"), bare);
});

test("characters that matter in Markdown or HTML go in as typed and parse back", () => {
  const box = lineOf(SAMPLE, "**Box**:");
  const name = "A <b>&amp; \"q\" `c` _u_ [l](x)";
  const def = "<img src=x onerror=alert(1)> * _ # | & DEC-1";
  let out = G.setTerm(SAMPLE, box, "name", name);
  out = G.setTerm(out, box, "definition", def);
  const t = G.parse(out).sections[0].terms[0];
  assert.equal(t.name, name);
  assert.equal(t.definition, def);
  assert.deepEqual(t.codes, ["DEC-00012", "DEC-00003"]);
  // A line break typed into a value stays one line.
  out = G.setTerm(SAMPLE, box, "avoid", "a\nb\r\nc");
  assert.equal(out.split("\n")[box + 2], "_Avoid_: a b c");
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
  // A definition for the term with none goes directly under its head.
  assert.equal(G.setTerm(odd, 3, "definition", "Now one."), odd.replace("**NoDef**:\n", "**NoDef**:\nNow one.\n"));
  [null, undefined, "", "\n\n", "##", "**x**:", "- **a**:", "\r\n\r"].forEach((x) => assert.doesNotThrow(() => G.parse(x)));
  assert.equal(G.parse("").sections.length, 0);
});

test("edit at a line with no such piece throws a clear error", () => {
  assert.throws(() => G.setTerm(SAMPLE, 0, "name", "x"), /No term at line 1/);
  assert.throws(() => G.setSection(SAMPLE, 6, "x"), /No section/);
  assert.throws(() => G.setTerm(SAMPLE, 6, "colour", "x"), /Unknown field/);
});

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const TOOL = path.join(__dirname, "table.js");
const AT = "2026-12-01 08:23";
const fact = (code, extra) => Object.assign({ code, title: "Fact " + code, description: "A fact.", area: "Area", topic: "One", status: "Undecided", at: AT, by: "someone", replaces: [], blockedBy: [], review: "", reason: "", codeScore: null, codeChecked: "", codeNote: "", codeFiles: [] }, extra);
const list = (l) => l.length ? "[\n" + l.map((x) => "    " + JSON.stringify(x)).join(",\n") + "\n  ]" : "[]";
const table = (rows, questions) => "{\n  \"codeRepo\": \"o/r\",\n  \"areas\": " + list([{ name: "Area", topics: ["One", "Two"] }]) + ",\n" +
  (questions ? "  \"questions\": " + list(questions) + ",\n" : "") + "  \"rows\": " + list(rows) + "\n}\n";

// A design repo in a temp folder: two games; the second holds the highest codes.
function repo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "table-"));
  fs.mkdirSync(path.join(root, "alpha"));
  fs.mkdirSync(path.join(root, "beta"));
  fs.writeFileSync(path.join(root, "alpha", "decisions.json"), table([fact("DEC-00001", { status: "Decided" }), fact("DEC-00002")]));
  fs.writeFileSync(path.join(root, "beta", "decisions.json"), table([fact("DEC-00005")], []));
  return root;
}
function run(root, args, cwd) {
  const r = spawnSync(process.execPath, [TOOL].concat(args, cwd ? [] : ["--repo", root]), { cwd: cwd || os.tmpdir(), encoding: "utf8" });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}
const read = (root, game, name) => JSON.parse(fs.readFileSync(path.join(root, game, name || "decisions.json"), "utf8"));
const BY = ["--by", "agent for tester"];

test("ask, answer, decide, replace: ready follows; check stays clean after each write", () => {
  const root = repo();
  const clean = () => { const c = run(root, ["check"]); assert.equal(c.code, 0, c.out); };
  assert.equal(run(root, ["check"], root).code, 0);

  const ask = run(root, ["ask", "--game", "alpha", "--area", "Area", "--topic", "Two", "--title", "Which colour has a door?", "--description", "Option A: red. Option B: blue."].concat(BY));
  assert.equal(ask.code, 0, ask.err);
  assert.equal(ask.out, "QUE-00001");
  clean();
  const q = read(root, "alpha").questions[0];
  assert.deepEqual([q.status, q.by, q.topic], ["Open", "agent for tester", "Two"]);
  assert.match(q.at, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);

  assert.deepEqual(run(root, ["ready", "QUE-00001"]), { code: 1, out: "QUE-00001 is Open", err: "" });

  const file = path.join(root, "answer.json");
  fs.writeFileSync(file, JSON.stringify({ answer: "Red, and blue inside", rows: [
    { title: "Outer doors are red", description: "Each door to the outside is red." },
    { title: "Inner doors are blue", description: "Each door inside is blue." }
  ] }));
  const ans = run(root, ["answer", "QUE-00001", "--file", file].concat(BY));
  assert.equal(ans.code, 0, ans.err);
  assert.deepEqual(ans.out.split(/\r?\n/), ["DEC-00006", "DEC-00007"]);
  clean();
  const t = read(root, "alpha");
  assert.deepEqual([t.questions[0].status, t.questions[0].decisions], ["Answered", ["DEC-00006", "DEC-00007"]]);
  assert.deepEqual(t.rows.slice(2).map((r) => [r.code, r.status, r.topic]), [["DEC-00006", "Undecided", "Two"], ["DEC-00007", "Undecided", "Two"]]);

  assert.deepEqual(run(root, ["ready", "QUE-00001"]), { code: 1, out: "QUE-00001: DEC-00006 is Undecided, DEC-00007 is Undecided", err: "" });

  // The second Decided settles QUE-00001: it moves to the archive.
  for (const [c, out] of [["DEC-00006", [ "DEC-00006 Decided"]], ["DEC-00007", ["DEC-00007 Decided", "Moved to alpha/archive.json: QUE-00001"]]]) {
    const s = run(root, ["status", c, "Decided"].concat(BY));
    assert.equal(s.code, 0, s.err);
    assert.deepEqual(s.out.split(/\r?\n/), out);
    clean();
  }
  assert.deepEqual(read(root, "alpha").questions, []);
  assert.deepEqual(read(root, "alpha", "archive.json").questions.map((x) => [x.code, x.status]), [["QUE-00001", "Answered"]]);
  assert.deepEqual(run(root, ["ready", "QUE-00001,DEC-00001"]), { code: 0, out: "QUE-00001 is settled\nDEC-00001 is Decided", err: "" });

  const add = run(root, ["add", "--game", "alpha", "--area", "Area", "--topic", "Two", "--title", "Inner doors are green", "--description", "Each door inside is green.", "--replaces", "DEC-00007"].concat(BY));
  assert.deepEqual([add.code, add.out], [0, "DEC-00008"]);
  clean();
  const dec = run(root, ["status", "DEC-00008", "Decided"].concat(BY));
  assert.deepEqual([dec.code, dec.out.split(/\r?\n/)], [0, ["DEC-00008 Decided", "DEC-00007 Removed: replaced by DEC-00008", "Moved to alpha/archive.json: DEC-00007"]]);
  clean();
  assert.deepEqual(read(root, "alpha").rows.map((r) => r.code), ["DEC-00001", "DEC-00002", "DEC-00006", "DEC-00008"]);
  assert.deepEqual(read(root, "alpha", "archive.json").rows.map((r) => [r.code, r.status, r.reason]), [["DEC-00007", "Removed", "replaced by DEC-00008"]]);
  assert.match(run(root, ["status", "DEC-00007", "Undecided"].concat(BY)).err, /DEC-00007 is in alpha\/archive\.json: it is final/);
  assert.equal(run(root, ["add", "--game", "alpha", "--area", "Area", "--topic", "Two", "--title", "Doors are wide", "--description", "Each door is wide."].concat(BY)).out, "DEC-00009");
  const ready = run(root, ["ready", "QUE-00001", "DEC-00007"]);
  assert.deepEqual([ready.code, ready.out.split(/\r?\n/)], [0, ["QUE-00001 is settled", "DEC-00007 is ready: replaced by DEC-00008 (Decided); read that row"]]);
});

test("answer from flags, drop a question, Blocked by a question; wrong use exits 2; a broken rule exits 1 and writes nothing", () => {
  const root = repo();
  assert.equal(run(root, ["ask", "--game", "beta", "--area", "Area", "--topic", "One", "--title", "How many doors?", "--description", "Today: one."].concat(BY)).out, "QUE-00001");
  assert.equal(run(root, ["ask", "--game", "beta", "--area", "Area", "--topic", "One", "--title", "Do doors lock?", "--description", "", "--by", "x"]).code, 2);
  assert.equal(run(root, ["ask", "--game", "beta", "--area", "Area", "--topic", "One", "--title", "Do doors lock?", "--description", "No text."].concat(BY)).out, "QUE-00002");

  const block = run(root, ["status", "DEC-00002", "Blocked", "--blocked-by", "QUE-00001,DEC-00005"].concat(BY));
  assert.equal(block.code, 0, block.err);
  assert.deepEqual(read(root, "alpha").rows[1].blockedBy, ["QUE-00001", "DEC-00005"]);

  const ans = run(root, ["answer", "QUE-00001", "--answer", "Two", "--title", "A room has two doors", "--description", "Each room has two doors."].concat(BY));
  assert.deepEqual([ans.code, ans.out], [0, "DEC-00006"]);
  assert.equal(run(root, ["status", "QUE-00002", "Dropped", "--reason", "Not in the game"].concat(BY)).out, "QUE-00002 Dropped\nMoved to beta/archive.json: QUE-00002");
  assert.equal(run(root, ["check"]).code, 0);

  const before = fs.readFileSync(path.join(root, "beta", "decisions.json"), "utf8");
  const bad = [
    [["ask", "--game", "beta", "--area", "Area", "--title", "No mark", "--description", "x"].concat(BY), 1, /title of a question ends with \?/],
    [["add", "--game", "beta", "--area", "Area", "--topic", "One", "--title", "Red or blue?", "--description", "x"].concat(BY), 1, /a decision is a fact/],
    [["answer", "QUE-00001", "--answer", "Again", "--title", "T", "--description", "x"].concat(BY), 1, /is Answered/],
    [["status", "QUE-00001", "Answered"].concat(BY), 1, /answer QUE-00001/],
    [["status", "QUE-00002", "Dropped", "--reason", "x"].concat(BY), 1, /QUE-00002 is in beta\/archive\.json: it is final/],
    [["status", "DEC-00006", "Proposed"].concat(BY), 1, /not a status/],
    [["status", "DEC-00006", "Decided"], 2, /--by/],
    [["ask", "--game", "gamma"].concat(BY), 2, /Games: alpha, beta/],
    [["ask", "--game", "beta", "--topic", "--title", "x"], 2, /--topic needs a value/],
    [["ready", "DEC-00099"], 2, /DEC-00099 is not a row/],
    [["ready", "--issue", "not-an-issue"], 2, /<owner>\/<repo>#<number>/],
    [["nothing"], 2, /not a command/]
  ];
  bad.forEach(([args, code, text]) => {
    const r = run(root, args);
    assert.equal(r.code, code, args.join(" ") + ": " + r.out + r.err);
    assert.match(r.out + r.err, text);
  });
  assert.equal(fs.readFileSync(path.join(root, "beta", "decisions.json"), "utf8"), before);
  assert.equal(run(path.join(os.tmpdir(), "no-such-repo-here"), ["check"]).code, 2);
  assert.match(run(root, ["--help"]).out, /node table\.js ready --issue/);
});

test("archive moves the final items of each game; check finds one left behind, and a current item in an archive", () => {
  const root = repo();
  fs.writeFileSync(path.join(root, "alpha", "decisions.json"), table([fact("DEC-00001", { status: "Decided" }), fact("DEC-00002", { status: "Removed", reason: "old" }), fact("DEC-00003")],
    [{ code: "QUE-00001", title: "Red?", description: "", area: "Area", topic: "One", status: "Dropped", at: AT, by: "x", answer: "", decisions: [], reason: "no", review: "" }]));
  const found = run(root, ["check"]);
  assert.equal(found.code, 1);
  assert.deepEqual(found.out.split(/\r?\n/), ["alpha/decisions.json: QUE-00001: is final: move it to alpha/archive.json with: node table.js archive", "alpha/decisions.json: DEC-00002: is final: move it to alpha/archive.json with: node table.js archive"]);
  assert.deepEqual(run(root, ["archive"]), { code: 0, out: "Moved to alpha/archive.json: DEC-00002, QUE-00001", err: "" });
  assert.deepEqual(read(root, "alpha").rows.map((r) => r.code), ["DEC-00001", "DEC-00003"]);
  assert.equal(fs.existsSync(path.join(root, "beta", "archive.json")), false);
  assert.equal(run(root, ["check"]).code, 0);
  assert.deepEqual(run(root, ["archive"]), { code: 0, out: "", err: "" });
  // The codes of the archive count: the next code, a block by an archived code, ready.
  assert.equal(run(root, ["ask", "--game", "alpha", "--area", "Area", "--topic", "One", "--title", "Blue?", "--description", "x"].concat(BY)).out, "QUE-00002");
  assert.equal(run(root, ["status", "DEC-00003", "Blocked", "--blocked-by", "DEC-00002"].concat(BY)).code, 0);
  assert.equal(run(root, ["ready", "DEC-00002"]).out, "DEC-00002 is Removed: old");
  fs.writeFileSync(path.join(root, "beta", "archive.json"), table([fact("DEC-00009")]));
  assert.match(run(root, ["check"]).out, /beta\/archive\.json: DEC-00009: is Undecided: an archive holds only final items/);
});

test("a new row has no number: add and answer refuse a digit; check finds a value name that values.js does not have", () => {
  const root = repo();
  const add = (title, description) => run(root, ["add", "--game", "alpha", "--area", "Area", "--topic", "One", "--title", title, "--description", description].concat(BY));
  assert.match(add("A run has 5 stages", "Each run has stages.").err, /A row has no number: name its value of values\.js in braces/);
  assert.match(add("A run has stages", "It takes about 20 minutes.").err, /A row has no number/);
  assert.equal(run(root, ["ask", "--game", "alpha", "--area", "Area", "--topic", "One", "--title", "How many stages?", "--description", "Option A: 5. Option B: 7."].concat(BY)).out, "QUE-00001");
  assert.match(run(root, ["answer", "QUE-00001", "--answer", "5", "--title", "A run has 5 stages", "--description", "Each run."].concat(BY)).err, /A row has no number/);
  assert.equal(add("A run has {runStages} stages", "Each run has {runStages} stages, after DEC-00001.").out, "DEC-00006");
  // No values.js: the name is unknown. A values.js without it: still unknown. With it: clean.
  assert.match(run(root, ["check"]).out, /alpha\/decisions\.json: DEC-00006: names the value \{runStages\}: no value of alpha\/workbench\/values\.js has that name/);
  fs.mkdirSync(path.join(root, "alpha", "workbench"));
  const values = (names) => fs.writeFileSync(path.join(root, "alpha", "workbench", "values.js"), "window.WORKBENCH_VALUES = [\n" + names.map((n) => "  " + JSON.stringify({ name: n, kind: "number", value: 5 })).join(",\n") + "\n];\n");
  values(["runMinutes"]);
  assert.equal(run(root, ["check"]).code, 1);
  values(["runMinutes", "runStages"]);
  assert.equal(run(root, ["check"]).code, 0, run(root, ["check"]).out);
});

test("check: one failing case for each rule", () => {
  const cases = [
    ["the file parses", "{\"rows\": [", /file: does not parse/],
    ["one item on one line", "{\"areas\": [{\"name\": \"Area\", \"topics\": [\"One\"]}], \"rows\": [" + JSON.stringify(fact("DEC-00003")) + "]}", /DEC-00003: is not one object on one line/],
    ["questions before rows", "{\"areas\": [], \"rows\": [], \"questions\": []}", /"questions" comes before "rows"/],
    ["code form", table([fact("DEC-3")]), /DEC-3: code is not like DEC-00012/],
    ["code unique across games", table([fact("DEC-00005")]), /DEC-00005: the code is also in beta\/decisions.json/],
    ["field type", table([fact("DEC-00003", { replaces: "DEC-00001" })]), /replaces is not a list of codes/],
    ["status of its set", table([fact("DEC-00003", { status: "Need Decision" })]), /status "Need Decision" is not a status of a row/],
    ["area of areas", table([fact("DEC-00003", { area: "Elsewhere" })]), /area "Elsewhere" is not in areas/],
    ["at form", table([fact("DEC-00003", { at: "2026-12-01" })]), /at "2026-12-01" is not like/],
    ["title max 60", table([fact("DEC-00003", { title: "x".repeat(61) })]), /title has 61 characters/],
    ["question title ends with ?", table([], [{ code: "QUE-00009", title: "A fact", description: "", area: "Area", topic: "One", status: "Open", at: AT, by: "x", answer: "", decisions: [], reason: "", review: "" }]), /QUE-00009: title of a question ends with \?/],
    ["no ? in an open row", table([fact("DEC-00003", { status: "Blocked", blockedBy: ["DEC-00005"], description: "Why?" })]), /DEC-00003: Blocked row has a \?/],
    ["status needs", table([fact("DEC-00003", { status: "Review" })]), /Review needs a review link/],
    ["codes exist", table([fact("DEC-00003", { status: "Removed", reason: "moved to QUE-00042" })]), /the reason names QUE-00042: no table has that code/],
    ["Decided replaces Removed", table([fact("DEC-00003"), fact("DEC-00004", { status: "Decided", replaces: ["DEC-00003"] })]), /is Decided and replaces DEC-00003, but DEC-00003 is Undecided/]
  ];
  cases.forEach(([rule, text, finding]) => {
    const root = repo();
    fs.writeFileSync(path.join(root, "alpha", "decisions.json"), text);
    const r = run(root, ["check"]);
    assert.equal(r.code, 1, rule);
    assert.match(r.out, finding, rule);
    assert.ok(r.out.split(/\r?\n/).every((l) => /^(alpha|beta)\/decisions\.json: \S+: /.test(l)), rule + ": " + r.out);
  });
});

test("ask and add take --file: a text with \" and $ stays as it is; with --file the text flags are not allowed", () => {
  const root = repo();
  const q = path.join(root, "q.json"), r = path.join(root, "r.json");
  fs.writeFileSync(q, JSON.stringify({ game: "alpha", area: "Area", topic: "Two", title: "Does the \"red\" door cost $5?", description: "Today: it costs $HOME \"coins\".", review: "pages/x.md" }));
  fs.writeFileSync(r, JSON.stringify({ game: "alpha", area: "Area", topic: "One", title: "The \"red\" door costs {doorPrice} $", description: "Price: {doorPrice} $, the \"base\" price.", replaces: ["DEC-00002"] }));
  assert.deepEqual(run(root, ["ask", "--file", q].concat(BY)).out, "QUE-00001");
  assert.deepEqual(run(root, ["add", "--file", r].concat(BY)).out, "DEC-00006");
  fs.mkdirSync(path.join(root, "alpha", "workbench"));
  fs.writeFileSync(path.join(root, "alpha", "workbench", "values.js"), "window.WORKBENCH_VALUES = [\n  {\"name\":\"doorPrice\",\"kind\":\"number\",\"value\":5}\n];\n");
  const t = read(root, "alpha");
  assert.deepEqual([t.questions[0].title, t.questions[0].description, t.questions[0].review], ["Does the \"red\" door cost $5?", "Today: it costs $HOME \"coins\".", "pages/x.md"]);
  assert.deepEqual([t.rows[2].title, t.rows[2].description, t.rows[2].topic, t.rows[2].replaces], ["The \"red\" door costs {doorPrice} $", "Price: {doorPrice} $, the \"base\" price.", "One", ["DEC-00002"]]);
  assert.equal(run(root, ["check"]).code, 0);
  const mixed = run(root, ["ask", "--file", q, "--title", "Why?"].concat(BY));
  assert.deepEqual([mixed.code, /file only/.test(mixed.err)], [2, true]);
  fs.writeFileSync(q, JSON.stringify({ game: "alpha", area: "Area", topic: "One" }));
  assert.match(run(root, ["ask", "--file", q].concat(BY)).err, /needs "title"/);
  assert.equal(run(root, ["add", "--file", path.join(root, "none.json")].concat(BY)).code, 2);
});

test("check finds a glossary term or a state cell with no code, or with an unknown code", () => {
  const root = repo();
  fs.mkdirSync(path.join(root, "alpha", "workbench"));
  fs.writeFileSync(path.join(root, "alpha", "workbench", "GLOSSARY.md"), "# A\n\n## Words\n\n**Box**:\nA thing.\n\n**Lid**:\nThe top. DEC-00001 QUE-00009\n");
  fs.writeFileSync(path.join(root, "alpha", "workbench", "page.html"), "<table>\n<tr><td>A fact.</td><td class=\"state\"></td></tr>\n<tr><td>B</td><td class=\"state\"><span class=\"dec\">DEC-00002</span></td></tr>\n</table>\n");
  let r = run(root, ["check"]);
  assert.equal(r.code, 1);
  assert.match(r.out, /alpha\/workbench\/GLOSSARY\.md:5: term Box: has no code/);
  assert.match(r.out, /GLOSSARY\.md:8: term Lid: QUE-00009: no table has that code/);
  assert.match(r.out, /alpha\/workbench\/page\.html:2: state: has no code/);
  assert.doesNotMatch(r.out, /page\.html:3/);
  fs.writeFileSync(path.join(root, "alpha", "workbench", "GLOSSARY.md"), "# A\n\n## Words\n\n**Box**:\nA thing. DEC-00002\n");
  fs.writeFileSync(path.join(root, "alpha", "workbench", "page.html"), "<td class=\"state\"><span class=\"dec\">DEC-00005</span></td>\n");
  r = run(root, ["check"]);
  assert.equal(r.code, 0, r.out);
});

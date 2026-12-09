const test = require("node:test");
const assert = require("node:assert/strict");
const D = require("./decisions.js");

const AT = "2026-12-01 08:23";
// The row shape with codeState and issues, and the shape with codeScore, codeChecked and codeNote.
function row(code, extra) {
  return Object.assign({ code, title: "Row " + code, description: "", area: "A", topic: "t1", status: "Undecided", at: AT, by: "someone", replaces: [], blockedBy: [], review: "", reason: "", codeState: "not checked", issues: [] }, extra);
}
function scored(code, extra) {
  return Object.assign({ code, title: "Row " + code, description: "", area: "A", topic: "t1", status: "Undecided", at: AT, by: "someone", replaces: [], blockedBy: [], review: "", reason: "", codeScore: null, codeChecked: "", codeNote: "", codeFiles: [] }, extra);
}
function table(rows, areas) {
  return D.parse(JSON.stringify({ codeRepo: "o/r", areas: areas || [{ name: "A", topics: ["t1", "t2"] }], rows }));
}
// The file format of the repo: one area and one row on one line.
function file(rows, areas) {
  const list = (l) => l.length ? "[\n" + l.map((x) => "    " + JSON.stringify(x)).join(",\n") + "\n  ]" : "[]";
  return "{\n  \"codeRepo\": \"o/r\",\n  \"areas\": " + list(areas || [{ name: "A", topics: ["t1", "t2"] }]) + ",\n  \"rows\": " + list(rows) + "\n}\n";
}
const op = (code, to, extra) => Object.assign({ code, to, by: "me", at: "2026-12-02 10:00" }, extra);
// The indexes of the lines of a and b that differ.
function changed(a, b) {
  const x = a.split("\n"), y = b.split("\n");
  assert.equal(x.length, y.length, "the count of lines");
  return x.map((l, i) => (l === y[i] ? -1 : i)).filter((i) => i >= 0);
}
const rowsOf = (text) => D.parse(text).rows;

test("status change: status, at and by of the row; only its line changes", () => {
  const before = file([row("DEC-00001"), row("DEC-00002"), row("DEC-00003")]);
  const res = D.setStatus(before, op("DEC-00002", "Decided"));
  assert.deepEqual(res.changed, ["DEC-00002"]);
  assert.deepEqual(changed(before, res.text), [7]);
  assert.deepEqual(rowsOf(res.text)[1], row("DEC-00002", { status: "Decided", by: "me", at: "2026-12-02 10:00" }));
  assert.ok(res.text.split("\n")[6].endsWith("},"));
  for (const to of ["Undecided", "Decided"]) {
    const r = D.setStatus(file([row("DEC-00001", { status: "Proposed" })]), op("DEC-00001", to));
    assert.equal(rowsOf(r.text)[0].status, to);
  }
});

test("Review needs a review link; Blocked a blocking row of a table; Removed a reason", () => {
  const before = file([row("DEC-00001"), row("DEC-00002")]);
  assert.throws(() => D.setStatus(before, op("DEC-00001", "Review")), /review link/);
  assert.throws(() => D.setStatus(before, op("DEC-00001", "Review", { review: "  " })), /review link/);
  assert.equal(rowsOf(D.setStatus(before, op("DEC-00001", "Review", { review: " pages/x.md " })).text)[0].review, "pages/x.md");
  assert.throws(() => D.setStatus(before, op("DEC-00001", "Blocked")), /blocking row/);
  assert.throws(() => D.setStatus(before, op("DEC-00001", "Blocked", { blockedBy: ["DEC-00001"] })), /cannot block itself/);
  assert.throws(() => D.setStatus(before, op("DEC-00001", "Blocked", { blockedBy: ["DEC-00009"] })), /not a row/);
  assert.throws(() => D.setStatus(before, op("DEC-00001", "Blocked", { blockedBy: ["x"] })), /not a code/);
  assert.deepEqual(rowsOf(D.setStatus(before, op("DEC-00001", "Blocked", { blockedBy: ["DEC-00002", "DEC-00002"] })).text)[0].blockedBy, ["DEC-00002"]);
  const other = D.setStatus(before, op("DEC-00001", "Blocked", { blockedBy: ["DEC-00009"] }), (c) => c === "DEC-00009");
  assert.deepEqual(rowsOf(other.text)[0].blockedBy, ["DEC-00009"]);
  assert.throws(() => D.setStatus(before, op("DEC-00001", "Removed")), /reason/);
  const gone = rowsOf(D.setStatus(before, op("DEC-00001", "Removed", { reason: "not needed" })).text)[0];
  assert.equal(gone.status, "Removed");
  assert.equal(gone.reason, "not needed");
});

test("Decided is final except to Removed; Removed is final; no change to the same status", () => {
  const before = file([row("DEC-00001", { status: "Decided" }), row("DEC-00002", { status: "Removed", reason: "r" }), row("DEC-00003")]);
  assert.throws(() => D.setStatus(before, op("DEC-00001", "Undecided")), /Only a change to Removed/);
  assert.equal(rowsOf(D.setStatus(before, op("DEC-00001", "Removed", { reason: "r" })).text)[0].status, "Removed");
  assert.throws(() => D.setStatus(before, op("DEC-00002", "Undecided")), /Removed row does not change/);
  assert.throws(() => D.setStatus(before, op("DEC-00003", "Undecided")), /already/);
  assert.throws(() => D.setStatus(before, op("DEC-00003", "Done")), /not a status/);
  assert.throws(() => D.setStatus(before, op("DEC-00009", "Decided")), /not a row/);
  assert.throws(() => D.setStatus(before, op("DEC-00003", "Proposed")), /not a status/);
  assert.throws(() => D.setStatus(before, op("DEC-00003", "Need Decision")), /not a status/);
  assert.deepEqual(D.targets({ status: "Decided" }), ["Removed"]);
  assert.deepEqual(D.targets({ status: "Removed" }), []);
  assert.equal(D.needs("Blocked"), "blockedBy");
  assert.equal(D.needs("Decided"), null);
});

test("Decided removes each row it replaces, with the same by and at; a Removed row stays as it is", () => {
  const before = file([
    row("DEC-00001"),
    row("DEC-00002", { status: "Removed", reason: "old", by: "x", at: "2026-01-01 00:00" }),
    row("DEC-00003"),
    row("DEC-00004", { replaces: ["DEC-00001", "DEC-00002"] })
  ]);
  const res = D.setStatus(before, op("DEC-00004", "Decided"));
  assert.deepEqual(res.changed, ["DEC-00004", "DEC-00001"]);
  assert.deepEqual(changed(before, res.text), [6, 9]);
  const rows = rowsOf(res.text);
  assert.deepEqual(rows[0], row("DEC-00001", { status: "Removed", reason: "replaced by DEC-00004", by: "me", at: "2026-12-02 10:00", codeScore: null, codeChecked: "", codeNote: "", codeFiles: [] }));
  assert.deepEqual(rows[1], row("DEC-00002", { status: "Removed", reason: "old", by: "x", at: "2026-01-01 00:00" }));
  assert.equal(rows[3].status, "Decided");
});

test("the new row shape: a row that turns Removed gets its code fields reset; a Decided row keeps them", () => {
  const rated = { codeScore: 7, codeChecked: "2026-11-30", codeNote: "close", codeFiles: ["src/a.cs"] };
  const before = file([scored("DEC-00001", rated), scored("DEC-00002", Object.assign({ replaces: ["DEC-00001"] }, rated)), scored("DEC-00003", Object.assign({ status: "Decided" }, rated))]);
  const res = D.setStatus(before, op("DEC-00002", "Decided"));
  const rows = rowsOf(res.text);
  assert.deepEqual(rows[0], scored("DEC-00001", { status: "Removed", reason: "replaced by DEC-00002", by: "me", at: "2026-12-02 10:00" }));
  assert.deepEqual(rows[1], scored("DEC-00002", Object.assign({ replaces: ["DEC-00001"], status: "Decided", by: "me", at: "2026-12-02 10:00" }, rated)));
  assert.deepEqual(rowsOf(D.setStatus(before, op("DEC-00003", "Removed", { reason: "gone" })).text)[2], scored("DEC-00003", { status: "Removed", reason: "gone", by: "me", at: "2026-12-02 10:00" }));
  assert.deepEqual(D.views(D.parse(before))[0].codeFiles, ["src/a.cs"]);
  assert.ok(!D.readable(scored("DEC-00003", { codeScore: "7" })));
});

test("a field the app does not know, the key order and the separators stay byte for byte", () => {
  const line = "    {\"code\": \"DEC-00001\", \"title\": \"A \\u00e9 \\\"q\\\" b\", \"extra\": {\"n\": [1.50, {\"x\": \"}],\"}]}, \"status\": \"Undecided\", \"at\": \"x\", \"by\": \"y\", \"replaces\": [], \"blockedBy\": [], \"review\": \"\", \"weird\": 1e3}";
  const before = "{\n  \"codeRepo\": \"o/r\",\n  \"areas\": [],\n  \"rows\": [\n" + line + "\n  ]\n}\n";
  const res = D.setStatus(before, op("DEC-00001", "Removed", { reason: "gone" }));
  assert.equal(res.text.split("\n")[4],
    "    {\"code\": \"DEC-00001\", \"title\": \"A \\u00e9 \\\"q\\\" b\", \"extra\": {\"n\": [1.50, {\"x\": \"}],\"}]}, \"status\": \"Removed\", \"at\": \"2026-12-02 10:00\", \"by\": \"me\", \"replaces\": [], \"blockedBy\": [], \"review\": \"\", \"weird\": 1e3, \"reason\": \"gone\", \"codeScore\": null, \"codeChecked\": \"\", \"codeNote\": \"\", \"codeFiles\": []}");
  assert.deepEqual(changed(before, res.text), [4]);
});

test("a row that is not alone on one line, or not readable, does not change", () => {
  const two = "{\"rows\": [\n" + JSON.stringify(row("DEC-00001")) + ", " + JSON.stringify(row("DEC-00002")) + "\n]}\n";
  assert.throws(() => D.setStatus(two, op("DEC-00001", "Decided")), /one row on one line/);
  const pretty = JSON.stringify({ rows: [row("DEC-00001")] }, null, 2);
  assert.throws(() => D.setStatus(pretty, op("DEC-00001", "Decided")), /one row on one line/);
  const bad = file([row("DEC-00001", { title: 5 })]);
  assert.throws(() => D.setStatus(bad, op("DEC-00001", "Decided")), /unreadable row/);
});

test("derived links: replaced by, blocks, replacement proposed", () => {
  const d = table([
    row("DEC-00001"),
    row("DEC-00002", { replaces: ["DEC-00001"] }),
    row("DEC-00003", { blockedBy: ["DEC-00001"], status: "Blocked" }),
    row("DEC-00004", { status: "Removed", reason: "replaced by DEC-00009" })
  ]);
  const der = D.derived(d, d.rows[0]);
  assert.deepEqual(der.replacedBy, ["DEC-00002"]);
  assert.deepEqual(der.blocks, ["DEC-00003"]);
  assert.deepEqual(der.proposed, ["DEC-00002"]);
  assert.deepEqual(D.derived(d, d.rows[3]).replacedBy, ["DEC-00009"]);
});

test("order: topics in areas order, unknown and empty topics last, then status order (an old status last), then code", () => {
  const d = table([
    row("DEC-00009", { topic: "", status: "Undecided" }),
    row("DEC-00008", { topic: "zz" }),
    row("DEC-00007", { topic: "t2", status: "Decided" }),
    row("DEC-00006", { topic: "t2", status: "Proposed" }),
    row("DEC-00005", { topic: "t1", status: "Removed", reason: "r" }),
    row("DEC-00004", { topic: "t1", status: "Review", review: "x" }),
    row("DEC-00003", { topic: "t1", status: "Blocked" }),
    row("DEC-00002", { topic: "t1", status: "Need Decision" }),
    row("DEC-00010", { topic: "t1", status: "Undecided" }),
    row("DEC-00001", { topic: "t1", status: "Undecided" }),
    row("DEC-00011", { area: "Other", topic: "q" })
  ]);
  const s = D.sections(d);
  assert.deepEqual(s.map((x) => x.area), ["A", "Other"]);
  assert.deepEqual(s[0].topics.map((t) => t.topic), ["t1", "t2", "zz", ""]);
  assert.deepEqual(s[0].topics[0].rows.map((r) => r.code), ["DEC-00001", "DEC-00010", "DEC-00003", "DEC-00004", "DEC-00005", "DEC-00002"]);
  assert.deepEqual(s[0].topics[1].rows.map((r) => r.code), ["DEC-00007", "DEC-00006"]);
  assert.equal(s[0].attention, 6);
  assert.equal(s[1].attention, 1);
  assert.equal(D.attention(d.rows), 7);
});

test("stamp is New Zealand local time", () => {
  assert.equal(D.stamp(new Date("2026-12-01T00:00:00Z")), "2026-12-01 13:00");
  assert.equal(D.stamp(new Date("2026-06-30T23:59:00Z")), "2026-07-01 11:59");
});

test("codesIn finds each code once", () => {
  assert.deepEqual(D.codesIn("a DEC-00001, DEC-00002 and DEC-00001; DEC-1 no"), ["DEC-00001", "DEC-00002"]);
});

const found = (rows, q, limit) => D.search(rows, q, limit).map((r) => r.code);
const searchRows = [
  row("DEC-00014", { title: "Red door", description: "Opens at night" }),
  row("DEC-00140", { title: "Blue lamp", description: "A red glow" }),
  row("DEC-00141", { title: "The red lamp" }),
  row("DEC-01400", { title: "Lamp red", description: "" }),
  row("DEC-00002", { title: "Window", description: "Lamp and red curtain" })
];

test("search: digits or a code match the code; the exact code first, then the order of the rows", () => {
  for (const q of ["140", "dec-140", "dec140", " Dec-140 "]) assert.deepEqual(found(searchRows, q), ["DEC-00140", "DEC-01400"], q);
  for (const q of ["00140", "DEC-00140", "dec-00140"]) assert.deepEqual(found(searchRows, q), ["DEC-00140"], q);
  assert.deepEqual(found(searchRows, "14"), ["DEC-00014", "DEC-00140", "DEC-00141", "DEC-01400"]);
  assert.deepEqual(found(searchRows, "DEC-001"), ["DEC-00014", "DEC-00140", "DEC-00141"]);
  assert.deepEqual(found(searchRows, "dec-0014"), ["DEC-00014", "DEC-00140", "DEC-00141"]);
  assert.deepEqual(found(searchRows, "2"), ["DEC-00002"]);
  assert.deepEqual(found(searchRows, "999"), []);
});

test("search: every word in the title or the description, case-insensitive; best class first", () => {
  assert.deepEqual(found(searchRows, "RED"), ["DEC-00014", "DEC-00141", "DEC-01400", "DEC-00140", "DEC-00002"]);
  assert.deepEqual(found(searchRows, "lamp red"), ["DEC-01400", "DEC-00141", "DEC-00140", "DEC-00002"]);
  assert.deepEqual(found(searchRows, "red night"), ["DEC-00014"]);
  assert.deepEqual(found(searchRows, "red purple"), []);
});

test("search: an empty query gives the first rows; the limit cuts the list", () => {
  assert.deepEqual(found(searchRows, "", 2), ["DEC-00014", "DEC-00140"]);
  assert.deepEqual(found(searchRows, "  "), searchRows.map((r) => r.code));
  assert.deepEqual(found(searchRows, "red", 2), ["DEC-00014", "DEC-00141"]);
  assert.deepEqual(found(searchRows, "1", 0), []);
});

test("replaces: the list of one row, only its line, no status, at or by; then Decided removes them", () => {
  const before = file([row("DEC-00001"), row("DEC-00002"), row("DEC-00003")]);
  const res = D.setReplaces(before, { code: "DEC-00003", replaces: [" DEC-00001 ", "DEC-00002", "DEC-00001"] });
  assert.deepEqual(res.changed, ["DEC-00003"]);
  assert.deepEqual(res.replaces, ["DEC-00001", "DEC-00002"]);
  assert.deepEqual(changed(before, res.text), [8]);
  assert.deepEqual(rowsOf(res.text)[2], row("DEC-00003", { replaces: ["DEC-00001", "DEC-00002"] }));
  const decided = D.setStatus(res.text, op("DEC-00003", "Decided"));
  assert.deepEqual(decided.changed, ["DEC-00003", "DEC-00001", "DEC-00002"]);
  const cleared = D.setReplaces(res.text, { code: "DEC-00003", replaces: [] });
  assert.equal(cleared.text, before);
  assert.deepEqual(D.setReplaces(before, { code: "DEC-00001", replaces: [] }), { text: before, changed: [], replaces: [] });
});

test("replaces: a bad code, the row itself, a row of no table here, a Removed row, a final row", () => {
  const before = file([row("DEC-00001"), row("DEC-00002", { status: "Removed", reason: "r" }), row("DEC-00003", { status: "Decided" })]);
  assert.throws(() => D.setReplaces(before, { code: "DEC-00001", replaces: ["DEC-1"] }), /not a code/);
  assert.throws(() => D.setReplaces(before, { code: "DEC-00001", replaces: ["DEC-00001"] }), /cannot replace itself/);
  assert.throws(() => D.setReplaces(before, { code: "DEC-00001", replaces: ["DEC-00009"] }), /not a row of this table/);
  assert.throws(() => D.setReplaces(before, { code: "DEC-00001", replaces: ["DEC-00002"] }), /Removed already/);
  assert.throws(() => D.setReplaces(before, { code: "DEC-00003", replaces: ["DEC-00001"] }), /is Decided/);
  assert.throws(() => D.setReplaces(before, { code: "DEC-00002", replaces: ["DEC-00001"] }), /is Removed/);
  assert.throws(() => D.setReplaces(before, { code: "DEC-00009", replaces: [] }), /not a row/);
});

test("replaces: both row shapes; a row with no replaces key gets it at the end; unknown fields stay", () => {
  const plain = { code: "DEC-00002", title: "T", status: "Undecided", custom: { a: [1, 2] }, zz: "x" };
  const before = file([scored("DEC-00001", { codeScore: 7, codeNote: "ok" }), plain, row("DEC-00003")]);
  const a = D.setReplaces(before, { code: "DEC-00001", replaces: ["DEC-00003"] });
  assert.deepEqual(changed(before, a.text), [6]);
  assert.deepEqual(rowsOf(a.text)[0], scored("DEC-00001", { codeScore: 7, codeNote: "ok", replaces: ["DEC-00003"] }));
  const b = D.setReplaces(before, { code: "DEC-00002", replaces: ["DEC-00001"] });
  assert.deepEqual(changed(before, b.text), [7]);
  assert.equal(b.text.split("\n")[7], "    " + JSON.stringify(plain).slice(0, -1) + ",\"replaces\":[\"DEC-00001\"]},");
});

// Questions: the file with a questions list before the rows, one item on one line.
function question(code, extra) {
  return Object.assign({ code, title: "Which one " + code + "?", description: "Option A: a. Option B: b.", area: "A", topic: "t1", status: "Open", at: AT, by: "someone", answer: "", decisions: [], reason: "", review: "" }, extra);
}
function qfile(questions, rows, areas) {
  const list = (l) => l.length ? "[\n" + l.map((x) => "    " + JSON.stringify(x)).join(",\n") + "\n  ]" : "[]";
  return "{\n  \"codeRepo\": \"o/r\",\n  \"areas\": " + list(areas || [{ name: "A", topics: ["t1", "t2"] }, { name: "B", topics: [] }]) + ",\n  \"questions\": " + list(questions) + ",\n  \"rows\": " + list(rows) + "\n}\n";
}
const fact = (code, extra) => scored(code, Object.assign({ description: "A fact." }, extra));
const W = { by: "me", at: "2026-12-02 10:00" };

test("parse: questions is a list, or absent (an empty list); views of readable questions", () => {
  assert.deepEqual(D.parse(file([])).questions, []);
  assert.throws(() => D.parse("{\"questions\": {}}"), /"questions" is not a list/);
  const d = D.parse(qfile([question("QUE-00001"), question("QUE-00002", { title: 5 }), { code: "DEC-00001" }], []));
  assert.deepEqual(D.questions(d).map((q) => q.code), ["QUE-00001"]);
  assert.equal(D.unreadable(d).length, 2);
  assert.ok(D.readableQuestion({ code: "QUE-00009" }));
  assert.deepEqual(D.questions(D.parse(JSON.stringify({ questions: [{ code: "QUE-00009" }] })))[0].decisions, []);
});

test("an old status is readable, shows as it is, and can change to each of the five statuses", () => {
  const r = { status: "Need Decision" };
  assert.deepEqual(D.targets(r), D.STATUSES);
  assert.equal(D.statusClass("Need Decision"), "st-need-decision");
  assert.equal(D.attention([row("DEC-00001", { status: "Proposed" })]), 0);
});

test("ask: an Open question at the end of the questions list; only the last question line changes", () => {
  const before = qfile([question("QUE-00001")], [fact("DEC-00001")]);
  const res = D.ask(before, Object.assign({ code: "QUE-00002", area: "A", topic: "t2", title: " Which door opens? ", description: "Option A: red. Option B: blue.", review: "pages/x.md" }, W));
  assert.deepEqual(res.changed, ["QUE-00002"]);
  const a = before.split("\n"), b = res.text.split("\n");
  assert.equal(b.length, a.length + 1);
  assert.deepEqual(b.filter((l, i) => l !== a[i] && i < 8).length, 1);
  assert.equal(b[8], "    " + JSON.stringify({ code: "QUE-00002", title: "Which door opens?", description: "Option A: red. Option B: blue.", area: "A", topic: "t2", status: "Open", at: W.at, by: "me", answer: "", decisions: [], reason: "", review: "pages/x.md" }));
  assert.ok(b[7].endsWith("},"));
  assert.deepEqual(D.check([{ path: "g/decisions.json", text: res.text }]), []);
});

test("ask: into an empty list, and into a file with no questions list (it goes before rows)", () => {
  const op = Object.assign({ code: "QUE-00001", area: "B", topic: "", title: "Why?", description: "" }, W);
  const empty = D.ask(qfile([], [fact("DEC-00001", { area: "B", topic: "" })]), op).text;
  assert.deepEqual(D.parse(empty).questions.map((q) => q.code), ["QUE-00001"]);
  const none = file([fact("DEC-00001")]);
  const res = D.ask(none, Object.assign({}, op, { area: "A", topic: "t1" })).text;
  assert.deepEqual(Object.keys(JSON.parse(res)), ["codeRepo", "areas", "questions", "rows"]);
  assert.equal(res.split("\n").length, none.split("\n").length + 3);
  assert.deepEqual(D.check([{ path: "g/decisions.json", text: res }]), []);
  const crlf = D.ask(none.replace(/\n/g, "\r\n"), Object.assign({}, op, { area: "A", topic: "t1" })).text;
  assert.ok(!/[^\r]\n/.test(crlf));
});

test("ask: each rule of a question stops the write", () => {
  const before = qfile([question("QUE-00001")], []);
  const op = (extra) => Object.assign({ code: "QUE-00002", area: "A", topic: "t1", title: "Which?", description: "" }, W, extra);
  assert.throws(() => D.ask(before, op({ title: "A fact" })), /ends with \?/);
  assert.throws(() => D.ask(before, op({ title: "W".repeat(60) + "?" })), /61 characters/);
  assert.throws(() => D.ask(before, op({ area: "Z" })), /area "Z" is not in areas/);
  assert.throws(() => D.ask(before, op({ topic: "zz" })), /topic "zz" is not a topic of A/);
  assert.throws(() => D.ask(before, op({ area: "B", topic: "t1" })), /B has no topics/);
  assert.throws(() => D.ask(before, op({ by: " " })), /by is empty/);
  assert.throws(() => D.ask(before, op({ code: "QUE-00001" })), /in this table already/);
  assert.throws(() => D.ask(before, op({ code: "DEC-00002" })), /code is not like QUE-00012/);
});

test("add: an Undecided row at the end of rows; replaces names rows of this table that are not Removed; no ?", () => {
  const before = qfile([], [fact("DEC-00001"), fact("DEC-00002", { status: "Removed", reason: "r" })]);
  const op = (extra) => Object.assign({ code: "DEC-00003", area: "A", topic: "t1", title: "Doors are red", description: "Each door is red." }, W, extra);
  const res = D.addRow(before, op({ replaces: ["DEC-00001", " DEC-00001"] }));
  assert.deepEqual(res.changed, ["DEC-00003"]);
  const r = D.parse(res.text).rows[2];
  assert.deepEqual(r, fact("DEC-00003", { title: "Doors are red", description: "Each door is red.", replaces: ["DEC-00001"], by: "me", at: W.at }));
  assert.deepEqual(Object.keys(r), ["code", "title", "description", "area", "topic", "status", "at", "by", "replaces", "blockedBy", "review", "reason", "codeScore", "codeChecked", "codeNote", "codeFiles"]);
  assert.throws(() => D.addRow(before, op({ title: "Red doors?" })), /a decision is a fact/);
  assert.throws(() => D.addRow(before, op({ description: "Red or blue?" })), /a decision is a fact/);
  assert.throws(() => D.addRow(before, op({ replaces: ["DEC-00002"] })), /Removed already/);
  assert.throws(() => D.addRow(before, op({ replaces: ["DEC-00009"] })), /not a row of this table/);
  assert.throws(() => D.addRow(before, op({ replaces: ["x"] })), /not a code/);
  assert.equal(D.addRow(before, op({})).text.split("\n").length, before.split("\n").length + 1);
});

test("answer: new Undecided rows and the question Answered in one change; area and topic of the question by default", () => {
  const before = qfile([question("QUE-00001", { topic: "t2" }), question("QUE-00002")], [fact("DEC-00001")]);
  const res = D.answer(before, Object.assign({ code: "QUE-00001", answer: "Red, and only one", rows: [
    { code: "DEC-00002", title: "Doors are red", description: "Each door is red." },
    { code: "DEC-00003", title: "One door", description: "A room has one door.", area: "B", replaces: ["DEC-00001"] }
  ] }, W));
  assert.deepEqual(res.changed, ["QUE-00001", "DEC-00002", "DEC-00003"]);
  const d = D.parse(res.text);
  assert.deepEqual(d.questions[0], question("QUE-00001", { topic: "t2", status: "Answered", answer: "Red, and only one", decisions: ["DEC-00002", "DEC-00003"], by: "me", at: W.at }));
  assert.deepEqual(d.questions[1], question("QUE-00002"));
  assert.deepEqual([d.rows[1].area, d.rows[1].topic, d.rows[1].status], ["A", "t2", "Undecided"]);
  assert.deepEqual([d.rows[2].area, d.rows[2].topic, d.rows[2].replaces], ["B", "", ["DEC-00001"]]);
  const a = before.split("\n"), b = res.text.split("\n");
  assert.equal(b.length, a.length + 2);
  assert.deepEqual([7, 8, 9, 10, 11].map((i) => a[i] === b[i]), [false, true, true, true, false]);
  assert.deepEqual(D.check([{ path: "g/decisions.json", text: res.text }]), []);
});

test("answer: only an Open question, an answer text and one or more rows; a bad row changes nothing", () => {
  const before = qfile([question("QUE-00001"), question("QUE-00002", { status: "Dropped", reason: "r" })], []);
  const op = (extra) => Object.assign({ code: "QUE-00001", answer: "Yes", rows: [{ code: "DEC-00001", title: "Doors open", description: "" }] }, W, extra);
  assert.throws(() => D.answer(before, op({ code: "QUE-00002" })), /is Dropped\. Only an Open question/);
  assert.throws(() => D.answer(before, op({ code: "QUE-00009" })), /not a question of this table/);
  assert.throws(() => D.answer(before, op({ answer: " " })), /answer text/);
  assert.throws(() => D.answer(before, op({ rows: [] })), /one or more rows/);
  assert.throws(() => D.answer(before, op({ rows: [{ code: "DEC-00001", title: "Ok", description: "" }, { code: "DEC-00002", title: "Open?", description: "" }] })), /DEC-00002: .*a decision is a fact/);
  const done = D.answer(before, op({})).text;
  assert.throws(() => D.answer(done, op({})), /is Answered/);
});

test("drop: an Open question turns Dropped with a reason; only its line changes", () => {
  const before = qfile([question("QUE-00001"), question("QUE-00002")], []);
  assert.throws(() => D.drop(before, Object.assign({ code: "QUE-00001", reason: "" }, W)), /needs a reason/);
  const res = D.drop(before, Object.assign({ code: "QUE-00002", reason: "Not in the game" }, W));
  assert.deepEqual(changed(before, res.text), [8]);
  assert.deepEqual(D.parse(res.text).questions[1], question("QUE-00002", { status: "Dropped", reason: "Not in the game", by: "me", at: W.at }));
  assert.throws(() => D.drop(res.text, Object.assign({ code: "QUE-00002", reason: "x" }, W)), /is Dropped/);
});

test("Blocked takes rows and questions: of this table, or of another table by exists", () => {
  const before = qfile([question("QUE-00001")], [fact("DEC-00001")]);
  const res = D.setStatus(before, op("DEC-00001", "Blocked", { blockedBy: ["QUE-00001"] }));
  assert.deepEqual(D.parse(res.text).rows[0].blockedBy, ["QUE-00001"]);
  assert.throws(() => D.setStatus(before, op("DEC-00001", "Blocked", { blockedBy: ["QUE-00009"] })), /not a row or a question/);
  assert.ok(D.setStatus(before, op("DEC-00001", "Blocked", { blockedBy: ["QUE-00009"] }), (c) => c === "QUE-00009"));
  assert.throws(() => D.setStatus(before, op("DEC-00001", "Blocked", { blockedBy: ["ABC-00001"] })), /like DEC-00012 or QUE-00012/);
});

test("nextCode: the highest code of the sequence over all tables, + 1", () => {
  const a = D.parse(qfile([question("QUE-00007")], [fact("DEC-00003")])), b = D.parse(qfile([question("QUE-00002")], [fact("DEC-00011")]));
  assert.equal(D.nextCode([a, b], "QUE"), "QUE-00008");
  assert.equal(D.nextCode([a, b], "DEC"), "DEC-00012");
  assert.equal(D.nextCode([D.parse("")], "QUE"), "QUE-00001");
});

test("ready: a DEC- code when its resolved row is Decided; the line says why not", () => {
  const t = [D.parse(qfile([], [
    fact("DEC-00001", { status: "Decided" }),
    fact("DEC-00002"),
    fact("DEC-00003", { status: "Removed", reason: "replaced by DEC-00004" }),
    fact("DEC-00004", { status: "Removed", reason: "replaced by DEC-00001" }),
    fact("DEC-00005", { status: "Removed", reason: "not needed" }),
    fact("DEC-00006", { status: "Removed", reason: "replaced by DEC-00002" })
  ]))];
  const r = (c) => { const x = D.ready(t, c); return [x.ready, x.text, x.error]; };
  assert.deepEqual(r("DEC-00001"), [true, "DEC-00001 is Decided", false]);
  assert.deepEqual(r("DEC-00002"), [false, "DEC-00002 is Undecided", false]);
  assert.deepEqual(r("DEC-00003"), [true, "DEC-00003 is ready: replaced by DEC-00001 (Decided); read that row", false]);
  assert.deepEqual(r("DEC-00005"), [false, "DEC-00005 is Removed: not needed", false]);
  assert.deepEqual(r("DEC-00006"), [false, "DEC-00006 is replaced by DEC-00002, which is Undecided", false]);
  assert.deepEqual(r("DEC-00009"), [false, "DEC-00009 is not a row of a decisions table", true]);
  assert.deepEqual(r("X-1"), [false, "X-1 is not a code like DEC-00012 or QUE-00012", true]);
});

test("ready: a QUE- code when Answered, no resolved decision open, one or more Decided", () => {
  const t = [D.parse(qfile([
    question("QUE-00001"),
    question("QUE-00002", { status: "Dropped", reason: "not in the game" }),
    question("QUE-00003", { status: "Answered", answer: "a", decisions: ["DEC-00001", "DEC-00002", "DEC-00003"] }),
    question("QUE-00004", { status: "Answered", answer: "a", decisions: ["DEC-00001", "DEC-00004"] }),
    question("QUE-00005", { status: "Answered", answer: "a", decisions: ["DEC-00005"] }),
    question("QUE-00006", { status: "Answered", answer: "a", decisions: ["DEC-00006"] })
  ], [
    fact("DEC-00001", { status: "Decided" }),
    fact("DEC-00002"),
    fact("DEC-00003", { status: "Review", review: "x" }),
    fact("DEC-00004", { status: "Removed", reason: "not needed" }),
    fact("DEC-00005", { status: "Removed", reason: "replaced by DEC-00007" }),
    fact("DEC-00006", { status: "Removed", reason: "not needed" }),
    fact("DEC-00007", { status: "Decided" })
  ]))];
  const r = (c) => { const x = D.ready(t, c); return [x.ready, x.text]; };
  assert.deepEqual(r("QUE-00001"), [false, "QUE-00001 is Open"]);
  assert.deepEqual(r("QUE-00002"), [false, "QUE-00002 is Dropped: not in the game"]);
  assert.deepEqual(r("QUE-00003"), [false, "QUE-00003: DEC-00002 is Undecided, DEC-00003 is Review"]);
  assert.deepEqual(r("QUE-00004"), [true, "QUE-00004 is settled"]);
  assert.deepEqual(r("QUE-00005"), [true, "QUE-00005 is settled"]);
  assert.deepEqual(r("QUE-00006"), [false, "QUE-00006: no decision of its answer stays; ask again"]);
  assert.equal(D.ready(t, "QUE-00009").error, true);
});

test("blockedByCodes: the codes of the Blocked by line of an issue body", () => {
  assert.deepEqual(D.blockedByCodes("Text\r\nBlocked by: QUE-00012, DEC-00140,DEC-00140\r\nMore"), ["QUE-00012", "DEC-00140"]);
  assert.deepEqual(D.blockedByCodes("No line here. Blocked by: x"), []);
  assert.deepEqual(D.blockedByCodes(null), []);
});

test("sections, attention and order with questions: Open first, then Answered, then Dropped", () => {
  const d = D.parse(qfile([
    question("QUE-00003", { status: "Dropped", reason: "r" }),
    question("QUE-00002", { status: "Answered", answer: "a", decisions: ["DEC-00001"] }),
    question("QUE-00001"),
    question("QUE-00004", { topic: "t2" }),
    question("QUE-00005", { area: "B", topic: "" })
  ], [fact("DEC-00001")]));
  const s = D.sections(d);
  assert.deepEqual(s.map((x) => [x.area, x.attention, x.flat]), [["A", 3, false], ["B", 1, true]]);
  assert.deepEqual(s[0].topics.map((g) => [g.topic, g.questions.map((q) => q.code), g.rows.map((r) => r.code)]),
    [["t1", ["QUE-00001", "QUE-00002", "QUE-00003"], ["DEC-00001"]], ["t2", ["QUE-00004"], []]]);
  assert.equal(D.attention(D.views(d), D.questions(d)), 4);
});

test("search finds questions; dec or que before the digits picks the kind", () => {
  const items = [row("DEC-00012", { title: "Red door" }), question("QUE-00012", { title: "Which red?" }), question("QUE-00120")];
  assert.deepEqual(found(items, "12"), ["DEC-00012", "QUE-00012", "QUE-00120"]);
  assert.deepEqual(found(items, "que-12"), ["QUE-00012", "QUE-00120"]);
  assert.deepEqual(found(items, "QUE-00012"), ["QUE-00012"]);
  assert.deepEqual(found(items, "dec12"), ["DEC-00012"]);
  assert.deepEqual(found(items, "red"), ["DEC-00012", "QUE-00012"]);
  assert.deepEqual(D.codesIn("QUE-00001 and DEC-00002"), ["QUE-00001", "DEC-00002"]);
});

test("derived links: the question that made a row; the rows that a question blocks", () => {
  const d = D.parse(qfile([question("QUE-00001", { status: "Answered", answer: "a", decisions: ["DEC-00001"] })], [fact("DEC-00001"), fact("DEC-00002", { status: "Blocked", blockedBy: ["QUE-00001"] })]));
  assert.deepEqual(D.derived(d, D.views(d)[0]).from, ["QUE-00001"]);
  assert.deepEqual(D.derived(d, D.questions(d)[0]).blocks, ["DEC-00002"]);
});

// One finding of the check, as "code: text".
const findings = (files) => D.check(files).map((f) => f.path + ": " + f.code + ": " + f.text);

test("check: parse, one line per item, the order of the lists, codes unique in a file and across files", () => {
  assert.deepEqual(findings([{ path: "g/decisions.json", text: "{" }]).map((l) => l.slice(0, 40)), ["g/decisions.json: file: does not parse: "]);
  const two = "{\"areas\": [{\"name\": \"A\", \"topics\": [\"t1\"]}], \"rows\": [\n" + JSON.stringify(fact("DEC-00001")) + ", " + JSON.stringify(fact("DEC-00002")) + "\n]}\n";
  assert.deepEqual(findings([{ path: "g/decisions.json", text: two }]), ["g/decisions.json: DEC-00001: is not one object on one line", "g/decisions.json: DEC-00002: is not one object on one line"]);
  const late = "{\"areas\": [], \"rows\": [], \"questions\": []}";
  assert.deepEqual(findings([{ path: "g/decisions.json", text: late }]), ["g/decisions.json: file: \"questions\" comes before \"rows\""]);
  const a = qfile([question("QUE-00001")], [fact("DEC-00001"), fact("DEC-00001")]), b = qfile([question("QUE-00001")], [fact("DEC-00002")]);
  assert.deepEqual(findings([{ path: "a/decisions.json", text: a }, { path: "b/decisions.json", text: b }]), [
    "a/decisions.json: QUE-00001: the code is also in b/decisions.json",
    "a/decisions.json: DEC-00001: the code is in this file 2 times",
    "a/decisions.json: DEC-00001: the code is in this file 2 times",
    "b/decisions.json: QUE-00001: the code is also in a/decisions.json"
  ]);
});

test("check: types, statuses, areas, topics, at; titles; no ? in an open row; what a status needs; codes that exist", () => {
  const text = qfile([
    question("QUE-00001", { title: "No question mark" }),
    question("QUE-00002", { status: "Answered" }),
    question("QUE-00003", { status: "Dropped" }),
    question("QUE-00004", { answer: "early", decisions: ["DEC-00001"], reason: "x" }),
    question("QUE-00005", { status: "Closed", at: "today", topic: "zz" }),
    question("QUE-00006", { decisions: "DEC-00001" }),
    question("DEC-00099")
  ], [
    fact("DEC-00001", { title: "Is it red?" }),
    fact("DEC-00002", { status: "Review" }),
    fact("DEC-00003", { status: "Blocked" }),
    fact("DEC-00004", { status: "Removed", codeScore: 5 }),
    fact("DEC-00005", { status: "Proposed", area: "Z" }),
    fact("DEC-00006", { title: "T".repeat(61), replaces: ["DEC-00099"], blockedBy: ["QUE-00099", "DEC-00006"] }),
    fact("DEC-00007", { status: "Decided", replaces: ["DEC-00008"] }),
    fact("DEC-00008"),
    fact("DEC-00009", { status: "Removed", reason: "moved to QUE-00098", codeScore: "high" }),
    fact("DEC-00010", { status: "Decided", title: "Was it red?" }),
    fact("DEC-00011", { status: "Removed", title: "Old long title ".repeat(5), reason: "replaced by DEC-00001" })
  ]);
  assert.deepEqual(findings([{ path: "g/decisions.json", text }]).map((l) => l.slice("g/decisions.json: ".length)), [
    "QUE-00001: title of a question ends with ?",
    "QUE-00002: Answered needs an answer",
    "QUE-00002: Answered needs decisions: the codes of the rows that the answer made",
    "QUE-00002: is final: move it to g/archive.json with: node table.js archive",
    "QUE-00003: Dropped needs a reason",
    "QUE-00003: is final: move it to g/archive.json with: node table.js archive",
    "QUE-00004: Open question has an answer or decisions: only an Answered question has them",
    "QUE-00004: Open question has a reason: only a Dropped question has one",
    "QUE-00005: status \"Closed\" is not a status of a question (Open, Answered, Dropped)",
    "QUE-00005: topic \"zz\" is not a topic of A (t1, t2)",
    "QUE-00005: at \"today\" is not like 2026-12-01 08:23",
    "QUE-00006: decisions is not a list of codes",
    "DEC-00099: code is not like QUE-00012",
    "DEC-00001: Undecided row has a ? in its title or description: a decision is a fact; ask the question as a QUE- item",
    "DEC-00002: Review needs a review link",
    "DEC-00003: Blocked needs blockedBy codes",
    "DEC-00004: Removed needs a reason",
    "DEC-00004: Removed needs the code fields reset: codeScore null, codeChecked \"\", codeNote \"\", codeFiles []",
    "DEC-00004: is final: move it to g/archive.json with: node table.js archive",
    "DEC-00005: status \"Proposed\" is not a status of a row (Undecided, Review, Blocked, Decided, Removed)",
    "DEC-00005: area \"Z\" is not in areas (A, B)",
    "DEC-00006: title has 61 characters; the max is 60",
    "DEC-00006: blocks itself",
    "DEC-00006: replaces DEC-00099: no row of this game has that code",
    "DEC-00006: blockedBy QUE-00099: no table has that code",
    "DEC-00007: is Decided and replaces DEC-00008, but DEC-00008 is Undecided: set DEC-00008 Removed with the reason \"replaced by DEC-00007\"",
    "DEC-00009: codeScore is not null or a number from 0 to 10",
    "DEC-00009: Removed needs the code fields reset: codeScore null, codeChecked \"\", codeNote \"\", codeFiles []",
    "DEC-00009: the reason names QUE-00098: no table has that code",
    "DEC-00011: is final: move it to g/archive.json with: node table.js archive"
  ]);
});

test("check: a missing field; the data of the old shape has the fields it lacks named", () => {
  const text = qfile([{ code: "QUE-00001", title: "Which?", area: "A", topic: "t1", status: "Open", at: AT, by: "x" }], [row("DEC-00001")]);
  assert.deepEqual(findings([{ path: "g/decisions.json", text }]).map((l) => l.split(": ").slice(1).join(": ")), [
    "QUE-00001: has no description", "QUE-00001: has no answer", "QUE-00001: has no decisions", "QUE-00001: has no reason", "QUE-00001: has no review",
    "DEC-00001: has no codeScore", "DEC-00001: has no codeChecked", "DEC-00001: has no codeNote", "DEC-00001: has no codeFiles"
  ]);
});

test("check: each code of a moved to or replaced by reason exists, not only the first", () => {
  const text = qfile([question("QUE-00001"), question("QUE-00002")], [fact("DEC-00004", { status: "Decided", replaces: ["DEC-00003"] })]);
  const old = qfile([], [
    fact("DEC-00001", { status: "Removed", reason: "moved to QUE-00001, QUE-00002" }),
    fact("DEC-00002", { status: "Removed", reason: "moved to QUE-00001, QUE-00097 and QUE-00098" }),
    fact("DEC-00003", { status: "Removed", reason: "replaced by DEC-00004, DEC-00099" }),
    fact("DEC-00005", { status: "Removed", reason: "not needed: see DEC-00098" })
  ]);
  assert.deepEqual(findings([{ path: "g/decisions.json", text }, { path: "g/archive.json", text: old }]), [
    "g/archive.json: DEC-00002: the reason names QUE-00097: no table has that code",
    "g/archive.json: DEC-00002: the reason names QUE-00098: no table has that code",
    "g/archive.json: DEC-00003: the reason names DEC-00099: no table has that code"
  ]);
});

test("check: an archive holds only final items, with no area check; a decisions file none", () => {
  const text = qfile([question("QUE-00001", { status: "Answered", answer: "Red", decisions: ["DEC-00002"] }), question("QUE-00003", { status: "Answered", answer: "Blue", decisions: ["DEC-00003"] })],
    [fact("DEC-00002", { status: "Decided" }), fact("DEC-00003")]);
  const old = qfile([question("QUE-00002", { status: "Open" })], [fact("DEC-00001", { status: "Removed", reason: "old", area: "Gone" }), fact("DEC-00004", { status: "Decided" })]);
  assert.deepEqual(findings([{ path: "g/decisions.json", text }, { path: "g/archive.json", text: old }]), [
    "g/decisions.json: QUE-00001: is final: move it to g/archive.json with: node table.js archive",
    "g/archive.json: QUE-00002: is Open: an archive holds only final items (a Removed row, an Answered or Dropped question)",
    "g/archive.json: DEC-00004: is Decided: an archive holds only final items (a Removed row, an Answered or Dropped question)"
  ]);
});

test("archive: moves each final item, line for line; an Answered question waits while a decision of it is open", () => {
  const before = qfile([
    question("QUE-00001", { status: "Answered", answer: "Red", decisions: ["DEC-00001"] }),
    question("QUE-00002", { status: "Answered", answer: "Blue", decisions: ["DEC-00002", "DEC-00003"] }),
    question("QUE-00003", { status: "Dropped", reason: "no" }),
    question("QUE-00004")
  ], [
    fact("DEC-00001", { status: "Removed", reason: "replaced by DEC-00004" }),
    fact("DEC-00002", { status: "Decided" }),
    fact("DEC-00003"),
    fact("DEC-00004", { status: "Decided", replaces: ["DEC-00001"] }),
    fact("DEC-00005", { status: "Removed", reason: "old" })
  ]);
  const res = D.archive(before, "");
  assert.deepEqual(res.moved, ["DEC-00001", "DEC-00005", "QUE-00001", "QUE-00003"]);
  const live = D.parse(res.text), old = D.parse(res.archive);
  assert.deepEqual(live.questions.map((q) => q.code), ["QUE-00002", "QUE-00004"]);
  assert.deepEqual(live.rows.map((r) => r.code), ["DEC-00002", "DEC-00003", "DEC-00004"]);
  assert.deepEqual(old.questions.map((q) => q.code), ["QUE-00001", "QUE-00003"]);
  assert.deepEqual(old.rows.map((r) => r.code), ["DEC-00001", "DEC-00005"]);
  // Each line moves as it was; the other lines of the decisions file stay.
  before.split("\n").filter((l) => l.trim().startsWith("{\"code\"")).forEach((l) => {
    const t = l.trim().replace(/,$/, "");
    assert.ok(res.text.includes(t) !== res.archive.includes(t), t.slice(0, 30));
  });
  assert.deepEqual(findings([{ path: "g/decisions.json", text: res.text }, { path: "g/archive.json", text: res.archive }]), []);
  // QUE-00002 moves once its open decision turns Decided; the archive grows at the end.
  const next = D.archive(D.setStatus(res.text, op("DEC-00003", "Decided")).text, res.archive);
  assert.deepEqual(next.moved, ["QUE-00002"]);
  assert.deepEqual(D.parse(next.archive).questions.map((q) => q.code), ["QUE-00001", "QUE-00003", "QUE-00002"]);
  // Nothing final: both texts stay.
  assert.deepEqual(D.archive(next.text, next.archive), { text: next.text, archive: next.archive, moved: [] });
});

test("archive: a blank line before the last item of a list; the item before it still loses its comma", () => {
  const before = file([scored("DEC-00001"), scored("DEC-00002", { status: "Removed", reason: "old" })]).replace("},\n    {", "},\n\n    {");
  const res = D.archive(before, "");
  assert.deepEqual(res.moved, ["DEC-00002"]);
  assert.deepEqual(D.parse(res.text).rows.map((r) => r.code), ["DEC-00001"]);
});

test("values: the lines of values.js with a name; valuesIn: each {name} of a text once", () => {
  const v = D.values("window.WORKBENCH_VALUES = [\n  {\"name\":\"a\",\"value\":1},\n  {\"name\":\"b.c\",\"value\":2}\n  // {\"name\":\"x\"\n];\n");
  assert.deepEqual([...v.keys()], ["a", "b.c"]);
  assert.deepEqual(D.valuesIn("A {a} and {b.c}, {a} again; {1x} and { a } are not names."), ["a", "b.c"]);
});

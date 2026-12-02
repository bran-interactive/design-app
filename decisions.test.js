const test = require("node:test");
const assert = require("node:assert/strict");
const D = require("./decisions.js");

const AT = "2026-12-01 08:23";
// The row shape with codeState and issues, and the shape with codeScore, codeChecked and codeNote.
function row(code, extra) {
  return Object.assign({ code, title: "Row " + code, description: "", area: "A", topic: "t1", status: "Undecided", at: AT, by: "someone", replaces: [], blockedBy: [], review: "", reason: "", codeState: "not checked", issues: [] }, extra);
}
function scored(code, extra) {
  return Object.assign({ code, title: "Row " + code, description: "", area: "A", topic: "t1", status: "Undecided", at: AT, by: "someone", replaces: [], blockedBy: [], review: "", reason: "", codeScore: null, codeChecked: "", codeNote: "" }, extra);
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
  const res = D.setStatus(before, op("DEC-00002", "Proposed"));
  assert.deepEqual(res.changed, ["DEC-00002"]);
  assert.deepEqual(changed(before, res.text), [7]);
  assert.deepEqual(rowsOf(res.text)[1], row("DEC-00002", { status: "Proposed", by: "me", at: "2026-12-02 10:00" }));
  assert.ok(res.text.split("\n")[6].endsWith("},"));
  for (const to of ["Need Decision", "Undecided", "Decided"]) {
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
  assert.throws(() => D.setStatus(before, op("DEC-00001", "Proposed")), /Only a change to Removed/);
  assert.equal(rowsOf(D.setStatus(before, op("DEC-00001", "Removed", { reason: "r" })).text)[0].status, "Removed");
  assert.throws(() => D.setStatus(before, op("DEC-00002", "Undecided")), /Removed row does not change/);
  assert.throws(() => D.setStatus(before, op("DEC-00003", "Undecided")), /already/);
  assert.throws(() => D.setStatus(before, op("DEC-00003", "Done")), /not a status/);
  assert.throws(() => D.setStatus(before, op("DEC-00009", "Proposed")), /not a row/);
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
    row("DEC-00004", { status: "Proposed", replaces: ["DEC-00001", "DEC-00002"] })
  ]);
  const res = D.setStatus(before, op("DEC-00004", "Decided"));
  assert.deepEqual(res.changed, ["DEC-00004", "DEC-00001"]);
  assert.deepEqual(changed(before, res.text), [6, 9]);
  const rows = rowsOf(res.text);
  assert.deepEqual(rows[0], row("DEC-00001", { status: "Removed", reason: "replaced by DEC-00004", by: "me", at: "2026-12-02 10:00" }));
  assert.deepEqual(rows[1], row("DEC-00002", { status: "Removed", reason: "old", by: "x", at: "2026-01-01 00:00" }));
  assert.equal(rows[3].status, "Decided");
});

test("the new row shape: codeScore, codeChecked and codeNote stay as they are", () => {
  const before = file([scored("DEC-00001", { codeScore: 7, codeChecked: "2026-11-30", codeNote: "close" }), scored("DEC-00002", { replaces: ["DEC-00001"] })]);
  const res = D.setStatus(before, op("DEC-00002", "Decided"));
  const rows = rowsOf(res.text);
  assert.deepEqual(rows[0], scored("DEC-00001", { codeScore: 7, codeChecked: "2026-11-30", codeNote: "close", status: "Removed", reason: "replaced by DEC-00002", by: "me", at: "2026-12-02 10:00" }));
  assert.equal(rows[1].codeScore, null);
  const v = D.views(D.parse(res.text));
  assert.equal(v[0].codeScore, 7);
  assert.equal(v[0].codeNote, "close");
  assert.ok(!D.readable(scored("DEC-00003", { codeScore: "7" })));
});

test("a field the app does not know, the key order and the separators stay byte for byte", () => {
  const line = "    {\"code\": \"DEC-00001\", \"title\": \"A \\u00e9 \\\"q\\\" b\", \"extra\": {\"n\": [1.50, {\"x\": \"}],\"}]}, \"status\": \"Undecided\", \"at\": \"x\", \"by\": \"y\", \"replaces\": [], \"blockedBy\": [], \"review\": \"\", \"weird\": 1e3}";
  const before = "{\n  \"codeRepo\": \"o/r\",\n  \"areas\": [],\n  \"rows\": [\n" + line + "\n  ]\n}\n";
  const res = D.setStatus(before, op("DEC-00001", "Removed", { reason: "gone" }));
  assert.equal(res.text.split("\n")[4],
    "    {\"code\": \"DEC-00001\", \"title\": \"A \\u00e9 \\\"q\\\" b\", \"extra\": {\"n\": [1.50, {\"x\": \"}],\"}]}, \"status\": \"Removed\", \"at\": \"2026-12-02 10:00\", \"by\": \"me\", \"replaces\": [], \"blockedBy\": [], \"review\": \"\", \"weird\": 1e3, \"reason\": \"gone\"}");
  assert.deepEqual(changed(before, res.text), [4]);
});

test("a row that is not alone on one line, or not readable, does not change", () => {
  const two = "{\"rows\": [\n" + JSON.stringify(row("DEC-00001")) + ", " + JSON.stringify(row("DEC-00002")) + "\n]}\n";
  assert.throws(() => D.setStatus(two, op("DEC-00001", "Proposed")), /one row on one line/);
  const pretty = JSON.stringify({ rows: [row("DEC-00001")] }, null, 2);
  assert.throws(() => D.setStatus(pretty, op("DEC-00001", "Proposed")), /one row on one line/);
  const bad = file([row("DEC-00001", { title: 5 })]);
  assert.throws(() => D.setStatus(bad, op("DEC-00001", "Proposed")), /unreadable row/);
});

test("derived links: replaced by, blocks, replacement proposed", () => {
  const d = table([
    row("DEC-00001"),
    row("DEC-00002", { replaces: ["DEC-00001"], status: "Proposed" }),
    row("DEC-00003", { blockedBy: ["DEC-00001"], status: "Blocked" }),
    row("DEC-00004", { status: "Removed", reason: "replaced by DEC-00009" })
  ]);
  const der = D.derived(d, d.rows[0]);
  assert.deepEqual(der.replacedBy, ["DEC-00002"]);
  assert.deepEqual(der.blocks, ["DEC-00003"]);
  assert.deepEqual(der.proposed, ["DEC-00002"]);
  assert.deepEqual(D.derived(d, d.rows[3]).replacedBy, ["DEC-00009"]);
});

test("order: topics in areas order, unknown and empty topics last, then status order, then code", () => {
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
  assert.deepEqual(s[0].topics[0].rows.map((r) => r.code), ["DEC-00001", "DEC-00010", "DEC-00002", "DEC-00003", "DEC-00004", "DEC-00005"]);
  assert.deepEqual(s[0].topics[1].rows.map((r) => r.code), ["DEC-00006", "DEC-00007"]);
  assert.equal(s[0].attention, 8);
  assert.equal(s[1].attention, 1);
  assert.equal(D.attention(d.rows), 9);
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
  const before = file([row("DEC-00001"), row("DEC-00002"), row("DEC-00003", { status: "Proposed" })]);
  const res = D.setReplaces(before, { code: "DEC-00003", replaces: [" DEC-00001 ", "DEC-00002", "DEC-00001"] });
  assert.deepEqual(res.changed, ["DEC-00003"]);
  assert.deepEqual(res.replaces, ["DEC-00001", "DEC-00002"]);
  assert.deepEqual(changed(before, res.text), [8]);
  assert.deepEqual(rowsOf(res.text)[2], row("DEC-00003", { status: "Proposed", replaces: ["DEC-00001", "DEC-00002"] }));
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

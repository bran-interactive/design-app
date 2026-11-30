const test = require("node:test");
const assert = require("node:assert/strict");
const D = require("./decisions.js");

const AT = "2026-12-01 08:23";
function row(code, extra) {
  return Object.assign({ code, title: "Row " + code, description: "", area: "A", topic: "t1", status: "Undecided", at: AT, by: "someone", replaces: [], blockedBy: [], review: "", reason: "", codeState: "not checked", issues: [] }, extra);
}
function table(rows, areas) {
  return D.parse(JSON.stringify({ codeRepo: "o/r", areas: areas || [{ name: "A", topics: ["t1", "t2"] }], rows }));
}
const add = (code, extra) => Object.assign({ op: "add", code, title: "New " + code, description: "", area: "A", topic: "t1", replaces: [], by: "me", at: AT }, extra);
const status = (code, to, extra) => Object.assign({ op: "status", code, to, by: "me", at: AT }, extra);

test("next code is the highest code of all files plus 1", () => {
  const a = table([row("DEC-00003"), row("DEC-00007")]);
  const b = table([row("DEC-00012")]);
  const c = table([]);
  assert.equal(D.nextCode([a, b, c]), "DEC-00013");
  assert.equal(D.nextCode([c]), "DEC-00001");
});

test("add: status Undecided, signed, area and topic added to areas", () => {
  const d = table([]);
  D.apply(d, add("DEC-00001", { area: "New area", topic: "New topic", title: "  Hi  " }));
  const r = d.rows[0];
  assert.equal(r.status, "Undecided");
  assert.equal(r.by, "me");
  assert.equal(r.at, AT);
  assert.equal(r.title, "Hi");
  assert.deepEqual(d.areas.find((a) => a.name === "New area").topics, ["New topic"]);
});

test("add: title 1 to 60 characters, code unique, area and topic needed", () => {
  const d = table([row("DEC-00001")]);
  assert.throws(() => D.apply(d, add("DEC-00002", { title: "" })), /1 to 60/);
  assert.throws(() => D.apply(d, add("DEC-00002", { title: "x".repeat(61) })), /1 to 60/);
  D.apply(d, add("DEC-00002", { title: "x".repeat(60) }));
  assert.throws(() => D.apply(d, add("DEC-00001")), /used already/);
  assert.throws(() => D.apply(d, add("DEC-00009"), { taken: (c) => c === "DEC-00009" }), /used already/);
  assert.throws(() => D.apply(d, add("DEC-00003", { topic: "" })), /area and a topic/);
});

test("add: replaces only existing rows, not itself", () => {
  const d = table([row("DEC-00001")]);
  assert.throws(() => D.apply(d, add("DEC-00002", { replaces: ["DEC-00009"] })), /not a row/);
  assert.throws(() => D.apply(d, add("DEC-00002", { replaces: ["DEC-00002"] })), /itself/);
  D.apply(d, add("DEC-00002", { replaces: ["DEC-00001"] }));
  assert.deepEqual(d.rows[1].replaces, ["DEC-00001"]);
});

test("status change is signed", () => {
  const d = table([row("DEC-00001")]);
  D.apply(d, status("DEC-00001", "Proposed", { by: "other", at: "2026-12-02 10:00" }));
  assert.equal(d.rows[0].status, "Proposed");
  assert.equal(d.rows[0].by, "other");
  assert.equal(d.rows[0].at, "2026-12-02 10:00");
});

test("to Review needs a review link", () => {
  const d = table([row("DEC-00001")]);
  assert.throws(() => D.apply(d, status("DEC-00001", "Review")), /review link/);
  assert.equal(d.rows[0].status, "Undecided");
  D.apply(d, status("DEC-00001", "Review", { review: "https://example.com/pr/1" }));
  assert.equal(d.rows[0].review, "https://example.com/pr/1");
});

test("to Blocked needs an existing blocker that is not the row", () => {
  const d = table([row("DEC-00001"), row("DEC-00002")]);
  assert.throws(() => D.apply(d, status("DEC-00001", "Blocked")), /Blocked needs/);
  assert.throws(() => D.apply(d, status("DEC-00001", "Blocked", { blockedBy: ["DEC-00001"] })), /Blocked needs/);
  assert.throws(() => D.apply(d, status("DEC-00001", "Blocked", { blockedBy: ["DEC-00099"] })), /Blocked needs/);
  D.apply(d, status("DEC-00001", "Blocked", { blockedBy: ["DEC-00099"] }), { exists: (c) => c === "DEC-00099" });
  assert.equal(d.rows[0].status, "Blocked");
  const e = table([row("DEC-00001"), row("DEC-00002")]);
  D.apply(e, status("DEC-00001", "Blocked", { blockedBy: ["DEC-00002"] }));
  assert.throws(() => D.apply(e, { op: "links", code: "DEC-00001", blockedBy: [] }), /keep a blocking row/);
});

test("to Removed needs a reason; the row stays", () => {
  const d = table([row("DEC-00001")]);
  assert.throws(() => D.apply(d, status("DEC-00001", "Removed", { reason: "  " })), /reason/);
  D.apply(d, status("DEC-00001", "Removed", { reason: "not needed" }));
  assert.equal(d.rows.length, 1);
  assert.equal(d.rows[0].reason, "not needed");
});

test("Decided is final except to Removed; Removed is final", () => {
  const d = table([row("DEC-00001", { status: "Decided" }), row("DEC-00002", { status: "Removed", reason: "x" })]);
  assert.deepEqual(D.targets(d.rows[0]), ["Removed"]);
  assert.deepEqual(D.targets(d.rows[1]), []);
  assert.throws(() => D.apply(d, status("DEC-00001", "Proposed")), /Only a change to Removed/);
  assert.throws(() => D.apply(d, status("DEC-00002", "Undecided")), /does not change/);
  assert.throws(() => D.apply(d, { op: "move", code: "DEC-00002", area: "A", topic: "t2" }), /does not change/);
  assert.throws(() => D.apply(d, { op: "links", code: "DEC-00002", review: "x" }), /does not change/);
  assert.throws(() => D.apply(d, { op: "links", code: "DEC-00001", replaces: [] }), /Decided/);
  D.apply(d, status("DEC-00001", "Removed", { reason: "wrong" }));
  assert.equal(d.rows[0].status, "Removed");
});

test("Decided removes the rows it replaces, not already Removed ones", () => {
  const d = table([
    row("DEC-00001", { status: "Decided" }),
    row("DEC-00002", { status: "Removed", reason: "old reason", by: "x", at: "2020-01-01 00:00" }),
    row("DEC-00003", { replaces: ["DEC-00001", "DEC-00002"] })
  ]);
  D.apply(d, status("DEC-00003", "Decided", { by: "boss", at: "2026-12-05 09:00" }));
  assert.deepEqual(d.rows[0], Object.assign({}, d.rows[0], { status: "Removed", reason: "replaced by DEC-00003", by: "boss", at: "2026-12-05 09:00" }));
  assert.equal(d.rows[1].reason, "old reason");
  assert.equal(d.rows[1].by, "x");
  const der = D.derived(d, d.rows[0]);
  assert.deepEqual(der.replacedBy, ["DEC-00003"]);
  assert.deepEqual(der.proposed, []);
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

test("title and description never change; move and links do", () => {
  const d = table([row("DEC-00001")]);
  D.apply(d, { op: "move", code: "DEC-00001", area: "B", topic: "x", title: "hack" });
  D.apply(d, { op: "links", code: "DEC-00001", review: "docs/a.md", description: "hack" });
  assert.equal(d.rows[0].title, "Row DEC-00001");
  assert.equal(d.rows[0].description, "");
  assert.equal(d.rows[0].area, "B");
  assert.equal(d.rows[0].review, "docs/a.md");
  assert.deepEqual(d.areas.map((a) => a.name), ["A", "B"]);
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

test("serialise: one row per line, round trip", () => {
  const d = table([row("DEC-00001", { description: "two\nlines with DEC-00002", extra: 1 }), row("DEC-00002")]);
  d.other = { keep: true };
  const text = D.serialize(d);
  const lines = text.split("\n");
  assert.equal(lines.filter((l) => l.includes("\"code\":")).length, 2);
  assert.ok(lines.some((l) => l.startsWith("    {\"code\":\"DEC-00001\"") && l.includes("\"extra\":1")));
  assert.deepEqual(D.parse(text), d);
  assert.equal(D.serialize(D.parse(text)), text);
  assert.deepEqual(D.parse(JSON.stringify(JSON.parse(text), null, 4)), d);
  assert.equal(D.serialize(D.parse("")), "{\n  \"codeRepo\": \"\",\n  \"areas\": [],\n  \"rows\": []\n}\n");
});

test("stamp is New Zealand local time", () => {
  assert.equal(D.stamp(new Date("2026-12-01T00:00:00Z")), "2026-12-01 13:00");
  assert.equal(D.stamp(new Date("2026-06-30T23:59:00Z")), "2026-07-01 11:59");
});

test("rebase: new rows renumbered after the remote highest, links and descriptions follow", () => {
  const base = D.serialize(table([row("DEC-00001"), row("DEC-00002")]));
  const ops = [
    add("DEC-00003", { title: "mine 1" }),
    add("DEC-00004", { title: "mine 2", description: "see DEC-00003 and DEC-00001", replaces: ["DEC-00003"] }),
    { op: "links", code: "DEC-00001", blockedBy: ["DEC-00004"] },
    status("DEC-00002", "Blocked", { blockedBy: ["DEC-00003"] })
  ];
  const draft = D.replay(base, ops);
  assert.equal(draft.dropped.length, 0);
  const remote = D.serialize(table([row("DEC-00001"), row("DEC-00002"), row("DEC-00003", { title: "theirs" })]));
  const res = D.rebase(remote, draft.ops, { max: 4, taken: (c) => c === "DEC-00004" });
  assert.deepEqual(res.renumbered, { "DEC-00003": "DEC-00005", "DEC-00004": "DEC-00006" });
  assert.equal(res.dropped.length, 0);
  const codes = res.data.rows.map((r) => r.code);
  assert.deepEqual(codes, ["DEC-00001", "DEC-00002", "DEC-00003", "DEC-00005", "DEC-00006"]);
  assert.equal(new Set(codes).size, codes.length);
  const r = (c) => res.data.rows.find((x) => x.code === c);
  assert.equal(r("DEC-00003").title, "theirs");
  assert.equal(r("DEC-00006").description, "see DEC-00005 and DEC-00001");
  assert.deepEqual(r("DEC-00006").replaces, ["DEC-00005"]);
  assert.deepEqual(r("DEC-00001").blockedBy, ["DEC-00006"]);
  assert.deepEqual(r("DEC-00002").blockedBy, ["DEC-00005"]);
  assert.equal(r("DEC-00002").status, "Blocked");
});

test("rebase: codes kept when free; changes the rule now forbids are dropped and named", () => {
  const base = D.serialize(table([row("DEC-00001"), row("DEC-00002")]));
  const ops = [add("DEC-00003"), status("DEC-00001", "Proposed"), status("DEC-00002", "Proposed")];
  const remote = D.serialize(table([row("DEC-00001", { status: "Decided" }), row("DEC-00002")]));
  assert.equal(D.replay(base, ops).dropped.length, 0);
  const res = D.rebase(remote, ops, { max: 0 });
  assert.deepEqual(res.renumbered, {});
  assert.equal(res.dropped.length, 1);
  assert.equal(res.dropped[0].op.code, "DEC-00001");
  assert.match(res.dropped[0].error, /Decided/);
  assert.equal(res.data.rows.length, 3);
  assert.equal(res.data.rows[1].status, "Proposed");
  assert.equal(res.ops.length, 2);
});

test("describe and labels for the save dialog", () => {
  const ops = [add("DEC-00003"), add("DEC-00004"), status("DEC-00001", "Decided"), { op: "move", code: "DEC-00001", area: "A", topic: "t2" }];
  assert.equal(D.describe(ops), "2 decisions added, 1 status changed, 1 decision moved");
  assert.equal(D.opLabel(ops[2]), "DEC-00001 to Decided");
});

test("codesIn finds each code once", () => {
  assert.deepEqual(D.codesIn("a DEC-00001, DEC-00002 and DEC-00001; DEC-1 no"), ["DEC-00001", "DEC-00002"]);
});

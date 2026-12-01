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
  assert.throws(() => D.apply(d, status("DEC-00001", "Blocked", { blockedBy: ["DEC-00001"] })), /block itself/);
  assert.throws(() => D.apply(d, status("DEC-00001", "Blocked", { blockedBy: ["DEC-00099"] })), /DEC-00099 is not a row/);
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

test("to Blocked: every code exists and none is the row itself; links op the same", () => {
  const d = table([row("DEC-00001"), row("DEC-00002")]);
  assert.throws(() => D.apply(d, status("DEC-00001", "Blocked", { blockedBy: ["DEC-00002", "DEC-00001"] })), /block itself/);
  assert.throws(() => D.apply(d, status("DEC-00001", "Blocked", { blockedBy: ["DEC-00002", "DEC-00099"] })), /DEC-00099 is not a row/);
  assert.equal(d.rows[0].status, "Undecided");
  assert.throws(() => D.apply(d, { op: "links", code: "DEC-00001", blockedBy: ["DEC-00002", "DEC-00099"] }), /DEC-00099 is not a row/);
  assert.throws(() => D.apply(d, { op: "links", code: "DEC-00001", blockedBy: ["DEC-00001"] }), /block itself/);
  D.apply(d, status("DEC-00001", "Blocked", { blockedBy: ["DEC-00002", "DEC-00050"] }), { exists: (c) => c === "DEC-00050" });
  assert.deepEqual(d.rows[0].blockedBy, ["DEC-00002", "DEC-00050"]);
});

test("parse keeps what it does not understand; serialize writes it back as it was", () => {
  const raw = {
    codeRepo: 7,
    areas: [{ name: "A", topics: ["t1"], color: "red" }, "odd area"],
    rows: [
      row("DEC-00001"),
      "not a row",
      42,
      { code: "DEC-00002", title: "Other writer", replaces: "DEC-00001", review: { url: "x" }, extra: [1, { a: 2 }] },
      { code: "DEC-00003", title: "Fields missing", status: "Proposed", note: "kept" }
    ],
    meta: { v: 2 }
  };
  const text = JSON.stringify(raw);
  const d = D.parse(text);
  const out = D.serialize(d);
  assert.deepEqual(JSON.parse(out), raw);
  assert.equal(D.serialize(D.parse(out)), out);
  assert.ok(out.includes("\n    \"not a row\",\n    42,\n"));
  assert.deepEqual(D.views(d).map((r) => r.code), ["DEC-00001", "DEC-00003"]);
  assert.deepEqual(D.unreadable(d), ["not a row", 42, raw.rows[3]]);
  const v = D.views(d)[1];
  assert.deepEqual([v.replaces, v.review, v.codeState, v.note], [[], "", "not checked", "kept"]);
  assert.throws(() => D.apply(d, status("DEC-00002", "Proposed")), /unreadable row/);
  assert.throws(() => D.apply(d, add("DEC-00002")), /used already/);
  assert.equal(D.nextCode([d]), "DEC-00004");
  D.apply(d, status("DEC-00003", "Need Decision"));
  D.apply(d, add("DEC-00004", { area: "A", topic: "t2" }));
  const after = JSON.parse(D.serialize(d));
  assert.deepEqual(after.rows.slice(0, 4), raw.rows.slice(0, 4));
  assert.deepEqual(after.rows[4], { code: "DEC-00003", title: "Fields missing", status: "Need Decision", note: "kept", at: AT, by: "me" });
  assert.deepEqual(after.areas, [{ name: "A", topics: ["t1", "t2"], color: "red" }, "odd area"]);
  assert.equal(after.codeRepo, 7);
  assert.deepEqual(after.meta, { v: 2 });
  assert.throws(() => D.parse("{\"rows\": {}}"), /rows/);
  assert.throws(() => D.parse("[1]"), /not a JSON object/);
});

test("rebase: a save that went in is skipped as a block, by the mark of the save", () => {
  const base = D.serialize(table([row("DEC-00001"), row("DEC-00002"), row("DEC-00003")]));
  const ops = [
    add("DEC-00004", { title: "mine" }),
    { op: "links", code: "DEC-00002", review: "docs/x.md" },
    status("DEC-00001", "Proposed"),
    status("DEC-00001", "Decided"),
    { op: "move", code: "DEC-00003", area: "A", topic: "t2" }
  ];
  const saved = D.replay(base, ops);
  assert.equal(saved.dropped.length, 0);
  const again = D.rebase(saved.text, ops, { max: 0, changed: true, sent: 5, base });
  assert.equal(again.text, saved.text);
  assert.deepEqual(again.renumbered, {});
  assert.deepEqual(again.dropped, []);
  assert.deepEqual(again.ops, []);
  assert.equal(again.skipped, 5);
  const theirs = JSON.parse(saved.text);
  theirs.rows[1].review = "docs/other.md";
  const later = D.rebase(JSON.stringify(theirs), ops.concat([status("DEC-00002", "Proposed")]), { max: 0, changed: true, sent: 5, base });
  assert.equal(later.dropped.length, 0);
  assert.deepEqual(later.ops.map(D.opLabel), ["DEC-00002 to Proposed"]);
  assert.equal(later.data.rows[1].review, "docs/other.md");
  assert.equal(later.data.rows.length, 4);
  // no mark: nothing is guessed, every op is applied (the add gets a new code, as the row of another person)
  const noMark = D.rebase(saved.text, ops, { max: 0, changed: true });
  assert.equal(noMark.skipped, 0);
  assert.deepEqual(noMark.renumbered, { "DEC-00004": "DEC-00005" });
});

test("rebase: a same title of another person does not make the save landed", () => {
  const base = D.serialize(table([row("DEC-00001", { review: "r" })]));
  const remote = D.serialize(table([row("DEC-00001", { review: "r" }), row("DEC-00002", { title: "New DEC-00002", by: "other" })]));
  const res = D.rebase(remote, [add("DEC-00002"), { op: "links", code: "DEC-00001", review: "r" }, { op: "move", code: "DEC-00001", area: "A", topic: "t1" }], { max: 0, changed: true, sent: 3, base });
  assert.equal(res.skipped, 0);
  assert.deepEqual(res.renumbered, { "DEC-00002": "DEC-00003" });
  assert.deepEqual(res.data.rows.map((r) => r.code), ["DEC-00001", "DEC-00002", "DEC-00003"]);
});

const TWO = [{ name: "A", topics: ["t1", "t2"] }, { name: "B", topics: ["u"] }];
const moveOp = (code, area, topic) => ({ op: "move", code, area, topic });
const rb = (text, ops, o) => D.rebase(text, ops, Object.assign({ max: 0 }, o));

test("rebase A: an undo is kept on an unchanged base, also with a stale mark", () => {
  const base = D.serialize(table([row("DEC-00001"), row("DEC-00005")], TWO));
  const moves = [moveOp("DEC-00005", "B", "u"), moveOp("DEC-00005", "A", "t1")];
  [{}, { changed: false, sent: 2 }, { changed: true }].forEach((o) => {
    const res = rb(base, moves, o);
    assert.equal(res.skipped, 0);
    assert.equal(res.ops.length, 2);
    assert.equal(res.data.rows[1].area, "A");
  });
  const links = [{ op: "links", code: "DEC-00005", blockedBy: ["DEC-00001"] }, { op: "links", code: "DEC-00005", blockedBy: [] }];
  const res = rb(base, links, { changed: false, sent: 2 });
  assert.equal(res.ops.length, 2);
  assert.deepEqual(res.data.rows[1].blockedBy, []);
});

test("rebase C: same minute, an op that matches the base does not drop the ops before it", () => {
  const at = "2026-12-01 14:03";
  const base = D.serialize(table([row("DEC-00010", { status: "Review", review: "x", at, by: "me" }), row("DEC-00020")], TWO));
  const ops = [moveOp("DEC-00020", "B", "u"), status("DEC-00010", "Proposed", { at }), status("DEC-00010", "Review", { at, review: "x" })];
  const res = rb(base, ops);
  assert.equal(res.skipped, 0);
  assert.equal(res.ops.length, 3);
  assert.equal(res.data.rows[1].area, "B");
  assert.equal(res.data.rows[0].status, "Review");
});

test("rebase D: a save that went in, then another person moves the row: their move stays", () => {
  const base = D.serialize(table([row("DEC-00010")], TWO));
  const ops = [status("DEC-00010", "Proposed", { at: "2026-12-01 14:03" }), moveOp("DEC-00010", "B", "u")];
  const landed = D.replay(base, ops);
  const theirs = D.parse(landed.text);
  theirs.rows[0].area = "A";
  theirs.rows[0].topic = "t1";
  const res = rb(D.serialize(theirs), ops, { changed: true, sent: 2, base });
  assert.equal(res.skipped, 2);
  assert.deepEqual(res.ops, []);
  assert.equal(res.data.rows[0].area, "A");
  assert.equal(res.data.rows[0].status, "Proposed");
});

test("rebase: a landed save with later unsent ops keeps the later ops, no duplicate row", () => {
  const base = D.serialize(table([row("DEC-00001"), row("DEC-00002"), row("DEC-00003")]));
  const sent = [add("DEC-00004", { title: "mine" }), status("DEC-00001", "Proposed")];
  const later = [moveOp("DEC-00003", "A", "t1"), status("DEC-00002", "Proposed")];
  const fresh = D.replay(base, sent).text;
  const res = rb(fresh, sent.concat(later), { changed: true, sent: 2, base });
  assert.equal(res.skipped, 2);
  assert.deepEqual(res.ops.map(D.opLabel), later.map(D.opLabel));
  assert.deepEqual(res.data.rows.map((r) => r.code), ["DEC-00001", "DEC-00002", "DEC-00003", "DEC-00004"]);
  assert.deepEqual(res.renumbered, {});
  assert.equal(res.data.rows[1].status, "Proposed");
});

test("rebase: a save that did not go in: every op is applied, the add of a taken code is renumbered", () => {
  const base = D.serialize(table([row("DEC-00001"), row("DEC-00002")]));
  const ops = [add("DEC-00003", { title: "mine" }), status("DEC-00001", "Proposed")];
  const fresh = D.serialize(table([row("DEC-00001"), row("DEC-00002", { title: "other title" }), row("DEC-00003", { title: "theirs" })]));
  const res = rb(fresh, ops, { changed: true, sent: 2, base });
  assert.equal(res.skipped, 0);
  assert.deepEqual(res.renumbered, { "DEC-00003": "DEC-00004" });
  assert.deepEqual(res.data.rows.map((r) => r.title), ["Row DEC-00001", "other title", "theirs", "mine"]);
  assert.equal(res.data.rows[0].status, "Proposed");
});

test("rebase: a sent prefix of links and move only: landed when the rows equal base + ops", () => {
  const base = D.serialize(table([row("DEC-00001"), row("DEC-00002")], TWO));
  const sent = [moveOp("DEC-00001", "B", "u"), { op: "links", code: "DEC-00002", review: "docs/x.md" }];
  const later = [{ op: "links", code: "DEC-00001", review: "r" }];
  const fresh = D.replay(base, sent).text;
  const res = rb(fresh, sent.concat(later), { changed: true, sent: 2, base });
  assert.equal(res.skipped, 2);
  assert.deepEqual(res.ops, later);
  assert.equal(res.data.rows[0].area, "B");
  assert.equal(res.data.rows[0].review, "r");
  // another person changed the row after the save: the rows differ from base + ops, so the save counts as not landed
  const theirs = D.parse(fresh);
  theirs.rows[1].title = "renamed";
  const res2 = rb(D.serialize(theirs), sent.concat(later), { changed: true, sent: 2, base });
  assert.equal(res2.skipped, 0);
  assert.equal(res2.ops.length, 3);
});

test("rebase: a sent prefix of links and move only: not landed when the fresh rows are the base rows or other values", () => {
  const base = D.serialize(table([row("DEC-00001"), row("DEC-00002")], TWO));
  const sent = [moveOp("DEC-00001", "B", "u"), { op: "links", code: "DEC-00002", review: "docs/x.md" }];
  const unrelated = D.parse(base);
  unrelated.rows[1].title = "other";
  unrelated.rows[1].review = "docs/other.md";
  const res = rb(D.serialize(unrelated), sent, { changed: true, sent: 2, base });
  assert.equal(res.skipped, 0);
  assert.equal(res.data.rows[0].area, "B");
  assert.equal(res.data.rows[1].review, "docs/x.md");
  // no base text: cannot prove it, so not landed
  assert.equal(rb(D.replay(base, sent).text, sent, { changed: true, sent: 2 }).skipped, 0);
});

test("rebase: lost response with no other change: nothing to apply, no duplicate row", () => {
  const base = D.serialize(table([row("DEC-00001")]));
  const ops = [add("DEC-00002", { title: "mine" }), status("DEC-00001", "Proposed"), moveOp("DEC-00001", "A", "t2")];
  const fresh = D.replay(base, ops).text;
  const res = rb(fresh, ops, { changed: true, sent: 3, base });
  assert.equal(res.text, fresh);
  assert.deepEqual(res.ops, []);
  assert.deepEqual(res.renumbered, {});
  assert.equal(res.data.rows.length, 2);
});

test("rebase: the last status of a row is the proof, an add is the proof for its row", () => {
  const at = "2026-12-01 14:03";
  const base = D.serialize(table([row("DEC-00001")]));
  const sent = [add("DEC-00002", { at }), status("DEC-00002", "Proposed", { at }), status("DEC-00001", "Proposed", { at }), status("DEC-00001", "Need Decision", { at })];
  const fresh = D.parse(D.replay(base, sent).text);
  fresh.rows[1].status = "Decided";
  assert.equal(rb(D.serialize(fresh), sent, { changed: true, sent: 4, base }).skipped, 4);
  fresh.rows[0].status = "Proposed";
  assert.equal(rb(D.serialize(fresh), sent, { changed: true, sent: 4, base }).skipped, 0);
});

test("rebase: a code only looks like a code in a description, reason and review: it stays", () => {
  const fresh = D.serialize(table([row("DEC-00001"), row("DEC-00002"), row("DEC-00003"), row("DEC-00004", { title: "theirs" })]));
  const ops = [
    add("DEC-00004", { description: "see DEC-00004, not XDEC-00004 or DEC-000041" }),
    status("DEC-00001", "Removed", { reason: "replaced by DEC-00004 and DEC-000049 or A-DEC-00004" }),
    status("DEC-00002", "Review", { review: "docs/DEC-00004.md and 1DEC-00004" })
  ];
  const res = rb(fresh, ops);
  assert.deepEqual(res.renumbered, { "DEC-00004": "DEC-00005" });
  assert.equal(res.data.rows[4].description, "see DEC-00005, not XDEC-00004 or DEC-000041");
  assert.equal(res.data.rows[0].reason, "replaced by DEC-00005 and DEC-000049 or A-DEC-00004");
  assert.equal(res.data.rows[1].review, "docs/DEC-00005.md and 1DEC-00004");
});

test("rebaseAll: one code sequence for all games", () => {
  const A = D.serialize(table(Array.from({ length: 10 }, (x, i) => row(D.formatCode(i + 1)))));
  const B0 = D.serialize(table([], [{ name: "B", topics: ["b"] }]));
  const B1 = D.serialize(table([row("DEC-00011", { area: "B", topic: "b", title: "theirs 11" }), row("DEC-00012", { area: "B", topic: "b", title: "theirs 12" })], [{ name: "B", topics: ["b"] }]));
  // (a) game A unchanged, game B got DEC-00011 and DEC-00012 from another person
  const opsA = [add("DEC-00011"), add("DEC-00012", { description: "after DEC-00011" })];
  let res = D.rebaseAll([{ path: "a", text: A, ops: opsA }, { path: "b", text: B1, ops: null }]);
  assert.deepEqual(res.renumbered, { "DEC-00011": "DEC-00013", "DEC-00012": "DEC-00014" });
  assert.deepEqual(res.files.map((f) => f.path), ["a"]);
  assert.deepEqual(res.files[0].data.rows.slice(10).map((r) => r.code + " " + r.description), ["DEC-00013 ", "DEC-00014 after DEC-00013"]);
  // (b) both games have drafts: game B's draft rows count, not only its saved rows
  const opsB = [add("DEC-00013", { area: "B", topic: "b" }), add("DEC-00014", { area: "B", topic: "b" })];
  res = D.rebaseAll([{ path: "a", text: A, ops: opsA }, { path: "b", text: B1, ops: opsB }]);
  const codes = [].concat(...res.files.map((f) => f.data.rows.map((r) => r.code)));
  assert.equal(new Set(codes).size, codes.length);
  assert.deepEqual(res.files[1].data.rows.map((r) => r.code), ["DEC-00011", "DEC-00012", "DEC-00013", "DEC-00014"]);
  assert.deepEqual(res.files[0].data.rows.slice(10).map((r) => r.code), ["DEC-00015", "DEC-00016"]);
  // (c) a renumbered code of game B follows in game A's blockedBy and review
  const opsB2 = [add("DEC-00011", { area: "B", topic: "b" })];
  const opsA2 = [status("DEC-00001", "Blocked", { blockedBy: ["DEC-00011"] }), { op: "links", code: "DEC-00002", review: "see DEC-00011" }];
  res = D.rebaseAll([{ path: "a", text: A, ops: opsA2 }, { path: "b", text: B1, ops: opsB2 }]);
  assert.deepEqual(res.renumbered, { "DEC-00011": "DEC-00013" });
  assert.deepEqual(res.files[0].dropped, []);
  assert.deepEqual(res.files[0].data.rows[0].blockedBy, ["DEC-00013"]);
  assert.equal(res.files[0].data.rows[1].review, "see DEC-00013");
  // codes kept when free and above all saved codes
  res = D.rebaseAll([{ path: "a", text: A, ops: [add("DEC-00011")] }, { path: "b", text: B0, ops: [add("DEC-00012", { area: "B", topic: "b" })] }]);
  assert.deepEqual(res.renumbered, {});
  assert.deepEqual(res.files.map((f) => f.data.rows[f.data.rows.length - 1].code), ["DEC-00011", "DEC-00012"]);
});

test("renumberText leaves a string that only looks like a code", () => {
  const map = { "DEC-00004": "DEC-00009", "DEC-00005": "DEC-00010" };
  assert.equal(D.renumberText("DEC-000051 XDEC-00004 A-DEC-00004 1DEC-00004", map), "DEC-000051 XDEC-00004 A-DEC-00004 1DEC-00004");
  assert.equal(D.renumberText("DEC-00004,DEC-00005 (DEC-00004), DEC-00005.\nDEC-00004", map), "DEC-00009,DEC-00010 (DEC-00009), DEC-00010.\nDEC-00009");
});

test("rebaseAll: a file that does not parse is an error of that file only; its codes stay taken", () => {
  const A = D.serialize(table([row("DEC-00001")]));
  const res = D.rebaseAll([{ path: "bad", text: "{ \"rows\": [ {\"code\":\"DEC-00002\"} ", ops: [add("DEC-00003")] }, { path: "a", text: A, ops: [add("DEC-00002")] }]);
  assert.ok(res.files[0].error);
  assert.deepEqual(res.files[1].renumbered, { "DEC-00002": "DEC-00004" });
  assert.throws(() => D.rebase("not json", []));
});

test("renumberText swaps each code of the map", () => {
  assert.equal(D.renumberText("DEC-00011 and DEC-00012, DEC-00011", { "DEC-00011": "DEC-00013" }), "DEC-00013 and DEC-00012, DEC-00013");
});

test("an area with no topics is flat: add and move take an empty topic, an area with topics does not", () => {
  const d = table([row("DEC-00001", { area: "F", topic: "" }), row("DEC-00002", { area: "F", topic: "" }), row("DEC-00003")], [{ name: "A", topics: ["t1"] }, { name: "F", topics: [] }]);
  const s = D.sections(d);
  assert.equal(s[1].flat, true);
  assert.equal(s[0].flat, false);
  assert.deepEqual(s[1].topics.map((t) => t.topic), [""]);
  assert.deepEqual(s[1].topics[0].rows.map((r) => r.code), ["DEC-00001", "DEC-00002"]);
  D.apply(d, add("DEC-00004", { area: "F", topic: "" }));
  assert.equal(d.rows[3].topic, "");
  assert.deepEqual(d.areas.find((a) => a.name === "F").topics, []);
  D.apply(d, { op: "move", code: "DEC-00003", area: "F", topic: "" });
  assert.equal(d.rows[2].area, "F");
  assert.throws(() => D.apply(d, add("DEC-00005", { area: "A", topic: "" })), /area and a topic/);
  assert.throws(() => D.apply(d, add("DEC-00005", { area: "New", topic: "" })), /area and a topic/);
  assert.throws(() => D.apply(d, { op: "move", code: "DEC-00004", area: "A", topic: "" }), /area and a topic/);
  d.rows.push(row("DEC-00009", { area: "F", topic: "odd" }));
  assert.equal(D.sections(d)[1].flat, false);
});

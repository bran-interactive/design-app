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

const TWO = [{ name: "A", topics: ["t1", "t2"] }, { name: "B", topics: ["u"] }];
const moveOp = (code, area, topic) => ({ op: "move", code, area, topic });
const rb = (text, ops, o) => D.rebase(text, ops, Object.assign({ max: 0 }, o));

test("rebase A: an undo is kept: every op given is applied", () => {
  const base = D.serialize(table([row("DEC-00001"), row("DEC-00005")], TWO));
  const moves = [moveOp("DEC-00005", "B", "u"), moveOp("DEC-00005", "A", "t1")];
  const res = rb(base, moves);
  assert.equal(res.ops.length, 2);
  assert.equal(res.data.rows[1].area, "A");
  const links = [{ op: "links", code: "DEC-00005", blockedBy: ["DEC-00001"] }, { op: "links", code: "DEC-00005", blockedBy: [] }];
  const res2 = rb(base, links);
  assert.equal(res2.ops.length, 2);
  assert.deepEqual(res2.data.rows[1].blockedBy, []);
});

test("rebase C: same minute, an op that matches the base does not drop the ops before it", () => {
  const at = "2026-12-01 14:03";
  const base = D.serialize(table([row("DEC-00010", { status: "Review", review: "x", at, by: "me" }), row("DEC-00020")], TWO));
  const ops = [moveOp("DEC-00020", "B", "u"), status("DEC-00010", "Proposed", { at }), status("DEC-00010", "Review", { at, review: "x" })];
  const res = rb(base, ops);
  assert.equal(res.ops.length, 3);
  assert.equal(res.data.rows[1].area, "B");
  assert.equal(res.data.rows[0].status, "Review");
});

test("rebase: every op is applied, the add of a taken code is renumbered", () => {
  const ops = [add("DEC-00003", { title: "mine" }), status("DEC-00001", "Proposed")];
  const fresh = D.serialize(table([row("DEC-00001"), row("DEC-00002", { title: "other title" }), row("DEC-00003", { title: "theirs" })]));
  const res = rb(fresh, ops);
  assert.deepEqual(res.renumbered, { "DEC-00003": "DEC-00004" });
  assert.deepEqual(res.data.rows.map((r) => r.title), ["Row DEC-00001", "other title", "theirs", "mine"]);
  assert.equal(res.data.rows[0].status, "Proposed");
});

// A save whose answer was lost: the app settles the mark with what GitHub says, then rebases what is left on the fresh files.
// files: { path: ops sent }, a copy as the browser stores it.
const MARK = (files) => ({ sha: "c1", parent: "c0", files: JSON.parse(JSON.stringify(files)) });
function resume(mark, head, compare, drafts, fresh) {
  const s = D.settle(mark, head, compare, drafts);
  if (s.verdict !== "landed" && s.verdict !== "not landed") return s;
  const res = D.rebaseAll(Object.keys(fresh).map((p) => ({ path: p, text: fresh[p], ops: s.ops[p] || null })));
  s.files = {};
  res.files.forEach((f) => { s.files[f.path] = f; });
  return s;
}
const T = (at) => "2026-12-01 " + at;
const base2 = D.serialize(table([row("DEC-00001", { title: "X" }), row("DEC-00002", { title: "Y", replaces: ["DEC-00001"] })]));
const codes = (text) => D.parse(text).rows.map((r) => r.code);

test("settle: verdict from the head and the compare, exactly", () => {
  const m = MARK({ g: [status("DEC-00001", "Proposed")] });
  const v = (head, compare) => D.settle(m, head, compare, {}).verdict;
  assert.equal(v("c1"), "landed");
  assert.equal(v("c0"), "resend");
  assert.equal(v("c7", "ahead"), "landed");
  assert.equal(v("c7", "identical"), "landed");
  assert.equal(v("c7", "diverged"), "not landed");
  assert.equal(v("c7", "behind"), "undecided");
  assert.equal(v("c7", new Error("500")), "undecided");
  assert.equal(v("c7", undefined), "undecided");
  assert.equal(v(new Error("head read failed")), "undecided");
});

test("settle P1: own add, then own status on the new row, landed, answer lost: no second row", () => {
  const ops = [add("DEC-00003", { at: T("10:00") }), status("DEC-00003", "Proposed", { at: T("10:01") })];
  const commit = D.replay(base2, ops).text;
  const r = resume(MARK({ g: ops }), "c1", undefined, { g: ops }, { g: commit });
  assert.equal(r.verdict, "landed");
  assert.deepEqual(r.ops.g, []);
  assert.equal(r.files.g.text, commit);
  assert.deepEqual(codes(r.files.g.text), ["DEC-00001", "DEC-00002", "DEC-00003"]);
});

test("settle P2: landed, then another person sets the row to Review: their Review stays, no second row", () => {
  const ops = [add("DEC-00003", { at: T("10:00") }), status("DEC-00001", "Proposed", { at: T("10:00") })];
  const fresh = D.replay(D.replay(base2, ops).text, [status("DEC-00001", "Review", { at: T("10:05"), by: "other", review: "http://r" })]).text;
  const r = resume(MARK({ g: ops }), "c2", "ahead", { g: ops }, { g: fresh });
  assert.equal(r.verdict, "landed");
  assert.equal(r.files.g.text, fresh);
  assert.equal(D.parse(r.files.g.text).rows[0].status, "Review");
  assert.equal(D.parse(r.files.g.text).rows[0].by, "other");
  assert.deepEqual(codes(r.files.g.text), ["DEC-00001", "DEC-00002", "DEC-00003"]);
});

test("settle P3: one commit, two games: one verdict for both", () => {
  const base3 = D.serialize(table([row("DEC-00010")], [{ name: "A", topics: ["t1"] }]));
  const o1 = [add("DEC-00011", { at: T("10:00") }), status("DEC-00011", "Proposed", { at: T("10:01") })];
  const o2 = [add("DEC-00012", { at: T("10:00") })];
  const fresh = { g1: D.replay(base2, o1, { taken: (c) => c === "DEC-00012" }).text, g2: D.replay(base3, o2).text };
  const mark = MARK({ g1: o1, g2: o2 });
  const r = resume(mark, "c1", undefined, { g1: o1, g2: o2 }, fresh);
  assert.equal(r.verdict, "landed");
  assert.deepEqual([r.ops.g1, r.ops.g2], [[], []]);
  assert.deepEqual([r.files.g1.text, r.files.g2.text], [fresh.g1, fresh.g2]);
  assert.deepEqual(r.files.g1.renumbered, {});
  assert.deepEqual(r.files.g2.renumbered, {});
  // not landed: both files keep all their ops, on the files without the commit
  const n = resume(mark, "c9", "diverged", { g1: o1, g2: o2 }, { g1: base2, g2: base3 });
  assert.equal(n.verdict, "not landed");
  assert.deepEqual([n.ops.g1.length, n.ops.g2.length], [2, 1]);
  assert.deepEqual([codes(n.files.g1.text), codes(n.files.g2.text)], [["DEC-00001", "DEC-00002", "DEC-00011"], ["DEC-00010", "DEC-00012"]]);
});

test("settle P4: not landed, ops that match an earlier saved state: no op is lost", () => {
  // An earlier save set X to Proposed at 10:00. The new draft: X to Review (with a link), then X back to Proposed, same minute.
  const b2 = D.replay(base2, [status("DEC-00001", "Proposed", { at: T("10:00") })]).text;
  const ops = [status("DEC-00001", "Review", { at: T("10:00"), review: "http://link" }), status("DEC-00001", "Proposed", { at: T("10:00") })];
  const fresh = D.replay(b2, [status("DEC-00002", "Proposed", { at: T("10:02"), by: "other" })]).text;
  const r = resume(MARK({ g: ops }), "c2", "diverged", { g: ops }, { g: fresh });
  assert.equal(r.verdict, "not landed");
  assert.equal(r.files.g.ops.length, 2);
  const x = D.parse(r.files.g.text).rows[0];
  assert.deepEqual([x.status, x.review], ["Proposed", "http://link"]);
  assert.equal(D.parse(r.files.g.text).rows[1].status, "Proposed");
});

test("settle: landed with later unsent ops: only the later ops go on the fresh file", () => {
  const sent = [add("DEC-00003", { title: "mine" }), status("DEC-00001", "Proposed")];
  const later = [moveOp("DEC-00003", "A", "t2"), status("DEC-00002", "Proposed")];
  const commit = D.replay(base2, sent).text;
  const r = resume(MARK({ g: sent }), "c1", undefined, { g: sent.concat(later) }, { g: commit });
  assert.deepEqual(r.ops.g.map(D.opLabel), later.map(D.opLabel));
  assert.deepEqual(r.files.g.dropped, []);
  assert.deepEqual(r.files.g.renumbered, {});
  assert.deepEqual(codes(r.files.g.text), ["DEC-00001", "DEC-00002", "DEC-00003"]);
  assert.deepEqual(D.parse(r.files.g.text).rows.map((x) => x.status), ["Proposed", "Proposed", "Undecided"]);
  assert.equal(D.parse(r.files.g.text).rows[2].topic, "t2");
});

test("settle: not landed: every op stays and is applied, the taken code is renumbered", () => {
  const ops = [add("DEC-00003", { title: "mine" }), status("DEC-00001", "Proposed")];
  const fresh = D.replay(base2, [add("DEC-00003", { title: "theirs", by: "other" })]).text;
  const r = resume(MARK({ g: ops }), "c2", "diverged", { g: ops }, { g: fresh });
  assert.equal(r.ops.g, ops);
  assert.deepEqual(r.files.g.renumbered, { "DEC-00003": "DEC-00004" });
  assert.deepEqual(D.parse(r.files.g.text).rows.map((x) => x.title), ["X", "Y", "theirs", "mine"]);
});

test("settle: the branch still at the parent (or a stale read): resend the same commit, then landed", () => {
  const ops = [add("DEC-00003"), status("DEC-00001", "Proposed")];
  const later = [status("DEC-00002", "Proposed")];
  const mark = MARK({ g: ops });
  const first = D.settle(mark, "c0", undefined, { g: ops.concat(later) });
  assert.equal(first.verdict, "resend");
  assert.equal(first.ops.g.length, 3);
  // the app moves the branch to mark.sha; GitHub says yes: the head is mark.sha
  const r = resume(mark, "c1", undefined, { g: ops.concat(later) }, { g: D.replay(base2, ops).text });
  assert.equal(r.verdict, "landed");
  assert.deepEqual(r.ops.g, later);
  assert.deepEqual(codes(r.files.g.text), ["DEC-00001", "DEC-00002", "DEC-00003"]);
});

test("settle: a failed compare or head read: undecided, nothing changes", () => {
  const ops = [add("DEC-00003"), status("DEC-00001", "Proposed")];
  const drafts = { g: ops };
  [D.settle(MARK({ g: ops }), "c5", new Error("500"), drafts), D.settle(MARK({ g: ops }), new Error("offline"), undefined, drafts)].forEach((s) => {
    assert.equal(s.verdict, "undecided");
    assert.equal(s.ops.g, ops);
    assert.equal(ops.length, 2);
  });
});

test("settle: a file of the mark with no draft any more, and a draft that is not in the mark", () => {
  const other = [status("DEC-00002", "Proposed")];
  const s = D.settle(MARK({ g: [add("DEC-00003"), status("DEC-00001", "Proposed")], gone: [add("DEC-00004")] }), "c1", undefined, { h: other });
  assert.equal(s.verdict, "landed");
  assert.deepEqual(Object.keys(s.ops), ["h"]);
  assert.equal(s.ops.h.length, 1);
});

test("settle: ops added after the mark stay in each verdict", () => {
  const sent = [add("DEC-00003"), add("DEC-00004")];
  const later = [status("DEC-00003", "Proposed"), moveOp("DEC-00004", "A", "t2")];
  const drafts = { g: sent.concat(later) };
  const m = MARK({ g: sent });
  assert.deepEqual(D.settle(m, "c1", undefined, drafts).ops.g, later);
  assert.deepEqual(D.settle(m, "c3", "ahead", drafts).ops.g, later);
  assert.equal(D.settle(m, "c3", "diverged", drafts).ops.g.length, 4);
  assert.equal(D.settle(m, "c0", undefined, drafts).ops.g.length, 4);
  assert.equal(D.settle(m, "c3", new Error("x"), drafts).ops.g.length, 4);
});

test("settle: behind is a stale read of the ref, not proof: undecided, no op replayed, no second row", () => {
  // Another person committed h1 on h0; the save c1 on h1 went in, its answer was lost; the next head read is the stale h0.
  const ops = [add("DEC-00003", { title: "mine" }), status("DEC-00003", "Proposed")];
  const commit = D.replay(base2, ops).text;
  const mark = { sha: "c1", parent: "h1", files: JSON.parse(JSON.stringify({ g: ops })) };
  const stale = D.settle(mark, "h0", "behind", { g: ops });
  assert.equal(stale.verdict, "undecided");
  assert.equal(stale.ops.g, ops);
  // Replayed on the commit, the ops would add the row a second time.
  assert.deepEqual(codes(D.rebase(commit, ops, { max: 0 }).text), ["DEC-00001", "DEC-00002", "DEC-00003", "DEC-00004"]);
  // The next good read settles it: landed, one row.
  const r = resume(mark, "c1", undefined, { g: ops }, { g: commit });
  assert.equal(r.verdict, "landed");
  assert.deepEqual(r.ops.g, []);
  assert.deepEqual(codes(r.files.g.text), ["DEC-00001", "DEC-00002", "DEC-00003"]);
});

test("settle: landed, the draft was discarded and made again: none of its ops is dropped", () => {
  const sent = [add("DEC-00003", { title: "mine" }), status("DEC-00003", "Proposed")];
  const commit = D.replay(base2, sent).text;
  const mark = MARK({ g: sent });
  // A new op after the discard: it stays and is saved.
  const later = [status("DEC-00002", "Need Decision")];
  const r = resume(mark, "c1", undefined, { g: later }, { g: commit });
  assert.equal(r.verdict, "landed");
  assert.deepEqual(r.ops.g, later);
  assert.deepEqual(D.parse(r.files.g.text).rows.map((x) => x.status), ["Undecided", "Need Decision", "Proposed"]);
  // Other first ops, as many as were sent or more: none dropped.
  const other = [status("DEC-00001", "Proposed"), status("DEC-00002", "Proposed"), moveOp("DEC-00002", "A", "t2")];
  assert.equal(D.settle(mark, "c1", undefined, { g: other }).ops.g, other);
  // The same row added again by hand: the person's new action, a new row with a new code.
  const again = [add("DEC-00003", { title: "mine again" })];
  const r2 = resume(mark, "c1", undefined, { g: again }, { g: commit });
  assert.deepEqual(codes(r2.files.g.text), ["DEC-00001", "DEC-00002", "DEC-00003", "DEC-00004"]);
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
  // title starts with the query, then all words in the title, then words found in the description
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

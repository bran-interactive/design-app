const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const E = require("./evidence.js");

const rows = [{ code: "DEC-00001", title: "Door", description: "A door.", status: "Decided" }, { code: "DEC-00002", status: "Undecided" }];
const decisions = JSON.stringify({ rows }) + "\r\n";
const id = "DEC-00001/arrival";
const claim = { id, text: "The door opens on arrival." };
const text = JSON.stringify({ schema: 1, claims: [claim, { id: "DEC-00001/exit", text: "The door closes on exit." }] });
const values = 'window.WORKBENCH_VALUES = [\r\n{"name":"height","kind":"number","value":3,"dec":"DEC-00001"},\r\n];\r\n';
const source = { rows: [{ id: "DEC-00001", title: "Door", description: "A door." }], claims: JSON.parse(text).claims, values: [] };
const digest = crypto.createHash("sha256").update(JSON.stringify(source)).digest("hex");
const passed = { name: "Door.Opens", status: "passed" };
const result = { id, status: "passed", gate: "pr", level: "state", tests: [passed] };
const report = { schema: 1, dirty: false, designInputsSha256: digest, gameCommit: "b".repeat(40), designCommit: "a".repeat(40), claims: [result] };
const inspect = (patch) => E.inspect(source, JSON.stringify({ ...report, ...patch }), digest);
const load = (change = {}) => E.load(decisions, (name) =>
  ({ "claims.json": text, "evidence.json": JSON.stringify(report), "workbench/values.js": values, ...change })[name]);

test("the browser reads optional inputs and maps a partial report to individual claims", async () => {
  assert.equal(await E.load(decisions, () => null), null);
  const empty = await load({ "workbench/values.js": null, "evidence.json": null });
  assert.equal(empty.report, null);
  assert.equal(empty.count, 2);
  const state = await load();
  assert.equal(state.stale, false);
  const list = state.rows.get("DEC-00001");
  assert.deepEqual(list[0].result, result);
  assert.equal(list[1].result, undefined);
  assert.deepEqual(E.inputs(rows, text + "\r\n", values), source);
});

test("a changed input or a dirty game hides all former passing results", async () => {
  for (const state of [await load({ "claims.json": text.replace("opens", "closes") }), inspect({ dirty: true })]) {
    assert.equal(state.stale, true);
    assert.equal(state.rows.get("DEC-00001")[0].result, undefined);
  }
});

test("no skipped, absent or failed test can give a pass", () => {
  for (const [status, tests] of [["missing", []], ...["skipped", "failed", "missing"].map((s) => [s, [passed, { name: "Door.Next", status: s }]])]) {
    assert.throws(() => inspect({ claims: [{ ...result, tests }] }), /disagree/);
    assert.equal(inspect({ claims: [{ ...result, status, tests }] }).report.claims[0].status, status);
  }
});

test("reject malformed evidence, unknown references and duplicate claims", () => {
  for (const patch of [{ schema: 2 }, { dirty: undefined }, { dirty: "no" }, { designCommit: "abc" }, { gameCommit: "" }, { designInputsSha256: "xyz" },
    { claims: [result, result] }, ...[{ id: "DEC-00001/other" }, { level: "guess" }, { gate: "anything" },
      { tests: [{ name: "Test", status: "unknown" }] }].map((extra) => ({ claims: [{ ...result, ...extra }] }))])
    assert.throws(() => inspect(patch));
  for (const claims of [[claim, claim], [{ ...claim, text: "" }], [{ ...claim, id: "DEC-00002/arrival" }], [{ ...claim, id: "wrong" }]])
    assert.throws(() => E.inputs(rows, JSON.stringify({ schema: 1, claims })));
});

test("approved names require exactly one valid value tied to a Decided row", () => {
  const approved = JSON.stringify({ schema: 1, claims: [claim], approvedValues: ["height"] });
  assert.deepEqual(E.inputs(rows, approved, values), { ...source, claims: [claim], values: [{ name: "height", value: 3, dec: "DEC-00001" }] });
  for (const changed of ["", values.replace("height", "width"), values.replace("number", "switch"), values.replace("00001", "00002")])
    assert.throws(() => E.inputs(rows, approved, changed));
});

test("freshness includes approved text and values, excludes unrelated rows, ratings and proposals", () => {
  const extra = [{ ...rows[0], codeScore: 10 }, { ...rows[1], title: "New topic" }];
  const reordered = JSON.stringify({ schema: 1, claims: source.claims.slice().reverse() });
  assert.deepEqual(E.inputs(extra, reordered, values.replace("3", "7")), source);
  assert.notDeepEqual(E.inputs([{ ...rows[0], title: "Exit" }], text, values), source);
  const approved = JSON.stringify({ schema: 1, claims: [], approvedValues: ["height"] });
  assert.notDeepEqual(E.inputs(rows, approved, values), E.inputs(rows, approved, values.replace("3", "7")));
});

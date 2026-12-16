const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const GitHub = require("./github.js");
const Save = require("./save.js");

// A fake GitHub of one branch. The contents API reads and writes files; a write with an old sha gets a 409. The git API
// writes a commit of several files; a ref update on a parent that is not the head gets a 422. reads: the reads of the
// branch (a file on main, or the ref). before(n): runs before the n-th write is answered (another person saves in
// between: state.set changes a file and moves the head).
function fakeRepo(files, before) {
  const state = { files: Object.assign({}, files), sha: {}, reads: 0, writes: [], n: 0, others: 0, head: "c0", trees: {}, commits: {} };
  const shaOf = (text) => crypto.createHash("sha1").update(text).digest("hex");
  Object.keys(state.files).forEach((p) => { state.sha[p] = shaOf(state.files[p]); });
  state.set = (p, text) => { state.files[p] = text; state.sha[p] = shaOf(text); state.head = "other" + (++state.others); };
  const json = (status, body) => ({ ok: status < 300, status, statusText: "", json: async () => body });
  global.fetch = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : null;
    const git = /\/repos\/o\/r\/git\/(.+)$/.exec(url);
    if (git) {
      const [, what] = git;
      if (what === "ref/heads/main") { state.reads++; return json(200, { object: { sha: state.head } }); }
      if (what.startsWith("commits/") && init.method === "GET") return json(200, { tree: { sha: "t-" + what.slice(8) } });
      if (what === "trees") { const sha = "tree" + Object.keys(state.trees).length; state.trees[sha] = body; return json(201, { sha }); }
      if (what === "commits") { const sha = "new" + Object.keys(state.commits).length; state.commits[sha] = body; return json(201, { sha }); }
      assert.equal(what, "refs/heads/main");
      if (before) before(state.n++, state);
      const c = state.commits[body.sha];
      if (c.parents[0] !== state.head) return json(422, { message: "Update is not a fast forward" });
      const written = {};
      state.trees[c.tree].tree.forEach((e) => { state.files[e.path] = e.content; state.sha[e.path] = shaOf(e.content); written[e.path] = e.content; });
      state.head = body.sha;
      state.writes.push({ paths: Object.keys(written), message: c.message, files: written });
      return json(200, {});
    }
    const p = decodeURIComponent(/\/repos\/o\/r\/contents\/([^?]+)/.exec(url)[1]);
    if (init.method === "GET") {
      const ref = decodeURIComponent(url.slice(url.indexOf("?ref=") + 5));
      if (ref === "main") state.reads++;
      else assert.equal(ref, state.head, "a read at the head commit");
      if (!(p in state.files)) return json(404, { message: "Not Found" });
      return json(200, { sha: state.sha[p], encoding: "base64", content: Buffer.from(state.files[p]).toString("base64") });
    }
    if (before) before(state.n++, state);
    assert.equal(body.branch, "main");
    if (body.sha !== state.sha[p]) return json(409, { message: p + " does not match " + body.sha });
    const text = Buffer.from(body.content, "base64").toString("utf8");
    state.files[p] = text;
    state.sha[p] = shaOf(text);
    state.writes.push({ path: p, message: body.message, text });
    return json(200, { commit: { sha: "c" + state.writes.length, tree: { sha: "t" + state.writes.length } } });
  };
  return state;
}

const AT = "2026-12-02 10:00";
const rowLine = (code, extra) => "    " + JSON.stringify(Object.assign({ code, title: "Row é " + code, area: "A", topic: "t", status: "Undecided", at: "x", by: "y", replaces: [], blockedBy: [], review: "", reason: "" }, extra));
const decisions = (lines) => "{\n  \"codeRepo\": \"\",\n  \"areas\": [],\n  \"rows\": [\n" + lines.join(",\n") + "\n  ]\n}\n";
const gh = () => new GitHub("t0ken", "o/r", "main");

test("a concurrent claim blocks a replacement on the retry before either file changes", async () => {
  const original = decisions([rowLine("DEC-00001", { status: "Decided", description: "Doors open." }), rowLine("DEC-00002", { replaces: ["DEC-00001"] })]);
  const repo = fakeRepo({ "g/decisions.json": original }, (n, state) => {
    if (n === 0) state.set("g/claims.json", JSON.stringify({ schema: 1, claims: [{ id: "DEC-00001/open", text: "Doors open." }] }));
  });
  await assert.rejects(Save.saveOps(gh(), [{ path: "g/decisions.json", code: "DEC-00002", to: "Decided" }], "me", AT), /claims.json/);
  assert.deepEqual(repo.writes, []);
  assert.equal(repo.files["g/decisions.json"], original);
  await Save.saveOps(gh(), [{ path: "g/decisions.json", code: "DEC-00002", to: "Review", review: "pages/test.md" }], "me", AT);
  assert.equal(repo.writes.length, 1);
});

test("a status change reads the newest files and writes one commit; a row that turns final moves to the archive in it", async () => {
  const repo = fakeRepo({ "g/decisions.json": decisions([rowLine("DEC-00001"), rowLine("DEC-00002", { replaces: ["DEC-00001"] })]) });
  const res = await Save.saveOps(gh(), [{ path: "g/decisions.json", code: "DEC-00002", to: "Decided" }], "me", AT);
  assert.deepEqual(res.head, { commit: "new0", tree: "tree0" });
  assert.equal(repo.head, "new0");
  assert.deepEqual([res.changed, res.moved], [["DEC-00002", "DEC-00001"], ["DEC-00001"]]);
  assert.equal(repo.writes.length, 1);
  assert.deepEqual(repo.writes[0].paths, ["g/decisions.json", "g/archive.json"]);
  assert.equal(repo.writes[0].message, "Save: DEC-00002 Decided\n\n- DEC-00001 Removed: replaced by DEC-00002\n- Moved to g/archive.json: DEC-00001\n");
  assert.deepEqual(JSON.parse(repo.files["g/decisions.json"]).rows.map((r) => [r.code, r.status]), [["DEC-00002", "Decided"]]);
  const old = JSON.parse(repo.files["g/archive.json"]).rows;
  assert.deepEqual([old[0].title, old[0].status, old[0].reason], ["Row é DEC-00001", "Removed", "replaced by DEC-00002"]);
  // An archive that is there grows; nothing moves: only the decisions file.
  await Save.saveOps(gh(), [{ path: "g/decisions.json", code: "DEC-00002", to: "Removed", reason: "gone" }], "me", AT);
  assert.deepEqual(JSON.parse(repo.files["g/archive.json"]).rows.map((r) => r.code), ["DEC-00001", "DEC-00002"]);
  repo.set("g/decisions.json", decisions([rowLine("DEC-00003")]));
  await Save.saveOps(gh(), [{ path: "g/decisions.json", code: "DEC-00003", to: "Review", review: "x" }], "me", AT);
  assert.deepEqual(repo.writes[2].paths, ["g/decisions.json"]);
  assert.equal(repo.writes[2].message, "Save: DEC-00003 Review\n");
});

test("a conflict answer: the save reads again, applies the one change to the new text, and writes", async () => {
  const path = "g/decisions.json";
  const repo = fakeRepo({ [path]: decisions([rowLine("DEC-00001"), rowLine("DEC-00002")]) }, (n, state) => {
    if (n === 0) state.set(path, state.files[path].replace(rowLine("DEC-00001"), rowLine("DEC-00001", { status: "Decided", by: "other" })));
  });
  const res = await Save.saveOps(gh(), [{ path, code: "DEC-00002", to: "Review", review: "pages/x.md" }], "me", AT);
  assert.equal(repo.reads, 2);
  assert.equal(repo.writes.length, 1);
  assert.deepEqual(res.head, { commit: "new1", tree: "tree1" });
  const rows = JSON.parse(repo.files[path]).rows;
  assert.deepEqual([rows[0].status, rows[0].by], ["Decided", "other"]);
  assert.deepEqual([rows[1].status, rows[1].review, rows[1].by, rows[1].at], ["Review", "pages/x.md", "me", AT]);
});

test("a rule that the newer text breaks stops the save with a plain error and no write", async () => {
  const path = "g/decisions.json";
  const repo = fakeRepo({ [path]: decisions([rowLine("DEC-00001")]) }, (n, state) => {
    state.set(path, state.files[path].replace("\"Undecided\"", "\"Decided\""));
  });
  await assert.rejects(Save.saveOps(gh(), [{ path, code: "DEC-00001", to: "Review", review: "x" }], "me", AT), /Decided\. Only a change to Removed/);
  assert.equal(repo.writes.length, 0);
});

test("conflict answers each time: a bounded number of tries, then a plain error", async () => {
  const path = "g/decisions.json";
  const repo = fakeRepo({ [path]: decisions([rowLine("DEC-00001"), rowLine("DEC-00002")]) }, (n, state) => {
    state.set(path, state.files[path].replace(/"by":"[^"]*"/, "\"by\":\"other" + n + "\""));
  });
  await assert.rejects(Save.saveOps(gh(), [{ path, code: "DEC-00002", to: "Decided" }], "me", AT), /Other saves came in/);
  assert.equal(repo.reads, 4);
  assert.equal(repo.writes.length, 0);
});

test("an error that is not a conflict stops at once", async () => {
  const repo = fakeRepo({});
  await assert.rejects(Save.saveOps(gh(), [{ path: "g/decisions.json", code: "DEC-00001", to: "Decided" }], "me", AT), /g\/decisions\.json is not in the repo/);
  assert.equal(repo.reads, 1);
  await assert.rejects(Save.saveBoard(gh(), "g/b.excalidraw", "{}", "{}"), /404/);
});

const el = (id, version, extra) => Object.assign({ id, type: "rectangle", x: 0, y: 0, width: 10, height: 10, version }, extra);
const board = (elements, extra) => JSON.stringify(Object.assign({ type: "excalidraw", version: 2, source: "s", elements, appState: { viewBackgroundColor: "#ffffff" }, files: {} }, extra), null, 2) + "\n";

test("board merge: both lists by id, the higher version of each; deleted elements go", () => {
  const base = board([el("a", 1), el("b", 1), el("c", 1), el("d", 1)]);
  const theirs = board([el("a", 3, { x: 30 }), el("b", 1), el("c", 1), el("d", 1), el("t", 1)]);
  const mine = board([el("a", 2, { x: 20 }), el("b", 4, { x: 40 }), el("c", 2, { isDeleted: true }), el("d", 1), el("m", 1)]);
  const out = JSON.parse(Save.mergeBoard(base, theirs, mine));
  assert.deepEqual(out.elements, [el("a", 3, { x: 30 }), el("b", 4, { x: 40 }), el("d", 1), el("m", 1), el("t", 1)]);
});

test("board merge: a remote delete goes, unless mine changed that element since base", () => {
  const base = board([el("a", 1), el("b", 1), el("c", 1)]);
  const theirs = board([el("c", 1)]);
  const mine = board([el("a", 1), el("b", 2, { x: 7 }), el("c", 1)]);
  assert.deepEqual(JSON.parse(Save.mergeBoard(base, theirs, mine)).elements, [el("b", 2, { x: 7 }), el("c", 1)]);
});

test("board merge: no change on the remote since base: the board as mine; the same version: mine", () => {
  const base = board([el("a", 1)]);
  const mine = board([el("a", 1, { x: 5 }), el("b", 2, { isDeleted: true })], { appState: { viewBackgroundColor: "#000000" } });
  assert.equal(Save.mergeBoard(base, base, mine), board([el("a", 1, { x: 5 })], { appState: { viewBackgroundColor: "#000000" } }));
  const theirs = board([el("a", 1, { x: 9 }), el("z", 1)]);
  assert.deepEqual(JSON.parse(Save.mergeBoard(base, theirs, mine)).elements, [el("a", 1, { x: 5 }), el("z", 1)]);
});

test("board merge: an element with no id stays unless base has it as it is; files of both stay", () => {
  const plain = { type: "text", x: 1, y: 2, text: "hi" };
  const base = board([plain]);
  const theirs = board([plain, { type: "text", x: 3, y: 4, text: "new" }], { files: { f1: { id: "f1" } } });
  const mine = board([el("done", 1, { type: "text", text: "hi" })], { files: { f2: { id: "f2" } } });
  const out = JSON.parse(Save.mergeBoard(base, theirs, mine));
  assert.deepEqual(out.elements, [el("done", 1, { type: "text", text: "hi" }), { type: "text", x: 3, y: 4, text: "new" }]);
  assert.deepEqual(Object.keys(out.files), ["f1", "f2"]);
});

test("a board save with a conflict answer merges with the newer board and writes", async () => {
  const path = "g/boards/b.excalidraw";
  const base = board([el("a", 1), el("b", 1)]);
  const repo = fakeRepo({ [path]: base }, (n, state) => {
    if (n === 0) state.set(path, board([el("a", 1), el("b", 5, { x: 50 }), el("t", 1)]));
  });
  const res = await Save.saveBoard(gh(), path, base, board([el("a", 2, { x: 20 }), el("b", 1)]));
  assert.equal(repo.reads, 2);
  assert.equal(repo.writes.length, 1);
  assert.equal(repo.writes[0].message, "Save: board " + path + "\n");
  assert.deepEqual(JSON.parse(repo.files[path]).elements, [el("a", 2, { x: 20 }), el("b", 5, { x: 50 }), el("t", 1)]);
  assert.equal(res.text, repo.files[path]);
});

test("the unsaved changes of two games go in one commit, in their order; a replaces list before Decided gives its cascade", async () => {
  const a = "a/decisions.json", b = "b/decisions.json";
  const repo = fakeRepo({ [a]: decisions([rowLine("DEC-00001"), rowLine("DEC-00002"), rowLine("DEC-00003")]), [b]: decisions([rowLine("DEC-00004")]) }, (n, state) => {
    if (n === 0) state.set(a, state.files[a].replace(rowLine("DEC-00002"), rowLine("DEC-00002", { by: "other" })));
  });
  const ops = [
    { path: a, code: "DEC-00003", replaces: ["DEC-00001"] },
    { path: b, code: "DEC-00004", to: "Blocked", blockedBy: ["DEC-00002"] },
    { path: a, code: "DEC-00003", to: "Decided" },
    { path: a, code: "DEC-00002", to: "Review", review: "pages/x.md" }
  ];
  const res = await Save.saveOps(gh(), ops, "me", AT, (c) => c === "DEC-00002");
  assert.equal(repo.writes.length, 1);
  assert.deepEqual(repo.writes[0].paths, [a, "a/archive.json", b]);
  assert.equal(repo.writes[0].message, "Save: 4 decision changes\n\n- DEC-00003 replaces DEC-00001\n- DEC-00004 Blocked\n- DEC-00003 Decided\n- DEC-00002 Review\n- DEC-00001 Removed: replaced by DEC-00003\n- Moved to a/archive.json: DEC-00001\n");
  assert.deepEqual([res.changed, res.moved], [["DEC-00003", "DEC-00001", "DEC-00002", "DEC-00004"], ["DEC-00001"]]);
  const rows = JSON.parse(repo.files[a]).rows;
  assert.deepEqual(rows.map((r) => [r.code, r.status, r.by]), [["DEC-00002", "Review", "me"], ["DEC-00003", "Decided", "me"]]);
  assert.deepEqual(JSON.parse(repo.files[b]).rows[0].blockedBy, ["DEC-00002"]);
});

test("no change: no commit", async () => {
  const path = "g/decisions.json";
  const repo = fakeRepo({ [path]: decisions([rowLine("DEC-00001")]) });
  const res = await Save.saveOps(gh(), [{ path, code: "DEC-00001", replaces: [] }], "me", AT);
  assert.equal(res.head, null);
  assert.equal(repo.writes.length, 0);
});

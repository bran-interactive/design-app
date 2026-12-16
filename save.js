// The two writes of the app: the decision changes and a board. Each reads the newest file, makes its change on that text and
// writes it with the sha it read; when another save came first (409), it reads and changes again. No DOM: the tests load it.
(function (root) {
  const D = typeof module === "object" && module.exports ? require("./decisions.js") : root.Decisions;
  const E = typeof module === "object" && module.exports ? require("./evidence.js") : root.Evidence;
  const TRIES = 4;

  // change(text) -> { text, message, ... }. Returns that result with head: the { commit, tree } of the save, or null
  // when the text did not change.
  async function write(gh, path, change) {
    for (let n = 0; n < TRIES; n++) {
      const f = await gh.file(path);
      const out = change(f.text);
      if (out.text === f.text) return Object.assign({ head: null }, out);
      try {
        return Object.assign({ head: await gh.putFile(path, out.text, f.sha, out.message) }, out);
      } catch (err) {
        if (err.status !== 409) throw err;
      }
    }
    throw new Error("Other saves came in at the same time. Try again.");
  }

  // The unsaved decision changes of a person, in one commit on the newest files. ops: [{ path, code, to | replaces, ... }]
  // (see Decisions.applyOps), of one or more decisions files. exists(code): a row of another decisions file. The items
  // that turn final move to the archive.json of their game in the same commit. Returns { head, changed, moved }; head
  // null when nothing changed. One op that a rule forbids stops the save, and nothing is written.
  async function saveOps(gh, ops, by, at, exists) {
    const paths = [...new Set(ops.map((op) => op.path))];
    for (let n = 0; n < TRIES; n++) {
      const head = await gh.head();
      const files = [], changed = [], moved = [], notes = [];
      for (const path of paths) {
        const archivePath = path.replace(/[^/]*$/, "archive.json");
        const live = await gh.fileAt(path, head.commit);
        if (!live) throw new Error(path + " is not in the repo.");
        const old = await gh.fileAt(archivePath, head.commit);
        const res = D.applyOps(live.text, ops.filter((op) => op.path === path), by, at, exists);
        const mv = D.archive(res.text, old ? old.text : "");
        const claims = await gh.fileAt(path.replace(/[^/]*$/, "claims.json"), head.commit);
        if (claims) {
          const values = await gh.fileAt(path.replace(/[^/]*$/, "workbench/values.js"), head.commit);
          E.inputs(D.parse(mv.text).rows, claims.text, values ? values.text : "");
        }
        if (mv.text !== live.text) files.push({ path, text: mv.text });
        if (mv.moved.length) files.push({ path: archivePath, text: mv.archive });
        changed.push(...res.changed);
        moved.push(...mv.moved);
        notes.push(...res.notes, ...(mv.moved.length ? ["Moved to " + archivePath + ": " + mv.moved.join(", ")] : []));
      }
      if (!files.length) return { head: null, changed, moved };
      const labels = ops.map(D.opLabel);
      const lines = (labels.length > 1 ? labels : []).concat(notes).map((l) => "- " + l + "\n").join("");
      const title = labels.length > 1 ? labels.length + " decision changes" : labels[0];
      try {
        return { head: await gh.putFiles(files, head, "Save: " + title + "\n" + (lines ? "\n" + lines : "")), changed, moved };
      } catch (err) {
        if (err.status !== 409) throw err;
      }
    }
    throw new Error("Other saves came in at the same time. Try again.");
  }

  // The board as mine, with each change of theirs since base: both element lists by id, the higher version of each
  // (the same version: mine). An element that base has and theirs no longer has goes, unless mine changed it since
  // base. An element of theirs with no id stays unless base has it as it is. Deleted ones go.
  function mergeBoard(base, theirs, mine) {
    const parse = (text) => { const d = JSON.parse(text); return Object.assign(d, { elements: Array.isArray(d.elements) ? d.elements : [] }); };
    const t = parse(theirs), m = parse(mine);
    let elements = m.elements;
    if (theirs !== base) {
      const b = parse(base).elements;
      const before = new Set(b.map((e) => JSON.stringify(e)));
      const v = (e) => (typeof e.version === "number" ? e.version : 0);
      const was = new Map(b.filter((e) => e.id !== undefined).map((e) => [e.id, e]));
      const still = new Set(t.elements.map((e) => e.id));
      const gone = (e) => e.id !== undefined && was.has(e.id) && !still.has(e.id) && v(e) <= v(was.get(e.id));
      const byId = new Map(m.elements.map((e) => [e.id, e]));
      const extra = [];
      t.elements.forEach((e) => {
        if (e.id === undefined) { if (!before.has(JSON.stringify(e))) extra.push(e); return; }
        const own = byId.get(e.id);
        if (!own) extra.push(e);
        else if (v(e) > v(own)) byId.set(e.id, e);
      });
      elements = m.elements.filter((e) => !gone(e)).map((e) => byId.get(e.id)).concat(extra);
    }
    const files = Object.assign({}, t.files, m.files);
    return JSON.stringify(Object.assign({}, t, m, { elements: elements.filter((e) => !e.isDeleted), files }), null, 2) + "\n";
  }

  function saveBoard(gh, path, base, mine) {
    return write(gh, path, (text) => ({ text: mergeBoard(base, text, mine), message: "Save: board " + path + "\n" }));
  }

  const api = { saveOps, saveBoard, mergeBoard };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Save = api;
})(this);

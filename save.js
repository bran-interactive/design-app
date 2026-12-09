// The two writes of the app: a status change and a board. Each reads the newest file, makes its change on that text and
// writes it with the sha it read; when another save came first (409), it reads and changes again. No DOM: the tests load it.
(function (root) {
  const D = typeof module === "object" && module.exports ? require("./decisions.js") : root.Decisions;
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

  // op: see Decisions.setStatus. exists(code): a row of another decisions file. The items that turn final move to the
  // archive.json of the game in the same commit. Returns { head, text, changed, moved }.
  async function saveStatus(gh, path, op, exists) {
    const archivePath = path.replace(/[^/]*$/, "archive.json");
    for (let n = 0; n < TRIES; n++) {
      const head = await gh.head();
      const live = await gh.fileAt(path, head.commit);
      if (!live) throw new Error(path + " is not in the repo.");
      const old = await gh.fileAt(archivePath, head.commit);
      const res = D.setStatus(live.text, op, exists);
      const mv = D.archive(res.text, old ? old.text : "");
      const notes = res.changed.slice(1).map((c) => "- " + c + " Removed: replaced by " + op.code + "\n").join("") +
        (mv.moved.length ? "- Moved to " + archivePath + ": " + mv.moved.join(", ") + "\n" : "");
      const files = [{ path, text: mv.text }].concat(mv.moved.length ? [{ path: archivePath, text: mv.archive }] : []);
      try {
        return { head: await gh.putFiles(files, head, "Save: " + op.code + " " + op.to + "\n" + (notes ? "\n" + notes : "")), text: mv.text, changed: res.changed, moved: mv.moved };
      } catch (err) {
        if (err.status !== 409) throw err;
      }
    }
    throw new Error("Other saves came in at the same time. Try again.");
  }

  // op: { code, replaces: [codes] }; see Decisions.setReplaces.
  function saveReplaces(gh, path, op) {
    return write(gh, path, (text) => {
      const res = D.setReplaces(text, op);
      return { text: res.text, changed: res.changed, replaces: res.replaces, message: "Save: " + op.code + " replaces " + (res.replaces.length ? res.replaces.join(", ") : "nothing") + "\n" };
    });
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

  const api = { saveStatus, saveReplaces, saveBoard, mergeBoard };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Save = api;
})(this);

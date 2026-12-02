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

  // op: see Decisions.setStatus. exists(code): a row of another decisions file.
  function saveStatus(gh, path, op, exists) {
    return write(gh, path, (text) => {
      const res = D.setStatus(text, op, exists);
      const gone = res.changed.slice(1).map((c) => "- " + c + " Removed: replaced by " + op.code + "\n").join("");
      return { text: res.text, changed: res.changed, message: "Save: " + op.code + " " + op.to + "\n" + (gone ? "\n" + gone : "") };
    });
  }

  // The board as mine, with each change of theirs since base: both element lists by id, the higher version of each
  // (the same version: mine). An element of theirs with no id stays unless base has it as it is. Deleted ones go.
  function mergeBoard(base, theirs, mine) {
    const parse = (text) => { const d = JSON.parse(text); return Object.assign(d, { elements: Array.isArray(d.elements) ? d.elements : [] }); };
    const t = parse(theirs), m = parse(mine);
    let elements = m.elements;
    if (theirs !== base) {
      const before = new Set(parse(base).elements.map((e) => JSON.stringify(e)));
      const v = (e) => (typeof e.version === "number" ? e.version : 0);
      const byId = new Map(m.elements.map((e) => [e.id, e]));
      const extra = [];
      t.elements.forEach((e) => {
        if (e.id === undefined) { if (!before.has(JSON.stringify(e))) extra.push(e); return; }
        const own = byId.get(e.id);
        if (!own) extra.push(e);
        else if (v(e) > v(own)) byId.set(e.id, e);
      });
      elements = m.elements.map((e) => byId.get(e.id)).concat(extra);
    }
    const files = Object.assign({}, t.files, m.files);
    return JSON.stringify(Object.assign({}, t, m, { elements: elements.filter((e) => !e.isDeleted), files }), null, 2) + "\n";
  }

  function saveBoard(gh, path, base, mine) {
    return write(gh, path, (text) => ({ text: mergeBoard(base, text, mine), message: "Save: board " + path + "\n" }));
  }

  const api = { saveStatus, saveBoard, mergeBoard };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Save = api;
})(this);

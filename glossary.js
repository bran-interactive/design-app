// A GLOSSARY.md in the template form: an H1, an intro paragraph, "## " sections; in a section, terms
// ("**Term**:" [<!-- also: a, b -->], one definition line that can end with decision codes, then optional
// "_Avoid_: " and "_Today_: " lines, then a blank line) or bullet items ("- **word**: text").
// parse reads it; each edit returns the new text and changes only the lines of its piece. Line numbers count from 0.
(function (root) {
  const SECTION = /^## (.*)$/;
  const TITLE = /^# (.*)$/;
  const HEAD = /^\*\*(.+?)\*\*:(\s*<!-- also: (.*?) -->)?\s*$/;
  const ITEM = /^- \*\*(.+?)\*\*: (.*)$/;
  const AVOID = /^_Avoid_: (.*)$/;
  const TODAY = /^_Today_: (.*)$/;
  const CODES = /(^|\s+)(DEC-\d{5}(?:\s+DEC-\d{5})*)\s*$/;
  const CODE = /^DEC-\d{5}$/;

  function fail(message) { throw new Error(message); }
  function blank(s) { return !s.trim(); }
  function oneLine(v) { return String(v == null ? "" : v).replace(/\r\n|\r|\n/g, " "); }

  // The lines without their ends; ends[i] is "\n", "\r\n", or "" for the last piece (after the final newline it is "").
  function split(text) {
    const parts = String(text == null ? "" : text).split("\n");
    const lines = [], ends = [];
    parts.forEach((p, i) => {
      const last = i === parts.length - 1;
      const cr = !last && p.endsWith("\r");
      lines.push(cr ? p.slice(0, -1) : p);
      ends.push(last ? "" : cr ? "\r\n" : "\n");
    });
    return { lines, ends, eol: ends.find((e) => e) || "\n" };
  }
  function join(f) { return f.lines.map((l, i) => l + f.ends[i]).join(""); }

  function insert(f, at, list) {
    if (!list.length) return;
    const ends = list.map(() => f.eol);
    if (at >= f.lines.length) {
      // After the last line of a file with no final newline: that line takes a line end, the new last line none.
      f.ends[f.lines.length - 1] = f.eol;
      ends[ends.length - 1] = "";
      at = f.lines.length;
    }
    f.lines.splice(at, 0, ...list);
    f.ends.splice(at, 0, ...ends);
  }
  function remove(f, at, n) {
    const lastEnd = f.ends[at + n - 1];
    f.lines.splice(at, n);
    f.ends.splice(at, n);
    // The removed lines were the end of the file: the line before them ends as they did.
    if (at === f.lines.length && at > 0) f.ends[at - 1] = lastEnd;
  }

  function readDef(text) {
    const m = CODES.exec(text);
    return m ? { definition: text.slice(0, m.index), codes: m[2].split(/\s+/), tail: text.slice(m.index) } : { definition: text, codes: [], tail: "" };
  }

  function parse(text) {
    const { lines } = split(text);
    const model = { title: null, intro: null, sections: [], raw: [] };
    let sec = null, term = null, introDone = false;
    lines.forEach((t, i) => {
      let m;
      if (blank(t)) { term = null; if (model.intro) introDone = true; return; }
      if ((m = SECTION.exec(t))) {
        sec = { title: m[1], line: i, kind: "terms", parts: [], terms: [], items: [] };
        model.sections.push(sec);
        term = null;
        introDone = true;
        return;
      }
      if (!sec) {
        if ((m = TITLE.exec(t)) && !model.title && !model.intro) { model.title = { text: m[1], line: i }; return; }
        if (!introDone && !TITLE.test(t)) {
          if (!model.intro) model.intro = { text: t, from: i, to: i };
          else { model.intro.text += " " + t; model.intro.to = i; }
          return;
        }
        model.raw.push({ line: i, text: t });
        return;
      }
      if ((m = HEAD.exec(t))) {
        term = { name: m[1], also: m[3] ? m[3].split(/,\s*/).filter(Boolean) : [], definition: "", codes: [], avoid: "", today: "", line: i, lines: { head: i, def: -1, avoid: -1, today: -1 } };
        sec.terms.push(term);
        sec.parts.push({ type: "term", term });
        return;
      }
      if ((m = ITEM.exec(t))) {
        term = null;
        const item = { word: m[1], text: m[2], line: i };
        sec.items.push(item);
        sec.parts.push({ type: "item", item });
        return;
      }
      if (term) {
        const L = term.lines;
        if ((m = AVOID.exec(t)) && L.avoid < 0 && L.today < 0) { term.avoid = m[1]; L.avoid = i; return; }
        if ((m = TODAY.exec(t)) && L.today < 0) { term.today = m[1]; L.today = i; return; }
        if (L.def < 0 && L.avoid < 0 && L.today < 0 && !AVOID.test(t) && !TODAY.test(t)) {
          const d = readDef(t);
          term.definition = d.definition;
          term.codes = d.codes;
          L.def = i;
          return;
        }
      }
      sec.parts.push({ type: "raw", line: i, text: t });
    });
    model.sections.forEach((s) => { if (s.items.length && !s.terms.length) s.kind = "list"; });
    return model;
  }

  function termAt(model, line) {
    for (const s of model.sections) for (const t of s.terms) if (t.line === line) return t;
    return fail("No term at line " + (line + 1) + ".");
  }
  function itemAt(model, line) {
    for (const s of model.sections) for (const x of s.items) if (x.line === line) return x;
    return fail("No item at line " + (line + 1) + ".");
  }
  function sectionAt(model, line) {
    return model.sections.find((s) => s.line === line) || fail("No section at line " + (line + 1) + ".");
  }

  // field: "name", "definition", "avoid" or "today". An empty avoid or today removes its line.
  function setTerm(text, line, field, value) {
    const t = termAt(parse(text), line);
    const v = oneLine(value);
    const f = split(text), L = t.lines;
    if (field === "name") {
      if (!v.trim()) fail("A term needs a name.");
      if (v === t.name) return text;
      f.lines[L.head] = "**" + v + "**:" + f.lines[L.head].slice(t.name.length + 5);
    } else if (field === "definition") {
      if (v === t.definition) return text;
      if (L.def < 0) insert(f, L.head + 1, [v]);
      else {
        const tail = readDef(f.lines[L.def]).tail;
        // A line of codes only: the new text goes before them, one space between.
        const next = !v ? tail.trim() : tail && !/^\s/.test(tail) ? v + " " + tail : v + tail;
        if (next) f.lines[L.def] = next;
        else remove(f, L.def, 1);
      }
    } else if (field === "avoid" || field === "today") {
      if (v === t[field]) return text;
      const at = L[field], label = field === "avoid" ? "_Avoid_: " : "_Today_: ";
      if (!v) remove(f, at, 1);
      else if (at >= 0) f.lines[at] = label + v;
      else insert(f, Math.max(L.head, L.def, field === "today" ? L.avoid : -1) + 1, [label + v]);
    } else fail("Unknown field " + field + ".");
    return join(f);
  }

  // The codes at the end of the definition line, one space between, in the given order.
  function setCodes(text, line, codes) {
    const t = termAt(parse(text), line);
    const list = (codes || []).map(String);
    list.forEach((c) => { if (!CODE.test(c)) fail("Not a decision code: " + c); });
    if (list.join(" ") === t.codes.join(" ")) return text;
    const f = split(text), L = t.lines;
    const add = list.length ? " " + list.join(" ") : "";
    if (L.def < 0) insert(f, L.head + 1, [add.trim()]);
    else {
      const next = t.definition ? t.definition + add : add.trim();
      if (next) f.lines[L.def] = next;
      else remove(f, L.def, 1);
    }
    return join(f);
  }

  // field: "word" or "text".
  function setItem(text, line, field, value) {
    const x = itemAt(parse(text), line);
    const v = oneLine(value);
    if (field !== "word" && field !== "text") fail("Unknown field " + field + ".");
    if (field === "word" && !v.trim()) fail("An item needs a word.");
    if (v === x[field]) return text;
    const f = split(text);
    const next = Object.assign({}, x, { [field]: v });
    f.lines[x.line] = "- **" + next.word + "**: " + next.text;
    return join(f);
  }

  // A new term after the last line of the section, a blank line before it and after it.
  function addTerm(text, sectionLine, name, definition) {
    const model = parse(text);
    const s = sectionAt(model, sectionLine);
    const n = oneLine(name), d = oneLine(definition);
    if (!n.trim()) fail("A term needs a name.");
    const f = split(text);
    const next = model.sections.find((x) => x.line > s.line);
    let last = s.line;
    for (let i = s.line + 1; i < (next ? next.line : f.lines.length); i++) if (!blank(f.lines[i])) last = i;
    const add = ["", "**" + n + "**:"].concat(d ? [d] : []);
    const after = last + 1 + add.length;
    insert(f, last + 1, add);
    if (after < f.lines.length && !blank(f.lines[after])) insert(f, after, [""]);
    return join(f);
  }

  function setSection(text, line, title) {
    const s = sectionAt(parse(text), line);
    const v = oneLine(title);
    if (!v.trim()) fail("A section needs a title.");
    if (v === s.title) return text;
    const f = split(text);
    f.lines[line] = "## " + v;
    return join(f);
  }

  // The intro becomes one line. Empty: its lines go, with the blank line after them.
  function setIntro(text, value) {
    const model = parse(text);
    const v = oneLine(value);
    const cur = model.intro;
    if (v === (cur ? cur.text : "")) return text;
    const f = split(text);
    if (cur) {
      if (v) { remove(f, cur.from, cur.to - cur.from + 1); insert(f, cur.from, [v]); }
      else remove(f, cur.from, cur.to - cur.from + 1 + (cur.to + 1 < f.lines.length - 1 && blank(f.lines[cur.to + 1]) ? 1 : 0));
    } else {
      const at = model.title ? model.title.line + 1 : 0;
      const add = model.title ? ["", v] : [v];
      const nextBlank = at < f.lines.length && blank(f.lines[at]);
      insert(f, at, at < f.lines.length && !nextBlank ? add.concat([""]) : add);
    }
    return join(f);
  }

  const api = { parse, setTerm, setCodes, setItem, addTerm, setSection, setIntro };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Glossary = api;
})(this);

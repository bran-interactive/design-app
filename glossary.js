// A GLOSSARY.md in the template form: an H1, an intro paragraph, "## " sections; in a section, terms
// ("**Term**:" [<!-- also: a, b -->], one definition line that can end with decision codes, then optional
// "_Avoid_: " and "_Today_: " lines, then a blank line) or bullet items ("- **word**: text").
// parse reads it. Line numbers count from 0.
(function (root) {
  const SECTION = /^## (.*)$/;
  const TITLE = /^# (.*)$/;
  const HEAD = /^\*\*(.+?)\*\*:(\s*<!-- also: (.*?) -->)?\s*$/;
  const ITEM = /^- \*\*(.+?)\*\*: (.*)$/;
  const AVOID = /^_Avoid_: (.*)$/;
  const TODAY = /^_Today_: (.*)$/;
  const CODES = /(^|\s+)((?:DEC|QUE)-\d{5}(?:\s+(?:DEC|QUE)-\d{5})*)\s*$/;

  function blank(s) { return !s.trim(); }

  function readDef(text) {
    const m = CODES.exec(text);
    return m ? { definition: text.slice(0, m.index), codes: m[2].split(/\s+/), tail: text.slice(m.index) } : { definition: text, codes: [], tail: "" };
  }

  function parse(text) {
    const lines = String(text == null ? "" : text).split("\n").map((l) => l.replace(/\r$/, ""));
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

  const api = { parse };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Glossary = api;
})(this);

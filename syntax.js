// Syntax colours for the text formats of a content repo, in the manner of the VS Code "Dark+" theme.
// Pure: text in, HTML out. Each character of the text goes out exactly once and in order (see Out),
// so the colour layer can lie exactly under a textarea that shows the same text.
(function (root) {
  "use strict";

  const ESC_ANY = /[&<>"]/;
  const ESC_ALL = /[&<>"]/g;
  const ENTITY = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
  function esc(s) { return ESC_ANY.test(s) ? s.replace(ESC_ALL, (c) => ENTITY[c]) : s; }

  // A cursor over the text. to(end, cls) sends out the text from the cursor to end, then moves the cursor.
  // A tokenizer only says where tokens end: it cannot drop, add or reorder a character.
  function Out(text) { this.t = text; this.p = 0; this.h = []; this.memo = new Map(); }
  Out.prototype.to = function (end, cls) {
    if (end > this.t.length) end = this.t.length;
    if (!(end > this.p)) return;
    const s = esc(this.t.slice(this.p, end));
    this.h.push(cls ? '<span class="t-' + cls + '">' + s + "</span>" : s);
    this.p = end;
  };
  // The text before from goes out with the class base (bare when empty), from..to with cls.
  Out.prototype.tok = function (from, to, cls, base) { this.to(from, base); this.to(to, cls); };
  // First match at or after i, or -1. One answer holds for every i in the gap before the match,
  // so many asks from inside one gap (an unclosed comment, many "<" on a line) cost one search.
  Out.prototype.cached = function (key, i, look) {
    const m = this.memo.get(key);
    if (m && i >= m.from && (m.at < 0 || i <= m.at)) return m.at;
    const at = look(i);
    this.memo.set(key, { from: i, at });
    return at;
  };
  Out.prototype.find = function (s, i) { const t = this.t; return this.cached(s, i, (k) => t.indexOf(s, k)); };
  // "</name" in any letter case.
  Out.prototype.findClose = function (name, i) {
    const t = this.t;
    return this.cached("close:" + name, i, (k) => {
      for (k = t.indexOf("</", k); k >= 0; k = t.indexOf("</", k + 2)) {
        if (t.slice(k + 2, k + 2 + name.length).toLowerCase() === name) return k;
      }
      return -1;
    });
  };
  // The index of the "\n" that ends the line of i, or end.
  function eolOf(o, i, end) { const k = o.find("\n", i); return k < 0 || k > end ? end : k; }
  function lineEnd(o, i, eol) { return eol > i && o.t.charCodeAt(eol - 1) === 13 ? eol - 1 : eol; }

  function isWs(c) { return c === 32 || c === 9 || c === 10 || c === 13 || c === 12 || c === 11; }
  function isDigit(c) { return c >= 48 && c <= 57; }
  function isAlpha(c) { return (c >= 65 && c <= 90) || (c >= 97 && c <= 122); }
  function isIdStart(c) { return isAlpha(c) || c === 95 || c === 36 || c >= 128; }
  function isId(c) { return isIdStart(c) || isDigit(c); }
  function isWord(c) { return isAlpha(c) || isDigit(c) || c >= 128; }
  function isPunct(c) { return (c >= 33 && c <= 47) || (c >= 58 && c <= 64) || (c >= 91 && c <= 96) || (c >= 123 && c <= 126); }

  // A quoted string from i (the quote q): to the closing quote, else to the line end.
  function stringEnd(t, i, end, q) {
    let j = i + 1;
    while (j < end) {
      const c = t.charCodeAt(j);
      if (c === q) return j + 1;
      if (c === 10 || c === 13) return j;
      if (c === 92) j += t.charCodeAt(j + 1) === 13 && t.charCodeAt(j + 2) === 10 ? 3 : 2;
      else j++;
    }
    return end;
  }
  function blockComment(o, i, end) { const k = o.find("*/", i + 2); return k < 0 ? end : Math.min(k + 2, end); }

  // ---------- JavaScript ----------
  const words = (s) => new Set(s.split(" "));
  const JS_KEYWORD = words("var let const function class extends new this super true false null undefined NaN Infinity typeof instanceof in of void delete async static");
  const JS_CONTROL = words("if else for while do switch case default break continue return throw try catch finally await yield import export from as with debugger");
  const JS_BEFORE_REGEX = words("return typeof instanceof in of new delete void throw case do else yield await");
  const JS_VALUE = words("this super true false null undefined NaN Infinity");
  const JS_TYPE = words("Object Array String Number Boolean Symbol BigInt Function Map Set WeakMap WeakSet Promise JSON Math Date RegExp Error TypeError RangeError SyntaxError Intl Reflect Proxy console globalThis");
  const JS_NUM = /0[xXbBoO][\da-fA-F_]*n?|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d+)?n?/y;

  // A regex literal from i: its end, or minus the position where it fails (the line end).
  function regexEnd(t, i, end) {
    let j = i + 1, inClass = false;
    while (j < end) {
      const c = t.charCodeAt(j);
      if (c === 10 || c === 13) return -j;
      if (c === 92) {
        const d = t.charCodeAt(j + 1);
        if (d === 10 || d === 13) return -(j + 1);
        j += 2; continue;
      }
      if (c === 91) inClass = true;
      else if (c === 93) inClass = false;
      else if (c === 47 && !inClass) {
        j++;
        while (j < end && isAlpha(t.charCodeAt(j))) j++;
        return j;
      }
      j++;
    }
    return -end;
  }

  function js(o, end) {
    const t = o.t;
    const open = []; // one entry for each open ${ }: the count of { open inside it
    let i = o.p;
    let prev = "op"; // the last token: "val" (a value), "dot" (. or ?.) or "op"; a / after "op" starts a regex
    let last = ""; // the last token when it was punctuation, else ""
    let next = ""; // "func" or "type": the class of the name after function / class / new / extends
    let noRegex = -1; // a regex failed on this line before this position

    function templateText(s, j) {
      while (j < end) {
        const c = t.charCodeAt(j);
        if (c === 92) j += 2;
        else if (c === 96) { o.tok(s, j + 1, "string"); prev = "val"; last = ""; return j + 1; }
        else if (c === 36 && t.charCodeAt(j + 1) === 123) {
          o.tok(s, j, "string"); o.tok(j, j + 2, "keyword");
          open.push(0); prev = "op"; last = ""; return j + 2;
        } else j++;
      }
      o.tok(s, end, "string");
      return end;
    }

    if (i === 0 && t.charCodeAt(0) === 35 && t.charCodeAt(1) === 33) { i = lineEnd(o, 0, eolOf(o, 0, end)); o.tok(0, i, "comment"); }
    while (i < end) {
      const c = t.charCodeAt(i);
      if (isWs(c) || c === 160 || c === 0xfeff) { i++; continue; }
      if (c === 47) {
        const d = t.charCodeAt(i + 1);
        if (d === 47) { const e = lineEnd(o, i, eolOf(o, i, end)); o.tok(i, e, "comment"); i = e; continue; }
        if (d === 42) { const e = blockComment(o, i, end); o.tok(i, e, "comment"); i = e; continue; }
        if (prev !== "val" && i >= noRegex) {
          const e = regexEnd(t, i, end);
          if (e > 0) { o.tok(i, e, "regex"); i = e; prev = "val"; last = ""; next = ""; continue; }
          noRegex = -e;
        }
        i++; prev = "op"; last = "/"; next = ""; continue;
      }
      if (c === 34 || c === 39) { const e = stringEnd(t, i, end, c); o.tok(i, e, "string"); i = e; prev = "val"; last = ""; next = ""; continue; }
      if (c === 96) { i = templateText(i, i + 1); next = ""; continue; }
      if (c === 123) { if (open.length) open[open.length - 1]++; i++; prev = "op"; last = "{"; next = ""; continue; }
      if (c === 125) {
        if (open.length) {
          if (open[open.length - 1] === 0) { open.pop(); o.tok(i, i + 1, "keyword"); i = templateText(i + 1, i + 1); next = ""; continue; }
          open[open.length - 1]--;
        }
        i++; prev = "op"; last = "}"; next = ""; continue;
      }
      if (isDigit(c) || (c === 46 && isDigit(t.charCodeAt(i + 1)))) {
        JS_NUM.lastIndex = i;
        const m = JS_NUM.exec(t);
        const e = Math.min(m ? i + m[0].length : i + 1, end);
        o.tok(i, e, "number"); i = e; prev = "val"; last = ""; next = ""; continue;
      }
      if (isIdStart(c) || (c === 35 && isIdStart(t.charCodeAt(i + 1)))) {
        let j = i + 1;
        while (j < end && isId(t.charCodeAt(j))) j++;
        const w = t.slice(i, j);
        let k = j;
        while (k < end && (t.charCodeAt(k) === 32 || t.charCodeAt(k) === 9)) k++;
        const after = k < end ? t.charCodeAt(k) : -1;
        let cls = "";
        if (prev === "dot" || c === 35) cls = after === 40 ? "func" : "prop";
        else if (next) cls = next;
        else if (w === "from") cls = after === 34 || after === 39 ? "control" : "";
        else if (w === "as") cls = prev === "val" || last === "*" ? "control" : "";
        else if (w === "of") cls = prev === "val" ? "keyword" : "";
        else if (JS_KEYWORD.has(w)) cls = "keyword";
        else if (JS_CONTROL.has(w)) cls = "control";
        else if (after === 40) cls = "func";
        else if (after === 58 && (last === "{" || last === ",")) cls = "prop";
        else if (JS_TYPE.has(w)) cls = "type";
        o.tok(i, j, cls);
        i = j; last = "";
        if (cls === "keyword" || cls === "control") {
          prev = JS_VALUE.has(w) ? "val" : "op";
          if (JS_BEFORE_REGEX.has(w)) prev = "op";
          next = w === "function" ? "func" : w === "class" || w === "new" || w === "extends" ? "type" : "";
        } else { prev = "val"; next = ""; }
        continue;
      }
      if (c === 61 && t.charCodeAt(i + 1) === 62) { o.tok(i, i + 2, "keyword"); i += 2; prev = "op"; last = "=>"; next = ""; continue; }
      if (c === 46) {
        if (t.charCodeAt(i + 1) === 46 && t.charCodeAt(i + 2) === 46) { i += 3; prev = "op"; last = "..."; }
        else { i++; prev = "dot"; last = "."; }
        next = ""; continue;
      }
      if (c === 63 && t.charCodeAt(i + 1) === 46 && !isDigit(t.charCodeAt(i + 2))) { i += 2; prev = "dot"; last = "?."; next = ""; continue; }
      i++;
      prev = c === 41 || c === 93 ? "val" : "op";
      last = String.fromCharCode(c);
      if (c !== 42) next = "";
    }
  }

  // ---------- JSON (comments allowed, as in VS Code) ----------
  const JSON_NUM = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
  function json(o, end) {
    const t = o.t;
    let i = o.p;
    while (i < end) {
      const c = t.charCodeAt(i);
      if (c === 34) {
        const e = stringEnd(t, i, end, 34);
        let k = e;
        while (k < end && isWs(t.charCodeAt(k))) k++;
        o.tok(i, e, k < end && t.charCodeAt(k) === 58 ? "prop" : "string");
        i = e; continue;
      }
      if (c === 45 || isDigit(c)) {
        JSON_NUM.lastIndex = i;
        const m = JSON_NUM.exec(t);
        if (m) { const e = Math.min(i + m[0].length, end); o.tok(i, e, "number"); i = e; } else i++;
        continue;
      }
      if (c === 47 && t.charCodeAt(i + 1) === 47) { const e = lineEnd(o, i, eolOf(o, i, end)); o.tok(i, e, "comment"); i = e; continue; }
      if (c === 47 && t.charCodeAt(i + 1) === 42) { const e = blockComment(o, i, end); o.tok(i, e, "comment"); i = e; continue; }
      if (isAlpha(c)) {
        let j = i + 1;
        while (j < end && isAlpha(t.charCodeAt(j))) j++;
        const w = t.slice(i, j);
        if (w === "true" || w === "false" || w === "null") o.tok(i, j, "keyword");
        i = j; continue;
      }
      i++;
    }
  }

  // ---------- CSS ----------
  const CSS_NUM = /[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?(?:%|[A-Za-z]+)?/y;
  function isSelChar(c) { return isId(c) || c === 45 || c === 46 || c === 35 || c === 58 || c === 38 || c === 37 || c === 92; }
  function isCssName(c) { return isId(c) || c === 45 || c === 92; }

  function css(o, end) {
    const t = o.t;
    let i = o.p, depth = 0;
    let mode = 0; // 0 start of an item, 1 selector, 2 property name, 3 value, 4 at-rule
    while (i < end) {
      const c = t.charCodeAt(i);
      if (isWs(c)) { i++; continue; }
      if (c === 47 && t.charCodeAt(i + 1) === 42) { const e = blockComment(o, i, end); o.tok(i, e, "comment"); i = e; continue; }
      if (mode === 0 && c !== 125 && c !== 59) {
        if (c === 64) mode = 4;
        else if (depth === 0) mode = 1;
        else {
          // In a block: a rule when "{" comes before ";" and "}", else a declaration.
          let k = i;
          while (k < end) { const d = t.charCodeAt(k); if (d === 123 || d === 59 || d === 125) break; k++; }
          mode = k < end && t.charCodeAt(k) === 123 ? 1 : 2;
        }
      }
      if (c === 123) { depth++; mode = 0; i++; continue; }
      if (c === 125) { if (depth > 0) depth--; mode = 0; i++; continue; }
      if (c === 59) { mode = 0; i++; continue; }
      if (c === 34 || c === 39) { const e = stringEnd(t, i, end, c); o.tok(i, e, "string"); i = e; continue; }
      if (mode === 1) {
        if (isSelChar(c)) {
          let j = i + 1;
          while (j < end && isSelChar(t.charCodeAt(j))) j++;
          o.tok(i, j, "selector"); i = j;
        } else i++;
        continue;
      }
      if (mode === 2) {
        if (isCssName(c)) {
          let j = i + 1;
          while (j < end && isCssName(t.charCodeAt(j))) j++;
          o.tok(i, j, "prop"); i = j;
        } else { if (c === 58) mode = 3; i++; }
        continue;
      }
      // a value, or the prelude of an at-rule
      const d = t.charCodeAt(i + 1);
      if (c === 64 && mode === 4) {
        let j = i + 1;
        while (j < end && isCssName(t.charCodeAt(j))) j++;
        o.tok(i, j, "control"); i = j; continue;
      }
      if (c === 35 && isCssName(d)) {
        let j = i + 1;
        while (j < end && isCssName(t.charCodeAt(j))) j++;
        o.tok(i, j, "value"); i = j; continue;
      }
      if (c === 33 && t.slice(i + 1, i + 10).toLowerCase() === "important") { o.tok(i, Math.min(i + 10, end), "keyword"); i += 10; continue; }
      const p = t.charCodeAt(i - 1);
      if (isDigit(c) || (c === 46 && isDigit(d)) ||
        ((c === 43 || c === 45) && (isDigit(d) || (d === 46 && isDigit(t.charCodeAt(i + 2)))) && !isCssName(p))) {
        CSS_NUM.lastIndex = i;
        const m = CSS_NUM.exec(t);
        const e = Math.min(m ? i + m[0].length : i + 1, end);
        o.tok(i, e, "number"); i = e; continue;
      }
      if (isIdStart(c) || (c === 45 && (isIdStart(d) || d === 45))) {
        let j = i + 1;
        while (j < end && isCssName(t.charCodeAt(j))) j++;
        const w = t.slice(i, j);
        if (j < end && t.charCodeAt(j) === 40) {
          o.tok(i, j, "func");
          i = j + 1;
          if (w.toLowerCase() === "url") {
            let k = i;
            while (k < end && (t.charCodeAt(k) === 32 || t.charCodeAt(k) === 9)) k++;
            const q = t.charCodeAt(k);
            if (q !== 34 && q !== 39) {
              let e = k;
              while (e < end) { const ch = t.charCodeAt(e); if (ch === 41 || ch === 10 || ch === 13) break; e++; }
              o.tok(k, e, "string"); i = e;
            }
          }
        } else {
          o.tok(i, j, w.charCodeAt(1) === 45 && c === 45 ? "prop" : "value");
          i = j;
        }
        continue;
      }
      i++;
    }
  }

  // ---------- HTML ----------
  const ENT = /&(?:#[xX][\da-fA-F]{1,6}|#\d{1,7}|[A-Za-z][A-Za-z\d]{1,31});/y;
  function entityEnd(t, i, end) { ENT.lastIndex = i; return ENT.test(t) && ENT.lastIndex <= end ? ENT.lastIndex : -1; }
  function isTagName(c) { return isAlpha(c) || isDigit(c) || c === 45 || c === 58 || c === 46 || c === 95 || c >= 128; }

  // A tag from i ("<" or "</") to its ">" or to end.
  function tag(o, i, end) {
    const t = o.t;
    let j = i + 1;
    const closing = t.charCodeAt(j) === 47;
    if (closing) j++;
    o.tok(i, j, "punct");
    let k = j;
    while (k < end && isTagName(t.charCodeAt(k))) k++;
    const name = t.slice(j, k).toLowerCase();
    o.tok(j, k, "tag");
    let attr = "", type = null;
    j = k;
    while (j < end) {
      const c = t.charCodeAt(j);
      if (c === 62) { o.tok(j, j + 1, "punct"); return { end: j + 1, name, closing, self: false, closed: true, type }; }
      if (c === 47 && t.charCodeAt(j + 1) === 62) { o.tok(j, Math.min(j + 2, end), "punct"); return { end: Math.min(j + 2, end), name, closing, self: true, closed: true, type }; }
      if (isWs(c)) { j++; continue; }
      if (c === 61) {
        o.tok(j, j + 1, "punct");
        j++;
        while (j < end && isWs(t.charCodeAt(j))) j++;
        const q = t.charCodeAt(j);
        let e;
        if (q === 34 || q === 39) { const m = o.find(q === 34 ? '"' : "'", j + 1); e = m < 0 ? end : Math.min(m + 1, end); }
        else { e = j; while (e < end && !isWs(t.charCodeAt(e)) && t.charCodeAt(e) !== 62) e++; }
        if (e > j) {
          o.tok(j, e, "string");
          if (attr === "type") type = t.slice(j, e).replace(/^["']|["']$/g, "").trim().toLowerCase();
        }
        j = e; attr = ""; continue;
      }
      let e = j + 1;
      while (e < end) {
        const d = t.charCodeAt(e);
        if (isWs(d) || d === 61 || d === 62 || (d === 47 && t.charCodeAt(e + 1) === 62)) break;
        e++;
      }
      o.tok(j, e, "attr");
      attr = t.slice(j, e).toLowerCase();
      j = e;
    }
    return { end, name, closing, self: false, closed: false, type };
  }

  function scriptLang(type) {
    if (!type) return js;
    if (type.includes("json")) return json;
    if (type.includes("javascript") || type.includes("ecmascript") || type === "module") return js;
    return null;
  }

  function html(o, end) {
    const t = o.t;
    let i = o.p;
    while (i < end) {
      const c = t.charCodeAt(i);
      if (c === 60) {
        const d = t.charCodeAt(i + 1);
        if (d === 33 && t.startsWith("--", i + 2)) {
          const k = o.find("-->", i + 4);
          const e = k < 0 ? end : Math.min(k + 3, end);
          o.tok(i, e, "comment"); i = e; continue;
        }
        if (d === 33 || d === 63) { // <!DOCTYPE …>, <?xml …?>
          o.tok(i, i + 2, "punct");
          let j = i + 2;
          while (j < end && isAlpha(t.charCodeAt(j))) j++;
          o.tok(i + 2, j, "tag");
          const k = o.find(">", j);
          const e = k < 0 ? end : Math.min(k, end);
          o.to(e); o.tok(e, e + 1 <= end ? e + 1 : e, "punct");
          i = Math.min(e + 1, end); continue;
        }
        if (isAlpha(d) || (d === 47 && isAlpha(t.charCodeAt(i + 2)))) {
          const g = tag(o, i, end);
          i = g.end;
          if (g.closed && !g.closing && !g.self && (g.name === "script" || g.name === "style")) {
            const k = o.findClose(g.name, i);
            const e = k < 0 ? end : Math.min(k, end);
            const lang = g.name === "style" ? css : scriptLang(g.type);
            if (lang && e > i) { o.to(i); lang(o, e); }
            o.to(e);
            i = e;
          }
          continue;
        }
        i++; continue;
      }
      if (c === 38) {
        const e = entityEnd(t, i, end);
        if (e > 0) { o.tok(i, e, "keyword"); i = e; } else i++;
        continue;
      }
      i++;
    }
  }

  // ---------- Markdown ----------
  const FENCE = new Map([["js", js], ["javascript", js], ["json", json], ["html", html], ["htm", html], ["css", css]]);

  function has(t, a, b, ch) { for (let k = a; k < b; k++) if (t.charCodeAt(k) === ch) return true; return false; }
  // A table delimiter row: only | - : and blanks, with at least one | and one -.
  function isDelimRow(t, a, b) {
    let pipe = false, dash = false;
    for (let k = a; k < b; k++) {
      const c = t.charCodeAt(k);
      if (c === 124) pipe = true; else if (c === 45) dash = true;
      else if (c !== 58 && c !== 32 && c !== 9) return false;
    }
    return pipe && dash;
  }
  // <scheme:...> with no blank or "<" inside
  function isAutolink(t, a, b) {
    let k = a;
    if (!isAlpha(t.charCodeAt(k))) return false;
    while (k < b && k - a < 33) {
      const c = t.charCodeAt(k);
      if (c === 58) break;
      if (!(isAlpha(c) || isDigit(c) || c === 43 || c === 46 || c === 45)) return false;
      k++;
    }
    if (t.charCodeAt(k) !== 58 || k - a < 2) return false;
    for (; k < b; k++) { const c = t.charCodeAt(k); if (isWs(c) || c === 60) return false; }
    return true;
  }

  // Inline marks from k to the line end le. Returns le, or a later position when an HTML comment runs over the line end.
  function inline(o, k, le, end, base, table) {
    const t = o.t;
    let failedTicks = null; // lengths of backtick runs with no closing run on this line
    while (k < le) {
      const c = t.charCodeAt(k);
      if (c === 92) { k += k + 1 < le && isPunct(t.charCodeAt(k + 1)) ? 2 : 1; continue; }
      if (c === 96) {
        let n = k;
        while (n < le && t.charCodeAt(n) === 96) n++;
        const len = n - k;
        let done = false;
        if (!(failedTicks && failedTicks.has(len))) {
          let q = n;
          for (;;) {
            const p = o.find("`", q);
            if (p < 0 || p >= le) { (failedTicks || (failedTicks = new Set())).add(len); break; }
            let r = p;
            while (r < le && t.charCodeAt(r) === 96) r++;
            if (r - p === len) { o.tok(k, r, "code", base); k = r; done = true; break; }
            q = r;
          }
        }
        if (!done) k = n;
        continue;
      }
      if (c === 42 || c === 95) {
        let n = k;
        while (n < le && t.charCodeAt(n) === c) n++;
        const w = n - k >= 2 ? 2 : 1;
        const d = c === 42 ? (w === 2 ? "**" : "*") : (w === 2 ? "__" : "_");
        if (k + w < le && !isWs(t.charCodeAt(k + w)) && (c === 42 || !isWord(t.charCodeAt(k - 1)))) {
          const q = o.find(d, k + w);
          if (q > k + w && q + w <= le && !isWs(t.charCodeAt(q - 1)) && (c === 42 || !isWord(t.charCodeAt(q + w)))) {
            o.tok(k, q + w, w === 2 ? "bold" : "italic", base); k = q + w; continue;
          }
        }
        k = n; continue;
      }
      if (c === 91) {
        const q = o.find("]", k + 1);
        if (q >= 0 && q + 1 < le && t.charCodeAt(q + 1) === 40) {
          const r = o.find(")", q + 2);
          if (r >= 0 && r < le) { o.tok(k + 1, q, "link", base); o.tok(q + 2, r, "url", base); k = r + 1; continue; }
        }
        k++; continue;
      }
      if (c === 60) {
        if (t.startsWith("!--", k + 1)) {
          const q = o.find("-->", k + 4);
          const e = q < 0 ? end : Math.min(q + 3, end);
          o.tok(k, e, "comment", base);
          if (e > le) return e;
          k = e; continue;
        }
        const g = o.find(">", k + 1);
        if (g >= 0 && g < le) {
          const d = t.charCodeAt(k + 1);
          if (isAutolink(t, k + 1, g)) { o.tok(k + 1, g, "url", base); k = g + 1; continue; }
          if (isAlpha(d) || (d === 47 && isAlpha(t.charCodeAt(k + 2)))) { o.to(k, base); tag(o, k, g + 1); k = g + 1; continue; }
        }
        k++; continue;
      }
      if (c === 38) {
        const e = entityEnd(t, k, le);
        if (e > 0) { o.tok(k, e, "keyword", base); k = e; } else k++;
        continue;
      }
      if (c === 124 && table) { o.tok(k, k + 1, "punct", base); k++; continue; }
      k++;
    }
    o.to(le, base);
    return le;
  }

  function md(o, end) {
    const t = o.t;
    let i = o.p, table = false;
    while (i < end) {
      const eol = eolOf(o, i, end), le = lineEnd(o, i, eol);
      let s = i;
      while (s < le && (t.charCodeAt(s) === 32 || t.charCodeAt(s) === 9)) s++;
      if (s === le) { table = false; i = eol + 1; continue; }
      const indent = s - i;
      const c = t.charCodeAt(s);
      if (indent < 4 && (c === 96 || c === 126)) {
        let n = s;
        while (n < le && t.charCodeAt(n) === c) n++;
        const len = n - s;
        if (len >= 3 && !(c === 96 && has(t, n, le, 96))) {
          o.tok(s, le, "code");
          const lang = FENCE.get(t.slice(n, le).trim().split(/[\s{]/)[0].toLowerCase());
          let j = eol + 1, close = -1, closeEnd = -1, closeEol = end;
          while (j < end) {
            const e2 = eolOf(o, j, end), l2 = lineEnd(o, j, e2);
            let p = j;
            while (p < l2 && p - j < 3 && t.charCodeAt(p) === 32) p++;
            let q = p;
            while (q < l2 && t.charCodeAt(q) === c) q++;
            if (q - p >= len) {
              let r = q;
              while (r < l2 && isWs(t.charCodeAt(r))) r++;
              if (r === l2) { close = p; closeEnd = l2; closeEol = e2; break; }
            }
            j = e2 + 1;
          }
          const bodyEnd = close < 0 ? end : j;
          if (eol + 1 < bodyEnd) {
            o.to(eol + 1);
            if (lang) { lang(o, bodyEnd); o.to(bodyEnd); } else o.tok(eol + 1, bodyEnd, "code");
          }
          if (close >= 0) { o.tok(close, closeEnd, "code"); i = closeEol + 1; } else i = end;
          table = false; continue;
        }
      }
      if (indent < 4 && c === 35) {
        let n = s;
        while (n < le && t.charCodeAt(n) === 35) n++;
        if (n - s <= 6 && (n === le || t.charCodeAt(n) === 32 || t.charCodeAt(n) === 9)) { o.tok(s, le, "heading"); table = false; i = eol + 1; continue; }
      }
      if (indent < 4 && (c === 42 || c === 45 || c === 95)) {
        let n = 0, p = s;
        for (; p < le; p++) { const ch = t.charCodeAt(p); if (ch === c) n++; else if (ch !== 32 && ch !== 9) break; }
        if (p === le && n >= 3) { o.tok(s, le, "rule"); table = false; i = eol + 1; continue; }
      }
      if (table && isDelimRow(t, s, le)) { o.tok(s, le, "punct"); i = eol + 1; continue; }
      if (!table && eol < end && has(t, s, le, 124)) {
        const e3 = eolOf(o, eol + 1, end);
        if (isDelimRow(t, eol + 1, lineEnd(o, eol + 1, e3))) table = true;
      }
      let base = "";
      if (indent < 4) {
        while (s < le && t.charCodeAt(s) === 62) {
          o.tok(s, s + 1, "quote"); s++; base = "quote";
          while (s < le && (t.charCodeAt(s) === 32 || t.charCodeAt(s) === 9)) s++;
        }
      }
      const ch = t.charCodeAt(s);
      let m = s;
      if (ch === 45 || ch === 42 || ch === 43) m = s + 1;
      else if (isDigit(ch)) {
        let q = s;
        while (q < le && q - s < 9 && isDigit(t.charCodeAt(q))) q++;
        if (q < le && (t.charCodeAt(q) === 46 || t.charCodeAt(q) === 41)) m = q + 1;
      }
      if (m > s && m <= le && (m === le || t.charCodeAt(m) === 32 || t.charCodeAt(m) === 9)) {
        o.tok(s, m, "list", base);
        s = m;
        let p = s;
        while (p < le && t.charCodeAt(p) === 32) p++;
        const x = t.charCodeAt(p + 1);
        if (p + 2 < le && t.charCodeAt(p) === 91 && (x === 32 || x === 120 || x === 88) && t.charCodeAt(p + 2) === 93 &&
          (p + 3 === le || t.charCodeAt(p + 3) === 32)) { o.tok(p, p + 3, "list", base); s = p + 3; }
      }
      let p = inline(o, s, le, end, base, table), e = eol;
      while (p > e && p < end) {
        e = eolOf(o, p, end);
        p = inline(o, p, lineEnd(o, p, e), end, "", table);
      }
      i = p > e ? p : e + 1;
    }
  }

  const LANGS = new Map([["md", md], ["js", js], ["json", json], ["html", html], ["css", css]]);
  const EXT = new Map([["md", "md"], ["js", "js"], ["json", "json"], ["excalidraw", "json"], ["html", "html"], ["htm", "html"], ["css", "css"]]);

  // "md" | "js" | "json" | "html" | "css" | null, from the file extension.
  function langOf(path) {
    const m = /\.([^./\\]+)$/.exec(String(path || ""));
    return (m && EXT.get(m[1].toLowerCase())) || null;
  }

  // The text as HTML, tokens in <span class="t-NAME">. Unknown lang: the escaped text only.
  function highlight(text, lang) {
    text = text == null ? "" : String(text);
    const o = new Out(text);
    const fn = LANGS.get(lang);
    if (fn) {
      try { fn(o, text.length); } catch (e) { /* the rest of the text goes out bare */ }
    }
    o.to(text.length);
    return o.h.join("");
  }

  const api = { langOf, highlight };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Syntax = api;
})(this);

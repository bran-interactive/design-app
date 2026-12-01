const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("./syntax.js");

const decode = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
// The text again: tags removed, entities decoded.
function plain(html) { return decode(html.replace(/<span class="t-[a-z]+">|<\/span>/g, "")); }
// [class, text] for each span.
function spans(html) {
  const out = [];
  const re = /<span class="t-([a-z]+)">([^<]*)<\/span>/g;
  let m;
  while ((m = re.exec(html))) out.push([m[1], decode(m[2])]);
  return out;
}
function hl(text, lang) {
  const html = S.highlight(text, lang);
  assert.equal(plain(html), text, "fidelity");
  assert.doesNotMatch(html, /<span[^>]*>[^<]*<span/, "no nested spans");
  return spans(html);
}
function expect(text, lang, pairs) {
  const got = hl(text, lang);
  for (const [cls, s] of pairs) {
    assert.ok(got.some(([c, t]) => c === cls && t === s), `${lang}: expected t-${cls} "${s}" in ${JSON.stringify(got)}`);
  }
}
function absent(text, lang, cls, s) {
  assert.ok(!hl(text, lang).some(([c, t]) => c === cls && t === s), `${lang}: t-${cls} "${s}" not expected`);
}

test("langOf: from the extension, any case", () => {
  assert.equal(S.langOf("a/b/page.md"), "md");
  assert.equal(S.langOf("x.JS"), "js");
  assert.equal(S.langOf("d.json"), "json");
  assert.equal(S.langOf("board.excalidraw"), "json");
  assert.equal(S.langOf("w/index.html"), "html");
  assert.equal(S.langOf("old.HTM"), "html");
  assert.equal(S.langOf("s.css"), "css");
  assert.equal(S.langOf("notes.txt"), null);
  assert.equal(S.langOf("Makefile"), null);
  assert.equal(S.langOf("dir.md/file"), null);
  assert.equal(S.langOf(".constructor"), null);
  assert.equal(S.langOf(""), null);
  assert.equal(S.langOf(null), null);
});

test("no lang or an unknown lang: the escaped text only", () => {
  assert.equal(S.highlight(`a <b> & "c"`, null), "a &lt;b&gt; &amp; &quot;c&quot;");
  assert.equal(S.highlight("x", "cobol"), "x");
  assert.equal(S.highlight("", "md"), "");
  assert.equal(S.highlight(undefined, "js"), "");
});

test("js: main constructs", () => {
  const src = [
    "import { a as b } from './m.js';",
    "// line",
    "/* block */",
    "const n = 0x1F + 3.5e2 + 10n;",
    "async function go(x) {",
    "  if (x === null) return /ab+c/gi.test(s);",
    "  const o = { key: 'v', other: \"w\" };",
    "  for (const k of list) await o.run(k).size;",
    "  return `t ${x + 1} u`;",
    "}",
    "class Box extends Base { #hid = true; }",
    "const p = new Map(); const q = JSON.parse(s); const f = (y) => y / 2;",
  ].join("\n");
  expect(src, "js", [
    ["control", "import"], ["control", "as"], ["control", "from"], ["string", "'./m.js'"],
    ["comment", "// line"], ["comment", "/* block */"],
    ["keyword", "const"], ["number", "0x1F"], ["number", "3.5e2"], ["number", "10n"],
    ["keyword", "async"], ["keyword", "function"], ["func", "go"],
    ["control", "if"], ["keyword", "null"], ["control", "return"], ["regex", "/ab+c/gi"], ["func", "test"],
    ["prop", "key"], ["prop", "other"], ["string", "'v'"], ["string", '"w"'],
    ["control", "for"], ["keyword", "of"], ["control", "await"], ["func", "run"], ["prop", "size"],
    ["string", "`t "], ["keyword", "${"], ["keyword", "}"], ["string", " u`"],
    ["keyword", "class"], ["type", "Box"], ["keyword", "extends"], ["type", "Base"], ["prop", "#hid"], ["keyword", "true"],
    ["keyword", "new"], ["type", "Map"], ["type", "JSON"], ["func", "parse"], ["keyword", "=>"],
  ]);
  absent("const f = (y) => y / 2;", "js", "regex", "/ 2;");
  absent("a = b / c / d;", "js", "regex", "/ c /");
});

test("js: nested templates and unclosed constructs", () => {
  expect("`a${`b${c}d`}e`", "js", [["string", "`a"], ["string", "`b"], ["string", "d`"], ["string", "e`"]]);
  expect("x = 'open\ny = 1", "js", [["string", "'open"], ["number", "1"]]);
  expect("a /* open\nb", "js", [["comment", "/* open\nb"]]);
  expect("s = `open\nmore", "js", [["string", "`open\nmore"]]);
  expect("r = /[/]x/; z", "js", [["regex", "/[/]x/"]]);
});

test("json: keys, strings, numbers, constants", () => {
  expect('{\n  "name": "x",\n  "n": -1.5e3,\n  "ok": true,\n  "no": null,\n  "list": ["a", false]\n}', "json", [
    ["prop", '"name"'], ["string", '"x"'], ["prop", '"n"'], ["number", "-1.5e3"],
    ["keyword", "true"], ["keyword", "null"], ["keyword", "false"], ["string", '"a"'],
  ]);
  expect('{ "k" : 1 } // c', "json", [["prop", '"k"'], ["comment", "// c"]]);
  expect('{ "a\\"b": "c\\\\" }', "json", [["prop", '"a\\"b"'], ["string", '"c\\\\"']]);
});

test("css: selectors, properties, values, at-rules", () => {
  const src = [
    "/* c */",
    "@media (max-width: 600px) {",
    "  .card > a:hover, #main { color: #fff; margin: 0 -2px 1.5em; }",
    "}",
    ":root { --gap: 4px; }",
    "div { width: calc(100% - var(--gap)) !important; font-family: \"Fira\", monospace; background: url(img/a.png); }",
  ].join("\n");
  expect(src, "css", [
    ["comment", "/* c */"], ["control", "@media"], ["number", "600px"],
    ["selector", ".card"], ["selector", "a:hover"], ["selector", "#main"], ["selector", ":root"], ["selector", "div"],
    ["prop", "color"], ["value", "#fff"], ["prop", "margin"], ["number", "0"], ["number", "-2px"], ["number", "1.5em"],
    ["prop", "--gap"], ["number", "4px"], ["func", "calc"], ["number", "100%"], ["func", "var"],
    ["keyword", "!important"], ["string", '"Fira"'], ["value", "monospace"], ["func", "url"], ["string", "img/a.png"],
  ]);
});

test("html: tags, attributes, comments, entities, doctype", () => {
  const src = '<!DOCTYPE html>\n<!-- note -->\n<div class="a" data-x=1 hidden>Tom &amp; Jerry</div>\n<br/>';
  expect(src, "html", [
    ["punct", "<!"], ["tag", "DOCTYPE"], ["comment", "<!-- note -->"],
    ["punct", "<"], ["tag", "div"], ["attr", "class"], ["punct", "="], ["string", '"a"'],
    ["attr", "data-x"], ["string", "1"], ["attr", "hidden"], ["punct", ">"], ["keyword", "&amp;"],
    ["punct", "</"], ["punct", "/>"], ["tag", "br"],
  ]);
});

test("html: script as JS, style as CSS; </script> in a string still ends it", () => {
  const src = '<script>\nconst s = "</script>";\nif (a) b();\n</script>\n<style>p { color: red; }</style>\n<script type="application/json">{"k": 1}</script>';
  const got = hl(src, "html");
  const has = (c, t) => got.some(([a, b]) => a === c && b === t);
  assert.ok(has("keyword", "const"));
  assert.ok(has("string", '"'), "the string ends at </script>");
  assert.ok(!has("control", "if"), "the text after </script> is HTML");
  assert.ok(has("selector", "p") && has("prop", "color") && has("value", "red"));
  assert.ok(has("prop", '"k"') && has("number", "1"));
  expect('<script type="text/template"><b>x</b></script>', "html", [["tag", "script"]]);
  absent('<script type="text/template">if (x)</script>', "html", "control", "if");
});

test("md: block constructs", () => {
  const src = [
    "# Title `x`",
    "",
    "Text with **bold**, *it*, _it2_, `code`, [link](http://a.b/c) and ![img](p.png).",
    "- item one",
    "  1. sub",
    "- [ ] task",
    "- [x] done",
    "> quoted *it*",
    "",
    "---",
    "",
    "| A | B |",
    "| --- | :-: |",
    "| 1 | 2 |",
    "",
    "<!-- multi",
    "line -->after",
    "<b class=\"k\">tag</b> &amp; <https://x.y/z> snake_case_name",
  ].join("\n");
  expect(src, "md", [
    ["heading", "# Title `x`"], ["bold", "**bold**"], ["italic", "*it*"], ["italic", "_it2_"], ["code", "`code`"],
    ["link", "link"], ["url", "http://a.b/c"], ["link", "img"], ["url", "p.png"],
    ["list", "-"], ["list", "1."], ["list", "[ ]"], ["list", "[x]"],
    ["quote", ">"], ["quote", " quoted "], ["rule", "---"],
    ["punct", "|"], ["punct", "| --- | :-: |"],
    ["comment", "<!-- multi\nline -->"], ["tag", "b"], ["attr", "class"], ["keyword", "&amp;"], ["url", "https://x.y/z"],
  ]);
  absent("snake_case_name here", "md", "italic", "_case_");
  absent("a | b", "md", "punct", "|");
});

test("md: fences highlight in their language; mermaid and unknown stay code", () => {
  const src = "```js\nconst a = 1; // c\n```\n```json\n{\"k\": true}\n```\n```mermaid\nflowchart LR\n  A --> B\n```\n~~~~css\np { color: red; }\n~~~~\n```\nplain\n```";
  expect(src, "md", [
    ["code", "```js"], ["keyword", "const"], ["comment", "// c"], ["code", "```"],
    ["prop", '"k"'], ["keyword", "true"],
    ["code", "flowchart LR\n  A --> B\n"], ["selector", "p"], ["code", "~~~~"], ["code", "plain\n"],
  ]);
  expect("```js\nlet x = `open\n", "md", [["string", "`open\n"]]);
  expect("```html\n<script>let y = 2;</script>\n```\n# After", "md", [["tag", "script"], ["keyword", "let"], ["heading", "# After"]]);
  expect("Code DEC-00012 here", "md", []);
});

// ---------- fidelity ----------
const SAMPLES = {
  md: "# H\r\n\r\nText *a* **b** `c`\t \r\n- x\n> q\n```js\nlet s = `x${y}`;\r\n```\n| a | b |\n|---|---|\n<!-- c --> &lt; 😀\n```unclosed\ncode",
  js: "#!/usr/bin/env node\r\nconst a = `x${ {b: `y${c}`} }z`; /re[/]/g.test('q\\'') // 😀\r\n/* open",
  json: '{\r\n\t"a": [1, -2.5e+3, "\\u00e9 😀"],\r\n "b": {"c": null}  \n',
  html: '<!doctype html>\r\n<p class=x title="a>b">&copy; 😀<script>if (a < b) s = "</script>";</script><style>a{color:red}</style><!-- open',
  css: "@import url(x.css);\r\na:hover, .b > #c { color: #FFF; width: calc(1px + 2em) } /* 😀 \n@media screen { p { margin: -1px } }\n\"open",
};

test("fidelity: every sample in every language", () => {
  const all = Object.values(SAMPLES).concat(["", "\n", "\r\n", "\t", "  \n  ", "😀", "\uD83D", "a\rb", "x".repeat(5)]);
  for (const lang of ["md", "js", "json", "html", "css", null]) {
    for (const s of all) assert.equal(plain(S.highlight(s, lang)), s, `${lang}: ${JSON.stringify(s)}`);
  }
});

test("fidelity: random strings from a seed", () => {
  let seed = 12345;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) >>> 0; return (seed >>> 8) % n; };
  const parts = ["'", '"', "`", "${", "}", "{", "<", ">", "&", "&amp;", "/*", "*/", "//", "/", "\\", "</script>", "<script>", "<style>", "</style>",
    "```", "```js\n", "~~~", "\n", "\r\n", "\t", " ", "😀", "a", "Z", "1", "#", "*", "**", "_", "[", "](", ")", "|", "-", ">", ":", ";", "@", "!--", "<!--", "-->", "x=", "=\"", " ", "﻿"];
  for (let n = 0; n < 4000; n++) {
    let s = "";
    const len = rnd(60);
    for (let k = 0; k < len; k++) s += parts[rnd(parts.length)];
    for (const lang of ["md", "js", "json", "html", "css"]) {
      const out = plain(S.highlight(s, lang));
      if (out !== s) assert.fail(`${lang} seed run ${n}: ${JSON.stringify(s)}`);
    }
  }
});

test("adversarial inputs end fast", () => {
  const inputs = ['"'.repeat(50000), "'".repeat(50000), "<".repeat(50000), "`".repeat(50000), "${`".repeat(20000), "`${".repeat(20000) + "}`".repeat(20000),
    "/[".repeat(25000), "*a".repeat(25000), "[](".repeat(16000), "<a ".repeat(16000), "<!--".repeat(12000), "```\n".repeat(12000),
    "| a\n|-\n".repeat(8000), "a{b:".repeat(12000), "_x".repeat(25000), "` `` ```".repeat(5000)];
  for (const s of inputs) {
    for (const lang of ["md", "js", "json", "html", "css"]) {
      const t0 = Date.now();
      assert.equal(plain(S.highlight(s, lang)), s);
      const ms = Date.now() - t0;
      assert.ok(ms < 1000, `${lang} on ${JSON.stringify(s.slice(0, 12))}…: ${ms} ms`);
    }
  }
});

test("600 000 characters of HTML highlight fast", () => {
  const block = '<div class="row" data-id="7">\n  <!-- note -->\n  <a href="https://example.test/p?a=1&amp;b=2">Link &copy;</a>\n' +
    "  <script>\n    const x = { a: 1, b: 'two' }; if (x.a > 0) console.log(`v ${x.b}`); // c\n  </script>\n" +
    "  <style>.row > a:hover { color: #ABC; margin: 0 2px; }</style>\n</div>\n";
  const text = block.repeat(Math.ceil(600000 / block.length)).slice(0, 600000);
  S.highlight(text, "html");
  const t0 = process.hrtime.bigint();
  const html = S.highlight(text, "html");
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  console.log(`600 000 characters of HTML: ${ms.toFixed(1)} ms`);
  assert.equal(plain(html), text);
  assert.ok(ms < 1500, ms + " ms");
});

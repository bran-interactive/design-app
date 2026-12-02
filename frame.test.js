const test = require("node:test");
const assert = require("node:assert/strict");
const Frame = require("./frame.js");

const files = {
  "g/w/index.html": "<!doctype html>\n<html><head><title>W</title><link rel=\"stylesheet\" href=\"w.css\"><link rel=\"stylesheet\" href=\"https://fonts.example/x.css\"></head>" +
    "<body><script src=\"a.js\"></script><script src=\"https://cdn.example/x.js\"></script><script src=\"none.js\"></script><iframe src=\"tab.html#part\"></iframe></body></html>\n",
  "g/w/w.css": "body { color: red }",
  "g/w/a.js": "var s = '</script><b>x</b>';",
  "g/w/tab.html": "<!doctype html><html><head></head><body><a href=\"#x\">x</a></body></html>"
};
const cfg = (extra) => Object.assign({ path: "g/w/index.html", files, decs: { "DEC-00001": ["Decided", "A <title>"] }, hash: "", nested: false }, extra);

test("scripts and styles of the folder go in the page; others stay links", () => {
  const html = Frame.build(cfg());
  assert.ok(html.includes("<style>body { color: red }</style>"));
  assert.ok(html.includes("<link rel=\"stylesheet\" href=\"https://fonts.example/x.css\">"));
  assert.ok(html.includes("<script>var s = '<\\/script><b>x</b>';</script>"));
  assert.ok(html.includes("<script src=\"https://cdn.example/x.js\"></script>"));
  assert.ok(html.includes("<script src=\"none.js\"></script>"));
  assert.ok(!html.includes("href=\"w.css\""));
});

test("the runtime goes first in the head, with the files and the decisions as data no tag can end", () => {
  const html = Frame.build(cfg());
  const head = html.indexOf("<head>") + "<head>".length;
  assert.ok(html.startsWith("<script>(function runtime()", head));
  const runtime = html.slice(head, html.indexOf("</script>", head));
  assert.ok(!/<\/script|<!--/i.test(runtime.slice("<script>".length)));
  assert.ok(runtime.includes("\\u003ctitle>"));
  assert.ok(!html.slice(0, head).includes("<base"));
});

test("a frame of a folder page becomes a nested page: srcdoc, its own runtime, a base that keeps #x inside", () => {
  const html = Frame.build(cfg());
  const m = /<iframe srcdoc="([^"]*)"><\/iframe>/.exec(html);
  assert.ok(m);
  const inner = m[1].replace(/&quot;/g, "\"").replace(/&amp;/g, "&");
  assert.ok(inner.startsWith("<!doctype html><html><head><base href=\"about:srcdoc\"><script>(function runtime()"));
  assert.ok(inner.includes("\"path\":\"g/w/tab.html\""));
  assert.ok(inner.includes("\"hash\":\"part\""));
  assert.ok(inner.includes("\"nested\":true"));
});

test("paths resolve inside the repo only", () => {
  assert.equal(Frame.resolve("g/w/index.html", "a.js"), "g/w/a.js");
  assert.equal(Frame.resolve("g/w/index.html", "../x/b.js"), "g/x/b.js");
  assert.equal(Frame.resolve("g/w/index.html", "https://example.com/a.js"), null);
  assert.equal(Frame.resolve("g/w/index.html", "//example.com/a.js"), null);
});

test("a page with no head or doctype still gets the runtime first", () => {
  const html = Frame.build(cfg({ path: "g/w/bare.html", files: Object.assign({ "g/w/bare.html": "<p>hi</p>" }, files) }));
  assert.ok(html.startsWith("<script>(function runtime()"));
  assert.ok(html.endsWith("<p>hi</p>"));
});

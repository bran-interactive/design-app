const test = require("node:test");
const assert = require("node:assert/strict");
const L = require("./live.js");

const PAGE = "<table><tr><td>Alpha</td><td>Beta<span class=\"state\"><span class=\"dec\">DEC-00001</span></span></td></tr></table>";
const MORE = "<table><tr><td>New</td></tr><tr><td>Alpha</td><td>Beta<span class=\"state\"><span class=\"dec\">DEC-00001</span></span></td></tr></table>";

test("versionOf: the same source gives the same version, another source another", () => {
  assert.equal(L.versionOf(PAGE), L.versionOf(PAGE.slice()));
  assert.notEqual(L.versionOf(PAGE), L.versionOf(PAGE.replace("Alpha", "Alphb")));
  assert.notEqual(L.versionOf(PAGE), L.versionOf(MORE));
});

test("cellPart: the editable part of a cell stops at its state holder", () => {
  assert.equal(L.cellPart(PAGE, 0).text, "Alpha");
  assert.equal(L.cellPart(PAGE, 1).text, "Beta");
  assert.equal(L.cellPart(PAGE, 2), null);
});

test("setCell: changes the n-th cell of the source that the frame shows", () => {
  const v = L.versionOf(PAGE);
  assert.equal(L.setCell(PAGE, 1, "Beta", "Gamma", v), PAGE.replace("Beta", "Gamma"));
  assert.equal(L.setCell(PAGE, 1, "Other", "Gamma", v), null);
});

test("setCell: refuses when another tab added a cell before, even when the cell number now holds the same text", () => {
  const shown = L.versionOf(PAGE);
  const before = L.cellAt(MORE, 0, L.versionOf(MORE)).text;
  assert.equal(before, "New");
  assert.equal(L.cellAt(MORE, 0, shown), null);
  assert.equal(L.setCell(MORE, 0, before, "Changed", shown), null);
  assert.equal(L.setCell(MORE, 1, "Alpha", "Changed", shown), null);
});

test("fileUrl: the repo and the branch are one folder; pathOfFile gives the path back", () => {
  const base = "http://localhost:8780/";
  const root = new URL("files/", base).href;
  const main = L.fileUrl(base, "org/design", "main", "game one/proto/index.html");
  const other = L.fileUrl(base, "org/design", "feat/x", "game one/proto/index.html");
  assert.equal(main, "http://localhost:8780/files/org%2Fdesign%40main/game%20one/proto/index.html");
  assert.notEqual(main, other);
  assert.equal(L.pathOfFile(root, other), "game one/proto/index.html");
  assert.equal(L.pathOfFile(root, other + "?a=1#top"), "game one/proto/index.html");
  assert.ok(new URL("../kit/kit.js", other).href.startsWith(root + "org%2Fdesign%40feat%2Fx/"));
});

test("staleEntries: removes the cached files that the folder no longer has, only in that folder and branch", () => {
  const base = "http://localhost:8780/";
  const url = (branch, p) => L.fileUrl(base, "org/design", branch, p);
  const cached = [url("main", "g/proto/index.html"), url("main", "g/proto/old.js"), url("main", "g/proto/sub/gone.css"), url("main", "g/other/index.html"), url("feat", "g/proto/old.js")];
  const now = [url("main", "g/proto/index.html")];
  assert.deepEqual(L.staleEntries(cached, now, url("main", "g/proto/")), [url("main", "g/proto/old.js"), url("main", "g/proto/sub/gone.css")]);
});

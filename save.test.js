const test = require("node:test");
const assert = require("node:assert/strict");
const Save = require("./save.js");

test("newest: an older call is not current once a later call began", () => {
  const load = Save.newest();
  const first = load();
  assert.equal(first(), true);
  const second = load();
  assert.equal(first(), false);
  assert.equal(second(), true);
});

test("newest: each kind of call has its own counter", () => {
  const load = Save.newest(), rebase = Save.newest();
  const l = load();
  rebase();
  assert.equal(l(), true);
});

test("sentDraft: a draft goes only while it has the text that the save read", () => {
  assert.equal(Save.sentDraft({ text: "a" }, "a"), true);
  assert.equal(Save.sentDraft({ text: "b" }, "a"), false);
  assert.equal(Save.sentDraft({ text: "b" }, null), false);
  assert.equal(Save.sentDraft(undefined, null), false);
  assert.equal(Save.sentDraft({ deleted: true }, null), false);
});

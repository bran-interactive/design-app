// Decisions of the save flow with no DOM and no network. Pure: the app and the tests load it.
(function (root) {
  // One counter for one kind of call (a tree load, a rebase). Each call takes a ticket; ticket() is true while no
  // later call of that kind began.
  function newest() {
    let n = 0;
    return () => { const me = ++n; return () => me === n; };
  }

  // A draft goes after a save only when it still has the text that the save read: a draft written later stays.
  function sentDraft(d, text) {
    return !!d && !d.deleted && d.text === text;
  }

  const api = { newest, sentDraft };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Save = api;
})(this);

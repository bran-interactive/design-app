(function () {
  let C = { hidden: [], liveValues: [], tagStates: [], title: "" };
  const $ = (s, root) => (root || document).querySelector(s);
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const TOKEN = "design.token";
  const REPO = "design.repo";
  const CONFIG = ".design.json";
  let DRAFTS = "";
  let MARK = "";
  const EXCALIDRAW = new URL("vendor/excalidraw/", location.href).href;
  const LIBS = ["vendor/react.production.min.js", "vendor/react-dom.production.min.js", EXCALIDRAW + "excalidraw.production.min.js"];
  const LIVE_CSP = "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'";
  const TAG = /class="tag ([a-z]+)"/g;
  const MIME = { html: "text/html", htm: "text/html", js: "text/javascript", mjs: "text/javascript", css: "text/css", json: "application/json", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", md: "text/markdown", txt: "text/plain", excalidraw: "application/json" };
  const IMAGES = ["png", "jpg", "jpeg", "gif", "webp", "svg"];
  const NEW_BOARD = JSON.stringify({ type: "excalidraw", version: 2, source: "design", elements: [], appState: { viewBackgroundColor: "#ffffff", gridSize: null }, files: {} }, null, 2) + "\n";

  const S = { gh: null, head: null, files: new Map(), bytes: new Map(), drafts: {}, mark: null, path: null, cleanup: null, pending: [], busy: false, user: null, userReady: null, dec: { games: [], index: new Map() }, decFail: [], focus: null, redraw: null, wantAdd: null };
  const citeCache = new Map();
  let FOLDS = null;
  const swReady = "serviceWorker" in navigator ? navigator.serviceWorker.register("sw.js").then(() => navigator.serviceWorker.ready) : Promise.reject(new Error("This browser has no service worker."));
  swReady.catch(() => {});

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[c]);
  }
  function ext(p) { const m = /\.([^./]+)$/.exec(p); return m ? m[1].toLowerCase() : ""; }
  function mime(p) { return (MIME[ext(p)] || "application/octet-stream") + (/^text\/|json|svg/.test(MIME[ext(p)] || "") ? "; charset=utf-8" : ""); }
  function name(p) { return p.slice(p.lastIndexOf("/") + 1); }
  function folderOf(p) { return p.slice(0, p.lastIndexOf("/") + 1); }
  function visible(p) { return !C.hidden.some((h) => p.startsWith(h)) && !p.split("/").some((s) => s.startsWith(".")); }
  function filesUrl(p) { return new URL("files/" + p.split("/").map(encodeURIComponent).join("/"), location.href).href; }
  function resolve(base, rel) {
    const u = new URL(rel, "https://repo.invalid/" + base);
    return u.origin === "https://repo.invalid" ? decodeURIComponent(u.pathname.slice(1)) : null;
  }
  function isDecisions(p) { return /^[^/]+\/decisions\.json$/.test(p); }
  function gameOf(p) { const i = p.indexOf("/"); return i < 0 ? "" : p.slice(0, i); }
  function capital(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  function liveFoldersOf(paths) { return paths.filter((p) => kindOf(p) === "live").map(folderOf); }
  function kindOf(p) {
    if (isDecisions(p)) return "decisions";
    if (name(p) === "index.html" && folderOf(p)) return "live";
    const e = ext(p);
    if (e === "md") return "page";
    if (e === "excalidraw") return "board";
    if (IMAGES.includes(e) && e !== "svg") return "image";
    return "text";
  }
  function when(iso) {
    const d = new Date(iso);
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) + " " + d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  }

  function keep(key, value) {
    try { localStorage.setItem(key, value); return true; } catch (e) { return false; }
  }

  let toastTimer = 0;
  function toast(text) {
    const t = $("#toast");
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 5000);
  }

  function loadDrafts() {
    try { S.drafts = JSON.parse(localStorage.getItem(DRAFTS) || "{}") || {}; } catch (e) { S.drafts = {}; }
  }
  function storeDrafts() {
    try {
      if (Object.keys(S.drafts).length) localStorage.setItem(DRAFTS, JSON.stringify(S.drafts));
      else localStorage.removeItem(DRAFTS);
      return true;
    } catch (e) {
      toast("This device has no room for more unsaved changes. Save now.");
      return false;
    }
  }
  // The mark of a save that carries decisions ops: { sha, parent, tree, files: { path: ops sent }, paths: the other files }.
  // It stays until GitHub tells whether the commit sha is on the branch.
  function loadMark() {
    try { S.mark = JSON.parse(localStorage.getItem(MARK) || "null"); } catch (e) { S.mark = null; }
  }
  function storeMark() {
    try {
      if (S.mark) localStorage.setItem(MARK, JSON.stringify(S.mark));
      else localStorage.removeItem(MARK);
      return true;
    } catch (e) {
      return false;
    }
  }

  async function bytesOf(sha) {
    if (S.bytes.has(sha)) return S.bytes.get(sha);
    const cache = await caches.open("design-blobs");
    const key = new URL("blob/" + sha, location.href).href;
    const hit = await cache.match(key);
    let bytes;
    if (hit) bytes = new Uint8Array(await hit.arrayBuffer());
    else {
      bytes = await S.gh.blob(sha);
      await cache.put(key, new Response(bytes));
    }
    S.bytes.set(sha, bytes);
    return bytes;
  }
  async function baseText(p) {
    const f = S.files.get(p);
    return f ? dec.decode(await bytesOf(f.sha)) : null;
  }
  async function currentText(p) {
    const d = S.drafts[p];
    if (d) return d.deleted ? null : d.text;
    return baseText(p);
  }
  function exists(p) {
    const d = S.drafts[p];
    return d ? !d.deleted : S.files.has(p);
  }
  function allPaths() {
    const set = new Set(S.files.keys());
    Object.keys(S.drafts).forEach((p) => { if (S.drafts[p].deleted) set.delete(p); else set.add(p); });
    return [...set].sort();
  }

  function setDraft(p, text) {
    const f = S.files.get(p);
    const d = S.drafts[p] || { base: f ? f.sha : null };
    d.text = text;
    delete d.deleted;
    delete d.ops;
    delete d.seed;
    S.drafts[p] = d;
    storeDrafts();
    refreshSave();
    if (isDecisions(p)) refreshDecisions();
  }

  function readValues(L) {
    try { return localStorage.getItem(L.key); } catch (e) { return null; }
  }

  async function valueChanges() {
    const out = [];
    for (const L of C.liveValues) {
      const raw = readValues(L);
      if (!raw || raw === "{}") continue;
      const code = await Promise.all(L.scripts.map(currentText));
      if (code.some((c) => c === null)) continue;
      const w = {};
      const fake = { getItem: () => raw, setItem() {}, removeItem() {} };
      try {
        new Function("window", "localStorage", code.join("\n;\n"))(w, fake);
        const store = w[L.store];
        const changed = store.status().changed;
        if (!changed.length) continue;
        out.push({ path: L.output, kind: "values", text: store.exportText(), names: changed, chips: !!S.drafts[L.output], live: L, raw });
      } catch (err) {
        out.push({ path: L.output, kind: "error", names: [], live: L, error: err.message });
      }
    }
    return out;
  }

  async function changes() {
    const list = [];
    for (const p of Object.keys(S.drafts)) {
      const d = S.drafts[p];
      const f = S.files.get(p);
      if (d.deleted) {
        if (f) list.push({ path: p, kind: "deleted", base: d.base, before: await baseText(p), text: null });
        else delete S.drafts[p];
        continue;
      }
      // A copy of the ops: a save counts the ops of this text, not ops added later.
      if (!f) { list.push({ path: p, kind: "new", base: d.base, before: null, text: d.text, ops: d.ops && d.ops.slice() }); continue; }
      const before = await baseText(p);
      // While a mark is open, its drafts stay: the verdict drops their first ops.
      if (before === d.text) { if (!(S.mark && S.mark.files[p])) delete S.drafts[p]; continue; }
      list.push({ path: p, kind: "edited", base: d.base, before, text: d.text, ops: d.ops && d.ops.slice() });
    }
    for (const v of await valueChanges()) {
      if (v.kind === "error") { list.push(v); continue; }
      v.before = await baseText(v.path);
      if (v.before === v.text) continue;
      const i = list.findIndex((x) => x.path === v.path);
      if (i >= 0) list.splice(i, 1, v);
      else list.push(v);
    }
    storeDrafts();
    return list;
  }

  let refreshSeq = 0;
  async function refreshSave() {
    const seq = ++refreshSeq;
    let list;
    try { list = await changes(); } catch (err) { return S.pending; }
    if (seq !== refreshSeq) return list;
    S.pending = list;
    const n = list.filter((x) => x.kind !== "error").length;
    const btn = $("#save");
    btn.disabled = !n || S.busy;
    btn.textContent = S.busy ? "Saving..." : n ? "Save (" + n + ")" : "Saved";
    btn.classList.toggle("dirty", n > 0);
    document.title = (n ? "* " : "") + C.title;
    document.querySelectorAll("#files a[data-path]").forEach((a) => {
      const p = a.getAttribute("data-path");
      const f = folderOf(p);
      const on = list.some((x) => x.path === p || (a.classList.contains("livedoc") && x.path.startsWith(f)));
      a.classList.toggle("unsaved", on);
    });
    return list;
  }

  function summary(list) {
    const count = (f) => list.filter(f).length;
    const pages = count((x) => x.kind !== "values" && ext(x.path) === "md");
    const boards = count((x) => ext(x.path) === "excalidraw");
    const values = list.filter((x) => x.kind === "values").reduce((a, x) => a + x.names.length, 0);
    const decs = list.filter((x) => x.ops && x.ops.length);
    const other = list.length - pages - boards - count((x) => x.kind === "values") - decs.length;
    const parts = [];
    if (decs.length) parts.push(Decisions.describe([].concat(...decs.map((x) => x.ops))));
    if (pages) parts.push(pages + (pages === 1 ? " page" : " pages"));
    if (boards) parts.push(boards + (boards === 1 ? " board" : " boards"));
    if (values) parts.push(values + (values === 1 ? " value" : " values"));
    if (other) parts.push(other + (other === 1 ? " file" : " files"));
    return parts.join(", ");
  }

  function statOf(x) {
    if (x.kind === "values") return x.names.length + (x.names.length === 1 ? " value" : " values");
    if (x.ops && x.ops.length) return Decisions.describe(x.ops);
    const d = Diff.lines(x.before, x.text);
    return "+" + d.add + " -" + d.del;
  }

  function defaultMessage(list) {
    const word = { new: "add", edited: "change", deleted: "delete" };
    const lines = list.map((x) => x.kind === "values"
      ? "- " + x.live.label + " (" + x.path + "): " + x.names.join(", ") + (x.chips ? ", and status chips" : "")
      : x.ops && x.ops.length
        ? "- " + word[x.kind] + " " + x.path + ": " + statOf(x) + x.ops.map((op) => "\n  - " + Decisions.opLabel(op)).join("")
        : "- " + word[x.kind] + " " + x.path + " (" + statOf(x) + ")");
    return "Save: " + summary(list) + "\n\n" + lines.join("\n") + "\n";
  }

  function diffHtml(before, after) {
    const d = Diff.lines(before, after);
    const rows = Diff.hunks(d.ops, 2).map((o) => o[0] === "~"
      ? "<div class=\"dl gap\">...</div>"
      : "<div class=\"dl " + (o[0] === "+" ? "add" : o[0] === "-" ? "del" : "") + "\"><span>" + (o[0] === " " ? "" : o[0]) + "</span>" + esc(o[1].length > 4000 ? o[1].slice(0, 4000) + " ..." : o[1]) + "</div>");
    return "<div class=\"diff\">" + rows.join("") + "</div>";
  }

  function openDialog(title, html) {
    $("#dialogTitle").textContent = title;
    $("#dialogBody").innerHTML = html;
    $("#dialog").hidden = false;
    return $("#dialogBody");
  }
  function closeDialog() { $("#dialog").hidden = true; $("#dialogBody").innerHTML = ""; }

  // A decisions draft cannot be saved while a decisions file could not be read: the taken codes would be incomplete.
  // The same while the last save is not settled: its ops must not go a second time.
  function unreadDecisions() {
    if (S.mark && Object.keys(S.drafts).some(isDecisions)) return "Could not check the last save; try again.";
    if (!S.decFail.length || !Object.keys(S.drafts).some((p) => isDecisions(p) && !S.drafts[p].deleted)) return null;
    return "Could not read " + S.decFail.join(", ") + "; try again.";
  }

  // A Save refused because the last save could not be checked (a read keeps failing): check again, or discard every
  // decisions draft with the mark. With no decisions ops left, nothing can go twice; the drafts of other files stay.
  function showUnchecked() {
    const url = "https://github.com/" + C.repo + "/commit/" + S.mark.sha;
    const box = openDialog("The last save could not be checked", "<p>Your last save of decision changes got no answer, and GitHub cannot tell now whether it went in. Until it can, your decision changes are not sent again: sent twice, they would add the same rows twice.</p><p><a href=\"" + esc(url) + "\" target=\"_blank\" rel=\"noopener\">The commit of that save</a></p><div class=\"row\"><button id=\"markCheck\" type=\"button\">Check again</button><button id=\"markDiscard\" type=\"button\">Discard my pending decision changes</button></div>");
    $("#markCheck", box).addEventListener("click", async () => {
      closeDialog();
      await openSave();
      if (!S.mark && $("#dialog").hidden) toast("The last save is checked. Nothing to save.");
    });
    $("#markDiscard", box).addEventListener("click", async () => {
      if (!confirm("Discard all your unsaved decision changes? The changes of other files stay.")) return;
      const before = JSON.stringify(S.drafts), mark = S.mark;
      Object.keys(S.drafts).filter(isDecisions).forEach((p) => { delete S.drafts[p]; });
      S.mark = null;
      if (!storeDrafts() || !storeMark()) { S.drafts = JSON.parse(before); S.mark = mark; storeDrafts(); storeMark(); return; }
      closeDialog();
      await refreshDecisions();
      refreshSave();
      reopen();
    });
  }

  async function openSave() {
    if (S.busy) return;
    if (S.mark) {
      // The answer of the last save was lost: settle it before the drafts are shown.
      let notes = [];
      try { notes = await loadTree(await S.gh.head()); } catch (err) { /* the mark stays: the check below refuses */ }
      if (notes.some((x) => x.dropped.length || Object.keys(x.renumbered).length)) { tellRebase(notes, false); refreshSave(); return; }
    } else if (S.decFail.length) {
      // The last read failed: try again now.
      const notes = await rebaseDecisions();
      await refreshDecisions();
      if (notes.some((x) => x.dropped.length || Object.keys(x.renumbered).length)) { tellRebase(notes, false); refreshSave(); return; }
    }
    const unread = unreadDecisions();
    if (unread && S.mark) { showUnchecked(); return; }
    if (unread) { toast("Not saved: " + unread.charAt(0).toLowerCase() + unread.slice(1)); return; }
    const list = await refreshSave();
    const real = list.filter((x) => x.kind !== "error");
    if (!real.length) return;
    const badge = { new: "new", edited: "changed", deleted: "deleted", values: "values", error: "error" };
    const items = list.map((x, i) => {
      const body = x.kind === "error"
        ? "<p class=\"error\">The " + esc(x.live.label) + " cannot be read: " + esc(x.error) + "</p>"
        : diffHtml(x.before, x.text);
      return "<details class=\"change\"" + (list.length <= 3 ? " open" : "") + "><summary><span class=\"badge " + x.kind + "\">" + badge[x.kind] + "</span> <span class=\"cpath\">" + esc(x.path) + "</span> <span class=\"stat\">" + (x.kind === "error" ? "" : esc(statOf(x))) + "</span> <button type=\"button\" class=\"link\" data-discard=\"" + i + "\">Discard</button></summary>" + body + "</details>";
    }).join("");
    const box = openDialog("Save " + summary(real) + " in one commit", "<div class=\"changes\">" + items + "</div><label class=\"msg\">Commit message<textarea id=\"commitMsg\" rows=\"6\"></textarea></label><div class=\"row\"><button id=\"commit\" type=\"button\" class=\"save dirty\">Save</button></div>");
    const auto = defaultMessage(real);
    $("#commitMsg", box).value = auto;
    box.querySelectorAll("[data-discard]").forEach((b) => b.addEventListener("click", (e) => {
      e.preventDefault();
      const x = list[Number(b.getAttribute("data-discard"))];
      if (!confirm("Discard the unsaved change of " + x.path + "?")) return;
      discard(x).then(() => { closeDialog(); refreshSave().then((l) => { if (l.length) openSave(); }); reopen(); });
    }));
    $("#commit", box).addEventListener("click", (e) => {
      if (e.currentTarget.disabled) return;
      e.currentTarget.disabled = true;
      const typed = $("#commitMsg", box).value.trim();
      doSave(typed && typed !== auto.trim() ? typed : null);
    });
  }

  async function discard(x) {
    if (x.kind === "values" || x.kind === "error") {
      try { localStorage.removeItem(x.live.key); } catch (e) { return; }
      delete S.drafts[x.path];
      storeDrafts();
      return;
    }
    delete S.drafts[x.path];
    storeDrafts();
    if (isDecisions(x.path)) await refreshDecisions();
  }

  function conflictsOf(list) {
    return list.filter((x) => x.kind !== "values" && x.kind !== "error" && ((S.files.get(x.path) || {}).sha || null) !== (x.base || null));
  }

  function showConflicts(list) {
    // A decisions file: its text would replace the rows of the other save, so only "take".
    const raw = (x) => !x.ops || !x.ops.length || (S.drafts[x.path] || {}).seed !== undefined;
    const hint = (x) => !isDecisions(x.path) ? "" : "<p class=\"hint\">" + (raw(x) ? "Your text of this decisions file cannot replace the other save." : "Your pending decision changes could not be re-applied on the other save.") + "</p>";
    const rows = list.map((x, i) => "<div class=\"conflict\"><code>" + esc(x.path) + "</code>" + hint(x) +
      "<div class=\"row\">" + (isDecisions(x.path) ? "" : "<button type=\"button\" data-mine=\"" + i + "\">Keep mine</button>") + "<button type=\"button\" data-theirs=\"" + i + "\">Take the saved version</button></div></div>").join("");
    const box = openDialog("Another person saved the same files", "<p>Since you started to change these files, another save changed them too. For each file, keep your text (it replaces the other save) or take the saved version (your change goes). Then press Save again.</p>" + rows);
    box.querySelectorAll("[data-mine]").forEach((b) => b.addEventListener("click", () => {
      const x = list[Number(b.getAttribute("data-mine"))];
      S.drafts[x.path].base = (S.files.get(x.path) || {}).sha || null;
      storeDrafts();
      b.closest(".conflict").remove();
      if (!box.querySelector(".conflict")) { closeDialog(); refreshSave(); }
    }));
    box.querySelectorAll("[data-theirs]").forEach((b) => b.addEventListener("click", () => {
      const x = list[Number(b.getAttribute("data-theirs"))];
      delete S.drafts[x.path];
      storeDrafts();
      b.closest(".conflict").remove();
      reopen();
      if (!box.querySelector(".conflict")) { closeDialog(); refreshSave(); }
    }));
  }

  async function doSave(message) {
    let last = "";
    S.busy = true;
    refreshSave();
    try {
      const moved = [];
      for (let attempt = 0; attempt < 3; attempt++) {
        const head = await S.gh.head();
        let notes;
        if (head.commit !== S.head.commit || S.mark) notes = await loadTree(head);
        else { notes = await rebaseDecisions(); await refreshDecisions(); }
        const unread = unreadDecisions();
        if (unread && S.mark) { showUnchecked(); return; }
        if (unread) { toast("Not saved: " + unread.charAt(0).toLowerCase() + unread.slice(1)); return; }
        if (notes.some((n) => n.dropped.length)) { tellRebase(notes, true); return; }
        notes.forEach((n) => Object.keys(n.renumbered).forEach((c) => moved.push(c + " is now " + n.renumbered[c])));
        if (notes.some((n) => n.path === S.path)) reopen();
        const list = (await changes()).filter((x) => x.kind !== "error");
        if (!list.length) { closeDialog(); toast("Nothing to save."); return; }
        const conflicts = conflictsOf(list);
        if (conflicts.length) { showConflicts(conflicts); return; }
        const entries = list.map((x) => x.kind === "deleted"
          ? { path: x.path, mode: "100644", type: "blob", sha: null }
          : { path: x.path, mode: (S.files.get(x.path) || {}).mode || "100644", type: "blob", content: x.text });
        const files = {}, paths = [];
        list.forEach((x) => { if (x.ops && x.ops.length) files[x.path] = x.ops; else paths.push(x.path); });
        try {
          // The commit object first: the branch does not show it yet.
          const saved = await S.gh.makeCommit(S.head, entries, message || defaultMessage(list));
          if (Object.keys(files).length) {
            // The mark of this commit: if the answer of the branch move is lost, GitHub can tell later whether it went in.
            // Without the stored mark a lost answer plus a reload would add the same rows again: do not send.
            S.mark = { sha: saved.commit, parent: S.head.commit, tree: saved.tree, files, paths };
            if (!storeMark()) {
              S.mark = null;
              last = "Not saved: this browser could not store the save mark. Free some site storage and press Save again.";
              toast(last);
              return;
            }
          }
          // A 422 (another save moved the branch) leaves the mark: the next attempt settles it, then sends again.
          await S.gh.moveRef(saved.commit);
          if (S.mark && S.mark.sha === saved.commit) closeMark(S.mark, saved.commit, undefined, {});
          list.forEach((x) => {
            if (x.kind === "values") { if (readValues(x.live) === x.raw) localStorage.removeItem(x.live.key); delete S.drafts[x.path]; }
            else if (S.drafts[x.path] && (S.drafts[x.path].deleted ? x.kind === "deleted" : S.drafts[x.path].text === x.text)) delete S.drafts[x.path];
          });
          storeDrafts();
          await loadTree(saved);
          closeDialog();
          toast("Saved " + summary(list) + " (" + saved.commit.slice(0, 7) + ")." + (moved.length ? " Another save took codes first: " + moved.join(", ") + "." : ""));
          reopen();
          return;
        } catch (err) {
          if (err.status !== 422 && err.status !== 409) throw err;
        }
      }
      toast("Other saves came in at the same time. Press Save again.");
    } catch (err) {
      toast("Not saved: " + err.message);
    } finally {
      S.busy = false;
      if ($("#commit")) $("#commit").disabled = false;
      // The refresh stores the drafts again and can toast over the message.
      const done = refreshSave();
      if (last) done.then(() => toast(last));
    }
  }

  // A save whose answer was lost left its mark: ask GitHub whether its commit is on the branch, before any rebase.
  // Returns the head that came with the verdict, or null: no mark, or no verdict (a read failed; the mark stays).
  async function settleMark() {
    for (let attempt = 0; attempt < 3 && S.mark; attempt++) {
      const mark = S.mark;
      let head, compare;
      try { head = await S.gh.head(); } catch (err) { return null; }
      if (head.commit !== mark.sha && head.commit !== mark.parent) {
        try { compare = await S.gh.compare(mark.sha, head.commit); } catch (err) { return null; }
      }
      const verdict = Decisions.settle(mark, head.commit, compare, {}).verdict;
      if (verdict === "undecided") return null;
      if (verdict === "resend") {
        // The branch is still at the parent: move it to the same commit. Only this path sends again, never a new commit.
        try { await S.gh.moveRef(mark.sha); } catch (err) { if (err.status === 422 || err.status === 409) continue; return null; }
        head = { commit: mark.sha, tree: mark.tree };
      }
      // Landed: the drafts of the other files go when their text is the text of the commit.
      const sent = {};
      if (verdict !== "not landed") {
        try {
          const tree = await S.gh.tree(mark.tree);
          for (const p of mark.paths) {
            const f = tree.get(p);
            sent[p] = f ? dec.decode(await bytesOf(f.sha)) : null;
          }
        } catch (err) { /* those drafts stay; the check of a draft against its saved file still runs */ }
      }
      closeMark(mark, head.commit, compare, sent);
      return head;
    }
    return null;
  }

  // Applies the verdict on the mark once, with no wait between the check and the writes. When another tab closed the mark
  // first, its drafts are the drafts. sent: { path: text of the commit, or null when the commit has no such file }.
  function closeMark(mark, head, compare, sent) {
    let stored;
    try { stored = JSON.parse(localStorage.getItem(MARK) || "null"); } catch (e) { return; }
    if (!stored || stored.sha !== mark.sha) { S.mark = stored; loadDrafts(); return; }
    const ops = {};
    Object.keys(S.drafts).forEach((p) => { const d = S.drafts[p]; if (d.ops && !d.deleted) ops[p] = d.ops; });
    const res = Decisions.settle(mark, head, compare, ops);
    if (res.verdict !== "landed" && res.verdict !== "not landed") return;
    const before = JSON.stringify(S.drafts);
    if (res.verdict === "landed") {
      // A draft that does not start with the ops sent (discarded, then made again) stays as it is.
      Object.keys(mark.files).forEach((p) => { if (ops[p] && res.ops[p].length !== ops[p].length) { S.drafts[p].ops = res.ops[p]; delete S.drafts[p].seed; } });
      Object.keys(sent).forEach((p) => {
        const d = S.drafts[p];
        if (d && !d.ops && (d.deleted ? sent[p] === null : d.text === sent[p])) delete S.drafts[p];
      });
    }
    S.mark = null;
    // Dropped ops with the mark kept would be dropped twice: both are stored, or neither.
    if (!storeDrafts() || !storeMark()) { S.drafts = JSON.parse(before); S.mark = mark; storeDrafts(); storeMark(); }
  }

  async function loadTree(head) {
    head = (await settleMark()) || head;
    const files = await S.gh.tree(head.tree);
    S.head = head;
    S.files = files;
    $("#headLink").textContent = C.branch + " @ " + head.commit.slice(0, 7);
    $("#headLink").href = "https://github.com/" + C.repo + "/commit/" + head.commit;
    const notes = await rebaseDecisions();
    await refreshDecisions();
    renderFiles();
    return notes;
  }

  async function refreshDecisions() {
    const games = [];
    for (const p of allPaths().filter(isDecisions)) {
      let data = null, codes = [], error = null;
      try {
        const text = await currentText(p);
        try { data = Decisions.parse(text); } catch (err) { data = null; }
        codes = data ? Decisions.allCodes(data) : Decisions.codesIn(text);
      } catch (err) { error = err.message; }
      games.push({ game: gameOf(p), path: p, data, codes, error });
    }
    const index = new Map();
    games.forEach((g) => { if (g.data) Decisions.views(g.data).forEach((r) => { if (!index.has(r.code)) index.set(r.code, { game: g.game, path: g.path, row: r }); }); });
    S.dec = { games, index };
    document.querySelectorAll("#files [data-count]").forEach((el) => {
      const g = games.find((x) => x.game === el.getAttribute("data-count"));
      const n = g && g.data ? Decisions.attention(Decisions.views(g.data)) : 0;
      el.textContent = n ? String(n) : "";
    });
  }

  function decOptions(p) {
    const other = (c) => { const hit = S.dec.index.get(c); return !!hit && hit.path !== p; };
    const taken = (c) => S.dec.games.some((g) => g.path !== p && g.codes.includes(c));
    return { exists: other, taken };
  }

  // A decisions draft keeps its changes as ops. When the tree changes, re-apply the ops of all decisions drafts
  // on the fresh files, with one code sequence for all games; carry new codes into the other unsaved drafts.
  async function rebaseDecisions() {
    const notes = [];
    // The last save is not settled: a rebase now could send its ops a second time. No draft changes.
    if (S.mark) return notes;
    const items = [], moved = new Map(), failed = [];
    S.decFail = [];
    const paths = [...new Set([...S.files.keys(), ...Object.keys(S.drafts)])].filter(isDecisions).sort();
    for (const p of paths) {
      try {
        const d = S.drafts[p];
        const f = S.files.get(p);
        const changed = !!d && !!f && f.sha !== (d.base || null);
        if (d && d.ops && !d.deleted && !(changed && d.seed !== undefined && d.base)) {
          const text = changed ? await baseText(p) : d.seed !== undefined ? d.seed : f ? await baseText(p) : "";
          items.push({ path: p, text, ops: d.ops });
          moved.set(p, changed);
        } else {
          const text = d && !d.deleted ? d.text : f ? await baseText(p) : null;
          if (text !== null) items.push({ path: p, text, ops: null });
        }
      } catch (err) {
        failed.push(p);
      }
    }
    // One file that cannot be read: the taken codes would be incomplete, so no draft changes.
    if (failed.length) { S.decFail = failed; return notes; }
    let res;
    try { res = Decisions.rebaseAll(items); } catch (err) { S.decFail = items.map((it) => it.path); return notes; }
    res.files.forEach((r) => {
      const d = S.drafts[r.path];
      if (r.error) return;
      const changed = moved.get(r.path);
      const renumbered = Object.keys(r.renumbered).length > 0;
      if (!changed && r.text === d.text && !r.dropped.length && !renumbered && r.ops.length === d.ops.length) return;
      if (changed) { d.base = S.files.get(r.path).sha; delete d.seed; }
      d.text = r.text;
      d.ops = r.ops;
      notes.push({ path: r.path, renumbered: r.renumbered, dropped: r.dropped });
    });
    if (Object.keys(res.renumbered).length) {
      Object.keys(S.drafts).forEach((p) => {
        const d = S.drafts[p];
        if (isDecisions(p) || d.deleted || typeof d.text !== "string") return;
        const text = Decisions.renumberText(d.text, res.renumbered);
        if (text === d.text) return;
        const shown = S.path && (p === S.path || (kindOf(S.path) === "live" && p.startsWith(folderOf(S.path))));
        if (shown && S.cleanup) { S.cleanup(); S.cleanup = null; }
        d.text = Decisions.renumberText(d.text, res.renumbered);
        notes.push({ path: shown ? S.path : p, renumbered: {}, dropped: [] });
      });
    }
    if (notes.length) storeDrafts();
    return notes;
  }

  function tellRebase(notes, again) {
    const shown = notes.filter((n) => n.dropped.length || Object.keys(n.renumbered).length);
    if (!shown.length) return;
    openDialog("Another save changed the decisions", shown.map((n) => "<p><code>" + esc(n.path) + "</code>: your changes are now on top of the other save.</p>" +
      (Object.keys(n.renumbered).length ? "<p>New codes: " + Object.keys(n.renumbered).map((c) => esc(c) + " is now " + esc(n.renumbered[c])).join(", ") + ".</p>" : "") +
      (n.dropped.length ? "<p>Not applied (the rules do not allow it now):</p><ul>" + n.dropped.map((x) => "<li>" + esc(Decisions.opLabel(x.op)) + ": " + esc(x.error) + "</li>").join("") + "</ul>" : "")).join("") +
      (again ? "<p>Look at the table, then press Save again.</p>" : ""));
  }

  function folds() {
    if (!FOLDS) { try { FOLDS = JSON.parse(localStorage.getItem("design.folds." + C.repo) || "{}") || {}; } catch (e) { FOLDS = {}; } }
    return FOLDS;
  }
  function fold(key, summary, inner, open, cls) {
    const on = key in folds() ? folds()[key] : open;
    return "<details class=\"fold " + (cls || "") + "\" data-fold=\"" + esc(key) + "\"" + (on ? " open" : "") + "><summary>" + summary + "</summary><div class=\"fold-in\">" + inner + "</div></details>";
  }
  function plus(kind, where, label) {
    return "<button type=\"button\" class=\"plus\" data-new=\"" + kind + "\" data-where=\"" + esc(where) + "\" aria-label=\"" + esc(label) + "\" title=\"" + esc(label) + "\">+</button>";
  }

  function renderFiles() {
    const paths = allPaths().filter(visible);
    const liveFolders = liveFoldersOf(paths);
    const inLive = (p) => liveFolders.find((f) => p.startsWith(f));
    const games = paths.filter(isDecisions).map(gameOf);
    const link = (p, label, cls) => "<a href=\"#/" + esc(p) + "\" data-path=\"" + esc(p) + "\" class=\"" + (cls || "") + " k-" + kindOf(p) + "\">" + esc(label) + "</a>";
    const live = (f, label) => {
      const inner = paths.filter((p) => p.startsWith(f) && p !== f + "index.html");
      return link(f + "index.html", label, "livedoc") + fold("f:" + f, "Files", inner.map((p) => link(p, p.slice(f.length))).join(""), false, "inner");
    };
    const tree = (list, prefix) => {
      const files = [], dirs = new Map();
      list.forEach((p) => {
        const rest = p.slice(prefix.length), i = rest.indexOf("/");
        if (i < 0) { files.push(p); return; }
        const d = prefix + rest.slice(0, i + 1);
        if (!dirs.has(d)) dirs.set(d, []);
        dirs.get(d).push(p);
      });
      let html = files.map((p) => link(p, name(p).replace(/\.(md|excalidraw)$/, ""))).join("");
      [...dirs.keys()].sort().forEach((d) => {
        const label = d.slice(prefix.length).replace(/\/$/, "");
        html += liveFolders.includes(d) ? live(d, label) : fold("t:" + d, "<span class=\"label\">" + esc(label) + "</span>", tree(dirs.get(d), d), true);
      });
      return html;
    };
    let html = "";
    if (games.length) {
      html += fold("games", "<span class=\"label\">Games</span>" + plus("game", "", "New game"), games.map((g) => {
        const base = g + "/";
        const boards = [], pages = [], other = [];
        paths.forEach((p) => {
          if (!p.startsWith(base) || isDecisions(p) || inLive(p)) return;
          if (p.startsWith(base + "boards/")) boards.push(p);
          else if (p.startsWith(base + "pages/") || (ext(p) === "md" && !p.slice(base.length).includes("/"))) pages.push(p);
          else other.push(p);
        });
        const lives = liveFolders.filter((f) => f.startsWith(base));
        const count = "<span class=\"count\" data-count=\"" + esc(g) + "\"></span>";
        let inner = "<div class=\"navrow\">" + link(base + "decisions.json", "Decisions") + count + plus("decision", base + "decisions.json", "New decision") + "</div>";
        inner += fold("b:" + g, "<span class=\"label\">Boards</span>" + plus("board", base + "boards/", "New board"), tree(boards, base + "boards/"), true);
        inner += fold("p:" + g, "<span class=\"label\">Pages</span>" + plus("page", base + "pages/", "New page"), pages.filter((p) => !p.startsWith(base + "pages/")).map((p) => link(p, name(p).replace(/\.md$/, ""))).join("") + tree(pages.filter((p) => p.startsWith(base + "pages/")), base + "pages/"), true);
        if (lives.length) inner += fold("w:" + g, "<span class=\"label\">Workbench</span>", lives.map((f) => live(f, f.slice(base.length).replace(/\/$/, ""))).join(""), true);
        if (other.length) inner += fold("o:" + g, "<span class=\"label\">Files</span>", tree(other, base), false);
        return fold("g:" + g, "<span class=\"label\">" + esc(capital(g)) + "</span>" + count, inner, true, "game");
      }).join(""), true, "games");
    }
    html += tree(paths.filter((p) => !games.includes(gameOf(p))), "");
    $("#files").innerHTML = html;
    $("#newPage").parentNode.hidden = games.length > 0;
    refreshDecisions();
    markCurrent();
    refreshSave();
  }

  function markCurrent() {
    document.querySelectorAll("#files a[data-path]").forEach((a) => a.classList.toggle("on", a.getAttribute("data-path") === S.path));
  }

  function setTools(html) {
    $("#tools").innerHTML = html;
    return $("#tools");
  }

  function fileTools(p) {
    const t = setTools("<button type=\"button\" class=\"ghost\" id=\"fileHistory\">File history</button><button type=\"button\" class=\"ghost\" id=\"deleteFile\">Delete</button>");
    $("#fileHistory", t).addEventListener("click", () => showFileHistory(p));
    $("#deleteFile", t).addEventListener("click", () => deleteFile(p));
    return t;
  }

  function deleteFile(p) {
    if (!confirm("Delete " + p + "? The delete is saved with the next Save.")) return;
    if (S.files.has(p)) {
      S.drafts[p] = { base: S.files.get(p).sha, deleted: true };
    } else delete S.drafts[p];
    storeDrafts();
    renderFiles();
    location.hash = "#/";
  }

  function route() {
    const raw = decodeURIComponent(location.hash.replace(/^#\/?/, ""));
    const m = /^(.+)@(DEC-\d{5})$/.exec(raw);
    S.focus = m ? m[2] : null;
    if (m && m[1] === S.path && S.redraw) { focusDecision(S.focus); return; }
    open((m ? m[1] : raw) || C.home);
  }

  function reopen() {
    if (S.path) open(S.path);
  }

  async function open(p) {
    if (S.cleanup) { S.cleanup(); S.cleanup = null; }
    S.path = p;
    document.body.classList.remove("nav-open");
    $("#crumb").textContent = p;
    markCurrent();
    setTools("");
    const main = $("#main");
    if (!exists(p)) {
      main.innerHTML = "<div class=\"empty\"><p>The file <code>" + esc(p) + "</code> is not in the repo.</p><p><a href=\"#/\">Go to the home page</a></p></div>";
      return;
    }
    main.innerHTML = "<div class=\"empty\">Loading...</div>";
    try {
      const k = kindOf(p);
      if (k === "decisions") await viewDecisions(p, main);
      else if (k === "live") await viewLive(p, main);
      else if (k === "page") await viewPage(p, main);
      else if (k === "board") await viewBoard(p, main);
      else if (k === "image") await viewImage(p, main);
      else await viewText(p, main);
    } catch (err) {
      if (S.path === p) main.innerHTML = "<div class=\"empty error\">This file cannot be shown: " + esc(err.message) + "</div>";
    }
  }

  function renderMarkdown(text, p, into) {
    into.innerHTML = DOMPurify.sanitize(marked.parse(text || "", { gfm: true }));
    into.querySelectorAll("a[href]").forEach((a) => {
      const href = a.getAttribute("href");
      if (/^[a-z]+:/i.test(href) || href.startsWith("//")) { a.target = "_blank"; a.rel = "noopener"; return; }
      if (href.startsWith("#")) return;
      const target = resolve(p, href.split("#")[0]);
      if (target !== null) a.setAttribute("href", "#/" + (target.endsWith("/") ? target + "README.md" : target));
    });
    into.querySelectorAll("img[src]").forEach((img) => {
      const src = img.getAttribute("src");
      if (/^[a-z]+:/i.test(src) || src.startsWith("//")) return;
      const target = resolve(p, src);
      if (!target || !exists(target)) return;
      img.removeAttribute("src");
      fileBytes(target).then((bytes) => { img.src = URL.createObjectURL(new Blob([bytes], { type: mime(target) })); });
    });
    decChips(into);
    const diagrams = [...into.querySelectorAll("pre > code.language-mermaid")];
    if (diagrams.length) drawDiagrams(diagrams, into);
  }

  function decHref(code) {
    const hit = S.dec.index.get(code);
    return hit ? "#/" + hit.path + "@" + code : null;
  }

  function decChips(into) {
    const walk = document.createTreeWalker(into, NodeFilter.SHOW_TEXT);
    const hits = [];
    while (walk.nextNode()) {
      const n = walk.currentNode;
      if (/DEC-\d{5}/.test(n.nodeValue) && !n.parentNode.closest("pre, a")) hits.push(n);
    }
    hits.forEach((n) => {
      const out = document.createDocumentFragment();
      const text = n.nodeValue;
      let last = 0;
      text.replace(/DEC-\d{5}/g, (code, at) => {
        const hit = S.dec.index.get(code);
        const chip = document.createElement(hit ? "a" : "span");
        chip.className = "dec-chip " + (hit ? Decisions.statusClass(hit.row.status) : "unknown");
        chip.textContent = code + " ";
        const st = document.createElement("span");
        st.className = "st";
        st.textContent = hit ? hit.row.status : "unknown";
        chip.appendChild(st);
        if (hit) { chip.href = decHref(code); chip.title = hit.row.title; } else chip.title = "Unknown decision";
        out.append(text.slice(last, at), chip);
        last = at + code.length;
        return code;
      });
      out.append(text.slice(last));
      n.replaceWith(out);
    });
  }

  async function fileBytes(p) {
    const d = S.drafts[p];
    if (d && !d.deleted) return enc.encode(d.text);
    return bytesOf(S.files.get(p).sha);
  }

  async function viewPage(p, main) {
    const text = await currentText(p);
    if (S.path !== p) return;
    let mode = "read";
    try { mode = localStorage.getItem("design.pageMode") || "read"; } catch (e) { mode = "read"; }
    main.innerHTML = "<div class=\"page\"><textarea class=\"editor\" spellcheck=\"true\"></textarea><article class=\"md\"></article></div>";
    const page = $(".page", main), ta = $("textarea", main), view = $("article", main);
    ta.value = text || "";
    renderMarkdown(ta.value, p, view);
    const t = fileTools(p);
    t.insertAdjacentHTML("afterbegin", "<button type=\"button\" class=\"ghost\" id=\"mode\"></button>");
    const modeBtn = $("#mode", t);
    function setMode(m) {
      mode = m;
      page.classList.toggle("editing", m === "edit");
      modeBtn.textContent = m === "edit" ? "Done" : "Edit";
      keep("design.pageMode", m);
    }
    modeBtn.addEventListener("click", () => setMode(mode === "edit" ? "read" : "edit"));
    setMode(mode);
    let timer = 0;
    ta.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(() => { setDraft(p, ta.value); renderMarkdown(ta.value, p, view); }, 250);
    });
    S.cleanup = () => { clearTimeout(timer); if (ta.value !== (text || "")) setDraft(p, ta.value); };
  }

  async function viewText(p, main) {
    const text = await currentText(p);
    if (S.path !== p) return;
    main.innerHTML = "<div class=\"page editing code\"><textarea class=\"editor mono\" spellcheck=\"false\" wrap=\"off\"></textarea></div>";
    const ta = $("textarea", main);
    ta.value = text || "";
    fileTools(p);
    let timer = 0;
    ta.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(() => setDraft(p, ta.value), 250);
    });
    S.cleanup = () => { clearTimeout(timer); if (ta.value !== (text || "")) setDraft(p, ta.value); };
  }

  async function viewImage(p, main) {
    const bytes = await fileBytes(p);
    if (S.path !== p) return;
    const url = URL.createObjectURL(new Blob([bytes], { type: mime(p) }));
    main.innerHTML = "<div class=\"empty\"><img class=\"shown\" alt=\"\"></div>";
    $("img", main).src = url;
    fileTools(p);
    S.cleanup = () => URL.revokeObjectURL(url);
  }

  function decLink(code) {
    const href = decHref(code);
    return href ? "<a class=\"dec-link\" href=\"" + esc(href) + "\">" + esc(code) + "</a>" : "<span class=\"dec-unknown\" title=\"Unknown decision\">" + esc(code) + "</span>";
  }
  function decText(text) { return esc(text).replace(/DEC-\d{5}/g, (c) => decLink(c)); }
  function splitCodes(s) { return String(s).split(/[\s,;]+/).filter(Boolean); }
  function field(f, n) { const el = f.elements.namedItem(n); return el ? el.value : null; }

  function reviewLink(v) {
    if (/^https?:\/\//i.test(v)) return "<a href=\"" + esc(v) + "\" target=\"_blank\" rel=\"noopener\">" + esc(v) + "</a>";
    const p = v.replace(/^\/+/, "");
    return exists(p) ? "<a href=\"#/" + esc(p) + "\">" + esc(v) + "</a>" : decText(v);
  }

  function citeLink(p) {
    const f = liveFoldersOf(allPaths()).find((x) => p.startsWith(x));
    return "<a href=\"#/" + esc(f && ext(p) !== "md" ? f + "index.html" : p) + "\">" + esc(p) + "</a>";
  }

  // Code -> pages (markdown, and HTML/JS of live docs) whose text holds it. Blobs are cached by sha.
  async function citations() {
    const all = allPaths();
    const lives = liveFoldersOf(all);
    const list = all.filter((p) => visible(p) && !isDecisions(p) && (ext(p) === "md" || (/^(html?|m?js)$/.test(ext(p)) && lives.some((f) => p.startsWith(f)))));
    const map = new Map();
    let i = 0;
    const worker = async () => {
      while (i < list.length) {
        const p = list[i++];
        let codes = [];
        try {
          const d = S.drafts[p];
          if (d && !d.deleted) codes = Decisions.codesIn(d.text);
          else {
            const sha = S.files.get(p).sha;
            if (!citeCache.has(sha)) citeCache.set(sha, Decisions.codesIn(dec.decode(await bytesOf(sha))));
            codes = citeCache.get(sha);
          }
        } catch (err) { codes = []; }
        codes.forEach((c) => { if (!map.has(c)) map.set(c, []); map.get(c).push(p); });
      }
    };
    await Promise.all([0, 1, 2, 3, 4, 5].map(worker));
    map.forEach((l) => l.sort());
    return map;
  }

  function focusDecision(code) {
    const tr = code && document.getElementById("dec-" + code);
    if (!tr) { if (code) toast(code + " is not in this table."); return; }
    for (let el = tr.parentNode; el; el = el.parentNode) if (el.tagName === "DETAILS") el.open = true;
    tr.scrollIntoView({ block: "center" });
    tr.classList.remove("flash");
    void tr.offsetWidth;
    tr.classList.add("flash");
  }

  async function viewDecisions(p, main) {
    await refreshDecisions();
    if (S.path !== p) return;
    const game = gameOf(p);
    const unread = S.dec.games.find((x) => x.path === p && x.error);
    if (unread) {
      if (S.wantAdd === p) S.wantAdd = null;
      main.innerHTML = "<div class=\"decs\"><div class=\"dec-head\"><h2>" + esc(capital(game)) + "</h2></div><p class=\"error\">This file could not be read: " + esc(unread.error) + "</p><p class=\"hint\">Open it again when the connection is back.</p></div>";
      return;
    }
    const text = await currentText(p);
    if (S.path !== p) return;
    try { Decisions.parse(text); } catch (err) {
      if (S.wantAdd === p) S.wantAdd = null;
      $("#fileHistory", setTools("<button type=\"button\" class=\"ghost\" id=\"fileHistory\">File history</button>")).addEventListener("click", () => showFileHistory(p));
      main.innerHTML = "<div class=\"decs\"><div class=\"dec-head\"><h2>" + esc(capital(game)) + "</h2></div><p class=\"error\">This file does not parse: " + esc(err.message) + "</p>" +
        "<p class=\"hint\">The table cannot show it and takes no change until the file is fixed.</p><details class=\"change\"><summary>Text of the file</summary><pre class=\"mono\">" + esc(text) + "</pre></details></div>";
      return;
    }
    const t = setTools("<button type=\"button\" class=\"ghost\" id=\"addDec\">+ Decision</button><button type=\"button\" class=\"ghost\" id=\"fileHistory\">File history</button>");
    $("#addDec", t).addEventListener("click", () => addDecision(p));
    $("#fileHistory", t).addEventListener("click", () => showFileHistory(p));
    main.innerHTML = "<div class=\"decs\"></div>";
    const box = $(".decs", main);
    let data = null, cites = null, repo = "";
    const fillCites = () => {
      if (!cites) return;
      box.querySelectorAll("[data-cite]").forEach((td) => {
        const l = cites.get(td.getAttribute("data-cite")) || [];
        td.innerHTML = l.length ? l.map(citeLink).join("<br>") : "<span class=\"hint\">none</span>";
      });
    };
    const rowHtml = (r) => {
      const der = Decisions.derived(data, r);
      const codes = (l) => l.map(decLink).join(", ");
      const links = [];
      if (r.replaces.length) links.push("Replaces " + codes(r.replaces));
      if (r.blockedBy.length) links.push("Blocked by " + codes(r.blockedBy));
      if (r.review) links.push("Review " + reviewLink(r.review));
      if (r.reason) links.push("Reason: " + decText(r.reason));
      if (der.replacedBy.length) links.push("Replaced by " + codes(der.replacedBy));
      if (der.blocks.length) links.push("Blocks " + codes(der.blocks));
      if (der.proposed.length) links.push("Replacement proposed: " + codes(der.proposed));
      const issues = r.issues.map((n) => repo
        ? "<a target=\"_blank\" rel=\"noopener\" href=\"https://github.com/" + esc(repo) + "/issues/" + encodeURIComponent(n) + "\">#" + esc(n) + "</a>"
        : "#" + esc(n)).join(" ");
      const removed = r.status === "Removed";
      return "<tr id=\"dec-" + esc(r.code) + "\" data-code=\"" + esc(r.code) + "\" data-status=\"" + esc(r.status) + "\">" +
        "<td class=\"c-code\">" + decLink(r.code) + "</td>" +
        "<td class=\"c-main\"><b>" + esc(r.title) + "</b>" + (r.description ? "<div class=\"desc\">" + decText(r.description) + "</div>" : "") + "</td>" +
        "<td class=\"c-status\"><button type=\"button\" class=\"chip " + esc(Decisions.statusClass(r.status)) + "\" data-act=\"status\"" + (removed ? " disabled" : "") + ">" + esc(r.status || "no status") + "</button></td>" +
        "<td class=\"c-when\">" + esc(r.at) + " <span class=\"hint\">" + esc(r.by) + "</span></td>" +
        "<td class=\"c-links\">" + links.map((l) => "<div>" + l + "</div>").join("") + (removed ? "" : "<div class=\"acts\"><button type=\"button\" class=\"link\" data-act=\"links\">Edit links</button><button type=\"button\" class=\"link\" data-act=\"move\">Move</button></div>") + "</td>" +
        "<td class=\"c-state\" data-label=\"In code\">" + esc(r.codeState) + (issues ? " " + issues : "") + "</td>" +
        "<td class=\"c-cited\" data-label=\"Cited in\" data-cite=\"" + esc(r.code) + "\"><span class=\"hint\">...</span></td></tr>";
    };
    const thead = "<thead><tr><th>Code</th><th>Decision</th><th>Status</th><th>Changed</th><th>Links</th><th>In code</th><th>Cited in</th></tr></thead>";
    const draw = (focus) => {
      const g = S.dec.games.find((x) => x.path === p);
      if (!g || !g.data) return;
      data = g.data;
      repo = typeof data.codeRepo === "string" ? data.codeRepo : "";
      const secs = Decisions.sections(data);
      const n = Decisions.attention(Decisions.views(data));
      const bad = Decisions.unreadable(data);
      box.innerHTML = "<div class=\"dec-head\"><h2>" + esc(capital(game)) + "</h2>" + (n ? "<span class=\"count\" title=\"Need attention\">" + n + "</span>" : "") +
        (repo ? "<a class=\"hint\" target=\"_blank\" rel=\"noopener\" href=\"https://github.com/" + esc(repo) + "\">" + esc(repo) + "</a>" : "") + "</div>" +
        (bad.length ? fold("u:" + p, "<span class=\"label\">Unreadable rows</span><span class=\"count\">" + bad.length + "</span>",
          bad.map((r) => "<div class=\"dec-bad\"><span class=\"hint\">unreadable row</span><pre class=\"mono\">" + esc(JSON.stringify(r)) + "</pre></div>").join(""), true, "dec-area") : "") +
        (secs.length ? secs.map((s) => fold("a:" + p + ":" + s.area,
          "<span class=\"label\">" + esc(s.area || "No area") + "</span>" + (s.attention ? "<span class=\"count\">" + s.attention + "</span>" : ""),
          s.topics.map((tp) => (s.flat ? "" : "<h3 class=\"dec-topic\">" + esc(tp.topic || "No topic") + "</h3>") + "<table class=\"dec-table\">" + thead + "<tbody>" + tp.rows.map(rowHtml).join("") + "</tbody></table>").join("") || "<p class=\"hint\">No rows.</p>",
          true, "dec-area")).join("") : "<p class=\"empty\">No decisions yet.</p>");
      fillCites();
      if (focus) focusDecision(focus);
    };
    box.addEventListener("click", (e) => {
      const a = e.target.closest("a.dec-link");
      if (a && a.getAttribute("href") === location.hash) { e.preventDefault(); focusDecision(a.textContent); return; }
      const b = e.target.closest("[data-act]");
      if (!b) return;
      const row = Decisions.views(data).find((r) => r.code === b.closest("tr").getAttribute("data-code"));
      if (!row) return;
      const act = b.getAttribute("data-act");
      if (act === "status") statusDialog(p, row, data);
      else if (act === "links") linksDialog(p, row);
      else if (act === "move") moveDialog(p, row, data);
    });
    S.redraw = draw;
    S.cleanup = () => { S.redraw = null; };
    draw(S.focus);
    citations().then((m) => {
      cites = m;
      if (S.redraw !== draw) return;
      // The cited-in cells change the row heights: keep the row in view where it was (Safari has no scroll anchoring).
      const tr = S.focus && document.getElementById("dec-" + S.focus), top = tr && tr.getBoundingClientRect().top;
      fillCites();
      if (tr && top >= main.getBoundingClientRect().top && top < main.getBoundingClientRect().bottom) main.scrollTop += tr.getBoundingClientRect().top - top;
    });
    if (S.wantAdd === p) { S.wantAdd = null; addDecision(p); }
  }

  function lookupUser() {
    S.userReady = S.gh.user().then((u) => { S.user = u.login; window.DesignApp.user = u.login; $("#who").textContent = u.login; return u.login; });
    S.userReady.catch(() => {});
    return S.userReady;
  }

  async function signer() {
    if (S.user) return S.user;
    try { return await S.userReady; } catch (err) { /* the lookup at sign-in failed: ask again */ }
    try { return await lookupUser(); } catch (err) { return null; }
  }

  async function decisionOp(p, op) {
    if (op.op === "add" || op.op === "status") {
      const by = await signer();
      if (!by) throw new Error("Your GitHub name is not known yet. Try again in a moment.");
      op.by = by;
      op.at = Decisions.stamp();
    }
    await refreshDecisions();
    const unread = S.dec.games.find((g) => g.error);
    if (op.op === "add" && unread) throw new Error("Could not read " + unread.path + ". Try again.");
    const text = await currentText(p);
    if (text === null) throw new Error(p + " is not in the repo.");
    if (op.op === "add") op.code = Decisions.formatCode(Math.max(0, ...[].concat(...S.dec.games.map((g) => g.codes)).map(Decisions.codeNum)) + 1);
    const data = Decisions.parse(text);
    Decisions.apply(data, op, decOptions(p));
    const old = S.drafts[p] && !S.drafts[p].deleted ? S.drafts[p] : null;
    const d = old || { base: (S.files.get(p) || {}).sha || null };
    if (!d.ops) { d.ops = []; if (old) d.seed = text; }
    d.ops.push(op);
    d.text = Decisions.serialize(data);
    S.drafts[p] = d;
    storeDrafts();
    refreshSave();
    await refreshDecisions();
    if (S.redraw && S.path === p) S.redraw(op.code);
  }

  function onSubmit(box, run) {
    const form = $("form", box);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (form.busy) return;
      form.busy = true;
      const btn = $("[type=submit]", form);
      if (btn) btn.disabled = true;
      Promise.resolve().then(() => run(form)).then(closeDialog).catch((err) => { $("[data-err]", form).textContent = err.message; })
        .finally(() => { form.busy = false; if (btn) btn.disabled = false; });
    });
  }
  const formEnd = (label) => "<p class=\"error\" data-err></p><div class=\"row\"><button type=\"submit\" class=\"save dirty\">" + esc(label) + "</button></div>";

  function placeFields(data, area, topic) {
    return "<label>Area<input name=\"area\" list=\"decAreas\" required autocomplete=\"off\" value=\"" + esc(area) + "\"></label>" +
      "<label>Topic<input name=\"topic\" list=\"decTopics\" autocomplete=\"off\" value=\"" + esc(topic) + "\"></label>" +
      "<datalist id=\"decAreas\">" + Decisions.areaList(data).map((a) => "<option value=\"" + esc(a.name) + "\">").join("") + "</datalist><datalist id=\"decTopics\"></datalist>";
  }
  function wirePlace(box, data) {
    const area = $("[name=area]", box), topic = $("[name=topic]", box), list = $("#decTopics", box), areas = Decisions.areaList(data);
    const fill = () => {
      const a = areas.find((x) => x.name === area.value.trim());
      const topics = a ? a.topics : [...new Set([].concat(...areas.map((x) => x.topics)))];
      list.innerHTML = topics.map((t) => "<option value=\"" + esc(t) + "\">").join("");
      topic.required = !(a && !a.topics.length);
    };
    area.addEventListener("input", fill);
    fill();
  }

  function addDecision(p) {
    const g = S.dec.games.find((x) => x.path === p);
    if (!g || !g.data) { toast("This decisions file cannot be read."); return; }
    const box = openDialog("New decision", "<form class=\"decform\">" +
      "<label>Title<input name=\"title\" maxlength=\"60\" required autocomplete=\"off\"></label>" +
      "<label>Description<textarea name=\"description\" rows=\"5\"></textarea></label>" +
      placeFields(g.data, "", "") +
      "<label>Replaces (codes, optional)<input name=\"replaces\" autocomplete=\"off\" placeholder=\"DEC-00012\"></label>" + formEnd("Add") + "</form>");
    wirePlace(box, g.data);
    onSubmit(box, (f) => decisionOp(p, { op: "add", title: field(f, "title"), description: field(f, "description"), area: field(f, "area"), topic: field(f, "topic"), replaces: splitCodes(field(f, "replaces")) }));
    $("[name=title]", box).focus();
  }

  function statusDialog(p, row, data) {
    const to = Decisions.targets(row);
    if (!to.length) return;
    const box = openDialog(row.code + " status", "<p>" + esc(row.title) + "</p><div class=\"chips\">" + to.map((s) => "<button type=\"button\" class=\"chip " + Decisions.statusClass(s) + "\" data-to=\"" + esc(s) + "\">" + esc(s) + "</button>").join("") + "</div><form class=\"decform\" hidden></form>");
    const form = $("form", box);
    box.querySelectorAll("[data-to]").forEach((b) => b.addEventListener("click", () => {
      const s = b.getAttribute("data-to");
      box.querySelectorAll("[data-to]").forEach((x) => x.classList.toggle("on", x === b));
      const need = Decisions.needs(s);
      const input = need === "review" ? "<label>Review link (a URL or a path in the repo)<input name=\"field\" required autocomplete=\"off\" value=\"" + esc(row.review) + "\"></label>"
        : need === "blockedBy" ? "<label>Blocked by (codes)<input name=\"field\" required autocomplete=\"off\" value=\"" + esc(row.blockedBy.join(", ")) + "\"></label>"
        : need === "reason" ? "<label>Reason<textarea name=\"field\" rows=\"3\" required></textarea></label>" : "";
      const gone = s === "Decided" ? row.replaces.filter((c) => { const r = Decisions.views(data).find((x) => x.code === c); return r && r.status !== "Removed"; }) : [];
      const note = s === "Decided" ? "<p class=\"hint\">Decided is final." + (gone.length ? " This also sets Removed on " + esc(gone.join(", ")) + "." : "") + "</p>" : s === "Removed" ? "<p class=\"hint\">Removed is final. The row stays in the table.</p>" : "";
      form.innerHTML = input + note + formEnd("Set " + s);
      form.setAttribute("data-to", s);
      form.hidden = false;
      const el = $("[name=field]", form);
      if (el) el.focus();
    }));
    onSubmit(box, (f) => {
      const s = f.getAttribute("data-to");
      const need = Decisions.needs(s);
      const op = { op: "status", code: row.code, to: s };
      if (need) op[need] = need === "blockedBy" ? splitCodes(field(f, "field")) : field(f, "field");
      return decisionOp(p, op);
    });
  }

  function linksDialog(p, row) {
    const box = openDialog(row.code + " links", "<form class=\"decform\">" +
      (row.status === "Decided" ? "" : "<label>Replaces (codes)<input name=\"replaces\" autocomplete=\"off\" value=\"" + esc(row.replaces.join(", ")) + "\"></label>") +
      "<label>Blocked by (codes)<input name=\"blockedBy\" autocomplete=\"off\" value=\"" + esc(row.blockedBy.join(", ")) + "\"></label>" +
      "<label>Review (a URL or a path in the repo)<input name=\"review\" autocomplete=\"off\" value=\"" + esc(row.review) + "\"></label>" + formEnd("Apply") + "</form>");
    onSubmit(box, (f) => {
      const op = { op: "links", code: row.code };
      const replaces = field(f, "replaces");
      if (replaces !== null && splitCodes(replaces).join() !== row.replaces.join()) op.replaces = splitCodes(replaces);
      if (splitCodes(field(f, "blockedBy")).join() !== row.blockedBy.join()) op.blockedBy = splitCodes(field(f, "blockedBy"));
      if (field(f, "review").trim() !== row.review) op.review = field(f, "review").trim();
      return Object.keys(op).length > 2 ? decisionOp(p, op) : null;
    });
  }

  function moveDialog(p, row, data) {
    const box = openDialog(row.code + " area and topic", "<form class=\"decform\">" + placeFields(data, row.area, row.topic) + formEnd("Move") + "</form>");
    wirePlace(box, data);
    onSubmit(box, (f) => {
      const area = field(f, "area").trim(), topic = field(f, "topic").trim();
      return area === row.area && topic === row.topic ? null : decisionOp(p, { op: "move", code: row.code, area, topic });
    });
  }

  function newDecision(p) {
    if (S.path === p && S.redraw) addDecision(p);
    else { S.wantAdd = p; location.hash = "#/" + p; }
  }

  async function syncFolder(folder) {
    await swReady;
    const cache = await caches.open("design-files");
    const paths = allPaths().filter((p) => p.startsWith(folder));
    await Promise.all(paths.map((p) => cacheFile(cache, p)));
  }

  function tagsOf(text) {
    const scripts = [];
    text.replace(/<script\b[\s\S]*?<\/script>/gi, (m, at) => { scripts.push([at, at + m.length]); return m; });
    const out = [];
    let m;
    TAG.lastIndex = 0;
    while ((m = TAG.exec(text))) out.push({ at: m.index, end: m.index + m[0].length, state: m[1], code: scripts.some(([a, b]) => m.index >= a && m.index < b) });
    return out;
  }

  function liveHtml(text) {
    let out = "", last = 0;
    tagsOf(text).forEach((t, n) => {
      if (t.code) return;
      out += text.slice(last, t.end) + " data-at=\"" + n + "\"";
      last = t.end;
    });
    out += text.slice(last);
    const script = "<script src=\"" + new URL("inplace.js", location.href).href + "\"></script>";
    const body = out.lastIndexOf("</body>");
    return body < 0 ? out + script : out.slice(0, body) + script + out.slice(body);
  }

  async function cacheFile(cache, p) {
    const bytes = await fileBytes(p);
    const html = ext(p) === "html" || ext(p) === "htm";
    const headers = { "Content-Type": mime(p) };
    if (html) headers["Content-Security-Policy"] = LIVE_CSP;
    await cache.put(filesUrl(p), new Response(html ? liveHtml(dec.decode(bytes)) : bytes, { headers }));
  }

  async function editSource(p, change) {
    const text = await currentText(p);
    if (text === null) throw new Error(p + " is not in the repo.");
    const out = change(text);
    if (out === null) throw new Error("The text in " + p + " is not as the page shows it. Load the page again.");
    setDraft(p, out);
    await cacheFile(await caches.open("design-files"), p);
  }

  function editTag(p, n, from, to) {
    return editSource(p, (text) => {
      const t = tagsOf(text)[n];
      if (!t || t.state !== from) return null;
      return text.slice(0, t.at) + "class=\"tag " + to + "\"" + text.slice(t.end);
    });
  }

  function editState(p, key, from, to) {
    return editSource(p, (text) => {
      const lines = text.split("\n");
      const hits = lines.filter((l) => l.includes(key));
      if (hits.length !== 1) return null;
      const i = lines.indexOf(hits[0]);
      const re = new RegExp("(\"?state\"?\\s*:\\s*\")" + from + "\"");
      if (!re.test(lines[i])) return null;
      lines[i] = lines[i].replace(re, "$1" + to + '"');
      return lines.join("\n");
    });
  }

  async function viewLive(p, main) {
    const folder = folderOf(p);
    await syncFolder(folder);
    if (S.path !== p) return;
    main.innerHTML = "<iframe class=\"livedoc\" title=\"" + esc(folder) + "\"></iframe>";
    const frame = $("iframe", main);
    frame.src = filesUrl(p);
    const L = C.liveValues.find((l) => l.output.startsWith(folder));
    const t = setTools("<a class=\"ghost btn\" target=\"_blank\" rel=\"noopener\" href=\"" + esc(filesUrl(p)) + "\">Full screen</a><button type=\"button\" class=\"ghost\" id=\"fileHistory\">File history</button>");
    $("#fileHistory", t).addEventListener("click", () => showFileHistory(L ? L.output : p));
    const onStorage = (e) => { if (!e.key || C.liveValues.some((l) => l.key === e.key)) refreshSave(); };
    window.addEventListener("storage", onStorage);
    const poll = setInterval(refreshSave, 3000);
    S.cleanup = () => { window.removeEventListener("storage", onStorage); clearInterval(poll); };
  }

  function loadScript(src) {
    return new Promise((ok, fail) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = ok;
      s.onerror = () => fail(new Error("Cannot load " + src));
      document.head.appendChild(s);
    });
  }
  let excalidraw = null;
  function loadExcalidraw() {
    if (!excalidraw) {
      window.EXCALIDRAW_ASSET_PATH = EXCALIDRAW;
      excalidraw = LIBS.reduce((p, src) => p.then(() => loadScript(src)), Promise.resolve()).then(() => window.ExcalidrawLib);
      excalidraw.catch(() => { excalidraw = null; });
    }
    return excalidraw;
  }

  let mermaidLib = null, diagramId = 0;
  function loadMermaid() {
    if (!mermaidLib) {
      mermaidLib = loadScript("vendor/mermaid.min.js").then(() => {
        window.mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: "base",
          themeVariables: { darkMode: true, fontFamily: "system-ui, -apple-system, \"Segoe UI\", sans-serif", background: "#17191c", primaryColor: "#2a2e34", primaryTextColor: "#e8e6e1", primaryBorderColor: "#4f9d74", secondaryColor: "#202328", tertiaryColor: "#202328", lineColor: "#9aa0a8", textColor: "#e8e6e1", edgeLabelBackground: "#17191c", noteBkgColor: "#3a2e14", noteTextColor: "#f0c674", noteBorderColor: "#d08a3a" }
        });
        return window.mermaid;
      });
      mermaidLib.catch(() => { mermaidLib = null; });
    }
    return mermaidLib;
  }

  async function drawDiagrams(blocks, into) {
    let M;
    try { M = await loadMermaid(); } catch (err) { return; }
    for (const code of blocks) {
      const pre = code.parentNode;
      if (!into.contains(pre)) continue;
      const id = "diagram" + (++diagramId);
      try {
        const out = await M.render(id, code.textContent);
        if (!into.contains(pre)) continue;
        const box = document.createElement("div");
        box.className = "diagram";
        box.innerHTML = out.svg;
        const svg = $("svg", box);
        if (svg) svg.style.minWidth = svg.style.maxWidth;
        pre.replaceWith(box);
      } catch (err) {
        const left = document.getElementById("d" + id);
        if (left) left.remove();
        if (into.contains(pre)) pre.insertAdjacentHTML("afterend", "<p class=\"error\">This diagram cannot be shown: " + esc(String(err.message || err).split("\n")[0].replace(/:$/, "")) + "</p>");
      }
    }
  }

  function parseBoard(text, X) {
    const data = JSON.parse(text || NEW_BOARD);
    let elements = Array.isArray(data.elements) ? data.elements : [];
    if (elements.some((e) => e.version === undefined)) elements = X.convertToExcalidrawElements(elements, { regenerateIds: false });
    return { elements, appState: data.appState || {}, files: data.files || {} };
  }

  function boardJson(X, elements, appState, files) {
    const data = JSON.parse(X.serializeAsJSON(elements.filter((e) => !e.isDeleted), appState, files, "local"));
    data.source = "design";
    data.appState = { viewBackgroundColor: appState.viewBackgroundColor || "#ffffff", gridSize: appState.gridSize || null };
    return JSON.stringify(data, null, 2) + "\n";
  }

  async function viewBoard(p, main) {
    const [X, text] = await Promise.all([loadExcalidraw(), currentText(p)]);
    if (S.path !== p) return;
    const scene = parseBoard(text, X);
    main.innerHTML = "<div class=\"board\"></div>";
    fileTools(p);
    let api = null, last = null, timer = 0, touched = false;
    const holder = $(".board", main);
    const touch = () => { touched = true; };
    ["pointerdown", "keydown", "drop", "paste"].forEach((e) => holder.addEventListener(e, touch, true));
    const snapshot = () => boardJson(X, api.getSceneElementsIncludingDeleted(), api.getAppState(), api.getFiles());
    const onChange = () => {
      if (!api) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const json = snapshot();
        if (!touched || last === null) { last = json; return; }
        if (json !== last) { last = json; setDraft(p, json); }
      }, 400);
    };
    const root = ReactDOM.createRoot(holder);
    root.render(React.createElement(X.Excalidraw, {
      theme: "dark",
      initialData: { elements: scene.elements, appState: Object.assign({}, scene.appState, { collaborators: new Map() }), files: scene.files, scrollToContent: true },
      excalidrawAPI: (a) => { api = a; setTimeout(() => { if (api && last === null) last = snapshot(); }, 300); },
      onChange,
      UIOptions: { canvasActions: { loadScene: false, saveToActiveFile: false, export: { saveFileToDisk: true } } }
    }));
    S.cleanup = () => {
      clearTimeout(timer);
      if (api && touched && last !== null) { const json = snapshot(); if (json !== last) setDraft(p, json); }
      root.unmount();
    };
  }

  async function boardSvg(text) {
    const X = await loadExcalidraw();
    const scene = parseBoard(text, X);
    const svg = await X.exportToSvg({ elements: scene.elements, appState: Object.assign({}, scene.appState, { exportBackground: true, exportWithDarkMode: true }), files: scene.files });
    svg.removeAttribute("width");
    svg.removeAttribute("height");
    svg.classList.add("shown");
    return svg;
  }

  async function showFileHistory(p) {
    const box = openDialog("History of " + p, "<p>Loading...</p>");
    try {
      const commits = await S.gh.commits(p);
      if (!commits.length) { box.innerHTML = "<p>This file has no saves yet.</p>"; return; }
      box.innerHTML = "<div class=\"commits\">" + commits.map((c, i) => "<button type=\"button\" class=\"commit\" data-i=\"" + i + "\"><b>" + esc(c.commit.message.split("\n")[0]) + "</b><span>" + esc((c.author && c.author.login) || c.commit.author.name) + " &middot; " + esc(when(c.commit.author.date)) + " &middot; " + esc(c.sha.slice(0, 7)) + "</span></button>").join("") + "</div><div id=\"version\"></div>";
      box.querySelectorAll(".commit").forEach((b) => b.addEventListener("click", () => showVersion(p, commits[Number(b.getAttribute("data-i"))], box)));
    } catch (err) {
      box.innerHTML = "<p class=\"error\">" + esc(err.message) + "</p>";
    }
  }

  async function showVersion(p, c, box) {
    const out = $("#version", box);
    out.innerHTML = "<p>Loading...</p>";
    const sha = await S.gh.shaAt(p, c.sha);
    if (!sha) { out.innerHTML = "<p>The file is not in this save.</p>"; return; }
    const text = dec.decode(await bytesOf(sha));
    const now = await currentText(p);
    const k = kindOf(p);
    out.innerHTML = "<div class=\"vhead\"><b>" + esc(c.sha.slice(0, 7)) + "</b> " + esc(when(c.commit.author.date)) + "<span class=\"grow\"></span><button type=\"button\" id=\"vDiff\" class=\"ghost\">Changes from this version to now</button>" + (k === "decisions" ? "" : "<button type=\"button\" id=\"vRestore\">Restore this version</button>") + "</div><div id=\"vBody\" class=\"vbody\"></div>";
    const body = $("#vBody", out);
    if (k === "page") { const a = document.createElement("article"); a.className = "md"; renderMarkdown(text, p, a); body.appendChild(a); }
    else if (k === "board") body.appendChild(await boardSvg(text));
    else body.innerHTML = "<pre class=\"mono\">" + esc(text.length > 200000 ? text.slice(0, 200000) + "\n..." : text) + "</pre>";
    $("#vDiff", out).addEventListener("click", () => { body.innerHTML = diffHtml(text, now); });
    if (k !== "decisions") $("#vRestore", out).addEventListener("click", () => {
      if (S.cleanup) { S.cleanup(); S.cleanup = null; }
      setDraft(p, text);
      closeDialog();
      toast("Restored. Save to keep it.");
      open(S.path);
    });
  }

  async function showAllHistory(page) {
    const box = openDialog("All saves", "<p>Loading...</p>");
    try {
      const commits = await S.gh.commits(null, page);
      box.innerHTML = "<div class=\"commits\">" + commits.map((c, i) => "<button type=\"button\" class=\"commit\" data-i=\"" + i + "\"><b>" + esc(c.commit.message.split("\n")[0]) + "</b><span>" + esc((c.author && c.author.login) || c.commit.author.name) + " &middot; " + esc(when(c.commit.author.date)) + " &middot; " + esc(c.sha.slice(0, 7)) + "</span></button>").join("") + "</div>" + (commits.length === 30 ? "<button type=\"button\" class=\"ghost\" id=\"older\">Older saves</button>" : "") + "<div id=\"version\"></div>";
      if ($("#older", box)) $("#older", box).addEventListener("click", () => showAllHistory((page || 1) + 1));
      box.querySelectorAll(".commit").forEach((b) => b.addEventListener("click", async () => {
        const c = commits[Number(b.getAttribute("data-i"))];
        const out = $("#version", box);
        out.innerHTML = "<p>Loading...</p>";
        const full = await S.gh.commit(c.sha);
        out.innerHTML = "<div class=\"vhead\"><b>" + esc(c.sha.slice(0, 7)) + "</b> " + esc(when(c.commit.author.date)) + " <a target=\"_blank\" rel=\"noopener\" href=\"" + esc(full.html_url) + "\">on GitHub</a></div><pre class=\"cmsg\">" + esc(full.commit.message) + "</pre>" + full.files.map((f) => "<details class=\"change\"><summary><span class=\"badge " + esc(f.status) + "\">" + esc(f.status) + "</span> <span class=\"cpath\">" + esc(f.filename) + "</span> <span class=\"stat\">+" + f.additions + " -" + f.deletions + "</span> " + (exists(f.filename) ? "<a href=\"#/" + esc(f.filename) + "\" class=\"openf\">Open</a>" : "") + "</summary>" + patchHtml(f.patch) + "</details>").join("");
        out.querySelectorAll(".openf").forEach((a) => a.addEventListener("click", closeDialog));
        out.scrollIntoView({ behavior: "smooth", block: "start" });
      }));
    } catch (err) {
      box.innerHTML = "<p class=\"error\">" + esc(err.message) + "</p>";
    }
  }

  function patchHtml(patch) {
    if (!patch) return "<p class=\"hint\">No text diff (a big file or a binary file).</p>";
    return "<div class=\"diff\">" + patch.split("\n").map((l) => "<div class=\"dl " + (l.startsWith("+") ? "add" : l.startsWith("-") ? "del" : l.startsWith("@@") ? "gap" : "") + "\">" + esc(l.length > 4000 ? l.slice(0, 4000) + " ..." : l) + "</div>").join("") + "</div>";
  }

  function slugOf(label) {
    return label.trim().toLowerCase().replace(/[^a-z0-9/._-]+/g, "-").replace(/^-+|-+$/g, "").replace(/^\/+/, "");
  }

  function newFile(kind, folder) {
    const suffix = kind === "board" ? ".excalidraw" : ".md";
    const label = prompt(kind === "board" ? "Name of the new board" : "Name of the new page. Put a folder first to choose the folder (for example: notes/zones).", "");
    if (!label) return;
    let p = slugOf(label);
    if (!p) return;
    if (folder) p = folder + p;
    else if (!p.includes("/")) p = (kind === "board" ? "boards/" : "decisions/") + p;
    if (!p.endsWith(suffix)) p += suffix;
    if (!exists(p)) setDraft(p, kind === "board" ? NEW_BOARD : "# " + label.trim().split("/").pop() + "\n\n");
    if (kind !== "board") keep("design.pageMode", "edit");
    renderFiles();
    location.hash = "#/" + p;
  }

  function newGame() {
    const label = prompt("Name of the new game", "");
    if (!label) return;
    const g = slugOf(label).replace(/\/+/g, "-").replace(/^-+|-+$/g, "");
    if (!g) return;
    const p = g + "/decisions.json";
    if (!exists(p)) {
      if (!exists(g + "/README.md")) setDraft(g + "/README.md", "# " + label.trim() + "\n");
      setDraft(p, Decisions.serialize({ codeRepo: "", areas: [], rows: [] }));
    }
    renderFiles();
    location.hash = "#/" + p;
  }

  async function checkRemote() {
    if (!S.gh || S.busy || document.hidden) return;
    try {
      const head = await S.gh.head();
      if (head.commit === S.head.commit && !S.mark) return;
      const before = S.path ? (S.files.get(S.path) || {}).sha : null;
      const folder = S.path && kindOf(S.path) === "live" ? folderOf(S.path) : null;
      const old = folder ? [...S.files].filter(([p]) => p.startsWith(folder)).map(([p, f]) => p + f.sha).join() : "";
      const notes = await loadTree(head);
      tellRebase(notes, false);
      const now = folder ? [...S.files].filter(([p]) => p.startsWith(folder)).map(([p, f]) => p + f.sha).join() : "";
      if (notes.some((n) => n.path === S.path)) open(S.path);
      else if (S.path && !S.drafts[S.path] && ((S.files.get(S.path) || {}).sha !== before || old !== now)) {
        toast("New saves came in. The view now shows them.");
        open(S.path);
      }
    } catch (err) {
      return;
    }
  }

  async function configOf(gh, repo) {
    try {
      const ref = new URLSearchParams(location.search).get("branch");
      const f = await gh.call("GET", "/repos/" + repo + "/contents/" + CONFIG + (ref ? "?ref=" + encodeURIComponent(ref) : ""));
      return JSON.parse(dec.decode(Uint8Array.from(atob(f.content.replace(/\s/g, "")), (c) => c.charCodeAt(0))));
    } catch (err) {
      if (err.status === 404 || err instanceof SyntaxError) return null;
      throw err;
    }
  }

  async function findRepo(gh) {
    let known = null;
    try { known = localStorage.getItem(REPO); } catch (e) { known = null; }
    if (known) {
      const cfg = await configOf(gh, known);
      if (cfg) return { repo: known, cfg };
    }
    const repos = await gh.call("GET", "/user/repos?per_page=100&sort=pushed");
    for (const r of repos) {
      const cfg = await configOf(gh, r.full_name);
      if (cfg) return { repo: r.full_name, cfg };
    }
    throw new Error("none");
  }

  async function signIn(token) {
    const probe = new GitHub(token, "", "");
    const found = await findRepo(probe);
    C = Object.assign({ hidden: [], liveValues: [], tagStates: [], home: "README.md", title: "" }, found.cfg, { repo: found.repo });
    C.branch = new URLSearchParams(location.search).get("branch") || C.branch || (await probe.call("GET", "/repos/" + C.repo)).default_branch;
    DRAFTS = "design.drafts." + C.repo + "@" + C.branch;
    MARK = "design.savemark." + C.repo + "@" + C.branch;
    window.DesignApp.tagStates = C.tagStates;
    const gh = new GitHub(token, C.repo, C.branch);
    const head = await gh.head();
    S.gh = gh;
    keep(TOKEN, token);
    keep(REPO, C.repo);
    $("#login").hidden = true;
    $("#app").hidden = false;
    $(".brand").textContent = C.title;
    lookupUser();
    loadDrafts();
    loadMark();
    const notes = await loadTree(head);
    route();
    tellRebase(notes, false);
  }

  function showLogin() {
    $("#app").hidden = true;
    $("#login").hidden = false;
    $("#token").value = "";
    $("#token").focus();
  }

  $("#loginForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const token = $("#token").value.trim();
    signIn(token).catch(showLogin);
  });
  $("#save").addEventListener("click", openSave);
  $("#allHistory").addEventListener("click", () => showAllHistory(1));
  $("#dialogClose").addEventListener("click", closeDialog);
  $("#dialog").addEventListener("click", (e) => { if (e.target.id === "dialog") closeDialog(); });
  $("#menu").addEventListener("click", () => document.body.classList.toggle("nav-open"));
  $("#newPage").addEventListener("click", () => newFile("page"));
  $("#newBoard").addEventListener("click", () => newFile("board"));
  $("#files").addEventListener("click", (e) => {
    const b = e.target.closest("[data-new]");
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    const kind = b.getAttribute("data-new"), where = b.getAttribute("data-where");
    if (kind === "game") newGame();
    else if (kind === "decision") newDecision(where);
    else newFile(kind, where);
  });
  document.addEventListener("toggle", (e) => {
    const key = e.target.getAttribute && e.target.getAttribute("data-fold");
    if (!key || folds()[key] === e.target.open) return;
    folds()[key] = e.target.open;
    keep("design.folds." + C.repo, JSON.stringify(folds()));
  }, true);
  $("#signOut").addEventListener("click", async () => {
    if (!confirm("Sign out on this device? This removes the token and the files that this device keeps. Unsaved changes stay.")) return;
    try { localStorage.removeItem(TOKEN); localStorage.removeItem(REPO); } catch (e) { return; }
    await Promise.all(["design-files", "design-blobs"].map((c) => caches.delete(c)));
    location.reload();
  });
  // Another tab of this app changed the unsaved drafts or the save mark: take both, so this tab does not keep old ops.
  // The next load or Save settles the mark.
  window.addEventListener("storage", (e) => {
    if (!DRAFTS || !S.head || (e.key !== DRAFTS && e.key !== MARK)) return;
    loadDrafts();
    loadMark();
    refreshSave().catch(() => {});
    renderFiles();
    refreshDecisions().then(() => { if (S.redraw) S.redraw(); }).catch(() => {});
  });
  window.addEventListener("hashchange", route);
  window.addEventListener("focus", () => { checkRemote(); refreshSave(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) checkRemote(); });
  window.addEventListener("pagehide", () => { if (S.cleanup) S.cleanup(); });
  setInterval(checkRemote, 60000);

  let saved = null;
  try { saved = localStorage.getItem(TOKEN); } catch (e) { saved = null; }
  window.DesignApp = {
    changes, refreshSave, editTag, editState, tagStates: [], user: null,
    decision(code) {
      const hit = S.dec.index.get(String(code).trim());
      return hit ? { code: hit.row.code, title: hit.row.title, status: hit.row.status, href: decHref(hit.row.code) } : null;
    }
  };
  if (saved) signIn(saved).catch(showLogin);
  else showLogin();
})();

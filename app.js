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

  const S = { gh: null, head: null, files: new Map(), bytes: new Map(), drafts: {}, mark: null, path: null, cleanup: null, pending: [], busy: false, user: null, userReady: null, dec: { games: [], index: new Map() }, decFail: [], focus: null, redraw: null, wantAdd: null, dialogDone: null };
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
  // The repo and the branch are one folder of the URL: tabs on other branches share the cache, not its entries.
  function filesUrl(p) { return new URL("files/" + encodeURIComponent(C.repo + "@" + C.branch) + "/" + p.split("/").map(encodeURIComponent).join("/"), location.href).href; }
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
    if (name(p) === "GLOSSARY.md") return "glossary";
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
      const draft = S.drafts[L.output] && !S.drafts[L.output].deleted ? S.drafts[L.output].text : null;
      const code = await Promise.all(L.scripts.map(currentText));
      if (code.some((c) => c === null)) continue;
      const w = {};
      const fake = { getItem: () => raw, setItem() {}, removeItem() {} };
      try {
        new Function("window", "localStorage", code.join("\n;\n"))(w, fake);
        const store = w[L.store];
        const changed = store.status().changed;
        if (!changed.length) continue;
        out.push({ path: L.output, kind: "values", text: store.exportText(), names: changed, chips: !!S.drafts[L.output], live: L, raw, draft });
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
    btn.disabled = !list.length || S.busy;
    btn.textContent = S.busy ? "Saving..." : n ? "Save (" + n + ")" : list.length ? "Cannot save" : "Saved";
    btn.classList.toggle("dirty", list.length > 0);
    document.title = (list.length ? "* " : "") + C.title;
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

  // S.dialogDone: called once when the dialog closes or another dialog takes its place.
  function dialogGone() { const f = S.dialogDone; S.dialogDone = null; if (f) f(); }
  function openDialog(title, html) {
    dialogGone();
    $("#dialogTitle").textContent = title;
    $("#dialogBody").innerHTML = html;
    $("#dialog").hidden = false;
    return $("#dialogBody");
  }
  function closeDialog() { dialogGone(); $("#dialog").hidden = true; $("#dialogBody").innerHTML = ""; }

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
    if (!list.length) return;
    const badge = { new: "new", edited: "changed", deleted: "deleted", values: "values", error: "error" };
    const items = list.map((x, i) => {
      const body = x.kind === "error"
        ? "<p class=\"error\">The " + esc(x.live.label) + " cannot be read: " + esc(x.error) + "</p>"
        : diffHtml(x.before, x.text);
      return "<details class=\"change\"" + (list.length <= 3 ? " open" : "") + "><summary><span class=\"badge " + x.kind + "\">" + badge[x.kind] + "</span> <span class=\"cpath\">" + esc(x.path) + "</span> <span class=\"stat\">" + (x.kind === "error" ? "" : esc(statOf(x))) + "</span> <button type=\"button\" class=\"link\" data-discard=\"" + i + "\">Discard</button></summary>" + body + "</details>";
    }).join("");
    const box = openDialog(real.length ? "Save " + summary(real) + " in one commit" : "Changes that cannot be saved", "<div class=\"changes\">" + items + "</div>" + (real.length ? "<label class=\"msg\">Commit message<textarea id=\"commitMsg\" rows=\"6\"></textarea></label><div class=\"row\"><button id=\"commit\" type=\"button\" class=\"save dirty\">Save</button></div>" : ""));
    const auto = defaultMessage(real);
    if (real.length) $("#commitMsg", box).value = auto;
    box.querySelectorAll("[data-discard]").forEach((b) => b.addEventListener("click", (e) => {
      e.preventDefault();
      const x = list[Number(b.getAttribute("data-discard"))];
      if (!confirm("Discard the unsaved change of " + x.path + "?")) return;
      discard(x).then(() => { closeDialog(); refreshSave().then((l) => { if (l.length) openSave(); }); reopen(); });
    }));
    if (!real.length) return;
    $("#commit", box).addEventListener("click", (e) => {
      if (e.currentTarget.disabled) return;
      e.currentTarget.disabled = true;
      const typed = $("#commitMsg", box).value.trim();
      doSave(typed && typed !== auto.trim() ? typed : null);
    });
  }

  async function discard(x) {
    if (S.cleanup) { S.cleanup(); S.cleanup = null; }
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
      if (S.cleanup) { S.cleanup(); S.cleanup = null; }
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
        else {
          notes = await rebaseDecisions();
          await refreshDecisions();
          // A load that began before this Save installed another tree: its rebase passed this one; go again on it.
          if (S.head.commit !== head.commit) continue;
        }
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
            // A stored mark here is the open save of another tab: replaced, its ops could not be settled and would go again.
            let open = null;
            try { open = localStorage.getItem(MARK); } catch (e) { open = null; }
            if (open) {
              last = "Not saved: another tab is saving decision changes. Press Save again.";
              toast(last);
              return;
            }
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
            if (x.kind === "values") { if (readValues(x.live) === x.raw) localStorage.removeItem(x.live.key); if (S.drafts[x.path] && !S.drafts[x.path].deleted && S.drafts[x.path].text === x.draft) delete S.drafts[x.path]; }
            else if (S.drafts[x.path] && (S.drafts[x.path].deleted ? x.kind === "deleted" : S.drafts[x.path].text === x.text)) delete S.drafts[x.path];
          });
          storeDrafts();
          let shown = true;
          try { await loadTree(saved); } catch (e) { shown = false; }
          closeDialog();
          toast("Saved " + summary(list) + " (" + saved.commit.slice(0, 7) + ")." + (moved.length ? " Another save took codes first: " + moved.join(", ") + "." : "") + (shown ? "" : " The view could not load the save: load the page again."));
          if (shown) reopen();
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

  // A load that a later load passed returns no notes and changes nothing: its tree can be older.
  let treeSeq = 0;
  async function loadTree(head) {
    const seq = ++treeSeq;
    head = (await settleMark()) || head;
    const files = await S.gh.tree(head.tree);
    if (seq !== treeSeq) return [];
    S.head = head;
    S.files = files;
    $("#headLink").textContent = C.branch + " @ " + head.commit.slice(0, 7);
    $("#headLink").href = "https://github.com/" + C.repo + "/commit/" + head.commit;
    const notes = await rebaseDecisions();
    await refreshDecisions();
    renderFiles();
    return notes;
  }

  let decSeq = 0;
  async function refreshDecisions() {
    const seq = ++decSeq;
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
    // A later refresh read newer texts: this one writes nothing.
    if (seq !== decSeq) return;
    const index = new Map();
    games.forEach((g) => { if (g.data) Decisions.views(g.data).forEach((r) => { if (!index.has(r.code)) index.set(r.code, { game: g.game, path: g.path, row: r }); }); });
    S.dec = { games, index };
    document.querySelectorAll("#files [data-count]").forEach((el) => {
      const g = games.find((x) => x.game === el.getAttribute("data-count"));
      const n = g && g.data ? Decisions.attention(Decisions.views(g.data)) : 0;
      el.textContent = n ? String(n) : "";
    });
    document.querySelectorAll("#files [data-rows]").forEach((el) => {
      const g = games.find((x) => x.game === el.getAttribute("data-rows"));
      el.textContent = g && g.data ? String(Decisions.views(g.data).length) : "";
    });
  }

  function decOptions(p) {
    const other = (c) => { const hit = S.dec.index.get(c); return !!hit && hit.path !== p; };
    const taken = (c) => S.dec.games.some((g) => g.path !== p && g.codes.includes(c));
    return { exists: other, taken };
  }

  // A decisions draft keeps its changes as ops. When the tree changes, re-apply the ops of all decisions drafts
  // on the fresh files, with one code sequence for all games; carry new codes into the other unsaved drafts.
  // Each tree that loadTree installs starts a rebase at once: a rebase that a later one passed read older files and
  // writes nothing (its d.base would come from the newer S.files).
  let rebaseSeq = 0;
  async function rebaseDecisions() {
    const seq = ++rebaseSeq;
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
    if (seq !== rebaseSeq) return notes;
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
    // folds2: the states that the version with open folds stored stay unread.
    if (!FOLDS) { try { FOLDS = JSON.parse(localStorage.getItem("design.folds2." + C.repo) || "{}") || {}; } catch (e) { FOLDS = {}; } }
    return FOLDS;
  }
  function fold(key, summary, inner, open, cls) {
    const on = key in folds() ? folds()[key] : open;
    return "<details class=\"fold " + (cls || "") + "\" data-fold=\"" + esc(key) + "\"" + (on ? " open" : "") + "><summary>" + summary + "</summary><div class=\"fold-in\">" + inner + "</div></details>";
  }
  function plus(kind, where, label) {
    return "<button type=\"button\" class=\"plus\" data-new=\"" + kind + "\" data-where=\"" + esc(where) + "\" aria-label=\"" + esc(label) + "\" title=\"" + esc(label) + "\">+</button>";
  }
  function total(n, title) { return "<span class=\"total\"" + (title ? " title=\"" + esc(title) + "\"" : "") + ">" + n + "</span>"; }
  // The expand all / collapse all button of the folds in scope (a selector). The fold "games" stays open.
  function allButton(scope) { return "<button type=\"button\" class=\"allfolds\" data-all=\"" + esc(scope) + "\"></button>"; }
  function foldsIn(scope) { const el = $(scope); return el ? [...el.querySelectorAll("details.fold")].filter((d) => d.getAttribute("data-fold") !== "games") : []; }
  function syncAll() {
    document.querySelectorAll("[data-all]").forEach((b) => {
      const list = foldsIn(b.getAttribute("data-all")), open = list.length > 0 && list.every((d) => d.open);
      b.textContent = open ? "⊟" : "⊞";
      b.title = open ? "Collapse all" : "Expand all";
      b.setAttribute("aria-label", b.title);
      b.setAttribute("data-open", open ? "1" : "");
    });
  }

  function renderFiles() {
    const paths = allPaths().filter(visible);
    const liveFolders = liveFoldersOf(paths);
    const inLive = (p) => liveFolders.find((f) => p.startsWith(f));
    const games = paths.filter(isDecisions).map(gameOf);
    // The glossary of a game: the GLOSSARY.md with the shortest path. The fold of a live folder does not list it again.
    const glosses = games.map((g) => paths.filter((p) => p.startsWith(g + "/") && name(p) === "GLOSSARY.md").sort((a, b) => a.length - b.length || (a < b ? -1 : 1))[0]);
    const link = (p, label, cls) => "<a href=\"#/" + esc(p) + "\" data-path=\"" + esc(p) + "\" class=\"" + (cls || "") + " k-" + kindOf(p) + "\" title=\"" + esc(p) + "\">" + esc(label) + "</a>";
    const label = (s) => "<span class=\"label\" title=\"" + esc(s) + "\">" + esc(s) + "</span>";
    // A live folder: its label opens the live view; inside, its other files.
    const live = (f, name) => {
      const inner = paths.filter((p) => p.startsWith(f) && p !== f + "index.html" && !glosses.includes(p));
      return fold("w:" + f, link(f + "index.html", name, "livedoc") + total(inner.length + 1), inner.map((p) => link(p, p.slice(f.length))).join(""), false);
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
        const dir = d.slice(prefix.length).replace(/\/$/, "");
        html += liveFolders.includes(d) ? live(d, dir) : fold("t:" + d, label(dir) + total(dirs.get(d).length), tree(dirs.get(d), d), false);
      });
      return html;
    };
    let html = "";
    if (games.length) {
      html += fold("games", "<span class=\"label\">Games</span>" + plus("game", "", "New game") + "<span class=\"grow\"></span>" + allButton("#files"), games.map((g) => {
        const base = g + "/";
        const boards = [], pages = [], other = [];
        paths.forEach((p) => {
          if (!p.startsWith(base) || isDecisions(p) || inLive(p)) return;
          if (p.startsWith(base + "boards/")) boards.push(p);
          else if (p.startsWith(base + "pages/") || (ext(p) === "md" && !p.slice(base.length).includes("/"))) pages.push(p);
          else other.push(p);
        });
        const lives = liveFolders.filter((f) => f.startsWith(base));
        const count = "<span class=\"count\" data-count=\"" + esc(g) + "\" title=\"Need attention\"></span>";
        const gloss = glosses[games.indexOf(g)];
        let inner = "<div class=\"navrow\">" + link(base + "decisions.json", "Decisions") + "<span class=\"total\" data-rows=\"" + esc(g) + "\" title=\"Rows\"></span>" + count + plus("decision", base + "decisions.json", "New decision") + "</div>";
        if (gloss) inner += link(gloss, "Glossary", "gloss");
        inner += lives.map((f) => live(f, capital(f.slice(base.length).replace(/\/$/, "")))).join("");
        inner += fold("b:" + g, label("Boards") + total(boards.length) + plus("board", base + "boards/", "New board"), tree(boards, base + "boards/"), false);
        inner += fold("p:" + g, label("Pages") + total(pages.length) + plus("page", base + "pages/", "New page"), pages.filter((p) => !p.startsWith(base + "pages/")).map((p) => link(p, name(p).replace(/\.md$/, ""))).join("") + tree(pages.filter((p) => p.startsWith(base + "pages/")), base + "pages/"), false);
        if (other.length) inner += fold("o:" + g, label("Files") + total(other.length), tree(other, base), false);
        return fold("g:" + g, label(capital(g)) + total(paths.filter((p) => p.startsWith(base)).length, "Files") + count, inner, false, "game");
      }).join(""), true, "games");
    }
    html += tree(paths.filter((p) => !games.includes(gameOf(p))), "");
    $("#files").innerHTML = html;
    $("#newPage").parentNode.hidden = games.length > 0;
    refreshDecisions();
    markCurrent();
    syncAll();
    refreshSave();
  }

  // The link of the open file is marked, and the folds on its path open. A glossary: only its Glossary row.
  function markCurrent() {
    const all = [...document.querySelectorAll("#files a[data-path]")];
    const gloss = all.some((a) => a.classList.contains("gloss") && a.getAttribute("data-path") === S.path);
    all.forEach((a) => {
      const on = a.getAttribute("data-path") === S.path && (!gloss || a.classList.contains("gloss"));
      a.classList.toggle("on", on);
      if (on) for (let el = a.parentNode; el && el.id !== "files"; el = el.parentNode) if (el.tagName === "DETAILS") el.open = true;
    });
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
    if (S.cleanup) { S.cleanup(); S.cleanup = null; }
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
      else if (k === "glossary") await viewGlossary(p, main);
      else if (k === "board") await viewBoard(p, main);
      else if (k === "image") await viewImage(p, main);
      else await viewText(p, main);
    } catch (err) {
      if (S.path === p) main.innerHTML = "<div class=\"empty error\">This file cannot be shown: " + esc(err.message) + "</div>";
    }
  }

  // Returns one mark for each top-level block: { m, start, end }. m is a hidden empty <i> just before the block, start
  // and end its source lines. The marks come in as block tokens before the sanitizer; the nonce tells them from the
  // same markup in the text. A mark points at the block by position, so a block that a diagram replaces keeps its mark.
  function renderMarkdown(text, p, into) {
    const src = text || "";
    const nonce = "m" + Math.random().toString(36).slice(2);
    const tokens = marked.lexer(src, { gfm: true });
    const blocks = [];
    let at = 0, line = 0;
    tokens.forEach((tok) => {
      const k = tok.type === "space" || !tok.raw ? -1 : src.indexOf(tok.raw, at);
      if (k >= 0) {
        line += newlines(src, at, k);
        const body = tok.raw.replace(/\n+$/, "");
        blocks.push({ type: "html", block: true, pre: false, raw: "", text: "<i data-src=\"" + nonce + " " + line + " " + (line + newlines(body, 0, body.length)) + "\"></i>" });
        at = k;
      }
      blocks.push(tok);
    });
    blocks.links = tokens.links;
    into.innerHTML = DOMPurify.sanitize(marked.parser(blocks, { gfm: true }));
    const marks = [];
    into.querySelectorAll("i[data-src]").forEach((m) => {
      const v = m.getAttribute("data-src").split(" ");
      if (v[0] !== nonce) return;
      if (m.parentNode !== into) { m.remove(); return; }
      m.removeAttribute("data-src");
      m.hidden = true;
      marks.push({ m, start: Number(v[1]), end: Number(v[2]) });
    });
    // Colours of a fenced block: from the text of the sanitized code element; highlight() escapes all of it.
    into.querySelectorAll("pre > code[class*=\"language-\"]").forEach((code) => {
      const lang = FENCE_LANG.get((/language-(\S+)/.exec(code.className) || ["", ""])[1].toLowerCase());
      if (!lang) return;
      code.innerHTML = Syntax.highlight(code.textContent, lang);
      code.parentNode.classList.add("syntax", "rich");
    });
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
    return marks;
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

  const FENCE_LANG = new Map([["js", "js"], ["javascript", "js"], ["json", "json"], ["html", "html"], ["css", "css"], ["md", "md"], ["markdown", "md"]]);
  function newlines(s, from, to) {
    let n = 0;
    for (let i = s.indexOf("\n", from); i >= 0 && i < to; i = s.indexOf("\n", i + 1)) n++;
    return n;
  }

  // The styles that place the characters of a textarea. The colour layer and the mirror take them; the first 14 are
  // the ones the guard compares.
  const TEXT_METRICS = ["fontFamily", "fontSize", "fontWeight", "fontStyle", "fontStretch", "lineHeight", "letterSpacing", "wordSpacing", "textIndent", "textTransform", "tabSize", "whiteSpace", "overflowWrap", "wordBreak",
    "direction", "paddingTop", "paddingBottom", "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth"];
  // --text-inset (syntax.css): the inset that iOS Safari adds at the left and right of the text of a textarea.
  // A line height in px goes to a multiple of 1/64 px on both: Chrome rounds 20.15px down in a textarea, to the
  // nearest in a <pre>, and the lines drift apart by 1 px each 60 lines.
  function copyMetrics(ta, to) {
    const lh = getComputedStyle(ta).lineHeight;
    if (/px$/.test(lh)) ta.style.lineHeight = Math.round(parseFloat(lh) * 64) / 64 + "px";
    const a = getComputedStyle(ta);
    const inset = parseFloat(getComputedStyle(to).getPropertyValue("--text-inset")) || 0;
    TEXT_METRICS.forEach((k) => { to.style[k] = a[k]; });
    to.style.paddingLeft = parseFloat(a.paddingLeft) + inset + "px";
    to.style.paddingRight = parseFloat(a.paddingRight) + inset + "px";
  }
  // The box of the textarea without its scrollbars, at the place of the textarea.
  function coverText(ta, to) {
    const a = getComputedStyle(ta);
    to.style.left = ta.offsetLeft + "px";
    to.style.top = ta.offsetTop + "px";
    to.style.width = ta.clientWidth + parseFloat(a.borderLeftWidth) + parseFloat(a.borderRightWidth) + "px";
    to.style.height = ta.clientHeight + parseFloat(a.borderTopWidth) + parseFloat(a.borderBottomWidth) + "px";
  }

  // Syntax colours in an editor. The textarea stays the control, its text transparent over a <pre> with the same text,
  // metrics and box that follows its scroll. One draw per frame; after a draw over 30 ms, the next draw waits for a
  // pause in typing and the plain text shows in between; a draw after typing over 250 ms turns the colours off.
  // A layer that does not agree with the textarea turns off. Off stays off until the file opens again.
  function colorEditor(ta, lang) {
    const box = document.createElement("div");
    box.className = "hl on";
    ta.replaceWith(box);
    const layer = document.createElement("pre");
    layer.className = "hl-layer syntax";
    layer.setAttribute("aria-hidden", "true");
    box.append(layer, ta);
    const nowrap = ta.getAttribute("wrap") === "off";
    let frame = 0, pause = 0, slow = false, typed = false, on = true;
    function follow() { layer.scrollTop = ta.scrollTop; layer.scrollLeft = ta.scrollLeft; }
    function agrees() {
      if (!ta.clientHeight) return true;
      const a = getComputedStyle(ta), b = getComputedStyle(layer);
      if (TEXT_METRICS.slice(0, 14).some((k) => a[k] !== b[k])) return false;
      if (Math.abs(layer.scrollHeight - ta.scrollHeight) > 1) return false;
      // Chrome leaves the right padding out of the scrollWidth of a textarea, not of a <pre>.
      const w = layer.scrollWidth, pr = parseFloat(b.paddingRight);
      return !nowrap || Math.abs(w - ta.scrollWidth) <= 1 || Math.abs(w - pr - ta.scrollWidth) <= 1;
    }
    function off() { on = false; clearTimeout(pause); box.classList.remove("on", "wait"); layer.textContent = ""; }
    // Chrome gives each run of text between two tags a width in 1/64 px: at each colour span the layer would drift
    // from the one text of the textarea by up to 1/64 px. A letter spacing that makes the advance of a character a
    // multiple of 1/64 px keeps them together; both get it (at most 1/64 px for each character).
    function snapAdvance() {
      ta.style.letterSpacing = "";
      copyMetrics(ta, layer);
      layer.style.whiteSpace = "pre";
      layer.textContent = "0".repeat(640);
      const r = document.createRange();
      r.selectNodeContents(layer);
      const adv = r.getBoundingClientRect().width / 640;
      if (adv > 0) {
        const ls = parseFloat(getComputedStyle(ta).letterSpacing) || 0;
        ta.style.letterSpacing = ls + Math.ceil(adv * 64 - 1e-6) / 64 - adv + "px";
      }
      copyMetrics(ta, layer);
    }
    function fit() {
      if (!on) return;
      snapAdvance();
      layer.innerHTML = Syntax.highlight(ta.value, lang) + "<br>";
      coverText(ta, layer);
      follow();
      if (!box.classList.contains("wait") && !agrees()) off();
    }
    function draw() {
      frame = 0;
      if (!on) return;
      const t0 = performance.now();
      layer.innerHTML = Syntax.highlight(ta.value, lang) + "<br>";
      coverText(ta, layer);
      follow();
      box.classList.remove("wait");
      if (!agrees()) off();
      const ms = performance.now() - t0;
      slow = ms > 30;
      if (typed && ms > 250) off();
    }
    function schedule() {
      if (!on) return;
      typed = true;
      if (slow) {
        box.classList.add("wait");
        clearTimeout(pause);
        pause = setTimeout(() => { if (!frame) frame = requestAnimationFrame(draw); }, 300);
      } else if (!frame) frame = requestAnimationFrame(draw);
    }
    ta.addEventListener("input", schedule);
    ta.addEventListener("scroll", follow);
    if (window.ResizeObserver) new ResizeObserver(fit).observe(ta);
    else window.addEventListener("resize", fit);
    snapAdvance();
    draw();
    slow = false; // the first draw also lays out the page: only draws after typing count
  }

  // Side by side edit mode: the editor and the page scroll together, by content. An anchor pairs the top of the first
  // source line of a block in the editor with the top of the block in the page; between two anchors in proportion; the
  // two ends pair. Lines are measured in a mirror of the textarea (cached until input or resize), blocks at scroll time.
  // The side that scrolls leads; the scroll event that a sync causes on the other side is ignored.
  function scrollTogether(page, ta, view) {
    let marks = [], isMark = new Set(), lineTops = null, lock = null;
    const mirror = document.createElement("div");
    mirror.className = "hl-mirror";
    page.appendChild(mirror);
    function sideBySide() {
      return page.classList.contains("editing") && ta.offsetParent && view.offsetParent && view.getBoundingClientRect().left >= ta.getBoundingClientRect().right - 2;
    }
    // Editor y of the top of each start line, from scroll top 0.
    function tops() {
      if (lineTops) return lineTops;
      copyMetrics(ta, mirror);
      coverText(ta, mirror);
      const text = ta.value, lines = [...new Set(marks.map((k) => k.start))].sort((a, b) => a - b);
      const spans = [];
      let line = 0, pos = 0, from = 0;
      const head = document.createElement("span");
      mirror.appendChild(head);
      lines.forEach((l) => {
        while (line < l && pos >= 0) { pos = text.indexOf("\n", pos); if (pos >= 0) { pos++; line++; } }
        if (pos < 0) return;
        mirror.append(text.slice(from, pos));
        const s = document.createElement("span");
        mirror.appendChild(s);
        spans.push([l, s]);
        from = pos;
      });
      mirror.append(text.slice(from));
      mirror.style.display = "block";
      const pad = parseFloat(getComputedStyle(ta).paddingTop), y0 = head.getBoundingClientRect().top;
      lineTops = new Map(spans.map(([l, s]) => [l, pad + s.getBoundingClientRect().top - y0]));
      mirror.style.display = "";
      mirror.textContent = "";
      return lineTops;
    }
    function anchors() {
      const lt = tops(), vr = view.getBoundingClientRect();
      const maxE = ta.scrollHeight - ta.clientHeight, maxP = view.scrollHeight - view.clientHeight;
      const list = [[0, 0]];
      marks.forEach((k) => {
        const el = k.m.nextElementSibling;
        if (!el || isMark.has(el) || !lt.has(k.start)) return;
        const e = lt.get(k.start), p = el.getBoundingClientRect().top - vr.top - view.clientTop + view.scrollTop;
        const last = list[list.length - 1];
        if (e > last[0] && p > last[1] && e < maxE && p < maxP) list.push([e, p]);
      });
      list.push([maxE, maxP]);
      return list;
    }
    // Scroll dst to the place of src; i = 0 when the editor leads.
    function sync(src, dst, i) {
      if (!sideBySide()) return;
      const list = anchors(), x = src.scrollTop;
      let k = 1;
      while (k < list.length - 1 && list[k][i] < x) k++;
      const a = list[k - 1], b = list[k];
      const y = b[i] > a[i] ? a[1 - i] + (Math.min(x, b[i]) - a[i]) / (b[i] - a[i]) * (b[1 - i] - a[1 - i]) : b[1 - i];
      const before = dst.scrollTop;
      dst.scrollTop = y;
      lock = Math.abs(dst.scrollTop - before) >= 0.5 ? { el: dst, top: dst.scrollTop } : null;
    }
    function onScroll(src, dst, i) {
      if (lock && lock.el === src) {
        const own = Math.abs(src.scrollTop - lock.top) < 1;
        lock = null;
        if (own) return;
      }
      sync(src, dst, i);
    }
    ta.addEventListener("scroll", () => onScroll(ta, view, 0));
    view.addEventListener("scroll", () => onScroll(view, ta, 1));
    ta.addEventListener("input", () => { lineTops = null; });
    if (window.ResizeObserver) new ResizeObserver(() => { lineTops = null; }).observe(ta);
    else window.addEventListener("resize", () => { lineTops = null; });
    return {
      marks(m) { marks = m; isMark = new Set(m.map((k) => k.m)); lineTops = null; },
      fromEditor() { sync(ta, view, 0); }
    };
  }

  async function viewPage(p, main) {
    const text = await currentText(p);
    if (S.path !== p) return;
    let mode = "read";
    try { mode = localStorage.getItem("design.pageMode") || "read"; } catch (e) { mode = "read"; }
    main.innerHTML = "<div class=\"page\"><textarea class=\"editor\" spellcheck=\"true\"></textarea><article class=\"md\"></article></div>";
    const page = $(".page", main), ta = $("textarea", main), view = $("article", main);
    ta.value = text || "";
    colorEditor(ta, "md");
    const together = scrollTogether(page, ta, view);
    together.marks(renderMarkdown(ta.value, p, view));
    const t = fileTools(p);
    t.insertAdjacentHTML("afterbegin", "<button type=\"button\" class=\"ghost\" id=\"mode\"></button><button type=\"button\" class=\"ghost\" id=\"decLink\">+ Decision link</button>");
    const modeBtn = $("#mode", t), linkBtn = $("#decLink", t);
    function setMode(m) {
      mode = m;
      page.classList.toggle("editing", m === "edit");
      modeBtn.textContent = m === "edit" ? "Done" : "Edit";
      linkBtn.hidden = m !== "edit";
      keep("design.pageMode", m);
    }
    modeBtn.addEventListener("click", () => setMode(mode === "edit" ? "read" : "edit"));
    setMode(mode);
    // The code goes in at the caret as typed text: one input event, the undo stack of the textarea.
    linkBtn.addEventListener("click", async () => {
      const from = ta.selectionStart, to = ta.selectionEnd;
      const codes = await window.DesignApp.pickDecisions({ title: "Decision link", multiple: false });
      if (!codes || !codes.length || S.path !== p) return;
      const s = (from === 0 || /[ \t\n]/.test(ta.value.charAt(from - 1)) ? "" : " ") + codes[0];
      ta.focus();
      ta.setSelectionRange(from, to);
      if (!document.execCommand("insertText", false, s)) {
        ta.setRangeText(s, from, to, "end");
        ta.dispatchEvent(new Event("input"));
      }
    });
    let timer = 0, flushed = text || "";
    ta.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(() => { flushed = ta.value; setDraft(p, ta.value); together.marks(renderMarkdown(ta.value, p, view)); together.fromEditor(); }, 250);
    });
    S.cleanup = () => { clearTimeout(timer); if (ta.value !== flushed) setDraft(p, ta.value); };
  }

  async function viewText(p, main) {
    const text = await currentText(p);
    if (S.path !== p) return;
    main.innerHTML = "<div class=\"page editing code\"><textarea class=\"editor mono\" spellcheck=\"false\" wrap=\"off\"></textarea></div>";
    const ta = $("textarea", main);
    ta.value = text || "";
    const lang = Syntax.langOf(p);
    if (lang) colorEditor(ta, lang);
    fileTools(p);
    let timer = 0, flushed = text || "";
    ta.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(() => { flushed = ta.value; setDraft(p, ta.value); }, 250);
    });
    S.cleanup = () => { clearTimeout(timer); if (ta.value !== flushed) setDraft(p, ta.value); };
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

  // Code -> pages (markdown, boards, and HTML/JS of live docs) whose text holds it. Blobs are cached by sha.
  async function citations() {
    const all = allPaths();
    const lives = liveFoldersOf(all);
    const list = all.filter((p) => visible(p) && !isDecisions(p) && (ext(p) === "md" || ext(p) === "excalidraw" || (/^(html?|m?js)$/.test(ext(p)) && lives.some((f) => p.startsWith(f)))));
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
        "<p class=\"hint\">The table cannot show it and takes no change until the file is fixed.</p><details class=\"change\"><summary>Text of the file</summary><pre class=\"mono syntax rich\">" + Syntax.highlight(text, Syntax.langOf(p)) + "</pre></details></div>";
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
    const counts = (rows) => total(rows.length, "Rows") + (Decisions.attention(rows) ? "<span class=\"count\" title=\"Need attention\">" + Decisions.attention(rows) + "</span>" : "");
    const table = (rows) => "<table class=\"dec-table\">" + thead + "<tbody>" + rows.map(rowHtml).join("") + "</tbody></table>";
    const draw = (focus) => {
      const g = S.dec.games.find((x) => x.path === p);
      if (!g || !g.data) return;
      data = g.data;
      repo = typeof data.codeRepo === "string" ? data.codeRepo : "";
      const secs = Decisions.sections(data);
      const bad = Decisions.unreadable(data);
      box.innerHTML = "<div class=\"dec-head\"><h2>" + esc(capital(game)) + "</h2>" + counts(Decisions.views(data)) +
        (repo ? "<a class=\"hint\" target=\"_blank\" rel=\"noopener\" href=\"https://github.com/" + esc(repo) + "\">" + esc(repo) + "</a>" : "") +
        "<span class=\"grow\"></span>" + pickHtml("search") + allButton(".decs") + "</div>" +
        (bad.length ? fold("u:" + p, "<span class=\"label\">Unreadable rows</span><span class=\"count\">" + bad.length + "</span>",
          bad.map((r) => "<div class=\"dec-bad\"><span class=\"hint\">unreadable row</span><pre class=\"mono\">" + esc(JSON.stringify(r)) + "</pre></div>").join(""), true, "dec-area") : "") +
        (secs.length ? secs.map((s) => fold("a:" + p + ":" + s.area,
          "<span class=\"label\">" + esc(s.area || "No area") + "</span>" + counts([].concat(...s.topics.map((tp) => tp.rows))),
          (s.flat ? s.topics.map((tp) => table(tp.rows)).join("") : s.topics.map((tp) => fold("dt:" + p + ":" + s.area + ":" + tp.topic,
            "<span class=\"label\">" + esc(tp.topic || "No topic") + "</span>" + counts(tp.rows), table(tp.rows), false, "dec-topic")).join("")) || "<p class=\"hint\">No rows.</p>",
          false, "dec-area")).join("") : "<p class=\"empty\">No decisions yet.</p>");
      const search = $("[data-pick=search]", box);
      $("input", search).placeholder = "Search: code or words";
      $("input", search).setAttribute("aria-label", "Search the decisions");
      wirePick(search, () => fileRows(p), [], (code) => { $("input", search).value = ""; $("input", search).blur(); S.focus = code; focusDecision(code); });
      syncAll();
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
      if (act === "status") statusMenu(p, row, data, b);
      else if (act === "links") linksDialog(p, row);
      else if (act === "move") moveDialog(p, row, data);
    });
    S.redraw = draw;
    S.cleanup = () => { S.redraw = null; closeMenu(); };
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

  const NOTEPAD = "<svg viewBox=\"0 0 16 16\" width=\"14\" height=\"14\" aria-hidden=\"true\"><path d=\"M3.5 1.5h9a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1ZM5.5 5h5M5.5 8h5M5.5 11h3\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.3\" stroke-linecap=\"round\"/></svg>";
  function pluralOf(s) { return /[^aeiou]y$/.test(s) ? s.slice(0, -1) + "ies" : /(s|x|sh|ch)$/.test(s) ? s + "es" : s + "s"; }
  // The Markdown of one glossary piece: **bold** (a term of the glossary: a link to its row) and `code`; the rest is text.
  function glossInline(text, find) {
    return String(text).split(/(\*\*[^*]+?\*\*|`[^`]+`)/).map((part, i) => {
      if (!(i % 2)) return esc(part);
      if (part[0] === "`") return "<code>" + esc(part.slice(1, -1)) + "</code>";
      const w = part.slice(2, -2), t = find(w);
      return t ? "<a class=\"g-word\" href=\"#\" data-word=\"" + t.line + "\">" + esc(w) + "</a>" : "<b>" + esc(w) + "</b>";
    }).join("");
  }

  // A GLOSSARY.md as tables (Glossary.parse). Edit on: a tap on a piece opens its source in its place; Apply runs the
  // edit of glossary.js (only the lines of that piece change) into the draft. Each draw reads currentText.
  async function viewGlossary(p, main) {
    const t = setTools("<button type=\"button\" class=\"ghost\" id=\"glossEdit\" aria-pressed=\"false\">Edit</button><button type=\"button\" class=\"ghost\" id=\"glossSource\">Source</button><button type=\"button\" class=\"ghost\" id=\"fileHistory\">File history</button>");
    main.innerHTML = "<div class=\"glossary\"></div>";
    const box = $(".glossary", main);
    let text = null, model = null, editing = false, tip = null;
    const terms = new Map(), items = new Map(), secs = new Map(), forms = new Map();
    const find = (w) => forms.get(w.toLowerCase()) || null;
    const cell = (tag, cls, field, label, html) => "<" + tag + " class=\"" + cls + "\" data-edit=\"" + field + "\"" + (label ? " data-label=\"" + label + "\"" : "") + ">" + html + "</" + tag + ">";
    const termRow = (x) => "<tr data-at=\"" + x.line + "\">" +
      cell("td", "g-term", "name", "", esc(x.name)) +
      cell("td", "g-def", "definition", "Definition", glossInline(x.definition, find)) +
      cell("td", "g-avoid", "avoid", "Avoid", glossInline(x.avoid, find)) +
      cell("td", "g-today", "today", "Today", glossInline(x.today, find)) +
      "<td class=\"g-state\" data-label=\"State\"><span class=\"g-codes\">" + esc(x.codes.join(" ")) + "</span><button type=\"button\" class=\"g-links\" title=\"Decision links\" aria-label=\"Decision links\">" + NOTEPAD + "</button></td></tr>";
    const itemRow = (x) => "<tr data-item=\"" + x.line + "\">" + cell("td", "g-term", "word", "", esc(x.word)) + cell("td", "g-def", "text", "Text", glossInline(x.text, find)) + "</tr>";
    const head = { term: "<tr><th>Term</th><th>Definition</th><th>Avoid</th><th>Today</th><th>State</th></tr>", item: "<tr><th>Word</th><th>Text</th></tr>" };
    const partsHtml = (parts) => {
      let html = "", open = null;
      const close = () => { if (open) html += "</tbody></table>"; open = null; };
      parts.forEach((x) => {
        if (x.type === "raw") { close(); html += "<p class=\"g-raw\">" + esc(x.text) + "</p>"; return; }
        if (open !== x.type) { close(); open = x.type; html += "<table class=\"g-table g-" + x.type + "s\"><thead>" + head[x.type] + "</thead><tbody>"; }
        html += x.type === "term" ? termRow(x.term) : itemRow(x.item);
      });
      close();
      return html;
    };
    const html = () => {
      const m = model;
      return "<h1>" + esc(m.title ? m.title.text : name(p)) + "</h1>" +
        (m.intro || editing ? "<p class=\"g-intro\" data-edit=\"intro\">" + (m.intro ? glossInline(m.intro.text, find) : "") + "</p>" : "") +
        m.raw.map((r) => "<p class=\"g-raw\">" + esc(r.text) + "</p>").join("") +
        m.sections.map((s) => "<section><h2 data-edit=\"section\" data-sec=\"" + s.line + "\">" + esc(s.title) + " " + total(s.kind === "list" ? s.items.length : s.terms.length) + "</h2>" + partsHtml(s.parts) +
          (editing && s.kind === "terms" ? "<button type=\"button\" class=\"ghost g-add\" data-add=\"" + s.line + "\">+ Term</button>" : "") + "</section>").join("");
    };
    const redraw = async () => {
      const now = await currentText(p);
      if (S.path !== p || S.redraw !== redraw) return;
      text = now || "";
      model = Glossary.parse(text);
      [terms, items, secs, forms].forEach((m) => m.clear());
      model.sections.forEach((s) => {
        secs.set(s.line, s);
        s.items.forEach((x) => items.set(x.line, x));
        s.terms.forEach((x) => {
          terms.set(x.line, x);
          [x.name, pluralOf(x.name.toLowerCase())].concat(x.also).forEach((f) => { if (!forms.has(f.toLowerCase())) forms.set(f.toLowerCase(), x); });
        });
      });
      const top = main.scrollTop;
      if (tip) tip.hidden = true;
      box.classList.toggle("editing", editing);
      box.innerHTML = html();
      decChips(box);
      main.scrollTop = top;
    };
    // Runs one edit on the text that the view shows; a file changed under the view is drawn again first.
    const change = async (edit) => {
      const now = await currentText(p);
      if (S.path !== p || S.redraw !== redraw) return;
      if ((now || "") !== text) { toast("The file changed. Look again, then edit."); await redraw(); return; }
      let out;
      try { out = edit(text); } catch (err) { toast(err.message); return false; }
      if (out !== text) setDraft(p, out);
      await redraw();
      return true;
    };
    const editor = (el, value, apply) => {
      el.innerHTML = "<div class=\"g-editor\"><textarea spellcheck=\"true\" aria-label=\"Markdown\"></textarea><div class=\"row\"><button type=\"button\" class=\"save dirty\" data-ok>Apply</button><button type=\"button\" data-no>Cancel</button></div></div>";
      const ta = $("textarea", el);
      ta.value = value;
      ta.rows = Math.min(8, Math.max(2, Math.ceil(value.length / 48)));
      const ok = () => {
        const v = ta.value.replace(/\s*[\r\n]+\s*/g, " ");
        if (v === value) redraw();
        else change((tx) => apply(tx, v));
      };
      ta.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); ok(); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); redraw(); }
      });
      $("[data-ok]", el).addEventListener("click", ok);
      $("[data-no]", el).addEventListener("click", () => redraw());
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    };
    const startEdit = (el) => {
      const field = el.getAttribute("data-edit");
      if (field === "intro") return editor(el, model.intro ? model.intro.text : "", (tx, v) => Glossary.setIntro(tx, v.trim()));
      if (field === "section") { const s = secs.get(Number(el.getAttribute("data-sec"))); return editor(el, s.title, (tx, v) => Glossary.setSection(tx, s.line, v.trim())); }
      const tr = el.closest("tr");
      if (tr.hasAttribute("data-item")) { const x = items.get(Number(tr.getAttribute("data-item"))); return editor(el, x[field], (tx, v) => Glossary.setItem(tx, x.line, field, v.trim())); }
      const x = terms.get(Number(tr.getAttribute("data-at")));
      editor(el, x[field], (tx, v) => Glossary.setTerm(tx, x.line, field, v.trim()));
    };
    const addForm = (b) => {
      const line = Number(b.getAttribute("data-add"));
      b.outerHTML = "<form class=\"decform g-new\"><label>Term<input name=\"name\" required autocomplete=\"off\"></label><label>Definition<input name=\"def\" autocomplete=\"off\"></label><div class=\"row\"><button type=\"submit\" class=\"save dirty\">Add</button><button type=\"button\" data-no>Cancel</button></div></form>";
      const f = $(".g-new", box);
      f.addEventListener("submit", (e) => { e.preventDefault(); change((tx) => Glossary.addTerm(tx, line, field(f, "name").trim(), field(f, "def").trim())); });
      $("[data-no]", f).addEventListener("click", () => redraw());
      $("[name=name]", f).focus();
    };
    const links = async (b) => {
      const x = terms.get(Number(b.closest("tr").getAttribute("data-at")));
      const seen = text;
      const codes = await window.DesignApp.pickDecisions({ title: "Decision links", chosen: x.codes, multiple: true });
      if (codes) change((tx) => { if (tx !== seen) throw new Error("The file changed. Look again, then edit."); return Glossary.setCodes(tx, x.line, codes); });
    };
    const jump = (line) => {
      const tr = box.querySelector("tr[data-at=\"" + line + "\"]");
      if (!tr) return;
      main.scrollTop += tr.getBoundingClientRect().top - main.getBoundingClientRect().top - Math.max(0, (main.clientHeight - tr.offsetHeight) / 2);
      tr.classList.remove("flash");
      void tr.offsetWidth;
      tr.classList.add("flash");
    };
    box.addEventListener("click", (e) => {
      if (e.target.closest(".g-editor, .g-new")) return;
      const b = e.target.closest("button.g-links");
      if (b) { links(b); return; }
      const add = e.target.closest("[data-add]");
      if (add) { addForm(add); return; }
      const el = editing && e.target.closest("[data-edit]");
      if (el) { e.preventDefault(); startEdit(el); return; }
      const w = e.target.closest("a.g-word");
      if (w) { e.preventDefault(); jump(Number(w.getAttribute("data-word"))); }
    });
    // The hover tip of a term in a text: its definition.
    box.addEventListener("mouseover", (e) => {
      const w = e.target.closest("a.g-word");
      const x = w && terms.get(Number(w.getAttribute("data-word")));
      if (!x) { if (tip) tip.hidden = true; return; }
      if (!tip) { tip = document.createElement("div"); tip.className = "g-tip"; main.appendChild(tip); }
      tip.innerHTML = "<b>" + esc(x.name) + "</b><div>" + esc(x.definition.replace(/\*\*/g, "")) + "</div>";
      tip.hidden = false;
      const r = w.getBoundingClientRect(), m = main.getBoundingClientRect();
      tip.style.left = Math.max(8, Math.min(r.left - m.left, main.clientWidth - tip.offsetWidth - 8)) + "px";
      tip.style.top = r.bottom - m.top + main.scrollTop + 6 + "px";
    });
    $("#glossEdit", t).addEventListener("click", (e) => {
      editing = !editing;
      e.currentTarget.textContent = editing ? "Done" : "Edit";
      e.currentTarget.setAttribute("aria-pressed", String(editing));
      redraw();
    });
    // The same file in the page view; its tools get a way back.
    $("#glossSource", t).addEventListener("click", async () => {
      if (S.cleanup) { S.cleanup(); S.cleanup = null; }
      await viewPage(p, main);
      if (S.path !== p) return;
      $("#tools").insertAdjacentHTML("afterbegin", "<button type=\"button\" class=\"ghost\" id=\"glossBack\">Glossary</button>");
      $("#glossBack").addEventListener("click", () => open(p));
    });
    $("#fileHistory", t).addEventListener("click", () => showFileHistory(p));
    S.redraw = redraw;
    S.cleanup = () => { S.redraw = null; if (tip) tip.remove(); };
    await redraw();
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

  // done: what follows a run that went well (the dialog closes when none is given). An error shows in [data-err] of box.
  function onSubmit(box, run, done) {
    const form = $("form", box);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (form.busy) return;
      form.busy = true;
      const btn = $("[type=submit]", form);
      if (btn) btn.disabled = true;
      Promise.resolve().then(() => run(form)).then(done || closeDialog).catch((err) => { $("[data-err]", box).textContent = err.message; })
        .finally(() => { form.busy = false; if (btn) btn.disabled = false; });
    });
  }
  const formEnd = (label) => "<p class=\"error\" data-err></p><div class=\"row\"><button type=\"submit\" class=\"save dirty\">" + esc(label) + "</button></div>";

  // A dropdown of suggestions under an input in a .pick box. items(query) -> [{ value, html }]; at most 20 show.
  // first: the first item is active, so Enter takes it. Arrow keys move, Enter or a tap picks, Escape closes.
  function suggest(input, items, pick, first) {
    const list = document.createElement("div");
    list.className = "pick-list";
    list.hidden = true;
    input.parentNode.appendChild(list);
    let shown = [], at = -1;
    const mark = () => [...list.children].forEach((el, i) => el.classList.toggle("on", i === at));
    // The sheet of a dialog cuts what goes past its edge: there the list is fixed to the screen, under the input.
    list.place = () => {
      if (list.hidden || !list.closest(".sheet")) return;
      const r = input.getBoundingClientRect(), v = window.visualViewport;
      const room = (v ? v.offsetTop + v.height : window.innerHeight) - r.bottom - 10;
      list.style.left = r.left + "px";
      list.style.top = r.bottom + 2 + "px";
      list.style.width = r.width + "px";
      list.style.maxHeight = Math.max(120, Math.min(360, room)) + "px";
    };
    const draw = () => {
      shown = items(input.value).slice(0, 20);
      at = first && shown.length ? 0 : -1;
      list.innerHTML = shown.map((x, i) => "<div class=\"pick-item\" data-i=\"" + i + "\">" + x.html + "</div>").join("");
      list.hidden = !shown.length;
      list.place();
      mark();
    };
    // While a pick runs, the focus it gives back to the input does not open the list again.
    let picking = false;
    const choose = (i) => { const x = shown[i]; list.hidden = true; picking = true; if (x) pick(x.value); picking = false; };
    input.addEventListener("input", draw);
    input.addEventListener("focus", () => { if (!picking) draw(); });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !list.hidden) { e.preventDefault(); e.stopPropagation(); list.hidden = true; return; }
      if (e.key === "Tab") { list.hidden = true; return; }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (list.hidden) { draw(); return; }
        const down = e.key === "ArrowDown";
        at = at < 0 ? (down ? 0 : shown.length - 1) : (at + (down ? 1 : shown.length - 1)) % shown.length;
        mark();
        // No scrollIntoView options: older Safari takes them as "align to top" of the page.
        const el = list.children[at];
        if (el.offsetTop < list.scrollTop) list.scrollTop = el.offsetTop;
        else if (el.offsetTop + el.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = el.offsetTop + el.offsetHeight - list.clientHeight;
      } else if (e.key === "Enter" && !list.hidden && at >= 0) { e.preventDefault(); choose(at); }
    });
    list.addEventListener("click", (e) => { const el = e.target.closest("[data-i]"); if (el) choose(Number(el.getAttribute("data-i"))); });  }

  // In the status menu the list is in the flow of the menu: a tap or focus in that menu leaves it open, as closing it
  // would move the Set button away from under the finger.
  function pickHome(list) { return list.closest(".popmenu") || list.parentNode; }

  function fileRows(p) { const g = S.dec.games.find((x) => x.path === p); return g && g.data ? Decisions.views(g.data) : []; }
  function allRows() { return [...S.dec.index.values()].map((h) => h.row); }

  // A decision picker: the chosen codes (el.codes) as chips with a ×, and an input that searches rows().
  // one(code): a single pick, with no chips.
  function pickHtml(name) {
    return "<div class=\"pick\" data-pick=\"" + esc(name) + "\"><span class=\"picked\"></span><input type=\"text\" autocomplete=\"off\" autocapitalize=\"off\" spellcheck=\"false\" placeholder=\"Code or words\"></div>";
  }
  function wirePick(el, rows, codes, one) {
    const input = $("input", el), picked = $(".picked", el);
    el.codes = codes.slice();
    const chips = () => {
      picked.innerHTML = el.codes.map((c) => {
        const hit = S.dec.index.get(c);
        return "<span class=\"chip pchip " + esc(hit ? Decisions.statusClass(hit.row.status) : "") + "\" title=\"" + esc(hit ? hit.row.title : "Unknown decision") + "\">" + esc(c) + "<button type=\"button\" data-x=\"" + esc(c) + "\" aria-label=\"Remove " + esc(c) + "\">&times;</button></span>";
      }).join("");
    };
    picked.addEventListener("click", (e) => {
      const b = e.target.closest("[data-x]");
      if (!b) return;
      el.codes = el.codes.filter((c) => c !== b.getAttribute("data-x"));
      chips();
    });
    suggest(input, (q) => Decisions.search(rows().filter((r) => !el.codes.includes(r.code)), q, 20).map((r) => ({
      value: r.code,
      html: "<b>" + esc(r.code) + "</b><span class=\"pt\">" + esc(r.title) + "</span><span class=\"chip " + esc(Decisions.statusClass(r.status)) + "\">" + esc(r.status) + "</span>"
    })), (code) => {
      if (one) { one(code); return; }
      el.codes.push(code);
      input.value = "";
      chips();
      input.focus();
    }, true);
    chips();
  }

  // A review field: free text; while the person types, the paths of the repo that match.
  function wirePaths(input) {
    suggest(input, (q) => {
      const t = q.trim().toLowerCase();
      return !t || /^https?:/.test(t) ? [] : allPaths().filter((x) => visible(x) && x.toLowerCase().includes(t)).map((x) => ({ value: x, html: "<span class=\"pt\">" + esc(x) + "</span>" }));
    }, (v) => { input.value = v; }, false);
  }

  function placeFields() {
    return "<label>Area<select name=\"area\" required></select></label><label hidden>New area<input name=\"areaNew\" autocomplete=\"off\"></label>" +
      "<label>Topic<select name=\"topic\"></select></label><label hidden>New topic<input name=\"topicNew\" autocomplete=\"off\"></label>";
  }
  // Area: the areas of the file and "New area…"; Topic: the topics of that area and "New topic…". A flat area needs no topic.
  function wirePlace(box, data, area, topic) {
    const areas = Decisions.areaList(data);
    if (area && !areas.some((a) => a.name === area)) areas.push({ name: area, topics: [] });
    const own = areas.find((a) => a.name === area);
    if (own && topic && !own.topics.includes(topic)) own.topics.push(topic);
    const opt = (v, text, attrs) => "<option value=\"" + esc(v) + "\"" + (attrs || "") + ">" + esc(text) + "</option>";
    const aSel = $("[name=area]", box), tSel = $("[name=topic]", box), aNew = $("[name=areaNew]", box), tNew = $("[name=topicNew]", box);
    const isNew = (sel) => sel.selectedIndex >= 0 && sel.options[sel.selectedIndex].hasAttribute("data-new");
    const show = () => [[aSel, aNew], [tSel, tNew]].forEach(([sel, input]) => { input.parentNode.hidden = !isNew(sel); input.required = isNew(sel); });
    const topics = (keep) => {
      const a = isNew(aSel) ? null : areas.find((x) => x.name === aSel.value);
      const flat = !!a && !a.topics.length;
      tSel.innerHTML = (flat ? opt("", "No topic") : opt("", a ? "Choose a topic" : "Choose an area first", " disabled" + (keep ? "" : " selected"))) +
        (a ? a.topics.map((t) => opt(t, t, t === keep ? " selected" : "")).join("") : "") +
        (a || isNew(aSel) ? opt("", "New topic…", " data-new" + (isNew(aSel) ? " selected" : "")) : "");
      tSel.required = !flat;
      show();
    };
    aSel.innerHTML = (area ? "" : opt("", "Choose an area", " disabled selected")) + areas.map((a) => opt(a.name, a.name, a.name === area ? " selected" : "")).join("") + opt("", "New area…", " data-new");
    aSel.addEventListener("change", () => { topics(""); if (isNew(aSel)) aNew.focus(); });
    tSel.addEventListener("change", () => { show(); if (isNew(tSel)) tNew.focus(); });
    topics(topic);
  }
  function placeOf(f, k) {
    const sel = f.elements.namedItem(k), o = sel.options[sel.selectedIndex];
    return (o && o.hasAttribute("data-new") ? f.elements.namedItem(k + "New").value : sel.value).trim();
  }

  function addDecision(p) {
    const g = S.dec.games.find((x) => x.path === p);
    if (!g || !g.data) { toast("This decisions file cannot be read."); return; }
    const box = openDialog("New decision", "<form class=\"decform\">" +
      "<label>Title<input name=\"title\" maxlength=\"60\" required autocomplete=\"off\"></label>" +
      "<label>Description<textarea name=\"description\" rows=\"5\"></textarea></label>" +
      placeFields() +
      "<div class=\"field\">Replaces (optional)" + pickHtml("replaces") + "</div>" + formEnd("Add") + "</form>");
    wirePlace(box, g.data, "", "");
    const replaces = $("[data-pick=replaces]", box);
    wirePick(replaces, () => fileRows(p), []);
    onSubmit(box, (f) => decisionOp(p, { op: "add", title: field(f, "title"), description: field(f, "description"), area: placeOf(f, "area"), topic: placeOf(f, "topic"), replaces: replaces.codes.slice() }));
    $("[name=title]", box).focus();
  }

  let menuOff = null, menuCode = null;
  function closeMenu() { const f = menuOff; menuOff = null; menuCode = null; if (f) f(); }

  // The status menu of a row, at its chip. A status that needs nothing more and is not final applies at one click;
  // Decided, Removed, Review and Blocked take the rest in the menu. A second click on the chip closes it.
  function statusMenu(p, row, data, chip) {
    const again = menuCode === row.code;
    closeMenu();
    const to = Decisions.targets(row);
    if (again || !to.length) return;
    const main = $("#main");
    const menu = document.createElement("div");
    menu.className = "popmenu";
    menu.innerHTML = "<div class=\"chips\">" + to.map((s) => "<button type=\"button\" class=\"chip " + Decisions.statusClass(s) + "\" data-to=\"" + esc(s) + "\">" + esc(s) + "</button>").join("") + "</div>" +
      "<form class=\"decform\" hidden></form><p class=\"error\" data-err></p>";
    main.appendChild(menu);
    const form = $("form", menu), err = $("[data-err]", menu);
    // Below the chip, or above it when there is more room there; inside the main view, so it scrolls with the row.
    // Its height stays inside the screen (it scrolls inside); placed again when its content changes.
    const place = () => {
      const r = chip.getBoundingClientRect(), m = main.getBoundingClientRect();
      const w = Math.min(340, main.clientWidth - 16);
      menu.style.width = w + "px";
      menu.style.left = Math.max(8, Math.min(r.left - m.left, main.clientWidth - w - 8)) + "px";
      menu.style.maxHeight = "";
      const below = Math.min(window.innerHeight, m.bottom) - r.bottom - 8, above = r.top - Math.max(0, m.top) - 8;
      const up = menu.offsetHeight > below && above > below, h = Math.min(menu.offsetHeight, up ? above : below);
      menu.style.maxHeight = h + "px";
      menu.style.top = (up ? r.top - h - 4 : r.bottom + 4) - m.top + main.scrollTop + "px";
    };
    menu.addEventListener("input", place);
    const off = (e) => { if (!menu.contains(e.target) && !chip.contains(e.target)) closeMenu(); };
    const onKey = (e) => { if (e.key === "Escape") closeMenu(); };
    ["mousedown", "touchstart"].forEach((t) => document.addEventListener(t, off, true));
    document.addEventListener("keydown", onKey);
    menuCode = row.code;
    menuOff = () => {
      menu.remove();
      ["mousedown", "touchstart"].forEach((t) => document.removeEventListener(t, off, true));
      document.removeEventListener("keydown", onKey);
    };
    let busy = false;
    menu.querySelectorAll("[data-to]").forEach((b) => b.addEventListener("click", () => {
      const s = b.getAttribute("data-to"), need = Decisions.needs(s);
      menu.querySelectorAll("[data-to]").forEach((x) => x.classList.toggle("on", x === b));
      err.textContent = "";
      if (!need && s !== "Decided") {
        form.hidden = true;
        if (busy) return;
        busy = true;
        decisionOp(p, { op: "status", code: row.code, to: s }).then(closeMenu, (e) => { err.textContent = e.message; }).then(() => { busy = false; });
        return;
      }
      const input = need === "review" ? "<div class=\"field\">Review link (a URL or a path in the repo)<div class=\"pick\"><input name=\"field\" required autocomplete=\"off\" aria-label=\"Review link\" value=\"" + esc(row.review) + "\"></div></div>"
        : need === "blockedBy" ? "<div class=\"field\">Blocked by" + pickHtml("blockedBy") + "</div>"
        : need === "reason" ? "<label>Reason<textarea name=\"field\" rows=\"3\" required></textarea></label>" : "";
      const gone = s === "Decided" ? row.replaces.filter((c) => { const r = Decisions.views(data).find((x) => x.code === c); return r && r.status !== "Removed"; }) : [];
      const note = s === "Decided" ? "<p class=\"hint\">Decided is final." + (gone.length ? " This also sets Removed on " + esc(gone.join(", ")) + "." : "") + "</p>" : s === "Removed" ? "<p class=\"hint\">Removed is final. The row stays in the table.</p>" : "";
      form.innerHTML = input + note + "<div class=\"row\"><button type=\"submit\" class=\"save dirty\">Set " + esc(s) + "</button></div>";
      form.setAttribute("data-to", s);
      form.hidden = false;
      if (need === "review") wirePaths($("[name=field]", form));
      if (need === "blockedBy") wirePick($("[data-pick=blockedBy]", form), () => allRows().filter((r) => r.code !== row.code), row.blockedBy);
      place();
      const el = $("input, textarea", form);
      if (el) el.focus();
    }));
    onSubmit(menu, (f) => {
      const s = f.getAttribute("data-to"), need = Decisions.needs(s);
      const op = { op: "status", code: row.code, to: s };
      if (need) op[need] = need === "blockedBy" ? $("[data-pick=blockedBy]", f).codes.slice() : field(f, "field");
      return decisionOp(p, op);
    }, closeMenu);
    place();
  }

  function linksDialog(p, row) {
    const box = openDialog(row.code + " links", "<form class=\"decform\">" +
      (row.status === "Decided" ? "" : "<div class=\"field\">Replaces" + pickHtml("replaces") + "</div>") +
      "<div class=\"field\">Blocked by" + pickHtml("blockedBy") + "</div>" +
      "<div class=\"field\">Review (a URL or a path in the repo)<div class=\"pick\"><input name=\"review\" autocomplete=\"off\" aria-label=\"Review\" value=\"" + esc(row.review) + "\"></div></div>" + formEnd("Apply") + "</form>");
    // Replaces: rows of this table; Blocked by: rows of every decisions table (the rules of Decisions.apply).
    const replaces = $("[data-pick=replaces]", box), blocked = $("[data-pick=blockedBy]", box);
    if (replaces) wirePick(replaces, () => fileRows(p).filter((r) => r.code !== row.code), row.replaces);
    wirePick(blocked, () => allRows().filter((r) => r.code !== row.code), row.blockedBy);
    wirePaths($("[name=review]", box));
    onSubmit(box, (f) => {
      const op = { op: "links", code: row.code };
      if (replaces && replaces.codes.join() !== row.replaces.join()) op.replaces = replaces.codes.slice();
      if (blocked.codes.join() !== row.blockedBy.join()) op.blockedBy = blocked.codes.slice();
      if (field(f, "review").trim() !== row.review) op.review = field(f, "review").trim();
      return Object.keys(op).length > 2 ? decisionOp(p, op) : null;
    });
  }

  function moveDialog(p, row, data) {
    const box = openDialog(row.code + " area and topic", "<form class=\"decform\">" + placeFields() + formEnd("Move") + "</form>");
    wirePlace(box, data, row.area, row.topic);
    onSubmit(box, (f) => {
      const area = placeOf(f, "area"), topic = placeOf(f, "topic");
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
    const now = new Set(paths.map(filesUrl)), under = filesUrl(folder);
    const gone = (await cache.keys()).filter((r) => r.url.startsWith(under) && !now.has(r.url));
    await Promise.all(gone.map((r) => cache.delete(r)).concat(paths.map((p) => cacheFile(cache, p))));
  }

  function scriptsOf(text) {
    const scripts = [];
    text.replace(/<script\b[\s\S]*?<\/script>/gi, (m, at) => { scripts.push([at, at + m.length]); return m; });
    return scripts;
  }

  function tagsOf(text) {
    const scripts = scriptsOf(text);
    const out = [];
    let m;
    TAG.lastIndex = 0;
    while ((m = TAG.exec(text))) out.push({ at: m.index, end: m.index + m[0].length, state: m[1], code: scripts.some(([a, b]) => m.index >= a && m.index < b) });
    return out;
  }

  // The state holders of an HTML source (<td class="state"> or <span class="state">), not those in a <script>.
  // end: the end of the opening tag.
  function statesOf(text) {
    const scripts = scriptsOf(text);
    const re = /<(td|span) class="state">/g;
    const out = [];
    let m;
    while ((m = re.exec(text))) if (!scripts.some(([a, b]) => m.index >= a && m.index < b)) out.push({ end: m.index + m[0].length, tag: m[1] });
    return out;
  }

  // The elements of an HTML source whose text the page can edit (th, td, caption, h1 to h6), not those in a <script>
  // and not the state holders. end: the end of the opening tag.
  function cellsOf(text) {
    const scripts = scriptsOf(text);
    const re = /<(th|td|caption|h[1-6])(\s[^>]*)?>/gi;
    const out = [];
    let m;
    while ((m = re.exec(text))) {
      if (scripts.some(([a, b]) => m.index >= a && m.index < b) || /\bclass="state"/.test(m[2] || "")) continue;
      out.push({ end: m.index + m[0].length, name: m[1].toLowerCase() });
    }
    return out;
  }

  const CELL_BREAKERS = /<\/?(?:td|th|tr|table|caption|h[1-6])|<script|class="state"/i;
  // The editable source of the n-th cell: its inner source up to a state holder in it (the holder stays). Null when
  // the structure cannot be read.
  function cellPart(text, n) {
    const c = cellsOf(text)[n];
    if (!c) return null;
    const re = new RegExp("<(/?)" + c.name + "\\b[^>]*>", "gi");
    re.lastIndex = c.end;
    let depth = 1, m;
    while (depth && (m = re.exec(text))) depth += m[1] ? -1 : 1;
    if (depth) return null;
    const inner = text.slice(c.end, m.index);
    const holder = inner.indexOf("<span class=\"state\">");
    const part = holder < 0 ? inner : inner.slice(0, holder);
    if (CELL_BREAKERS.test(part)) return null;
    return { at: c.end, text: part };
  }

  // A short hash of a source: the frame of a live page gets the one of the source it shows.
  function versionOf(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return (h >>> 0).toString(36) + "." + text.length;
  }

  async function cellSource(p, n, version) {
    const text = await currentText(p);
    const c = text === null || versionOf(text) !== version ? null : cellPart(text, n);
    if (!c) throw new Error("The text in " + p + " is not as the page shows it. Load the page again.");
    return c.text;
  }

  // The n-th cell: its editable source before becomes after (HTML, as typed).
  async function setCellSource(p, n, before, after, version) {
    if (typeof after !== "string") throw new Error("The new text is not a text.");
    const bad = CELL_BREAKERS.exec(after);
    if (bad) throw new Error("The text cannot hold " + bad[0] + ": it would break the table or the page. Write it without.");
    return editSource(p, (text) => {
      const c = versionOf(text) === version ? cellPart(text, n) : null;
      if (!c || c.text !== before) return null;
      return text.slice(0, c.at) + after + text.slice(c.at + before.length);
    });
  }

  // A double-quoted string field of a data line (key quoted in a JSON-style line, else unquoted): where its literal is.
  function fieldOf(line, field) {
    const name = field.replace(/[^\w$]/g, "");
    const head = /^\s*\{\s*"/.test(line) ? "\"" + name + "\"" : "(?:^|[\\s{,])" + name;
    const m = new RegExp(head + "\\s*:\\s*(\"(?:[^\"\\\\]|\\\\.)*\")").exec(line);
    if (!m) return null;
    let value;
    try { value = JSON.parse(m[1]); } catch (e) { return null; }
    return { at: m.index + m[0].length - m[1].length, end: m.index + m[0].length, value };
  }

  function lineOf(lines, key) {
    const hits = lines.filter((l) => l.includes(key));
    return hits.length === 1 ? lines.indexOf(hits[0]) : -1;
  }

  async function lineField(p, key, field) {
    const text = await currentText(p);
    const i = text === null ? -1 : lineOf(text.split("\n"), key);
    const f = i < 0 ? null : fieldOf(text.split("\n")[i], field);
    if (!f) throw new Error("The text in " + p + " is not as the page shows it. Load the page again.");
    return f.value;
  }

  // The field of the one line that holds key: its string value before becomes after.
  async function setLineField(p, key, field, before, after) {
    if (typeof after !== "string") throw new Error("The new text is not a text.");
    return editSource(p, (text) => {
      const lines = text.split("\n");
      const i = lineOf(lines, key);
      const f = i < 0 ? null : fieldOf(lines[i], field);
      if (!f || f.value !== before) return null;
      lines[i] = lines[i].slice(0, f.at) + JSON.stringify(after) + lines[i].slice(f.end);
      return lines.join("\n");
    });
  }

  function liveHtml(text) {
    let out = "", last = 0;
    tagsOf(text).forEach((t, n) => {
      if (t.code) return;
      out += text.slice(last, t.end) + " data-at=\"" + n + "\"";
      last = t.end;
    });
    out += text.slice(last);
    let held = "";
    last = 0;
    statesOf(out).forEach((h, n) => {
      held += out.slice(last, h.end - 1) + " data-state-at=\"" + n + "\">";
      last = h.end;
    });
    out = held + out.slice(last);
    let cells = "";
    last = 0;
    cellsOf(out).forEach((c, n) => {
      cells += out.slice(last, c.end - 1) + " data-cell-at=\"" + n + "\">";
      last = c.end;
    });
    out = cells + out.slice(last);
    const script = "<script src=\"" + new URL("inplace.js", location.href).href + "\" data-version=\"" + versionOf(text) + "\"></script>";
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
    return { from: versionOf(text), to: versionOf(out) };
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

  function linkCodes(codes) {
    if (!Array.isArray(codes)) throw new Error("The decision links are not a list.");
    codes.forEach((c) => { if (typeof c !== "string" || !/^DEC-\d{5}$/.test(c)) throw new Error("Not a decision code: " + String(c)); });
    return codes;
  }

  // The n-th state holder of an HTML source: its content (decision spans only) becomes the given codes, in that order.
  async function setStateLinks(p, n, codes) {
    const spans = linkCodes(codes).map((c) => "<span class=\"dec\">" + c + "</span>").join(" ");
    return editSource(p, (text) => {
      const h = statesOf(text)[n];
      if (!h) return null;
      const m = /^(?:<span class="dec">DEC-\d{5}<\/span>(?: <span class="dec">DEC-\d{5}<\/span>)*)?<\/(td|span)>/.exec(text.slice(h.end));
      if (!m || m[1] !== h.tag) return null;
      return text.slice(0, h.end) + spans + "</" + h.tag + ">" + text.slice(h.end + m[0].length);
    });
  }

  // The one line of a data file that holds key: its dec field becomes the codes, joined by one space.
  async function setLineLinks(p, key, codes) {
    const value = linkCodes(codes).join(" ");
    return editSource(p, (text) => {
      const lines = text.split("\n");
      const hits = lines.filter((l) => l.includes(key));
      if (hits.length !== 1) return null;
      const i = lines.indexOf(hits[0]);
      const re = /("dec"\s*:\s*"|(?:^|[\s{,])dec\s*:\s*")[^"]*"/;
      if (re.test(lines[i])) lines[i] = lines[i].replace(re, (m, head) => head + value + "\"");
      else if (value) {
        const at = lines[i].indexOf(key) + key.length;
        const field = /^\s*\{\s*"/.test(lines[i]) ? ",\"dec\":\"" + value + "\"" : ", dec: \"" + value + "\"";
        lines[i] = lines[i].slice(0, at) + field + lines[i].slice(at);
      }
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
    const t = setTools("<a class=\"ghost btn\" target=\"_blank\" rel=\"noopener\" href=\"" + esc(filesUrl(p)) + "\">Full screen</a><button type=\"button\" class=\"ghost\" id=\"editText\" aria-pressed=\"false\">Edit text</button><button type=\"button\" class=\"ghost\" id=\"fileHistory\">File history</button>");
    $("#fileHistory", t).addEventListener("click", () => showFileHistory(L ? L.output : p));
    // Edit text: off each time a live view opens. The pages in the frames read the flag and take the event.
    const editBtn = $("#editText", t);
    const setEdit = (on) => {
      window.DesignApp.editText = on;
      editBtn.setAttribute("aria-pressed", String(on));
      editBtn.textContent = on ? "Edit text: on" : "Edit text";
      window.dispatchEvent(new Event("design-edittext"));
    };
    setEdit(false);
    editBtn.addEventListener("click", () => setEdit(!window.DesignApp.editText));
    const onStorage = (e) => { if (!e.key || C.liveValues.some((l) => l.key === e.key)) refreshSave(); };
    window.addEventListener("storage", onStorage);
    const poll = setInterval(refreshSave, 3000);
    S.cleanup = () => { window.removeEventListener("storage", onStorage); clearInterval(poll); window.DesignApp.editText = false; window.dispatchEvent(new Event("design-edittext")); };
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

  // Items of the public libraries in vendor/excalidraw-libs, for the library panel of each board. Fetched once per page
  // load; a file that fails is left out.
  let boardLibrary = null;
  function loadBoardLibrary() {
    if (!boardLibrary) {
      const dir = new URL("vendor/excalidraw-libs/", location.href).href;
      const get = (name) => fetch(dir + name).then((r) => { if (!r.ok) throw new Error(r.status + " " + name); return r.json(); });
      const skip = (err) => { console.warn("Library not loaded: " + err.message); return []; };
      boardLibrary = get("index.json")
        .then((names) => Promise.all(names.map((name) => get(name).then((d) => d.libraryItems || d.library || [], skip))))
        .then((lists) => [].concat(...lists), (err) => { boardLibrary = null; return skip(err); });
    }
    return boardLibrary;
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
    const t = fileTools(p);
    t.insertAdjacentHTML("afterbegin", "<button type=\"button\" class=\"ghost\" id=\"decFrame\">Decision frame</button>");
    let api = null, last = null, timer = 0, touched = false;
    $("#decFrame", t).addEventListener("click", async () => {
      const codes = await window.DesignApp.pickDecisions({ title: "Decision frame", multiple: false });
      const d = codes && window.DesignApp.decision(codes[0]);
      if (!d || !api) return;
      touched = true;
      addDecisionFrame(X, api, d.code + " " + d.title);
    });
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
      excalidrawAPI: (a) => {
        api = a;
        setTimeout(() => { if (api && last === null) last = snapshot(); }, 300);
        // The library changes no element: no draft.
        loadBoardLibrary().then((items) => {
          if (api === a && items.length) a.updateLibrary({ libraryItems: items, merge: true, defaultStatus: "published" }).catch((err) => console.warn(err));
        });
      },
      onChange,
      UIOptions: { canvasActions: { loadScene: false, saveToActiveFile: false, export: { saveFileToDisk: true } } }
    }));
    S.cleanup = () => {
      clearTimeout(timer);
      if (api && touched && last !== null) { const json = snapshot(); if (json !== last) setDraft(p, json); }
      root.unmount();
      api = null;
    };
  }

  // A frame named after a decision, then selected. Selected elements: the frame goes around them and they become its
  // children, as the frame tool of Excalidraw does it (frame last in the element array, frameId on each child and its
  // bound text). Nothing selected: an empty frame in the middle of the view.
  function addDecisionFrame(X, api, name) {
    const st = api.getAppState();
    const all = api.getSceneElementsIncludingDeleted();
    const ids = new Set(all.filter((e) => !e.isDeleted && e.type !== "frame" && st.selectedElementIds[e.id]).map((e) => e.id));
    all.forEach((e) => { if (!e.isDeleted && e.containerId && ids.has(e.containerId)) ids.add(e.id); });
    let box;
    if (ids.size) {
      const b = X.getCommonBounds(all.filter((e) => ids.has(e.id)));
      const m = 20;
      box = { x: b[0] - m, y: b[1] - m, width: b[2] - b[0] + 2 * m, height: b[3] - b[1] + 2 * m };
    } else {
      const z = st.zoom.value;
      const w = Math.min(400, 0.6 * st.width / z), h = Math.min(0.75 * w, 0.6 * st.height / z);
      box = { x: st.width / 2 / z - st.scrollX - w / 2, y: st.height / 2 / z - st.scrollY - h / 2, width: w, height: h };
    }
    const frame = X.newElementWith(X.convertToExcalidrawElements([{ type: "frame", children: [], name }])[0], box);
    const elements = all.map((e) => (ids.has(e.id) ? X.newElementWith(e, { frameId: frame.id }) : e)).concat(frame);
    api.updateScene({ elements, appState: { selectedElementIds: { [frame.id]: true }, selectedGroupIds: {}, editingGroupId: null }, commitToHistory: true });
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
    else body.innerHTML = "<pre class=\"mono syntax rich\">" + Syntax.highlight(text.length > 200000 ? text.slice(0, 200000) + "\n..." : text, Syntax.langOf(p)) + "</pre>";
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
      if (S.busy || (head.commit === S.head.commit && !S.mark)) return;
      const before = S.path ? (S.files.get(S.path) || {}).sha : null;
      const folder = S.path && kindOf(S.path) === "live" ? folderOf(S.path) : null;
      const old = folder ? [...S.files].filter(([p]) => p.startsWith(folder)).map(([p, f]) => p + f.sha).join() : "";
      const notes = await loadTree(head);
      if (S.busy) return;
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
    // The project board of the team: only a GitHub address.
    const board = typeof C.project === "string" && C.project.startsWith("https://github.com/");
    $("#project").hidden = !board;
    if (board) $("#project").href = C.project;
    else $("#project").removeAttribute("href");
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
    // A link in the row of a fold (a live folder): it opens its view and the fold; the arrow alone only folds.
    const a = e.target.closest("summary a[data-path]");
    if (a) {
      e.preventDefault();
      a.closest("details").open = true;
      location.hash = a.getAttribute("href");
      return;
    }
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
    if (!key) return;
    syncAll();
    if (folds()[key] === e.target.open) return;
    folds()[key] = e.target.open;
    keep("design.folds2." + C.repo, JSON.stringify(folds()));
  }, true);
  // A tap or focus outside a picker closes its dropdown (mouse and touch: older Safari has no pointer events).
  ["mousedown", "touchstart", "focusin"].forEach((t) => document.addEventListener(t, (e) => {
    document.querySelectorAll(".pick-list").forEach((l) => { if (!pickHome(l).contains(e.target)) l.hidden = true; });
  }, true));
  // A dropdown in a dialog stays under its input when the dialog scrolls or the screen changes size.
  const placeLists = () => document.querySelectorAll(".sheet .pick-list").forEach((l) => l.place());
  document.addEventListener("scroll", placeLists, true);
  window.addEventListener("resize", placeLists);
  if (window.visualViewport) window.visualViewport.addEventListener("resize", placeLists);
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-all]");
    if (!b) return;
    e.preventDefault();
    const open = !b.getAttribute("data-open");
    foldsIn(b.getAttribute("data-all")).forEach((d) => { d.open = open; });
    syncAll();
  });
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
    changes, refreshSave, editTag, editState,
    setStateLinks,
    setLineLinks,
    cellSource,
    setCellSource,
    lineField,
    setLineField,
    editText: false,
    tagStates: [], user: null,
    decision(code) {
      const hit = S.dec.index.get(String(code).trim());
      return hit ? { code: hit.row.code, title: hit.row.title, status: hit.row.status, href: decHref(hit.row.code) } : null;
    },
    // The picker in the app dialog, over the rows of all games. Resolves to the codes at Apply (multiple: false: at the
    // pick), or to null when the dialog closes. A page in a same-origin frame calls it on its parent: it runs here.
    pickDecisions(opts) {
      const o = opts || {};
      const multiple = o.multiple !== false;
      return new Promise((resolve) => {
        const box = openDialog(String(o.title || (multiple ? "Choose decisions" : "Choose a decision")), "<div class=\"decform\">" + pickHtml("dialog") +
          (multiple ? "<div class=\"row\"><button type=\"button\" class=\"save dirty\" data-apply>Apply</button></div>" : "") + "</div>");
        S.dialogDone = () => resolve(null);
        const el = $("[data-pick=dialog]", box);
        const finish = (codes) => { S.dialogDone = null; closeDialog(); resolve(codes); };
        wirePick(el, allRows, multiple && Array.isArray(o.chosen) ? o.chosen.map(String) : [], multiple ? null : (code) => finish([code]));
        if (multiple) $("[data-apply]", box).addEventListener("click", () => finish(el.codes.slice()));
        $("input", el).focus();
      });
    }
  };
  const start = (token) => (token ? signIn(token).catch(showLogin) : showLogin());
  // A local run (serve.js) takes the token of the gh CLI. The public address asks for it.
  if (saved || !/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) start(saved);
  else fetch("token").then((r) => (r.ok ? r.text() : "")).then(start, () => start(""));
})();

(function () {
  let C = { hidden: [], liveValues: [], tagStates: [], title: "" };
  const $ = (s, root) => (root || document).querySelector(s);
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const TOKEN = "design.token";
  const REPO = "design.repo";
  const CONFIG = ".design.json";
  let DRAFTS = "";
  const EXCALIDRAW = new URL("vendor/excalidraw/", location.href).href;
  const LIBS = ["vendor/react.production.min.js", "vendor/react-dom.production.min.js", EXCALIDRAW + "excalidraw.production.min.js"];
  const LIVE_CSP = "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'";
  const TAG = /class="tag ([a-z]+)"/g;
  const MIME = { html: "text/html", htm: "text/html", js: "text/javascript", mjs: "text/javascript", css: "text/css", json: "application/json", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", md: "text/markdown", txt: "text/plain", excalidraw: "application/json" };
  const IMAGES = ["png", "jpg", "jpeg", "gif", "webp", "svg"];
  const NEW_BOARD = JSON.stringify({ type: "excalidraw", version: 2, source: "design", elements: [], appState: { viewBackgroundColor: "#ffffff", gridSize: null }, files: {} }, null, 2) + "\n";

  const S = { gh: null, head: null, files: new Map(), bytes: new Map(), drafts: {}, path: null, cleanup: null, pending: [], busy: false };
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
  function kindOf(p) {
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
    } catch (e) {
      toast("This device has no room for more unsaved changes. Save now.");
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
    S.drafts[p] = d;
    storeDrafts();
    refreshSave();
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
      if (!f) { list.push({ path: p, kind: "new", base: d.base, before: null, text: d.text }); continue; }
      const before = await baseText(p);
      if (before === d.text) { delete S.drafts[p]; continue; }
      list.push({ path: p, kind: "edited", base: d.base, before, text: d.text });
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
    const list = await changes();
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
    const other = list.length - pages - boards - count((x) => x.kind === "values");
    const parts = [];
    if (pages) parts.push(pages + (pages === 1 ? " page" : " pages"));
    if (boards) parts.push(boards + (boards === 1 ? " board" : " boards"));
    if (values) parts.push(values + (values === 1 ? " value" : " values"));
    if (other) parts.push(other + (other === 1 ? " file" : " files"));
    return parts.join(", ");
  }

  function statOf(x) {
    if (x.kind === "values") return x.names.length + (x.names.length === 1 ? " value" : " values");
    const d = Diff.lines(x.before, x.text);
    return "+" + d.add + " -" + d.del;
  }

  function defaultMessage(list) {
    const word = { new: "add", edited: "change", deleted: "delete" };
    const lines = list.map((x) => x.kind === "values"
      ? "- " + x.live.label + " (" + x.path + "): " + x.names.join(", ") + (x.chips ? ", and status chips" : "")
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

  async function openSave() {
    if (S.busy) return;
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
    $("#commitMsg", box).value = defaultMessage(real);
    box.querySelectorAll("[data-discard]").forEach((b) => b.addEventListener("click", (e) => {
      e.preventDefault();
      const x = list[Number(b.getAttribute("data-discard"))];
      if (!confirm("Discard the unsaved change of " + x.path + "?")) return;
      discard(x).then(() => { closeDialog(); refreshSave().then((l) => { if (l.length) openSave(); }); reopen(); });
    }));
    $("#commit", box).addEventListener("click", () => doSave($("#commitMsg", box).value.trim() || defaultMessage(real)));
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
  }

  function conflictsOf(list) {
    return list.filter((x) => x.kind !== "values" && x.kind !== "error" && ((S.files.get(x.path) || {}).sha || null) !== (x.base || null));
  }

  function showConflicts(list) {
    const rows = list.map((x, i) => "<div class=\"conflict\"><code>" + esc(x.path) + "</code><div class=\"row\"><button type=\"button\" data-mine=\"" + i + "\">Keep mine</button><button type=\"button\" data-theirs=\"" + i + "\">Take the saved version</button></div></div>").join("");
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
    S.busy = true;
    refreshSave();
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const head = await S.gh.head();
        if (head.commit !== S.head.commit) await loadTree(head);
        const list = (await changes()).filter((x) => x.kind !== "error");
        if (!list.length) { closeDialog(); toast("Nothing to save."); return; }
        const conflicts = conflictsOf(list);
        if (conflicts.length) { showConflicts(conflicts); return; }
        const entries = list.map((x) => x.kind === "deleted"
          ? { path: x.path, mode: "100644", type: "blob", sha: null }
          : { path: x.path, mode: (S.files.get(x.path) || {}).mode || "100644", type: "blob", content: x.text });
        try {
          const saved = await S.gh.commitChanges(S.head, entries, message);
          list.forEach((x) => {
            if (x.kind === "values") { if (readValues(x.live) === x.raw) localStorage.removeItem(x.live.key); delete S.drafts[x.path]; }
            else if (S.drafts[x.path] && (S.drafts[x.path].deleted ? x.kind === "deleted" : S.drafts[x.path].text === x.text)) delete S.drafts[x.path];
          });
          storeDrafts();
          await loadTree(saved);
          closeDialog();
          toast("Saved " + summary(list) + " (" + saved.commit.slice(0, 7) + ").");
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
      refreshSave();
    }
  }

  async function loadTree(head) {
    S.head = head;
    S.files = await S.gh.tree(head.tree);
    $("#headLink").textContent = C.branch + " @ " + head.commit.slice(0, 7);
    $("#headLink").href = "https://github.com/" + C.repo + "/commit/" + head.commit;
    renderFiles();
  }

  function renderFiles() {
    const paths = allPaths().filter(visible);
    const liveFolders = paths.filter((p) => kindOf(p) === "live").map(folderOf);
    const inLive = (p) => liveFolders.find((f) => p.startsWith(f));
    const groups = new Map();
    paths.forEach((p) => {
      if (inLive(p)) return;
      const f = folderOf(p);
      if (!groups.has(f)) groups.set(f, []);
      groups.get(f).push(p);
    });
    const link = (p, label, cls) => "<a href=\"#/" + esc(p) + "\" data-path=\"" + esc(p) + "\" class=\"" + (cls || "") + " k-" + kindOf(p) + "\">" + esc(label) + "</a>";
    let html = "";
    [...groups.keys()].sort((a, b) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b))).forEach((f) => {
      html += "<div class=\"group\"><div class=\"ghead\">" + esc(f ? f.replace(/\/$/, "") : "Home") + "</div>" + groups.get(f).map((p) => link(p, name(p).replace(/\.(md|excalidraw)$/, ""))).join("") + "</div>";
    });
    if (liveFolders.length) html += "<div class=\"group\"><div class=\"ghead\">Live docs</div>" + liveFolders.map((f) => {
      const inner = paths.filter((p) => p.startsWith(f) && p !== f + "index.html");
      return link(f + "index.html", f.replace(/\/$/, ""), "livedoc") + "<details class=\"inner\"><summary>Files</summary>" + inner.map((p) => link(p, p.slice(f.length))).join("") + "</details>";
    }).join("") + "</div>";
    $("#files").innerHTML = html;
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
    open(raw || C.home);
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
      if (k === "live") await viewLive(p, main);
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
    const diagrams = [...into.querySelectorAll("pre > code.language-mermaid")];
    if (diagrams.length) drawDiagrams(diagrams, into);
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
      box.innerHTML = "<div class=\"commits\">" + commits.map((c, i) => "<button type=\"button\" class=\"commit\" data-i=\"" + i + "\"><b>" + esc(c.commit.message.split("\n")[0]) + "</b><span>" + esc((c.author && c.author.login) || c.commit.author.name) + " &middot; " + esc(when(c.commit.author.date)) + " &middot; " + c.sha.slice(0, 7) + "</span></button>").join("") + "</div><div id=\"version\"></div>";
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
    out.innerHTML = "<div class=\"vhead\"><b>" + esc(c.sha.slice(0, 7)) + "</b> " + esc(when(c.commit.author.date)) + "<span class=\"grow\"></span><button type=\"button\" id=\"vDiff\" class=\"ghost\">Changes from this version to now</button><button type=\"button\" id=\"vRestore\">Restore this version</button></div><div id=\"vBody\" class=\"vbody\"></div>";
    const body = $("#vBody", out);
    const k = kindOf(p);
    if (k === "page") { const a = document.createElement("article"); a.className = "md"; renderMarkdown(text, p, a); body.appendChild(a); }
    else if (k === "board") body.appendChild(await boardSvg(text));
    else body.innerHTML = "<pre class=\"mono\">" + esc(text.length > 200000 ? text.slice(0, 200000) + "\n..." : text) + "</pre>";
    $("#vDiff", out).addEventListener("click", () => { body.innerHTML = diffHtml(text, now); });
    $("#vRestore", out).addEventListener("click", () => {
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
      box.innerHTML = "<div class=\"commits\">" + commits.map((c, i) => "<button type=\"button\" class=\"commit\" data-i=\"" + i + "\"><b>" + esc(c.commit.message.split("\n")[0]) + "</b><span>" + esc((c.author && c.author.login) || c.commit.author.name) + " &middot; " + esc(when(c.commit.author.date)) + " &middot; " + c.sha.slice(0, 7) + "</span></button>").join("") + "</div>" + (commits.length === 30 ? "<button type=\"button\" class=\"ghost\" id=\"older\">Older saves</button>" : "") + "<div id=\"version\"></div>";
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

  function newFile(kind) {
    const folder = kind === "board" ? "boards/" : "decisions/";
    const suffix = kind === "board" ? ".excalidraw" : ".md";
    const label = prompt(kind === "board" ? "Name of the new board" : "Name of the new page. Put a folder first to choose the folder (for example: notes/zones).", "");
    if (!label) return;
    let p = label.trim().toLowerCase().replace(/[^a-z0-9/._-]+/g, "-").replace(/^-+|-+$/g, "").replace(/^\/+/, "");
    if (!p) return;
    if (!p.includes("/")) p = folder + p;
    if (!p.endsWith(suffix)) p += suffix;
    if (!exists(p)) setDraft(p, kind === "board" ? NEW_BOARD : "# " + label.trim().split("/").pop() + "\n\n");
    if (kind !== "board") keep("design.pageMode", "edit");
    renderFiles();
    location.hash = "#/" + p;
  }

  async function checkRemote() {
    if (!S.gh || S.busy || document.hidden) return;
    try {
      const head = await S.gh.head();
      if (head.commit === S.head.commit) return;
      const before = S.path ? (S.files.get(S.path) || {}).sha : null;
      const folder = S.path && kindOf(S.path) === "live" ? folderOf(S.path) : null;
      const old = folder ? [...S.files].filter(([p]) => p.startsWith(folder)).map(([p, f]) => p + f.sha).join() : "";
      await loadTree(head);
      const now = folder ? [...S.files].filter(([p]) => p.startsWith(folder)).map(([p, f]) => p + f.sha).join() : "";
      if (S.path && !S.drafts[S.path] && ((S.files.get(S.path) || {}).sha !== before || old !== now)) {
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
    window.DesignApp.tagStates = C.tagStates;
    const gh = new GitHub(token, C.repo, C.branch);
    const head = await gh.head();
    S.gh = gh;
    keep(TOKEN, token);
    keep(REPO, C.repo);
    $("#login").hidden = true;
    $("#app").hidden = false;
    $(".brand").textContent = C.title;
    gh.user().then((u) => { $("#who").textContent = u.login; }).catch(() => {});
    loadDrafts();
    await loadTree(head);
    route();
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
  $("#signOut").addEventListener("click", async () => {
    if (!confirm("Sign out on this device? This removes the token and the files that this device keeps. Unsaved changes stay.")) return;
    try { localStorage.removeItem(TOKEN); localStorage.removeItem(REPO); } catch (e) { return; }
    await Promise.all(["design-files", "design-blobs"].map((c) => caches.delete(c)));
    location.reload();
  });
  window.addEventListener("hashchange", route);
  window.addEventListener("focus", () => { checkRemote(); refreshSave(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) checkRemote(); });
  window.addEventListener("pagehide", () => { if (S.cleanup) S.cleanup(); });
  setInterval(checkRemote, 60000);

  let saved = null;
  try { saved = localStorage.getItem(TOKEN); } catch (e) { saved = null; }
  window.DesignApp = { changes, refreshSave, editTag, editState, tagStates: [] };
  if (saved) signIn(saved).catch(showLogin);
  else showLogin();
})();

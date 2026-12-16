(function () {
  let C = { hidden: [], title: "" };
  const $ = (s, root) => (root || document).querySelector(s);
  const dec = new TextDecoder();
  const TOKEN = "design.token";
  const REPO = "design.repo";
  const CONFIG = ".design.json";
  const EXCALIDRAW = new URL("vendor/excalidraw/", location.href).href;
  const LIBS = ["vendor/react.production.min.js", "vendor/react-dom.production.min.js", EXCALIDRAW + "excalidraw.production.min.js"];
  const MIME = { svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
  const IMAGES = ["png", "jpg", "jpeg", "gif", "webp", "svg"];

  const S = { gh: null, head: null, files: new Map(), bytes: new Map(), path: null, cleanup: null, user: null, userReady: null, dec: { games: [], index: new Map(), tables: [] }, focus: null, pin: null, redraw: null, frame: null, ops: [], saving: false };
  const citeCache = new Map();
  let FOLDS = null;
  // The service worker of the earlier version served the live pages: it and its cache go.
  if ("serviceWorker" in navigator) navigator.serviceWorker.getRegistrations().then((list) => list.forEach((r) => r.unregister()), () => {});
  if (window.caches) caches.delete("design-files").catch(() => {});

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[c]);
  }
  function ext(p) { const m = /\.([^./]+)$/.exec(p); return m ? m[1].toLowerCase() : ""; }
  function mime(p) { return MIME[ext(p)] || "application/octet-stream"; }
  function name(p) { return p.slice(p.lastIndexOf("/") + 1); }
  function folderOf(p) { return p.slice(0, p.lastIndexOf("/") + 1); }
  function visible(p) { return !C.hidden.some((h) => p.startsWith(h)) && !p.split("/").some((s) => s.startsWith(".")); }
  function resolve(base, rel) {
    const u = new URL(rel, "https://repo.invalid/" + base);
    return u.origin === "https://repo.invalid" ? decodeURIComponent(u.pathname.slice(1)) : null;
  }
  function isDecisions(p) { return /^[^/]+\/decisions\.json$/.test(p); }
  // The archive of a game: its final items (Removed rows, Answered and Dropped questions).
  function isArchive(p) { return /^[^/]+\/archive\.json$/.test(p) && S.files.has(gameOf(p) + "/decisions.json"); }
  // The questions page of a game: a view of its decisions.json, with no file of its own.
  function isQuestions(p) { return /^[^/]+\/questions$/.test(p) && S.files.has(gameOf(p) + "/decisions.json"); }
  function tableOf(p) { return isQuestions(p) || isArchive(p) ? gameOf(p) + "/decisions.json" : p; }
  function gameOf(p) { const i = p.indexOf("/"); return i < 0 ? "" : p.slice(0, i); }
  function capital(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  function liveFoldersOf(paths) { return paths.filter((p) => kindOf(p) === "live").map(folderOf); }
  function kindOf(p) {
    if (isDecisions(p)) return "decisions";
    if (isQuestions(p)) return "questions";
    if (isArchive(p)) return "archive";
    if (name(p) === "index.html" && folderOf(p)) return "live";
    if (name(p) === "GLOSSARY.md") return "glossary";
    const e = ext(p);
    if (e === "md") return "page";
    if (e === "excalidraw") return "board";
    if (IMAGES.includes(e) && e !== "svg") return "image";
    return "text";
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
  async function textOf(p) {
    const f = S.files.get(p);
    return f ? dec.decode(await bytesOf(f.sha)) : null;
  }

  async function loadTree(head) {
    const files = await S.gh.tree(head.tree);
    S.head = head;
    S.files = files;
    $("#headLink").textContent = C.branch + " @ " + head.commit.slice(0, 7);
    $("#headLink").href = "https://github.com/" + C.repo + "/commit/" + head.commit;
    await refreshDecisions();
    renderFiles();
  }

  async function refreshDecisions() {
    const games = [];
    for (const p of [...S.files.keys()].filter(isDecisions).sort()) {
      let data = null, error = null, text = null, archive = Decisions.parse(""), archiveError = null;
      const ap = gameOf(p) + "/archive.json";
      try { text = await textOf(p); } catch (err) { error = err.message; }
      try { data = text === null ? null : Decisions.parse(text); } catch (err) { data = null; }
      // No archive file: an empty archive. An archive that cannot be read or parsed: the Archive page shows the error.
      try { if (S.files.has(ap)) archive = Decisions.parse(await textOf(ap)); } catch (err) { archiveError = err.message; }
      const all = data ? Object.assign({}, data, { rows: data.rows.concat(archive.rows), questions: data.questions.concat(archive.questions) }) : null;
      let evidence = null;
      if (data) {
        try { evidence = await Evidence.load(text, (name) => textOf(gameOf(p) + "/" + name)); }
        catch (err) { evidence = { error: err.message }; }
      }
      games.push({ game: gameOf(p), path: p, archivePath: ap, data, archive, archiveError, all, error, text, evidence, preview: data, allPreview: all, pending: new Set(), errors: [] });
    }
    const index = new Map();
    const put = (d, g, path) => Decisions.views(d).concat(Decisions.questions(d)).forEach((r) => { if (!index.has(r.code)) index.set(r.code, { game: g.game, path, row: r }); });
    games.forEach((g) => { if (g.data) { put(g.data, g, g.path); put(g.archive, g, g.archivePath); } });
    // The unsaved changes of a file on its text: the table shows them. An op that the text refuses stays, with its error.
    games.forEach((g) => {
      const mine = S.ops.filter((op) => op.path === g.path);
      if (!g.data || !mine.length) return;
      let t = g.text;
      mine.forEach((op) => {
        try {
          const r = Decisions.applyOps(t, [op], S.user || "", Decisions.stamp(), (c) => index.has(c));
          t = r.text;
          r.changed.forEach((c) => g.pending.add(c));
        } catch (err) { g.errors.push(Decisions.opLabel(op) + ": " + err.message); }
      });
      g.preview = Decisions.parse(t);
      g.allPreview = Object.assign({}, g.preview, { rows: g.preview.rows.concat(g.archive.rows), questions: g.preview.questions.concat(g.archive.questions) });
    });
    S.dec = { games, index, tables: [].concat(...games.filter((g) => g.data).map((g) => [g.data, g.archive])) };
    updateSave();
    // data-need: "all", "rows" or "questions", a colon, the game.
    document.querySelectorAll("#files [data-need]").forEach((el) => {
      const v = el.getAttribute("data-need"), k = v.slice(0, v.indexOf(":")), g = games.find((x) => x.game === v.slice(k.length + 1));
      const n = g && g.data ? Decisions.attention(k === "questions" ? [] : Decisions.views(g.data), k === "rows" ? [] : Decisions.questions(g.data)) : 0;
      el.textContent = n ? String(n) : "";
    });
  }

  // The unsaved decision changes (S.ops) stay on this device until the person saves or discards them.
  function opsKey() { return "design.ops." + C.repo + "@" + C.branch; }
  function loadOps() {
    let list = [];
    try { list = JSON.parse(localStorage.getItem(opsKey()) || "[]"); } catch (e) { list = []; }
    S.ops = Array.isArray(list) ? list.filter((o) => o && typeof o.path === "string" && typeof o.code === "string" && ("to" in o || Array.isArray(o.replaces))) : [];
  }
  function keepOps() {
    if (!keep(opsKey(), JSON.stringify(S.ops))) toast("This device does not keep the unsaved decision changes: save them before you close the page.");
  }
  // The Save button shows on a table view, and on each view while changes wait.
  function updateSave() {
    const btn = $("#save"), n = S.ops.length;
    const errs = [].concat(...S.dec.games.map((g) => g.errors));
    btn.hidden = !n && !(S.path && ["decisions", "questions", "archive"].includes(kindOf(S.path)));
    btn.disabled = !n || S.saving;
    btn.textContent = S.saving ? "Saving..." : n ? "Save (" + n + ")" : "Saved";
    btn.classList.toggle("dirty", n > 0);
    btn.title = n ? "Unsaved decision changes:\n" + S.ops.map(Decisions.opLabel).join("\n") + (errs.length ? "\n\nThese cannot apply on the newest file:\n" + errs.join("\n") : "") : "No unsaved decision changes";
    $("#discard").hidden = !n || S.saving;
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
  function need(n) { return n ? "<span class=\"count\" title=\"Need action\">" + n + "</span>" : ""; }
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

  // The list shows what a person reads: pages, live pages, boards, decision tables, glossaries. Other files open from
  // the GitHub link.
  function renderFiles() {
    const paths = [...S.files.keys()].sort().filter((p) => visible(p) && !["text", "image"].includes(kindOf(p)));
    const liveFolders = liveFoldersOf(paths);
    const inLive = (p) => liveFolders.find((f) => p.startsWith(f));
    const games = paths.filter(isDecisions).map(gameOf);
    // The glossary of a game: the GLOSSARY.md with the shortest path. The fold of a live folder does not list it again.
    const glosses = games.map((g) => paths.filter((p) => p.startsWith(g + "/") && name(p) === "GLOSSARY.md").sort((a, b) => a.length - b.length || (a < b ? -1 : 1))[0]);
    const link = (p, label, cls) => "<a href=\"#/" + esc(p) + "\" data-path=\"" + esc(p) + "\" class=\"" + (cls || "") + " k-" + kindOf(p) + "\" title=\"" + esc(p) + "\">" + esc(label) + "</a>";
    const label = (s) => "<span class=\"label\" title=\"" + esc(s) + "\">" + esc(s) + "</span>";
    // A live folder: its label opens the live view; inside, its other pages.
    // tag: html after the label (the tag of an archived prototype).
    const live = (f, name, tag) => {
      const inner = paths.filter((p) => p.startsWith(f) && p !== f + "index.html" && !glosses.includes(p));
      if (!inner.length) return tag ? "<div class=\"navrow\">" + link(f + "index.html", name) + tag + "</div>" : link(f + "index.html", name);
      return fold("w:" + f, link(f + "index.html", name, "livedoc") + (tag || ""), inner.map((p) => link(p, p.slice(f.length))).join(""), false);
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
        html += liveFolders.includes(d) ? live(d, dir) : fold("t:" + d, label(dir), tree(dirs.get(d), d), false);
      });
      return html;
    };
    let html = "";
    if (games.length) {
      html += fold("games", "<span class=\"label\">Games</span><span class=\"grow\"></span>" + allButton("#files"), games.map((g) => {
        const base = g + "/";
        const boards = [], pages = [], other = [];
        paths.forEach((p) => {
          if (!p.startsWith(base) || isDecisions(p) || isArchive(p) || inLive(p)) return;
          if (p.startsWith(base + "boards/")) boards.push(p);
          else if (p.startsWith(base + "pages/") || (ext(p) === "md" && !p.slice(base.length).includes("/"))) pages.push(p);
          else other.push(p);
        });
        const protos = base + "prototypes/";
        const lives = liveFolders.filter((f) => f.startsWith(base) && !f.startsWith(protos));
        const archived = liveFolders.filter((f) => f.startsWith(protos + "archived/"));
        const prototypes = liveFolders.filter((f) => f.startsWith(protos) && !archived.includes(f));
        const protoName = (f, from) => capital(f.slice(from.length).replace(/\/$/, "").replace(/-/g, " "));
        const count = (k) => "<span class=\"count\" data-need=\"" + k + ":" + esc(g) + "\" title=\"Need action\"></span>";
        const gloss = glosses[games.indexOf(g)];
        let inner = "<div class=\"navrow\">" + link(base + "decisions.json", "Decisions") + count("rows") + "</div>" +
          "<div class=\"navrow\">" + link(base + "questions", "Questions") + count("questions") + "</div>";
        if (S.files.has(base + "archive.json")) inner += link(base + "archive.json", "Archive");
        if (gloss) inner += link(gloss, "Glossary", "gloss");
        inner += lives.map((f) => live(f, capital(f.slice(base.length).replace(/\/$/, "")))).join("");
        // An archived prototype: its tag comes from the first line of its README.md (archivedOf).
        const old = archived.length ? fold("pa:" + g, label("Archived"), archived.map((f) => live(f, protoName(f, protos + "archived/"), "<span class=\"ptag\" data-archived=\"" + esc(f) + "\"></span>")).join(""), false) : "";
        if (prototypes.length || old) inner += fold("pr:" + g, label("Prototypes"), prototypes.map((f) => live(f, protoName(f, protos))).join("") + old, false);
        if (boards.length) inner += fold("b:" + g, label("Boards"), tree(boards, base + "boards/"), false);
        if (pages.length) inner += fold("p:" + g, label("Pages"), pages.filter((p) => !p.startsWith(base + "pages/")).map((p) => link(p, name(p).replace(/\.md$/, ""))).join("") + tree(pages.filter((p) => p.startsWith(base + "pages/")), base + "pages/"), false);
        if (other.length) inner += fold("o:" + g, label("Files"), tree(other, base), false);
        return fold("g:" + g, label(capital(g)) + count("all"), inner, false, "game");
      }).join(""), true, "games");
    }
    html += tree(paths.filter((p) => !games.includes(gameOf(p))), "");
    $("#files").innerHTML = html;
    document.querySelectorAll("#files [data-archived]").forEach((el) => {
      archivedOf(el.getAttribute("data-archived")).then((a) => { if (a) { el.textContent = a.label; el.title = a.url; } }, () => {});
    });
    refreshDecisions();
    markCurrent();
    syncAll();
  }

  // A path of a prototype that moved to prototypes/archived/: its new path. A link of an archived item does not change.
  function archivedPath(p) {
    const moved = p.replace(/\/prototypes\/(?!archived\/)/, "/prototypes/archived/");
    return !S.files.has(p) && S.files.has(moved) ? moved : p;
  }

  // The label and the link of an archived prototype (folder): the first line of its README.md, "Implemented: <url>".
  // Null when the folder is not archived or the line is absent.
  async function archivedOf(folder) {
    if (!/\/prototypes\/archived\/[^/]+\/$/.test(folder)) return null;
    const m = /^(\w+): *(\S+)/.exec((await textOf(folder + "README.md")) || "");
    return m ? { label: m[1].toLowerCase(), url: m[2] } : null;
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

  // The tools of a view; the last one opens the file on GitHub, where a person can read its history or edit it.
  function setTools(p, html) {
    $("#tools").innerHTML = (html || "") + "<a class=\"ghost btn\" target=\"_blank\" rel=\"noopener\" href=\"" + esc("https://github.com/" + C.repo + "/blob/" + encodeURIComponent(C.branch) + "/" + p.split("/").map(encodeURIComponent).join("/")) + "\">GitHub</a>";
    return $("#tools");
  }

  function route() {
    const raw = decodeURIComponent(location.hash.replace(/^#\/?/, ""));
    const m = /^(.+)@((?:DEC|QUE)-\d{5})$/.exec(raw);
    S.focus = m ? m[2] : null;
    if (m && m[1] === S.path && S.redraw) { focusDecision(S.focus); return; }
    open((m ? m[1] : raw) || C.home);
  }

  async function open(p) {
    if (S.cleanup) { S.cleanup(); S.cleanup = null; }
    p = archivedPath(p);
    S.path = p;
    S.pin = null;
    document.body.classList.remove("nav-open");
    $("#crumb").textContent = p;
    markCurrent();
    updateSave();
    $("#tools").innerHTML = "";
    const main = $("#main");
    if (!S.files.has(p) && !isQuestions(p)) {
      main.innerHTML = "<div class=\"empty\"><p>The file <code>" + esc(p) + "</code> is not in the repo.</p><p><a href=\"#/\">Go to the home page</a></p></div>";
      return;
    }
    main.innerHTML = "<div class=\"empty\">Loading...</div>";
    try {
      const k = kindOf(p);
      if (k === "decisions" || k === "questions" || k === "archive") await viewDecisions(p, main);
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
      if (!target || !S.files.has(target)) return;
      img.removeAttribute("src");
      bytesOf(S.files.get(target).sha).then((bytes) => { img.src = URL.createObjectURL(new Blob([bytes], { type: mime(target) })); });
    });
    decChips(into);
  }

  function decHref(code) {
    const hit = S.dec.index.get(code);
    return hit ? "#/" + (code.startsWith("QUE-") && isDecisions(hit.path) ? gameOf(hit.path) + "/questions" : hit.path) + "@" + code : null;
  }
  // Opens the row or question of a code. The same address again (no hashchange) shows the row again.
  function goTo(code) {
    const href = decHref(code);
    if (!href) return;
    if (decodeURIComponent(location.hash) === href) route();
    else location.hash = href;
  }

  function decChips(into) {
    const walk = document.createTreeWalker(into, NodeFilter.SHOW_TEXT);
    const hits = [];
    while (walk.nextNode()) {
      const n = walk.currentNode;
      if (/(?:DEC|QUE)-\d{5}/.test(n.nodeValue) && !n.parentNode.closest("pre, a")) hits.push(n);
    }
    hits.forEach((n) => {
      const out = document.createDocumentFragment();
      const text = n.nodeValue;
      let last = 0;
      text.replace(/(?:DEC|QUE)-\d{5}/g, (code, at) => {
        const hit = S.dec.index.get(code);
        const chip = document.createElement(hit ? "a" : "span");
        chip.className = "dec-chip " + (hit ? Decisions.statusClass(hit.row.status) : "unknown");
        chip.textContent = code + " ";
        const st = document.createElement("span");
        st.className = "st";
        st.textContent = hit ? hit.row.status : "unknown";
        chip.appendChild(st);
        if (hit) { chip.href = decHref(code); chip.title = hit.row.title; } else chip.title = "Unknown code";
        out.append(text.slice(last, at), chip);
        last = at + code.length;
        return code;
      });
      out.append(text.slice(last));
      n.replaceWith(out);
    });
  }

  async function viewPage(p, main) {
    const text = await textOf(p);
    if (S.path !== p) return;
    main.innerHTML = "<article class=\"md\"></article>";
    renderMarkdown(text, p, $("article", main));
    setTools(p);
  }

  async function viewText(p, main) {
    const text = await textOf(p);
    if (S.path !== p) return;
    main.innerHTML = "<pre class=\"mono plain\"></pre>";
    $("pre", main).textContent = text;
    setTools(p);
  }

  async function viewImage(p, main) {
    const bytes = await bytesOf(S.files.get(p).sha);
    if (S.path !== p) return;
    const url = URL.createObjectURL(new Blob([bytes], { type: mime(p) }));
    main.innerHTML = "<div class=\"empty\"><img class=\"shown\" alt=\"\"></div>";
    $("img", main).src = url;
    setTools(p);
    S.cleanup = () => URL.revokeObjectURL(url);
  }

  function decLink(code) {
    const href = decHref(code);
    return href ? "<a class=\"dec-link\" href=\"" + esc(href) + "\">" + esc(code) + "</a>" : "<span class=\"dec-unknown\" title=\"Unknown code\">" + esc(code) + "</span>";
  }
  // A code with its status, as the chips of a page.
  function decChip(code) {
    const hit = S.dec.index.get(code);
    if (!hit) return decLink(code);
    return "<a class=\"dec-chip " + esc(Decisions.statusClass(hit.row.status)) + "\" href=\"" + esc(decHref(code)) + "\" title=\"" + esc(hit.row.title) + "\">" + esc(code) + " <span class=\"st\">" + esc(hit.row.status) + "</span></a>";
  }
  function decText(text) { return esc(text).replace(/(?:DEC|QUE)-\d{5}/g, (c) => decLink(c)); }
  function field(f, n) { const el = f.elements.namedItem(n); return el ? el.value : null; }

  function reviewLink(v) {
    if (/^https?:\/\//i.test(v)) return "<a href=\"" + esc(v) + "\" target=\"_blank\" rel=\"noopener\">" + esc(v) + "</a>";
    const p = archivedPath(v.replace(/^\/+/, ""));
    return S.files.has(p) ? "<a href=\"#/" + esc(p) + "\">" + esc(v) + "</a>" : decText(v);
  }

  function citeLink(p) {
    const f = liveFoldersOf([...S.files.keys()]).find((x) => p.startsWith(x));
    return "<a href=\"#/" + esc(f && ext(p) !== "md" ? f + "index.html" : p) + "\">" + esc(p) + "</a>";
  }

  // Code -> pages (markdown, boards, and HTML/JS of live docs) whose text holds it. Blobs are cached by sha.
  async function citations() {
    const all = [...S.files.keys()].sort();
    const lives = liveFoldersOf(all);
    const list = all.filter((p) => visible(p) && !isDecisions(p) && (ext(p) === "md" || ext(p) === "excalidraw" || (/^(html?|m?js)$/.test(ext(p)) && lives.some((f) => p.startsWith(f)))));
    const map = new Map();
    let i = 0;
    const worker = async () => {
      while (i < list.length) {
        const p = list[i++];
        let codes = [];
        try {
          const sha = S.files.get(p).sha;
          if (!citeCache.has(sha)) citeCache.set(sha, Decisions.codesIn(dec.decode(await bytesOf(sha))));
          codes = citeCache.get(sha);
        } catch (err) { codes = []; }
        codes.forEach((c) => { if (!map.has(c)) map.set(c, []); map.get(c).push(p); });
      }
    };
    await Promise.all([0, 1, 2, 3, 4, 5].map(worker));
    map.forEach((l) => l.sort());
    return map;
  }

  // Code -> the open issues of the org of repo whose "Blocked by:" line names it: [{ url, label, title }]. One search
  // call; when it fails, an empty map.
  async function waiting(repo) {
    const org = repo.split("/")[0], map = new Map();
    if (!org) return map;
    try {
      const res = await S.gh.call("GET", "/search/issues?per_page=100&q=" + encodeURIComponent("org:" + org + " is:issue is:open \"Blocked by\" in:body"));
      res.items.forEach((it) => {
        const from = it.repository_url.split("/").slice(-2).join("/");
        const label = (from === repo ? "" : from.split("/")[1]) + "#" + it.number;
        Decisions.blockedByCodes(it.body).forEach((c) => { if (!map.has(c)) map.set(c, []); map.get(c).push({ url: it.html_url, label, title: it.title }); });
      });
    } catch (err) { map.clear(); }
    return map;
  }

  // The row of code, in the middle of the view. It stays there (S.pin) while late cells fill and change the heights
  // of the rows above it, until the person scrolls. again: only the scroll.
  function focusDecision(code, again) {
    const tr = code && document.getElementById("dec-" + code);
    if (!tr) { if (code && !again) toast(code + " is not in this table."); return; }
    for (let el = tr.parentNode; el; el = el.parentNode) if (el.tagName === "DETAILS") el.open = true;
    tr.scrollIntoView({ block: "center" });
    if (again) return;
    S.pin = code;
    tr.classList.remove("flash");
    void tr.offsetWidth;
    tr.classList.add("flash");
  }

  // The answers a person writes on the questions page, by code: on this device only, until they are copied and cleared.
  function answersKey() { return "design.answers." + C.repo; }
  // ANSWERS: the answers in memory, the source of the prompt; storage keeps them only when it can.
  let ANSWERS = null;
  function answers() {
    if (!ANSWERS) { try { ANSWERS = JSON.parse(localStorage.getItem(answersKey()) || "{}") || {}; } catch (e) { ANSWERS = {}; } }
    return Object.assign({}, ANSWERS);
  }
  function keepAnswers(a) {
    ANSWERS = Object.assign({}, a);
    try { localStorage.setItem(answersKey(), JSON.stringify(a)); } catch (e) { toast("The answers are not saved on this device: copy the prompt before you close the page."); }
  }
  // The prompt for an agent: each answered question with its link, and what to do with the answers.
  function answerPrompt(list, by) {
    const base = location.origin + location.pathname;
    return "Answer these questions in the design repo " + C.repo + ". The answers are mine (" + (by || "<handle>") + ").\n" +
      "For each: read the question (grep its code in <game>/decisions.json), then follow AGENTS.md, \"File a talk\", answer: each fact of the answer = one new Undecided row; the answer text in my words; --by \"agent for " + (by || "<handle>") + "\".\n" +
      "An answer that says to drop the question: status Dropped, my words as the reason. An answer that is not clear, or that breaks a Decided row: ask me first.\n" +
      "Then save (AGENTS.md, \"Save\"), and tell me each question with the codes it made.\n\n" +
      list.map((q) => q.code + " " + base + decHref(q.code) + "\n  - Question: " + q.title + "\n  - Answer: " + q.text.trim().replace(/\r?\n/g, "\n    ")).join("\n\n") + "\n";
  }

  // The decisions page (the rows of decisions.json), the questions page of a game, or its archive (archive.json, the
  // final items): view is its path. Links, states and readiness read both files of the game.
  async function viewDecisions(view, main) {
    await refreshDecisions();
    if (S.path !== view) return;
    const p = tableOf(view), mode = isQuestions(view) ? "questions" : isArchive(view) ? "archive" : "rows", asks = mode === "questions";
    const game = gameOf(p);
    const heading = esc(capital(game)) + " " + (mode === "rows" ? "decisions" : mode);
    const g0 = S.dec.games.find((x) => x.path === p);
    if (!g0 || g0.error || !g0.data) {
      main.innerHTML = "<div class=\"decs\"><div class=\"dec-head\"><h2>" + heading + "</h2></div><p class=\"error\">" + (g0 && g0.error ? "This file could not be read: " + esc(g0.error) : "This file does not parse.") + "</p><p class=\"hint\">Open it again later, or open it on GitHub.</p></div>";
      setTools(p);
      return;
    }
    const tools = setTools(mode === "archive" ? view : p, asks ? "<button type=\"button\" class=\"ghost\" data-act=\"clear-answers\">Clear answers</button><button type=\"button\" data-act=\"copy-prompt\" title=\"A prompt for an agent with each answer you wrote\"></button>" : "");
    main.innerHTML = "<div class=\"decs\"></div>";
    const box = $(".decs", main);
    let data = null, all = null, cites = null, repo = "", issues = null, pend = new Set();
    // The Open questions of this page with a written answer.
    const written = () => { const a = answers(); return Decisions.questions(data).filter((q) => q.status === "Open" && (a[q.code] || "").trim()).map((q) => Object.assign({}, q, { text: a[q.code] })); };
    const syncCopy = () => {
      if (!asks || !data) return;
      const n = written().length, b = $("[data-act=copy-prompt]", tools);
      b.textContent = "Copy prompt" + (n ? " (" + n + ")" : "");
      b.disabled = !n;
      $("[data-act=clear-answers]", tools).disabled = !n;
    };
    if (asks) {
      // On the buttons, not on #tools: #tools stays from view to view, its buttons do not.
      $("[data-act=copy-prompt]", tools).addEventListener("click", () => {
        const list = written();
        signer().then((by) => navigator.clipboard.writeText(answerPrompt(list, by)))
          .then(() => toast("Copied a prompt with " + list.length + " answer" + (list.length > 1 ? "s" : "") + ". Paste it to an agent; then clear the answers."), (err) => toast("Copy failed: " + err.message));
      });
      $("[data-act=clear-answers]", tools).addEventListener("click", () => {
        const list = written();
        if (!confirm("Clear the " + list.length + " answers of this page?")) return;
        const a = answers();
        list.forEach((q) => { delete a[q.code]; });
        keepAnswers(a);
        box.querySelectorAll("textarea[data-answer]").forEach((t) => { t.value = ""; });
        syncCopy();
      });
      box.addEventListener("input", (e) => {
        const t = e.target.closest("textarea[data-answer]");
        if (!t) return;
        const a = answers();
        if (t.value.trim()) a[t.getAttribute("data-answer")] = t.value; else delete a[t.getAttribute("data-answer")];
        keepAnswers(a);
        syncCopy();
      });
    }
    const fillCites = () => {
      if (!cites) return;
      box.querySelectorAll("[data-cite]").forEach((td) => {
        const l = cites.get(td.getAttribute("data-cite")) || [];
        td.innerHTML = l.length ? l.map(citeLink).join("<br>") : "<span class=\"hint\">none</span>";
      });
    };
    const fillIssues = () => {
      if (!issues) return;
      box.querySelectorAll("[data-issues]").forEach((el) => {
        const l = issues.get(el.getAttribute("data-issues")) || [];
        el.innerHTML = l.length ? "Waiting issues " + l.map((i) => "<a target=\"_blank\" rel=\"noopener\" href=\"" + esc(i.url) + "\" title=\"" + esc(i.title) + "\">" + esc(i.label) + "</a>").join(" ") : "";
      });
    };
    // Scores are available only in projects that have no claims file.
    let evidence = null;
    const evidenceHeader = () => {
      if (mode !== "rows" || !evidence) return "";
      if (evidence.error) return '<p class="error">Cannot read claim evidence. ' + esc(evidence.error) + '</p>';
      const report = evidence.report;
      if (!report) return '<p class="hint">No test report for these ' + evidence.count + ' claims.</p>';
      const revision = (id, project) => project
        ? '<a target="_blank" rel="noopener" href="https://github.com/' + esc(project) + '/commit/' + id + '" title="' + id + '">' + id.slice(0, 9) + '</a>'
        : id.slice(0, 9);
      const state = evidence.stale ? '<b class="warn">Stale evidence. ' + (report.dirty ? 'Uncommitted game changes.' : 'Design inputs changed.') + '</b>'
        : pend.size ? '<b class="warn">Unsaved design changes. Results hidden.</b>'
        : report.claims.filter((c) => c.status === "passed").length + ' of ' + evidence.count + ' tracked claims passed. ' +
          (evidence.count - report.claims.length) + ' planned.';
      return '<p class="hint evidence">' + state + ' Tested game ' + revision(report.gameCommit, repo) +
        ' against design ' + revision(report.designCommit, C.repo) + '.</p>';
    };
    const claimDetails = (r) => {
      if (!evidence || evidence.error || r.status !== "Decided") return "";
      const list = evidence.rows.get(r.code);
      if (!list) return "";
      return '<details class="claims"><summary>Claims (' + list.length + ')</summary>' + list.map((c) => {
        const result = pend.size ? null : c.result;
        const info = result ? '<div class="outcome ' + result.status + '">' + capital(result.status) +
          ' &middot; ' + result.level + ' &middot; ' + (result.gate === "pr" ? "PR" : "release") + ' gate</div>' +
          result.tests.map((t) => '<div class="check">' + capital(t.status) + ' &middot; ' + esc(t.name) + '</div>').join("")
          : '<div class="hint">' + (pend.size || evidence.stale ? "No matching evidence" : evidence.report ? "Planned" : "No report") + '</div>';
        return '<div class="claim"><code>' + esc(c.id) + '</code><div>' + esc(c.text) + '</div>' + info + '</div>';
      }).join("") + '</details>';
    };
    const fileLink = (f) => (repo ? "<a target=\"_blank\" rel=\"noopener\" href=\"https://github.com/" + esc(repo) + "/blob/HEAD/" + esc(f.split("/").map(encodeURIComponent).join("/")) + "\">" + esc(f) + "</a>" : esc(f));
    const inCode = (r) => {
      if (evidence) {
        if (r.status !== "Decided") return "";
        if (evidence.error) return "Unavailable";
        const list = evidence.rows.get(r.code);
        if (!list) return "No claims";
        if (pend.size || evidence.stale) return pend.size ? "Unsaved" : "Stale";
        if (!evidence.report) return "No report";
        const count = list.filter((c) => c.result && c.result.status === "passed").length;
        const label = list.every((c) => !c.result) ? "Planned" : count + "/" + list.length + " tracked claims passed";
        const state = list.some((c) => c.result && c.result.status === "failed") ? "failed" : count === list.length ? "passed" : "missing";
        return '<span class="outcome ' + state + '">' + label + '</span>';
      }
      if ("codeScore" in r) return esc(r.codeScore === null ? "not checked" : r.codeScore + " / 10") + (r.codeNote ? "<div class=\"hint\">" + decText(r.codeNote) + "</div>" : "") +
        (r.codeFiles.length ? "<div class=\"code-files\">" + r.codeFiles.map(fileLink).join("<br>") + "</div>" : "");
      const issues = r.issues.map((n) => repo
        ? "<a target=\"_blank\" rel=\"noopener\" href=\"https://github.com/" + esc(repo) + "/issues/" + encodeURIComponent(n) + "\">#" + esc(n) + "</a>"
        : "#" + esc(n)).join(" ");
      return esc(r.codeState) + (issues ? " " + issues : "");
    };
    const rowHtml = (r) => {
      const der = Decisions.derived(all, r);
      const codes = (l) => l.map(decLink).join(", ");
      const links = [];
      if (der.from.length) links.push("From " + codes(der.from));
      if (r.replaces.length) links.push("Replaces " + codes(r.replaces));
      if (r.blockedBy.length) links.push("Blocked by " + codes(r.blockedBy));
      if (r.review) links.push("Review " + reviewLink(r.review));
      if (r.reason) links.push("Reason: " + decText(r.reason));
      if (der.replacedBy.length) links.push("Replaced by " + codes(der.replacedBy));
      if (der.blocks.length) links.push("Blocks " + codes(der.blocks));
      if (der.proposed.length) links.push("Replacement proposed: " + codes(der.proposed));
      const unsaved = pend.has(r.code);
      return "<tr id=\"dec-" + esc(r.code) + "\"" + (unsaved ? " class=\"pending\"" : "") + " data-code=\"" + esc(r.code) + "\" data-status=\"" + esc(r.status) + "\">" +
        "<td class=\"c-code\">" + decLink(r.code) + "</td>" +
        "<td class=\"c-main\"><b>" + esc(r.title) + "</b>" + (r.description ? "<div class=\"desc\">" + decText(r.description) + "</div>" : "") + claimDetails(r) + "</td>" +
        "<td class=\"c-status\"><button type=\"button\" class=\"chip " + esc(Decisions.statusClass(r.status)) + "\" data-act=\"status\"" + (r.status === "Removed" && !opsOf(p, r.code).length ? " disabled" : "") + ">" + esc(r.status || "no status") + "</button></td>" +
        "<td class=\"c-when\">" + (unsaved ? "<span class=\"unsaved\">unsaved</span>" : esc(r.at) + " <span class=\"hint\">" + esc(r.by) + "</span>") + "</td>" +
        "<td class=\"c-links\">" + links.map((l) => "<div>" + l + "</div>").join("") + "<div data-issues=\"" + esc(r.code) + "\"></div></td>" +
        (r.status === "Removed" ? "<td class=\"c-state\"></td>" : "<td class=\"c-state\" data-label=\"In code\">" + inCode(r) + "</td>") +
        "<td class=\"c-cited\" data-label=\"Cited in\" data-cite=\"" + esc(r.code) + "\"><span class=\"hint\">...</span></td></tr>";
    };
    // A question: what helps to answer it; when Answered, the answer, its decisions with their status, and whether it
    // is settled. No status menu: agents write questions. An Open question takes an answer of the person, for the prompt.
    const questionHtml = (q) => {
      const der = Decisions.derived(all, q);
      const links = [];
      if (q.review) links.push("Review " + reviewLink(q.review));
      if (q.status === "Answered") {
        const r = Decisions.ready(S.dec.tables, q.code);
        links.push("Answer: " + decText(q.answer));
        if (q.decisions.length) links.push("Decisions " + q.decisions.map(decChip).join(" "));
        links.push(r.ready ? "<span class=\"settled\">Settled</span>" : "Not settled: " + decText(r.text.replace(/^QUE-\d{5}:?\s*/, "")));
      }
      if (q.reason) links.push("Reason: " + decText(q.reason));
      if (der.blocks.length) links.push("Blocks " + der.blocks.map(decLink).join(", "));
      return "<tr id=\"dec-" + esc(q.code) + "\" class=\"que\" data-code=\"" + esc(q.code) + "\" data-status=\"" + esc(q.status) + "\">" +
        "<td class=\"c-code\">" + decLink(q.code) + "</td>" +
        "<td class=\"c-main\"><b>" + esc(q.title) + "</b>" + (q.description ? "<div class=\"desc\">" + decText(q.description) + "</div>" : "") +
        (asks && q.status === "Open" ? "<textarea class=\"answer\" rows=\"2\" data-answer=\"" + esc(q.code) + "\" placeholder=\"Your answer\" aria-label=\"Your answer to " + esc(q.code) + "\">" + esc(answers()[q.code] || "") + "</textarea>" : "") + "</td>" +
        "<td class=\"c-status\"><span class=\"chip " + esc(Decisions.statusClass(q.status)) + "\">" + esc(q.status || "no status") + "</span></td>" +
        "<td class=\"c-when\">" + esc(q.at) + " <span class=\"hint\">" + esc(q.by) + "</span></td>" +
        "<td class=\"c-links\">" + links.map((l) => "<div>" + l + "</div>").join("") + "<div data-issues=\"" + esc(q.code) + "\"></div></td>" +
        "<td class=\"c-cited\" data-label=\"Cited in\" data-cite=\"" + esc(q.code) + "\"><span class=\"hint\">...</span></td></tr>";
    };
    const Q_HEAD = "<thead><tr><th>Code</th><th>Question</th><th>Status</th><th>Changed</th><th>Links</th><th>Cited in</th></tr></thead>";
    const R_HEAD = "<thead><tr><th>Code</th><th>Decision</th><th>Status</th><th>Changed</th><th>Links</th><th>In code</th><th>Cited in</th></tr></thead>";
    const items = (tp) => (mode === "archive" ? tp.questions.concat(tp.rows) : asks ? tp.questions : tp.rows);
    const counts = (list) => need(asks ? Decisions.attention([], list) : mode === "rows" ? Decisions.attention(list, []) : 0);
    // Questions: Open first, then Answered and Dropped. The archive: its questions, then its rows.
    const qTable = (list) => "<table class=\"dec-table qs\">" + Q_HEAD + "<tbody>" + list.map(questionHtml).join("") + "</tbody></table>";
    const rTable = (list) => "<table class=\"dec-table\">" + R_HEAD + "<tbody>" + list.map(rowHtml).join("") + "</tbody></table>";
    const table = (tp) => (mode === "archive" ? (tp.questions.length ? qTable(tp.questions) : "") + (tp.rows.length ? rTable(tp.rows) : "") : asks ? qTable(tp.questions) : rTable(tp.rows));
    const inArea = (s) => [].concat(...s.topics.map(items));
    const draw = (focus) => {
      const g = S.dec.games.find((x) => x.path === p);
      if (!g || !g.data) return;
      data = g.preview;
      all = g.allPreview;
      pend = g.pending;
      evidence = g.evidence;
      repo = typeof data.codeRepo === "string" ? data.codeRepo : "";
      const shown = mode === "archive" ? Object.assign({}, data, { rows: g.archive.rows, questions: g.archive.questions }) : data;
      const secs = Decisions.sections(shown).map((s) => Object.assign({}, s, { topics: s.topics.filter((tp) => items(tp).length) })).filter((s) => s.topics.length);
      const bad = Decisions.unreadable(shown);
      box.innerHTML = "<div class=\"dec-head\"><h2>" + heading + "</h2>" + counts(asks ? Decisions.questions(data) : Decisions.views(data)) +
        (repo ? "<a class=\"hint\" target=\"_blank\" rel=\"noopener\" href=\"https://github.com/" + esc(repo) + "\">" + esc(repo) + "</a>" : "") +
        "<span class=\"grow\"></span>" + allButton(".decs") + "</div>" + evidenceHeader() +
        (bad.length ? fold("u:" + p, "<span class=\"label\">Unreadable items</span><span class=\"count\">" + bad.length + "</span>",
          bad.map((r) => "<div class=\"dec-bad\"><span class=\"hint\">unreadable item</span><pre class=\"mono\">" + esc(JSON.stringify(r)) + "</pre></div>").join(""), true, "dec-area") : "") +
        (secs.length ? secs.map((s) => fold("a:" + p + ":" + s.area,
          "<span class=\"label\">" + esc(s.area || "No area") + "</span>" + counts(inArea(s)),
          (s.flat ? s.topics.map(table).join("") : s.topics.map((tp) => fold("dt:" + p + ":" + s.area + ":" + tp.topic,
            "<span class=\"label\">" + esc(tp.topic || "No topic") + "</span>" + counts(items(tp)), table(tp), false, "dec-topic")).join("")),
          false, "dec-area")).join("") : "<p class=\"empty\">" + (asks ? "No questions yet." : mode === "archive" ? "Nothing in the archive yet." : "No decisions yet.") + "</p>");
      if (mode === "rows" && g.errors.length) box.querySelector(".dec-head").insertAdjacentHTML("afterend", "<p class=\"error\">Unsaved changes that cannot apply on the newest file: " + g.errors.map(decText).join("; ") + ". Undo them in the status menu of the row, or discard.</p>");
      if (g.archiveError) box.querySelector(".dec-head").insertAdjacentHTML("afterend", "<p class=\"error\">The archive could not be read: " + esc(g.archiveError) + ". Its codes are missing from links, search and readiness.</p>");
      syncAll();
      syncCopy();
      fillCites();
      fillIssues();
      if (focus) focusDecision(focus);
    };
    box.addEventListener("click", (e) => {
      const b = e.target.closest("[data-act=status]");
      if (!b) return;
      const row = Decisions.views(data).find((r) => r.code === b.closest("tr").getAttribute("data-code"));
      if (row) statusMenu(p, row, data, b);
    });
    S.redraw = draw;
    S.cleanup = () => { S.redraw = null; closeMenu(); };
    draw(S.focus);
    // The late cells change the row heights: the pinned row goes back to the middle (Safari has no scroll anchoring).
    const late = (fill) => { if (S.redraw !== draw) return; fill(); if (S.pin) focusDecision(S.pin, true); };
    waiting(typeof g0.data.codeRepo === "string" ? g0.data.codeRepo : "").then((m) => { issues = m; late(fillIssues); });
    citations().then((m) => { cites = m; late(fillCites); });
  }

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

  // A GLOSSARY.md as tables (Glossary.parse); a term in a text links to its row and shows its definition on hover.
  async function viewGlossary(p, main) {
    const text = await textOf(p);
    if (S.path !== p) return;
    const model = Glossary.parse(text || "");
    const terms = new Map(), forms = new Map();
    model.sections.forEach((s) => s.terms.forEach((x) => {
      terms.set(x.line, x);
      [x.name, pluralOf(x.name.toLowerCase())].concat(x.also).forEach((f) => { if (!forms.has(f.toLowerCase())) forms.set(f.toLowerCase(), x); });
    }));
    const find = (w) => forms.get(w.toLowerCase()) || null;
    // A term needs action until each of its codes is ready: a row Decided, a question settled.
    const tables = S.dec.tables;
    const open = (x) => !x.codes.length || x.codes.some((c) => !Decisions.ready(tables, c).ready);
    const cell = (cls, label, html) => "<td class=\"" + cls + "\"" + (label ? " data-label=\"" + label + "\"" : "") + ">" + html + "</td>";
    const termRow = (x) => "<tr data-at=\"" + x.line + "\">" + cell("g-term", "", esc(x.name)) + cell("g-def", "Definition", glossInline(x.definition, find)) +
      cell("g-avoid", "Avoid", glossInline(x.avoid, find)) + cell("g-today", "Today", glossInline(x.today, find)) + cell("g-state", "State", "<span class=\"g-codes\">" + esc(x.codes.join(" ")) + "</span>") + "</tr>";
    const itemRow = (x) => "<tr>" + cell("g-term", "", esc(x.word)) + cell("g-def", "Text", glossInline(x.text, find)) + "</tr>";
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
    main.innerHTML = "<div class=\"glossary\"></div>";
    const box = $(".glossary", main);
    box.innerHTML = "<h1>" + esc(model.title ? model.title.text : name(p)) + "</h1>" +
      (model.intro ? "<p class=\"g-intro\">" + glossInline(model.intro.text, find) + "</p>" : "") +
      model.raw.map((r) => "<p class=\"g-raw\">" + esc(r.text) + "</p>").join("") +
      model.sections.map((s) => "<section><h2>" + esc(s.title) + " " + need(s.terms.filter(open).length) + "</h2>" + partsHtml(s.parts) + "</section>").join("");
    decChips(box);
    setTools(p);
    let tip = null;
    box.addEventListener("click", (e) => {
      const w = e.target.closest("a.g-word");
      if (!w) return;
      e.preventDefault();
      const tr = box.querySelector("tr[data-at=\"" + w.getAttribute("data-word") + "\"]");
      if (!tr) return;
      main.scrollTop += tr.getBoundingClientRect().top - main.getBoundingClientRect().top - Math.max(0, (main.clientHeight - tr.offsetHeight) / 2);
      tr.classList.remove("flash");
      void tr.offsetWidth;
      tr.classList.add("flash");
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
    S.cleanup = () => { if (tip) tip.remove(); };
  }

  function lookupUser() {
    S.userReady = S.gh.user().then((u) => { S.user = u.login; $("#who").textContent = u.login; return u.login; });
    S.userReady.catch(() => {});
    return S.userReady;
  }

  async function signer() {
    if (S.user) return S.user;
    try { return await S.userReady; } catch (err) { /* the lookup at sign-in failed: ask again */ }
    try { return await lookupUser(); } catch (err) { return null; }
  }

  function opsOf(p, code) { return S.ops.filter((o) => o.path === p && o.code === code); }
  async function redrawOps(code) {
    await refreshDecisions();
    if (S.redraw) S.redraw(code);
  }
  // A status change or a replaces list of a row waits in S.ops until the person saves. A new change of a row replaces
  // its earlier change of the same kind; a change back to the saved value removes it. Throws, and nothing changes, when
  // the change breaks a rule after the other changes of its file.
  function queue(p, op) {
    const kind = "to" in op ? "to" : "replaces";
    const list = S.ops.filter((o) => !(o.path === p && o.code === op.code && kind in o));
    const g = S.dec.games.find((x) => x.path === p);
    const saved = Decisions.views(g.data).find((r) => r.code === op.code);
    const back = saved && (kind === "to" ? saved.status === op.to : saved.replaces.join() === op.replaces.join());
    if (!back) {
      const next = Object.assign({ path: p }, op), has = (c) => S.dec.index.has(c);
      let t = g.text;
      list.filter((o) => o.path === p).forEach((o) => { try { t = Decisions.applyOps(t, [o], "", Decisions.stamp(), has).text; } catch (e) { /* shown by the preview */ } });
      Decisions.applyOps(t, [next], "", Decisions.stamp(), has);
      list.push(next);
    }
    S.ops = list;
    keepOps();
    return redrawOps(op.code);
  }
  function undo(p, code) {
    S.ops = S.ops.filter((o) => !(o.path === p && o.code === code));
    keepOps();
    return redrawOps(code);
  }

  // Each unsaved decision change in one commit on the newest files; the items that turn final move to the archive in
  // it. A change that cannot apply stops the save; the changes stay.
  async function saveOps() {
    if (!S.ops.length || S.saving) return;
    const sent = S.ops.slice();
    S.saving = true;
    updateSave();
    try {
      const by = await signer();
      if (!by) throw new Error("Your GitHub name is not known yet. Try again in a moment.");
      const res = await Save.saveOps(S.gh, sent, by, Decisions.stamp(), (c) => S.dec.index.has(c));
      S.ops = S.ops.filter((o) => !sent.includes(o));
      keepOps();
      if (res.head) await loadTree(res.head);
      else await refreshDecisions();
      if (S.redraw) S.redraw();
      toast(res.head ? "Saved " + sent.length + " decision change" + (sent.length > 1 ? "s" : "") + (res.moved.length ? "; to the archive: " + res.moved.join(", ") : "") + " (" + res.head.commit.slice(0, 7) + ")." : "No change.");
    } catch (err) {
      toast("Not saved: " + err.message);
    } finally {
      S.saving = false;
      updateSave();
    }
  }


  // done: what follows a run that went well. An error shows in [data-err] of box.
  function onSubmit(box, run, done) {
    const form = $("form", box);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (form.busy) return;
      form.busy = true;
      const btn = $("[type=submit]", form);
      if (btn) btn.disabled = true;
      Promise.resolve().then(() => run(form)).then(done).catch((err) => { $("[data-err]", box).textContent = err.message; })
        .finally(() => { form.busy = false; if (btn) btn.disabled = false; });
    });
  }

  // A dropdown of suggestions under an input in a .pick box. items(query) -> [{ value, html }]; at most 20 show.
  // first: the first item is active, so Enter takes it. Arrow keys move, Enter or a tap picks, Escape closes.
  function suggest(input, items, pick, first) {
    const list = document.createElement("div");
    list.className = "pick-list";
    list.hidden = true;
    input.parentNode.appendChild(list);
    let shown = [], at = -1;
    const mark = () => [...list.children].forEach((el, i) => el.classList.toggle("on", i === at));
    const draw = () => {
      shown = items(input.value).slice(0, 20);
      at = first && shown.length ? 0 : -1;
      list.innerHTML = shown.map((x, i) => "<div class=\"pick-item\" data-i=\"" + i + "\">" + x.html + "</div>").join("");
      list.hidden = !shown.length;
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
    list.addEventListener("click", (e) => { const el = e.target.closest("[data-i]"); if (el) choose(Number(el.getAttribute("data-i"))); });
  }

  // In the status menu the list is in the flow of the menu: a tap or focus in that menu leaves it open, as closing it
  // would move the Set button away from under the finger.
  function pickHome(list) { return list.closest(".popmenu") || list.parentNode; }

  function fileRows(p) { const g = S.dec.games.find((x) => x.path === p); return g && g.data ? Decisions.views(g.preview) : []; }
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
        return "<span class=\"chip pchip " + esc(hit ? Decisions.statusClass(hit.row.status) : "") + "\" title=\"" + esc(hit ? hit.row.title : "Unknown code") + "\">" + esc(c) + "<button type=\"button\" data-x=\"" + esc(c) + "\" aria-label=\"Remove " + esc(c) + "\">&times;</button></span>";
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
      return !t || /^https?:/.test(t) ? [] : [...S.files.keys()].sort().filter((x) => visible(x) && x.toLowerCase().includes(t)).map((x) => ({ value: x, html: "<span class=\"pt\">" + esc(x) + "</span>" }));
    }, (v) => { input.value = v; }, false);
  }

  let menuOff = null, menuCode = null;
  function closeMenu() { const f = menuOff; menuOff = null; menuCode = null; if (f) f(); }

  // The status menu of a row, at its chip. A status that needs nothing more and is not final saves at one click;
  // Decided, Removed, Review and Blocked take the rest in the menu. A second click on the chip closes it.
  function statusMenu(p, row, data, chip) {
    const again = menuCode === row.code;
    closeMenu();
    const to = Decisions.targets(row), pending = opsOf(p, row.code).length > 0;
    if (again || (!to.length && !pending)) return;
    const main = $("#main");
    const menu = document.createElement("div");
    menu.className = "popmenu";
    const linkable = row.status !== "Decided" && row.status !== "Removed";
    menu.innerHTML = (to.length ? "<div class=\"chips\">" + to.map((s) => "<button type=\"button\" class=\"chip " + Decisions.statusClass(s) + "\" data-to=\"" + esc(s) + "\">" + esc(s) + "</button>").join("") + "</div>" : "") +
      (linkable ? "<button type=\"button\" class=\"link\" data-replaces>Replaces...</button>" : "") +
      (pending ? "<button type=\"button\" class=\"link\" data-undo>Undo the unsaved change</button>" : "") +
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
    if (pending) $("[data-undo]", menu).addEventListener("click", () => { closeMenu(); undo(p, row.code); });
    menu.querySelectorAll("[data-to]").forEach((b) => b.addEventListener("click", () => {
      const s = b.getAttribute("data-to"), need = Decisions.needs(s);
      menu.querySelectorAll("[data-to]").forEach((x) => x.classList.toggle("on", x === b));
      err.textContent = "";
      if (!need && s !== "Decided") {
        try { queue(p, { code: row.code, to: s }); closeMenu(); } catch (e) { err.textContent = e.message; }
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
    // The rows this row replaces: rows of this table, not itself, not Removed. Decided then removes them.
    if (linkable) $("[data-replaces]", menu).addEventListener("click", () => {
      menu.querySelectorAll("[data-to]").forEach((x) => x.classList.remove("on"));
      err.textContent = "";
      form.innerHTML = "<div class=\"field\">Replaces" + pickHtml("replaces") + "</div><p class=\"hint\">When this row turns Decided, each row it replaces turns Removed.</p>" +
        "<div class=\"row\"><button type=\"submit\" class=\"save dirty\">Set replaces</button></div>";
      form.setAttribute("data-to", "");
      form.hidden = false;
      wirePick($("[data-pick=replaces]", form), () => fileRows(p).filter((r) => r.code !== row.code && r.status !== "Removed"), row.replaces);
      place();
      $("input", form).focus();
    });
    // The change waits for Save. A rule that it breaks shows here, and nothing waits.
    onSubmit(menu, (f) => {
      const s = f.getAttribute("data-to"), need = Decisions.needs(s);
      const op = s ? { code: row.code, to: s } : { code: row.code, replaces: $("[data-pick=replaces]", f).codes.slice() };
      if (need) op[need] = need === "blockedBy" ? $("[data-pick=blockedBy]", f).codes.slice() : field(f, "field");
      return queue(p, op);
    }, closeMenu);
    place();
  }

  // A workbench or prototype page: one document in a frame with a sandbox and no same-origin access, so its scripts
  // cannot reach this window or the token. frame.html takes the document by a message and writes it.
  async function viewLive(p, main) {
    const folder = folderOf(p);
    const files = {};
    await Promise.all([...S.files.keys()].filter((x) => x.startsWith(folder) && kindOf(x) !== "image").map(async (x) => { files[x] = await textOf(x); }));
    if (S.path !== p) return;
    const decs = {};
    S.dec.index.forEach((hit, code) => { decs[code] = [hit.row.status, hit.row.title]; });
    const done = await archivedOf(folder).catch(() => null);
    if (S.path !== p) return;
    const pr = done && /\/pull\/(\d+)/.exec(done.url);
    const html = Frame.build({ path: p, files, decs, hash: "", nested: false });
    main.innerHTML = "<iframe class=\"livedoc\" sandbox=\"allow-scripts allow-popups\" src=\"frame.html\" title=\"" + esc(folder) + "\"></iframe>";
    const frame = $("iframe", main);
    frame.addEventListener("load", () => frame.contentWindow.postMessage({ html }, "*"), { once: true });
    setTools(p, done && /^https:\/\//.test(done.url) ? "<a class=\"ghost btn\" target=\"_blank\" rel=\"noopener\" href=\"" + esc(done.url) + "\" title=\"" + esc(done.url) + "\">" + esc(capital(done.label) + (pr ? " #" + pr[1] : "")) + "</a>" : "");
    S.frame = frame;
    S.cleanup = () => { S.frame = null; };
  }

  // A decision chip in a page of the frame (or of a frame in it) opens its row.
  function fromFrame(w) {
    for (let x = w, n = 0; x && n < 8; x = x.parent, n++) if (S.frame && x === S.frame.contentWindow) return true;
    return false;
  }
  window.addEventListener("message", (e) => {
    const code = e.data && e.data.dec;
    if (typeof code !== "string" || !/^(?:DEC|QUE)-\d{5}$/.test(code) || !fromFrame(e.source)) return;
    goTo(code);
  });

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

  function parseBoard(text, X) {
    const data = JSON.parse(text);
    let elements = Array.isArray(data.elements) ? data.elements : [];
    if (elements.some((e) => e.version === undefined)) elements = X.convertToExcalidrawElements(elements, { regenerateIds: false });
    return { elements, appState: data.appState || {}, files: data.files || {} };
  }

  // The board as the file holds it. Deleted elements stay in the unsaved board: the save merge needs them.
  function boardJson(elements, appState, files) {
    return JSON.stringify({ type: "excalidraw", version: 2, source: "design", elements, appState: { viewBackgroundColor: appState.viewBackgroundColor || "#ffffff", gridSize: appState.gridSize || null }, files }, null, 2) + "\n";
  }

  // An unsaved board stays on this device until it is saved: { base: blob sha it began from, text }.
  function boardKey(p) { return "design.board." + C.repo + "@" + C.branch + ":" + p; }
  function boardDraft(p) {
    try { return JSON.parse(localStorage.getItem(boardKey(p)) || "null"); } catch (e) { return null; }
  }

  async function viewBoard(p, main) {
    const [X, saved] = await Promise.all([loadExcalidraw(), textOf(p)]);
    if (S.path !== p) return;
    let draft = boardDraft(p), busy = false;
    const scene = parseBoard(draft ? draft.text : saved, X);
    main.innerHTML = "<div class=\"board\"></div>";
    const t = setTools(p, "<button type=\"button\" class=\"save\" id=\"saveBoard\"></button>");
    const btn = $("#saveBoard", t);
    const mark = () => { btn.disabled = !draft || busy; btn.textContent = busy ? "Saving..." : draft ? "Save" : "Saved"; btn.classList.toggle("dirty", !!draft); };
    mark();
    let api = null, first = null, last = null, timer = 0, touched = false;
    const holder = $(".board", main);
    const touch = () => { touched = true; };
    ["pointerdown", "keydown", "drop", "paste"].forEach((e) => holder.addEventListener(e, touch, true));
    const snapshot = () => boardJson(api.getSceneElementsIncludingDeleted(), api.getAppState(), api.getFiles());
    // Only a change a person made: Excalidraw also changes the scene when it loads it.
    const flush = () => {
      if (!api || !touched || first === null) return;
      const json = snapshot();
      if (json === last) return;
      last = json;
      draft = json === first && !draft ? null : { base: draft ? draft.base : S.files.get(p).sha, text: json };
      if (draft && !keep(boardKey(p), JSON.stringify(draft))) toast("This device has no room for the unsaved board. Save now.");
      mark();
    };
    const onChange = () => { clearTimeout(timer); timer = setTimeout(flush, 400); };
    btn.addEventListener("click", async () => {
      flush();
      if (!draft || busy) return;
      busy = true;
      mark();
      try {
        const base = draft.base === S.files.get(p).sha ? saved : dec.decode(await bytesOf(draft.base));
        const res = await Save.saveBoard(S.gh, p, base, draft.text);
        try { localStorage.removeItem(boardKey(p)); } catch (e) { /* the draft stays: the next save merges it again */ }
        draft = null;
        if (res.head) await loadTree(res.head);
        toast("Saved the board" + (res.head ? " (" + res.head.commit.slice(0, 7) + ")." : "."));
        if (S.path === p) open(p);
      } catch (err) {
        toast("Not saved: " + err.message);
      } finally {
        busy = false;
        mark();
      }
    });
    const root = ReactDOM.createRoot(holder);
    root.render(React.createElement(X.Excalidraw, {
      theme: "dark",
      initialData: { elements: scene.elements, appState: Object.assign({}, scene.appState, { collaborators: new Map() }), files: scene.files, scrollToContent: true },
      excalidrawAPI: (a) => {
        api = a;
        setTimeout(() => { if (api && first === null) first = last = snapshot(); }, 300);
      },
      onChange,
      UIOptions: { canvasActions: { loadScene: false, saveToActiveFile: false, export: { saveFileToDisk: true } } }
    }));
    S.cleanup = () => {
      clearTimeout(timer);
      flush();
      root.unmount();
      api = null;
    };
  }

  async function checkRemote() {
    if (!S.gh || !S.head || document.hidden) return;
    try {
      const head = await S.gh.head();
      if (head.commit === S.head.commit) return;
      const p = S.path;
      const sha = (x) => [tableOf(x)].concat(["decisions", "questions", "archive"].includes(kindOf(x))
        ? ["archive.json", "claims.json", "workbench/values.js", "evidence.json"].map((file) => gameOf(x) + "/" + file) : [])
        .map((f) => (S.files.get(f) || {}).sha).join();
      const before = p ? sha(p) : null;
      const folder = p && kindOf(p) === "live" ? folderOf(p) : null;
      const shas = () => [...S.files].filter(([x]) => x.startsWith(folder)).map(([x, f]) => x + f.sha).join();
      const old = folder ? shas() : "";
      await loadTree(head);
      if (!p || S.path !== p || kindOf(p) === "board") return;
      if (sha(p) === before && !(folder && old !== shas())) return;
      if (["decisions", "questions", "archive"].includes(kindOf(p)) && S.redraw) { S.redraw(); return; }
      toast("New saves came in. The view now shows them.");
      open(p);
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
    C = Object.assign({ hidden: [], home: "README.md", title: "" }, found.cfg, { repo: found.repo });
    C.branch = new URLSearchParams(location.search).get("branch") || C.branch || (await probe.call("GET", "/repos/" + C.repo)).default_branch;
    const gh = new GitHub(token, C.repo, C.branch);
    const head = await gh.head();
    S.gh = gh;
    keep(TOKEN, token);
    keep(REPO, C.repo);
    $("#login").hidden = true;
    $("#app").hidden = false;
    $(".brand").textContent = C.title;
    document.title = C.title;
    // The project board of the team: only a GitHub address.
    const board = typeof C.project === "string" && C.project.startsWith("https://github.com/");
    $("#project").hidden = !board;
    if (board) $("#project").href = C.project;
    else $("#project").removeAttribute("href");
    lookupUser();
    loadOps();
    await loadTree(head);
    route();
  }

  // The search of the header: the rows and questions of each game, by code or words; a pick opens it.
  const search = $("#search");
  wirePick(search, allRows, [], (code) => { const input = $("input", search); input.value = ""; input.blur(); goTo(code); });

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
  $("#menu").addEventListener("click", () => document.body.classList.toggle("nav-open"));
  $("#files").addEventListener("click", (e) => {
    // A link in the row of a fold (a live folder): it opens its view and the fold; the arrow alone only folds.
    const a = e.target.closest("summary a[data-path]");
    if (!a) return;
    e.preventDefault();
    a.closest("details").open = true;
    location.hash = a.getAttribute("href");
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
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-all]");
    if (!b) return;
    e.preventDefault();
    const open = !b.getAttribute("data-open");
    foldsIn(b.getAttribute("data-all")).forEach((d) => { d.open = open; });
    syncAll();
  });
  $("#signOut").addEventListener("click", async () => {
    if (!confirm("Sign out on this device? This removes the token and the files that this device keeps. An unsaved board and unsaved decision changes stay.")) return;
    try { localStorage.removeItem(TOKEN); localStorage.removeItem(REPO); } catch (e) { return; }
    await caches.delete("design-blobs");
    location.reload();
  });
  $("#save").addEventListener("click", saveOps);
  $("#discard").addEventListener("click", () => {
    if (!S.ops.length || !confirm("Discard your " + S.ops.length + " unsaved decision change" + (S.ops.length > 1 ? "s" : "") + "?")) return;
    S.ops = [];
    keepOps();
    redrawOps(null);
  });
  window.addEventListener("hashchange", route);
  // A link to the row that the address already names gives no hashchange: show the row again.
  document.addEventListener("click", (e) => {
    const a = e.target.closest && e.target.closest("a[href^=\"#/\"]");
    if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || !a.getAttribute("href").includes("@")) return;
    if (decodeURIComponent(location.hash) !== a.getAttribute("href")) return;
    e.preventDefault();
    route();
  });
  ["wheel", "touchstart", "mousedown", "keydown"].forEach((t) => $("#main").addEventListener(t, () => { S.pin = null; }, { passive: true }));
  window.addEventListener("focus", checkRemote);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) checkRemote(); });
  window.addEventListener("pagehide", () => { if (S.cleanup) S.cleanup(); });
  setInterval(checkRemote, 60000);

  let saved = null;
  try { saved = localStorage.getItem(TOKEN); } catch (e) { saved = null; }
  const start = (token) => (token ? signIn(token).catch(showLogin) : showLogin());
  // A local run (serve.js) takes the token of the gh CLI. The public address asks for it.
  if (saved || !/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) start(saved);
  else fetch("token").then((r) => (r.ok ? r.text() : "")).then(start, () => start(""));
})();

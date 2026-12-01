(function () {
  let app = null;
  try { app = window.top !== window && window.top.DesignApp; } catch (e) { app = null; }
  if (!app) return;
  const root = new URL("files/", window.top.location.href).href;
  const rest = location.href.split(/[?#]/)[0].slice(root.length);
  const here = decodeURIComponent(rest.slice(rest.indexOf("/") + 1));
  const folder = here.slice(0, here.lastIndexOf("/") + 1);
  // The version of the source that this document shows: its data-cell-at numbers count in that source.
  let version = document.currentScript && document.currentScript.getAttribute("data-version");
  // The paint of this document (its own or that of a parent frame) calls it: each holder that can change gets its button.
  if (app.setStateLinks) document.__decLinks = links;
  if (app.decision) decorate(document);
  if (app.setStateLinks) links();
  if (app.setCellSource) textEdit();
  if (!app.tagStates.length) return;

  // <span class="dec">DEC-00012</span>: shows the status (read-only), a click opens the row in the app.
  function decorate(doc) {
    if (!doc || doc.__decDone || !doc.documentElement) return;
    doc.__decDone = true;
    const colors = { "Undecided": "#3a3f46;color:#e8e6e1", "Need Decision": "#6b3410;color:#ffc08a", "Blocked": "#5a1414;color:#f6a5a5", "Review": "#1d3a5c;color:#a9d0fa", "Proposed": "#57490c;color:#f5e08a", "Decided": "#1c4a2e;color:#aee8c0", "Removed": "transparent;color:#8a9098;text-decoration:line-through", "unknown": "transparent;color:#9aa0a8;outline:1px dashed #9aa0a8" };
    const style = doc.createElement("style");
    style.textContent = "span.dec{cursor:pointer;border-radius:4px;padding:0 5px;white-space:nowrap;font-weight:600}span.dec::after{content:\" \" attr(data-dec-status);font-weight:400;font-size:.85em}" +
      Object.keys(colors).map((s) => "span.dec[data-dec-status=\"" + s + "\"]{background:" + colors[s] + "}").join("");
    (doc.head || doc.documentElement).appendChild(style);
    const paint = () => {
      if (doc.__decLinks) doc.__decLinks();
      doc.querySelectorAll("span.dec").forEach((el) => {
        const d = app.decision(el.textContent);
        const status = d ? d.status : "unknown";
        if (el.getAttribute("data-dec-status") !== status) el.setAttribute("data-dec-status", status);
        const title = d ? d.title : "Unknown decision";
        if (el.title !== title) el.title = title;
      });
      doc.querySelectorAll("iframe").forEach((f) => {
        if (f.__decLoad) return;
        f.__decLoad = true;
        const inner = () => { try { if (f.contentDocument) decorate(f.contentDocument); } catch (e) { return; } };
        f.addEventListener("load", inner);
        inner();
      });
    };
    let timer = 0;
    new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(paint, 50); }).observe(doc.documentElement, { childList: true, subtree: true, characterData: true });
    doc.addEventListener("click", (e) => {
      const el = e.target.closest && e.target.closest("span.dec");
      if (!el) return;
      const d = app.decision(el.textContent);
      if (!d) return;
      e.preventDefault();
      e.stopPropagation();
      window.top.location.hash = d.href;
    }, true);
    paint();
  }

  // A state holder (static: data-state-at; drawn from a line of a data file: data-edit-file): a button at its end picks
  // its decision links. The button is not in any source: the app writes the source, then this shows the new codes.
  function links() {
    if (!document.__linkStyle) {
      document.__linkStyle = document.createElement("style");
      document.__linkStyle.textContent = "button.dec-links{position:relative;display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;margin:0 0 0 4px;padding:0;border:0;border-radius:4px;background:none;color:#9aa0a8;font:inherit;line-height:1;vertical-align:-4px;cursor:pointer}" +
        "span.dec-tail{white-space:nowrap}button.dec-links:hover,button.dec-links:focus-visible{color:#6aa7e0;background:rgba(106,167,224,.15)}button.dec-links svg{display:block;pointer-events:none}" +
        "@media (pointer:coarse){button.dec-links::after{content:\"\";position:absolute;left:-6px;top:-6px;right:-6px;bottom:-6px}}";
      (document.head || document.documentElement).appendChild(document.__linkStyle);
    }
    document.querySelectorAll(".state[data-state-at], .state[data-edit-file]").forEach((holder) => {
      if (!holder.querySelector("button.dec-links")) holder.appendChild(tail(holder, button(holder)));
    });
  }

  // The last code and the button in one unbroken piece: the button stays on the line of the last code.
  function tail(holder, b) {
    const t = document.createElement("span");
    t.className = "dec-tail";
    const last = holder.lastElementChild;
    if (last && last.matches("span.dec")) t.appendChild(last);
    t.appendChild(b);
    return t;
  }

  function button(holder) {
    const NS = "http://www.w3.org/2000/svg";
    const b = document.createElement("button");
    b.type = "button";
    b.className = "dec-links";
    b.title = "Decision links";
    b.setAttribute("aria-label", "Decision links");
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("width", "16");
    svg.setAttribute("height", "16");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.5");
    svg.setAttribute("stroke-linecap", "round");
    ["M3.5 2.75h9v11.5h-9z", "M6 1.25v3M10 1.25v3", "M5.75 7.25h4.5M5.75 10.25h4.5"].forEach((d) => {
      const path = document.createElementNS(NS, "path");
      path.setAttribute("d", d);
      svg.appendChild(path);
    });
    b.appendChild(svg);
    b.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      pickLinks(holder);
    });
    return b;
  }

  // Edit text (a switch of the app): a click on a static cell or heading (data-cell-at) edits its source; on a text
  // drawn from one field of a data line (data-edit-field), that field as plain text. A state holder in it stays.
  function textEdit() {
    const SCROLL = "design.scroll." + here;
    // After the reload of an edit: the edited cell comes back to its place in the window.
    let mark = null;
    try { mark = JSON.parse(sessionStorage.getItem(SCROLL)); sessionStorage.removeItem(SCROLL); } catch (e) { mark = null; }
    if (mark) {
      const back = () => {
        const el = document.querySelector("[data-cell-at=\"" + Number(mark.n) + "\"]");
        if (el) window.scrollTo(0, window.scrollY + el.getBoundingClientRect().top - Number(mark.top));
      };
      // Again a moment later: the scripts of a page can still draw above it after the load.
      const twice = () => { back(); setTimeout(back, 300); };
      if (document.readyState === "complete") twice(); else window.addEventListener("load", twice);
    }
    const style = document.createElement("style");
    style.textContent = ".dec-edit-on [data-cell-at],.dec-edit-on [data-edit-field]{outline:1px dashed rgba(154,160,168,.6);outline-offset:-3px;cursor:text}" +
      ".cell-edit{position:relative;z-index:1000;display:block;margin:2px 0;font-weight:400}.cell-edit textarea{display:block;width:100%;min-width:12em;box-sizing:border-box;margin:0;padding:4px 6px;font:13px/1.4 Consolas,\"Cascadia Mono\",monospace;color:#e8e6e1;background:#17191c;border:1px solid #6aa7e0;border-radius:3px;resize:vertical}" +
      ".cell-edit .cell-edit-row{display:flex;gap:6px;margin-top:4px}.cell-edit button{font:14px/1.2 system-ui,-apple-system,\"Segoe UI\",sans-serif;padding:5px 12px;color:#e8e6e1;background:#2a2e34;border:1px solid #4a4f57;border-radius:4px;cursor:pointer}" +
      ".cell-edit button.cell-apply{background:#2f6b4a;border-color:#3d8a5f}@media (pointer:coarse){.cell-edit textarea{font-size:16px}.cell-edit button{min-height:36px}}";
    (document.head || document.documentElement).appendChild(style);
    let open = null, seq = 0;

    function cancel() {
      if (!open) return;
      const o = open;
      open = null;
      o.box.remove();
      o.el.insertBefore(o.moved, o.keep);
    }
    const sync = () => {
      document.documentElement.classList.toggle("dec-edit-on", !!app.editText);
      if (!app.editText) cancel();
    };
    window.top.addEventListener("design-edittext", sync);
    window.addEventListener("pagehide", () => window.top.removeEventListener("design-edittext", sync));
    sync();

    async function edit(el) {
      cancel();
      const token = ++seq;
      const cell = el.hasAttribute("data-cell-at");
      const n = Number(el.getAttribute("data-cell-at"));
      const p = cell ? here : folder + el.getAttribute("data-edit-file");
      const key = el.getAttribute("data-edit-line"), field = el.getAttribute("data-edit-field");
      let before;
      try { before = cell ? await app.cellSource(p, n, version) : await app.lineField(p, key, field); } catch (err) { alert(err.message); return; }
      if (token !== seq || !app.editText) return;
      const height = el.getBoundingClientRect().height, top = el.getBoundingClientRect().top;
      const box = document.createElement("div");
      box.className = "cell-edit";
      const ta = document.createElement("textarea");
      ta.value = before;
      ta.spellcheck = false;
      ta.setAttribute("aria-label", cell ? "Source of the text" : "Text");
      ta.style.height = Math.max(height, 60) + "px";
      const row = document.createElement("div");
      row.className = "cell-edit-row";
      const ok = document.createElement("button");
      ok.type = "button";
      ok.className = "cell-apply";
      ok.textContent = "Apply";
      const no = document.createElement("button");
      no.type = "button";
      no.textContent = "Cancel";
      row.appendChild(ok);
      row.appendChild(no);
      box.appendChild(ta);
      box.appendChild(row);
      const keep = el.querySelector(":scope > .state");
      const moved = document.createDocumentFragment();
      [].slice.call(el.childNodes).forEach((c) => { if (c !== keep) moved.appendChild(c); });
      el.insertBefore(box, keep);
      open = { el, box, moved, keep };
      const apply = () => {
        const after = ta.value;
        if (after === before) { cancel(); return; }
        ok.disabled = no.disabled = true;
        const done = cell ? app.setCellSource(p, n, before, after, version) : app.setLineField(p, key, field, before, after);
        done.then(() => {
          // A cell: the page loads again (the index attributes after it and the decorations follow the new source).
          if (cell) {
            try {
              sessionStorage.setItem(SCROLL, JSON.stringify({ n, top }));
              history.scrollRestoration = "manual";
            } catch (e) { /* the page opens at its top */ }
            location.reload();
            return;
          }
          if (open && open.box === box) open = null;
          box.remove();
          el.textContent = after;
          if (keep) el.appendChild(keep);
          el.dispatchEvent(new CustomEvent("decfield", { bubbles: true, detail: { field, value: after } }));
        }).catch((err) => {
          ok.disabled = no.disabled = false;
          alert(err.message);
        });
      };
      ok.addEventListener("click", apply);
      no.addEventListener("click", cancel);
      ta.addEventListener("keydown", (e) => {
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel(); }
        else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); apply(); }
      });
      ta.focus();
    }

    window.addEventListener("click", (e) => {
      if (!app.editText || !e.target.closest) return;
      if (open && open.box.contains(e.target)) {
        if (e.target.closest("a")) e.preventDefault();
        return;
      }
      if (e.target.closest(".state")) return;
      const el = e.target.closest("[data-cell-at], [data-edit-field]");
      if (!el) return;
      e.preventDefault();
      e.stopPropagation();
      if (!open || open.el !== el) edit(el);
    }, true);
  }

  function codesOf(holder) {
    return [].map.call(holder.querySelectorAll("span.dec"), (s) => s.textContent.trim());
  }

  function pickLinks(holder) {
    const now = codesOf(holder);
    app.pickDecisions({ title: "Decision links", chosen: now, multiple: true }).then((codes) => {
      if (!codes || codes.join(" ") === now.join(" ")) return null;
      const done = holder.hasAttribute("data-state-at")
        ? app.setStateLinks(here, Number(holder.getAttribute("data-state-at")), codes)
        : app.setLineLinks(folder + holder.getAttribute("data-edit-file"), holder.getAttribute("data-edit-line"), codes);
      return done.then((v) => {
        if (holder.hasAttribute("data-state-at") && v.from === version) version = v.to;
        const b = holder.querySelector("button.dec-links");
        holder.textContent = "";
        codes.forEach((code, i) => {
          if (i) holder.appendChild(document.createTextNode(" "));
          const s = document.createElement("span");
          s.className = "dec";
          s.textContent = code;
          holder.appendChild(s);
        });
        holder.appendChild(tail(holder, b));
        holder.dispatchEvent(new CustomEvent("declinks", { bubbles: true, detail: { codes: codes.slice() } }));
      });
    }).catch((err) => alert(err.message));
  }

  const style = document.createElement("style");
  style.textContent = ".tag[data-at],.tag[data-edit-file]{cursor:pointer}.tag[data-at]:hover,.tag[data-edit-file]:hover{outline:2px solid #6aa7e0;outline-offset:1px}" +
    ".tag-pick{position:absolute;z-index:100;display:flex;flex-direction:column;gap:6px;padding:8px;background:#202328;border:1px solid #3a3f46;border-radius:6px;box-shadow:0 6px 24px rgba(0,0,0,.5)}" +
    ".tag-pick .tag{cursor:pointer}.tag-pick .tag.on{outline:2px solid #6aa7e0;outline-offset:1px}";
  document.head.appendChild(style);

  let pick = null;
  function close() { if (pick) { pick.remove(); pick = null; } }

  function stateOf(el) {
    return app.tagStates.find((s) => el.classList.contains(s)) || "";
  }

  function choose(el, to) {
    const from = stateOf(el);
    close();
    if (to === from) return;
    const done = el.hasAttribute("data-at")
      ? app.editTag(here, Number(el.getAttribute("data-at")), from, to)
      : app.editState(folder + el.getAttribute("data-edit-file"), el.getAttribute("data-edit-line"), from, to);
    done.then((v) => {
      if (el.hasAttribute("data-at") && v.from === version) version = v.to;
      el.classList.remove(from);
      el.classList.add(to);
    }).catch((err) => alert(err.message));
  }

  document.addEventListener("click", (e) => {
    const item = e.target.closest && e.target.closest(".tag-pick .tag");
    if (item) { e.preventDefault(); choose(pick.owner, item.getAttribute("data-state")); return; }
    const el = e.target.closest && e.target.closest(".tag[data-at], .tag[data-edit-file]");
    if (!el) { close(); return; }
    e.preventDefault();
    e.stopPropagation();
    close();
    pick = document.createElement("div");
    pick.className = "tag-pick";
    pick.owner = el;
    const now = stateOf(el);
    app.tagStates.forEach((s) => {
      const t = document.createElement("span");
      t.className = "tag " + s + (s === now ? " on" : "");
      t.setAttribute("data-state", s);
      pick.appendChild(t);
    });
    document.body.appendChild(pick);
    const r = el.getBoundingClientRect();
    pick.style.left = Math.max(8, Math.min(r.left + window.scrollX, window.scrollX + document.documentElement.clientWidth - pick.offsetWidth - 8)) + "px";
    pick.style.top = (r.bottom + window.scrollY + 4) + "px";
  }, true);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
})();

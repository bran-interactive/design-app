(function () {
  let app = null;
  try { app = window.top !== window && window.top.DesignApp; } catch (e) { app = null; }
  if (app && app.decision) decorate(document);
  if (!app || !app.tagStates.length) return;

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
  const root = new URL("files/", window.top.location.href).href;
  const here = decodeURIComponent(location.href.split(/[?#]/)[0].slice(root.length));
  const folder = here.slice(0, here.lastIndexOf("/") + 1);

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
    done.then(() => {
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

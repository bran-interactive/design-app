(function () {
  let app = null;
  try { app = window.top !== window && window.top.DesignApp; } catch (e) { app = null; }
  if (!app || !app.tagStates.length) return;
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

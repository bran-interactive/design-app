// A live page of the repo (a workbench, a prototype) as one document for a sandboxed frame: its scripts and styles
// go in the page, and the page gets the other files of its folder from memory. Pure: the app and the tests load it.
(function (root) {
  // No name from outside this function: each built page carries its source, to build the pages of its own frames.
  function runtime() {
    const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
    const SCRIPT_END = "<" + "/script>";

    function resolve(base, rel) {
      let u;
      try { u = new URL(rel, "https://repo.invalid/" + base); } catch (e) { return null; }
      return u.origin === "https://repo.invalid" ? decodeURIComponent(u.pathname.slice(1)) : null;
    }
    function fileOf(cfg, rel) {
      const p = resolve(cfg.path, String(rel).split("#")[0]);
      return p !== null && has(cfg.files, p) ? p : null;
    }
    function attr(s) { return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;"); }
    function json(v) { return JSON.stringify(v).replace(/</g, "\\u003c"); }

    // cfg: { path, files: { path: text }, decs: { code: [status, title] }, hash, nested }. Returns the HTML of cfg.path.
    function build(cfg) {
      const child = (rel) => {
        const p = fileOf(cfg, rel), cut = String(rel).indexOf("#");
        return p && /\.html?$/i.test(p) ? build(Object.assign({}, cfg, { path: p, hash: cut < 0 ? "" : String(rel).slice(cut + 1), nested: true })) : null;
      };
      let html = cfg.files[cfg.path]
        .replace(/<script\b([^>]*?)\ssrc\s*=\s*(["'])([^"']*)\2([^>]*)>\s*<\/script>/gi, (m, a, q, src, b) => {
          const p = fileOf(cfg, src);
          return p ? "<script" + a + b + ">" + cfg.files[p].replace(/<\/script/gi, "<\\/script") + SCRIPT_END : m;
        })
        .replace(/<link\b[^>]*>/gi, (m) => {
          const href = /\bhref\s*=\s*(["'])([^"']*)\1/i.exec(m);
          const p = /\brel\s*=\s*["']?stylesheet/i.test(m) && href && fileOf(cfg, href[2]);
          return p ? "<style>" + cfg.files[p].replace(/<\/style/gi, "<\\/style") + "</style>" : m;
        })
        .replace(/<iframe\b([^>]*?)\ssrc\s*=\s*(["'])([^"']*)\2/gi, (m, a, q, src) => {
          const doc = child(src);
          return doc === null ? m : "<iframe" + a + " srcdoc=\"" + attr(doc) + "\"";
        });
      // A nested page is about:srcdoc: "#x" stays in it; without the base it would load the app page there.
      const head = (cfg.nested ? "<base href=\"about:srcdoc\">" : "") + "<script>(" + runtime.toString() + ")().start(" + json(cfg) + ")" + SCRIPT_END;
      const at = /<head\b[^>]*>/i.exec(html) || /<!doctype[^>]*>/i.exec(html);
      return at ? html.slice(0, at.index + at[0].length) + head + html.slice(at.index + at[0].length) : head + html;
    }

    // In the frame, before the scripts of the page: fetch and frames of the folder from memory, and the decision chips.
    function start(cfg) {
      const fetchOut = window.fetch;
      window.fetch = function (input) {
        const p = typeof input === "string" ? fileOf(cfg, input) : null;
        if (p) return Promise.resolve(new Response(cfg.files[p]));
        return fetchOut.apply(this, arguments);
      };
      const src = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "src");
      Object.defineProperty(HTMLIFrameElement.prototype, "src", {
        configurable: true,
        get: src.get,
        set(v) {
          const p = fileOf(cfg, v), cut = String(v).indexOf("#");
          if (p && /\.html?$/i.test(p)) this.srcdoc = build(Object.assign({}, cfg, { path: p, hash: cut < 0 ? "" : String(v).slice(cut + 1), nested: true }));
          else src.set.call(this, v);
        }
      });
      if (cfg.hash) window.addEventListener("load", () => { location.hash = cfg.hash; });
      const colors = { "Undecided": "#3a3f46;color:#e8e6e1", "Blocked": "#5a1414;color:#f6a5a5", "Review": "#1d3a5c;color:#a9d0fa", "Decided": "#1c4a2e;color:#aee8c0", "Removed": "transparent;color:#8a9098;text-decoration:line-through", "Open": "#6b3410;color:#ffc08a", "Answered": "transparent;color:#aee8c0;outline:1px solid #2f6b47", "Dropped": "transparent;color:#8a9098;text-decoration:line-through", "unknown": "transparent;color:#9aa0a8;outline:1px dashed #9aa0a8" };
      const paint = () => {
        document.querySelectorAll("span.dec").forEach((el) => {
          const d = cfg.decs[el.textContent.trim()];
          const status = d ? d[0] : "unknown", title = d ? d[1] : "Unknown decision";
          if (el.getAttribute("data-dec-status") !== status) el.setAttribute("data-dec-status", status);
          if (el.title !== title) el.title = title;
        });
      };
      document.addEventListener("DOMContentLoaded", () => {
        const style = document.createElement("style");
        style.textContent = "span.dec{cursor:pointer;border-radius:4px;padding:0 5px;white-space:nowrap;font-weight:600}span.dec::after{content:\" \" attr(data-dec-status);font-weight:400;font-size:.85em}" +
          Object.keys(colors).map((s) => "span.dec[data-dec-status=\"" + s + "\"]{background:" + colors[s] + "}").join("");
        document.head.appendChild(style);
        let timer = 0;
        new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(paint, 50); }).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
        paint();
      });
      // A chip opens its row in the app: the app checks the message and changes only its own hash.
      document.addEventListener("click", (e) => {
        const el = e.target.closest && e.target.closest("span.dec");
        if (!el || !cfg.decs[el.textContent.trim()]) return;
        e.preventDefault();
        e.stopPropagation();
        window.top.postMessage({ dec: el.textContent.trim() }, "*");
      }, true);
    }

    return { build, start, resolve };
  }

  const api = runtime();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Frame = api;
})(this);

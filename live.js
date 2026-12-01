// Live pages: the cells of an HTML source that Edit text can change, the version of a source, and the URLs of the
// cached files. Pure: the app and the tests load it.
(function (root) {
  function scriptsOf(text) {
    const scripts = [];
    text.replace(/<script\b[\s\S]*?<\/script>/gi, (m, at) => { scripts.push([at, at + m.length]); return m; });
    return scripts;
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

  // The n-th cell of the source, only when the source is the version that the frame shows.
  function cellAt(text, n, version) {
    return versionOf(text) === version ? cellPart(text, n) : null;
  }

  // The source with the editable part of the n-th cell changed from before to after, or null when the source is not
  // the version of the frame or the cell does not hold before.
  function setCell(text, n, before, after, version) {
    const c = cellAt(text, n, version);
    if (!c || c.text !== before) return null;
    return text.slice(0, c.at) + after + text.slice(c.at + before.length);
  }

  // The URL of a file of the repo: the repo and the branch are one folder, so tabs on other branches share the cache,
  // not its entries.
  function fileUrl(base, repo, branch, p) {
    return new URL("files/" + encodeURIComponent(repo + "@" + branch) + "/" + p.split("/").map(encodeURIComponent).join("/"), base).href;
  }

  // The path in the repo of a file URL; root: the URL of files/.
  function pathOfFile(root, href) {
    const rest = href.split(/[?#]/)[0].slice(root.length);
    return decodeURIComponent(rest.slice(rest.indexOf("/") + 1));
  }

  // The cached URLs under the folder URL that are not a file of the folder now.
  function staleEntries(urls, keep, under) {
    const now = new Set(keep);
    return urls.filter((u) => u.startsWith(under) && !now.has(u));
  }

  const api = { scriptsOf, cellsOf, CELL_BREAKERS, cellPart, versionOf, cellAt, setCell, fileUrl, pathOfFile, staleEntries };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Live = api;
})(this);

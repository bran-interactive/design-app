(function (root) {
  const STATUSES = ["Undecided", "Proposed", "Need Decision", "Review", "Blocked", "Decided", "Removed"];
  const ORDER = ["Undecided", "Need Decision", "Blocked", "Review", "Proposed", "Decided", "Removed"];
  const ATTENTION = ["Undecided", "Need Decision", "Blocked", "Review", "Proposed"];
  const FIELDS = ["code", "title", "description", "area", "topic", "status", "at", "by", "replaces", "blockedBy", "review", "reason", "codeState", "issues"];
  const TEXTS = ["code", "title", "description", "area", "topic", "status", "at", "by", "review", "reason", "codeState"];
  const LISTS = ["replaces", "blockedBy", "issues"];
  const ONE = /^DEC-\d{5}$/;
  const NEEDS = { Review: "review", Blocked: "blockedBy", Removed: "reason" };

  function fail(message) { throw new Error(message); }
  function isObj(v) { return !!v && typeof v === "object" && !Array.isArray(v); }
  function codeNum(code) { return ONE.test(code) ? Number(code.slice(4)) : 0; }
  function formatCode(n) { return "DEC-" + String(n).padStart(5, "0"); }
  function codesIn(text) { return [...new Set(String(text || "").match(/DEC-\d{5}/g) || [])]; }
  function statusClass(status) { return "st-" + String(status || "").toLowerCase().replace(/\s+/g, "-"); }

  // A row the app can use: an object with a code and the known fields of the right type (or absent).
  function readable(r) {
    return isObj(r) && typeof r.code === "string" && ONE.test(r.code) &&
      TEXTS.every((k) => r[k] === undefined || r[k] === null || typeof r[k] === "string") &&
      LISTS.every((k) => r[k] === undefined || r[k] === null || Array.isArray(r[k]));
  }
  // A copy for display and checks. What the file holds stays as it is.
  function view(r) {
    const row = Object.assign({}, r);
    TEXTS.forEach((k) => { row[k] = typeof r[k] === "string" ? r[k] : ""; });
    LISTS.forEach((k) => { row[k] = Array.isArray(r[k]) ? r[k].slice() : []; });
    row.replaces = row.replaces.map(String);
    row.blockedBy = row.blockedBy.map(String);
    if (!row.codeState) row.codeState = "not checked";
    return row;
  }
  function views(data) { return data.rows.filter(readable).map(view); }
  function unreadable(data) { return data.rows.filter((r) => !readable(r)); }
  function areaList(data) {
    return data.areas.filter(isObj).map((a) => ({ name: typeof a.name === "string" ? a.name : "", topics: Array.isArray(a.topics) ? a.topics.filter((t) => typeof t === "string") : [] }));
  }
  function allCodes(data) { return data.rows.filter((r) => isObj(r) && ONE.test(r.code)).map((r) => r.code); }

  // Keeps every value of the file as it is; only the top level must be an object with lists for areas and rows.
  function parse(text) {
    const raw = text && text.trim() ? JSON.parse(text) : {};
    if (!isObj(raw)) fail("The decisions file is not a JSON object.");
    if (raw.areas !== undefined && !Array.isArray(raw.areas)) fail("\"areas\" is not a list.");
    if (raw.rows !== undefined && !Array.isArray(raw.rows)) fail("\"rows\" is not a list.");
    return Object.assign({}, raw, { codeRepo: raw.codeRepo === undefined ? "" : raw.codeRepo, areas: (raw.areas || []).slice(), rows: (raw.rows || []).slice() });
  }

  function ordered(obj, keys) {
    const out = {};
    keys.forEach((k) => { if (k in obj) out[k] = obj[k]; });
    Object.keys(obj).forEach((k) => { if (!(k in out)) out[k] = obj[k]; });
    return out;
  }
  function list(lines) { return lines.length ? "[\n" + lines.map((l) => "    " + l).join(",\n") + "\n  ]" : "[]"; }

  function serialize(data) {
    const parts = [
      "  \"codeRepo\": " + JSON.stringify(data.codeRepo === undefined ? "" : data.codeRepo),
      "  \"areas\": " + list((data.areas || []).map((a) => JSON.stringify(isObj(a) ? ordered(a, ["name", "topics"]) : a))),
      "  \"rows\": " + list((data.rows || []).map((r) => JSON.stringify(isObj(r) ? ordered(r, FIELDS) : r)))
    ];
    Object.keys(data).filter((k) => !["codeRepo", "areas", "rows"].includes(k)).forEach((k) => parts.push("  " + JSON.stringify(k) + ": " + JSON.stringify(data[k])));
    return "{\n" + parts.join(",\n") + "\n}\n";
  }

  function stamp(date) {
    const v = {};
    new Intl.DateTimeFormat("en-GB", { timeZone: "Pacific/Auckland", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(date || new Date()).forEach((p) => { v[p.type] = p.value; });
    return v.year + "-" + v.month + "-" + v.day + " " + v.hour + ":" + v.minute;
  }

  function maxCode(datas) {
    let n = 0;
    datas.forEach((d) => allCodes(d).forEach((c) => { n = Math.max(n, codeNum(c)); }));
    return n;
  }
  function nextCode(datas) { return formatCode(maxCode(datas) + 1); }

  // The row object of the file (readable rows only).
  function find(data, code) { return data.rows.find((r) => readable(r) && r.code === code) || null; }

  function cleanCodes(value, label) {
    const codes = (Array.isArray(value) ? value : []).map((c) => String(c).trim()).filter(Boolean);
    codes.forEach((c) => { if (!ONE.test(c)) fail(label + ": " + c + " is not a code like DEC-00012."); });
    return [...new Set(codes)];
  }

  function checkReplaces(data, code, codes) {
    codes.forEach((c) => {
      if (c === code) fail(code + " cannot replace itself.");
      if (!find(data, c)) fail(c + " is not a row of this table.");
    });
  }
  function checkBlockers(code, codes, exists) {
    codes.forEach((c) => {
      if (c === code) fail(code + " cannot block itself.");
      if (!exists(c)) fail(c + " is not a row of a decisions table.");
    });
  }

  function ensureArea(data, area, topic) {
    const a = data.areas.find((x) => isObj(x) && x.name === area);
    if (!a) { data.areas.push({ name: area, topics: topic ? [topic] : [] }); return; }
    if (a.topics === undefined) a.topics = [];
    if (topic && Array.isArray(a.topics) && !a.topics.includes(topic)) a.topics.push(topic);
  }

  // True when the area is listed with no topics: its rows have an empty topic.
  function flatArea(data, area) {
    const a = areaList(data).find((x) => x.name === area);
    return !!a && !a.topics.length;
  }

  function targets(row) {
    if (row.status === "Removed") return [];
    if (row.status === "Decided") return ["Removed"];
    return STATUSES.filter((s) => s !== row.status);
  }
  function needs(status) { return NEEDS[status] || null; }

  // Validates op against data and applies it. Throws (and changes nothing) when a rule forbids it.
  // opts.exists(code): true when the code is a row in another decisions file. opts.taken(code): same, for new codes.
  function apply(data, op, opts) {
    const o = opts || {};
    const exists = (c) => !!find(data, c) || !!(o.exists && o.exists(c));
    if (op.op === "add") {
      if (!ONE.test(op.code)) fail("The new code " + op.code + " is not valid.");
      if (allCodes(data).includes(op.code) || (o.taken && o.taken(op.code))) fail(op.code + " is used already.");
      const title = String(op.title || "").trim();
      const len = [...title].length;
      if (len < 1 || len > 60) fail("The title needs 1 to 60 characters.");
      const area = String(op.area || "").trim(), topic = String(op.topic || "").trim();
      if (!area || (!topic && !flatArea(data, area))) fail("Give an area and a topic.");
      const replaces = cleanCodes(op.replaces, "Replaces");
      checkReplaces(data, op.code, replaces);
      ensureArea(data, area, topic);
      data.rows.push({ code: op.code, title, description: String(op.description || ""), area, topic, status: "Undecided", at: op.at, by: op.by, replaces, blockedBy: [], review: "", reason: "", codeState: "not checked", issues: [] });
      return;
    }
    const raw = find(data, op.code);
    if (!raw) fail(allCodes(data).includes(op.code) ? op.code + " is an unreadable row. It does not change in the app." : op.code + " is not a row of this table.");
    const row = view(raw);
    if (row.status === "Removed") fail(op.code + " is Removed. A Removed row does not change.");
    if (op.op === "status") {
      if (!STATUSES.includes(op.to)) fail(op.to + " is not a status.");
      if (row.status === op.to) fail(op.code + " is " + op.to + " already.");
      if (!targets(row).includes(op.to)) fail(op.code + " is Decided. Only a change to Removed is possible.");
      const set = {};
      if (op.review !== undefined) set.review = String(op.review).trim();
      if (op.blockedBy !== undefined) set.blockedBy = cleanCodes(op.blockedBy, "Blocked by");
      if (op.reason !== undefined) set.reason = String(op.reason).trim();
      const next = Object.assign({}, row, set);
      if (op.to === "Review" && !next.review) fail("Review needs a review link.");
      if (op.to === "Blocked") {
        if (!next.blockedBy.length) fail("Blocked needs a blocking row.");
        checkBlockers(row.code, next.blockedBy, exists);
      }
      if (op.to === "Removed" && !next.reason) fail("Removed needs a reason.");
      Object.assign(raw, set, { status: op.to, at: op.at, by: op.by });
      if (op.to === "Decided") {
        row.replaces.forEach((c) => {
          const t = find(data, c);
          if (t && t.status !== "Removed") Object.assign(t, { status: "Removed", reason: "replaced by " + row.code, at: op.at, by: op.by });
        });
      }
      return;
    }
    if (op.op === "links") {
      const set = {};
      if (op.replaces !== undefined) {
        if (row.status === "Decided") fail(op.code + " is Decided. Its replaces list does not change.");
        set.replaces = cleanCodes(op.replaces, "Replaces");
        checkReplaces(data, row.code, set.replaces);
      }
      if (op.blockedBy !== undefined) {
        set.blockedBy = cleanCodes(op.blockedBy, "Blocked by");
        checkBlockers(row.code, set.blockedBy, exists);
        if (row.status === "Blocked" && !set.blockedBy.length) fail(op.code + " is Blocked: keep a blocking row that exists.");
      }
      if (op.review !== undefined) {
        set.review = String(op.review).trim();
        if (row.status === "Review" && !set.review) fail(op.code + " is in Review: keep a review link.");
      }
      Object.assign(raw, set);
      return;
    }
    if (op.op === "move") {
      const area = String(op.area || "").trim(), topic = String(op.topic || "").trim();
      if (!area || (!topic && !flatArea(data, area))) fail("Give an area and a topic.");
      ensureArea(data, area, topic);
      Object.assign(raw, { area, topic });
      return;
    }
    fail("Unknown change " + op.op + ".");
  }

  function replay(text, ops, opts) {
    const data = parse(text);
    const kept = [], dropped = [];
    ops.forEach((op) => {
      try { apply(data, op, opts); kept.push(op); } catch (err) { dropped.push({ op, error: err.message }); }
    });
    return { data, text: serialize(data), ops: kept, dropped };
  }

  // The verdict on a save whose answer was lost. mark = { sha, parent, files: { path: ops sent } }: the commit of the
  // save, its parent and the ops drafts it carried. head = the sha of the branch now, or an Error when the read failed.
  // compare = the status of GitHub's compare of mark.sha...head ("ahead", "identical", "behind", "diverged"), or an Error,
  // or undefined when not asked. ops = { path: ops of the draft now }.
  // landed: the commit is in the history of head; a draft that starts with the ops sent loses them, later ops stay; a draft
  // that does not start with them (discarded, rebuilt) keeps every op. resend: the branch is still at the parent: move it to
  // the same commit again. not landed: every op stays. undecided: a read failed, or the head read is older than a ref the app
  // saw (behind: the branch only moves forward); nothing changes.
  function settle(mark, head, compare, ops) {
    let verdict;
    if (typeof head !== "string") verdict = "undecided";
    else if (head === mark.sha) verdict = "landed";
    else if (head === mark.parent) verdict = "resend";
    else if (compare === "ahead" || compare === "identical") verdict = "landed";
    else if (compare === "diverged") verdict = "not landed";
    else verdict = "undecided";
    const sentFirst = (sent, now) => Array.isArray(sent) && JSON.stringify(now.slice(0, sent.length)) === JSON.stringify(sent);
    const out = {};
    Object.keys(ops).forEach((p) => { out[p] = verdict === "landed" && sentFirst(mark.files[p], ops[p]) ? ops[p].slice(mark.files[p].length) : ops[p]; });
    return { verdict, ops: out };
  }

  // A code in a text: DEC- and 5 digits, not inside a longer word, number or hyphenated name.
  const CODE_IN_TEXT = /(^|[^A-Za-z0-9-])(DEC-\d{5})(?!\d)/g;
  function swapCodes(text, fn) { return String(text).replace(CODE_IN_TEXT, (m, pre, c) => pre + fn(c)); }
  function renumberText(text, map) { return swapCodes(text, (c) => map[c] || c); }

  function mapOps(ops, map) {
    const swap = (s) => swapCodes(s, map);
    return ops.map((op) => {
      const out = Object.assign({}, op, { code: map(op.code) });
      if (Array.isArray(op.replaces)) out.replaces = op.replaces.map(map);
      if (Array.isArray(op.blockedBy)) out.blockedBy = op.blockedBy.map(map);
      if (op.op === "add" && op.description) out.description = swap(op.description);
      if (op.reason !== undefined) out.reason = swap(op.reason);
      if (op.review !== undefined) out.review = swap(op.review);
      return out;
    });
  }

  // Re-applies the ops of all decisions drafts on fresh texts, with one code sequence for all files.
  // items: [{ path, text, ops }]: text = the text the ops go on (the fresh saved file); ops = null for a file with no
  // ops draft (its text then only gives taken codes). Every op given is applied; the ops of a save that went in are
  // dropped before (see settle). opts.taken(code) and opts.max: codes outside the items.
  // New rows keep their codes when free and above every saved code; else they get new codes above all.
  function rebaseAll(items, opts) {
    const o = opts || {};
    const parsed = items.map((it) => { try { return { data: parse(it.text) }; } catch (err) { return { error: err.message }; } });
    const fileCodes = items.map((it, i) => parsed[i].data ? allCodes(parsed[i].data) : codesIn(it.text).concat((it.ops || []).filter((op) => op.op === "add").map((op) => op.code)));
    const saved = new Set([].concat(...fileCodes));
    let max = o.max || 0;
    saved.forEach((c) => { max = Math.max(max, codeNum(c)); });
    const live = items.map((it, i) => it.ops && parsed[i].data ? it.ops : null);
    const kept = new Set(), redo = [];
    items.forEach((it, i) => {
      if (!live[i]) return;
      live[i].forEach((op) => {
        if (op.op !== "add") return;
        const free = codeNum(op.code) > max && !saved.has(op.code) && !kept.has(op.code) && !(o.taken && o.taken(op.code));
        if (free) kept.add(op.code); else redo.push([i, op.code]);
      });
    });
    let n = Math.max(max, ...[...kept].map(codeNum));
    const local = items.map(() => ({})), renumbered = {};
    redo.forEach(([i, c]) => {
      if (local[i][c]) return;
      local[i][c] = formatCode(++n);
      if (!kept.has(c) && !renumbered[c]) renumbered[c] = local[i][c];
    });
    const pending = items.map((it, i) => live[i] ? live[i].filter((op) => op.op === "add").map((op) => local[i][op.code] || op.code) : []);
    const files = [];
    items.forEach((it, i) => {
      if (!it.ops) return;
      if (!live[i]) { files.push({ path: it.path, error: parsed[i].error }); return; }
      const mine = new Set(pending[i]);
      const map = (c) => local[i][c] || (mine.has(c) ? c : renumbered[c] || c);
      const other = (c) => items.some((x, j) => j !== i && (fileCodes[j].includes(c) || pending[j].includes(c)));
      const res = replay(it.text, mapOps(live[i], map), {
        exists: (c) => other(c) || !!(o.exists && o.exists(c)),
        taken: (c) => other(c) || !!(o.taken && o.taken(c))
      });
      res.path = it.path;
      res.renumbered = local[i];
      files.push(res);
    });
    return { files, renumbered };
  }

  // One file: re-applies ops on a fresh remote text. opts.taken(code), opts.exists(code) and opts.max: the other decisions files.
  function rebase(text, ops, opts) {
    const o = opts || {};
    const res = rebaseAll([{ path: "", text, ops }], o).files[0];
    if (res.error) fail(res.error);
    return res;
  }

  function sortRows(rows) {
    const rank = (s) => { const i = ORDER.indexOf(s); return i < 0 ? ORDER.length : i; };
    return rows.slice().sort((a, b) => rank(a.status) - rank(b.status) || codeNum(a.code) - codeNum(b.code) || a.code.localeCompare(b.code));
  }
  function attention(rows) { return rows.filter((r) => ATTENTION.includes(r.status)).length; }

  function sections(data) {
    const areas = areaList(data), all = views(data);
    const names = areas.map((a) => a.name);
    all.forEach((r) => { if (!names.includes(r.area)) names.push(r.area); });
    return names.map((name) => {
      const area = areas.find((a) => a.name === name);
      const known = area ? area.topics : [];
      const rows = all.filter((r) => r.area === name);
      const topics = known.slice();
      rows.forEach((r) => { if (r.topic && !topics.includes(r.topic)) topics.push(r.topic); });
      if (rows.some((r) => !r.topic)) topics.push("");
      return {
        area: name,
        attention: attention(rows),
        flat: !!area && !area.topics.length && rows.every((r) => !r.topic),
        topics: topics.map((t) => ({ topic: t, rows: sortRows(rows.filter((r) => r.topic === t)) })).filter((g) => g.rows.length)
      };
    });
  }

  // The rows that match a query, best first: exact code, code match, title starts with the query, every word in the title,
  // every word in the title or the description. Digits or a (partial) code match the code only. Same class: the order of rows.
  function search(rows, query, limit) {
    const q = String(query || "").trim().toLowerCase();
    const max = limit === undefined ? rows.length : limit;
    if (!q) return rows.slice(0, max);
    const code = /^(?:dec-?)?(\d+)$/.exec(q);
    const words = q.split(/\s+/);
    const rank = (r) => {
      if (code) {
        if (codeNum(r.code) === Number(code[1])) return 0;
        return r.code.slice(4).includes(code[1]) ? 1 : -1;
      }
      const title = String(r.title || "").toLowerCase(), desc = String(r.description || "").toLowerCase();
      if (!words.every((w) => title.includes(w) || desc.includes(w))) return -1;
      if (title.startsWith(q)) return 2;
      return words.every((w) => title.includes(w)) ? 3 : 4;
    };
    return rows.map((r, i) => ({ r, i, k: rank(r) })).filter((x) => x.k >= 0)
      .sort((a, b) => a.k - b.k || a.i - b.i).slice(0, max).map((x) => x.r);
  }

  function derived(data, row) {
    const all = views(data);
    const replacedBy = all.filter((r) => r.replaces.includes(row.code)).map((r) => r.code);
    const m = /^replaced by (DEC-\d{5})/.exec(row.reason);
    if (row.status === "Removed" && m && !replacedBy.includes(m[1])) replacedBy.push(m[1]);
    return {
      replacedBy,
      blocks: all.filter((r) => r.blockedBy.includes(row.code)).map((r) => r.code),
      proposed: all.filter((r) => r.replaces.includes(row.code) && r.status !== "Decided" && r.status !== "Removed").map((r) => r.code)
    };
  }

  function opLabel(op) {
    if (op.op === "add") return "add " + op.code + " \"" + op.title + "\"";
    if (op.op === "status") return op.code + " to " + op.to;
    if (op.op === "links") return op.code + " links";
    if (op.op === "move") return op.code + " to " + op.area + " / " + op.topic;
    return op.code + " " + op.op;
  }

  function describe(ops) {
    const n = (k) => ops.filter((op) => op.op === k).length;
    const parts = [];
    const add = n("add"), st = n("status"), links = n("links"), move = n("move");
    if (add) parts.push(add + (add === 1 ? " decision added" : " decisions added"));
    if (st) parts.push(st + (st === 1 ? " status changed" : " statuses changed"));
    if (links) parts.push(links + (links === 1 ? " link change" : " link changes"));
    if (move) parts.push(move + (move === 1 ? " decision moved" : " decisions moved"));
    return parts.join(", ");
  }

  const api = { STATUSES, ORDER, ATTENTION, parse, serialize, stamp, codeNum, formatCode, codesIn, statusClass, readable, views, unreadable, areaList, allCodes, maxCode, nextCode, apply, replay, rebase, rebaseAll, settle, renumberText, targets, needs, sortRows, attention, sections, search, derived, opLabel, describe };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Decisions = api;
})(this);

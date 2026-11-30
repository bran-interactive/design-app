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
  function codeNum(code) { return ONE.test(code) ? Number(code.slice(4)) : 0; }
  function formatCode(n) { return "DEC-" + String(n).padStart(5, "0"); }
  function codesIn(text) { return [...new Set(String(text || "").match(/DEC-\d{5}/g) || [])]; }
  function statusClass(status) { return "st-" + String(status || "").toLowerCase().replace(/\s+/g, "-"); }

  function normRow(r) {
    const row = Object.assign({}, r);
    TEXTS.forEach((k) => { row[k] = row[k] === undefined || row[k] === null ? "" : String(row[k]); });
    LISTS.forEach((k) => { row[k] = Array.isArray(row[k]) ? row[k].slice() : []; });
    if (!row.codeState) row.codeState = "not checked";
    return row;
  }

  function parse(text) {
    const raw = text && text.trim() ? JSON.parse(text) : {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail("The decisions file is not a JSON object.");
    const data = Object.assign({}, raw);
    data.codeRepo = typeof raw.codeRepo === "string" ? raw.codeRepo : "";
    data.areas = (Array.isArray(raw.areas) ? raw.areas : []).filter((a) => a && typeof a === "object")
      .map((a) => Object.assign({}, a, { name: String(a.name || ""), topics: Array.isArray(a.topics) ? a.topics.map(String) : [] }));
    data.rows = (Array.isArray(raw.rows) ? raw.rows : []).filter((r) => r && typeof r === "object").map(normRow);
    return data;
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
      "  \"codeRepo\": " + JSON.stringify(data.codeRepo || ""),
      "  \"areas\": " + list((data.areas || []).map((a) => JSON.stringify(ordered(a, ["name", "topics"])))),
      "  \"rows\": " + list((data.rows || []).map((r) => JSON.stringify(ordered(r, FIELDS))))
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
    datas.forEach((d) => d.rows.forEach((r) => { n = Math.max(n, codeNum(r.code)); }));
    return n;
  }
  function nextCode(datas) { return formatCode(maxCode(datas) + 1); }

  function find(data, code) { return data.rows.find((r) => r.code === code) || null; }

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

  function ensureArea(data, area, topic) {
    let a = data.areas.find((x) => x.name === area);
    if (!a) { a = { name: area, topics: [] }; data.areas.push(a); }
    if (topic && !a.topics.includes(topic)) a.topics.push(topic);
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
      if (find(data, op.code) || (o.taken && o.taken(op.code))) fail(op.code + " is used already.");
      const title = String(op.title || "").trim();
      const len = [...title].length;
      if (len < 1 || len > 60) fail("The title needs 1 to 60 characters.");
      const area = String(op.area || "").trim(), topic = String(op.topic || "").trim();
      if (!area || !topic) fail("Give an area and a topic.");
      const replaces = cleanCodes(op.replaces, "Replaces");
      checkReplaces(data, op.code, replaces);
      ensureArea(data, area, topic);
      data.rows.push(normRow({ code: op.code, title, description: String(op.description || ""), area, topic, status: "Undecided", at: op.at, by: op.by, replaces, blockedBy: [], review: "", reason: "", codeState: "not checked", issues: [] }));
      return;
    }
    const row = find(data, op.code);
    if (!row) fail(op.code + " is not a row of this table.");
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
      if (op.to === "Blocked" && !next.blockedBy.some((c) => c !== row.code && exists(c))) fail("Blocked needs a blocking row that exists (not the row itself).");
      if (op.to === "Removed" && !next.reason) fail("Removed needs a reason.");
      Object.assign(row, set, { status: op.to, at: op.at, by: op.by });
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
        if (set.blockedBy.includes(row.code)) fail(op.code + " cannot block itself.");
        if (row.status === "Blocked" && !set.blockedBy.some(exists)) fail(op.code + " is Blocked: keep a blocking row that exists.");
      }
      if (op.review !== undefined) {
        set.review = String(op.review).trim();
        if (row.status === "Review" && !set.review) fail(op.code + " is in Review: keep a review link.");
      }
      Object.assign(row, set);
      return;
    }
    if (op.op === "move") {
      const area = String(op.area || "").trim(), topic = String(op.topic || "").trim();
      if (!area || !topic) fail("Give an area and a topic.");
      ensureArea(data, area, topic);
      Object.assign(row, { area, topic });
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

  // Re-applies ops on a fresh remote text. New rows get new codes when theirs are taken.
  // opts.taken(code) and opts.max: the codes of the other decisions files.
  function rebase(text, ops, opts) {
    const o = opts || {};
    const fresh = parse(text);
    const adds = ops.filter((op) => op.op === "add");
    const renumbered = {};
    if (adds.some((op) => find(fresh, op.code) || (o.taken && o.taken(op.code)))) {
      let n = Math.max(maxCode([fresh]), o.max || 0);
      adds.forEach((op) => { renumbered[op.code] = formatCode(++n); });
    }
    const map = (c) => renumbered[c] || c;
    const swap = (s) => String(s).replace(/DEC-\d{5}/g, map);
    const moved = ops.map((op) => {
      const out = Object.assign({}, op, { code: map(op.code) });
      if (op.replaces) out.replaces = op.replaces.map(map);
      if (op.blockedBy) out.blockedBy = op.blockedBy.map(map);
      if (op.op === "add" && op.description) out.description = swap(op.description);
      if (op.reason !== undefined) out.reason = swap(op.reason);
      return out;
    });
    const res = replay(text, moved, o);
    res.renumbered = renumbered;
    return res;
  }

  function sortRows(rows) {
    const rank = (s) => { const i = ORDER.indexOf(s); return i < 0 ? ORDER.length : i; };
    return rows.slice().sort((a, b) => rank(a.status) - rank(b.status) || codeNum(a.code) - codeNum(b.code) || a.code.localeCompare(b.code));
  }
  function attention(rows) { return rows.filter((r) => ATTENTION.includes(r.status)).length; }

  function sections(data) {
    const names = data.areas.map((a) => a.name);
    data.rows.forEach((r) => { if (!names.includes(r.area)) names.push(r.area); });
    return names.map((name) => {
      const area = data.areas.find((a) => a.name === name);
      const known = area ? area.topics : [];
      const rows = data.rows.filter((r) => r.area === name);
      const topics = known.slice();
      rows.forEach((r) => { if (r.topic && !topics.includes(r.topic)) topics.push(r.topic); });
      if (rows.some((r) => !r.topic)) topics.push("");
      return {
        area: name,
        attention: attention(rows),
        topics: topics.map((t) => ({ topic: t, rows: sortRows(rows.filter((r) => r.topic === t)) })).filter((g) => g.rows.length)
      };
    });
  }

  function derived(data, row) {
    const replacedBy = data.rows.filter((r) => r.replaces.includes(row.code)).map((r) => r.code);
    const m = /^replaced by (DEC-\d{5})/.exec(row.reason);
    if (row.status === "Removed" && m && !replacedBy.includes(m[1])) replacedBy.push(m[1]);
    return {
      replacedBy,
      blocks: data.rows.filter((r) => r.blockedBy.includes(row.code)).map((r) => r.code),
      proposed: data.rows.filter((r) => r.replaces.includes(row.code) && r.status !== "Decided" && r.status !== "Removed").map((r) => r.code)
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

  const api = { STATUSES, ORDER, ATTENTION, parse, serialize, stamp, codeNum, formatCode, codesIn, statusClass, maxCode, nextCode, apply, replay, rebase, targets, needs, sortRows, attention, sections, derived, opLabel, describe };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Decisions = api;
})(this);

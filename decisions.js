(function (root) {
  const STATUSES = ["Undecided", "Proposed", "Need Decision", "Review", "Blocked", "Decided", "Removed"];
  const ORDER = ["Undecided", "Need Decision", "Blocked", "Review", "Proposed", "Decided", "Removed"];
  const ATTENTION = ["Undecided", "Need Decision", "Blocked", "Review", "Proposed"];
  const TEXTS = ["code", "title", "description", "area", "topic", "status", "at", "by", "review", "reason", "codeState", "codeNote"];
  const LISTS = ["replaces", "blockedBy", "issues"];
  const ONE = /^DEC-\d{5}$/;
  const NEEDS = { Review: "review", Blocked: "blockedBy", Removed: "reason" };

  function fail(message) { throw new Error(message); }
  function isObj(v) { return !!v && typeof v === "object" && !Array.isArray(v); }
  function codeNum(code) { return ONE.test(code) ? Number(code.slice(4)) : 0; }
  function codesIn(text) { return [...new Set(String(text || "").match(/DEC-\d{5}/g) || [])]; }
  function statusClass(status) { return "st-" + String(status || "").toLowerCase().replace(/\s+/g, "-"); }

  // A row the app can use: an object with a code and the known fields of the right type (or absent).
  function readable(r) {
    return isObj(r) && typeof r.code === "string" && ONE.test(r.code) &&
      TEXTS.every((k) => r[k] === undefined || r[k] === null || typeof r[k] === "string") &&
      LISTS.every((k) => r[k] === undefined || r[k] === null || Array.isArray(r[k])) &&
      (r.codeScore === undefined || r.codeScore === null || typeof r.codeScore === "number");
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

  // Only the top level must be an object with lists for areas and rows.
  function parse(text) {
    const raw = text && text.trim() ? JSON.parse(text) : {};
    if (!isObj(raw)) fail("The decisions file is not a JSON object.");
    if (raw.areas !== undefined && !Array.isArray(raw.areas)) fail("\"areas\" is not a list.");
    if (raw.rows !== undefined && !Array.isArray(raw.rows)) fail("\"rows\" is not a list.");
    return Object.assign({}, raw, { codeRepo: raw.codeRepo === undefined ? "" : raw.codeRepo, areas: (raw.areas || []).slice(), rows: (raw.rows || []).slice() });
  }

  function stamp(date) {
    const v = {};
    new Intl.DateTimeFormat("en-GB", { timeZone: "Pacific/Auckland", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(date || new Date()).forEach((p) => { v[p.type] = p.value; });
    return v.year + "-" + v.month + "-" + v.day + " " + v.hour + ":" + v.minute;
  }

  function find(data, code) { return data.rows.find((r) => readable(r) && r.code === code) || null; }

  function targets(row) {
    if (row.status === "Removed") return [];
    if (row.status === "Decided") return ["Removed"];
    return STATUSES.filter((s) => s !== row.status);
  }
  function needs(status) { return NEEDS[status] || null; }

  // The members of the one JSON object on a line: { at, end } of each value by key, the separators it uses, and where
  // the object closes. Null when the line is not one object.
  function members(line) {
    const open = line.indexOf("{");
    if (open < 0) return null;
    const out = { values: {}, colon: ":", comma: ",", close: -1 };
    let i = open + 1, first = true;
    const space = () => { while (/\s/.test(line[i] || "")) i++; };
    const string = () => {
      const s = i;
      if (line[i] !== "\"") return -1;
      for (i++; i < line.length; i++) {
        if (line[i] === "\\") i++;
        else if (line[i] === "\"") { i++; return s; }
      }
      return -1;
    };
    const value = () => {
      if (line[i] === "\"") return string() < 0 ? -1 : i;
      let depth = 0;
      for (; i < line.length; i++) {
        const c = line[i];
        if (c === "\"") { if (string() < 0) return -1; i--; continue; }
        if (c === "{" || c === "[") depth++;
        else if (c === "}" || c === "]") { if (!depth) return i; depth--; }
        else if (c === "," && !depth) return i;
      }
      return -1;
    };
    for (;;) {
      const sepAt = i;
      space();
      if (line[i] === "}") { out.close = i; return out; }
      if (!first) {
        if (line[i] !== ",") return null;
        i++;
        if (Object.keys(out.values).length === 1) out.comma = line.slice(sepAt, i) + line.slice(i).match(/^\s*/)[0];
        space();
      }
      const k = string();
      if (k < 0) return null;
      const key = JSON.parse(line.slice(k, i));
      const colonAt = i;
      space();
      if (line[i] !== ":") return null;
      i++;
      space();
      if (first) out.colon = line.slice(colonAt, i);
      const at = i, end = value();
      if (end < 0) return null;
      let stop = end;
      while (stop > at && /\s/.test(line[stop - 1])) stop--;
      out.values[key] = { at, end: stop };
      i = end;
      first = false;
    }
  }

  // The line with the fields set: each known value is replaced in place, a new key goes at the end of the object.
  function setFields(line, set) {
    const m = members(line);
    if (!m) fail("A row is not one JSON object on one line.");
    const known = Object.keys(m.values).length;
    const add = Object.keys(set).filter((k) => !m.values[k])
      .map((k, n) => (n || known ? m.comma : "") + JSON.stringify(k) + m.colon + JSON.stringify(set[k])).join("");
    let out = line.slice(0, m.close) + add + line.slice(m.close);
    Object.keys(set).filter((k) => m.values[k]).sort((a, b) => m.values[b].at - m.values[a].at)
      .forEach((k) => { out = out.slice(0, m.values[k].at) + JSON.stringify(set[k]) + out.slice(m.values[k].end); });
    return out;
  }

  function rowLine(lines, code) {
    const hits = [];
    lines.forEach((l, i) => {
      const t = l.trim().replace(/,$/, "");
      if (!t.startsWith("{") || !t.includes(JSON.stringify(code))) return;
      let r;
      try { r = JSON.parse(t); } catch (e) { return; }
      if (isObj(r) && r.code === code) hits.push(i);
    });
    if (hits.length !== 1) fail(code + (hits.length ? " is on more than one line." : " is not one row on one line of the file."));
    return hits[0];
  }

  // The status change of one row, on the text of the file. op: { code, to, by, at, review | blockedBy | reason }.
  // exists(code): true when the code is a row of another decisions file. Returns { text, changed: [codes] }; only the
  // lines of the changed rows differ. Throws, and changes nothing, when a rule forbids it.
  function setStatus(text, op, exists) {
    const data = parse(text);
    const row = rowOf(data, op.code);
    if (!STATUSES.includes(op.to)) fail(op.to + " is not a status.");
    if (row.status === "Removed") fail(op.code + " is Removed. A Removed row does not change.");
    if (row.status === op.to) fail(op.code + " is " + op.to + " already.");
    if (!targets(row).includes(op.to)) fail(op.code + " is Decided. Only a change to Removed is possible.");
    const set = {};
    const need = needs(op.to);
    if (need === "blockedBy") {
      const codes = [...new Set((Array.isArray(op.blockedBy) ? op.blockedBy : []).map((c) => String(c).trim()).filter(Boolean))];
      if (!codes.length) fail("Blocked needs a blocking row.");
      codes.forEach((c) => {
        if (!ONE.test(c)) fail("Blocked by: " + c + " is not a code like DEC-00012.");
        if (c === row.code) fail(row.code + " cannot block itself.");
        if (!find(data, c) && !(exists && exists(c))) fail(c + " is not a row of a decisions table.");
      });
      set.blockedBy = codes;
    } else if (need) {
      const v = String(op[need] === undefined ? "" : op[need]).trim();
      if (!v) fail(need === "review" ? "Review needs a review link." : "Removed needs a reason.");
      set[need] = v;
    }
    const changes = [{ code: row.code, set: Object.assign(set, { status: op.to, at: op.at, by: op.by }) }];
    if (op.to === "Decided") {
      row.replaces.forEach((c) => {
        const t = find(data, c);
        if (t && t.status !== "Removed") changes.push({ code: c, set: { status: "Removed", reason: "replaced by " + row.code, at: op.at, by: op.by } });
      });
    }
    return change(text, changes);
  }

  // The replaces list of one row that is not Decided or Removed, on the text of the file. op: { code, replaces }.
  // Each code is a row of this table that is not the row itself and not Removed: the cascade of Decided acts on it.
  // Only replaces changes; at and by are of the last status change. Returns { text, changed: [codes], replaces }.
  function setReplaces(text, op) {
    const data = parse(text);
    const row = rowOf(data, op.code);
    if (row.status === "Decided" || row.status === "Removed") fail(op.code + " is " + row.status + ". Its replaces list does not change.");
    const codes = [...new Set((Array.isArray(op.replaces) ? op.replaces : []).map((c) => String(c).trim()).filter(Boolean))];
    codes.forEach((c) => {
      if (!ONE.test(c)) fail("Replaces: " + c + " is not a code like DEC-00012.");
      if (c === row.code) fail(row.code + " cannot replace itself.");
      const t = find(data, c);
      if (!t) fail(c + " is not a row of this table.");
      if (t.status === "Removed") fail(c + " is Removed already.");
    });
    if (codes.join() === row.replaces.join()) return { text, changed: [], replaces: codes };
    return Object.assign(change(text, [{ code: row.code, set: { replaces: codes } }]), { replaces: codes });
  }

  function rowOf(data, code) {
    const raw = find(data, code);
    if (!raw) fail(data.rows.some((r) => isObj(r) && r.code === code) ? code + " is an unreadable row. It does not change in the app." : code + " is not a row of this table.");
    return view(raw);
  }

  function change(text, changes) {
    const lines = text.split("\n");
    changes.forEach((c) => { const i = rowLine(lines, c.code); lines[i] = setFields(lines[i], c.set); });
    return { text: lines.join("\n"), changed: changes.map((c) => c.code) };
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

  const api = { STATUSES, parse, stamp, codeNum, codesIn, statusClass, readable, views, unreadable, setStatus, setReplaces, targets, needs, sortRows, attention, sections, search, derived };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Decisions = api;
})(this);

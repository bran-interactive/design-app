(function (root) {
  const STATUSES = ["Undecided", "Review", "Blocked", "Decided", "Removed"];
  const ORDER = ["Undecided", "Blocked", "Review", "Decided", "Removed"];
  const ATTENTION = ["Undecided", "Blocked", "Review"];
  const Q_STATUSES = ["Open", "Answered", "Dropped"];
  const TEXTS = ["code", "title", "description", "area", "topic", "status", "at", "by", "review", "reason", "codeState", "codeNote"];
  const LISTS = ["replaces", "blockedBy", "issues", "codeFiles"];
  const Q_TEXTS = ["code", "title", "description", "area", "topic", "status", "at", "by", "answer", "reason", "review"];
  const ONE = /^DEC-\d{5}$/;
  const QUE = /^QUE-\d{5}$/;
  const ANY = /^(?:DEC|QUE)-\d{5}$/;
  const AT = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;
  const NEEDS = { Review: "review", Blocked: "blockedBy", Removed: "reason", Dropped: "reason" };
  // The fields of an item of the file, in the order of a new item: text, a list of codes, a list of paths, or a score
  // (null or 0 to 10).
  const ROW_FIELDS = { code: "text", title: "text", description: "text", area: "text", topic: "text", status: "text", at: "text", by: "text", replaces: "list", blockedBy: "list", review: "text", reason: "text", codeScore: "score", codeChecked: "text", codeNote: "text", codeFiles: "paths" };
  // The code fields of a row as a Removed row has them.
  const NO_CODE = { codeScore: null, codeChecked: "", codeNote: "", codeFiles: [] };
  // A new archive file of a game: its final items.
  const ARCHIVE = "{\n  \"questions\": [],\n  \"rows\": []\n}\n";
  const Q_FIELDS = { code: "text", title: "text", description: "text", area: "text", topic: "text", status: "text", at: "text", by: "text", answer: "text", decisions: "list", reason: "text", review: "text" };

  function fail(message) { throw new Error(message); }
  function isObj(v) { return !!v && typeof v === "object" && !Array.isArray(v); }
  function codeNum(code) { return ANY.test(code) ? Number(code.slice(4)) : 0; }
  function codesIn(text) { return [...new Set(String(text || "").match(/(?:DEC|QUE)-\d{5}/g) || [])]; }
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
  // A question the app can use, as a row: a QUE- code and the known fields of the right type (or absent).
  function readableQuestion(q) {
    return isObj(q) && typeof q.code === "string" && QUE.test(q.code) &&
      Q_TEXTS.every((k) => q[k] === undefined || q[k] === null || typeof q[k] === "string") &&
      (q.decisions === undefined || q.decisions === null || Array.isArray(q.decisions));
  }
  function questionView(q) {
    const out = Object.assign({}, q);
    Q_TEXTS.forEach((k) => { out[k] = typeof q[k] === "string" ? q[k] : ""; });
    out.decisions = Array.isArray(q.decisions) ? q.decisions.map(String) : [];
    return out;
  }
  function questions(data) { return data.questions.filter(readableQuestion).map(questionView); }
  function unreadable(data) { return data.rows.filter((r) => !readable(r)).concat(data.questions.filter((q) => !readableQuestion(q))); }
  function areaList(data) {
    return data.areas.filter(isObj).map((a) => ({ name: typeof a.name === "string" ? a.name : "", topics: Array.isArray(a.topics) ? a.topics.filter((t) => typeof t === "string") : [] }));
  }

  // Only the top level must be an object with lists for areas, questions and rows.
  function parse(text) {
    const raw = text && text.trim() ? JSON.parse(text) : {};
    if (!isObj(raw)) fail("The decisions file is not a JSON object.");
    ["areas", "questions", "rows"].forEach((k) => { if (raw[k] !== undefined && !Array.isArray(raw[k])) fail("\"" + k + "\" is not a list."); });
    return Object.assign({}, raw, { codeRepo: raw.codeRepo === undefined ? "" : raw.codeRepo, areas: (raw.areas || []).slice(), questions: (raw.questions || []).slice(), rows: (raw.rows || []).slice() });
  }

  function stamp(date) {
    const v = {};
    new Intl.DateTimeFormat("en-GB", { timeZone: "Pacific/Auckland", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(date || new Date()).forEach((p) => { v[p.type] = p.value; });
    return v.year + "-" + v.month + "-" + v.day + " " + v.hour + ":" + v.minute;
  }

  function find(data, code) { return data.rows.find((r) => readable(r) && r.code === code) || null; }
  function findQuestion(data, code) { return data.questions.find((q) => readableQuestion(q) && q.code === code) || null; }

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
  // exists(code): true when the code is a row or a question of another decisions file. Returns { text, changed: [codes] };
  // only the lines of the changed rows differ. Throws, and changes nothing, when a rule forbids it.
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
      if (!codes.length) fail("Blocked needs a blocking row or question.");
      codes.forEach((c) => {
        if (!ANY.test(c)) fail("Blocked by: " + c + " is not a code like DEC-00012 or QUE-00012.");
        if (c === row.code) fail(row.code + " cannot block itself.");
        if (!find(data, c) && !findQuestion(data, c) && !(exists && exists(c))) fail(c + " is not a row or a question of a decisions table.");
      });
      set.blockedBy = codes;
    } else if (need) {
      const v = String(op[need] === undefined ? "" : op[need]).trim();
      if (!v) fail(need === "review" ? "Review needs a review link." : "Removed needs a reason.");
      set[need] = v;
    }
    const changes = [{ code: row.code, set: Object.assign(set, { status: op.to, at: op.at, by: op.by }, op.to === "Removed" ? NO_CODE : {}) }];
    if (op.to === "Decided") {
      row.replaces.forEach((c) => {
        const t = find(data, c);
        if (t && t.status !== "Removed") changes.push({ code: c, set: Object.assign({ status: "Removed", reason: "replaced by " + row.code, at: op.at, by: op.by }, NO_CODE) });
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

  function questionOf(data, code) {
    const raw = findQuestion(data, code);
    if (!raw) fail(data.questions.some((q) => isObj(q) && q.code === code) ? code + " is an unreadable question. Fix its line first." : code + " is not a question of this table.");
    return questionView(raw);
  }

  function change(text, changes) {
    const lines = text.split("\n");
    changes.forEach((c) => { const i = rowLine(lines, c.code); lines[i] = setFields(lines[i], c.set); });
    return { text: lines.join("\n"), changed: changes.map((c) => c.code) };
  }

  function clean(v) { return String(v === undefined || v === null ? "" : v).trim(); }
  function codeList(list) { return [...new Set((Array.isArray(list) ? list : []).map(clean).filter(Boolean))]; }

  // The rule breaks of one item of a table, as texts. kind: "row" or "question". areas: areaList of its table.
  function itemFindings(x, kind, areas) {
    const fields = kind === "row" ? ROW_FIELDS : Q_FIELDS, statuses = kind === "row" ? STATUSES : Q_STATUSES;
    const out = [];
    const need = (ok, text) => { if (!ok) out.push(text); };
    Object.keys(fields).forEach((k) => {
      const v = x[k], t = fields[k];
      if (!(k in x)) out.push("has no " + k);
      else if (t === "text") need(typeof v === "string", k + " is not a text");
      else if (t === "list") need(Array.isArray(v) && v.every((c) => typeof c === "string"), k + " is not a list of codes");
      else if (t === "paths") need(Array.isArray(v) && v.every((c) => typeof c === "string" && c.trim()), k + " is not a list of file paths");
      else need(v === null || (typeof v === "number" && v >= 0 && v <= 10), k + " is not null or a number from 0 to 10");
    });
    const v = kind === "row" ? view(x) : questionView(x);
    need((kind === "row" ? ONE : QUE).test(v.code), "code is not like " + (kind === "row" ? "DEC-00012" : "QUE-00012"));
    need(statuses.includes(v.status), "status " + JSON.stringify(v.status) + " is not a status of a " + kind + " (" + statuses.join(", ") + ")");
    // areas null: an archive, whose items may have old areas.
    const area = areas && areas.find((a) => a.name === v.area);
    if (!areas) { /* no area check */ } else if (!area) out.push("area " + JSON.stringify(v.area) + " is not in areas (" + areas.map((a) => a.name).join(", ") + ")");
    else if (area.topics.length) need(area.topics.includes(v.topic), "topic " + JSON.stringify(v.topic) + " is not a topic of " + v.area + " (" + area.topics.join(", ") + ")");
    else need(v.topic === "", "topic " + JSON.stringify(v.topic) + ": " + v.area + " has no topics; the topic is \"\"");
    need(AT.test(v.at), "at " + JSON.stringify(v.at) + " is not like 2026-12-01 08:23");
    need(v.title.trim(), "title is empty");
    need(v.by.trim(), "by is empty");
    need(v.status === "Removed" || v.title.length <= 60, "title has " + v.title.length + " characters; the max is 60");
    if (kind === "row") {
      need(!ATTENTION.includes(v.status) || !(v.title + v.description).includes("?"), v.status + " row has a ? in its title or description: a decision is a fact; ask the question as a QUE- item");
      need(v.status !== "Review" || v.review.trim(), "Review needs a review link");
      need(v.status !== "Blocked" || v.blockedBy.length, "Blocked needs blockedBy codes");
      need(v.status !== "Removed" || v.reason.trim(), "Removed needs a reason");
      need(v.status !== "Removed" || ((x.codeScore === null || x.codeScore === undefined) && v.codeChecked === "" && v.codeNote === "" && !v.codeFiles.length), "Removed needs the code fields reset: codeScore null, codeChecked \"\", codeNote \"\", codeFiles []");
      v.replaces.forEach((c) => { need(ONE.test(c), "replaces " + c + " is not a code like DEC-00012"); need(c !== v.code, "replaces itself"); });
      v.blockedBy.forEach((c) => { need(ANY.test(c), "blockedBy " + c + " is not a code like DEC-00012 or QUE-00012"); need(c !== v.code, "blocks itself"); });
    } else {
      need(v.title.trim().endsWith("?"), "title of a question ends with ?");
      need(v.status !== "Answered" || v.answer.trim(), "Answered needs an answer");
      need(v.status !== "Answered" || v.decisions.length, "Answered needs decisions: the codes of the rows that the answer made");
      need(v.status === "Answered" || (!v.answer && !v.decisions.length), v.status + " question has an answer or decisions: only an Answered question has them");
      need(v.status !== "Dropped" || v.reason.trim(), "Dropped needs a reason");
      need(v.status === "Dropped" || !v.reason, v.status + " question has a reason: only a Dropped question has one");
      v.decisions.forEach((c) => need(ONE.test(c), "decisions " + c + " is not a code like DEC-00012"));
    }
    return out;
  }

  // The text with one item (an object, or the JSON text of its line) added at the end of its list (key), on one line as
  // the other items. A file with no such list gets it before "rows". Of the lines there were, only the last item of the
  // list changes: it gets a comma.
  function addLine(text, key, item) {
    const lines = text.split("\n"), cr = text.includes("\r\n") ? "\r" : "", json = typeof item === "string" ? item : JSON.stringify(item);
    const keyAt = (k) => lines.findIndex((l) => l.trimStart().startsWith(JSON.stringify(k) + ":") || l.trimStart().startsWith(JSON.stringify(k) + " :"));
    const at = keyAt(key);
    if (at < 0) {
      const r = keyAt("rows");
      if (key === "rows" || r < 0) fail("The file has no \"rows\" list with one item on each line.");
      const indent = lines[r].match(/^\s*/)[0];
      lines.splice(r, 0, indent + JSON.stringify(key) + ": [" + cr, indent + "  " + json + cr, indent + "]," + cr);
    } else if (/\[\s*\]\s*,?\s*$/.test(lines[at])) {
      const indent = lines[at].match(/^\s*/)[0], comma = /,\s*$/.test(lines[at]) ? "," : "";
      lines.splice(at, 1, indent + JSON.stringify(key) + ": [" + cr, indent + "  " + json + cr, indent + "]" + comma + cr);
    } else {
      if (!/\[\s*$/.test(lines[at])) fail("The \"" + key + "\" list is not one item on one line.");
      let end = at + 1;
      while (end < lines.length && !lines[end].trimStart().startsWith("]")) end++;
      if (end === lines.length) fail("The \"" + key + "\" list has no end.");
      let last = end - 1;
      while (last > at && !lines[last].trim()) last--;
      let indent = lines[at].match(/^\s*/)[0] + "  ";
      if (last > at) {
        const t = lines[last].replace(/\s+$/, "");
        if (!t.endsWith(",")) lines[last] = t + "," + lines[last].slice(t.length);
        indent = lines[last].match(/^\s*/)[0];
      }
      lines.splice(last + 1, 0, indent + json + cr);
    }
    const out = lines.join("\n");
    parse(out);
    return out;
  }

  function addItem(text, data, kind, item) {
    if (data.rows.concat(data.questions).some((x) => isObj(x) && x.code === item.code)) fail(item.code + " is in this table already.");
    const bad = itemFindings(item, kind, areaList(data));
    if (bad.length) fail(item.code + ": " + bad.join("; ") + ".");
    return addLine(text, kind === "row" ? "rows" : "questions", item);
  }

  // The values of a game: each line of <game>/workbench/values.js that is one JSON object with a name, by name.
  function values(text) {
    const out = new Map();
    String(text || "").split("\n").forEach((l) => {
      const t = l.trim().replace(/,$/, "");
      if (!t.startsWith("{")) return;
      try { const v = JSON.parse(t); if (isObj(v) && typeof v.name === "string") out.set(v.name, v); } catch (e) { /* not a value line */ }
    });
    return out;
  }
  // A row names a value of values.js in braces: {backpackCap}. Its number lives only there.
  const VALUE = /\{([A-Za-z][\w.]*)\}/g;
  function valuesIn(text) { return [...new Set([...String(text || "").matchAll(VALUE)].map((m) => m[1]))]; }

  // A new Undecided row. Each code it replaces is a row of this table that is not Removed. No number in its text: a
  // number is a value of values.js, named in braces.
  function newRow(data, r, by, at) {
    if (/\d/.test((clean(r.title) + " " + clean(r.description)).replace(/(?:DEC|QUE)-\d{5}/g, "").replace(VALUE, ""))) {
      fail("A row has no number: name its value of values.js in braces, like {backpackCap}; the value lives only there.");
    }
    const replaces = codeList(r.replaces);
    replaces.forEach((c) => {
      if (!ONE.test(c)) fail("Replaces: " + c + " is not a code like DEC-00012.");
      const t = find(data, c);
      if (!t) fail(c + " is not a row of this table.");
      if (t.status === "Removed") fail(c + " is Removed already.");
    });
    return { code: r.code, title: clean(r.title), description: clean(r.description), area: clean(r.area), topic: clean(r.topic), status: "Undecided", at, by: clean(by), replaces, blockedBy: [], review: "", reason: "", codeScore: null, codeChecked: "", codeNote: "", codeFiles: [] };
  }

  // The writes of agents, on the text of the file, as setStatus: { text, changed: [codes] }; only the needed lines
  // change. Throws, and changes nothing, when a rule forbids it. The caller gives each new code (nextCode).
  // op: { code, area, topic, title, description, replaces, by, at }.
  function addRow(text, op) {
    const data = parse(text);
    const item = newRow(data, op, op.by, op.at);
    return { text: addItem(text, data, "row", item), changed: [item.code] };
  }

  // op: { code, area, topic, title, description, review, by, at }.
  function ask(text, op) {
    const data = parse(text);
    const item = { code: op.code, title: clean(op.title), description: clean(op.description), area: clean(op.area), topic: clean(op.topic), status: "Open", at: op.at, by: clean(op.by), answer: "", decisions: [], reason: "", review: clean(op.review) };
    return { text: addItem(text, data, "question", item), changed: [item.code] };
  }

  // op: { code, answer, rows: [{ code, title, description, area, topic, replaces }], by, at }. A row with no area and
  // topic takes those of the question.
  function answer(text, op) {
    const data = parse(text);
    const q = questionOf(data, op.code);
    if (q.status !== "Open") fail(op.code + " is " + q.status + ". Only an Open question takes an answer; a question that comes back is a new question.");
    const said = clean(op.answer);
    if (!said) fail("An answer needs the answer text.");
    const rows = Array.isArray(op.rows) ? op.rows : [];
    if (!rows.length) fail("An answer needs one or more rows: each one a fact that the answer gives.");
    let out = text;
    rows.forEach((r) => {
      const d = parse(out);
      out = addItem(out, d, "row", newRow(d, Object.assign({}, r, { area: clean(r.area) || q.area, topic: clean(r.topic) || (clean(r.area) ? "" : q.topic) }), op.by, op.at));
    });
    const codes = rows.map((r) => r.code);
    return { text: change(out, [{ code: q.code, set: { status: "Answered", answer: said, decisions: codes, at: op.at, by: clean(op.by) } }]).text, changed: [q.code].concat(codes) };
  }

  // op: { code, reason, by, at }. Only an Open question drops.
  function drop(text, op) {
    const data = parse(text);
    const q = questionOf(data, op.code);
    if (q.status !== "Open") fail(op.code + " is " + q.status + ". Only an Open question drops.");
    const reason = clean(op.reason);
    if (!reason) fail("Dropped needs a reason.");
    return change(text, [{ code: q.code, set: { status: "Dropped", reason, at: op.at, by: clean(op.by) } }]);
  }

  // The rows of tables by code (the first one of a code).
  function rowMap(tables) {
    const rows = new Map();
    tables.forEach((d) => views(d).forEach((r) => { if (!rows.has(r.code)) rows.set(r.code, r); }));
    return rows;
  }
  // The decisions of an Answered question, each resolved, that are not Decided or Removed (or not a row).
  function openDecisions(rows, q) {
    return [...new Set(q.decisions.map((c) => resolve(rows, c)))].filter((c) => !rows.has(c) || !["Decided", "Removed"].includes(rows.get(c).status));
  }
  // A final item: a Removed row, a Dropped question, or an Answered question with no decision open. rows: rowMap.
  function isFinal(rows, x) {
    if (ONE.test(x.code)) return x.status === "Removed";
    return x.status === "Dropped" || (x.status === "Answered" && !openDecisions(rows, x).length);
  }

  // Moves each final item of a game's decisions file to its archive file, line for line. archiveText: "" or null for no
  // archive file yet. Returns { text, archive, moved: [codes] }; with nothing to move, both texts stay as they are.
  function archive(text, archiveText) {
    const live = parse(text), old = parse(archiveText || ARCHIVE);
    const rows = rowMap([live, old]);
    const moved = views(live).concat(questions(live)).filter((x) => isFinal(rows, x)).map((x) => x.code);
    if (!moved.length) return { text, archive: archiveText || "", moved };
    const lines = text.split("\n");
    let out = archiveText || ARCHIVE;
    moved.forEach((code) => {
      const i = rowLine(lines, code);
      out = addLine(out, ONE.test(code) ? "rows" : "questions", lines[i].trim().replace(/,$/, ""));
      // The last item of a list: the item before it (over blank lines) loses its comma.
      let j = i - 1;
      while (j >= 0 && !lines[j].trim()) j--;
      if (!/,\s*$/.test(lines[i]) && j >= 0 && lines[j].trim().startsWith("{")) {
        const t = lines[j].replace(/\s+$/, "");
        if (t.endsWith(",")) lines[j] = t.slice(0, -1) + lines[j].slice(t.length);
      }
      lines.splice(i, 1);
    });
    const res = lines.join("\n");
    parse(res);
    return { text: res, archive: out, moved };
  }

  // The next free code of a sequence (prefix "DEC" or "QUE") over the tables of all games.
  function nextCode(tables, prefix) {
    let n = 0;
    tables.forEach((d) => d.rows.concat(d.questions).forEach((x) => {
      if (isObj(x) && typeof x.code === "string" && x.code.startsWith(prefix + "-")) n = Math.max(n, codeNum(x.code));
    }));
    return prefix + "-" + String(n + 1).padStart(5, "0");
  }

  // The findings of the decisions files of a repo. files: [{ path, text }]. values: { "<game>/": values(text) } of each
  // game with a values.js; a current row names only values of its game. Returns [{ path, code, text }] in the order of
  // the files and their items; code is "file" for a finding of the whole file.
  function check(files, values) {
    const out = [];
    const tables = [], rowsAt = new Map(), qsAt = new Map(), where = new Map();
    files.forEach((f) => {
      let raw;
      try { raw = JSON.parse(f.text); parse(f.text); } catch (err) { out.push({ path: f.path, code: "file", text: "does not parse: " + err.message }); return; }
      const keys = Object.keys(raw);
      if (keys.includes("questions") && keys.includes("rows") && keys.indexOf("questions") > keys.indexOf("rows")) out.push({ path: f.path, code: "file", text: "\"questions\" comes before \"rows\"" });
      const data = parse(f.text);
      const onLine = new Map();
      f.text.split("\n").forEach((l) => {
        const t = l.trim().replace(/,$/, "");
        if (!t.startsWith("{")) return;
        let o;
        try { o = JSON.parse(t); } catch (e) { return; }
        if (isObj(o) && typeof o.code === "string") onLine.set(o.code, (onLine.get(o.code) || 0) + 1);
      });
      const items = data.questions.map((x, i) => ({ x, kind: "question", label: "question " + (i + 1) }))
        .concat(data.rows.map((x, i) => ({ x, kind: "row", label: "row " + (i + 1) })));
      items.forEach((it) => {
        it.code = isObj(it.x) && typeof it.x.code === "string" ? it.x.code : null;
        if (!it.code) return;
        if (!where.has(it.code)) where.set(it.code, []);
        where.get(it.code).push(f.path);
        const into = it.kind === "row" ? rowsAt : qsAt;
        if (!into.has(it.code)) into.set(it.code, true);
      });
      tables.push({ path: f.path, data, onLine, items });
    });
    const exists = (c) => (ONE.test(c) ? rowsAt.has(c) : qsAt.has(c));
    // A game: its decisions file and its archive file. An archive holds only final items; a decisions file none.
    const isArchive = (t) => /(^|\/)archive\.json$/.test(t.path);
    const gameOf = (t) => t.path.replace(/[^/]*$/, "");
    tables.forEach((t) => {
      const game = tables.filter((o) => gameOf(o) === gameOf(t));
      const areas = isArchive(t) ? null : areaList(t.data);
      const gameRows = [].concat(...game.map((o) => o.data.rows));
      const rows = rowMap(game.map((o) => o.data));
      const rowHere = (c) => gameRows.find((r) => isObj(r) && r.code === c) || null;
      t.items.forEach((it) => {
        const say = (text) => out.push({ path: t.path, code: it.code || it.label, text });
        if (!isObj(it.x)) { say("is not a JSON object"); return; }
        if (it.code && !t.onLine.get(it.code)) say("is not one object on one line");
        itemFindings(it.x, it.kind, areas).forEach(say);
        if (!isArchive(t) && it.kind === "row" && readable(it.x)) {
          const known = (values || {})[gameOf(t)];
          valuesIn(it.x.title + " " + it.x.description).filter((n) => !known || !known.has(n))
            .forEach((n) => say("names the value {" + n + "}: no value of " + gameOf(t) + "workbench/values.js has that name"));
        }
        if (isArchive(t) && !["Removed", "Answered", "Dropped"].includes(it.x.status)) say("is " + it.x.status + ": an archive holds only final items (a Removed row, an Answered or Dropped question)");
        if (!isArchive(t) && (it.kind === "row" ? readable(it.x) : readableQuestion(it.x)) && isFinal(rows, it.kind === "row" ? view(it.x) : questionView(it.x))) say("is final: move it to " + gameOf(t) + "archive.json with: node table.js archive");
        if (it.code) {
          const paths = where.get(it.code), here = paths.filter((p) => p === t.path).length;
          const other = [...new Set(paths.filter((p) => p !== t.path))];
          if (here > 1) say("the code is in this file " + here + " times");
          if (other.length) say("the code is also in " + other.join(", "));
        }
        const v = it.kind === "row" ? view(it.x) : questionView(it.x);
        if (it.kind === "row") {
          v.replaces.filter((c) => ONE.test(c) && !rowHere(c)).forEach((c) => say("replaces " + c + ": no row of this game has that code"));
          v.blockedBy.filter((c) => ANY.test(c) && !exists(c)).forEach((c) => say("blockedBy " + c + ": no table has that code"));
          if (v.status === "Decided") v.replaces.forEach((c) => {
            const r = rowHere(c);
            if (r && r.status !== "Removed") say("is Decided and replaces " + c + ", but " + c + " is " + r.status + ": set " + c + " Removed with the reason \"replaced by " + v.code + "\"");
          });
        } else {
          v.decisions.filter((c) => ONE.test(c) && !exists(c)).forEach((c) => say("decisions " + c + ": no table has that code"));
        }
        const kind = /^replaced by DEC-/.test(v.reason) ? "DEC-" : /^moved to QUE-/.test(v.reason) ? "QUE-" : null;
        if (kind) codesIn(v.reason).filter((c) => c.startsWith(kind) && !exists(c)).forEach((c) => say("the reason names " + c + ": no table has that code"));
      });
    });
    return out;
  }

  // A Removed row with the reason "replaced by DEC-NNNNN" resolves to that row, along the chain.
  function resolve(rows, code) {
    const seen = new Set([code]);
    let c = code;
    for (;;) {
      const r = rows.get(c);
      const m = r && r.status === "Removed" && /^replaced by (DEC-\d{5})/.exec(r.reason);
      if (!m || seen.has(m[1]) || !rows.has(m[1])) return c;
      seen.add(m[1]);
      c = m[1];
    }
  }

  // Whether a code is ready, over the tables of all games: { code, ready, error, text }. error: the code is wrong or
  // names nothing. A DEC- code is ready when its resolved row is Decided; a QUE- code when the question is settled:
  // Answered, none of its resolved decisions is open, and one or more is Decided.
  function ready(tables, code) {
    const rows = rowMap(tables), qs = new Map();
    tables.forEach((d) => questions(d).forEach((q) => { if (!qs.has(q.code)) qs.set(q.code, q); }));
    const out = (ok, text, error) => ({ code, ready: ok, error: !!error, text });
    const state = (r) => (r.status || "no status") + (r.status === "Removed" || r.status === "Dropped" ? ": " + r.reason : "");
    if (ONE.test(code)) {
      if (!rows.has(code)) return out(false, code + " is not a row of a decisions table", true);
      const to = resolve(rows, code), r = rows.get(to);
      if (to === code) return out(r.status === "Decided", code + " is " + state(r));
      return r.status === "Decided" ? out(true, code + " is ready: replaced by " + to + " (Decided); read that row") : out(false, code + " is replaced by " + to + ", which is " + state(r));
    }
    if (!QUE.test(code)) return out(false, code + " is not a code like DEC-00012 or QUE-00012", true);
    const q = qs.get(code);
    if (!q) return out(false, code + " is not a question of a decisions table", true);
    if (q.status !== "Answered") return out(false, code + " is " + state(q));
    const made = [...new Set(q.decisions.map((c) => resolve(rows, c)))];
    const open = openDecisions(rows, q);
    if (open.length) return out(false, code + ": " + open.map((c) => c + (rows.has(c) ? " is " + (rows.get(c).status || "no status") : " is not a row")).join(", "));
    if (!made.some((c) => rows.get(c).status === "Decided")) return out(false, code + ": no decision of its answer stays; ask again");
    return out(true, code + " is settled");
  }

  // The codes of the "Blocked by:" line of an issue body: [] when it has none.
  function blockedByCodes(body) {
    const m = /^[ \t]*Blocked by:(.*)$/m.exec(String(body || ""));
    return m ? [...new Set(m[1].split(",").map(clean).filter(Boolean))] : [];
  }

  function sortRows(rows) {
    const rank = (s) => { const i = ORDER.indexOf(s); return i < 0 ? ORDER.length : i; };
    return rows.slice().sort((a, b) => rank(a.status) - rank(b.status) || codeNum(a.code) - codeNum(b.code) || a.code.localeCompare(b.code));
  }
  // Open questions first, then Answered, then Dropped; an unknown status last.
  function sortQuestions(qs) {
    const rank = (s) => { const i = Q_STATUSES.indexOf(s); return i < 0 ? Q_STATUSES.length : i; };
    return qs.slice().sort((a, b) => rank(a.status) - rank(b.status) || codeNum(a.code) - codeNum(b.code) || a.code.localeCompare(b.code));
  }
  // Rows that are Undecided, Review or Blocked, and open questions.
  function attention(rows, qs) { return rows.filter((r) => ATTENTION.includes(r.status)).length + (qs || []).filter((q) => q.status === "Open").length; }

  function sections(data) {
    const areas = areaList(data), all = views(data), qs = questions(data);
    const names = areas.map((a) => a.name);
    all.concat(qs).forEach((r) => { if (!names.includes(r.area)) names.push(r.area); });
    return names.map((name) => {
      const area = areas.find((a) => a.name === name);
      const known = area ? area.topics : [];
      const rows = all.filter((r) => r.area === name), asks = qs.filter((q) => q.area === name), both = rows.concat(asks);
      const topics = known.slice();
      both.forEach((r) => { if (r.topic && !topics.includes(r.topic)) topics.push(r.topic); });
      if (both.some((r) => !r.topic)) topics.push("");
      return {
        area: name,
        attention: attention(rows, asks),
        flat: !!area && !area.topics.length && both.every((r) => !r.topic),
        topics: topics.map((t) => ({ topic: t, questions: sortQuestions(asks.filter((q) => q.topic === t)), rows: sortRows(rows.filter((r) => r.topic === t)) }))
          .filter((g) => g.rows.length || g.questions.length)
      };
    });
  }

  // The rows and questions that match a query, best first: exact code, code match, title starts with the query, every
  // word in the title, every word in the title or the description. Digits or a (partial) code match the code only; with
  // "dec" or "que" before the digits, only codes of that kind. Same class: the order of the list.
  function search(rows, query, limit) {
    const q = String(query || "").trim().toLowerCase();
    const max = limit === undefined ? rows.length : limit;
    if (!q) return rows.slice(0, max);
    const code = /^(?:(dec|que)-?)?(\d+)$/.exec(q);
    const words = q.split(/\s+/);
    const rank = (r) => {
      if (code) {
        if (code[1] && !r.code.toLowerCase().startsWith(code[1])) return -1;
        if (codeNum(r.code) === Number(code[2])) return 0;
        return r.code.slice(4).includes(code[2]) ? 1 : -1;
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
      proposed: all.filter((r) => r.replaces.includes(row.code) && r.status !== "Decided" && r.status !== "Removed").map((r) => r.code),
      from: questions(data).filter((q) => q.decisions.includes(row.code)).map((q) => q.code)
    };
  }

  const api = {
    STATUSES, Q_STATUSES, parse, stamp, codeNum, codesIn, statusClass, readable, views, readableQuestion, questions, unreadable,
    setStatus, setReplaces, addRow, ask, answer, drop, archive, values, valuesIn, nextCode, check, ready, blockedByCodes,
    targets, needs, sortRows, sortQuestions, attention, sections, search, derived
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Decisions = api;
})(this);

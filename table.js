// The tool of agents for the decision tables of a design repo: node table.js <command>. It uses the rules of
// decisions.js, as the app does. It finds the repo at the current folder, or at --repo <path>.
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const D = require("./decisions.js");
const G = require("./glossary.js");
const E = require("./evidence.js");
const crypto = require("node:crypto");

const HELP = `Usage: node table.js <command> [options] [--repo <path>]
The repo: the design repo with <game>/decisions.json (default: the current folder). Text with spaces goes in quotes.
<game>/decisions.json holds the current items; <game>/archive.json the final ones (a Removed row, a Dropped question, an
Answered question whose decisions are each Decided or Removed). Each write moves the items that turn final.
No option takes an empty value: leave out --topic for an area with no topics.
A text with " or $ goes through --file (ask, add, answer): a JSON file with the same keys as the flags; --by stays a flag.

check    Check each */decisions.json and */archive.json against the rules, and that each glossary term and each state cell
         (<td class="state">) of a game has known codes. Exit 0 clean, 1 findings.
         node table.js check
evidence Validate and copy one report to the private game folder. Use the report from a clean game commit.
         node table.js evidence --game <game> --file <report.json>
ask      Add an Open question. Prints its code.
         node table.js ask --game <game> --area "Area" --topic "Topic" --title "Which X does Y have?" --description "Option A: ... Option B: ..." [--review <link>] --by "agent for <handle>"
         node table.js ask --file question.json --by "agent for <handle>"
           question.json: {"game": "...", "area": "...", "topic": "...", "title": "...?", "description": "...", "review": "..."}
add      Add an Undecided row. Prints its code.
         node table.js add --game <game> --area "Area" --topic "Topic" --title "X has Y" --description "..." [--replaces DEC-00001,DEC-00002] --by "agent for <handle>"
         node table.js add --file row.json --by "agent for <handle>"
           row.json: {"game": "...", "area": "...", "topic": "...", "title": "...", "description": "...", "replaces": ["DEC-00001"]}
answer   Answer an Open question with one or more new Undecided rows. Prints the new codes.
         node table.js answer QUE-00012 --answer "Y" --title "X has Y" --description "..." [--area "Area"] [--topic "Topic"] [--replaces DEC-00001] --by "<handle>"
         node table.js answer QUE-00012 --file answer.json --by "<handle>"
           answer.json: {"answer": "...", "rows": [{"title": "...", "description": "...", "area": "...", "topic": "...", "replaces": ["DEC-00001"]}]}
           (area, topic and replaces of a row are optional: area and topic default to those of the question)
status   Change the status of a row (Undecided, Review, Blocked, Decided, Removed), or drop an Open question.
         node table.js status DEC-00012 Review --review pages/x.md --by "<handle>"
         node table.js status DEC-00012 Blocked --blocked-by QUE-00003,DEC-00004 --by "<handle>"
         node table.js status DEC-00012 Removed --reason "..." --by "<handle>"
         node table.js status QUE-00012 Dropped --reason "..." --by "<handle>"
archive  Move each final item of each decisions.json to the archive.json of its game. Prints the moved codes.
         node table.js archive
ready    Is each code ready? One line for each code. Exit 0 all ready, 1 one or more not ready, 2 wrong use or error.
         node table.js ready QUE-00012,DEC-00140
         node table.js ready --issue <owner>/<repo>#<number>   (the "Blocked by:" line of the issue body, with gh)
`;

class Stop extends Error {
  constructor(message, exit) { super(message); this.exit = exit; }
}
const usage = (message) => new Stop(message + " See: node table.js --help", 2);

// Flags with a value: --name value. A value never starts with "--" (PowerShell drops an empty "" argument).
function args(argv) {
  const out = { words: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") { out.help = true; continue; }
    if (!a.startsWith("--")) { out.words.push(a); continue; }
    const v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) throw usage(a + " needs a value.");
    if (a.slice(2) in out.flags) throw usage(a + " is given twice.");
    out.flags[a.slice(2)] = v;
    i++;
  }
  return out;
}

function take(a, allowed) {
  Object.keys(a.flags).forEach((k) => { if (!allowed.includes(k) && k !== "repo") throw usage("--" + k + " is not an option of this command."); });
}
function must(a, name) {
  if (!(name in a.flags) || !a.flags[name].trim()) throw usage(a.file ? "--file " + a.file + " needs \"" + name + "\"." : "Give --" + name + " <value>.");
  return a.flags[name];
}

// The text options of ask or add: the flags, or with --file the keys of a JSON object (a list of codes as a list).
function texts(a, keys) {
  take(a, keys.concat(["file", "by"]));
  if (!a.flags.file) return a;
  if (keys.some((k) => k in a.flags)) throw usage("With --file, the text comes from the file only; --by stays a flag.");
  let o;
  try { o = JSON.parse(fs.readFileSync(a.flags.file, "utf8")); } catch (err) { throw usage("--file " + a.flags.file + " is not a JSON file that can be read: " + err.message + "."); }
  if (!o || typeof o !== "object" || Array.isArray(o)) throw usage("--file needs a JSON object with the keys " + keys.join(", ") + ".");
  const flags = {};
  keys.forEach((k) => { if (o[k] !== undefined && o[k] !== null) flags[k] = Array.isArray(o[k]) ? o[k].join(",") : String(o[k]); });
  return { flags, file: a.flags.file };
}
function codes(text) { return String(text || "").split(",").map((c) => c.trim()).filter(Boolean); }

function repoOf(a) {
  const root = path.resolve(a.flags.repo || ".");
  let games = [];
  try { games = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory() && fs.existsSync(path.join(root, d.name, "decisions.json"))).map((d) => d.name).sort(); } catch (e) { games = []; }
  if (!games.length) throw new Stop("No <game>/decisions.json in " + root + ". Run in the root of the design repo, or give --repo <path>.", 2);
  // archive: the archive file of the game; text "" when there is none yet.
  const file = (g, name) => { const full = path.join(root, g, name); return { path: g + "/" + name, full, text: fs.existsSync(full) ? fs.readFileSync(full, "utf8") : "" }; };
  return { root, files: games.map((g) => Object.assign({ game: g, archive: file(g, "archive.json") }, file(g, "decisions.json"))) };
}
// The decisions files, and the archive files that exist.
function allFiles(repo) { return [].concat(...repo.files.map((f) => (f.archive.text ? [f, f.archive] : [f]))); }

// The parsed tables of all games, archives too; a write stops when one does not parse, as its codes are not known.
function tables(repo) {
  return allFiles(repo).map((f) => {
    try { return D.parse(f.text); } catch (err) { throw new Stop(f.path + " does not parse: " + err.message + ". Fix it, then run: node table.js check", 2); }
  });
}

// The decisions file that holds a code, as a row or a question. A code of an archive is final: it does not change.
function fileOf(repo, code) {
  tables(repo);
  const has = (f) => { const d = D.parse(f.text); return d.rows.concat(d.questions).some((x) => x && x.code === code); };
  const f = repo.files.find(has);
  if (f) return f;
  const a = repo.files.find((x) => x.archive.text && has(x.archive));
  if (a) throw new Stop(code + " is in " + a.archive.path + ": it is final and does not change.", 1);
  throw new Stop(code + " is not in a decisions table of " + repo.root + ".", 1);
}

function sidecar(f, name) {
  const file = path.join(path.dirname(f.full), name);
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
}
function inspect(f, evidence) {
  const text = sidecar(f, "claims.json");
  if (text === null && evidence === null) return null;
  if (text === null) throw new Error("Add claims.json before you import evidence.");
  const values = sidecar(f, "workbench/values.js") || "";
  const source = E.inputs(D.parse(f.text).rows, text, values);
  const hash = crypto.createHash("sha256").update(JSON.stringify(source)).digest("hex");
  return E.inspect(source, evidence, hash);
}

// The write of a command on a decisions file, then the move of each item that turned final to the archive.
function write(f, run) {
  let res, moved;
  try { res = run(f.text); moved = D.archive(res.text, f.archive.text); } catch (err) { throw err instanceof Stop ? err : new Stop(err.message, 1); }
  const claims = sidecar(f, "claims.json");
  if (claims !== null) {
    try { E.inputs(D.parse(moved.text).rows, claims, sidecar(f, "workbench/values.js") || ""); }
    catch (err) { throw new Stop(err.message, 1); }
  }
  // The archive first: when its write fails, the decisions file stays as it was and no item is lost.
  if (moved.moved.length) fs.writeFileSync(f.archive.full, moved.archive);
  fs.writeFileSync(f.full, moved.text);
  return Object.assign(res, { moved: moved.moved });
}
function saidMoved(res, f) { if (res.moved.length) console.log("Moved to " + f.archive.path + ": " + res.moved.join(", ")); }

function by(a) { return must(a, "by").trim(); }

// The files of a game folder, as paths from the repo root; no folder whose name starts with ".".
function filesOf(root, dir) {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).filter((d) => !d.name.startsWith("."))
    .flatMap((d) => (d.isDirectory() ? filesOf(root, dir + "/" + d.name) : [dir + "/" + d.name]));
}

// Each term of a GLOSSARY.md and each state cell (<td class="state">) of an HTML page holds one or more codes, and each
// code is in a table.
function pageFindings(repo) {
  const known = new Set(), out = [];
  allFiles(repo).forEach((f) => { try { const d = D.parse(f.text); d.rows.concat(d.questions).forEach((x) => { if (x && typeof x.code === "string") known.add(x.code); }); } catch (e) { /* check reports it */ } });
  const codes = (at, what, list) => {
    if (!list.length) out.push({ path: at, code: what, text: "has no code: give it a row or a question" });
    list.filter((c) => !known.has(c)).forEach((c) => out.push({ path: at, code: what, text: c + ": no table has that code" }));
  };
  repo.files.forEach((f) => filesOf(repo.root, f.game).sort().forEach((p) => {
    const text = path.basename(p) === "GLOSSARY.md" || p.endsWith(".html") ? fs.readFileSync(path.join(repo.root, p), "utf8") : null;
    if (text === null) return;
    if (p.endsWith(".md")) G.parse(text).sections.forEach((s) => s.terms.forEach((t) => codes(p + ":" + (t.line + 1), "term " + t.name, t.codes)));
    else for (const m of text.matchAll(/<td\b[^>]*\bclass="(?:[^"]*\s)?state(?:\s[^"]*)?"[^>]*>([\s\S]*?)<\/td>/g)) codes(p + ":" + text.slice(0, m.index).split("\n").length, "state", D.codesIn(m[1]));
  }));
  return out;
}

const commands = {
  evidence(a) {
    take(a, ["game", "file"]);
    const f = gameFile(repoOf(a), must(a, "game")), file = must(a, "file");
    let result;
    try { result = inspect(f, fs.readFileSync(file, "utf8")); }
    catch (err) { throw new Stop(err.message, 1); }
    if (result.stale) throw new Stop("Stale evidence. Check the design inputs and run on a clean game commit.", 1);
    const target = path.join(path.dirname(f.full), "evidence.json");
    const tmp = target + "." + crypto.randomUUID() + ".tmp";
    try {
      fs.writeFileSync(tmp, JSON.stringify(result.report, null, 2) + "\n", { flag: "wx" });
      fs.renameSync(tmp, target);
    } finally { fs.rmSync(tmp, { force: true }); }
    console.log(f.game + "/evidence.json at " + result.report.gameCommit + " (" + result.report.claims.length + " of " + result.count + " claims in the report).");
    return 0;
  },
  check(a) {
    take(a, []);
    const repo = repoOf(a);
    const found = D.check(allFiles(repo).map((f) => ({ path: f.path, text: f.text }))).concat(pageFindings(repo));
    for (const f of repo.files) {
      try {
        const result = inspect(f, sidecar(f, "evidence.json"));
        if (result && result.stale) console.warn(f.game + "/evidence.json is stale. Import a new report.");
      } catch (err) { found.push({ path: f.game, code: "contracts", text: err.message }); }
    }
    found.forEach((x) => console.log(x.path + ": " + x.code + ": " + x.text));
    if (found.length) return 1;
    console.log("No findings in " + allFiles(repo).map((f) => f.path).join(", ") + ".");
    return 0;
  },

  archive(a) {
    take(a, []);
    const repo = repoOf(a);
    tables(repo);
    repo.files.forEach((f) => saidMoved(write(f, (text) => ({ text })), f));
    return 0;
  },

  ask(a) {
    const t = texts(a, ["game", "area", "topic", "title", "description", "review"]);
    const repo = repoOf(a), f = gameFile(repo, must(t, "game"));
    const res = write(f, (text) => D.ask(text, { code: D.nextCode(tables(repo), "QUE"), area: must(t, "area"), topic: t.flags.topic, title: must(t, "title"), description: must(t, "description"), review: t.flags.review, by: by(a), at: D.stamp() }));
    console.log(res.changed[0]);
    saidMoved(res, f);
    return 0;
  },

  add(a) {
    const t = texts(a, ["game", "area", "topic", "title", "description", "replaces"]);
    const repo = repoOf(a), f = gameFile(repo, must(t, "game"));
    const res = write(f, (text) => D.addRow(text, { code: D.nextCode(tables(repo), "DEC"), area: must(t, "area"), topic: t.flags.topic, title: must(t, "title"), description: must(t, "description"), replaces: codes(t.flags.replaces), by: by(a), at: D.stamp() }));
    console.log(res.changed[0]);
    saidMoved(res, f);
    return 0;
  },

  answer(a) {
    take(a, ["answer", "title", "description", "area", "topic", "replaces", "file", "by"]);
    if (a.words.length !== 1) throw usage("Give one question code: node table.js answer QUE-00012 ...");
    const code = a.words[0];
    let given;
    if (a.flags.file) {
      if (["answer", "title", "description", "area", "topic", "replaces"].some((k) => k in a.flags)) throw usage("With --file, the answer and the rows come from the file only.");
      try { given = JSON.parse(fs.readFileSync(a.flags.file, "utf8")); } catch (err) { throw usage("--file " + a.flags.file + " is not a JSON file that can be read: " + err.message + "."); }
      if (!given || typeof given !== "object" || !Array.isArray(given.rows)) throw usage("--file needs {\"answer\": \"...\", \"rows\": [{\"title\": \"...\", \"description\": \"...\"}]}.");
    } else {
      given = { answer: must(a, "answer"), rows: [{ title: must(a, "title"), description: must(a, "description"), area: a.flags.area, topic: a.flags.topic, replaces: codes(a.flags.replaces) }] };
    }
    const repo = repoOf(a), f = fileOf(repo, code);
    const first = D.codeNum(D.nextCode(tables(repo), "DEC"));
    const rows = given.rows.map((r, i) => Object.assign({}, r && typeof r === "object" ? r : {}, { code: "DEC-" + String(first + i).padStart(5, "0") }));
    const res = write(f, (text) => D.answer(text, { code, answer: given.answer, rows, by: by(a), at: D.stamp() }));
    console.log(res.changed.slice(1).join("\n"));
    saidMoved(res, f);
    return 0;
  },

  status(a) {
    take(a, ["review", "blocked-by", "reason", "by"]);
    if (a.words.length !== 2) throw usage("Give a code and a status: node table.js status DEC-00012 Decided --by \"<handle>\"");
    const [code, to] = a.words;
    const repo = repoOf(a), f = fileOf(repo, code);
    const who = by(a), at = D.stamp();
    if (code.startsWith("QUE-")) {
      if (to === "Answered") throw new Stop(code + ": a question is Answered only with: node table.js answer " + code + " ...", 1);
      if (to !== "Dropped") throw new Stop(code + ": " + to + " is not a status to set on a question. Only Dropped (with --reason); Answered comes with the answer command.", 1);
      const res = write(f, (text) => D.drop(text, { code, reason: a.flags.reason, by: who, at }));
      console.log(code + " Dropped");
      saidMoved(res, f);
      return 0;
    }
    const all = tables(repo);
    const exists = (c) => all.some((d) => d.rows.concat(d.questions).some((x) => x && x.code === c));
    const res = write(f, (text) => D.setStatus(text, { code, to, review: a.flags.review, blockedBy: codes(a.flags["blocked-by"]), reason: a.flags.reason, by: who, at }, exists));
    console.log(code + " " + to);
    res.changed.slice(1).forEach((c) => console.log(c + " Removed: replaced by " + code));
    saidMoved(res, f);
    return 0;
  },

  ready(a) {
    take(a, ["issue"]);
    let list = [].concat(...a.words.map(codes));
    if (a.flags.issue) {
      if (list.length) throw usage("Give codes or --issue, not both.");
      const m = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(a.flags.issue);
      if (!m) throw usage("--issue takes <owner>/<repo>#<number>, for example bran-interactive/design-app#12.");
      let body;
      try {
        body = execFileSync("gh", ["issue", "view", m[2], "-R", m[1], "--json", "body", "-q", ".body"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      } catch (err) {
        throw new Stop("gh cannot read the issue " + a.flags.issue + ": " + String(err.stderr || err.message).trim().split("\n")[0], 2);
      }
      list = D.blockedByCodes(body);
      if (!list.length) { console.log(a.flags.issue + " has no \"Blocked by:\" line: nothing blocks it"); return 0; }
    }
    if (!list.length) throw usage("Give one or more codes (QUE-00012,DEC-00140), or --issue <owner>/<repo>#<number>.");
    const all = tables(repoOf(a));
    const res = list.map((c) => D.ready(all, c));
    res.forEach((r) => console.log(r.text));
    return res.some((r) => r.error) ? 2 : res.every((r) => r.ready) ? 0 : 1;
  }
};

function gameFile(repo, game) {
  const f = repo.files.find((x) => x.game === game);
  if (!f) throw usage("--game " + game + " has no decisions.json. Games: " + repo.files.map((x) => x.game).join(", ") + ".");
  return f;
}

function main(argv) {
  let a;
  try {
    a = args(argv);
    if (a.help || !a.words.length) { process.stdout.write(HELP); return a.help ? 0 : 2; }
    const name = a.words.shift();
    if (!commands[name]) throw usage(name + " is not a command.");
    return commands[name](a);
  } catch (err) {
    if (!(err instanceof Stop)) throw err;
    console.error(err.message);
    return err.exit;
  }
}

process.exitCode = main(process.argv.slice(2));

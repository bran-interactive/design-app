// Shared by the browser and the private design CLI. No game repository access.
(function (root) {
  const levels = ["unit", "state", "integration", "simulation", "player"];
  const statuses = ["failed", "missing", "skipped", "passed"];
  const isText = (s) => typeof s === "string" && !!s.trim();
  const isId = (s) => isText(s) && /^DEC-\d{5}\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s);
  const isCommit = (s) => isText(s) && /^[a-f0-9]{40}$/.test(s);
  const byId = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

  function parse(text, file) {
    let data;
    try { data = JSON.parse(text); } catch { throw new Error(file + " needs valid JSON."); }
    if (!data || data.schema !== 1 || !Array.isArray(data.claims)) throw new Error(file + " needs schema 1 and a claims array.");
    const ids = new Set();
    for (const c of data.claims) {
      if (!c || !isId(c.id)) throw new Error(file + " has an invalid claim ID.");
      if (ids.has(c.id)) throw new Error(file + " repeats " + c.id + ".");
      ids.add(c.id);
    }
    return data;
  }

  // The exporter hashes this exact JSON projection. Edits outside it do not change the evidence.
  function inputs(rows, text, values = "") {
    const { claims, approvedValues = [] } = parse(text, "claims.json");
    const selected = new Map(), approved = [];
    const decided = (id) => {
      const matches = rows.filter((r) => r && r.code === id);
      if (matches.length !== 1 || matches[0].status !== "Decided") return false;
      const { title, description } = matches[0];
      if (!isText(title) || !isText(description)) throw new Error(id + " needs a title and description.");
      selected.set(id, { id, title, description });
      return true;
    };
    for (const c of claims) {
      if (!isText(c.text)) throw new Error(c.id + " needs claim text.");
      if (!decided(c.id.split("/")[0])) throw new Error(c.id + " needs a Decided row. Update claims.json before you retire that decision.");
    }
    if (!Array.isArray(approvedValues) || !approvedValues.every(isText) || new Set(approvedValues).size !== approvedValues.length)
      throw new Error("approvedValues needs a list of unique names.");
    if (approvedValues.length) {
      const m = /^\s*window\.WORKBENCH_VALUES\s*=\s*(\[[\s\S]*\])\s*;?\s*$/.exec(values);
      let list;
      try { list = JSON.parse(m[1].replace(/,\s*\]$/, "]")); } catch { throw new Error("Cannot read the approved values in workbench/values.js."); }
      for (const name of approvedValues.sort()) {
        const matches = list.filter((v) => v && v.name === name), v = matches[0];
        if (matches.length !== 1 || !decided(v.dec) || !(
          (v.kind === "number" && Number.isFinite(v.value)) ||
          (v.kind === "switch" && typeof v.value === "string" && Array.isArray(v.options) && v.options.includes(v.value))
        )) throw new Error("Invalid approved value " + name + ". Check the name, type and Decided row.");
        approved.push({ name, value: v.value, dec: v.dec });
      }
    }
    return { rows: [...selected.values()].sort(byId), claims: claims.map(({ id, text }) => ({ id, text })).sort(byId), values: approved };
  }

  function inspect({ claims }, evidence, digest) {
    const report = evidence === null ? null : parse(evidence, "evidence.json");
    const results = new Map();
    let stale = false;
    if (report) {
      if (!isCommit(report.designCommit) || !isCommit(report.gameCommit) ||
          !isText(report.designInputsSha256) || !/^[a-f0-9]{64}$/.test(report.designInputsSha256) ||
          typeof report.dirty !== "boolean")
        throw new Error("Invalid evidence revision or input hash.");
      stale = report.designInputsSha256 !== digest || report.dirty === true;
      const ids = new Set(claims.map((c) => c.id));
      for (const c of report.claims) {
        if (!stale && !ids.has(c.id)) throw new Error("Unknown claim " + c.id + ".");
        if (!levels.includes(c.level) || !["pr", "release"].includes(c.gate) || !Array.isArray(c.tests) ||
            !c.tests.every((t) => t && isText(t.name) && statuses.includes(t.status)))
          throw new Error("Invalid test evidence for " + c.id + ".");
        const status = statuses.find((s) => c.tests.some((t) => t.status === s)) || "missing";
        if (c.status !== status) throw new Error("Results disagree with the status of " + c.id + ".");
        if (!stale) results.set(c.id, c);
      }
    }
    const rows = new Map();
    for (const claim of claims) {
      const code = claim.id.split("/")[0];
      if (!rows.has(code)) rows.set(code, []);
      rows.get(code).push({ ...claim, result: results.get(claim.id) });
    }
    return { rows, report, stale, count: claims.length };
  }

  // Use the browser digest only when there is a report to compare.
  async function load(decisions, read) {
    const [text, evidence] = await Promise.all([read("claims.json"), read("evidence.json")]);
    if (text === null && evidence === null) return null;
    const values = await read("workbench/values.js") || "";
    const source = inputs(JSON.parse(decisions).rows, text, values);
    let digest = "";
    if (evidence !== null) {
      const data = new TextEncoder().encode(JSON.stringify(source));
      const hash = await crypto.subtle.digest("SHA-256", data);
      digest = Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, "0")).join("");
    }
    return inspect(source, evidence, digest);
  }

  const api = { inputs, inspect, load };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Evidence = api;
})(this);

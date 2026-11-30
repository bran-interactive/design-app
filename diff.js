(function () {
  function lcs(a, b) {
    const n = a.length, m = b.length, w = m + 1;
    const t = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        t[i * w + j] = a[i] === b[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
      }
    }
    const ops = [];
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) { ops.push([" ", a[i]]); i++; j++; }
      else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) ops.push(["-", a[i++]]);
      else ops.push(["+", b[j++]]);
    }
    while (i < n) ops.push(["-", a[i++]]);
    while (j < m) ops.push(["+", b[j++]]);
    return ops;
  }

  function diffLines(before, after) {
    const A = before === null || before === undefined ? [] : before.split("\n");
    const B = after === null || after === undefined ? [] : after.split("\n");
    let s = 0;
    while (s < A.length && s < B.length && A[s] === B[s]) s++;
    let ea = A.length, eb = B.length;
    while (ea > s && eb > s && A[ea - 1] === B[eb - 1]) { ea--; eb--; }
    const a = A.slice(s, ea), b = B.slice(s, eb);
    const middle = a.length * b.length > 4000000 ? a.map((l) => ["-", l]).concat(b.map((l) => ["+", l])) : lcs(a, b);
    const ops = A.slice(0, s).map((l) => [" ", l]).concat(middle, A.slice(ea).map((l) => [" ", l]));
    let add = 0, del = 0;
    ops.forEach((o) => { if (o[0] === "+") add++; else if (o[0] === "-") del++; });
    return { ops, add, del };
  }

  function hunks(ops, context) {
    const keep = new Uint8Array(ops.length);
    ops.forEach((o, i) => {
      if (o[0] === " ") return;
      for (let k = Math.max(0, i - context); k <= Math.min(ops.length - 1, i + context); k++) keep[k] = 1;
    });
    const out = [];
    let gap = false;
    ops.forEach((o, i) => {
      if (keep[i]) { out.push(o); gap = false; }
      else if (!gap) { out.push(["~", ""]); gap = true; }
    });
    return out;
  }

  window.Diff = { lines: diffLines, hunks };
})();

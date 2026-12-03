/* =========================================================================
   lp.js — a small two-phase simplex solver (written from scratch)
   -------------------------------------------------------------------------
   solveLP(c, rows) maximizes c·x subject to rows and x >= 0.
   rows: [{ a: [..], sense: '<=' | '>=' | '=', b: number }]
   Returns { status: 'optimal' | 'infeasible' | 'unbounded', x, z, pivots }
   Bland's rule is used for entering/leaving variables to avoid cycling.
   ========================================================================= */
(function (global) {
  'use strict';
  const EPS = 1e-9;

  function solveLP(c, rows) {
    const n = c.length;
    const m = rows.length;

    // 1) Make every right-hand side non-negative.
    const R = rows.map(r => {
      let a = r.a.slice(), b = r.b, s = r.sense;
      if (b < 0) {
        a = a.map(v => -v); b = -b;
        s = s === '<=' ? '>=' : s === '>=' ? '<=' : '=';
      }
      return { a, b, s };
    });

    // 2) Count slack / surplus / artificial columns.
    let nSlack = 0, nArt = 0;
    R.forEach(r => {
      if (r.s === '<=') nSlack++;
      else if (r.s === '>=') { nSlack++; nArt++; }
      else nArt++;
    });
    const N = n + nSlack + nArt;          // number of columns (RHS stored at index N)
    const isArt = new Array(N).fill(false);
    const T = [];                         // tableau rows
    const basis = [];
    let sc = n, ac = n + nSlack;

    R.forEach(r => {
      const row = new Array(N + 1).fill(0);
      for (let j = 0; j < n; j++) row[j] = r.a[j] || 0;
      row[N] = r.b;
      if (r.s === '<=') { row[sc] = 1; basis.push(sc); sc++; }
      else if (r.s === '>=') { row[sc] = -1; sc++; row[ac] = 1; isArt[ac] = true; basis.push(ac); ac++; }
      else { row[ac] = 1; isArt[ac] = true; basis.push(ac); ac++; }
      T.push(row);
    });

    let pivots = 0;

    function pivot(obj, pr, pc) {
      const p = T[pr][pc];
      for (let j = 0; j <= N; j++) T[pr][j] /= p;
      for (let i = 0; i < m; i++) {
        if (i === pr) continue;
        const f = T[i][pc];
        if (Math.abs(f) > EPS) for (let j = 0; j <= N; j++) T[i][j] -= f * T[pr][j];
      }
      const f = obj[pc];
      if (Math.abs(f) > EPS) for (let j = 0; j <= N; j++) obj[j] -= f * T[pr][j];
      basis[pr] = pc;
      pivots++;
    }

    // Objective row convention:  z + Σ d_j x_j = obj[N]; optimal when all d_j >= 0.
    function run(obj, allowed) {
      for (let guard = 0; guard < 10000; guard++) {
        let pc = -1;
        for (let j = 0; j < N; j++) if (allowed(j) && obj[j] < -EPS) { pc = j; break; } // Bland
        if (pc < 0) return 'optimal';
        let pr = -1, best = Infinity;
        for (let i = 0; i < m; i++) {
          if (T[i][pc] > EPS) {
            const ratio = T[i][N] / T[i][pc];
            if (ratio < best - 1e-12 || (Math.abs(ratio - best) <= 1e-12 && basis[i] < basis[pr])) {
              best = ratio; pr = i;
            }
          }
        }
        if (pr < 0) return 'unbounded';
        pivot(obj, pr, pc);
      }
      return 'iteration_limit';
    }

    // ---- Phase 1: maximize  -Σ artificials ----
    if (nArt > 0) {
      const obj = new Array(N + 1).fill(0);
      for (let j = 0; j < N; j++) if (isArt[j]) obj[j] = 1;
      for (let i = 0; i < m; i++) if (isArt[basis[i]]) for (let j = 0; j <= N; j++) obj[j] -= T[i][j];
      run(obj, () => true);
      const scale = 1 + R.reduce((s, r) => s + Math.abs(r.b), 0);
      if (obj[N] < -1e-7 * scale) return { status: 'infeasible', pivots };
      // Drive any remaining (zero-level) artificials out of the basis.
      for (let i = 0; i < m; i++) {
        if (!isArt[basis[i]]) continue;
        for (let j = 0; j < N; j++) {
          if (!isArt[j] && Math.abs(T[i][j]) > 1e-9) { pivot(obj, i, j); break; }
        }
      }
    }

    // ---- Phase 2: maximize c·x ----
    const obj = new Array(N + 1).fill(0);
    for (let j = 0; j < n; j++) obj[j] = -c[j];
    for (let i = 0; i < m; i++) {
      const f = obj[basis[i]];
      if (Math.abs(f) > EPS) for (let j = 0; j <= N; j++) obj[j] -= f * T[i][j];
    }
    const st = run(obj, j => !isArt[j]);
    if (st === 'unbounded') return { status: 'unbounded', pivots };
    if (st !== 'optimal') return { status: 'error', pivots };

    const x = new Array(n).fill(0);
    for (let i = 0; i < m; i++) if (basis[i] < n) x[basis[i]] = T[i][N];
    for (let j = 0; j < n; j++) {
      const r = Math.round(x[j]);
      if (Math.abs(x[j] - r) < 1e-9) x[j] = r;
    }
    let z = 0;
    for (let j = 0; j < n; j++) z += c[j] * x[j];
    if (Math.abs(z - Math.round(z)) < 1e-9) z = Math.round(z);
    return { status: 'optimal', x, z, pivots };
  }

  global.solveLP = solveLP;
})(typeof window !== 'undefined' ? window : globalThis);

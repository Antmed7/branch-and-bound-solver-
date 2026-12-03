/* =========================================================================
   bnb.js — Branch-and-Bound engine (step-by-step, written from scratch)
   -------------------------------------------------------------------------
   Every call to step() performs one micro-step of the algorithm:
     1. SELECT  – pick a node from the list of open (unsolved) subproblems
     2. SOLVE   – solve that node's LP relaxation (solveLP from lp.js)
     3. DECIDE  – prune (infeasible / bound), accept as integer incumbent,
                  or branch on a fractional variable and create two children
   Internally the problem is always a maximization; minimization problems
   are handled by negating the objective (sign = -1).
   ========================================================================= */
(function (global) {
  'use strict';
  const INT_TOL = 1e-6;
  const Z_TOL = 1e-9;

  function isInt(v) { return Math.abs(v - Math.round(v)) <= INT_TOL; }
  function fracPart(v) { return v - Math.floor(v); }

  class BranchAndBound {
    /**
     * problem: { sense: 'max'|'min', c: [..], constraints: [{a, sense, b}], integer: [bool..], names: [..] }
     * opts:    { nodeRule: 'dfs'|'bfs'|'best', branchRule: 'most'|'first'|'largest', firstChild: 'down'|'up' }
     */
    constructor(problem, opts) {
      this.p = problem;
      this.opts = Object.assign({ nodeRule: 'dfs', branchRule: 'most', firstChild: 'down' }, opts || {});
      this.sign = problem.sense === 'max' ? 1 : -1;
      this.cInt = problem.c.map(v => this.sign * v);
      this.nodes = [];
      this.open = [];
      this.incumbent = null;           // node id of best integer solution
      this.incumbentZ = -Infinity;     // internal (max) objective value
      this.current = null;             // node currently being processed
      this.phase = 'idle';             // 'idle' | 'selected' | 'solved'
      this.done = false;
      this.stepCount = 0;
      this.solvedCount = 0;
      this.stats = { infeasible: 0, bound: 0, integer: 0, branched: 0 };
      this.unbounded = false;
      this.history = [];               // messages, one per micro-step
      this._makeNode(null, [], null);
    }

    // ---------- helpers ----------
    name(j) { return this.p.names[j]; }
    toUser(zInt) { return this.sign * zInt; }
    get incumbentUserZ() { return this.incumbent === null ? null : this.toUser(this.incumbentZ); }

    _makeNode(parentId, bounds, branch) {
      const parent = parentId === null ? null : this.nodes[parentId];
      const node = {
        id: this.nodes.length,
        parent: parentId,
        depth: parent ? parent.depth + 1 : 0,
        bounds,                       // cumulative branching bounds [{v, type, value}]
        branch,                       // the bound that created this node (null for root)
        parentBoundInt: parent && parent.lp ? parent.lp.zInt : Infinity,
        children: [],
        status: 'open',               // open | current | branched | integer | pruned-bound | infeasible | unbounded
        lp: null,
        order: null,                  // exploration order (1, 2, 3 …)
        decision: '',
        branchVar: null,
      };
      this.nodes.push(node);
      this.open.push(node.id);
      return node;
    }

    _rowsFor(node) {
      const n = this.p.c.length;
      const rows = this.p.constraints.map(k => ({ a: k.a.slice(), sense: k.sense, b: k.b }));
      node.bounds.forEach(bd => {
        const a = new Array(n).fill(0); a[bd.v] = 1;
        rows.push({ a, sense: bd.type, b: bd.value });
      });
      return rows;
    }

    _selectNode() {
      const rule = this.opts.nodeRule;
      let idx;
      if (rule === 'bfs') idx = 0;
      else if (rule === 'best') {
        idx = 0;
        for (let i = 1; i < this.open.length; i++) {
          const a = this.nodes[this.open[i]], b = this.nodes[this.open[idx]];
          if (a.parentBoundInt > b.parentBoundInt + Z_TOL) idx = i;
        }
      } else idx = this.open.length - 1; // dfs: last in, first out
      const id = this.open[idx];
      this.open.splice(idx, 1);
      return id;
    }

    _chooseBranchVar(x) {
      const cands = [];
      x.forEach((v, j) => { if (this.p.integer[j] && !isInt(v)) cands.push(j); });
      if (!cands.length) return null;
      const rule = this.opts.branchRule;
      if (rule === 'first') return { v: cands[0], why: 'it is the first fractional integer variable' };
      if (rule === 'largest') {
        let best = cands[0];
        cands.forEach(j => { if (Math.abs(this.cInt[j]) > Math.abs(this.cInt[best])) best = j; });
        return { v: best, why: 'it has the largest objective coefficient among the fractional variables' };
      }
      // most fractional: fractional part closest to 0.5
      let best = cands[0];
      cands.forEach(j => {
        if (Math.abs(fracPart(x[j]) - 0.5) < Math.abs(fracPart(x[best]) - 0.5) - 1e-12) best = j;
      });
      const why = cands.length > 1
        ? 'it is the most fractional (its fractional part ' + fracPart(x[best]).toFixed(3) + ' is closest to 0.5)'
        : 'it is the only fractional integer variable';
      return { v: best, why };
    }

    // ---------- the algorithm ----------
    step() {
      if (this.done) return null;
      this.stepCount++;
      let msg;
      if (this.phase === 'idle') msg = this._doSelect();
      else if (this.phase === 'selected') msg = this._doSolve();
      else msg = this._doDecide();
      msg.step = this.stepCount;
      this.history.push(msg);
      return msg;
    }

    /** Run micro-steps until the current node is fully processed (or the run ends). */
    stepNode() {
      const out = [];
      do { const m = this.step(); if (!m) break; out.push(m); } while (this.phase !== 'idle' && !this.done);
      return out;
    }

    runToEnd(limit = 5000) {
      let k = 0;
      while (!this.done && k++ < limit) this.step();
    }

    _doSelect() {
      if (this.open.length === 0 || this.unbounded) return this._finish();
      const id = this._selectNode();
      const node = this.nodes[id];
      node.status = 'current';
      this.current = id;
      this.phase = 'selected';
      const ruleTxt = {
        dfs: 'Depth-first search: take the most recently created open node.',
        bfs: 'Breadth-first search: take the oldest open node.',
        best: 'Best-bound: take the open node whose parent has the best LP bound.',
      }[this.opts.nodeRule];
      return {
        nodeId: id, phase: 'select',
        title: 'Select node ' + id,
        text: ruleTxt + ' Open nodes remaining afterwards: ' +
          (this.open.length ? this.open.map(i => 'N' + i).join(', ') : 'none') + '.',
      };
    }

    _doSolve() {
      const node = this.nodes[this.current];
      const res = solveLP(this.cInt, this._rowsFor(node));
      this.solvedCount++;
      node.order = this.solvedCount;
      node.lp = { status: res.status, x: res.x || null, zInt: res.status === 'optimal' ? res.z : null,
                  z: res.status === 'optimal' ? this.toUser(res.z) : null, pivots: res.pivots };
      this.phase = 'solved';
      let text;
      if (res.status === 'optimal') {
        text = 'LP relaxation solved by simplex (' + res.pivots + ' pivots): ' +
          res.x.map((v, j) => this.name(j) + ' = ' + fmt(v)).join(', ') + ', z = ' + fmt(node.lp.z) + '.';
      } else if (res.status === 'infeasible') {
        text = 'The LP relaxation of this node has no feasible solution.';
      } else text = 'The LP relaxation is unbounded.';
      return { nodeId: node.id, phase: 'solve', title: 'Solve LP at node ' + node.id, text };
    }

    _doDecide() {
      const node = this.nodes[this.current];
      const lp = node.lp;
      const sense = this.p.sense;
      const incTxt = this.incumbent === null ? 'no incumbent yet' : 'incumbent z = ' + fmt(this.incumbentUserZ);
      let title, text;

      if (lp.status === 'infeasible') {
        node.status = 'infeasible';
        this.stats.infeasible++;
        title = 'Prune node ' + node.id + ' (infeasible)';
        text = 'An infeasible subproblem contains no integer solutions, so this branch is fathomed.';
      } else if (lp.status !== 'optimal') {
        node.status = 'unbounded';
        this.unbounded = true;
        title = 'Node ' + node.id + ' is unbounded';
        text = 'The LP relaxation is unbounded, so branch-and-bound cannot bound this problem. Stopping.';
      } else if (lp.zInt <= this.incumbentZ + Z_TOL) {
        node.status = 'pruned-bound';
        this.stats.bound++;
        title = 'Prune node ' + node.id + ' (by bound)';
        text = 'Its LP value z = ' + fmt(lp.z) + ' is ' + (sense === 'max' ? 'not better than' : 'not lower than') +
          ' the ' + incTxt + '. No solution in this branch can beat the incumbent, so it is fathomed.';
      } else {
        const choice = this._chooseBranchVar(lp.x);
        if (choice === null) {
          const prev = this.incumbent;
          if (prev !== null) this.nodes[prev].status = 'integer-old';
          node.status = 'integer';
          this.incumbent = node.id;
          this.incumbentZ = lp.zInt;
          this.stats.integer++;
          title = 'New incumbent at node ' + node.id;
          text = 'The LP solution is integer: ' + lp.x.map((v, j) => this.name(j) + ' = ' + fmt(v)).join(', ') +
            ', z = ' + fmt(lp.z) + '. It is ' + (prev === null ? 'the first integer solution found' :
            'better than the previous incumbent (z = ' + fmt(this.toUser(this.nodes[prev].lp.zInt)) + ')') +
            ', so it becomes the incumbent and the node is fathomed (no need to branch).';
          // For best-bound / BFS the incumbent might let us drop open nodes later – they are pruned when solved.
        } else {
          const j = choice.v, val = lp.x[j];
          const lo = Math.floor(val), hi = Math.ceil(val);
          const downB = { v: j, type: '<=', value: lo };
          const upB = { v: j, type: '>=', value: hi };
          node.status = 'branched';
          node.branchVar = j;
          this.stats.branched++;
          // remove the open entries we are about to add in the right order
          const down = this._makeNode(node.id, node.bounds.concat([downB]), downB);
          const up = this._makeNode(node.id, node.bounds.concat([upB]), upB);
          node.children = [down.id, up.id];
          // order on the open list: for DFS the preferred child must be last (top of the stack)
          this.open.splice(this.open.length - 2, 2);
          const first = this.opts.firstChild === 'down' ? down : up;
          const second = first === down ? up : down;
          if (this.opts.nodeRule === 'dfs') this.open.push(second.id, first.id);
          else this.open.push(first.id, second.id);
          title = 'Branch on ' + this.name(j) + ' at node ' + node.id;
          text = 'z = ' + fmt(lp.z) + ' is ' + (this.incumbent === null ? 'promising (' + incTxt + ')'
            : 'better than the ' + incTxt) + ', but ' + this.name(j) + ' = ' + fmt(val) +
            ' is fractional. ' + this.name(j) + ' is chosen because ' + choice.why + '. ' +
            'Create node ' + down.id + ' with ' + this.name(j) + ' ≤ ' + lo + ' and node ' + up.id + ' with ' +
            this.name(j) + ' ≥ ' + hi + '. The region ' + lo + ' < ' + this.name(j) + ' < ' + hi +
            ' is cut away; it contains no integer points.';
        }
      }
      node.decision = text;
      this.current = null;
      this.phase = 'idle';
      return { nodeId: node.id, phase: 'decide', title, text };
    }

    _finish() {
      this.done = true;
      this.phase = 'idle';
      let title, text;
      if (this.unbounded) {
        title = 'Stopped';
        text = 'An unbounded LP relaxation was found, so the algorithm stops without a finite optimum.';
      } else if (this.incumbent === null) {
        title = 'Finished — integer program is infeasible';
        text = 'The open list is empty and no integer solution was found, so the integer program has no feasible solution.';
      } else {
        const inc = this.nodes[this.incumbent];
        inc.status = 'optimal';
        title = 'Finished — optimal solution found';
        text = 'The open list is empty, so the incumbent is optimal: ' +
          inc.lp.x.map((v, j) => this.name(j) + ' = ' + fmt(v)).join(', ') + ', z = ' + fmt(inc.lp.z) +
          '. LP relaxations solved: ' + this.solvedCount + '.';
      }
      return { nodeId: this.incumbent, phase: 'done', title, text };
    }

    maxDepth() { return this.nodes.reduce((d, n) => Math.max(d, n.depth), 0); }
  }

  // ---------- number formatting (decimals + exact fraction when simple) ----------
  function toFrac(v) {
    if (!isFinite(v)) return null;
    for (let d = 2; d <= 200; d++) {
      const nmr = Math.round(v * d);
      if (Math.abs(nmr / d - v) < 1e-9) {
        const g = gcd(Math.abs(nmr), d);
        return { n: nmr / g, d: d / g };
      }
    }
    return null;
  }
  function gcd(a, b) { return b ? gcd(b, a % b) : a; }
  function fmt(v, digits = 3) {
    if (v === null || v === undefined) return '—';
    if (!isFinite(v)) return v > 0 ? '∞' : '−∞';
    if (Math.abs(v - Math.round(v)) < 1e-9) return String(Math.round(v)).replace('-', '−');
    return (+v.toFixed(digits)).toString().replace('-', '−');
  }
  function fmtFrac(v) {
    if (v === null || v === undefined || Math.abs(v - Math.round(v)) < 1e-9) return fmt(v);
    const f = toFrac(v);
    return f && f.d !== 1 ? fmt(v) + ' (' + String(f.n).replace('-', '−') + '/' + f.d + ')' : fmt(v);
  }

  global.BranchAndBound = BranchAndBound;
  global.fmt = fmt;
  global.fmtFrac = fmtFrac;
  global.isIntVal = isInt;
})(typeof window !== 'undefined' ? window : globalThis);

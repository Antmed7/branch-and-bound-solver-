/* =========================================================================
   app.js — user interface: model editor, search tree, graph, inspector
   ========================================================================= */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const SVGNS = 'http://www.w3.org/2000/svg';
  const NAMES = ['x₁', 'x₂'];
  const CONS_COLORS = ['#4f86f7', '#2bb3a3', '#a17cf2', '#f07fb0', '#f0b44c', '#5ec2e8', '#c9d36a'];
  const STATUS = {
    open:           { color: '#64708a', label: 'Open (not solved yet)' },
    current:        { color: '#7aa6ff', label: 'Being processed' },
    branched:       { color: '#4f86f7', label: 'Branched' },
    integer:        { color: '#34c38f', label: 'Integer (incumbent)' },
    'integer-old':  { color: '#8fd9bd', label: 'Integer (later beaten)' },
    optimal:        { color: '#34c38f', label: 'Optimal' },
    'pruned-bound': { color: '#f0b44c', label: 'Pruned by bound' },
    infeasible:     { color: '#ef6b6b', label: 'Pruned: infeasible' },
    unbounded:      { color: '#a17cf2', label: 'Unbounded' },
  };
  const LEGEND_KEYS = ['open', 'branched', 'integer', 'integer-old', 'pruned-bound', 'infeasible'];

  const EXAMPLES = [
    { name: 'Extra-credit problem: max 8x₁ + 11x₂', sense: 'max', c: [8, 11],
      cons: [{ a: [5, 7], sense: '<=', b: 40 }, { a: [4, 2], sense: '<=', b: 24 }], integer: [true, true] },
    { name: 'Textbook: max 5x₁ + 8x₂', sense: 'max', c: [5, 8],
      cons: [{ a: [1, 1], sense: '<=', b: 6 }, { a: [5, 9], sense: '<=', b: 45 }], integer: [true, true] },
    { name: 'Knapsack-like (deeper tree): max 21x₁ + 11x₂', sense: 'max', c: [21, 11],
      cons: [{ a: [7, 4], sense: '<=', b: 13 }], integer: [true, true] },
    { name: 'Minimization: min 4x₁ + 3x₂', sense: 'min', c: [4, 3],
      cons: [{ a: [2, 3], sense: '>=', b: 7 }, { a: [3, 1], sense: '>=', b: 5 }], integer: [true, true] },
    { name: 'LP feasible but IP infeasible: 2x₁ + 2x₂ = 3', sense: 'max', c: [1, 1],
      cons: [{ a: [2, 2], sense: '=', b: 3 }, { a: [1, 0], sense: '<=', b: 2 }], integer: [true, true] },
    { name: 'Mixed-integer: only x₁ integer', sense: 'max', c: [8, 11],
      cons: [{ a: [5, 7], sense: '<=', b: 40 }, { a: [4, 2], sense: '<=', b: 24 }], integer: [true, false] },
  ];

  // ---------------------------------------------------------------- state
  const S = {
    model: null,
    bnb: null,
    steps: 0,
    selected: 0,
    timer: null,
    valid: true,
  };

  function el(tag, attrs, parent, text) {
    const e = document.createElementNS(SVGNS, tag);
    if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (text !== undefined) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  function esc(s) { return String(s).replace(/[&<>]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch])); }
  const SYM = { '<=': '≤', '>=': '≥', '=': '=' };

  function linExpr(a) {
    let out = '';
    a.forEach((v, j) => {
      if (Math.abs(v) < 1e-12) return;
      const absTxt = Math.abs(v) === 1 ? '' : fmt(Math.abs(v));
      if (out === '') out += (v < 0 ? '−' : '') + absTxt + NAMES[j];
      else out += (v < 0 ? ' − ' : ' + ') + absTxt + NAMES[j];
    });
    return out || '0';
  }

  // ---------------------------------------------------------------- model editor
  function loadExample(ex) {
    $('objSense').value = ex.sense;
    $('c1').value = ex.c[0];
    $('c2').value = ex.c[1];
    $('int1').checked = ex.integer[0];
    $('int2').checked = ex.integer[1];
    renderConsList(ex.cons);
    rebuild();
  }

  function renderConsList(cons) {
    const list = $('consList');
    list.innerHTML = '';
    cons.forEach((k, i) => {
      const row = document.createElement('div');
      row.className = 'cons-row';
      row.innerHTML =
        '<span class="badge" style="background:' + CONS_COLORS[i % CONS_COLORS.length] + '">' + (i + 1) + '</span>' +
        '<input class="num a1" type="number" step="any" value="' + k.a[0] + '" aria-label="coefficient of x1">' +
        '<span class="mvar">x<sub>1</sub>+</span>' +
        '<input class="num a2" type="number" step="any" value="' + k.a[1] + '" aria-label="coefficient of x2">' +
        '<span class="mvar">x<sub>2</sub></span>' +
        '<select class="sense" aria-label="sense"><option value="<=">≤</option><option value=">=">≥</option><option value="=">=</option></select>' +
        '<input class="num b" type="number" step="any" value="' + k.b + '" aria-label="right-hand side">' +
        '<button class="icon-btn del" title="Remove constraint">✕</button>';
      row.querySelector('.sense').value = k.sense;
      row.querySelector('.del').addEventListener('click', () => {
        const cur = readCons(); cur.splice(i, 1); renderConsList(cur); rebuild();
      });
      list.appendChild(row);
    });
  }

  function readCons() {
    return [...document.querySelectorAll('#consList .cons-row')].map(r => ({
      a: [parseFloat(r.querySelector('.a1').value), parseFloat(r.querySelector('.a2').value)],
      sense: r.querySelector('.sense').value,
      b: parseFloat(r.querySelector('.b').value),
    }));
  }

  function readModel() {
    const c = [parseFloat($('c1').value), parseFloat($('c2').value)];
    const cons = readCons();
    const nums = c.concat(...cons.map(k => k.a.concat([k.b])));
    return {
      valid: nums.every(v => isFinite(v)),
      sense: $('objSense').value,
      c, constraints: cons,
      integer: [$('int1').checked, $('int2').checked],
      names: NAMES,
    };
  }

  function readOpts() {
    return { nodeRule: $('nodeRule').value, branchRule: $('branchRule').value, firstChild: $('firstChild').value };
  }

  function rebuild() {
    stopPlay();
    const m = readModel();
    S.valid = m.valid;
    if (!m.valid) { renderInvalid(); return; }
    S.model = m;
    S.bnb = new BranchAndBound(m, readOpts());
    S.steps = 0;
    S.selected = 0;
    S.view = computeView();
    renderFormulation();
    renderLPRelax();
    render();
  }

  function replayTo(k) {
    S.bnb = new BranchAndBound(S.model, readOpts());
    for (let i = 0; i < k; i++) S.bnb.step();
    S.steps = S.bnb.stepCount;
    const last = S.bnb.history[S.bnb.history.length - 1];
    S.selected = last && last.nodeId !== null ? last.nodeId : 0;
  }

  // ---------------------------------------------------------------- actions
  function doStep() {
    if (!S.valid || S.bnb.done) return;
    const m = S.bnb.step();
    S.steps = S.bnb.stepCount;
    if (m && m.nodeId !== null) S.selected = m.nodeId;
    render();
  }
  function doNode() {
    if (!S.valid || S.bnb.done) return;
    const ms = S.bnb.stepNode();
    S.steps = S.bnb.stepCount;
    const m = ms[ms.length - 1];
    if (m && m.nodeId !== null) S.selected = m.nodeId;
    render();
  }
  function doBack() {
    if (!S.valid || S.steps === 0) return;
    stopPlay();
    replayTo(S.steps - 1);
    render();
  }
  function doRun() {
    if (!S.valid) return;
    stopPlay();
    S.bnb.runToEnd();
    S.steps = S.bnb.stepCount;
    S.selected = S.bnb.incumbent !== null ? S.bnb.incumbent : 0;
    render();
  }
  function togglePlay() {
    if (S.timer) { stopPlay(); render(); return; }
    if (!S.valid || S.bnb.done) return;
    const tick = () => {
      doStep();
      if (S.bnb.done) { stopPlay(); render(); return; }
      S.timer = setTimeout(tick, +$('speed').value);
    };
    S.timer = setTimeout(tick, 10);
    render();
  }
  function stopPlay() { if (S.timer) clearTimeout(S.timer); S.timer = null; }

  // ---------------------------------------------------------------- left column renders
  function renderInvalid() {
    $('formulation').innerHTML = '<p class="hint" style="color:var(--red)">Please enter a number in every field.</p>';
  }

  function renderFormulation() {
    const m = S.model;
    const ints = NAMES.filter((_, j) => m.integer[j]);
    let h = '<div><span class="lbl">' + (m.sense === 'max' ? 'Maximize' : 'Minimize') + '</span></div>';
    h += '<div class="eq">z = ' + linExpr(m.c) + '</div>';
    h += '<div><span class="lbl">Subject to</span></div>';
    m.constraints.forEach((k, i) => {
      h += '<div class="eq"><span class="badge" style="background:' + CONS_COLORS[i % CONS_COLORS.length] +
        ';width:17px;height:17px;font-size:10px;font-style:normal;margin-right:6px;vertical-align:2px">' + (i + 1) + '</span>' +
        linExpr(k.a) + ' ' + SYM[k.sense] + ' ' + fmt(k.b) + '</div>';
    });
    h += '<div class="eq">x₁, x₂ ≥ 0' + (ints.length ? ', &nbsp; ' + ints.join(', ') + ' ∈ ℤ' : '') + '</div>';
    if (ints.length === 1) h += '<p class="hint">Mixed-integer program: only ' + ints[0] + ' must be integer.</p>';
    if (!ints.length) h += '<p class="hint">No integer variables: the LP relaxation is already the answer.</p>';
    $('formulation').innerHTML = h;
  }

  function renderLPRelax() {
    const m = S.model;
    const sign = m.sense === 'max' ? 1 : -1;
    const res = solveLP(m.c.map(v => sign * v), m.constraints);
    S.rootLP = res;
    let h;
    if (res.status === 'optimal') {
      const z = sign * res.z;
      const binding = m.constraints.map((k, i) => {
        const lhs = k.a[0] * res.x[0] + k.a[1] * res.x[1];
        return Math.abs(lhs - k.b) < 1e-7 ? i + 1 : null;
      }).filter(v => v !== null);
      h = '<div class="kv">' +
        '<span>x₁*</span><b>' + fmtFrac(res.x[0]) + '</b>' +
        '<span>x₂*</span><b>' + fmtFrac(res.x[1]) + '</b>' +
        '<span>z*<sub>LP</sub></span><b class="big-z">' + fmtFrac(z) + '</b>' +
        '<span>Binding</span><b>' + (binding.length ? 'constraint ' + binding.join(' & ') : 'none') + '</b>' +
        '<span>Simplex</span><b>' + res.pivots + ' pivots</b></div>';
      const frac = res.x.map((v, j) => m.integer[j] && !isIntVal(v) ? NAMES[j] : null).filter(Boolean);
      h += '<p class="hint">' + (frac.length
        ? 'Not integer (' + frac.join(', ') + ' fractional), so we must branch. The integer optimum satisfies z ' +
          (m.sense === 'max' ? '≤ ' : '≥ ') + fmt(z) + '.'
        : 'The LP optimum is already integer, so it solves the integer program.') + '</p>';
    } else {
      h = '<p class="hint">The LP relaxation is <b>' + res.status + '</b>.</p>';
    }
    $('lpRelax').innerHTML = h;
  }

  // ---------------------------------------------------------------- main render
  function render() {
    if (!S.valid) return;
    const b = S.bnb;
    $('sStep').textContent = S.steps;
    $('sSolved').textContent = b.solvedCount;
    $('sOpen').textContent = b.open.length;
    $('sInc').textContent = b.incumbent === null ? '—' : fmt(b.incumbentUserZ);

    const last = b.history[b.history.length - 1];
    document.querySelectorAll('#phaseTabs span').forEach(s => s.classList.toggle('on', !!last && s.dataset.p === last.phase));
    const msg = $('curMsg');
    if (!last) {
      msg.className = 'msg';
      msg.innerHTML = '<h3>Ready</h3>The root node N0 is the LP relaxation of the whole problem. Press <b>Next step</b> to select it.';
    } else {
      msg.className = 'msg' + (last.phase === 'done' ? ' done' : '');
      msg.innerHTML = '<h3>Step ' + last.step + ' · ' + esc(last.title) + '</h3>' + esc(last.text);
    }

    $('btnBack').disabled = S.steps === 0;
    ['btnStep', 'btnNode', 'btnRun'].forEach(id => $(id).disabled = b.done);
    $('btnPlay').disabled = b.done && !S.timer;
    $('btnPlay').textContent = S.timer ? '❚❚ Pause' : '▶ Auto-play';
    $('btnPlay').classList.toggle('playing', !!S.timer);

    renderTree();
    renderGraph();
    renderInspector();
    renderResults();
    renderLog();
  }

  // ---------------------------------------------------------------- tree
  function renderLegend() {
    $('legend').innerHTML = LEGEND_KEYS.map(k => '<span><i style="background:' + STATUS[k].color + '"></i>' + STATUS[k].label + '</span>').join('');
  }

  function renderTree() {
    const svg = $('treeSvg');
    svg.innerHTML = '';
    const nodes = S.bnb.nodes;
    const W = 132, H = 62, HG = 18, VG = 54, PAD = 14;
    let nextX = 0;
    const pos = {};
    (function place(id) {
      const nd = nodes[id];
      if (!nd.children.length) { pos[id] = { x: nextX }; nextX += W + HG; }
      else {
        nd.children.forEach(place);
        pos[id] = { x: (pos[nd.children[0]].x + pos[nd.children[nd.children.length - 1]].x) / 2 };
      }
      pos[id].y = nd.depth * (H + VG);
    })(0);
    const maxDepth = S.bnb.maxDepth();
    const cw = nextX - HG + 2 * PAD, ch = (maxDepth + 1) * H + maxDepth * VG + 2 * PAD;
    svg.setAttribute('viewBox', '0 0 ' + cw + ' ' + ch);
    svg.setAttribute('width', cw);
    svg.setAttribute('height', ch);
    svg.style.maxWidth = $('fitTree').checked ? '100%' : 'none';
    svg.style.height = 'auto';
    const g = el('g', { transform: 'translate(' + PAD + ',' + PAD + ')' }, svg);

    // edges first
    nodes.forEach(nd => {
      if (nd.parent === null) return;
      const p = pos[nd.parent], c = pos[nd.id];
      const x1 = p.x + W / 2, y1 = p.y + H, x2 = c.x + W / 2, y2 = c.y;
      const my = (y1 + y2) / 2;
      const pruned = ['pruned-bound', 'infeasible'].includes(nd.status);
      el('path', { d: 'M' + x1 + ',' + y1 + ' C' + x1 + ',' + my + ' ' + x2 + ',' + my + ' ' + x2 + ',' + y2,
        fill: 'none', stroke: pruned ? '#4a556f' : '#5d6c8d', 'stroke-width': 1.6,
        'stroke-dasharray': nd.status === 'open' ? '4 4' : 'none' }, g);
      const label = NAMES[nd.branch.v] + ' ' + SYM[nd.branch.type] + ' ' + nd.branch.value;
      const lx = (x1 + x2) / 2, ly = my;
      el('rect', { x: lx - 30, y: ly - 9, width: 60, height: 18, rx: 4, class: 'edge-bg' }, g);
      el('text', { x: lx, y: ly + 4, 'text-anchor': 'middle', class: 'edge-lbl' }, g, label);
    });

    // nodes
    nodes.forEach(nd => {
      const p = pos[nd.id];
      const st = STATUS[nd.status];
      const grp = el('g', { class: 'tnode' + (nd.id === S.selected ? ' sel' : '') + (nd.status === 'current' ? ' current' : ''),
        transform: 'translate(' + p.x + ',' + p.y + ')', tabindex: 0 }, g);
      el('rect', { x: 0, y: 0, width: W, height: H, rx: 10, fill: '#151e33' }, grp);
      el('rect', { class: 'box', x: 0, y: 0, width: W, height: H, rx: 10, fill: st.color, 'fill-opacity': nd.status === 'open' ? 0.06 : 0.2,
        stroke: st.color, 'stroke-width': nd.status === 'optimal' ? 3 : 2, 'stroke-dasharray': nd.status === 'open' ? '5 4' : 'none' }, grp);
      const head = 'N' + nd.id + (nd.order ? ' · #' + nd.order : '') + (nd.status === 'optimal' ? '  ★' : '');
      el('text', { x: 10, y: 18, class: 't1' }, grp, head);
      let t2 = '', t3 = '';
      if (!nd.lp) { t2 = 'not solved yet'; t3 = nd.status === 'current' ? 'selected' : 'open'; }
      else if (nd.lp.status === 'infeasible') { t2 = 'LP infeasible'; t3 = '✕ pruned'; }
      else if (nd.lp.status !== 'optimal') { t2 = 'LP ' + nd.lp.status; }
      else {
        t2 = 'z = ' + fmt(nd.lp.z, 2);
        t3 = '(' + nd.lp.x.map(v => fmt(v, 2)).join(', ') + ')';
      }
      el('text', { x: 10, y: 36, class: 't2' }, grp, t2);
      el('text', { x: 10, y: 52, class: 't3' }, grp, t3);
      // small status tag at right
      const tag = { 'pruned-bound': 'bound', infeasible: 'infeas.', integer: 'integer', 'integer-old': 'integer', optimal: 'optimal', branched: 'branch' }[nd.status];
      if (tag) {
        el('text', { x: W - 8, y: 18, 'text-anchor': 'end', style: 'font-size:10px;font-weight:900;fill:' + st.color }, grp, tag);
      }
      grp.addEventListener('click', () => { S.selected = nd.id; render(); });
      grp.addEventListener('keydown', e => { if (e.key === 'Enter') { S.selected = nd.id; render(); } });
      const tt = el('title', null, grp); tt.textContent = 'Node ' + nd.id + ': ' + st.label;
    });
  }

  // ---------------------------------------------------------------- graph helpers
  function clip(poly, a1, a2, b) { // keep a1*x + a2*y <= b
    const out = [];
    const n = poly.length;
    for (let i = 0; i < n; i++) {
      const P = poly[i], Q = poly[(i + 1) % n];
      const fp = a1 * P[0] + a2 * P[1] - b, fq = a1 * Q[0] + a2 * Q[1] - b;
      if (fp <= 1e-9) out.push(P);
      if ((fp < -1e-9 && fq > 1e-9) || (fp > 1e-9 && fq < -1e-9)) {
        const t = fp / (fp - fq);
        out.push([P[0] + t * (Q[0] - P[0]), P[1] + t * (Q[1] - P[1])]);
      }
    }
    return out;
  }
  function clipBy(poly, k) {
    if (k.sense === '<=' || k.sense === '=') poly = clip(poly, k.a[0], k.a[1], k.b);
    if (k.sense === '>=' || k.sense === '=') poly = clip(poly, -k.a[0], -k.a[1], -k.b);
    return poly;
  }
  function boundToCons(bd) { const a = [0, 0]; a[bd.v] = 1; return { a, sense: bd.type, b: bd.value }; }
  function region(extra, box) {
    let poly = [[0, 0], [box, 0], [box, box], [0, box]];
    S.model.constraints.concat(extra || []).forEach(k => { if (poly.length) poly = clipBy(poly, k); });
    return poly;
  }
  function niceStep(range) {
    const raw = range / 10;
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    for (const m of [1, 2, 5, 10]) if (m * p >= raw) return Math.max(m * p, 1e-9);
    return 10 * p;
  }

  function computeView() {
    const BIG = 1e4;
    const pts = [];
    const reg = region([], BIG);
    const bounded = reg.length > 0 && reg.every(p => p[0] < BIG * 0.999 && p[1] < BIG * 0.999);
    reg.forEach(p => { if (p[0] < BIG * 0.999 && p[1] < BIG * 0.999) pts.push(p); });
    if (!bounded || !pts.length) S.model.constraints.forEach(k => {
      if (k.a[0] > 0 && k.b / k.a[0] > 0) pts.push([k.b / k.a[0], 0]);
      if (k.a[1] > 0 && k.b / k.a[1] > 0) pts.push([0, k.b / k.a[1]]);
    });
    let xm = Math.max(2, ...pts.map(p => p[0])), ym = Math.max(2, ...pts.map(p => p[1]));
    xm = Math.min(Math.ceil(xm * 1.12 + 0.3), 1000);
    ym = Math.min(Math.ceil(ym * 1.12 + 0.3), 1000);
    return { xmax: xm, ymax: ym };
  }

  // ---------------------------------------------------------------- graph
  function renderGraph() {
    const svg = $('graphSvg');
    svg.innerHTML = '';
    const Wd = 640, Ht = 440, L = 48, R = 18, T = 16, B = 40;
    const { xmax, ymax } = S.view;
    const sx = x => L + (x / xmax) * (Wd - L - R);
    const sy = y => Ht - B - (y / ymax) * (Ht - T - B);
    const pts = poly => poly.map(p => sx(p[0]).toFixed(1) + ',' + sy(p[1]).toFixed(1)).join(' ');
    const node = S.bnb.nodes[S.selected] || S.bnb.nodes[0];
    const box = Math.max(xmax, ymax) * 4;

    const defs = el('defs', null, svg);
    const clipP = el('clipPath', { id: 'plotClip' }, defs);
    el('rect', { x: L, y: T, width: Wd - L - R, height: Ht - T - B }, clipP);
    const hatch = el('pattern', { id: 'hatch', width: 7, height: 7, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' }, defs);
    el('line', { x1: 0, y1: 0, x2: 0, y2: 7, stroke: '#ef6b6b', 'stroke-width': 2.5, 'stroke-opacity': .55 }, hatch);

    // grid + axes
    const ax = el('g', { class: 'axis' }, svg);
    const stx = niceStep(xmax), sty = niceStep(ymax);
    for (let x = 0; x <= xmax + 1e-9; x += stx) {
      el('line', { x1: sx(x), y1: T, x2: sx(x), y2: Ht - B, stroke: '#1f2a44' }, ax);
      el('text', { x: sx(x), y: Ht - B + 16, 'text-anchor': 'middle' }, ax, fmt(x));
    }
    for (let y = 0; y <= ymax + 1e-9; y += sty) {
      el('line', { x1: L, y1: sy(y), x2: Wd - R, y2: sy(y), stroke: '#1f2a44' }, ax);
      el('text', { x: L - 8, y: sy(y) + 4, 'text-anchor': 'end' }, ax, fmt(y));
    }
    el('line', { x1: L, y1: sy(0), x2: Wd - R, y2: sy(0), stroke: '#8a97b3', 'stroke-width': 1.4 }, ax);
    el('line', { x1: sx(0), y1: T, x2: sx(0), y2: Ht - B, stroke: '#8a97b3', 'stroke-width': 1.4 }, ax);
    el('text', { x: Wd - R, y: Ht - 6, 'text-anchor': 'end', style: 'font-size:13px;font-style:italic;fill:#e6ebf5' }, ax, 'x₁');
    el('text', { x: 12, y: T + 10, style: 'font-size:13px;font-style:italic;fill:#e6ebf5' }, ax, 'x₂');

    const plot = el('g', { 'clip-path': 'url(#plotClip)' }, svg);
    const drawPoly = (poly, attrs) => {
      if (poly.length >= 3) el('polygon', Object.assign({ points: pts(poly) }, attrs), plot);
      else if (poly.length === 2) el('polyline', Object.assign({ points: pts(poly) }, attrs, { fill: 'none', 'stroke-width': 5 }), plot);
    };

    // original LP feasible region
    const base = region([], box);
    drawPoly(base, { fill: '#4f86f7', 'fill-opacity': 0.1, stroke: '#4f86f7', 'stroke-opacity': 0.35 });

    // node region
    const nodeCons = node.bounds.map(boundToCons);
    const nreg = node.id === 0 ? base : region(nodeCons, box);
    if (node.id !== 0 && nreg.length) drawPoly(nreg, { fill: '#7aa6ff', 'fill-opacity': 0.28, stroke: '#7aa6ff', 'stroke-width': 2 });

    // cut-away strip when the node branched
    if (node.status === 'branched' && node.lp && node.lp.x) {
      const j = node.branchVar, v = node.lp.x[j];
      const lo = Math.floor(v), hi = Math.ceil(v);
      const a = [0, 0]; a[j] = 1;
      let strip = clip(nreg, a[0], a[1], hi);
      strip = clip(strip, -a[0], -a[1], -lo);
      drawPoly(strip, { fill: 'url(#hatch)', stroke: '#ef6b6b', 'stroke-opacity': .6 });
    }

    // constraint lines
    S.model.constraints.forEach((k, i) => {
      const seg = lineInBox(k.a[0], k.a[1], k.b, xmax, ymax);
      if (!seg) return;
      const col = CONS_COLORS[i % CONS_COLORS.length];
      el('line', { x1: sx(seg[0][0]), y1: sy(seg[0][1]), x2: sx(seg[1][0]), y2: sy(seg[1][1]), stroke: col, 'stroke-width': 2 }, plot);
      const lp = seg[0][1] > seg[1][1] ? seg[0] : seg[1];
      const tx = Math.min(Math.max(sx(lp[0]) + 8, L + 10), Wd - R - 12), ty = Math.min(Math.max(sy(lp[1]) + 14, T + 12), Ht - B - 8);
      el('circle', { cx: tx, cy: ty - 4, r: 8, fill: col }, plot);
      el('text', { x: tx, y: ty, 'text-anchor': 'middle', style: 'font-size:10px;font-weight:900;fill:#fff' }, plot, i + 1);
    });

    // branching bound lines of the selected node
    node.bounds.forEach(bd => {
      const a = [0, 0]; a[bd.v] = 1;
      const seg = lineInBox(a[0], a[1], bd.value, xmax, ymax);
      if (!seg) return;
      el('line', { x1: sx(seg[0][0]), y1: sy(seg[0][1]), x2: sx(seg[1][0]), y2: sy(seg[1][1]), stroke: '#f0b44c', 'stroke-width': 1.8, 'stroke-dasharray': '6 4' }, plot);
      const lx = bd.v === 0 ? sx(bd.value) + 4 : Wd - R - 70, ly = bd.v === 0 ? T + 14 : sy(bd.value) - 5;
      el('text', { x: lx, y: ly, style: 'font-size:11.5px;font-family:JetBrains Mono,monospace;fill:#f0b44c' }, plot, NAMES[bd.v] + ' ' + SYM[bd.type] + ' ' + bd.value);
    });

    // integer lattice
    if ($('showLattice').checked && (xmax + 1) * (ymax + 1) <= 3000) {
      const inPoly = (x, y, cons) => cons.every(k => {
        const lhs = k.a[0] * x + k.a[1] * y;
        return k.sense === '<=' ? lhs <= k.b + 1e-9 : k.sense === '>=' ? lhs >= k.b - 1e-9 : Math.abs(lhs - k.b) < 1e-9;
      });
      const allCons = S.model.constraints.concat(nodeCons);
      for (let x = 0; x <= xmax; x++) for (let y = 0; y <= ymax; y++) {
        const feas = inPoly(x, y, S.model.constraints);
        const inNode = feas && inPoly(x, y, allCons);
        el('circle', { cx: sx(x), cy: sy(y), r: inNode ? 3.6 : feas ? 2.8 : 1.6,
          fill: inNode ? '#ffffff' : feas ? '#9fb0d0' : '#3a4664' }, plot);
      }
    }

    // objective line through node's LP optimum
    const c = S.model.c;
    if ($('showObj').checked && node.lp && node.lp.status === 'optimal') {
      const seg = lineInBox(c[0], c[1], node.lp.z, xmax, ymax);
      if (seg) {
        el('line', { x1: sx(seg[0][0]), y1: sy(seg[0][1]), x2: sx(seg[1][0]), y2: sy(seg[1][1]), stroke: '#e6ebf5', 'stroke-width': 1.4, 'stroke-dasharray': '3 4', 'stroke-opacity': .8 }, plot);
      }
    }

    // all LP optima
    if ($('showAllLP').checked) {
      S.bnb.nodes.forEach(nd => {
        if (!nd.lp || nd.lp.status !== 'optimal' || nd.id === node.id) return;
        const col = STATUS[nd.status].color;
        el('circle', { cx: sx(nd.lp.x[0]), cy: sy(nd.lp.x[1]), r: 5, fill: col, stroke: '#0f1729', 'stroke-width': 1.5 }, plot);
        el('text', { x: sx(nd.lp.x[0]) + 7, y: sy(nd.lp.x[1]) + 12, style: 'font-size:10.5px;font-weight:700;fill:' + col }, plot, 'N' + nd.id);
      });
    }

    // incumbent
    if (S.bnb.incumbent !== null) {
      const inc = S.bnb.nodes[S.bnb.incumbent].lp.x;
      el('path', { d: starPath(sx(inc[0]), sy(inc[1]), 11, 5), fill: '#34c38f', stroke: '#0f1729', 'stroke-width': 1.5 }, plot);
    }

    // selected node's LP optimum
    if (node.lp && node.lp.status === 'optimal') {
      const X = sx(node.lp.x[0]), Y = sy(node.lp.x[1]);
      el('circle', { cx: X, cy: Y, r: 7, fill: STATUS[node.status].color, stroke: '#fff', 'stroke-width': 2 }, plot);
      const label = 'N' + node.id + ' (' + node.lp.x.map(v => fmt(v, 2)).join(', ') + ')  z = ' + fmt(node.lp.z, 2);
      const tx = X > Wd * 0.6 ? X - 10 : X + 10;
      const anchor = X > Wd * 0.6 ? 'end' : 'start';
      const ty = Y < T + 30 ? Y + 22 : Y - 12;
      el('text', { x: tx, y: ty, 'text-anchor': anchor, style: 'font-size:12.5px;font-weight:900;fill:#fff;paint-order:stroke;stroke:#0f1729;stroke-width:4px' }, plot, label);
    }

    $('graphTitle').textContent = 'Feasible region — node N' + node.id;
    let hint;
    if (node.id === 0) hint = 'Blue: LP feasible region of the root. Dots: integer points (bright = feasible). Dashed line: objective iso-line through the LP optimum.';
    else if (!nreg.length || (node.lp && node.lp.status === 'infeasible')) hint = 'Node N' + node.id + ' adds ' + node.bounds.map(bd => NAMES[bd.v] + ' ' + SYM[bd.type] + ' ' + bd.value).join(', ') + '. Its region is empty, so the LP is infeasible.';
    else hint = 'Light-blue: region of node N' + node.id + ' (original constraints + amber branching bounds). White dots are the integer points that remain in this subproblem.';
    if (node.status === 'branched') hint += ' Red hatching: the strip removed by branching (contains no integer points).';
    if (S.bnb.incumbent !== null) hint += ' Green star: incumbent.';
    $('graphHint').textContent = hint;
  }

  function lineInBox(a1, a2, b, xmax, ymax) {
    const P = [];
    const push = (x, y) => { if (x >= -1e-9 && x <= xmax + 1e-9 && y >= -1e-9 && y <= ymax + 1e-9) P.push([x, y]); };
    if (Math.abs(a2) > 1e-12) { push(0, b / a2); push(xmax, (b - a1 * xmax) / a2); }
    if (Math.abs(a1) > 1e-12) { push(b / a1, 0); push((b - a2 * ymax) / a1, ymax); }
    if (P.length < 2) return null;
    // farthest pair
    let best = [P[0], P[1]], d = -1;
    for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) {
      const dd = (P[i][0] - P[j][0]) ** 2 + (P[i][1] - P[j][1]) ** 2;
      if (dd > d) { d = dd; best = [P[i], P[j]]; }
    }
    return best;
  }
  function starPath(cx, cy, R, r) {
    let d = '';
    for (let i = 0; i < 10; i++) {
      const ang = -Math.PI / 2 + i * Math.PI / 5, rad = i % 2 ? r : R;
      d += (i ? 'L' : 'M') + (cx + rad * Math.cos(ang)).toFixed(1) + ',' + (cy + rad * Math.sin(ang)).toFixed(1);
    }
    return d + 'Z';
  }

  // ---------------------------------------------------------------- inspector
  function renderInspector() {
    const b = S.bnb;
    const nd = b.nodes[S.selected];
    if (!nd) { $('inspector').innerHTML = ''; return; }
    const st = STATUS[nd.status];
    $('inspTitle').innerHTML = 'Node inspector — N' + nd.id;
    let h = '<span class="pill" style="background:' + st.color + '">' + st.label + '</span>';
    h += '<div class="kv">';
    h += '<span>Depth</span><b>' + nd.depth + '</b>';
    h += '<span>Parent</span><b>' + (nd.parent === null ? '— (root)' : '<span class="linkish" data-n="' + nd.parent + '">N' + nd.parent + '</span>') + '</b>';
    h += '<span>Solved as</span><b>' + (nd.order ? '#' + nd.order + ' of ' + b.solvedCount : 'not yet') + '</b>';
    if (nd.lp && nd.lp.status === 'optimal') {
      h += '<span>x₁</span><b>' + fmtFrac(nd.lp.x[0]) + '</b>';
      h += '<span>x₂</span><b>' + fmtFrac(nd.lp.x[1]) + '</b>';
      h += '<span>z (LP bound)</span><b>' + fmtFrac(nd.lp.z) + '</b>';
    } else if (nd.lp) h += '<span>LP</span><b>' + nd.lp.status + '</b>';
    if (nd.children.length) h += '<span>Children</span><b>' + nd.children.map(c =>
      '<span class="linkish" data-n="' + c + '">N' + c + '</span> (' + NAMES[b.nodes[c].branch.v] + ' ' + SYM[b.nodes[c].branch.type] + ' ' + b.nodes[c].branch.value + ')').join(', ') + '</b>';
    h += '</div>';

    // subproblem model
    const m = S.model;
    h += '<div class="insp-model"><b>' + (m.sense === 'max' ? 'max' : 'min') + '</b> z = ' + linExpr(m.c) + '<br><b>s.t.</b> ';
    h += m.constraints.map(k => linExpr(k.a) + ' ' + SYM[k.sense] + ' ' + fmt(k.b)).join('<br>&emsp;&nbsp;&nbsp;');
    nd.bounds.forEach(bd => { h += '<br>&emsp;&nbsp;&nbsp;<span class="added">' + NAMES[bd.v] + ' ' + SYM[bd.type] + ' ' + bd.value + '</span>'; });
    h += '<br>&emsp;&nbsp;&nbsp;x₁, x₂ ≥ 0 <span style="color:var(--muted);font-size:13px">(LP relaxation)</span></div>';
    if (nd.bounds.length) h += '<p class="hint"><span style="color:var(--amber)">Amber</span> rows are branching constraints added on the path from the root.</p>';

    h += '<div class="decision">' + (nd.decision ? esc(nd.decision) :
      nd.status === 'current' ? 'This node is being processed right now.' : 'Waiting in the open list.') + '</div>';
    $('inspector').innerHTML = h;
    $('inspector').querySelectorAll('.linkish').forEach(s => s.addEventListener('click', () => { S.selected = +s.dataset.n; render(); }));
  }

  // ---------------------------------------------------------------- results
  function renderResults() {
    const b = S.bnb;
    const box = $('results');
    if (!b.done) {
      box.innerHTML = '<p class="hint">Results appear when the open list is empty. Press <b>Run to the end</b> to jump there.' +
        (b.incumbent !== null ? '<br>Current incumbent: (' + b.nodes[b.incumbent].lp.x.map(v => fmt(v)).join(', ') + '), z = ' + fmt(b.incumbentUserZ) + '.' : '') + '</p>';
      return;
    }
    if (b.incumbent === null) {
      box.innerHTML = '<p><b style="color:var(--red)">' + (b.unbounded ? 'Unbounded LP relaxation.' : 'The integer program is infeasible.') + '</b></p>' + statsTable();
      return;
    }
    const inc = b.nodes[b.incumbent].lp;
    let h = '<div class="kv"><span>Optimal x₁</span><b>' + fmt(inc.x[0]) + '</b><span>Optimal x₂</span><b>' + fmt(inc.x[1]) + '</b></div>';
    h += '<div style="margin-top:6px"><span class="hint">Optimal objective value</span><div class="res-z">z* = ' + fmt(inc.z) + '</div></div>';
    h += statsTable();
    box.innerHTML = h;
  }
  function statsTable() {
    const b = S.bnb;
    const lpz = b.nodes[0].lp && b.nodes[0].lp.status === 'optimal' ? b.nodes[0].lp.z : null;
    const ipz = b.incumbentUserZ;
    const rows = [
      ['Nodes explored (LPs solved)', b.solvedCount],
      ['Nodes created', b.nodes.length],
      ['Nodes branched', b.stats.branched],
      ['Pruned by bound', b.stats.bound],
      ['Pruned as infeasible', b.stats.infeasible],
      ['Integer solutions found', b.stats.integer],
      ['Max tree depth', b.maxDepth()],
      ['LP relaxation bound', lpz === null ? '—' : fmt(lpz)],
    ];
    if (lpz !== null && ipz !== null) rows.push(['Integrality gap |z*LP − z*IP|', fmt(Math.abs(lpz - ipz))]);
    rows.push(['Rules used', { dfs: 'DFS', bfs: 'BFS', best: 'Best-bound' }[b.opts.nodeRule] + ' / ' +
      { most: 'most frac.', first: 'first frac.', largest: 'largest coef.' }[b.opts.branchRule]]);
    return '<table>' + rows.map(r => '<tr><td>' + r[0] + '</td><td>' + r[1] + '</td></tr>').join('') + '</table>';
  }

  // ---------------------------------------------------------------- log
  function renderLog() {
    const ol = $('log');
    const hist = S.bnb.history;
    ol.innerHTML = hist.map((m, i) => '<li data-n="' + (m.nodeId === null ? '' : m.nodeId) + '" class="' + (i === hist.length - 1 ? 'last' : '') + '">' +
      '<small>' + m.step + '</small><b>' + esc(m.title) + '</b></li>').join('') ||
      '<li class="hint" style="cursor:default">No steps yet.</li>';
    ol.querySelectorAll('li[data-n]').forEach(li => li.addEventListener('click', () => {
      if (li.dataset.n !== '') { S.selected = +li.dataset.n; render(); }
    }));
    ol.scrollTop = ol.scrollHeight;
  }

  // ---------------------------------------------------------------- wire-up
  function init() {
    const sel = $('exampleSel');
    EXAMPLES.forEach((ex, i) => { const o = document.createElement('option'); o.value = i; o.textContent = ex.name; sel.appendChild(o); });
    sel.addEventListener('change', () => { if (sel.value !== '') loadExample(EXAMPLES[+sel.value]); });

    let deb;
    const onEdit = () => { clearTimeout(deb); deb = setTimeout(() => { S.model = null; rebuild(); }, 250); };
    document.querySelector('.col-left').addEventListener('input', e => {
      if (e.target.closest('#exampleSel') || e.target.closest('.setting')) return;
      onEdit();
    });
    document.querySelector('.col-left').addEventListener('change', e => {
      if (e.target.matches('select.sense, #objSense, #int1, #int2')) onEdit();
    });
    ['nodeRule', 'branchRule', 'firstChild'].forEach(id => $(id).addEventListener('change', () => { rebuild(); }));
    $('addCons').addEventListener('click', () => {
      const cur = readCons(); if (cur.length >= 7) return;
      cur.push({ a: [1, 1], sense: '<=', b: 10 }); renderConsList(cur); rebuild();
    });

    $('btnStep').addEventListener('click', doStep);
    $('btnNode').addEventListener('click', doNode);
    $('btnBack').addEventListener('click', doBack);
    $('btnRun').addEventListener('click', doRun);
    $('btnPlay').addEventListener('click', togglePlay);
    $('btnReset').addEventListener('click', rebuild);
    ['showLattice', 'showObj', 'showAllLP'].forEach(id => $(id).addEventListener('change', renderGraph));
    $('fitTree').addEventListener('change', renderTree);

    document.addEventListener('keydown', e => {
      if (e.target.matches('input, select, textarea')) return;
      if (e.key === 'ArrowRight') { e.preventDefault(); doStep(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); doBack(); }
      else if (e.key === 'n' || e.key === 'N') doNode();
    });

    renderLegend();
    loadExample(EXAMPLES[0]);
  }

  init();
})();

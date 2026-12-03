# Branch-and-Bound Interactive Solver

An interactive web app that shows, step by step, how the **Branch-and-Bound** algorithm solves a two-variable integer program.

Default problem (the extra-credit assignment):

```
Maximize    z = 8x1 + 11x2
Subject to  5x1 + 7x2 <= 40
            4x1 + 2x2 <= 24
            x1, x2 >= 0,  x1, x2 integer
```

LP relaxation: x = (44/9, 20/9), z = 572/9 ≈ 63.556.
Integer optimum: **x = (1, 5), z = 63**, found after solving 11 LPs (DFS, most-fractional branching).

## Features
- **Problem formulation**: editable objective (max/min), constraints (≤, ≥, =), and integrality per variable, plus built-in examples.
- **LP relaxation**: solved with a two-phase simplex method written from scratch (`js/lp.js`). Results are shown as decimals and exact fractions.
- **Branch-and-Bound**: implemented in `js/bnb.js`. Each node goes through *Select → Solve LP → Prune / Branch*, and the algorithm prunes by infeasibility, by bound and by integrality.
- **Dynamic search tree**: built and laid out as the algorithm runs, never hardcoded. Click any node to see its subproblem, LP solution and the reason for the decision.
- **Feasible-region graph**: shows the region of the selected node, the branching cuts, the strip removed by branching, the integer points, the objective line and the incumbent.
- **Controls**: Next step, Back, Next node, Auto-play, Run to the end. Keyboard shortcuts are → / ← / N.
- **Algorithm options**: node selection (DFS / BFS / best-bound), branching variable (most fractional / first / largest coefficient), which child to explore first.
- **Final results**: optimal solution, objective value, nodes explored, pruning counts, tree depth and integrality gap.

## Files
```
index.html      page layout
css/style.css   styling
js/lp.js        two-phase simplex LP solver
js/bnb.js       Branch-and-Bound engine (step-by-step)
js/app.js       UI: editor, tree, graph, inspector, results
```

The app is plain HTML, CSS and JavaScript with no build step and no libraries. It is deployed with GitHub Pages.

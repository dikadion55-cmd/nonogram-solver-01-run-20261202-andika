[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/dikadion55-cmd/nonogram-solver-01-run-20261202-andika/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/dikadion55-cmd/nonogram-solver-01-run-20261202-andika/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

# Gridlock — nonogram solver (andika entry)

A from-scratch nonogram solver in a single `main.ts` (Node 22, builtins only, no dependencies).

## How it works

1. **Exact line solving by DP.** For each row and column, a forward pass
   (can the first j blocks fit in the first i cells) and a backward pass
   (can blocks j.. fit from cell i on) are computed against the cells
   already known filled/empty. A cell is forced filled when some block
   covers it in a feasible placement and no feasible placement leaves it
   empty; forced empty in the mirror case. A line with no feasible
   placement is a contradiction. Placement counts are tallied alongside
   (capped), so every line also reports how many placements it still
   admits.
2. **Propagation to a fixpoint.** Solved lines are queued; every forced
   cell re-queues the crossing line, until nothing moves, a line
   contradicts, or the grid is complete.
3. **Deterministic depth-first search.** When propagation stalls, the
   solver branches on the line (row or column) with the fewest remaining
   placements. If that line admits at most 64 placements, each whole
   placement is tried in turn (leftmost-first); otherwise it falls back
   to guessing a single cell of that line, filled first. Search runs on
   copies of the grid, so a dead branch costs nothing but work.

## Budgets

Every budget is counted in work, never wall-clock time, so two runs write
identical bytes: a global cap of 850,000 line solves for the whole set,
plus a per-puzzle cap (50,000–150,000 line solves by size) so one dense
puzzle cannot starve the rest, and a per-puzzle DFS node cap by area. A
puzzle that exhausts its budget still writes a well-formed grid (unknown
cells as `.`), so every instance is always answered in format.

## Local result (practice set)

5/10 solved — score 500,000 (i001, i002, i003, i004, i006). The four
60–70 dense puzzles and i005 resist the search inside their work caps
and are answered with best-effort grids.

## Run

```sh
MAKEFUN_INPUT_DIR=<input> MAKEFUN_OUTPUT_DIR=<output> node main.ts
```

Reads `$MAKEFUN_INPUT_DIR/<id>/puzzle.txt` (`W H`, then the row clues,
then the column clues) and writes `$MAKEFUN_OUTPUT_DIR/<id>/solution.txt`
(one line per row of `#`/`.`).

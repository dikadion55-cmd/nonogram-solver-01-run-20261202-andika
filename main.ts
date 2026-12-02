// Nonogram solver for make.fun nonogram-solver-01 (andika entry).
//
// Strategy, written fresh for this entry:
//  - Exact line solving by dynamic programming: for each row/column, a
//    forward pass (can the first j blocks fit in the first i cells) and a
//    backward pass (can blocks j.. fit from cell i on), both honouring the
//    cells already known filled/empty. A cell is forced filled when it is
//    covered by some block in every feasible placement and never empty, and
//    forced empty in the mirror case; a line with no feasible placement is
//    a contradiction. Placement counts are tallied alongside (capped), so
//    each line also reports how many placements it still admits.
//  - Propagation: solved lines are queued; every forced cell re-queues the
//    crossing line, until a fixpoint, a contradiction, or a full grid.
//  - Search: when propagation stalls, branch on the first unknown cell of
//    the line (row or column) with the fewest remaining placements (> 1),
//    trying filled first, depth-first, on a copy of the grid.
//  - Determinism: every budget is counted in work (line solves and search
//    nodes), never wall-clock time, so two runs write identical bytes.
//  - A puzzle that exhausts its budget still gets a well-formed answer
//    (unknown cells written '.'), so every instance is answered in format.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const IN_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const UNKNOWN = -1;
const EMPTY = 0;
const FILLED = 1;

const COUNT_CAP = 100000;

// Global work budget for the whole run (line solves). Keeps the 60 s wall
// budget safe on the grader while staying purely work-based.
let work = 0;
const WORK_LIMIT = 850000;

class AbortPuzzle extends Error {}

interface LineOutcome {
  ok: boolean;
  forced: Array<{ pos: number; value: number }>;
  placements: number;
}

// Solve one line (length n, clues) against its current known cells.
// Returns forced cells, whether the line is still feasible, and how many
// placements it admits (capped at COUNT_CAP).
// Enumerate all placements of a line's clues consistent with its known
// cells, in deterministic leftmost-first order, stopping at cap.
function enumPlacements(cells: Int8Array, clues: number[], cap: number): number[][] {
  const n = cells.length;
  const k = clues.length;
  const out: number[][] = [];
  const cur = new Array<number>(n).fill(0);
  function rec(j: number, pos: number): void {
    if (out.length >= cap) return;
    if (j === k) {
      for (let i = pos; i < n; i++) if (cells[i] === FILLED) return;
      out.push(cur.slice());
      return;
    }
    const len = clues[j]!;
    for (let s = pos; s + len <= n; s++) {
      if (out.length >= cap) return;
      let ok = true;
      for (let i = pos; i < s; i++) {
        if (cells[i] === FILLED) { ok = false; break; }
      }
      if (!ok) break;
      for (let t = 0; t < len; t++) {
        if (cells[s + t] === EMPTY) { ok = false; break; }
      }
      if (!ok) continue;
      if (s + len < n && cells[s + len] === FILLED) continue;
      for (let t = 0; t < len; t++) cur[s + t] = 1;
      rec(j + 1, s + len + 1);
      for (let t = 0; t < len; t++) cur[s + t] = 0;
    }
  }
  rec(0, 0);
  return out;
}

// Per-puzzle work cap, so one dense puzzle cannot starve the rest of the
// set. Set by solvePuzzle; solveLine enforces it alongside the global cap.
let puzzleWorkStart = 0;
let puzzleWorkCap = 0;

function puzzleWorkCapFor(area: number): number {
  if (area <= 625) return 50000;
  if (area <= 1600) return 100000;
  if (area <= 2600) return 150000;
  return 50000;
}

function solveLine(cells: Int8Array, clues: number[]): LineOutcome {
  work++;
  if (work > WORK_LIMIT || work - puzzleWorkStart > puzzleWorkCap) throw new AbortPuzzle();
  const n = cells.length;
  const k = clues.length;
  const stride = k + 1;
  const pref = new Uint8Array((n + 1) * stride);
  const prefCount = new Float64Array((n + 1) * stride);
  const suf = new Uint8Array((n + 1) * stride);
  pref[0] = 1;
  prefCount[0] = 1;
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= k; j++) {
      if (!pref[i * stride + j]) continue;
      const ways = prefCount[i * stride + j];
      // Cell i stays empty.
      if (i < n && cells[i] !== FILLED) {
        pref[(i + 1) * stride + j] = 1;
        const t = (i + 1) * stride + j;
        prefCount[t] = Math.min(COUNT_CAP, prefCount[t] + ways);
      }
      // Block j starts at i.
      if (j < k) {
        const len = clues[j]!;
        if (i + len <= n) {
          let ok = true;
          for (let t = 0; t < len; t++) {
            if (cells[i + t] === EMPTY) { ok = false; break; }
          }
          if (ok) {
            const after = i + len;
            if (after === n) {
              pref[n * stride + j + 1] = 1;
              const t = n * stride + j + 1;
              prefCount[t] = Math.min(COUNT_CAP, prefCount[t] + ways);
            } else if (cells[after] !== FILLED) {
              pref[(after + 1) * stride + j + 1] = 1;
              const t = (after + 1) * stride + j + 1;
              prefCount[t] = Math.min(COUNT_CAP, prefCount[t] + ways);
            }
          }
        }
      }
    }
  }
  suf[n * stride + k] = 1;
  for (let i = n; i >= 0; i--) {
    for (let j = k; j >= 0; j--) {
      if (i === n && j === k) continue;
      // Cell i stays empty.
      if (i < n && cells[i] !== FILLED && suf[(i + 1) * stride + j]) {
        suf[i * stride + j] = 1;
      }
      // Block j starts at i.
      if (j < k) {
        const len = clues[j]!;
        if (i + len <= n) {
          let ok = true;
          for (let t = 0; t < len; t++) {
            if (cells[i + t] === EMPTY) { ok = false; break; }
          }
          if (ok) {
            const after = i + len;
            if (after === n) {
              if (suf[n * stride + j + 1]) suf[i * stride + j] = 1;
            } else if (cells[after] !== FILLED && suf[(after + 1) * stride + j + 1]) {
              suf[i * stride + j] = 1;
            }
          }
        }
      }
    }
  }
  if (!pref[n * stride + k]) return { ok: false, forced: [], placements: 0 };
  const placements = prefCount[n * stride + k];

  // blockOk[j][s]: block j may start at s (its cells not known empty, and
  // the separator cell after it not known filled).
  const blockOk = new Uint8Array(k * (n + 1));
  for (let j = 0; j < k; j++) {
    const len = clues[j]!;
    for (let s = 0; s + len <= n; s++) {
      let ok = true;
      for (let t = 0; t < len; t++) {
        if (cells[s + t] === EMPTY) { ok = false; break; }
      }
      if (ok) {
        const after = s + len;
        if (after === n || cells[after] !== FILLED) blockOk[j * (n + 1) + s] = 1;
      }
    }
  }

  const forced: Array<{ pos: number; value: number }> = [];
  for (let p = 0; p < n; p++) {
    if (cells[p] !== UNKNOWN) continue;
    // canBeEmpty: cell p is empty. Either the first j blocks fit in
    // [0, p) (pref[p][j]), or block j-1 ends exactly at p-1 with p as its
    // separator: that case needs pref[s][j-1] for the block's start s plus
    // the block itself fitting (blockOk already checks its cells and the
    // separator at p). pref[p+1][j] alone is WRONG here: it also counts
    // placements where a block covers p.
    let canEmpty = false;
    for (let j = 0; j <= k; j++) {
      if (!suf[(p + 1) * stride + j]) continue;
      if (pref[p * stride + j]) { canEmpty = true; break; }
      if (j >= 1) {
        const lenPrev = clues[j - 1]!;
        const s = p - lenPrev;
        if (s >= 0 && pref[s * stride + j - 1] && blockOk[(j - 1) * (n + 1) + s]) {
          canEmpty = true;
          break;
        }
      }
    }
    let canFill = false;
    outer: for (let j = 0; j < k; j++) {
      const len = clues[j]!;
      const sMin = Math.max(0, p - len + 1);
      const sMax = Math.min(p, n - len);
      for (let s = sMin; s <= sMax; s++) {
        if (!blockOk[j * (n + 1) + s]) continue;
        if (!pref[s * stride + j]) continue;
        const after = s + len;
        const sufIdx = after === n ? n : after + 1;
        if (!suf[sufIdx * stride + j + 1]) continue;
        canFill = true;
        break outer;
      }
    }
    if (!canFill && !canEmpty) return { ok: false, forced: [], placements };
    if (canFill && !canEmpty) forced.push({ pos: p, value: FILLED });
    else if (canEmpty && !canFill) forced.push({ pos: p, value: EMPTY });
  }
  return { ok: true, forced, placements };
}

interface Grid {
  W: number;
  H: number;
  cells: Int8Array;
  unknown: number;
  rowClues: number[][];
  colClues: number[][];
  rowPlace: number[];
  colPlace: number[];
}

function cloneGrid(g: Grid): Grid {
  return {
    W: g.W,
    H: g.H,
    cells: new Int8Array(g.cells),
    unknown: g.unknown,
    rowClues: g.rowClues,
    colClues: g.colClues,
    rowPlace: g.rowPlace.slice(),
    colPlace: g.colPlace.slice(),
  };
}

type PropStatus = 'solved' | 'stuck' | 'contradiction';

// Propagate from the seeded lines until fixpoint / contradiction / solved.
function propagate(g: Grid, seedRows: number[], seedCols: number[]): PropStatus {
  const rowQ = seedRows.slice();
  const colQ = seedCols.slice();
  const inRow = new Uint8Array(g.H);
  const inCol = new Uint8Array(g.W);
  for (const r of rowQ) inRow[r] = 1;
  for (const c of colQ) inCol[c] = 1;
  const rowBuf = new Int8Array(g.W);
  const colBuf = new Int8Array(g.H);
  while (rowQ.length > 0 || colQ.length > 0) {
    let isRow: boolean;
    let idx: number;
    if (rowQ.length > 0) {
      isRow = true;
      idx = rowQ.pop()!;
      inRow[idx] = 0;
    } else {
      isRow = false;
      idx = colQ.pop()!;
      inCol[idx] = 0;
    }
    let outcome: LineOutcome;
    if (isRow) {
      for (let c = 0; c < g.W; c++) rowBuf[c] = g.cells[idx * g.W + c];
      outcome = solveLine(rowBuf, g.rowClues[idx]!);
      g.rowPlace[idx] = outcome.placements;
      if (!outcome.ok) return 'contradiction';
      for (const f of outcome.forced) {
        const pos = idx * g.W + f.pos;
        if (g.cells[pos] === UNKNOWN) {
          g.cells[pos] = f.value;
          g.unknown--;
          if (!inCol[f.pos]) { inCol[f.pos] = 1; colQ.push(f.pos); }
        }
      }
    } else {
      for (let r = 0; r < g.H; r++) colBuf[r] = g.cells[r * g.W + idx];
      outcome = solveLine(colBuf, g.colClues[idx]!);
      g.colPlace[idx] = outcome.placements;
      if (!outcome.ok) return 'contradiction';
      for (const f of outcome.forced) {
        const pos = f.pos * g.W + idx;
        if (g.cells[pos] === UNKNOWN) {
          g.cells[pos] = f.value;
          g.unknown--;
          if (!inRow[f.pos]) { inRow[f.pos] = 1; rowQ.push(f.pos); }
        }
      }
    }
  }
  return g.unknown === 0 ? 'solved' : 'stuck';
}

let nodes = 0;
let nodeCap = 0;

function dfs(g: Grid, seedRows: number[], seedCols: number[]): boolean {
  if (++nodes > nodeCap) throw new AbortPuzzle();
  const st = propagate(g, seedRows, seedCols);
  if (st === 'contradiction') return false;
  if (st === 'solved') return true;
  // Stuck: branch on the first unknown cell of the line with the fewest
  // remaining placements (> 1).
  let bestIsRow = true;
  let bestIdx = -1;
  let bestPlace = Infinity;
  for (let r = 0; r < g.H; r++) {
    if (g.rowPlace[r] > 1 && g.rowPlace[r] < bestPlace) {
      let hasUnknown = false;
      for (let c = 0; c < g.W; c++) {
        if (g.cells[r * g.W + c] === UNKNOWN) { hasUnknown = true; break; }
      }
      if (hasUnknown) { bestPlace = g.rowPlace[r]; bestIsRow = true; bestIdx = r; }
    }
  }
  for (let c = 0; c < g.W; c++) {
    if (g.colPlace[c] > 1 && g.colPlace[c] < bestPlace) {
      let hasUnknown = false;
      for (let r = 0; r < g.H; r++) {
        if (g.cells[r * g.W + c] === UNKNOWN) { hasUnknown = true; break; }
      }
      if (hasUnknown) { bestPlace = g.colPlace[c]; bestIsRow = false; bestIdx = c; }
    }
  }
  if (bestIdx < 0) return false;
  // Line branching: when the most constrained line admits few placements,
  // try each whole placement in turn — one placement prunes far more than
  // a single guessed cell. Fall back to single-cell branching otherwise.
  if (bestPlace <= 64) {
    const lineCells = new Int8Array(bestIsRow ? g.W : g.H);
    if (bestIsRow) {
      for (let c = 0; c < g.W; c++) lineCells[c] = g.cells[bestIdx * g.W + c];
    } else {
      for (let r = 0; r < g.H; r++) lineCells[r] = g.cells[r * g.W + bestIdx];
    }
    const clues = bestIsRow ? g.rowClues[bestIdx]! : g.colClues[bestIdx]!;
    const placements = enumPlacements(lineCells, clues, 65);
    if (placements.length > 1 && placements.length <= 64) {
      for (const pl of placements) {
        const g2 = cloneGrid(g);
        const seedRows = new Set<number>();
        const seedCols = new Set<number>();
        if (bestIsRow) seedRows.add(bestIdx);
        else seedCols.add(bestIdx);
        for (let p = 0; p < pl.length; p++) {
          const v = pl[p]!;
          if (bestIsRow) {
            const pos = bestIdx * g.W + p;
            if (g2.cells[pos] === UNKNOWN) {
              g2.cells[pos] = v;
              g2.unknown--;
              seedCols.add(p);
            }
          } else {
            const pos = p * g.W + bestIdx;
            if (g2.cells[pos] === UNKNOWN) {
              g2.cells[pos] = v;
              g2.unknown--;
              seedRows.add(p);
            }
          }
        }
        if (dfs(g2, [...seedRows], [...seedCols])) {
          g.cells.set(g2.cells);
          g.unknown = 0;
          return true;
        }
      }
      return false;
    }
  }
  let cell = -1;
  if (bestIsRow) {
    for (let c = 0; c < g.W; c++) {
      if (g.cells[bestIdx * g.W + c] === UNKNOWN) { cell = c; break; }
    }
  } else {
    for (let r = 0; r < g.H; r++) {
      if (g.cells[r * g.W + bestIdx] === UNKNOWN) { cell = r; break; }
    }
  }
  for (const v of [FILLED, EMPTY]) {
    const g2 = cloneGrid(g);
    if (bestIsRow) g2.cells[bestIdx * g.W + cell] = v;
    else g2.cells[cell * g.W + bestIdx] = v;
    g2.unknown--;
    // Seed both the branched line AND the crossing line: the guessed cell
    // constrains its row and its column.
    const ok = dfs(
      g2,
      bestIsRow ? [bestIdx] : [cell],
      bestIsRow ? [cell] : [bestIdx],
    );
    if (ok) {
      g.cells.set(g2.cells);
      g.unknown = 0;
      return true;
    }
  }
  return false;
}

function nodeCapFor(area: number): number {
  if (area <= 625) return 200000;
  if (area <= 1600) return 50000;
  if (area <= 2600) return 20000;
  return 5000;
}

function parsePuzzle(text: string): { W: number; H: number; rowClues: number[][]; colClues: number[][] } {
  let lines = text.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  const [W, H] = lines[0]!.trim().split(/\s+/).map(Number);
  const parseClue = (s: string | undefined): number[] => {
    if (s === undefined) return [];
    const t = s.trim();
    if (t === '' || t === '0') return [];
    return t.split(/\s+/).map(Number);
  };
  const rowClues: number[][] = [];
  for (let r = 0; r < H; r++) rowClues.push(parseClue(lines[1 + r]));
  const colClues: number[][] = [];
  for (let c = 0; c < W; c++) colClues.push(parseClue(lines[1 + H + c]));
  return { W: W!, H: H!, rowClues, colClues };
}

function gridToText(g: Grid): string {
  const rows: string[] = [];
  for (let r = 0; r < g.H; r++) {
    let line = '';
    for (let c = 0; c < g.W; c++) {
      const v = g.cells[r * g.W + c];
      line += v === FILLED ? '#' : '.';
    }
    rows.push(line);
  }
  return rows.join('\n') + '\n';
}

function solvePuzzle(p: { W: number; H: number; rowClues: number[][]; colClues: number[][] }): { grid: Grid; solved: boolean } {
  const g: Grid = {
    W: p.W,
    H: p.H,
    cells: new Int8Array(p.W * p.H).fill(UNKNOWN),
    unknown: p.W * p.H,
    rowClues: p.rowClues,
    colClues: p.colClues,
    rowPlace: new Array(p.H).fill(0),
    colPlace: new Array(p.W).fill(0),
  };
  nodes = 0;
  nodeCap = nodeCapFor(p.W * p.H);
  puzzleWorkStart = work;
  puzzleWorkCap = puzzleWorkCapFor(p.W * p.H);
  const allRows = Array.from({ length: p.H }, (_, i) => i);
  const allCols = Array.from({ length: p.W }, (_, i) => i);
  try {
    const ok = dfs(g, allRows, allCols);
    return { grid: g, solved: ok && g.unknown === 0 };
  } catch (e) {
    if (e instanceof AbortPuzzle) return { grid: g, solved: false };
    throw e;
  }
}

function main(): void {
  const ids = readdirSync(IN_DIR).sort();
  const puzzles = ids.map((id) => {
    const text = readFileSync(join(IN_DIR, id, 'puzzle.txt'), 'utf8');
    const p = parsePuzzle(text);
    return { id, ...p, area: p.W * p.H };
  });
  // Smallest first, so the cheap wins land before the dense giants eat work.
  puzzles.sort((a, b) => a.area - b.area || (a.id < b.id ? -1 : 1));
  for (const p of puzzles) {
    const { grid, solved } = solvePuzzle(p);
    mkdirSync(join(OUT_DIR, p.id), { recursive: true });
    writeFileSync(join(OUT_DIR, p.id, 'solution.txt'), gridToText(grid));
    // Progress goes to stderr only; stdout stays clean and deterministic.
    console.error(`${p.id} ${p.W}x${p.H} ${solved ? 'SOLVED' : 'unsolved'} work=${work}`);
  }
}

main();

// Seeded generator for free-position puzzles: a random planar graph plus a scrambled start.
//
// Solvability is guaranteed by construction: the graph is grown on a set of points without ever
// letting two lines cross or a line pass close to an orb, so those points ARE a solved board.
//
// Determinism: generation uses only + − × ÷ and sqrt (exactly rounded in every JS engine) and a
// consistent sort, so a seed (e.g. the daily one) gives the same puzzle in every browser.

import { evaluate, pointSegDist, segHit, type Edge, type Pt } from './rules';
import { makeRng, type Rng } from './rng';

export interface Board {
  /** the board spans [-half, half] on both axes (world units) */
  half: number;
  /** keep orb centres this far inside the edge */
  margin: number;
  orbRadius: number;
  /** orb–line distance that counts as touching (see rules.ts) */
  contactRadius: number;
}

export const BOARD: Board = { half: 1, margin: 0.1, orbRadius: 0.055, contactRadius: 0.042 };

export interface Difficulty {
  label: string;
  orbs: number;
  lines: number;
  /** the scramble must start with at least this many red lines (the spec's floor is 1) */
  minRedLines: number;
}

export const DIFFICULTIES = {
  easy: { label: 'Easy', orbs: 10, lines: 13, minRedLines: 5 },
  normal: { label: 'Normal', orbs: 10, lines: 16, minRedLines: 7 },
  hard: { label: 'Hard', orbs: 10, lines: 19, minRedLines: 9 },
} satisfies Record<string, Difficulty>;
export type DifficultyKey = keyof typeof DIFFICULTIES;

export interface Puzzle {
  seed: string;
  edges: Edge[];
  /** a crossing-free arrangement (proof of solvability; hint material) */
  solution: Pt[];
  /** the scrambled starting arrangement */
  start: Pt[];
}

/** Layout quality of the hidden solution (world units / radians), tuned for 10 orbs and scaled
 *  by √(10/n) for other counts (√ is exactly rounded, and √1 = 1 keeps 10-orb seeds unchanged). */
const SOLUTION_MIN_SEPARATION = 0.34;
const SOLUTION_CLEARANCE = 0.13; // no orb this close to a line it isn't on
function spacingFor(n: number) {
  const k = Math.sqrt(10 / n);
  return { minSep: SOLUTION_MIN_SEPARATION * k, clearance: SOLUTION_CLEARANCE * k };
}
/** cos(14°): lines meeting at an orb must open at least 14° so they never look merged.
 *  A literal, because Math.cos may differ in the last bit between JS engines. */
const COS_MIN_ANGLE = 0.9702957262759965;
const START_MIN_SEPARATION = 0.2;

function samplePoints(rng: Rng, n: number, minSep: number, board: Board): Pt[] {
  const lim = board.half - board.margin;
  for (let attempt = 0; attempt < 500; attempt++) {
    const pts: Pt[] = [];
    let tries = 0;
    while (pts.length < n && tries < 4000) {
      tries++;
      const p = { x: (rng() * 2 - 1) * lim, y: (rng() * 2 - 1) * lim };
      if (pts.every((q) => dist2(p, q) >= minSep * minSep)) pts.push(p);
    }
    if (pts.length === n) return pts;
  }
  throw new Error(`cannot place ${n} points with separation ${minSep}`);
}

function dist2(a: Pt, b: Pt): number {
  const dx = a.x - b.x, dy = a.y - b.y;
  return dx * dx + dy * dy;
}

/** cosine of the angle a–o–b */
function cosAngle(o: Pt, a: Pt, b: Pt): number {
  const v1x = a.x - o.x, v1y = a.y - o.y, v2x = b.x - o.x, v2y = b.y - o.y;
  return (v1x * v2x + v1y * v2y) / (Math.sqrt(v1x * v1x + v1y * v1y) * Math.sqrt(v2x * v2x + v2y * v2y));
}

/** Can edge (i, j) join the drawing without crossings, near-misses or merged-looking lines? */
function acceptable(pts: Pt[], edges: Edge[], i: number, j: number, clearance: number): boolean {
  for (let k = 0; k < pts.length; k++) {
    if (k !== i && k !== j && pointSegDist(pts[k], pts[i], pts[j]) < clearance) return false;
  }
  for (const [a, b] of edges) {
    if ((a === i && b === j) || (a === j && b === i)) return false;
    const shared = a === i || a === j ? a : b === i || b === j ? b : -1;
    if (shared >= 0) {
      const other = shared === a ? b : a;
      const mine = shared === i ? j : i;
      if (cosAngle(pts[shared], pts[other], pts[mine]) > COS_MIN_ANGLE) return false;
    } else if (segHit(pts[i], pts[j], pts[a], pts[b])) {
      return false;
    }
  }
  return true;
}

function growPlanarGraph(rng: Rng, pts: Pt[], target: number, clearance: number): Edge[] | null {
  const n = pts.length;
  const pairs: { i: number; j: number; len: number; key: number }[] = [];
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const len = Math.sqrt(dist2(pts[i], pts[j]));
      pairs.push({ i, j, len, key: len * (0.55 + rng()) }); // random key, drawn once: consistent sort
    }
  const byIndex = (a: { i: number; j: number }, b: { i: number; j: number }) => a.i - b.i || a.j - b.j;

  // 1. Euclidean minimum spanning tree (Kruskal): connected, crossing-free.
  const parent = pts.map((_, k) => k);
  const find = (k: number): number => (parent[k] === k ? k : (parent[k] = find(parent[k])));
  const edges: Edge[] = [];
  for (const p of [...pairs].sort((a, b) => a.len - b.len || byIndex(a, b))) {
    const ri = find(p.i), rj = find(p.j);
    if (ri === rj || !acceptable(pts, edges, p.i, p.j, clearance)) continue;
    parent[ri] = rj;
    edges.push([p.i, p.j]);
  }
  if (edges.length !== n - 1) return null;

  // Candidate extra lines in a biased-random order (short lines are likelier).
  const order = [...pairs].sort((a, b) => a.key - b.key || byIndex(a, b));
  const degree = () => {
    const d = new Array<number>(n).fill(0);
    for (const [a, b] of edges) { d[a]++; d[b]++; }
    return d;
  };

  // 2. Every orb needs at least 2 lines (a dangling orb is trivial to place).
  for (let k = 0; k < n; k++) {
    if (degree()[k] >= 2) continue;
    for (const p of order) {
      if ((p.i === k || p.j === k) && acceptable(pts, edges, p.i, p.j, clearance)) { edges.push([p.i, p.j]); break; }
    }
  }
  if (degree().some((d) => d < 2) || edges.length > target) return null;

  // 3. Fill up to the requested number of lines.
  for (const p of order) {
    if (edges.length >= target) break;
    if (acceptable(pts, edges, p.i, p.j, clearance)) edges.push([p.i, p.j]);
  }
  return edges.length === target ? edges : null;
}

/**
 * A random connected planar graph on n nodes with (up to) `lines` edges, every node with ≥ 2 lines,
 * together with a crossing-free drawing of it (`solution`, inside the board). If the requested
 * line count can't be reached with good spacing, the count is lowered one at a time.
 */
export function generatePlanarGraph(rng: Rng, n: number, lines: number, board: Board = BOARD): { edges: Edge[]; solution: Pt[] } {
  const { minSep, clearance } = spacingFor(n);
  for (let target = lines; target >= n; target--) {
    for (let attempt = 0; attempt < 120; attempt++) {
      const solution = samplePoints(rng, n, minSep, board);
      const edges = growPlanarGraph(rng, solution, target, clearance);
      if (edges) return { edges, solution };
    }
  }
  throw new Error(`cannot build a planar graph with ${n} nodes`);
}

/** Deterministic: the same seed and difficulty always give the same puzzle. */
export function generatePuzzle(seed: string, difficulty: Difficulty, board: Board = BOARD): Puzzle {
  const rng = makeRng(`${seed}|${difficulty.orbs}|${difficulty.lines}`);
  const { edges, solution } = generatePlanarGraph(rng, difficulty.orbs, difficulty.lines, board);
  // Scramble: random positions until enough lines are red (spec: never start solved).
  const opts = { contactRadius: board.contactRadius };
  let best: { pts: Pt[]; red: number } | null = null;
  for (let attempt = 0; attempt < 400; attempt++) {
    const pts = samplePoints(rng, difficulty.orbs, START_MIN_SEPARATION, board);
    const red = evaluate(pts, edges, opts).redCount;
    if (red >= 1 && (!best || red > best.red)) best = { pts, red };
    if (red >= difficulty.minRedLines) break;
  }
  if (!best) throw new Error('could not scramble');
  return { seed, edges, solution, start: best.pts };
}

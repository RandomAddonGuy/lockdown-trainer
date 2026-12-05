// The minigame's line rules (SPEC.md §3, kept outside this folder), applied to orbs at arbitrary positions.
//
// A line is red iff it intersects another line it shares no orb with. "Intersects" is the exact
// predicate of SPEC §3.3: parallel/collinear never counts, touching counts (inclusive bounds).
//
// Free positions add one rule (SPEC §16): with continuous dragging an orb never sits *exactly* on a
// line, but it can visibly sit on one. An orb X overlapping a foreign line ℓ is treated like the
// original's T-junction: ℓ and every line of X that shares no orb with ℓ turn red. If all of X's
// lines go to ℓ's own orbs (i.e. they lie along ℓ), nothing turns red, as in the original.

export type Pt = { x: number; y: number };
export type Edge = readonly [number, number];

/**
 * SPEC §3.3 verbatim, with the spec's (y, z) renamed to (x, y). Endpoints must be distinct orbs.
 * Keep the operation order: decisions are then bit-identical to Blizzard's Lua.
 */
export function segHit(p0: Pt, p1: Pt, p2: Pt, p3: Pt): boolean {
  const s1y = p1.y - p0.y;
  const s1x = p1.x - p0.x;
  const s2y = p3.y - p2.y;
  const s2x = p3.x - p2.x;
  const den = -s2y * s1x + s1y * s2x;
  if (den === 0) return false; // parallel or collinear: never counts
  const s = (-s1x * (p0.y - p2.y) + s1y * (p0.x - p2.x)) / den;
  const t = (s2y * (p0.x - p2.x) - s2x * (p0.y - p2.y)) / den;
  return s >= 0 && s <= 1 && t >= 0 && t <= 1; // inclusive: touching counts
}

export function sharesOrb(a: Edge, b: Edge): boolean {
  return a[0] === b[0] || a[0] === b[1] || a[1] === b[0] || a[1] === b[1];
}

/** Distance from p to the segment ab. */
export function pointSegDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  let u = len2 === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  u = Math.max(0, Math.min(1, u));
  const ex = p.x - a.x - u * dx;
  const ey = p.y - a.y - u * dy;
  return Math.sqrt(ex * ex + ey * ey); // sqrt is exactly rounded in every JS engine (hypot is not)
}

export interface EvalOptions {
  /** Orb–line contact distance (board units). 0 = pure spec predicate only. */
  contactRadius: number;
  /** Reproduce Blizzard's loop that never compares the last two lines (SPEC §3.6). */
  lastPairBug?: boolean;
}

export interface Evaluation {
  red: boolean[];
  /** pairs of line indices whose segments intersect (SPEC §3.3) */
  crossings: [number, number][];
  /** an orb sitting on a foreign line: [orb, line] */
  contacts: [number, number][];
  redCount: number;
  solved: boolean;
}

export function evaluate(pos: readonly Pt[], edges: readonly Edge[], opts: EvalOptions): Evaluation {
  const L = edges.length;
  const red = new Array<boolean>(L).fill(false);
  const crossings: [number, number][] = [];
  const contacts: [number, number][] = [];
  const iMax = opts.lastPairBug ? L - 2 : L - 1;
  for (let i = 0; i < iMax; i++) {
    for (let j = i + 1; j < L; j++) {
      const a = edges[i], b = edges[j];
      if (sharesOrb(a, b)) continue;
      if (segHit(pos[a[0]], pos[a[1]], pos[b[0]], pos[b[1]])) {
        red[i] = red[j] = true;
        crossings.push([i, j]);
      }
    }
  }
  if (opts.contactRadius > 0) {
    const linesOf: number[][] = pos.map(() => []);
    edges.forEach(([a, b], i) => { linesOf[a].push(i); linesOf[b].push(i); });
    for (let orb = 0; orb < pos.length; orb++) {
      for (let l = 0; l < L; l++) {
        const e = edges[l];
        if (e[0] === orb || e[1] === orb) continue;
        if (pointSegDist(pos[orb], pos[e[0]], pos[e[1]]) > opts.contactRadius) continue;
        let touched = false;
        for (const m of linesOf[orb]) {
          if (!sharesOrb(edges[m], e)) { red[m] = true; touched = true; }
        }
        if (touched) { red[l] = true; contacts.push([orb, l]); }
      }
    }
  }
  let redCount = 0;
  for (const r of red) if (r) redCount++;
  return { red, crossings, contacts, redCount, solved: redCount === 0 };
}

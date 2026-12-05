import { describe, expect, it } from 'vitest';
import { evaluate, segHit, type Edge, type Pt } from '../src/rules';

// The spec's points are (y, z); the game's are (x, y). Same formula, renamed axes.
const P = (p: number[]): Pt => ({ x: p[0], y: p[1] });

/** SPEC §3.3 cases that need no game data (the same as the first ones in tests/vectors.json). */
const SEGMENT_CASES: { name: string; p: number[][]; hit: boolean }[] = [
  { name: 'proper cross', p: [[-1, 0], [1, 0], [0, -1], [0, 1]], hit: true },
  { name: 'T-junction (endpoint on the other line)', p: [[-1, 0], [1, 0], [0, 0], [0, 1]], hit: true },
  { name: 'endpoint meets endpoint', p: [[-1, 0], [0, 0], [0, 0], [0, 1]], hit: true },
  { name: 'parallel', p: [[-1, 0], [1, 0], [-1, 1], [1, 1]], hit: false },
  { name: 'collinear, overlapping', p: [[-1, 0], [0.5, 0], [-0.5, 0], [1, 0]], hit: false },
  { name: 'collinear, one inside the other', p: [[-1, 0], [1, 0], [-0.5, 0], [0.5, 0]], hit: false },
  { name: 'collinear, end to end', p: [[-1, 0], [0, 0], [0, 0], [1, 0]], hit: false },
  { name: 'near miss', p: [[-1, 0], [1, 0], [0, 0.001], [0, 1]], hit: false },
  { name: 'would cross only if extended', p: [[-1, 0], [1, 0], [2, -1], [2, 1]], hit: false },
];

// The minigame's original layouts (../../tests/vectors.json) are made from the game's own scripts,
// so they stay in the research repository, outside this folder. Without them those tests are skipped.
interface Vectors {
  segment_cases: { name: string; p0: number[]; p1: number[]; p2: number[]; p3: number[]; expect_hit: boolean }[];
  layouts: Record<string, {
    kind: string; data: number[]; slots: number[][]; lines: number[][];
    vectors: { name: string; assign: number[]; red_true: number[]; red_authentic: number[]; solved_true: boolean }[];
  }>;
}
const vectors = Object.values(import.meta.glob<Vectors>('../../tests/vectors.json', { eager: true, import: 'default' }))[0];

describe('segHit = SPEC §3.3 predicate', () => {
  const own = new Set(SEGMENT_CASES.map((c) => c.name));
  const fromLayouts = (vectors?.segment_cases ?? []).filter((c) => !own.has(c.name))
    .map((c) => ({ name: c.name, p: [c.p0, c.p1, c.p2, c.p3], hit: c.expect_hit }));
  for (const c of [...SEGMENT_CASES, ...fromLayouts]) {
    it(`${c.name} → ${c.hit ? 'hit' : 'no hit'}`, () => {
      expect(segHit(P(c.p[0]), P(c.p[1]), P(c.p[2]), P(c.p[3]))).toBe(c.hit);
    });
  }
});

describe('red lines on every original layout (tests/vectors.json)', () => {
  if (!vectors) it.skip('needs ../tests/vectors.json from the research repository', () => {});
  for (const [v, layout] of Object.entries(vectors?.layouts ?? {})) {
    const slots = layout.slots.map(P);
    const edges = layout.lines.map(([a, b]) => [a, b] as Edge);
    for (const vec of layout.vectors) {
      it(`layout ${v} ${layout.kind} {${layout.data}}: ${vec.name}`, () => {
        const pos = vec.assign.map((s) => slots[s]);
        const reds = (lastPairBug: boolean) =>
          evaluate(pos, edges, { contactRadius: 0, lastPairBug }).red.flatMap((r, i) => (r ? [i] : []));
        expect(reds(false)).toEqual(vec.red_true);
        expect(reds(true)).toEqual(vec.red_authentic);
        expect(evaluate(pos, edges, { contactRadius: 0 }).solved).toBe(vec.solved_true);
      });
    }
  }
});

describe('orb contact (free-position translation of the T-junction rule)', () => {
  // orb 2 sits on line 0–1; contact radius 0.1
  const opts = { contactRadius: 0.1 };
  const base: Pt[] = [{ x: -1, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 0.02 }, { x: 0, y: 1 }, { x: 1, y: 1 }];

  it('orb on a foreign line with a line leaving at an angle: both lines red', () => {
    const edges: Edge[] = [[0, 1], [2, 3]];
    const e = evaluate(base, edges, opts);
    expect(e.red).toEqual([true, true]);
    expect(e.contacts).toEqual([[2, 0]]);
  });

  it("orb on a line whose own lines all go to that line's orbs: clear (like the original's collinear case)", () => {
    const edges: Edge[] = [[0, 1], [2, 0], [2, 1]];
    expect(evaluate(base, edges, opts).red).toEqual([false, false, false]);
  });

  it('only the lines that share no orb with the touched line turn red', () => {
    const edges: Edge[] = [[0, 1], [2, 0], [2, 3]];
    expect(evaluate(base, edges, opts).red).toEqual([true, false, true]);
  });

  it('orb outside the contact radius: clear', () => {
    const far = base.map((p, i) => (i === 2 ? { x: 0, y: 0.2 } : p));
    expect(evaluate(far, [[0, 1], [2, 3]], opts).red).toEqual([false, false]);
  });

  it('contactRadius 0 is the pure spec predicate', () => {
    expect(evaluate(base, [[0, 1], [2, 3]], { contactRadius: 0 }).red).toEqual([false, false]);
  });

  it('two orbs on top of each other count as touching', () => {
    const pos: Pt[] = [{ x: 0, y: 0 }, { x: 0.01, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 0.5 }];
    expect(evaluate(pos, [[0, 2], [1, 3]], opts).solved).toBe(false);
  });
});

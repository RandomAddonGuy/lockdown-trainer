import { describe, expect, it } from 'vitest';
import { fitAround, fitLayout, makeNetwork, type NetworkModel } from '../src/raid/network';
import { evaluate } from '../src/rules';
import { makeRng } from '../src/rng';

describe('network shapes', () => {
  const models: NetworkModel[] = ['web', 'wheel', 'ring'];
  for (const model of models) {
    it(`${model}: connected, every player has ≥ 2 beams, reference layout is crossing-free (5–15 players)`, () => {
      const rng = makeRng(`shape-${model}`);
      for (let m = 5; m <= 15; m++) {
        for (let rep = 0; rep < 20; rep++) {
          const { edges, layout } = makeNetwork(rng, m, model);
          expect(layout).toHaveLength(m);
          const deg = new Array(m).fill(0);
          for (const [a, b] of edges) { deg[a]++; deg[b]++; }
          expect(Math.min(...deg)).toBeGreaterThanOrEqual(2);
          expect(evaluate(layout, edges, { contactRadius: 0 }).solved).toBe(true);
          expect(Math.max(...layout.map((p) => Math.hypot(p.x, p.y)))).toBeLessThanOrEqual(1 + 1e-9);
        }
      }
    });
  }

  it('wheel: hub linked to everyone, rim players have 3 beams', () => {
    const { edges } = makeNetwork(makeRng('w'), 8, 'wheel');
    const deg = new Array(8).fill(0);
    for (const [a, b] of edges) { deg[a]++; deg[b]++; }
    expect(deg[0]).toBe(7);
    expect(deg.slice(1).every((d) => d === 3)).toBe(true);
  });

  it('ring: everyone has exactly 2 beams', () => {
    const { edges } = makeNetwork(makeRng('r'), 9, 'ring');
    expect(edges).toHaveLength(9);
  });
});

describe('fitLayout', () => {
  it('keeps the layout crossing-free and picks the rotation with the shortest longest walk', () => {
    const { edges, layout } = makeNetwork(makeRng('fit'), 8, 'ring');
    // players already standing on the ring rotated by 90°: the fit should find ~zero walking
    const current = layout.map((p) => ({ x: 10 + 20 * -p.y, y: 5 + 20 * p.x }));
    const targets = fitLayout(layout, current, { x: 10, y: 5 }, 20)!;
    const longest = Math.max(...targets.map((t, k) => Math.hypot(t.x - current[k].x, t.y - current[k].y)));
    expect(longest).toBeLessThan(1e-6);
    expect(evaluate(targets, edges, { contactRadius: 0 }).solved).toBe(true);
  });
});

describe('fitAround (a raid that plans around you)', () => {
  it('puts your node exactly where you stand, keeps the layout crossing-free and inside the arena', () => {
    const rng = makeRng('around');
    for (let rep = 0; rep < 10; rep++) {
      const { edges, layout } = makeNetwork(rng, 10, 'web');
      const current = layout.map(() => ({ x: (rng() - 0.5) * 40, y: (rng() - 0.5) * 40 }));
      const at = { x: (rng() - 0.5) * 30, y: (rng() - 0.5) * 30 };
      const placed = fitAround(layout, current, 3, at, 15, 42)!;
      expect(placed).not.toBeNull();
      expect(placed.targets[3].x).toBeCloseTo(at.x, 9);
      expect(placed.targets[3].y).toBeCloseTo(at.y, 9);
      expect(placed.targets.every((p) => Math.hypot(p.x, p.y) <= 42 + 1e-9)).toBe(true);
      expect(evaluate(placed.targets, edges, { contactRadius: 0 }).solved).toBe(true);
      // a re-fit from the same spot keeps the same placement
      const again = fitAround(layout, current, 3, at, 15, 42, placed.fit)!;
      expect(again.fit).toEqual(placed.fit);
    }
  });
});

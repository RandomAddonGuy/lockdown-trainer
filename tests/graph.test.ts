import { describe, expect, it } from 'vitest';
import { BOARD, DIFFICULTIES, generatePuzzle } from '../src/graph';
import { evaluate } from '../src/rules';

const SEEDS = Array.from({ length: 300 }, (_, k) => `test-${k}`);

describe.each(Object.entries(DIFFICULTIES))('generator, %s', (_key, diff) => {
  const puzzles = SEEDS.map((s) => generatePuzzle(s, diff));

  it('always has the requested orbs, lines and a connected graph with ≥ 2 links per orb', () => {
    for (const p of puzzles) {
      expect(p.start).toHaveLength(diff.orbs);
      expect(p.edges.length).toBe(diff.lines);
      const deg = new Array(diff.orbs).fill(0);
      const keys = new Set<string>();
      for (const [a, b] of p.edges) {
        expect(a).not.toBe(b);
        keys.add(`${Math.min(a, b)}-${Math.max(a, b)}`);
        deg[a]++; deg[b]++;
      }
      expect(keys.size).toBe(p.edges.length); // no duplicate lines
      expect(Math.min(...deg)).toBeGreaterThanOrEqual(2);
      const seen = new Set([0]);
      const stack = [0];
      while (stack.length) {
        const v = stack.pop()!;
        for (const [a, b] of p.edges) {
          const w = a === v ? b : b === v ? a : -1;
          if (w >= 0 && !seen.has(w)) { seen.add(w); stack.push(w); }
        }
      }
      expect(seen.size).toBe(diff.orbs);
    }
  });

  it('is solvable: the hidden solution has no red line, even with orb contact', () => {
    for (const p of puzzles) expect(evaluate(p.solution, p.edges, { contactRadius: BOARD.contactRadius }).solved).toBe(true);
  });

  it('never starts solved, and usually meets the difficulty threshold', () => {
    let meets = 0;
    for (const p of puzzles) {
      const red = evaluate(p.start, p.edges, { contactRadius: BOARD.contactRadius }).redCount;
      expect(red).toBeGreaterThanOrEqual(1);
      if (red >= diff.minRedLines) meets++;
    }
    expect(meets / puzzles.length).toBeGreaterThan(0.97);
  });

  it('keeps every orb on the board', () => {
    const lim = BOARD.half - BOARD.margin;
    for (const p of puzzles) for (const q of [...p.start, ...p.solution]) {
      expect(Math.abs(q.x)).toBeLessThanOrEqual(lim);
      expect(Math.abs(q.y)).toBeLessThanOrEqual(lim);
    }
  });

  it('is deterministic per seed', () => {
    expect(generatePuzzle('same-seed', diff)).toEqual(generatePuzzle('same-seed', diff));
    expect(generatePuzzle('seed-a', diff)).not.toEqual(generatePuzzle('seed-b', diff));
  });
});

import { describe, expect, it } from 'vitest';
import { Game, ROUNDS, dailySeed } from '../src/game';

function fakeClock() {
  let t = 0;
  return { now: () => t, advance: (ms: number) => { t += ms; } };
}

/** Drag every orb onto the hidden solution, stopping as soon as the round is won. */
function solveRound(g: Game) {
  const target = g.puzzle.solution;
  for (let k = 0; k < target.length && g.phase === 'playing'; k++) {
    g.beginDrag(k);
    g.dragTo(target[k].x, target[k].y);
    g.endDrag();
  }
}

describe('Game', () => {
  it('starts every round unsolved, with live colours', () => {
    const g = new Game();
    g.startSession('practice', 'normal', 'unit');
    expect(g.phase).toBe('playing');
    expect(g.evaluation.redCount).toBeGreaterThan(0);
  });

  it('wins a round only on release, then plays 3 rounds to completion', () => {
    const clock = fakeClock();
    const g = new Game(clock.now);
    g.startSession('practice', 'hard', 'unit-3-rounds');
    for (let r = 0; r < ROUNDS; r++) {
      expect(g.round).toBe(r);
      solveRound(g);
      expect(g.phase).toBe('round-won');
      clock.advance(1000);
      g.nextRound();
    }
    expect(g.phase).toBe('complete');
    expect(g.results).toHaveLength(ROUNDS);
    expect(g.results.every((r) => r.moves >= 1)).toBe(true);
  });

  it('does not win while the orb is still held', () => {
    const g = new Game();
    g.startSession('practice', 'easy', 'unit-held');
    const target = g.puzzle.solution;
    for (let k = 0; k < target.length - 1; k++) { g.beginDrag(k); g.dragTo(target[k].x, target[k].y); g.endDrag(); }
    if (g.phase === 'playing') {
      const k = target.length - 1;
      g.beginDrag(k);
      g.dragTo(target[k].x, target[k].y);
      expect(g.evaluation.solved).toBe(true); // colours are live…
      expect(g.phase).toBe('playing');        // …but the round is decided on release
      g.endDrag();
      expect(g.phase).toBe('round-won');
    }
  });

  it('counts moves, ignores clicks, and undoes', () => {
    const g = new Game();
    g.startSession('practice', 'normal', 'unit-undo');
    const start = g.positions.map((p) => ({ ...p }));
    g.beginDrag(0); g.endDrag(); // click without moving
    expect(g.moves).toBe(0);
    g.beginDrag(0); g.dragTo(0, 0); g.endDrag();
    expect(g.moves).toBe(1);
    g.undo();
    expect(g.positions).toEqual(start);
    expect(g.moves).toBe(2);
    expect(g.canUndo).toBe(false);
  });

  it('clamps dragged orbs to the board and ignores input after the win', () => {
    const g = new Game();
    g.startSession('practice', 'easy', 'unit-clamp');
    g.beginDrag(3); g.dragTo(99, -99); g.endDrag();
    const lim = g.board.half - g.board.orbRadius;
    expect(g.positions[3]).toEqual({ x: lim, y: -lim, z: 0 });
    solveRound(g);
    expect(g.beginDrag(0)).toBe(false);
  });

  it('daily seed is the UTC date, and is the same puzzle for everyone', () => {
    expect(dailySeed(new Date('2026-12-05T23:30:00Z'))).toBe('daily-2026-12-05');
    const a = new Game(), b = new Game();
    a.startSession('daily', 'normal', dailySeed(new Date('2026-12-05T01:00:00Z')));
    b.startSession('daily', 'normal', dailySeed(new Date('2026-12-05T22:00:00Z')));
    expect(a.puzzle).toEqual(b.puzzle);
  });
});

// Session model: rounds, moves, undo, win detection. No rendering and no timers in here, so
// it can be driven by any view (the Three.js one today, a 3-D one later) and by tests.

import { BOARD, DIFFICULTIES, generatePuzzle, type Board, type DifficultyKey, type Puzzle } from './graph';
import { evaluate, type Evaluation } from './rules';

/** World-space position. The board is the plane z = 0 for now; the line rule uses (x, y). */
export interface Vec3 { x: number; y: number; z: number }

export type Mode = 'daily' | 'practice';
export type Phase = 'playing' | 'round-won' | 'complete';

/** Timing from SPEC §5: the solved board stays 1 s, then the next round starts 1 s later. */
export const WIN_HOLD_MS = 1000;
export const BETWEEN_ROUNDS_MS = 1000;
export const ROUNDS = 3;

/** A release closer than this to the grab point is a click, not a move. */
const MOVE_EPSILON = 1e-3;

export interface RoundResult { moves: number; ms: number }

export function dailySeed(date: Date): string {
  return `daily-${date.toISOString().slice(0, 10)}`; // UTC calendar day
}

export function randomSeed(): string {
  return `practice-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`;
}

export class Game {
  readonly board: Board = BOARD;
  mode: Mode = 'daily';
  difficulty: DifficultyKey = 'normal';
  seed = '';
  round = 0;
  phase: Phase = 'playing';
  puzzle!: Puzzle;
  positions: Vec3[] = [];
  evaluation!: Evaluation;
  moves = 0;
  results: RoundResult[] = [];
  private roundStartedAt = 0;
  private history: Vec3[][] = [];
  private dragging = -1;
  private dragFrom: Vec3 | null = null;

  constructor(private readonly now: () => number = () => performance.now()) {}

  startSession(mode: Mode, difficulty: DifficultyKey, seed: string): void {
    this.mode = mode;
    this.difficulty = difficulty;
    this.seed = seed;
    this.results = [];
    this.startRound(0);
  }

  startRound(k: number): void {
    this.round = k;
    this.puzzle = generatePuzzle(`${this.seed}#${k + 1}`, DIFFICULTIES[this.difficulty], this.board);
    this.positions = this.puzzle.start.map((p) => ({ x: p.x, y: p.y, z: 0 }));
    this.moves = 0;
    this.history = [];
    this.dragging = -1;
    this.phase = 'playing';
    this.roundStartedAt = this.now();
    this.reevaluate();
  }

  /** Call after WIN_HOLD_MS + BETWEEN_ROUNDS_MS. */
  nextRound(): void {
    if (this.phase !== 'round-won') return;
    if (this.round + 1 < ROUNDS) this.startRound(this.round + 1);
    else this.phase = 'complete';
  }

  get edges() { return this.puzzle.edges; }
  get canUndo() { return this.phase === 'playing' && this.history.length > 0 && this.dragging < 0; }
  get elapsedMs() { return this.now() - this.roundStartedAt; }

  beginDrag(orb: number): boolean {
    if (this.phase !== 'playing' || orb < 0 || orb >= this.positions.length) return false;
    this.dragging = orb;
    this.dragFrom = { ...this.positions[orb] };
    return true;
  }

  /** Move the dragged orb to a board point (clamped to the board). Colours update live. */
  dragTo(x: number, y: number): void {
    if (this.dragging < 0) return;
    const lim = this.board.half - this.board.orbRadius;
    this.positions[this.dragging] = { x: Math.max(-lim, Math.min(lim, x)), y: Math.max(-lim, Math.min(lim, y)), z: 0 };
    this.reevaluate();
  }

  /** Release: a real move is counted and the board is tested for the win (SPEC §5). */
  endDrag(): void {
    if (this.dragging < 0 || !this.dragFrom) return;
    const p = this.positions[this.dragging];
    const moved = Math.abs(p.x - this.dragFrom.x) + Math.abs(p.y - this.dragFrom.y) > MOVE_EPSILON;
    if (moved) {
      const before = this.positions.map((q) => ({ ...q }));
      before[this.dragging] = this.dragFrom;
      this.history.push(before);
      this.moves++;
    }
    this.dragging = -1;
    this.dragFrom = null;
    this.reevaluate();
    if (moved && this.evaluation.solved) {
      this.phase = 'round-won';
      this.results.push({ moves: this.moves, ms: this.elapsedMs });
    }
  }

  undo(): void {
    if (!this.canUndo) return;
    this.positions = this.history.pop()!;
    this.moves++; // an undo is a move too
    this.reevaluate();
  }

  restartRound(): void {
    if (this.phase === 'playing') this.startRound(this.round);
  }

  get draggingOrb() { return this.dragging; }

  private reevaluate(): void {
    this.evaluation = evaluate(this.positions, this.puzzle.edges, { contactRadius: this.board.contactRadius });
  }
}

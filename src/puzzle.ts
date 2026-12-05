import './style.css';
import { BETWEEN_ROUNDS_MS, Game, ROUNDS, WIN_HOLD_MS, dailySeed, randomSeed, type Mode } from './game';
import { DIFFICULTIES, type DifficultyKey } from './graph';
import { load, save } from './store';
import { BoardView } from './view';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const stage = $('stage');
const toast = $('toast');
const pipsEl = $('pips');
const statusEl = $('status');
const movesEl = $('moves');
const timerEl = $('timer');
const undoBtn = $<HTMLButtonElement>('undo');
const restartBtn = $<HTMLButtonElement>('restart');
const newBtn = $<HTMLButtonElement>('new');
const diffSel = $<HTMLSelectElement>('difficulty');
const rulesDlg = $<HTMLDialogElement>('rules');
const completeDlg = $<HTMLDialogElement>('complete');

const PREFS_KEY = 'unweave:prefs';
const prefs: { mode: Mode; difficulty: DifficultyKey; seenRules?: boolean } = {
  mode: 'daily', difficulty: 'normal', ...load<object>(PREFS_KEY, {}),
};
const savePrefs = () => save(PREFS_KEY, prefs);

for (const [key, d] of Object.entries(DIFFICULTIES)) diffSel.add(new Option(`${d.label} · ${d.lines} lines`, key));

const game = new Game();
let transition = 0; // pending round-transition timer
let toastTimer = 0;

const view = new BoardView(stage, game.board, {
  grab: (orb) => {
    const ok = game.beginDrag(orb);
    if (ok) render();
    return ok;
  },
  drag: (x, y) => { game.dragTo(x, y); render(); },
  release: () => {
    game.endDrag();
    render();
    if (game.phase === 'round-won') onRoundWon();
  },
});

function startSession(mode: Mode) {
  clearTimeout(transition);
  completeDlg.close();
  prefs.mode = mode;
  savePrefs();
  const difficulty: DifficultyKey = mode === 'daily' ? 'normal' : prefs.difficulty;
  game.startSession(mode, difficulty, mode === 'daily' ? dailySeed(new Date()) : randomSeed());
  view.newRound(game.positions.length);
  render();
}

function onRoundWon() {
  const last = game.round + 1 === ROUNDS;
  showToast(last ? 'All three rounds clear!' : `Round ${game.round + 1} clear`);
  transition = window.setTimeout(() => {
    view.clear();
    renderHud();
    transition = window.setTimeout(() => {
      game.nextRound();
      if (game.phase === 'complete') return onComplete();
      view.newRound(game.positions.length);
      render();
    }, last ? 200 : BETWEEN_ROUNDS_MS);
  }, WIN_HOLD_MS);
}

function onComplete() {
  const moves = game.results.reduce((s, r) => s + r.moves, 0);
  const ms = game.results.reduce((s, r) => s + r.ms, 0);
  const what = game.mode === 'daily' ? `Today's weave (${game.seed.slice(6)})` : `${DIFFICULTIES[game.difficulty].label} practice`;
  $('complete-summary').textContent = `${what}: ${moves} moves in ${formatTime(ms)}.`;
  if (game.mode === 'daily') save(`unweave:${game.seed}`, { moves, ms });
  renderHud();
  completeDlg.showModal();
}

// dialog buttons close from script: a sandboxed frame (such as a claude.ai artifact) may refuse
// <form method="dialog">. The button's value becomes the dialog's returnValue.
for (const b of document.querySelectorAll<HTMLButtonElement>('dialog button[data-dismiss]')) {
  b.addEventListener('click', () => b.closest('dialog')?.close(b.value));
}
completeDlg.addEventListener('close', () => {
  if (completeDlg.returnValue === 'practice') startSession('practice');
  else if (completeDlg.returnValue === 'again') startSession(game.mode);
});

function render() {
  view.update({
    positions: game.positions,
    edges: game.edges,
    red: game.evaluation.red,
    dragging: game.draggingOrb,
    won: game.phase !== 'playing',
  });
  renderHud();
}

function renderHud() {
  document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === game.mode)));
  diffSel.value = game.difficulty;
  diffSel.disabled = game.mode === 'daily';
  diffSel.title = game.mode === 'daily' ? 'The daily puzzles are always Normal' : 'Difficulty';
  pipsEl.replaceChildren(...Array.from({ length: ROUNDS }, (_, k) => {
    const pip = document.createElement('span');
    const done = k < game.results.length;
    pip.className = `pip${done ? ' done' : k === game.round && game.phase === 'playing' ? ' current' : ''}`;
    pip.title = `Round ${k + 1}${done ? ' cleared' : ''}`;
    return pip;
  }));
  const red = game.evaluation.redCount;
  statusEl.innerHTML = game.phase === 'playing'
    ? (red ? `<span class="red">${red}</span> of ${game.edges.length} lines crossed` : '<span class="ok">All clear</span>, let go to finish')
    : game.phase === 'round-won' ? '<span class="ok">Round clear</span>' : '<span class="ok">Complete</span>';
  movesEl.textContent = `${game.moves} move${game.moves === 1 ? '' : 's'}`;
  undoBtn.disabled = !game.canUndo;
  restartBtn.disabled = game.phase !== 'playing';
  newBtn.title = game.mode === 'daily' ? "Restart today's puzzles" : 'New practice puzzles';
}

function formatTime(ms: number) {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function showToast(text: string) {
  toast.textContent = text;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove('show'), 1600);
}

setInterval(() => { if (game.phase === 'playing') timerEl.textContent = formatTime(game.elapsedMs); }, 250);

document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) =>
  b.addEventListener('click', () => { if (b.dataset.mode !== game.mode) startSession(b.dataset.mode as Mode); }));
diffSel.addEventListener('change', () => {
  prefs.difficulty = diffSel.value as DifficultyKey;
  startSession('practice');
});
newBtn.addEventListener('click', () => startSession(game.mode));
undoBtn.addEventListener('click', () => { game.undo(); render(); });
restartBtn.addEventListener('click', () => { game.restartRound(); view.newRound(game.positions.length); render(); });
$('help').addEventListener('click', () => rulesDlg.showModal());
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); game.undo(); render(); }
});

startSession(prefs.mode);
if (!prefs.seenRules) {
  rulesDlg.showModal();
  prefs.seenRules = true;
  savePrefs();
}

// for automated browser checks and debugging
Object.assign(window, { __unweave: { game, view } });

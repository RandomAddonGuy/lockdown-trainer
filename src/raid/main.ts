import './trainer.css';
import { load, save as saveStored } from '../store';
import { ABILITIES, Abilities, SPRINT_SECONDS, type AbilityName } from './abilities';
import { ICONS, type IconName } from './icons';
import {
  CAST_SECONDS, CYCLE_SECONDS, DEFAULT_SETTINGS, LockdownSim, MARK_SECONDS, RAID_SKILLS, STUN_SECONDS, WHIRLWIND_DELAY, untilLockdown,
  type NetworkResult, type Phase, type RaidSetting, type RaidSkill, type Settings,
} from './sim';
import { angleOf, type ControlScheme } from './view/controls';
import { ACTIONS, UNBINDABLE, actionOf, bindKey, cleanBindings, clearKey, keyLabel, type Action, type Bindings } from './view/keys';
import { ArenaView } from './view3d';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const STORE = 'lockdown:settings';
type Prefs = Settings & { hint: boolean; controls: ControlScheme; sprint: boolean; blink: boolean; keys: Bindings };
const RAID_SETTINGS: readonly RaidSetting[] = [...RAID_SKILLS, 'mixed'];
const saved = load<Partial<Prefs> & Record<string, unknown>>(STORE, {});
// settings that are gone: "Bots react", and the loop bots (the "Keep Me in the Loop" achievement)
const { botSkill: _a, loopBots: _b, loopFollow: _c, ...kept } = saved && typeof saved === 'object' ? saved : {};
const prefs: Prefs = { ...DEFAULT_SETTINGS, hint: true, controls: 'wow', sprint: false, blink: false, ...kept, keys: cleanBindings(kept.keys) };
if (!RAID_SETTINGS.includes(prefs.raidSkill)) prefs.raidSkill = DEFAULT_SETTINGS.raidSkill;
prefs.seed = `session-${Date.now().toString(36)}`;

// key names for the HUD (Settings → Key bindings)
/** the keyboard's own key names (e.g. AZERTY), where the browser tells */
let layoutMap: ReadonlyMap<string, string> | null = null;
const keyOf = (a: Action) => keyLabel(prefs.keys[a][0] || prefs.keys[a][1], layoutMap);
const ACTION_LABEL = Object.fromEntries(ACTIONS.map(({ id, label }) => [id, label])) as Record<Action, string>;

const sim = new LockdownSim(prefs);
const view = new ArenaView($('stage'));
view.controls.scheme = prefs.controls;
view.controls.bindings = prefs.keys;
let paused = false;

// touch screens: joystick and camera drag (view/touch.ts); the HUD makes room for them
const setTouch = (on: boolean) => {
  document.body.classList.toggle('touch', on);
  renderHint();
};
view.controls.onTouchMode = setTouch;
setTouch(view.controls.touchMode);

for (const el of document.querySelectorAll<HTMLElement>('[data-icon]')) el.innerHTML = ICONS[el.dataset.icon as IconName];

// how long the current wait before the next Lockdown is, for the timer bar
let phaseSeen: Phase | null = null;
let waitTotal = 1;

const SKILL_LABEL: Record<RaidSkill, string> = { flawless: 'Flawless', good: 'Good', average: 'Average', bad: 'Bad', terrible: 'Terrible' };
const SKILL_ABOUT: Record<RaidSetting, string> = {
  flawless: 'They move at once and rearrange around wherever you stand: it clears even if you stay put.',
  good: 'Quick, and straight to their spots. You go to yours.',
  average: 'Slower. Some go the wrong way first, and they stop a little off their spots.',
  bad: "Late and sloppy, some stand still for seconds, and they don't plan around you: find the spot that fixes it.",
  terrible: 'Most of them are late or lost. Fixing it is up to you.',
  mixed: 'A different raid every network, from flawless to terrible. The network info says which.',
};

// ---------- settings panel ----------
const field = <T extends HTMLInputElement | HTMLSelectElement>(id: keyof Prefs) => $<T>(id as string);
function syncForm() {
  const s = prefs;
  field<HTMLInputElement>('raidSize').value = String(s.raidSize);
  $('raidSizeOut').textContent = `${s.raidSize} (${Math.floor(s.raidSize / 2)}–${Math.ceil(s.raidSize / 2)} linked)`;
  field<HTMLSelectElement>('model').value = s.model;
  field<HTMLSelectElement>('density').value = s.density;
  $('densityRow').hidden = s.model !== 'web';
  field<HTMLSelectElement>('who').value = s.who;
  field<HTMLInputElement>('interval').value = String(s.interval);
  $('intervalOut').textContent = s.realTiming ? `(the fight's ${CYCLE_SECONDS} s cycle instead)` : `${s.interval} s`;
  field<HTMLInputElement>('realTiming').checked = s.realTiming;
  field<HTMLSelectElement>('raidSkill').value = s.raidSkill;
  $('raidSkillAbout').textContent = SKILL_ABOUT[s.raidSkill];
  field<HTMLSelectElement>('controls').value = s.controls;
  field<HTMLInputElement>('knockback').checked = s.knockback;
  field<HTMLInputElement>('whirlwind').checked = s.whirlwind;
  field<HTMLInputElement>('hint').checked = s.hint;
  field<HTMLInputElement>('sprint').checked = s.sprint;
  field<HTMLInputElement>('blink').checked = s.blink;
  field('interval').disabled = s.realTiming;
  renderHint();
}
function renderHint() {
  const touch = view.controls.touchMode;
  const pair = (a: Action, b: Action) => `${keyOf(a)}/${keyOf(b)}`;
  const items = touch
    ? ['Left thumb moves you', 'drag on the right turns the camera', 'pinch zooms']
    : prefs.controls === 'wow'
      ? [`${pair('forward', 'back')} run`, `${pair('turnLeft', 'turnRight')} turn`, `${pair('strafeLeft', 'strafeRight')} strafe`, 'right-drag steers', 'left-drag looks', 'wheel zooms']
      : [`${(['forward', 'turnLeft', 'back', 'turnRight'] as Action[]).map(keyOf).join('/')} move`, 'drag to look around', 'wheel to zoom'];
  if (!touch) for (const a of ['sprint', 'blink'] as AbilityName[]) if (prefs[a]) items.push(`${keyOf(a)} ${ABILITIES[a].label.toLowerCase()}`);
  // a long hint wraps between items, never inside one
  $('controls-hint').textContent = items.map((t) => t.replace(/ /g, ' ')).join(' · ');
}
function save() {
  const { seed: _seed, ...rest } = prefs;
  saveStored(STORE, rest);
}
const RESTARTS: (keyof Prefs)[] = ['raidSize', 'model', 'density', 'who'];
for (const id of ['raidSize', 'model', 'density', 'who', 'interval', 'realTiming', 'raidSkill', 'controls', 'knockback', 'whirlwind', 'hint', 'sprint', 'blink'] as (keyof Prefs)[]) {
  const el = field<HTMLInputElement>(id);
  el.addEventListener(el.type === 'range' ? 'input' : 'change', () => {
    const v = el.type === 'checkbox' ? el.checked : el.type === 'range' ? Number(el.value) : el.value;
    (prefs as unknown as Record<string, unknown>)[id] = v;
    save();
    syncForm();
    view.controls.scheme = prefs.controls;
    if (RESTARTS.includes(id)) restart();
    else {
      // the raid's skill applies from the next Lockdown
      const { interval, realTiming, raidSkill, knockback, whirlwind } = prefs;
      sim.settings = { ...sim.settings, interval, realTiming, raidSkill, knockback, whirlwind };
    }
  });
}
function restart() {
  prefs.seed = `session-${Date.now().toString(36)}`;
  sim.reset(prefs);
  abilities.reset();
  view.resetCamera();
  faceBoss();
  phaseSeen = null;
  renderResults();
}
/** turn you (and the camera behind you) towards the boss */
function faceBoss() {
  const b = sim.boss.pos, y = sim.you.pos;
  view.controls.facing = view.controls.yaw = angleOf({ x: b.x - y.x, y: b.y - y.y });
}
$('restart').addEventListener('click', restart);
$('gear').addEventListener('click', () => {
  const panel = $('settings');
  panel.hidden = !panel.hidden;
  $('gear').setAttribute('aria-expanded', String(!panel.hidden));
});
// `silent` keeps the "Paused" banner away (for screenshots of a frozen moment)
let silentPause = false;
const setPaused = (p: boolean, silent = false) => {
  paused = p;
  silentPause = p && silent;
  $('pause').textContent = paused && !silentPause ? 'Resume' : 'Pause';
};
$('pause').addEventListener('click', () => setPaused(!paused));
window.addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement)?.closest?.('input, select, textarea, dialog')) return;
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || starting) return;
  const action = actionOf(prefs.keys, e.code);
  if (action === 'pause') setPaused(!paused);
  else if (action === 'sprint' || action === 'blink') useAbility(action);
});

// ---------- key bindings dialog ----------
const keysDlg = $<HTMLDialogElement>('keys-dialog'), keysRows = $('keys-rows'), keysNote = $('keys-note');
/** the key slot waiting for a key press, if any */
let waiting: { action: Action; slot: 0 | 1 } | null = null;
let swallowCancel = false;
function renderKeys() {
  keysRows.innerHTML = ACTIONS.map(({ id, label }) => `<tr><th scope="row">${label}</th>${([0, 1] as const).map((i) => {
    const on = waiting?.action === id && waiting.slot === i, code = prefs.keys[id][i];
    return `<td><button type="button" class="key${code ? '' : ' none'}${on ? ' waiting' : ''}" data-action="${id}" data-slot="${i}" aria-label="${label}, key ${i + 1}">${on ? 'Press a key' : esc(keyLabel(code, layoutMap))}</button></td>`;
  }).join('')}</tr>`).join('');
}
function applyKeys() {
  view.controls.bindings = prefs.keys;
  renderHint();
  for (const [name, btn] of abilityButtons) {
    btn.querySelector('kbd')!.textContent = keyOf(name);
    btn.title = `${ABILITIES[name].label} (${keyOf(name)}): ${ABILITIES[name].about}`;
  }
  $('pause').title = `Pause (${keyOf('pause')})`;
  if (keysDlg.open) renderKeys();
}
$('keys-open').addEventListener('click', () => {
  waiting = null;
  keysNote.textContent = '';
  renderKeys();
  keysDlg.showModal();
});
keysRows.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-action]');
  if (!btn) return;
  waiting = { action: btn.dataset.action as Action, slot: Number(btn.dataset.slot) as 0 | 1 };
  keysNote.textContent = '';
  renderKeys();
});
keysDlg.addEventListener('click', (e) => {
  // a click anywhere else stops waiting for a key
  if (waiting && !(e.target as HTMLElement).closest('button[data-action]')) { waiting = null; renderKeys(); }
});
keysDlg.addEventListener('cancel', (e) => { if (swallowCancel) { e.preventDefault(); swallowCancel = false; } });
keysDlg.addEventListener('close', () => { waiting = null; });
$('keys-reset').addEventListener('click', () => {
  prefs.keys = cleanBindings(null);
  waiting = null;
  keysNote.textContent = 'Back to the default keys.';
  save();
  applyKeys();
});
window.addEventListener('keydown', (e) => {
  if (!waiting || !keysDlg.open) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  const { action, slot } = waiting;
  waiting = null;
  if (e.code === 'Escape') {
    swallowCancel = true; // Esc cancels the binding, not the dialog
    keysNote.textContent = '';
  } else if (e.code === 'Backspace' || e.code === 'Delete') {
    prefs.keys = clearKey(prefs.keys, action, slot);
    keysNote.textContent = `${ACTION_LABEL[action]}: key ${slot + 1} cleared.`;
  } else if (UNBINDABLE.has(e.code)) {
    keysNote.textContent = `${keyLabel(e.code, layoutMap)} can't be bound.`;
  } else {
    const { bindings, from } = bindKey(prefs.keys, action, slot, e.code);
    prefs.keys = bindings;
    const key = keyLabel(e.code, layoutMap);
    keysNote.textContent = from ? `${key} now does ${ACTION_LABEL[action]} (it was on ${ACTION_LABEL[from]}).` : `${key} now does ${ACTION_LABEL[action]}.`;
  }
  save();
  applyKeys();
  renderKeys();
}, { capture: true });
// what's printed on the keys, if the browser tells (not in every frame or browser)
type KeyboardApi = { getLayoutMap?: () => Promise<ReadonlyMap<string, string>> };
(navigator as Navigator & { keyboard?: KeyboardApi }).keyboard?.getLayoutMap?.()
  .then((m) => { layoutMap = m; applyKeys(); }, () => {});

// ---------- movement abilities (yours: settings "My movement abilities") ----------
const abilities = new Abilities();
const abilityBar = $('abilities');
const abilityButtons = new Map<AbilityName, HTMLButtonElement>();
for (const btn of abilityBar.querySelectorAll<HTMLButtonElement>('.ability')) {
  const name = btn.dataset.ability as AbilityName;
  abilityButtons.set(name, btn);
  btn.tabIndex = -1;
  // on press, not on release: a game button should answer at once
  btn.addEventListener('pointerdown', (e) => { e.preventDefault(); useAbility(name); });
}
function useAbility(name: AbilityName) {
  if (!prefs[name] || paused) return;
  const you = sim.you, from = { ...you.pos };
  if (abilities.use(name, you, view.controls.facing) && name === 'blink') view.blinked(from, you.pos);
}
function renderAbilities() {
  const any = prefs.sprint || prefs.blink;
  if (abilityBar.hidden === any) {
    abilityBar.hidden = !any;
    document.body.classList.toggle('abilities', any);
  }
  for (const [name, btn] of abilityButtons) {
    btn.hidden = !prefs[name];
    const cd = abilities.cooldown[name];
    btn.classList.toggle('cooling', cd > 0);
    btn.classList.toggle('on', name === 'sprint' && sim.you.sprintLeft > 0);
    btn.style.setProperty('--f', (cd / ABILITIES[name].cooldown).toFixed(3));
    const text = cd > 0 ? String(Math.ceil(cd)) : '';
    const el = btn.querySelector<HTMLElement>('.cd')!;
    if (el.textContent !== text) el.textContent = text;
  }
}
applyKeys();

// dialog buttons close from script: a sandboxed frame (such as a claude.ai artifact) may refuse
// <form method="dialog">. The button's value becomes the dialog's returnValue.
for (const b of document.querySelectorAll<HTMLButtonElement>('dialog button[data-dismiss]')) {
  b.addEventListener('click', () => b.closest('dialog')?.close(b.value));
}
const helpDlg = $<HTMLDialogElement>('help-dialog');
// The fight waits while the help is open (it opens by itself on a first visit): "Got it" starts it.
let pausedBeforeHelp: boolean | null = null;
const showHelp = () => {
  if (!helpDlg.open) { pausedBeforeHelp = paused; setPaused(true, true); }
  helpDlg.showModal();
  // opening focuses "Got it", which scrolls a phone-sized dialog to its end: start at the top
  helpDlg.scrollTop = 0;
};
// Opening the page: paused, the help first, then the settings in the middle of the screen with
// a Start button. Later, "?" opens the help over a paused fight that goes on when it closes.
let starting = true;
helpDlg.addEventListener('close', () => {
  if (starting) { openStart(); return; }
  if (pausedBeforeHelp !== null) { setPaused(pausedBeforeHelp); pausedBeforeHelp = null; }
});
$('help').addEventListener('click', showHelp);
function openStart() {
  const panel = $('settings');
  panel.hidden = false;
  panel.classList.add('start');
  panel.scrollTop = 0;
  document.body.classList.add('starting');
}
$('start').addEventListener('click', () => {
  starting = false;
  const panel = $('settings');
  panel.classList.remove('start');
  panel.hidden = true;
  document.body.classList.remove('starting');
  $('gear').setAttribute('aria-expanded', 'false');
  pausedBeforeHelp = null;
  restart();
  setPaused(false);
});
setPaused(true, true);
showHelp();

// ---------- HUD ----------
const banner = $('banner'), castbar = $('castbar'), debuffs = $('debuffs'), netinfo = $('netinfo'), timers = $('timers');
const castFill = castbar.querySelector<HTMLElement>('.fill')!, castTime = castbar.querySelector<HTMLElement>('.time')!;
let shownResults = -1;

const icon = (name: IconName) => `<span class="icon">${ICONS[name]}</span>`;
const setHtml = (el: HTMLElement, html: string) => { if (el.innerHTML !== html) el.innerHTML = html; };

function renderHud() {
  const you = sim.you;
  const cast = sim.castProgress;
  castbar.hidden = cast === null;
  if (cast !== null) {
    castFill.style.width = `${(cast * 100).toFixed(1)}%`;
    castTime.textContent = ((1 - cast) * CAST_SECONDS).toFixed(1);
  }

  // boss-mod style timer bars
  if (sim.phase !== phaseSeen) {
    const from = phaseSeen;
    phaseSeen = sim.phase;
    // the bar's full length: the whole wait, from the end of a network (or the start) to the marks
    if (sim.phase === 'resolved' || (sim.phase === 'idle' && from !== 'resolved')) waitTotal = Math.max(1, untilLockdown(sim) ?? 1);
    // on a phone, opened results fold away when the next Lockdown starts, so the warning shows
    if (sim.phase === 'marked' && smallScreen.matches) foldResults(true);
  }
  let bars = '';
  const bar = (name: IconName, label: string, left: number, total: number, cls = '') =>
    `<div class="timer ${cls}">${icon(name)}<div class="bar"><div class="fill" style="width:${Math.max(0, Math.min(100, (left / total) * 100)).toFixed(1)}%"></div>`
    + `<span class="label">${label}</span><span class="time">${left.toFixed(left < 10 ? 1 : 0)}</span></div></div>`;
  // with real timing the bar spans the fight's whole cycle, so it keeps running through networks
  const total = sim.settings.realTiming ? CYCLE_SECONDS : waitTotal;
  const next = untilLockdown(sim);
  if (next !== null) bars = bar('lockdown', 'Lockdown', next, total);
  else if (sim.phase === 'marked') bars = bar('lockdown', 'Detonation', sim.phaseLeft, MARK_SECONDS, 'urgent');
  else if (sim.phase === 'network' && sim.settings.realTiming && sim.network) {
    bars = bar('lockdown', 'Lockdown', Math.max(0, sim.network.startedAt - MARK_SECONDS + CYCLE_SECONDS - sim.time), total);
  }
  if (sim.nextWhirlwind !== null) bars += bar('whirlwind', 'Whirlwind', sim.nextWhirlwind, WHIRLWIND_DELAY);
  setHtml(timers, bars);

  const marked = sim.raiders.filter((r) => r.markLeft > 0).length;
  const net = sim.network;
  let html = '';
  if (paused && !silentPause) html = `Paused<span class="small">${esc(keyOf('pause'))} or the Pause button resumes</span>`;
  else if (sim.phase === 'idle') html = '';
  else if (sim.phase === 'marked') {
    html = you.markLeft > 0
      ? `<span class="red">Lockdown on you</span>, spread out!<span class="small">explodes in ${you.markLeft.toFixed(1)} s · 8 yd knockback · ${marked} marked</span>`
      : `Lockdown on ${marked} players<span class="small">stay 8 yd away from the marks</span>`;
  } else if (sim.phase === 'network' && net) {
    const crossing = net.evaluation.redCount;
    html = you.linked
      ? `<span class="red">Linked</span>: untangle the beams<span class="small">${crossing} of ${net.edges.length} beams crossing</span>`
      : `Network active<span class="small">${crossing} of ${net.edges.length} beams crossing · you're not linked</span>`;
  } else if (sim.phase === 'resolved') {
    const r = sim.results[sim.results.length - 1];
    html = `<span class="clear">Network resolved</span> in ${r.seconds.toFixed(1)} s`
      + `<span class="small">${SKILL_LABEL[r.skill]} raid${r.youLinked ? '' : ' · you were not linked'}</span>`;
  }
  setHtml(banner, html);

  // your debuffs, game-style: icon, time left, name
  const d: string[] = [];
  const aura = (name: IconName, label: string, time: string, cls: string, frac: number | null) =>
    `<div class="aura ${cls}" title="${label}">${icon(name)}${frac === null ? '' : `<span class="sweep" style="--f:${frac.toFixed(3)}"></span>`}`
    + `<span class="time">${time}</span><span class="label">${label}</span></div>`;
  if (you.markLeft > 0) d.push(aura('lockdown', 'Lockdown', you.markLeft.toFixed(1), 'mark', 1 - you.markLeft / MARK_SECONDS));
  if (you.linked && net) d.push(aura('network', 'Lockdown Network', (sim.time - net.startedAt).toFixed(1), 'link', null));
  if (you.sprintLeft > 0) d.push(aura('sprint', 'Sprint', you.sprintLeft.toFixed(1), 'buff', 1 - you.sprintLeft / SPRINT_SECONDS));
  if (you.stunLeft > 0) d.push(aura('stun', 'Stunned', you.stunLeft.toFixed(1), 'stun', 1 - you.stunLeft / STUN_SECONDS));
  setHtml(debuffs, d.join(''));

  let ni = '';
  if (sim.phase === 'network' && net) {
    const c = net.evaluation.redCount;
    ni = `${c ? `<span class="red">${c} crossing</span>` : '<span class="clear">0 crossing</span>'} · ${net.members.length} linked · ${(sim.time - net.startedAt).toFixed(1)} s · ${SKILL_LABEL[net.skill]} raid`;
  }
  setHtml(netinfo, ni);
  if (sim.results.length !== shownResults) renderResults();
  renderAbilities();
}

// on small screens the results fold into one line; a tap opens them
const resultsEl = $('results');
const smallScreen = matchMedia('(max-width: 640px), (max-height: 500px)');
const foldResults = (fold: boolean) => {
  resultsEl.classList.toggle('collapsed', fold);
  resultsEl.querySelector('h3')?.setAttribute('aria-expanded', String(!fold));
};
smallScreen.addEventListener('change', () => foldResults(smallScreen.matches));
resultsEl.addEventListener('click', (e) => { if ((e.target as HTMLElement).closest('h3.toggle')) foldResults(!resultsEl.classList.contains('collapsed')); });
resultsEl.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && (e.target as HTMLElement).closest('h3.toggle')) { e.preventDefault(); foldResults(!resultsEl.classList.contains('collapsed')); }
});
foldResults(smallScreen.matches);

function renderResults() {
  shownResults = sim.results.length;
  const el = resultsEl;
  if (!sim.results.length) { el.innerHTML = ''; return; }
  const last = sim.results[sim.results.length - 1];
  const mine = sim.results.filter((r) => r.youLinked);
  const avg = (rs: readonly NetworkResult[]) => (rs.length ? (rs.reduce((s, r) => s + r.seconds, 0) / rs.length).toFixed(1) + ' s' : '–');
  const knocks = sim.results.reduce((s, r) => s + r.knockedByYou, 0);
  const stuns = sim.results.reduce((s, r) => s + r.stunned, 0);
  // how fast you solve it with each kind of raid
  const bySkill = RAID_SKILLS.map((k) => [k, mine.filter((r) => r.skill === k)] as const).filter(([, rs]) => rs.length)
    .map(([k, rs]) => `${SKILL_LABEL[k]} ${avg(rs)} (${rs.length})`).join(' · ');
  const summary = `${last.seconds.toFixed(1)} s · ${SKILL_LABEL[last.skill]}`;
  el.innerHTML = `<h3 class="toggle" role="button" tabindex="0" aria-expanded="${!el.classList.contains('collapsed')}">Last network<span class="summary">${summary}</span></h3><div class="body">`
    + `${last.youLinked ? 'You were linked' : 'You were not linked'} · ${last.linked} linked · ${last.seconds.toFixed(1)} s · ${SKILL_LABEL[last.skill]} raid<br>`
    + `Knockbacks: ${[last.knockedByYou ? `<span class="bad">you knocked ${last.knockedByYou}</span>` : '', last.youKnocked ? '<span class="bad">you got knocked</span>' : ''].filter(Boolean).join(' · ') || 'none'}`
    + (last.stunned ? ` · <span class="bad">stunned ${last.stunned}× by dwarfs</span>` : '')
    + `<h3 style="margin-top:8px">Session</h3>`
    + `${sim.results.length} networks · linked ${mine.length}× (avg ${avg(mine)}) · all ${avg(sim.results)}<br>`
    + (bySkill ? `Linked, by raid: ${bySkill}<br>` : '')
    + `${knocks ? `Your knockbacks: ${knocks}` : 'Your knockbacks: none'}${sim.settings.whirlwind ? ` · dwarf stuns: ${stuns}` : ''}</div>`;
}

// ---------- frame loop ----------
let last = performance.now();
function frame(now: number) {
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;
  const move = view.controls.update(dt, !paused);
  if (!paused) {
    abilities.step(dt);
    sim.step(dt, move);
  }
  view.update(sim, { hint: prefs.hint }, dt);
  renderHud();
  requestAnimationFrame(frame);
}
syncForm();
requestAnimationFrame(frame);

// for automated browser checks and debugging
Object.assign(window, { __lockdown: { sim, view, setPaused, abilities } });

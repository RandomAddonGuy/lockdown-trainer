// Lockdown / Lockdown Network simulation (Echo of Archaedas, The Worldcore). Renderer-independent
// and seeded: you are raider 0, everyone else is a bot.
//
// Timeline and numbers come from PTR combat logs (research/lockdown/NOTES.md):
//   * Lockdown marks ⌊alive/2⌋ players for 6 s; the next cast marks the other half.
//   * The marks detonate (8 yd, knockback) and at that instant the marked players are linked.
//   * Linked players take a tick every second. (The journal's 60% slow is left out: the user's
//     choice, so practice isn't spent walking.)
//   * The network has no time limit: it dissipates the moment no beams cross.
// (The achievement "Keep Me in the Loop", unlinked players inside the network when it ends, is
// left out: the user doesn't play for it.)
// The room: a round platform with a raised socket in the middle that nobody walks over. The boss
// is tanked near the edge, facing into the room; now and then its tank moves it a few yards along
// the edge. Melee stay behind it, ranged spread out in front, and everyone keeps moving. As an
// option, "Directive: Whirlwind" sends spinning dwarfs across the room that then stand still;
// touching one knocks you back a little and stuns you.
// How well the bots play is a setting (`raidSkill`): from a flawless raid that solves the network
// around you to a terrible one where you have to find the spot that fixes it.
// Ground coordinates: Pt {x, y} in yards, the room centred on (0, 0).

import { evaluate, type Edge, type Evaluation, type Pt } from '../rules';
import { makeRng, shuffle, type Rng } from '../rng';
import { fitAround, fitLayout, makeNetwork, type Fit, type NetworkModel, type WebDensity } from './network';

/** the platform's radius (the logs suggest about 45 yd; the user asked for more room) */
export const ARENA_RADIUS = 65;
/** the raised socket in the middle of the room: nobody walks over it */
export const SOCKET_RADIUS = 8;
export const RUN_SPEED = 7;
/** the boss walks after its tank more slowly than players run */
export const BOSS_SPEED = 4;
/** the boss is tanked near the edge, about this far from the middle (yd)… */
export const BOSS_RING = 46;
/** …and its tank moves it at most this far (yd) along the edge from where the pull started */
export const BOSS_ROAM = 10;
/** Sprint: +70% speed, like a rogue's */
export const SPRINT_BOOST = 1.7;
export const MARK_SECONDS = 6;
export const CAST_SECONDS = 2;
export const DETONATION_RADIUS = 8;
export const KNOCKBACK_SPEED = 18;
export const KNOCKBACK_SECONDS = 0.45;
export const FIRST_TICK = 2;
export const RESOLVED_HOLD = 3;
/** "Real timing": Lockdown marks every 63 s, the first 6 s into the pull (log: 6, 69, 132 s) */
export const CYCLE_SECONDS = 63;
export const FIRST_LOCKDOWN = 6;

// Directive: Whirlwind (an option). The numbers are guesses from the user's clips and boss-mod
// timers (Whirlwind came about 12 s after Lockdown), not from logs.
/** seconds after the Lockdown marks, from the 2nd Lockdown on */
export const WHIRLWIND_DELAY = 12;
export const DWARF_COUNT = 4;
/** seconds a dwarf's line shows before it spins along it */
export const DWARF_TELEGRAPH = 2;
export const DWARF_SPEED = 9;
/** a spinning dwarf hits whoever comes this close (yd) */
export const DWARF_HIT = 2.2;
/** the ring around a standing dwarf (yd) */
export const DWARF_RING = 3.5;
export const STUN_SECONDS = 1.5;
/** the dwarfs' small knockback: about 4 yd */
const BUMP_SPEED = 14, BUMP_SECONDS = 0.3;
/** a raider's own size, for walking round things */
const BODY = 0.6;
/** ranged stand in front of the boss, up to this angle (rad, 80°) either side of the way into the room */
const RANGED_SPREAD = 1.4;

export type WhoIsMarked = 'alternate' | 'me' | 'not-me' | 'random';
export type Role = 'tank' | 'melee' | 'ranged';

/** How well the rest of the raid plays one network. */
export type RaidSkill = 'flawless' | 'good' | 'average' | 'bad' | 'terrible';
/** The setting: a level, or a random level for every network. */
export type RaidSetting = RaidSkill | 'mixed';
export const RAID_SKILLS: readonly RaidSkill[] = ['flawless', 'good', 'average', 'bad', 'terrible'];

export interface SkillProfile {
  /** seconds before a bot starts moving */
  reaction: [number, number];
  /** chance that a linked bot heads for a wrong spot first, and seconds until it notices */
  wrongFirst: number;
  notice: [number, number];
  /** chance that a linked bot stands still a while before moving at all, and for how long */
  freeze: number;
  freezeFor: [number, number];
  /** how far (yd) linked bots end up from the planned spots; the network stays solvable */
  sloppy: number;
  /**
   * who the plan is made around: 'follow' re-fits it around wherever you stand (you can stay
   * put), 'with' fits it to everyone once, 'without' leaves you out (you find your own spot)
   */
  plan: 'follow' | 'with' | 'without';
}

export const SKILLS: Record<RaidSkill, SkillProfile> = {
  flawless: { reaction: [0.05, 0.25], wrongFirst: 0, notice: [0, 0], freeze: 0, freezeFor: [0, 0], sloppy: 0, plan: 'follow' },
  good: { reaction: [0.3, 0.9], wrongFirst: 0, notice: [0, 0], freeze: 0, freezeFor: [0, 0], sloppy: 0, plan: 'with' },
  average: { reaction: [0.6, 1.6], wrongFirst: 0.2, notice: [1.5, 3], freeze: 0.05, freezeFor: [2, 4], sloppy: 1.2, plan: 'with' },
  bad: { reaction: [1, 2.5], wrongFirst: 0.35, notice: [2, 4], freeze: 0.15, freezeFor: [3, 6], sloppy: 2.2, plan: 'without' },
  terrible: { reaction: [1.5, 3.5], wrongFirst: 0.5, notice: [2.5, 5], freeze: 0.3, freezeFor: [4, 8], sloppy: 3.2, plan: 'without' },
};

export interface Settings {
  raidSize: number;
  model: NetworkModel;
  density: WebDensity;
  /** seconds between a resolved network and the next Lockdown */
  interval: number;
  /** the fight's own rhythm instead: marks every CYCLE_SECONDS, whatever the networks took */
  realTiming: boolean;
  who: WhoIsMarked;
  knockback: boolean;
  raidSkill: RaidSetting;
  /** Directive: Whirlwind's dwarfs, from the 2nd Lockdown on */
  whirlwind: boolean;
  seed: string;
}

export const DEFAULT_SETTINGS: Settings = {
  raidSize: 20, model: 'web', density: 'normal', interval: 8, realTiming: false, who: 'alternate',
  knockback: true, raidSkill: 'good', whirlwind: false, seed: 'lockdown',
};

/** a raid that plans around you looks at where you are this often (s) */
const FOLLOW_EVERY = 0.35;

export interface Raider {
  id: number;
  name: string;
  color: string;
  /** the player at this screen */
  you: boolean;
  role: Role;
  pos: Pt;
  target: Pt | null;
  wait: number;
  /** a bot that went the wrong way notices at `at` and heads for `to` */
  fix: { at: number; to: Pt } | null;
  markLeft: number;
  linked: boolean;
  knock: { vx: number; vy: number; t: number } | null;
  /** seconds of stun left (a dwarf): no moving, no abilities */
  stunLeft: number;
  /** seconds of sprint left (you only) */
  sprintLeft: number;
  /**
   * where a bot likes to stand: an angle and a distance from the boss (melee: relative to the way
   * the boss faces; ranged: relative to the way into the room)
   */
  spot: { angle: number; dist: number };
  /** when a bot next picks a new place to stand */
  nextMove: number;
}

export interface Boss {
  pos: Pt;
  /** the way it faces (radians, as for raiders: 0 faces +y) */
  facing: number;
  /** walking after its tank */
  moving: boolean;
}

export interface Dwarf {
  id: number;
  /** its line: where it appears and where it stops */
  from: Pt;
  to: Pt;
  pos: Pt;
  phase: 'telegraph' | 'spin' | 'stand';
  /** seconds left of the telegraph */
  left: number;
  /** spin angle, for the view */
  spin: number;
  /** raiders it already hit on its way */
  hit: Set<number>;
}

export interface Circle { x: number; y: number; r: number }

export type Phase = 'idle' | 'marked' | 'network' | 'resolved';

export interface NetworkState {
  /** raider ids; index = network node */
  members: number[];
  /** beams between network nodes */
  edges: Edge[];
  /** the crossing-free spots the bots end up on (by node; yours is a valid spot for you) */
  targets: Pt[];
  center: Pt;
  radius: number;
  startedAt: number;
  evaluation: Evaluation;
  ticks: number;
  nextTick: number;
  /** how well the raid plays this one */
  skill: RaidSkill;
}

/** One network, as you saw it. */
export interface NetworkResult {
  linked: number;
  seconds: number;
  ticks: number;
  /** raider ids of the linked players */
  members: number[];
  skill: RaidSkill;
  youLinked: boolean;
  knockedByYou: number;
  youKnocked: boolean;
  /** times a dwarf stunned you, from the marks until it resolved */
  stunned: number;
}

/** What the view and the HUD read. */
export interface SimState {
  readonly settings: Settings;
  readonly raiders: readonly Raider[];
  readonly phase: Phase;
  readonly phaseLeft: number;
  readonly time: number;
  readonly network: NetworkState | null;
  readonly results: readonly NetworkResult[];
  /** your spot in the raid's plan while you are linked */
  readonly youTarget: Pt | null;
  readonly you: Raider;
  /** how well the raid plays the current (or coming) network */
  readonly skill: RaidSkill;
  readonly castProgress: number | null;
  readonly boss: Boss;
  readonly dwarfs: readonly Dwarf[];
  /** seconds until the next Directive: Whirlwind, if one is coming */
  readonly nextWhirlwind: number | null;
  memberPositions(): Pt[];
}

export function clampToArena(p: Pt, margin = 0.5): Pt {
  const d = Math.hypot(p.x, p.y), lim = ARENA_RADIUS - margin;
  return d > lim ? { x: (p.x / d) * lim, y: (p.y / d) * lim } : p;
}

/** p pushed out of circle c (by `pad` more than its radius), if it was inside */
function outOf(p: Pt, c: Circle, pad: number): Pt {
  const dx = p.x - c.x, dy = p.y - c.y, d = Math.hypot(dx, dy), r = c.r + pad;
  if (d >= r) return p;
  if (d < 1e-6) return { x: c.x + r, y: c.y };
  return { x: c.x + (dx / d) * r, y: c.y + (dy / d) * r };
}

/** Does walking from a to b pass within c.r + pad of c's centre? */
function crossesCircle(a: Pt, b: Pt, c: Circle, pad: number): boolean {
  const ex = b.x - a.x, ey = b.y - a.y, len2 = ex * ex + ey * ey;
  if (len2 < 1e-9) return false;
  const t = Math.max(0, Math.min(1, ((c.x - a.x) * ex + (c.y - a.y) * ey) / len2));
  return Math.hypot(a.x + ex * t - c.x, a.y + ey * t - c.y) < c.r + pad;
}

/**
 * One step of `speed * dt` from `pos` towards `target`, walking round the circles in the way
 * (along the side the target is on). Returns the new position and whether it got there.
 */
export function stepToward(pos: Pt, target: Pt, speed: number, dt: number, blocks: readonly Circle[], pad = BODY): { pos: Pt; arrived: boolean } {
  const step = speed * dt;
  const dx = target.x - pos.x, dy = target.y - pos.y, d = Math.hypot(dx, dy);
  if (d <= step) return { pos: { ...target }, arrived: true };
  let ux = dx / d, uy = dy / d;
  for (const c of blocks) {
    if (!crossesCircle(pos, target, c, pad)) continue;
    const rx = pos.x - c.x, ry = pos.y - c.y, rl = Math.hypot(rx, ry) || 1e-6;
    const side = rx * (target.y - c.y) - ry * (target.x - c.x) >= 0 ? 1 : -1;
    let tx = (-ry / rl) * side, ty = (rx / rl) * side;
    if (rl < c.r + pad + 0.4) { tx += (rx / rl) * 0.5; ty += (ry / rl) * 0.5; } // keep off the edge
    const tl = Math.hypot(tx, ty);
    ux = tx / tl; uy = ty / tl;
    break;
  }
  return { pos: { x: pos.x + ux * step, y: pos.y + uy * step }, arrived: false };
}

/** p on the platform and off the socket (where a blink can land, for example) */
export function onFloor(p: Pt): Pt {
  return outOf(clampToArena(p), { x: 0, y: 0, r: SOCKET_RADIUS }, BODY);
}

/** Your movement for `dt`: a knockback if one is running, else `move` (length ≤ 1), unless stunned. */
export function moveHuman(r: Raider, move: Pt, dt: number): void {
  if (r.knock) {
    r.pos = { x: r.pos.x + r.knock.vx * dt, y: r.pos.y + r.knock.vy * dt };
    if ((r.knock.t -= dt) <= 0) r.knock = null;
  } else if (r.stunLeft <= 0) {
    const len = Math.hypot(move.x, move.y);
    if (len > 1e-6) {
      const k = (RUN_SPEED * (r.sprintLeft > 0 ? SPRINT_BOOST : 1) * dt) / Math.max(1, len);
      r.pos = { x: r.pos.x + move.x * k, y: r.pos.y + move.y * k };
    }
  }
  r.sprintLeft = Math.max(0, r.sprintLeft - dt);
  r.pos = onFloor(r.pos);
}

/** Idle time after the resolved hold: the interval setting, or what's left of the 63 s cycle. */
export function idleAfterHold(s: Settings, marksAt: number | null, holdEnd: number): number {
  if (!s.realTiming || marksAt === null) return s.interval;
  return Math.max(1, marksAt + CYCLE_SECONDS - holdEnd);
}

/** Seconds until the next Lockdown marks; null while marks or a network are up. */
export function untilLockdown(s: Pick<SimState, 'phase' | 'phaseLeft' | 'time' | 'settings' | 'network'>): number | null {
  if (s.phase === 'idle') return s.phaseLeft;
  if (s.phase !== 'resolved') return null;
  // the network forms at the detonation, MARK_SECONDS after the marks
  const marksAt = s.network ? s.network.startedAt - MARK_SECONDS : null;
  return s.phaseLeft + idleAfterHold(s.settings, marksAt, s.time + s.phaseLeft);
}

/** How many beams cross (players are points: the plain segment test). */
const crossings = (pos: readonly Pt[], edges: readonly Edge[]) => evaluate(pos, edges, { contactRadius: 0 }).redCount;
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const fromAngle = (a: number, d: number): Pt => ({ x: -Math.sin(a) * d, y: Math.cos(a) * d });

const NAMES = ['Aelrin', 'Brakka', 'Caldris', 'Dovanna', 'Eskarr', 'Fenwyth', 'Ghorak', 'Hesperia', 'Ilvane', 'Jorund', 'Kaelith', 'Lumara',
  'Morvek', 'Nyssa', 'Orrin', 'Pyrelle', 'Quillon', 'Ravvyn', 'Sorrel', 'Thandor', 'Ulvria', 'Vexa', 'Wrenna', 'Xanric', 'Yllora', 'Zuldan',
  'Arkhis', 'Belra', 'Corvane', 'Dresk'];
export const CLASS_COLORS = ['#c69b6d', '#f48cba', '#aad372', '#fff468', '#ffffff', '#0070dd', '#3fc7eb', '#8788ee', '#00ff98', '#ff7c0a', '#a330c9', '#33937f', '#c41e3a'];

export class LockdownSim implements SimState {
  settings: Settings;
  raiders: Raider[] = [];
  phase: Phase = 'idle';
  /** seconds left in the current phase (idle / marked / resolved) */
  phaseLeft = 0;
  time = 0;
  network: NetworkState | null = null;
  results: NetworkResult[] = [];
  /** spot for the "show my spot" hint while you are linked */
  youTarget: Pt | null = null;
  /** how well the raid plays the current cycle (a fresh pick per cycle when the setting is "mixed") */
  skill: RaidSkill = 'good';
  boss: Boss = { pos: { x: 0, y: BOSS_RING }, facing: Math.PI, moving: false };
  dwarfs: Dwarf[] = [];
  private rng: Rng;
  private lastMarked = new Set<number>();
  private knockPairs: Array<[number, number]> = [];
  /** a flawless raid's plan around you: the layout, your node, and its last placement */
  private around: { layout: Pt[]; pin: number; fit: Fit; at: Pt; next: number } | null = null;
  /** Lockdown casts so far (the dwarfs come from the 2nd on) */
  private cycle = 0;
  private whirlwindAt: number | null = null;
  /** when the tank next moves the boss a little */
  private bossMoveAt = 0;
  /** which way from the middle the boss is tanked (its spot by the edge: fromAngle(bossSide, BOSS_RING)) */
  private bossSide = 0;
  /** the tank is moving the boss: it walks after its tank until it is there */
  private dragging = false;
  /** dwarf stuns on you since the last marks */
  private stunsThisCycle = 0;

  constructor(settings: Partial<Settings> = {}) {
    this.settings = { ...DEFAULT_SETTINGS, ...settings };
    this.rng = makeRng(this.settings.seed);
    this.reset();
  }

  get you(): Raider { return this.raiders[0]; }

  get nextWhirlwind(): number | null {
    return this.whirlwindAt === null ? null : Math.max(0, this.whirlwindAt - this.time);
  }

  reset(settings: Partial<Settings> = {}): void {
    this.settings = { ...this.settings, ...settings };
    this.settings.raidSize = Math.max(10, Math.min(30, Math.round(this.settings.raidSize)));
    this.rng = makeRng(this.settings.seed);
    this.raiders = [];
    const n = this.settings.raidSize;
    const names = shuffle(this.rng, [...NAMES]);
    // the boss near the edge, facing into the room (its tank in front of it); you in front of it, off to one side
    const side = this.rng() * Math.PI * 2;
    const bossAt = fromAngle(side, BOSS_RING);
    this.bossSide = side;
    this.boss = { pos: bossAt, facing: side + Math.PI, moving: false };
    const melee = Math.round((n - 2) * 0.35);
    for (let id = 0; id < n; id++) {
      const you = id === 0;
      const role: Role = id === 1 ? 'tank' : id >= 2 && id < 2 + melee ? 'melee' : 'ranged';
      const spot = role === 'tank' ? { angle: 0, dist: 5 }
        : role === 'melee' ? { angle: Math.PI + (this.rng() - 0.5) * 3.6, dist: 4.5 + this.rng() * 3 }
          : { angle: (this.rng() - 0.5) * 2 * RANGED_SPREAD, dist: 15 + this.rng() * 15 };
      this.raiders.push({
        id, name: you ? 'You' : names[id % names.length], color: CLASS_COLORS[id % CLASS_COLORS.length], you, role,
        pos: { x: 0, y: 0 }, target: null, wait: 0, fix: null, markLeft: 0, linked: false, knock: null, stunLeft: 0, sprintLeft: 0,
        spot, nextMove: 0,
      });
    }
    this.dwarfs = [];
    const off = fromAngle(side + Math.PI + 0.9, 18);
    for (const r of this.raiders) r.pos = this.free(r.you ? { x: bossAt.x + off.x, y: bossAt.y + off.y } : this.roleSpot(r), 1.5);
    this.phase = 'idle';
    this.phaseLeft = this.settings.realTiming ? FIRST_LOCKDOWN : 3;
    this.time = 0;
    this.network = null;
    this.results = [];
    this.youTarget = null;
    this.lastMarked = new Set();
    this.around = null;
    this.cycle = 0;
    this.whirlwindAt = null;
    this.bossMoveAt = 8 + this.rng() * 8;
    this.dragging = false;
    this.stunsThisCycle = 0;
    this.skill = this.pickSkill();
  }

  private pickSkill(): RaidSkill {
    const s = this.settings.raidSkill;
    return s === 'mixed' ? RAID_SKILLS[Math.floor(this.rng() * RAID_SKILLS.length)] : s;
  }

  private get profile(): SkillProfile { return SKILLS[this.skill]; }

  /** Advance the world. `move` is your desired ground direction (length ≤ 1). */
  step(dt: number, move: Pt = { x: 0, y: 0 }): void {
    this.time += dt;
    this.moveBoss(dt);
    this.moveRaiders(dt, move);
    this.moveDwarfs(dt);
    switch (this.phase) {
      case 'idle':
        if ((this.phaseLeft -= dt) <= 0) this.startMarks();
        break;
      case 'marked':
        for (const r of this.raiders) if (r.markLeft > 0) r.markLeft = Math.max(0, r.markLeft - dt);
        if ((this.phaseLeft -= dt) <= 0) { this.detonate(); this.formNetwork(); }
        break;
      case 'network': {
        const net = this.network!;
        this.planAroundYou();
        net.evaluation = this.evaluateNetwork();
        if (this.time >= net.nextTick) { net.ticks++; net.nextTick += 1; }
        if (net.evaluation.solved) this.resolve();
        break;
      }
      case 'resolved':
        if ((this.phaseLeft -= dt) <= 0) {
          this.phase = 'idle';
          this.phaseLeft = idleAfterHold(this.settings, this.network ? this.network.startedAt - MARK_SECONDS : null, this.time);
          this.network = null;
        }
        break;
    }
    if (!this.settings.whirlwind) { this.dwarfs = []; this.whirlwindAt = null; }
    else if (this.whirlwindAt !== null && this.time >= this.whirlwindAt) { this.whirlwindAt = null; this.spawnDwarfs(); }
  }

  /** Lockdown cast bar progress (0..1) during the last CAST_SECONDS of the marks, else null. */
  get castProgress(): number | null {
    if (this.phase !== 'marked' || this.phaseLeft > CAST_SECONDS) return null;
    return 1 - this.phaseLeft / CAST_SECONDS;
  }

  memberPositions(): Pt[] {
    return this.network ? this.network.members.map((id) => this.raiders[id].pos) : [];
  }

  /** What nobody walks through: the socket, and the rings of standing dwarfs. */
  obstacles(): Circle[] {
    const out: Circle[] = [{ x: 0, y: 0, r: SOCKET_RADIUS }];
    for (const d of this.dwarfs) if (d.phase === 'stand') out.push({ x: d.pos.x, y: d.pos.y, r: DWARF_RING });
    return out;
  }

  /** Can someone stand at p (inside the platform, off the socket and the dwarfs' rings, with `margin`)? */
  isFree(p: Pt, margin = 1): boolean {
    if (Math.hypot(p.x, p.y) > ARENA_RADIUS - 1.5) return false;
    return this.obstacles().every((c) => dist(p, c) >= c.r + margin);
  }

  /** p moved off the socket and the dwarfs' rings (and onto the platform). */
  private free(p: Pt, margin = 1): Pt {
    let q = clampToArena(p, 1.5);
    for (let pass = 0; pass < 3; pass++) for (const c of this.obstacles()) q = clampToArena(outOf(q, c, margin), 1.5);
    return q;
  }

  private between([lo, hi]: [number, number]): number {
    return lo + this.rng() * (hi - lo);
  }

  private reaction(): number {
    return this.between(this.profile.reaction);
  }

  /** a bot is free to wander with its role: not linked, not waiting to fix a mistake */
  private idle(r: Raider): boolean {
    return !r.you && !r.linked && !r.fix;
  }

  // ---------- the boss and everyone's roles ----------

  private get tank(): Raider { return this.raiders[1]; }

  /**
   * The boss faces its tank while the tank is free to tank it, and walks after it (round the
   * socket) only when the tank moves it: it never chases a tank that ran off for a mark or a
   * network, so it stays by the edge and the tank comes back to it.
   */
  private moveBoss(dt: number): void {
    const b = this.boss, t = this.tank;
    const tanking = t.markLeft === 0 && !t.linked && !t.knock;
    const want = Math.atan2(-(t.pos.x - b.pos.x), t.pos.y - b.pos.y);
    const gap = dist(t.pos, b.pos);
    b.moving = false;
    if (!tanking) this.dragging = false;
    if (this.dragging && gap > 5.5) {
      const towards = { x: t.pos.x + (b.pos.x - t.pos.x) * (5 / gap), y: t.pos.y + (b.pos.y - t.pos.y) * (5 / gap) };
      const next = stepToward(b.pos, towards, BOSS_SPEED, dt, [{ x: 0, y: 0, r: SOCKET_RADIUS }], 3);
      b.pos = clampToArena(next.pos, 8);
      b.moving = true;
    } else if (this.dragging && !t.target) {
      this.dragging = false; // there
    }
    if (tanking) b.facing += Math.atan2(Math.sin(want - b.facing), Math.cos(want - b.facing)) * (1 - Math.exp(-dt * 3));
  }

  /**
   * Where a bot's role puts it now: the tank between the boss and the middle of the room (so the
   * boss faces into the room), melee behind the boss, ranged out in front of it.
   */
  private roleSpot(r: Raider): Pt {
    const b = this.boss;
    // the way into the room from the boss (0 faces +y, as everywhere)
    const inward = Math.atan2(b.pos.x, -b.pos.y);
    const a = r.role === 'tank' ? inward : r.role === 'melee' ? b.facing + r.spot.angle : inward + r.spot.angle;
    const o = fromAngle(a, r.spot.dist);
    return { x: b.pos.x + o.x, y: b.pos.y + o.y };
  }

  /** Every so often a free bot picks a new place: melee shuffle often, ranged now and then. */
  private wander(r: Raider): void {
    if (this.time < r.nextMove) return;
    const marked = this.raiders.filter((m) => m.markLeft > 0 && m !== r).map((m) => m.target ?? m.pos);
    if (r.role === 'tank') {
      // while the boss still walks after it, the tank holds still
      if (this.boss.moving) { r.nextMove = this.time + 0.5; return; }
      if (this.time >= this.bossMoveAt && r.markLeft === 0) {
        // move the boss a few yards along the edge, never far from where the pull started
        this.bossMoveAt = this.time + 15 + this.rng() * 10;
        for (let tries = 0; tries < 30; tries++) {
          const q = fromAngle(this.bossSide + (this.rng() - 0.5) * 2 * (BOSS_ROAM / BOSS_RING), BOSS_RING - 4 + this.rng() * 7);
          const along = dist(q, this.boss.pos);
          if (along < 5) continue;
          // the tank walks on past the new spot; the boss follows and stops 5 yd short of it: on the spot
          const p = { x: q.x + ((q.x - this.boss.pos.x) / along) * 5, y: q.y + ((q.y - this.boss.pos.y) / along) * 5 };
          if (!this.isFree(p, 2)) continue;
          r.target = p;
          r.nextMove = this.time + dist(r.pos, p) / RUN_SPEED + 0.5;
          this.dragging = true;
          return;
        }
      }
      r.target = this.free(this.roleSpot(r), 1);
      r.nextMove = this.time + 1 + this.rng();
      return;
    }
    if (r.role === 'melee') {
      r.spot.angle = Math.PI + Math.max(-1.9, Math.min(1.9, r.spot.angle - Math.PI + (this.rng() - 0.5) * 0.9));
      r.spot.dist = Math.max(4.5, Math.min(8, r.spot.dist + (this.rng() - 0.5) * 2));
    } else if (this.rng() < 0.3) {
      r.spot.angle = Math.max(-RANGED_SPREAD, Math.min(RANGED_SPREAD, r.spot.angle + (this.rng() - 0.5) * 1.2));
      r.spot.dist = 15 + this.rng() * 15;
    }
    let best: Pt | null = null;
    for (let tries = 0; tries < 8 && !best; tries++) {
      const base = this.roleSpot(r), jitter = r.role === 'melee' ? 1 : 2.5;
      const p = this.free({ x: base.x + (this.rng() - 0.5) * 2 * jitter, y: base.y + (this.rng() - 0.5) * 2 * jitter }, 1);
      if (marked.every((m) => dist(m, p) >= DETONATION_RADIUS + 1) || tries === 7) best = p;
    }
    r.target = best;
    r.nextMove = this.time + (r.role === 'melee' ? 1.2 + this.rng() * 1.8 : 3 + this.rng() * 4);
  }

  /** A marked bot doesn't freeze on its spot: it keeps shuffling, away from the other marks and the raid. */
  private fidget(r: Raider): void {
    if (this.time < r.nextMove || r.target) return;
    const marks = this.raiders.filter((m) => m.markLeft > 0 && m !== r).map((m) => m.target ?? m.pos);
    const raid = this.raiders.filter((m) => m.markLeft === 0).map((m) => m.pos);
    r.target = this.spreadSpot(r.pos, marks, raid, 1, 3.5);
    r.nextMove = this.time + 0.8 + this.rng() * 0.8;
  }

  private moveRaiders(dt: number, move: Pt): void {
    const blocks = this.obstacles();
    for (const r of this.raiders) {
      r.stunLeft = Math.max(0, r.stunLeft - dt);
      if (r.you) { moveHuman(r, move, dt); continue; }
      if (r.fix && this.time >= r.fix.at) { r.target = r.fix.to; r.fix = null; }
      if (r.knock) {
        r.pos = { x: r.pos.x + r.knock.vx * dt, y: r.pos.y + r.knock.vy * dt };
        if ((r.knock.t -= dt) <= 0) r.knock = null;
      } else if (r.wait > 0) {
        r.wait -= dt;
      } else {
        if (r.markLeft > 0) this.fidget(r);
        else if (this.idle(r)) this.wander(r);
        if (r.target) {
          const next = stepToward(r.pos, r.target, RUN_SPEED, dt, blocks);
          r.pos = next.pos;
          if (next.arrived) r.target = null;
        }
      }
      let p = clampToArena(r.pos);
      for (const c of blocks) p = outOf(p, c, BODY * 0.5);
      r.pos = p;
    }
  }

  // ---------- Directive: Whirlwind ----------

  private spawnDwarfs(): void {
    this.dwarfs = [];
    const keepClear = this.network && this.phase === 'network' ? this.network.targets : [];
    const socket = { x: 0, y: 0, r: SOCKET_RADIUS };
    for (let k = 0; k < DWARF_COUNT; k++) {
      for (let tries = 0; tries < 80; tries++) {
        const a = this.rng() * Math.PI * 2, d = SOCKET_RADIUS + 6 + this.rng() * (ARENA_RADIUS - SOCKET_RADIUS - 22);
        const from = fromAngle(a, d), dir = this.rng() * Math.PI * 2, len = 16 + this.rng() * 10;
        const to = { x: from.x + fromAngle(dir, len).x, y: from.y + fromAngle(dir, len).y };
        // never so close to the socket that the gap between them closes, never across it
        const out = Math.hypot(to.x, to.y);
        if (out > ARENA_RADIUS - 6 || out < SOCKET_RADIUS + DWARF_RING + 3 || crossesCircle(from, to, socket, 2)) continue;
        if (this.dwarfs.some((o) => dist(o.to, to) < 8 || dist(o.from, from) < 5)) continue;
        if (keepClear.some((p) => dist(p, to) < DWARF_RING + 2.5)) continue;
        this.dwarfs.push({ id: k, from, to, pos: { ...from }, phase: 'telegraph', left: DWARF_TELEGRAPH, spin: 0, hit: new Set() });
        break;
      }
    }
  }

  private moveDwarfs(dt: number): void {
    for (const d of this.dwarfs) {
      if (d.phase === 'telegraph') {
        d.spin += dt * 4;
        if ((d.left -= dt) <= 0) d.phase = 'spin';
      } else if (d.phase === 'spin') {
        d.spin += dt * 16;
        const next = stepToward(d.pos, d.to, DWARF_SPEED, dt, []);
        d.pos = next.pos;
        if (next.arrived) d.phase = 'stand';
      }
      // who it touches gets knocked back a little and stunned
      for (const r of this.raiders) {
        if (r.knock) continue;
        const near = dist(r.pos, d.pos);
        if (d.phase === 'spin' && near < DWARF_HIT + BODY && !d.hit.has(r.id)) { d.hit.add(r.id); this.bump(r, d.pos); }
        else if (d.phase === 'stand' && near < DWARF_RING + BODY * 0.5) {
          if (r.stunLeft <= 0) this.bump(r, d.pos);
          else if (!r.you) r.pos = outOf(r.pos, { x: d.pos.x, y: d.pos.y, r: DWARF_RING }, BODY * 0.5); // already stunned
        }
      }
    }
  }

  private bump(r: Raider, from: Pt): void {
    const dx = r.pos.x - from.x, dy = r.pos.y - from.y, d = Math.hypot(dx, dy);
    const a = d > 1e-6 ? Math.atan2(dy, dx) : this.rng() * Math.PI * 2;
    r.knock = { vx: Math.cos(a) * BUMP_SPEED, vy: Math.sin(a) * BUMP_SPEED, t: BUMP_SECONDS };
    r.stunLeft = STUN_SECONDS;
    if (r.you) this.stunsThisCycle++;
    else r.wait = Math.max(r.wait, STUN_SECONDS);
  }

  // ---------- Lockdown ----------

  private chooseMarked(): Raider[] {
    const n = this.raiders.length;
    const half = Math.floor(n / 2);
    const all = [...this.raiders];
    const bots = all.filter((r) => !r.you);
    let picked: Raider[];
    switch (this.settings.who) {
      case 'alternate':
        picked = this.lastMarked.size ? all.filter((r) => !this.lastMarked.has(r.id)) : shuffle(this.rng, all).slice(0, half);
        break;
      case 'me':
        picked = [this.you, ...shuffle(this.rng, bots).slice(0, half - 1)];
        break;
      case 'not-me':
        picked = shuffle(this.rng, bots).slice(0, half);
        break;
      default:
        picked = shuffle(this.rng, all).slice(0, half);
    }
    this.lastMarked = new Set(picked.map((r) => r.id));
    return picked;
  }

  private startMarks(): void {
    this.skill = this.pickSkill();
    this.cycle++;
    this.stunsThisCycle = 0;
    if (this.settings.whirlwind && this.cycle >= 2) this.whirlwindAt = this.time + WHIRLWIND_DELAY;
    const marked = this.chooseMarked();
    for (const r of marked) r.markLeft = MARK_SECONDS;
    this.phase = 'marked';
    this.phaseLeft = MARK_SECONDS;
    this.knockPairs = [];
    // Marked bots spread out to random spots ≥ 9 yd from each other (the explosion is 8 yd) and,
    // where they can, from the rest of the raid. You find your own spot.
    const taken: Pt[] = marked.filter((r) => r.you).map((r) => r.pos);
    const raid = this.raiders.filter((r) => r.markLeft === 0).map((r) => r.pos);
    for (const r of shuffle(this.rng, marked.filter((m) => !m.you))) {
      r.target = this.spreadSpot(r.pos, taken, raid);
      r.fix = null;
      r.wait = this.reaction();
      r.nextMove = this.time + r.wait + 1;
      taken.push(r.target);
    }
    // the others step away from the marks when they next move
    for (const r of this.raiders) if (r.markLeft === 0 && !r.you) r.nextMove = Math.min(r.nextMove, this.time + this.reaction());
  }

  /** A random safe spot for a marked bot: away from the other marks and the raid, a short run. */
  private spreadSpot(from: Pt, marks: readonly Pt[], raid: readonly Pt[], near = 4, far = 26): Pt {
    let best = from, bestScore = -Infinity;
    for (let tries = 0; tries < 48; tries++) {
      const a = this.rng() * Math.PI * 2, d = near + this.rng() * (far - near);
      let p = { x: from.x + Math.cos(a) * d, y: from.y + Math.sin(a) * d };
      const dc = Math.hypot(p.x, p.y), lim = ARENA_RADIUS * 0.85;
      if (dc > lim) p = { x: (p.x / dc) * lim, y: (p.y / dc) * lim };
      if (!this.isFree(p, 1.5)) continue;
      const closest = (qs: readonly Pt[]) => (qs.length ? Math.min(...qs.map((q) => dist(q, p))) : 99);
      const toMarks = closest(marks), toRaid = closest(raid);
      const score = (toMarks >= 9.5 ? 9.5 : toMarks * 3 - 19) + Math.min(toRaid, 8.5) * 0.6
        - 0.05 * dist(p, from) + this.rng() * 2.5;
      if (score > bestScore) { best = p; bestScore = score; }
    }
    return best === from ? this.free(from, 1.5) : best;
  }

  private detonate(): void {
    const marked = this.raiders.filter((r) => r.markLeft === 0 && this.lastMarked.has(r.id));
    if (this.settings.knockback) {
      for (const m of marked) {
        for (const p of this.raiders) {
          if (p === m) continue;
          const dx = p.pos.x - m.pos.x, dy = p.pos.y - m.pos.y;
          const d = Math.hypot(dx, dy);
          if (d >= DETONATION_RADIUS) continue;
          const a = d > 1e-6 ? Math.atan2(dy, dx) : this.rng() * Math.PI * 2;
          p.knock = { vx: Math.cos(a) * KNOCKBACK_SPEED, vy: Math.sin(a) * KNOCKBACK_SPEED, t: KNOCKBACK_SECONDS };
          this.knockPairs.push([m.id, p.id]);
        }
      }
    }
  }

  private formNetwork(): void {
    const members = shuffle(this.rng, this.raiders.filter((r) => this.lastMarked.has(r.id)).map((r) => r.id));
    const { edges, layout } = makeNetwork(this.rng, members.length, this.settings.model, this.settings.density);
    const prof = this.profile;
    // Where the knockbacks will leave everyone (bots plan from there).
    const landed = (r: Raider): Pt => this.free(r.knock ? { x: r.pos.x + r.knock.vx * r.knock.t, y: r.pos.y + r.knock.vy * r.knock.t } : r.pos, BODY);
    const current = members.map((id) => landed(this.raiders[id]));
    const cx = current.reduce((s, p) => s + p.x, 0) / current.length;
    const cy = current.reduce((s, p) => s + p.y, 0) / current.length;
    const spread = current.map((p) => Math.hypot(p.x - cx, p.y - cy)).sort((a, b) => a - b);
    let radius = Math.max(10, Math.min(24, spread[Math.floor(spread.length / 2)]));
    const pin = members.indexOf(this.you.id);
    const ok = (p: Pt) => this.isFree(p, 1.5);
    const inRoom = (c: Pt, r: number) => {
      const room = ARENA_RADIUS - 3 - r, d = Math.hypot(c.x, c.y);
      return d > room ? { x: (c.x / d) * room, y: (c.y / d) * room } : c;
    };
    let center = inRoom({ x: cx, y: cy }, radius);

    // the plan: around you (flawless), with everyone, or without you; never onto the socket
    this.around = null;
    let targets: Pt[] | null = null;
    if (prof.plan === 'follow' && pin >= 0) {
      const placed = fitAround(layout, current, pin, current[pin], radius, ARENA_RADIUS - 3, undefined, ok);
      if (placed) {
        targets = placed.targets;
        this.around = { layout, pin, fit: placed.fit, at: { ...current[pin] }, next: this.time + FOLLOW_EVERY };
      }
    }
    if (!targets) {
      // move the plan off the socket if it has to: further out, then bigger
      const out = Math.hypot(center.x, center.y) > 1e-6 ? { x: center.x / Math.hypot(center.x, center.y), y: center.y / Math.hypot(center.x, center.y) } : { x: 1, y: 0 };
      for (const [shift, grow] of [[0, 1], [0, 1.2], [6, 1], [6, 1.2], [12, 1.1], [18, 1.25], [24, 1.3]]) {
        const r = Math.min(30, radius * grow);
        const c = inRoom({ x: center.x + out.x * shift, y: center.y + out.y * shift }, r);
        targets = fitLayout(layout, current, c, r, prof.plan === 'without' ? pin : -1, ok);
        if (targets) { center = c; radius = r; break; }
      }
    }
    targets ??= fitLayout(layout, current, center, radius, prof.plan === 'without' ? pin : -1)!.map((p) => this.free(p, 1));
    // sloppy players end up near their spots, not on them; you need a spot that works with that
    const plan = prof.sloppy > 0 ? this.sloppy(targets, edges, pin, prof.sloppy, center, radius) : targets;

    this.network = { members, edges, targets: plan, center, radius, startedAt: this.time, evaluation: null!, ticks: 0, nextTick: this.time + FIRST_TICK, skill: this.skill };
    this.youTarget = null;
    members.forEach((id, k) => {
      const r = this.raiders[id];
      r.linked = true;
      if (r.you) { this.youTarget = plan[k]; return; }
      r.wait = this.reaction();
      if (this.rng() < prof.freeze) r.wait += this.between(prof.freezeFor);
      if (this.rng() < prof.wrongFirst) {
        r.target = this.wrongSpot(current[k], plan[k], center, radius);
        r.fix = { at: this.time + r.wait + this.between(prof.notice), to: plan[k] };
      } else {
        r.target = plan[k];
        r.fix = null;
      }
    });
    this.phase = 'network';
    this.network.evaluation = this.evaluateNetwork();
    if (this.network.evaluation.solved) this.resolve();
  }

  /**
   * Move the bots' final spots up to `amount` yd off the plan. Their own beams must still clear
   * each other, and you (node `pin`, if linked) must still have somewhere to stand: your spot
   * becomes the valid one nearest to the planned one, so the plan's spot may no longer work.
   */
  private sloppy(targets: Pt[], edges: Edge[], pin: number, amount: number, center: Pt, radius: number): Pt[] {
    const botEdges = edges.filter(([a, b]) => a !== pin && b !== pin);
    for (let attempt = 0; attempt < 24; attempt++) {
      const reach = amount * (1 - attempt / 24);
      const moved = targets.map((t, k) => {
        if (k === pin) return t;
        const a = this.rng() * Math.PI * 2, d = Math.sqrt(this.rng()) * reach;
        return clampToArena({ x: t.x + Math.cos(a) * d, y: t.y + Math.sin(a) * d });
      });
      if (moved.some((p, k) => k !== pin && !this.isFree(p, 1.5))) continue;
      if (crossings(moved, botEdges) > 0) continue;
      if (pin < 0) return moved;
      const spot = this.validSpot(moved, edges, pin, targets[pin], center, radius);
      if (spot) { moved[pin] = spot; return moved; }
    }
    return targets;
  }

  /** The spot nearest to `near` where node `pin` crosses nothing, not on top of anyone or anything; or null. */
  private validSpot(pos: readonly Pt[], edges: readonly Edge[], pin: number, near: Pt, center: Pt, radius: number): Pt | null {
    const tries: Pt[] = [near];
    for (let ring = 1; ring <= 14; ring++) {
      const d = ring * 1.25;
      for (let k = 0; k < 8 + ring * 2; k++) {
        const a = (k / (8 + ring * 2)) * Math.PI * 2;
        tries.push({ x: near.x + Math.cos(a) * d, y: near.y + Math.sin(a) * d });
      }
    }
    for (let k = 0; k < 120; k++) {
      const a = this.rng() * Math.PI * 2, d = Math.sqrt(this.rng()) * radius * 1.2;
      tries.push({ x: center.x + Math.cos(a) * d, y: center.y + Math.sin(a) * d });
    }
    const test = [...pos];
    for (const p of tries) {
      if (!this.isFree(p, 1.5)) continue;
      if (pos.some((q, k) => k !== pin && dist(q, p) < 1.5)) continue;
      test[pin] = p;
      if (crossings(test, edges) === 0) return p;
    }
    return null;
  }

  /** Where a confused bot heads first: the far side of the network, or anywhere in it. */
  private wrongSpot(from: Pt, target: Pt, center: Pt, radius: number): Pt {
    if (this.rng() < 0.5) return this.free({ x: 2 * center.x - target.x, y: 2 * center.y - target.y }, 1);
    const a = this.rng() * Math.PI * 2, d = (0.4 + 0.6 * this.rng()) * radius;
    const p = { x: center.x + Math.cos(a) * d, y: center.y + Math.sin(a) * d };
    return this.free(dist(p, from) < 3 ? { x: 2 * center.x - p.x, y: 2 * center.y - p.y } : p, 1);
  }

  /** A flawless raid keeps re-planning around wherever you stand. */
  private planAroundYou(): void {
    const a = this.around, net = this.network;
    if (!a || !net || this.time < a.next) return;
    a.next = this.time + FOLLOW_EVERY;
    const at = this.you.pos;
    if (dist(at, a.at) < 0.75) return;
    const current = this.memberPositions();
    const placed = fitAround(a.layout, current, a.pin, at, net.radius, ARENA_RADIUS - 3, a.fit, (p) => this.isFree(p, 1.5));
    if (!placed) return;
    a.fit = placed.fit;
    a.at = { ...at };
    net.targets = placed.targets;
    this.youTarget = placed.targets[a.pin];
    net.members.forEach((id, k) => {
      const r = this.raiders[id];
      if (!r.you) r.target = placed.targets[k];
    });
  }

  private evaluateNetwork(): Evaluation {
    // Players are points: the plain segment test, no orb-contact rule.
    return evaluate(this.memberPositions(), this.network!.edges, { contactRadius: 0 });
  }

  private resolve(): void {
    const net = this.network!;
    const you = this.you;
    this.results.push({
      linked: net.members.length,
      seconds: this.time - net.startedAt,
      ticks: net.ticks,
      members: [...net.members],
      skill: net.skill,
      youLinked: net.members.includes(you.id),
      knockedByYou: this.knockPairs.filter(([by]) => by === you.id).length,
      youKnocked: this.knockPairs.some(([, hit]) => hit === you.id),
      stunned: this.stunsThisCycle,
    });
    for (const id of net.members) {
      const r = this.raiders[id];
      r.linked = false;
      r.fix = null;
      if (!r.you) { r.target = null; r.nextMove = this.time + this.reaction(); }
    }
    this.around = null;
    this.youTarget = null;
    this.phase = 'resolved';
    this.phaseLeft = RESOLVED_HOLD;
  }
}

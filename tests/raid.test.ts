import { describe, expect, it } from 'vitest';
import { ABILITIES, Abilities, BLINK_YARDS, SPRINT_SECONDS } from '../src/raid/abilities';
import { ARENA_RADIUS, BOSS_RING, BOSS_ROAM, CYCLE_SECONDS, DEFAULT_SETTINGS, DWARF_RING, DWARF_TELEGRAPH, FIRST_LOCKDOWN, LockdownSim, MARK_SECONDS, RAID_SKILLS, RUN_SPEED, SOCKET_RADIUS, SPRINT_BOOST, STUN_SECONDS, WHIRLWIND_DELAY, idleAfterHold, moveHuman, untilLockdown, type RaidSkill, type Settings } from '../src/raid/sim';
import { evaluate, type Pt } from '../src/rules';

const DT = 1 / 30;

/** run until `cond` or a time limit; `steer` returns your move direction each step */
function runUntil(sim: LockdownSim, cond: () => boolean, limit = 120, steer: () => Pt = () => ({ x: 0, y: 0 })) {
  const end = sim.time + limit;
  while (!cond() && sim.time < end) sim.step(DT, steer());
  return cond();
}

const toward = (sim: LockdownSim, p: Pt | null): Pt => {
  if (!p) return { x: 0, y: 0 };
  const dx = p.x - sim.you.pos.x, dy = p.y - sim.you.pos.y, d = Math.hypot(dx, dy);
  return d < 0.05 ? { x: 0, y: 0 } : { x: dx / d, y: dy / d };
};

describe('Lockdown sequence', () => {
  it('marks half the raid, then the other half (odd raid: 10 then 11)', () => {
    const sim = new LockdownSim({ raidSize: 21, seed: 'halves' });
    expect(runUntil(sim, () => sim.phase === 'marked')).toBe(true);
    const first = new Set(sim.raiders.filter((r) => r.markLeft > 0).map((r) => r.id));
    expect(first.size).toBe(10);
    runUntil(sim, () => sim.phase === 'network');
    expect(sim.network!.members).toHaveLength(10);
    // let the bots finish (you may be linked: walk to your spot)
    runUntil(sim, () => sim.results.length === 1, 120, () => toward(sim, sim.youTarget));
    runUntil(sim, () => sim.phase === 'marked');
    const second = sim.raiders.filter((r) => r.markLeft > 0).map((r) => r.id);
    expect(second).toHaveLength(11);
    expect(second.some((id) => first.has(id))).toBe(false);
  });

  it('marks last 6 s, then the marked players are linked; linked players are not slowed', () => {
    const sim = new LockdownSim({ raidSize: 20, seed: 'speed', who: 'not-me' });
    runUntil(sim, () => sim.phase === 'marked');
    const t0 = sim.time;
    runUntil(sim, () => sim.phase === 'network');
    expect(sim.time - t0).toBeCloseTo(MARK_SECONDS, 1);
    const ids = sim.network!.members;
    expect(ids.every((id) => sim.raiders[id].linked)).toBe(true);
    // measure bot speeds over one second once knockbacks are over
    runUntil(sim, () => sim.time > t0 + MARK_SECONDS + 2.5 || sim.phase !== 'network');
    if (sim.phase === 'network') {
      const before = ids.map((id) => ({ ...sim.raiders[id].pos }));
      for (let k = 0; k < 30 && sim.phase === 'network'; k++) sim.step(DT);
      const moved = ids.map((id, k) => Math.hypot(sim.raiders[id].pos.x - before[k].x, sim.raiders[id].pos.y - before[k].y));
      for (const d of moved) expect(d).toBeLessThanOrEqual(RUN_SPEED * 1.0001 + 1e-9);
      // the journal's 60% slow (2.8 yd/s) is left out: someone still walking covers more than that
      if (moved.some((d) => d > 0.5)) expect(Math.max(...moved)).toBeGreaterThan(4);
    }
  });
});

describe('networks resolve', () => {
  for (const model of ['web', 'wheel', 'ring'] as Settings['model'][]) {
    it(`${model}: bots untangle a network you are not in`, () => {
      const sim = new LockdownSim({ raidSize: 20, seed: `bots-${model}`, model, who: 'not-me' });
      const ok = runUntil(sim, () => sim.results.length === 1, 120);
      expect(ok).toBe(true);
      const r = sim.results[0];
      expect(r.youLinked).toBe(false);
      expect(r.linked).toBe(10);
      expect(r.seconds).toBeLessThan(40);
      const net = sim.network!;
      const pos = net.members.map((id) => sim.raiders[id].pos);
      expect(evaluate(pos, net.edges, { contactRadius: 0 }).solved).toBe(true);
      expect(sim.raiders.every((x) => !x.linked)).toBe(true);
    });
  }

  it('a network you are in only resolves once you find a valid spot', () => {
    const sim = new LockdownSim({ raidSize: 16, seed: 'me', who: 'me', model: 'web' });
    runUntil(sim, () => sim.phase === 'network');
    expect(sim.you.linked).toBe(true);
    expect(sim.youTarget).not.toBeNull();
    // standing still for a while usually leaves crossings…
    runUntil(sim, () => sim.phase !== 'network', 4);
    // …walking to your spot resolves it
    const ok = runUntil(sim, () => sim.results.length === 1, 60, () => toward(sim, sim.youTarget));
    expect(ok).toBe(true);
    expect(sim.results[0].youLinked).toBe(true);
  });
});

describe('detonation', () => {
  it('knocks back players within 8 yd of a mark', () => {
    const sim = new LockdownSim({ raidSize: 10, seed: 'knock', who: 'me', knockback: true });
    runUntil(sim, () => sim.phase === 'marked');
    // freeze everyone and put an unmarked bot right next to you
    for (const r of sim.raiders) r.target = null;
    const victim = sim.raiders.find((r) => !r.you && r.markLeft === 0)!;
    victim.pos = { x: sim.you.pos.x + 3, y: sim.you.pos.y };
    victim.wait = 99; // stands still (bots move around between Lockdowns)
    runUntil(sim, () => sim.phase !== 'marked'); // the detonation (the network may even be solved at once)
    expect(victim.knock).not.toBeNull();
    runUntil(sim, () => sim.results.length === 1, 120, () => toward(sim, sim.youTarget));
    expect(sim.results[0].knockedByYou).toBeGreaterThanOrEqual(1);
  });
});

describe('spreading out', () => {
  it('marked bots run to random spots, not a circle, ≥ 9 yd from each other where they can', () => {
    let pairs = 0, close = 0;
    const radii: number[] = [];
    for (let k = 0; k < 6; k++) {
      const sim = new LockdownSim({ raidSize: 20, seed: `spread${k}`, who: 'not-me' });
      runUntil(sim, () => sim.phase === 'marked');
      const spots = sim.raiders.filter((r) => r.markLeft > 0).map((r) => r.target!);
      expect(spots.every(Boolean)).toBe(true);
      for (let i = 0; i < spots.length; i++) {
        radii.push(Math.hypot(spots[i].x, spots[i].y));
        for (let j = i + 1; j < spots.length; j++) {
          pairs++;
          if (Math.hypot(spots[i].x - spots[j].x, spots[i].y - spots[j].y) < 9) close++;
        }
      }
    }
    expect(close / pairs).toBeLessThan(0.02);
    // a ring would put them all at about the same distance from the boss
    const mean = radii.reduce((a, b) => a + b, 0) / radii.length;
    const sd = Math.sqrt(radii.reduce((a, b) => a + (b - mean) ** 2, 0) / radii.length);
    expect(sd).toBeGreaterThan(5);
  });
});

describe('raid skill', () => {
  /** you are not linked: the bots solve it alone */
  const botsAlone = (skill: RaidSkill, seed: string) => {
    const sim = new LockdownSim({ raidSize: 20, seed, who: 'not-me', raidSkill: skill, knockback: false });
    const ok = runUntil(sim, () => sim.results.length === 1, 120);
    return { ok, sim, seconds: ok ? sim.results[0].seconds : Infinity };
  };

  it('every level gets a network you are not in solved', () => {
    for (const skill of RAID_SKILLS) {
      for (const seed of ['a', 'b']) {
        const { ok, sim } = botsAlone(skill, `alone-${skill}-${seed}`);
        expect(ok).toBe(true);
        expect(sim.results[0].skill).toBe(skill);
      }
    }
  });

  it('a worse raid takes longer', () => {
    const avg = (skill: RaidSkill) => {
      let sum = 0;
      for (let k = 0; k < 8; k++) sum += botsAlone(skill, `pace-${k}`).seconds;
      return sum / 8;
    };
    const flawless = avg('flawless'), good = avg('good'), terrible = avg('terrible');
    expect(flawless).toBeLessThan(good);
    expect(good + 2).toBeLessThan(terrible);
  });

  it('a flawless raid solves it around you, even if you stand still', () => {
    for (let k = 0; k < 6; k++) {
      const sim = new LockdownSim({ raidSize: 16, seed: `still${k}`, who: 'me', raidSkill: 'flawless' });
      runUntil(sim, () => sim.phase === 'network');
      expect(sim.you.linked).toBe(true);
      expect(runUntil(sim, () => sim.results.length === 1, 20)).toBe(true);
    }
  });

  it('a flawless raid follows you when you move', () => {
    const sim = new LockdownSim({ raidSize: 16, seed: 'follow', who: 'me', raidSkill: 'flawless', knockback: false });
    runUntil(sim, () => sim.phase === 'network');
    const start = { ...sim.youTarget! };
    // walk away for a second: your spot comes with you, and it still resolves once you stop
    runUntil(sim, () => sim.phase !== 'network', 1, () => ({ x: 1, y: 0 }));
    if (sim.phase === 'network') expect(Math.hypot(sim.youTarget!.x - start.x, sim.youTarget!.y - start.y)).toBeGreaterThan(3);
    expect(runUntil(sim, () => sim.results.length === 1, 20)).toBe(true);
  });

  it('a sloppy raid keeps its own beams clear and leaves you a spot that works', () => {
    for (const skill of ['average', 'bad', 'terrible'] as RaidSkill[]) {
      for (let k = 0; k < 4; k++) {
        const sim = new LockdownSim({ raidSize: 20, seed: `sloppy-${skill}-${k}`, who: 'me', raidSkill: skill });
        runUntil(sim, () => sim.phase === 'network');
        const net = sim.network!;
        const you = net.members.indexOf(sim.you.id);
        expect(you).toBeGreaterThanOrEqual(0);
        // where everyone ends up, with you on your spot: nothing crosses
        expect(evaluate(net.targets, net.edges, { contactRadius: 0 }).solved).toBe(true);
        expect(net.targets[you]).toEqual(sim.youTarget);
        // and walking there resolves it, once the slow ones have arrived
        expect(runUntil(sim, () => sim.results.length === 1, 90, () => toward(sim, sim.youTarget))).toBe(true);
      }
    }
  });

  it('a bad raid makes mistakes: some go the wrong way first or stand still a while', () => {
    let wrong = 0, still = 0, bots = 0;
    for (let k = 0; k < 8; k++) {
      const sim = new LockdownSim({ raidSize: 20, seed: `mistakes${k}`, who: 'not-me', raidSkill: 'terrible', knockback: false });
      runUntil(sim, () => sim.phase === 'network');
      for (const id of sim.network!.members) {
        const r = sim.raiders[id];
        bots++;
        if (r.fix) wrong++;
        if (r.wait > 3.5) still++;
      }
    }
    expect(wrong / bots).toBeGreaterThan(0.3);
    expect(still).toBeGreaterThan(0);
  });

  it('"mixed" plays a different kind of raid from network to network', () => {
    const sim = new LockdownSim({ raidSize: 10, seed: 'mixed', who: 'not-me', raidSkill: 'mixed', interval: 3, knockback: false });
    runUntil(sim, () => sim.results.length >= 15, 1500);
    expect(new Set(sim.results.map((r) => r.skill)).size).toBeGreaterThanOrEqual(3);
  });
});

describe('real timing', () => {
  it('marks come 6 s into the pull, then every 63 s', () => {
    const sim = new LockdownSim({ raidSize: 10, who: 'not-me', realTiming: true, knockback: false, seed: 'real' });
    const marks: number[] = [];
    let phase = sim.phase;
    for (let i = 0; i < 60 * 200 && marks.length < 3; i++) {
      sim.step(1 / 60);
      if (sim.phase === 'marked' && phase !== 'marked') marks.push(sim.time);
      phase = sim.phase;
    }
    expect(marks[0]).toBeCloseTo(FIRST_LOCKDOWN, 1);
    expect(marks[1] - marks[0]).toBeCloseTo(CYCLE_SECONDS, 1);
    expect(marks[2] - marks[1]).toBeCloseTo(CYCLE_SECONDS, 1);
  });
  it('a network that outlasts the cycle pushes the next marks to 1 s after its hold', () => {
    const real = { ...DEFAULT_SETTINGS, realTiming: true };
    expect(idleAfterHold(real, 10, 80)).toBe(1);
    expect(idleAfterHold(real, 10, 30)).toBeCloseTo(43, 9);
    expect(idleAfterHold({ ...DEFAULT_SETTINGS, interval: 8 }, 10, 30)).toBe(8);
  });
  it('the countdown to the next Lockdown is right while a network is shown resolved', () => {
    for (const realTiming of [false, true]) {
      const sim = new LockdownSim({ raidSize: 10, who: 'not-me', realTiming, interval: 5, knockback: false, seed: 'count' });
      let predicted: number | null = null;
      let phase = sim.phase;
      for (let i = 0; i < 60 * 200; i++) {
        sim.step(1 / 60);
        if (sim.phase === 'resolved' && predicted === null) predicted = sim.time + untilLockdown(sim)!;
        if (predicted !== null && sim.phase === 'marked' && phase !== 'marked') {
          expect(sim.time).toBeCloseTo(predicted, 1);
          break;
        }
        phase = sim.phase;
      }
      expect(predicted).not.toBeNull();
    }
  });
});

describe('movement abilities', () => {
  const linkedYou = () => {
    const sim = new LockdownSim({ seed: 'abilities' });
    const you = sim.you;
    you.pos = { x: 30, y: 0 };
    you.linked = true;
    return you;
  };
  it('linked or not, you run at 7 yd/s; sprint gives +70% for 6 s, then cools down', () => {
    const you = linkedYou(), a = new Abilities();
    moveHuman(you, { x: 0, y: 1 }, 1);
    expect(you.pos.y).toBeCloseTo(RUN_SPEED, 9);
    expect(a.use('sprint', you, 0)).toBe(true);
    moveHuman(you, { x: 0, y: 1 }, 1);
    expect(you.pos.y - RUN_SPEED).toBeCloseTo(RUN_SPEED * SPRINT_BOOST, 9);
    expect(a.use('sprint', you, 0)).toBe(false); // cooling down
    moveHuman(you, { x: 0, y: 0 }, SPRINT_SECONDS - 1);
    const y = you.pos.y;
    moveHuman(you, { x: 0, y: 1 }, 1);
    expect(you.pos.y - y).toBeCloseTo(RUN_SPEED, 9); // back to normal
    a.step(ABILITIES.sprint.cooldown);
    expect(a.use('sprint', you, 0)).toBe(true);
  });
  it('blink jumps 20 yd the way you face, never off the platform or into the socket, not while knocked or stunned', () => {
    const you = linkedYou(), a = new Abilities();
    expect(a.use('blink', you, Math.PI / 2)).toBe(true); // facing −x, from (30, 0)
    expect(you.pos.x).toBeCloseTo(30 - BLINK_YARDS, 9);
    expect(you.pos.y).toBeCloseTo(0, 9);
    a.reset();
    expect(a.use('blink', you, Math.PI / 2)).toBe(true); // would land in the socket's middle
    expect(Math.hypot(you.pos.x, you.pos.y)).toBeGreaterThanOrEqual(SOCKET_RADIUS);
    you.pos = { x: ARENA_RADIUS - 5, y: 0 };
    a.reset();
    expect(a.use('blink', you, -Math.PI / 2)).toBe(true); // facing +x, towards the edge
    expect(Math.hypot(you.pos.x, you.pos.y)).toBeLessThan(ARENA_RADIUS);
    a.reset();
    you.knock = { vx: 1, vy: 0, t: 0.3 };
    expect(a.use('blink', you, 0)).toBe(false);
    you.knock = null;
    you.stunLeft = 1;
    expect(a.use('sprint', you, 0)).toBe(false);
  });
});

describe('the room', () => {
  it('nobody walks over the socket, not even you walking straight at it, and plans stay off it', () => {
    const sim = new LockdownSim({ raidSize: 20, seed: 'socket', who: 'alternate', knockback: true });
    let worst = Infinity, plannedWorst = Infinity;
    runUntil(sim, () => sim.results.length >= 3, 300, () => toward(sim, sim.phase === 'network' && sim.you.linked ? sim.youTarget : { x: 0, y: 0 }));
    // a second run, sampled at every step
    const again = new LockdownSim({ raidSize: 20, seed: 'socket2', who: 'me' });
    for (let i = 0; i < 30 * 120; i++) {
      again.step(DT, toward(again, again.phase === 'network' ? again.youTarget : { x: 0, y: 0 }));
      for (const r of again.raiders) worst = Math.min(worst, Math.hypot(r.pos.x, r.pos.y));
      if (again.network) for (const t of again.network.targets) plannedWorst = Math.min(plannedWorst, Math.hypot(t.x, t.y));
    }
    expect(sim.results.length).toBeGreaterThanOrEqual(3);
    expect(worst).toBeGreaterThanOrEqual(SOCKET_RADIUS);
    expect(plannedWorst).toBeGreaterThanOrEqual(SOCKET_RADIUS + 1.5);
  });

  it('a bot walks round the socket to get across', () => {
    const sim = new LockdownSim({ raidSize: 10, seed: 'across' });
    sim.phaseLeft = 1e9; // no Lockdown meanwhile
    const bot = sim.raiders[5];
    bot.pos = { x: -20, y: 0 };
    bot.target = { x: 20, y: 0 };
    bot.wait = 0;
    bot.nextMove = 1e9; // no wandering off
    let closest = Infinity;
    for (let i = 0; i < 30 * 15 && bot.target; i++) {
      sim.step(DT);
      closest = Math.min(closest, Math.hypot(bot.pos.x, bot.pos.y));
    }
    expect(bot.target).toBeNull();
    expect(Math.hypot(bot.pos.x - 20, bot.pos.y)).toBeLessThan(0.01);
    expect(closest).toBeGreaterThanOrEqual(SOCKET_RADIUS);
  });

  it('the boss is tanked near the edge, facing into the room, and moved now and then; melee stay behind it, ranged in front; the raid keeps moving', () => {
    for (const seed of ['roles', 'roles2', 'roles3']) {
      const sim = new LockdownSim({ raidSize: 20, seed, who: 'not-me', realTiming: true, knockback: false });
      const start = { ...sim.boss.pos };
      expect(Math.hypot(start.x, start.y)).toBeCloseTo(BOSS_RING, 5);
      let bossMoved = 0, moving = 0, samples = 0, nearest = Infinity, furthest = 0, roamed = 0;
      const melee: number[] = [], ranged: number[] = [], facingIn: number[] = [], meleeBehind: number[] = [], rangedFront: number[] = [];
      let last = sim.raiders.map((r) => ({ ...r.pos }));
      for (let i = 0; i < 30 * 120; i++) {
        sim.step(DT);
        const b = sim.boss.pos, out = Math.hypot(b.x, b.y);
        bossMoved = Math.max(bossMoved, Math.hypot(b.x - start.x, b.y - start.y));
        nearest = Math.min(nearest, out);
        furthest = Math.max(furthest, out);
        roamed = Math.max(roamed, Math.hypot(b.x - start.x, b.y - start.y));
        if (i % 15 === 0) {
          // the way the boss faces against the way into the room (1 = straight in)
          const fx = -Math.sin(sim.boss.facing), fy = Math.cos(sim.boss.facing), ix = -b.x / out, iy = -b.y / out;
          facingIn.push(fx * ix + fy * iy);
          for (const r of sim.raiders) {
            if (r.you || r.markLeft > 0 || r.linked) continue;
            const ox = r.pos.x - b.x, oy = r.pos.y - b.y, d = Math.hypot(ox, oy);
            if (r.role === 'melee') { melee.push(d); meleeBehind.push(-(ox * fx + oy * fy)); } // > 0: behind the boss
            if (r.role === 'ranged') { ranged.push(d); rangedFront.push(ox * ix + oy * iy); } // > 0: further into the room
            samples++;
            if (Math.hypot(r.pos.x - last[r.id].x, r.pos.y - last[r.id].y) > 0.2) moving++;
          }
          last = sim.raiders.map((r) => ({ ...r.pos }));
        }
      }
      const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
      // always near the edge, never far from where it started, but it does move
      expect(nearest).toBeGreaterThan(BOSS_RING - 8);
      expect(furthest).toBeLessThan(BOSS_RING + 6);
      expect(roamed).toBeLessThan(BOSS_ROAM + 6);
      expect(bossMoved).toBeGreaterThan(4);
      expect(median(facingIn)).toBeGreaterThan(0.9);
      expect(median(melee)).toBeLessThan(10);
      expect(median(meleeBehind)).toBeGreaterThan(1);
      expect(median(ranged)).toBeGreaterThan(12);
      expect(median(rangedFront)).toBeGreaterThan(8);
      expect(moving / samples).toBeGreaterThan(0.3); // in any half second, a good share is on the move
    }
  });

  it('the tank stays with the boss when it is not marked or linked', () => {
    const sim = new LockdownSim({ raidSize: 20, seed: 'tank', who: 'not-me', realTiming: true, knockback: false });
    const tank = sim.raiders.find((r) => r.role === 'tank')!;
    const far: number[] = [];
    for (let i = 0; i < 30 * 120; i++) {
      sim.step(DT);
      if (i % 15 === 0 && tank.markLeft === 0 && !tank.linked && !tank.knock) far.push(Math.hypot(tank.pos.x - sim.boss.pos.x, tank.pos.y - sim.boss.pos.y));
    }
    far.sort((a, b) => a - b);
    expect(far.length).toBeGreaterThan(100);
    expect(far[Math.floor(far.length * 0.8)]).toBeLessThan(8); // most of the time right next to it
  });

  it('marked bots keep shuffling instead of freezing on their spot', () => {
    let shuffled = 0, total = 0;
    for (let k = 0; k < 4; k++) {
      const sim = new LockdownSim({ raidSize: 20, seed: `fidget${k}`, who: 'not-me', raidSkill: 'good' });
      runUntil(sim, () => sim.phase === 'marked');
      runUntil(sim, () => sim.phaseLeft < 3);
      const marked = sim.raiders.filter((r) => r.markLeft > 0);
      const at = marked.map((r) => ({ ...r.pos }));
      runUntil(sim, () => sim.phaseLeft < 0.3);
      marked.forEach((r, i) => { total++; if (Math.hypot(r.pos.x - at[i].x, r.pos.y - at[i].y) > 0.5) shuffled++; });
    }
    expect(shuffled / total).toBeGreaterThan(0.5);
  });
});

describe('Directive: Whirlwind', () => {
  it('is off by default; on, its dwarfs come 12 s after every Lockdown from the 2nd, show their line, spin along it and stand', () => {
    const off = new LockdownSim({ raidSize: 10, seed: 'ww-off', who: 'not-me' });
    runUntil(off, () => off.results.length >= 3, 300);
    expect(off.dwarfs).toHaveLength(0);

    const sim = new LockdownSim({ raidSize: 10, seed: 'ww', who: 'not-me', whirlwind: true, realTiming: true, knockback: false });
    const marks: number[] = [];
    let phase = sim.phase, firstDwarfs = -1;
    for (let i = 0; i < 60 * 150 && firstDwarfs < 0; i++) {
      sim.step(1 / 60);
      if (sim.phase === 'marked' && phase !== 'marked') marks.push(sim.time);
      phase = sim.phase;
      if (sim.dwarfs.length && firstDwarfs < 0) firstDwarfs = sim.time;
    }
    expect(marks.length).toBe(2);
    expect(firstDwarfs - marks[1]).toBeCloseTo(WHIRLWIND_DELAY, 1);
    expect(sim.dwarfs).toHaveLength(4);
    expect(sim.dwarfs.every((d) => d.phase === 'telegraph')).toBe(true);
    runUntil(sim, () => false, DWARF_TELEGRAPH + 0.1);
    expect(sim.dwarfs.every((d) => d.phase === 'spin')).toBe(true);
    runUntil(sim, () => false, 5);
    for (const d of sim.dwarfs) {
      expect(d.phase).toBe('stand');
      expect(Math.hypot(d.pos.x - d.to.x, d.pos.y - d.to.y)).toBeLessThan(0.01);
      expect(Math.hypot(d.to.x, d.to.y)).toBeGreaterThan(SOCKET_RADIUS + DWARF_RING);
    }
  });

  it('walking into a standing dwarf knocks you back a little and stuns you: you can\'t move until it wears off', () => {
    const sim = new LockdownSim({ raidSize: 10, seed: 'stun', who: 'not-me', whirlwind: true, realTiming: true, knockback: false });
    runUntil(sim, () => sim.dwarfs.length > 0 && sim.dwarfs.every((d) => d.phase === 'stand'), 200);
    const d = sim.dwarfs[0];
    runUntil(sim, () => sim.you.stunLeft === 0 && !sim.you.knock, STUN_SECONDS + 1); // a spinning dwarf may have hit you already
    // come at it from a side with room to be knocked back (not from the edge or the socket)
    const a = Array.from({ length: 16 }, (_, k) => (k / 16) * Math.PI * 2)
      .find((a) => [DWARF_RING + 2, DWARF_RING + 7].every((r) => sim.isFree({ x: d.pos.x + Math.cos(a) * r, y: d.pos.y + Math.sin(a) * r }, 1)))!;
    const out = { x: Math.cos(a), y: Math.sin(a) }, inward = { x: -out.x, y: -out.y };
    sim.you.pos = { x: d.pos.x + out.x * (DWARF_RING + 2), y: d.pos.y + out.y * (DWARF_RING + 2) };
    runUntil(sim, () => sim.you.stunLeft > 0, 3, () => inward);
    expect(sim.you.stunLeft).toBeGreaterThan(0);
    runUntil(sim, () => !sim.you.knock, 1);
    const knockedTo = { ...sim.you.pos };
    expect(Math.hypot(knockedTo.x - d.pos.x, knockedTo.y - d.pos.y)).toBeGreaterThan(DWARF_RING + 2);
    // still stunned: pressing on doesn't move you
    for (let i = 0; i < 10; i++) sim.step(DT, inward);
    expect(Math.hypot(sim.you.pos.x - knockedTo.x, sim.you.pos.y - knockedTo.y)).toBeLessThan(1e-9);
    runUntil(sim, () => sim.you.stunLeft === 0, STUN_SECONDS);
    sim.step(DT, out);
    expect(Math.hypot(sim.you.pos.x - knockedTo.x, sim.you.pos.y - knockedTo.y)).toBeGreaterThan(0.1);
  });

  it('bots walk round standing dwarfs, and every kind of raid still solves its networks', () => {
    for (const skill of RAID_SKILLS) {
      const sim = new LockdownSim({ raidSize: 20, seed: `ww-${skill}`, who: 'not-me', raidSkill: skill, whirlwind: true, knockback: false, interval: 3 });
      let inside = 0;
      for (let i = 0; i < 60 * 120 && sim.results.length < 4; i++) {
        sim.step(1 / 60);
        for (const dw of sim.dwarfs) {
          if (dw.phase !== 'stand') continue;
          for (const r of sim.raiders) if (!r.you && !r.knock && Math.hypot(r.pos.x - dw.pos.x, r.pos.y - dw.pos.y) < DWARF_RING - 0.5) inside++;
        }
      }
      expect(sim.results.length).toBeGreaterThanOrEqual(4);
      expect(inside).toBe(0);
    }
  });
});

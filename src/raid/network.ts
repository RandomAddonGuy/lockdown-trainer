// Lockdown Network shapes: which linked players are joined by beams, plus a crossing-free
// reference layout for the bots and the ways it is placed in the arena.
//
// The real link pattern isn't in combat logs (they only show who is linked). Screenshots show
// players with 2 to ~5 beams, so the shape is a setting.

import { generatePlanarGraph } from '../graph';
import type { Edge, Pt } from '../rules';
import type { Rng } from '../rng';

export type NetworkModel = 'web' | 'wheel' | 'ring';

export const MODELS: Record<NetworkModel, { label: string; about: string }> = {
  web: { label: 'Random web', about: 'random planar web, 2–5 beams per player' },
  wheel: { label: 'Wheel', about: 'one hub linked to everyone, the rest in a loop' },
  ring: { label: 'Ring', about: 'one closed loop, 2 beams per player' },
};

export interface NetworkShape {
  /** beams between network nodes 0..m-1 */
  edges: Edge[];
  /** a crossing-free layout of the nodes, centred on (0,0), max radius 1 */
  layout: Pt[];
}

/** beams per player for the random web: lines ≈ density × players */
export const WEB_DENSITY = { sparse: 1.25, normal: 1.5, dense: 1.75 } as const;
export type WebDensity = keyof typeof WEB_DENSITY;

export function makeNetwork(rng: Rng, m: number, model: NetworkModel, density: WebDensity = 'normal'): NetworkShape {
  if (m < 3) throw new Error('a network needs at least 3 players');
  const circle = (k: number, count: number): Pt => {
    const a = (2 * Math.PI * k) / count;
    return { x: Math.cos(a), y: Math.sin(a) };
  };
  if (model === 'ring') {
    return {
      edges: Array.from({ length: m }, (_, k) => [k, (k + 1) % m] as Edge),
      layout: Array.from({ length: m }, (_, k) => circle(k, m)),
    };
  }
  if (model === 'wheel') {
    const rim = m - 1;
    const edges: Edge[] = [];
    for (let k = 1; k <= rim; k++) edges.push([0, k]);
    if (rim >= 3) for (let k = 1; k <= rim; k++) edges.push([k, (k % rim) + 1]);
    else edges.push([1, 2]);
    return { edges, layout: [{ x: 0, y: 0 }, ...Array.from({ length: rim }, (_, k) => circle(k, rim))] };
  }
  const lines = Math.max(m, Math.round(WEB_DENSITY[density] * m));
  const { edges, solution } = generatePlanarGraph(rng, m, lines);
  const cx = solution.reduce((s, p) => s + p.x, 0) / m;
  const cy = solution.reduce((s, p) => s + p.y, 0) / m;
  const r = Math.max(...solution.map((p) => Math.hypot(p.x - cx, p.y - cy)));
  return { edges, layout: solution.map((p) => ({ x: (p.x - cx) / r, y: (p.y - cy) / r })) };
}

/**
 * Place the reference layout around `center` with radius `radius`, choosing the rotation and
 * mirror image that minimise the longest walk from `current` (the slowest player decides how
 * soon the network can resolve), then the total walk. Node `skip` (≥ 0) is left out of the
 * walking: a raid that doesn't plan around you. With `ok`, only placements where every spot
 * passes it count (nobody planned onto the socket); null if none does.
 */
export function fitLayout(layout: readonly Pt[], current: readonly Pt[], center: Pt, radius: number, skip = -1, ok?: (p: Pt) => boolean): Pt[] | null {
  let best: Pt[] | null = null;
  let bestCost = Infinity;
  for (const mirror of [1, -1]) {
    for (let step = 0; step < 72; step++) {
      const a = (step * Math.PI) / 36;
      const c = Math.cos(a), s = Math.sin(a);
      const placed = layout.map((p) => {
        const x = p.x * mirror;
        return { x: center.x + radius * (c * x - s * p.y), y: center.y + radius * (s * x + c * p.y) };
      });
      if (ok && !placed.every(ok)) continue;
      let mx = 0, sum = 0;
      placed.forEach((p, k) => {
        if (k === skip) return;
        const d = Math.hypot(p.x - current[k].x, p.y - current[k].y);
        mx = Math.max(mx, d);
        sum += d;
      });
      let cost = mx + sum * 1e-6;
      if (cost < bestCost - 1e-9) { best = placed; bestCost = cost; }
    }
  }
  return best;
}

/** How a layout was placed by `fitAround`: mirror image, rotation (radians) and radius (yd). */
export interface Fit { mirror: 1 | -1; angle: number; radius: number }

/**
 * Place the layout so that node `pin` stands exactly at `at` (a raid that plans around you):
 * the rotation, mirror image and size (radius × 0.85–1.15) that keep the others' longest walk
 * shortest, with every node within `limit` of the arena's centre. `prev` keeps a re-fit close to
 * the last placement, so the plan doesn't swing around. With `ok`, every other spot must pass it.
 * Null if nothing fits.
 */
export function fitAround(layout: readonly Pt[], current: readonly Pt[], pin: number, at: Pt, radius: number, limit: number, prev?: Fit, ok?: (p: Pt) => boolean): { targets: Pt[]; fit: Fit } | null {
  let best: { targets: Pt[]; fit: Fit } | null = null;
  let bestCost = Infinity;
  for (const scale of [1, 0.85, 1.15]) {
    const r = radius * scale;
    for (const mirror of [1, -1] as const) {
      for (let step = 0; step < 72; step++) {
        const angle = (step * Math.PI) / 36;
        const c = Math.cos(angle), s = Math.sin(angle);
        const rel = layout.map((p) => ({ x: r * (c * p.x * mirror - s * p.y), y: r * (s * p.x * mirror + c * p.y) }));
        const dx = at.x - rel[pin].x, dy = at.y - rel[pin].y;
        const placed = rel.map((p) => ({ x: p.x + dx, y: p.y + dy }));
        if (placed.some((p) => Math.hypot(p.x, p.y) > limit)) continue;
        if (ok && !placed.every((p, k) => k === pin || ok(p))) continue;
        let mx = 0, sum = 0;
        placed.forEach((p, k) => {
          if (k === pin) return;
          const d = Math.hypot(p.x - current[k].x, p.y - current[k].y);
          mx = Math.max(mx, d);
          sum += d;
        });
        let cost = mx + sum * 1e-3 + Math.abs(scale - 1) * 2;
        if (prev) {
          const turn = Math.abs(Math.atan2(Math.sin(angle - prev.angle), Math.cos(angle - prev.angle)));
          cost += (mirror !== prev.mirror ? 8 : 0) + turn * 6 + (Math.abs(r - prev.radius) / radius) * 6;
        }
        if (cost < bestCost) { bestCost = cost; best = { targets: placed, fit: { mirror, angle, radius: r } }; }
      }
    }
  }
  return best;
}

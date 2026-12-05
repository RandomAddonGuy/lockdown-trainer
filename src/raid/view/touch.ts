// Touch controls for phones and tablets:
//   - left half of the screen: a joystick appears where your thumb lands and moves you relative to
//     the camera (it follows your thumb if you pull past its edge);
//   - right half: drag to turn the camera and tilt it up or down;
//   - two fingers on the right: pinch to zoom.
// `TouchSticks` is the touch state, free of the DOM, so the rules can be unit-tested;
// `StickView` draws the joystick.

import type { Pt } from '../../rules';

/** how far (px) the knob travels from the joystick's centre */
export const STICK_RADIUS = 56;
/** part of the radius that does nothing, so resting a thumb doesn't walk */
export const STICK_DEAD = 0.2;
/** touches that start left of this fraction of the width take the joystick */
export const STICK_ZONE = 0.5;
/** rad per pixel when dragging the camera with a finger */
export const TOUCH_TURN = 0.0075;
export const TOUCH_PITCH = 0.006;

/** The joystick's direction: forward is up the screen, side is to the right. Full speed past the
 *  dead zone (keyboards have no half speed either); null inside it. */
export function stickVector(dx: number, dy: number, radius = STICK_RADIUS, dead = STICK_DEAD): { fwd: number; side: number } | null {
  const len = Math.hypot(dx, dy);
  if (len < dead * radius) return null;
  return { fwd: -dy / len, side: dx / len };
}

/** Where the joystick's centre moves when the thumb is pulled past its edge (it trails the thumb). */
export function followBase(base: Pt, thumb: Pt, radius = STICK_RADIUS): Pt {
  const dx = thumb.x - base.x, dy = thumb.y - base.y, len = Math.hypot(dx, dy);
  if (len <= radius) return base;
  const k = (len - radius) / len;
  return { x: base.x + dx * k, y: base.y + dy * k };
}

/** Zoom distance after a pinch from span `from` to span `to` (fingers apart: closer). */
export function pinchZoom(distance: number, from: number, to: number, min: number, max: number): number {
  if (from <= 0 || to <= 0) return distance;
  return Math.max(min, Math.min(max, (distance * from) / to));
}

export interface TouchHandlers {
  /** a one-finger camera drag, in pixels */
  look(dx: number, dy: number): void;
  /** two fingers moved apart or together: the old and new distance between them */
  pinch(from: number, to: number): void;
}

interface Stick { id: number; base: Pt; thumb: Pt }

export class TouchSticks {
  stick: Stick | null = null;
  /** camera fingers, by pointer id, in the order they went down */
  readonly fingers = new Map<number, Pt>();

  constructor(private readonly on: TouchHandlers) {}

  /** `width`: the touch area's width, to tell the joystick half from the camera half */
  down(id: number, x: number, y: number, width: number): void {
    if (!this.stick && x < width * STICK_ZONE) this.stick = { id, base: { x, y }, thumb: { x, y } };
    else this.fingers.set(id, { x, y });
  }

  move(id: number, x: number, y: number): void {
    if (this.stick?.id === id) {
      this.stick.thumb = { x, y };
      this.stick.base = followBase(this.stick.base, this.stick.thumb);
      return;
    }
    const prev = this.fingers.get(id);
    if (!prev) return;
    if (this.fingers.size >= 2) {
      const [a, b] = [...this.fingers.keys()];
      if (id === a || id === b) {
        const other = this.fingers.get(id === a ? b : a)!;
        this.on.pinch(Math.hypot(prev.x - other.x, prev.y - other.y), Math.hypot(x - other.x, y - other.y));
      }
    } else this.on.look(x - prev.x, y - prev.y);
    this.fingers.set(id, { x, y });
  }

  up(id: number): void {
    if (this.stick?.id === id) this.stick = null;
    this.fingers.delete(id);
  }

  clear(): void {
    this.stick = null;
    this.fingers.clear();
  }

  /** the joystick's direction this frame, or null */
  vector(): { fwd: number; side: number } | null {
    const s = this.stick;
    return s ? stickVector(s.thumb.x - s.base.x, s.thumb.y - s.base.y) : null;
  }
}

/** The joystick on screen: faint at rest in the lower left, under your thumb while in use. */
export class StickView {
  readonly el: HTMLDivElement;
  private readonly knob: HTMLDivElement;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'stick';
    this.el.setAttribute('aria-hidden', 'true');
    this.el.style.setProperty('--r', `${STICK_RADIUS}px`);
    this.knob = document.createElement('div');
    this.knob.className = 'knob';
    this.el.append(this.knob);
    parent.append(this.el);
  }

  /** `rest`: where the joystick waits, in the touch area's pixels */
  update(sticks: TouchSticks, rest: Pt): void {
    const s = sticks.stick;
    const base = s?.base ?? rest;
    const dx = s ? s.thumb.x - s.base.x : 0, dy = s ? s.thumb.y - s.base.y : 0;
    const len = Math.hypot(dx, dy), k = len > STICK_RADIUS ? STICK_RADIUS / len : 1;
    this.el.classList.toggle('active', !!s);
    this.el.style.transform = `translate(${base.x.toFixed(1)}px, ${base.y.toFixed(1)}px)`;
    this.knob.style.transform = `translate(${(dx * k).toFixed(1)}px, ${(dy * k).toFixed(1)}px)`;
  }
}

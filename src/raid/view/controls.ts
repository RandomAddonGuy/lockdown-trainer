// Keyboard and mouse input for the trainer, and the third-person camera angles it drives.
//
// Two schemes (keys as bound in ./keys.ts; the defaults are the game's):
//   wow    – W/S run and backpedal along your facing, A/D turn (strafe while the right mouse
//            button is held), Q/E strafe, right-drag steers you and the camera, left-drag looks
//            around without turning you, both buttons run forward.
//   simple – move relative to the camera; any drag looks around.
// Touch screens use the joystick and camera drag of ./touch.ts, whatever the scheme.
// The movement maths is pure (moveIntent, stickMove) so it can be tested without a browser.

import type { Pt } from '../../rules';
import { DEFAULT_BINDINGS, actionOf, isHeld, type Action, type Bindings } from './keys';
import { TOUCH_PITCH, TOUCH_TURN, TouchSticks, pinchZoom } from './touch';

export type ControlScheme = 'wow' | 'simple';

/** WoW backpedals at 4.5 yd/s against 7 yd/s running. */
export const BACKPEDAL = 4.5 / 7;
/** Keyboard turning speed in rad/s (180° per second, as in the game). */
export const TURN_RATE = Math.PI;
export const PITCH_MIN = 0.1;
export const PITCH_MAX = 1.45;
/** The game's camera zooms out to 39 yd at most. */
export const ZOOM_MIN = 4;
export const ZOOM_MAX = 39;
const MOUSE_TURN = 0.006; // rad per pixel
const MOUSE_PITCH = 0.005;

/** Ground direction you face at angle a (a = 0 faces +y; a grows turning left). */
export const forwardOf = (a: number): Pt => ({ x: -Math.sin(a), y: Math.cos(a) });
export const rightOf = (a: number): Pt => ({ x: Math.cos(a), y: Math.sin(a) });
export const wrapAngle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
/** Facing angle of a ground direction. */
export const angleOf = (d: Pt): number => Math.atan2(-d.x, d.y);

export interface Buttons { left: boolean; right: boolean }

export interface MoveIntent {
  /** desired ground movement, length ≤ 1 (backpedalling is shorter) */
  move: Pt;
  /** keyboard turning in rad/s, positive = left */
  turn: number;
}

/**
 * What the held keys and mouse buttons ask for. `facing` is yours, `cameraYaw` the camera's;
 * `bindings` says which keys do what.
 */
export function moveIntent(scheme: ControlScheme, keys: ReadonlySet<string>, buttons: Buttons, facing: number, cameraYaw: number, bindings: Bindings = DEFAULT_BINDINGS): MoveIntent {
  const k = (a: Action) => (isHeld(bindings, keys, a) ? 1 : 0);
  const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));
  let fwd = k('forward') - k('back');
  if (scheme === 'simple') {
    const side = k('turnRight') + k('strafeRight') - k('turnLeft') - k('strafeLeft');
    return { move: combine(cameraYaw, clamp1(fwd), clamp1(side), 1), turn: 0 };
  }
  if (buttons.left && buttons.right) fwd += 1;
  fwd = clamp1(fwd);
  const turnKeys = clamp1(k('turnLeft') - k('turnRight'));
  let strafe = k('strafeRight') - k('strafeLeft');
  let turn = 0;
  // While the right button steers, the turn keys strafe instead (as in the game).
  if (buttons.right) strafe -= turnKeys;
  else turn = turnKeys * TURN_RATE;
  return { move: combine(facing, fwd, clamp1(strafe), fwd < 0 ? BACKPEDAL : 1), turn };
}

/** Movement from the touch joystick: relative to the camera, always at full speed. */
export function stickMove(stick: { fwd: number; side: number }, cameraYaw: number): Pt {
  return combine(cameraYaw, stick.fwd, stick.side, 1);
}

function combine(angle: number, fwd: number, side: number, speed: number): Pt {
  if (!fwd && !side) return { x: 0, y: 0 };
  const f = forwardOf(angle), r = rightOf(angle);
  const x = f.x * fwd + r.x * side, y = f.y * fwd + r.y * side;
  const len = Math.hypot(x, y);
  return { x: (x / len) * speed, y: (y / len) * speed };
}

/** Input state plus the camera angles: yaw (orbit), pitch, zoom distance, and your facing. */
export class Controls {
  scheme: ControlScheme = 'wow';
  /** which keys do what (Settings → Key bindings) */
  bindings: Bindings = DEFAULT_BINDINGS;
  /** camera orbit angle; yaw === facing puts the camera right behind you */
  yaw = 0;
  pitch = 0.78;
  /** zoom distance asked for (the wheel changes it); `zoom` eases towards it */
  distance = 32;
  zoom = 32;
  /** your facing (same angle convention as yaw) */
  facing = 0;
  readonly keys = new Set<string>();
  readonly buttons: Buttons = { left: false, right: false };
  /** fingers on the screen: joystick, camera drag, pinch */
  readonly touch = new TouchSticks({
    look: (dx, dy) => {
      this.yaw -= dx * TOUCH_TURN;
      this.pitch = Math.max(PITCH_MIN, Math.min(PITCH_MAX, this.pitch + dy * TOUCH_PITCH));
    },
    pinch: (from, to) => { this.distance = pinchZoom(this.distance, from, to, ZOOM_MIN, ZOOM_MAX); },
  });
  /** true once a finger touches the screen (or on phones and tablets from the start); a mouse
   *  moving over the arena turns it off again */
  touchMode = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  onTouchMode: (on: boolean) => void = () => {};
  private last: { x: number; y: number } | null = null;

  constructor(el: HTMLElement) {
    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.closest?.('input, select, textarea, dialog')) return;
      this.keys.add(e.code);
      // a bound key is the game's (no page scrolling, no browser quick-find), browser shortcuts aren't
      const bound = !e.ctrlKey && !e.metaKey && !e.altKey && actionOf(this.bindings, e.code) !== null;
      if (bound || e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.release());
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    const local = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top, width: r.width };
    };
    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') {
        this.setTouchMode(true);
        const p = local(e);
        this.touch.down(e.pointerId, p.x, p.y, p.width);
        return;
      }
      this.syncButtons(e);
      this.last = { x: e.clientX, y: e.clientY };
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') {
        const p = local(e);
        this.touch.move(e.pointerId, p.x, p.y);
        return;
      }
      if (e.pointerType === 'mouse' && (e.movementX || e.movementY)) this.setTouchMode(false);
      this.syncButtons(e);
      if (!this.last || (!this.buttons.left && !this.buttons.right)) return;
      this.look(e.clientX - this.last.x, e.clientY - this.last.y);
      this.last = { x: e.clientX, y: e.clientY };
    });
    const end = (e: PointerEvent) => {
      if (e.pointerType === 'touch') {
        this.touch.up(e.pointerId);
        return;
      }
      this.syncButtons(e);
      if (!this.buttons.left && !this.buttons.right) {
        this.last = null;
        if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      }
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.distance = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, this.distance * Math.exp(e.deltaY * 0.0012)));
    }, { passive: false });
  }

  /** Turn and swing the camera for this frame, and return your movement for the simulation. */
  update(dt: number, active: boolean): Pt {
    let { move, turn } = active ? moveIntent(this.scheme, this.keys, this.buttons, this.facing, this.yaw, this.bindings) : { move: { x: 0, y: 0 }, turn: 0 };
    // the joystick wins over the keys; the camera stays where your other thumb put it
    const stick = active ? this.touch.vector() : null;
    if (stick) { move = stickMove(stick, this.yaw); turn = 0; }
    const moving = move.x !== 0 || move.y !== 0;
    if (turn) {
      this.facing = wrapAngle(this.facing + turn * dt);
      this.yaw += turn * dt;
    }
    if (this.scheme === 'wow' && moving && !stick && !this.buttons.left) {
      // the camera swings back behind you while you move (the game's "smart" camera)
      const off = wrapAngle(this.yaw - this.facing);
      this.yaw = this.facing + off * Math.exp(-dt * 4);
    }
    if ((this.scheme === 'simple' || stick) && moving) this.facing = angleOf(move);
    this.zoom += (this.distance - this.zoom) * (1 - Math.exp(-dt * 12));
    return move;
  }

  /** Jump the eased zoom to its target (for screenshots and restarts). */
  snap(): void { this.zoom = this.distance; }

  release(): void {
    this.keys.clear();
    this.buttons.left = this.buttons.right = false;
    this.last = null;
    this.touch.clear();
  }

  private setTouchMode(on: boolean): void {
    if (on === this.touchMode) return;
    this.touchMode = on;
    if (!on) this.touch.clear();
    this.onTouchMode(on);
  }

  private look(dx: number, dy: number): void {
    this.yaw -= dx * MOUSE_TURN;
    if (this.scheme === 'wow' && this.buttons.right) this.facing = wrapAngle(this.yaw);
    this.pitch = Math.max(PITCH_MIN, Math.min(PITCH_MAX, this.pitch + dy * MOUSE_PITCH));
  }

  private syncButtons(e: PointerEvent): void {
    if (e.pointerType !== 'mouse') {
      // a pen: a drag looks around
      this.buttons.left = e.type === 'pointerdown' || (e.type === 'pointermove' && this.buttons.left);
      this.buttons.right = false;
      return;
    }
    const right = (e.buttons & 2) !== 0;
    // pressing the right button turns you to where the camera looks
    if (right && !this.buttons.right && this.scheme === 'wow') this.facing = wrapAngle(this.yaw);
    this.buttons.left = (e.buttons & 1) !== 0;
    this.buttons.right = right;
  }
}

import { describe, expect, it } from 'vitest';
import { BACKPEDAL, TURN_RATE, angleOf, forwardOf, moveIntent, rightOf, stickMove, type Buttons } from '../src/raid/view/controls';
import { STICK_DEAD, STICK_RADIUS, TouchSticks, followBase, pinchZoom, stickVector } from '../src/raid/view/touch';
import { DEFAULT_BINDINGS, actionOf, bindKey, cleanBindings, clearKey, isHeld, keyLabel } from '../src/raid/view/keys';

const NONE: Buttons = { left: false, right: false };
const keys = (...codes: string[]) => new Set(codes);
const close = (a: { x: number; y: number }, b: { x: number; y: number }) => {
  expect(a.x).toBeCloseTo(b.x, 9);
  expect(a.y).toBeCloseTo(b.y, 9);
};

describe('angles', () => {
  it('facing 0 is +y, turning left grows the angle, right is 90° clockwise of forward', () => {
    close(forwardOf(0), { x: 0, y: 1 });
    close(forwardOf(Math.PI / 2), { x: -1, y: 0 });
    close(rightOf(0), { x: 1, y: 0 });
    expect(angleOf(forwardOf(1.234))).toBeCloseTo(1.234, 9);
  });
});

describe('WoW controls', () => {
  const facing = Math.PI / 2; // facing −x
  const cam = 0;              // camera elsewhere: WoW moves along your facing, not the camera
  it('W runs along your facing at full speed; S backpedals at 4.5/7 speed', () => {
    close(moveIntent('wow', keys('KeyW'), NONE, facing, cam).move, { x: -1, y: 0 });
    close(moveIntent('wow', keys('KeyS'), NONE, facing, cam).move, { x: BACKPEDAL, y: 0 });
  });
  it('A/D turn (no movement) without a mouse button; Q/E strafe', () => {
    const a = moveIntent('wow', keys('KeyA'), NONE, facing, cam);
    expect(a.move).toEqual({ x: 0, y: 0 });
    expect(a.turn).toBe(TURN_RATE);
    expect(moveIntent('wow', keys('KeyD'), NONE, facing, cam).turn).toBe(-TURN_RATE);
    close(moveIntent('wow', keys('KeyE'), NONE, facing, cam).move, rightOf(facing));
  });
  it('with the right button held, A/D strafe instead of turning', () => {
    const r = moveIntent('wow', keys('KeyD'), { left: false, right: true }, facing, cam);
    expect(r.turn).toBe(0);
    close(r.move, rightOf(facing));
  });
  it('both mouse buttons run forward; diagonal movement is normalised', () => {
    close(moveIntent('wow', keys(), { left: true, right: true }, facing, cam).move, forwardOf(facing));
    const m = moveIntent('wow', keys('KeyW', 'KeyE'), NONE, facing, cam).move;
    expect(Math.hypot(m.x, m.y)).toBeCloseTo(1, 9);
  });
  it('backpedalling diagonally is still slow', () => {
    const m = moveIntent('wow', keys('KeyS', 'KeyQ'), NONE, facing, cam).move;
    expect(Math.hypot(m.x, m.y)).toBeCloseTo(BACKPEDAL, 9);
  });
});

describe('simple controls', () => {
  it('move relative to the camera, A/D strafe, no turning', () => {
    const cam = Math.PI; // camera looking towards −y
    close(moveIntent('simple', keys('KeyW'), NONE, 0, cam).move, { x: 0, y: -1 });
    const d = moveIntent('simple', keys('KeyD'), NONE, 0, cam);
    expect(d.turn).toBe(0);
    close(d.move, rightOf(cam));
  });
});

describe('touch controls', () => {
  it('the joystick gives a full-speed direction past its dead zone: up the screen is forward', () => {
    expect(stickVector(0, -STICK_DEAD * STICK_RADIUS * 0.9)).toBeNull();
    const up = stickVector(0, -30)!;
    expect(up.fwd).toBeCloseTo(1, 9);
    expect(up.side).toBeCloseTo(0, 9);
    const right = stickVector(30, 0)!;
    expect(right.side).toBeCloseTo(1, 9);
    const diag = stickVector(200, 200)!; // past the edge: still length 1
    expect(Math.hypot(diag.fwd, diag.side)).toBeCloseTo(1, 9);
    expect(diag.fwd).toBeCloseTo(-Math.SQRT1_2, 9);
  });
  it('moves you relative to the camera', () => {
    close(stickMove({ fwd: 1, side: 0 }, 1.1), forwardOf(1.1));
    close(stickMove({ fwd: 0, side: 1 }, 1.1), rightOf(1.1));
  });
  it('the joystick trails a thumb pulled past its edge', () => {
    expect(followBase({ x: 0, y: 0 }, { x: 30, y: 0 })).toEqual({ x: 0, y: 0 });
    const b = followBase({ x: 0, y: 0 }, { x: 100, y: 0 });
    expect(b.x).toBeCloseTo(100 - STICK_RADIUS, 9);
    expect(b.y).toBe(0);
  });
  it('pinching apart zooms in, within the zoom limits', () => {
    expect(pinchZoom(30, 100, 150, 4, 39)).toBeCloseTo(20, 9);
    expect(pinchZoom(30, 100, 50, 4, 39)).toBe(39);
    expect(pinchZoom(5, 100, 400, 4, 39)).toBe(4);
  });
  it('left half: joystick; right half: camera drag; two camera fingers: pinch', () => {
    const looks: number[][] = [], pinches: number[][] = [];
    const t = new TouchSticks({ look: (dx, dy) => looks.push([dx, dy]), pinch: (a, b) => pinches.push([a, b]) });
    t.down(1, 100, 500, 400);
    expect(t.stick?.id).toBe(1);
    expect(t.vector()).toBeNull(); // not moved yet
    t.move(1, 100, 460);
    expect(t.vector()!.fwd).toBeCloseTo(1, 9);
    t.down(2, 300, 310, 400);
    t.move(2, 320, 310);
    expect(looks).toEqual([[20, 0]]);
    t.down(3, 380, 310, 400);
    t.move(3, 400, 310);
    expect(pinches).toEqual([[60, 80]]);
    expect(looks).toHaveLength(1);
    t.down(4, 50, 50, 400); // another finger on the left is not a second joystick
    expect(t.stick?.id).toBe(1);
    t.up(1);
    expect(t.vector()).toBeNull();
    t.clear();
    expect(t.fingers.size).toBe(0);
  });
});

describe('key bindings', () => {
  it('moveIntent follows the bindings: sprint on Q, strafing moved to Z/X', () => {
    let b = bindKey(DEFAULT_BINDINGS, 'sprint', 0, 'KeyQ').bindings;
    expect(b.strafeLeft[0]).toBe(''); // Q left strafing
    b = bindKey(b, 'strafeLeft', 0, 'KeyZ').bindings;
    b = bindKey(b, 'strafeRight', 0, 'KeyX').bindings;
    const facing = 0;
    close(moveIntent('wow', keys('KeyZ'), NONE, facing, 0, b).move, { x: -1, y: 0 });
    close(moveIntent('wow', keys('KeyX'), NONE, facing, 0, b).move, { x: 1, y: 0 });
    expect(moveIntent('wow', keys('KeyQ'), NONE, facing, 0, b).move).toEqual({ x: 0, y: 0 });
    expect(actionOf(b, 'KeyQ')).toBe('sprint');
    expect(isHeld(b, keys('KeyQ'), 'sprint')).toBe(true);
    // the simple scheme reads the same bindings
    close(moveIntent('simple', keys('KeyX'), NONE, facing, 0, b).move, { x: 1, y: 0 });
  });

  it('a key does one thing: binding it takes it off the other action, and says which', () => {
    const { bindings, from } = bindKey(DEFAULT_BINDINGS, 'blink', 1, 'KeyE');
    expect(from).toBe('strafeRight');
    expect(bindings.strafeRight).toEqual(['', '']);
    expect(bindings.blink).toEqual(['Digit2', 'KeyE']);
    // moving a key between the two slots of one action
    const again = bindKey(bindings, 'blink', 0, 'KeyE');
    expect(again.from).toBeNull();
    expect(again.bindings.blink).toEqual(['KeyE', '']);
    expect(clearKey(again.bindings, 'blink', 0).blink).toEqual(['', '']);
    expect(DEFAULT_BINDINGS.blink).toEqual(['Digit2', 'Numpad2']); // the defaults are never changed
  });

  it('saved bindings are cleaned: defaults fill gaps, junk and duplicates go', () => {
    expect(cleanBindings(null)).toEqual(DEFAULT_BINDINGS);
    const b = cleanBindings({ sprint: ['KeyQ', 42], blink: 'nope', pause: ['Escape', ''], turnLeft: ['KeyQ', ''] });
    expect(b.blink).toEqual(DEFAULT_BINDINGS.blink);
    expect(b.pause).toEqual(['', '']); // Escape can't be bound
    expect(b.sprint).toEqual(['KeyQ', '']); // a key saved twice: the action later in the list keeps it…
    expect(b.turnLeft).toEqual(['', '']); // …and the earlier one loses it
    expect(b.strafeLeft).toEqual(['', '']); // Q was the default strafe key
    expect(b.forward).toEqual(DEFAULT_BINDINGS.forward);
  });

  it('labels: Q, 1, Num 1, arrows, unbound, and the printed name from a keyboard layout', () => {
    expect(keyLabel('KeyQ')).toBe('Q');
    expect(keyLabel('Digit1')).toBe('1');
    expect(keyLabel('Numpad1')).toBe('Num 1');
    expect(keyLabel('ArrowUp')).toBe('↑');
    expect(keyLabel('ShiftLeft')).toBe('Left Shift');
    expect(keyLabel('')).toBe('–');
    expect(keyLabel('KeyQ', new Map([['KeyQ', 'a']]))).toBe('A'); // French keyboard
  });
});

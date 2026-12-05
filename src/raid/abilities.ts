// Movement abilities you can bring (settings): a sprint (+70% speed) and a short blink, like the
// speed boosts and blinks in the logs (linked players moved at 7 yd/s at the 90th percentile and
// 23 yd/s at the 99th). They act on your own raider. Their keys are in the key bindings.

import { SPRINT_BOOST, onFloor, type Raider } from './sim';

export const SPRINT_SECONDS = 6;
export const SPRINT_COOLDOWN = 30;
export const BLINK_YARDS = 20;
export const BLINK_COOLDOWN = 15;

export type AbilityName = 'sprint' | 'blink';

export const ABILITIES: Record<AbilityName, { cooldown: number; label: string; about: string }> = {
  sprint: { cooldown: SPRINT_COOLDOWN, label: 'Sprint', about: `+${Math.round((SPRINT_BOOST - 1) * 100)}% speed for ${SPRINT_SECONDS} s (every ${SPRINT_COOLDOWN} s)` },
  blink: { cooldown: BLINK_COOLDOWN, label: 'Blink', about: `jump ${BLINK_YARDS} yd the way you face (every ${BLINK_COOLDOWN} s)` },
};

export class Abilities {
  /** seconds until each can be used again */
  readonly cooldown: Record<AbilityName, number> = { sprint: 0, blink: 0 };

  /**
   * Use an ability on raider `r`, who faces `facing` (radians, as in view/controls: 0 faces +y).
   * False while it cools down, during a knockback, or while stunned.
   */
  use(name: AbilityName, r: Raider, facing: number): boolean {
    if (this.cooldown[name] > 0 || r.knock || r.stunLeft > 0) return false;
    if (name === 'sprint') r.sprintLeft = SPRINT_SECONDS;
    else r.pos = onFloor({ x: r.pos.x - Math.sin(facing) * BLINK_YARDS, y: r.pos.y + Math.cos(facing) * BLINK_YARDS });
    this.cooldown[name] = ABILITIES[name].cooldown;
    return true;
  }

  step(dt: number): void {
    for (const name of Object.keys(this.cooldown) as AbilityName[]) this.cooldown[name] = Math.max(0, this.cooldown[name] - dt);
  }

  reset(): void {
    this.cooldown.sprint = this.cooldown.blink = 0;
  }
}

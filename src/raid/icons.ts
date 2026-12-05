// Original SVG icons for the HUD (no game assets): the Lockdown mark, the network, the movement
// abilities, and the boss portrait.

const frame = (bg: string, body: string) =>
  `<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">`
  + `<defs><radialGradient id="g${bg.slice(1)}" cx="50%" cy="40%" r="70%"><stop offset="0" stop-color="${bg}"/><stop offset="1" stop-color="#05030c"/></radialGradient></defs>`
  + `<rect width="64" height="64" fill="url(#g${bg.slice(1)})"/>${body}</svg>`;

export const ICONS = {
  /** a titan sigil closing like a lock */
  lockdown: frame('#5b2aa8',
    '<polygon points="32,7 54,19.5 54,44.5 32,57 10,44.5 10,19.5" fill="none" stroke="#d9c2ff" stroke-width="3.5"/>'
    + '<circle cx="32" cy="32" r="10" fill="none" stroke="#f3e9ff" stroke-width="3.5"/>'
    + '<path d="M32 13v9M32 42v9M15 22.5l8 4.5M41 37l8 4.5M15 41.5l8-4.5M41 27l8-4.5" stroke="#b892ff" stroke-width="3" stroke-linecap="round"/>'
    + '<circle cx="32" cy="32" r="3.5" fill="#ffffff"/>'),
  /** four linked nodes, one beam crossing */
  network: frame('#1d4f9a',
    '<path d="M14 16L50 48M14 48L50 16" stroke="#ff6f93" stroke-width="4" stroke-linecap="round"/>'
    + '<path d="M14 16L50 16M50 16L50 48M14 48L14 16" stroke="#9fe6ff" stroke-width="4" stroke-linecap="round"/>'
    + '<g fill="#c08bff" stroke="#f1e4ff" stroke-width="2"><circle cx="14" cy="16" r="6"/><circle cx="50" cy="16" r="6"/><circle cx="14" cy="48" r="6"/><circle cx="50" cy="48" r="6"/></g>'),
  /** a spinning hammer: Directive: Whirlwind */
  whirlwind: frame('#1d4f7a',
    '<path d="M32 12a20 20 0 1 1-17 9" fill="none" stroke="#8fd3ff" stroke-width="4" stroke-linecap="round"/>'
    + '<path d="M32 22a10 10 0 1 1-8 4" fill="none" stroke="#cfeeff" stroke-width="3" stroke-linecap="round"/>'
    + '<path d="M28 34l14-14" stroke="#e8f6ff" stroke-width="3" stroke-linecap="round"/><rect x="38" y="13" width="10" height="7" rx="1" transform="rotate(45 43 16.5)" fill="#e8f6ff"/>'),
  /** stars round a head: stunned */
  stun: frame('#6b4a10',
    '<circle cx="32" cy="38" r="10" fill="#f3d9a8"/>'
    + '<g fill="#ffe066" stroke="#7a5410" stroke-width="1.5"><path d="M18 18l2 5 5 .5-4 3 1.5 5-4.5-3-4.5 3 1.5-5-4-3 5-.5z"/><path d="M46 14l2 5 5 .5-4 3 1.5 5-4.5-3-4.5 3 1.5-5-4-3 5-.5z"/><path d="M33 6l1.5 3.5 3.5.3-2.8 2.2 1 3.5-3.2-2-3.2 2 1-3.5-2.8-2.2 3.5-.3z"/></g>'),
  /** speed chevrons */
  sprint: frame('#1d6b3c',
    '<path d="M12 18l12 14-12 14M26 18l12 14-12 14" fill="none" stroke="#a6ffc4" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>'
    + '<path d="M40 18l12 14-12 14" fill="none" stroke="#ffffff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>'),
  /** fading steps and a spark where you land */
  blink: frame('#26408f',
    '<circle cx="13" cy="46" r="4" fill="#8fb3ff" fill-opacity="0.45"/><circle cx="23" cy="40" r="5" fill="#a9c6ff" fill-opacity="0.65"/>'
    + '<path d="M28 36 Q36 28 42 26" fill="none" stroke="#cfe0ff" stroke-width="2.5" stroke-dasharray="3 4" stroke-linecap="round"/>'
    + '<path d="M46 9l3.5 10.5L60 23l-10.5 3.5L46 37l-3.5-10.5L32 23l10.5-3.5z" fill="#f2f7ff" stroke="#9cc0ff" stroke-width="1.5"/>'),
  /** a translucent keeper's head */
  boss: frame('#1f5c8f',
    '<path d="M18 26 Q32 8 46 26 L46 34 Q32 30 18 34Z" fill="#8fd3ff" fill-opacity="0.55" stroke="#d6f1ff" stroke-width="2"/>'
    + '<rect x="21" y="30" width="22" height="13" rx="4" fill="#6fc0f5" fill-opacity="0.5" stroke="#d6f1ff" stroke-width="2"/>'
    + '<circle cx="27" cy="35" r="2" fill="#ffffff"/><circle cx="37" cy="35" r="2" fill="#ffffff"/>'
    + '<path d="M21 42 L32 60 L43 42Z" fill="#a9defc" fill-opacity="0.55" stroke="#d6f1ff" stroke-width="2"/>'),
};

export type IconName = keyof typeof ICONS;

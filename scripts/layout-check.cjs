// Layout check for desktop windows, from 1920×1080 down to 800×600: in three moments of the fight
// (marked, network, resolved) every HUD part is on screen and none overlap, with the action bar and
// real timing on. The settings panel must scroll to Restart and hide the key hint under it.
// Exits 1 on failure or any console error. (Phones and tablets: scripts/touch-check.cjs.)
//
//   npx vite --port 4173 &        (or a preview of the build)
//   node scripts/layout-check.cjs [--url http://localhost:4173/]
const { chromium } = require('playwright');

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : def; };
const base = arg('url', 'http://localhost:4173/');
const SIZES = [[1920, 1080], [1440, 900], [1366, 768], [1280, 720], [1024, 768], [800, 600]];
const prefs = { raidSize: 20, model: 'web', who: 'me', density: 'normal', interval: 8, realTiming: true, knockback: true, raidSkill: 'good', hint: true, controls: 'wow', sprint: true, blink: true };
const problems = [];

(async () => {
  const browser = await chromium.launch();
  for (const [width, height] of SIZES) {
    const label = `${width}×${height}`;
    const page = await browser.newPage({ viewport: { width, height } });
    page.on('console', (m) => { if (m.type() === 'error') problems.push(`${label} console: ${m.text()}`); });
    page.on('pageerror', (e) => problems.push(`${label} pageerror: ${e.message}`));
    await page.addInitScript((p) => {
      localStorage.setItem('lockdown:seenHelp', '1');
      localStorage.setItem('lockdown:settings', JSON.stringify(p));
    }, prefs);
    await page.goto(base);
    await page.waitForFunction(() => window.__lockdown);
    // opening the page: the help, then the settings in the middle; Start begins
    await page.click('#help-dialog [data-dismiss]');
    await page.click('#start');
    const seen = new Set();
    for (const [until, after] of [['marked', 4.6], ['network', 1.2], ['resolved', 0.4]]) {
      await page.evaluate(({ p, until, after }) => {
        const { sim, view, setPaused, abilities } = window.__lockdown;
        setPaused(true, true);
        sim.reset({ ...p, seed: `layout-${until}`, who: until === 'resolved' ? 'not-me' : p.who }); // resolved: the bots solve it alone
        let guard = 0;
        while (sim.phase !== until && guard++ < 60 * 120) sim.step(1 / 60, { x: 0, y: 0 });
        const end = sim.time + after;
        while (sim.time < end) sim.step(1 / 60, { x: 0, y: 0 });
        sim.you.sprintLeft = 4; // a buff next to the debuffs, and both buttons cooling
        abilities.cooldown.sprint = 26;
        abilities.cooldown.blink = 8;
        Object.assign(view.cam, { yaw: 0.35, pitch: 0.85, distance: 30 });
        view.snapCamera();
      }, { p: prefs, until, after });
      await page.waitForTimeout(300);
      const boxes = await page.evaluate(() => {
        const out = {};
        for (const id of ['bossframe', 'timers', 'debuffs', 'banner', 'netinfo', 'results', 'abilities', 'controls-hint']) {
          const el = document.getElementById(id);
          if (!el || el.hidden || !el.offsetParent || !el.innerHTML.trim() || getComputedStyle(el).visibility === 'hidden') continue;
          const r = el.getBoundingClientRect();
          if (r.width && r.height) out[id] = { l: r.left, t: r.top, r: r.right, b: r.bottom };
        }
        return out;
      });
      const keys = Object.keys(boxes);
      keys.forEach((k) => seen.add(k));
      for (const k of keys) {
        const b = boxes[k];
        if (b.l < -0.5 || b.t < -0.5 || b.r > width + 0.5 || b.b > height + 0.5) problems.push(`${label} ${until}: ${k} sticks out of the window`);
      }
      for (let i = 0; i < keys.length; i++) {
        for (let j = i + 1; j < keys.length; j++) {
          const a = boxes[keys[i]], b = boxes[keys[j]];
          if (a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1) problems.push(`${label} ${until}: ${keys[i]} overlaps ${keys[j]}`);
        }
      }
    }
    await page.click('#gear');
    const panel = await page.evaluate(() => {
      const s = document.getElementById('settings');
      s.scrollTop = s.scrollHeight;
      const r = s.getBoundingClientRect(), btn = document.getElementById('restart').getBoundingClientRect();
      return {
        scrolls: s.scrollHeight > s.clientHeight, bottom: r.bottom,
        reachesRestart: btn.top >= r.top && btn.bottom <= r.bottom + 1,
        hintHidden: getComputedStyle(document.getElementById('controls-hint')).visibility === 'hidden',
      };
    });
    if (!panel.reachesRestart || panel.bottom > height) problems.push(`${label}: the settings panel doesn't scroll to Restart`);
    if (!panel.hintHidden) problems.push(`${label}: the key hint should hide while the settings are open`);
    console.log(`${label}: HUD parts ${[...seen].join(', ')}; settings ${panel.scrolls ? 'scroll' : 'fit'}`);
    await page.close();
  }
  await browser.close();
  if (problems.length) {
    console.error(`\n${problems.length} problem(s):\n- ${problems.join('\n- ')}`);
    process.exit(1);
  }
  console.log('layout check passed');
})().catch((e) => { console.error(e); process.exit(1); });

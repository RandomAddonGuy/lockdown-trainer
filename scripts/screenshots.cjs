// Screenshots of the Lockdown trainer in fixed, seeded situations (for visual checks and docs).
//
//   npm run build && npx vite preview --port 4173 &      (or: npx vite --port 4173 for the dev server)
//   node scripts/screenshots.cjs [--url http://localhost:4173/] [--out shots] [--format png|jpg]
//                                [--scale 1] [--width 1280] [--height 800] [names...]
//   the research repository's docs/img is made with:
//     --out ../docs/img --format jpg network marked overview resolved boss
//
// Scenarios (default: all): marked, network, close, overview, resolved, boss.
// Console errors and page errors are printed and make the script exit with code 1.
const { chromium } = require('playwright');
const path = require('path');

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return def;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const url = opt('url', 'http://localhost:4173/');
const out = path.resolve(opt('out', path.join(__dirname, '..', 'shots')));
require('fs').mkdirSync(out, { recursive: true });
const scale = Number(opt('scale', '1'));
const width = Number(opt('width', '1280'));
const height = Number(opt('height', '800'));
const format = opt('format', 'png'); // png for checks, jpg (smaller) for docs

// Each scenario: settings, how far to run the simulation, and the camera.
const SCENARIOS = {
  marked: { settings: { raidSize: 20, model: 'web', who: 'me' }, until: 'marked', after: 3.2, cam: { yaw: 0.35, pitch: 0.78, distance: 32 } },
  network: { settings: { raidSize: 20, model: 'web', who: 'me' }, until: 'network', after: 0.6, cam: { yaw: 0.35, pitch: 0.8, distance: 32 } },
  close: { settings: { raidSize: 20, model: 'web', who: 'me' }, until: 'network', after: 1.5, cam: { yaw: 2.6, pitch: 0.42, distance: 13 } },
  overview: { settings: { raidSize: 30, model: 'web', who: 'not-me' }, until: 'network', after: 0.8, cam: { yaw: 0.0, pitch: 1.2, distance: 39 } },
  resolved: { settings: { raidSize: 20, model: 'web', who: 'not-me' }, until: 'resolved', after: 0.4, cam: { yaw: 0.2, pitch: 1.0, distance: 36 } },
  boss: { settings: { raidSize: 20, model: 'web', who: 'not-me' }, until: 'marked', after: 4.6, cam: { yaw: 0.25, pitch: 0.12, distance: 39 }, wait: 900 },
};

(async () => {
  const names = args.length ? args : Object.keys(SCENARIOS);
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
  const problems = [];
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await page.addInitScript(() => localStorage.setItem('lockdown:seenHelp', '1'));
  await page.goto(url);
  await page.waitForFunction(() => window.__lockdown);
  // opening the page: the help, then the settings in the middle; Start begins
  await page.click('#help-dialog [data-dismiss]');
  await page.click('#start');
  for (const name of names) {
    const sc = SCENARIOS[name];
    if (!sc) { console.error(`unknown scenario ${name}`); continue; }
    await page.evaluate(({ sc, name }) => {
      const { sim, view, setPaused } = window.__lockdown;
      setPaused(true, true);
      sim.reset({ ...sc.settings, seed: `shot-${name}`, knockback: true, raidSkill: 'good', interval: 8, density: 'normal' });
      const dt = 1 / 60;
      let guard = 0;
      while (sim.phase !== sc.until && guard++ < 60 * 120) sim.step(dt, { x: 0, y: 0 });
      const end = sim.time + sc.after;
      while (sim.time < end) sim.step(dt, { x: 0, y: 0 });
      Object.assign(view.cam, sc.cam);
      view.snapCamera?.();
    }, { sc, name });
    await page.waitForTimeout(sc.wait ?? 1500);
    const file = path.join(out, `trainer-${name}.${format}`);
    await page.screenshot({ path: file, ...(format === 'jpg' ? { type: 'jpeg', quality: 82 } : {}) });
    console.log(`wrote ${file}`);
  }
  await browser.close();
  if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
})();

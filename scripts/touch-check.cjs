// Touch check: an emulated phone, held upright and sideways. Real touch events (Chrome DevTools
// protocol) drive the joystick, the camera drag and the pinch; then a network is played with the
// joystick alone. Also checks that the phone HUD's parts stay on screen and don't overlap, and that
// taps still work on the buttons. Exits 1 on failure or any console error.
//
//   npx vite --port 4173 &        (or a preview of the build)
//   node scripts/touch-check.cjs [--url http://localhost:4173/] [--shots dir]
const { chromium } = require('playwright');

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : def; };
const base = arg('url', 'http://localhost:4173/');
const shots = arg('shots', null);
const problems = [];
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const forwardOf = (a) => ({ x: -Math.sin(a), y: Math.cos(a) });
const rightOf = (a) => ({ x: Math.cos(a), y: Math.sin(a) });

// the first two get the full check; the others (small phones, a tablet) only the layout
const ORIENTATIONS = [
  { name: 'upright', width: 412, height: 915, full: true },
  { name: 'sideways', width: 915, height: 412, full: true },
  { name: 'small-upright', width: 360, height: 640 },
  { name: 'small-sideways', width: 640, height: 360 },
  { name: 'tablet-upright', width: 820, height: 1180 },
  { name: 'tablet-sideways', width: 1180, height: 820 },
];

const state = (page) => page.evaluate(() => {
  const L = window.__lockdown, s = L.sim, c = L.view.controls;
  return {
    phase: s.phase, pos: { ...s.you.pos }, linked: s.you.linked, target: s.youTarget, results: s.results.length,
    lastLinked: s.results.length ? s.results[s.results.length - 1].youLinked : null,
    yaw: c.yaw, pitch: c.pitch, distance: c.distance, facing: c.facing,
    touch: document.body.classList.contains('touch'), stickActive: !!document.querySelector('.stick.active'),
  };
});

/** Freeze a seeded moment of the fight (like scripts/screenshots.cjs) for the layout checks. */
async function stage(page, until, after, extra = {}) {
  await page.evaluate(({ until, after, extra }) => {
    const { sim, view, setPaused } = window.__lockdown;
    setPaused(true, true);
    sim.reset({ raidSize: 20, model: 'web', who: 'me', density: 'normal', interval: 8, knockback: true, raidSkill: 'good', seed: `touch-${until}`, ...extra });
    const dt = 1 / 60;
    let guard = 0;
    while (sim.phase !== until && guard++ < 60 * 120) sim.step(dt, { x: 0, y: 0 });
    const end = sim.time + after;
    while (sim.time < end) sim.step(dt, { x: 0, y: 0 });
    Object.assign(view.cam, { yaw: 0.35, pitch: 0.8, distance: 30 });
    view.snapCamera();
  }, { until, after, extra });
  await page.waitForTimeout(400);
}

/** HUD parts must be inside the screen and must not overlap each other. */
async function checkLayout(page, label, o) {
  const boxes = await page.evaluate(() => {
    const out = {};
    const add = (key, el) => {
      if (!el || el.hidden || !el.offsetParent || !el.innerHTML.trim()) return;
      const r = el.getBoundingClientRect();
      if (r.width && r.height) out[key] = { l: r.left, t: r.top, r: r.right, b: r.bottom };
    };
    for (const id of ['bossframe', 'timers', 'debuffs', 'banner', 'netinfo', 'results', 'abilities']) add(id, document.getElementById(id));
    document.querySelectorAll('#topbar button').forEach((b, i) => add(`button${i}`, b));
    const stick = document.querySelector('.stick');
    if (stick && getComputedStyle(stick).display !== 'none') {
      const r = stick.getBoundingClientRect(); // a zero-size element at the joystick's centre
      out.stick = { l: r.left - 56, t: r.top - 56, r: r.left + 56, b: r.top + 56 };
    }
    return out;
  });
  for (const [k, b] of Object.entries(boxes)) {
    if (b.l < -0.5 || b.t < -0.5 || b.r > o.width + 0.5 || b.b > o.height + 0.5) problems.push(`${label}: ${k} sticks out of the screen ${JSON.stringify(b)}`);
  }
  const keys = Object.keys(boxes).filter((k) => !k.startsWith('button'));
  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) {
      const a = boxes[keys[i]], b = boxes[keys[j]];
      if (a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1) problems.push(`${label}: ${keys[i]} overlaps ${keys[j]}`);
    }
  }
  return Object.keys(boxes);
}

/** The HUD in three moments of the fight: on screen, no overlaps; the results fold and open with a tap. */
async function layout(page, o) {
  const label = o.name;
  for (const [until, after] of [['marked', 4.6], ['network', 1.0], ['resolved', 0.4]]) {
    await stage(page, until, after, until === 'resolved' ? { who: 'not-me' } : {});
    const parts = await checkLayout(page, `${label} ${until}`, o);
    console.log(`${label} ${until}: HUD parts ${parts.filter((k) => !k.startsWith('button')).join(', ')}`);
    if (shots) await page.screenshot({ path: `${shots}/touch-${label}-${until}.png` });
    if (until === 'resolved') {
      const folded = () => page.evaluate(() => document.getElementById('results').classList.contains('collapsed'));
      const small = o.width <= 640 || o.height <= 500;
      if ((await folded()) !== small) problems.push(`${label}: results should start ${small ? 'folded on a phone' : 'open on a tablet'}`);
      await page.tap('#results h3');
      if ((await folded()) === small) problems.push(`${label}: tapping the results should ${small ? 'open' : 'fold'} them`);
      const box = await page.evaluate(() => { const r = document.getElementById('results').getBoundingClientRect(); return { r: r.right, b: r.bottom }; });
      if (box.r > o.width || box.b > o.height) problems.push(`${label}: open results go off screen`);
      if (small) {
        // opened on a phone, they may cover the banner, but they fold away at the next Lockdown
        const folds = await page.evaluate(() => {
          const { sim } = window.__lockdown;
          for (let i = 0; i < 60 * 30 && sim.phase !== 'marked'; i++) sim.step(1 / 60, { x: 0, y: 0 });
          return new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(document.getElementById('results').classList.contains('collapsed')))));
        });
        if (!folds) problems.push(`${label}: opened results should fold at the next Lockdown`);
        else await page.tap('#results h3');
      }
      if (shots) await page.screenshot({ path: `${shots}/touch-${label}-results.png` });
      await page.tap('#results h3');
    }
  }
}

async function run(browser, o) {
  const context = await browser.newContext({ viewport: { width: o.width, height: o.height }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const label = o.name;
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`${label} console: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`${label} pageerror: ${e.message}`));
  await page.addInitScript(() => {
    localStorage.setItem('lockdown:seenHelp', '1');
    localStorage.setItem('lockdown:settings', JSON.stringify({ raidSize: 10, model: 'web', who: 'not-me', interval: 30, knockback: false, hint: true, controls: 'wow', sprint: true, blink: true }));
  });
  await page.goto(base);
  await page.waitForFunction(() => window.__lockdown);
  // opening the page: the help, then the settings in the middle; Start begins
  await page.click('#help-dialog [data-dismiss]');
  await page.click('#start');
  await page.waitForTimeout(500);
  const cdp = await context.newCDPSession(page);
  // each point: [x, y, id]; an empty list lifts every finger
  const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y, id]) => ({ x, y, id })) });

  let s = await state(page);
  if (!s.touch) problems.push(`${label}: a phone should start in touch mode`);
  if (!o.full) {
    await layout(page, o);
    await context.close();
    return;
  }

  // 1) joystick: thumb down in the lower left, slide up = forward along the camera, then right
  const stickAt = [o.width * 0.2, o.height * 0.75];
  for (const [what, dx, dy, dir] of [['up', 0, -45, forwardOf], ['right', 45, 0, rightOf]]) {
    const before = await state(page);
    await touch('touchStart', [[stickAt[0], stickAt[1], 1]]);
    await touch('touchMove', [[stickAt[0] + dx / 2, stickAt[1] + dy / 2, 1]]);
    await touch('touchMove', [[stickAt[0] + dx, stickAt[1] + dy, 1]]);
    await page.waitForTimeout(1200);
    const mid = await state(page);
    await touch('touchEnd', []);
    await page.waitForTimeout(300);
    const after = await state(page);
    const mx = after.pos.x - before.pos.x, my = after.pos.y - before.pos.y, moved = Math.hypot(mx, my);
    const want = dir(before.yaw), off = Math.acos(Math.max(-1, Math.min(1, (mx * want.x + my * want.y) / (moved || 1))));
    console.log(`${label}: stick ${what} moved you ${moved.toFixed(2)} yd, ${(off * 180 / Math.PI).toFixed(1)}° off the camera's ${what === 'up' ? 'forward' : 'right'}; camera turned ${(wrap(after.yaw - before.yaw) * 180 / Math.PI).toFixed(1)}°`);
    if (!mid.stickActive) problems.push(`${label}: the joystick didn't show under the thumb`);
    if (moved < 1 || off > 0.2) problems.push(`${label}: stick ${what} should move you along the camera's ${what === 'up' ? 'forward' : 'right'}`);
    if (Math.abs(wrap(after.yaw - before.yaw)) > 0.01) problems.push(`${label}: the camera shouldn't turn while you use the joystick`);
    if (Math.abs(wrap(after.facing - Math.atan2(-mx, my))) > 0.2) problems.push(`${label}: you should face where you walked`);
    if (after.stickActive) problems.push(`${label}: the joystick should rest after the thumb lifts`);
  }

  // 2) camera drag on the right half: 100 px left-to-right turns right, 60 px down tilts down
  {
    const before = await state(page);
    const [x, y] = [o.width * 0.75, o.height * 0.5];
    await touch('touchStart', [[x, y, 2]]);
    for (let k = 1; k <= 5; k++) await touch('touchMove', [[x + 20 * k, y + 12 * k, 2]]);
    await touch('touchEnd', []);
    const after = await state(page);
    const turned = wrap(after.yaw - before.yaw), tilted = after.pitch - before.pitch;
    console.log(`${label}: camera drag turned ${turned.toFixed(2)} rad, tilted ${tilted.toFixed(2)} rad`);
    if (Math.abs(turned + 0.75) > 0.1) problems.push(`${label}: a 100 px drag should turn the camera 0.75 rad to the right (got ${turned.toFixed(2)})`);
    if (tilted < 0.2) problems.push(`${label}: dragging down should tilt the camera down`);
  }

  // 3) pinch on the right half: fingers apart zooms in
  {
    const before = await state(page);
    const y = o.height * 0.5, a = o.width * 0.68, b = o.width * 0.82;
    await touch('touchStart', [[a, y, 3]]);
    await touch('touchStart', [[a, y, 3], [b, y, 4]]);
    for (let k = 1; k <= 4; k++) await touch('touchMove', [[a - 8 * k, y, 3], [b + 8 * k, y, 4]]);
    await touch('touchEnd', []);
    const after = await state(page);
    const expect = before.distance * (b - a) / (b - a + 64);
    console.log(`${label}: pinch zoom ${before.distance.toFixed(1)} → ${after.distance.toFixed(1)} yd (expected ${expect.toFixed(1)})`);
    if (Math.abs(after.distance - expect) > 0.6) problems.push(`${label}: pinch zoom off`);
    if (Math.abs(wrap(after.yaw - before.yaw)) > 0.05) problems.push(`${label}: pinching shouldn't turn the camera`);
  }

  // 4) the ability buttons: blink jumps you 20 yd the way you face, sprint starts
  {
    // in open floor, facing away from the socket (a blink can't land in it)
    await page.evaluate(() => { window.__lockdown.sim.you.pos = { x: -25, y: -25 }; window.__lockdown.view.controls.facing = window.__lockdown.view.controls.yaw = Math.atan2(25, -25); });
    const before = await state(page);
    await page.tap('.ability[data-ability=blink]');
    await page.tap('.ability[data-ability=sprint]');
    await page.waitForTimeout(100);
    const after = await state(page);
    const info = await page.evaluate(() => ({ sprint: window.__lockdown.sim.you.sprintLeft, on: !!document.querySelector('.ability.on'), cd: document.querySelector('.ability[data-ability=blink] .cd').textContent }));
    const jx = after.pos.x - before.pos.x, jy = after.pos.y - before.pos.y, jumped = Math.hypot(jx, jy);
    const off = Math.abs(wrap(Math.atan2(-jx, jy) - before.facing));
    console.log(`${label}: blink button moved you ${jumped.toFixed(1)} yd, ${(off * 180 / Math.PI).toFixed(1)}° off your facing; sprint ${info.sprint.toFixed(1)} s`);
    if (jumped < 15 || off > 0.1) problems.push(`${label}: the blink button should jump you about 20 yd the way you face`);
    if (!(info.sprint > 5) || !info.on) problems.push(`${label}: the sprint button should start a sprint and light up`);
    if (!info.cd) problems.push(`${label}: the blink button should show its cooldown`);
  }

  // 5) taps on the HUD still work: Settings opens and closes
  await page.tap('#gear');
  if (!(await page.isVisible('#settings'))) problems.push(`${label}: tapping Settings didn't open it`);
  await page.tap('#gear');

  // 6) layout of the phone HUD
  await layout(page, o);

  // 7) play: get linked ("always me") and walk to your spot with the joystick alone, until a network
  //    that needed you to move resolves (a few tries at most)
  await page.evaluate(() => {
    const { sim, view, setPaused } = window.__lockdown;
    sim.reset({ raidSize: 10, model: 'web', who: 'me', density: 'normal', interval: 3, knockback: false, raidSkill: 'good', seed: 'touch-play' });
    view.resetCamera();
    setPaused(false);
  });
  const deadline = Date.now() + 150000;
  let played = false;
  for (let attempt = 0; attempt < 4 && !played && Date.now() < deadline; attempt++) {
    const seen = (await state(page)).results;
    let moved = false, down = false;
    s = await state(page);
    while (Date.now() < deadline && s.results === seen) {
      if (s.phase === 'network' && s.linked && s.target) {
        const dx = s.target.x - s.pos.x, dy = s.target.y - s.pos.y, d = Math.hypot(dx, dy);
        if (d < 0.4) { if (down) { await touch('touchEnd', []); down = false; } }
        else {
          const f = forwardOf(s.yaw), r = rightOf(s.yaw);
          const fwd = (dx * f.x + dy * f.y) / d, side = (dx * r.x + dy * r.y) / d;
          const p = [stickAt[0] + side * 40, stickAt[1] - fwd * 40, 7];
          if (!down) { await touch('touchStart', [[stickAt[0], stickAt[1], 7]]); down = true; }
          await touch('touchMove', [p]);
          moved = true;
        }
      } else if (down) { await touch('touchEnd', []); down = false; }
      await page.waitForTimeout(80);
      s = await state(page);
    }
    if (down) await touch('touchEnd', []);
    console.log(`${label}: network ${attempt + 1} ${s.results > seen ? 'resolved' : 'did not resolve'}; ${moved ? 'walked to my spot with the joystick' : 'no need to move'}; linked: ${s.lastLinked}`);
    if (s.results > seen && s.lastLinked === false) problems.push(`${label}: should have been linked ("always me")`);
    played = s.results > seen && moved;
  }
  if (!played) problems.push(`${label}: no network was played with the joystick`);
  await context.close();
}

(async () => {
  const browser = await chromium.launch();
  for (const o of ORIENTATIONS) await run(browser, o);
  await browser.close();
  if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
  console.log('touch check passed');
})();

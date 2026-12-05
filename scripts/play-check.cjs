// End-to-end check with real input: plays one linked network using only the WoW-style keys
// (turn with A/D, run with W towards your spot), then checks right-drag (turns you) and
// left-drag (turns only the camera). Exits 1 on failure or on any console/page error.
//
//   npx vite --port 4173 &   (or a preview of the build)
//   node scripts/play-check.cjs [--url http://localhost:4173/]
const { chromium } = require('playwright');

const i = process.argv.indexOf('--url');
const url = i > 0 ? process.argv[i + 1] : 'http://localhost:4173/';
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 800, height: 500 } });
  const problems = [];
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await page.addInitScript(() => {
    localStorage.setItem('lockdown:seenHelp', '1');
    localStorage.setItem('lockdown:settings', JSON.stringify({ raidSize: 10, model: 'ring', who: 'me', interval: 3, controls: 'wow', hint: true }));
  });
  await page.goto(url);
  await page.waitForFunction(() => window.__lockdown);
  // opening the page: the help, then the settings in the middle; Start begins
  await page.click('#help-dialog [data-dismiss]');
  await page.click('#start');
  const state = () => page.evaluate(() => {
    const { sim, view } = window.__lockdown;
    return { phase: sim.phase, pos: sim.you.pos, linked: sim.you.linked, target: sim.youTarget, facing: view.controls.facing, yaw: view.controls.yaw, results: sim.results.length, time: sim.time };
  });
  const held = new Set();
  const hold = async (key, on) => {
    if (on && !held.has(key)) { await page.keyboard.down(key); held.add(key); }
    if (!on && held.has(key)) { await page.keyboard.up(key); held.delete(key); }
  };
  const release = async () => { for (const k of [...held]) await hold(k, false); };

  // 1) play a network you are linked in, with keys only
  let s = await state();
  const deadline = Date.now() + 150000;
  while (Date.now() < deadline && !(s.phase === 'network' && s.linked)) { await page.waitForTimeout(200); s = await state(); }
  if (!(s.phase === 'network' && s.linked)) problems.push('never got linked');
  // (a network that forms already untangled resolves at once: play the first one that needs you)
  const seen = s.results;
  let turned = 0, ran = 0;
  while (Date.now() < deadline && s.results === seen) {
    if (s.phase === 'network' && s.target) {
      const dx = s.target.x - s.pos.x, dy = s.target.y - s.pos.y, d = Math.hypot(dx, dy);
      const diff = wrap(Math.atan2(-dx, dy) - s.facing);
      if (d < 0.5) await release();
      else if (Math.abs(diff) > 0.2) { await hold('KeyW', false); await hold(diff > 0 ? 'KeyA' : 'KeyD', true); await hold(diff > 0 ? 'KeyD' : 'KeyA', false); turned++; }
      else { await hold('KeyA', false); await hold('KeyD', false); await hold('KeyW', true); ran++; }
    } else await release();
    await page.waitForTimeout(60);
    s = await state();
  }
  await release();
  const r = await page.evaluate((k) => window.__lockdown.sim.results[k], seen);
  if (!r || !r.youLinked) problems.push(`network not resolved with you linked: ${JSON.stringify(r)}`);
  else console.log(`resolved in ${r.seconds.toFixed(1)} s of game time (${turned} turning polls, ${ran} running polls)`);

  // 2) right-drag turns you and the camera; left-drag turns only the camera
  await page.evaluate(() => window.__lockdown.setPaused(true, true));
  const box = await page.locator('canvas').boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const before = await state();
  await page.mouse.move(cx, cy);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(cx + 120, cy, { steps: 6 });
  await page.mouse.up({ button: 'right' });
  const afterRight = await state();
  await page.mouse.down({ button: 'left' });
  await page.mouse.move(cx - 60, cy, { steps: 6 });
  await page.mouse.up({ button: 'left' });
  const afterLeft = await state();
  const turnedBy = wrap(afterRight.facing - before.facing);
  if (!(turnedBy < -0.3)) problems.push(`right-drag to the right should turn you right, turned ${turnedBy.toFixed(2)}`);
  if (Math.abs(wrap(afterRight.yaw - afterRight.facing)) > 1e-6) problems.push('after right-drag the camera should be behind you');
  if (Math.abs(wrap(afterLeft.facing - afterRight.facing)) > 1e-6) problems.push('left-drag must not turn you');
  if (!(wrap(afterLeft.yaw - afterRight.yaw) > 0.2)) problems.push('left-drag to the left should swing the camera left');
  console.log(`right-drag turned you ${turnedBy.toFixed(2)} rad; left-drag swung the camera ${wrap(afterLeft.yaw - afterRight.yaw).toFixed(2)} rad`);

  // movement abilities: switch them on in Settings, then 2 blinks you 20 yd ahead and 1 sprints
  await page.evaluate(() => window.__lockdown.setPaused(false));
  await page.click('#gear');
  await page.check('#sprint');
  await page.check('#blink');
  await page.click('#gear');
  if (!(await page.isVisible('#abilities'))) problems.push('the action bar should show once abilities are on');
  // in open floor, facing away from the socket (a blink can't land in it)
  await page.evaluate(() => { window.__lockdown.sim.you.pos = { x: -25, y: -25 }; window.__lockdown.view.controls.facing = window.__lockdown.view.controls.yaw = Math.atan2(25, -25); });
  const at = await page.evaluate(() => ({ pos: { ...window.__lockdown.sim.you.pos }, facing: window.__lockdown.view.controls.facing }));
  await page.keyboard.press('Digit2');
  await page.keyboard.press('Digit1');
  await page.waitForTimeout(100);
  const after = await page.evaluate(() => ({ pos: { ...window.__lockdown.sim.you.pos }, sprint: window.__lockdown.sim.you.sprintLeft, cd: document.querySelector('.ability[data-ability=blink] .cd').textContent }));
  const jx = after.pos.x - at.pos.x, jy = after.pos.y - at.pos.y, jumped = Math.hypot(jx, jy);
  const off = Math.abs(wrap(Math.atan2(-jx, jy) - at.facing));
  console.log(`blink moved you ${jumped.toFixed(1)} yd, ${(off * 180 / Math.PI).toFixed(1)}° off your facing; sprint ${after.sprint.toFixed(1)} s left; blink cooldown shows "${after.cd}"`);
  if (jumped < 15 || off > 0.1) problems.push('key 2 should blink you about 20 yd the way you face');
  if (!(after.sprint > 5)) problems.push('key 1 should start a sprint');
  if (!after.cd) problems.push('the blink button should show its cooldown');

  // key bindings: put Sprint on Q through the dialog; Q stops strafing and sprints instead
  await page.evaluate(() => { window.__lockdown.abilities.reset(); window.__lockdown.sim.you.sprintLeft = 0; });
  await page.click('#gear');
  await page.click('#keys-open');
  await page.click('#keys-rows button[data-action="sprint"][data-slot="0"]');
  await page.keyboard.press('KeyQ');
  const note = await page.textContent('#keys-note');
  const label = await page.textContent('#keys-rows button[data-action="sprint"][data-slot="0"]');
  const strafeKey = await page.textContent('#keys-rows button[data-action="strafeLeft"][data-slot="0"]');
  await page.click('#keys-dialog [data-dismiss]');
  await page.click('#gear');
  const q0 = await page.evaluate(() => ({ ...window.__lockdown.sim.you.pos }));
  await page.keyboard.down('KeyQ');
  await page.waitForTimeout(400);
  await page.keyboard.up('KeyQ');
  const q1 = await page.evaluate(() => ({ pos: { ...window.__lockdown.sim.you.pos }, sprint: window.__lockdown.sim.you.sprintLeft, hint: document.getElementById('controls-hint').textContent }));
  const strafed = Math.hypot(q1.pos.x - q0.x, q1.pos.y - q0.y);
  console.log(`key bindings: "${note}"; sprint key shows "${label}", strafe left now "${strafeKey}"; Q sprinted (${q1.sprint.toFixed(1)} s) and moved you ${strafed.toFixed(2)} yd`);
  if (label !== 'Q' || strafeKey !== '–' || !/Q now does Sprint/.test(note ?? '')) problems.push('binding Sprint to Q should show Q, unbind strafe left and say so');
  if (!(q1.sprint > 5)) problems.push('Q should sprint after binding it');
  if (strafed > 0.3) problems.push('Q should no longer strafe');
  if (!/Q\u00a0sprint/.test(q1.hint)) problems.push(`the key hint should name the new key: ${q1.hint}`);
  // back to the defaults
  await page.click('#gear');
  await page.click('#keys-open');
  await page.click('#keys-reset');
  const back = await page.textContent('#keys-rows button[data-action="sprint"][data-slot="0"]');
  await page.click('#keys-dialog [data-dismiss]');
  await page.click('#gear');
  if (back !== '1') problems.push(`"Default keys" should put Sprint back on 1, shows ${back}`);

  // a first visit: the help is open and the fight waits until "Got it"; no names over the other raiders
  {
    const first = await browser.newPage();
    first.on('pageerror', (e) => problems.push(`first visit pageerror: ${e.message}`));
    await first.goto(url);
    await first.waitForFunction(() => window.__lockdown);
    await first.waitForTimeout(1200);
    const waiting = await first.evaluate(() => ({ open: document.getElementById('help-dialog').open, time: window.__lockdown.sim.time }));
    await first.click('#help-dialog [data-dismiss]');
    await first.waitForTimeout(800);
    const startScreen = await first.evaluate(() => ({ shown: document.getElementById('settings').classList.contains('start') && !document.getElementById('settings').hidden, time: window.__lockdown.sim.time }));
    await first.click('#start');
    await first.waitForTimeout(1200);
    const after = await first.evaluate(() => window.__lockdown.sim.time);
    if (!startScreen.shown || startScreen.time > 0) problems.push('"Got it" should open the settings in the middle, still paused');
    // marked players show their countdown, but the only name on screen is yours
    await first.evaluate(() => {
      const { sim, setPaused } = window.__lockdown;
      setPaused(true, true);
      sim.reset({ raidSize: 20, who: 'me', seed: 'plates' });
      for (let g = 0; g < 60 * 30 && sim.phase !== 'marked'; g++) sim.step(1 / 60, { x: 0, y: 0 });
      // look down on the room, so marked players are on screen wherever the boss is
      Object.assign(window.__lockdown.view.cam, { pitch: 1.4, distance: 39 });
      window.__lockdown.view.snapCamera();
    });
    await first.waitForTimeout(400);
    const names = await first.$$eval('.nameplate:not([hidden]) .name', (els) => els.map((e) => e.textContent));
    const counts = await first.$$eval('.nameplate:not([hidden]) .count', (els) => els.filter((e) => e.textContent).length);
    console.log(`opening: help open ${waiting.open}, fight at ${waiting.time.toFixed(2)} s; after "Got it" the start screen ${startScreen.shown ? 'shows' : 'is missing'} (fight at ${startScreen.time.toFixed(2)} s); after Start ${after.toFixed(2)} s; names shown: ${JSON.stringify(names)}, countdowns: ${counts}`);
    if (!waiting.open || waiting.time > 0) problems.push('on opening the help should be open and the fight paused');
    if (!(after > 0.2)) problems.push('"Start" should start the fight');
    if (names.join() !== 'You') problems.push(`only your own name should show, saw ${names.join(', ')}`);
    if (counts < 1) problems.push('marked players should still show their countdowns');
    await first.close();
  }

  await browser.close();
  if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
  console.log('play check passed');
})();

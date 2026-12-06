// Real browser animations; changes only local game state.
import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createBoard, playTurn as turn2048 } from '../frontend/src/game/engine2048.js';
import { findMove, adjacent, playTurn, matches } from '../frontend/src/game/engine.js';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const env = Object.fromEntries((await readFile(new URL('../.env', import.meta.url), 'utf8')).split(/\r?\n/).filter(s => s && !s.startsWith('#') && s.includes('=')).map(s => [s.slice(0,s.indexOf('=')),s.slice(s.indexOf('=')+1)]));
const base = process.env.GAME_URL || 'http://localhost:8080';
const output = new URL('../output/game/', import.meta.url);
await mkdir(output, {recursive:true});
const browser = await chromium.launch({channel:'chrome',headless:true,args:['--no-proxy-server','--host-resolver-rules=MAP localhost 127.0.0.1']});
try {
  const context = await browser.newContext({viewport:{width:1280,height:1000},reducedMotion:'no-preference'});
  await context.addInitScript(() => {
    if (location.pathname === '/2048') Math.random = () => 0;
    window.motionLog = [];
    const original = Element.prototype.animate;
    Element.prototype.animate = function(frames, options) {
      window.motionLog.push({frames, duration:options.duration});
      return original.call(this, frames, options);
    };
  });
  const login = await context.request.post(base+'/api/auth/login',{headers:{Origin:base},data:{username:env.BOOTSTRAP_ADMIN_USERNAME || 'admin',password:env.BOOTSTRAP_ADMIN_PASSWORD}});
  assert.equal(login.status(),200);
  const page = await context.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  const ready = () => page.waitForFunction(() => document.querySelector('[data-game] [aria-busy]')?.getAttribute('aria-busy') === 'false');
  const reset = async () => {
    await page.getByRole('button',{name:'Новая игра',exact:true}).click();
    await ready();
    await page.evaluate(() => { window.motionLog = []; });
  };
  const state2048 = () => page.locator('[data-cell]').evaluateAll(nodes => nodes.map(n => Number(n.dataset.value)));
  const stateMatch = () => page.locator('[data-tile]').evaluateAll(nodes => nodes.map(n => Number(n.dataset.tile)));
  const pairClick = async pair => {
    await page.locator(`[data-index="${pair[0]}"]`).click();
    // Dispatch synchronously, avoiding Playwright's animation-stability wait.
    await page.locator(`[data-index="${pair[1]}"]`).evaluate(el => el.click());
  };
  await page.goto(base+'/2048');
  await page.locator('[data-cell="15"]').waitFor();
  for (const style of ['standard','bare','cachemonet']) {
    await page.getByLabel('Стиль страницы:',{exact:true}).selectOption(style);
    await reset();
    await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft'})));
    await ready();
    assert.deepEqual(await state2048(), turn2048(createBoard(() => 0),'left',() => 0).board);
    const frames = await page.evaluate(() => window.motionLog.flatMap(item => item.frames));
    assert.ok(frames.some(f => /^translate\(-/.test(f.transform)));
    assert.ok(frames.some(f => f.transform === 'scale(1.13)'));
    assert.ok(frames.some(f => f.opacity === 0));
  }
  console.log('PASS: 2048 slides, merges and spawns in all three styles');

  await page.getByLabel('Стиль страницы:',{exact:true}).selectOption('standard');
  await reset();
  await page.evaluate(() => {
    window.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft'}));
    for (const animation of document.querySelector('[data-game]').getAnimations({subtree:true})) {
      animation.pause(); animation.currentTime = 75;
    }
  });
  assert.ok(await page.evaluate(() => document.querySelector('[data-game]').getAnimations({subtree:true}).some(a => getComputedStyle(a.effect.target).transform !== 'none')));
  await page.locator('[data-game]').screenshot({path:fileURLToPath(new URL('2048-motion.png',output)),animations:'allow'});
  await page.evaluate(() => {
    window.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp'}));
    window.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'}));
    document.querySelector('[data-game]').getAnimations({subtree:true}).forEach(a => a.play());
  });
  const first = turn2048(createBoard(() => 0),'left',() => 0);
  const second = turn2048(first.board,'right',() => 0);
  await page.waitForFunction(expected => JSON.stringify([...document.querySelectorAll('[data-cell]')].map(n => Number(n.dataset.value))) === JSON.stringify(expected),second.board);
  await ready();
  assert.equal(Number(await page.getByTestId('2048-score').textContent()),first.score+second.score);
  for (const phase of ['translate','scale']) {
    await reset();
    await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft'})));
    await page.waitForFunction(phase => document.querySelector('[data-game]').getAnimations({subtree:true}).some(a => a.effect.getKeyframes().some(f => f.transform?.startsWith(phase))),phase);
    await reset();
    await page.waitForTimeout(400);
    assert.deepEqual(await state2048(),createBoard(() => 0));
    assert.equal(Number(await page.getByTestId('2048-score').textContent()),0);
  }
  console.log('PASS: real intermediate positions, latest queued direction, restart during slide and merge');

  await page.goto(base+'/game');
  await page.locator('[data-index="48"]').waitFor();
  for (const style of ['standard','bare','cachemonet']) {
    await page.getByLabel('Стиль страницы:',{exact:true}).selectOption(style);
    await reset();
    const board = await stateMatch();
    let invalid;
    for(let a=0;a<49 && !invalid;a++) for(const b of [a+1,a+7]) if(adjacent(a,b) && !playTurn(board,a,b)){invalid=[a,b];break;}
    await pairClick(invalid); await ready();
    assert.deepEqual(await stateMatch(),board);
    assert.equal(await page.evaluate(() => window.motionLog.length),4,'Two tiles swap out and back');
    await page.evaluate(() => { window.motionLog = []; });
    await pairClick(findMove(board)); await ready();
    const frames = await page.evaluate(() => window.motionLog.flatMap(item => item.frames));
    assert.ok(frames.some(f => f.transform === 'scale(.2)' && f.opacity === 0));
    assert.ok(frames.some(f => /^translateY\(-/.test(f.transform)));
    assert.deepEqual(matches(await stateMatch()),[]);
    assert.equal(parseInt(await page.getByTestId('game-moves').textContent()),29);
    assert.ok(Number(await page.getByTestId('game-score').textContent()) >= 30);
  }
  for (const phase of ['translate(', 'translateY(']) {
    await reset();
    await pairClick(findMove(await stateMatch()));
    await page.waitForFunction(phase => document.querySelector('[data-game]').getAnimations({subtree:true}).some(a => a.effect.getKeyframes().some(f => f.transform?.startsWith(phase))),phase);
    await reset();
    const fresh = await stateMatch();
    await page.waitForTimeout(600);
    assert.deepEqual(await stateMatch(),fresh);
    assert.equal(parseInt(await page.getByTestId('game-moves').textContent()),30);
    assert.equal(Number(await page.getByTestId('game-score').textContent()),0);
  }
  console.log('PASS: match3 swap reversal, clear and fall in every style; restart during swap and gravity');

  await page.emulateMedia({reducedMotion:'reduce'});
  await reset();
  await pairClick(findMove(await stateMatch())); await ready();
  assert.equal(await page.evaluate(() => window.motionLog.length),0);
  await page.goto(base+'/2048'); await page.locator('[data-cell="15"]').waitFor();
  await page.keyboard.press('ArrowLeft'); await ready();
  assert.equal(await page.evaluate(() => window.motionLog.length),0);
  assert.equal(Number(await page.getByTestId('2048-score').textContent()),4);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await reset();
  await page.keyboard.press('ArrowLeft');
  await page.getByRole('link',{name:'Три в ряд',exact:true}).click();
  await page.locator('[data-index="48"]').waitFor();
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => document.querySelector('[data-game]').getAnimations({subtree:true}).length),0);
  assert.deepEqual(errors,[]);
  console.log('PASS: reduced motion, navigation cleanup, no browser errors');
} finally { await browser.close(); }

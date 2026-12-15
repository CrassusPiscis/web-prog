// Real media playback in Chrome; only local game state is changed.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { findMove, adjacent, playTurn } from '../frontend/src/game/engine.js';
import { moveBoard } from '../frontend/src/game/engine2048.js';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const env = Object.fromEntries((await readFile(new URL('../.env', import.meta.url), 'utf8')).split(/\r?\n/).filter(s => s && !s.startsWith('#') && s.includes('=')).map(s => [s.slice(0,s.indexOf('=')),s.slice(s.indexOf('=')+1)]));
const base = process.env.GAME_URL || 'http://localhost:8080';
const browser = await chromium.launch({channel:'chrome',headless:true,args:['--no-proxy-server','--host-resolver-rules=MAP localhost 127.0.0.1']});
try {
  const context = await browser.newContext({reducedMotion:'reduce'});
  await context.addInitScript(() => {
    window.audioCalls = [];
    window.originalRandom = Math.random;
    const original = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function() {
      const call = {src:this.src, audio:this, accepted:false};
      window.audioCalls.push(call);
      if(window.rejectSound) return Promise.reject(new DOMException('Test autoplay denial','NotAllowedError'));
      const promise = original.call(this);
      promise.then(() => { call.accepted = true; }, () => {});
      return promise;
    };
  });
  const login = await context.request.post(base+'/api/auth/login',{headers:{Origin:base},data:{username:env.BOOTSTRAP_ADMIN_USERNAME || 'admin',password:env.BOOTSTRAP_ADMIN_PASSWORD}});
  assert.equal(login.status(),200);
  const page = await context.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  const ready = () => page.waitForFunction(() => document.querySelector('[data-game] [aria-busy]')?.getAttribute('aria-busy') === 'false');
  const count = () => page.evaluate(() => window.audioCalls.length);
  const sound = () => page.getByRole('button',{name:/^Звук:/});
  const reset = () => page.getByRole('button',{name:'Новая игра',exact:true}).click();
  const matchBoard = () => page.locator('[data-tile]').evaluateAll(nodes => nodes.map(n => Number(n.dataset.tile)));
  const pairClick = async pair => { for(const i of pair) await page.locator(`[data-index="${i}"]`).click(); await ready(); };
  const legal2048 = async () => {
    const board = await page.locator('[data-cell]').evaluateAll(nodes => nodes.map(n => Number(n.dataset.value)));
    return ['left','right','down','up'].find(direction => moveBoard(board,direction).changed);
  };
  const arrow = async direction => { await page.keyboard.press({left:'ArrowLeft',right:'ArrowRight',up:'ArrowUp',down:'ArrowDown'}[direction]); await ready(); };
  await page.goto(base+'/2048'); await page.locator('[data-cell="15"]').waitFor();
  assert.equal(await count(),0,'Opening the game is silent');
  const files = ['original-fah','shotgun-fah','fah-perfect-sync','oh-my-god-meme'];
  for(let i=0;i<files.length;i++) {
    await page.evaluate(value => { Math.random = () => value; }, (i+0.25)/4);
    await arrow(await legal2048());
    await page.waitForFunction(() => window.audioCalls.at(-1)?.accepted && window.audioCalls.at(-1).audio.currentTime > 0);
    const observed = await page.evaluate(() => {
      const call = window.audioCalls.at(-1);
      return {src:call.src,duration:call.audio.duration,count:window.audioCalls.length};
    });
    assert.equal(observed.count,i+1);
    assert.ok(observed.src.endsWith(`/sounds/game/${files[i]}.mp3`));
    assert.ok(Number.isFinite(observed.duration) && observed.duration>0);
  }
  assert.equal(await page.evaluate(() => new Set(window.audioCalls.map(call => call.audio)).size),1,'A single player prevents overlapping sounds');
  console.log('PASS: all four original MP3s decode and play; exactly one random sound per 2048 move');
  await reset();
  assert.equal(await page.evaluate(() => window.audioCalls.at(-1).audio.paused),true);
  await page.evaluate(() => { Math.random = () => 0; }); await reset();
  const before = await count();
  await arrow('up'); assert.equal(await count(),before,'A blocked direction is silent');
  await arrow('left'); await sound().click();
  assert.equal(await sound().getAttribute('aria-pressed'),'false');
  assert.equal(await page.evaluate(() => window.audioCalls.at(-1).audio.paused),true);
  const muted = await count(); await arrow('down'); assert.equal(await count(),muted);
  await page.reload(); await page.locator('[data-cell="15"]').waitFor();
  assert.equal(await sound().getAttribute('aria-pressed'),'false');
  await page.getByRole('link',{name:'Три в ряд',exact:true}).click();
  await page.locator('[data-index="48"]').waitFor();
  assert.equal(await sound().getAttribute('aria-pressed'),'false');
  await sound().click();
  await page.evaluate(() => { Math.random = window.originalRandom; window.audioCalls = []; });
  console.log('PASS: mute stops playback, persists on reload and follows navigation between games');
  for(const style of ['standard','bare','cachemonet']) {
    await page.getByLabel('Стиль страницы:',{exact:true}).selectOption(style);
    await reset();
    const board = await matchBoard();
    let invalid;
    for(let a=0;a<49 && !invalid;a++) for(const b of [a+1,a+7]) if(adjacent(a,b) && !playTurn(board,a,b)){invalid=[a,b];break;}
    const previousCount = await count();
    await pairClick(invalid); assert.equal(await count(),previousCount);
    await pairClick(findMove(board));
    assert.equal(await count(),previousCount+1,'Cascades do not replay the sound');
    assert.equal(parseInt(await page.getByTestId('game-moves').textContent()),29);
  }
  await reset();
  await page.evaluate(() => { window.rejectSound = true; });
  await pairClick(findMove(await matchBoard()));
  assert.equal(parseInt(await page.getByTestId('game-moves').textContent()),29);
  await page.evaluate(() => { window.rejectSound = false; });
  await pairClick(findMove(await matchBoard()));
  await page.getByRole('link',{name:'2048',exact:true}).click();
  await page.locator('[data-cell="15"]').waitFor();
  assert.equal(await page.evaluate(() => window.audioCalls.every(call => call.audio.paused)),true,'Leaving a game stops its audio');
  assert.deepEqual(errors,[]);
  console.log('PASS: match3 sounds in every style, invalid swaps silent, rejected audio does not block moves, navigation stops audio');
} finally { await browser.close(); }

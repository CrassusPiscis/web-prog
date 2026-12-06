// Uses the existing .env account; never modifies students or server data.
import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { findMove, adjacent, playTurn } from '../frontend/src/game/engine.js';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const env = Object.fromEntries((await readFile(new URL('../.env', import.meta.url), 'utf8')).split(/\r?\n/).filter(s => s && !s.startsWith('#') && s.includes('=')).map(s => [s.slice(0,s.indexOf('=')),s.slice(s.indexOf('=')+1)]));
const base = process.env.GAME_URL || 'http://localhost:8080';
const output = new URL('../output/game/', import.meta.url);
await mkdir(output, {recursive:true});
const browser = await chromium.launch({channel:'chrome',headless:true,args:['--no-proxy-server','--host-resolver-rules=MAP localhost 127.0.0.1']});
const errors = [];
try {
  const anonymous = await browser.newContext();
  const anonPage = await anonymous.newPage();
  await anonPage.goto(base+'/game');
  assert.ok(anonPage.url().includes('/login?next='));
  await anonymous.close();
  const context = await browser.newContext({viewport:{width:1440,height:1100},reducedMotion:'reduce'});
  const login = await context.request.post(base+'/api/auth/login',{headers:{Origin:base},data:{username:env.BOOTSTRAP_ADMIN_USERNAME || 'admin',password:env.BOOTSTRAP_ADMIN_PASSWORD}});
  assert.equal(login.status(),200,'Existing account can log in');
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(base+'/game');
  await page.locator('[data-index="48"]').waitFor();
  const tiles = page.locator('[data-tile]');
  const state = () => tiles.evaluateAll(nodes => nodes.map(n => Number(n.dataset.tile)));
  const moves = async () => parseInt(await page.getByTestId('game-moves').textContent());
  const score = async () => Number(await page.getByTestId('game-score').textContent());
  const ready = () => page.getByRole('button',{name:'Показать ход',exact:true}).waitFor({state:'visible'}).then(() => page.waitForFunction(() => document.querySelector('[aria-label="Игровое поле: 7 на 7"]')?.getAttribute('aria-busy') === 'false'));
  assert.equal(await tiles.count(),49);
  assert.equal(await moves(),30);
  assert.equal(await score(),0);
  assert.equal(await tiles.locator('svg image').count(),49);
  await page.evaluate(async () => {
    const portrait = new Image(); portrait.src = '/images/game/cast.png';
    await portrait.decode();
    if (portrait.naturalWidth !== 1000 || portrait.naturalHeight !== 667) throw new Error('Unexpected portrait source size');
  });
  await page.screenshot({path:new URL('desktop.png',output).pathname.replace(/^\/(\w:)/,'$1'),fullPage:true});
  const board = await state();
  let invalid;
  for(let a=0;a<49 && !invalid;a++) for(const b of [a+1,a+7]) if(adjacent(a,b) && !playTurn(board,a,b)){invalid=[a,b];break;}
  assert.ok(invalid);
  for(const i of invalid) await tiles.nth(i).click();
  await ready();
  assert.equal(await moves(),30); assert.equal(await score(),0); assert.deepEqual(await state(),board);
  await tiles.nth(0).focus(); await page.keyboard.press('ArrowRight');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.index),'1');
  await page.keyboard.press('Enter');
  assert.equal(await tiles.nth(1).getAttribute('aria-pressed'),'true');
  await page.keyboard.press('Escape');
  assert.equal(await tiles.nth(1).getAttribute('aria-pressed'),'false');
  console.log('PASS: protected route, loaded portraits, invalid exchange, keyboard');
  await page.getByRole('button',{name:'Показать ход',exact:true}).click();
  assert.equal(await page.locator('[data-tile][class*="hint"]').count(),2);
  for(let turn=0;turn<30;turn++) {
    const pair = findMove(await state()); assert.ok(pair);
    for(const i of pair) await tiles.nth(i).click();
    await ready();
    assert.equal(await moves(),29-turn);
  }
  await page.getByRole('button',{name:'Сыграть ещё',exact:true}).waitFor();
  assert.ok(await score() >= 900);
  const record = Number(await page.getByTestId('game-best').textContent());
  assert.ok(record >= await score());
  assert.equal(await page.getByRole('button',{name:'Показать ход',exact:true}).isDisabled(),true);
  await page.screenshot({path:new URL('finished.png',output).pathname.replace(/^\/(\w:)/,'$1'),fullPage:true});
  await page.getByRole('button',{name:'Сыграть ещё',exact:true}).click();
  assert.equal(await moves(),30); assert.equal(await score(),0);
  await page.reload(); await tiles.nth(48).waitFor();
  assert.equal(Number(await page.getByTestId('game-best').textContent()),record);
  console.log('PASS: 30 moves, scoring/cascades, end of round, restart, persistent record');
  for(const width of [1100,850,390,320]) {
    await page.setViewportSize({width,height:900});
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),`No horizontal overflow at ${width}px`);
  }
  await page.setViewportSize({width:390,height:900});
  await page.screenshot({path:new URL('mobile.png',output).pathname.replace(/^\/(\w:)/,'$1'),fullPage:true});
  const mobilePair = findMove(await state());
  for(const i of mobilePair) await tiles.nth(i).click();
  await ready(); assert.equal(await moves(),29);
  // Restart during an animated turn must cancel all pending updates.
  await page.emulateMedia({reducedMotion:'no-preference'});
  const pair = findMove(await state());
  for(const i of pair) await tiles.nth(i).click();
  await page.getByRole('button',{name:'Новая игра',exact:true}).click();
  await page.waitForTimeout(800);
  assert.equal(await moves(),30); assert.equal(await score(),0);
  assert.deepEqual(errors,[]);
  console.log('PASS: responsive layout, mobile play, restart during animation, no browser errors');
} finally { await browser.close(); }

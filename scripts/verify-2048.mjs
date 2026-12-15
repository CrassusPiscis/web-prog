// Uses the existing .env account. Only local game state is changed.
import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createBoard, playTurn } from '../frontend/src/game/engine2048.js';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const env = Object.fromEntries((await readFile(new URL('../.env', import.meta.url), 'utf8')).split(/\r?\n/).filter(s => s && !s.startsWith('#') && s.includes('=')).map(s => [s.slice(0,s.indexOf('=')),s.slice(s.indexOf('=')+1)]));
const base = process.env.GAME_URL || 'http://localhost:8080';
const output = new URL('../output/game/', import.meta.url);
await mkdir(output,{recursive:true});
const browser = await chromium.launch({channel:'chrome',headless:true,args:['--no-proxy-server','--host-resolver-rules=MAP localhost 127.0.0.1']});
try {
  const anonymous = await browser.newContext();
  const anon = await anonymous.newPage();
  await anon.goto(base+'/2048');
  assert.ok(anon.url().includes('/login?next='));
  await anonymous.close();
  const context = await browser.newContext({viewport:{width:1280,height:950},hasTouch:true,reducedMotion:'reduce'});
  await context.addInitScript(() => { Math.random = () => 0; });
  const login = await context.request.post(base+'/api/auth/login',{headers:{Origin:base},data:{username:env.BOOTSTRAP_ADMIN_USERNAME || 'admin',password:env.BOOTSTRAP_ADMIN_PASSWORD}});
  assert.equal(login.status(),200);
  const page = await context.newPage();
  const errors = []; page.on('pageerror',error => errors.push(error.message));
  await page.goto(base+'/2048');
  const cells = page.locator('[data-cell]');
  await cells.nth(15).waitFor();
  const state = () => cells.evaluateAll(nodes => nodes.map(n => Number(n.dataset.value)));
  let board = createBoard(() => 0), score = 0;
  assert.deepEqual(await state(),board);
  await page.evaluate(async () => { const img = new Image(); img.src='/images/game/memes.png'; await img.decode(); if(img.width !== 246 || img.height !== 328) throw new Error('Wrong meme image dimensions'); });
  async function checkMove(direction, action) {
    const result = playTurn(board,direction,() => 0);
    board=result.board; score+=result.score;
    await action();
    await page.waitForFunction(expected => JSON.stringify([...document.querySelectorAll('[data-cell]')].map(n=>Number(n.dataset.value))) === JSON.stringify(expected),board);
    await page.waitForFunction(() => document.querySelector('[aria-label="Поле 2048, 4 на 4"]')?.getAttribute('aria-busy') === 'false');
    assert.equal(Number(await page.getByTestId('2048-score').textContent()),score);
    return result;
  }
  await checkMove('up',() => page.keyboard.press('ArrowUp'));
  await checkMove('left',() => page.keyboard.press('ArrowLeft'));
  await checkMove('down',() => page.getByRole('button',{name:'Вниз',exact:true}).click());
  await checkMove('right',() => page.keyboard.press('ArrowRight'));
  assert.ok(score > 0);
  await page.screenshot({path:fileURLToPath(new URL('2048-desktop.png',output)),fullPage:true});
  console.log('PASS: protected 2048 route, image, arrow/button moves, merge score and unchanged move');

  await page.setViewportSize({width:390,height:900});
  const field = page.getByRole('group',{name:'Поле 2048, 4 на 4'});
  await field.scrollIntoViewIfNeeded();
  const rect = await field.boundingBox();
  const cdp = await context.newCDPSession(page);
  await checkMove('left',async () => {
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:rect.x+rect.width*.8,y:rect.y+rect.height*.5}]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:rect.x+rect.width*.2,y:rect.y+rect.height*.5}]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  });
  for(const width of [390,320]) {
    await page.setViewportSize({width,height:900});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
  }
  await page.screenshot({path:fileURLToPath(new URL('2048-mobile.png',output)),fullPage:true});
  console.log('PASS: real touch swipe and responsive bare layout');

  // Follow a deterministic sequence to a genuine game-over state through the UI.
  let seed=5, ended=false;
  for(let turn=0;turn<500 && !ended;turn++) {
    seed=(seed*1664525+1013904223)>>>0;
    const direction=['left','up','down','right'][Math.floor(seed/4294967296*4)];
    const key={left:'ArrowLeft',right:'ArrowRight',up:'ArrowUp',down:'ArrowDown'}[direction];
    ended=(await checkMove(direction,() => page.keyboard.press(key))).over;
  }
  assert.equal(ended,true,'Test sequence reaches game over');
  assert.equal(await page.getByRole('button',{name:'Влево',exact:true}).isDisabled(),true);
  await page.getByRole('button',{name:'Сыграть ещё',exact:true}).waitFor();
  const record=Number(await page.getByTestId('2048-best').textContent());
  assert.ok(record >= score);
  await page.keyboard.press('ArrowLeft'); assert.deepEqual(await state(),board);
  await page.getByRole('button',{name:'Сыграть ещё',exact:true}).click();
  assert.deepEqual(await state(),createBoard(() => 0));
  assert.equal(Number(await page.getByTestId('2048-score').textContent()),0);
  await page.reload(); await cells.nth(15).waitFor();
  assert.equal(Number(await page.getByTestId('2048-best').textContent()),record);
  console.log('PASS: complete game, disabled moves at game over, restart and persistent record');

  await page.getByRole('link',{name:'Три в ряд',exact:true}).click();
  await page.locator('[data-index="48"]').waitFor();
  await page.getByLabel('Стиль страницы:',{exact:true}).selectOption('bare');
  assert.equal(await page.locator('.brand-photo').isVisible(),false);
  await page.getByRole('link',{name:'Студенты',exact:true}).click();
  await page.locator('.brand-photo').waitFor();
  assert.deepEqual(errors,[]);
  console.log('PASS: navigation between games and main site, no browser errors');
} finally { await browser.close(); }

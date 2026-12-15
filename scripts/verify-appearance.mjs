import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { findMove } from '../frontend/src/game/engine.js';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const env = Object.fromEntries((await readFile(new URL('../.env', import.meta.url), 'utf8')).split(/\r?\n/).filter(s=>s && !s.startsWith('#') && s.includes('=')).map(s=>[s.slice(0,s.indexOf('=')),s.slice(s.indexOf('=')+1)]));
const base=process.env.GAME_URL || 'http://localhost:8080';
const output=new URL('../output/appearance/',import.meta.url); await mkdir(output,{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--no-proxy-server','--host-resolver-rules=MAP localhost 127.0.0.1']});
const errors=[];
const follow=page=>page.on('pageerror',e=>errors.push(e.message));
const selector=page=>page.getByLabel('Стиль страницы:',{exact:true});
const mode=page=>page.locator('[data-appearance]').getAttribute('data-appearance');
async function ready(page){ await page.locator('[data-appearance-ready="true"]').waitFor(); }
async function choose(page,value){await selector(page).selectOption(value);assert.equal(await mode(page),value);}
async function snap(page,name){await page.screenshot({path:fileURLToPath(new URL(name+'.png',output)),fullPage:true});}
try {
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  const page=await context.newPage(); follow(page);
  await page.goto(base+'/login'); await ready(page);
  await page.locator('input[name="username"]').fill('theme-draft');
  for(const style of ['bare','cachemonet','standard']) {
    await choose(page,style);
    assert.equal(await page.locator('input[name="username"]').inputValue(),'theme-draft');
  }
  const response=await context.request.post(base+'/api/auth/login',{headers:{Origin:base},data:{username:env.BOOTSTRAP_ADMIN_USERNAME || 'admin',password:env.BOOTSTRAP_ADMIN_PASSWORD}});
  assert.equal(response.status(),200);
  await page.goto(base+'/game'); await page.locator('[data-index="48"]').waitFor();
  await ready(page);
  const tiles=page.locator('[data-tile]');
  const board=await tiles.evaluateAll(nodes=>nodes.map(n=>Number(n.dataset.tile)));
  for(const i of findMove(board)) await tiles.nth(i).click();
  await page.waitForFunction(()=>document.querySelector('[aria-busy]')?.getAttribute('aria-busy')==='false');
  const savedBoard=await tiles.evaluateAll(nodes=>nodes.map(n=>Number(n.dataset.tile)));
  const score=await page.getByTestId('game-score').textContent();
  for(const style of ['standard','bare','cachemonet']) {
    await choose(page,style);
    assert.equal(await page.getByTestId('game-score').textContent(),score);
    assert.deepEqual(await tiles.evaluateAll(nodes=>nodes.map(n=>Number(n.dataset.tile))),savedBoard);
    if(style==='cachemonet') {
      await page.waitForFunction(()=>[...document.querySelectorAll('.cache-stickers img')].length===12 && [...document.querySelectorAll('.cache-stickers img')].every(i=>i.complete && i.naturalWidth));
      assert.equal(await page.locator('.cache-panel').count(),4);
    }
    await snap(page,'game-'+style);
  }
  await page.getByRole('button',{name:'Отключить GIF',exact:true}).click();
  assert.equal(await page.locator('.cache-stickers img').count(),0);
  assert.ok(await page.locator('.cache-panel').evaluateAll(nodes=>nodes.every(n=>getComputedStyle(n).backgroundImage==='none')));
  await page.getByRole('button',{name:'Включить GIF',exact:true}).click();
  await page.reload(); await ready(page); assert.equal(await mode(page),'cachemonet');
  console.log('PASS: all themes, live form/game state, local GIFs and pause, reload persistence');

  const second=await context.newPage(); follow(second);
  await second.goto(base+'/game'); await ready(second);
  assert.equal(await mode(second),'standard');
  await choose(second,'bare'); assert.equal(await mode(page),'cachemonet');
  await page.goto(base+'/profile'); await ready(page); assert.equal(await mode(page),'standard');
  await choose(page,'bare');
  await page.goto(base+'/game'); await ready(page); assert.equal(await mode(page),'cachemonet');
  await page.goto(base+'/profile'); await ready(page); assert.equal(await mode(page),'bare');
  console.log('PASS: independent styles per page and browser tab');

  for(const path of ['/students','/profile','/2048','/login','/register','/forbidden']) {
    await page.goto(base+path); await ready(page);
    for(const style of ['standard','bare','cachemonet']) {
      await choose(page,style);
      for(const width of [1440,390,320]) {
        await page.setViewportSize({width,height:1000});
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),`${path} ${style} overflows at ${width}`);
      }
    }
  }
  await page.goto(base+'/students'); await ready(page); await page.setViewportSize({width:1440,height:1000});
  await choose(page,'cachemonet'); await snap(page,'students-cachemonet');
  await page.setViewportSize({width:390,height:900}); await snap(page,'students-mobile');
  await page.goto(base+'/2048'); await ready(page);
  await page.locator('[data-cell="15"]').waitFor();
  for(const style of ['standard','bare','cachemonet']) {
    await choose(page,style);
    const previous=await page.locator('[data-cell]').evaluateAll(nodes=>nodes.map(n=>n.dataset.value));
    await page.getByRole('button',{name:'Влево',exact:true}).click();
    await page.getByRole('button',{name:'Вниз',exact:true}).click();
    assert.notDeepEqual(await page.locator('[data-cell]').evaluateAll(nodes=>nodes.map(n=>n.dataset.value)),previous);
  }
  console.log('PASS: page coverage, desktop/mobile layouts and interactive 2048 in every style');
  const reduced=await browser.newContext({reducedMotion:'reduce'});
  const reducedPage=await reduced.newPage(); follow(reducedPage);
  await reducedPage.goto(base+'/login'); await ready(reducedPage); await choose(reducedPage,'cachemonet');
  assert.equal(await reducedPage.locator('.cache-stickers img').count(),0);
  assert.equal(await reducedPage.getByRole('button',{name:'Включить GIF',exact:true}).isVisible(),true);
  const noStorage=await browser.newContext();
  await noStorage.addInitScript(()=>Object.defineProperty(window,'sessionStorage',{get(){throw new DOMException('Denied','SecurityError');}}));
  const blockedPage=await noStorage.newPage(); follow(blockedPage);
  await blockedPage.goto(base+'/login'); await ready(blockedPage); await choose(blockedPage,'bare');
  assert.deepEqual(errors,[]);
  console.log('PASS: reduced motion and blocked storage without browser errors');
} finally { await browser.close(); }

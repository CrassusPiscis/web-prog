// Real local MP3 playback; external network requests are blocked throughout.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const env=Object.fromEntries((await readFile(new URL('../.env',import.meta.url),'utf8')).split(/\r?\n/).filter(s=>s&&!s.startsWith('#')&&s.includes('=')).map(s=>[s.slice(0,s.indexOf('=')),s.slice(s.indexOf('=')+1)]));
const base=process.env.GAME_URL||'http://localhost:8080';
const source='/sounds/music/magic-mamaliga.mp3';
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--no-proxy-server','--host-resolver-rules=MAP localhost 127.0.0.1']});
try {
 const context=await browser.newContext({viewport:{width:1280,height:1000}});
 const external=[];
 await context.route('**/*',route=>{
  if(new URL(route.request().url()).origin!==base){external.push(route.request().url());return route.abort();}
  return route.continue();
 });
 const login=await context.request.post(base+'/api/auth/login',{headers:{Origin:base},data:{username:env.BOOTSTRAP_ADMIN_USERNAME||'admin',password:env.BOOTSTRAP_ADMIN_PASSWORD}});
 assert.equal(login.status(),200);
 const range=await context.request.get(base+source,{headers:{Range:'bytes=0-1023'}});
 assert.equal(range.status(),206,'The local MP3 supports seeking with byte ranges');
 const page=await context.newPage();
 const errors=[];page.on('pageerror',error=>errors.push(error.message));
 let downloads=0;page.on('request',request=>{if(request.url().endsWith(source)) downloads++;});
 const music=page.locator('[data-game-music]');
 const audio=music.locator('audio');
 const slider=page.getByRole('slider',{name:'Громкость музыки',exact:true});
 const start=()=>music.getByRole('button',{name:'Включить музыку',exact:true}).click();
 const waitPlaying=()=>page.waitForFunction(()=>{const a=document.querySelector('[data-game-music] audio');return a&&!a.paused&&a.currentTime>0&&a.readyState>=2;});
 await page.goto(base+'/game');await slider.waitFor();
 assert.equal(await slider.inputValue(),'25');
 assert.equal(downloads,0,'The track is not downloaded before the user starts it');
 assert.equal(await music.locator('iframe,a').count(),0,'No video or outbound link');
 await start();await waitPlaying();
 const initial=await audio.evaluate(a=>({src:a.currentSrc,duration:a.duration,volume:a.volume,loop:a.loop}));
 assert.equal(initial.src,base+source);assert.ok(initial.duration>0);assert.equal(initial.volume,0.25);assert.equal(initial.loop,true);
 await music.getByRole('button',{name:'Пауза',exact:true}).click();
 assert.equal(await audio.evaluate(a=>a.paused),true);
 await start();await waitPlaying();
 await slider.focus();await slider.press('End');assert.equal(await audio.evaluate(a=>a.volume),1);
 await slider.press('Home');assert.equal(await audio.evaluate(a=>a.volume),0);
 await slider.press('ArrowRight');assert.equal(await audio.evaluate(a=>a.volume),0.01);
 await audio.evaluate(a=>{a.currentTime=a.duration-0.15;});
 await page.waitForFunction(()=>{const a=document.querySelector('[data-game-music] audio');return a.currentTime<5&&!a.paused;});
 console.log('PASS: local MP3 plays with external requests blocked; pause/resume, volume and actual end-of-track looping');

 await audio.evaluate(a=>{window.musicAudio=a;});
 await page.getByRole('link',{name:'2048',exact:true}).click();await page.locator('[data-cell="15"]').waitFor();
 assert.equal(await audio.evaluate(a=>a===window.musicAudio),true);await waitPlaying();
 const board=await page.locator('[data-cell]').evaluateAll(nodes=>nodes.map(node=>node.dataset.value));
 await slider.focus();await slider.press('ArrowRight');
 assert.deepEqual(await page.locator('[data-cell]').evaluateAll(nodes=>nodes.map(node=>node.dataset.value)),board);
 await page.getByRole('button',{name:'Звук: вкл',exact:true}).click();await waitPlaying();
 for(const style of ['standard','bare','cachemonet']) {
  await page.getByLabel('Стиль страницы:',{exact:true}).selectOption(style);
  for(const width of [1280,390,320]) {
   await page.setViewportSize({width,height:1000});
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`No overflow: ${style}, ${width}`);
   assert.ok(await slider.isVisible());
  }
 }
 console.log('PASS: same audio across game navigation, independent move sounds, keyboard-safe slider, all styles and mobile widths');

 await page.getByRole('link',{name:'Студенты',exact:true}).click();await page.waitForURL('**/students');
 await page.waitForFunction(()=>window.musicAudio.paused&&!window.musicAudio.hasAttribute('src'));
 assert.equal(await music.count(),0);
 await page.getByRole('link',{name:'2048',exact:true}).click();await slider.waitFor();
 assert.equal(await audio.evaluate(a=>a.paused&&a.currentTime===0),true);
 await page.reload();await slider.waitFor();assert.equal(await slider.inputValue(),'2');
 await page.route('**'+source,route=>route.abort());
 await start();await music.getByRole('status').waitFor();
 await page.unroute('**'+source);await start();await waitPlaying();
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 console.log('PASS: leaving games stops audio, saved volume on reload, failed MP3 request recovers, no external requests or browser errors');
}finally{await browser.close();}

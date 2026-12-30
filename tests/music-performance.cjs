// Read-only before/after measurements against the same MP3 and library.
// No filenames, track bytes, account data or directory listings enter the report.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const {chromium} = require(process.env.PIAMP_PLAYWRIGHT || 'playwright');
const urls = process.argv.slice(2);
if (!urls.length) throw Error('Pass baseline URL and candidate URL (or one URL).');
const duration = Number(process.env.PIAMP_SAMPLE_MS || 6000);
const rounds = Number(process.env.PIAMP_ROUNDS || 3);
const throttle = Number(process.env.PIAMP_CPU_RATE || 4);
const screen = process.env.PIAMP_SCREEN || "Singles";
function stats(xs) {
  const a = [...xs].sort((x,y)=>x-y);
  return {n:a.length, median:a[Math.floor(a.length/2)] || 0, p95:a[Math.min(a.length-1,Math.floor(a.length*.95))] || 0, max:a.at(-1) || 0};
}
(async()=>{
  const browser = await chromium.launch({headless:true, ...(process.env.PIAMP_CHROMIUM ? {executablePath:process.env.PIAMP_CHROMIUM} : {})});
  const results=[];
  try {
    let common;
    for(let round=0;round<rounds;round++) for(const base of (round%2 ? [...urls].reverse():urls)) {
      const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true});
      const cdp=await page.context().newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate',{rate:throttle});
      await page.addInitScript(()=>{
        const q=window.piampBench={draws:[],costs:[],events:[],longTasks:[],sources:0};
        if (window.PerformanceObserver) new PerformanceObserver(list => {for(const e of list.getEntries())q.longTasks.push(e.duration)}).observe({type:'longtask',buffered:false});
        const raf=window.requestAnimationFrame;
        window.requestAnimationFrame=function(fn){return raf.call(window,function(t){const n=q.draws.length,begin=performance.now();fn(t);if(fn.name==='draw'&&q.draws.length>n)q.costs.push(performance.now()-begin);});};
        const AC=window.AudioContext||window.webkitAudioContext;
        if(AC){const create=AC.prototype.createAnalyser;AC.prototype.createAnalyser=function(){const a=create.call(this),get=a.getByteFrequencyData;a.getByteFrequencyData=function(b){q.draws.push(performance.now());return get.call(this,b)};return a};const source=AC.prototype.createMediaElementSource;AC.prototype.createMediaElementSource=function(...a){q.sources++;return source.apply(this,a)}}
        const play=HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play=function(...a){q.events.push(['play-call',performance.now()]);return play.apply(this,a)};
        document.addEventListener('pointerdown',()=>q.events.push(['pointer',performance.now()]),true);
        document.addEventListener('DOMContentLoaded',()=>{const a=document.querySelector('audio');for(const name of ['playing','waiting','seeking','seeked','timeupdate'])a.addEventListener(name,()=>q.events.push([name,performance.now(),a.currentTime]));});
      });
      await page.goto(base);
      await page.locator('.folder-card').first().waitFor();
      const library=await page.evaluate(async()=>await(await fetch('/api/library?path=Singles')).json());
      if(!common)common=library.entries.find(e=>e.kind==='track'&&e.extension==='mp3');
      assert.ok(common&&library.entries.some(e=>e.path===common.path));
      await page.locator('[data-path="Singles"].nav-item').click();
      await page.locator('.track-title').first().waitFor();
      if (!await page.locator('#search').isVisible()) await page.locator('#open-search').click();
      await page.locator('#search').fill(common.name);
      await page.evaluate(()=>window.piampBench.events=[]);
      await page.locator('.track-title').first().click();
      await page.waitForFunction(()=>{const a=document.querySelector('audio');return !a.paused&&a.currentTime>.3&&a.duration>20});
      const startup=await page.evaluate(()=>{const e=window.piampBench.events,t=n=>e.find(x=>x[0]===n&&(n!=='timeupdate'||x[2]>.01))?.[1];return {tapToPlayCallMs:t('play-call')-t('pointer'),tapToPlayingMs:t('playing')-t('pointer'),tapToProgressMs:t('timeupdate')-t('pointer')}});
      await page.locator('#search').fill('');
      let albumEntries = null, gridReadyMs = null;
      if(screen === 'Albums') {
        const albums = await page.evaluate(async()=>await(await fetch('/api/library?path=Albums')).json());
        albumEntries = albums.entries.filter(e=>e.kind==='folder').length;
        await page.evaluate(()=>window.piampBench.events=[]);
        await page.locator('[data-path="Albums"].nav-item').click();
        await page.locator('.folder-card').first().waitFor();
        gridReadyMs = await page.evaluate(()=>performance.now()-window.piampBench.events.find(e=>e[0]==='pointer')[1]);
      }
      const sections={};
      for(const phase of ['playingIdle','playingScroll','pausedScroll']){
        if(phase==='pausedScroll')await page.locator('audio').evaluate(a=>a.pause());
        const sample=await page.evaluate(async({phase,duration})=>{
          const q=window.piampBench;q.draws=[];q.costs=[];q.longTasks=[];
          const content=document.querySelector('#content'),gaps=[],lateness=[];let last=performance.now(),begin=last;
          await new Promise(resolve=>{function probe(now){gaps.push(now-last);lateness.push(performance.now()-now);last=now;if(phase!=='playingIdle'){const max=Math.max(0,content.scrollHeight-content.clientHeight),travel=(now-begin)*3;content.scrollTop=max?max-Math.abs((travel%(max*2))-max):0;}if(now-begin<duration)requestAnimationFrame(probe);else resolve();}requestAnimationFrame(probe)});
          return {elapsed:performance.now()-begin,gaps,lateness,longTasks:[...q.longTasks],draws:[...q.draws],costs:[...q.costs],rows:content.querySelectorAll('.track-row').length,cards:content.querySelectorAll('.folder-card').length,paused:document.querySelector('audio').paused};
        },{phase,duration});
        const drawGaps=sample.draws.slice(1).map((t,i)=>t-sample.draws[i]);
        sections[phase]={rafFps:sample.gaps.length/sample.elapsed*1000,rafGapMs:stats(sample.gaps),visualizerFps:sample.draws.length/sample.elapsed*1000,visualizerGapMs:stats(drawGaps),visualizerJsMs:stats(sample.costs),mountedRows:sample.rows,mountedCards:sample.cards,rafCallbackLatenessMs:stats(sample.lateness),longTasks:stats(sample.longTasks),visualizerJsTotalMs:sample.costs.reduce((a,b)=>a+b,0)};
      }
      if(screen==='Albums'){await page.locator('[data-path="Singles"].nav-item').click();await page.locator('.track-title').first().waitFor();}
      if (!await page.locator('#search').isVisible()) await page.locator('#open-search').click();
      await page.locator('#search').fill(common.name);
      await page.locator('#play-toggle').click();
      await page.waitForFunction(()=>!document.querySelector('audio').paused);
      // Studio's mobile library has no seek-bar spectrum. Exercise recovery in Now playing.
      if (await page.locator('#expand').isVisible()) await page.locator('#expand').click();
      const seeks=[];
      for(const percent of [60,20,80]){
        const seek=await page.evaluate(async(percent)=>{
          const a=document.querySelector('audio'),q=window.piampBench,target=a.duration*percent/100; q.draws=[];
          const started=performance.now();let seeked;
          const done=new Promise(resolve=>a.addEventListener('seeked',()=>{seeked=performance.now();resolve()},{once:true}));
          const slider=document.querySelector('#seek');slider.value=percent;slider.dispatchEvent(new Event('input'));slider.dispatchEvent(new Event('change'));
          await Promise.race([done,new Promise((_,reject)=>setTimeout(()=>reject(Error('seek timeout')),15000))]);
          await new Promise((resolve,reject)=>{const end=performance.now()+15000;function wait(){if(!a.paused&&a.currentTime>target+.025&&q.draws.length)resolve();else if(performance.now()>end)reject(Error('recovery timeout'));else requestAnimationFrame(wait)}requestAnimationFrame(wait)});
          return {seekedMs:seeked-started,progressAndVisualizerMs:performance.now()-started,firstVisualizerMs:q.draws[0]-started};
        },percent);seeks.push(seek);
      }
      assert.equal(await page.evaluate(()=>window.piampBench.sources),1);
      const result={variant:urls.indexOf(base)===0&&urls.length>1?'before':'after',round,screen,cpuSlowdown:throttle,libraryEntries:library.entries.length,albumEntries,gridReadyMs,startup,sections,seeks};results.push(result);console.log(JSON.stringify(result));
      await page.close();
    }
    const report={browser:browser.version(),viewport:{width:390,height:844,dpr:2},sampleMs:duration,cpuSlowdown:throttle,screen,rounds,results};
    if(process.env.PIAMP_REPORT)fs.writeFileSync(process.env.PIAMP_REPORT,JSON.stringify(report,null,2));
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const http=require('node:http');
const {gzipSync}=require('node:zlib');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const base=process.argv[2];
if(!base)throw Error('Pass an artifacts directory containing baseline/ and preview/');
const entry='p100-sup-12-feeding-frenzy-ii';
const requests=[];
let fail=false, delay=0;
const srv=http.createServer(async(req,res)=>{
 const u=new URL(req.url,'http://127.0.0.1'), rel=u.pathname.endsWith('/') ? u.pathname+'index.html':u.pathname;
 const item=path.resolve(base,'.'+rel);
 if(!item.startsWith(path.resolve(base)+path.sep)){res.writeHead(403).end();return;}
 const ledger=u.pathname.includes('/static-deferred/');
 if(ledger){
  requests.push(u.pathname);
  if(delay)await new Promise(r=>setTimeout(r,delay));
  if(fail){res.writeHead(503).end();return;}
 }
 try{
  const raw=await fs.readFile(item);
  const mime={'.html':'text/html; charset=utf-8','.json':'application/json','.webp':'image/webp','.png':'image/png','.js':'text/javascript'};
  const compress=/\bgzip\b/.test(req.headers['accept-encoding']||'') && /\.(html|json|js|css)$/.test(item);
  const body=compress?gzipSync(raw):raw;
  res.writeHead(200,{'Content-Type':mime[path.extname(item)]||'application/octet-stream',
   'Cache-Control':'no-store','Content-Length':body.length,...(compress?{'Content-Encoding':'gzip'}:{})}).end(body);
 }catch(e){res.writeHead(e.code==='ENOENT'?404:500).end();}
});
async function main(){
 await new Promise(resolve=>srv.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+srv.address().port;
 const browser=await chromium.launch({headless:true}), results=[];
 const preview=origin+'/preview/', baseline=origin+'/baseline/';
 const open=async width=>{
  const context=await browser.newContext({viewport:{width,height:800},isMobile:true,hasTouch:true,deviceScaleFactor:1});
  await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  const page=await context.newPage();
  page.setDefaultTimeout(8000);
  return {context,page};
 };
 async function test(name,fn){
  try{results.push({name,pass:true,data:await fn()});}catch(e){results.push({name,pass:false,error:String(e)});}
 }
 const visibleView=(page,id)=>page.locator('#page-'+id+'.active').waitFor({state:'visible'});
 try{
  for(const width of [320,390])await test('Home parity, no ledger on start/classes/analytics at '+width+'px',async()=>{
   const {context,page}=await open(width);
   try{
    const home=async url=>{
     await page.goto(url);await visibleView(page,'overview');
     return page.evaluate(()=>({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,
      status:document.querySelector('#home-patch-status').innerText,
      highlights:document.querySelector('.cheat-grid').innerText,
      counts:[...document.querySelectorAll('.kpi-val')].map(e=>e.innerText),
      anchors:[...document.querySelectorAll('.cheat-grid a')].map(e=>e.getAttribute('href'))}));
    };
    const reference=await home(baseline), start=requests.length;
    const candidate=await home(preview);
    assert.deepEqual(candidate,reference);
    assert.equal(candidate.width,width);
    assert.equal(candidate.scrollWidth,width);
    await page.goto(preview+'#page=classes');await visibleView(page,'classes');
    await page.goto(preview+'#page=analytics');await visibleView(page,'analytics');
    await page.goto(preview+'#unknown-bogus-entity');await visibleView(page,'overview');
    assert.equal(requests.length,start);
    return {width:candidate.width,scrollWidth:candidate.scrollWidth,ledgerRequests:requests.length-start};
   }finally{await context.close();}
  });
  await test('Direct gem, watchlist persistence, and no repeat ledger request',async()=>{
   const {context,page}=await open(390);const start=requests.length;
   try{
    await page.goto(preview+'#'+entry);await visibleView(page,'p100');
    const drawer=page.locator('[data-gem-id="'+entry+'"]');
    await drawer.locator('summary').waitFor({state:'visible'});
    const detail=page.getByRole('button',{name:'Details for Feeding Frenzy II',exact:true});
    assert.equal(await detail.getAttribute('aria-expanded'),'true');
    const watch=page.locator('[data-watch-entry="'+entry+'"]');
    await watch.click();
    const saved=await page.evaluate(()=>localStorage.getItem('emp1241-poe2-watchlist-v1'));
    assert.ok(saved.includes(entry));
    assert.equal(requests.length,start+1);
    await page.evaluate(()=>location.hash='#watchlist');await page.locator('#build-watchlist[open]').waitFor({state:'visible'});
    assert.equal(await page.evaluate(()=>localStorage.getItem('emp1241-poe2-watchlist-v1')),saved);
    await page.evaluate(()=>location.hash='#page=search-roadmap');await visibleView(page,'search-roadmap');
    await page.evaluate(()=>location.hash='#page=archive');await visibleView(page,'archive');
    assert.equal(requests.length,start+1);
    return {ledgerRequests:requests.length-start,watchlistPreserved:true,searchAndArchive:true};
   }finally{await context.close();}
  });
  await test('Delayed navigation can be cancelled; 503 retries the exact route',async()=>{
   const {context,page}=await open(320);
   try{
    delay=700;
    await page.goto(preview);await visibleView(page,'overview');
    const start=requests.length;
    await page.evaluate(()=>location.hash='#page=archive');
    await page.getByText('Loading patch data…',{exact:true}).waitFor({state:'visible'});
    await page.evaluate(()=>location.hash='#page=classes');
    await visibleView(page,'classes');
    await page.waitForResponse(r=>r.url().includes('/static-deferred/'));
    await visibleView(page,'classes');
    assert.equal(requests.length,start+1);
    delay=0;fail=true;
    const target=await context.newPage();
    await target.goto(preview+'#'+entry);
    const retry=target.getByRole('button',{name:'Retry loading patch data'});
    await retry.waitFor({state:'visible'});
    assert.equal(new URL(target.url()).hash,'#'+entry);
    fail=false;
    await retry.press('Enter');await visibleView(target,'p100');
    await target.locator('[data-gem-id="'+entry+'"] summary').waitFor({state:'visible'});
    assert.equal(new URL(target.url()).hash,'#'+entry);
    assert.equal(requests.length,start+3);
    return {cancelledRoute:'archive',stayedOn:'classes',retryRoute:entry};
   }finally{delay=0;fail=false;await context.close();}
  });
  if(process.env.KOC_PROFILE==='1')await test('Cold 390 px profile: initial home versus direct gem',async()=>{
   const raw={home:{baseline:[],preview:[]},deepGem:{baseline:[],preview:[]}};
   for(const mode of Object.keys(raw))for(let i=0;i<3;i++){
    for(const [kind,baseUrl] of i%2 ? [['preview',preview],['baseline',baseline]] : [['baseline',baseline],['preview',preview]]){
     const {context,page}=await open(390);
     try{
      const cdp=await context.newCDPSession(page);
      await cdp.send('Network.enable');
      await cdp.send('Network.setCacheDisabled',{cacheDisabled:true});
      await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:150,downloadThroughput:200000,uploadThroughput:93750,connectionType:'cellular3g'});
      await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
      const start=performance.now();
      await page.goto(baseUrl+(mode==='deepGem'?'#'+entry:''),{waitUntil:'domcontentloaded'});
      if(mode==='deepGem')await page.locator('[data-gem-id="'+entry+'"] summary').waitFor({state:'visible'});
      else await page.getByRole('link',{name:/Latest note amendments/}).waitFor({state:'visible'});
      const elapsed=performance.now()-start;
      const details=await page.evaluate(()=>{
       const n=performance.getEntriesByType('navigation')[0];
       return {encodedHTML:n.encodedBodySize,domContentLoaded:Math.round(n.domContentLoadedEventEnd),encodedLedger:performance.getEntriesByType('resource').find(x=>x.name.includes('/static-deferred/'))?.encodedBodySize||0};
      });
      raw[mode][kind].push({...details,readyMs:Math.round(elapsed)});
     }finally{await context.close();}
    }
   }
   const median=v=>v.map(x=>x.readyMs).sort((a,b)=>a-b)[1];
   return {emulation:{width:390,latencyMs:150,downloadBytesPerSec:200000,cpuSlowdown:4,samples:3},raw,
    medianReadyMs:Object.fromEntries(Object.entries(raw).map(([mode,types])=>[mode,{baseline:median(types.baseline),preview:median(types.preview)}]))};
  });
 }finally{await browser.close();}
 console.log(JSON.stringify({results},null,2));if(results.some(r=>!r.pass))process.exitCode=1;
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>srv.close());

const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const http=require('node:http');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE);
const base='/tmp/koc-qa-artifacts';
const entry='p100-sup-12-feeding-frenzy-ii', guide='/docs/poe2/';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let generation='A', transient=false;
const requests=[];
const server=http.createServer(async(req,res)=>{
 const filename=new URL(req.url,'http://127.0.0.1').pathname;
 const root=path.join(base,generation);
 const rel=filename==='/'?guide:filename;
 const file=path.resolve(root,'.'+(rel.endsWith('/')?rel+'index.html':rel));
 if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return;}
 const isShard=filename.includes('/gem-profile-assets/');
 requests.push({generation,filename,isShard});
 if(isShard&&transient){res.writeHead(503).end();return;}
 try{
  const bytes=await fs.readFile(file);
  if(isShard)assert.ok(filename.includes(createHash('sha256').update(bytes).digest('hex')));
  const mime={'.html':'text/html; charset=utf-8','.json':'application/json','.css':'text/css','.js':'text/javascript','.webp':'image/webp','.png':'image/png'};
  res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'}).end(bytes);
 }catch(e){res.writeHead(e.code==='ENOENT'?404:500).end();}
});
async function main(){
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({headless:true});
 const results=[];
 async function test(name,fn){try{results.push({name,result:'PASS',details:await fn()});}catch(e){results.push({name,result:'FAIL',error:String(e)});}}
 const make=async options=>{
  const context=await browser.newContext(options);
  await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  return context;
 };
 const go=async page=>{await page.goto(origin+guide+'#'+entry);await page.locator('[data-gem-id="'+entry+'"] summary').waitFor({state:'visible'});};
 const drawer=page=>page.locator('[data-gem-id="'+entry+'"]');
 const toggle=page=>drawer(page).locator('summary');
 const values=page=>drawer(page).getByRole('rowheader',{name:/Minion damage dealt/});
 const count=()=>requests.filter(x=>x.isShard).length;
 try{
 await test('A → B stale recovery, same entry, storage preserved, zero requests before open',async()=>{
  generation='A';const ctx=await make({});const page=await ctx.newPage();const start=count();await go(page);
  await page.locator('[data-watch-entry="'+entry+'"]').click();const before=await page.evaluate(()=>localStorage.getItem('emp1241-poe2-watchlist-v1'));assert.ok(before?.includes(entry));assert.equal(count(),start);
  generation='B';await toggle(page).click();const refresh=drawer(page).getByRole('button',{name:'Refresh guide'});
  await refresh.waitFor({state:'visible'});assert.equal(count(),start+1);assert.equal(await values(page).count(),0);
  await toggle(page).click();await toggle(page).click();await refresh.waitFor({state:'visible'});assert.equal(count(),start+1);
  await refresh.click();await page.waitForURL(origin+guide+'#'+entry);await drawer(page).locator('summary').waitFor({state:'visible'});assert.equal(await page.evaluate(()=>localStorage.getItem('emp1241-poe2-watchlist-v1')),before);
  await toggle(page).click();await values(page).waitFor({state:'visible'});assert.equal(count(),start+2);
  await ctx.close();return {profileRequests:count()-start};
 });
 await test('B → A rollback and ordinary 503 retry',async()=>{
  generation='B';const ctx=await make({});const old=await ctx.newPage();await go(old);
  generation='A';await toggle(old).click();await drawer(old).getByRole('button',{name:'Refresh guide'}).waitFor({state:'visible'});
  assert.equal(await values(old).count(),0);
  const fresh=await ctx.newPage();await go(fresh);const start=count();transient=true;await toggle(fresh).click();
  const retry=drawer(fresh).getByRole('button',{name:'Try again'});
  await retry.waitFor({state:'visible'});transient=false;await retry.click();await values(fresh).waitFor({state:'visible'});
  assert.equal(count(),start+2);await ctx.close();return {profileRequests:count()-start};
 });
 for(const width of [320,390])await test('phone '+width+'px',async()=>{
  generation='A';const ctx=await make({viewport:{width,height:800},isMobile:true,hasTouch:true,deviceScaleFactor:1});const page=await ctx.newPage();
  const widths=()=>page.evaluate(()=>({inner:innerWidth,scroll:document.documentElement.scrollWidth}));
  await page.goto(origin+guide);const home=await widths();
  await page.getByRole('link',{name:/Latest note amendments/}).click();await page.waitForURL(origin+guide+'#updates=1.0.0');
  const header=page.locator('[id="note-revisions-1.0.0"] summary');await header.waitFor({state:'visible'});
  let gap; await sleep(700);gap=await header.evaluate(el=>el.getBoundingClientRect().top-document.querySelector('.mobile-bar').getBoundingClientRect().bottom);
  const amendments=await widths();
  await go(page);const button=page.getByRole('button',{name:'Details for Feeding Frenzy II',exact:true});assert.equal(await button.getAttribute('aria-expanded'),'true');
  await button.press('Space');assert.equal(await button.getAttribute('aria-expanded'),'false');await button.press('Enter');assert.equal(await button.getAttribute('aria-expanded'),'true');
  await toggle(page).press('Enter');await values(page).waitFor({state:'visible'});
  const gem=await widths(),table=await drawer(page).getByRole('region',{name:'Scrollable gem stat comparison'}).evaluate(el=>({client:el.clientWidth,scroll:el.scrollWidth,left:el.getBoundingClientRect().left,right:el.getBoundingClientRect().right}));
  const evidence={home,amendments,gem,gap,table};console.log(JSON.stringify({width,evidence}));await ctx.close();
  assert.equal(home.inner,width);
  for(const x of [home,amendments,gem])assert.ok(x.scroll<=width+1,JSON.stringify(evidence));
  assert.ok(gap>=-1,JSON.stringify(evidence));assert.ok(table.left>=-1&&table.right<=width+1,JSON.stringify(evidence));
  return evidence;
 });

 for(const width of [320,390])await test('keyboard focus at '+width+'px',async()=>{
  generation='A';
  const ctx=await make({viewport:{width,height:800},isMobile:true,hasTouch:true,deviceScaleFactor:1});
  try{
   const page=await ctx.newPage();
   const observe=()=>page.evaluate(()=>({tag:document.activeElement.tagName,id:document.activeElement.id,page:document.activeElement.dataset.page,summary:document.activeElement.closest('details')?.id,outline:getComputedStyle(document.activeElement).outlineStyle}));
   await page.goto(origin+guide);
   await page.getByRole('link',{name:/Latest note amendments/}).press('Enter');
   const header=page.locator('[id="note-revisions-1.0.0"] summary');
   await header.waitFor({state:'visible'});
   const amendments=await observe();
   await page.keyboard.press('Tab');
   const amendmentNext=await observe();
   await page.goto(origin+guide);
   const pages=page.locator('#mobile-pages-toggle');
   await pages.press('Enter');
   assert.equal(await pages.getAttribute('aria-expanded'),'true');
   await page.waitForFunction(()=>document.activeElement.matches('#sidebar button[data-page="overview"]'),null,{timeout:2000}).catch(()=>{});
   const opened=await observe();
   if(opened.page!=='overview')console.log(JSON.stringify({drawerDiagnostic:await page.evaluate(()=>{
    const sidebar=document.getElementById('sidebar'), toggle=document.getElementById('mobile-pages-toggle'), target=sidebar.querySelector('.nav-link.active')||sidebar.querySelector('.nav-link');
    const before={sidebarClass:sidebar.className,sidebarVisibility:getComputedStyle(sidebar).visibility,targetVisibility:getComputedStyle(target).visibility,targetPage:target.dataset.page,targetDisabled:target.disabled,toggleRects:toggle.getClientRects().length,focusBefore:document.activeElement.outerHTML.slice(0,175),targetRect:target.getBoundingClientRect().toJSON(),focusedDocument:document.hasFocus()};
    target.focus();return {...before,focusAfter:document.activeElement.outerHTML.slice(0,175),setMobilePagesOpen:setMobilePagesOpen.toString()};
   })}));
   await page.keyboard.press('Tab');
   const next=await observe();
   await page.keyboard.press('Escape');
   const closed=await observe();
   assert.equal(await pages.getAttribute('aria-expanded'),'false');
   const proof={amendments,amendmentNext,opened,next,closed};
   console.log(JSON.stringify({width,proof}));
   {
    assert.equal(amendments.summary,'note-revisions-1.0.0');
    assert.equal(amendments.tag,'SUMMARY');
    assert.notEqual(amendments.outline,'none');
    assert.equal(amendmentNext.summary,'note-revisions-1.0.0');
    assert.equal(amendmentNext.tag,'A');
    assert.equal(opened.page,'overview');
    assert.notEqual(opened.outline,'none');
    assert.equal(next.page,'analytics');
    assert.equal(closed.id,'mobile-pages-toggle');
    await pages.press('Space');
    await page.waitForFunction(()=>document.activeElement.matches('#sidebar button[data-page="overview"]'),null,{timeout:2000});
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await page.waitForURL(origin+guide+'#page=analytics');
    assert.equal(await pages.getAttribute('aria-expanded'),'false');
    assert.equal(await page.getByRole('heading',{name:/^For the curious: Patch history/}).evaluate(el=>document.activeElement===el),true);
   }
   return proof;
  }finally{await ctx.close();}
 });
 }finally{await browser.close();server.close();}
 console.log(JSON.stringify({results},null,2));if(results.some(x=>x.result==='FAIL'))process.exitCode=1;
}
main().catch(e=>{console.error(e);server.close();process.exitCode=1;});

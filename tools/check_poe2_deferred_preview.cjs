#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { createHash, webcrypto } = require('node:crypto');
const previewTool=process.env.PREVIEW_TOOL||'./prototype_poe2_deferred.cjs';
const { buildArtifacts, installDeferredLedger } = require(previewTool);
const file=process.argv[2];
if(!file)throw Error('Pass the existing guide HTML');
const html=fs.readFileSync(file,'utf8');
const artifacts=buildArtifacts(html);
const {manifest,preview,ledger,metrics}=artifacts;
assert.equal(createHash('sha256').update(ledger).digest('hex'),manifest.digest);
assert.ok(manifest.file.endsWith(manifest.digest+'.json'));
assert.deepEqual(artifacts,buildArtifacts(html),'build is deterministic');
assert.ok(metrics.initial.gzip<metrics.original.gzip*0.6,'initial transfer budget');
const original=JSON.parse(html.match(/^const DATA = (\{[^\n]*\});$/m)[1]);
const boot=JSON.parse(preview.match(/^const DATA = (\{[^\n]*\});$/m)[1]);
assert.deepEqual(boot.classes,original.classes);
assert.deepEqual(boot.reference_names,original.reference_names);
assert.deepEqual(boot.entry_aliases,original.entry_aliases);
assert.deepEqual(boot.withdrawn_entries,original.withdrawn_entries);
assert.deepEqual(JSON.parse(ledger).entries,original.entries);
for(const row of original.entries)assert.equal(manifest.routes[row.id],row.ver);

// Real highlight selector against complete and sparse models.
const render = text => {
  let app=text.match(/<script>([\s\S]*?)<\/script>/)[1].split('// Boot Everything')[0];
  app=app.replace('const deferredLedger = installDeferredLedger();','');
  const rendered={};
  const ctx=vm.createContext({document:{addEventListener(){},querySelector(){return rendered;}},window:{addEventListener(){}}});
  new vm.Script(app).runInContext(ctx);
  vm.runInContext('renderCurrentHighlights(getFullReleasePatches()[0])',ctx);
  return rendered.innerHTML;
};
assert.equal(render(preview),render(html),'sparse bootstrap must render identical homepage highlights');

function harness(){
  const elements=[], requests=[], callbacks=[];
  let rebuilt=0;
  const create=()=>({
    hidden:false,textContent:'',setAttribute(){},
    append(...children){this.children=children;},
    prepend(node){elements.push(node);}
  });
  const root=create();
  const data={...boot, entries:[...boot.entries]};
  const ctx=vm.createContext({
    DATA:data, DEFERRED_BOOT:manifest, URL, TextDecoder, crypto:webcrypto,
    location:new URL('https://guide.example/docs/poe2/'),
    document:{createElement:create,querySelector:()=>root},
    rebuildWatchlistIndex(){rebuilt++;},
    fetch(url, options){
      return new Promise(resolve=>requests.push({url,options,resolve}));
    }
  });
  const api=vm.runInContext('('+installDeferredLedger.toString()+')()',ctx);
  return {api, data, requests, callbacks, get rebuilt(){return rebuilt;}, panel:elements[0]};
}
const settled=()=>new Promise(r=>setTimeout(r,10));
async function until(predicate){
  for(let i=0;i<100;i++){if(predicate())return;await settled();}
  assert.ok(predicate(),'async transition did not complete');
}
const asResponse=(text,ok=true)=>({ok,arrayBuffer:async()=>new TextEncoder().encode(text).buffer});
(async()=>{
  const h=harness(),{api,requests,data,panel}=h;
  for(const page of ['overview','classes','analytics'])assert.equal(api.onPage(page,()=>assert.fail('unexpected route callback')),false);
  assert.equal(requests.length,0);
  assert.equal(api.hasId(original.entries[100].id),true);
  assert.equal(api.hasId('__proto__'),false);
  assert.equal(api.hasId('not-a-known-entry'),false);
  assert.equal(api.onPage('archive',()=>h.callbacks.push('archive')),true);
  assert.equal(api.onLedger(()=>h.callbacks.push('gem')),true);
  assert.equal(requests.length,1);
  assert.equal(requests[0].url.origin,'https://guide.example');
  assert.equal(requests[0].options.redirect,'error');
  assert.equal(api.onPage('classes',()=>assert.fail('no-ledger route callbacks are synchronous outside helper')),false);
  requests[0].resolve(asResponse(ledger));
  await until(()=>api.isReady());
  assert.equal(h.rebuilt,1);
  assert.equal(data.entries.length,original.entries.length);
  assert.deepEqual(h.callbacks,[],'cancelled navigation must not run late');
  assert.ok(panel.hidden);
  assert.equal(api.onPage('p100',()=>assert.fail('after install core route is synchronous')),false);
  assert.equal(requests.length,1,'full payload fetched once');

  const failed=harness(),failure=failed.panel.children[1];
  assert.equal(failed.api.onLedger(()=>failed.callbacks.push('target')),true);
  failed.requests[0].resolve(asResponse(ledger.replace('"schema":1','"schema":2')));
  await until(()=>!failure.hidden && typeof failure.onclick==='function');
  assert.ok(!failed.api.isReady());
  assert.equal(failed.data.entries.length,boot.entries.length);
  assert.deepEqual(failed.callbacks,[]);
  failure.onclick();
  assert.equal(failed.requests.length,2);
  failed.requests[1].resolve(asResponse(ledger,false));
  await until(()=>!failure.hidden && typeof failure.onclick==='function');
  failure.onclick();
  assert.equal(failed.requests.length,3);
  failed.requests[2].resolve(asResponse(ledger));
  await until(()=>failed.callbacks.length);
  assert.deepEqual(failed.callbacks,['target']);
  assert.ok(failed.panel.hidden);
  console.log(JSON.stringify({metrics,passed:['deterministic preview','route coverage','identical homepage highlights','zero bootstrap requests','coalesced loading','cross-route cancellation','digest and HTTP rejection','retry and exact callback']},null,2));
})().catch(error=>{console.error(error);process.exitCode=1;});

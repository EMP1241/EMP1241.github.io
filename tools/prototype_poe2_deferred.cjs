#!/usr/bin/env node
// Opt-in isolated experiment. Not invoked by the production Pages workflow.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { gzipSync } = require('node:zlib');

const dataDeclaration = /^const DATA = (\{[^\r\n]*\});\r?\n/m;
const ledgerViews = ['p100', 'p050', 'archive', 'search-roadmap'];
const hash = source => crypto.createHash('sha256').update(source).digest('hex');
const own = (object, key) => Object.hasOwn(object || {}, key);
const inline = value => JSON.stringify(value).replace(/</g, '\\u003c');
const stats = text => ({bytes: Buffer.byteLength(text), gzip: gzipSync(text).length});

// This function is serialized into the preview, not the regular site.
function installDeferredLedger() {
  const ledgerViews = ['p100', 'p050', 'archive', 'search-roadmap'];
  let installed = false, inflight, serial = 0;
  const owns = (o, key) => Object.hasOwn(o || {}, key);
  const status = document.createElement('div');
  status.hidden = true;
  const label = document.createElement('p');
  label.setAttribute('role', 'status');
  label.className = 'coverage-notice';
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'btn';
  retry.textContent = 'Retry loading patch data';
  status.append(label, retry);
  document.querySelector('main.content').prepend(status);

  function requireLedger() {
    if (!inflight) inflight = (async () => {
      const u = new URL(DEFERRED_BOOT.file, location.href);
      if (u.origin !== location.origin) throw Error('Unexpected data origin');
      const response = await fetch(u, {credentials:'same-origin', redirect:'error'});
      if (!response.ok) throw Error('Patch data request failed');
      const bytes = await response.arrayBuffer();
      const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
        .map(x => x.toString(16).padStart(2, '0')).join('');
      if (digest !== DEFERRED_BOOT.digest) throw Error('Patch data has a different revision');
      const payload = JSON.parse(new TextDecoder().decode(bytes));
      if (payload?.schema !== 1 || !Array.isArray(payload.entries) ||
          payload.entries.length !== Object.keys(DEFERRED_BOOT.routes).length) throw Error('Invalid patch data');
      const verified = new Set();
      for (const entry of payload.entries) {
        if (!entry || !owns(DEFERRED_BOOT.routes, entry.id) ||
            verified.has(entry.id) || DEFERRED_BOOT.routes[entry.id] !== entry.ver) throw Error('Invalid entry identity');
        verified.add(entry.id);
      }
      DATA.entries = payload.entries;
      rebuildWatchlistIndex();
      installed = true;
    })().catch(error => { inflight = undefined; throw error; });
    return inflight;
  }
  function cancel() {
    serial++;
    status.hidden = true;
    retry.onclick = null;
  }
  function run(callback) {
    const ticket = ++serial;
    status.hidden = false;
    retry.hidden = true;
    label.textContent = 'Loading patch data…';
    requireLedger().then(() => {
      if (ticket !== serial) return;
      status.hidden = true;
      retry.onclick = null;
      callback();
    }, () => {
      if (ticket !== serial) return;
      label.textContent = 'Could not load patch data. Your watchlist and class plans are still saved.';
      retry.hidden = false;
      retry.onclick = () => run(callback);
    });
  }
  return {
    isReady: () => installed,
    hasId: key => owns(DEFERRED_BOOT.routes, key) || owns(DATA.entry_aliases, key) || owns(DATA.withdrawn_entries, key),
    onPage:(page, callback) => {
      if (!installed && ledgerViews.includes(page)) { run(callback); return true; }
      cancel();
      return false;
    },
    onLedger:(callback) => {
      if (installed) return false;
      run(callback);
      return true;
    }
  };
}

function buildArtifacts(html) {
  const tags = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(tags.length, 1, 'expected exactly one inline app script');
  const app = tags[0][1];
  const bootIndex = app.indexOf('// Boot Everything');
  assert.ok(bootIndex > 0, 'missing application boot marker');
  const match = app.match(dataDeclaration);
  assert.ok(match && !app.slice(0, match.index).trim(), 'missing leading ledger declaration');
  const full = JSON.parse(match[1]);
  const ctx = vm.createContext({ document: {addEventListener(){}}, window: {addEventListener(){}} });
  new vm.Script(app.slice(0, bootIndex)).runInContext(ctx, {timeout:2000});
  const selected = vm.runInContext('(' + function() {
    const current = getFullReleasePatches()[0];
    if (!current) throw Error('No indexed 1.x patch');
    const highlights = {};
    document.querySelector = selector => selector === '.cheat-grid' ? highlights : null;
    renderCurrentHighlights(current);
    const keep = new Set([...highlights.innerHTML.matchAll(/href="#([a-z0-9-]+)"/g)].map(m=>m[1]));
    for(const e of DATA.entries)if(isFullReleaseVersion(e.ver)&&e.notes_revision?.date)keep.add(e.id);
    const latestRows = DATA.entries.filter(e=>e.ver===current.ver);
    return JSON.stringify({
      counts: {all: DATA.entries.length, checked: DATA.entries.filter(isChecked).length,
        full: DATA.entries.filter(e=>isFullReleaseVersion(e.ver)).length,
        early: DATA.entries.filter(e=>e.ver==='0.5.0'||e.ver==='0.5.5').length,
        latest: latestRows.length, latestChecked: latestRows.filter(isChecked).length,
        latestPending: latestRows.filter(isPendingProperties).length},
      coverage:tallyLedgerVerdicts(DATA.entries, DATA.patches),
      entries:DATA.entries.filter(e=>keep.has(e.id)),
      routes:Object.fromEntries(DATA.entries.map(e=>[e.id,e.ver]))
    });
  } + ')()',ctx,{timeout:2000});
  const {entries, ...bootstrap} = JSON.parse(selected);
  assert.equal(Object.keys(bootstrap.routes).length, full.entries.length, 'duplicate ledger IDs');
  assert.ok(entries.length > 0 && entries.length < full.entries.length, 'bootstrap must be sparse');
  const ledger = JSON.stringify({schema:1, entries:full.entries});
  bootstrap.digest = hash(ledger);
  bootstrap.file = './static-deferred/ledger.' + bootstrap.digest + '.json';

  const one = (old, replacement) => {
    assert.equal(modified.split(old).length, 2, 'integration anchor not unique: ' + old);
    modified = modified.replace(old, () => replacement);
  };
  let modified = app.replace(dataDeclaration, () =>
    'const DATA = '+inline({...full,entries})+';\nconst DEFERRED_BOOT = '+inline(bootstrap)+';\n' +
    installDeferredLedger.toString()+'\nconst deferredLedger = installDeferredLedger();\n');
  one('function goPage(pageId, updateHash = true) {','function goPage(pageId, updateHash = true) {\n  if(deferredLedger.onPage(pageId,()=>goPage(pageId,updateHash)))return;');
  for(const [name,params,head] of [
    ['jumpToPatchVersion','ver','ver'],
    ['jumpToEntry','entryId','entryId'],
    ['jumpToWatchlist','',''],
  ]) {
    const anchor='function '+name+'('+head+')' +(name==='jumpToWatchlist'?'{':' {');
    one(anchor,anchor+'\n if(deferredLedger.onLedger(()=>'+name+'('+params+')))return;');
  }
  const notes = modified.match(/^function jumpToNoteRevisions\(([^\n]*)\)\{/m)?.[0];
  assert.ok(notes,'missing amendments route');
  const noteArgs = notes.includes('moveFocus') ? 'ver,moveFocus' : 'ver';
  one(notes,notes+'\n if(deferredLedger.onLedger(()=>jumpToNoteRevisions('+noteArgs+')))return;');
  one('DATA.entries.some(e => e.id === h)||DATA.entry_aliases?.[h]||DATA.withdrawn_entries?.[h]','deferredLedger.hasId(h)');
  one('loadWatchlist();drawWatchTopics();renderWatchlistPanel(watchStatusScope());','loadWatchlist();drawWatchTopics();');

  one('const {totals:verdictTotals,byPatch}=tallyLedgerVerdicts(DATA.entries,DATA.patches);','const {totals:verdictTotals,byPatch}=DEFERRED_BOOT.coverage;');
  one(" const cnt=versions=>DATA.entries.filter(e=>versions.includes(e.ver)).length;\n const fullPatches=getFullReleasePatches();const n100=cnt(fullPatches.map(p=>p.ver)),n050=cnt(['0.5.0','0.5.5']),nArchive=DATA.entries.length-n100-n050;",
      ' const counts=DEFERRED_BOOT.counts,fullPatches=getFullReleasePatches();const n100=counts.full,n050=counts.early,nArchive=counts.all-n100-n050;');
  one("'search-roadmap':DATA.entries.length", "'search-roadmap':counts.all");
  one('Search ${DATA.entries.length} indexed records','Search ${counts.all} indexed records');
  one("kpis[3].querySelector('.kpi-val').textContent=DATA.entries.length;","kpis[3].querySelector('.kpi-val').textContent=counts.all;");
  one("kpis[4].querySelector('.kpi-val').textContent=DATA.entries.filter(isChecked).length;","kpis[4].querySelector('.kpi-val').textContent=counts.checked;");
  one("kpis[5].querySelector('.kpi-val').textContent=DATA.entries.filter(e=>!isChecked(e)).length;","kpis[5].querySelector('.kpi-val').textContent=counts.all-counts.checked;");
  one('const latestRows=DATA.entries.filter(e=>e.ver===pm.ver),checked=latestRows.filter(isChecked).length;',
      'const {latest,latestChecked:checked,latestPending}=DEFERRED_BOOT.counts;');
  one('${latestRows.length-checked}','${latest-checked}');
  one('${latestRows.filter(isPendingProperties).length?`${latestRows.filter(isPendingProperties).length}',
      '${latestPending?`${latestPending}');
  new vm.Script(modified);
  const preview = html.replace(tags[0][0], () => '<script>'+modified+'</script>');
  return {preview, ledger, manifest:bootstrap, metrics:{original:stats(html), initial:stats(preview), deferred:stats(ledger),
    bootstrapEntries:entries.length, totalEntries:full.entries.length}};
}

function build(source, output) {
  source=fs.realpathSync(source);
  output=path.resolve(output);
  assert.ok(!fs.existsSync(output) && !output.startsWith(source+path.sep) && !source.startsWith(output+path.sep),'use a fresh output directory outside the source');
  assert.ok(!fs.existsSync(path.join(source,'static-deferred')),'start from the original guide');
  for(const name of fs.readdirSync(source,{recursive:true}))assert.ok(!fs.lstatSync(path.join(source,name)).isSymbolicLink(),'symlink in input');
  const assets=buildArtifacts(fs.readFileSync(path.join(source,'index.html'),'utf8'));
  fs.mkdirSync(path.dirname(output),{recursive:true});
  const scratch=fs.mkdtempSync(path.join(path.dirname(output),'.koc-preview-'));
  try{
    const dir=path.join(scratch,'site');
    fs.cpSync(source,dir,{recursive:true});
    fs.writeFileSync(path.join(dir,'index.html'),assets.preview);
    fs.mkdirSync(path.join(dir,'static-deferred'));
    fs.writeFileSync(path.join(dir,assets.manifest.file),assets.ledger);
    fs.renameSync(dir,output);
  }finally{fs.rmSync(scratch,{recursive:true,force:true});}
  return assets.metrics;
}

if(require.main===module){
  const [, , source, output] = process.argv;
  if(!source||!output||process.argv.length!==4) throw Error('Usage: node tools/prototype_poe2_deferred.cjs SOURCE_GUIDE NEW_OUTPUT');
  console.log(JSON.stringify(build(source,output),null,2));
}
module.exports={buildArtifacts,build,installDeferredLedger};

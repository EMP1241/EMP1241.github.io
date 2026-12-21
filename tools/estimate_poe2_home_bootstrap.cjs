#!/usr/bin/env node
// Estimate an overview bootstrap budget from the actual guide model.
// This is not hooked into either preview or production runtime.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { gzipSync } = require('node:zlib');
const compatible=process.argv[3]==='--compatible';
if (process.argv.length !== (compatible?4:3)) throw Error('Usage: node tools/estimate_poe2_home_bootstrap.cjs docs/poe2/index.html [--compatible]');
const html = fs.readFileSync(process.argv[2], 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
if (!script || !script.includes('// Boot Everything')) throw Error('Expected the regular inline guide');
const ctx = vm.createContext({document:{addEventListener(){}},window:{addEventListener(){}},compatible});
new vm.Script(script.split('// Boot Everything')[0]).runInContext(ctx);
const result = vm.runInContext('(' + function() {
  const current = getFullReleasePatches()[0];
  if (!current) throw Error('No indexed 1.x patch');
  const checked = DATA.entries.filter(isChecked);
  const latest = DATA.entries.filter(e => e.ver === current.ver);
  const revisions = DATA.entries.filter(e => isFullReleaseVersion(e.ver) && e.notes_revision?.date)
    .sort((a,b) => b.notes_revision.date.localeCompare(a.notes_revision.date) || comparePatchVersions(a,b));
  const newest = revisions[0];
  const highlightsById = [];
  const coverage = tallyLedgerVerdicts(DATA.entries, DATA.patches);
  const simulatedHighlights = {};
  document.querySelector = selector => selector === '.cheat-grid' ? simulatedHighlights : null;
  renderCurrentHighlights(current);
  for (const match of simulatedHighlights.innerHTML.matchAll(/href="#([a-z0-9-]+)"/g)) {
    const entry = latest.find(e => e.id === match[1] && isChecked(e));
    if (!entry) throw Error('Highlight lacks a checked ledger row');
    highlightsById.push({ id:entry.id, entity:entry.entity, verdict:entry.verdict, plain:entry.plain||entry.delta });
  }
  return JSON.stringify({
    current:current.ver,
    patches:DATA.patches,
    cover:coverage.byPatch,
    all:{records:DATA.entries.length,checked:checked.length},
    latest:{records:latest.length,checked:latest.filter(isChecked).length,pending:latest.filter(isPendingProperties).length},
    amendment:newest?{ver:newest.ver,date:newest.notes_revision.date,count:revisions.filter(e=>e.ver===newest.ver&&e.notes_revision.date===newest.notes_revision.date).length}:null,
    highlights:highlightsById,
    starters:planOptions().map(({id,name,casual})=>({id,name,casual})),
    ...(compatible?{classes:DATA.classes,untouched:DATA.untouched,routes:Object.fromEntries(DATA.entries.map(e=>[e.id,findPageForEntry(e.id)])),aliases:DATA.entry_aliases,withdrawn:DATA.withdrawn_entries}:{}),
    // Include all candidate names in compatibility mode to preserve matcher precedence.
    reference_names:compatible?DATA.reference_names:Object.fromEntries(Object.entries(DATA.reference_names).filter(([,r])=>['verified','family'].includes(r.kind))),
    updated:DATA.patch_tracker_updated
  });
} + ')()',ctx);
const model=JSON.parse(result);
const data=script.match(/^const DATA = (\{.*\});$/m)[1];
const prior=JSON.parse(data);
assert.equal(model.all.records,prior.entries.length);
assert.ok(model.starters.length>0 && model.highlights.length<=8);
assert.equal(model.latest.records,Object.values(model.cover[model.current]).reduce((a,b)=>a+b,0));
if(compatible)assert.equal(Object.keys(model.routes).length,prior.entries.length);
const metric=x=>({raw:Buffer.byteLength(x),gzip:gzipSync(x).length});
console.log(JSON.stringify({fullLedgerData:metric(data),projectedBootstrap:metric(result),
  records:model.all.records, latest:model.latest, amendments:model.amendment, highlights:model.highlights.length, starters:model.starters.length,
  note:'Payload estimate only; no live route, first-paint, or caching change is implemented.'},null,2));

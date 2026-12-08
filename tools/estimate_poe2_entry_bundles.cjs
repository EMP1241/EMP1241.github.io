#!/usr/bin/env node
'use strict';
// Offline sizing and validation for the next direct-entry prototype. No routing or production hooks.
const assert=require('node:assert/strict');
const { createHash }=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const { gzipSync }=require('node:zlib');
const { buildArtifacts }=require('./prototype_poe2_deferred.cjs');

const digest=text=>createHash('sha256').update(text).digest('hex');
const indexFor=(id,n)=>parseInt(digest(id).slice(0,4),16)%n;
const gzip=text=>gzipSync(text).length;

function partition(entries, n=32) {
 assert.ok([8,16,32,64,128].includes(n),'unsupported partition count');
 const groups=Array.from({length:n},()=>[]);
 const all=new Map();
 for(const row of entries){
  assert.ok(typeof row?.id==='string'&&/^[a-z0-9-]+$/.test(row.id),'invalid row ID');
  assert.ok(typeof row.ver==='string'&&!all.has(row.id),'invalid patch or duplicate ID');
  all.set(row.id,row);
  groups[indexFor(row.id,n)].push(row);
 }
 const bundles=groups.map((rows,id)=>{
  const bytes=JSON.stringify({schema:1,entries:rows});
  const sha=digest(bytes);
  return {id,bytes,sha,file:id.toString().padStart(2,'0')+'.'+sha+'.json'};
 });
 const byID=new Set();
 for(const bundle of bundles){
  assert.equal(digest(bundle.bytes),bundle.sha);
  for(const row of JSON.parse(bundle.bytes).entries){
   assert.equal(indexFor(row.id,n),bundle.id,'misplaced entry');
   assert.deepEqual(row,all.get(row.id),'evidence or identity changed');
   assert.ok(!byID.has(row.id),'duplicate entry in emitted bundles');
   byID.add(row.id);
  }
 }
 assert.equal(byID.size,all.size,'entry omitted');
 return {parts:n,digests:bundles.map(b=>b.sha),bundles};
}

function evaluate(html) {
 const {ledger,preview}=buildArtifacts(html);
 const {entries}=JSON.parse(ledger);
 const reports=[8,16,32,64,128].map(n=>{
  const {parts,digests,bundles}=partition(entries,n);
  const manifest=JSON.stringify({parts,digests});
  const initial=gzip(preview.replace('</script>','const ENTRY_MANIFEST='+manifest+';\n</script>'));
  const costs=bundles.map(b=>gzip(b.bytes)).sort((a,b)=>a-b);
  const gem=gzip(bundles[indexFor('p100-sup-12-feeding-frenzy-ii',n)].bytes);
  return {buckets:n,initialHTMLGzip:initial,medianBundleGzip:costs[Math.floor(n/2)],maxBundleGzip:costs.at(-1),
   exampleDirectGzip:initial+gem,worstDirectGzip:initial+costs.at(-1)};
 });
 return {records:entries.length,reports,entries};
}

if(require.main===module){
 const [input,output]=process.argv.slice(2);
 assert.ok(input&&process.argv.length<=4,'Pass original guide HTML and optionally a fresh output directory');
 const {records,reports,entries}=evaluate(fs.readFileSync(input,'utf8'));
 if(output){
  const dir=path.resolve(output);
  assert.ok(!fs.existsSync(dir),'choose a fresh output directory');
  const {parts,digests,bundles}=partition(entries);
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify({parts,digests}));
  for(const b of bundles)fs.writeFileSync(path.join(dir,b.file),b.bytes);
 }
 console.log(JSON.stringify({records,reports,note:'gzip file estimates only; no browser routing or readiness has been tested'},null,2));
}
module.exports={partition,evaluate,indexFor};

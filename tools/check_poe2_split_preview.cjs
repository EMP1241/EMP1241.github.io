const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
if(process.argv.length!==4)throw Error('Usage: node tools/check_poe2_split_preview.cjs <original guide directory> <split guide directory>');
const [original,preview]=process.argv.slice(2);
const raw=fs.readFileSync(path.join(original,'index.html'),'utf8'),shell=fs.readFileSync(path.join(preview,'index.html'),'utf8');
const base=raw.match(/<script>([\s\S]*?)<\/script>/)[1];
const tags=[...shell.matchAll(/<script src="\.\/static-preview\/([^"]+)"\><\/script>/g)];
assert.equal(tags.length,2);
const [ledger,app]=tags.map(m=>fs.readFileSync(path.join(preview,'static-preview',m[1]),'utf8'));
assert.ok(tags[0][1].startsWith('ledger.'));
assert.equal(raw.replace(/<script>[\s\S]*?<\/script>/,'[same]'),shell.replace(/<script src="\.\/static-preview\/[^"]+"><\/script>\n<script src="\.\/static-preview\/[^"]+"><\/script>/,'[same]'));
assert.equal(base.replace(ledger,''),app);
const beforeBoot=s=>s.split('// Boot Everything')[0];
function run(parts){
 let entries=new Map();
 const ctx=vm.createContext({document:{addEventListener(){}},window:{addEventListener(){}},localStorage:{getItem(k){return entries.get(k)||null;},setItem(k,v){entries.set(k,v);}}});
 for(const s of parts)new vm.Script(s).runInContext(ctx);
 const result=vm.runInContext(`(() => {
   const id='p100-sup-12-feeding-frenzy-ii', q=normalizeLedgerSearch('Double Barrel 3');
   const scores=scoresForLedgerSearch(DATA.entries.filter(e=>e.ver==='1.0.0'),q).scores;
   watchTopics=[{label:'Feeding Frenzy II',entryId:id}];storeWatchlist();watchTopics=[];loadWatchlist();
   return JSON.stringify({count:DATA.entries.length,versions:DATA.patches.length,url:cleanShareLink(id),route:findPageForEntry(id),levels:NUMERIC_DETAILS['1.0.0'].records[id],search:[...scores.keys()],watch:watchTopics,options:planOptions().length});
 })()`,ctx);return JSON.parse(result);
}
const full=run([beforeBoot(base)]),split=run([ledger,beforeBoot(app)]);
assert.deepEqual(split,full);
assert.ok(full.count>0);
assert.equal(full.search[0],'p100-support-review-double-barrel-iii');
assert.equal(full.route,'p100');
assert.equal(full.watch[0].entryId,'p100-sup-12-feeding-frenzy-ii');
assert.equal(full.options,10);
console.log(JSON.stringify({equivalent:true,...full},null,2));

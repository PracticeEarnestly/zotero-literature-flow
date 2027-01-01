// SPDX-License-Identifier: AGPL-3.0-or-later
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const source=require('node:fs').readFileSync('addon/content/mineru.js','utf8');
function fixture(count=1409){
 let now=90000000;
 const scope=()=> 'user:1',state={tasks:[],auto:true,localMinerU:{root:'/cache',owner:scope(),enabled:true},cacheRepairs:{}};
 const reads=[],attempts=[],queries=[],opened=[];
 const rows=Array.from({length:count},(_,i)=>({id:i+1,key:'Z'+String(i+1).padStart(7,'0'),parentItemID:i+8000,
  libraryID:1,attachmentContentType:'application/zip',attachmentFilename:'LLM-for-Zotero-MinerU-cache-PDF00001.zip',
  size:100,lastModified:1,getFilePathAsync:async()=>String(i+1)}));
 const db={columnQueryAsync:async(sql,[lib,cursor,pattern,hash])=>{
   assert.equal(lib,1);assert.match(sql,/deletedItems/);assert.match(pattern,/MinerU-cache/);
   if(hash)assert.equal(hash,'d41d8cd98f00b204e9800998ecf8427e');
   queries.push([cursor,!!hash]);
   return rows.filter(a=>a.id>cursor&&(!hash||a.known)).slice(0,50).map(a=>a.id);
 }};
 const engine={canRun:()=>!state.paused,state,save:async()=>{},serial:f=>f()};
 const Zotero={Libraries:{userLibraryID:1},Sync:{Runner:{}},DB:db,Items:{getAsync:async id=>{opened.push(id);return rows[id-1];}}};
 const IOUtils={stat:async path=>{reads.push(+path);const a=rows[path-1];if(a.missing)throw Error('missing');return a;},remove:async()=>{}};
 const context=vm.createContext({Date:{now:()=>now}});vm.runInContext(source,context);
 const api=context.LFMinerU({Zotero,IOUtils,engine,scope,PathUtils:require('node:path'),dir:'/tmp',uuid:()=> 'sample',
   get:async id=>{attempts.push(id);throw Error('测试中止，禁止写入');}});
 return {api,engine,state,rows,reads,attempts,queries,opened,Zotero,db,IOUtils,
   async step(ms=0){now+=ms;await api.tick();},now};
}
test('known empty at rank 1409 leads the first scan, with a bounded background sweep',async()=>{
 const f=fixture(),last=f.rows.at(-1);last.size=0;last.known=true;
 await f.step();assert.equal(f.reads[0],1409);assert.deepEqual(f.attempts,[last.parentItemID]);
 assert.equal(f.api.progress().regular,50);
 for(let i=0;i<28;i++)await f.step(15000);
 assert.equal(f.api.progress().rounds,1);assert.equal(new Set(f.reads).size,1409);assert.equal(f.reads.length,1409);
 assert.equal(f.attempts.length,1);
 await f.step(60000);assert.equal(new Set(f.reads).size,1409);assert.equal(f.reads.length,1409);
});
test('read-only inspection or notification makes a local empty urgent even during sweep sleep',async()=>{
 const f=fixture(4);await f.step();
 const last=f.rows.at(-1);last.size=0;
 f.api.hint(last);f.api.hint(last);assert.equal(f.api.progress().pending,1);
 assert.equal(f.attempts.length,0);await f.step(5000);
 assert.deepEqual(f.attempts,[last.parentItemID]);assert.equal(f.api.progress().pending,0);
});
test('already repaired empties bypass file access, untrusted hints require a current local zero size',async()=>{
 const f=fixture(6);
 for(const a of f.rows)a.known=true;
 const [ok,stale,missing,trash,group,young]=f.rows;
 ok.size=0;f.state.cacheRepairs['user:1/'+ok.key]={zip:'NEW'};
 missing.missing=true;trash.deleted=true;group.libraryID=2;young.size=0;young.lastModified=f.now-10;
 await f.step();assert.deepEqual(f.reads,[stale.id,missing.id,young.id]);assert.equal(f.attempts.length,0);
 assert.equal(f.api.progress().skipped,1);assert.equal(f.api.progress().pending,1);
 await f.step(60000);assert.equal(f.reads.filter(id=>id===young.id).length,1);
 await f.step(3540000);assert.deepEqual(f.attempts,[young.parentItemID]);
});
test('known empties do not starve regular scans, and local-only candidates get a later turn',async()=>{
 const f=fixture(110);
 for(const id of [5,86,95])f.rows[id-1].size=0;
 f.rows[85].known=true;f.rows[94].known=true;
 await Promise.all([f.step(),f.step()]);assert.equal(f.attempts.length,1);
 await f.step(15000);await f.step(15000);
 assert.equal(f.api.progress().regular,110);assert.equal(f.attempts.length,1);
 await f.step(30000);await f.step(60000);
 assert.deepEqual(f.attempts,[86,95,5].map(id=>f.rows[id-1].parentItemID));
});
test('missing storageHash support uses a regular sweep, including records past inaccessible files',async()=>{
 const f=fixture(3),original=f.db.columnQueryAsync;
 f.db.columnQueryAsync=(sql,args)=>{if(sql.includes('storageHash'))throw Error('no such column');return original(sql,args);};
 f.rows[0].missing=true;f.rows[1].size=0;await f.step();
 assert.deepEqual(f.attempts,[f.rows[1].parentItemID]);assert.equal(f.api.progress().regular,3);
});
test('paused, busy, disabled, queued, sync and wrong owner cannot consume hints or trigger a write',async()=>{
 const f=fixture(1),a=f.rows[0];a.size=0;f.api.hint(a);
 for(const [obj,k,val] of [[f.engine,'busy',true],[f.state,'paused',true],[f.state,'auto',false],[f.state.localMinerU,'enabled',false],
  [f.state,'tasks',[{status:'running'}]],[f.Zotero.Sync.Runner,'syncInProgress',true],[f.state.localMinerU,'owner','user:2']]){
   const old=obj[k];obj[k]=val;await f.step();obj[k]=old;
 }
 assert.equal(f.queries.length,0);assert.equal(f.api.progress().pending,1);
 const stat=f.IOUtils.stat;f.IOUtils.stat=async p=>{f.state.paused=true;return stat(p);};
 await f.step();assert.equal(f.attempts.length,0);assert.equal(f.api.progress().pending,1);
 f.state.paused=false;f.IOUtils.stat=stat;await f.step(5000);assert.equal(f.attempts.length,1);
});

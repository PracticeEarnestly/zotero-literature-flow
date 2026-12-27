import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";

function load(name:string,globals:any) {
  const src=fs.readFileSync(new URL("../src/core/"+name+".ts",import.meta.url),"utf8")
    .replace(/^import .*$/gm,"").replace(/^export /gm,"");
  const output=ts.transpileModule(src+"\nglobalThis.runtime="+name+";",{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}});
  vm.runInNewContext(output.outputText,globals);
  return globals.runtime;
}

test("a reference or a longer DOI is not an identity match",()=>{
 const verifier=load("PdfVerifier",{});
 const entry={doi:"10.2000/example",title:"Differential expression of peripheral lymphocytes after proteasome inhibition"};
 for (const s of ["Unrelated narrative\nReferences\n10.2000/example","Unrelated paper DOI 10.2000/example99"]) {
   assert.equal(verifier.verifyText(s,entry).status,"review");
 }
 assert.equal(verifier.verifyText("DOI: 10.2000/ example\n",entry).status,"verified");
 assert.equal(verifier.verifyText(entry.title,entry).status,"verified");
 assert.equal(verifier.verifyText(" ",entry).status,"inconclusive");
});

for (const change of ["sync","arrived","excluded","stopped","moved","queued"]) {
 test("automatic collection grace and recheck: "+change,async()=>{
  let observer:any,allowed=true,file=false,queued=0;
  const timers=new Map<number,any>();
  const item={isRegularItem:()=>true,getCollections:()=>[1]};
  const globals:any={
   PREF_PREFIX:"test",Zotero:{
    Notifier:{registerObserver:(v:any)=>{observer=v;return "obs";},unregisterObserver:()=>{}},
    Prefs:{get:()=>'["1:ABC"]'},Sync:{Runner:{syncInProgress:false}},
    Items:{get:()=>item,getAsync:async()=>item},Collections:{get:()=>({libraryID:1,key:"ABC"})}
   },
   setTimeout:(fn:any,delay:number)=>{timers.set(delay,fn);return delay;},clearTimeout:(id:number)=>timers.delete(id),
   hasMainPDFRecord:async()=>file,extractItemMetadata:()=>({queryText:"synthetic"})
  };
  const Watcher=load("AutoWatcher",globals);
  const watcher=new Watcher({enabled:()=>true,enqueueMetadata:async(_:any,a:boolean,b:boolean,fresh:boolean,guard:any)=>{
    assert(fresh);if(guard())queued++;
  }});
  watcher.allowed=()=>allowed;watcher.start();
  await observer.notify("add","item",[1]);await observer.notify("modify","item",[1]);
  assert.equal(timers.size,1);assert.equal(queued,0);
  if(change==="sync")globals.Zotero.Sync.Runner.syncInProgress=true;
  if(change==="arrived")file=true;
  if(change==="excluded")allowed=false;
  if(change==="moved")item.getCollections=()=>[];
  const fn=timers.get(120000);
  if(change==="stopped"){watcher.stop();assert.equal(timers.size,0);}
  await fn();assert.equal(queued,change==="queued"?1:0);
  if(change==="sync"){
    globals.Zotero.Sync.Runner.syncInProgress=false;
    await timers.get(30000)();assert.equal(queued,1);
  }
 });
}

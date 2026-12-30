const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
class Node{
  constructor(){this.children=[];this.value='';this.textContent='';this.attrs={};this.classList={toggle(){},add(){}};}
  appendChild(child){this.children.push(child);}
  replaceChildren(n){this.children=n?.children||[];}
  setAttribute(k,v){this.attrs[k]=v;}
  addEventListener(){}
  click(){if(!this.disabled)return this.onclick?.();}
}
async function board(){
  const controls=new Map([...fs.readFileSync('addon/content/panel.xhtml','utf8').matchAll(/\bid="([^"]+)"/g)].map(m=>[m[1],new Node()]));
  const $=id=>controls.get(id),calls=[],messages=[];
  const rows=[['one','PDF','failed'],['one','L1','completed'],['one','L2','waiting'],['two','PDF','done'],['three','L1','failed'],['four','PDF','cancelled']].map(([key,stage,state],i)=>({key,stage,state,token:'token'+i,title:key,available:true,archived:key==='four',reason:state==='waiting'?'waiting-pdf':state}));
  const value={at:Date.now(),rows,account:'user:1',batchLimit:10};
  const api={dashboard:async()=>value,operate:async(d,a,t)=>{calls.push([a,...t]);return t.length;}};
  vm.runInNewContext(fs.readFileSync('addon/content/dashboard.js','utf8'),{api,$,make:()=>new Node(),document:{createDocumentFragment:()=>new Node(),addEventListener(){}},window:{addEventListener(){}},setInterval(){},initialAction:'overview',latest:{items:[]},taskLabels:{},reasonLabels:{},message:m=>messages.push(m),confirm:()=>true,refreshQueue:async()=>{}});
  await new Promise(resolve=>setImmediate(resolve));
  return {$,calls,value,api,messages,check:()=>{$('boardCheck').checked=true;$('boardCheck').onchange();},
    choose:(which,text)=>$(which).children.find(node=>node.textContent.startsWith(text)).click()};
}
test('a paper with active and finished stages is not counted as finished',async()=>{
  const {$,choose}=await board();
  assert.equal($('boardRows').children.length,2);
  choose('boardFilters','已结束');assert.equal($('boardRows').children.length,1);
  choose('boardStages','L1');assert.equal($('boardRows').children.length,1);
});
test('stage and status filters only send matching targets, archived failures can be restored',async()=>{
  const {$,calls,check,choose}=await board();
  choose('boardStages','PDF');choose('boardFilters','失败');check();
  assert($('boardCancel').hidden);await $('boardArchive').click();
  assert.deepEqual(calls,[['archive','token0']]);
  choose('boardFilters','已归档');check();await $('boardRestore').click();
  assert.deepEqual(calls[1],['restore','token5']);
  choose('boardStages','L1');choose('boardFilters','失败');check();await $('boardCancel').click();
  assert.deepEqual(calls[2],['cancel','token4']);
});
test('page navigation preserves all selected results and stale revisions clear only changed papers',async()=>{
 const {$,check,value}=await board();
 for(let i=0;i<102;i++)value.rows.push({key:'K'+i,stage:'PDF',state:'failed',title:'test',token:'k'+i,available:true});
 await $('reloadBoard').click();assert.equal($('boardRows').children.length,50);
 check();$('boardNext').click();$('boardNext').click();assert.equal($('boardRows').children.length,4);
 assert($('boardCount').textContent.includes('104 / 104'));
 value.rows.at(-1).token='changed';await $('reloadBoard').click();
 assert($('boardCount').textContent.includes('103 / 104'));
 $('boardPrev').click();assert.equal($('boardRows').children.length,50);
});
test('a changed paper loses selection and offline mode blocks actions',async()=>{
 const {$,check,value,calls,api}=await board();check();
 value.rows[0].token='changed';await $('reloadBoard').click();
 assert($('boardCount').textContent.includes('已选 1'));
 api.dashboard=async()=>{throw Error('P520 未连接');};
 await $('reloadBoard').click();await $('boardRetry').click();assert.equal(calls.length,0);
 api.dashboard=async()=>{throw Error('账号变化');};await $('reloadBoard').click();
 assert.equal($('boardRows').children.length,0);
});
test('search clears hidden selections and retry all skips out-of-scope stages',async()=>{
 const {$,calls,check}=await board();check();
 $('boardQuery').value='three';$('boardQuery').oninput();
 assert($('boardCount').textContent.includes('已选 0'));
 $('retryAll').click();await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(calls,[['retry','token4']]);
});
test('a manual PDF review can be refreshed without issuing a model retry',async()=>{
  const {$,value,choose,check,calls}=await board();
  value.rows[2].reason='review-pdf-repair-access';value.rows[2].token='repair';
  await $('reloadBoard').click();choose('boardStages','L2');choose('boardFilters','需处理');check();
  await $('boardRefresh').click();assert.deepEqual(calls,[['refresh','repair']]);
});
test('saved-only recovery sends no ordinary retries, parked tasks are separate',async()=>{
 const {$,value,calls,choose}=await board();
 Object.assign(value.rows[2],{decision:true,reason:'waiting-reading-only'});
 value.rows[4].canRevalidate=true;await $('reloadBoard').click();
 $('safePick').click();await $('boardSaved').click();
 assert.deepEqual(calls,[['revalidate','token4']]);
 choose('boardFilters','仅读保护');assert.equal($('boardRows').children.length,1);
 assert.equal($('boardRefresh').hidden,true);
 choose('boardFilters','自动等待');assert.equal($('boardRows').children.length,0);
});
test('stage history displays per-call effort, elapsed seconds, usage and unrecorded legacy calls',async()=>{
 const {$,value}=await board();
 value.rows[1].calls=[{at:20,ms:0,result:'received'},{at:30,effort:'medium',tokens:123,ms:5400,result:'received'},{at:50,effort:'low',patch:true,tokens:40,ms:800,result:'received'}];
 $('boardHistory').scrollIntoView=()=>{};
 await $('reloadBoard').click();$('boardRows').children.find(row=>row.children[1].children[0].textContent==='one').children.at(-1).children[0].click();
 const text=$('boardHistory').textContent;
 assert.match(text,/medium · 5 秒 · 123 Token/);assert.match(text,/章节补全 .*low · 1 秒 · 40 Token/);
 assert.match(text,/强度未记录 · 0 秒 · Token 未报告/);
});
test('a completed paper with an unmatched series ID remains accessible in the attention filter',async()=>{
 const {$,value,choose}=await board();
 value.rows[1].checkSeries=true;
 await $('reloadBoard').click();choose('boardStages','L1');choose('boardFilters','需处理');
 const row=$('boardRows').children.find(row=>row.children[1].children[0].textContent==='one');
 assert.match(row.children[1].children[1].textContent,/GEO/);
 assert.equal(row.children[4].children[0].className,'noteLink');
});

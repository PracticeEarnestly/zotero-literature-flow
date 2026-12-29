const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const health=vm.runInNewContext(fs.readFileSync('addon/content/health.js','utf8')+'; LFHealth');
function setup(){
  let next=0,digest='A',files=new Set(['/main']),calls=0;
  const state={tasks:[]},parent={id:1,libraryID:1,key:'PARENT',getAttachments:()=>[2],isRegularItem:()=>true,getField:()=>''};
  const pdf={id:2,key:'PDF',getField:()=>'',getFilePathAsync:async()=>'/main',getAnnotations:()=>[],getNotes:()=>[],isImportedAttachment:()=>true};
  const items=[null,parent,pdf],Zotero={Libraries:{get:()=>({filesEditable:true}),userLibraryID:1},Reader:{_readers:[]},
    Items:{getAll:async()=>[parent],get:id=>items[id],getAsync:async ids=>Array.isArray(ids)?ids.map(i=>items[i]):items[ids]}};
  const IOUtils={read:async()=>Buffer.from('%PDF-1.6'),stat:async()=>({size:4096,lastModified:1}),exists:async p=>files.has(p)};
  const ft={batchLimit:()=>2,integrity:async()=>'damaged',repairDamaged:async(p,a,folder,guard,reserve,local,opt)=>{
    assert(guard());calls++;
    if(!opt.restore){await reserve();assert.equal(opt.allowSubmit(),false);}
    const file='PDF-'+calls+'.pdf';files.add(folder+'/'+file);
    await opt.onBackup({file,source:opt.restore?'restore':'oa',size:4096,damaged:digest==='A'});
    digest=digest==='A'?'B':'A';return {source:'oa',pages:21};
  }};
  const h=health({Zotero,IOUtils,PathUtils:require('node:path').posix,engine:{state,save:async()=>{},canRun:()=>true},dir:'/profile',
    scope:()=> 'user:1',allowed:()=>true,bound:()=>false,selected:async()=>[parent],isFilePDF:a=>a===pdf,
    uuid:()=>String(++next),hash:s=>s,pdfDigest:async()=>digest,acquisitionModule:()=>ft,fulltextAttempts:new Map()});
  return {h,ft,parent,pdf,state,Zotero,calls:()=>calls,edit:()=>digest='edited'};
}
test('selection scan is offline, single-use, stale files and protected items cannot be replaced',async()=>{
  const f=setup(),s=await f.h.scan({},true,false);
  assert.equal(s.checked,1);assert.equal(f.calls(),0);
  f.edit();
  const ids=[s.rows[0].id];
  assert.equal((await f.h.repairBatch(s.token,ids))[0].reason,'waiting-pdf-repair-changed');
  await assert.rejects(f.h.repairBatch(s.token,ids));assert.equal(f.calls(),0);
  f.pdf.getAnnotations=()=>[1];
  const b=await f.h.scan({},false,true);assert.equal(b.rows[0].reason,'notes');assert(!b.rows[0].id);
});
test('batch does not submit JLSS or create reading tasks and undo prevents an automatic repair loop',async()=>{
  const f=setup();f.state.repairDelivery=true;
  const s=await f.h.scan({},false,true);
  assert.equal((await f.h.repairBatch(s.token,[s.rows[0].id]))[0].pages,21);
  assert.equal(f.state.tasks.length,0);
  const [r]=await f.h.history();assert(r.available);assert.equal(r.status,'committed');
  await f.h.undo(r.id);await assert.rejects(f.h.undo(r.id));
  await assert.rejects(f.h.run(f.parent,f.pdf,()=>true),/restored/);
  assert.equal(f.calls(),2);const [redo]=await f.h.history();
  await f.h.undo(redo.id);assert.equal(f.calls(),3);assert.equal(Object.keys(f.state.pdfRepairAttempts).length,0);
});
test('delivery poll persists one submission, keeps a separate retry clock and stops on cancellation',async()=>{
  const f=setup();f.state.repairDelivery=true;
  let reserved=0;
  f.ft.repairDamaged=async(p,a,folder,guard,reserve,local,opt)=>{
    await reserve();
    if(!opt.submittedAt){assert(opt.allowSubmit());await opt.reserveSubmission(Date.now());reserved++;}
    throw Error('waiting-pdf-repair-delivery');
  };
  const run=()=>f.h.run(f.parent,f.pdf,()=>true);
  await assert.rejects(run(),/delivery/);
  const claim=Object.values(f.state.pdfRepairAttempts)[0];assert(claim.submittedAt);
  assert.ok(claim.next-claim.at>=600000 && claim.next-claim.at<610000);
  claim.next=1;await assert.rejects(run(),/delivery/);assert.equal(reserved,1);
  await assert.rejects(f.h.run(f.parent,f.pdf,()=>false),/changed/);
});
test('heartbeat only counts live unresolved exhausted PDF repairs once per paper',async()=>{
  const center=vm.runInNewContext(fs.readFileSync('addon/content/center.js','utf8')+'; LFCenter');
  const f=setup();const files=new Map();
  f.state.role='executor';f.state.paused=false;f.state.alerts={alertRepair:true};
  const sample={scope:'user:1',itemID:1,parent:'PARENT',reason:'review-pdf-repair-limit',status:'waiting'};
  f.state.tasks=[sample,{...sample,stage:'L2'},{...sample,archived:true},{...sample,status:'cancelled'}];
  const c=center({Zotero:f.Zotero,IOUtils:{exists:async()=>false,remove:async()=>{},writeUTF8:async(p,v)=>files.set(p,v)},
    PathUtils:require('node:path').posix,setTimeout:()=>0,clearTimeout:()=>{},dir:'/profile',engine:{state:f.state,alive:true},
    scope:()=>'user:1',uuid:()=>'id',hash:()=>'h',isFilePDF:()=>true,ft:()=>null});
  await c.start({mode:'publish'});await new Promise(resolve=>setImmediate(resolve));c.stop();
  const beat=JSON.parse(files.get('/profile/heartbeat.json'));
  assert.equal(beat.alerts.repairs,1);assert(!JSON.stringify(beat).includes('PARENT'));
});

test('quota and login waits recheck only the pending service, even before a submission',async()=>{
  for(const reason of ['quota','login']){
    const f=setup(),polls=[];f.state.repairDelivery=true;
    f.ft.repairDamaged=async(p,a,folder,guard,reserve,local,opt)=>{
      polls.push(opt.pollOnly);await reserve();
      throw Error('waiting-pdf-repair-'+reason);
    };
    const run=()=>f.h.run(f.parent,f.pdf,()=>true);
    await assert.rejects(run(),new RegExp(reason));
    const claim=Object.values(f.state.pdfRepairAttempts)[0];
    assert.equal(claim.count,0);claim.next=1;
    await assert.rejects(run(),new RegExp(reason));assert.deepEqual(polls,[false,true]);
  }
});
test('annotated targets cannot enter batch and consent is specific to one fresh preview',async()=>{
  const f=setup();
  let signature='sig',confirmed=0;
  f.pdf.getAnnotations=()=>[{}];
  f.ft.repairAnnotationHash=async()=>signature;
  f.ft.repairDamaged=async(p,a,folder,guard,reserve,local,opt)=>{
    assert.equal(opt.expectedAnnotations,'sig');assert.equal(opt.allowSubmit(),false);
    assert(guard());assert(opt.confirmAnnotations({count:1}));
    return {source:'local',pages:9,annotationCount:1};
  };
  const scan=()=>f.h.scan({},false,false),confirm=()=>{confirmed++;return true;};
  const s=await scan(),row=s.rows[0];
  assert.equal(row.reason,'annotated');assert(!row.id);assert(row.reviewID);
  await assert.rejects(f.h.repairBatch(s.token,[row.reviewID]));
  await assert.rejects(f.h.migrate(s.token,row.reviewID,'/file',null));
  const ok=await f.h.migrate(s.token,row.reviewID,'/file',confirm);
  assert.equal(ok.count,1);assert.equal(confirmed,1);
  await assert.rejects(f.h.migrate(s.token,row.reviewID,'/file',confirm));
  const t=await scan();signature='new';
  await assert.rejects(f.h.migrate(t.token,t.rows[0].reviewID,'/file',confirm),/annotations/);
  assert.equal(confirmed,1);
});

const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const C=require('../addon/content/core.js'),crypto=require('node:crypto');
const organize=vm.runInNewContext(fs.readFileSync('addon/content/editions.js','utf8')+'; LFEditions');
const title='Restoring publication files with reliable document verification',doi='10.1234/example';
const doc=(key,label)=>({key,text:label+' '+title+' DOI '+doi,available:true});
test('published text is preferred to manuscripts only for the right article',()=>{
  const p=doc('P','Version of Record'),a=doc('A','Accepted Manuscript');
  for(const label of ['preprint','accepted article','journal pre-proof','author manuscript','录用稿']){
    assert.equal(C.choosePDF([p,doc('A',label)],title,doi),'P');
  }
  assert.equal(C.choosePDF([p,{...a,text:a.text+'2'}],title,doi),null);
  assert.equal(C.choosePDF([p,{...a,text:a.text+' DOI 10.1234/other'}],title,doi),null);
  assert.equal(C.choosePDF([p,{...a,text:'Accepted Manuscript other paper'}],title,doi),null);
  assert.equal(C.choosePDF([a,p,doc('B','Version of Record')],title,doi),null);
  assert.equal(C.choosePDF([p,{...a,filename:'mmc1.pdf'}],title,doi),'P');
  assert.equal(C.edition(doc('B','Correction to'),title,doi).excluded,true);
  assert.equal(C.edition(doc('B','Supplementary Material'),title,doi).excluded,true);
});
function fixture(){
  const items=new Map(),storage=new Map(),state={auto:true,tasks:[]},ctx={};
  const key=i=>'K'+String(i).padStart(7,'0');
  function item(id,kind,parentItemID){
    const v={id,key:key(id),libraryID:1,parentItemID,kind,deleted:false,tags:[],data:'',note:'',
      isRegularItem:()=>kind==='paper',isEditable:()=>true,isStoredFileAttachment:()=>true,isNote:()=>kind==='note',
      getAttachments:()=>[...items.values()].filter(i=>!i.deleted&&i.parentItemID===id&&['pdf','zip'].includes(i.kind)).map(v=>v.id),
      getAnnotations:()=>[...items.values()].filter(i=>i.kind==='ann'&&i.parentItemID===id),
      getTags:()=>v.tags,getRelations:()=>({}),getNotes:()=>[],getNote:()=>v.note,setNote:s=>v.note=s,
      getField:k=>k==='DOI'?doi:kind==='paper'?title:'PDF',
      getFilePathAsync:async()=>id,loadAllData:async()=>{},save:async()=>{},hasEmbeddedAnnotations:async()=>!!v.embedded,
      attachmentFilename:'test.pdf',attachmentContentType:'application/'+kind};
    items.set(id,v);return v;
  }
  const parent=item(1,'paper'),keep=item(2,'pdf',1),copy=item(3,'pdf',1),draft=item(4,'pdf',1);
  keep.tags=[{tag:'preferred'}];keep.data=copy.data=doc('P','Version of Record').text;
  draft.data=doc('A','Accepted Manuscript').text;
  const a=item(5,'ann',3),b=item(6,'ann',4);
  a.annotationText=b.annotationText='<hi> &';a.annotationComment=b.annotationComment='<img src="external"/>';
  const zip=item(7,'zip',1),other=item(8,'zip',1);
  zip.forKey=draft.key;
  const engine={state,canRun:()=>!ctx.paused,controls:async o=>Object.assign(state,o),save:async()=>{}};
  const tools={lock:async(p,cb)=>cb(),digest:async id=>Buffer.isBuffer(items.get(id).data)?items.get(id).data.toString('hex'):items.get(id).data,markers:()=>true,
    content:i=>JSON.stringify([i.key,i.tags,i.annotationComment,i.note]),closed:()=>{if(ctx.open)throw Error('文件打开');},
    capture:a=>a.getAnnotations().map(r=>({id:r.id,key:r.key,index:0,next:false})),
    parse:async text=>({totalPages:1,text})};
  const ft={editionTools:()=>tools,record:()=>ctx.receipt};
  const Zotero={Item:function(kind){return item(Math.max(...[...items.keys()].filter(Number.isInteger))+1,kind);},
    Libraries:{get:()=>({filesEditable:true,hasTrash:true}),userLibraryID:1},Sync:{Runner:{}},
    Items:{getAll:async()=>[parent],getAsync:async id=>Array.isArray(id)?id.map(i=>items.get(i)):items.get(id),
      trash:async ids=>{for(const id of ids)items.get(id).deleted=true;}},
    DB:{valueQueryAsync:async()=>false,executeTransaction:async cb=>{ctx.transactions=(ctx.transactions||0)+1;await cb();}},
    debug:()=>{},logError:e=>{ctx.error=e;}};
  const IOUtils={copy:async(i,p)=>{if(ctx.backupError)throw Error('备份失败');items.set(p,{data:items.get(i).data});ctx.backup=p;},exists:async p=>typeof p==='number'||storage.size>0,read:async i=>items.get(i).data,
    stat:async()=>({type:'regular',size:100}),makeDirectory:async()=>{},getChildren:async()=>[...storage.keys()],
    writeJSON:async(k,v)=>{if(ctx.full)throw Error('磁盘已满');storage.set(k,structuredClone(v));},readJSON:async k=>structuredClone(storage.get(k))};
  const api=organize({C,Zotero,IOUtils,PathUtils:{join:(...a)=>a.join('/')},engine,dir:'dir',scope:()=> 's',allowed:()=>true,
    bound:()=>ctx.bound,selected:async()=>[parent],isFilePDF:a=>a.kind==='pdf',uuid:()=>crypto.randomUUID(),hash:x=>String(x),
    comparePages:async(x,y,n,stop)=>{ctx.compares=(ctx.compares||0)+1;return ctx.different||stop()?0:n;},
    acquisitionModule:()=>ft,autoExclusion:()=>ctx.excluded,
    inspectMinerU:async(p,pdf,z)=>{if(z.forKey!==pdf.key)throw Error();return {total:1,pdfHash:pdf.data,zipHash:z.data};}});
  return {api,items,ctx,state,a,b,keep,copy,draft,zip,other,parent,tools,Zotero};
}
test('same bytes move annotations, other layouts archive escaped text, ZIP matching and undo are exact',async()=>{
  const {api,a,b,copy,keep,draft,zip,other,items}=fixture();
  const preview=await api.scan();
  assert.equal(preview.rows[0].moved,1);assert.equal(preview.rows[0].notes,1);assert.equal(preview.rows[0].zips,1);
  const [result]=await api.apply(preview.token,[1,1]);assert.ok(result.journal,result.reason);
  assert.ok(copy.deleted&&draft.deleted&&zip.deleted&&!other.deleted&&!keep.deleted);
  assert.equal(a.parentItemID,keep.id);assert.equal(b.parentItemID,draft.id);
  const note=items.get(9);assert.match(note.note,/&lt;hi&gt;/);assert.doesNotMatch(note.note,/<img/);
  assert.equal((await api.history())[0].status,'committed');assert.equal((await api.scan()).rows.length,0);
  await assert.rejects(api.apply(preview.token,[1]),/失效/);
  await api.undo(result.journal);assert.ok(note.deleted&&!copy.deleted&&!zip.deleted&&!draft.deleted);assert.equal(a.parentItemID,copy.id);
  assert.equal((await api.history())[0].status,'restored');await assert.rejects(api.undo(result.journal),/无可恢复/);
});
test('stale previews, journal failures and changed ownership prevent any transaction',async()=>{
  for(const change of [f=>f.ctx.bound=true,f=>f.ctx.open=true,f=>f.ctx.full=true,f=>f.ctx.receipt={state:'review'},
      f=>f.ctx.paused=true,f=>f.copy.data='changed',f=>f.b.annotationComment='edited',f=>f.zip.forKey='bad',
      f=>f.draft.note='user note',f=>f.draft.embedded=true,f=>f.Zotero.Sync.Runner.syncInProgress=true]){
    const f=fixture(),p=await f.api.scan();change(f);
    const [result]=await f.api.apply(p.token,[1]);assert.ok(result.reason,String(change));assert.ok(!f.ctx.transactions);
    assert.ok(!f.draft.deleted&&!f.copy.deleted&&!f.zip.deleted);
  }
});
test('auto organizer snapshots existing attachments and honors exclusion, sync and undo hold',async()=>{
  const f=fixture(),{api,state,parent,copy}=f;
  const rows=[{parent,pdf:copy}];
  await api.reconcile(rows);assert.ok(!state.editionPending);
  copy.deleted=true;await api.setAuto(true);copy.deleted=false;
  await api.reconcile([{parent,pdf:f.keep}]);assert.equal(Object.keys(state.editionPending).length,0);
  await api.reconcile(rows);const task=Object.values(state.editionPending)[0];
  await api.tick();assert.ok(!copy.deleted);
  task.next=0;f.ctx.excluded=true;await api.tick();assert.equal(task.tries,1);assert.ok(!copy.deleted);
  task.next=0;f.ctx.excluded=false;await api.tick();assert.ok(copy.deleted);
  const [entry]=await api.history();assert.ok(entry.automatic);
  await api.undo(entry.id);await api.reconcile([{parent,pdf:{key:'NEW'}}]);
  assert.equal(Object.keys(state.editionPending).length,0);assert.ok(!copy.deleted);
});
test('edited archived notes cannot be discarded by undo',async()=>{
  const {api,items}=fixture(),p=await api.scan(),[result]=await api.apply(p.token,[1]);
  items.get(9).note+=' edited by user';await assert.rejects(api.undo(result.journal),/存档笔记/);assert.ok(!items.get(9).deleted);
});
test('matching first-page metadata alone is insufficient to move a cross-version annotation',async()=>{
  for(const same of [true,false]){
    const f=fixture();
    f.tools.parse=async text=>({text:text+'\fIdentical text',totalPages:2});
    f.tools.capture=a=>a.getAnnotations().map(r=>({id:r.id,key:r.key,index:1,next:false}));
    let calls=0;
    f.Zotero.PDFWorker={_enqueue:fn=>fn(),_query:async(type,{pageIndex})=>{
      assert.equal(type,'pdf.renderArea');assert.equal(pageIndex,1);
      const png=Uint8Array.from([137,80,78,71,...Array(32).fill(0),same?0:calls]);calls++;
      return {buf:png.buffer};
    }};
    const r=(await f.api.scan()).rows[0];
    assert.equal(r.moved,same?2:1);assert.equal(r.notes,same?0:1);
    assert.equal(calls,2);
  }
});
test('read selection may use stronger publication evidence while unmarked copies remain',async()=>{
  const p=doc('P','Version of Record'),unknown=doc('A','PDF');
  assert.equal(C.choosePDF([unknown,p],title,doi),'P');
  const f=fixture();f.draft.data=unknown.text;
  const preview=await f.api.scan();
  assert.deepEqual(Array.from(preview.rows[0].sources),[f.copy.key]);
  assert.equal(preview.rows[0].zips,0);
});
test('protected sources and non-verified ZIPs remain even when another copy is removable',async()=>{
  const f=fixture();f.draft.embedded=true;
  const preview=await f.api.scan();assert.equal(preview.rows[0].notes,0);
  const [result]=await f.api.apply(preview.token,[1]);assert.ok(result.journal);
  assert.ok(!f.draft.deleted&&!f.zip.deleted&&!f.other.deleted&&f.copy.deleted);
});
test('stopping cancels before work, and manual binding and an open reader block preview',async()=>{
  const f=fixture(),preview=await f.api.scan();
  assert.equal((await f.api.apply(preview.token,[1],()=>{},()=>true)).length,0);
  for(const flag of ['bound','open']){
    f.ctx[flag]=true;assert.ok((await f.api.scan()).rows[0].reason);f.ctx[flag]=false;
  }
  assert.ok(!f.ctx.transactions);
});

function toc(a){
  return '<p id="title"><strong>Contents</strong></p><ul style="list-style-type: none; padding-left:0px" id="toc">'+
    '<li><a href="zotero://open-pdf/0_'+a.key+'/1">Methods</a></li></ul>';
}
function directoryFixture(){
  const f=fixture();
  f.keep.note=toc(f.keep);f.copy.note=toc(f.copy);
  f.draft.data='third edition with insufficient evidence';
  return f;
}
test('self-linked contents on byte-identical files allow one duplicate, preserve third edition and undo',async()=>{
  const f=directoryFixture(),preview=await f.api.scan();
  assert.equal(preview.rows[0].tocCount,1);
  const [result]=await f.api.apply(preview.token,[1]);assert.ok(result.journal,result.reason);
  assert.ok(f.copy.deleted&&!f.draft.deleted&&!f.keep.deleted);
  assert.equal(f.keep.note,toc(f.keep));
  await f.api.undo(result.journal);
  assert.ok(!f.copy.deleted);assert.equal(f.copy.note,toc(f.copy));
});
test('foreign or edited links, differing notes, page overflow, external references and changed files block directory cleanup',async()=>{
  for(const change of [
    f=>f.copy.note+='memo',f=>f.copy.note=toc(f.keep),
    f=>f.copy.note=f.copy.note.replace('Methods','Results'),
    f=>{for(const a of [f.keep,f.copy])a.note=a.note.replace('/1">','/2">');},
    f=>f.copy.data+=' changed',f=>f.copy.tags.push({tag:'review'}),
    f=>f.Zotero.DB.valueQueryAsync=async(q,p)=>p[0]===f.copy.id,
    f=>{for(const a of [f.keep,f.copy])a.note+='<p>memo</p>';}
  ]){
    const f=directoryFixture();change(f);
    assert.ok((await f.api.scan()).rows[0].reason,String(change));
  }
});
function brokenFixture(prefix){
  const f=fixture();f.items.delete(f.draft.id);f.items.delete(f.a.id);f.items.delete(f.b.id);
  const start='%PDF-1.6\n'+'x'.repeat(1100);
  f.copy.attachmentFilename=title+'.pdf';
  f.copy.data=Buffer.from(start+(prefix?'':'old'));
  f.keep.data=Buffer.from(start+'complete%%EOF');
  f.tools.markers=data=>data.toString().endsWith('%%EOF');
  f.tools.digest=async id=>crypto.createHash('sha256').update(f.items.get(id).data).digest('hex');
  f.tools.parse=async()=>({text:doc('a','Version of Record').text,totalPages:1});
  return f;
}
test('broken prefix needs an intact sibling and a verified backup, undo restores the old key',async()=>{
  const f=brokenFixture(true),p=await f.api.scan();
  assert.ok(p.rows[0].damage.prefix);
  const [r]=await f.api.apply(p.token,[1]);assert.ok(r.journal,r.reason);
  assert.ok(f.copy.deleted&&!f.keep.deleted&&f.ctx.backup);
  await f.api.undo(r.journal);assert.ok(!f.copy.deleted);
});
test('non-prefix recovery needs explicit manual review and is never automated',async()=>{
  const f=brokenFixture(false);
  for(const answer of [undefined,()=>false,()=>Promise.resolve(true)]){
    const p=await f.api.scan();
    assert.equal(p.rows[0].damage.prefix,false);
    const [r]=await f.api.apply(p.token,[1],undefined,undefined,answer);
    assert.ok(r.reason&&!f.copy.deleted&&!f.ctx.transactions);
  }
  f.copy.deleted=true;await f.api.setAuto(true);f.copy.deleted=false;
  await f.api.reconcile([{parent:f.parent,pdf:f.copy}]);Object.values(f.state.editionPending)[0].next=0;
  await f.api.tick();assert.ok(!f.copy.deleted&&!f.ctx.transactions);
  const p=await f.api.scan(),[r]=await f.api.apply(p.token,[1],undefined,undefined,row=>row.damage.key===f.copy.key);
  assert.ok(r.journal&&f.copy.deleted&&!f.keep.deleted);
});
test('damaged files with notes, annotations, embedded markers, wrong identity or failed backup are retained',async()=>{
  for(const change of [f=>f.copy.note='memo',f=>f.copy.getAnnotations=()=>[{}],f=>f.ctx.backupError=true,
    f=>f.tools.parse=async()=>({text:'not the same article',totalPages:1}),
    f=>f.copy.data=Buffer.concat([f.copy.data,Buffer.from('/Subtype /Highlight')]),
    f=>f.copy.data=Buffer.from('no PDF')]){
    const f=brokenFixture(true);change(f);const p=await f.api.scan();
    if(!p.rows[0].reason)assert.ok((await f.api.apply(p.token,[1],undefined,undefined,()=>true))[0].reason);
    assert.ok(!f.copy.deleted&&!f.ctx.transactions,String(change));
  }
});
test('proof disclaimers and DOI punctuation do not cause publication or identity errors',()=>{
  const a=doc('A','Accepted for publication but has not been through copyediting. Differences between this version and the Version of Record.');
  assert.ok(!C.edition(a,title,doi).published);
  assert.equal(C.choosePDF([a,doc('B','Article')],title,doi),'B');
  for(const [v,id] of [['10.3390/abc123www.mdpi.com','10.3390/abc123'],[doi+')',doi],['10.1234/(foo)','10.1234/(foo)']])
    assert.ok(C.edition({text:title+' '+v},title,id).identity);
  for(const filename of ['41467_123_MOESM5_ESM.pdf','foo-supple.pdf','pr9_si_001.pdf','art-supinfo.pdf']){
    assert.equal(C.supplementaryPDF(filename),true);
  }
  for(const label of ['Table S1. Methods','S1 Support Information','1 Supporting Information','Peer review file'])
    assert.ok(C.edition(doc('A',label),title,doi).excluded);
  assert.ok(!C.edition(doc('A','See Fig. S1.'),title,doi).excluded);
});
function pairFixture(marked=false){
  const f=fixture();
  f.draft.deleted=true;f.zip.deleted=true;
  f.keep.embedded=marked;
  const text=f.keep.data;
  f.tools.parse=async()=>({text,totalPages:1});
  f.copy.data=Buffer.from('original');
  f.keep.data=Buffer.from('original plus');
  return f;
}
test('page match requires revalidation and retains the annotated original with explicit review',async()=>{
  const f=pairFixture(true);
  let p=await f.api.scan();
  assert.ok(p.rows[0].equivalence.marked);
  assert.ok((await f.api.apply(p.token,[1]))[0].reason);
  assert.ok(!f.copy.deleted);
  p=await f.api.scan();
  const [r]=await f.api.apply(p.token,[1],()=>{},()=>false,()=>true);
  assert.ok(r.journal,r.reason);assert.ok(f.copy.deleted&&!f.keep.deleted&&f.a.parentItemID===2);
  await f.api.undo(r.journal);assert.ok(!f.copy.deleted&&f.a.parentItemID===3);
});
test('page match is never run automatically and is blocked on changed evidence, annotations or failed backup',async()=>{
  for(const change of [f=>f.ctx.different=true,f=>f.ctx.backupError=true,f=>f.copy.embedded=true,
    f=>f.copy.tags.push({tag:'protected'}),f=>f.keep.data=Buffer.from('different')]){
    const f=pairFixture(true),p=await f.api.scan();
    change(f);
    const [r]=await f.api.apply(p.token,[1],()=>{},()=>false,()=>true);
    assert.ok(r.reason);assert.ok(!f.copy.deleted&&!f.ctx.transactions);
  }
  const f=pairFixture();f.copy.deleted=true;await f.api.setAuto(true);f.copy.deleted=false;
  await f.api.reconcile([{parent:f.parent,pdf:f.copy}]);
  Object.values(f.state.editionPending)[0].next=0;await f.api.tick();
  assert.ok(!f.ctx.compares&&!f.copy.deleted);
});
test('legacy caches are backed up but never trashed by name alone, cache drift blocks commit',async()=>{
  const f=pairFixture();f.other.attachmentFilename='LLM-for-Zotero-MinerU-cache-'+f.copy.key+'.zip';
  let p=await f.api.scan();assert.equal(p.rows[0].backups,1);assert.equal(p.rows[0].zips,0);
  f.other.data='changed';assert.ok((await f.api.apply(p.token,[1]))[0].reason);
  p=await f.api.scan();assert.ok((await f.api.apply(p.token,[1]))[0].journal);
  assert.ok(!f.other.deleted&&f.copy.deleted);
});

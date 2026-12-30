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
    comparePages:async(x,y,n,stop)=>{if(x.archiveOnly)return {pages:[{text:x.bytes,chars:[]}],marks:[],clean:true};ctx.compares=(ctx.compares||0)+1;return ctx.different||stop()?0:n;},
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
test('only reading uses bibliographic, HTML title and Oxford URL evidence',()=>{
  const name='β-glucan and the longer title about an experimental publication';
  const id='10.1093/test/abcd',url='https://academic.oup.com/test/advance-article/doi/'+id+'/6002797';
  const f={key:'first',text:name.slice(1)+' '+url,available:true};
  const p={key:'issue',text:name+' '+id+' 2021 | vol. 116 | no. 48 | 24285–24295',available:true};
  const meta={volume:'116',pages:'24285-24295'};
  assert.equal(C.choosePDF([f,p],name,id,meta),'issue');
  assert.equal(C.choosePDF([f,p],name,id),null);
  assert.ok(!C.edition(f,name,id).identity);
  for(const text of ['α'+f.text,f.text.replace('academic.oup.com','example.net'),f.text+' DOI 10.1234/not-it']){
    assert.equal(C.readingEvidence({text},name,id,meta).same,false);
  }
  assert.equal(C.choosePDF([f,p],name,id,{volume:'116',pages:'24285-24296'}),null);
  assert.ok(C.readingEvidence(p,name.replace('title','<i>title</i>'),id,meta).same);
});
test('license page and service tail are read-only projections, never a trash decision',async()=>{
  const head='Since January 2020 Elsevier has created a COVID-19 resource centre. Permissions granted.';
  const tail='Information about ordering reprints and subscriptions',page=title+' '+doi;
  const x=C.pageAlignment([head,page],[page]);
  assert.ok(x.extra&&x.offset===-1&&x.equal===1);
  assert.equal(C.pageAlignment([page],[head,page]).offset,1);
  assert.equal(C.pageAlignment([page,tail],[page]).extra,'期刊服务尾页');
  assert.equal(C.pageAlignment([page,'methods'],[page]).aligned,false);
  const f=pairFixture();f.tools.parse=async data=>data===f.copy.data?{totalPages:1,text:page}:{totalPages:2,text:head+'\f'+page};
  const p=await f.api.scan();assert.match(p.rows[0].reason,/前置说明页/);
  await assert.rejects(()=>f.api.apply(p.token,[1]));
  assert.ok(!f.copy.deleted&&!f.ctx.transactions);
});
test('simulated note links preserve original labels, distinguish conflicts and reject ambiguous quotes',()=>{
  const src={key:'AAAAAA11',pages:['Elsevier has created a COVID-19 resource centre. Permissions granted.',title]};
  const dst={key:'BBBBBB22',pages:[title]};
  const note='<a href="zotero://open-pdf/library/items/AAAAAA11?page=1418&amp;annotation=CCCCCC33">A</a>';
  const mark={key:'CCCCCC33',index:1,text:title,comment:'keep',type:'highlight',box:'1',color:'red'};
  const view=(m,target)=>C.reviewAnnotations(src,target,[mark],[{...mark,index:0,...m}],[note]).lines[0];
  const row=view({},dst);
  assert.ok(row.similar&&row.mapped&&row.from===2&&row.to===1);
  assert.equal(row.links[0].label,'1418');
  assert.ok(row.links[0].proposal.includes('BBBBBB22?page=1&annotation=CCCCCC33'));
  assert.match(view({comment:'edited'},dst).state,/冲突/);
  assert.match(view({color:'blue'},dst).state,/冲突/);
  assert.equal(view({},{...dst,pages:[title+title]}).links[0].proposal,'');
  assert.equal(view({},{...dst,pages:['other',title]}).to,2);
  assert.ok(row.draft.includes('AAAAAA11')&&row.draft.includes('keep'));
});
test('missing directory copied only onto incremental marked keeper, and edits block undo',async()=>{
  for(const edit of [false,true]){
    const f=pairFixture(true);f.a.parentItemID=4;f.keep.tags=[];f.copy.note=toc(f.copy);
    let p=await f.api.scan();assert.ok(p.rows[0].equivalence.copyTOC);
    assert.ok((await f.api.apply(p.token,[1]))[0].reason);
    p=await f.api.scan();
    const [r]=await f.api.apply(p.token,[1],undefined,undefined,()=>true);
    assert.ok(r.journal,r.reason);
    assert.equal(f.keep.note,toc(f.keep));assert.equal(f.copy.note,toc(f.copy));
    if(edit){f.keep.note+='edited';await assert.rejects(()=>f.api.undo(r.journal));assert.ok(f.copy.deleted);}
    else{await f.api.undo(r.journal);assert.ok(!f.keep.note&&!f.copy.deleted);}
  }
});
test('manual edge notice review requires full page verification at execution',async()=>{
  const f=pairFixture();f.a.parentItemID=4;f.keep.tags=[];f.keep.getField=k=>k==='url'?'https://academic.oup.com/':'PDF';
  f.tools.parse=async data=>({totalPages:2,text:[title+' '+doi+' '+data,title+' '+doi].join('\f')});
  let p=await f.api.scan();assert.ok(p.rows[0].equivalence.watermark);
  assert.ok((await f.api.apply(p.token,[1]))[0].reason&&!f.copy.deleted);
  p=await f.api.scan();f.ctx.different=true;
  assert.ok((await f.api.apply(p.token,[1],undefined,undefined,()=>true))[0].reason&&!f.copy.deleted);
});
test('migration rewrites only explicitly selected hrefs and preserves printed text and escapes',()=>{
  const a='ABCDEFG1',b='ABCDEFG2',ann='ANNOT111',other='ANNOT222';
  const link=(key,amp,tag)=>'<a class="link" href="zotero://open-pdf/library/items/'+key+'?page=1418'+amp+'annotation='+tag+'">p1418</a>';
  const before='<h2>'+a+'</h2>'+link(a,'&',ann)+link(a,'&amp;',ann)+link(a,'&',other);
  const rows=[{key:ann,from:2,to:1,label:'1418'}];
  const result=C.migrationLinks(before,a,b,rows);
  assert.equal(result.count,2);
  assert.equal(result.after,'<h2>'+a+'</h2>'+link(b,'&',ann).replace('page=1418','page=1')+
    link(b,'&amp;',ann).replace('page=1418','page=1')+link(a,'&',other));
  for(const html of [before+ann,before.replace('page=1418','page=5'),before.replace('href','data-href'),
    before.replace(a+'?page',b+'?page'),before.replace('annotation=','annotation%3D')]){
    assert.throws(()=>C.migrationLinks(html,a,b,rows));
  }
});
test('offset migration changes just page index, sort prefix and destination label',()=>{
  const pos={pageIndex:3,rects:[[45,25,65,55]]};
  const before={position:JSON.stringify(pos),label:'1420',sort:'00003|002781|00408'};
  const after=C.migrationPosition(before,4,3,'');
  assert.deepEqual(after,{label:'1420',sort:'00002|002781|00408',position:JSON.stringify({...pos,pageIndex:2})});
  assert.deepEqual(C.migrationPosition(after,3,4,'1420'),before);
  assert.equal(C.migrationPosition({...before,label:'4'},4,3,'').label,'3');
  assert.equal(C.migrationPosition(before,4,3,'1421').label,'1420');
  assert.equal(C.migrationPosition({...before,label:'4'},4,3,'xxi').label,'xxi');
  assert.equal(C.migrationPosition(before,4,3,'1421','1420').label,'1420');
  for(const broken of [{sort:'00001|000001|00001'},{sort:'missing'},{position:JSON.stringify({...pos,nextPageRects:pos.rects})}])
    assert.throws(()=>C.migrationPosition({...before,...broken},4,3,''));
  assert.throws(()=>C.migrationPosition(before,4,0,''));
});
test('a partial overlap is a review conflict even for different mark types',()=>{
  const a={key:'AAAAAA11',pages:[title]},b={...a,key:'BBBBBB22'};
  const src={key:'CCCCC111',index:0,text:title,box:'1',rects:[[1,1,10,10]],type:'highlight'};
  const dst={...src,key:'DDDDD222',type:'underline',box:'2',rects:[[9,2,11,10]]};
  const review=t=>C.reviewAnnotations(a,b,[src],[t]).lines[0];
  assert.ok(review(dst).conflict&&!review(dst).similar);
  assert.ok(!review({...dst,rects:[[10,1,20,2]]}).conflict);
  assert.equal(review(dst).targets[0].key,dst.key);
});

test('folio requires three consecutive unique marginal numbers including target',()=>{
  const rows=[1,2,3].map(page=>({page,numbers:[2021,1420+page]}));
  assert.equal(C.printedLabel(rows,2),'1422');
  assert.equal(C.printedLabel(rows,4),'');
  assert.equal(C.printedLabel(rows.slice(1),2),'');
  assert.equal(C.printedLabel(rows.map(r=>({...r,numbers:[...r.numbers,r.page]})),2),'');
});
test('migration evidence handles missing beta and advance URLs without authorizing trash',()=>{
  const beta='β-glucan '+title,doc={text:'-glucan '+title+' '+doi};
  assert.equal(C.migrationIdentity(doc,beta,doi),true);
  assert.equal(C.edition(doc,beta,doi).identity,false);
  assert.equal(C.migrationIdentity({...doc,text:'α'+doc.text},beta,doi),false);
  assert.equal(C.migrationIdentity({...doc,text:doc.text+' 10.1234/no'},beta,doi),false);
  const id='10.1093/rheumatology/keaa846';
  assert.equal(C.migrationIdentity({text:title+' https://academic.oup.com/rheumatology/advance-article/doi/'+id+'/6002797'},title,id),true);
});
test('reflow reconstructs lines only for an exact unique quote at the source selection',()=>{
  const text='This long unique quote includes 25 mg per day and 5 weeks.';
  const page=(s,y)=>C.glyphIndex([...s].map((c,i)=>[c,[i,y,i+1,y+8],i===15]),[0,0,300,200]);
  const src=page(text,12),dst=page(text,120),m={text,rects:[[0,12,100,20]]};
  const r=C.anchorQuote(m,src,[page('preface',3),dst]);
  assert.deepEqual(r.rects,[[0,120,16,128],[16,120,text.length,128]]);
  assert.equal(r.to,2);
  assert.equal(r.sort,'00001|000000|00072');
  assert.equal(C.anchorQuote({...m,rects:[[0,50,20,55]]},src,[dst]),null);
  for(const s of ['25 µg','2.5 mg','25 MG','2⁵ mg'])assert.equal(C.anchorQuote(m,src,[page(text.replace('25 mg',s),120)]),null);
  assert.equal(C.anchorQuote(m,src,[dst,dst]),null);
  assert.equal(C.anchorQuote(m,src,[page(text+text,4)]),null);
  assert.equal(C.overlapsRects([[1,0,2,5],[1,8,2,9]],[[1,5,2,8]]),false);
  assert.equal(C.overlapsRects([[1,0,2,5],[1,8,2,9]],[[1,4,2,8]]),true);
});

test('supplements and peer reviews are protected by origin, filename or first-page evidence',()=>{
  for(const x of [{url:'https://figshare.com/articles/Supplementary_Figure_from_A/files/123.pdf'},
    {url:'https://onlinelibrary.wiley.com/doi/suppl/10.1002/a'},
    {url:'https://example.org/Peer%20Review%20File/a.pdf'},
    {filename:'DataSheet_1.pdf'},{filename:'test_sm.pdf'},{filename:'article-s003.pdf'},
    {name:'MOESM2_ESM.pdf'},{text:'Supplemental Figure S1'},{text:'Peer review file'}]){
    assert.equal(C.edition(x,title,doi).excluded,true);
    assert.equal(C.choosePDF([{...x,key:'D'}],title,doi),null);
  }
  assert.equal(C.auxiliary({url:'https://example.org/doi/pdfdirect/10.1234/a?file=supplement'}),false);
  assert.equal(C.auxiliary({url:'https://www.cell.com/iscience/pdf/S2589-0042(24)00929-5.pdf'}),false);
});
test('only identical native geometry and metadata allow one-to-one consolidation',()=>{
  const v={type:'highlight',key:'ABCDEFGH',text:'a unique passage',comment:'original',tagData:'[]',color:'red',box:'1',label:'33',sort:'s',index:3};
  const t={...v,key:'23456789'};
  assert.deepEqual(C.conflictAction(v,[t]),{decision:'dedupe',target:t.key});
  assert.deepEqual(C.conflictAction(v,[{...t,comment:'translation'}]),{decision:'combine',target:t.key});
  for(const change of [{next:true},{author:'A'},{label:'4'},{tagData:'[1]'},{related:true},{text:'other'},{box:'2'},{color:'green'},{sort:'s2'}])
    assert.equal(C.conflictAction(v,[{...t,...change}]),null);
  assert.equal(C.conflictAction(v,[t,t]),null);
  const html='<blockquote>a unique passage<br>original <a href="zotero://open-pdf/library/items/ABCDEFG2?page=33&amp;annotation=ABCDEFGH">p33</a></blockquote>';
  assert.ok(C.archivedQuote(html,v,'ABCDEFG2'));
  assert.ok(!C.archivedQuote(html.replace('original',''),v,'ABCDEFG2'));
  const r={key:v.key,redirect:t.key,from:4,to:4,label:'33'};
  assert.equal(C.migrationLinks(html,'ABCDEFG2','ABCDEFG3',[r]).after,html.replace('ABCDEFG2?page=33&amp;annotation=ABCDEFGH','ABCDEFG3?page=4&amp;annotation=23456789'));
  assert.throws(()=>C.migrationLinks(html,'ABCDEFG2','ABCDEFG3',[{...r,redirect:v.key}]));
});
test('historical links only fall back to a verified page with matching markup',()=>{
  const src='<blockquote><span class="highlight">the well characterized population</span> (<a href="zotero://open-pdf/library/items/ABCDEFG2?page=33&annotation=ABCDEFGH">p33</a>)</blockquote>';
  const find=(html,region,existing=[])=>C.oldLinks(html,'ABCDEFG2',new Set(existing),new Map([['33',4]]),region);
  const m={text:'thewellcharacterizedpopulation',page:4};
  const [fix]=find(src,[m]);
  assert.equal(fix.mode,'exact');
  assert.equal(C.repairHrefs(src,[fix]),src.replace('33&annotation=ABCDEFGH','4'));
  assert.throws(()=>C.repairHrefs(src+src,[fix]));
  assert.equal(find(src,[m,m])[0].mode,'same-page');
  assert.equal(find(src,[{...m,text:'thewell-characterizedpopulation'}])[0].mode,'dash');
  for(const values of [[src,[m],['ABCDEFGH']],[src,[{...m,page:3}]],[src+src,[m]],[src.replace('well','other'),[m]],[src.replace('p33','p34'),[m]]])
    assert.equal(find(...values).length,0);
});

test('independent link review requires page evidence, ignores draft and supporting material',()=>{
  const first=title+' DOI '+doi;
  assert.ok(C.linkIdentity({},first,title,doi));
  for(const desc of [{filename:'study_supplement.pdf'},{url:'https://x.org/doi/suppl/study'}])
    assert.ok(!C.linkIdentity(desc,first,title,doi));
  for(const text of ['Peer review file\n'+first,'Accepted manuscript '+first,first+'2','10.1111/wrong '+first])
    assert.ok(!C.linkIdentity({},text,title,doi));
  const pages=['1','2','3'].map(n=>({view:[0,0,600,800],chars:[[n,[3,4,8,10],true]]}));
  assert.equal(C.linkPages(pages,null,'18975',[]).size,3);
  assert.equal(C.linkPages(pages.slice(0,2),null,'',[]).size,0);
  assert.equal(C.linkPages(pages,['12','13','14'],'12-14',[]).get('13'),2);
  assert.equal(C.linkPages(pages,['12','13','14'],'12-14',[{index:1,label:'12'}]).size,0);
  assert.equal(C.linkPages(pages,['12','13','14'],'12-15',[]).size,0);
});
test('links keep inequalities, valid annotation keys and displayed page numbers',()=>{
  const q='Analysis of a long passage with p < 0.01',pdf='ABC12345',key='ABCD1234';
  const url='zotero://open-pdf/library/items/'+pdf+'?page=21&amp;annotation='+key;
  const html='<blockquote><span class="highlight">'+q+'</span> <a href="'+url+'">p21</a></blockquote>';
  const page=C.glyphIndex([...q].map((c,i)=>[c,[i,0,i+1,1]]),[0,0,500,500]);
  const a={pdf,pages:[page],marks:[],embedded:[{type:'Highlight',index:0,rects:[[0,0,90,1]]}],labels:new Map([['21',1]])};
  const find=(change={},src=html)=>C.linkCandidates(src,{...a,...change});
  assert.equal(find()[0].mode,'exact');
  assert.equal(find({pages:[page,page]})[0].mode,'repeat');
  assert.equal(find({embedded:[]}).length,0);
  assert.equal(find({},html.replace('0.01','0.02')).length,0);
  assert.equal(find({},html+html).length,0);
  assert.equal(find({pdf:'XXYY1234'}).length,0);
  assert.equal(find({marks:[{key,label:'21',index:2}]}).length,0);
  const valid=find({marks:[{key,label:'21',index:0}]});
  assert.equal(valid[0].mode,'native');
  assert.equal(C.repairHrefs(html,valid),html.replace('page=21','page=1'));
  assert.equal(C.repairHrefs(html,find()),html.replace('page=21&amp;annotation='+key,'page=1'));
});
test('structured fallback preserves URI, exact position, citation and surrounding note',()=>{
  const q='Only a correctly positioned passage qualifies',pdf='ABC12345',key='ABCD1234';
  const page=C.glyphIndex([...q].map((c,i)=>[c,[i,0,i+1,1]]),[0,0,500,500]);
  const uri='http://zotero.org/users/42/items/'+pdf;
  const fields={attachmentURI:uri,pageLabel:'21',position:{pageIndex:0,rects:[[0,0,50,1]]},citationItem:{id:123}};
  const render=v=>'<span class="highlight" data-annotation="'+encodeURIComponent(JSON.stringify(v))+'">“'+q+'”</span> comment';
  const html=render({...fields,annotationKey:key});
  const args={pdf,uri,pages:[page],marks:[],embedded:[],labels:new Map([['21',1]])};
  const fixes=C.linkCandidates(html,args);
  assert.equal(fixes.length,1);
  const repaired=C.repairHrefs(html,fixes);
  assert.equal(repaired,render(fields));
  assert.equal(C.linkCandidates(repaired,args).length,0);
  for(const diff of [{marks:[{key}]},{uri:uri+'x'},{labels:new Map()}])
    assert.equal(C.linkCandidates(html,{...args,...diff}).length,0);
  for(const text of [html.replace('correctly','incorrectly'),html+html,html.replace('%7B','%XX')])
    assert.equal(C.linkCandidates(text,args).length,0);
});
test('reading classification distinguishes matching highlights, web prints and supplementary material',()=>{
  const role=(head,extra={})=>C.readingRole({...doc('x',head),...extra},title,doi);
  assert.equal(role('Research Highlights Original Article DOI 10.1111/other').role,'研究短评');
  assert.equal(role('Research Highlights doi:'+doi).role,'本条目短评');
  assert.equal(role('2026/11/7 08:51 Frontiers | All journals').role,'网页打印件');
  assert.equal(role('iScience, Volume 23 Supplemental Information').role,'补充材料');
  assert.equal(role('Primary',{filename:'Peer_Review_File.pdf'}).role,'评审文件');
  assert.equal(role('Primary',{filename:'DataSheet_1.pdf'}).main,undefined);
  assert.equal(role('Primary',{url:'https://test.invalid/bin/extra_esm.pdf'}).main,undefined);
});
test('read preference requires agreement, handles covers and never changes the removal selector',()=>{
  const a={...doc('A','Vol. 38, No. 2, February 2023, pp 300–312.'),count:1};
  const b={...doc('B','Online early'),count:1,marks:5};
  const pick=(a,b)=>C.readingPlan([a,b],title,doi,{volume:'38',pages:'300-312'}).key;
  assert.equal(pick(a,b),'A');
  assert.equal(C.choosePDF([a,b],title,doi),null);
  assert.equal(pick(a,{...b,available:false}),null);
  const cover={...a,key:'C',text:'Elsevier has created a COVID-19 resource centre permission\f'+a.text,count:2};
  assert.equal(pick(a,cover),'A');
  assert.equal(pick(a,{...cover,text:cover.text+' changed'}),null);
  assert.equal(pick({...b,marks:0,key:'D'},b),'B');
  assert.equal(pick({...b,key:'D'},b),null);
});
test('extract glyphs by center in quad order and suppress only known archive sources',()=>{
  const m={key:'BBBBBBBB',page:1,type:'Highlight',rects:[[0,0,2,1],[0,1,2,2]],fingerprint:'abcd'};
  const chars=[['B',[0,1,1,2]],['A',[0,0,1,1]],['x',[3,3,4,4]]];
  assert.equal(C.embeddedQuote(m,chars),'A B');
  assert.equal(C.embeddedQuote(m,chars.slice(1)),'');
  assert.equal(C.embeddedQuote({...m,type:'Square'},chars),'');
  const block='<blockquote><span class="highlight">A B</span><a href="zotero://open-pdf/library/items/BBBBBBBB?page=1">p1</a></blockquote>';
  assert.equal(C.embeddedArchived([block],{...m,quote:'AB'}),true);
  assert.equal(C.embeddedArchived([block],{...m,key:'AAAAAAAA',quote:'AB'}),false);
  assert.equal(C.embeddedArchived([block],{...m,quote:'AB',comment:'other'}),false);
});

test('late DOI requires article number, volume, repeated DOI, title and author evidence',()=>{
  const id='10.1234/science.abc1234',meta={volume:'12',pages:'eabc1234',authors:['Liang','Müller']};
  const release={key:'A',text:title+' Liang Muller 12, eabc1234\fbody\f'+id+'\f'+id,count:4,available:true};
  const early={...doc('B','First release: 2020'),text:'First release: 2020 '+title+' DOI '+id};
  const pick=d=>C.readingPlan([d,early],title,id,meta).key;
  assert.equal(pick(release),'A');
  for(const t of ['Muller','12,','eabc1234',id,title])assert.equal(pick({...release,text:release.text.replace(t,'other')}),null);
  assert.equal(pick({...release,name:'supplementary information.pdf'}),null);
  assert.equal(C.choosePDF([release,early],title,id),null);
});
test('reading evidence handles letter prefixes and abbreviated page ranges',()=>{
  for(const [pages,label] of [['L62-L64','34: L62–L64'],['134-136','34A:134–36']]){
    const p={...doc('A',label+' Müller Cheng'),count:3};p.text+='\fsecond\fthird';
    const role=d=>C.readingRole(d,title,doi,{authors:['Muller','Cheng'],volume:'34',pages});
    assert.ok(role(p).issue);
    assert.equal(role({...p,text:p.text.replace('\f',' Author Manuscript\f')}).draft,true);
    assert.ok(!role({...p,filename:'mmc1.pdf'}).main);
  }
});
test('detect ambiguous symbols and incomplete numbers without inventing characters',()=>{
  const m={type:'Highlight',rects:[[1,0,3,1]]};
  const chars=[...'177'].map((c,i)=>[c,[i,0,i+1,1]]);
  const s=C.embeddedSelection(m,chars);
  assert.equal(s.quote,'77');assert.match(s.warnings.join(),/数字/);
  for(const text of ['n ¼ 10','NF- B','100 mg','4-mm','4 uC','(133)- -D',',50%','\uf06d'])
    assert.ok(C.quoteRisks(text).length,text);
  assert.deepEqual(C.quoteRisks('100 μg'),[]);
});
test('a rotated selection orders lines inside one cell and ignores overlapping quads',()=>{
  const m={type:'Highlight',rects:[[1.1,0,2.1,3],[0,0,1,3],[0,0,1,3]]};
  const chars=[...'ABCDEF'].map((c,i)=>[c,[i<3?0:1.1,i%3,i<3?1:2.1,i%3+1]]);
  const v=C.embeddedSelection(m,chars);
  assert.equal(v.quote,'ABC DEF');assert.match(v.warnings.join(),/旋转/);
});
async function historical(){
  const f=fixture(),{api,a,copy,parent,Zotero}=f;
  Zotero.Notes={_editorInstances:[]};
  Object.assign(a,{annotationType:'highlight',annotationPosition:'{"pageIndex":0}',annotationText:'100 mg',annotationComment:'100 mg'});
  const note=new Zotero.Item('note');
  note.parentItemID=1;parent.getNotes=()=>[note.id];
  note.note='<blockquote><span class="highlight">100 mg</span><br>100 mg (<a href="zotero://open-pdf/library/items/'+copy.key+'?page=9&annotation='+a.key+'">p9</a>)</blockquote>';
  const review=await api.reviewSet(1);
  assert.equal(review.targets.length,1);
  const edit={...review.targets[0],after:'100 μg',commentAfter:'100 μg'};
  return {...f,note,edit,review};
}
test('historical correction preserves links, position, and guards undo against newer edits',async()=>{
  const {api,note,edit,review,a}=await historical(),before=note.note;
  const p=await api.previewCorrections(review.token,[edit]);
  const v=await api.applyCorrections(p.token,()=>true);
  assert.equal(note.note,before.replaceAll('100 mg','100 μg'));
  assert.equal(a.annotationText,'100 μg');assert.equal(a.annotationComment,'100 μg');
  a.annotationPosition='{"pageIndex":2}';
  await assert.rejects(api.undo(v.journal),/已修改/);
  a.annotationPosition='{"pageIndex":0}';
  await api.undo(v.journal);
  assert.equal(note.note,before);assert.equal(a.annotationText,'100 mg');
  assert.equal(a.annotationComment,'100 mg');
});
test('correction rejects wrong PDF, stale, duplicate, external or auxiliary targets',async()=>{
  const {api,review,edit,copy,a,note}=await historical();
  for(const x of [{sha256:'wrong'},{pdf:'another'},{page:9},{note:'another'},{mark:'another'},{before:'mismatch'}])
    await assert.rejects(api.previewCorrections(review.token,[{...edit,...x}]));
  await assert.rejects(api.previewCorrections(review.token,[edit,edit]));
  const p=await api.previewCorrections(review.token,[edit]);
  note.note+=' changed';
  await assert.rejects(api.applyCorrections(p.token,()=>true),/已修改/);
  assert.equal(a.annotationText,'100 mg');
  a.annotationIsExternal=true;
  assert.equal((await api.reviewSet(1)).targets.length,0);
  a.annotationIsExternal=false;copy.attachmentFilename='supplementary.pdf';
  assert.equal((await api.reviewSet(1)).targets.length,0);
});
test('paired correspondence is bounded by two independent DOI and author anchors',()=>{
  const a='Previous References\n'+title+'\nTo the Editor:\nThe last\nThis article is open access '+doi;
  const b='word.\nAuthor disclosures\nLin and Doe\nReferences\n1. First\n2. Second\nCopyright 2020\nReply to Lin and Doe\nFrom the Authors:\n10.5555/other';
  const clip=(s,authors=['Lin','Doe'])=>C.letterSlice(s,title,doi,authors);
  for(const sep of ['\n\n\n ','\n\n\n\f','\f']){
    const v=clip(a+sep+b);
    assert.equal(v.refs,2);
    assert.match(v.text,/last word/);
    assert.doesNotMatch(v.text,/Previous|Reply to|other|open access/);
  }
  const both=a+'\f'+b;
  for(const t of [both+'\f',both.replace('2. Second','3. Second'),both.replace('10.5555/other',doi),both.replace('Reply to','Response to'),both.replace('Lin and Doe','Lin and Jones')])assert.equal(clip(t),null);
  assert.equal(clip(both,['Doe']),null);
});
test('review prompts for manuscript pagination, missing supplements and glyph damage',()=>{
  assert.equal(C.versionWarnings('Page 8 of 12 Supplementary Figure S1 NF- B').length,3);
  assert.deepEqual(C.versionWarnings('Page 12 of 12'),[]);
  assert.ok(C.glyphEvidence('(133)--D and NF- B','\\rightarrow \\beta \\kappa'));
  assert.ok(!C.glyphEvidence('(133)--D and NF- B','\\rightarrow \\beta'));
  assert.equal(C.readingRole({...doc('S','Version of Record'),filename:'article-sup-0001-suppinfo1.pdf'},title,doi).role,'补充材料');
});

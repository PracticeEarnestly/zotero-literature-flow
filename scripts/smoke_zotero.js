/* SPDX-License-Identifier: AGPL-3.0-or-later */
function install(){}
function uninstall(){}
function shutdown(){}
function startup(){setTimeout(testFlow,1300);}
async function testFlow(){
  const dir=TEST_PROFILE,r={};
  if(Zotero.Profile.dir!==dir||Zotero.DataDirectory.dir!==dir+'/data'||Zotero.Users.getCurrentUserID())return;
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const expect=(ok,label)=>{if(!ok)throw Error(label);};
  try{
    await Zotero.initializationPromise;
    await Zotero.uiReadyPromise;
    const win=Zotero.getMainWindow(),doc=win.document;
    for(let i=0;i<30&&!doc.getElementById('fulltextflow-item');i++)await wait(250);
    const item=new Zotero.Item('journalArticle');item.setField('title','Synthetic article');await item.saveTx();
    await win.ZoteroPane.selectItem(item.id);
    await win.ZoteroPane.buildItemContextMenu();
    r.shortcut=doc.querySelectorAll('#zotero-itemmenu > #fulltextflow-item:not([hidden="true"])').length;
    expect(r.shortcut===1,'right-click menu');
    const menu=Zotero.MenuManager._menuManager.getCustomMenuOptions('main/library/item').find(m=>m.pluginID==='literatureflow@zotero.local');
    menu.menus[0].menus[2].onCommand(null,{items:[item],menuElem:doc.documentElement});
    await wait(1200);
    const panel=Array.from(Services.wm.getEnumerator(null)).find(w=>w.location.href.includes('zotero-literature-flow/content/panel'));
    const api=panel.arguments[0].api;
    expect((await api.queue()).role==='reader-standby','reader default');
    expect(panel.document.documentElement.scrollWidth<=panel.innerWidth,'horizontal overflow');
    expect(panel.document.getElementById('jumpCenter'),'dashboard navigation');
    const attach=()=>Zotero.Attachments.importFromFile({file:dir+'/fixture.pdf',parentItemID:item.id});
    const a=await attach(),b=await attach();
    const annotation=new Zotero.Item('annotation');
    annotation.libraryID=item.libraryID;annotation.parentItemID=b.id;
    annotation.annotationType='highlight';annotation.annotationText='Sample';annotation.annotationColor='#ffd400';
    annotation.annotationComment='Preserve this';annotation.annotationPageLabel='1';
    annotation.annotationPosition=JSON.stringify({pageIndex:0,rects:[[20,20,100,44]]});
    annotation.annotationSortIndex='00000|000001|00000';
    await annotation.saveTx();
    await win.ZoteroPane.selectItem(item.id);
    await api.openFulltext('duplicates');await wait(550);
    const dialog=Services.wm.getMostRecentWindow('fulltextflow:duplicates');
    const manager=dialog.arguments[0].wrappedJSObject;
    const result=await manager.scan('selected',()=>{});
    r.groups=result.groups.length;r.skipped=result.skipped;
    expect(r.groups===1,'scan');
    const merged=await manager.merge(result.groups[0].id,a.id,[b.id],'合并批注并清理');
    r.moved=merged.moved;
    expect(b.deleted&&annotation.parentItemID===a.id&&annotation.annotationComment==='Preserve this','merge');
    const log=await manager.history();
    await manager.restore(log[0].id,'恢复操作');
    r.undo=!b.deleted&&annotation.parentItemID===b.id&&annotation.annotationComment==='Preserve this';
    expect(r.undo,'undo');
    const c=await attach();
    const local=await c.getFilePathAsync();
    expect(local.startsWith(dir+'/data/storage/'),'fixture path');
    await IOUtils.remove(local);
    const missing=await manager.scan('selected',()=>{});
    expect(missing.missing?.some(file=>file.id===c.id&&file.stored),'missing');
    let calls=0;
    Zotero.Sync.Runner.downloadFile=async file=>{
      expect(file.id===c.id,'attachment identity');calls++;
      await IOUtils.copy(dir+'/fixture.pdf',local,{noOverwrite:true});
    };
    r.recovered=await manager.recoverFile(c.id);
    expect(r.recovered&&calls===1,'restore local copy');
    dialog.close();
    await api.configure({role:'executor',model:'fixture',baseURL:'FIXTURE_ENDPOINT'},'');
    const el=id=>panel.document.getElementById(id);
    el('reloadBoard').click();await wait(650);
    const active=el('boardStages').querySelector('button[aria-pressed="true"]');
    const css=node=>panel.getComputedStyle(node);
    expect(active&&css(active).backgroundColor!==css(active.nextElementSibling).backgroundColor,'active filter contrast');
    r.filterColor=css(active).backgroundColor;
    for(const width of [760,1000]){
      panel.resizeTo(width,760);await wait(250);
      expect(panel.document.documentElement.scrollWidth<=panel.innerWidth,'overflow '+width);
      const controls=Array.from(el('boardTools').querySelectorAll('button,input')).filter(n=>n.offsetWidth);
      for(const n of controls)for(const other of controls)if(n!==other){
        const a=n.getBoundingClientRect(),b=other.getBoundingClientRect();
        expect(a.right<=b.left||a.left>=b.right||a.bottom<=b.top||a.top>=b.bottom,'overlapping filters');
      }
    }
    r.layout=true;
    await api.configure({role:'executor',model:'Qwen3.8-27B-FP8',baseURL:'http://localhost:9527/v1'},'');
    for(let i=0;i<20&&el('reasoningSettings').hidden;i++)await wait(200);
    expect(!el('reasoningSettings').hidden,'effort controls');
    el('reasoningSettings').open=true;
    const checked=()=>Array.from(el('effortRows').querySelectorAll('input:checked'),n=>n.value).join('/');
    expect(checked()==='medium/medium/xhigh/medium','effort defaults');
    el('effortRows').querySelector('input[name="effort-L1"][value="low"]').click();
    el('saveEfforts').click();await wait(120);
    expect((await api.settings()).config.efforts.L1==='low','effort saved');
    el('resetEfforts').click();el('saveEfforts').click();await wait(120);
    expect((await api.settings()).config.efforts.L1==='medium','effort reset');
    for(const width of [760,1000]){
      panel.resizeTo(width,760);await wait(220);
      const choices=Array.from(el('effortRows').querySelectorAll('label'),n=>n.getBoundingClientRect());
      expect(choices.length===12&&choices.every(a=>a.width>0&&a.left>=0&&a.right<=panel.innerWidth),'effort bounds');
      for(const a of choices)for(const b of choices)if(a!==b)expect(a.right<=b.left||a.left>=b.right||a.bottom<=b.top||a.top>=b.bottom,'effort overlap');
    }
    r.efforts=checked();el('reasoningSettings').open=false;
    await api.configure({role:'executor',model:'fixture',baseURL:'FIXTURE_ENDPOINT'},'');
    const pref='extensions.zotero.fullTextFlow.retrievalStrategy';
    Zotero.Prefs.set(pref,'zotero_only');
    expect(Zotero.Prefs.get(pref)==='zotero_only','offline acquisition policy');
    await api.resume();await wait(1750);
    const bytes=await IOUtils.read(dir+'/published.pdf');
    r.compared=await panel.lfComparePages({bytes,marked:false},{bytes,marked:false},1,()=>false);
    expect(r.compared===1,'page check');
    try{await testEditions({dir,api,el,r,expect});}catch(e){r.editionError=String(e)+' '+String(e.stack).slice(0,450);}
    await testMigration({dir,panel,api,el,r,expect});
    await testRecovery({dir,panel,api,el,r,expect,wait});
    expect(!r.editionError,'edition test');
    const sample=new Zotero.Item('journalArticle');
    sample.setField('title','Restoring publication files with reliable document verification');
    sample.setField('DOI','10.1234/example');await sample.saveTx();
    const attachReading=file=>Zotero.Attachments.importFromFile({file:dir+'/'+file+'.pdf',parentItemID:sample.id});
    const marked=await attachReading('embedded'),plain=await attachReading('complete');
    const review=()=>api.reviewEditionSet(sample.id);
    const p=await review();
    expect(p.count===1&&p.key===marked.key&&p.native.length===1,'embedded preview '+JSON.stringify(p));
    const copied=await api.applyEditionSet(p.token,{native:true},v=>v.native===1);
    expect(plain.getAnnotations().length===1&&!(await review()).native.length,'native copy');
    await api.undoEdition(copied.journal);
    expect(!plain.getAnnotations().length&&!marked.deleted&&!plain.deleted,'native undo');
    const saved=await api.applyEditionSet((await review()).token,{archive:true,prefer:true},()=>true);
    const again=await review();
    expect(!again.key&&!again.count&&again.prior===marked.key,'archive idempotence');
    const n=await Zotero.Items.getAsync(sample.getNotes()[0]),html=n.getNote();
    n.setNote(html+'<p>Edit</p>');await n.saveTx();
    let blocked=false;try{await api.undoEdition(saved.journal);}catch(e){blocked=String(e).includes('已修改');}
    expect(blocked,'edited note protection');
    n.setNote(html);await n.saveTx();
    await api.undoEdition(saved.journal);
    expect(!sample.getNotes().length&&(await review()).key===marked.key,'reading undo');
    r.embedded=true;
    const beforeAudit=JSON.stringify((await api.queue()).tasks);
    const inspection=await api.auditLibrary();
    expect(inspection.checked>0&&inspection.eligible===0&&JSON.stringify((await api.queue()).tasks)===beforeAudit,'read-only audit');
    r.inspected=inspection.checked;
    el('wholeScan').click();
    for(let i=0;i<60&&el('wholeScan').disabled;i++)await wait(100);
    expect(el('wholeFilters').querySelectorAll('button').length>=10,'health filters '+el('wholeSummary').textContent);
    el('wholeFilters').querySelector('[data-group="all"]').click();
    const search=el('wholeSearch');
    search.value=sample.key;search.dispatchEvent(new panel.Event('input'));
    expect(el('wholeRows').children.length===1&&el('wholeRows').querySelector('.boardTitle').textContent===sample.getField('title'),'health search');
    search.value='';search.dispatchEvent(new panel.Event('input'));
    expect(JSON.stringify((await api.queue()).tasks)===beforeAudit,'health UI mutated queue');
    for(const width of [650,1000]){
      panel.resizeTo(width,760);await wait(180);
      const bounds=Array.from(el('wholeFilters').children,b=>b.getBoundingClientRect());
      for(const a of bounds)for(const b of bounds)if(a!==b)expect(a.right<=b.left+1||a.left>=b.right-1||a.bottom<=b.top+1||a.top>=b.bottom-1,'health filter overlap');
      expect(el('wholeReport').scrollWidth<=el('wholeReport').clientWidth+1,'health report overflow '+width);
    }
    r.healthCenter=true;
    const isolated=new Zotero.Item('note');
    isolated.parentID=sample.id;isolated.libraryID=sample.libraryID;
    isolated.setNote('<div><h3>[Literature Flow] L1 · Sample</h3><p>SUMMARY: Saved historical sentence.</p></div>');
    for(const tag of ['LF:Note','LF:Separate','LF:Stage:L1','LF:Recovered'])isolated.addTag(tag);
    await isolated.saveTx();
    const proof=(await api.view({selection:[sample.id],collections:[]},false)).items[0];
    expect(proof.levels.L1.state==='complete'&&proof.levels.L1.note===isolated.key,'standalone recovered note');
    r.separate=true;
    const target=new Zotero.Item('journalArticle');
    const linkTitle='Synthetic missing PDF '+('LongTitle'.repeat(18));
    target.setField('title',linkTitle);await target.saveTx();
    await win.ZoteroPane.selectItem(item.id);
    await api.action({selection:[target.id],collections:[]},false,'fill',1);
    const problem=()=>Array.from(el('problemList').querySelectorAll('.problem-link')).find(b=>b.textContent.includes(linkTitle));
    for(let i=0;i<45&&!problem();i++)await wait(300);
    expect(problem()?.querySelector('.hint')?.textContent.includes('PDF'),'problem target');
    for(const width of [650,1000]){
      panel.resizeTo(width,760);await wait(200);
      const row=problem().parentElement,actions=row.querySelector('.buttons');
      const a=problem().getBoundingClientRect(),b=actions.getBoundingClientRect();
      expect(a.width>0&&a.right<=panel.innerWidth&&row.scrollWidth<=row.clientWidth+1&&
        (a.right<=b.left+1||a.bottom<=b.top+1),'problem layout '+width);
    }
    const selected=()=>win.ZoteroPane.getSelectedItems()[0]?.id;
    problem().parentElement.querySelector('.buttons button').click();await wait(150);
    expect(!el('problemDetails').hidden&&selected()===item.id,'diagnosis must not navigate');
    for(const clickTarget of [()=>problem().querySelector('strong'),()=>problem().querySelector('.hint'),()=>el('problemDetails').querySelector('.problem-link')]){
      await win.ZoteroPane.selectItem(item.id);panel.focus();await wait(100);
      clickTarget().click();
      for(let i=0;i<20&&selected()!==target.id;i++)await wait(100);
      expect(selected()===target.id&&!panel.closed,'problem navigation');
    }
    const pending=(await api.queue()).tasks.find(t=>t.parent===target.key);
    expect(pending?.reason==='waiting-pdf'&&!pending.calls?.length,'navigation must not retry');
    r.problemNavigation=true;
    const subject=new Zotero.Item('journalArticle');
    subject.setField('title',sample.getField('title'));subject.setField('DOI','10.1234/example');await subject.saveTx();
    const attachment=await Zotero.Attachments.importFromFile({file:dir+'/identifier.pdf',parentItemID:subject.id});
    await Zotero.Fulltext.indexItems([attachment.id],{complete:true});
    await api.action({selection:[subject.id],collections:[]},false,'fill',1);
    const job=async()=>(await api.queue()).tasks.find(t=>t.parent===subject.key);
    for(let i=0;i<60&&(await job())?.status!=='completed';i++)await wait(300);
    expect((await job())?.status==='completed','fixture L1 '+(await job())?.reason);
    const currentRow=async()=>(await api.auditLibrary()).rows.find(row=>row.id===subject.id);
    const row=await currentRow(),offer=row.findings.find(f=>f.action);
    expect(offer,'GEO evidence '+JSON.stringify(row.findings));
    const note=await Zotero.Items.getAsync(subject.getNotes()[0]),original=note.getNote();
    expect(await api.fixGeo(offer.action,v=>v.right==='GSE41038'&&v.wrong==='GSE41538'),'GEO correction');
    await note.loadAllData(true);
    expect(note.getNote()===original.replace('GSE41538','GSE41038'),'single GEO correction persisted');
    expect(!(await job()).provenance.unmatchedSeries?.length,'GEO queue resolution');
    const changed=await currentRow();
    expect(changed.undo&&await api.undoGeo(changed,changed.undo,()=>true),'GEO undo');
    await note.loadAllData(true);
    expect(note.getNote()===original,'original GEO note restored');
    expect((await job()).provenance.unmatchedSeries[0]==='GSE41538','GEO warning restored');
    r.geoRoundTrip=true;
    // Simulate a lost derived OCR cache only in this disposable profile.
    const scan=new Zotero.Item('journalArticle');scan.setField('title','Local OCR persistence fixture');await scan.saveTx();
    const pdf=await Zotero.Attachments.importFromFile({file:dir+'/fixture.pdf',parentItemID:scan.id});
    const F=Zotero.Fulltext,content='Retention sentinelword with independent page text for local search.';
    const selection={selection:[scan.id],collections:[]};
    await F.setItemContent(scan.libraryID,pdf.key,{content,indexedPages:1,totalPages:1},0);
    await F.indexSyncedContent(pdf.id);
    expect(await api.manageOCR(selection,pdf.key,'save',info=>info.pages===1),'OCR backup');
    await Zotero.DB.executeTransaction(()=>F.clearItemWords(pdf.id));
    expect(!await IOUtils.exists(F.getItemCacheFile(pdf).path),'OCR fixture cache reset');
    expect(await api.manageOCR(selection,pdf.key,'restore'),'OCR restore');
    expect((await F.findItemsWithContent('sentinelword',scan.libraryID,[pdf.id])).includes(pdf.id),'OCR search');
    expect(!await api.manageOCR(selection,pdf.key,'restore'),'OCR no overwrite');
    r.ocrRoundTrip=true;
    panel.close();r.passed=true;
  }catch(e){r.error=String(e)+' '+String(e.stack).slice(0,450);}
  await IOUtils.writeUTF8(dir+'/check.json',JSON.stringify(r));
  Services.startup.quit(Services.startup.eAttemptQuit);
}

// All scenarios share one isolated profile and use an offline resolver.
async function testRecovery({dir,panel,api,el,r,expect,wait}){
  const A=Zotero.Attachments, chain=[];
  const httpDownload=Zotero.HTTP.download;
  const orig={downloadFile:A.downloadFile,downloadFirstAvailableFile:A.downloadFirstAvailableFile,getFileResolvers:A.getFileResolvers};
  const digest=path=>IOUtils.computeHexDigest(path,'sha256');
  const before=await digest(dir+'/truncated.pdf'),after=await digest(dir+'/complete.pdf');
  const create=async(withFile=true)=>{
    const parent=new Zotero.Item('journalArticle');
    parent.setField('title','Restoring publication files with reliable document verification');
    parent.setField('DOI','10.1234/example');await parent.saveTx();
    const args={selection:[parent.id],collections:[]};
    if(!withFile)return {parent,args};
    const file=await A.importFromFile({file:dir+'/truncated.pdf',parentItemID:parent.id});
    file.setField('url','https://example.invalid/original.pdf');await file.saveTx();
    return {parent,file,args,path:await file.getFilePathAsync()};
  };
  let broken=true;
  try{
    Zotero.HTTP.download=A.downloadFile=async()=>{chain.push('original');throw {status:403};};
    A.getFileResolvers=(_item,methods)=>methods.map(method=>({url:"https://example.invalid/"+method+".pdf",method}));
    A.downloadFirstAvailableFile=async(methods,path,opts)=>{
      const url='https://example.invalid/full.pdf';
      chain.push(methods[0].method);opts.onBeforeRequest(url);
      if(methods[0].method!=='oa')return false;
      await IOUtils.copy(dir+(broken?'/truncated.pdf':'/complete.pdf'),path);return {url};
    };
    const ctx={Zotero,Components,Services,IOUtils,PathUtils,TextEncoder:panel.TextEncoder,TextDecoder:panel.TextDecoder,setTimeout,clearTimeout};
    Services.scriptloader.loadSubScriptWithOptions('chrome://zotero-literature-flow/content/fulltext/module.js',{target:ctx,allowUnsafeURL:true});
    const ft=ctx.LFFullText;ft.permitted=()=>true;
    try {
    const {parent}=await create(false);
    await ft.engine.enqueueItems([parent]);
    expect(!parent.getAttachments().length&&ft.record(parent)?.state==='failed','truncated import');
    broken=false;await ft.engine.enqueueItems([parent]);
    r.downloadGate=parent.getAttachments().length===1&&ft.record(parent)?.state==='done';
    expect(r.downloadGate,'complete import '+ft.record(parent)?.nativeError);
    } catch(e){r.gateError=String(e);}
    const target=await create();
    chain.length=0;
    const scan=await api.scanPDFs(target.args,false,false);
    expect(scan.rows.length===1&&scan.rows[0].id&&!chain.length,'offline scan');
    const [done]=await api.repairBatch(scan.token,[scan.rows[0].id]);
    expect(done.reason==='repaired'&&done.pages===1&&await digest(target.path)===after,'repair '+done.reason);
    r.sources=chain.slice();expect(r.sources.join(',')==='original,doi,url,oa','resolver order');
    const [entry]=await api.repairHistory();
    await api.undoRepair(entry.id);expect(await digest(target.path)===before,'undo file');
    await api.undoRepair((await api.repairHistory())[0].id);
    r.rollback=await digest(target.path)===after&&target.parent.getAttachments().length===1;
    expect(r.rollback,'redo file');
    try {
    const subject=await create(),a=new Zotero.Item('annotation');
    a.libraryID=subject.parent.libraryID;a.parentItemID=subject.file.id;
    a.annotationType='highlight';a.annotationText='Restoring publication files';a.annotationColor='#ffd400';
    a.annotationComment='Preserve this';a.annotationPageLabel='1';
    a.annotationPosition=JSON.stringify({pageIndex:0,rects:[[20,717,154,731]]});
    a.annotationSortIndex='00000|000001|00000';await a.saveTx();
    const key=a.key;
    const preview=()=>api.scanPDFs(subject.args,false,false);
    const s=await preview(),row=s.rows[0];
    expect(row?.reviewID&&!row.id,'annotated selection '+row?.reason);
    const link=panel.arguments[0];link.selection=[subject.parent.id];link.collections=[];
    el('pdfHealth').open=true;
    await el('scanSelection').onclick();
    expect(el('healthRows').querySelectorAll('button').length===2&&!el('healthRows').querySelector('input'),'annotated buttons '+el('healthSummary').textContent);
    let decline;
    try{await api.migratePDF(panel,s.token,row.reviewID,false,()=>false,()=>false);}
    catch(e){decline=e.message;}
    expect(decline==='review-pdf-repair-declined'&&await digest(subject.path)===before,'decline '+decline);
    const t=await preview();
    const result=await api.migratePDF(panel,t.token,t.rows[0].reviewID,false,
      info=>info.count===1&&info.quotes===1&&info.pageNumbers.join(',')==='1'&&info.source==='oa',()=>false);
    expect(result.count===1&&await digest(subject.path)===after,'migrate');
    const [record]=await api.repairHistory();
    expect(record.annotationCount===1,'history');
    await api.undoRepair(record.id);expect(await digest(subject.path)===before,'annotated undo');
    await api.undoRepair((await api.repairHistory())[0].id);
    await a.loadAllData(true);await subject.file.loadAllData(true);
    r.annotationMigration=await digest(subject.path)===after&&a.parentID===subject.file.id&&a.key===key&&
      a.annotationComment==='Preserve this'&&subject.file.getAnnotations().length===1&&subject.parent.getAttachments().length===1;
    expect(r.annotationMigration,'annotation readback');
    }catch(e){r.migrationError=String(e)+' '+String(e.stack).slice(0,350);}
    const auto=await create();
    chain.length=0;
    await api.action(auto.args,false,'fill',1);
    for(let i=0;i<60&&await digest(auto.path)!==after;i++)await wait(450);
    r.automatic=await digest(auto.path)===after&&chain.join(',')==='original,doi,url,oa';
    expect(r.automatic,'automatic recovery '+chain.join(','));
    expect(r.downloadGate&&r.annotationMigration,'recovery checks');
  }finally{Zotero.HTTP.download=httpDownload;Object.assign(A,orig);}
}

async function testEditions({dir,api,el,r,expect}){
  expect(!el('autoOrganizePDF').checked&&el('editionSelection').onclick,'organizer UI');
  const parent=new Zotero.Item('journalArticle');
  parent.setField('title','Restoring publication files with reliable document verification');
  parent.setField('DOI','10.1234/example');await parent.saveTx();
  const attach=file=>Zotero.Attachments.importFromFile({file:dir+'/'+file,parentItemID:parent.id});
  const keep=await attach('published.pdf'),copy=await attach('published.pdf'),draft=await attach('accepted.pdf');
  keep.addTag('Keep');await keep.saveTx();
  async function annotate(src){
    const a=new Zotero.Item('annotation');a.libraryID=parent.libraryID;a.parentItemID=src.id;
    a.annotationType='highlight';a.annotationText='Restoring';a.annotationColor='#ffd400';
    a.annotationComment='Preserve <this> & details';a.annotationPageLabel='1';
    a.annotationPosition=JSON.stringify({pageIndex:0,rects:[[20,20,100,44]]});
    a.annotationSortIndex='00000|000001|00000';await a.saveTx();return a;
  }
  const a=await annotate(copy),b=await annotate(draft);
  async function cache(key){
    const filename=key+'.zip';
    const zip=Components.classes['@mozilla.org/zipwriter;1'].createInstance(Components.interfaces.nsIZipWriter);
    zip.open(Zotero.File.pathToFile(dir+'/'+filename),0x04|0x08|0x20);
    const entries={'_llm_source.json':{kind:'llm-for-zotero/mineru-cache-source',version:2,parentItemKey:parent.key,attachmentKey:key},
      'manifest.json':{totalPages:1},'content_list.json':[{page_idx:0}],'full.md':'Synthetic full text'};
    for(const [name,value] of Object.entries(entries)){
      const path=dir+'/'+name;
      await IOUtils.writeUTF8(path,JSON.stringify(value));
      zip.addEntryFile(name,0,Zotero.File.pathToFile(path),false);
    }
    zip.close();return attach(filename);
  }
  const removeZip=await cache(draft.key),keepZip=await cache(keep.key),otherZip=await cache('OTHERKEY');
  const args={selection:[parent.id],collections:[]};
  const preview=await api.scanEditions(args);
  r.editionPreview=preview.rows;
  expect(preview.rows[0]?.notes===1&&preview.rows[0]?.moved===1&&preview.rows[0]?.zips===1,'edition preview');
  const [action]=await api.applyEditions(preview.token,[parent.id]);
  expect(action.journal,'edition action '+action.reason);
  const note=Zotero.Items.get(parent.getNotes()[0]);
  expect(!keep.deleted&&copy.deleted&&draft.deleted&&removeZip.deleted&&!keepZip.deleted&&!otherZip.deleted,'trash');
  expect(a.parentItemID===keep.id&&b.parentItemID===draft.id&&note.getNote().includes('&lt;this&gt;'),'annotation preservation');
  expect(!(await api.scanEditions(args)).rows.length,'idempotence');
  await api.undoEdition(action.journal);
  expect(note.deleted&&!draft.deleted&&!copy.deleted&&!removeZip.deleted&&a.parentItemID===copy.id,'edition undo');
  const again=await api.scanEditions(args);
  expect(again.rows[0]?.backups===2,'source and destination cache archives');
  const [second]=await api.applyEditions(again.token,[parent.id]);
  expect(second.journal&&removeZip.deleted,'repeat trash');
  await removeZip.eraseTx();
  await api.undoEdition(second.journal);
  expect(!draft.deleted&&await api.restoreEditionCaches(second.journal)===1&&
    await api.restoreEditionCaches(second.journal)===0,'cache restore and idempotence');
  r.cacheRestored=true;
  r.editionSuccess=true;
  const tree=a=>'<p xmlns="http://www.w3.org/1999/xhtml" id="title"><strong>Contents</strong></p>'+
    '<ul xmlns="http://www.w3.org/1999/xhtml" style="list-style-type: none; padding-left:0px" id="toc">'+
    '<li><a href="zotero://open-pdf/0_'+a.key+'/1">Introduction</a></li></ul>';
  for(const v of [keep,copy]){v.setNote(tree(v));await v.saveTx();}
  draft.setNote('Manual note');await draft.saveTx();
  const toc=await api.scanEditions(args);
  expect(toc.rows[0]?.tocCount===1&&toc.rows[0]?.sources.length===1,'directory preview '+JSON.stringify(toc.rows));
  const [same]=await api.applyEditions(toc.token,[parent.id]);
  expect(same.journal&&copy.deleted&&!draft.deleted&&keep.getNote().includes(keep.key),'directory recovery '+same.reason);
  await api.undoEdition(same.journal);
  expect(!copy.deleted&&copy.getNote().includes(copy.key),'directory undo');r.contents=true;
  const paper=new Zotero.Item('journalArticle');
  paper.setField('title',parent.getField('title'));paper.setField('DOI',parent.getField('DOI'));await paper.saveTx();
  const full=await Zotero.Attachments.importFromFile({file:dir+'/complete.pdf',parentItemID:paper.id});
  const part=await Zotero.Attachments.importFromFile({file:dir+'/truncated.pdf',parentItemID:paper.id});
  const broken=await api.scanEditions({selection:[paper.id],collections:[]});
  expect(broken.rows[0]?.damage?.prefix,'prefix preview '+JSON.stringify(broken.rows));
  const [trashed]=await api.applyEditions(broken.token,[paper.id]);
  expect(trashed.journal&&part.deleted&&!full.deleted,'prefix removal '+trashed.reason);
  await api.undoEdition(trashed.journal);expect(!part.deleted&&!full.deleted,'prefix undo');r.damaged=true;
}

// Exercise both directions of the UI boundary: selecting migration candidates
// must not check trash checkboxes, and the API must reject implicit conflicts.
async function testMigration({dir,panel,api,el,r,expect}){
  const parent=new Zotero.Item('journalArticle');
  const title='Restoring publication files with reliable document verification';
  parent.setField('title',title);parent.setField('DOI','10.1234/example');await parent.saveTx();
  const attach=()=>Zotero.Attachments.importFromFile({file:dir+'/complete.pdf',parentItemID:parent.id});
  const a=await attach(),b=await attach();
  async function mark(pdf,text,comment,rect){
    const m=new Zotero.Item('annotation');
    m.libraryID=parent.libraryID;m.parentItemID=pdf.id;m.annotationType='highlight';
    m.annotationText=text;m.annotationComment=comment;m.annotationColor='#ffd400';m.annotationPageLabel='1';
    m.annotationPosition=JSON.stringify({pageIndex:0,rects:[rect]});m.annotationSortIndex='00000|000001|00000';
    await m.saveTx();return m;
  }
  const src=await mark(a,title,'source',[20,718,150,730]);
  const target=await mark(b,title,'other',[22,718,140,730]);
  const plain=await mark(a,'Synthetic sample for full text repair','plain',[20,678,155,692]);
  const note=new Zotero.Item('note');note.parentItemID=parent.id;note.libraryID=parent.libraryID;
  const html='<p><a href="zotero://open-pdf/library/items/'+a.key+'?page=1&amp;annotation='+src.key+'">page 1</a></p>';
  note.setNote(html);await note.saveTx();
  const args=panel.arguments[0];args.selection=[parent.id];args.collections=[];
  await el('editionSelection').onclick();
  const table=el('editionRows');
  expect(!table.querySelector('input.edition-choice')&&table.querySelector('button'),'review-only row');
  await table.querySelector('button').onclick();
  const block=[...table.querySelectorAll('details')].find(d=>d.querySelector('summary').textContent.startsWith(a.key+' → '+b.key));
  expect(block,'missing migration preview '+el('editionSummary').textContent);
  const select=[...block.querySelectorAll('button')].find(v=>v.textContent==='勾选无冲突项');
  expect(select,'missing safe selection');
  select.click();
  expect(!block.querySelector('[data-conflict="yes"]').checked&&block.querySelector('[data-conflict="no"]').checked&&
    el('editionApply').disabled&&el('editionAll').disabled,'migration checkbox isolation');
  const preview=()=>api.analyzeEditions(parent.id);
  const run=(p,decision,confirm=()=>true)=>api.migrateEditionAnnotations(p.token,a.key,b.key,[{key:src.key,decision}],confirm);
  const denied=async(fn,msg)=>{
    let err;try{await fn();}catch(e){err=e;}
    expect(err&&String(err).includes(msg),'expected '+msg+', got '+err);
  };
  await denied(()=>preview().then(p=>run(p,'move')),'冲突');
  const stale=await preview();
  src.annotationComment='changed';await src.saveTx();
  await denied(()=>run(stale,'keep-both'),'预览后');
  await denied(()=>preview().then(p=>run(p,'keep-both',()=>false)),'未确认');
  const ok=await preview();
  const result=await run(ok,'keep-both',v=>v.count===1&&v.conflicts===1&&v.links===1);
  expect(src.parentItemID===b.id&&plain.parentItemID===a.id&&target.annotationComment==='other'&&
    target.parentItemID===b.id&&note.getNote()===html.replace(a.key,b.key),'manual conflict resolution');
  await denied(()=>run(ok,'keep-both'),'失效');
  await el('editionHistory').onclick();
  expect(table.textContent.includes('批注迁移')&&table.textContent.includes('1 个链接'),'migration history');
  const after=note.getNote();
  note.setNote(after+'<p>edited</p>');await note.saveTx();
  await denied(()=>api.undoEdition(result.journal),'引用笔记');
  expect(src.parentItemID===b.id&&note.getNote().includes('edited'),'undo cannot overwrite note');
  note.setNote(after);await note.saveTx();
  await api.undoEdition(result.journal);
  expect(src.parentItemID===a.id&&target.parentItemID===b.id&&note.getNote()===html&&!a.deleted&&!b.deleted,
    'restore migration');
  r.migrationReview=true;

  // Same quote, one line lower on the published page. Use actual PDF.js
  // glyphs and verify that the old annotation and links survive undo.
  const reflow=new Zotero.Item('journalArticle');
  reflow.setField('title',title);reflow.setField('DOI','10.1234/example');await reflow.saveTx();
  const attachFile=file=>Zotero.Attachments.importFromFile({file:dir+'/'+file+'.pdf',parentItemID:reflow.id});
  const initial=await attachFile('complete'),published=await attachFile('published');
  const highlight=await mark(initial,title,'reflow',[18,705,500,740]);
  const original=highlight.annotationPosition;
  const relocate=async decision=>{
    const review=await api.analyzeEditions(reflow.id);
    const line=review.pairs.find(p=>p.from===initial.key).lines[0];
    expect(line.canMove&&line.relocation,'reflow preview '+line.state);
    return api.migrateEditionAnnotations(review.token,initial.key,published.key,[{key:highlight.key,decision}],()=>true);
  };
  await denied(()=>relocate('move'),'冲突');
  const moved=await relocate('reanchor'),rect=JSON.parse(highlight.annotationPosition).rects[0];
  expect(highlight.parentItemID===published.id&&rect[1]>680&&rect[3]<718&&rect[2]>260,'new geometry');
  await api.undoEdition(moved.journal);
  expect(highlight.parentItemID===initial.id&&highlight.annotationPosition===original,'reflow undo');
  r.reflow=true;
}

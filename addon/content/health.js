/* SPDX-License-Identifier: AGPL-3.0-or-later */
// Profile-local only. The remote board never receives file paths or backup manifests.
var LFHealth = function({Zotero,IOUtils,PathUtils,engine,dir,scope,allowed,bound,selected,isFilePDF,
                          uuid,hash,pdfDigest,acquisitionModule,fulltextAttempts}){
  const state=engine.state, backupDir=PathUtils.join(dir,'pdf-repair-backups');
  const journal=state.pdfRepairJournal ||= [];
  const attempts=state.pdfRepairAttempts ||= {}, jobs=new Set(), previews=new Map();
  const keyOf=(parent,pdf)=>scope(parent.libraryID)+'/'+parent.key+'/'+pdf.key;
  const code=e=>/^(review|waiting)-pdf-repair-[a-z]+$/.test(e?.message)?e.message:'review-pdf-repair-storage';
  const changed=()=>Error('waiting-pdf-repair-changed');
  const revision=(parent,pdf,stat)=>hash(JSON.stringify(['multi-source-v1',stat.size,stat.lastModified,pdf.getField('url'),parent.getField('url'),parent.getField('DOI'),parent.getField('title')]));
  const safe=(parent,pdf,key)=>engine.canRun() && !parent.deleted && allowed(parent) && keyOf(parent,pdf)===key &&
    !bound(key.slice(0,key.lastIndexOf('/'))) && isFilePDF(pdf) && parent.getAttachments().includes(pdf.id);
  const single=(parent,pdf)=>!parent.getAttachments().some(id=>id!==pdf.id && isFilePDF(Zotero.Items.get?.(id)));
  const retryError=record=>{
    const e=Error(record.reason||'waiting-pdf-repair-network');
    if(e.message.startsWith('waiting-'))e.pdfRetryAt=record.next||record.at+21600000;
    return e;
  };
  function wake(parent){
    for(const t of state.tasks)if(t.scope===scope(parent.libraryID)&&t.parent===parent.key&&t.status==='waiting'&&
        /^(review|waiting)-pdf-repair/.test(t.reason)){
      t.nextAt=0;t.lastCheckedAt=0;delete t.pdfRetryAt;
    }
  }
  async function run(parent,pdf,guard,{local,restore,batch=false,expected,confirmAnnotations}={}){
    const ft=acquisitionModule(),key=keyOf(parent,pdf);
    const automatic=!local&&!restore&&!batch;
    const valid=()=>guard()&&safe(parent,pdf,key)&&(!automatic||state.autoRepairPDF!==false)&&
      (automatic||single(parent,pdf));
    if(automatic&&state.autoRepairPDF===false)throw Error('review-pdf-repair-disabled');
    if(!valid()||jobs.has(key))throw changed();
    jobs.add(key);
    let event;
    try{
      const path=await pdf.getFilePathAsync(),stat=await IOUtils.stat(path);
      const rev=revision(parent,pdf,stat);
      if(restore?.annotationHash && await ft.repairAnnotationHash(pdf)!==restore.annotationHash)
        throw Error('review-pdf-repair-annotations');
      if(expected && (expected.rev!==rev||expected.digest!==await pdfDigest(path)))throw changed();
      const previous=attempts[key],same=previous?.revision===rev, count=same?previous.count||0:0;
      const submittedAt=previous?.submittedAt;
      const delivery=automatic && state.repairDelivery===true;
      const enableFallback=delivery && !previous?.delivery && !submittedAt &&
        /^review-pdf-repair-(url|access|version|parse|identity|file)$/.test(previous?.reason||'');
      const network=!local&&!restore;
      if(network){
        if(previous?.hold && automatic)throw Error('review-pdf-repair-restored');
        if(same && !enableFallback && previous.reason?.startsWith('review-') && !(batch && previous.hold))throw retryError(previous);
        if(count>=3 && !submittedAt)throw Error('review-pdf-repair-limit');
        if(previous?.at && Date.now()<(previous.next||previous.at+21600000))
          throw retryError(same&&!enableFallback?previous:{at:previous.at,next:previous.next});
      }
      let claim;
      const reserve=async()=>{
        if(!valid())throw changed();
        claim={at:Date.now(),revision:rev,count:submittedAt?count:count+1,submittedAt,delivery,hold:previous?.hold};
        attempts[key]=claim;
        await engine.save();
      };
      const options={
        restore,submittedAt,expectedDigest:expected?.digest,
        expectedAnnotations:expected?.annotations,confirmAnnotations,
        pollOnly:same && previous.delivery===delivery &&
          /^waiting-pdf-repair-(quota|login|delivery)$/.test(previous.reason),
        // Background delivery needs a live task to poll. A scan never submits new requests.
        allowSubmit:()=>delivery && state.repairDelivery===true && valid(),
        reserveSubmission:async at=>{
          if(!claim||!valid())throw changed();
          claim.submittedAt=at||undefined;
          await engine.save();
        },
        onBackup:async record=>{
          if(!valid())throw changed();
          event={...record,id:uuid(),key,parentID:parent.id,attachmentID:pdf.id,at:Date.now(),status:'prepared'};
          journal.push(event);
          await engine.save();
        }
      };
      let result;
      try{
        result=await ft.repairDamaged(parent,pdf,backupDir,valid,reserve,local,options);
      }catch(e){
        const reason=code(e);
        if(claim){
          if(reason==='review-pdf-repair-declined'){
            if(previous)attempts[key]=previous;else delete attempts[key];
            await engine.save();throw Error(reason);
          }
          claim.reason=reason;
          if(/^waiting-pdf-repair-(delivery|quota|login)$/.test(reason)){
            claim.count=count;
            claim.next=Date.now()+(reason.endsWith('quota')?3600000:600000);
          }else if(/^waiting-pdf-repair-(network|incomplete)$/.test(reason)){
            if(submittedAt)claim.count=count+1;
            if(claim.count>=3)claim.reason='review-pdf-repair-limit';
          }else if(!/^review-pdf-repair-(access|file|version|parse|identity|delivery|url)$/.test(reason)){
            delete claim.reason;
          }
          await engine.save();
          if(claim.reason)throw retryError(claim);
        }
        throw Error(reason);
      }
      if(event)event.status='committed';
      if(restore){
        restore.undone=true;
        if(restore.damaged)attempts[key]={hold:true,reason:'review-pdf-repair-restored'};
        else delete attempts[key];
      }else delete attempts[key];
      fulltextAttempts.delete(pdf.id);wake(parent);
      await engine.save();
      return result;
    }finally{jobs.delete(key);}
  }

  // One attachment at a time, and only mark unambiguous main articles for repair.
  async function scan(args,recursive,library,progress=()=>{},stop=()=>false){
    const ft=acquisitionModule();
    const parents=library?await Zotero.Items.getAll(Zotero.Libraries.userLibraryID,true,false):
      await Zotero.Items.getAsync((await selected(args,recursive)).map(i=>i.id));
    const result={checked:0,ok:0,rows:[],stopped:false,limit:ft.batchLimit()},token=uuid(),targets=new Map();
    for(const parent of parents){
      if(stop()||!engine.canRun()){result.stopped=true;break;}
      if(!parent?.isRegularItem?.()||parent.deleted||!allowed(parent))continue;
      const pdfs=(await Zotero.Items.getAsync(parent.getAttachments())).filter(isFilePDF);
      for(const pdf of pdfs){
        if(stop()){result.stopped=true;break;}
        result.checked++;
        const key=keyOf(parent,pdf),row={title:parent.getField('title')||parent.key,pdf:pdf.key,reason:'unknown'};
        try{
          const path=await pdf.getFilePathAsync();
          if(!path||!await IOUtils.exists(path))row.reason='missing';
          else{
            const integrity=await ft.integrity(path);
            if(integrity==='valid-marker'){result.ok++;continue;}
            if(integrity==='damaged'){
              const stat=await IOUtils.stat(path),readers=Zotero.Reader?._readers;
              if(pdfs.length!==1||bound(scope(parent.libraryID)+'/'+parent.key))row.reason='ambiguous';
              else if(!pdf.isImportedAttachment?.()||!Zotero.Libraries.get(parent.libraryID)?.filesEditable)row.reason='protected';
              else if(!Array.isArray(readers)||readers.some(r=>r.itemID===pdf.id&&!r._isTabClosed))row.reason='open';
              else if(pdf.getNotes(true).length||pdf.getNote?.()?.trim())row.reason='notes';
              else if(stat.size<1024||stat.size>64*1024*1024||
                !String.fromCharCode(...await IOUtils.read(path,{maxBytes:1024})).includes('%PDF-'))row.reason='prefix';
              else{
                const digest=await pdfDigest(path);
                const target={parentID:parent.id,pdfID:pdf.id,key,digest,rev:revision(parent,pdf,stat)};
                if(pdf.getAnnotations(true).length){
                  row.reason='notes';
                  try{target.annotations=await ft.repairAnnotationHash?.(pdf);}
                  catch(e){row.reason=code(e);}
                  if(target.annotations){
                    row.reason='annotated';row.count=pdf.getAnnotations(true).length;row.reviewID=uuid();
                    targets.set(row.reviewID,target);
                  }
                }else{
                  row.reason=attempts[key]?.hold?'restored':'damaged';row.id=uuid();
                  targets.set(row.id,target);
                }
              }
            }
          }
        }catch{row.reason='unknown';}
        finally{if(result.checked%10===0)progress(result.checked);}
        result.rows.push(row);
      }
    }
    if(previews.size>=6)previews.delete(previews.keys().next().value);
    previews.set(token,targets);
    return {...result,token};
  }
  async function migrate(token,id,local,confirmAnnotations,stop=()=>false){
    const targets=previews.get(token),target=targets?.get(id);
    if(!target?.annotations||typeof confirmAnnotations!=='function')throw changed();
    targets.delete(id);
    const ft=acquisitionModule(),parent=await Zotero.Items.getAsync(target.parentID),pdf=await Zotero.Items.getAsync(target.pdfID);
    if(!parent||!pdf||keyOf(parent,pdf)!==target.key||!single(parent,pdf)||stop())throw changed();
    const idle=()=>!['review','native_search','downloading'].includes(ft.record?.(parent)?.state);
    if(!idle())throw Error('review-pdf-repair-blocked');
    if(await ft.repairAnnotationHash(pdf)!==target.annotations)throw Error('review-pdf-repair-annotations');
    const result=await run(parent,pdf,()=>!stop()&&idle(),{local,batch:true,expected:target,confirmAnnotations});
    return {source:result.source,pages:result.pages,count:result.annotationCount};
  }
  async function repairBatch(token,ids,progress=()=>{},stop=()=>false){
    const ft=acquisitionModule(),targets=previews.get(token),unique=[...new Set(ids)];
    if(!targets||!unique.length||unique.some(id=>!targets.has(id)||targets.get(id).annotations))throw Error('扫描结果已改变，请重新扫描');
    if(unique.length>ft.batchLimit())throw Error('每批最多 '+ft.batchLimit()+' 个附件，请减少勾选数量');
    const results=[];
    for(const id of unique){
      if(stop()||!engine.canRun())break;
      const target=targets.get(id);targets.delete(id);
      try{
        const parent=await Zotero.Items.getAsync(target.parentID),pdf=await Zotero.Items.getAsync(target.pdfID);
        if(!parent||!pdf||keyOf(parent,pdf)!==target.key||!single(parent,pdf))throw changed();
        const current=ft.record?.(parent);
        if(['review','native_search','downloading'].includes(current?.state))throw Error('review-pdf-repair-blocked');
        const r=await run(parent,pdf,()=>!stop(),{batch:true,expected:target});
        results.push({id,source:r.source,pages:r.pages,reason:'repaired'});
      }catch(e){results.push({id,reason:code(e)});}
      progress(results.length);
    }
    return results;
  }
  async function history(){
    acquisitionModule();
    const rows=[];
    for(const r of [...journal].reverse()){
      const parent=await Zotero.Items.getAsync(r.parentID);
      if(!parent||parent.deleted||!allowed(parent)||!r.key.startsWith(scope(parent.libraryID)+'/'+parent.key+'/'))continue;
      const available=/^[A-Z0-9]+-[a-zA-Z0-9]+\.pdf$/.test(r.file)&&await IOUtils.exists(PathUtils.join(backupDir,r.file));
      rows.push({id:r.id,title:parent.getField('title')||parent.key,at:r.at,pages:r.pages,source:r.source,
        annotationCount:r.annotationCount||0,size:r.size,available,undone:!!r.undone,status:r.status});
    }
    return rows;
  }
  async function undo(id){
    acquisitionModule();
    const r=journal.find(e=>e.id===id);
    if(!r||r.undone||r.status!=='committed')throw Error('该记录不可恢复');
    const parent=await Zotero.Items.getAsync(r.parentID),pdf=await Zotero.Items.getAsync(r.attachmentID);
    if(!parent||!pdf||keyOf(parent,pdf)!==r.key||!single(parent,pdf))throw changed();
    await run(parent,pdf,()=>!r.undone,{restore:r});

  }
  async function reveal(){
    acquisitionModule();
    if(!await IOUtils.exists(backupDir))throw Error('本机还没有备份目录');
    await Zotero.File.reveal(backupDir);
  }
  return {run,scan,repairBatch,migrate,history,undo,reveal};
};

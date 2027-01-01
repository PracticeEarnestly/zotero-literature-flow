/* SPDX-License-Identifier: AGPL-3.0-or-later */
// One reviewed stage per confirmation. The queue holds only fingerprints.
// Source, eligibility and notes must still match when the response arrives.
var LFRevision=function({C,Zotero,IOUtils,engine,pack,get,hash,pdfDigest,fulltextSource,uuid,
  isFilePDF,pdfRole,issueURL,protectedItem,historyStamp,read,responsePath,localQwen}){
  const s=engine.state,offers=new Map(),keyOf=i=>i.scope+'/'+i.key;
  const ensure=(ok,message='review-history-changed')=>{if(!ok)throw Error(message);};
  const fingerprint=x=>hash(JSON.stringify(x));
  async function candidate(id,pdfKey,stage,running){
    const item=await get(id),index=C.stages.indexOf(stage);
    ensure(!Zotero.Sync?.Runner?.syncInProgress,'waiting-history-sync');
    ensure(engine.canRun()&&s.auto&&localQwen()&&
      item?.writable&&!item.deleted&&!item.autoExcluded&&item.libraryID===Zotero.Libraries.userLibraryID&&
      index>=0&&!protectedItem(keyOf(item))&&!item.tags.some(t=>/^LF:(Request|Remote):/.test(t)));
    const level=C.target(C.rating(item.extra,item.tags,s.tagAdapter));
    ensure(level>index);
    const tasks=s.tasks.filter(t=>t.scope===item.scope&&t.parent===item.key&&t!==running);
    ensure(tasks.every(t=>t.status==='completed'&&!t.rolledBack),'存在取消、回退或未结束的任务');
    const levels=C.inspect(item,pack,tasks),current=levels[stage],gap=C.legacyGap(item,levels);
    ensure(C.stages.slice(0,index).every(k=>levels[k].state==='complete'),'请先核对或补齐前级笔记');
    const previous=[],same=tasks.filter(t=>t.stage===stage);
    let reason='补齐缺项',original;
    if(current.state==='complete'){
      const prior=same.find(t=>t.id===current.note.record?.task&&t.noteKey===current.note.key);
      ensure(prior&&prior.response===responsePath(prior.id,prior.generation),'仅支持有原始响应的错误来源');
      const e=await read(prior.response);
      ensure(e?.input?.complete&&e.generation===prior.generation&&e.input.pdfKey&&
        e.contract===pack.id&&prior.contract===pack.id&&(!e.task||e.task===prior.id)&&(!e.stage||e.stage===stage)&&
        (e.input.pdfKey===pdfKey||C.sourceRisk(e.input.text)),'原输入未确认异常，保留已有笔记');
      if(e.input.pdfKey===pdfKey)original=e.input;
      previous.push(...new Set([current.note.key,...(current.note.record.previous||[])]));
      reason='替换错误来源 '+e.input.pdfKey;
    }else{
      ensure(!same.length&&(current.state==='missing'||current.state==='review'&&gap?.stage===stage),'需人工核对旧笔记');
      if(current.state==='review')reason=gap.kind;
    }
    const parent=await Zotero.Items.getAsync(id),atts=await Zotero.Items.getAsync(parent.getAttachments());
    const pdf=atts.find(a=>a?.key===pdfKey);
    ensure(parent.key===item.key&&pdf&&pdf.parentItemID===id&&!pdf.deleted&&pdf.attachmentContentType==='application/pdf'&&![2,3].includes(pdf.attachmentLinkMode),'仅支持本条目的本地主文');
    const path=await pdf.getFilePathAsync();
    ensure(path&&await IOUtils.exists(path),'请先下载主文');
    const st=await IOUtils.stat(path);
    ensure(st.size>0&&st.size<=64*1024*1024,'PDF 过大或为空');
    const info=await fulltextSource(pdf,path,st);
    ensure(!info.reason,info.reason);
    const raw=await IOUtils.readUTF8(info.cache),doi=parent.getField('DOI');
    const ev=C.reviewSource(raw,item.title,doi);
    ensure(ev&&ev.text.length<=2000000,'未能同时核实题名、DOI 和主文内容');
    ensure(pdfRole(pdf)!=='published'||ev.kind!=='作者稿');
    if(ev.kind==='作者稿')ensure(!atts.some(a=>a.key!==pdfKey&&isFilePDF(a)&&pdfRole(a)==='published'),'请优先选择正式版');
    const mixed=C.mixedArticle(raw,item.title,doi,info.stats.total);
    ensure(!mixed||mixed.verified,'附录起始页无法核实，保留全文并暂停');
    if(original){
      ensure(mixed?.verified&&original.mode==='PDF_TEXT'&&original.text===raw&&
        original.coverage?.total===info.stats.total,'仅对已确认整篇送读的混排主文开放独立重读');
      reason='原输入含附录，仅重读正文';
    }
    ensure(isFilePDF(pdf)||mixed&&!issueURL(pdf)&&pdfRole(pdf)==='auto','独立附件已保护');
    const text=mixed?.text||ev.text;
    ensure(text.length<=pack.maxInputChars,'正文过长，需分段阅读');
    const summary=gap?.stage===stage?gap.summary:undefined;
    const proof={id,key:keyOf(item),level,stage,pdf:pdfKey,reviewed:true,state:current.state,
      stamp:historyStamp(item),digest:await pdfDigest(path),rawHash:hash(raw),hash:hash(text),
      revision:1+Math.max(0,...same.map(t=>t.revision||0)),previous,reason,kind:ev.kind,
      role:pdfRole(pdf),doi,glyph:ev.glyph,summaryHash:summary?hash(summary):undefined,
      section:mixed?.end,appendixPage:mixed?.first,pages:info.stats.total,attachments:atts.filter(a=>a&&!a.deleted&&a.attachmentContentType==='application/pdf').map(a=>a.key).sort()};
    const src={mode:'PDF_TEXT',text,complete:true,hash:proof.hash,pdfKey,pdfSelection:'reviewed',coverage:info.stats,imagesSent:0,
      originalHash:proof.rawHash,glyph:ev.glyph,section:mixed?.end,roundSummary:summary};
    return {proof,src,title:item.title,chars:text.length,excerpt:text.slice(0,360)};
  }
  async function preview(id,pdf,stage){
    const {proof,title,chars,excerpt}=await candidate(id,pdf,stage);
    const token=uuid();
    while(offers.size>=32)offers.delete(offers.keys().next().value);
    offers.set(token,{at:Date.now(),id,pdf,stage,stamp:fingerprint(proof)});
    return {...proof,title,chars,excerpt,token};
  }
  async function start(token,confirm){
    const a=offers.get(token);
    ensure(a&&Date.now()-a.at<900000&&!engine.busy,'请等待空闲后重新预览');
    offers.delete(token);
    const current=()=>candidate(a.id,a.pdf,a.stage);
    const v=await current();
    ensure(fingerprint(v.proof)===a.stamp);
    if(await confirm({...v.proof,title:v.title,chars:v.chars,excerpt:v.excerpt})!==true)return false;
    return engine.serial(async()=>{
      const {proof}=await current();
      ensure(fingerprint(proof)===a.stamp&&!engine.busy&&engine.canRun()&&!Zotero.Sync?.Runner?.syncInProgress);
      const item=await get(a.id);
      ensure(item&&keyOf(item)===proof.key&&historyStamp(item)===proof.stamp);
      const {stage,previous,revision}=proof;
      const task={id:uuid(),itemID:item.id,scope:item.scope,parent:item.key,logical:[proof.key,stage,revision].join('/'),
        stage,previous,revision,mode:'manual',generation:0,attempts:0,status:'queued',contract:pack.id,backfill:proof};
      s.tasks.push(task);
      try{await engine.save();}catch(e){s.tasks.splice(s.tasks.indexOf(task),1);throw e;}
      return task.id;
    });
  }
  async function input(t,item){
    const {savedHash,...ref}=t.backfill;
    const {proof,src}=await candidate(item.id,ref.pdf,t.stage,t);
    ensure(!Zotero.Sync?.Runner?.syncInProgress,'waiting-history-sync');
    ensure(!savedHash&&fingerprint(proof)===fingerprint(ref));
    return src;
  }
  return {preview,start,input};
};

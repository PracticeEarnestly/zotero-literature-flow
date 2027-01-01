/* SPDX-License-Identifier: AGPL-3.0-or-later */
// Read-only evidence and guarded, profile-local repair offers.
var LFReview = function({C,N,Zotero,IOUtils,PathUtils,engine,dir,pack,get,isFilePDF,
  fulltextSource,read,atomic,uuid,hash,zipInfo,protectedItem,responsePath,citationProof,canReadMixed,inspectMinerU,hintEmpty}){
  const refreshed=new Map();
  const s=engine.state, offers=new Map(), folder=PathUtils.join(dir,'health-backups');
  const idOf=i=>i.scope+'/'+i.key;
  const ensure=(ok,msg='内容、权限或任务状态已变化，请重新巡检')=>{if(!ok)throw Error(msg);};
  const descriptions={withdrawn:'撤回声明',abstract:'摘要网页',auxiliary:'补充材料或独立附件'};
  const report=(row,group,text,action)=>row.findings.push({group,text,...(action?{action}:{})});
  const serial=x=>hash(JSON.stringify(x));
  const stamp=n=>serial([n.id,n.key,n.html,[...n.tags].sort()]);
  const opened=id=>!Array.isArray(Zotero.Notes?._editorInstances)||Zotero.Notes._editorInstances.some(e=>(e.itemID||e._item?.id)===id);
  function guard(item,key){
    ensure(engine.canRun()&&!engine.busy&&!Zotero.Sync?.Runner?.syncInProgress&&item?.writable&&item.libraryID===Zotero.Libraries.userLibraryID&&!item.deleted&&
      idOf(item)===key&&!item.autoExcluded&&!protectedItem(key)&&
      !s.tasks.some(t=>t.scope===item.scope&&t.parent===item.key&&['running','ready_to_commit','queued','cancelled'].includes(t.status)));
  }
  function offer(row,data){
    const token=uuid();
    offers.set(token,{...data,id:row.id,key:row.key,at:Date.now()});
    while(offers.size>4096)offers.delete(offers.keys().next().value);
    return token;
  }
  function take(token,type){
    const ref=offers.get(token);
    ensure(ref&&ref.type===type&&Date.now()-ref.at<900000,'预览已过期，请重新巡检');
    return ref;
  }
  async function fileInfo(a){
    const path=await a.getFilePathAsync();
    if(!path||!await IOUtils.exists(path))return {problem:'文件尚未下载'};
    const st=await IOUtils.stat(path);
    if(!st.size)return {problem:'文件为空'};
    const info=await fulltextSource(a,path,st);
    const fingerprint=serial([a.id,a.key,a.parentItemID,path,st.size,st.lastModified]);
    if(info.reason)return {problem:info.reason==='waiting-stale-index'?'索引已过期':info.reason==='waiting-fulltext-cache'?'索引文件缺失':'页数覆盖不足',fingerprint};
    const cache=await IOUtils.stat(info.cache);
    if(cache.size>16*1024*1024)return {problem:'文本过大，需分段核对'};
    const text=await IOUtils.readUTF8(info.cache);
    return text.trim()?{text,fingerprint,total:info.stats?.total}:{problem:'索引为空',fingerprint};
  }
  async function checkCache(parent,z,atts,row){
    try{
      const path=await z.getFilePathAsync();
      if(!path||!await IOUtils.exists(path))return report(row,'cache',z.key+' · MinerU 缓存尚未下载');
      const st=await IOUtils.stat(path);
      if(!st.size){
        const pdf=z.attachmentFilename?.match(/^LLM-for-Zotero-MinerU-cache-([A-Z0-9]{8})\.zip$/i)?.[1];
        if(pdf&&row.files.length===1&&row.files[0]===pdf){
          const ref=s.cacheRepairs?.[row.key.split('/')[0]+'/'+z.key];
          const copy=ref&&atts.find(a=>a&&!a.deleted&&a.key===ref.zip);
          if(copy&&ref.pdf===pdf&&ref.parent===parent.key){
            const v=await inspectMinerU(parent,atts.find(a=>a.key===pdf),copy);
            if(v.pdfHash===ref.hash&&v.zipHash===ref.digest&&v.total===v.pdfPages&&!v.missingCount)
              return report(row,'aux',z.key+' · 已保留原空缓存，重建包 '+copy.key+' · '+v.total+' 页');
          }
          row.emptyZip={pdf,key:z.key};
          hintEmpty(z);
        }
        return report(row,'cache',z.key+' · MinerU 缓存为空，保留原件，可用同源完整 ZIP 重建');
      }
      if(st.size>64*1024*1024)return report(row,'cache',z.key+' · 缓存超过核验上限');
      const meta=zipInfo(path),pdf=atts.find(a=>!a.deleted&&a.key===meta.pdf&&a.parentItemID===parent.id);
      if(!pdf||pdf.attachmentContentType!=='application/pdf'||!meta.parent)return report(row,'cache',z.key+' · 未匹配来源 PDF');
      if(!isFilePDF(pdf))report(row,'aux',z.key+' · 独立附件缓存 '+pdf.key+'，保留并排除主文分析');
      if(meta.parent!==parent.key){
        const uri=Zotero.URI?.getItemURI?.(parent);
        const refs=parent.getRelationsByPredicate?.(Zotero.Relations?.replacedItemPredicate||'dc:replaces')||[];
        const merged=uri&&/^[A-Z0-9]{8}$/.test(meta.parent)&&uri.endsWith('/'+parent.key)&&
          refs.includes(uri.slice(0,-parent.key.length)+meta.parent);
        report(row,merged?'merged':'cache',z.key+' · '+(merged?'已追溯合并前父条目 ':'父条目不符 ')+meta.parent+' · PDF '+meta.pdf+'，保留缓存');
      }
    }catch{report(row,'cache',z.key+' · MinerU 缓存无法核验，保留原件');}
  }
  async function envelope(t){
    if(!t.response||t.response!==responsePath(t.id,t.generation)||!/^[a-z0-9-]+$/i.test(t.id))return null;
    const e=await read(t.response);
    if(!e||e.generation!==t.generation||e.contract!==pack.id||t.contract!==pack.id||
       e.task&&e.task!==t.id||e.stage&&e.stage!==t.stage||!e.input?.text||!e.input.complete)return null;
    return e;
  }
  // Locate a single text node inside the exact managed stage. No replacement
  // in tags, links, annotations, user additions, other stages or metadata.
  function patchBody(note,stage,wrong,right){
    const block=note.tags.includes('LF:Combined')?N.split(note).blocks[stage]:N.singleBody(note);
    const body=block.body;
    ensure(body&&note.html.indexOf(body)===note.html.lastIndexOf(body)&&body.includes(wrong));
    ensure(!/(?:https?:\/\/|zotero:\/\/)\S*$/i.test(body.split(wrong)[0]));
    const parts=body.split(/(<!--[\s\S]*?-->|<[^>]*>)/g);
    let count=0,protectedDepth=0;
    const re=new RegExp('(?<![a-zA-Z0-9_])'+wrong+'(?![a-zA-Z0-9_])','g');
    for(let i=0;i<parts.length;i++){
      if(i%2){
        if(/^<\/(?:a|code|pre|span|script|style)\b/i.test(parts[i]))protectedDepth--;
        else if(/^<(?:a|code|pre|span|script|style)\b/i.test(parts[i]))protectedDepth++;
      }else if(!protectedDepth)parts[i]=parts[i].replace(re,()=>{count++;return right;});
    }
    ensure(count===1&&body.split(wrong).length===2);
    return note.html.replace(body,()=>parts.join(''));
  }
  function replacement(text,wrong){
    const found=text.match(/\bGSE\d{4,10}\b/g)||[],ids=[...new Set(found)];
    const matches=ids.filter(v=>v.length===wrong.length&&[...v].filter((ch,i)=>ch!==wrong[i]).length===1);
    if(matches.length!==1)return;
    const right=matches[0];
    if(found.filter(id=>id===right).length<2)return;
    const pos=text.indexOf(right);
    return {right,excerpt:text.slice(Math.max(0,pos-65),pos+85).replace(/\s+/g,' ')};
  }
  function currentTask(t,levels){
    const part=levels[t.stage];
    return part?.state==='complete'&&part.note.key===t.noteKey&&part.note.record?.task===t.id&&
      part.note.record.revision===t.revision&&!t.rolledBack;
  }
  function propose(item,levels,t,e,wrong,source){
    if(item.libraryID!==Zotero.Libraries.userLibraryID||!currentTask(t,levels)||e.input.pdfSelection==='section'||e.input.mode!=='PDF_TEXT'||!source||source.risk||source.text!==e.input.text||
       !/^GSE\d{4,10}$/.test(wrong)||!C.seriesReview(source.text,C.validate(e.response,t.stage,pack).text).missing.includes(wrong))return;
    const n=levels[t.stage].note,change=replacement(source.text,wrong);
    if(!change||n.tags.includes('LF:Recovered')||!n.tags.includes('LF:Note')||!n.html.includes(wrong))return;
    const block=n.tags.includes('LF:Combined')?N.split(n).blocks[t.stage]:N.singleBody(n);
    const answer=C.validate(e.response,t.stage,pack).text;
    // Refuse a detached user addition even if it contains the same typo.
    const near=text=>text.replace(/\s+/g,'').split(wrong);
    const [left,right]=near(C.visible(block.body)),[prev,next]=near(C.visible(C.renderBody(answer)));
    if(next==null||right==null||!left.endsWith(prev.slice(-12))||!right.startsWith(next.slice(0,12)))return;
    const after=patchBody(n,t.stage,wrong,change.right);
    const pos=block.body.indexOf(wrong);
    return {type:'geo',task:t.id,stage:t.stage,wrong,...change,before:stamp(n),after:hash(after),
      evidence:serial([e.input.pdfKey,source.fingerprint,e.input.text,e.response.text]),note:n.key,
      context:C.visible(block.body.slice(Math.max(0,pos-65),pos+75)).trim()};
  }
  async function completed(row,item,t,levels,files){
    const add=(group,detail,token)=>report(row,group,t.stage+' · '+detail,token);
    refreshed.delete(t.id);
    if(t.rolledBack)return;
    const unavailable=reason=>{
      row.traces.push({stage:t.stage,note:t.noteKey,status:reason,matches:[]});
      add('review',reason+'，无法核验原输入');
    };
    if(!t.response)return unavailable('无已存响应');
    const part=levels[t.stage];
    if(part?.note?.record&&part.note.record.task!==t.id&&s.tasks.some(x=>x.id===part.note.record.task&&x.status==='completed'))return;
    const e=await envelope(t);
    if(!e)return unavailable('已存响应缺失或版本不符');
    const src=e.input,old=files.find(f=>f.key===src.pdfKey),risk=C.sourceRisk(src.text);
    const mixed=old?.mixed;
    if(mixed?.verified&&src.mode==='PDF_TEXT'&&src.text===old.text&&src.coverage?.total===old.pages&&currentTask(t,levels)){
      row.revisions.push(t.stage);
      add('source','原输入包含第 '+mixed.first+' 页起的附录，可独立重读正文 · '+src.pdfKey);
    }
    const changed=old?.text&&!old.mixed&&!old.risk&&!t.backfill?.reviewed&&src.pdfSelection!=='section'&&
      src.pdfSelection!=='article-main'&&old.text!==src.text;
    if((!old||changed)&&src.pdfKey&&!risk&&src.mode==='PDF_TEXT'){
      let status=old?'同键索引已变化':'附件已移除或无法定位';
      if(!old)try{
        const a=await Zotero.Items.getByLibraryAndKeyAsync(item.libraryID,src.pdfKey);
        if(a&&a.parentItemID===item.id&&a.libraryID===item.libraryID)
          status=a.deleted?'原附件在回收站':'原附件已作为独立材料保护';
      }catch{}
      const matches=[];
      for(const f of files){
        if(!f.text||f.risk||f.mixed||old&&f!==old)continue;
        const evidence=C.traceSource(src,f.text,item.title,row.doi,f.pages);
        if(evidence)matches.push({pdf:f.key,...evidence});
      }
      const proof=matches.length===1?matches[0]:null;
      const result=!proof?(matches.length?'多个候选，需人工选择':'没有可确认的同版候选'):
        proof.kind==='exact'?'文字逐字相同':proof.kind==='spacing'?'仅分页或空白不同':
        proof.kind==='footer'?'仅下载页脚及空白不同':proof.kind==='symbols'?'脚注或破折号不同，第 '+proof.markers.join('、')+' 页':
        '仍有正文差异，第 '+proof.diff.slice(0,10).join('、')+' 页';
      const details=proof?' → '+proof.pdf+' · '+proof.pages+' 页'+(proof.footers?' · '+proof.footers+' 页下载标记不同':''):'';
      row.traces.push({stage:t.stage,note:t.noteKey,original:src.pdfKey,status,matches});
      const group=old&&proof?.kind==='spacing'?'aux':'source';
      add(group,status+' · '+src.pdfKey+details+' · '+result+'。保留原笔记和来源记录');
    }
    if(risk)row.revisions.push(t.stage);
    if(risk)add('source','原输入为'+descriptions[risk]+' · '+src.pdfKey);
    else if(src.pdfKey&&!old&&src.mode!=='PDF_TEXT')add('source','原附件已移除或改为独立附件 · '+src.pdfKey);
    else if(mixed&&!mixed.verified)add('source','附录起始页尚未核实 · '+src.pdfKey);
    else if(old?.text&&src.mode==='PDF_TEXT'&&src.pdfSelection!=='section'&&
      !(src.pdfSelection==='article-main'&&mixed?.verified&&src.appendixPage===mixed.first&&src.text===mixed.text&&hash(old.text)===src.originalHash)&&
      !(t.backfill?.reviewed&&hash(old.text)===src.originalHash&&hash(src.text)===t.backfill.hash)&&
      old.text.replace(/\s/g,'')!==src.text.replace(/\s/g,''))add('review','当前索引与原输入不同 · '+old.key);
    if(old?.font&&t.backfill?.reviewed&&t.backfill.glyph&&currentTask(t,levels)&&
       t.backfill.pdf===old.key&&hash(old.text)===t.backfill.rawHash&&hash(src.text)===t.backfill.hash&&
       C.reviewSource(old.text,item.title,t.backfill.doi)?.text===src.text)old.checked=true;
    const better=src.pdfSelection==='section'?[]:files.filter(f=>f.key!==src.pdfKey&&f.primary&&
      (risk||!old||f.text.length>src.text.length*1.5||C.edition({text:src.text},item.title,'').draft));
    if(better.length)add('updated','有正式版候选 '+better.map(f=>f.key).join('、')+'，请对照原输入后决定是否重读');
    const answer=C.validate(e.response,t.stage,pack).text;
    const geo=C.seriesReview(src.text,answer);
    const unresolved=[];
    for(const id of geo.citations){
      let proof=false;
      if(old?.text===src.text&&old.pdf&&currentTask(t,levels)&&part.note.html.includes(id))
        try{proof=await citationProof(old.pdf,id,old.pages);}catch{}
      if(!proof){unresolved.push(id);add('geo','疑似引文连写 '+id+'，请核对原页');}
    }
    if(currentTask(t,levels)&&old?.text===src.text){
      refreshed.set(t.id,{generation:t.generation,note:t.noteKey,stamp:stamp(part.note),missing:geo.missing,citations:unresolved});
    }
    for(const id of geo.missing){
      if(currentTask(t,levels)&&!part.note.html.includes(id))continue;
      let change;
      try{change=propose(item,levels,t,e,id,old);}catch{}
      add('geo',id+' 未见于原输入'+(change?' · 候选 '+change.right:'，请人工核对'),
        change&&!row.cancelled.length&&!protectedItem(row.key)&&!item.autoExcluded?offer(row,change):null);
    }
    for(const unit of C.changedUnits(src.text,answer))add('review','浓度待核对 · '+unit);
  }
  async function inspect(row,item,parent,atts,tasks,levels){
    row.revisions=[];row.mixed=[];row.readable=[];row.parts=[];row.traces=[];
    row.doi=parent.getField('DOI');
    const mark=(f,a)=>{
      const m=f.text&&C.mixedArticle(f.text,item.title,row.doi,f.total);
      if(!m)return false;
      f.mixed=m;f.pages=f.total;f.key=a.key;f.pdf=a;
      row.mixed.push(a.key);
      row.parts.push({key:a.key,first:m.first,total:m.total,verified:m.verified});
      if(m.verified){
        report(row,'aux',a.key+' · 正文 1–'+(m.first-1)+' 页，附录 '+m.first+'–'+m.total+' 页。保留完整 PDF 与批注');
        if(C.reviewSource(f.text,item.title,row.doi)&&canReadMixed(a))row.readable.push(a.key);
      }else report(row,'review',a.key+' · 疑似混排，题名或分页不完整，暂停自动阅读');
      return true;
    };
    const gap=C.legacyGap(item,levels);
    if(gap&&C.stages.indexOf(gap.stage)<row.level){row.legacyHint=gap.kind;row.revisions.push(gap.stage);}
    row.findings=[];row.reindex=[];row.rating=C.rating(item.extra,item.tags,s.tagAdapter).value;
    const files=[],doi=parent.getField('DOI');
    for(const a of atts){
      if(!a||a.deleted||a.parentItemID!==parent.id)continue;
      if(a.attachmentContentType==='application/zip'&&/mineru/i.test([a.attachmentFilename,a.getField('title')].join(' '))){
        await checkCache(parent,a,atts,row);continue;
      }
      if(!isFilePDF(a)){
        if(row.aux.includes(a.key))try{
          const f=await fileInfo(a);
          if(mark(f,a))files.push(f);
        }catch{}
        continue;
      }
      try{
        const f=await fileInfo(a);f.key=a.key;files.push(f);
        if(f.problem){
          report(row,'index',a.key+' · '+f.problem);
          if(item.libraryID===Zotero.Libraries.userLibraryID&&f.fingerprint&&row.files.length===1&&!row.cancelled.length&&!item.autoExcluded&&!protectedItem(row.key)&&a.attachmentLinkMode!==2)
            row.reindex.push({key:a.key,token:offer(row,{type:'index',pdf:a.key,fingerprint:f.fingerprint})});
          continue;
        }
        const v=C.readingIdentity(f.text,item.title,doi);
        f.pdf=a;f.pages=f.total;
        if(!mark(f,a)&&!v.risk&&C.reviewSource(f.text,item.title,doi))row.readable.push(a.key);
        f.risk=v.risk;f.primary=!f.mixed&&v.identity&&!v.excluded&&!v.draft&&!v.risk;
        if(v.risk)report(row,'source',a.key+' · 疑似'+descriptions[v.risk]+'，请保留并核对主文');
        else if(v.font)f.font=true;
      }catch{report(row,'index',a.key+' · 无法核对本地文件');}
    }
    for(const t of tasks)if(t.status==='completed'){
      try{await completed(row,item,t,levels,files);}catch{report(row,'review',t.stage+' · 已保存的输出无法核验');}
    }
    if(row.mixed.length)for(const stage of C.stages){
      const part=levels[stage];
      if(part?.state!=='complete'||!part.note||tasks.some(t=>t.stage===stage&&t.status==='completed'&&!t.rolledBack&&
        (part.note.key===t.noteKey||part.note.record?.task===t.id)))continue;
      row.traces.push({stage,note:part.note.key,status:'缺少原始任务',matches:[]});
      report(row,'review',stage+' · 历史笔记缺少对应任务，无法确认是否读入附录，保留原笔记');
    }
    for(const f of files)if(f.font&&!f.checked)report(row,'review',f.key+' · 题名或正负号与索引不同，请对照原页');
    if(row.parts.some(m=>m.verified&&row.readable.includes(m.key)))row.revisions.push(...row.missing);
    row.revisions=C.stages.filter((stage,i)=>i<row.level&&(row.revisions.includes(stage)||row.level>1&&row.missing.includes(stage)));
    const last=[...(s.healthLog||[])].reverse().find(a=>a.key===row.key&&a.type==='geo'&&!a.undone);
    if(last&&item.notes.some(n=>n.key===last.note&&stamp(n)===last.after))row.undo=last.id;
    row.log=(s.healthLog||[]).filter(a=>a.key===row.key).slice(-6).reverse().map(({at,type,note,pdf,undone,stage,wrong,right})=>({at,type,note,pdf,undone,stage,wrong,right}));
    row.held=!!(row.cancelled.length||item.autoExcluded||protectedItem(row.key));
    row.severity=row.findings.some(x=>x.group==='source')?'source':row.findings.some(x=>x.group==='geo')?'geo':
      row.findings.some(x=>x.group==='updated')?'updated':row.active.length||row.issues.length&&!row.held||
      row.findings.some(x=>!['merged','aux'].includes(x.group))?'review':row.held?'held':row.missing.length?'history':'ok';
    if(row.findings.some(x=>!['merged','aux'].includes(x.group))){
      row.eligible=false;row.issues.push('请先复核巡检提示');
    }
  }
  async function checked(ref){
    const item=await get(ref.id);guard(item,ref.key);
    const parent=await Zotero.Items.getAsync(item.id);
    const pdfs=(await Zotero.Items.getAsync(parent.getAttachments())).filter(isFilePDF);
    const t=s.tasks.find(t=>t.id===ref.task&&t.parent===item.key&&t.scope===item.scope&&t.status==='completed');
    ensure(t);
    const e=await envelope(t),pdf=pdfs.find(a=>a.key===e?.input.pdfKey&&a.parentItemID===item.id);
    ensure(pdf);
    const f=await fileInfo(pdf);
    ensure(f.text&&!C.sourceRisk(f.text));
    const levels=C.inspect(item,pack,s.tasks),n=levels[ref.stage].note;
    const change=propose(item,levels,t,e,ref.wrong,f);
    ensure(change&&['right','note','before','after','evidence'].every(k=>change[k]===ref[k])&&!opened(n.id));
    return {item,n,html:patchBody(n,ref.stage,ref.wrong,ref.right)};
  }
  async function writeNote(item,n,html,entry,original){
    const key=idOf(item),id=uuid(),before=stamp(n),after=stamp({...n,html});
    await IOUtils.makeDirectory(folder,{ignoreExisting:true,permissions:0o700});
    await atomic(PathUtils.join(folder,id+'.json'),{key,note:n.key,html:n.html,before,after});
    await Zotero.DB.executeTransaction(async()=>{
      const current=await get(item.id),note=await Zotero.Items.getAsync(n.id);
      guard(current,key);
      ensure(note&&!note.deleted&&(note.parentID??note.parentItemID)===item.id&&note.libraryID===item.libraryID&&
        !opened(n.id)&&current.notes.some(x=>x.key===n.key&&stamp(x)===before)&&
        JSON.stringify(current.notes)===JSON.stringify(item.notes));
      note.setNote(html);await note.save();
      ensure(note.getNote()===html,'笔记格式发生变化，已停止保存');
    });
    if(original)original.undone=true;
    (s.healthLog||=[]).push({...entry,at:Date.now(),id,key,note:n.key,before,after});
    await engine.save();
    return true;
  }
  function correct(token,confirm){
    return engine.serial(async()=>{
      const ref=take(token,'geo'),{item}=await checked(ref);
      if(confirm({title:item.title,stage:ref.stage,note:ref.note,wrong:ref.wrong,right:ref.right,
        context:ref.context,excerpt:ref.excerpt})!==true)return false;
      const current=await checked(take(token,'geo'));
      offers.delete(token);
      const {stage,wrong,right,task}=ref;
      return writeNote(current.item,current.n,current.html,{type:'geo',stage,wrong,right,task});
    });
  }
  function undo(row,id,confirm){
    return engine.serial(async()=>{
      const entry=s.healthLog?.find(a=>a.type==='geo'&&a.id===id&&a.key===row.key&&!a.undone);
      ensure(entry&&/^[a-z0-9-]+$/i.test(id));
      const item=await get(row.id);guard(item,entry.key);
      const n=item.notes.find(n=>n.key===entry.note);
      ensure(n&&stamp(n)===entry.after&&!opened(n.id));
      const backup=await read(PathUtils.join(folder,id+'.json'));
      ensure(backup?.key===entry.key&&backup.note===n.key&&backup.after===entry.after&&
        stamp({...n,html:backup.html})===entry.before);
      if(confirm({title:item.title,note:n.key,wrong:entry.wrong,right:entry.right})!==true)return false;
      return writeNote(item,n,backup.html,{type:'undo',stage:entry.stage,original:id},entry);
    });
  }
  async function indexCandidate(token){
    const ref=take(token,'index'),item=await get(ref.id);guard(item,ref.key);
    const parent=await Zotero.Items.getAsync(item.id);
    const pdfs=(await Zotero.Items.getAsync(parent.getAttachments())).filter(isFilePDF);
    const a=pdfs[0];
    ensure(pdfs.length===1&&a.key===ref.pdf&&a.parentItemID===item.id&&a.attachmentLinkMode!==2);
    const f=await fileInfo(a);
    ensure(f.problem&&f.fingerprint===ref.fingerprint);
    guard(item,ref.key);
    return {a,item,ref,problem:f.problem};
  }
  function reindex(tokens,confirm){
    return engine.serial(async()=>{
      ensure(Array.isArray(tokens)&&tokens.length&&tokens.length<=10&&tokens.length===new Set(tokens).size);
      const preview=[];
      for(const token of tokens){
        const {item,a,problem}=await indexCandidate(token);
        preview.push(item.title+' · '+a.key+' · '+problem);
      }
      if(confirm(preview)!==true)return false;
      let ok=0,skipped=0;
      for(const token of tokens){
        let target;
        try{target=await indexCandidate(token);}catch{skipped++;continue;}
        const {a,ref}=target;offers.delete(token);
        let complete=false;
        try{
          await Zotero.Fulltext.indexItems([a.id],{complete:true});
          complete=!!(await fileInfo(a)).text;
        }catch{}
        if(complete)ok++;
        (s.healthLog||=[]).push({id:uuid(),key:ref.key,pdf:a.key,type:complete?'index':'incomplete',at:Date.now()});
        await engine.save();
      }
      return {ok,skipped,incomplete:tokens.length-ok-skipped};
    });
  }
  const notified=new Set();
  async function arrival(item,a){
    const k=idOf(item);
    if(!engine.canRun()||!item.writable||item.deleted||item.autoExcluded||protectedItem(k)||notified.has(k+'/'+a.key))return false;
    const history=s.tasks.filter(t=>t.parent===item.key&&t.scope===item.scope);
    if(history.some(t=>t.status==='cancelled'))return false;
    const done=history.filter(t=>t.status==='completed'&&!t.rolledBack);
    if(!done.length)return false;
    const levels=C.inspect(item,pack,history);
    const parent=await Zotero.Items.getAsync(item.id),f=await fileInfo(a);
    if(!f.text)return f.fingerprint?null:false;
    const v=C.readingIdentity(f.text,item.title,parent.getField('DOI'));
    if(!v.identity||v.risk||v.excluded||v.draft)return false;
    for(const t of done){
      if(!currentTask(t,levels))continue;
      const src=(await envelope(t))?.input;
      if(!src||src.pdfKey===a.key||src.pdfSelection==='section')continue;
      if(C.sourceRisk(src.text)||C.edition({text:src.text},item.title,'').draft||f.text.length>src.text.length*1.5){
        notified.add(k+'/'+a.key);return true;
      }
    }
    return false;
  }
  // Keep the immutable response and provenance. Only suppress the warning
  // when this exact managed note still contains the confirmed edit.
  function latest(t){
    const v=refreshed.get(t.id);
    if(v&&v.generation===t.generation&&v.note===t.noteKey)try{
      const p=Zotero.Items.get(t.itemID),n=Zotero.Items.getByLibraryAndKey(p.libraryID,t.noteKey);
      if(p.key===t.parent&&!p.deleted&&n&&!n.deleted&&(n.parentID??n.parentItemID)===p.id&&
        stamp({id:n.id,key:n.key,html:n.getNote(),tags:n.getTags().map(x=>x.tag)})===v.stamp)return v;
    }catch{}
  }
  const pendingCitations=t=>latest(t)?.citations??t.provenance?.possibleCitations;
  function pendingSeries(t){
    const ids=latest(t)?.missing??t.provenance?.unmatchedSeries;
    if(!ids?.length||!s.healthLog?.length)return ids;
    try{
      const fixes=s.healthLog.filter(e=>e.type==='geo'&&e.task===t.id&&!e.undone&&e.note===t.noteKey);
      if(!fixes.length)return ids;
      const p=Zotero.Items.get(t.itemID),n=Zotero.Items.getByLibraryAndKey(p.libraryID,t.noteKey);
      if(!n||n.deleted||(n.parentID??n.parentItemID)!==p.id||p.key!==t.parent)return ids;
      const html=n.getNote(),tags=n.getTags().map(v=>v.tag);
      if(!tags.includes('LF:Note')||tags.includes('LF:Archive'))return ids;
      const current=stamp({id:n.id,key:n.key,html,tags});
      if(!fixes.some(e=>e.after===current))return ids;
      return ids.filter(id=>html.includes(id)||!fixes.some(e=>e.wrong===id&&html.includes(e.right)));
    }catch{return ids;}
  }
  return {inspect,correct,undo,reindex,arrival,pendingSeries,pendingCitations};
};

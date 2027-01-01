/* SPDX-License-Identifier: AGPL-3.0-or-later */
// Repackage local MinerU output. No upload, shell, remote parser or PDF change.
var LFMinerU=function({Zotero,IOUtils,PathUtils,Components,C,dir,engine,scope,get,hash,uuid,
  pdfDigest,acquisitionModule,fulltextSource,isFilePDF,blocked,commit,suspended=()=>false}){
  const MiB=1024*1024,join=PathUtils.join.bind(PathUtils),file=p=>Zotero.File.pathToFile(p);
  const check=(ok,why='来源或执行状态已变化，已停止重建')=>{if(!ok)throw Error(why);};
  const lib=()=>Zotero.Libraries.userLibraryID;
  const key=()=>scope(lib()),state=engine.state;
  const busy=new Set(),retry=new Map();
  let next=0,cursor=0;
  const clean=v=>v.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  const ready=()=>!suspended()&&engine.canRun()&&state.auto&&!engine.busy&&!Zotero.Sync?.Runner?.syncInProgress;
  function settings(){
    const v=state.localMinerU;
    return v?.owner===key()?v:{};
  }
  async function configure(root,enabled){
    check(engine.canRun()&&typeof enabled==='boolean');
    if(root&&(enabled||settings().root!==root)){
      const f=file(root);check(f.isDirectory()&&!f.isSymlink(),'请选择本机 MinerU 的 attachment 目录');
    }
    check(!enabled||root,'请先选择解析目录');
    await engine.controls({localMinerU:{owner:key(),root,enabled}});
    next=0;cursor=0;metaAt=0;metaCursor=0;
    if(enabled)await tick();
  }
  async function bounded(path,limit){
    const f=file(path);
    check(f.exists()&&!f.isSymlink()&&f.isFile()&&f.fileSize>0&&f.fileSize<=limit,'缺少本地解析结果，或文件为空、过大、是链接');
    return f.fileSize;
  }
  function pageProof(raw,contents,total){
    const pages=C.indexPages(raw,total)?.pages;
    check(pages,'无法核对主文分页');
    const blocks=pages.map(()=>[]);
    for(const r of contents){
      if(['header','footer','page_number'].includes(r.type))continue;
      const words=[r.text,r.image_caption,r.table_caption,r.table_body,r.list_items].flat().filter(Boolean).join(' ');
      blocks[r.page_idx].push(words.replace(/<[^<>]{1,300}>/g,' '));
    }
    for(let i=0;i<total;i++){
      const original=clean(pages[i]),parsed=clean(blocks[i].join(' ')),hits=new Set();
      for(let j=0;j+20<=Math.min(parsed.length,3200)&&hits.size<2;j+=20){
        const phrase=parsed.slice(j,j+20);
        if(original.includes(phrase))hits.add(phrase);
      }
      check(hits.size>=2,'第 '+(i+1)+' 页缺少可核对的同源文本');
    }
  }
  function indexImages(manifest,contents,text){
    let pos=0;
    for(const row of contents){
      if(!row.img_path||!['image','table'].includes(row.type))continue;
      const table=row.type==='table',kind=table?'table':'figure';
      const caption=[row[row.type+'_caption']].flat().filter(Boolean).join(' ').slice(0,1500);
      const label=caption.match(/^(?:Fig(?:ure)?\.?|Table|图|表)\s*S?\d+[a-z]?\b/i)?.[0]||'';
      const path=row.img_path,page=row.page_idx;
      const section=manifest.sections.findLast(v=>v.page<=page)?.heading||'';
      manifest[table?'allTables':'allFigures'].push({label,baseLabel:label,path,caption,page,section});
      const at=text.indexOf(']('+path+')',pos);
      if(at<0)continue; // Tables may be represented inline as HTML.
      const start=text.lastIndexOf('![',at),end=at+path.length+3;
      if(start<pos||text.slice(start,at).includes('\n'))continue;
      manifest.figureBlocks.push({blockId:manifest.figureBlocks.length+':'+path,kind,imagePaths:[path],
        markdownStart:start,markdownEnd:end,contextStart:start,contextEnd:end,
        labelHints:label?[label]:[],captionHints:caption?[caption]:[]});
      pos=end;
    }
  }
  async function prepare(id,empty,root){
    const item=await get(id),parent=await Zotero.Items.getAsync(id);
    check(ready()&&item?.writable&&!item.deleted&&!item.autoExcluded&&item.libraryID===lib()&&
      item.key===parent.key&&Zotero.Libraries.get(lib()).filesEditable&&!blocked(item)&&
      !state.tasks.some(t=>t.parent===item.key&&t.scope===item.scope&&t.status!=='completed'));
    const atts=(await Zotero.Items.getAsync(parent.getAttachments())).filter(a=>a&&!a.deleted);
    const pdf=atts.find(a=>a.key===empty.pdf),old=atts.find(a=>a.key===empty.key);
    check(old?.isImportedAttachment?.()&&pdf?.isImportedAttachment?.()&&isFilePDF(pdf)&&
      pdf.parentItemID===id&&old.parentItemID===id&&atts.filter(isFilePDF).length===1&&
      old.attachmentContentType==='application/zip'&&old.attachmentFilename==='LLM-for-Zotero-MinerU-cache-'+pdf.key+'.zip'&&
      !atts.some(a=>a!==old&&a.attachmentContentType==='application/zip'&&/mineru/i.test(a.attachmentFilename+' '+a.getField('title'))),
      '需唯一主文及一个同源空缓存，保留已有文件');
    const emptyPath=await old.getFilePathAsync(),path=await pdf.getFilePathAsync();
    check(emptyPath&&path&&(await IOUtils.stat(emptyPath)).size===0);
    const stem=pdf.attachmentFilename.replace(/\.pdf$/i,'');
    check(root&&/^[A-Z0-9]{8}$/.test(parent.key)&&stem&&stem!=='.'&&stem!=='..'&&!/[/\\\x00-\x1f]/.test(stem));
    const base=join(root,parent.key,stem),folder=join(base,stem,'auto');
    for(const part of [root,join(root,parent.key),base,join(base,stem),folder]){
      const f=file(part);check(f.exists()&&!f.isSymlink()&&f.isDirectory(),'未找到同源解析目录，请确认本机 MinerU 已完成解析');
    }
    const md=join(folder,stem+'.md'),list=join(folder,stem+'_content_list.json'),origin=join(folder,stem+'_origin.pdf');
    const metadata=join(base,'mineru-manifest.json');
    await bounded(metadata,65536);
    const metaText=await IOUtils.readUTF8(metadata),meta=JSON.parse(metaText);
    check(meta.source==='attachment'&&meta.target_root===base&&meta.source_path?.endsWith('/'+parent.key+'/'+pdf.attachmentFilename)&&
      meta.markdown_files?.length===1&&meta.markdown_files[0]===stem+'/auto/'+stem+'.md','解析清单未对应当前父条目和文件');
    await bounded(path,64*MiB);await bounded(origin,64*MiB);
    const info=await fulltextSource(pdf,path,await IOUtils.stat(path));
    check(!info.reason&&info.stats.total<=300,'请先检查主文分页和索引');
    const total=info.stats.total,raw=await IOUtils.readUTF8(info.cache),doi=parent.getField('DOI');
    const proof=C.readingIdentity(raw,item.title,doi);
    check(proof.identity&&!proof.risk&&!proof.excluded&&!C.mixedArticle(raw,item.title,doi,total),'主文身份或附录边界待核实');
    const digest=await pdfDigest(path),parse=acquisitionModule().editionTools().parse;
    const original=await parse(await IOUtils.read(origin)),actual=await parse(await IOUtils.read(path));
    const compact=x=>x.replace(/\s+/g,' ').trim();
    check([original,actual].every(v=>v.totalPages===total&&v.extractedPages===total&&v.text.length>=3000&&
      compact(v.text)===compact(raw)),'MinerU 原始副本与当前 PDF 的文字或页数不一致');
    const mdSize=await bounded(md,10*MiB),listSize=await bounded(list,20*MiB);
    const text=await IOUtils.readUTF8(md),listText=await IOUtils.readUTF8(list),contents=JSON.parse(listText);
    const title=clean(C.visible(item.title));
    check(title.length>=30&&clean(text.slice(0,1600)).includes(title)&&clean(contents?.[0]?.text||'').includes(title)&&
      !C.sourceRisk(text)&&text.length>=3000,'解析标题或正文不符');
    const assets=new Set(),pages=new Set(),ids=[];
    check(Array.isArray(contents)&&contents.length<=50000,'解析记录过多或格式无效');
    for(const row of contents){
      check(Number.isInteger(row?.page_idx)&&row.page_idx>=0&&row.page_idx<total,'解析页码超出主文');
      if(row.img_path)assets.add(row.img_path);
      if(row.img_path||row.text?.trim()&&row.type==='text'||row.list_items?.length||row.table_body)pages.add(row.page_idx);
      if(row.type==='text'&&row.text?.length>=150)ids.push(clean(row.text).slice(0,48));
    }
    pageProof(raw,contents,total);
    const body=clean(raw),markdown=clean(text);
    check(pages.size===total&&ids.length>=3&&ids.filter(t=>t.length===48&&body.includes(t)&&markdown.includes(t)).length>=ids.length*.65,
      '解析段落与原文不符或存在空白页');
    for(const m of text.matchAll(/!\[[^\]\n]*\]\(([^)\n]+)\)/g))assets.add(m[1]);
    check(assets.size<=300,'图片数量超出上限');
    const files=[['full.md',md],['content_list.json',list]];
    const hashes=new Map([[metadata,hash(metaText)],[path,digest],[md,hash(text)],[list,hash(listText)],[origin,await pdfDigest(origin)]]);
    let size=mdSize+listSize;
    if(assets.size)check(!file(join(folder,'images')).isSymlink());
    for(const name of assets){
      check(/^images\/[a-zA-Z0-9_-]{1,128}\.(?:jpe?g|png|webp)$/i.test(name),'图片引用路径无效');
      const image=join(folder,...name.split('/'));
      size+=await bounded(image,16*MiB);check(size<=60*MiB,'缓存超过上限');
      const head=await IOUtils.read(image,{maxBytes:12});
      const magic=String.fromCharCode(...head);
      check(/\.jpe?g$/i.test(name)?magic.startsWith('\xff\xd8\xff'):/\.png$/i.test(name)?
        magic.startsWith('\x89PNG\r\n\x1a\n'):magic.startsWith('RIFF')&&magic.endsWith('WEBP'),'图片格式不符');
      hashes.set(image,await pdfDigest(image));
      files.push([name,image]);
    }
    const stamp=async()=>JSON.stringify(await Promise.all([metadata,path,origin,...files.map(v=>v[1])].map(async p=>{
      check(!file(p).isSymlink());const st=await IOUtils.stat(p);return [st.size,st.lastModified];
    })));
    const checked=await stamp();
    const source={kind:'llm-for-zotero/mineru-cache-source',version:2,attachmentId:pdf.id,attachmentKey:pdf.key,
      parentItemKey:parent.key,sourceFilename:pdf.attachmentFilename,origin:'parsed',recordedAt:new Date().toISOString()};
    const sync={kind:'llm-for-zotero/mineru-cache',version:1,sourceAttachmentKey:pdf.key,parentItemKey:parent.key,
      sourceAttachmentFilename:pdf.attachmentFilename,sourcePdfMd5:await Zotero.Utilities.Internal.md5Async(file(path)),
      sourcePdfSha256:digest,rebuiltFrom:old.key,createdAt:source.recordedAt,addonName:'Literature Flow'};
    const manifest={totalPages:total,totalChars:text.length,sections:[],allFigures:[],allTables:[],figureBlocks:[]};
    let pos=0;
    for(const row of contents)if(row.text_level&&row.text){
      const at=text.indexOf(row.text,pos);if(at<0)continue;
      if(manifest.sections.length)manifest.sections.at(-1).charEnd=at;
      manifest.sections.push({heading:row.text,level:row.text_level,page:row.page_idx,charStart:at,charEnd:text.length,
        sectionId:'s'+manifest.sections.length,figures:[],tables:[],equationCount:0,path:row.text});
      pos=at+row.text.length;
    }
    indexImages(manifest,contents,text);
    check(!C.validateMinerUCache(source,manifest,contents,parent.key,pdf.key).missingCount);
    const stable=async()=>{
      if(!ready()||root!==settings().root||checked!==await stamp())return false;
      for(const [p,h] of hashes)if(await pdfDigest(p)!==h)return false;
      const latest=await get(id);
      return ready()&&latest?.key===item.key&&latest.scope===item.scope&&latest.title===item.title&&
        parent.getField('DOI')===doi&&latest.writable&&!latest.deleted&&!latest.autoExcluded&&!blocked(latest)&&
        !state.tasks.some(t=>t.scope===item.scope&&t.parent===item.key&&t.status!=='completed');
    };
    return {files,stable,source,sync,manifest,summary:{title:item.title,pdf:pdf.key,pages:total,images:assets.size,hash:digest}};
  }
  async function run(id,empty,confirm,automatic=false){
    const config=settings(),root=config.root;check(root,'请先设置 MinerU 解析目录');
    check(!busy.has(id),'正在重建，请勿重复操作');
    busy.add(id);
    const tmp=join(dir,'mineru-'+uuid());
    try{
      const plan=await prepare(id,empty,root);
      if(!automatic&&await confirm({...plan.summary})!==true)return false;
      const valid=async()=>await plan.stable()&&(!automatic||settings()===config&&config.enabled&&!queued());
      check(await valid());
      await IOUtils.makeDirectory(tmp,{permissions:0o700});
      const zipPath=join(tmp,'Literature-Flow-MinerU-'+empty.pdf+'.zip');
      const zip=Components.classes['@mozilla.org/zipwriter;1'].createInstance(Components.interfaces.nsIZipWriter);
      for(const [name,value] of [['_llm_source.json',plan.source],['_llm_sync.json',plan.sync],['manifest.json',plan.manifest]]){
        const p=join(tmp,name);await IOUtils.writeUTF8(p,JSON.stringify(value));plan.files=[...plan.files,[name,p]];
      }
      zip.open(file(zipPath),0x04|0x08|0x20);
      try{for(const [name,p]of plan.files){check(!file(p).isSymlink());zip.addEntryFile(name,0,file(p),false);}}finally{zip.close();}
      check(await valid());
      return await commit(id,empty,zipPath,ref=>ref.hash===plan.summary.hash,valid);
    }finally{
      busy.delete(id);
      try{await IOUtils.remove(tmp,{recursive:true,ignoreAbsent:true});}catch{}
    }
  }
  // Metadata is a hint, never proof. An unsynced or locally truncated file
  // may have no hash, or the hash of an earlier, nonempty version.
  const pattern='storage:LLM-for-Zotero-MinerU-cache-%.zip';
  const emptyHash='d41d8cd98f00b204e9800998ecf8427e';
  const query="SELECT a.itemID FROM itemAttachments a JOIN items i USING(itemID) WHERE i.libraryID=? AND a.itemID>? AND a.contentType='application/zip' AND a.path LIKE ? AND NOT EXISTS (SELECT 1 FROM deletedItems d WHERE d.itemID IN (a.itemID,a.parentItemID))";
  const namePattern=/^LLM-for-Zotero-MinerU-cache-([A-Z0-9]{8})\.zip$/;
  const hints=new Map();
  let scanOwner,scanning=false,nextWrite=0,metaAt=0,metaCursor=0,stats;
  function reset(){
    scanOwner=key();next=cursor=metaAt=metaCursor=nextWrite=0;
    retry.clear();hints.clear();
    stats={rounds:0,priority:0,regular:0,skipped:0,attempts:0};
  }
  const repaired=a=>!!state.cacheRepairs?.[key()+'/'+a.key];
  const candidate=a=>a&&!a.deleted&&a.libraryID===lib()&&a.parentItemID&&
    a.attachmentContentType==='application/zip'&&namePattern.test(a.attachmentFilename);
  function hint(a,due=0){
    if(!Number.isSafeInteger(a?.id)||!candidate(a)||repaired(a))return;
    if(scanOwner!==key())reset();
    if(hints.size<500||hints.has(a.id))hints.set(a.id,{key:a.key,due});
  }
  function progress(){
    return scanOwner===key()&&settings().enabled?{...stats,pending:hints.size}:null;
  }
  const idle=()=>ready()&&!busy.size;
  const queued=()=>state.tasks.some(t=>['queued','running','ready_to_commit'].includes(t.status));
  async function tick(){
    const now=Date.now();
    if(!settings().enabled||scanning||!idle()||queued())return;
    if(scanOwner!==key())reset();
    if(now<next&&now<metaAt&&(now<nextWrite||!Array.from(hints.values()).some(v=>!v||v.due<=now)))return;
    const owner=scanOwner,config=settings(),seen=new Set();
    const allowed=()=>owner===key()&&config===settings()&&config.enabled&&idle();
    scanning=true;
    try{
      // Advance the two cursors independently. Database rows never authorize
      // writes and never suppress the periodic local-file sweep.
      if(now>=metaAt){
        metaAt=now+60000;
        try{
          const ids=await Zotero.DB.columnQueryAsync(query+' AND a.storageHash=? ORDER BY a.itemID LIMIT 50',
            [lib(),metaCursor,pattern,emptyHash]);
          if(!allowed())return;
          for(const id of ids){
            if(hints.size>=500)break;
            metaCursor=id;
            if(!hints.has(id))hints.set(id,null);
          }
          if(ids.length<50&&(!ids.length||metaCursor===ids.at(-1)))metaCursor=0;
        }catch{ /* Older schemas can still use the ordinary sweep. */ }
      }
      async function probe(id,expected,priority){
        if(seen.has(id))return;
        seen.add(id);
        if(priority)stats.priority++;
        else stats.regular++;
        let a,st;
        try{
          a=await Zotero.Items.getAsync(id);
          if(!candidate(a)||expected&&a.key!==expected)return;
          if(repaired(a)){stats.skipped++;return;}
          if((retry.get(a.key)||0)>now)return;
          const path=await a.getFilePathAsync();
          if(!path)return;
          st=await IOUtils.stat(path);
        }catch{return;} // Missing local files must not stall the cursor.
        if(st.size!==0||!Number.isFinite(st.lastModified)||st.lastModified<=0)return;
        if(now-st.lastModified<3600000||now<nextWrite||!allowed()||queued()){
          if(owner===key())hint(a,Math.max(st.lastModified+3600000,nextWrite));
          return;
        }
        const pdf=a.attachmentFilename.match(namePattern)[1];
        nextWrite=Date.now()+60000;
        retry.set(a.key,now+86400000);
        stats.attempts++;
        let message;
        try{
          const k=await run(a.parentItemID,{key:a.key,pdf},null,true);
          message=pdf+' · 已另存 '+k;
        }catch(e){message=pdf+' · 暂留，'+(e.message&&/^[\u3400-\u9fff]/.test(e.message)?e.message:'请检查本地解析结果');}
        await engine.serial(async()=>{state.mineruLast={owner,at:Date.now(),message};await engine.save();});
      }
      if(now>=nextWrite){
        for(const [id,entry] of Array.from(hints).filter(([,v])=>!v||v.due<=now).slice(0,50)){
          if(!allowed()||now<nextWrite)break;
          hints.delete(id);
          await probe(id,entry?.key,true);
        }
      }
      if(now<next||!allowed())return;
      next=now+15000;
      const ids=await Zotero.DB.columnQueryAsync(query+' ORDER BY a.itemID LIMIT 50',[lib(),cursor,pattern]);
      for(const id of ids){
        if(!allowed())return;
        cursor=id;
        await probe(id,null,false);
      }
      if(ids.length<50){
        cursor=0;next=Date.now()+1800000;stats.rounds++;
        for(const [k,until] of retry)if(until<=now)retry.delete(k);
      }
    }finally{scanning=false;}
  }
  return {run,tick,configure,settings,hint,progress};
};

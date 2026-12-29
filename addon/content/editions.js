/* SPDX-License-Identifier: AGPL-3.0-or-later */
// The reading heuristic is deliberately less strict than the trash policy.
var LFEditions = function({C,Zotero,IOUtils,PathUtils,engine,dir,scope,allowed,bound,selected,
  isFilePDF,uuid,hash,acquisitionModule,inspectMinerU,autoExclusion,comparePages}){
  const state=engine.state, libraryID=Zotero.Libraries.userLibraryID, previews=new Map();
  const folder=PathUtils.join(dir,'pdf-editions'), keyOf=p=>scope(p.libraryID)+'/'+p.key;
  const tools=()=>acquisitionModule().editionTools();
  const check=(ok,reason='内容或权限已变化，请重新扫描')=>{if(!ok)throw Error(reason);};
  const digest=x=>hash(JSON.stringify(x));
  const sorted=rows=>[...rows].sort((a,b)=>a.key.localeCompare(b.key));
  const stamp=item=>{
    const json=JSON.parse(tools().content(item));delete json.deleted;
    return digest(json);
  };
  const ref=item=>({id:item.id,key:item.key,stamp:stamp(item)});
  const auto=()=>engine.canRun()&&state.auto&&state.autoOrganizePDF&&state.editionScope===scope(libraryID);
  const reason=e=>{
    if(/^[\u4e00-\u9fa5]/.test(e?.message||''))return e.message;
    Zotero.logError(e);return '无法完整核验文件或批注，已保留';
  };
  function guard(parent,automatic=false){
    const lib=Zotero.Libraries.get(libraryID);
    check(engine.canRun()&&parent?.libraryID===libraryID&&parent.isRegularItem()&&!parent.deleted&&
      lib?.hasTrash&&lib.filesEditable&&allowed(parent),'仅支持运行中的执行端和可编辑个人文库');
    check(!Zotero.Sync?.Runner?.syncInProgress,'正在同步，请稍后再试');
    check(!bound(keyOf(parent)),'已手动绑定来源，保留全部附件');
    if(automatic)check(auto()&&!autoExclusion(parent,parent.getTags().map(t=>t.tag)),'自动处理已关闭或文献被排除');
    const receipt=acquisitionModule().record(parent);
    check(!receipt||['done','failed','cancelled'].includes(receipt.state),'全文任务进行中或待核对');
    check(!state.tasks.some(t=>t.scope===scope(libraryID)&&t.parent===parent.key&&
      (['running','ready_to_commit'].includes(t.status)||t.response&&!['completed','cancelled'].includes(t.status))),
      '有运行中或待保存的阅读任务');
  }
  // Only a generated Contents tree whose links all point to this attachment.
  // Compare the entire tree, normalizing just the key inside each validated href.
  function contents(a,pages){
    let value=a.getNote().trim();
    if(!value||value.length>200000||!/^[A-Z0-9]{8}$/.test(a.key))return '';
    value=value.replace(/^<div class="zotero-note znv1">([\s\S]*)<\/div>$/,'$1');
    const head=/^<p(?: xmlns="http:\/\/www\.w3\.org\/1999\/xhtml")? id="title"><strong>Contents<\/strong><\/p><ul(?: xmlns="http:\/\/www\.w3\.org\/1999\/xhtml")? style="list-style-type: none; padding-left:0px" id="toc">/;
    if(!head.test(value))return '';
    let links=0;
    const tree=value.replace(head,'').replace(/<a href="zotero:\/\/open-pdf\/0_([A-Z0-9]{8})\/([1-9]\d{0,5})">([^<>]+)<\/a>/g,
      (all,key,n,label)=>{if(key!==a.key||Number(n)>pages||!label.trim())return all;links++;return 'L';})
      .replace(/<li(?: style="padding-top:(?:4|8)px")?>/g,'I')
      .replace(/<ul style="list-style-type: none; padding-left:\d{1,3}px">/g,'U')
      .replace(/<\/li>/g,'i').replace(/<\/ul>/g,'u');
    if(!links||/[^ILUiu]/.test(tree)||value.match(/<li(?: |>|$)/g)?.length!==links)return '';
    let reduced='U'+tree;
    for(let i=0;i<30&&reduced!=='Uu';i++){
      const next=reduced.replace(/ILi/g,'').replace(/ILUui/g,'');
      if(next===reduced)return '';
      reduced=next;
    }
    if(reduced!=='Uu')return '';
    return hash(value.replaceAll('<a href="zotero://open-pdf/0_'+a.key+'/','<a href="zotero://open-pdf/0_SELF/'));
  }
  async function protectedItem(a,toc=false){
    return a.getNotes(true).length||(!toc&&a.getNote().trim())||a.getTags().length||
      Object.keys(a.getRelations()).length||
      await Zotero.DB.valueQueryAsync('SELECT 1 FROM itemRelations WHERE object LIKE ? LIMIT 1',['%/items/'+a.key])||
      await Zotero.DB.valueQueryAsync('SELECT 1 FROM itemNotes WHERE itemID<>? AND itemID NOT IN (SELECT itemID FROM deletedItems) AND note LIKE ? LIMIT 1',[a.id,'%'+a.key+'%']);
  }
  const publisher=a=>/^https:\/\/(?:[a-z0-9-]+\.)*(?:nature\.com|biomedcentral\.com|frontiersin\.org|mdpi\.com|springer\.com|wiley\.com|sciencedirect\.com|sciencedirectassets\.com|europepmc\.org|hindawi\.com|cell\.com|oup\.com|tandfonline\.com|bmj\.com|plos\.org|nih\.gov)\//i.test(a.getField('url')||'');
  function filenameMatches(name,title){
    const compact=s=>String(s).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
    const file=compact(name.replace(/\.pdf$/i,'')),paper=compact(title);
    for(let i=0;i+24<=file.length;i++)if(paper.includes(file.slice(i,i+24)))return true;
    return false;
  }
  function truncated(bytes){
    if(bytes.length<1024||String.fromCharCode(...bytes.subarray(0,5))!=='%PDF-')return false;
    // Never treat a complete but unparsable PDF as a broken duplicate.
    let tail='';
    for(let i=0;i<bytes.length;i+=8192){
      const part=tail+String.fromCharCode(...bytes.subarray(i,i+8192));
      if(/\/Subtype\s*\/(?:Highlight|Ink|Text|FreeText|StrikeOut|Underline|Square|Circle|Stamp|Squiggly|FileAttachment|Popup|Polygon|Widget|Caret)\b/.test(part))return false;
      tail=part.slice(-128);
    }
    return !tail.includes('%%EOF');
  }
  async function file(a,parent){
    check(a?.parentItemID===parent.id&&a.libraryID===libraryID&&a.isStoredFileAttachment()&&a.isEditable(),
      '链接文件、只读附件或归属不明');
    const path=await a.getFilePathAsync();
    check(path&&await IOUtils.exists(path),'附件尚未下载');
    const stat=await IOUtils.stat(path);
    check(stat.type==='regular'&&stat.size>0&&stat.size<=64*1024*1024,'文件过大、为空或不是常规文件');
    return {...ref(a),sha256:await tools().digest(path),pathHash:hash(path)};
  }
  async function readPDF(a,parent){
    const f=await file(a,parent),path=await a.getFilePathAsync();
    const bytes=await IOUtils.read(path,{maxBytes:64*1024*1024+1});
    check(bytes.length<=64*1024*1024);
    if(!tools().markers(bytes)){
      check(truncated(bytes)&&!a.getAnnotations(true).length&&!await protectedItem(a),
        '损坏附件含批注、笔记或无法确认截断，已保留');
      return {a,f,path,broken:true,rows:[]};
    }
    const parsed=await tools().parse(bytes),name=a.getField('title'),filename=a.attachmentFilename;
    const desc={key:a.key,text:parsed.text,name,filename,available:true,sha256:f.sha256};
    const edition=C.edition(desc,parent.getField('title'),parent.getField('DOI'));
    const rows=[];
    for(const ann of a.getAnnotations(true))await ann.loadAllData();
    for(const row of tools().capture(a)){
      const ann=await Zotero.Items.getAsync(row.id);
      check(row.index+Number(row.next)<parsed.totalPages,'批注页码异常');
      rows.push({...ref(ann),from:a.id,index:row.index,next:row.next});
    }
    const toc=contents(a,parsed.totalPages);
    const embedded=await a.hasEmbeddedAnnotations();
    return {a,f,path,parsed,desc,edition,rows,toc,embedded,protected:!!(await protectedItem(a,!!toc))||embedded!==false};
  }
  // Compare actual rendered pages, not just page counts or matching quotes.
  // A missing/unsupported worker method always falls back to a separate note.
  async function pixels(doc,pageIndex){
    doc.pixels ||= new Map();
    if(!doc.pixels.has(pageIndex)){
      const worker=Zotero.PDFWorker,bytes=await IOUtils.read(doc.path,{maxBytes:64*1024*1024+1});
      const result=await worker._enqueue(()=>{
        const buf=new Uint8Array(bytes).buffer;
        return worker._query('pdf.renderArea',{buf,pageIndex,rect:[0,0,5000,5000],scale:1},[buf]);
      });
      const png=new Uint8Array(result.buf);
      check(png.length>32&&png[0]===137&&png[1]===80&&png[2]===78&&png[3]===71);
      // Chunking bounds the temporary strings for large pages.
      const chunks=[];
      for(let i=0;i<png.length;i+=8192)chunks.push(hash(String.fromCharCode(...png.subarray(i,i+8192))));
      doc.pixels.set(pageIndex,digest(chunks));
    }
    return doc.pixels.get(pageIndex);
  }
  async function compatible(src,keep,row){
    if(src.f.sha256===keep.f.sha256)return true;
    const a=src.parsed.text.split('\f'),b=keep.parsed.text.split('\f');
    if(a.length!==src.parsed.totalPages||b.length!==keep.parsed.totalPages)return false;
    try{
      for(let i=row.index;i<=row.index+Number(row.next);i++){
        if(!a[i]?.trim()||a[i]!==b[i]||await pixels(src,i)!==await pixels(keep,i))return false;
      }
      return true;
    }catch{return false;}
  }
  async function notePart(row,src){
    const a=await Zotero.Items.getAsync(row.id),esc=v=>C.escape(v||'').replace(/\r?\n/g,'<br/>');
    let image='';
    if(['ink','image'].includes(a.annotationType)){
      await Zotero.PDFWorker.renderAttachmentAnnotations(src.a.id);
      const data=(await Zotero.Annotations.toJSON(a)).image;
      check(/^data:image\/png;base64,[a-z0-9+/]+=*$/i.test(data),'图像或手写批注未生成可验证的图片');
      image='<p><img src="'+data+'"/></p>';
    }
    const details={...JSON.parse(tools().content(a)),dateModified:a.dateModified};
    return '<h3>'+esc(src.desc.filename)+' · '+src.a.key+' · 第 '+esc(a.annotationPageLabel||row.index+1)+' 页</h3>'+
      '<p>'+esc(a.annotationType)+' · '+esc(a.annotationColor)+' · '+esc(a.annotationAuthorName)+' · '+esc(a.dateModified)+'</p>'+
      '<blockquote>'+esc(a.annotationText)+'</blockquote><p>'+esc(a.annotationComment)+'</p>'+image+
      '<p>标签 '+esc(a.getTags().map(t=>t.tag).join('、'))+'</p><p>原批注 '+a.key+' · 位置和属性</p><pre>'+esc(JSON.stringify(details))+'</pre>';
  }
  // Hash-different copies are review-only. Text/metadata only narrow the candidates.
  async function comparePair(docs,stop){
    const [keep,src]=[...docs].sort((a,b)=>Number(b.embedded===true)-Number(a.embedded===true)||
      Number(b.protected)-Number(a.protected)||Number(!!b.toc)-Number(!!a.toc)||
      b.rows.length-a.rows.length||Number(publisher(b.a))-Number(publisher(a.a)));
    const count=keep.parsed.totalPages,marked=keep.embedded===true;
    check(!src.protected&&typeof keep.embedded==='boolean','两侧有标记、引用或受保护内容，保留原件');
    check(!src.toc||src.toc===keep.toc,'目录不同或仅副本有目录，保留原件');
    check(marked||keep.protected||!!keep.toc!==!!src.toc||keep.rows.length!==src.rows.length||publisher(keep.a)!==publisher(src.a),
      '同版候选缺少明确的保留依据');
    const pages=d=>d.parsed.text.split('\f').map(s=>s.normalize('NFKC').replace(/\s+/g,' ').trim());
    const a=pages(keep),b=pages(src);
    check(count>0&&count<=100&&src.parsed.totalPages===count&&a.length===count&&b.length===count&&
      a.every((t,i)=>t===b[i]),'页数或逐页文字不同，保留各版本');
    const read=async d=>{
      const bytes=await IOUtils.read(d.path,{maxBytes:64*1024*1024+1});
      check(bytes.length<=64*1024*1024&&await tools().digest(d.path)===d.f.sha256);
      return bytes;
    };
    const x=await read(keep),y=await read(src);
    if(marked)check(x.length>y.length&&y.every((v,i)=>x[i]===v),'未确认批注为原文件的增量保存，保留两份');
    check(await comparePages({bytes:x,marked},{bytes:y,marked:false},count,stop)===count,'页面核验未完成');
    return {keep,src,proof:{pages:count,marked}};
  }
  async function plan(parent,atts,automatic,stop=()=>false){
    guard(parent,automatic);
    const pdfs=sorted(atts.filter(isFilePDF));
    check(pdfs.length>=2,'没有多份主文 PDF');
    tools().closed(pdfs.map(a=>a.id));
    const docs=[],broken=[];
    for(const a of pdfs){
      const doc=await readPDF(a,parent);
      if(doc.broken)broken.push(doc);
      else if(!doc.edition.excluded)docs.push(doc);
    }
    check(docs.length&&docs.length+broken.length>=2,'没有可验证的完整主文，补充材料和勘误保留');
    const title=parent.getField('title'),doi=parent.getField('DOI');
    const preferred=C.choosePDF(docs.map(d=>d.desc),title,doi);
    let best=docs.find(d=>d.a.key===preferred);
    // Multiple plausible editions may still contain a single exact duplicate group.
    if(!best&&!broken.length){
      const groups=new Map();
      for(const doc of docs){
        const key=doc.f.sha256;
        if(!groups.has(key))groups.set(key,[]);
        groups.get(key).push(doc);
      }
      const repeated=[...groups.values()].filter(group=>group.length>1);
      if(repeated.length===1)best=repeated[0][0];
    }
    let pair=null;
    if(!automatic&&pdfs.length===2&&docs.length===2&&docs[0].f.sha256!==docs[1].f.sha256&&
      docs.every(d=>d.edition.exact&&!d.edition.other&&!d.edition.draft)){
      pair=await comparePair(docs,stop);best=pair.keep;
    }
    check(best,'无法确认唯一主文，保留各版本');
    const same=docs.filter(d=>d.f.sha256===best.f.sha256);
    check(new Set([...docs,...broken].map(d=>d.f.pathHash)).size===docs.length+broken.length,'附件共用文件路径');
    const caches=[];
    for(const zip of sorted(atts.filter(a=>!a.deleted&&a.attachmentContentType==='application/zip'))){
      for(const doc of docs){
        try{
          const info=await inspectMinerU(parent,doc.a,zip);
          check(info.total===doc.parsed.totalPages&&info.pdfHash===doc.f.sha256);
          const f=await file(zip,parent);
          check(f.sha256===info.zipHash&&!await protectedItem(zip)&&!zip.getAnnotations(true).length);
          caches.push({...f,source:doc.a.key});doc.cache=true;break;
        }catch{/* Unverified or protected ZIPs stay where they are. */}
      }
    }
    same.sort((a,b)=>Number(b.protected)-Number(a.protected)||Number(!!b.toc)-Number(!!a.toc)||
      Number(!!b.cache)-Number(!!a.cache)||b.rows.length-a.rows.length||Number(publisher(b.a))-Number(publisher(a.a)));
    const keep=same[0],remove=pair?[pair.src]:docs.filter(d=>d!==keep&&!d.protected&&
      (d.f.sha256===keep.f.sha256?(!d.toc||d.toc===keep.toc):
        preferred&&!d.toc&&keep.edition.published&&keep.edition.identity&&d.edition.draft&&!d.edition.disclaimer&&d.edition.identity));
    let damage=null;
    if(broken.length){
      check(broken.length===1&&docs.length===1&&pdfs.length===2&&keep.edition.exact&&!keep.edition.other,
        '损坏副本需要唯一且题名匹配的完整主文');
      const src=broken[0],limit={maxBytes:64*1024*1024+1};
      const part=await IOUtils.read(src.path,limit),full=await IOUtils.read(keep.path,limit);
      check(part.length<=64*1024*1024&&full.length<=64*1024*1024);
      const prefix=part.length<full.length&&part.every((b,i)=>b===full[i]);
      if(!prefix){
        check(!automatic&&keep.edition.identity&&filenameMatches(src.a.attachmentFilename,title),
          '不同文件的损坏副本需人工核验题名和 DOI');
      }
      damage={key:src.a.key,prefix,filename:src.a.attachmentFilename,pages:keep.parsed.totalPages};
      remove.push(src);
    }
    check(remove.length,'存在受保护附件或缺乏正式出版证据，保留各版本');
    const tocKeys=remove.filter(d=>d.toc).map(d=>d.a.key);
    const zips=caches.filter(f=>remove.some(d=>d.a.key===f.source));
    // The cache owner may erase even a trashed ZIP. Save both sides, including
    // legacy filename-only matches, but only trash verified source caches.
    const archives=[];
    for(const zip of sorted(atts.filter(a=>!a.deleted&&a.attachmentContentType==='application/zip'))){
      const verified=caches.find(c=>c.key===zip.key);
      const named=/^LLM-for-Zotero-MinerU-cache-([A-Z0-9]{8})\.zip$/i.exec(zip.attachmentFilename||'')?.[1];
      const source=verified?.source||named;
      if(!source||![keep,...remove].some(d=>d.a.key===source))continue;
      check(!verified||verified.sha256===(await file(zip,parent)).sha256,'缓存已变化');
      check(!named||named===source,'缓存文件名与来源不一致');
      if(source!==keep.a.key)check(!await protectedItem(zip)&&!zip.getAnnotations(true).length,'副本缓存有引用或笔记');
      archives.push({...await file(zip,parent),source,name:zip.attachmentFilename,title:zip.getField('title')});
    }
    check(zips.every(z=>archives.some(f=>z.key===f.key&&z.sha256===f.sha256)),'缓存备份清单不完整');
    const files=[keep.f,...remove.map(d=>d.f),...zips];
    check(new Set(files.map(f=>f.pathHash)).size===files.length,'附件共用文件路径');
    const rows=[],parts=[];
    for(const src of remove)for(const row of src.rows){
      const move=!!pair||await compatible(src,keep,row);
      if(!move)parts.push(await notePart(row,src));
      rows.push({...row,move});
    }
    const html=parts.length?'<h2>不同版式的 PDF 批注存档</h2><p>保留附件 '+keep.a.key+'</p>'+parts.join(''):'';
    check(html.length<90000,'批注存档过大，请人工处理');
    const equivalence=pair?.proof||null;
    const record={schema:1,equivalence,archives,parent:ref(parent),scope:scope(libraryID),title,files,pdfs:remove.length,
      rows,damage,tocKeys,original:keep.rows,noteHash:hash(html),automatic,children:parent.getAttachments().slice().sort()};
    const summary={id:parent.id,title,equivalence,backups:archives.length,damage,tocCount:tocKeys.length,keeper:keep.a.key+' · '+keep.desc.filename,
      sources:remove.map(d=>d.a.key),zips:zips.length,moved:rows.length-parts.length,notes:parts.length,
      excluded:pdfs.length-1-remove.length};
    return {record,html,summary,signature:digest(record)};
  }
  const pathFor=id=>{
    check(/^[a-f0-9-]{36}$/.test(id),'无效的整理记录');
    return PathUtils.join(folder,id+'.json');
  };
  async function write(record){
    await IOUtils.makeDirectory(folder,{ignoreExisting:true,permissions:0o700});
    const path=pathFor(record.id);
    await IOUtils.writeJSON(path,record,{tmpPath:path+'.tmp',flush:true});
  }
  async function history(){
    if(!await IOUtils.exists(folder))return [];
    const list=[];
    for(const path of await IOUtils.getChildren(folder)){
      if(!/[\\/][a-f0-9-]{36}\.json$/.test(path))continue;
      try{
        const r=await IOUtils.readJSON(path);
        if(r.schema===1&&r.scope===scope(libraryID)&&r.status!=='aborted')list.push({
          id:r.id,title:r.title,equivalence:r.equivalence,backups:r.archives?.length||0,at:r.at,automatic:r.automatic,status:r.status,pdfs:r.pdfs,damage:r.damage,tocCount:r.tocKeys?.length||0,
          zips:r.files.length-r.pdfs-1,moved:r.rows.filter(a=>a.move).length,notes:r.rows.filter(a=>!a.move).length});
      }catch{Zotero.debug('[Literature Flow] unreadable PDF organization history');}
    }
    return list.sort((a,b)=>b.at-a.at);
  }
  const lookup=id=>Zotero.Items.getAsync(id);
  async function reload(record){
    for(const row of [...record.files,...record.original,...record.rows,record.parent]){
      const item=await lookup(row.id);
      if(item)await item.loadAllData(true);
    }
  }
  // Verify the exact attachment set and every annotation from the journal,
  // including annotations that stayed on originals when a note was produced.
  async function verify(parent,r,after){
    check(parent.key===r.parent.key&&parent.id===r.parent.id&&r.scope===scope(parent.libraryID));
    const rows=[...r.original,...r.rows],dest=row=>after&&row.move?r.files[0].id:row.from;
    for(const row of rows){
      const a=await lookup(row.id);
      check(a&&!a.deleted&&a.isEditable()&&!a.annotationIsExternal&&a.libraryID===libraryID&&
        a.parentItemID===dest(row)&&a.key===row.key&&stamp(a)===row.stamp,'批注内容或归属已改变');
    }
    for(const [n,f] of r.files.entries()){
      const a=await lookup(f.id);
      check(a&&a.key===f.key&&!!a.deleted===(after&&n>0),'附件已被移除或恢复');
      check(n<=r.pdfs?a.attachmentContentType==='application/pdf'||a.isPDFAttachment?.():a.attachmentContentType==='application/zip','附件格式改变');
      const {source,...expectedFile}=f;
      check(digest(await file(a,parent))===digest(expectedFile),'附件内容、路径或属性已改变');
      const expected=rows.filter(row=>dest(row)===f.id).map(row=>row.id).sort();
      check(digest(expected)===digest(a.getAnnotations(true).map(a=>a.id).sort()),'批注数量已变化');
      if(n&&!after){
        const toc=r.tocKeys?.includes(a.key);
        if(toc){
          const keeper=await lookup(r.files[0].id),tree=contents(a,Infinity);
          check(tree&&tree===contents(keeper,Infinity)&&(r.equivalence||f.sha256===r.files[0].sha256),'目录或附件已改变');
        }
        check(!await protectedItem(a,toc),'附件新增引用、笔记或标签');
      }
    }
    tools().closed(r.files.map(f=>f.id));
  }
  async function transfer(r,undo){
    for(const row of r.rows.filter(a=>a.move)){
      const a=await lookup(row.id);
      a.parentItemID=undo?row.from:r.files[0].id;
      await a.save();
    }
  }
  function archivePath(r,f,ext){
    pathFor(r.id);
    check(/^[A-Z0-9]{8}$/.test(f.key));
    return PathUtils.join(folder,r.id+'-'+f.key+'.'+ext);
  }
  async function backup(r,f,ext){
    const a=await lookup(f.id),src=await a.getFilePathAsync(),dest=archivePath(r,f,ext);
    await IOUtils.copy(src,dest,{noOverwrite:true});
    check(await tools().digest(dest)===f.sha256,'备份校验失败，保留原件');
  }
  async function restoreCaches(id){
    const r=await IOUtils.readJSON(pathFor(id));
    check(r.id===id&&r.schema===1&&r.scope===scope(libraryID)&&r.status==='restored','请先撤销整理');
    const parent=await lookup(r.parent.id);guard(parent);
    return tools().lock(parent,async()=>{
      let added=0;
      for(const f of r.archives||[]){
        guard(parent);
        const pdf=r.files.slice(0,r.pdfs+1).find(p=>p.key===f.source);
        const a=pdf&&await lookup(pdf.id);
        check(parent.key===r.parent.key&&a&&!a.deleted&&a.key===pdf.key&&(await file(a,parent)).sha256===pdf.sha256,'来源 PDF 已更改');
        const attachments=await lookup(parent.getAttachments(true));
        const existing=attachments.filter(z=>z.key===f.key||z.attachmentFilename===f.name);
        if(existing.length){
          check(existing.length===1&&!existing[0].deleted&&(await file(existing[0],parent)).sha256===f.sha256,'同名缓存已改变或仍在回收站，请人工核对');
          continue;
        }
        check(/^[a-z0-9_. -]{1,200}\.zip$/i.test(f.name)&&!f.name.startsWith('.'),'缓存文件名需要人工核对');
        const path=archivePath(r,f,'zip');
        check(await tools().digest(path)===f.sha256,'独立备份已变化，未补回');
        const temp=PathUtils.join(folder,uuid()),dest=PathUtils.join(temp,f.name);
        await IOUtils.makeDirectory(temp,{ignoreExisting:false,permissions:0o700});
        try{
          await IOUtils.copy(path,dest,{noOverwrite:true});
          guard(parent);
          check(await tools().digest(dest)===f.sha256);
          const z=await Zotero.Attachments.importFromFile({file:dest,parentItemID:parent.id,contentType:'application/zip',title:f.title});
          check((await file(z,parent)).sha256===f.sha256,'补回后校验异常，请检查附件');
          added++;
        }finally{await IOUtils.remove(temp,{recursive:true,ignoreAbsent:true});}
      }
      return added;
    });
  }
  async function commit(parent,{record:r,html},stop){
    const valid=()=>{guard(parent,r.automatic);check(!stop(),'已停止');tools().closed(r.files.map(f=>f.id));};
    valid();
    Object.assign(r,{id:uuid(),at:Date.now(),status:'prepared'});
    await write(r);
    try{
      if(r.damage||r.equivalence)await backup(r,r.files[1],'pdf');
      for(const f of r.archives){valid();await backup(r,f,'zip');}
      await Zotero.DB.executeTransaction(async()=>{
        valid();
        check(stamp(parent)===r.parent.stamp&&digest(parent.getAttachments().slice().sort())===digest(r.children));
        for(const {name,title,source,...f} of r.archives){
          const a=await lookup(f.id);
          check(a&&!a.deleted&&digest(await file(a,parent))===digest(f),'缓存已变化');
        }
        await verify(parent,r,false);
        await transfer(r,false);
        if(html){
          const note=new Zotero.Item('note');note.libraryID=libraryID;note.parentItemID=parent.id;
          note.setNote(html);await note.save();await note.loadAllData(true);
          check(hash(note.getNote())===r.noteHash,'批注存档回读不一致，已取消');
          r.note=ref(note);
          await write(r);
        }
        valid();
        await Zotero.Items.trash(r.files.slice(1).map(f=>f.id));
        await reload(r);await verify(parent,r,true);valid();
      });
    }catch(e){
      await reload(r);
      r.status='aborted';await write(r).catch(()=>{});
      throw e;
    }
    r.status='committed';
    try{await write(r);}catch{Zotero.debug('[Literature Flow] committed using prepared journal');}
    return r.id;
  }
  async function undo(id){
    const r=await IOUtils.readJSON(pathFor(id));
    check(r.id===id&&r.schema===1&&r.scope===scope(libraryID)&&['committed','prepared'].includes(r.status),'无可恢复的操作');
    const parent=await lookup(r.parent.id);guard(parent);
    return tools().lock(parent,async()=>{
      // A third-party cache cleaner may already have purged the ZIP from
      // trash. Never skip a PDF or an altered ZIP. Require a verified backup.
      const recorded=r.files;
      r.files=recorded.slice(0,r.pdfs+1);
      for(const f of recorded.slice(r.pdfs+1)){
        if(await lookup(f.id))r.files.push(f);
        else check(r.archives?.some(z=>z.key===f.key&&z.sha256===f.sha256)&&
          await tools().digest(archivePath(r,f,'zip'))===f.sha256,'缺失的缓存没有可用备份');
      }
      // Hold first so an interruption cannot immediately schedule restored copies.
      (state.editionHolds||={})[keyOf(parent)]=true;
      await engine.save();
      try{
        await Zotero.DB.executeTransaction(async()=>{
          guard(parent);await verify(parent,r,true);
          if(r.note){
            const note=await lookup(r.note.id);
            check(note?.isNote()&&note.key===r.note.key&&note.parentItemID===parent.id&&!note.deleted&&
              note.isEditable()&&stamp(note)===r.note.stamp&&hash(note.getNote())===r.noteHash&&
              !note.getAttachments(true).length&&!await Zotero.DB.valueQueryAsync(
                'SELECT 1 FROM itemNotes WHERE itemID NOT IN (SELECT itemID FROM deletedItems) AND note LIKE ? LIMIT 1',['%'+note.key+'%']),
              '存档笔记已编辑、已引用或带有图片附件，请人工恢复');
            await Zotero.Items.trash([note.id]);
          }
          for(const f of r.files.slice(1)){const a=await lookup(f.id);a.deleted=false;await a.save();}
          await transfer(r,true);
          await reload(r);await verify(parent,r,false);guard(parent);
        });
      }catch(e){await reload(r);if(r.note)await (await lookup(r.note.id))?.loadAllData(true);throw e;}
      r.files=recorded;r.status='restored';await write(r);
    });
  }
  async function scan(args,recursive=false,library=false,progress=()=>{},stop=()=>false){
    tools();
    const items=library?await Zotero.Items.getAll(libraryID,true,false):await selected(args,recursive);
    const rows=[],signatures=new Map(),token=uuid();let auxiliary=0;
    for(const [i,value] of items.entries()){
      if(stop())break;
      progress(i+1,items.length);
      const parent=await lookup(value.id);
      if(!parent?.isRegularItem?.()||parent.deleted||parent.libraryID!==libraryID||parent.getAttachments().length<2)continue;
      const atts=await lookup(parent.getAttachments());
      if(atts.filter(isFilePDF).length<2)continue;
      try{
        const result=await plan(parent,atts,false,stop);
        rows.push(result.summary);signatures.set(parent.id,result.signature);
      }catch(e){
        if(e.message==='没有可验证的完整主文，补充材料和勘误保留'){auxiliary++;continue;}
        rows.push({id:parent.id,title:parent.getField('title'),reason:reason(e)});
      }
    }
    while(previews.size>=4)previews.delete(previews.keys().next().value);
    previews.set(token,{signatures,at:Date.now()});
    return {token,rows,auxiliary};
  }
  async function run(id,signature,automatic,stop,review){
    const parent=await lookup(id);guard(parent,automatic);
    return tools().lock(parent,async()=>{
      const result=await plan(parent,await lookup(parent.getAttachments()),automatic,stop);
      check(result.signature===signature,'扫描后内容发生变化，请重新扫描');
      if(result.record.equivalence?.marked){
        check(!automatic&&review?.(result.summary)===true,'未确认保留带标记的原件');
      }
      if(result.record.damage&&!result.record.damage.prefix){
        check(!automatic&&typeof review==='function'&&review({...result.summary,damage:{...result.summary.damage}})===true,'未单独确认不同版本的损坏文件，已保留');
      }
      return commit(parent,result,stop);
    });
  }
  async function apply(token,ids,progress=()=>{},stop=()=>false,review){
    const preview=previews.get(token);previews.delete(token);
    check(preview&&Date.now()-preview.at<1800000,'预览已失效，请重新扫描');
    const unique=[...new Set(ids)];
    check(unique.length>0&&unique.every(id=>preview.signatures.has(id)),'仅可处理预览中的可整理文献');
    const result=[];
    for(const [i,id] of unique.entries()){
      if(stop())break;
      progress(i+1,unique.length);
      try{result.push({id,journal:await run(id,preview.signatures.get(id),false,stop,review)});}
      catch(e){result.push({id,reason:reason(e)});}
    }
    return result;
  }

  // Snapshot the pre-existing library on opt-in. Later reconciliations use
  // attachment keys, so metadata changes alone never opt old copies in.
  async function setAuto(enabled){
    if(!enabled)return engine.controls({autoOrganizePDF:false,editionPending:{},editionSeen:{},editionScope:null});
    tools();
    const seen={},account=scope(libraryID);
    for(const p of await Zotero.Items.getAll(libraryID,true,false)){
      if(!p?.isRegularItem?.()||p.deleted)continue;
      for(const a of await lookup(p.getAttachments()))if(isFilePDF(a))seen[keyOf(p)+'/'+a.key]=true;
    }
    tools();
    check(scope(libraryID)===account);
    await engine.controls({autoOrganizePDF:true,editionSeen:seen,editionPending:{},editionScope:account});
  }
  async function reconcile(rows){
    if(!auto()||!state.editionSeen||Zotero.Sync?.Runner?.syncInProgress)return;
    const pending=state.editionPending||={};
    let changed=false;
    for(const {parent,pdf} of rows){
      if(parent.libraryID!==libraryID)continue;
      const k=keyOf(parent),key=k+'/'+pdf.key;
      if(state.editionSeen[key])continue;
      state.editionSeen[key]=true;changed=true;
      if(!state.editionHolds?.[k])pending[k]={id:parent.id,next:Date.now()+120000,tries:0};
    }
    if(changed)await engine.save();
  }
  async function tick(){
    if(!auto()||Zotero.Sync?.Runner?.syncInProgress)return;
    const pair=Object.entries(state.editionPending||{}).find(([,v])=>Date.now()>=v.next);
    if(!pair)return;
    const [key,job]=pair;
    const stale=()=>!auto()||state.editionPending[key]!==job||!!state.editionHolds?.[key];
    try{
      const parent=await lookup(job.id);
      check(parent&&keyOf(parent)===key&&!stale());
      const atts=await lookup(parent.getAttachments());
      if(atts.filter(isFilePDF).length>1){
        const {signature}=await plan(parent,atts,true);
        await run(job.id,signature,true,stale);
      }
      delete state.editionPending[key];
    }catch(e){
      if(state.editionPending[key]!==job)return;
      if(++job.tries>=3||state.editionHolds?.[key])delete state.editionPending[key];
      else job.next=Date.now()+job.tries*1800000;
      Zotero.debug('[Literature Flow] PDF organizer retained original files');
    }
    await engine.save();
  }
  return {scan,apply,history,undo,restoreCaches,setAuto,reconcile,tick};
};

/* SPDX-License-Identifier: AGPL-3.0-or-later */
// The reading heuristic is deliberately less strict than the trash policy.
var LFEditions = function({pdfRole=()=>'auto',C,Zotero,IOUtils,PathUtils,engine,dir,scope,allowed,bound,selected,
  isFilePDF,uuid,hash,acquisitionModule,inspectMinerU,autoExclusion,comparePages,indexedText,glyphCache}){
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
  function guard(parent,automatic=false,reading=false){
    const lib=Zotero.Libraries.get(libraryID);
    check(engine.canRun()&&parent?.libraryID===libraryID&&parent.isRegularItem()&&!parent.deleted&&
      lib?.hasTrash&&lib.filesEditable&&allowed(parent),'仅支持运行中的执行端和可编辑个人文库');
    check(!Zotero.Sync?.Runner?.syncInProgress,'正在同步，请稍后再试');
    check(reading||!bound(keyOf(parent)),'已手动绑定来源，保留全部附件');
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
  function priority(a){
    const url=a.getField('url')||'';
    if(/^https?:\/\/(?:academic\.oup\.com|(?:www\.)?karger\.com)\//i.test(url))return 3;
    if(publisher(a))return 2;
    return /^https?:\/\/biblio\.ugent\.be\//i.test(url)?1:0;
  }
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
  async function readPDF(a,parent,review=false){
    check(!C.auxiliary({name:a.getField('title'),filename:a.attachmentFilename,url:a.getField('url')}),'补充材料或评审文件，独立保留');
    const f=await file(a,parent),path=await a.getFilePathAsync();
    const bytes=await IOUtils.read(path,{maxBytes:64*1024*1024+1});
    check(bytes.length<=64*1024*1024);
    if(!tools().markers(bytes)){
      check(truncated(bytes)&&!a.getAnnotations(true).length&&!await protectedItem(a),
        '损坏附件含批注、笔记或无法确认截断，已保留');
      return {a,f,path,broken:true,rows:[]};
    }
    const parsed=await tools().parse(bytes),name=a.getField('title'),filename=a.attachmentFilename;
    const desc={key:a.key,url:a.getField('url'),text:parsed.text,name,filename,available:true,sha256:f.sha256};
    const edition=C.edition(desc,parent.getField('title'),parent.getField('DOI'));
    const rows=[];
    for(const ann of a.getAnnotations(true))await ann.loadAllData();
    for(const row of tools().capture(a,review)){
      const ann=await Zotero.Items.getAsync(row.id);
      check(row.index+Number(row.next)<parsed.totalPages,'批注页码异常');
      rows.push({...ref(ann),from:a.id,index:row.index,next:row.next});
    }
    const toc=contents(a,parsed.totalPages);
    const embedded=await a.hasEmbeddedAnnotations();
    return {a,f,path,parsed,desc,edition,rows,toc,embedded,protected:!!(await protectedItem(a,!!toc))||embedded!==false};
  }
  // Review and trash have independent, non-interchangeable authorizations.
  const reviews=new Map();
  // Separate from edition comparison. Never parse unreferenced or auxiliary files.
  const referencesPDF=(s,key)=>s.includes('zotero://open-pdf/library/items/'+key+'?')||
    (s.includes('data-annotation=')&&s.includes('%2Fitems%2F'+key));
  async function scanLinks(args,recursive,library,progress=()=>{},stop=()=>false){
    const items=library?await Zotero.Items.getAll(libraryID,true,false):await selected(args,recursive);
    const rows=[];
    for(const [i,item]of items.entries()){
      if(stop())break;
      progress(i+1,items.length);
      const p=await lookup(item.id);
      if(!p?.isRegularItem?.()||p.deleted||p.libraryID!==libraryID||!p.getNotes().length)continue;
      const notes=(await lookup(p.getNotes())).filter(n=>!n.deleted).map(n=>n.getNote());
      const files=(await lookup(p.getAttachments())).filter(a=>isFilePDF(a)&&notes.some(s=>referencesPDF(s,a.key)));
      if(files.length)rows.push({id:p.id,title:p.getField('title'),reason:'引用主文候选 '+files.map(a=>a.key).join('、'),linksOnly:true});
    }
    return rows;
  }
  async function inspectLinks(id,stop){
    const parent=await lookup(id);
    guard(parent);
    const title=parent.getField('title'),doi=parent.getField('DOI'),range=parent.getField('pages');
    const notes=(await lookup(parent.getNotes())).filter(n=>!n.deleted),noteRefs=notes.map(ref);
    const docs=[],repairs=[],skipped=[];
    for(const a of sorted((await lookup(parent.getAttachments())).filter(isFilePDF))){
      check(!stop(),'已停止');
      const pdf=a.key,linked=notes.filter(n=>referencesPDF(n.getNote(),pdf));
      if(!linked.length)continue;
      try{
        const f=await file(a,parent),bytes=await IOUtils.read(await a.getFilePathAsync(),{maxBytes:64*1024*1024+1});
        check(bytes.length<=64*1024*1024&&tools().markers(bytes));
        const parsed=await tools().parse(bytes);
        const desc={text:parsed.text,name:a.getField('title'),filename:a.attachmentFilename,url:a.getField('url')};
        const e=C.edition(desc,title,doi);
        check(!e.draft&&!e.excluded&&!C.readingEvidence(desc,title,doi).companion,'另保留辅助文件或稿件');
        check(parsed.totalPages>0&&parsed.totalPages<=150,'页数不在核对范围');
        const data=await comparePages({bytes,noteLinks:true},null,parsed.totalPages,stop);
        const pages=data.pages.map(p=>C.glyphIndex(p.chars,p.view));
        const first=pages[0].chars.map(([c,,br])=>c+(br?' ':'')).join('');
        check(C.linkIdentity(desc,first,title,doi),'首页题名或 DOI 不匹配');
        const marks=[];
        for(const m of a.getAnnotations()){
          await m.loadAllData();
          if(!m.deleted)marks.push({...ref(m),index:JSON.parse(m.annotationPosition).pageIndex,label:m.annotationPageLabel});
        }
        const labels=C.linkPages(pages,data.labels,range,marks);
        check(labels.size,'页码证据不足');
        const uri=Zotero.URI.getItemURI(a),found=[];
        for(const n of linked){
          const candidates=C.linkCandidates(n.getNote(),{pdf,uri,pages,labels,marks,embedded:data.embedded});
          for(const v of candidates){
            if(v.mode!=='native'&&await Zotero.DB.valueQueryAsync('SELECT itemID FROM items WHERE libraryID=? AND key=?',[libraryID,v.key]))continue;
            found.push({...v,note:n.key,pdf});
          }
        }
        check(digest(await file(a,parent))===digest(f),'文件已变化');
        docs.push({key:pdf,file:f,marks});repairs.push(...found);
      }catch(e){skipped.push(pdf+' · '+reason(e));}
    }
    check(!stop(),'已停止');
    const report={repairs,pairs:[],skipped};
    return {parent,report,docs,noteRefs,signature:digest([ref(parent),docs,noteRefs,report])};
  }
  async function inspect(id,stop){
    const parent=await Zotero.Items.getAsync(id);
    guard(parent);
    const pdfs=sorted((await Zotero.Items.getAsync(parent.getAttachments())).filter(isFilePDF));
    check(pdfs.length>=2&&pdfs.length<=5,'请选择含 2 至 5 份主文的条目');
    const notes=[],noteRefs=[];
    for(const nid of parent.getNotes()){
      const n=await Zotero.Items.getAsync(nid);
      if(n&&!n.deleted){notes.push(n.getNote());noteRefs.push(ref(n));}
    }
    const docs=[],title=parent.getField('title'),doi=parent.getField('DOI');
    const meta={volume:parent.getField('volume'),pages:parent.getField('pages')};
    for(const a of pdfs){
      check(!stop(),'已停止');
      const d=await readPDF(a,parent,true);
      if(d.broken||d.edition.excluded||C.readingEvidence(d.desc,title,doi,meta).companion)continue;
      const pages=d.parsed.text.split('\f');
      check(pages.length===d.parsed.totalPages&&pages.length<=150,'页数无法核验或超过 150 页');
      const marks=[];
      for(const row of d.rows){
        const m=await Zotero.Items.getAsync(row.id),pos=JSON.parse(m.annotationPosition);
        delete pos.pageIndex;
        marks.push({...row,type:m.annotationType,rects:pos.rects,box:JSON.stringify(pos),text:m.annotationText||'',
          comment:m.annotationComment||'',color:m.annotationColor,author:m.annotationAuthorName,
          label:m.annotationPageLabel||'',sort:m.annotationSortIndex,tagData:JSON.stringify(m.getTags()),
          related:Object.keys(m.getRelations()).length>0,tags:m.getTags().map(t=>t.tag).sort().join('、')});
      }
      let embedded=[];
      {
        try{
          embedded=await comparePages({bytes:await IOUtils.read(d.path,{maxBytes:64*1024*1024+1}),inspectOnly:true},null,pages.length,stop);
          check(Array.isArray(embedded));
        }catch{embedded=null;}
      }
      docs.push({key:a.key,pages,marks,embedded,desc:d.desc,file:d.f,path:d.path,edition:d.edition});
    }
    check(docs.length>=2,'已另保留辅助材料，主文不足两份');
    const preferred=C.choosePDF(docs.map(d=>d.desc),title,doi,meta);
    const layouts=new Map();
    async function layout(d){
      if(!layouts.has(d)){
        try{
          const pages=await comparePages({bytes:await IOUtils.read(d.path,{maxBytes:64*1024*1024+1}),layoutOnly:true},
            null,d.pages.length,stop);
          layouts.set(d,pages.map(p=>C.glyphIndex(p.chars,p.view)));
        }catch{layouts.set(d,null);}
      }
      return layouts.get(d);
    }
    const repairs=[];
    for(const d of docs){
      if(!d.embedded?.length||!C.migrationIdentity(d.desc,title,doi)||d.edition.draft)continue;
      const range=/^(\d+)\s*[-–—]\s*(\d+)$/.exec(meta.pages);
      if(!range||+range[2]-range[1]+1!==d.pages.length)continue;
      const labels=new Map(d.pages.map((_,i)=>[String(+range[1]+i),i+1]));
      const numbered=d.marks.filter(m=>labels.has(m.label));
      if(new Set(numbered.map(m=>m.index)).size<2||numbered.some(m=>labels.get(m.label)!==m.index+1))continue;
      const ids=new Set(d.marks.map(m=>m.key));
      if(!notes.some(n=>n.includes('/'+d.key+'?page=')&&n.includes('annotation=')))continue;
      if(!notes.some(n=>[...n.matchAll(/items\/([A-Z0-9]{8})\?page=\d+&(?:amp;)?annotation=([A-Z0-9]{8})/g)]
        .some(([,pdf,k])=>pdf===d.key&&!ids.has(k))))continue;
      const positions=await layout(d);
      if(!positions)continue;
      const regions=[];
      for(const t of d.embedded){
        if(!['Highlight','Underline'].includes(t.type))continue;
        const text=positions[t.index].chars.filter(([,r])=>t.rects.some(([x,y,u,v])=>
          (r[0]+r[2])/2>=x&&(r[0]+r[2])/2<=u&&(r[1]+r[3])/2>=y&&(r[1]+r[3])/2<=v))
          .map(c=>c[0]).join('').normalize('NFC').replace(/[\s\u00ad]/gu,'');
        regions.push({page:t.index+1,text});
      }
      for(const [i,n] of notes.entries()){
        if(!n.includes('/'+d.key+'?page='))continue;
        for(const match of C.oldLinks(n,d.key,ids,labels,regions)){
          if(!await Zotero.DB.valueQueryAsync('SELECT itemID FROM items WHERE libraryID=? AND key=?',[libraryID,match.key]))
            repairs.push({...match,note:noteRefs[i].key,pdf:d.key});
        }
      }
    }
    const pairs=[];
    for(const a of docs)for(const b of docs){
      if(a===b)continue;
      check(!stop(),'已停止');
      const p=C.reviewAnnotations(a,b,a.marks,b.marks,notes);
      const sameLayout=p.aligned&&p.total===p.equal;
      const known=a.embedded!==null&&b.embedded!==null&&[a,b].every(d=>C.migrationIdentity(d.desc,title,doi));
      const sameEdition=known&&sameLayout&&a.edition.draft===b.edition.draft;
      const cross=known&&!sameLayout&&preferred===b.key&&!b.edition.draft&&
        (b.edition.published||C.readingEvidence(b.desc,title,doi,meta).issue);
      const used=new Set(),clashes=[];
      let similar=0;
      if(sameLayout&&a.embedded&&b.embedded)for(const m of a.embedded){
        const near=b.embedded.filter(t=>t.index===m.index+p.offset&&C.overlapsRects(m.rects,t.rects));
        const match=near.find(t=>!used.has(t)&&t.box===m.box&&t.body===m.body);
        if(match){used.add(match);similar++;}
        else if(near.length)clashes.push({page:m.index+1,type:m.type,count:near.length});
      }
      for(const [i,line] of p.lines.entries()){
        const mark=a.marks[i],text=['highlight','underline'].includes(mark.type);
        line.canMove=sameEdition&&line.mapped&&text;
        if(sameEdition&&mark.type==='image'&&!mark.next&&mark.rects?.length===1&&
          a.pages.length===b.pages.length&&!a.embedded.some(t=>t.index===mark.index&&C.overlapsRects(t.rects,mark.rects))){
          // Keep the annotation key and its cache. Never transform image rectangles.
          line.to=line.from;
          line.mapped=true;
          line.canMove=true;
          line.state=line.conflict?'图片区域已有批注':'图片区域，提交时核验整页图像';
          for(const link of line.links)link.proposal='zotero://open-pdf/library/items/'+b.key+'?page='+line.to+'&annotation='+mark.key;
        }
        if(cross&&text&&!mark.next){
          const src=await layout(a),dst=await layout(b);
          const anchor=src&&dst&&C.anchorQuote(mark,src[mark.index],dst);
          line.state='跨版摘录或坐标未能精确匹配，留在原件';
          if(anchor){
            line.relocation=anchor;line.to=anchor.to;line.mapped=true;
            line.targets=b.marks.filter(t=>t.index===anchor.to-1&&C.overlapsRects(anchor.rects,t.rects))
              .map(({key,type,color,text,comment,tags})=>({key,type,color,text,comment,tags}));
            line.conflict=!!line.targets.length;
            line.canMove=!line.conflict;
            line.state=line.conflict?'跨版目标已有批注，留在原件':'跨版摘录唯一，已按目标文字重建位置';
            for(const link of line.links)link.proposal='zotero://open-pdf/library/items/'+b.key+'?page='+anchor.to+'&annotation='+mark.key;
          }
        }
        if(line.canMove){
          line.embedded=b.embedded.filter(t=>t.index===line.to-1&&C.overlapsRects(line.relocation?.rects||mark.rects,t.rects)).map(t=>t.type);
          if(line.embedded.length){
            line.conflict=true;
            line.state='目标处有内嵌标记 '+line.embedded.join('、');
            if(line.relocation||mark.type==='image')line.canMove=false;
          }
        }
        if(line.conflict&&mark.type==='image')line.canMove=false;
        if(line.canMove&&line.conflict&&sameEdition&&!line.relocation&&text){
          line.archived=notes.some(n=>C.archivedQuote(n,mark,a.key));
          const targets=line.targets.map(t=>b.marks.find(m=>m.key===t.key));
          line.merge=!line.embedded?.length&&line.from===line.to&&C.conflictAction(mark,targets)||null;
        }
        if(!line.canMove)for(const link of line.links)link.proposal='';
      }
      pairs.push({...p,eligible:p.lines.some(l=>l.canMove),sameLayout,left:a.embedded?.length,right:b.embedded?.length,
        similar,conflicts:clashes.length,clashes});
    }
    for(const d of docs)check(await tools().digest(await pdfs.find(a=>a.key===d.key).getFilePathAsync())===d.desc.sha256);
    const report={preferred,pairs,repairs};
    const signature=digest([ref(parent),docs.map(d=>[d.file,d.marks]),noteRefs,report]);
    return {report,signature,docs,parent,noteRefs};
  }
  async function analyze(id,stop=()=>false,linksOnly=false){
    const {signature,report}=await (linksOnly?inspectLinks:inspect)(id,stop),token=uuid();
    while(reviews.size>=12)reviews.delete(reviews.keys().next().value);
    reviews.set(token,{id,signature,linksOnly,at:Date.now()});
    return {...report,token};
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
      b.rows.length-a.rows.length||priority(b.a)-priority(a.a));
    const count=keep.parsed.totalPages,marked=keep.embedded===true;
    check(!src.protected&&typeof keep.embedded==='boolean','两侧有标记、引用或受保护内容，保留原件');
    const copyTOC=!!(src.toc&&!keep.toc&&marked&&!src.rows.length&&!keep.rows.length&&
      !keep.a.getNote()&&!await protectedItem(keep.a));
    check(copyTOC||!src.toc||src.toc===keep.toc,'目录不同或仅副本有目录，保留原件');
    check(marked||keep.protected||!!keep.toc!==!!src.toc||keep.rows.length!==src.rows.length||priority(keep.a)!==priority(src.a),
      '同版候选缺少明确的保留依据');
    const pages=d=>d.parsed.text.split('\f').map(s=>s.normalize('NFKC').replace(/\s+/g,' ').trim());
    const a=pages(keep),b=pages(src);
    check(count>0&&count<=100&&src.parsed.totalPages===count&&a.length===count&&b.length===count,'页数或逐页文字不同，保留各版本');
    const watermark=a.some((t,i)=>t!==b[i]);
    if(watermark)check(!marked&&docs.every(d=>d.edition.identity&&!d.protected&&!d.toc&&!d.rows.length)
      &&priority(keep.a)>priority(src.a),'正文或批注不同，保留各版本');
    const read=async d=>{
      const bytes=await IOUtils.read(d.path,{maxBytes:64*1024*1024+1});
      check(bytes.length<=64*1024*1024&&await tools().digest(d.path)===d.f.sha256);
      return bytes;
    };
    const x=await read(keep),y=await read(src);
    if(marked)check(x.length>y.length&&y.every((v,i)=>x[i]===v),'未确认批注为原文件的增量保存，保留两份');
    check(await comparePages({bytes:x,marked,watermark},{bytes:y,marked:false},count,stop)===count,'页面核验未完成');
    return {keep,src,proof:{pages:count,marked,watermark,copyTOC}};
  }
  async function plan(parent,atts,automatic,stop=()=>false){
    guard(parent,automatic);
    check(!atts.some(a=>a&&pdfRole(a)!=='auto'),'已人工标记附件角色，禁止自动回收');
    check(!state.readingCopies?.[keyOf(parent)]?.protect,'已单独保护阅读版本，不回收 PDF 或缓存');
    const pdfs=sorted(atts.filter(isFilePDF));
    check(pdfs.length>=2,'没有多份主文 PDF');
    tools().closed(pdfs.map(a=>a.id));
    const docs=[],broken=[];
    for(const a of pdfs){
      const doc=await readPDF(a,parent);
      if(doc.broken)broken.push(doc);
      else if(!doc.edition.excluded){
        check(!C.mixedArticle(doc.parsed.text,parent.getField('title'),parent.getField('DOI'),doc.parsed.totalPages),
          '主文包含附录，保留原件、批注和配套缓存');
        docs.push(doc);
      }
    }
    check(docs.length&&docs.length+broken.length>=2,'没有可验证的完整主文，补充材料和勘误保留');
    const title=parent.getField('title'),doi=parent.getField('DOI');
    if(!automatic&&!broken.length&&docs.filter(d=>!C.readingEvidence(d.desc,title,doi).companion).length===1)
      throw Error('没有可验证的完整主文，补充材料和勘误保留');
    const preferred=C.choosePDF(docs.map(d=>d.desc),title,doi);
    if(!automatic&&docs.length===2&&!broken.length&&docs[0].parsed.totalPages!==docs[1].parsed.totalPages){
      const plan=C.pageAlignment(...docs.map(d=>d.parsed.text.split('\f')));
      check(!plan.extra,'疑似'+plan.extra+'，正文逐页文字一致 '+plan.equal+'/'+plan.total+' 页。保留双方，可预览偏移和引用');
    }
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
    check(new Set(archives.map(f=>f.pathHash)).size===archives.length,'缓存共用路径，保留全部文件');
    const files=[keep.f,...remove.map(d=>d.f),...zips];
    check(new Set(files.map(f=>f.pathHash)).size===files.length,'附件共用文件路径');
    const rows=[],parts=[];
    for(const src of remove)for(const row of src.rows){
      const move=!!pair||await compatible(src,keep,row);
      if(move&&keep.rows.length&&(src.f.sha256!==keep.f.sha256||keep.rows.some(m=>m.index===row.index)))
        throw Error('两份 PDF 均有原生批注，请预览冲突并选择迁移方向');
      if(!move)parts.push(await notePart(row,src));
      rows.push({...row,move});
    }
    const html=parts.length?'<h2>不同版式的 PDF 批注存档</h2><p>保留附件 '+keep.a.key+'</p>'+parts.join(''):'';
    check(html.length<90000,'批注存档过大，请人工处理');
    const equivalence=pair?.proof||null;
    const directory=equivalence?.copyTOC?{
      before:keep.a.getNote(),tree:pair.src.toc,
      after:pair.src.a.getNote().replaceAll('<a href="zotero://open-pdf/0_'+pair.src.a.key+'/','<a href="zotero://open-pdf/0_'+keep.a.key+'/')
    }:null;
    const record={schema:1,directory,equivalence,archives,parent:ref(parent),scope:scope(libraryID),title,files,pdfs:remove.length,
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
  const sets=new Map();
  // The preference is local to this library, version of the paper and exact
  // attachment set. Manual bindings always win. Never used by plan() or tick().
  function setHash(parent,docs){
    return digest([parent.getField('title'),parent.getField('DOI'),parent.getField('volume'),parent.getField('pages'),
      sorted(docs).map(d=>[d.key,d.sha256,d.name,d.filename,d.url])]);
  }
  function preferred(parent,docs){
    const saved=state.readingCopies?.[keyOf(parent)];
    if(!saved||bound(keyOf(parent))||!docs.every(d=>d.available&&d.sha256)||saved.signature!==setHash(parent,docs))return null;
    return docs.some(d=>d.key===saved.key)?saved.key:null;
  }
  function readingAuthors(parent){
    return (parent.getCreators?.()||[]).filter(v=>v.creatorTypeID===Zotero.CreatorTypes.getID('author'))
      .slice(0,2).map(v=>v.lastName);
  }
  function savedPolicy(parent,docs){
    const saved=state.readingCopies?.[keyOf(parent)];
    if(!saved?.analysis||bound(keyOf(parent)))return null;
    if(!preferred(parent,docs))throw Error('waiting-reading-review');
    return saved;
  }
  async function openReading(id){
    const parent=await lookup(id);guard(parent,false,true);
    const {pdfs,files}=await snapshot(parent);
    const docs=pdfs.map((a,i)=>({key:a.key,available:true,sha256:files[i].sha256,
      name:a.getField('title')||'',filename:a.attachmentFilename,url:a.getField('url')}));
    const key=preferred(parent,docs);
    check(key,'阅读版本已变化，请重新核对');
    await Zotero.getMainWindow().ZoteroPane.viewAttachment(pdfs.find(a=>a.key===key).id);
  }
  async function indexed(a){
    if(!indexedText)return '';
    try{return await indexedText(a);}catch{return '';}
  }
  async function compareGlyphs(parent,a,d){
    if(!glyphCache)return;
    for(const z of await lookup(parent.getAttachments())){
      if(z.deleted||z.attachmentContentType!=='application/zip')continue;
      try{
        const md=await glyphCache(parent,a,z,d.count);
        if(md&&C.glyphEvidence(d.text,md)){
          d.cacheProof={key:z.key,heading:md.split('\n')[0].slice(0,320)};
          return;
        }
      }catch{/* Unknown provenance is not evidence. */}
    }
  }
  async function snapshot(parent){
    const pdfs=sorted((await lookup(parent.getAttachments())).filter(isFilePDF));
    const notes=sorted(await lookup(parent.getNotes())).filter(n=>!n.deleted);
    const files=[],native=[];
    for(const pdf of pdfs){
      files.push(await file(pdf,parent));
      for(const item of sorted(pdf.getAnnotations(true))){
        await item.loadAllData();
        native.push({...ref(item),pdf:pdf.key,deleted:item.deleted});
      }
    }
    return {pdfs,notes,files,signature:digest([ref(parent),files,native,notes.map(ref),
      state.readingCopies?.[keyOf(parent)],!!bound(keyOf(parent))])};
  }
  function block(m){
    const link='<a href="zotero://open-pdf/library/items/'+m.key+'?page='+m.page+'">'+m.key+' · PDF 第 '+m.page+' 页</a>';
    return '<blockquote><p>'+C.escape(m.quote||'请打开原页查看标记')+'</p>'+
      (m.comment?'<p>'+C.escape(m.comment)+'</p>':'')+
      '<p>'+link+' · '+C.escape([m.type,m.color,m.author].filter(Boolean).join(' · '))+' · LF-'+m.fingerprint+'</p></blockquote>';
  }
  // Optional native copies only onto an unmarked, identical text layout.
  // A reader may choose this instead of notes. The source is never edited.
  function nativeCopies(docs,rows,layouts){
    if(docs.length!==2||!docs.every(d=>d.available&&d.main&&!d.draft&&d.clean))return [];
    const dst=docs.find(d=>!d.native&&!d.marks),src=docs.find(d=>d.marks);
    if(!dst||!src||src.native||src.text!==dst.text||src.count!==dst.count)return [];
    const pages=layouts.get(dst.key).pages.map(p=>C.glyphIndex(p.chars,p.view));
    const copies=[];
    for(const m of rows){
      if(m.skip||!m.quote||m.comment||m.author||!/^#[a-f0-9]{6}$/.test(m.color))continue;
      const pos=C.anchorQuote({text:m.quote,rects:m.rects},pages[m.page-1],pages);
      if(!pos||pos.to!==m.page||copies.some(c=>c.index===m.page-1&&C.overlapsRects(c.rects,pos.rects)))continue;
      copies.push({key:dst.key,index:m.page-1,sort:pos.sort,rects:pos.rects,text:m.quote,color:m.color,
        label:layouts.get(dst.key).labels?.[m.page-1]||String(m.page),type:m.type.toLowerCase()});
    }
    return copies;
  }
  async function createCopies(r,copies){
    for(const c of copies){
      const n=new Zotero.Item('annotation');n.libraryID=libraryID;n.parentItemID=r.files.find(v=>v.key===c.key).id;
      n.annotationType=c.type;n.annotationText=c.text;n.annotationColor=c.color;n.annotationPageLabel=c.label;
      n.annotationPosition=JSON.stringify({pageIndex:c.index,rects:c.rects});n.annotationSortIndex=c.sort;
      await n.save();await n.loadAllData(true);
      check(n.annotationText===c.text&&n.annotationColor===c.color,'原生摘录回读不一致');
      r.copies.push({...ref(n),parent:n.parentItemID});
    }
    await write(r);
  }
  async function unreferenced(item){
    return item.isEditable()&&!Object.keys(item.getRelations()).length&&
      !await Zotero.DB.valueQueryAsync('SELECT 1 FROM itemRelations WHERE object LIKE ? LIMIT 1',['%/items/'+item.key])&&
      !await Zotero.DB.valueQueryAsync('SELECT 1 FROM itemNotes WHERE itemID<>? AND itemID NOT IN (SELECT itemID FROM deletedItems) AND note LIKE ? LIMIT 1',[item.id,'%'+item.key+'%']);
  }
  async function reviewSet(id,stop=()=>false){
    const parent=await lookup(id);guard(parent,false,true);
    const {pdfs,notes,files,signature}=await snapshot(parent);
    check(pdfs.length>=2,'没有多份主文 PDF');
    const title=parent.getField('title'),doi=parent.getField('DOI');
    const authors=readingAuthors(parent);
    const meta={volume:parent.getField('volume'),pages:parent.getField('pages'),authors};
    const sections=new Map();
    const layouts=new Map(),docs=[],rows=[],existing=notes.map(n=>n.getNote());
    for(const [i,a] of pdfs.entries()){
      check(!stop(),'已停止');
      const key=a.key,marks=a.getAnnotations().filter(v=>!v.deleted);
      const d={key,name:a.getField('title')||'',filename:a.attachmentFilename,url:a.getField('url'),
        sha256:files[i].sha256,available:false,native:marks.length,marks:0,role:'待核对',toc:!!a.getNote().trim()};
      docs.push(d);
      try{
        const bytes=await IOUtils.read(await a.getFilePathAsync(),{maxBytes:64*1024*1024+1});
        check(bytes.length<=64*1024*1024&&tools().markers(bytes),'文件不完整');
        const data=await comparePages({bytes,archiveOnly:true},null,0,stop);
        d.count=data.pages.length;d.text=data.pages.map(p=>p.text).join('\f');
        Object.assign(d,C.readingRole(d,title,doi,meta));d.available=true;
        d.clean=data.clean;d.marks=data.marks.length;
        d.warnings=C.versionWarnings(d.text);
        if(d.glyphReview)await compareGlyphs(parent,a,d);
        if(pdfs.length===2&&d.main&&d.clean)layouts.set(key,data);
        if(!d.main&&d.count!==2)continue;
        for(const m of d.main?data.marks:[]){
          const [rgb,comment,author]=JSON.parse(m.body);
          const color=rgb&&Object.values(rgb).length===3?'#'+Object.values(rgb).map(n=>n.toString(16).padStart(2,'0')).join(''):'';
          const {quote,warnings}=C.embeddedSelection(m,data.pages[m.index].chars);
          const fingerprint=digest([key,d.sha256,m.index,m.box,m.body]).slice(0,24);
          const row={key,page:m.index+1,type:m.type,quote,warnings,comment,author,color,fingerprint,rects:m.rects};
          if(!['Text','Highlight','Underline','Square'].includes(m.type)||(!quote&&!comment&&m.type!=='Square')||
            comment.length>8192||author.length>512||/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(comment+author))
            row.skip='定位不全，保留原标记';
          else if(C.embeddedArchived(existing,row)||rows.some(v=>v.fingerprint===fingerprint))row.skip='已有存档';
          else if(warnings.length)row.skip='需核对原页';
          else if(quote&&!comment&&marks.some(n=>n.annotationText&&n.annotationText.replace(/\s/g,'')===quote.replace(/\s/g,'')&&
            JSON.parse(n.annotationPosition).pageIndex===m.index))row.skip='原页已有相同原生摘录';
          rows.push(row);
        }
      }catch(e){
        if(stop())throw e;
        d.available=false;d.main=false;d.role=reason(e);d.text='';
      }
      // Untrusted forms are never passed to the annotation or disposal paths.
      if(!d.available||d.count===2){
        const raw=await indexed(a),slice=C.letterSlice(raw,title,doi,authors);
        if(slice&&!C.auxiliary(d)&&!C.edition({...d,text:raw},title,doi).excluded){
          sections.set(key,{...slice,indexHash:hash(raw),sliceHash:hash(slice.text)});
          Object.assign(d,{section:true,main:false,available:false,count:2,role:'混排通信 · 仅核对索引，不处理原件'});
          layouts.delete(key);
        }
      }
    }
    check(!stop(),'已停止');
    const linked=!!bound(keyOf(parent)),prior=preferred(parent,docs.map(d=>d.section?{...d,available:true}:d));
    const section=sections.size===1?[...sections.keys()][0]:null;
    const choice=linked?{key:null,reason:'沿用手动绑定'}:section&&docs.every(d=>d.key===section||d.available&&!d.main)?
      {key:section,reason:'两页含相邻通信，须确认正文范围',readOnly:true}:C.readingPlan(docs,title,doi,meta);
    const available=new Set(docs.filter(d=>d.main&&d.available).map(d=>d.key));
    const usable=rows.filter(m=>!m.skip&&available.has(m.key));
    const copies=linked?[]:nativeCopies(docs,usable,layouts);
    const saved=state.readingCopies?.[keyOf(parent)];
    const key=prior?null:choice.key;
    const modes=key?(sections.has(key)?['hold','section']:choice.readOnly?['hold']:['hold','full']):[];
    const sectionData=sections.get(key||prior);
    const targets=correctionTargets(notes,docs,rows,pdfs);
    const omitted=rows.filter(m=>available.has(m.key)&&m.type==='Highlight'&&!m.quote&&!m.comment&&m.skip!=='已有存档'&&!existing.some(n=>n.includes('LF-'+m.fingerprint)));
    const html=usable.length?'<h2>PDF 内嵌批注摘录 · '+C.escape(title)+'</h2><p>原文件保留。请点击页码核对原文及图形。</p>'+usable.map(block).join(''):'';
    check(html.length<500000,'存档笔记过大，已保留原件');
    const token=uuid();
    while(sets.size>=12)sets.delete(sets.keys().next().value);
    sets.set(token,{id,targets,omitted,modes:[...modes],sectionData,signature,html,key,copies,at:Date.now(),count:usable.length,hash:setHash(parent,docs)});
    return {token,key,prior,modes,analysis:prior?saved?.analysis||'full':null,
      section:sectionData&&{text:sectionData.text,columns:sectionData.columns,refs:sectionData.refs,next:sectionData.next},
      targets:targets.map(t=>({...t})),reason:prior?"沿用已有阅读选择":choice.reason,linked,count:usable.length,rows:rows.map(({rects,...m})=>m),native:copies.map(c=>({key:c.key,page:c.index+1,text:c.text})),
      docs:docs.map(({text,url,filename,name,...d})=>d)};
  }
  const changes=new Map();
  function correctionTargets(notes,docs,rows,pdfs){
    const targets=[];
    for(const d of docs.filter(v=>v.available&&(v.main||v.glyphReview))){
      const a=pdfs.find(v=>v.key===d.key);
      const native=a.getAnnotations().filter(v=>!v.deleted&&!v.annotationIsExternal&&v.annotationType==='highlight');
      for(const n of notes){
        const html=n.getNote();
        for(const [chunk] of html.matchAll(/<blockquote>[\s\S]*?<\/blockquote>/g)){
          const link='zotero://open-pdf/library/items/'+d.key+'?page=';
          if(!chunk.includes(link))continue;
          const base={pdf:d.key,note:n.key,sha256:d.sha256};
          const fp=chunk.match(/ · LF-([a-f0-9]{24})<\/p><\/blockquote>$/)?.[1];
          const m=fp&&d.main&&rows.find(v=>v.key===d.key&&v.fingerprint===fp);
          if(m&&chunk.includes(link+m.page+'"')){
            const text=chunk.match(/^<blockquote><p>([^<]+)<\/p>/)?.[1];
            if(text)targets.push({...base,fp,page:m.page,before:C.visible(text),warnings:m.warnings});
          }else{
            const item=native.find(v=>chunk.includes('&annotation='+v.key+'"'));
            if(!item?.annotationText||!chunk.includes('>'+C.escape(item.annotationText)+'</span>'))continue;
            targets.push({...base,mark:item.key,page:JSON.parse(item.annotationPosition).pageIndex+1,
              before:item.annotationText,commentBefore:item.annotationComment||'',warnings:C.quoteRisks(item.annotationText)});
          }
        }
      }
    }
    return targets;
  }
  function correctedBlock(html,e){
    const once=(text,from,to)=>{
      check(from&&text.split(from).length===2,'原文不唯一或已改变');
      return text.replace(from,()=>to);
    };
    const link='zotero://open-pdf/library/items/'+e.pdf+'?page=';
    if(e.append){
      check(html.includes(link)&&!html.includes('LF-'+e.fp)&&html.includes('PDF 内嵌批注摘录'));
      return html+'<blockquote><p>'+C.escape(e.after)+'</p><p><a href="'+link+e.page+'">'+e.pdf+' · PDF 第 '+e.page+' 页</a> · 原页核对 · LF-'+e.fp+'</p></blockquote>';
    }
    const blocks=(html.match(/<blockquote>[\s\S]*?<\/blockquote>/g)||[]).filter(s=>s.includes(link)&&
      (e.fp?s.includes('LF-'+e.fp):s.includes('&annotation='+e.mark+'"')));
    check(blocks.length===1,'摘录重复或已变化');
    const old=blocks[0];
    let out=once(old,'>'+C.escape(e.before)+(e.fp?'</p>':'</span>'),'>'+C.escape(e.after)+(e.fp?'</p>':'</span>'));
    if(e.mark&&e.commentAfter!==e.commentBefore){
      const comment=s=>'<br>'+C.escape(s.split('\n')[0])+' (<a href="';
      out=once(out,comment(e.commentBefore),comment(e.commentAfter));
    }
    return once(html,old,out);
  }
  async function previewCorrections(token,edits){
    const p=sets.get(token);
    check(p&&Date.now()-p.at<600000&&edits.length&&edits.length<=100,'请重新核对摘录');
    const parent=await lookup(p.id),s=await snapshot(parent);
    guard(parent,false,true);check(s.signature===p.signature,'预览后原文已变化');
    const touched=new Map(),seen=new Set();
    for(const e of edits){
      const id=e.mark||e.fp;
      check(!seen.has(id)&&!!e.mark!==!!e.fp&&typeof e.after==='string'&&e.after.trim()&&e.after.length<=8192&&
        !/[\u0000-\u001f\uFFFD\p{Co}]/u.test(e.after)&&e.after!==e.before,'重复或无效的纠错');
      seen.add(id);
      const n=s.notes.find(v=>v.key===e.note),a=s.pdfs.find(v=>v.key===e.pdf);
      check(n?.isEditable()&&a&&s.files.find(f=>f.key===e.pdf)?.sha256===e.sha256,'附件或笔记不匹配');
      if(e.append){
        check(e.fp&&!e.before&&p.omitted.some(m=>m.key===e.pdf&&m.page===e.page&&m.fingerprint===e.fp));
      }else{
        check(p.targets.some(t=>t.pdf===e.pdf&&t.note===e.note&&t.mark===e.mark&&t.fp===e.fp&&
          t.page===e.page&&t.before===e.before&&t.commentBefore===e.commentBefore),'未找到匹配的原始摘录');
      }
      const row=touched.get(n.key)||{...ref(n),note:true,before:n.getNote(),after:n.getNote()};
      row.after=correctedBlock(row.after,e);touched.set(n.key,row);
      if(e.mark){
        const m=a.getAnnotations().find(v=>v.key===e.mark);
        check(m?.isEditable()&&!m.deleted&&!m.annotationIsExternal&&typeof e.commentAfter==='string'&&e.commentAfter.length<=8192);
        touched.set(m.key,{...ref(m),pdf:a.key,position:m.annotationPosition,before:m.annotationText,after:e.after,
          commentBefore:e.commentBefore,commentAfter:e.commentAfter});
      }
    }
    const r={schema:5,kind:'correction',scope:scope(libraryID),id:uuid(),at:Date.now(),status:'prepared',
      parent:ref(parent),signature:p.signature,title:parent.getField('title'),files:s.files,rows:[...touched.values()],count:edits.length};
    while(changes.size>=8)changes.delete(changes.keys().next().value);
    changes.set(r.id,r);
    return {token:r.id,count:r.count,notes:r.rows.filter(t=>t.note).length,native:r.rows.filter(t=>!t.note).length};
  }
  async function changeExcerpts(r,reverse){
    const parent=await lookup(r.parent.id);
    guard(parent,false,true);check(parent.key===r.parent.key);
    return tools().lock(parent,async()=>{
      if(!reverse)await write(r);
      await Zotero.DB.executeTransaction(async()=>{
        const s=await snapshot(parent),editors=Zotero.Notes?._editorInstances;
        guard(parent,false,true);tools().closed(s.files.map(f=>f.id));
        check(reverse?digest(s.files)===digest(r.files):s.signature===r.signature,'附件或摘录已修改');
        const updates=r.rows.map(row=>{
          const item=row.note?s.notes.find(n=>n.key===row.key):s.pdfs.find(a=>a.key===row.pdf)?.getAnnotations().find(v=>v.key===row.key);
          check(item?.id===row.id&&item.isEditable()&&!item.deleted&&Array.isArray(editors)&&
            !editors.some(e=>(e.itemID||e._item?.id)===row.id),'笔记已打开或内容不可编辑');
          const matches=(text,comment)=>row.note?item.getNote()===text:
            item.annotationPosition===row.position&&item.annotationText===text&&(item.annotationComment||'')===comment;
          if(reverse&&r.status==='prepared'&&matches(row.before,row.commentBefore))return null;
          check(reverse?matches(row.after,row.commentAfter):matches(row.before,row.commentBefore),'摘录已修改，停止覆盖');
          return {item,row,matches};
        });
        for(const v of updates.filter(Boolean)){
          const {item,row,matches}=v;
          const text=reverse?row.before:row.after,comment=reverse?row.commentBefore:row.commentAfter;
          if(row.note)item.setNote(text);
          else{item.annotationText=text;item.annotationComment=comment;}
          await item.save();await item.loadAllData(true);
          check(matches(text,comment),'纠错回读不一致');
        }
      });
      r.status=reverse?'restored':'committed';await write(r);
      return {journal:r.id,count:r.count};
    });
  }
  async function applyCorrections(token,confirm){
    const r=changes.get(token);changes.delete(token);
    check(r&&Date.now()-r.at<600000&&await confirm({count:r.count,parent:r.parent.key})===true,'未确认或预览已过期');
    return changeExcerpts(r,false);
  }
  async function applySet(token,options,confirm,stop=()=>false){
    const p=sets.get(token);sets.delete(token);
    check(p&&Date.now()-p.at<600000,'预览已失效');
    const parent=await lookup(p.id),k=keyOf(parent);
    const count=options.archive?p.count:0,key=options.prefer?p.key:null;
    const copies=options.native?p.copies:[];
    const analysis=key?(options.analysis||'full'):null;
    check(!key||p.modes.includes(analysis),'该版本仅允许核对后的阅读方式');
    const section=analysis==='section'?p.sectionData:null;
    check(!section||options.confirmSlice===true,'请先核对分栏正文');
    const protect=!!key&&(analysis!=='full'||options.protect===true);
    check(!options.native||!options.archive&&!options.prefer&&copies.length,'请单独确认原生摘录');
    check(count||key||copies.length,'没有所选操作');
    return tools().lock(parent,async()=>{
      const verifySet=async()=>{
        const s=await snapshot(parent);
        guard(parent,false,true);check(!stop(),'已停止');
        tools().closed(s.files.map(f=>f.id));
        check(p.signature===s.signature&&(!key||!bound(k)),'预览后文件、笔记或批注已变化');
        if(section)check(hash(await indexed(s.pdfs.find(a=>a.key===key)))===section.indexHash,'索引已变化，请重新预览');
        return s;
      };
      const {files}=await verifySet();
      check(await confirm({key,count,native:copies.length,analysis,protect})===true,'未确认，未修改文库');
      const r={schema:4,kind:'reading',id:uuid(),scope:scope(libraryID),at:Date.now(),status:'prepared',
        parent:ref(parent),title:parent.getField('title'),files,key,count,analysis,protect,copies:[],previous:state.readingCopies?.[k]||null};
      await write(r);
      await Zotero.DB.executeTransaction(async()=>{
        await verifySet();
        if(copies.length)await createCopies(r,copies);
        if(count){
          const note=new Zotero.Item('note');note.libraryID=libraryID;note.parentItemID=parent.id;
          note.setNote(p.html);await note.save();await note.loadAllData(true);
          check(note.getNote()===p.html,'摘录回读不一致');
          r.archive=ref(note);await write(r);
        }
        check(!stop(),'已停止');
      });
      if(key){
        const prefs=state.readingCopies||={};
        prefs[k]={key,signature:p.hash,journal:r.id,analysis,protect,
          ...(section?{indexHash:section.indexHash,sliceHash:section.sliceHash}: {})};
        engine.wakeReading?.(k);
        try{await engine.save();}catch(e){
          if(r.previous)prefs[k]=r.previous;else delete prefs[k];
          throw e;
        }
      }
      r.status='committed';await write(r);
      return {journal:r.id,key,count,native:copies.length,note:r.archive?.key||null};
    });
  }
  async function undoSet(id,r){
    check(r.id===id&&r.scope===scope(libraryID)&&['prepared','committed'].includes(r.status));
    const parent=await lookup(r.parent.id);guard(parent,false,true);
    check(parent.key===r.parent.key);
    return tools().lock(parent,async()=>{
      const k=keyOf(parent),saved=state.readingCopies?.[k];
      if(r.key)check(saved?.journal===id||r.status==='prepared'&&digest(saved||null)===digest(r.previous),'已有更新的阅读选择，请按倒序撤销');
      if(r.copies.length)await Zotero.DB.executeTransaction(async()=>{
        tools().closed(r.files.map(v=>v.id));
        const ids=[];
        for(const m of r.copies){
          const a=await lookup(m.id);
          if(!a&&r.status==='prepared')continue;
          check(a?.isAnnotation()&&a.key===m.key&&a.parentItemID===m.parent&&r.files.some(f=>f.id===m.parent)&&
            stamp(a)===m.stamp&&await unreferenced(a),'原生摘录已编辑、移动或被引用，保留批注');
          if(!a.deleted)ids.push(a.id);
        }
        if(ids.length)await Zotero.Items.trash(ids);
      });
      if(r.archive)await Zotero.DB.executeTransaction(async()=>{
        const n=await lookup(r.archive.id);
        if(!n&&r.status==='prepared')return;
        const editors=Zotero.Notes?._editorInstances;
        check(n?.isNote()&&n.key===r.archive.key&&n.parentItemID===parent.id&&stamp(n)===r.archive.stamp&&
          Array.isArray(editors)&&!editors.some(e=>(e.itemID||e._item?.id)===n.id)&&!n.getAttachments(true).length&&await unreferenced(n),
          '摘录已修改、打开或被引用，保留笔记');
        if(!n.deleted)await Zotero.Items.trash([n.id]);
      });
      if(r.key&&saved?.journal===id){
        if(r.previous)state.readingCopies[k]=r.previous;else delete state.readingCopies[k];
        engine.wakeReading?.(k);
        await engine.save();
      }
      r.status='restored';await write(r);
    });
  }
  async function history(){
    if(!await IOUtils.exists(folder))return [];
    const list=[];
    for(const path of await IOUtils.getChildren(folder)){
      if(!/[\\/][a-f0-9-]{36}\.json$/.test(path))continue;
      try{
        const r=await IOUtils.readJSON(path);
        if(r.schema===5&&r.kind==='correction'&&r.scope===scope(libraryID))
          list.push({id:r.id,title:r.title,at:r.at,status:r.status,correction:true,count:r.count});
        if(r.schema===4&&r.kind==='reading'&&r.scope===scope(libraryID)&&r.status!=='aborted')
          list.push({id:r.id,title:r.title,at:r.at,status:r.status,reading:true,count:r.count,key:r.key,native:r.copies.length});
        if(r.schema===3&&r.kind==='links'&&r.scope===scope(libraryID)&&r.status!=='aborted')
          list.push({id:r.id,title:r.title,at:r.at,status:r.status,repair:true,links:r.keys.length});
        if(r.schema===2&&r.kind==='migration'&&r.scope===scope(libraryID)&&r.status!=='aborted'){
          list.push({id:r.id,title:r.title,at:r.at,status:r.status,migration:true,from:r.files[0].key,to:r.files[1].key,
            merged:r.rows.filter(x=>x.redirect).length,archived:!!r.archive,moved:r.rows.length,links:r.notes.reduce((n,v)=>n+v.count,0)});
        }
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
      if(r.directory&&n===0){
        if(after)expectedFile.stamp=r.directory.afterStamp;
        check(after?contents(a,r.equivalence.pages)===r.directory.tree:
          !a.getNote()&&!await protectedItem(a),'保留件目录已改变');
      }
      check(digest(await file(a,parent))===digest(expectedFile),'附件内容、路径或属性已改变');
      const expected=rows.filter(row=>dest(row)===f.id).map(row=>row.id).sort();
      check(digest(expected)===digest(a.getAnnotations(true).map(a=>a.id).sort()),'批注数量已变化');
      if(n&&!after){
        const toc=r.tocKeys?.includes(a.key);
        if(toc){
          const keeper=await lookup(r.files[0].id),tree=contents(a,Infinity);
          check(tree&&tree===(r.directory?r.directory.tree:contents(keeper,Infinity))&&(r.equivalence||f.sha256===r.files[0].sha256),'目录或附件已改变');
        }
        check(!await protectedItem(a,toc),'附件新增引用、笔记或标签');
      }
    }
    tools().closed(r.files.map(f=>f.id));
  }
  async function transfer(r,undo){
    if(r.directory){
      const keep=await lookup(r.files[0].id);
      keep.setNote(undo?r.directory.before:r.directory.after);
      await keep.save();await keep.loadAllData(true);
      if(!undo){
        check(contents(keep,r.equivalence.pages)===r.directory.tree,'复制目录后链接或结构不一致');
        r.directory.afterStamp=stamp(keep);
        await write(r);
      }
    }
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
    const valid=()=>{guard(parent,r.automatic);check(!state.readingCopies?.[keyOf(parent)]?.protect,'已保护阅读版本');check(!stop(),'已停止');tools().closed(r.files.map(f=>f.id));};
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
  // This transaction never trashes an attachment. Every selected annotation
  // retains its Zotero key. Notes and positions must round-trip byte for byte.
  const coordinates=a=>({position:a.annotationPosition,sort:a.annotationSortIndex,label:a.annotationPageLabel||''});
  function unchangedFields(a,redirect=false){
    const data=JSON.parse(tools().content(a));
    // Soft deletion is the only permitted state change for a redirected
    // source. Check deleted separately and compare every other field.
    if(redirect)delete data.deleted;
    for(const name of ['annotationPosition','annotationSortIndex','annotationPageLabel'])delete data[name];
    return digest(data);
  }
  async function referenceIDs(rows){
    const ids=new Set();
    for(const row of rows){
      check(/^[A-Z0-9]{8}$/.test(row.key));
      const found=await Zotero.DB.columnQueryAsync(
        'SELECT itemID FROM itemNotes WHERE itemID NOT IN (SELECT itemID FROM deletedItems) AND note LIKE ?',['%'+row.key+'%']);
      for(const id of found)ids.add(id);
    }
    return [...ids].sort((a,b)=>a-b);
  }
  async function linkNotes(parent,from,to,rows){
    const notes=[];
    for(const id of await referenceIDs(rows)){
      const n=await lookup(id);
      check(n?.isNote()&&!n.deleted&&n.isEditable()&&n.parentItemID===parent.id&&n.libraryID===libraryID,
        '存在其他条目或不可编辑笔记的引用，已保留');
      const before=n.getNote();
      const {after,count}=C.migrationLinks(before,from,to,rows);
      check(count>0&&before!==after&&before.length<=500000,'无法确认笔记链接或笔记过大');
      notes.push({...ref(n),before,after,count});
    }
    return notes;
  }
  function migrationGuard(parent,r,stop){
    guard(parent);
    check(!stop(),'已停止');
    check(parent.id===r.parent.id&&parent.key===r.parent.key&&r.scope===scope(parent.libraryID)&&(r.kind==='links'?r.files.length===1:r.files.length===2&&r.files[0].id!==r.files[1].id));
    tools().closed(r.files.map(f=>f.id));
    const editors=Zotero.Notes?._editorInstances;
    check(Array.isArray(editors)&&!editors.some(e=>[...r.notes,r.archive].filter(Boolean).some(n=>n.id===(e.itemID||e._item?.id))),
      '请先关闭引用笔记的编辑窗口或切换到其他条目');
  }
  async function verifyMigration(parent,r,after){
    const expectedRefs=after&&r.rows.some(m=>m.redirect)?r.notes.filter(n=>r.rows.some(m=>!m.redirect&&n.after.includes(m.key))).map(n=>n.id):r.notes.map(n=>n.id);
    if(after&&r.archive)expectedRefs.push(r.archive.id);
    check(digest(await referenceIDs(r.rows))===digest(expectedRefs.sort((a,b)=>a-b)),'引用笔记已变化，请重新核对');
    if(r.archive){
      const note=await lookup(r.archive.id);
      check(note?.isNote()&&note.key===r.archive.key&&note.parentItemID===parent.id&&note.deleted===!after&&
        stamp(note)===r.archive.stamp,'存档笔记已编辑，停止撤销');
    }
    for(const n of r.notes){
      const item=await lookup(n.id);
      check(item?.isNote()&&item.key===n.key&&!item.deleted&&item.isEditable()&&item.libraryID===libraryID&&
        item.parentItemID===parent.id&&item.getNote()===(after?n.after:n.before)&&stamp(item)===(after?n.afterStamp:n.stamp),
        '引用笔记已编辑或移动，未覆盖任何内容');
    }
    const all=[...r.original,...r.rows];
    for(const [i,f] of r.files.entries()){
      const a=await lookup(f.id);
      check(a&&!a.deleted&&isFilePDF(a)&&digest(await file(a,parent))===digest(f),'附件内容、路径或属性已改变');
      const expected=all.filter(row=>!(after&&row.redirect)&&(after&&row.before?1:row.side)===i).map(v=>v.id).sort();
      const active=await Zotero.DB.columnQueryAsync('SELECT itemID FROM itemAnnotations WHERE parentItemID=? AND itemID NOT IN (SELECT itemID FROM deletedItems)',[a.id]);
      check(digest(expected)===digest(active.sort()),'批注集合已变化');
    }
    for(const row of all){
      const a=await lookup(row.id),moved=after&&row.before&&!row.redirect;
      if(row.redirect)check(!await Zotero.DB.valueQueryAsync('SELECT 1 FROM itemRelations WHERE object LIKE ? LIMIT 1',['%/items/'+row.key]),'重复批注有关联');
      const changed=after&&(row.before||row.edit);
      if(row.redirect)check(stamp(a)===row.stamp,'回收批注内容变化');
      if(row.edit){
        const data=JSON.parse(tools().content(a));
        data.annotationComment=row.edit.before;
        delete data.deleted;
        check(digest(data)===row.stamp,'目标批注的其他属性发生变化');
      }
      check(a?.isAnnotation()&&a.key===row.key&&!!a.deleted===!!(after&&row.redirect)&&a.isEditable()&&!a.annotationIsExternal&&
        a.libraryID===libraryID&&a.parentItemID===r.files[moved?1:row.side].id&&
        stamp(a)===(changed?row.afterStamp:row.stamp),'批注已改变，请重新核对');
      if(row.edit)check(a.annotationComment===(after?row.edit.after:row.edit.before),'合并评论回读不一致');
      if(row.before)check(digest(coordinates(a))===digest(moved?row.after:row.before)&&unchangedFields(a,row.redirect)===row.fields,
        '批注位置或内容回读不一致');
    }
  }
  async function reloadMigration(r){
    for(const row of [...r.files,...r.rows,...r.original,...r.notes,...(r.archive?[r.archive]:[])]){
      const item=await lookup(row.id);
      if(item)await item.loadAllData(true);
    }
  }
  async function changeMigration(parent,r,undo,stop){
    const valid=()=>migrationGuard(parent,r,stop);
    valid();
    try{
      await Zotero.DB.executeTransaction(async()=>{
        valid();
        if(!undo)check(stamp(parent)===r.parent.stamp,'条目信息已改变');
        await verifyMigration(parent,r,undo);
        for(const row of r.rows){
          valid();
          const a=await lookup(row.id),pos=undo?row.before:row.after;
          if(row.redirect){
            // The source stays on its own attachment, recoverable until trash is emptied.
            a.deleted=!undo;
            await a.save();
            continue;
          }
          a.parentItemID=r.files[undo?0:1].id;
          a.annotationPosition=pos.position;a.annotationSortIndex=pos.sort;a.annotationPageLabel=pos.label;
          await a.save();
        }
        for(const row of r.original.filter(x=>x.edit)){
          const item=await lookup(row.id);
          item.annotationComment=undo?row.edit.before:row.edit.after;
          await item.save();
        }
        if(r.archiveHTML){
          if(undo)await Zotero.Items.trash([r.archive.id]);
          else{
            const note=new Zotero.Item('note');note.libraryID=libraryID;note.parentItemID=parent.id;
            note.setNote(r.archiveHTML);await note.save();await note.loadAllData(true);
            check(note.getNote()===r.archiveHTML,'存档笔记回读不一致');
            r.archive=ref(note);
          }
        }
        for(const n of r.notes){
          valid();
          const item=await lookup(n.id);
          item.setNote(undo?n.before:n.after);await item.save();
        }
        await reloadMigration(r);
        if(!undo){
          for(const row of [...r.rows,...r.notes,...r.original.filter(m=>m.edit)])row.afterStamp=stamp(await lookup(row.id));
          await write(r);
        }
        await verifyMigration(parent,r,!undo);valid();
      });
    }catch(e){await reloadMigration(r);throw e;}
  }
  async function migrate(token,from,to,selection,confirm,stop=()=>false){
    const saved=reviews.get(token);reviews.delete(token);
    check(saved&&!saved.linksOnly&&Date.now()-saved.at<1800000,'批注预览已失效，请重新预览');
    check(from!==to&&Array.isArray(selection)&&selection.length&&selection.length<=150,'请指定一个方向并选择批注');
    const choices=new Map(selection.map(v=>[v.key,v.decision]));
    check(choices.size===selection.length,'请勿重复选择批注');
    const parent=await lookup(saved.id);guard(parent);
    return tools().lock(parent,async()=>{
      const parentStamp=stamp(parent);
      const {signature,docs,report,noteRefs}=await inspect(parent.id,stop);
      check(stamp(parent)===parentStamp&&signature===saved.signature,'预览后文献、批注或笔记已变化');
      const pair=report.pairs.find(v=>v.from===from&&v.to===to);
      check(pair?.eligible,'没有通过核验的可迁移批注');
      const [a,b]=[from,to].map(key=>docs.find(d=>d.key===key));
      tools().closed([a.file.id,b.file.id]);
      const lines=pair.lines.filter(l=>choices.has(l.key));
      const merge=lines.filter(l=>l.merge&&choices.get(l.key)===l.merge.decision);
      check(new Set(merge.map(l=>l.merge.target)).size===merge.length,'同一目标不能重复合并');
      check(lines.length===choices.size&&lines.every(l=>l.canMove&&(merge.includes(l)||
        choices.get(l.key)==='archive-move'&&l.archived===false||
        choices.get(l.key)===(l.relocation?'reanchor':l.conflict?'keep-both':'move'))),
        '冲突须逐条选择保留双方，无法定位的批注不能迁移');
      const pages=[...new Map(lines.map(l=>[l.from+':'+l.to,{from:l.from,to:l.to,reflow:!!l.relocation}])).values()];
      for(const page of pages)page.images=a.marks.filter(m=>choices.has(m.key)&&m.type==='image'&&m.index===page.from-1)
        .map(m=>m.rects[0]);
      const bytes=async d=>IOUtils.read(d.path,{maxBytes:64*1024*1024+1});
      const proof=await comparePages({bytes:await bytes(a),migrate:pages},{bytes:await bytes(b),total:b.pages.length},a.pages.length,stop);
      check(Array.isArray(proof)&&proof.length===pages.length&&proof.every((p,i)=>p.from===pages[i].from&&p.to===pages[i].to),
        '未完成对应页面校验');
      const rows=[],original=[];
      for(const [side,d] of [a,b].entries())for(const m of d.marks){
        const base={id:m.id,key:m.key,stamp:m.stamp,side};
        if(side||!choices.has(m.key)){original.push(base);continue;}
        const line=lines.find(l=>l.key===m.key),ann=await lookup(m.id),before=coordinates(ann);
        const {label,samples}=proof.find(p=>p.from===line.from&&p.to===line.to);
        const after=C.migrationPosition(before,line.from,line.to,label,C.printedLabel(samples||[],line.to),line.relocation);
        const redirect=merge.includes(line)?line.merge.target:null;
        rows.push({...base,before,after:redirect?before:after,redirect,fields:unchangedFields(ann,redirect),from:line.from,to:line.to,
          label:before.label,decision:choices.get(m.key)});
      }
      for(const row of rows.filter(x=>x.redirect)){
        const target=original.find(t=>t.side===1&&t.key===row.redirect);
        check(target,'未找到对应批注');
        const src=await lookup(row.id),dst=await lookup(target.id);
        if(row.decision==='combine')target.edit={before:dst.annotationComment,
          after:dst.annotationComment+'\n\n【合并自 '+from+'】\n'+src.annotationComment};
      }
      const archives=rows.filter(r=>r.decision==='archive-move');
      const archiveHTML=archives.length?'<h2>PDF 批注存档 · '+C.escape(parent.getField('title'))+'</h2>'+
        archives.map(r=>{
          const m=a.marks.find(x=>x.key===r.key);
          return '<blockquote><p>'+C.escape(m.text)+'</p><p>'+C.escape(m.comment)+'</p><p>来源 '+from+
            ' · '+C.escape(m.color)+' · '+C.escape(m.tags)+' · <a href="zotero://open-pdf/library/items/'+to+
            '?page='+r.to+'&amp;annotation='+r.key+'">p'+C.escape(r.after.label)+'</a></p></blockquote>';
        }).join(''):'';
      check(archiveHTML.length<=500000,'存档过大');
      const notes=await linkNotes(parent,from,to,rows);
      check(notes.every(n=>noteRefs.some(v=>n.id===v.id&&n.key===v.key&&n.stamp===v.stamp)),'核验时笔记已变化');
      const links=notes.reduce((n,v)=>n+v.count,0);
      check(links===lines.reduce((n,l)=>n+l.links.length,0),'笔记引用数量不一致');
      check(a.file.pathHash!==b.file.pathHash,'附件共用同一文件路径');
      const r={schema:2,kind:'migration',id:uuid(),at:Date.now(),status:'prepared',scope:scope(libraryID),
        parent:{id:parent.id,key:parent.key,stamp:parentStamp},title:parent.getField('title'),files:[a.file,b.file],rows,notes,original,archiveHTML};
      migrationGuard(parent,r,stop);
      check(confirm?.({title:r.title,from,to,count:rows.length,links,notes:notes.length,
        merged:merge.length,archived:archives.length,conflicts:lines.filter(l=>l.conflict).length})===true,'未确认，未修改文库');
      await write(r);
      try{await changeMigration(parent,r,false,stop);}
      catch(e){r.status='aborted';await write(r).catch(()=>{});throw e;}
      r.status='committed';
      try{await write(r);}catch{Zotero.debug('[Literature Flow] migration committed with prepared journal');}
      return {journal:r.id,moved:rows.length-merge.length,merged:merge.length,archived:archives.length,links};
    });
  }
  async function changeLinks(parent,r,undo,stop){
    const verify=async after=>{
      migrationGuard(parent,r,stop);
      const f=r.files[0],a=await lookup(f.id);
      check(a&&!a.deleted&&isFilePDF(a)&&digest(await file(a,parent))===digest(f),'附件已变化');
      for(const key of r.keys){
        const expected=r.native?.find(x=>x.key===key);
        if(expected){
          const m=await lookup(expected.id);
          check(m&&!m.deleted&&m.key===key&&m.parentItemID===a.id&&stamp(m)===expected.stamp,'原生批注已变化');
          continue;
        }
        check(!await Zotero.DB.valueQueryAsync(
        'SELECT itemID FROM items WHERE libraryID=? AND key=?',[libraryID,key]),'原批注已存在，重新核对');
      }
      for(const n of r.notes){
        const item=await lookup(n.id);
        check(item?.isNote()&&item.key===n.key&&item.isEditable()&&!item.deleted&&item.parentItemID===parent.id&&
          item.getNote()===(after?n.after:n.before)&&stamp(item)===(after?n.afterStamp:n.stamp),'笔记已变化');
      }
    };
    try{
      await Zotero.DB.executeTransaction(async()=>{
        if(!undo)check(stamp(parent)===r.parent.stamp,'条目已变化');
        await verify(undo);
        for(const n of r.notes){
          const item=await lookup(n.id);item.setNote(undo?n.before:n.after);await item.save();await item.loadAllData(true);
          if(!undo)n.afterStamp=stamp(item);
        }
        await verify(!undo);
        if(!undo)await write(r);
        migrationGuard(parent,r,stop);
      });
    }catch(e){await reloadMigration(r);throw e;}
  }
  async function repairLinks(token,pdf,selection,confirm,stop=()=>false){
    const saved=reviews.get(token);reviews.delete(token);
    check(saved&&Date.now()-saved.at<1800000&&Array.isArray(selection)&&selection.length&&selection.length<=150,'请重新预览');
    const parent=await lookup(saved.id);guard(parent);
    return tools().lock(parent,async()=>{
      const {report,docs,signature,noteRefs}=await (saved.linksOnly?inspectLinks:inspect)(parent.id,stop);
      check(signature===saved.signature,'预览已变化');
      const fixes=report.repairs.filter(v=>v.pdf===pdf&&selection.includes(v.note+'/'+v.key));
      check(fixes.length===selection.length&&new Set(selection).size===selection.length,'链接预览不匹配');
      const notes=[];
      for(const ref of noteRefs){
        const rows=fixes.filter(v=>v.note===ref.key);
        if(!rows.length)continue;
        const item=await lookup(ref.id),before=item.getNote();
        check(stamp(item)===ref.stamp);
        notes.push({...ref,before,after:C.repairHrefs(before,rows)});
      }
      const r={schema:3,kind:'links',id:uuid(),at:Date.now(),scope:scope(libraryID),status:'prepared',
        parent:ref(parent),title:parent.getField('title'),files:[docs.find(d=>d.key===pdf).file],notes,
        keys:fixes.map(v=>v.key),rows:[],original:[],
        native:docs.find(d=>d.key===pdf).marks.filter(m=>fixes.some(v=>v.mode==='native'&&v.key===m.key)).map(({id,key,stamp})=>({id,key,stamp}))};
      migrationGuard(parent,r,stop);
      check(confirm?.({pdf,count:fixes.length,notes:notes.length})===true,'未确认');
      await write(r);
      try{await changeLinks(parent,r,false,stop);}catch(e){r.status='aborted';await write(r).catch(()=>{});throw e;}
      r.status='committed';
      try{await write(r);}catch{Zotero.debug('[Literature Flow] link repair committed with prepared journal');}
      return {journal:r.id,links:fixes.length};
    });
  }
  async function undoMigration(id,r){
    check(r.id===id&&r.scope===scope(libraryID)&&['committed','prepared'].includes(r.status),'无可撤销的批注迁移');
    const parent=await lookup(r.parent.id);guard(parent);
    return tools().lock(parent,async()=>{
      await changeMigration(parent,r,true,()=>false);
      r.status='restored';await write(r);
    });
  }
  async function undo(id){
    const r=await IOUtils.readJSON(pathFor(id));
    if(r.schema===5&&r.kind==='correction'){
      check(r.id===id&&r.scope===scope(libraryID)&&['prepared','committed'].includes(r.status));
      return changeExcerpts(r,true);
    }
    if(r.schema===4&&r.kind==='reading')return undoSet(id,r);
    if(r.schema===3&&r.kind==='links'){
      check(r.id===id&&r.scope===scope(libraryID)&&['committed','prepared'].includes(r.status));
      const parent=await lookup(r.parent.id);guard(parent);
      return tools().lock(parent,async()=>{
        await changeLinks(parent,r,true,()=>false);r.status='restored';await write(r);
      });
    }
    if(r.schema===2&&r.kind==='migration')return undoMigration(id,r);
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
      if(atts.filter(isFilePDF).length<2){
        if(atts.filter(a=>a.attachmentContentType==='application/pdf').length>=2)auxiliary++;
        continue;
      }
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
      if(result.record.equivalence?.marked||result.record.equivalence?.watermark){
        check(!automatic&&review?.(result.summary)===true,'未确认保留原件或下载标记差异');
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
    for(const k of Object.keys(pending))if(state.readingCopies?.[k]?.protect||state.editionHolds?.[k]){
      delete pending[k];changed=true;
    }
    for(const {parent,pdf} of rows){
      if(parent.libraryID!==libraryID)continue;
      const k=keyOf(parent),key=k+'/'+pdf.key;
      if(state.editionSeen[key])continue;
      state.editionSeen[key]=true;changed=true;
      if(!state.editionHolds?.[k]&&!state.readingCopies?.[k]?.protect&&pdfRole(pdf)==='auto')pending[k]={id:parent.id,next:Date.now()+120000,tries:0};
    }
    if(changed)await engine.save();
  }
  async function tick(){
    if(!auto()||Zotero.Sync?.Runner?.syncInProgress)return;
    const pair=Object.entries(state.editionPending||{}).find(([,v])=>Date.now()>=v.next);
    if(!pair)return;
    const [key,job]=pair;
    if(state.readingCopies?.[key]?.protect||state.editionHolds?.[key]){
      delete state.editionPending[key];await engine.save();return;
    }
    const stale=()=>!auto()||state.editionPending[key]!==job||!!state.editionHolds?.[key]||!!state.readingCopies?.[key]?.protect;
    try{
      const parent=await lookup(job.id);
      check(parent&&keyOf(parent)===key&&!stale());
      const atts=await lookup(parent.getAttachments());
      if(!atts.some(a=>a&&pdfRole(a)!=='auto')&&atts.filter(isFilePDF).length>1){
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
  return {savedPolicy,openReading,readingAuthors,previewCorrections,applyCorrections,preferred,reviewSet,applySet,scan,scanLinks,analyze,migrate,repairLinks,apply,history,undo,restoreCaches,setAuto,reconcile,tick};
};

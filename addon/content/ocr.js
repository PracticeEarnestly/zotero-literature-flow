/* SPDX-License-Identifier: AGPL-3.0-or-later */
// Opt-in recovery for locally verified OCR. The index is not the PDF and
// its text never enters shared settings, the queue snapshot or an attachment.
var LFOCR = function({Zotero,IOUtils,PathUtils,engine,dir,read,atomic,hash,pdfDigest,scope,isFilePDF,allowed}){
  const folder=PathUtils.join(dir,'ocr-index'),F=Zotero.Fulltext;
  const library=()=>Zotero.Libraries.userLibraryID;
  const identity=a=>scope(library())+'/'+a.key;
  const active=()=>engine.canRun()&&!engine.busy&&!Zotero.Sync?.Runner?.syncInProgress;
  const ensure=(ok,msg='OCR 来源已变化或正在同步，已停止')=>{if(!ok)throw Error(msg);};
  const entry=a=>engine.state.ocrIndexes?.[identity(a)];
  const pathOf=ref=>PathUtils.join(folder,hash(JSON.stringify([ref.owner,ref.parent,ref.pdf,ref.digest,ref.textHash,ref.pages]))+'.json');
  function check(parent,a){
    ensure(active()&&parent&&!parent.deleted&&parent.libraryID===library()&&parent.isRegularItem()&&allowed(parent)&&
      a&&a.libraryID===library()&&a.parentItemID===parent.id&&parent.getAttachments().includes(a.id)&&
      isFilePDF(a)&&a.isImportedAttachment?.()&&!engine.state.tasks.some(t=>t.scope===scope(library())&&
        t.parent===parent.key&&['running','ready_to_commit'].includes(t.status)));
  }
  async function digest(a){
    const path=await a.getFilePathAsync(),st=await IOUtils.stat(path);
    ensure(st.size>0&&st.size<=128*1024*1024,'文件过大或尚未下载，暂不备份 OCR');
    return pdfDigest(path);
  }
  async function cache(a){
    const path=F.getItemCacheFile(a).path;
    if(!await IOUtils.exists(path))return '';
    ensure((await IOUtils.stat(path)).size<=16*1024*1024,'索引过大，保留现有内容');
    return IOUtils.readUTF8(path);
  }
  async function ready(a){
    ensure(!await IOUtils.exists(F.getSyncedContentCacheFile(a).path),'已有待同步索引，稍后再试');
    const v=await F.getItemVersion(a.id);
    ensure(v===0||v===false,'已有远端索引版本，请先核对同步状态');
  }
  const complete=(text,n)=>Number.isSafeInteger(n)&&n>0&&n<=10000&&text.split('\f').length===n&&
    text.split('\f').every(p=>p.trim().length>=30);
  async function save(parent,a,confirm){
    check(parent,a);
    const owner=scope(library()),pages=await F.getPages(a.id),text=await cache(a);
    ensure(pages?.total===pages?.indexedPages&&complete(text,pages?.total),'请先核对完整 OCR 文字和分页');
    const pdfPath=await a.getFilePathAsync();
    ensure((await IOUtils.stat(F.getItemCacheFile(a).path)).lastModified>=(await IOUtils.stat(pdfPath)).lastModified,'PDF 较新，请核对后重新建立索引');
    const ref={owner,parent:parent.key,pdf:a.key,digest:await digest(a),textHash:hash(text),pages:pages.total};
    const old=entry(a);
    if(old)ensure(pathOf(old)===pathOf(ref),'已有不同的 OCR 备份，已保留原记录');
    if(await confirm({...ref,characters:text.length})!==true)return false;
    await ready(a);
    const now=await F.getPages(a.id);
    ensure(now?.total===ref.pages&&now.indexedPages===ref.pages&&owner===scope(library())&&
      await digest(a)===ref.digest&&await cache(a)===text);
    check(parent,a);
    await IOUtils.makeDirectory(folder,{ignoreExisting:true,permissions:0o700});
    const path=pathOf(ref);
    if(!await IOUtils.exists(path))await atomic(path,{...ref,text});
    const copy=await read(path);
    ensure(copy&&pathOf(copy)===path&&copy.text===text,'备份校验失败');
    check(parent,a);
    (engine.state.ocrIndexes||={})[owner+'/'+a.key]=ref;
    await engine.save();
    return true;
  }
  async function restore(parent,a){
    const ref=entry(a);
    if(!ref)return false;
    check(parent,a);
    ensure(ref.owner===scope(library())&&ref.parent===parent.key&&ref.pdf===a.key);
    if((await cache(a)).trim())return false;
    await ready(a);
    const path=pathOf(ref),copy=await read(path);
    ensure(copy&&pathOf(copy)===path&&complete(copy.text,ref.pages)&&hash(copy.text)===ref.textHash,'OCR 备份校验失败');
    const pages=await F.getPages(a.id);
    ensure(!pages?.total||pages.total===ref.pages);
    ensure(await digest(a)===ref.digest,'PDF 文件已更换，不恢复旧索引');
    await ready(a);
    if((await cache(a)).trim())return false;
    check(parent,a);
    ensure(entry(a)===ref);
    await F.setItemContent(library(),a.key,{content:copy.text,indexedPages:ref.pages,totalPages:ref.pages},0);
    if(await IOUtils.exists(F.getSyncedContentCacheFile(a).path)){
      const pending=await read(F.getSyncedContentCacheFile(a).path);
      ensure(pending?.version===0&&pending.text===copy.text&&pending.totalPages===ref.pages);
      check(parent,a);
      await F.indexSyncedContent(a.id);
    }
    const result=await F.getPages(a.id);
    ensure(result?.indexedPages===ref.pages&&result.total===ref.pages&&await cache(a)===copy.text,'索引恢复待验证');
    ref.restoredAt=Date.now();
    await engine.save();
    return true;
  }
  let cursor=0;
  async function tick(){
    if(!active()||!engine.state.auto)return;
    const refs=Object.values(engine.state.ocrIndexes||{}).filter(v=>v.owner===scope(library()));
    for(let i=0;i<Math.min(5,refs.length)&&active();i++){
      const ref=refs[cursor++%refs.length];
      try{
        const a=await Zotero.Items.getByLibraryAndKeyAsync(library(),ref.pdf);
        if(!a||a.deleted||entry(a)!==ref)continue;
        const path=F.getItemCacheFile(a).path;
        if(await IOUtils.exists(path)&&(await IOUtils.stat(path)).size>16)continue;
        await restore(await Zotero.Items.getAsync(a.parentItemID),a);
      }catch{Zotero.debug('[Literature Flow] OCR recovery deferred');}
    }
  }
  return {save,restore,tick,entry};
};

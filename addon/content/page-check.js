/* SPDX-License-Identifier: AGPL-3.0-or-later */
// Runs only in the local, privileged review panel. Never opens a reader, edits
// the PDF or imports annotations. Use Zotero's bundled PDF.js and local fonts.
window.lfComparePages=async function(left,right,count,stop){
  const requireMatch=(ok,why)=>{if(!ok)throw Error(why);};
  const base='resource://zotero/reader/pdf/';
  const lib=await import('resource://zotero/reader/pdf/build/pdf.mjs');
  await import('resource://zotero/reader/pdf/build/pdf.worker.mjs');
  const jobs=[];
  async function open(bytes){
    let tail='';
    for(let i=0;i<bytes.length;i+=8192){
      const block=tail+String.fromCharCode(...bytes.subarray(i,i+8192));
      requireMatch(!/\/(?:ByteRange|EmbeddedFile|JavaScript|RichMedia|Encrypt|Launch|OCProperties|AcroForm)\b/.test(block),
        '存在签名、表单、图层、嵌入对象或操作，保留原件');
      tail=block.slice(-64);
    }
    const job=lib.getDocument({data:new Uint8Array(bytes),isEvalSupported:false,stopAtErrors:true,
      enableXfa:false,disableAutoFetch:true,useWorkerFetch:false,standardFontDataUrl:base+'web/standard_fonts/',
      cMapUrl:base+'web/cmaps/',cMapPacked:true,wasmUrl:base+'web/wasm/'});
    jobs.push(job);
    job.onPassword=()=>job.destroy();
    const pdf=await job.promise;
    requireMatch(pdf.numPages===count,'PDF 页数不一致');
    const meta=await pdf.getMetadata();
    requireMatch(!meta.info.IsAcroFormPresent&&!meta.info.IsXFAPresent&&!meta.info.EncryptFilterName&&
      !await pdf.getAttachments()&&!await pdf.hasJSActions()&&!await pdf.getFieldObjects(),
      '含表单、内嵌附件、脚本或加密，需单独检查');
    const layers=await pdf.getOptionalContentConfig();
    requireMatch(!layers.getOrder()?.length,'含可选图层，需单独核对');
    return pdf;
  }
  const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  async function dest(pdf,value){
    if(typeof value==='string')value=await pdf.getDestination(value);
    if(!Array.isArray(value))return value;
    const [page,...tail]=value;
    return [typeof page==='number'?page:await pdf.getPageIndex(page),...tail];
  }
  async function outline(pdf,items){
    const data=[];
    for(const v of items||[])data.push([v.title,v.url,v.unsafeUrl,await dest(pdf,v.dest),await outline(pdf,v.items)]);
    return data;
  }
  async function links(pdf,page,marked){
    const values=[];
    for(const a of await page.getAnnotations()){
      if(a.subtype==='Link'){
        requireMatch(!a.actions&&!a.attachment,'链接带有操作或附件');
        values.push([a.rect,a.url,a.unsafeUrl,a.action,await dest(pdf,a.dest)]);
      }else{
        requireMatch(marked&&['Highlight','Underline','StrikeOut','Squiggly','Text','Popup','Ink','FreeText','Square','Circle','Stamp'].includes(a.subtype),'附件另有标记或交互内容');
      }
    }
    return values;
  }
  async function render(page){
    const viewport=page.getViewport({scale:1.5});
    const canvas=document.createElementNS('http://www.w3.org/1999/xhtml','canvas');
    requireMatch(viewport.width>0&&viewport.height>0&&viewport.width*viewport.height<=8000000&&Math.max(viewport.width,viewport.height)<8192,'页面过大，无法完整比对');
    canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
    try{
      const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
      await page.render({canvasContext:ctx,viewport,annotationMode:lib.AnnotationMode.DISABLE}).promise;
      const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
      return new Uint8Array(await crypto.subtle.digest('SHA-256',pixels));
    }finally{canvas.width=canvas.height=0;page.cleanup();}
  }
  try{
    const a=await open(left.bytes),b=await open(right.bytes);
    requireMatch(equal(await a.getPageLabels(),await b.getPageLabels())&&
      equal(await outline(a,await a.getOutline()),await outline(b,await b.getOutline())),'页码或书签不同');
    for(let i=1;i<=count;i++){
      requireMatch(!stop()&&!window.closed,'已停止');
      const x=await a.getPage(i),y=await b.getPage(i);
      requireMatch(equal([x.view,x.rotate,x.userUnit],[y.view,y.rotate,y.userUnit]),'第 '+i+' 页的尺寸或旋转不同');
      requireMatch(equal(await links(a,x,left.marked),await links(b,y,right.marked)),'第 '+i+' 页的链接不同');
      requireMatch(equal(await render(x),await render(y)),'第 '+i+' 页的正文图像不同');
    }
    return count;
  } finally {for(const job of jobs)await job.destroy().catch(()=>{});}
};

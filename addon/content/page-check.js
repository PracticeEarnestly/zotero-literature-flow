/* SPDX-License-Identifier: AGPL-3.0-or-later */
// Runs only in the local, privileged review panel. Never opens a reader, edits
// the PDF or imports annotations. Use Zotero's bundled PDF.js and local fonts.
window.lfComparePages=async function(left,right,count,stop){
  const requireMatch=(ok,why)=>{if(!ok)throw Error(why);};
  const base='resource://zotero/reader/pdf/';
  const lib=await import('resource://zotero/reader/pdf/build/pdf.mjs');
  await import('resource://zotero/reader/pdf/build/pdf.worker.mjs');
  const jobs=[];
  async function open(bytes,expected=count){
    let tail='';
    for(let i=0;i<bytes.length;i+=8192){
      const block=tail+String.fromCharCode(...bytes.subarray(i,i+8192));
      if(left.archiveOnly)requireMatch(!/\/(?:JavaScript|RichMedia|Encrypt|Launch)\b/.test(block),'含主动操作或加密，需单独检查');
      else requireMatch(!/\/(?:ByteRange|EmbeddedFile|JavaScript|RichMedia|Encrypt|Launch|OCProperties)\b/.test(block)&&
        (left.citation||left.inspectOnly||left.noteLinks||left.layoutOnly||left.migrate||!/\/AcroForm\b/.test(block)),
        '存在签名、表单、图层、嵌入对象或操作，保留原件');
      tail=block.slice(-64);
    }
    const job=lib.getDocument({data:new Uint8Array(bytes),isEvalSupported:false,stopAtErrors:true,
      enableXfa:false,disableAutoFetch:true,useWorkerFetch:false,standardFontDataUrl:base+'web/standard_fonts/',
      cMapUrl:base+'web/cmaps/',cMapPacked:true,wasmUrl:base+'web/wasm/'});
    jobs.push(job);
    job.onPassword=()=>job.destroy();
    const pdf=await job.promise;
    requireMatch(left.archiveOnly?pdf.numPages>0&&pdf.numPages<=300:pdf.numPages===expected,'PDF 页数不一致');
    const meta=await pdf.getMetadata();
    requireMatch(!meta.info.IsAcroFormPresent&&!meta.info.IsXFAPresent&&!meta.info.EncryptFilterName&&
      (left.archiveOnly||!await pdf.getAttachments())&&!await pdf.hasJSActions()&&!await pdf.getFieldObjects(),
      '含表单、内嵌附件、脚本或加密，需单独检查');
    if(left.archiveOnly)return pdf;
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
  // Reject every difference except a repeated, recognized download notice.
  // Neither an empty margin nor a shared central crop proves equivalence.
  async function notice(x,y){
    async function items(page){
      return (await page.getTextContent()).items.filter(v=>v.str?.trim()).map(v=>[v.str,v.transform,v.width,v.height]);
    }
    const a=await items(x),b=await items(y);
    function subtract(list,other){
      const counts=new Map();
      for(const v of other){const k=JSON.stringify(v);counts.set(k,(counts.get(k)||0)+1);}
      return list.filter(v=>{
        const k=JSON.stringify(v),n=counts.get(k);
        if(!n)return true;
        counts.set(k,n-1);return false;
      });
    }
    const delta=[subtract(a,b),subtract(b,a)];
    const kind=rows=>{
      const text=rows.map(r=>r[0]).join(' ');
      if(!rows.length)return '';
      if(rows.length===1&&/^Downloaded from https:\/\/academic\.oup\.com\/[\w./-]+ by [^<>]{1,128} user on \d{1,2} [A-Za-z]+ \d{4}$/.test(text))return 'oup';
      if(rows.length===2&&/^Downloaded by: (?:\d{1,3}\.){3}\d{1,3} - [\d/]+ [\d:]+ [AP]M$/.test(text))return 'karger';
      if(rows.length===1&&/^Downloaded from nejm\.org at [^<>]{1,128} on [A-Za-z]+ \d{1,2}, \d{4}\. For personal use only\. No other uses without permission\.$/.test(text))return 'nejm';
      return 'unknown';
    };
    const kinds=new Set(delta.map(kind).filter(Boolean));
    requireMatch(kinds.size===1&&!kinds.has('unknown')&&a.length>delta[0].length,'存在下载说明之外的文字或位置差异');
    const side=!kinds.has('nejm'),vp=x.getViewport({scale:2});
    const rects=delta.flat().map(([,m,w,h])=>{
      const [p,q,r,s,u,v]=m;
      requireMatch(x.rotate===0&&x.userUnit===1&&h>0&&h<=9&&w>0&&
        (side?p===0&&s===0&&!!q&&q===-r:q===0&&r===0&&p>0&&p===s),'下载说明方向或字号不同');
      const [x0,y0]=vp.convertToViewportPoint(u,v),pad=h*2+2;
      const x1=x0+2*w*Math.sign(p),y1=y0-2*w*Math.sign(q);
      return [Math.min(x0,x1)-pad,Math.min(y0,y1)-pad,Math.max(x0,x1)+pad,Math.max(y0,y1)+pad];
    });
    return {side,rects,signature:JSON.stringify([delta,vp.width,vp.height])};
  }
  function compareStrip(x,y,mark){
    const {data,width,height}=x;
    let l=width,t=height,r=-1,b=-1;
    for(let i=0;i<data.length;i+=4){
      if(data[i]===y.data[i]&&data[i+1]===y.data[i+1]&&data[i+2]===y.data[i+2])continue;
      const u=i/4%width,v=Math.floor(i/4/width);
      requireMatch(mark.rects.some(([x0,y0,x1,y1])=>u>=x0&&v>=y0&&u<=x1&&v<=y1),'下载说明外存在图像差异');
      l=Math.min(l,u);r=Math.max(r,u);t=Math.min(t,v);b=Math.max(b,v);
    }
    requireMatch(r>=0&&(mark.side?l>width*.93&&r-l<width*.035:t>height*.9&&b-t<height*.035),'差异超出页边下载说明');
    return [l,t,r,b];
  }
  async function embedded(pdf){
    const result=[];
    for(let i=1;i<=pdf.numPages;i++){
      requireMatch(!stop()&&!window.closed,'已停止');
      const page=await pdf.getPage(i);
      for(const v of await page.getAnnotations()){
        requireMatch(v.subtype!=='Widget','存在表单控件');
        if(['Link','Popup'].includes(v.subtype))continue;
        const q=v.quadPoints,rects=[];
        if(q?.length&&q.length%8===0)for(let n=0;n<q.length;n+=8){
          const xs=[q[n],q[n+2],q[n+4],q[n+6]],ys=[q[n+1],q[n+3],q[n+5],q[n+7]];
          rects.push([Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)]);
        }
        if(!rects.length)rects.push(Array.from(v.rect));
        requireMatch(rects.every(r=>r.length===4&&r.every(Number.isFinite)&&r[2]>r[0]&&r[3]>r[1]),'内嵌批注坐标不可用');
        result.push({index:i-1,rects,type:v.subtype,box:JSON.stringify([v.subtype,v.rect,v.quadPoints]),
          body:JSON.stringify([v.color,v.contentsObj?.str||'',v.titleObj?.str||'',v.opacity])});
      }
      page.cleanup();
    }
    return result;
  }
  async function render(page){
    const viewport=page.getViewport({scale:left.watermark?2:1.5});
    const canvas=document.createElementNS('http://www.w3.org/1999/xhtml','canvas');
    requireMatch(viewport.width>0&&viewport.height>0&&viewport.width*viewport.height<=8000000&&Math.max(viewport.width,viewport.height)<8192,'页面过大，无法完整比对');
    canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
    try{
      const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
      await page.render({canvasContext:ctx,viewport,annotationMode:lib.AnnotationMode.DISABLE}).promise;
      const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
      if(left.watermark)return {data:pixels,width:canvas.width,height:canvas.height};
      return new Uint8Array(await crypto.subtle.digest('SHA-256',pixels));
    }finally{canvas.width=canvas.height=0;page.cleanup();}
  }
  try{
    const a=await open(left.bytes);
    // Passive extraction only. Never render, open embedded files, follow
    // actions or treat this output as evidence for deleting a document.
    if(left.citation){
      const pages=[];
      requireMatch(!right&&count<=150,'需人工核对上标');
      for(let i=1;i<=count;i++){
        const p=await a.getPage(i),items=(await p.getTextContent()).items.filter(t=>t.str?.trim());
        if(items.some(t=>t.str.includes(left.citation)))pages.push(items.map(({str,width,height,transform})=>({str,width,height,transform})));
        p.cleanup();
      }
      return pages;
    }
    if(left.archiveOnly){
      requireMatch(!right&&!left.migrate&&!left.noteLinks&&!left.layoutOnly&&!left.inspectOnly,'无效的提取模式');
      const marks=await embedded(a),pages=[];
      let size=0;
      for(let i=0;i<a.numPages;i++){
        requireMatch(!stop()&&!window.closed,'已停止');
        const p=await a.getPage(i+1),data=await a.getPageData({pageIndex:i});
        size+=data.chars.length;
        requireMatch(size<=800000,'文件文字过多，保留原件');
        const text=data.chars.map(c=>c.c+(c.lineBreakAfter?'\n':c.spaceAfter?' ':'')).join('');
        const chars=p.rotate===0&&p.userUnit===1?
          data.chars.map(c=>[c.c,c.rect,!!c.lineBreakAfter,!!c.spaceAfter]):[];
        pages.push({text,chars,view:p.view});p.cleanup();
      }
      const clean=!await a.getAttachments()&&!(await a.getOptionalContentConfig()).getOrder()?.length;
      return {pages,marks,clean,labels:await a.getPageLabels()};
    }
    if(left.inspectOnly)return await embedded(a);
    if(left.layoutOnly||left.noteLinks){
      const pages=[];
      let size=0;
      for(let i=0;i<count;i++){
        requireMatch(!stop()&&!window.closed,'已停止');
        const p=await a.getPage(i+1),data=await a.getPageData({pageIndex:i});
        size+=data.chars.length;
        requireMatch(size<=400000&&p.rotate===0&&p.userUnit===1&&
          !(await p.getAnnotations()).some(v=>v.subtype==='Widget'),'版式无法安全定位');
        pages.push({view:p.view,chars:data.chars.map(c=>[c.c,c.rect,!!c.lineBreakAfter])});
        p.cleanup();
      }
      if(left.noteLinks)return {pages,labels:await a.getPageLabels(),embedded:await embedded(a)};
      return pages;
    }
    const b=await open(right.bytes,right.total??count);
    if(left.migrate){
      // Only the selected sheets will receive marks. Bookmarks and link
      // destinations may differ between editions; both files stay intact.
      const labels=await b.getPageLabels(),verified=[];
      const samples=new Map();
      async function folios(to){
        const rows=[];
        for(let i=Math.max(1,to-2);i<=Math.min(b.numPages,to+2);i++){
          if(!samples.has(i)){
            const p=await b.getPage(i),[x,y,w,h]=p.view;
            const numbers=(await p.getTextContent()).items.filter(v=>/^[1-9]\d{0,5}$/.test(v.str?.trim())&&
              !v.transform[1]&&!v.transform[2]&&v.transform[4]>=x&&v.transform[4]<w&&
              Math.min(h-v.transform[5],v.transform[5]-y)<(h-y)*.09).map(v=>Number(v.str.trim()));
            samples.set(i,{page:i,numbers});
          }
          rows.push(samples.get(i));
        }
        return rows;
      }
      for(const {from,to,reflow,images} of left.migrate){
        requireMatch(!stop()&&!window.closed,'已停止');
        const x=await a.getPage(from),y=await b.getPage(to);
        const samples=await folios(to);
        if(reflow){
          await render(x);await render(y);
          verified.push({from,to,samples,label:labels?.[to-1]||''});
          continue;
        }
        requireMatch(equal([x.view,x.rotate,x.userUnit],[y.view,y.rotate,y.userUnit]),'两页尺寸、裁剪或旋转不同');
        if(images?.length){
          const [x0,y0,x1,y1]=y.view;
          requireMatch(images.every(([l,b,r,t])=>l>=x0&&b>=y0&&l<r&&b<t&&r<=x1&&t<=y1),'图片批注坐标超出页面');
        }
        const glyphs=async page=>(await page.getTextContent()).items.filter(v=>v.str?.trim())
          .map(v=>[v.str,v.transform,v.width,v.height]);
        requireMatch(equal(await glyphs(x),await glyphs(y)),'文字或文字位置不同，保留原批注');
        requireMatch(equal(await render(x),await render(y)),'第 '+from+' 页图像不同，保留原批注');
        verified.push({from,to,samples,label:labels?.[to-1]||''});
      }
      return verified;
    }
    requireMatch(equal(await a.getPageLabels(),await b.getPageLabels())&&
      equal(await outline(a,await a.getOutline()),await outline(b,await b.getOutline())),'页码或书签不同');
    let previous;
    for(let i=1;i<=count;i++){
      requireMatch(!stop()&&!window.closed,'已停止');
      const x=await a.getPage(i),y=await b.getPage(i);
      requireMatch(equal([x.view,x.rotate,x.userUnit],[y.view,y.rotate,y.userUnit]),'第 '+i+' 页的尺寸或旋转不同');
      requireMatch(equal(await links(a,x,left.marked),await links(b,y,right.marked)),'第 '+i+' 页的链接不同');
      if(left.watermark){
        const mark=await notice(x,y);
        const key=[mark.signature,compareStrip(await render(x),await render(y),mark)];
        requireMatch(count>=2&&(!previous||equal(previous,key)),'下载说明或差异范围不固定');
        previous=key;
      }else requireMatch(equal(await render(x),await render(y)),'第 '+i+' 页的正文图像不同');
    }
    return count;
  } finally {for(const job of jobs)await job.destroy().catch(()=>{});}
};

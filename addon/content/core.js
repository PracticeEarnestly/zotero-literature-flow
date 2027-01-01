/* SPDX-License-Identifier: AGPL-3.0-or-later */
var LFCore = (() => {
  const stages = ['L1', 'L2', 'L3'];
  const escape = v => String(v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function visible(html) {
    return String(html).replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
      .replace(/<br\s*\/?>|<\/(?:p|div|h[1-6]|li|pre)>/gi, '\n').replace(/<[^>]*>/g, '')
      .replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&nbsp;/g,' ').replace(/&amp;/g,'&');
  }
  function rating(extra, tags = [], tagAdapter = false) {
    const values = [...String(extra || '').matchAll(/^\s*rate\s*:\s*(.*?)\s*$/gim)].map(m => m[1]);
    const tagValues = tagAdapter ? tags.filter(t => /^rate\s*:/i.test(t)).map(t => t.replace(/^rate\s*:\s*/i,'')) : [];
    const all = [...values, ...tagValues];
    const source = values.length ? 'Extra.rate' : tagValues.length ? 'tag.rate' : 'none';
    if (all.some(v => !/^[0-5]$/.test(v)) || new Set(all).size > 1) return {value:null, status:'conflict', source};
    return {value:all.length ? Number(all[0]) : null, status:all.length ? 'valid' : 'unrated', source};
  }
  const target = r => r.status === 'conflict' ? 0 : r.value === 5 ? 3 : r.value >= 2 ? 2 : 1;
  const supplementaryPDF=name=>/(?:^|[^a-z0-9])(?:supplement(?:ary|al)?|supporting[ _-]+(?:information|material)|appendix|online[ _-]+resource|suppl?\d*|mmc\d+|(?:mo)?esm\d+|supple|supinfo\d*|suppinfo\d*|si[_-]\d{3}|supplementary[_-]?file\d*|reporting[ _-]summary|peer[ _-]review[ _-]file)(?:[^a-z0-9]|$)|补充(?:资料|材料|信息)|附录|supp[0-9]+\.pdf$/i.test(name||'');
  function auxiliary(c){
    let path=String(c.url||'').split(/[?#]/)[0];
    try{path=decodeURIComponent(path);}catch{return true;}
    const filenames=[];
    for(const m of String(c.url||'').matchAll(/[?&](?:file|filename|download)=([^&#]+)/ig)){
      try{const v=decodeURIComponent(m[1]);if(/\.pdf$/i.test(v))filenames.push(v);}catch{return true;}
    }
    // A journal supplement issue can contain regular, individually paginated articles.
    path=path.replace(/^(https?:\/\/academic\.oup\.com\/[^/]+\/article(?:-pdf)?\/\d+)\/supplement_\d+\/(?=(?:iv|s)?\d+\/\d+\/[^/]+\.pdf$)/i,'$1/');
    if(/\/suppdata\//i.test(path))return true;
    return [c.name,c.filename,path,...filenames].some(v=>supplementaryPDF(v)||
      /(?:^|[_.\s/-])(?:s\d{3,4}(?=\.pdf$)|sm|data[_-]?sheet[_-]?\d+|additional[_ -]?file[_ -]?\d*|peer[_ -]review[_ -]file|supplementary[_ -](?:figure|table|data)\d*|suppinfo|suppl\d*|dc\d+)(?:[_.\s/-]|$)|\/doi\/suppl\/|\/supplementary[-_]materials?\/|\/bin\/[^/]*_esm\.pdf|补充(?:图|表|文件)|同行评审/i.test(v||''));
  }
  // Filename hints may exclude a supplement, but never prove publication.
  function auxiliaryHead(text){
    if(/^\s*S\d+\s+/i.test(text||'')&&/\b(?:supporting information|supplementary (?:materials?|information))\b/i.test(text.slice(0,1500)))return true;
    return /^\s*(?:(?:page\s*)?\d{1,3}\s+)?(?:suppl(?:ement(?:ary|al)?)?\.?\s+(?:information|materials?|figures?|tables?|data|appendix|methods?)|supporting (?:information|materials?)|(?:table|figure|fig\.?)\s+S\d+[.:]|peer review file|reporting summary|补充(?:材料|信息|图|表))/i.test(String(text||'').slice(0,350));
  }
  // Reading evidence only. No positive match here authorizes a file operation.
  function sourceRisk(text){
    const raw=String(text||''),head=raw.slice(0,2400).replace(/^\s*#{1,6}\s+/gm,'');
    if(/\b(?:the authors have withdrawn this (?:manuscript|preprint)|this (?:preprint|manuscript) has been withdrawn|withdrawal notice|notice of withdrawal)\b/i.test(head))return 'withdrawn';
    if(/^(?:\s*(?:withdrawn|retracted)\s*[:–—-]|\s*(?:withdrawal|retraction) (?:of|note to|notice for)\b)/i.test(head)||
       /\bthis (?:article|paper|preprint) (?:has been|is) (?:retracted|withdrawn)\b/i.test(head))return 'withdrawn';
    const body=/^\s*(?:\d+[.)]?\s*)?(?:materials and methods|methods|discussion|references|experimental procedures)\s*$/im.test(raw);
    if(raw.length<20000&&!body&&/\babstract\b/i.test(head)&&/(?:purchase (?:this )?article|access through your institution|sign in to access|rent this article|preview of subscription content|view full text)\b/i.test(raw))return 'abstract';
    if(!body&&raw.length<30000&&(/(?:^|\n)\s*(?:suppl(?:ementary|emental)?\.? (?:figure|table|fig\.?)\s*S?\d+\b|(?:fig(?:ure)?\.?|table)\s+S\d+[.:])/im.test(head.slice(0,900))||
       /^\s*S1\b/.test(head)&&/\b(?:figure|table)\s+S\d+/i.test(head)))return 'auxiliary';
    if(raw.length<20000&&/https?:\/\/[^\s]+\/(?:abstract|abs)\/?(?:[?#\s)]|$)/i.test(raw)&&
       !/(?:^|\n)\s*(?:\d+\.?\s*)?(?:materials and methods|methods|discussion|references)\s*(?:\n|$)/im.test(raw))return 'abstract';
    if(auxiliaryHead(head)||/\bICMJE disclosure form\b|\belectronic supplementary material\s*\(ESI\)|(?:^|\n)\s*(?:supplementary materials and methods|supplemental material|supplementary appendix)\s*\r?\n|\bSupp\.?\s*\d+\.?\s+Supplemental (?:Figure|Table)\s*\d+/i.test(head.slice(0,1100)))return 'auxiliary';
    return '';
  }
  function readingIdentity(text,title,doi){
    // Normalize a second URL glued to a DOI, never an arbitrary suffix.
    const head=String(text||'').slice(0,4500).replace(/(10\.\d{4,9}\/[-._;()/:a-z0-9]+?)(?=https?:\/\/)/ig,'$1 ')
      .replace(/(10\.\d{4,9}\/)[ \t]+(?=[a-z0-9])/ig,'$1');
    const clean=String(doi||'').trim().toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//,'');
    const ids=(head.match(/\b10\.\d{4,9}\/[-._;()/:a-z0-9]+/ig)||[]).map(x=>x.toLowerCase().replace(/[.,;]+$/,''));
    const exactDOI=!!clean&&ids.length>0&&ids.every(x=>x===clean);
    const normalized=visible(title||'').normalize('NFKC').replace(/\u02bc/g,"'");
    // Do not change the text sent to a model. A notice about online material
    // may occur on the first page of the article itself.
    const probe=head.replace(/(?:^|\n)\s*Supplementary Information\s*\n\s*The online version contains supplementary material/ig,'\nOnline resources');
    const ev=edition({text:probe},normalized,clean);
    const font=!!(exactDOI&&!ev.exact&&/[A-Z0-9][+−–-](?:\s|$)/.test(normalized));
    return {...ev,exactDOI,font,risk:sourceRisk(text),notice:head!==probe};
  }
  // Only a user-reviewed reading copy can use these relaxed title variants.
  // Do not feed them to automatic selection, deduplication or annotation transfer.
  function reviewSource(text,title,doi){
    if(!text||text.length<3000||sourceRisk(text))return null;
    const clean=String(doi||'').trim().toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//,'');
    if(!/^10\.\d{4,9}\/\S+$/.test(clean))return null;
    const front=text.slice(0,14000).split(/\n\s*(?:references|bibliography|literature cited)\s*\n/i)[0];
    const ids=(front.replace(/(10\.\d{4,9}\/)[ \t]+/g,'$1').match(/\b10\.\d{4,9}\/[-._;()/:a-z0-9]+/ig)||[]).map(v=>v.toLowerCase().replace(/[.,;]+$/,''));
    if(ids[0]!==clean)return null;
    const v=readingIdentity(text,title,clean);
    if(v.other&&!v.identity&&!v.exactDOI||v.excluded&&!v.exact)return null;
    const compact=x=>x.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
    const name=visible(title),head=text.slice(0,4500);
    if(compact(name).length<25)return null;
    const expand=x=>x.replace(/\bsnRNA[- ]?seq\b/gi,'single nucleus RNA sequencing').replace(/\bscRNA[- ]?seq\b/gi,'single cell RNA sequencing');
    const alias=!v.exact&&compact(expand(head).replace(/\n\s*\d{1,3}\s+/g,' ')).includes(compact(expand(name)));
    const kind=v.draft||/acceptedarticle/i.test(head)?'作者稿':alias?'缩写匹配':'主文';
    if(alias&&!v.exactDOI)return null;
    if(v.exact||alias){
      if(v.excluded&&!/\b(?:article recommendations|cite this|published online)\b/i.test(head))return null;
      return {kind,text};
    }
    // A paired positive control and an exact DOI are needed even to offer
    // a glyph correction. The operator still has to inspect the original.
    const m=name.match(/\b([A-Z][A-Z0-9]{2,12}\d)[−-](?=\s|$)/);
    if(!v.exactDOI||!m||!name.includes(m[1]+'+')||!head.includes(m[1]+'+')||
       !compact(head).includes(compact(name.replace(m[0],m[1]+'2'))))return null;
    const bad=m[1]+'2',good=m[1]+'−',re=new RegExp('(?:(?<![A-Za-z0-9])|(?<=CD[0-9]{1,3}2)|(?<=CD[0-9]{1,3}RBlow))'+bad+'(?=CD\\d|[^A-Za-z0-9]|$)','g');
    const count=(text.match(re)||[]).length;
    if(!count||count>250||count!==text.split(bad).length-1)return null;
    return {kind:'符号核对',text:text.replace(re,good),glyph:{bad,good,count}};
  }
  // Zotero indexes may preserve form feeds or replace them with whitespace.
  // Trust page positions only when the split agrees with the native page count.
  function indexPages(text,total){
    if(!Number.isSafeInteger(total)||total<2||total>500)return null;
    for(const re of [/\f/g,/\r?\n\r?\n\r?\n[ \t]*/g]){
      const starts=[0,...Array.from(text.matchAll(re),m=>m.index+m[0].length)];
      if(starts.length!==total)continue;
      const pages=starts.map((start,i)=>text.slice(start,starts[i+1]).trim());
      if(pages.every(p=>p.length>0))return {starts,pages};
    }
    return null;
  }
  function mixedArticle(text,title,doi,total){
    if(!text||text.length<12000)return null;
    const ev=readingIdentity(text,title,doi);
    if(!ev.exact||ev.risk||ev.draft||ev.excluded||ev.other)return null;
    const norm=s=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
    const name=norm(visible(title));
    if(name.length<35)return null;
    const cover=/^(?:[^\n]{2,85},\s*Volume\s+\d+\s*\n\s*)?(?:(?:Supplement(?:ary|al)?|Supporting)\s+(?:Information|Materials?|Data|Appendix)|Electronic Supplementary Material|Online Appendix)(?:\s+(?:for|to))?\s*[:：]?\s*\n\s*/i;
    const body=s=>s.length>=10000&&/^\s*(?:\d+\.?\s*)?(?:introduction|background)\s*$/im.test(s)&&
      /^\s*(?:\d+\.?\s*)?(?:results|results and discussion|findings)\s*$/im.test(s);
    const indexed=indexPages(text,total);
    if(indexed||total){
      // Preserve warnings for broken or partial indexes, without trusting page numbers.
      const starts=indexed?.starts||[0,...Array.from(text.matchAll(/\f|\r?\n\r?\n\r?\n[ \t\f]*/g),m=>m.index+m[0].length)];
      if(starts.length>500)return /(?:supplement(?:ary|al)?|supporting)\s+(?:information|materials?|appendix)\s*\n/i.test(text)?{verified:false,text:null}:null;
      const pages=indexed?.pages||starts.map((start,i)=>text.slice(start,starts[i+1]).trim());
      for(let i=1;i<pages.length;i++){
        const h=pages[i].match(cover);
        if(!h||!body(pages.slice(0,i).join("\n")))continue;
        const suffix=text.slice(starts[i]),tail=pages[i].slice(h[0].length,1000);
        if(/^(?:can be found|is available|available at|see |https?:)/i.test(tail))continue;
        // A new cover without matching metadata must not be silently passed through.
        const ids=tail.match(/\b10\.\d{4,9}\/[-._;()/:a-z0-9]+/ig)||[];
        const canonical=String(doi||'').trim().toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//,'');
        const conflict=ids.some(v=>v.replace(/[.,;]+$/,'').toLowerCase()!==canonical);
        const repeated=norm(tail).startsWith(name);
        const figures=/\b(?:figure|fig\.?|table)\s*S\d+\b|\bsupplement(?:ary|al) (?:figure|table|methods)\b/i.test(suffix);
        if(!repeated&&!figures)continue;
        if(!indexed)return {verified:false,text:null};
        const end=starts[i],verified=repeated&&figures&&!conflict&&ev.identity&&ev.exactDOI;
        return {end,first:i+1,total,verified,text:verified?text.slice(0,end).trimEnd():null};
      }
    }
    // Legacy detection is a warning only. No page count means no automatic cut.
    const end=text.search(/\n\s*[^\n]{2,85},\s*Volume\s+\d+\s*\n\s*Supplement(?:ary|al) Information\s*\n/i);
    if(end<0||!body(text.slice(0,end))||!norm(text.slice(end,end+900)).includes(name))return null;
    return {end,verified:false,text:total?null:text.slice(0,end).trimEnd()};
  }
  // Historical evidence is never used for file deletion, binding or replay.
  function traceSource(source,current,title,doi,total){
    if(!source?.complete||source.mode!=='PDF_TEXT'||!source.text||!current||
       source.text.length>2000000||current.length>2000000)return null;
    if(![source.text,current].every(x=>{
      const ev=readingIdentity(x,title,doi);
      return ev.identity&&!ev.excluded&&!ev.risk&&!ev.draft&&!mixedArticle(x,title,doi,total);
    }))return null;
    const pages=source.coverage?.total;
    if(!pages||pages!==total||source.coverage.indexedPages!==pages)return null;
    if(source.text===current)return {kind:'exact',pages};
    const a=indexPages(source.text,pages),b=indexPages(current,pages);
    if(!a||!b)return null;
    const footer=/^The New England Journal of Medicine Downloaded from nejm\.org at [A-Z .&'-]{3,100} on [A-Za-z]+ \d{1,2}, \d{4}\. For personal use only\. No other uses without permission\. Copyright © \d{4} Massachusetts Medical Society\. All rights reserved\.$/gm;
    const compact=x=>x.replace(footer,'').replace(/\s+/g,' ').trim();
    const diff=[],markers=[];
    let footers=0;
    for(let i=0;i<pages;i++){
      const left=a.pages[i],right=b.pages[i];
      if((left.match(footer)||[]).join()!==(right.match(footer)||[]).join())footers++;
      const l=compact(left),r=compact(right);
      if(!l||!r)return null;
      if(l===r)continue;
      const symbols=x=>x.replace(/(?:^|\s)[†‡—]+(?=\s|$)/g,'').trim();
      if(symbols(l)===symbols(r))markers.push(i+1);
      else diff.push(i+1);
    }
    return {kind:diff.length?'different':markers.length?'symbols':footers?'footer':'spacing',pages,footers,diff,markers};
  }
  function legacyGap(item,levels){
    const notes=item.notes.filter(n=>!n.tags.includes('LF:Archive'));
    if(levels.L1.state==='review'&&item.tags.includes('AI:L1')&&!item.notes.length)return {stage:'L1',kind:'仅有标签'};
    if(levels.L1.state!=='complete')return;
    if(levels.L2.state==='review'&&notes.some(n=>n.tags.includes('AI-Butler-Chat'))&&
      !notes.some(n=>/\[L2\]|Evidence Card|\[L3\]/i.test(visible(n.html))))return {stage:'L2',kind:'保留问答'};
    if(levels.L2.state!=='complete'||levels.L3.state!=='review'||!item.tags.includes('AI:L3'))return;
    const candidates=[];
    for(const n of notes){
      if(!n.tags.includes('AI-Generated')||n.tags.includes('AI-Butler-Chat')||n.key!==levels.L2.note.key)continue;
      const body=visible(n.html);
      if(/\[L3\]|Round\s*[2-9]\b|Review-Ready Statements|Final Deep Reading/i.test(body))return;
      if(notes.some(other=>other!==n&&/\[L3\]|Round\s*[2-9]\b|Review-Ready Statements|Final Deep Reading/i.test(visible(other.html))))return;
      const matches=body.split(/ROUND 1\s*[:：]\s*Scientific Question\s*&\s*Study Architecture/i);
      if(matches.length!==2||!matches[1].includes('Central Scientific Question')||!matches[1].includes('Study Architecture'))continue;
      const part=matches[1].split(/8\.\s*Round 1 Summary/i);
      if(part.length!==2)continue;
      const summary=part[1].split(/\n\s*AI (?:管家|总结)\s*[-–—]/)[0].trim();
      if(summary.length>=50&&summary.length<=2500&&!/<\/?(?:think|analysis|Paper)>/i.test(summary))candidates.push({stage:'L3',kind:'续读第一轮',summary,note:n.key});
    }
    if(candidates.length===1)return candidates[0];
  }
  function raisedCitation(items,id){
    if(!/^GSE\d{5,10}$/.test(id))return false;
    return items.some((a,i)=>{
      const b=items[i+1];
      if(!b||!a.str?.trimEnd().endsWith(id)||/[A-Za-z0-9]/.test(a.str.trimEnd().slice(-id.length-1,-id.length))||
         !/^[1-9]\d{0,2}$/.test(b.str.trim())||!a.height||!b.height||b.height>=a.height*.95)return false;
      const [x,y]=a.transform.slice(4),[u,v]=b.transform.slice(4);
      return a.transform[1]===0&&b.transform[1]===0&&Math.abs(x+a.width-u)<a.height*.45&&v-y>a.height*.12&&v-y<a.height*.85;
    });
  }
  function edition(c,title,doi){
    const text=(c.text||'').slice(0,4500),head=text.slice(0,1500);
    const excluded=auxiliary(c)||!!sourceRisk(c.text)||
      /^\s*(?:\d{1,3}|S\d{1,3})?\s*(?:table\s+S\d+[.:]|fig(?:ure)?\.?\s+S\d+[.:]|support(?:ing)? information)|(?:^|\n)\s*(?:supplement(?:ary|al)?\s+(?:data|material|information|figure|table|appendix)|(?:supporting|support) information|description of additional supplementary files|peer review file|reporting summary|correction to|erratum|corrigendum|retraction[: ]|补充(?:材料|资料)|勘误)/i.test(head);
    const disclaimer=/\b(?:accepted for publication.{0,190}not (?:yet )?been through|differences between this version and the version of record|prior to (?:copyediting|typesetting)|not the version of record)\b/i.test(head.replace(/\s+/g,' '));
    const draft=disclaimer||/hhs\s*public\s*access|author\s*manuscript|published in final edited form as/i.test(text)||/\b(?:accepted[\s-]+(?:article(?!\s+(?:online|published))|manuscript|version)|author(?:'s)?[\s-]+manuscript|pre[\s-]?print|uncorrected proof|journal pre-proof|not peer reviewed)\b|录用稿|预印本|作者手稿/i.test(head);
    const published=!draft&&/\b(?:version of record|published (?:online|by)|final published version|publisher.s version)\b|正式出版版/i.test(head);
    const compact=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'');
    const target=compact(title),specific=(String(title).match(/[a-z0-9]+/ig)||[]).length>=5||(String(title).match(/\p{Script=Han}/gu)||[]).length>=10;
    const exact=specific&&compact(text).includes(target);
    const clean=s=>{
      let v=String(s||'').toLowerCase().trim().replace(/^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/,'').replace(/[.,;]+$/,'');
      if(/^10\.3390\//.test(v))v=v.replace(/www\.mdpi\.com(?:\/journal\/[a-z0-9-]+)?$/,'');
      while(v.endsWith(')')&&v.split(')').length>v.split('(').length)v=v.slice(0,-1);
      return v;
    };
    const found=(text.match(/\b10\.\d{4,9}\/[-._;()/:a-z0-9]+/ig)||[]).map(clean);
    const identity=exact&&!!doi&&found.length>0&&found.every(s=>s===clean(doi));
    return {draft,disclaimer,published,excluded,identity,exact,other:!!found.length&&!identity};
  }
  // Preview only. A unique quote is not a coordinate transform.
  function pageAlignment(a,b){
    const [long,short]=a.length>b.length?[a,b]:[b,a];
    const head=long[0]?.replace(/\s+/g,' ')||'',tail=long.at(-1)?.replace(/\s+/g,' ')||'';
    let extra='';
    if(long.length===short.length+1){
      if(/Elsevier has created a COVID-19 resource cent(?:er|re)/i.test(head)&&/permission/i.test(head)||
         /differences between this version and the published version/i.test(head)&&/glasgow|gla\.ac\.uk/i.test(head))extra='前置说明页';
      else if(/ordering reprints.*subscriptions|order reprints.*subscribe to BMJ|JBC Affinity Sites.*alerts/i.test(tail))extra='期刊服务尾页';
    }
    const start=extra==='前置说明页'?1:0,offset=a===long?-start:start;
    const norm=s=>s.normalize('NFKC').replace(/\s+/g,' ').trim();
    const equal=short.filter((t,i)=>norm(t)&&norm(t)===norm(long[i+start])).length;
    return {extra,offset,equal,total:short.length,aligned:!!extra||a.length===b.length};
  }
  function reviewAnnotations(a,b,marks,targets,notes=[]){
    const plan=pageAlignment(a.pages,b.pages);
    const norm=s=>(s||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
    const src=a.pages.map(norm),dst=b.pages.map(norm),all=dst.join('\n');
    const lines=marks.map(m=>{
      const i=m.index,j=i+plan.offset,q=norm(m.text);
      const hits=q.length>=20?dst.flatMap((v,n)=>v.includes(q)?[n]:[]):[];
      const unique=hits.length===1&&all.indexOf(q)===all.lastIndexOf(q)&&src[i]?.includes(q)&&!m.next;
      const page=unique?hits[0]:null;
      const mapped=plan.aligned&&page===j&&!(plan.extra&&a.pages.length>b.pages.length&&(j<0||j>=b.pages.length));
      const overlaps=t=>t.box===m.box||m.rects?.some(a=>t.rects?.some(b=>
        Math.min(a[2],b[2])>Math.max(a[0],b[0])&&Math.min(a[3],b[3])>Math.max(a[1],b[1])));
      const near=targets.filter(t=>plan.aligned&&t.index===j&&overlaps(t));
      const similar=!!m.box&&near.some(t=>t.box===m.box&&t.type===m.type&&t.text===m.text&&t.comment===m.comment&&t.color===m.color&&t.author===m.author&&t.tags===m.tags);
      const state=similar?'疑似重复，保留双方':near.length?'批注位置重叠或属性冲突':mapped?'摘录唯一，待核对坐标':unique?'跨版唯一，需重新定位':'无法唯一定位';
      const links=[];
      for(const note of notes)for(const [,url,key,label,ann] of note.matchAll(/href="(zotero:\/\/open-pdf\/library\/items\/([A-Z0-9]{8})\?page=([^"&]+)(?:&amp;|&)annotation=([A-Z0-9]{8}))"/g)){
        if(key===a.key&&ann===m.key)links.push({url,label,proposal:mapped?'zotero://open-pdf/library/items/'+b.key+'?page='+(j+1)+'&annotation='+m.key:''});
      }
      const source='zotero://open-pdf/library/items/'+a.key+'?page='+(i+1)+'&annotation='+m.key;
      return {key:m.key,from:i+1,to:page===null?null:page+1,state,links,mapped,similar,
        conflict:!!near.length,targets:near.map(t=>({key:t.key,type:t.type,color:t.color,comment:t.comment,text:t.text,tags:t.tags})),
        draft:[a.key+' · 第 '+(i+1)+' 页 · '+m.type+' · '+(m.color||''),m.text,m.comment,m.tags,source].filter(Boolean).join('\n')};
    });
    return {...plan,lines,from:a.key,to:b.key};
  }
  // Rewrite only complete, unambiguous hrefs. A matching key in encoded
  // annotation metadata, a nonstandard link or free text blocks the edit.
  function migrationLinks(html,from,to,rows){
    const map=new Map(rows.map(r=>[r.key,r]));
    for(const row of rows)if(row.redirect&&(!/^[A-Z0-9]{8}$/.test(row.redirect)||map.has(row.redirect)))
      throw Error('目标批注键无效');
    let count=0;
    const re=/(<a\s+(?:[^<>]*?\s)?href=")zotero:\/\/open-pdf\/library\/items\/([A-Z0-9]{8})\?page=([1-9]\d{0,6})(&amp;|&)annotation=([A-Z0-9]{8})(")/g;
    const seen=new Map();
    const after=html.replace(re,(all,head,key,page,amp,ann,end)=>{
      const row=map.get(ann);
      if(!row||key!==from)return all;
      if(+page!==row.from&&page!==row.label)throw Error('笔记链接页码与来源批注不符');
      seen.set(ann,(seen.get(ann)||0)+1);count++;
      return head+'zotero://open-pdf/library/items/'+to+'?page='+row.to+amp+'annotation='+(row.redirect||ann)+end;
    });
    for(const key of map.keys()){
      if(html.toUpperCase().split(key).length-1!==(seen.get(key)||0))throw Error('含非标准批注引用，已停止迁移');
    }
    return {after,count};
  }
  // A PDF PageLabels sequence may count the graphical abstract as page 1.
  // Preserve a recorded citation label on identical sheets. For reflow,
  // never carry an old printed label over to a different sheet.
  function citationLabel(before,from,to,label,printed='',reflow=false){
    if(printed)return String(printed);
    if(!reflow&&before&&before!==String(from))return before;
    return label||String(to);
  }
  function migrationPosition(before,from,to,label,printed='',relocation=null){
    const pos=JSON.parse(before.position);
    if(!Number.isSafeInteger(to)||to<1||to>99999||pos.pageIndex!==from-1||pos.nextPageRects||
      !/^\d{5}\|\d+\|\d+$/.test(before.sort)||Number(before.sort.slice(0,5))!==from-1)
      throw Error('位置、跨页范围或排序字段无法安全调整');
    pos.pageIndex=to-1;
    if(relocation)pos.rects=relocation.rects;
    return {position:JSON.stringify(pos),sort:relocation?.sort||String(to-1).padStart(5,'0')+before.sort.slice(5),
      label:citationLabel(before.label,from,to,label,printed,!!relocation)};
  }
  // Explicit migration only. This evidence never authorizes PDF cleanup.
  function migrationIdentity(c,title,doi){
    const e=edition(c,title,doi);
    if(e.excluded||!doi)return false;
    if(e.identity)return true;
    const name=visible(title).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
    const text=c.text.slice(0,4500).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
    return readingEvidence(c,title,doi).same&&(text.includes(name)||
      (name.length>=45&&name.split('β').length===2&&text.includes(name.replace('β',''))));
  }
  function printedLabel(samples,to){
    const votes=new Map();
    for(const {page,numbers} of samples){
      for(const n of new Set(numbers)){
        const delta=n-page;
        if(!votes.has(delta))votes.set(delta,new Set());
        votes.get(delta).add(page);
      }
    }
    const good=[...votes].filter(([d,set])=>to+d>0&&set.has(to)&&
      [...set].some(i=>set.has(i+1)&&set.has(i+2)&&i<=to&&i+2>=to));
    return good.length===1?String(to+good[0][0]):'';
  }
  function overlapsRects(a,b){
    return !!a?.some(x=>b?.some(y=>Math.min(x[2],y[2])>Math.max(x[0],y[0])&&
      Math.min(x[3],y[3])>Math.max(x[1],y[1])));
  }
  // Preserve case, punctuation, digits and unit symbols. In particular,
  // compatibility normalization would equate superscripts with plain digits.
  function glyphIndex(chars,view){
    let text='';
    const offsets=[];
    for(const [i,[c]] of chars.entries()){
      const part=c.replace(/[\s\u00ad]/gu,'');
      text+=part;
      for(let j=0;j<part.length;j++)offsets.push(i);
    }
    return {chars,view,text,offsets};
  }
  function anchorQuote(mark,source,pages){
    const q=mark.text.replace(/[\s\u00ad]/gu,'');
    if(mark.next||!source||q.length<32||q.length>4096||/[\p{Co}\p{Cc}\uFFFD]/u.test(q))return null;
    function match(page){
      const start=page.text.indexOf(q);
      if(start<0||start!==page.text.lastIndexOf(q))return null;
      const first=page.offsets[start],end=page.offsets[start+q.length-1];
      if(page.offsets[start-1]===first||page.offsets[start+q.length]===end)return null;
      return {first,chars:page.chars.slice(first,end+1)};
    }
    const original=match(source);
    if(!original||!original.chars.every(([,r])=>mark.rects?.some(([l,b,h,t])=>
      (r[0]+r[2])/2>=l&&(r[0]+r[2])/2<=h&&(r[1]+r[3])/2>=b&&(r[1]+r[3])/2<=t)))return null;
    const hits=pages.filter(p=>p.text.includes(q));
    if(hits.length!==1)return null;
    const page=hits[0],dest=match(page),index=pages.indexOf(page);
    if(!dest||dest.first>999999)return null;
    const rects=[],[x,y,w,h]=page.view;
    let newline=true;
    for(const [,r,br] of dest.chars){
      const [l,b,right,t]=r;
      if(!r.every(Number.isFinite)||l<x||b<y||right>w||t>h||right<=l||t<=b||t-b>50||right-l>50)return null;
      const last=rects.at(-1);
      if(!newline&&last&&Math.abs(last[1]-b)<1.5&&Math.abs(last[3]-t)<1.5&&l-last[2]<12&&l>=last[2]-2){
        last[1]=Math.min(b,last[1]);last[2]=Math.max(right,last[2]);last[3]=Math.max(t,last[3]);
      }else rects.push([...r]);
      newline=br;
    }
    if(rects.length>100||rects.length>q.length/3)return null;
    const sort=[String(index).padStart(5,'0'),String(dest.first).padStart(6,'0'),
      String(Math.floor(h-rects[0][3])).padStart(5,'0')].join('|');
    return {to:index+1,rects,sort};
  }
  function conflictAction(mark,targets){
    if(!['highlight','underline'].includes(mark.type)||mark.next||!mark.text||!mark.box||!mark.sort||targets.length!==1)return null;
    const t=targets[0];
    if(!t||t.next||mark.related||t.related||mark.author||t.author||
      !['type','text','box','color','tagData','label','sort','index'].every(k=>mark[k]===t[k]))return null;
    if(t.comment===mark.comment)return {decision:'dedupe',target:t.key};
    if(!t.comment.trim()||!mark.comment.trim()||t.comment.length+mark.comment.length>8000)return null;
    return {decision:'combine',target:t.key};
  }
  const quoteText=s=>s.normalize('NFC').replace(/[\s\u00ad]/gu,'');
  function archivedQuote(html,mark,pdf){
    if(!mark.text||!mark.key)return false;
    return Array.from(html.matchAll(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi),m=>m[1]).some(block=>{
      const body=visible(block);
      return body.includes(mark.text)&&(!mark.comment||body.includes(mark.comment))&&
        [...block.matchAll(/href="zotero:\/\/open-pdf\/library\/items\/([A-Z0-9]{8})\?page=(\d+)&(?:amp;)?annotation=([A-Z0-9]{8})"/g)]
          .some(([,id,p,key])=>id===pdf&&key===mark.key&&(+p===mark.index+1||p===mark.label));
    });
  }
  // Old generated notes may refer to transient PDF markup IDs. Repair to
  // a verified physical page only. Never guess a native annotation key.
  function oldLinks(html,pdf,existing,labels,regions){
    const out=[];
    if(html.length>500000)return out;
    for(const [block] of html.matchAll(/<blockquote\b[^>]*>[\s\S]*?<\/blockquote>/gi)){
      const hit=block.match(/^<blockquote[^>]*>\s*<span class="highlight"[^>]*>([^<]+)<\/span>/i);
      const links=[...block.matchAll(/<a href="(zotero:\/\/open-pdf\/library\/items\/([A-Z0-9]{8})\?page=([1-9]\d{0,6})&(?:amp;)?annotation=([A-Z0-9]{8}))">p(\d+)<\/a>/g)];
      if(!hit||links.length!==1)continue;
      const [,url,file,n,key,label]=links[0];
      if(file!==pdf||n!==label||existing.has(key)||html.toUpperCase().split(key).length!==2)continue;
      const page=labels.get(n),q=quoteText(visible(hit[1]));
      if(!page||q.length<5||q.length>4096)continue;
      const at=regions.filter(r=>r.page===page);
      const exact=at.filter(r=>r.text===q);
      // Dashes are considered only for page fallback; never normalize
      // numerical ranges, signs or units into a different annotation.
      const wrap=s=>s.replace(/(?<=\p{L})[-–](?=\p{L})/gu,'');
      const near=!exact.length&&q.length>=24&&at.some(r=>wrap(r.text)===wrap(q));
      if(!exact.length&&!near)continue;
      out.push({key,url,page,label,mode:exact.length===1?'exact':exact.length?'same-page':'dash',
        replacement:'zotero://open-pdf/library/items/'+pdf+'?page='+page});
    }
    return out;
  }
  // Read-only link evidence. It must never authorize attachment operations.
  function linkPages(pages,labels,range,marks){
    const n=pages.length,map=new Map(),span=/^([1-9]\d{0,6})\s*[-–—]\s*([1-9]\d{0,6})$/.exec(range);
    if(span&&+span[2]-span[1]+1!==n)return map;
    const start=span?+span[1]:1;
    const numbered=marks.filter(m=>/^[1-9]\d*$/.test(m.label));
    if(numbered.some(m=>+m.label!==start+m.index))return map;
    const explicit=labels?.length===n&&labels.every((v,i)=>v===String(start+i));
    const footer=n>=3&&pages.every(({chars,view},i)=>{
      const end=chars.slice(0,9).findIndex(c=>c[2]);
      return end>=0&&chars.slice(0,end+1).map(c=>c[0]).join('')===String(start+i)&&
        chars[0][1][3]<view[1]+(view[3]-view[1])*.12;
    });
    if(!footer&&!(span&&(explicit||new Set(numbered.map(m=>m.index)).size>=2)))return map;
    return new Map(pages.map((_,i)=>[String(start+i),i+1]));
  }
  function linkIdentity(desc,first,title,doi){
    const evidence=edition({...desc,text:first},title,doi);
    if(!evidence.exact||evidence.excluded||evidence.draft||!doi)return false;
    const id=first.match(/10\.\d{4,9}\/[-._;()/:a-z0-9]+/i)?.[0];
    return id?.replace(/[.,;]+$/,'').toLowerCase()===doi.trim().toLowerCase();
  }
  function linkCandidates(html,{pdf,uri,pages,labels,marks,embedded}){
    if(html.length>500000||!labels.size)return [];
    const out=[],ids=new Map(marks.map(m=>[m.key,m]));
    const wrap=t=>t.replace(/(?<=\p{L})[-–](?=\p{L})/gu,'');
    const region=(page,rects)=>quoteText(pages[page-1].chars.filter(([,r])=>rects.some(([x,y,u,v])=>
      (r[0]+r[2])/2>=x&&(r[0]+r[2])/2<=u&&(r[1]+r[3])/2>=y&&(r[1]+r[3])/2<=v)).map(c=>c[0]).join(''));
    const once=(texts,q,page)=>texts.every((t,i)=>i+1===page?
      t.includes(q)&&t.indexOf(q)===t.lastIndexOf(q):!t.includes(q));
    const texts=pages.map(p=>quoteText(p.text)),regions=new Map();
    const uniqueKey=k=>typeof k==='string'&&/^[A-Z0-9]{8}$/.test(k)&&html.split(k).length===2;
    for(const [block] of html.matchAll(/<blockquote\b[^>]*>[\s\S]*?<\/blockquote>/gi)){
      const links=[...block.matchAll(/<a href="(zotero:\/\/open-pdf\/library\/items\/([A-Z0-9]{8})\?page=([1-9]\d{0,6})(&(?:amp;)?annotation=([A-Z0-9]{8})))">p(\d+)<\/a>/g)];
      if(links.length!==1)continue;
      const [,url,file,label,suffix,key,shown]=links[0],page=labels.get(label);
      if(file!==pdf||shown!==label||!page||!uniqueKey(key))continue;
      const base='zotero://open-pdf/library/items/'+pdf+'?page='+page;
      const mark=ids.get(key);
      if(mark){
        if(+label!==page&&mark.index+1===page&&mark.label===label)
          out.push({key,url,label,page,mode:'native',replacement:base+suffix});
        continue;
      }
      const hit=block.match(/^<blockquote[^>]*>\s*<span class="highlight"[^>]*>((?:[^<]|<(?=\s*\d))+)<\/span>/i);
      if(!hit)continue;
      const excerpt=visible(hit[1].replace(/<(?=\s*\d)/g,'&lt;'));
      const q=quoteText(excerpt);
      if(q.length<3||q.length>4096||/[\p{Co}\p{Cc}\uFFFD]/u.test(q))continue;
      if(!regions.has(page))regions.set(page,embedded.filter(a=>a.index===page-1&&
        ['Highlight','Underline'].includes(a.type)).map(a=>region(page,a.rects)));
      const at=regions.get(page),same=at.filter(t=>t===q).length;
      let mode;
      if(same)mode=same>1?'same-page':q.length<5?'short':once(texts,q,page)?'exact':'repeat';
      else if(q.length>=24&&at.some(t=>wrap(t)===wrap(q)))mode='dash';
      else if(q.length>=80&&once(texts.map(wrap),wrap(q),page))mode='passage';
      if(mode)out.push({key,url,page,label,mode,replacement:base,excerpt:excerpt.slice(0,90)});
    }
    // Zotero navigates a structured citation by attachment URI and position.
    // Remove only an obsolete key. Never substitute a nearby annotation.
    for(const [,encoded,body] of html.matchAll(/<span class="highlight" data-annotation="([^"]+)">([^<]+)<\/span>/g)){
      let a;
      try{a=JSON.parse(decodeURIComponent(encoded));}catch{continue;}
      const key=a?.annotationKey,page=labels.get(a?.pageLabel),pos=a?.position;
      if(!uri||a?.attachmentURI!==uri||!uniqueKey(key)||ids.has(key)||!page||
        pos?.pageIndex!==page-1||Object.keys(pos).some(k=>!['pageIndex','rects'].includes(k))||
        !Array.isArray(pos.rects)||!pos.rects.length||pos.rects.length>256||
        !pos.rects.every(r=>Array.isArray(r)&&r.length===4&&r.every(Number.isFinite)&&r[0]<r[2]&&r[1]<r[3]))continue;
      const q=quoteText(visible(body).replace(/^“|”$/g,''));
      if(q.length<24||q.length>4096||wrap(region(page,pos.rects))!==wrap(q))continue;
      delete a.annotationKey;
      out.push({key,page,label:a.pageLabel,mode:'position',url:encoded,
        replacement:encodeURIComponent(JSON.stringify(a)),excerpt:visible(body).slice(0,90)});
    }
    return out;
  }
  function repairHrefs(html,rows){
    for(const {url,replacement,mode} of rows){
      const attr=mode==='position'?'data-annotation':'href';
      const old=attr+'="'+url+'"';
      if(html.split(old).length!==2)throw Error('旧链接不唯一或已变化');
      html=html.replace(old,()=>attr+'="'+replacement+'"');
    }
    return html;
  }
  function acceptedVersionOf(candidate,selected,title,doi){
    const a=edition(candidate,title,doi),b=edition(selected,title,doi);
    return !a.excluded&&!b.excluded&&a.draft&&a.exact&&!a.other&&!b.draft&&b.identity;
  }
  // Use bibliographic evidence only for reading and non-destructive previews.
  // It must never broaden edition().identity or approve a removal.
  function readingEvidence(c,title,doi,meta={}){
    const text=(c.text||'').slice(0,10000).normalize('NFKC');
    const header=text.replace(/https?:\/\/academic\.oup\.com\/[\w-]+\/advance-article\/doi\/(10\.1093\/[\w.-]+\/[\w.-]+)\/\d{5,}(?=\s|$)/ig,' $1 ');
    const flat=s=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
    const name=flat(visible(title)).replaceAll('nfκb','nfkb'),body=flat(header).replaceAll('nfκb','nfkb');
    const clean=s=>s.toLowerCase().replace(/^(?:https?:\/\/doi\.org\/|doi:\s*)/,'').replace(/[.,;]+$/,'');
    const ids=(header.match(/\b10\.\d{4,9}\/[-._;()/:a-z0-9]+/ig)||[]).map(clean);
    const match=ids.length>0&&ids.every(id=>id===clean(doi||''));
    const beta=name.indexOf('β');
    const missing=beta>=0&&name.length>=45&&!name.slice(beta+1).includes('β')&&
      (beta?body.includes(name.replace('β','')):new RegExp('(?:^|[^α-ω])'+name.slice(1),'u').test(body));
    const same=match&&name.length>=24&&(body.includes(name)||missing);
    const volume=String(meta.volume||'').trim(),range=/^([1-9]\d*)\s*[-–—]\s*([1-9]\d*)$/.exec(meta.pages||'');
    let issue=false;
    if(same&&/^[1-9]\d{0,4}$/.test(volume)&&range&&+range[2]>+range[1]){
      const line=header.replace(/[–—]/g,'-').replace(/\s+/g,' ');
      issue=new RegExp('\\b'+volume+' *(?:[:,]|\\| *no\\. *\\d+ *\\|) *'+range[1]+' *- *'+range[2]+'\\b','i').test(line);
    }
    const companion=!same&&(!edition(c,title,doi).exact&&/^(?:nature reviews\b[\s\S]*?)?research highlights\b/i.test(text.trim())||
      /^\d{4}[/-]\d{1,2}[/-]\d{1,2} \d{1,2}:\d{2}/.test(text.trim())&&/all journals|submit manuscript|skip to/i.test(text.slice(0,1500)));
    return {same,issue,companion};
  }
  // Classification and reading preferences never authorize a removal.
  // Evidence for an explicit local preference only. Keep DOI punctuation intact.
  function publication(c,title,doi,meta={}){
    const pages=String(c.text||'').split('\f'),first=pages[0].replace(/\s+/g,' ');
    const fold=s=>String(s||'').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
    const front=fold(pages.slice(0,2).join(' ')),name=fold(title);
    const authors=[...new Set((meta.authors||[]).map(fold).filter(v=>v.length>=2))];
    const signed=authors.length>=2&&authors.slice(0,2).every(v=>front.includes(v));
    const id=String(doi||'').trim().toLowerCase().replace(/^https?:\/\/doi\.org\//,'');
    const has=p=>!!id&&(p.match(/\b10\.\d{4,9}\/[-._;()/:a-z0-9]+/ig)||[]).some(x=>x.toLowerCase().replace(/[.,;]+$/,'')===id);
    const exact=signed&&name.length>=18&&front.includes(name),direct=has(first);
    const volume=/^\d+$/.test(meta.volume)?meta.volume:null;
    const range=/^([a-z]?)(\d+)[-–—]([a-z]?)(\d+)$/i.exec(meta.pages);
    let pagination=false;
    if(volume&&range){
      const [,a,start,b,end]=range;
      const short=end.slice(0,-2)===start.slice(0,-2)?'|'+end.slice(-2):'';
      pagination=Number(end)-Number(start)+1===pages.length&&
        new RegExp('\\b'+volume+'[a-z]?(?:\\(\\d+\\))?\\s*:\\s*'+a+start+'\\s*[-–—]\\s*'+b+'(?:'+end+short+')\\b','i').test(first);
    }
    const article=volume&&/^[a-z]{1,4}\d{4,}$/i.test(meta.pages)&&
      new RegExp('\\b'+volume+'\\s*[,;:]\\s*'+meta.pages+'\\b','i').test(first);
    const tail=exact&&!direct&&article&&pages.length>=4&&pages.slice(-2).every(has)&&id.endsWith(meta.pages.toLowerCase().slice(1));
    const manuscript=/differences between this version and the (?:published version|version of record)|\bauthor manuscript\b|first release\s*:|bioRxiv preprint|accepted article this article/i.test(first);
    const glyph=direct&&signed&&name.length>=24&&front.includes(name.slice(0,24))&&/\(133\)-\s*-D/i.test(first);
    return {exact,direct,pagination,tail,manuscript,glyph};
  }
  function sameEdition(a,b){
    const pages=d=>d.text.split('\f'),x=pages(a),y=pages(b);
    if(x.length!==a.count||y.length!==b.count||!x.length)return false;
    const words=s=>new Set(s.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)||[]);
    return x.every((s,i)=>{
      if(i===0&&x.length>2&&[s,y[i]].every(t=>/This information is current/i.test(t)&&/jimmunol\.org/i.test(t)))return true;
      const l=words(s),r=words(y[i]);
      return s===y[i]||Math.min(l.size,r.size)>=25&&[...l].filter(w=>r.has(w)).length>=.83*Math.max(l.size,r.size);
    });
  }
  // A two-page correspondence can share both pages with other articles.
  // Work only from an existing complete index. Keep original character ranges
  // so the user can inspect what was excluded and refuse a stale selection.
  function letterSlice(text,title,doi,authors=[]){
    if(!/^10\.\d{4,9}\/\S+$/i.test(doi)||!title||authors.length<2||!authors.slice(0,2).every(Boolean))return null;
    const pages=text.split(/\n{3,}\f?|\f/);
    if(pages.length!==2)return null;
    const [a,b]=pages,fold=s=>s.normalize('NFKC').toLowerCase().replace(/[\s–—-]/g,'');
    const lines=[...a.matchAll(/^(.+)\nTo the Editor:\s*$/gm)].filter(m=>fold(m[1])===fold(title));
    const reply=[...b.matchAll(/^Reply to (.+)\nFrom the Authors:/gm)];
    if(lines.length!==1||reply.length!==1)return null;
    const start=lines[0].index,foot=a.indexOf('\nThis article is open access',start),end=reply[0].index;
    const header=a.slice(start,foot),rest=b.slice(0,end),first=rest.indexOf('\nReferences\n');
    const ids=s=>(s.match(/\b10\.\d{4,9}\/[-._;()/:a-z0-9]+/ig)||[]).map(i=>i.toLowerCase());
    const own=ids(a.slice(foot)),next=ids(b.slice(end));
    if(start<1||foot<=start||first<1||!a.slice(0,start).includes('References')||
      !authors.slice(0,2).every(n=>fold(reply[0][1]).includes(fold(n))&&fold(rest.slice(0,first)).includes(fold(n)))||
      own.length!==1||own[0]!==doi.toLowerCase()||next.length!==1||next[0]===own[0]||
      !/^\s*[a-z]/.test(b)||!/\p{L}$/u.test(header.trim())||!/Author disclosures/i.test(rest))return null;
    const refs=[...rest.slice(first).matchAll(/(?:^|\s)(\d{1,3})\. [A-Z]/g)].map(m=>Number(m[1]));
    if(!refs.length||refs.some((n,i)=>n!==i+1)||!/\nCopyright [^\n]+\s*$/i.test(rest))return null;
    const passage=header.trim()+' '+rest.trim();
    if(/Reply to |From the Authors:|This article is open access/i.test(passage))return null;
    return {text:passage,refs:refs.length,ranges:[[1,start,foot],[2,0,end]],next:next[0],
      columns:['第 1 页右栏标题至页脚前','第 2 页左栏续文与署名','第 2 页右栏参考文献至回复前']};
  }
  function versionWarnings(text){
    const warnings=[],printed=[...text.matchAll(/\bPage (\d+) of (\d+)\b/gi)];
    const last=printed.at(-1);
    if(last&&Number(last[1])<Number(last[2]))warnings.push('末次页标 '+last[1]+'/'+last[2]+'，需核对完整性');
    if(/\bsupplement(?:ary|al)\s+(?:fig(?:ure)?|table)\s*S?\d/i.test(text.replace(/-\s*\n/g,'')))
      warnings.push('引用补图或补表，请单独核对附件');
    if(/\(133\)-\s*-D|NF-\s+B/i.test(text))warnings.push('疑似特殊字体失真，请对照原页及同源缓存');
    return warnings;
  }
  function glyphEvidence(text,md){
    return /\(133\)-\s*-D/i.test(text)&&/\\(?:long)?rightarrow\b/.test(md.slice(0,450))&&
      /\\beta\b/.test(md.slice(0,450))&&/\\kappa\b/.test(md)&&/NF-\s+B/.test(text);
  }
  function readingRole(c,title,doi,meta={}){
    const text=(c.text||'').slice(0,10000).split('\f',2).join('\f').normalize('NFKC').replace(/(10\.\d{4,9}\/)\s+/g,'$1');
    const head=text.trim().slice(0,1500),flat=head.replace(/\s+/g,' ');
    const e=edition({...c,text},title,doi),v=readingEvidence({...c,text},title,doi,meta);
    const names=[c.name,c.filename,c.url,flat.slice(0,300)].join(' ');
    if(/peer[ _-]?review[ _-]?(?:file|history|report)|reviewer[ _-]?(?:comments?|report)|response to reviewers|审稿意见/i.test(names))return {role:'评审文件'};
    if(auxiliary(c)||/\b(?:supplement(?:ary|al)?|supporting) (?:information|material|appendix|figures?|tables?|data)\b|reporting summary/i.test(flat.slice(0,280)))
      return {role:'补充材料'};
    if(e.excluded)return {role:'非主文或勘误'};
    if(/^\d{4}[/-]\d{1,2}[/-]\d{1,2} \d{1,2}:\d{2}/.test(flat)&&/all journals|submit manuscript|skip to|https?:\/\//i.test(flat))
      return {role:'网页打印件'};
    const highlight=/^(?:nature reviews\b.{0,160}?)?research highlights\b/i.test(flat)||/^nature reviews\b/i.test(flat)&&/research highlights/i.test(text);
    const id=String(doi||'').trim().toLowerCase().replace(/^https?:\/\/doi\.org\//,'');
    const own=highlight&&e.exact&&id&&Array.from(text.matchAll(/\bdoi:\s*(10\.\d{4,9}\/[-._;()/:a-z0-9]+)/ig))
      .some(m=>m[1].toLowerCase()===id);
    if(highlight&&!own)return {role:'研究短评'};
    const pub=publication(c,title,doi,meta);
    const front=text.split('\f')[0].replace(/\s+/g,' ');
    if(pub.manuscript&&/differences between this version and the published version/i.test(front)&&(pub.direct||v.same||e.identity)&&pub.exact)
      return {role:'机构库封面与稿件',main:true,draft:true,issue:false};
    if(pub.direct&&/accepted for publication.{0,500}accepted article/i.test(front)&&!e.identity)
      return {role:'录用稿，题名待核对'};
    if(pub.direct&&/articles? in press\b/i.test(front)&&!e.identity)
      return {role:'在印稿，题名待核对'};
    if(pub.tail&&!pub.manuscript&&!e.draft)return {role:'卷号、文章号与末两页 DOI 匹配',main:true,issue:true};
    if(!(e.identity||v.same||own))return {role:'题名或 DOI 待核对',glyphReview:pub.glyph};
    const draft=pub.manuscript||e.draft||/differences between this version and the version of record|author manuscript;|not the version of record/i.test(text.slice(0,3300).replace(/\s+/g,' '));
    const issue=!draft&&((pub.exact&&pub.direct&&pub.pagination)||v.issue||(/^\d+$/.test(meta.volume)&&/^\d+[-–—]\d+$/.test(meta.pages)&&
      new RegExp('\\bVol\\. *'+meta.volume+'\\b.{0,65}\\bpp\\.? *'+meta.pages.replace(/[–—]/g,'-')+'\\b','i').test(text.replace(/[–—]/g,'-').replace(/\s+/g,' '))));
    return {role:draft?'稿件':issue?'卷页匹配':own?'本条目短评':'主文',main:true,draft,issue};
  }
  function readingPlan(candidates,title,doi,meta){
    const docs=candidates.map(c=>({...c,...readingRole(c,title,doi,meta)}));
    const main=docs.filter(d=>d.main),valid=main.filter(d=>!d.draft);
    const hold={key:null,reason:'版本证据不足，保留原选择'};
    if(docs.some(d=>!d.available))return hold;
    const signed=d=>publication(d,title,doi,meta);
    if(valid.length===1&&docs.length===2){
      const winner=valid[0],other=docs.find(d=>d!==winner),p=signed(winner),q=signed(other);
      if(p.exact&&p.direct&&q.direct&&q.manuscript&&['题名或 DOI 待核对','录用稿，题名待核对'].includes(other.role))
        return {key:winner.key,reason:'首页题名、作者、DOI 一致，另一份为作者稿'};
    }
    if(valid.length===2&&valid.every(d=>signed(d).direct&&signed(d).exact)){
      const [a,b]=valid.slice().sort((x,y)=>x.count-y.count);
      const tail=b.text.split('\f').at(-1).replace(/\s+/g,' ');
      if(b.count===a.count+1&&signed(a).pagination&&tail.toLowerCase().includes(doi.toLowerCase())&&
        /updated information and services|information about reproducing|email alerting service/i.test(tail))
        return {key:a.key,reason:'卷页与正文长度一致，另一份多期刊服务尾页'};
      const host=d=>/^https?:\/\/(?:www\.jimmunol\.org|academic\.oup\.com|journals\.sagepub\.com|www\.nature\.com|(?:www|pmc)\.ncbi\.nlm\.nih\.gov)\//i.test(d.url||'');
      if(a.count===b.count&&a.issue===b.issue&&host(a)!==host(b)&&sameEdition(a,b))
        return {key:(host(a)?a:b).key,reason:'两份题名、作者、DOI 和逐页文字相符，优先期刊站点或 PMC 来源'};
    }
    const issue=valid.filter(d=>d.issue);
    if(issue.length===1)return {key:issue[0].key,reason:issue[0].role.includes('文章号')?issue[0].role:'卷号和起止页与条目一致'};
    if(main.length>1&&valid.length===1)return {key:valid[0].key,reason:'另一版本含稿件声明'};
    if(main.length===2&&valid.length===2){
      const [a,b]=valid.slice().sort((x,y)=>x.count-y.count);
      const plan=pageAlignment(a.text.split('\f'),b.text.split('\f'));
      if(plan.extra&&plan.equal===plan.total&&plan.total===a.count&&b.count===a.count+1)
        return {key:a.key,reason:plan.extra+'，其余 '+plan.total+' 页文字一致，保留两份目录与链接'};
    }
    if(main.length>=2&&valid.length===main.length&&valid.every(d=>d.count===valid[0].count)){
      const marked=valid.filter(d=>d.native||d.marks);
      if(marked.length===1)return {key:marked[0].key,reason:'同题同 DOI 同页数，优先有批注的版本'};
      const native=marked.filter(d=>d.native);
      if(native.length===1)return {key:native[0].key,reason:'同题同 DOI 同页数，优先原生批注所在版本'};
    }
    const glyph=docs.filter(d=>d.glyphReview);
    if(docs.length===2&&glyph.length===2){
      const [a,b]=glyph.slice().sort((l,r)=>l.count-r.count);
      const clean=s=>s.split(/Downloaded from/i)[0].normalize('NFKC').replace(/[\sˇ]/g,'');
      const left=a.text.split('\f'),right=b.text.split('\f');
      if(a.native&&!b.native&&a.count+1===b.count&&left.length===a.count&&right.length===b.count&&
        left.every((s,i)=>clean(s).length>80&&clean(s)===clean(right[i]))&&
        /access the most updated version|access the most recent version|affinity sites/i.test(right.at(-1).replace(/\s+/g,' ')))
        return {key:a.key,reason:'两份题名字形失真，核对服务尾页后优先原生批注所在版本',readOnly:true};
    }
    return hold;
  }
  function quoteRisks(s){
    const warnings=[];
    if(/[\p{Co}\uFFFD]|\(133\)-\s*-D|NF-\s+B|\bn\s*(?:¼|1⁄4)/iu.test(s))warnings.push('疑似字体或符号缺失');
    if(/\d(?:\s+|-)(?:mg|mm|ml|g\/ml|uC)\b/i.test(s))warnings.push('请核对单位及微前缀');
    if(/(?:^|[\s(])[.,]\d+%/.test(s))warnings.push('请核对比较符号');
    return warnings;
  }
  function embeddedSelection(mark,chars){
    const empty={quote:'',warnings:[]};
    if(!['Highlight','Underline'].includes(mark.type)||!mark.rects?.length)return empty;
    const parts=[],seen=new Set(),points=[];
    for(const [l,b,r,t] of mark.rects){
      let line='',hit=false;
      for(const [i,[c,rect,br,space]] of chars.entries()){
        const x=(rect[0]+rect[2])/2,y=(rect[1]+rect[3])/2;
        if(x<l||x>r||y<b||y>t)continue;
        hit=true;
        if(seen.has(i))continue;
        seen.add(i);line+=c+(br||space?' ':'');
        points.push({i,x,y,c,space,w:rect[2]-rect[0]});
      }
      if(!hit)return empty;
      if(line.trim())parts.push(line.trim());
    }
    const warnings=[];
    let raw=parts.join(' ');
    // A rotated cell can have overlapping quads in arbitrary order. Only
    // reconstruct a compact group with an unambiguous direction of reading.
    if(mark.rects.some(([l,b,r,t])=>t-b>2*(r-l))&&points.length>=3){
      const lines=[];
      for(const p of points){
        let line=lines.find(g=>Math.abs(g.x-p.x)<p.w*.35);
        if(!line){line={x:p.x,items:[]};lines.push(line);}
        line.items.push(p);
      }
      const dirs=lines.flatMap(g=>g.items.slice(1).map((p,i)=>p.i===g.items[i].i+1?Math.sign(p.y-g.items[i].y):0)).filter(Boolean);
      const dir=dirs[0];
      if(dir&&dirs.every(v=>v===dir)){
        lines.sort((a,b)=>dir*(a.x-b.x));
        if(lines.every((g,i)=>!i||Math.abs(g.x-lines[i-1].x)<2*g.items[0].w))
          raw=lines.map(g=>g.items.sort((a,b)=>dir*(a.y-b.y)).map(p=>p.c+(p.space?' ':'')).join('').trim()).join(' ');
      }
      warnings.push('旋转选区，请核对单元格与词尾');
    }
    for(const i of seen){
      for(const j of [i-1,i+1]){
        if(!chars[j]||seen.has(j))continue;
        const n=Math.min(i,j),[a,,br,sp]=chars[n],b=chars[n+1][0];
        if(!br&&!sp&&/\d$/.test(a)&&/^\d/.test(b))warnings.push('数字选区不完整，相邻字符 '+a+b);
      }
    }
    const quote=raw.replace(/\s+/g,' ').trim();
    return {quote:quote.length<=4096&&!/[\p{Co}\p{Cc}\uFFFD]/u.test(quote)?quote:'',
      warnings:[...new Set([...warnings,...quoteRisks(quote)])]};
  }
  function embeddedQuote(mark,chars){return embeddedSelection(mark,chars).quote;}
  function embeddedArchived(notes,m){
    const clean=s=>quoteText(s).replace(/(?<=\p{L})[-–](?=\p{L})/gu,'');
    return notes.some(html=>[...html.matchAll(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi)].some(([,block])=>{
      if(!block.includes('zotero://open-pdf/library/items/'+m.key+'?page='))return false;
      if(block.includes('LF-'+m.fingerprint))return true;
      const old=block.match(/<span class="highlight"[^>]*>([^<]+)<\/span>/i);
      return !!old&&!!m.quote&&!m.comment&&clean(visible(old[1]))===clean(m.quote);
    }));
  }
  function choosePDF(candidates,title,doi,meta) {
    if(!candidates.length)return null;
    if(candidates.length===1)return edition(candidates[0],title,doi).excluded?null:candidates[0].key;
    const evidence=new Map(candidates.map(c=>[c,meta?readingEvidence(c,title,doi,meta):{}]));
    const ordered=candidates.filter(c=>!edition(c,title,doi).excluded&&!evidence.get(c).companion).sort((a,b)=>a.key.localeCompare(b.key));
    if(ordered.some(c=>!c.available))return null;
    const groups=new Map();
    for(const c of ordered){const identity=c.sha256?'sha:'+c.sha256:'key:'+c.key;if(!groups.has(identity))groups.set(identity,c);}
    const main=[...groups.values()];
    if(main.length===1){
      // If an abstract printout was discarded, require affirmative evidence
      // before switching to the remaining copy.
      if(candidates.some(c=>sourceRisk(c.text))&&!readingIdentity(main[0].text,title,doi).identity)return null;
      return main[0].key;
    }
    const issue=main.filter(c=>evidence.get(c).issue&&!edition(c,title,doi).draft);
    if(issue.length===1&&main.every(c=>evidence.get(c).same||edition(c,title,doi).identity))return issue[0].key;
    const published=main.filter(c=>{const e=edition(c,title,doi);return !e.draft&&e.identity;});
    const marked=published.filter(c=>edition(c,title,doi).published);
    const best=marked.length===1?marked[0]:published.length===1?published[0]:null;
    return best&&main.every(c=>c===best||published.includes(c)||acceptedVersionOf(c,best,title,doi))?best.key:null;
  }
  const normalized = s => s.toLowerCase().replace(/[–—]/g,'-').replace(/\s*[/&]\s*/g,'/').replace(/^\s*\d+[.)、：:]\s*/,'').replace(/[：:]\s*$/,'').replace(/[^\p{L}\p{N}/-]+/gu,' ').trim();
  // A model occasionally substitutes this specific adjective in an L2 heading.
  const sectionName = s => normalized(s)==='mechanical chain' ? 'mechanistic chain' : normalized(s);
  function missingSections(text, sections, markdown = true) {
    const lines = text.split(/\r?\n/);
    const required=new Set(sections.map(sectionName));
    return sections.filter(section => {
      const n = lines.findIndex(l => {
        const heading=l.match(/^\s*(#{1,6})\s+(.+)$/);
        return (!markdown || heading) && sectionName(markdown ? heading[2] : l) === sectionName(section);
      });
      if (n < 0) return true;
      const level = markdown ? lines[n].match(/^\s*(#{1,6})\s/)?.[1].length : null;
      const rest = lines.slice(n + 1);
      const end = rest.findIndex(l => {
        const heading = markdown ? l.match(/^\s*(#{1,6})\s+(.+)$/) : null;
        // Models sometimes render Evidence Boundary children at the same level
        // as their parent. Only another required section closes the current one;
        // arbitrary same-level child headings remain part of its body.
        if (heading && level) return heading[1].length <= level && required.has(sectionName(heading[2]));
        return !markdown && required.has(sectionName(l));
      });
      // A section may start with subsections; their prose counts, their headings alone do not.
      const body = rest.slice(0,end < 0 ? rest.length : end).filter(l => !markdown || !/^\s*#{1,6}\s/.test(l));
      return !/[\p{L}\p{N}]/u.test(body.join('\n'));
    });
  }
  function checkSections(text,sections,markdown=true) {return missingSections(text,sections,markdown).length===0;}
  function comparableInput(a,b) {
    if(!a||!b)return false;
    if(a.mode&&b.mode&&a.mode!==b.mode)return false;
    if(a.pdfKey&&b.pdfKey&&a.pdfKey!==b.pdfKey)return false;
    if(a.mode==='MINERU_TEXT'&&a.attachmentKey&&b.attachmentKey&&a.attachmentKey!==b.attachmentKey)return false;
    if(a.pdfSelection==='article-main'||b.pdfSelection==='article-main'){
      if(a.pdfSelection!==b.pdfSelection||!a.originalHash||a.originalHash!==b.originalHash||a.appendixPage!==b.appendixPage)return false;
    }
    if(a.hash && a.hash===b.hash)return true;
    // Older saved responses contain the exact submitted text. Accept only the
    // same identified text source and page-break-to-space differences.
    if(!['PDF_TEXT','MINERU_TEXT'].includes(a.mode)||a.mode!==b.mode||!a.pdfKey||a.pdfKey!==b.pdfKey)return false;
    if(a.mode==='MINERU_TEXT'&&(!a.attachmentKey||a.attachmentKey!==b.attachmentKey))return false;
    if(typeof a.text!=='string'||typeof b.text!=='string'||!a.text||!b.text)return false;
    return a.text.replace(/\f/g,' ')===b.text.replace(/\f/g,' ');
  }
  function cleanResponseText(response) {
    let text=String(response?.text||'').replace(/<(think|thinking|reasoning|analysis)\b[^>]*>[\s\S]*?<\/\1>/gi,'').trim();
    const leaked=[...text.matchAll(/<\/(?:think|thinking|reasoning|analysis)>/gi)].at(-1);
    if(leaked)text=text.slice(leaked.index+leaked[0].length).trim();
    return text.replace(/^(\s*#{1,6}\s+(?:\d+[.)、：:]\s*)?Statistical and Methodological)\s+App\s+appraisal\s*$/gim,'$1 Appraisal');
  }
  function validateMinerUCache(source,manifest,content,parentKey,pdfKey){
    if(!source||source.kind!=='llm-for-zotero/mineru-cache-source'||source.version!==2||source.parentItemKey!==parentKey||source.attachmentKey!==pdfKey)throw new Error('缓存来源与所选文献或 PDF 不一致');
    const total=manifest?.totalPages;
    if(!Number.isInteger(total)||total<1||total>10000||!Array.isArray(content))throw new Error('缓存页数信息无效');
    const pages=new Set(content.map(x=>x?.page_idx).filter(n=>Number.isInteger(n)&&n>=0&&n<total));
    if(!pages.size)throw new Error('缓存没有可核对的页面信息');
    const missingPages=[];for(let n=0;n<total;n++)if(!pages.has(n)&&missingPages.length<50)missingPages.push(n+1);
    return {total,pages:pages.size,missingCount:total-pages.size,missingPages};
  }
  function recoverL3TagJSON(text,pack) {
    // L3 already contains a mandatory, human-readable evidence decision. If a
    // stopped response contains every required section but omits both boundary
    // markers, recover only that allowlisted tag. Other model-suggested tags are
    // deliberately ignored and partial/ambiguous marker blocks still fail.
    const matches=[...text.matchAll(/^\s*(?:[-*]\s+)?(?:\*{1,2})?Evidence Level\s*[:：](?:\*{1,2})?\s*(?:\*{1,2})?(E[0-5])\b/gim)].map(m=>m[1]);
    const values=[...new Set(matches)].filter(v=>pack.evidenceValues.includes(v));
    return values.length===1 ? {evidence:['Evidence:'+values[0]]} : null;
  }
  function parseTagJSON(raw) {
    try { return JSON.parse(raw); } catch {}
    // One literal suffix after a string array, outside any quoted JSON value.
    // Never interpret expressions. Mixed repairs and malformed arrays fail closed.
    const suffix=/^([ \t]*"[a-z]+"[ \t]*:[ \t]*\[[^\r\n]*\])\.tag\(\)([ \t]*,?[ \t]*\r?)$/gm;
    if(raw.split('.tag()').length===2 && [...raw.matchAll(suffix)].length===1){
      try{return JSON.parse(raw.replace(suffix,'$1$2'));}catch{}
    }
    // Only repair the observed whole-line malformed key and only when the
    // resulting object parses cleanly without a competing tissue field.
    if([...raw.matchAll(/^(\s*)_tissue"(\s*:)/gm)].length===1 && !/^\s*"tissue"\s*:/m.test(raw)) {
      try{return JSON.parse(raw.replace(/^(\s*)_tissue"(\s*:)/m,'$1"tissue"$2'));}catch{}
    }
    // Normalize only paired typographic string delimiters. Never rewrite valid
    // JSON strings, infer missing syntax, or evaluate model-supplied code.
    let result='',quote=null,escaped=false;
    for(const c of raw){
      if(quote){
        if(escaped){result+=c;escaped=false;continue;}
        if(c==='\\'){result+=c;escaped=true;continue;}
        if(quote==='ascii'){result+=c;if(c==='"')quote=null;}
        else if(c==='”'||c==='"'){result+='"';quote=null;}
        else if(c==='“')throw new Error('output-tags-json');
        else result+=c;
      }else if(c==='“'){result+='"';quote='curly';}
      else if(c==='"'){result+=c;quote='ascii';}
      else if(c==='”')throw new Error('output-tags-json');
      else result+=c;
    }
    if(quote)throw new Error('output-tags-json');
    try{return JSON.parse(result);}catch{}
    throw new Error('output-tags-json');
  }
  function finalStageInstruction(stage, pack) {
    if(stage==='L2')return '严格使用以下 Markdown 二级标题，每项以 ## 开头，不得用研究对象代替标题。每节需有正文，缺乏证据时按原模板说明，禁止推测：'+pack.stages.L2.sections.join('；')+'。';
    if(stage!=='L3')return '';
    return '当前是 L3 深度阅读任务。前面的 Round 1–4 仅供内部分析，不能作为最终回复。只输出 Final Summary 的 Deep Reading Note 和末尾 Zotero JSON 标签。最终结果必须使用以下 Markdown 二级标题（每项以 ## 开头）并逐项提供正文：'+pack.stages.L3.sections.join('；')+'。不要输出 L1、L2 或任何单轮分析。';
  }
  // Promote literal whole-line contract titles only. Never infer a title
  // from prose or accept a different, duplicated or incomplete outline.
  function normalizeOutline(text,stage,pack){
    if(!['L2','L3'].includes(stage))return text;
    const parts=text.split('ZOTERO_TAGS_JSON_START');
    if(parts.length!==2||!/^[\s\S]*ZOTERO_TAGS_JSON_END\s*$/.test(parts[1]))return text;
    const body=parts[0],sections=pack.stages[stage].sections;
    if(/^ {0,3}`{3}|^ {0,3}~~~|^ *(?:#+ +)?(?:L1|Round +1)\s*[/：:—-]/im.test(body)||checkSections(body,sections))return text;
    const lines=body.split(/\r?\n/),keys=sections.map(s=>s.toLowerCase());
    let found=0;
    for(let i=0;i<lines.length;i++){
      const line=lines[i];
      if(!/^ {0,3}\S/.test(line))continue;
      const markdown=/^ {0,3}#{1,6}[ \t]+/.test(line);
      const name=line.trim().replace(/^#{1,6}[ \t]+/,'').replace(/^\*\*(.+)\*\*$/,'$1');
      // Plain field labels such as "Evidence level:" can occur inside a card.
      if(!markdown&&/[:：]$/.test(name))continue;
      const m=name.match(/^(?:(\d+)[.)、：:]\s*)?(.+?)[:：]?$/);
      if(!m)continue;
      const k=keys.indexOf(m[2].toLowerCase());
      if(k<0)continue;
      if(k!==found||m[1]&&Number(m[1])!==k+1)return text;
      lines[i]='## '+name;
      found++;
    }
    if(found!==sections.length||!checkSections(lines.join('\n'),sections))return text;
    return lines.join('\n')+'ZOTERO_TAGS_JSON_START'+parts[1];
  }
  function validate(response, stage, pack) {
    if (response.finish !== 'stop') throw new Error('output-incomplete: finish_reason must be stop');
    let text=cleanResponseText(response);
    if (!text || /<\/?(think|thinking|reasoning|analysis)\b/i.test(text)) throw new Error('output-empty-or-reasoning');
    // A specific first-round heading identifies the observed wrong-stage response.
    // Require the L3 contract to be incomplete so valid notes mentioning Round 1 remain valid.
    if(stage==='L3' && /^\s*(?:#{1,6}\s*)?(?:L1|Round\s*1)\s*[/：:—-]\s*Scientific Question\s*&\s*Study Architecture\b/i.test(text) && !checkSections(text,pack.stages.L3.sections))throw new Error('output-wrong-stage');
    const original=text;
    text=normalizeOutline(text,stage,pack);
    const normalizedHeadings=text!==original;
    const blocks = [...text.matchAll(/ZOTERO_TAGS_JSON_START\s*([\s\S]*?)\s*ZOTERO_TAGS_JSON_END/g)],markerCount=(text.match(/ZOTERO_TAGS_JSON_(START|END)/g)||[]).length;
    let parsed;
    if(blocks.length===1 && markerCount===2)parsed=parseTagJSON(blocks[0][1]);
    else if(stage==='L3' && markerCount===0 && checkSections(text,pack.stages.L3.sections))parsed=recoverL3TagJSON(text,pack);
    if(!parsed)throw new Error('output-tags-boundary');
    if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object' || Object.values(parsed).some(v => !Array.isArray(v) || v.some(t => typeof t !== 'string'))) throw new Error('output-tags-schema');
    if(blocks.length)text=text.replace(blocks[0][0],'');
    text = text.replace(/```(?:json)?\s*```/g,'').trim();
    const tags = [];
    const evidence = [...new Set(Object.values(parsed).flat().filter(t => pack.evidenceValues.some(v => t === 'Evidence:' + v)))];
    if (evidence.length > 1) throw new Error('output-conflicting-evidence');
    if (!/[\p{L}\p{N}]/u.test(text) || !checkSections(text, pack.stages[stage].sections)) throw new Error('output-missing-sections');
    tags.push(...evidence);
    if (stage === 'L1') {
      const value = text.match(/^\s*DATA_AVAILABILITY\s*[:：]\s*(\w+)\s*$/m)?.[1];
      if (!pack.dataValues.includes(value)) throw new Error('output-data-availability');
      if (!/[\p{L}\p{N}]/u.test(text.replace(/^\s*DATA_(AVAILABILITY|ACCESSION).*$/gm,''))) throw new Error('output-empty-summary');
      tags.push('Data:' + value);
    }
    return {text, tags,...(normalizedHeadings?{normalizedHeadings:true}:{})};
  }
  function records(note) {
    if (!(note.tags || []).includes('LF:Note') || (note.tags || []).includes('LF:Archive')) return [];
    const decode=v=>String(v).replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&');
    const hidden=[...String(note.html).matchAll(/\bdata-lf-record="([^"]+)"/gi)].map(m=>decode(m[1]));
    const legacy=[...visible(note.html).matchAll(/^LF_RECORD_V1 (\{[^\n]+\})\s*$/gm)].map(m=>m[1]);
    try{
      // Hidden records are authoritative when present. This also prevents a
      // visible line copied from model output from replacing task identity.
      const result=Array.isArray(note.records)?note.records:(hidden.length?hidden:legacy).map(v=>JSON.parse(v));
      if(result.some(m=>!stages.includes(m.stage)||!Number.isInteger(m.revision)||m.revision<0||typeof m.task!=='string'||!m.task||!m.parent||!m.scope))return [];
      if(new Set(result.map(m=>m.stage)).size!==result.length)return [];
      return result;
    }catch{return [];}
  }
  function marker(note) {return records(note)[0] || null;}
  const stageIdentity=v=>v.note.record ? 'lf-task:'+v.note.record.task+':'+v.note.record.revision : v.note.key;
  const dependencyMatches=(v,id)=>stageIdentity(v)===id || v.note.key===id || v.note.record?.originKey===id;
  // Old Butler summaries predate the data availability contract. Recognition
  // is read-only: it is never a source of data tags or a licence to retire a note.
  function sameHeading(heading,title){
    const norm=s=>visible(s||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
    const h=norm(heading),t=norm(title);
    if(h===t&&/^\p{Script=Han}{6,}$/u.test(t)&&/(规范|指南|共识)$/.test(t))return true;
    return h.length>=15&&(h===t||h.length>=55&&/(?:\.\.\.|…)\s*$/.test(heading)&&t.startsWith(h));
  }
  function structuredButler(note,item){
    const tags=note.tags||[];
    if(!tags.includes('AI-Generated')||tags.some(t=>['AI-Butler-Chat','LF:Archive','LF:Combined','LF:Note','AI-DeepRead'].includes(t)))return '';
    const body=visible(note.html).trim(),lines=body.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
    const first=lines.shift();
    const byline=/^📄\s*论文结构化总结笔记$/.test(first);
    const title=byline?lines.shift()?.match(/^论文标题[：:]\s*(.+)$/)?.[1]:first?.match(/^AI (?:管家|总结)\s*[-–—]\s*(.+)$/)?.[1];
    if(/thinking process|chain of thought|<\/?think>|思考过程|推理过程|^analysis:/im.test(body))return '';
    if(!title||!sameHeading(title,item.title)||/生成失败|无法生成|无法获取全文|后续追问|^error\b|\[L[123]\]|DATA_AVAILABILITY|SUMMARY\s*[:：]|ZOTERO_TAGS_JSON/im.test(body))return '';
    if(!byline&&!/^AI 总结/.test(body)&&!note.html.includes('AI_BUTLER_LLM_BLOCK_BEGIN::v1::llm-summary-')&&
       !(lines.some(l=>/^AI 来源/.test(l))&&/论文结构化总结笔记/.test(body)))return '';
    const text=lines.filter(l=>!/^AI 来源/.test(l)).join('\n');
    if(lines.length<7)return '';
    // Older review and guideline templates have lists instead of experiment sections.
    const sections=(note.html.match(/<h[1-6]\b/gi)||[]).length,bullets=(note.html.match(/<li\b/gi)||[]).length;
    if(sections>=5&&bullets>=3&&(text.match(/\p{Script=Han}/gu)||[]).length>=230&&
       lines.filter(l=>(l.match(/\p{Script=Han}/gu)||[]).length>=18).length>=4&&
       /论文.{0,8}(?:总结|概览)|核心(?:内容)?(?:摘要|概括|概览|概述)|这篇(?:论文|综述|文章|专家共识)|本文|本研究/.test(text.slice(0,550)))return text;
    if(text.replace(/[^\p{L}\p{N}]/gu,'').length<500)return '';
    const signals=[/研究背景|动机|现状|挑战|知识空白/,/研究方法|技术路线|研究设计|实验设计|数据来源|研究策略/,/结果|发现|关键证据|主要结论/,/结论|创新|贡献|意义|启示/,/局限|不足|展望|未来/];
    if(signals.filter(re=>re.test(text)).length<3||!signals[2].test(text))return '';
    if(!/论文.{0,6}(?:总结|概括|摘要)|核心(?:内容)?(?:摘要|概括|概述)|本文|本研究|这篇(?:论文|综述)|该研究/.test(text.slice(0,450)))return '';
    return text;
  }
  function historicalSummaries(note,item) {
    const tags=note.tags||[],text=visible(note.html);
    if(tags.includes('LF:Archive')||tags.includes('AI-Butler-Chat'))return [];
    const structured=structuredButler(note,item);
    if(structured)return [structured];
    // Some early Butler summaries have no SUMMARY: line. Match the
    // autogenerated title and a complete structured Chinese abstract.
    if(tags.includes('AI-Generated')&&tags.includes('AI-Summary')&&!tags.includes('LF:Note')&&!tags.includes('LF:Combined')){
      const first=text.trim().split(/\r?\n/,1)[0].match(/^AI 总结\s*[-–—]\s*(.+)$/);
      const compact=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
      const title=compact(first?.[1]),full=compact(item.title);
      if(title.length>=24&&(title===full||title.length>=60&&/(?:\.\.\.|…)\s*$/.test(first[1])&&full.startsWith(title))){
        const summary=text.match(/^\s*核心内容概括[：:]\s*([^\r\n]+)/m)?.[1]?.trim();
        if(summary&&compact(summary).length>=80&&!/生成失败|无法生成|^error\b/i.test(summary)&&
           /论文总结笔记[：:][\s\S]+核心内容概括[：:][\s\S]+一、\s*研究背景[\s\S]+二、\s*研究方法[\s\S]+三、\s*(?:关键|主要)实验结果[\s\S]+四、\s*论文[\s\S]+五、\s*局限性[\s\S]+\S/.test(text))return [summary];
      }
    }
    if(tags.includes('LF:Note')||tags.includes('LF:Combined')){
      const rs=records(note);
      if(!tags.includes('LF:Combined')||!tags.includes('LF:Note')||!item.tags.includes('AI:L1')||
         !rs.length||rs.some(r=>r.parent!==item.key||r.scope!==item.scope||r.stage==='L1'))return [];
    }else if(!tags.some(t=>['AI-Generated','AI-Summary'].includes(t))||
             !/^\s*AI 管家\s*[-–—]/m.test(text)||
             !(/AI_BUTLER_LLM_BLOCK_BEGIN::v1::llm-summary-/.test(note.html)||item.tags.includes('AI:L1')))return [];
    return [...new Set([...text.matchAll(/^[ \t]*SUMMARY[ \t]*[:：][ \t]*([^\r\n]+)/gim)]
      .map(m=>m[1].trim()).filter(s=>s.replace(/[^\p{L}\p{N}]/gu,'').length>=24 &&
        !/^(?:error\b|failed\b|错误|生成失败|无法生成|DATA_AVAILABILITY|ZOTERO_TAGS_JSON)/i.test(s)))];
  }
  const protectedSummary=(note,item,pack)=>historicalSummaries(note,item).length>0&&!legacyStages(note,pack).includes('L1');
  function inspect(item, pack, history = []) {
    const result = {};
    const notes = (item.notes || []).filter(n=>!(n.tags||[]).includes('LF:Archive'));
    const legacy = new Map(notes.map(n => [n.key,legacyStages(n,pack)]));
    const historical=new Map(notes.map(n=>[n.key,legacy.get(n.key).includes('L1')?[]:historicalSummaries(n,item)]));
    const unknown = notes.some(n => !marker(n) && (/\[L[123]\]|AI_BUTLER|DATA_AVAILABILITY/.test(visible(n.html)) || (n.tags || []).some(t => ['LF:Note','AI-Generated','AI-Summary','AI-DeepRead','AI-Butler-Chat','Literature Flow'].includes(t))) && !legacy.get(n.key).length && !historical.get(n.key).length);
    for (const stage of stages) {
      // A valid L2 block does not prove that an older summary/L3 block is absent.
      // Keep partial mixed Notes under review instead of regenerating their contents.
      const partial = notes.some(n => !marker(n) && !legacy.get(n.key).includes(stage) && (
        visible(n.html).includes('['+stage+']') ||
        stage === 'L1' && (n.tags || []).some(t => ['AI-Generated','AI-Summary'].includes(t))
      ));
      const found = notes.map(n => ({...n, record:records(n).find(r=>r.stage===stage)})).filter(n => n.record ? n.record.stage === stage && n.record.parent === item.key && n.record.scope === item.scope : legacy.get(n.key).includes(stage) || stage==='L1' && historical.get(n.key).length);
      let active = found.filter(n => !found.some(other=>other.key!==n.key&&(other.record?.previous||[]).includes(n.key)));
      // A local L1 reading choice never hides a second L2/L3 or edits a source.
      if(stage==='L1'&&active.length>1&&item.l1Choice&&active.some(n=>n.key===item.l1Choice))
        active=active.filter(n=>n.key===item.l1Choice);
      const known = history.filter(t => t.parent === item.key && t.scope === item.scope && t.stage === stage && t.status === 'completed');
      const deleted = !active.length && known.some(t => t.noteKey && !notes.some(n => n.key === t.noteKey));
      result[stage] = active.length > 1 ? {state:'conflict',notes:active} : active.length === 1 ? {state:'complete', note:active[0], shared:!active[0].record} : {state:deleted ? 'deleted' : unknown || partial || item.tags.includes('AI:' + stage) ? 'review' : 'missing'};
      if(stage==='L1'&&active.length===1&&historical.get(active[0].key).length){
        result.L1.historical=true;
        result.L1.versions=historical.get(active[0].key).length;
      }
    }
    return result;
  }
  function legacyStages(note, pack) {
    const text = visible(note.html);
    if ((note.tags || []).includes('LF:Note')) return [];
    const levels = [];
    const markers = [...text.matchAll(/^\s*(?:FINAL SUMMARY\s*[:：]\s*)?\[(L2|L3)\]\s*(?:Evidence\s*Card|Deep\s*Reading).*$/gim)];
    for (let i=0; i<markers.length; i++) {
      const stage=markers[i][1].toUpperCase();
      const section=text.slice(markers[i].index,markers[i+1]?.index ?? text.length);
      if(checkSections(section,pack.stages[stage].sections,false))levels.push(stage);
    }
    // Some legacy Butler Notes append several levels into the same child Note.
    // Validate each actual block; L3 alone must never imply L1 or L2.
    const tagged=(note.tags || []).some(t=>['AI-Generated','AI-Summary'].includes(t));
    // AI Butler can append independently generated blocks in any order. Inspect
    // each block so an L1 summary appended after an L2 card is still recognized.
    const blocks=[...String(note.html).matchAll(/<!--\s*AI_BUTLER_LLM_BLOCK_BEGIN[^>]*-->([\s\S]*?)<!--\s*AI_BUTLER_LLM_BLOCK_END[^>]*-->/gi)].map(m=>visible(m[1]));
    const l1Candidates=blocks.length ? blocks.filter(v=>!/^\s*\[(?:L2|L3)\]\s*(?:Evidence\s*Card|Deep\s*Reading)/im.test(v)) : [text.slice(0,markers[0]?.index ?? text.length)];
    if(tagged && l1Candidates.some(v=>{
      const data=v.match(/^\s*DATA_AVAILABILITY\s*[:：]\s*(\w+)\s*$/m);
      return data && pack.dataValues.includes(data[1]) && /[\p{L}\p{N}]/u.test(v.replace(/^.*DATA_(AVAILABILITY|ACCESSION).*$/gm,''));
    }))levels.push('L1');
    return [...new Set(levels)];
  }
  function legacyStage(note,pack){return ['L3','L2','L1'].find(s=>legacyStages(note,pack).includes(s)) || null;}
  const markdownFactory=typeof markdownit!=='undefined' ? markdownit : typeof require==='function' ? require('./lib/markdown-it.min.js') : null;
  const markdown=markdownFactory({html:false,breaks:true,linkify:false,typographer:false});
  markdown.validateLink=url=>/^(https?:\/\/|mailto:)/i.test(url);
  markdown.renderer.rules.image=(tokens,i)=>escape('[图像：'+tokens[i].content+']');
  markdown.core.ruler.push('lf_heading_depth',state=>{
    const levels=state.tokens.filter(t=>t.type==='heading_open').map(t=>Number(t.tag.slice(1))),base=Math.min(...levels);
    for(const t of state.tokens)if(/^heading_(open|close)$/.test(t.type))t.tag='h'+Math.min(6,4+Number(t.tag.slice(1))-base);
  });
  function markdownHTML(text){return markdown.render(String(text).replace(/LF_RECORD_V1/g,'LF_QUOTED_RECORD_V1'));}
  function renderBody(text){return markdownHTML(text);}
  // The zero-width character keeps Zotero from discarding an otherwise empty
  // metadata span while remaining invisible in the Note and Butler preview.
  const recordHTML=record=>'<span data-lf-record="'+escape(JSON.stringify(record))+'">\u200b</span>';
  function render(text, record, title) {
    return '<div><h3>[Literature Flow] '+record.stage+' · '+escape(title)+'</h3>'+renderBody(text,record)+recordHTML(record)+'</div>';
  }
  // Manual decisions are event driven. A clock tick or a restart is not consent.
  const decision=reason=>/^(?:waiting-(?:reading-only|reading-review|main-pdf-selection|fulltext-too-long)|review-(?!pdf-repair-))/.test(reason||'');
  function emptySlots(text,sections,gaps){
    const names=sections.map(sectionName),lines=text.split('\n');
    for(const gap of gaps){
      const n=sections.indexOf(gap);
      const candidates=lines.flatMap((line,i)=>{
        const match=line.match(/^##[ \t]+(.+)$/);
        if(!match)return [];
        const name=sectionName(match[1]),num=match[1].match(/^(\d+)[.)、：:]/);
        return name===names[n]||num&&Number(num[1])===n+1&&!names.includes(name)?[i]:[];
      });
      if(candidates.length!==1)continue;
      const i=candidates[0];
      let j=i+1;while(j<lines.length&&!lines[j].trim())j++;
      const next=lines[j]?.match(/^##[ \t]+(.+)$/);
      if(n===names.length-1?j===lines.length||lines[j]==='ZOTERO_TAGS_JSON_START':
          next&&sectionName(next[1])===names[n+1]){
        const prev=lines.slice(0,i).filter(l=>/^##[ \t]+/.test(l)).at(-1);
        if(n===0?!prev:prev&&sectionName(prev.slice(2))===names[n-1])lines[i]='';
      }
    }
    return lines.join('\n');
  }
  function patchable(response,stage,pack){
    if(!['L2','L3'].includes(stage)||response?.finish!=='stop')return [];
    const text=cleanResponseText(response);
    const section=pack.stages[stage].sections;
    const body=text.split('ZOTERO_TAGS_JSON_START')[0];
    const gaps=missingSections(body,section);
    if(!gaps.length||gaps.length>3||gaps.length>=section.length/2)return [];
    // Require intact tags and an ordered outline before any extra inference.
    if(!/ZOTERO_TAGS_JSON_END\s*$/.test(text))return [];
    // Strip only an empty, unambiguous section slot. Never delete prose.
    try{validate(response,stage,pack);return [];}catch(e){if(e.message!=='output-missing-sections')return [];}
    if(/^ {0,3}`{3}|^ {0,3}~~~|<\/?(?:think|analysis|reasoning)\b/im.test(body))return [];
    const clean=emptySlots(body,section,gaps);
    const missingNames=new Set(gaps.map(sectionName));
    if(clean.split('\n').some(line=>missingNames.has(sectionName(line))))return [];
    if([...clean.matchAll(/^##[ \t]+(\d+)[.)、：:]\s*(.+)$/gm)].some(m=>
      gaps.includes(section[Number(m[1])-1])&&!section.map(sectionName).includes(sectionName(m[2]))))return [];
    const headings=[...clean.matchAll(/^#{1,6}[ \t]+(.+)$/gm)].map(m=>sectionName(m[1]));
    const names=section.map(sectionName);
    const sequence=headings.filter(h=>names.includes(h));
    if(sequence.join('|')!==names.filter(n=>!gaps.some(g=>sectionName(g)===n)).join('|'))return [];
    return gaps;
  }
  function fillSections(response,stage,pack,fragment){
    const gaps=patchable(response,stage,pack);
    const lines=cleanResponseText(fragment).split(/\r?\n/),parts=new Map();
    let key;
    if(!gaps.length||fragment.finish!=='stop'||/<\/?(?:think|analysis|reasoning)\b/i.test(fragment.text)||/ZOTERO_TAGS_JSON|LF_RECORD|<\/?(?:think|analysis|reasoning)|```/i.test(lines.join('\n')))throw Error('output-invalid-patch');
    for(const line of lines){
      const heading=line.match(/^## (.+)$/);
      if(heading){
        key=heading[1].trim();
        if(!gaps.includes(key)||parts.has(key))throw Error('output-invalid-patch');
        parts.set(key,[]);
      }else if(/^\s*#/.test(line)||!key)throw Error('output-invalid-patch');
      else parts.get(key).push(line);
    }
    const names=pack.stages[stage].sections;
    let text=emptySlots(cleanResponseText(response),names,gaps);
    for(const name of gaps){
      const body=parts.get(name)?.join('\n').trim();
      if(!body||!/[\p{L}\p{N}]/u.test(body))throw Error('output-invalid-patch');
      const later=names.slice(names.indexOf(name)+1).map(sectionName);
      const pos=[...text.matchAll(/^#{1,6}\s+(.+)$/gm)].find(m=>later.includes(sectionName(m[1])))?.index??text.indexOf('ZOTERO_TAGS_JSON_START');
      if(pos<0)throw Error('output-invalid-patch');
      text=text.slice(0,pos)+'\n## '+name+'\n'+body+'\n\n'+text.slice(pos);
    }
    const result={...response,text};
    validate(result,stage,pack);
    return result;
  }
  function repeatedStage(a,b){
    const body=s=>String(s).normalize('NFKC').toLowerCase().replace(/^\s*(?:#|DATA_).*$/gm,'').replace(/[^\p{L}\p{N}]/gu,'');
    const x=body(a),y=body(b);
    if(Math.min(x.length,y.length)<240||Math.min(x.length,y.length)<0.72*Math.max(x.length,y.length))return false;
    const grams=s=>new Set(Array.from({length:s.length-15},(_,i)=>s.slice(i,i+16)));
    const A=grams(x),B=grams(y);
    if(Math.min(A.size,B.size)<100)return false;
    let same=0;
    for(const g of A)if(B.has(g))same++;
    return same>=0.90*Math.max(A.size,B.size);
  }
  const retryReview=t=>t.status==='waiting'&&['review-source-changed','review-interrupted-request','review-saved-response-missing'].includes(t.reason);
  // The local OpenAI-compatible gateway sends one JSON object per SSE event.
  // Only expose the final answer. Never commit a prefix or a reasoning delta.
  function chatStream(raw,report={}){
    report.frames=0;report.contentFrames=0;report.done=false;
    let model,usage,id,finish,done=false;
    const parts=[];
    const check=ok=>{if(!ok)throw Error('output-invalid-stream');};
    for(const line of raw.split(/\r?\n/)){
      if(!line.trim()||line.startsWith(':'))continue;
      check(!done&&line.startsWith('data:'));
      const value=line.slice(5).trim();
      if(value==='[DONE]'){done=true;continue;}
      let frame;
      try{frame=JSON.parse(value);}catch{throw Error('output-invalid-stream');}
      check(!frame?.error&&Array.isArray(frame?.choices)&&frame.choices.length<=1);
      report.frames++;
      if(frame.id){check(!id||id===frame.id);id=frame.id;}
      if(frame.model){check(!model||model===frame.model);model=frame.model;}
      if(frame.usage)usage=frame.usage;
      const c=frame.choices[0];
      if(!frame.choices.length){check(!!frame.usage);continue;}
      check(!finish&&c?.index===0&&!c.delta?.tool_calls&&!c.delta?.function_call);
      const text=c.delta?.content;
      if(text!=null){check(typeof text==='string');if(text)report.contentFrames++;parts.push(text);}
      if(c.finish_reason!=null){check(typeof c.finish_reason==='string');finish=c.finish_reason;}
    }
    if(!done||!finish)throw Error('network-stream-interrupted');
    report.done=true;
    return {model,usage,choices:[{message:{content:parts.join('')},finish_reason:finish}]};
  }
  const transient=code=>/^(network-[a-z-]+|http-(408|429|5\d\d))$/.test(code);
  const effortLevels=['low','medium','xhigh'];
  const defaultEfforts=Object.freeze({L1:'medium',L2:'medium',L3:'xhigh',patch:'medium'});
  function cleanEfforts(values){
    return Object.fromEntries(Object.entries(defaultEfforts).map(([k,v])=>[k,effortLevels.includes(values?.[k])?values[k]:v]));
  }
  function slowFailure(call){
    return !!call&&transient(call.result)&&(call.ms>=600000||['network-timeout','http-408','http-504'].includes(call.result));
  }
  function nextEffort(base,last){
    if(!effortLevels.includes(base)||last?.reason==='section-patch'||!transient(last?.result))return base;
    // Keep an already reduced effort across short connection failures.
    const prior=effortLevels.includes(last.effort)?last.effort:base;
    return effortLevels[Math.min(effortLevels.indexOf(base),Math.max(0,effortLevels.indexOf(prior)-Number(slowFailure(last))))];
  }
  // Compare literal series IDs only. Neither missing text nor an OCR
  // mismatch is proof of an error, so do not silently substitute any ID.
  function seriesReview(source,answer){
    const missing=[],citations=[];
    if(source&&answer){
      // Preserve true Unicode superscript boundaries before compatibility folding.
      const ids=s=>new Set(Array.from(s.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/gu,' ').normalize('NFKC')
        .matchAll(/(?<![A-Za-z0-9])GSE\s*([0-9]{1,10})(?![A-Za-z0-9])/gi),m=>'GSE'+m[1]));
      const known=ids(source);
      // A word glued to the left of a series ID is not a new accession.
      for(const m of source.matchAll(/\b(?:cohort|dataset|series|for|from|accession)(GSE\d{4,10})(?![a-z0-9])/ig))known.add(m[1].toUpperCase());
      for(const id of ids(answer)){
        if(known.has(id))continue;
        // A flattened reference number cannot be inferred reliably. Keep a
        // distinct review hint, never replace the identifier in the note.
        const fused=id.length>=8&&[...known].some(k=>k.startsWith(id)&&/^[1-9]\d{0,2}$/.test(k.slice(id.length)));
        (fused?citations:missing).push(id);
      }
    }
    return {missing:missing.slice(0,10),citations:citations.slice(0,10)};
  }
  function unmatchedSeries(source,answer){
    const {missing,citations}=seriesReview(source,answer);
    return missing.concat(citations).slice(0,10);
  }
  // A different prefix with the same numeric literal deserves review.
  // Avoid assuming a conversion or choosing which unit is correct.
  function changedUnits(source,answer){
    if(!source||!answer)return [];
    function values(s){
      const pairs=new Map();
      const re=/(?<![\d.,])([0-9]+(?:\.[0-9]+)?)\s*(mg|μg|ug|ng|pg)\s*\/\s*(ml|l)(?![a-z])/gi;
      for(const [,value,unit,volume] of s.normalize('NFKC').matchAll(re)){
        const key=value+' /'+volume.toLowerCase();
        if(!pairs.has(key))pairs.set(key,new Set());
        pairs.get(key).add(unit.toLowerCase().replace('ug','μg'));
      }
      return pairs;
    }
    const original=values(source),warnings=[];
    for(const [key,units] of values(answer)){
      const before=original.get(key);
      if(!before||before.size!==1)continue;
      const [n,den]=key.split(' ');
      for(const u of units)if(!before.has(u))warnings.push(n+' '+u+den+'（输入 '+n+' '+[...before][0]+den+'）');
    }
    return warnings.slice(0,10);
  }
  function totalTokens(usage){
    const count=n=>Number.isSafeInteger(n)&&n>=0;
    if(count(usage?.total_tokens))return usage.total_tokens;
    if(count(usage?.prompt_tokens)&&count(usage.completion_tokens)&&count(usage.prompt_tokens+usage.completion_tokens))
      return usage.prompt_tokens+usage.completion_tokens;
  }
  class Engine {
    constructor(port, pack, state) {
      this.p = port; this.pack = pack; this.state = state || {schema:1,role:'reader-standby',paused:true,auto:false,baseline:{},tasks:[],enabledAt:null};
      this.state.firstSeenAt ||= {};
      this.state.reviveCancelledOnPDF ??= false;
      this.state.service ||= {failures:0,until:0};
      this.busy = false; this.chain = Promise.resolve(); this.alive = true;
    }
    serial(fn) { const next = this.chain.then(fn); this.chain = next.catch(() => {}); return next; }
    save() {
      for(const t of this.state.tasks){
        if(t.archived&&!['completed','cancelled','failed'].includes(t.status))t.archived=false;
        const last=t.history?.at(-1);
        if(last && last.status===t.status && last.reason===(t.reason||'') && last.generation===t.generation)continue;
        (t.history ||= []).push({at:this.p.now(),status:t.status,reason:t.reason||'',generation:t.generation});
        if(t.history.length>80)t.history.shift();
      }
      return this.p.save(this.state);
    }
    canRun() { return this.alive && this.state.role === 'executor' && !this.state.paused; }
    async controls(changes) {
      return this.serial(async () => {
        const wasRunnable=this.canRun();
        Object.assign(this.state,changes);
        if (!this.canRun()) {
          for (const t of this.state.tasks) if (['queued','running','ready_to_commit'].includes(t.status)) {
            if(!t.cachedOnly&&!t.response){
              if(t.status==='running'&&!this.alive){t.reason='review-interrupted-request';t.status='waiting';t.cachedOnly=true;continue;}
              t.generation++;
            }
            t.status='waiting';t.reason='paused';
          }
        } else if(!wasRunnable) {
          for(const t of this.state.tasks) if(t.status==='waiting' && t.reason==='paused') {t.status='queued';t.reason='';t.nextAt=0;}
        }
        await this.save();
      });
    }
    async baseline(items) {
      return this.serial(async () => {
        this.state.enabledAt = this.p.now();
        this.state.baseline = Object.fromEntries(items.map(i => [i.scope+'/'+i.key, rating(i.extra,i.tags,this.state.tagAdapter)]));
        await this.save();
      });
    }
    async observe(item) {
      return this.serial(async () => {
        if (!this.canRun() || !this.state.auto || !this.state.enabledAt || !item.writable || item.deleted) return;
        const identity=item.scope+'/'+item.key;
        if(!this.state.baseline[identity])this.state.firstSeenAt[identity]??=this.p.now();
        if(item.autoExcluded){
          for(const t of this.state.tasks)if(t.parent===item.key&&t.scope===item.scope&&t.mode==='automatic'&&!['completed','cancelled','failed'].includes(t.status)){t.generation++;t.status='cancelled';t.reason='automation-excluded';delete t.response;}
          await this.save();return;
        }
        const k=item.scope+'/'+item.key, r=rating(item.extra,item.tags,this.state.tagAdapter), old=this.state.baseline[k];
        this.state.baseline[k]=r;
        const changed=old && (old.value !== r.value || old.status !== r.status);
        // The initial baseline already contains every item present when automation
        // is enabled.  A later item absent from that baseline is new to this
        // executor even when Zotero sync preserves an older dateAdded value from
        // the source device.
        const newItem=!old,resumeExcluded=this.state.tasks.some(t=>t.parent===item.key&&t.scope===item.scope&&t.mode==='automatic'&&t.status==='cancelled'&&t.reason==='automation-excluded');
        if (changed || newItem || resumeExcluded) await this._plan(item,target(r),'automatic',false, true);
      });
    }
    wakeReading(key){
      for(const t of this.state.tasks)if(t.scope+'/'+t.parent===key&&t.status==='waiting'&&
          /^(waiting-(reading-only|reading-review|main-pdf-selection|prerequisite)|review-(auxiliary|pdf-binding-missing|prerequisite))$/.test(t.reason)){
        t.nextAt=0;t.lastCheckedAt=0;t.reason='waiting-source-update';
      }
    }
    audit(item) {
      const key=item.scope+'/'+item.key, firstSeen=this.state.firstSeenAt[key];
      const level=target(rating(item.extra,item.tags,this.state.tagAdapter));
      const tasks=this.state.tasks.filter(t=>t.scope===item.scope&&t.parent===item.key);
      const found=inspect(item,this.pack,tasks),missing=[],issues=[];
      const recent=firstSeen!=null && firstSeen>=this.state.enabledAt && firstSeen>=this.p.now()-30*86400000;
      if(!item.writable||item.deleted||item.autoExcluded)issues.push('excluded');
      if(this.state.readingCopies?.[key]?.analysis==='hold')issues.push('仅读保护');
      if(!level)issues.push('rating');
      for(const stage of stages.slice(0,level)){
        const state=found[stage].state;
        if(state==='complete')continue;
        const entries=tasks.filter(t=>t.stage===stage);
        if(state!=='missing')issues.push(stage+' '+state);
        else if(entries.some(t=>t.status==='cancelled'&&t.reason==='user'))issues.push(stage+' cancelled');
        else if(entries.some(t=>t.status==='failed'))issues.push(stage+' failed');
        else if(entries.some(t=>!['completed','cancelled'].includes(t.status)))continue;
        else if(entries.length)issues.push(stage+' review');
        else missing.push(stage);
      }
      const eligible=!!(recent && this.state.enabledAt && this.state.baseline[key] && missing.length && !issues.length);
      const reason=found.L1.state==='review'
        ? !(item.notes||[]).length?'仅有标签，未找到笔记'
          : found.L2.state==='complete'||found.L3.state==='complete'?'存在高阶笔记，未找到明确的 L1 摘要':'摘要格式不完整'
        : found.L1.state==='conflict'?'多份 L1 笔记，请核对原文':issues.some(i=>i.endsWith(' review'))?'章节不完整或有其他 AI 笔记，请核对':'';
      return {id:item.id,key,firstSeen,level,missing,issues,eligible,title:item.title||item.key,
        backupCandidate:found.L1.state==='review',historical:!!found.L1.historical,versions:found.L1.versions||0,reason};
    }
    async fillAudit(rows) {
      return this.serial(async()=>{
        let count=0;
        for(const row of rows){
          if(!this.canRun()||!this.state.auto)break;
          const item=await this.p.get(row.id);
          if(!item)continue;
          const current=this.audit(item);
          if(!current.eligible||current.key!==row.key||current.level!==row.level||
             current.missing.some(stage=>!row.missing.includes(stage)))continue;
          const before=this.state.tasks.length;
          await this._plan(item,current.level,'automatic',false,false,true);
          count+=this.state.tasks.length-before;
        }
        return count;
      });
    }
    async plan(item, level, mode='manual', regenerate=false) {
      return this.serial(() => this._plan(item,level,mode,regenerate,true));
    }
    async observePDF(item,pdfKey) {
      return this.serial(async()=>{
        if(!this.canRun()||!this.state.auto||!this.state.enabledAt||!this.state.pdfSeen||this.state.resumePDF===false)return false;
        const key=item.scope+'/'+item.key+'/'+pdfKey;if(this.state.pdfSeen[key])return false;
        this.state.pdfSeen[key]=true;
        if(!item.writable||item.deleted||item.autoExcluded){await this.save();return false;}
        const r=rating(item.extra,item.tags,this.state.tagAdapter),found=inspect(item,this.pack,this.state.tasks);
        if(!target(r)||found.L1.state!=='missing'){await this.save();return false;}
        let existing=this.state.tasks.find(t=>t.scope===item.scope&&t.parent===item.key&&t.stage==='L1'&&t.revision===0);
        if(existing?.status==='cancelled'&&existing.reason==='user'&&this.state.reviveCancelledOnPDF!==false){
          existing.archived=false;existing.status='queued';existing.reason='pdf-added';existing.mode='automatic';existing.generation++;existing.attempts=0;existing.nextAt=0;delete existing.response;delete existing.cachedOnly;
          await this._plan(item,target(r),'automatic',false,false);
        }else if(existing?.status==='waiting'&&/^waiting-/.test(existing.reason||'')){existing.nextAt=0;existing.lastCheckedAt=0;if(existing.reason==='waiting-pdf'){existing.status='queued';existing.reason='pdf-added-recheck';}}
        else if(!existing)await this._plan(item,target(r),'automatic',false,false);
        await this.save();return true;
      });
    }
    async _plan(item, level, mode, regenerate, revive, gapsOnly=false, backfill=null) {
      if (!this.canRun() || !item.writable || item.deleted) return;
      if(this.state.tasks.some(t=>t.scope===item.scope&&t.parent===item.key&&t.backfill?.reviewed&&!['completed','cancelled'].includes(t.status)))return;
      const found=inspect(item,this.pack,this.state.tasks);
      if (mode === 'automatic' && !gapsOnly) for (const t of this.state.tasks) {
        if (t.parent===item.key && t.scope===item.scope && t.mode==='automatic' && stages.indexOf(t.stage)+1>level && !['completed','cancelled','failed'].includes(t.status)) {t.generation++;t.status='cancelled';t.reason='rating-lowered';}
      }
      for (let n=1;n<=level;n++) {
        const stage=stages[n-1], old=found[stage];
        const force=regenerate && n===level;
        if (old.state==='complete' && !force) continue;
        // A review/conflict/deleted prerequisite cannot safely support a later
        // stage. Stop planning downstream work instead of creating a task that
        // will wait forever with an ambiguous prerequisite message.
        if (!['complete','missing','deleted'].includes(old.state) || old.state==='deleted' && !force) break;
        let revision=0;
        const same=this.state.tasks.filter(t=>t.scope===item.scope && t.parent===item.key && t.stage===stage);
        if (force) revision=1+Math.max(0,...same.map(t=>t.revision),old.note?.record?.revision||0);
        const logical=[item.scope,item.key,stage,revision].join('/');
        let t=this.state.tasks.find(t=>t.logical===logical);
        if(gapsOnly&&same.length)continue;
        // When automatic restoration is disabled, an explicit cancellation
        // remains authoritative across rating/exclusion changes as well as
        // PDF events. Do not queue downstream stages behind that task.
        if(mode==='automatic'&&this.state.reviveCancelledOnPDF===false&&t?.status==='cancelled'&&t.reason==='user')break;
        if (!t) {
          t={id:this.p.uuid(),logical,scope:item.scope,parent:item.key,itemID:item.id,stage,revision,mode,previous:force && old.note ? [old.note.key] : [],status:'queued',generation:0,attempts:0,contract:this.pack.id};
          if(backfill)t.backfill=backfill;
          this.state.tasks.push(t);
        } else if (t.status==='failed' && (mode==='automatic'||t.response)) break;
        else if (revive && ['failed','cancelled'].includes(t.status)) {t.archived=false;t.status='queued';t.reason='explicit-retry';t.generation++;t.attempts=0;t.nextAt=0;t.mode=mode;delete t.response;delete t.cachedOnly;delete t.wrongStageRetries;}
        if (mode==='manual' && t.mode==='automatic' && !['completed','cancelled'].includes(t.status)) t.mode='manual';
      }
      await this.save();
    }
    async cancel(items) {
      return this.serial(async()=>{
        const keys=new Set(items.map(i=>i.scope+'/'+i.key));
        for(const t of this.state.tasks) if(keys.has(t.scope+'/'+t.parent) && t.status!=='completed') {t.status='cancelled';t.reason='user';t.generation++;}
        await this.save();
      });
    }
    async archive(ids, archived, expected) {
      return this.serial(async()=>{
        if(this.state.role!=='executor')throw new Error('请在执行端管理历史记录');
        const selected=new Set(ids);let count=0;
        for(const t of this.state.tasks){
          if(!selected.has(t.id)||!['completed','cancelled','failed'].includes(t.status)||!!t.archived===archived)continue;
          if(expected&&!expected.some(r=>r.id===t.id&&r.generation===t.generation&&r.state===t.status&&r.reason===t.reason&&r.archived===!!t.archived))continue;
          t.archived=archived;
          if(!archived)t.keepVisibleGeneration=t.generation;
          count++;
        }
        if(count)await this.save();
        return count;
      });
    }
    async taskAction(ids, action, expected) {
      if (!['cancel','retry','revalidate','refresh'].includes(action)) throw new Error('无效的任务操作');
      return this.serial(async()=>{
        if(['retry','revalidate','refresh'].includes(action) && !this.canRun())throw new Error('恢复执行队列后才能重试');
        const selected=new Set(ids);let count=0;
        for(const t of this.state.tasks){
          if(!selected.has(t.id))continue;
          if(expected&&!expected.some(r=>r.id===t.id&&r.generation===t.generation&&r.state===t.status&&r.reason===t.reason&&r.archived===!!t.archived))continue;
          if(action==='cancel' && !['completed','cancelled'].includes(t.status)){
            t.status='cancelled';t.reason='user';t.generation++;count++;
          }else if(action==='refresh' && t.status==='waiting' && /^(waiting-|review-pdf-repair-)/.test(t.reason||'')){
            if(t.reason==='waiting-reading-only'||t.pdfRetryAt>this.p.now())continue;
            if(decision(t.reason))t.reason='waiting-source-update';
            delete t.holdForPDF;t.nextAt=0;t.lastCheckedAt=0;count++;
          }else if(action==='revalidate' && (t.status==='failed'&&/^output-/.test(t.reason||'')||t.status==='waiting'&&t.reason==='review-source-changed') && t.response){
            t.status='queued';t.reason='checking-saved-response';t.cachedOnly=true;t.nextAt=0;count++;
          }else if(action==='retry' && (t.status==='failed'||retryReview(t))){
            t.status='queued';t.reason='explicit-retry';t.generation++;t.attempts=0;t.nextAt=0;delete t.response;delete t.cachedOnly;delete t.wrongStageRetries;count++;
          }
        }
        await this.save();return count;
      });
    }
    valid(t,item,generation) {
      return this.canRun() && t.generation===generation && !['cancelled','completed','failed'].includes(t.status) && item && !item.deleted && item.writable && item.key===t.parent && item.scope===t.scope && (t.mode==='manual' || !item.autoExcluded && target(rating(item.extra,item.tags,this.state.tagAdapter))>=stages.indexOf(t.stage)+1);
    }
    async serviceReady() {
      const gate=this.state.service;
      if(!gate.until)return true;
      if(this.p.now()<gate.until)return false;
      // A single worker probes the model list once per cooldown. Endpoints
      // without a listing API get one normal request as the half-open test.
      try{
        if(this.p.probe)await this.p.probe();
      }catch(e){
        if(!/^http-(404|405|501)$/.test(e.message)){
          gate.until=this.p.now()+120000;await this.save();return false;
        }
      }
      gate.until=0;await this.save();return this.canRun();
    }
    async validateSaved(t,envelope){
      const output=validate(envelope.response,t.stage,this.pack);
      for(const id of envelope.dependencies||[]){
        const prev=this.state.tasks.find(x=>x.scope===t.scope&&x.parent===t.parent&&x.status==='completed'&&
          x.stage!==t.stage&&x.response&&'lf-task:'+x.id+':'+x.revision===id);
        if(!prev)continue;
        const source=await this.p.readResponse(prev.response);
        if(source?.response&&repeatedStage(output.text,cleanResponseText(source.response).split('ZOTERO_TAGS_JSON_START')[0]))
          throw Error('output-repeated-stage');
      }
      return output;
    }
    async step() {
      if (this.busy || !this.canRun()) return false;
      this.busy=true;
      let t, generation,emptyReply=false,fresh=false;
      try {
        const parked=new Set(this.state.tasks.filter(t=>t.status==='waiting'&&decision(t.reason))
          .map(t=>t.scope+'/'+t.parent+'/'+t.stage));
        const due=t=>!(t.status==='waiting'&&(decision(t.reason)||t.reason==='waiting-prerequisite'&&
          stages.slice(0,stages.indexOf(t.stage)).some(stage=>parked.has(t.scope+'/'+t.parent+'/'+stage))))&&!(t.mode==='automatic'&&this.state.resumePDF===false&&t.holdForPDF)&&!['review-interrupted-request','review-saved-response-missing'].includes(t.reason)&&['queued','running','waiting','ready_to_commit'].includes(t.status) && (!t.nextAt || t.nextAt<=this.p.now());
        const candidates=this.state.tasks.filter(t=>due(t)&&(t.cachedOnly||t.response||!(this.state.service.until>this.p.now())));
        // Pick the least recently checked task so a short retry interval cannot
        // keep the head of a large waiting queue from ever reaching later work.
        t=candidates.find(t=>t.cachedOnly&&t.status==='queued') || candidates.reduce((old,current)=>!old || (current.lastCheckedAt||0)<(old.lastCheckedAt||0)?current:old,null);
        if(!t)return false;
        this.freshFailure=null;this.lastSteppedTask=t;delete t.holdForPDF;delete t.pdfRetryAt;
        t.lastCheckedAt=this.p.now();
        generation=t.generation;
        let item=await this.p.get(t.itemID);
        if(t.generation!==generation||!this.canRun())return true;
        if(!this.valid(t,item,generation)) {t.status='cancelled';t.reason=t.mode==='automatic'&&item?.autoExcluded?'automation-excluded':'eligibility-lost';await this.save();return true;}
        let found=inspect(item,this.pack,this.state.tasks);
        const matches=(item.notes||[]).filter(n=>records(n).some(r=>r.task===t.id));
        if(matches.length===1) {t.noteKey=matches[0].key;t.status='completed';await this.save();return true;}
        if(matches.length>1) throw new Error('review-duplicate-task-notes');
        if(found[t.stage].state==='complete' && t.revision===0) {t.noteKey=found[t.stage].note.key;t.status='completed';await this.save();return true;}
        if(!['missing','complete'].includes(found[t.stage].state) && !(t.revision>0 && found[t.stage].state==='deleted') && !(t.backfill?.reviewed&&t.backfill.state==='review'&&found[t.stage].state==='review')) throw new Error('review-'+found[t.stage].state);
        const dependencies=stages.slice(0,stages.indexOf(t.stage));
        const blocked=dependencies.find(s=>found[s].state!=='complete');
        if(blocked&&this.state.tasks.some(other=>other.scope===t.scope&&other.parent===t.parent&&other.stage===blocked&&other.status==='cancelled'&&other.reason==='user')&&
            !this.state.tasks.some(other=>other.scope===t.scope&&other.parent===t.parent&&other.stage===blocked&&!['completed','cancelled'].includes(other.status)))throw new Error('review-prerequisite');
        if(blocked)throw new Error(['review','conflict','deleted'].includes(found[blocked].state)?'review-prerequisite':'waiting-prerequisite');
        if(t.contract!==this.pack.id) throw new Error('review-contract-changed');
        let envelope=t.response ? await this.p.readResponse(t.response) : null;
        if(!envelope) {
          if(t.cachedOnly||t.response)throw new Error('review-saved-response-missing');
          if(!await this.serviceReady()||!this.valid(t,item,generation))return true;
          const input=t.backfill?await this.p.backfillInput(t,item):await this.p.input(item,t.stage,this.pack,()=>this.valid(t,item,generation));
          if(!input.complete || !input.text) throw new Error('waiting-fulltext');
          if(input.text.length>this.pack.maxInputChars) throw new Error('waiting-fulltext-too-long');
          if(!this.valid(t,await this.p.get(t.itemID),generation)) return true;
          const attempt={at:this.p.now(),reason:t.reason||'initial',generation,number:t.attempts+1};
          t.calls ||= [];
          const previous=t.calls.at(-1),longFailure=slowFailure(previous);
          attempt.effort=nextEffort(this.p.effort?.(t.stage),previous);
          t.calls.push(attempt);
          t.status='running';t.attempts++;t.reason='';await this.save();
          if(this.p.onTaskChange)try{await this.p.onTaskChange(t);}catch{}
          if(!this.valid(t,item,generation))return true;
          let response;
          try{
            response=await this.p.request(item,t.stage,input,this.pack,undefined,longFailure,attempt.effort,attempt);
            attempt.tokens=totalTokens(response?.usage);
            if(generation===t.generation)this.state.service={failures:0,until:0};
            attempt.result='received';
          }catch(error){
            attempt.result=/^(network-[a-z-]+|http-\d{3}|output-invalid-json)$/.test(error.message)?error.message:'request-error';
            if(generation===t.generation && this.canRun()){
              if(transient(attempt.result)){
                const gate=this.state.service;
                if(++gate.failures>=3)gate.until=this.p.now()+120000;
              }else this.state.service={failures:0,until:0};
            }
            throw error;
          }finally{attempt.ms=Math.max(0,this.p.now()-attempt.at);}
          envelope={response,input,generation,effort:attempt.effort,stage:t.stage,task:t.id,generatedAt:attempt.at,model:response?.model||this.p.model?.(),contract:this.pack.id,dependencies:dependencies.map(s=>stageIdentity(found[s]))};
          // Persist before validation. A startup recovery also discovers this deterministic path.
          const path=await this.p.writeResponse(t.id,generation,envelope);
          if(!this.valid(t,await this.p.get(t.itemID),generation)) return true;
          t.response=path;fresh=true;await this.save();
        }
        if(envelope.task&&envelope.task!==t.id||envelope.stage&&envelope.stage!==t.stage||!Array.isArray(envelope.dependencies)||envelope.dependencies.length!==dependencies.length)throw Error('review-response-generation');
        if(envelope.generation!==generation || envelope.contract!==this.pack.id) throw new Error('review-response-generation');
        emptyReply=envelope.response?.finish==='stop'&&!cleanResponseText(envelope.response);
        const output=await this.validateSaved(t,envelope);
        await this.serial(async()=>{
          item=await this.p.get(t.itemID);
          if(!this.valid(t,item,generation))return;
          found=inspect(item,this.pack,this.state.tasks);
          if((item.notes||[]).some(n=>records(n).some(r=>r.task===t.id))) {t.status='completed';t.noteKey=item.notes.find(n=>records(n).some(r=>r.task===t.id)).key;await this.save();return;}
          if(dependencies.some((s,i)=>found[s].state!=='complete' || !dependencyMatches(found[s],envelope.dependencies[i]))) throw new Error('review-dependency-changed');
          if(t.backfill?.reviewed ? found[t.stage].state!==t.backfill.state : t.revision===0 && found[t.stage].state!=='missing' || t.revision>0 && !['complete','deleted','missing'].includes(found[t.stage].state)) throw new Error('review-concurrent-note');
          const currentInput=t.backfill?await this.p.backfillInput(t,item):await this.p.input(item,t.stage,this.pack,t.cachedOnly?undefined:()=>this.valid(t,item,generation));
          if(!comparableInput(currentInput,envelope.input)) throw new Error('review-source-changed');
          t.status='ready_to_commit';await this.save();
          const record={stage:t.stage,revision:t.revision,task:t.id,parent:t.parent,scope:t.scope,prompt:this.pack.id,source:envelope.input.mode,created:new Date(this.p.now()).toISOString(),previous:t.previous};
          const {missing:unmatched,citations}=seriesReview(envelope.input.text,output.text);
          const units=changedUnits(envelope.input.text,output.text);
          t.provenance={possibleCitations:citations.length?citations:undefined,changedUnits:units.length?units:undefined,unmatchedSeries:unmatched.length?unmatched:undefined,effort:envelope.effort,model:String(envelope.model||envelope.response?.model||'').slice(0,150),
            prompt:envelope.contract,at:envelope.generatedAt||t.calls?.find(c=>c.generation===generation)?.at,pdf:envelope.input.pdfKey,mode:envelope.input.mode,
            attachment:envelope.input.attachmentKey,selection:envelope.input.pdfSelection,characters:envelope.input.text?.length,
            patch:!!envelope.patch,normalizedHeadings:output.normalizedHeadings||undefined};
          t.noteKey=await this.p.commit(item,render(output.text,record,item.title),['AI:'+t.stage,...output.tags],()=>this.valid(t,item,generation));
          t.status='completed';t.reason='';
          for(const next of this.state.tasks)if(next.scope===t.scope&&next.parent===t.parent&&
              next.status==='waiting'&&next.reason==='review-prerequisite'&&stages.indexOf(next.stage)>stages.indexOf(t.stage)){
            next.reason='waiting-prerequisite';next.nextAt=0;
          }
          await this.save();
        });
        return true;
      } catch(e) {
        if(!t)throw e;
        if(t.generation!==generation || ['cancelled','completed'].includes(t.status) || !this.canRun()) return true;
        const reason=e.code || e.message || 'internal-error';
        // Only normal local inference may retry a confirmed empty final answer.
        // Never retry a cache-only check or a response with mixed reasoning and text.
        if(reason==='output-empty-or-reasoning'&&emptyReply&&!t.cachedOnly&&t.response&&!t.emptyRetries&&t.calls?.at(-1)?.effort){
          t.emptyRetries=1;t.generation++;t.attempts=0;t.status='queued';
          t.reason='retry-empty-response';t.nextAt=0;delete t.response;
          await this.save();return true;
        }
        // Preserve the rejected response under its generation and retry once.
        // Saved-response inspection is read-only and must never call the model.
        if(reason==='output-wrong-stage' && !t.cachedOnly && t.response && !t.wrongStageRetries) {
          t.wrongStageRetries=1;t.generation++;t.attempts=0;t.status='queued';
          t.reason='retry-wrong-stage';t.nextAt=0;delete t.response;
          await this.save();return true;
        }
        // Only controlled reason codes are persisted; never server bodies or credentials.
        t.reason=/^(waiting|review|output|network|http)-[a-zA-Z0-9-]+/.exec(reason)?.[0] || 'internal-error';
        if(t.backfill&&/^(?:waiting-|review-)/.test(t.reason)&&!['waiting-prerequisite','waiting-history-sync','review-interrupted-request'].includes(t.reason))t.reason='review-history-changed';
        if(t.mode==='automatic' && /^waiting-(pdf|local-pdf)$/.test(t.reason)) t.holdForPDF=true;
        const retry=transient(t.reason);
        t.status=/^(waiting|review)-/.test(t.reason) || retry && t.attempts<3 ? 'waiting' : 'failed';
        if(t.status==='failed'&&retry&&this.state.service.until&&this.p.probe){
          // Preserve the triggering task for one recovery request, never
          // reset its budget on an unsuccessful probe or an app restart.
          if(t.attempts===3)t.status='waiting';
        }
        t.nextAt=this.p.now()+(retry ? Math.min(300000,10000*2**t.attempts) : 30000);
        // Let a long upstream generation drain. Only known local tiers may
        // spend the third attempt, and never repeat an exhausted low tier.
        const last=t.calls?.at(-1);
        if(retry&&last?.generation===generation&&slowFailure(last)){
          this.state.service.until=Math.max(this.state.service.until||0,this.p.now()+120000);
          if(last.effort==='low'||t.attempts>=3||(t.attempts>=2&&!last.effort))t.status='failed';
        }
        if(decision(t.reason)||t.status==='failed')delete t.nextAt;
        if(t.reason==='waiting-pdf-repaired')t.nextAt=0;
        if(/^review-pdf-repair-/.test(t.reason))t.nextAt=this.p.now()+15*60*1000;
        if(/^waiting-pdf-repair-(network|incomplete|delivery|quota|login)$/.test(t.reason)&&Number.isSafeInteger(e.pdfRetryAt))
          t.nextAt=t.pdfRetryAt=e.pdfRetryAt;
        await this.save();
        if(fresh&&t.generation===generation&&t.status==='failed'&&t.reason==='output-missing-sections')this.freshFailure=t;
        return true;
      } finally {this.busy=false;}
    }
    async recover() {
      const validatorRevision=2;
      if((this.state.validatorRevision||0)<validatorRevision){
        for(const t of this.state.tasks)if(!t.archived && t.status==='failed' && /^output-/.test(t.reason||'') && t.response){t.status='queued';t.reason='checking-saved-response';t.cachedOnly=true;t.nextAt=0;}
        this.state.validatorRevision=validatorRevision;
      }
      for (const t of this.state.tasks) {
        if (['completed','cancelled','failed'].includes(t.status))continue;
        const path=await this.p.findResponse(t.id,t.generation);
        if(path){
          t.response=path;
          if(['review-interrupted-request','review-saved-response-missing'].includes(t.reason)){
            t.status='queued';t.reason='checking-saved-response';t.cachedOnly=true;t.nextAt=0;
          }
        }
        if(['running','ready_to_commit'].includes(t.status)&&!path&&!t.response){
          t.status='waiting';t.reason='review-interrupted-request';t.cachedOnly=true;
        }
        if(t.status==='running')t.status='queued';
        if(this.canRun() && t.status==='waiting' && t.reason==='paused'){t.status='queued';t.reason='';t.nextAt=0;}
      }
      await this.save();
    }
  }
  return {reviewSource,indexPages,mixedArticle,traceSource,legacyGap,raisedCitation,sourceRisk,readingIdentity,seriesReview,changedUnits,unmatchedSeries,cleanEfforts,nextEffort,totalTokens,chatStream,transient,sameHeading,structuredButler,decision,patchable,fillSections,repeatedStage,auxiliaryHead,letterSlice,versionWarnings,glyphEvidence,quoteRisks,embeddedSelection,readingPlan,readingRole,embeddedQuote,embeddedArchived,stages,escape,visible,finalStageInstruction,rating,target,auxiliary,conflictAction,archivedQuote,linkPages,linkIdentity,linkCandidates,oldLinks,repairHrefs,edition,migrationIdentity,printedLabel,overlapsRects,glyphIndex,anchorQuote,citationLabel,migrationLinks,migrationPosition,pageAlignment,reviewAnnotations,readingEvidence,supplementaryPDF,choosePDF,acceptedVersionOf,validate,marker,records,stageIdentity,dependencyMatches,inspect,historicalSummaries,protectedSummary,legacyStage,legacyStages,render,renderBody,recordHTML,markdownHTML,Engine,checkSections,missingSections,cleanResponseText,comparableInput,validateMinerUCache};
})();
if (typeof module !== 'undefined') module.exports = LFCore;

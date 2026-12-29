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
  const supplementaryPDF=name=>/(?:^|[^a-z0-9])(?:supplement(?:ary|al)?|supporting[ _-]+(?:information|material)|appendix|online[ _-]+resource|suppl?\d*|mmc\d+|(?:mo)?esm\d+|supple|supinfo\d*|si[_-]\d{3}|supplementary[_-]?file\d*|reporting[ _-]summary|peer[ _-]review[ _-]file)(?:[^a-z0-9]|$)|补充(?:资料|材料|信息)|附录|supp[0-9]+\.pdf$/i.test(name||'');
  // Filename hints may exclude a supplement, but never prove publication.
  function edition(c,title,doi){
    const text=(c.text||'').slice(0,4500),head=text.slice(0,1500);
    const excluded=supplementaryPDF(c.name)||supplementaryPDF(c.filename)||
      /^\s*(?:\d{1,3}|S\d{1,3})?\s*(?:table\s+S\d+[.:]|fig(?:ure)?\.?\s+S\d+[.:]|support(?:ing)? information)|(?:^|\n)\s*(?:supplement(?:ary|al)?\s+(?:data|material|information|figure|table|appendix)|(?:supporting|support) information|description of additional supplementary files|peer review file|reporting summary|correction to|erratum|corrigendum|retraction[: ]|补充(?:材料|资料)|勘误)/i.test(head);
    const disclaimer=/\b(?:accepted for publication.{0,190}not (?:yet )?been through|differences between this version and the version of record|prior to (?:copyediting|typesetting)|not the version of record)\b/i.test(head.replace(/\s+/g,' '));
    const draft=disclaimer||/\b(?:accepted[\s-]+(?:article(?!\s+(?:online|published))|manuscript|version)|author(?:'s)?[\s-]+manuscript|pre[\s-]?print|uncorrected proof|journal pre-proof|not peer reviewed)\b|录用稿|预印本|作者手稿/i.test(head);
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
  function acceptedVersionOf(candidate,selected,title,doi){
    const a=edition(candidate,title,doi),b=edition(selected,title,doi);
    return !a.excluded&&!b.excluded&&a.draft&&a.exact&&!a.other&&!b.draft&&b.identity;
  }
  function choosePDF(candidates,title,doi) {
    if(!candidates.length)return null;
    if(candidates.length===1)return candidates[0].key;
    const ordered=candidates.filter(c=>!edition(c,title,doi).excluded).sort((a,b)=>a.key.localeCompare(b.key));
    if(ordered.some(c=>!c.available))return null;
    const groups=new Map();
    for(const c of ordered){const identity=c.sha256?'sha:'+c.sha256:'key:'+c.key;if(!groups.has(identity))groups.set(identity,c);}
    const main=[...groups.values()];
    if(main.length===1)return main[0].key;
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
    if(stage!=='L3')return '';
    return '当前是 L3 深度阅读任务。前面的 Round 1–4 仅供内部分析，不能作为最终回复。只输出 Final Summary 的 Deep Reading Note 和末尾 Zotero JSON 标签。最终结果必须包含以下全部章节并逐项提供正文：'+pack.stages.L3.sections.join('；')+'。不要输出 L1、L2 或任何单轮分析。';
  }
  function validate(response, stage, pack) {
    if (response.finish !== 'stop') throw new Error('output-incomplete: finish_reason must be stop');
    let text=cleanResponseText(response);
    if (!text || /<\/?(think|thinking|reasoning|analysis)\b/i.test(text)) throw new Error('output-empty-or-reasoning');
    // A specific first-round heading identifies the observed wrong-stage response.
    // Require the L3 contract to be incomplete so valid notes mentioning Round 1 remain valid.
    if(stage==='L3' && /^\s*(?:#{1,6}\s*)?(?:L1|Round\s*1)\s*[/：:—-]\s*Scientific Question\s*&\s*Study Architecture\b/i.test(text) && !checkSections(text,pack.stages.L3.sections))throw new Error('output-wrong-stage');
    const blocks = [...text.matchAll(/ZOTERO_TAGS_JSON_START\s*([\s\S]*?)\s*ZOTERO_TAGS_JSON_END/g)],markerCount=(text.match(/ZOTERO_TAGS_JSON_(START|END)/g)||[]).length;
    let parsed;
    if(blocks.length===1 && markerCount===2)parsed=parseTagJSON(blocks[0][1]);
    else if(stage==='L3' && markerCount===0 && checkSections(text,pack.stages.L3.sections))parsed=recoverL3TagJSON(text,pack);
    if(!parsed)throw new Error('output-tags-boundary');
    if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object' || Object.values(parsed).some(v => !Array.isArray(v) || v.some(t => typeof t !== 'string'))) throw new Error('output-tags-schema');
    if(blocks.length)text=text.replace(blocks[0][0],'');
    text = text.replace(/```(?:json)?\s*```/g,'').trim();
    if (!/[\p{L}\p{N}]/u.test(text) || !checkSections(text, pack.stages[stage].sections)) throw new Error('output-missing-sections');
    const tags = [];
    const evidence = [...new Set(Object.values(parsed).flat().filter(t => pack.evidenceValues.some(v => t === 'Evidence:' + v)))];
    if (evidence.length > 1) throw new Error('output-conflicting-evidence');
    tags.push(...evidence);
    if (stage === 'L1') {
      const value = text.match(/^\s*DATA_AVAILABILITY\s*[:：]\s*(\w+)\s*$/m)?.[1];
      if (!pack.dataValues.includes(value)) throw new Error('output-data-availability');
      if (!/[\p{L}\p{N}]/u.test(text.replace(/^\s*DATA_(AVAILABILITY|ACCESSION).*$/gm,''))) throw new Error('output-empty-summary');
      tags.push('Data:' + value);
    }
    return {text, tags};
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
  function historicalSummaries(note,item) {
    const tags=note.tags||[],text=visible(note.html);
    if(tags.includes('LF:Archive')||tags.includes('AI-Butler-Chat'))return [];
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
      const active = found.filter(n => !found.some(other=>other.key!==n.key&&(other.record?.previous||[]).includes(n.key)));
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
  const retryReview=t=>t.status==='waiting'&&['review-source-changed','review-interrupted-request','review-saved-response-missing'].includes(t.reason);
  const transient=code=>/^(network-[a-z-]+|http-(408|429|5\d\d))$/.test(code);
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
    audit(item) {
      const key=item.scope+'/'+item.key, firstSeen=this.state.firstSeenAt[key];
      const level=target(rating(item.extra,item.tags,this.state.tagAdapter));
      const tasks=this.state.tasks.filter(t=>t.scope===item.scope&&t.parent===item.key);
      const found=inspect(item,this.pack,tasks),missing=[],issues=[];
      const recent=firstSeen!=null && firstSeen>=this.state.enabledAt && firstSeen>=this.p.now()-30*86400000;
      if(!item.writable||item.deleted||item.autoExcluded)issues.push('excluded');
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
    async _plan(item, level, mode, regenerate, revive, gapsOnly=false) {
      if (!this.canRun() || !item.writable || item.deleted) return;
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
          t.archived=archived;count++;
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
    async step() {
      if (this.busy || !this.canRun()) return false;
      this.busy=true;
      let t, generation;
      try {
        const due=t=>!(t.mode==='automatic'&&this.state.resumePDF===false&&t.holdForPDF)&&!['review-interrupted-request','review-saved-response-missing'].includes(t.reason)&&['queued','running','waiting','ready_to_commit'].includes(t.status) && (!t.nextAt || t.nextAt<=this.p.now());
        const candidates=this.state.tasks.filter(t=>due(t)&&(t.cachedOnly||t.response||!(this.state.service.until>this.p.now())));
        // Pick the least recently checked task so a short retry interval cannot
        // keep the head of a large waiting queue from ever reaching later work.
        t=candidates.find(t=>t.cachedOnly&&t.status==='queued') || candidates.reduce((old,current)=>!old || (current.lastCheckedAt||0)<(old.lastCheckedAt||0)?current:old,null);
        if(!t)return false;
        this.lastSteppedTask=t;delete t.holdForPDF;delete t.pdfRetryAt;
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
        if(!['missing','complete'].includes(found[t.stage].state) && !(t.revision>0 && found[t.stage].state==='deleted')) throw new Error('review-'+found[t.stage].state);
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
          const input=await this.p.input(item,t.stage,this.pack,()=>this.valid(t,item,generation));
          if(!input.complete || !input.text) throw new Error('waiting-fulltext');
          if(input.text.length>this.pack.maxInputChars) throw new Error('waiting-fulltext-too-long');
          if(!this.valid(t,await this.p.get(t.itemID),generation)) return true;
          const attempt={at:this.p.now(),reason:t.reason||'initial',generation,number:t.attempts+1};
          t.calls ||= [];t.calls.push(attempt);
          t.status='running';t.attempts++;t.reason='';await this.save();
          if(this.p.onTaskChange)try{await this.p.onTaskChange(t);}catch{}
          if(!this.valid(t,item,generation))return true;
          let response;
          try{
            response=await this.p.request(item,t.stage,input,this.pack);
            const usage=response?.usage;
            if(Number.isSafeInteger(usage?.total_tokens)&&usage.total_tokens>=0)attempt.tokens=usage.total_tokens;
            else if([usage?.prompt_tokens,usage?.completion_tokens].every(n=>Number.isSafeInteger(n)&&n>=0))attempt.tokens=usage.prompt_tokens+usage.completion_tokens;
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
          envelope={response,input,generation,contract:this.pack.id,dependencies:dependencies.map(s=>stageIdentity(found[s]))};
          // Persist before validation. A startup recovery also discovers this deterministic path.
          const path=await this.p.writeResponse(t.id,generation,envelope);
          if(!this.valid(t,await this.p.get(t.itemID),generation)) return true;
          t.response=path;await this.save();
        }
        if(envelope.generation!==generation || envelope.contract!==this.pack.id) throw new Error('review-response-generation');
        const output=validate(envelope.response,t.stage,this.pack);
        await this.serial(async()=>{
          item=await this.p.get(t.itemID);
          if(!this.valid(t,item,generation))return;
          found=inspect(item,this.pack,this.state.tasks);
          if((item.notes||[]).some(n=>records(n).some(r=>r.task===t.id))) {t.status='completed';t.noteKey=item.notes.find(n=>records(n).some(r=>r.task===t.id)).key;await this.save();return;}
          if(dependencies.some((s,i)=>found[s].state!=='complete' || !dependencyMatches(found[s],envelope.dependencies[i]))) throw new Error('review-dependency-changed');
          if(t.revision===0 && found[t.stage].state!=='missing' || t.revision>0 && !['complete','deleted','missing'].includes(found[t.stage].state)) throw new Error('review-concurrent-note');
          const currentInput=await this.p.input(item,t.stage,this.pack,()=>this.valid(t,item,generation));
          if(!comparableInput(currentInput,envelope.input)) throw new Error('review-source-changed');
          t.status='ready_to_commit';await this.save();
          const record={stage:t.stage,revision:t.revision,task:t.id,parent:t.parent,scope:t.scope,prompt:this.pack.id,source:envelope.input.mode,created:new Date(this.p.now()).toISOString(),previous:t.previous};
          t.noteKey=await this.p.commit(item,render(output.text,record,item.title),['AI:'+t.stage,...output.tags],()=>this.valid(t,item,generation));
          t.status='completed';t.reason='';await this.save();
        });
        return true;
      } catch(e) {
        if(!t)throw e;
        if(t.generation!==generation || ['cancelled','completed'].includes(t.status) || !this.canRun()) return true;
        const reason=e.code || e.message || 'internal-error';
        // Preserve the rejected response under its generation and retry once.
        // Saved-response inspection is read-only and must never call the model.
        if(reason==='output-wrong-stage' && !t.cachedOnly && t.response && !t.wrongStageRetries) {
          t.wrongStageRetries=1;t.generation++;t.attempts=0;t.status='queued';
          t.reason='retry-wrong-stage';t.nextAt=0;delete t.response;
          await this.save();return true;
        }
        // Only controlled reason codes are persisted; never server bodies or credentials.
        t.reason=/^(waiting|review|output|network|http)-[a-zA-Z0-9-]+/.exec(reason)?.[0] || 'internal-error';
        if(t.mode==='automatic' && /^waiting-(pdf|local-pdf)$/.test(t.reason)) t.holdForPDF=true;
        const retry=transient(t.reason);
        t.status=/^(waiting|review)-/.test(t.reason) || retry && t.attempts<3 ? 'waiting' : 'failed';
        if(t.status==='failed'&&retry&&this.state.service.until&&this.p.probe){
          // Preserve the triggering task for one recovery request, never
          // reset its budget on an unsuccessful probe or an app restart.
          if(t.attempts===3)t.status='waiting';
        }
        t.nextAt=this.p.now()+(retry ? Math.min(300000,10000*2**t.attempts) : 30000);
        if(t.reason==='waiting-pdf-repaired')t.nextAt=0;
        if(/^review-pdf-repair-/.test(t.reason))t.nextAt=this.p.now()+15*60*1000;
        if(/^waiting-pdf-repair-(network|incomplete|delivery|quota|login)$/.test(t.reason)&&Number.isSafeInteger(e.pdfRetryAt))
          t.nextAt=t.pdfRetryAt=e.pdfRetryAt;
        await this.save();return true;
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
  return {stages,escape,visible,finalStageInstruction,rating,target,edition,supplementaryPDF,choosePDF,acceptedVersionOf,validate,marker,records,stageIdentity,dependencyMatches,inspect,historicalSummaries,protectedSummary,legacyStage,legacyStages,render,renderBody,recordHTML,markdownHTML,Engine,checkSections,missingSections,cleanResponseText,comparableInput,validateMinerUCache};
})();
if (typeof module !== 'undefined') module.exports = LFCore;

/* SPDX-License-Identifier: AGPL-3.0-or-later */
const args=window.arguments[0],api=args.api,$=id=>document.getElementById(id),initialAction=args.initialAction||'overview';
let latest,queueState,queueBusy=false,queueTimer,queueSignature='',automationBusy=false,mergePreview,mergeBusy=false,cachePreview,taskFilter='active';
const selectedTasks=new Set(),expandedPapers=new Set();
const finished=t=>['completed','cancelled'].includes(t.status);
const paperKey=t=>t.scope+'/'+t.parent;
const make=tag=>document.createElementNS('http://www.w3.org/1999/xhtml',tag);
const taskLabels={queued:'排队中',running:'正在处理',waiting:'等待中',ready_to_commit:'准备保存',completed:'已完成',failed:'失败',cancelled:'已取消'};
const reasonLabels={'waiting-reading-only':'已选择仅读版本，AI 分析暂停','waiting-reading-review':'附件或分栏正文变化，请重新确认分析范围','review-protected-summary':'原笔记含历史摘要，已阻止覆盖。请先核对原文。','review-combined-note-format':'综合笔记结构已改变，请先核对','review-note-changed':'笔记同时被修改，已停止写入','review-conflicting-notes':'存在重复或冲突的笔记，请核对','review-prerequisite':'前一级结果需核对，已停止后续生成','output-tags-json':'标签格式无法解析；可先检查已存结果','output-tags-boundary':'标签区块缺失或边界异常；可先检查已存结果','output-missing-sections':'缺少必需章节；可先检查已存结果','checking-saved-response':'正在检查已存结果（不调用模型）','review-saved-response-missing':'已存结果缺失，需核对后重新请求','review-source-changed':'全文来源发生变化，核对后可重新请求','review-pdf-binding-missing':'绑定的主文 PDF 已不存在，请重新选择来源','pdf-added-recheck':'已添加 PDF，排队检查文件','waiting-pdf':'条目下缺少 PDF 附件','waiting-local-pdf':'PDF 尚未下载','waiting-fulltext-coverage':'全文索引不完整','waiting-fulltext-cache':'尚无全文缓存','waiting-stale-index':'全文索引需更新','waiting-main-pdf-selection':'需选择主文 PDF','waiting-prerequisite':'等待前一级结果','waiting-fulltext-too-long':'全文超出长度限制',paused:'队列已暂停',user:'已由你取消','rating-lowered':'评分降低','automation-disabled':'自动化已关闭','automation-excluded':'符合自动排除规则','explicit-retry':'等待重试'};
reasonLabels['output-wrong-stage']='模型返回了第一轮分析，未生成 L3 最终结果；可检查已存结果或重新请求。';
reasonLabels['retry-wrong-stage']='模型返回了第一轮分析，正在自动安排一次重试。';
Object.assign(reasonLabels,{
  'review-font':'题名符号与索引不一致，请在健康中心核对原页',
  'review-mixed-article':'主文与附录混排，请在健康中心核对正文范围',
  'review-protected-revision':'本条有独立修订，已保护旧笔记，请在健康中心复核',
  'review-history-changed':'历史补齐条件未通过，请核对原笔记、主文和评分。',
  'waiting-history-sync':'等待同步完成，随后自动复核',
  'retry-empty-response':'未收到正文，保留原响应并重试一次',
  'output-empty-or-reasoning':'未收到可用的最终正文',
  'output-repeated-stage':'与前级正文高度重复，未写入笔记',
  'review-withdrawn':'文件是撤回声明，请另取正式主文',
  'review-abstract':'文件疑似摘要网页，请补取并确认正式主文',
  'review-auxiliary':'疑似补充材料，已阻止分析，请核对附件角色',
  'waiting-source-update':'正在复查已确认的来源',
  'section-patch':'仅补全缺失章节',
  'output-invalid-patch':'章节补全未通过校验，已保留原结果',
  'waiting-pdf-repair':'PDF 疑似截断，等待重新检查。',
  'waiting-pdf-repaired':'已备份并修复 PDF，正在复查全文索引。',
  'review-pdf-repair-restored':'已恢复原件，暂停自动替换。需要时请在 PDF 健康检查中重新勾选。',
  'review-pdf-repair-blocked':'该文献有待核对或进行中的全文任务，暂不替换。',
  'review-pdf-repair-delivery':'聚联传递失败或超时，已停止提交。请核对全文记录。',
  'waiting-pdf-repair-delivery':'聚联正在处理修复请求，将自动复查。',
  'waiting-pdf-repair-quota':'聚联额度不足，保留修复请求，稍后自动检查。',
  'waiting-pdf-repair-login':'请在执行端验证聚联登录，修复任务已保留。',
  'waiting-pdf-repair-open':'请关闭 PDF 阅读器，任务会自动复查。',
  'waiting-pdf-repair-sync':'Zotero 正在同步，结束后自动复查。',
  'waiting-pdf-repair-changed':'附件或任务有变化，等待重新检查。',
  'waiting-pdf-repair-network':'下载失败，已安排重试。',
  'waiting-pdf-repair-incomplete':'下载文件不完整，已安排重试。',
  'review-pdf-repair-access':'下载地址拒绝访问或已失效。请用浏览器下载同版全文，在执行端选择 PDF。',
  'review-pdf-repair-file':'候选文件不完整或超过 64 MiB，未替换。',
  'review-pdf-repair-disabled':'已关闭自动修复。请手动补齐 PDF 或在执行端开启。',
  'review-pdf-repair-url':'未找到可用的下载地址。请核对 DOI、条目和附件网址。',
  'review-pdf-repair-prefix':'原件过短或缺少 PDF 文件头，无法核对版本。请手动补齐。',
  'review-pdf-repair-protected':'仅支持可编辑文库中的托管 PDF。请核对附件权限。',
  'review-pdf-repair-notes':'已保护批注或笔记。请在「全文与 PDF → PDF 健康检查」中扫描后单独核对。',
  'review-pdf-repair-declined':'已取消迁移，原件与批注未更改。需要时请重新扫描。',
  'review-pdf-repair-annotations':'批注与之前的记录不一致，操作已停止。请核对后重新扫描。',
  'review-pdf-repair-position':'批注页码、位置或引文无法与候选文件对应，已保留原件。',
  'review-pdf-repair-embedded':'无法排除 PDF 内嵌批注，暂不迁移。',
  'review-pdf-repair-version':'下载版本与原件字节不符，未替换。请核对主文。',
  'review-pdf-repair-worker':'当前 Zotero 无法预检临时 PDF，未替换。',
  'review-pdf-repair-parse':'未能完整读取下载文件的正文，未替换。请核对 PDF。',
  'review-pdf-repair-identity':'未能确认 DOI 或题名，未替换。请核对条目和原地址。',
  'review-pdf-repair-backup':'原文件备份校验失败，未替换。请检查磁盘。',
  'review-pdf-repair-concurrent':'附件或备份与记录不一致，已停止操作。请人工核对。',
  'review-pdf-repair-storage':'本地文件操作异常，请核对附件、备份和磁盘空间。',
  'review-pdf-repair-limit':'下载已尝试 3 次。请修正附件网址或手动补齐后复查。'
});
const repairWaiting=t=>t.status==='waiting'&&/^(waiting|review)-pdf-repair-/.test(t.reason||'');
const repairTime=t=>t.pdfRetryAt&&t.status==='waiting'?' 下次检查不早于 '+new Date(t.pdfRetryAt).toLocaleString():'';
reasonLabels['eligibility-lost']='条目失效或不再符合执行条件';
Object.assign(reasonLabels,{
  'review-pdf-identity':'PDF 与文献不符，请在全文任务中心核对','review-pdf-damaged':'文件未通过 PDF 结构检查，请核对原件','waiting-pdf-check':'正在核验 PDF',
  'review-interrupted-request':'上次请求中断，未找到结果。请核对后再请求',
  'network-request-failed':'网络连接失败','http-429':'模型服务限流','http-401':'请检查模型服务凭据',
  'http-502':'模型网关未收到有效响应，长文可能超时','http-504':'模型网关超时',
  'network-timeout':'模型请求超时','network-stream-interrupted':'模型响应中断，未写入残缺内容',
  'output-invalid-stream':'模型响应格式异常，未写入笔记',
  'http-503':'模型服务暂不可用','waiting-stale-index':'全文索引需更新',
  'initial':'首次请求','received':'已收到响应','request-error':'请求异常'
});
const retryable=t=>t.status==='failed'||t.status==='waiting'&&['review-source-changed','review-interrupted-request','review-saved-response-missing'].includes(t.reason);
const labels={complete:'完成',missing:'缺失',review:'待核对',conflict:'冲突',deleted:'结果已删除'};
const inputModes={PDF_TEXT:'Zotero PDF 全文',MINERU_TEXT:'MinerU 全文'};
function inputLabel(input){
  if(typeof input==='string')return reasonLabels[input]||input;
  if(!input||typeof input!=='object')return '输入状态未知';
  const parts=[inputModes[input.mode]||input.mode||'文本输入'];
  if(input.pdfKey)parts.push(`${input.pdfSelection==='section'?'通信选段':input.pdfSelection==='automatic'?'自动选择':'主文'} ${input.pdfKey}`);
  if(Number.isFinite(input.characters))parts.push(`${input.characters.toLocaleString('zh-CN')} 字符`);
  const coverage=input.coverage;
  if(coverage&&typeof coverage==='object'&&Number.isFinite(coverage.indexedPages)&&Number.isFinite(coverage.total))parts.push(`已索引 ${coverage.indexedPages}/${coverage.total} 页`);
  else if(coverage==='user-confirmed')parts.push('已人工确认完整');
  return parts.join(' · ');
}
for(const [id,to] of Object.entries({jumpCenter:'dashboard',jumpAuto:'automationSection',jumpFiles:'fulltextHeading',jumpItems:'itemSection'})){
  $(id).addEventListener('click',()=>{
    const target=to==='dashboard'&&$(to).hidden?$('localDetails'):$(to);
    if(target.id==='localDetails')target.open=true;
    target.scrollIntoView({block:'start'});
  });
}
function message(text){$('message').textContent=text;}
function exclusionLabel(value){
  if(!value)return '允许自动处理';
  const parts=[];if(value.tags?.length)parts.push('标签：'+value.tags.join('、'));if(value.collections?.length)parts.push('文件夹规则');
  return '已排除 · '+parts.join('；');
}
async function loadExclusions(){
  const value=await api.exclusions();$('excludedTags').value=value.tags.join('\n');$('excludedCollections').replaceChildren();
  for(const collection of value.collections){const row=make('div');row.className='excluded-collection';const name=make('span');name.textContent=collection.name+(collection.available?'':'（当前不可用）');const button=make('button');button.type='button';button.textContent='恢复自动处理';button.addEventListener('click',async()=>{button.disabled=true;try{await api.removeExcludedCollection(collection.identity);message('已恢复该文件夹的自动处理，并重新检查受影响文献。');await loadExclusions();await refresh();}catch(e){message(e.message||String(e));}finally{button.disabled=false;}});row.append(name,button);$('excludedCollections').appendChild(row);}
  if(!value.collections.length){const empty=make('p');empty.className='excluded-empty';empty.textContent='尚未排除文件夹。';$('excludedCollections').appendChild(empty);}
  $('exclusionSummary').textContent=`自动排除 · ${value.tags.length} 个标签，${value.collections.length} 个文件夹`;
}
const mergePhaseLabels={start:'正在准备合并',checking:'正在核对最新笔记',backup:'正在保存私有备份',write:'正在写入综合笔记',trash:'正在将来源笔记移入回收站',complete:'本篇处理完成',done:'全部合并完成'};
const mergePhaseStep={start:0,checking:0,backup:1,write:2,trash:3,complete:4,done:4};
function mergeProgress(progress,error=false){
  const box=$('mergeProgress'),bar=$('mergeProgressBar'),total=progress.total||mergePreview?.papers||1,current=progress.current||0;
  box.hidden=false;box.classList.toggle('error',error);bar.max=Math.max(1,total*4);bar.value=progress.phase==='done'?bar.max:Math.min(bar.max,Math.max(0,(Math.max(1,current)-1)*4+(mergePhaseStep[progress.phase]||0)));
  $('mergeProgressLabel').textContent=error?'合并已停止':mergePhaseLabels[progress.phase]||'正在处理';
  $('mergeProgressCount').textContent=error?String(progress.error||'未知错误'):`${current||0}/${total}${progress.title?' · '+progress.title:''}`;
}
function dateLabel(value){if(!value)return '无日期';const d=new Date(value);return Number.isNaN(d.getTime())?value:d.toLocaleString('zh-CN',{hour12:false});}
function renderMergePreview(preview){
  mergePreview=preview;$('mergeApply').textContent='确认合并并移入回收站';$('mergePreviewRows').replaceChildren();
  for(const row of preview.rows)for(const selection of row.selections)for(const candidate of selection.candidates){
    const tr=make('tr');if(candidate.selected)tr.className='selected';
    const result=candidate.current?(candidate.selected?'保留当前综合笔记':'综合笔记中本级将被替换'):(candidate.selected?'采用内容；来源笔记移入回收站':'旧版本；来源笔记移入回收站');
    for(const value of [row.title,selection.stage,candidate.key,dateLabel(candidate.at),candidate.basis,result]){const td=make('td');td.textContent=value;tr.appendChild(td);}
    $('mergePreviewRows').appendChild(tr);
  }
  $('mergePreviewSummary').textContent=`${preview.papers} 篇文献 · ${preview.sources} 条明确识别的来源笔记 · ${preview.duplicateStageGroups} 组同级重复。绿色行是每一级将采用的版本。合并不调用模型。`;
  $('mergeProgress').hidden=true;$('mergePreviewSection').hidden=false;$('mergePreviewSection').scrollIntoView({behavior:'smooth'});
}
async function openMergePreview(){
  $('mergePreviewSection').hidden=false;$('mergeProgress').hidden=false;$('mergeProgress').classList.remove('error');$('mergeProgressBar').removeAttribute('value');$('mergeProgressLabel').textContent='正在扫描可合并笔记…';$('mergeProgressCount').textContent='不会请求模型或修改笔记';$('mergeApply').disabled=true;
  message('正在生成合并预览，请稍候…');
  try{const p=await api.consolidationPreview(args,$('recursive').checked);if(!p.sources)throw new Error('当前范围没有明确由 AI Butler / Literature Flow 生成的可整合笔记');renderMergePreview(p);message('请核对下方版本选择依据，再确认合并。');}
  catch(e){mergePreview=null;mergeProgress({phase:'error',current:0,total:1,error:e.message||String(e)},true);message(e.message||String(e));}
  finally{$('mergeApply').disabled=!mergePreview?.sources;}
}
async function renderSourceCatalog(){
  const rows=await api.sourceCatalog(args),pdf=$('pdfKey'),md=$('markdownKey'),cache=$('cacheKey'),previous=[pdf.value,md.value,cache.value];
  const fill=(el,entries,empty,old)=>{el.replaceChildren();const first=make('option');first.value='';first.textContent=empty;el.appendChild(first);for(const a of entries){const o=make('option');o.value=a.key;o.textContent=(a.title||a.key)+' · '+a.key+(a.link?'（网页链接）':a.available?'':'（未下载）');el.appendChild(o);}if(entries.some(a=>a.key===old))el.value=old;};
  const file=$('roleFile');
  fill(file,rows.filter(a=>a.type==='application/pdf'&&!a.link),'选择附件',file.value);
  const selectRole=()=>{$('fileRole').value=rows.find(r=>r.key===file.value)?.role||'auto';$('setFileRole').disabled=!file.value||queueState?.role!=='executor';};
  file.onchange=selectRole;selectRole();
  fill(pdf,rows.filter(a=>a.type==='application/pdf'&&!a.supplementary&&!a.link),'请选择主文 PDF',previous[0]);fill(md,rows.filter(a=>a.markdown),'不绑定全文文本',previous[1]);fill(cache,rows.filter(a=>a.cache),'请选择 MinerU ZIP',previous[2]);
  if(!pdf.value){const candidate=rows.filter(a=>a.type==='application/pdf'&&!a.link&&a.available&&!a.supplementary);if(candidate.length===1)pdf.value=candidate[0].key;}
  for(const id of ['saveOCR','restoreOCR'])$(id).disabled=queueState?.role!=='executor';
  $('attachments').textContent=rows.length?rows.map(a=>{const type=a.type==='application/pdf'?'PDF':a.cache?'MinerU 缓存':a.markdown?'文本':'其他';const local=a.link?'网页链接':a.available?'本机可用':'本机未下载';const pages=a.pages&&Number.isFinite(a.pages.total)?` · 索引 ${a.pages.indexedPages??'?'} / ${a.pages.total} 页`:'';return `${type} · ${a.title||a.key} · ${local}${pages}${a.ocrSaved?' · OCR 已备份':''}${a.textChars===0?' · 无可读全文，可能为扫描件':''}${a.supplementary?' · 可能为补充材料':''}`;}).join('\n'):'请选择一篇文献以检查附件。';
  clearCachePreview();$('cacheStatus').textContent='请选择 PDF 和缓存，然后检查来源与页数。';$('bind').disabled=queueState?.role!=='executor';
}
let fullReport=null,scanFilter='',scanLimit=50;
const picked=new Set();
const finding=r=>r.findings.some(f=>!['merged','aux'].includes(f.group));
const hasFinding=(r,k)=>r.findings.some(f=>f.group===k);
const healthGroups={
  issues:['需核对',r=>finding(r)||r.issues.length&&!r.held||r.active.length],
  revisions:['修订与续读',r=>r.revisions?.length&&r.readable?.length&&!r.held],
  mixed:['主文含附录',r=>r.mixed?.length],
  traces:['历史来源追溯',r=>r.traces?.length],
  source:['全文来源风险',r=>hasFinding(r,'source')],
  updated:['正式版候选',r=>hasFinding(r,'updated')],
  geo:['数据编号待核对',r=>hasFinding(r,'geo')],
  index:['PDF 或 MinerU 异常',r=>hasFinding(r,'index')||hasFinding(r,'cache')||r.issues.includes('缺主文')],
  ready:['近期可补齐',r=>r.eligible],higher:['高评分缺项',r=>r.level>1&&r.missing.length],
  history:['历史缺项',r=>r.protectedHistory&&r.missing.length],
  choice:['L1 版本',r=>r.choices||r.l1Choice],saved:['已存结果',r=>r.saved.length],
  held:['人工保留或取消',r=>r.held],extra:['含独立附件',r=>r.aux.length],
  merged:['合并前缓存',r=>hasFinding(r,'merged')],log:['操作记录',r=>r.log.length],
  ok:['正常完成',r=>r.severity==='ok'],all:['全部',()=>true]
};
const feedback=text=>{$('wholeFeedback').textContent=text;};
function selectable(r){
  return scanFilter==='index'?r.reindex.length===1:scanFilter==='ready'?r.eligible:
    scanFilter==='higher'&&r.protectedHistory&&!r.issues.length&&!r.held&&!finding(r);
}
function chooseFilter(key){
  scanFilter=key;scanLimit=50;picked.clear();feedback('');showInspection();
}
function selectionLabel(){
  $('wholeSelect').textContent=picked.size?'清空勾选（'+picked.size+'）':'勾选前 10 篇';
  for(const id of ['historyPlan','wholeFill','wholeIndex'])$(id).disabled=!picked.size;
}
function showInspection(){
  if(!fullReport)return;
  const rows=fullReport.rows,query=$('wholeSearch').value.trim().toLowerCase();
  const buttons=$('wholeFilters'),list=$('wholeRows');buttons.replaceChildren();list.replaceChildren();
  for(const [key,[label,match]] of Object.entries(healthGroups)){
    const b=make('button');b.textContent=label+' '+rows.filter(match).length;b.setAttribute('aria-pressed',String(scanFilter===key));
    b.dataset.group=key;b.onclick=()=>chooseFilter(key);buttons.appendChild(b);
  }
  const shown=rows.filter(healthGroups[scanFilter][1]).filter(r=>!query||
    [r.title,r.key,...r.files,...r.aux,...(r.traces||[]).map(t=>t.note),...r.findings.map(f=>f.text)].join(' ').toLowerCase().includes(query));
  const visible=shown.slice(0,scanLimit),canPick=visible.filter(selectable);
  $('wholeSelect').hidden=!canPick.length;
  $('wholeSelect').onclick=()=>{
    if(picked.size)picked.clear();else for(const row of canPick.slice(0,10))picked.add(row.key);
    showInspection();
  };
  for(const row of visible){
    const line=make('div'),b=make('button'),hint=make('div');
    if(selectable(row)){
      const label=make('label'),box=make('input');box.type='checkbox';box.checked=picked.has(row.key);
      box.setAttribute('aria-label','选择 '+row.title);
      box.onchange=()=>{
        if(box.checked&&picked.size>=10){box.checked=false;feedback('每批最多勾选 10 篇');return;}
        if(box.checked)picked.add(row.key);else picked.delete(row.key);
        selectionLabel();
      };
      label.append(box,' 选择');line.append(label);
    }
    b.className='boardTitle';b.textContent=row.title;
    b.onclick=()=>api.locateAudit(row).catch(e=>feedback(e.message));hint.className='hint';
    hint.textContent=[row.key,'主文候选 '+row.files.length,'独立附件 '+row.aux.length,
      ...row.levels.map((n,i)=>'L'+(i+1)+' '+(labels[n]||n)),auditLabel(row),...row.requests.map(r=>'跨设备 L'+r.level+' '+(labels[r.state]||r.state)),...row.saved.map(s=>s.stage+(s.usable?' 可复核已存结果':' 需核对来源或输出')),
      ...row.active.map(t=>t.stage+' '+(taskLabels[t.status]||t.status)+' '+(reasonLabels[t.reason]||t.reason||''))].filter(Boolean).join(' · ');
    line.append(b,hint);list.appendChild(line);
    const action=(label,fn)=>{
      const btn=make('button');btn.textContent=label;btn.onclick=async()=>{
        btn.disabled=true;
        try{if(await fn()){await inspectAll();feedback('已更新，可在操作记录中核对。');}}
        catch(e){feedback(e.message);}finally{btn.disabled=false;}
      };line.append(btn);
    };
    for(const issue of row.findings){
      const detail=make('div');detail.textContent=issue.text;detail.className='reviewFinding';line.append(detail);
      if(issue.action)action('核对编号并修正',()=>api.fixGeo(issue.action,v=>confirm(
        v.title+'\n'+v.note+' · '+v.stage+'\n笔记片段\n'+v.context+'\n原文片段\n'+v.excerpt+
        '\n仅将这一处 '+v.wrong+' 改为 '+v.right+'？将先备份笔记。更改会随 Zotero 同步。')));
    }
    for(const t of row.traces||[]){
      const detail=make('div');detail.className='hint';
      const keys=t.matches.map(v=>v.pdf).join('、');
      detail.textContent=[t.stage,t.note?'旧笔记 '+t.note:'未记录笔记键',keys?'候选 '+keys+'，仅供对照，不自动重绑':'证据不足，保留原记录'].join(' · ');
      line.append(detail);
    }
    if(row.emptyZip&&!row.held&&!row.active.length)action('用本机解析结果重建',async()=>{
      if(!queueState?.cacheFolder){if(!await api.chooseMinerUFolder(window))return false;await refreshQueue();}
      return api.rebuildLocal(row.id,row.emptyZip,v=>confirm(v.title+'\n'+v.pdf+' · '+v.pages+' 页 · '+v.images+' 个图表文件。保留原空包，另存新 ZIP 并随 Zotero 同步，不自动绑定。继续？'));
    });
    if(row.emptyZip&&!row.held&&!row.active.length)action('从同源 ZIP 重建缓存',()=>api.rebuildCache(window,row.id,row.emptyZip,v=>confirm(
      row.title+'\n来源 PDF '+v.pdf+' · '+v.pages+' 页。保留空缓存和全部附件，另存完整缓存，不自动绑定。继续？')));
    if(row.legacyHint)hint.textContent+=' · '+row.legacyHint;
    if(!row.held&&!row.active.length&&row.revisions?.length){
      action('另存已核对的主文',()=>api.pickReviewedPDF(window,row.id,v=>confirm(
        v.title+'\n'+v.file+'\n将核对题名、DOI 和页数。保留原附件，新文件会随 Zotero 同步。继续？')));
      const stage=row.revisions[0];
      for(const key of row.readable||[])action('复核 '+key+' · 独立生成 '+stage,async()=>{
        const p=await api.previewRevision(row.id,key,stage);
        return api.startRevision(p.token,v=>confirm([v.title,v.reason+' · '+v.kind+' '+v.pdf+' · '+v.pages+' 页',v.doi,v.excerpt,
          v.glyph?'请对照原页确认 '+v.glyph.bad+' → '+v.glyph.good+'，仅修正此次阅读输入的 '+v.glyph.count+' 处。':'',
          v.appendixPage?'仅送读正文第 1–'+(v.appendixPage-1)+' 页，第 '+v.appendixPage+' 页起的附录不送读。':'',
          '确认来源后调用本机模型，新建独立 '+stage+' 笔记，保留旧笔记、附件及批注。笔记将随 Zotero 同步。'].filter(Boolean).join('\n')));
      });
    }
    if(scanFilter==='log')for(const e of row.log){
      const detail=make('div');
      detail.textContent=new Date(e.at).toLocaleString()+' · '+(e.note||e.pdf)+' · '+
        ({geo:e.stage+' 修改 '+e.wrong+' → '+e.right+(e.undone?'（已撤销）':''),undo:'恢复编号',index:'索引已完整',incomplete:'索引仍需核对'}[e.type]);
      line.append(detail);
    }
    if(row.undo)action('撤销编号修正',()=>api.undoGeo(row,row.undo,v=>confirm(v.title+'\n恢复 '+v.note+' 修正前的 '+v.wrong+'？')));
    if(row.backupCandidate&&row.levels[1]==='complete'){
      const restore=make('button');restore.textContent='核对备份摘要';
      restore.onclick=async()=>{restore.disabled=true;try{
        if(await api.restoreHistorical(row.id,v=>confirm(v.title+'\n来源 '+v.origin+'\n'+v.text+'\n新建独立 L1 笔记，保留所有原笔记？')))await inspectAll();
      }catch{message('未找到唯一且源记录一致的备份，或文献已变化。请重新核对。');}finally{restore.disabled=false;}};
      line.append(restore);
    }
    if(row.l1Choice)hint.textContent+=' · 本机优先 '+row.l1Choice;
    if(row.structured)hint.textContent+=' · 历史结构化摘要';
    for(const key of row.choices||(row.l1Choice?['']:[])){
      const choose=make('button');choose.textContent=key?'优先阅读 '+key:'撤销阅读偏好';
      choose.onclick=async()=>{try{
        if(await api.chooseL1(row.id,key,()=>confirm((key?'优先使用 '+key:'撤销本机偏好')+'？保留全部笔记，不合并或删除。')))await inspectAll();
      }catch(e){message(e.message);}};
      line.append(choose);
    }
  }
  $('wholeMore').hidden=shown.length<=scanLimit;
  $('historyPlan').hidden=scanFilter!=='higher'||!canPick.length;
  $('wholeIndex').hidden=scanFilter!=='index'||!canPick.length;
  $('wholeFill').hidden=scanFilter!=='ready'||!canPick.length;
  selectionLabel();
  $('wholeSummary').textContent='只读巡检 '+rows.length+' 篇 · 当前显示 '+visible.length+' / '+shown.length+
    ' 篇 · 历史或已移除条目的任务 '+fullReport.orphan.length+' 项。各分类可重叠。';
}
async function inspectAll(){
  if($('wholeScan').disabled)return;
  $('wholeScan').disabled=true;$('wholeReport').hidden=false;fullReport=null;picked.clear();feedback('');
  for(const id of ['wholeRows','wholeFilters'])$(id).replaceChildren();
  for(const id of ['wholeFill','wholeMore','wholeSelect','historyPlan','wholeIndex'])$(id).hidden=true;
  $('wholeSummary').textContent='正在核对文献、附件与已存结果…';
  try{
    fullReport=await api.auditLibrary(n=>{$('wholeSummary').textContent='已只读核对 '+n+' 篇…';});scanLimit=50;
    scanFilter ||= fullReport.rows.some(healthGroups.issues[1])?'issues':fullReport.eligible?'ready':'all';
    showInspection();
  }catch(e){$('wholeSummary').textContent=e.message;}finally{$('wholeScan').disabled=false;}
}
$('wholeSearch').oninput=()=>{if(fullReport)chooseFilter(scanFilter);};
$('wholeScan').onclick=inspectAll;
$('wholeMore').onclick=()=>{scanLimit+=50;showInspection();};
function batch(id,run){
  $(id).onclick=async()=>{
    const report=fullReport,rows=report.rows.filter(r=>picked.has(r.key)&&selectable(r));
    if(!rows.length)return;
    $(id).disabled=true;
    try{await run(report,rows);}catch(e){feedback(e.message);}finally{selectionLabel();}
  };
}
batch('wholeFill',async(r,rows)=>{
  if(!confirm('重新核验并补齐下列阶段？可能调用模型。\n'+rows.map(x=>x.missing.join('、')+' · '+x.title).join('\n')))return;
  const n=await api.recoverAudit(r.token,rows.map(x=>x.key));await inspectAll();feedback('新增 '+n+' 个阶段任务');
});
batch('wholeIndex',async(r,rows)=>{
  const result=await api.repairIndex(rows.map(x=>x.reindex[0].token),lines=>r===fullReport&&confirm(
    '仅重建以下本地 PDF 的 Zotero 全文索引，不替换原文件。索引无法撤销，等待任务可能继续。\n'+lines.join('\n')));
  if(result){await inspectAll();feedback('索引完整 '+result.ok+' 篇，仍需核对 '+result.incomplete+' 篇，跳过 '+result.skipped+' 篇');}
});
batch('historyPlan',async(report,rows)=>{
  const preview=await api.previewHistory(rows.map(r=>r.id));
  const skipped=preview.skipped.map(x=>rows.find(r=>r.id===x.id).title+' · '+x.reason);
  if(report!==fullReport)return;
  feedback(skipped.length?'已跳过\n'+skipped.join('\n'):'已核验 '+rows.length+' 篇');
  if(!preview.items.length)return;
  const titles=preview.items.map(x=>x.missing.join('、')+' · '+x.pdf+' · '+rows.find(r=>r.id===x.id).title);
  if(await api.startHistory(preview.token,preview.items.map(x=>x.key),v=>confirm(
    '依次补齐 '+v.count+' 篇，最多 '+v.stages+' 个阶段。将调用模型并新建独立笔记，保留原笔记和附件。\n'+titles.join('\n')+
    (skipped.length?'\n跳过 '+skipped.length+' 篇，原因见巡检结果。':'')))){
    picked.clear();showInspection();await refreshQueue();
  }
});
$('recoverHeld').onclick=async()=>{
  const job=queueState?.historicalBatch;
  try{
    if(job&&await api.recoverHeld(job.id,v=>confirm('复用 '+v.saved+' 份已存结果，重新请求 '+v.empty+
      ' 份空答复。逐篇补齐后续阶段并继续剩余 '+v.remaining+' 篇，可能调用模型。未通过核对的项目继续暂留。\n'+v.items.join('、'))))await refreshQueue();
  }catch(e){message(e.message);}
};
for(const id of ['resumeHistory','retryHistory'])$(id).onclick=async()=>{
  const job=queueState?.historicalBatch;
  try{
    if(job&&await api.resumeHistory(job.id,id==='retryHistory',v=>confirm(
      (v.retry?'重新请求 '+v.retry+' 的 '+v.stage+'，再':'保留暂留项，')+'继续原批次剩余 '+v.remaining+' 篇？逐篇复核来源，可能调用模型。已有笔记保留。'
    )))await refreshQueue();
  }catch(e){message(reasonLabels[e.message]||e.message);}
};
$('stopHistory').onclick=async()=>{try{if(confirm('停止安排后续阶段？当前已入队的任务可在任务中心取消。')){await api.stopHistory();await refreshQueue();}}catch(e){message(e.message);}};
let auditRows=[];
function auditLabel(row){
  const names={excluded:'已排除或不可写',rating:'评分冲突',cancelled:'主动取消',failed:'任务失败',...labels};
  const issues=row.issues.map(i=>i.split(' ').map(s=>names[s]||s).join(' '));
  if(row.reason)issues.push(row.reason);
  if(row.missing.length)issues.push('缺少 '+row.missing.join('、'));
  if(!row.firstSeen)issues.push('历史记录，仅供核对');
  return issues.join(' · ');
}
async function checkGaps(){
  $('checkGaps').disabled=true;$('fillGaps').disabled=true;$('auditReport').hidden=false;
  $('auditList').replaceChildren();$('auditSummary').textContent='正在核对笔记、评分和任务记录…';
  try{
    const report=await api.auditRecent();auditRows=report.rows.filter(r=>r.eligible);
    $('auditSummary').textContent='核对 '+report.checked+' 篇，识别旧摘要 '+report.historical+' 篇（含同一笔记多版本 '+report.multiple+' 篇），另有 '+report.protectedCount+' 篇受历史保护。可补齐 '+auditRows.length+' 篇。';
    for(const row of [...auditRows,...report.rows.filter(r=>!r.eligible)]){
      const line=make('div');line.className='problem-row';
      line.textContent=(row.eligible?'可补齐 · ':'保留 · ')+row.title+' · '+auditLabel(row);
      const action=(title,run)=>{
        const b=make('button');b.textContent=title;
        b.onclick=async()=>{b.disabled=true;try{await run();}catch(e){message(e.message);}finally{b.disabled=false;}};
        line.appendChild(b);
      };
      action('定位文献',()=>api.locateAudit(row));
      if(row.backupCandidate){
        const preview=make('div');preview.hidden=true;
        action('查看备份摘要',async()=>{
          if(!preview.hidden){preview.hidden=true;return;}
          const summaries=await api.backupSummaries(row);
          preview.replaceChildren();
          for(const text of summaries){const p=make('p');p.textContent=text;preview.appendChild(p);}
          if(!summaries.length)preview.textContent='本机未找到可确认的摘要备份。';
          preview.hidden=false;
        });
        line.appendChild(preview);
      }
      $('auditList').appendChild(line);
    }
    $('fillGaps').disabled=!auditRows.length||!queueState.auto||queueState.paused;
    $('fillGaps').textContent='补齐 '+auditRows.length+' 篇';
  }catch(e){$('auditSummary').textContent=e.message;}
  finally{$('checkGaps').disabled=false;}
}
$('checkGaps').addEventListener('click',checkGaps);
$('fillGaps').addEventListener('click',async()=>{
  const rows=auditRows;
  if(!rows.length||!confirm('按当前评分补齐 '+rows.length+' 篇，最多新增 '+rows.reduce((n,r)=>n+r.missing.length,0)+' 个阶段任务，可能调用模型。已有笔记保留。'))return;
  $('fillGaps').disabled=true;
  try{const n=await api.fillAudit(rows);await refreshQueue();await checkGaps();$('auditSummary').textContent='已新增 '+n+' 个任务。'+$('auditSummary').textContent;}
  catch(e){$('auditSummary').textContent=e.message;}
});
const extraAlerts=['alertQuota','alertModel','alertOffline','alertDelayed','alertRepair','alertDaily'];
for(const id of extraAlerts)$(id).onchange=async()=>{
  const enabled=$(id).checked;
  try{
    if(enabled&&!confirm('通过 Hermes 向默认飞书私聊发送此类提醒？仅包含状态与数量，每日最多一次。'))return;
    await api.alertOption(id,enabled);
    message(enabled?'已开启该类飞书提醒。':'已关闭该类飞书提醒。');
  }catch(e){message(e.message);}finally{await refreshQueue();}
};
for(const id of ['autoFetch','resumePDF','autoRepairPDF','repairDelivery','autoOrganizePDF','autoMinerU'])$(id).onchange=async()=>{
  const enabled=$(id).checked;
  try{
    if(id==='repairDelivery'&&enabled&&!confirm('允许个人库阅读任务在其他来源均未通过时把 DOI 或 PMID 提交聚联？可能消耗额度。仅 Zotero 策略下不会提交。'))return;
    if(id==='autoMinerU'&&enabled&&!confirm('仅用本机已有的 MinerU 解析结果，按页核对后另存同源 ZIP。原空包保留，不自动绑定。新附件将随 Zotero 同步。开启？'))return;
    if(id==='autoOrganizePDF'&&enabled&&!confirm('仅在个人库新增 PDF 后整理同一条目。完全相同的副本或已核实的旧稿和对应 MinerU 缓存将移入回收站。批注合并或转为笔记。历史条目请手动扫描。开启自动整理？'))return;
    if(id==='autoFetch'&&enabled&&!confirm('仅对今后新增的个人库文献自动找全文。按当前策略可能向聚联发送文献信息并消耗额度。确认开启？'))return;
    await api.pipelineOption(id,enabled);
  }catch(e){message(e.message);}finally{await refreshQueue();}
};
$('chooseMinerUFolder').onclick=async()=>{
  try{if(await api.chooseMinerUFolder(window))message('已保存本机目录。更换目录后需重新开启自动重建。');}
  catch(e){message(e.message);}finally{await refreshQueue();}
};
$('recheckPaper').onclick=()=>refresh().catch(e=>message(e.message));
$('restorePDF').onclick=async()=>{
  $('restorePDF').disabled=true;
  try{await api.restorePDF(args);message('附件已恢复。');await refresh();}
  catch(e){message(e.message);}finally{$('restorePDF').disabled=false;}
};
function diagnose(){
  if(initialAction!=='check')return;
  $('diagnosis').hidden=false;$('diagnosticRows').replaceChildren();
  $('restorePDF').hidden=latest.items.length!==1||latest.items[0].input!=='waiting-local-pdf';
  for(const i of latest.items){
    const tasks=latest.tasks.filter(t=>t.scope===i.scope&&t.parent===i.key);
    const info=[i.title,latest.role==='executor'?(latest.paused?'执行已暂停':latest.auto?'自动处理已开启':'自动处理已关闭'):'本机只读，执行进度见 P520 任务中心',
      !i.writable?'不可编辑':i.autoExcluded?exclusionLabel(i.autoExcluded):'未排除',inputLabel(i.input),
      ...['L1','L2','L3'].map(stage=>{const t=tasks.filter(t=>t.stage===stage).at(-1);
        return stage+' · '+labels[i.levels[stage].state]+(t?' · '+taskLabels[t.status]+' '+(reasonLabels[t.reason]||t.reason||''):'');})];
    if(i.audit.reason)info.push(i.audit.reason);
    if(latest.role==='executor'&&!tasks.length&&i.levels.L1.state==='missing')
      info.push(!i.audit.firstSeen?'未记录为新增文献，可手动补齐':auditLabel(i.audit));
    const block=make('pre');block.textContent=info.join('\n');$('diagnosticRows').appendChild(block);
  }
}
async function refresh(){
  latest=await api.view(args,$('recursive').checked);
  diagnose();window.dispatchEvent(new Event('lf-selection-ready'));$('items').replaceChildren();
  for(const i of latest.items){const tr=make('tr');for(const text of [i.title,`${i.rating.value??'未评分'} (${i.rating.source}; ${i.rating.status})`,['L1','L2','L3'].map(s=>s+': '+labels[i.levels[s].state]+(i.levels[s].shared?' / 旧 Note':'')).join('\n')+(i.pdfProgress?'\n找全文 · '+({submitted:'已提交，等待同步',pending:'P520 处理中',waiting_auth:'等待聚联登录',waiting_quota:'等待额度恢复',failed:'失败，请在 P520 重试',review:'请在 P520 核对',cancelled:'已停止'}[i.pdfProgress]||i.pdfProgress):'')+(i.remoteProgress?.length?'\nP520 请求：'+i.remoteProgress.map(r=>'L'+r.level+' '+({submitted:'已提交，等待同步',queued:'已接收，排队中',running:'处理中',waiting:'等待处理',failed:'处理失败',review:'需要核对',syncing:'状态同步中'}[r.state]||r.state)).join('、'):''),exclusionLabel(i.autoExcluded)+(i.audit?'\n'+(i.audit.firstSeen?'首次发现 '+new Date(i.audit.firstSeen).toLocaleString():'无首次发现时间')+'\n'+auditLabel(i.audit):''),inputLabel(i.input)]){const td=make('td');td.textContent=text;tr.appendChild(td);}$('items').appendChild(tr);}
  $('summary').textContent=`选择 ${latest.items.length} 篇。只读预览不会请求模型或改写标签。补齐按有效 Note 判断，待核对条目不会自动重算。`;
  await refreshQueue();
  await renderSourceCatalog();
}
function matchesTaskFilter(t,filter){
  if(t.archived)return filter==='archived';
  return filter==='all'||filter==='attention'&&needsAttention(t)||filter==='active'&&!finished(t)||
    filter==='running'&&['running','ready_to_commit'].includes(t.status)||t.status===filter;
}
function visibleTasks(){const q=$('taskSearch').value.trim().toLowerCase();return (queueState?.tasks||[]).filter(t=>matchesTaskFilter(t,taskFilter)&&(!q||(t.title+' '+t.parent).toLowerCase().includes(q)));}
function renderTaskFilters(){
  const tasks=queueState?.tasks||[];
  for(const button of document.querySelectorAll('[data-task-filter]')){
    const filter=button.dataset.taskFilter,count=tasks.filter(t=>matchesTaskFilter(t,filter)).length,active=filter===taskFilter;
    button.classList.toggle('active',active);button.setAttribute('aria-pressed',String(active));
    const counter=button.querySelector('[data-filter-count]');if(counter)counter.textContent=String(count);
  }
}
function selectionState(){
  const rows=visibleTasks().filter(t=>!t.archived&&!['completed','cancelled'].includes(t.status)),ids=new Set(rows.map(t=>t.id));
  for(const id of selectedTasks)if(!ids.has(id))selectedTasks.delete(id);
  $('selectTasks').checked=rows.length>0&&rows.every(t=>selectedTasks.has(t.id));$('selectTasks').indeterminate=selectedTasks.size>0&&!$('selectTasks').checked;
  $('selectTasks').disabled=!rows.length;
  const visible=visibleTasks(),archiving=taskFilter!=='archived';
  $('archiveVisible').disabled=queueState?.role!=='executor'||!visible.some(t=>finished(t)||t.archived);
  $('archiveVisible').textContent=archiving?'归档当前已结束任务':'恢复当前归档';
  $('checkSaved').disabled=queueState?.paused||queueState?.role!=='executor'||!rows.some(t=>selectedTasks.has(t.id)&&t.canRevalidate);
  $('cancelTasks').disabled=!selectedTasks.size;
  $('acquireMissing').disabled=acquiring||!queueState?.fulltext?.strategy||!rows.some(selectedMissing);
  $('cancelVisibleTasks').disabled=!rows.length;
  $('refreshTasks').disabled=queueState?.paused||queueState?.role!=='executor'||!rows.some(t=>selectedTasks.has(t.id)&&t.status==='waiting'&&/^(waiting-|review-pdf-repair-)/.test(t.reason||''));
  $('retryTasks').disabled=queueState?.paused||queueState?.role!=='executor'||!rows.some(t=>selectedTasks.has(t.id)&&retryable(t));
  $('taskCount').textContent=`${new Set(visible.map(paperKey)).size} 篇 / ${visible.length} 项 · 已选 ${selectedTasks.size} 项`;
  $('queueSection').classList.toggle('has-selection',selectedTasks.size>0);
}
async function operateTasks(ids,action){
  if(action==='cancel'&&ids.length>1&&!confirm('取消所选 '+ids.length+' 个任务？保留已有笔记。'))return;
  if(action==='retry'&&!confirm(`重新请求 ${ids.length} 个任务？将使用当前来源调用模型，已有笔记保留。`))return;
  try{const count=await api.taskAction(ids,action);for(const id of ids)selectedTasks.delete(id);queueSignature='';message(`${action==='cancel'?'已取消':action==='refresh'?'已安排重新检查':action==='revalidate'?'已排队检查已存结果（不调用模型）':'已重新排队'} ${count} 个任务。已有笔记保留。`);await refreshQueue();}catch(e){message(e.message||String(e));}
}
const canPickPDF=t=>repairWaiting(t)&&!/-(notes|protected|prefix|worker|sync|open|changed|concurrent)$/.test(t.reason);
let pickingPDF=false;
async function pickRepairFile(t){
  if(pickingPDF || !confirm('为《'+t.title+'》选择同版全文？核验通过后将备份并替换原 PDF，继续原任务。'))return;
  pickingPDF=true;
  try{
    const pages=await api.repairFromFile(window,t.id);
    if(pages)message('PDF 已修复，共 '+pages+' 页。原件已备份，任务已安排复查。');
  }catch(e){message(reasonLabels[e.message]||e.message);}
  finally{pickingPDF=false;await refreshQueue();}
}
function needsAttention(t){if(t.archived)return false;return t.status==='failed'||t.status==='waiting'&&(/^(review-|waiting-(reading-review|pdf|local-pdf|local-markdown|stale-index|fulltext|main-pdf))/.test(t.reason||''));}
function problemLink(t,description){
  const link=make('button'),title=make('strong');
  link.type='button';link.className='problem-link';
  title.textContent=t.title+' · '+t.stage;
  link.title='在 Zotero 中定位条目';
  link.setAttribute('aria-label',link.title+' · '+title.textContent+(description?' · '+description:''));
  link.appendChild(title);
  if(description){
    const hint=make('span');hint.className='hint';hint.textContent=description;link.appendChild(hint);
  }
  link.addEventListener('click',()=>api.locate(t.id).catch(e=>message(e.message)));
  return link;
}
async function showProblem(t){
  const box=$('problemDetails'),details=make('span');
  details.textContent='正在检查已保存结果…';
  box.replaceChildren(problemLink(t),details);box.hidden=false;box.scrollIntoView({block:'nearest'});
  try{const d=await api.diagnoseTask(t.id),lines=[reasonLabels[t.reason]||t.reason||'需要处理'];
    if(repairWaiting(t))lines.push('处理后点击“复查 PDF”。复查不会绕过下载间隔。PDF 恢复后，原阅读任务会继续。'+repairTime(t));
    else if(!d.saved)lines.push('没有可用的已存模型结果。');
    else if(d.normalizedHeadings)lines.push('标题格式已可自动修复。请检查已存结果，无需重新请求模型。');
    else if(t.reason==='output-missing-sections')lines.push(d.missingSections.length?'缺失或没有正文的必需章节：\n'+d.missingSections.map(x=>'• '+x).join('\n'):'所需章节均可识别；可尝试检查已存结果。');
    else if(t.reason==='review-source-changed'&&d.source){if(d.source.error)lines.push('当前来源：'+(reasonLabels[d.source.error]||d.source.error));else lines.push('PDF 附件：'+(d.source.samePDF?'相同':'不同')+'；已保存 / 当前正文：'+d.source.oldChars+' / '+d.source.currentChars+' 字符。',d.source.same?'正文一致或仅分页符不同；可以检查已存结果。':'正文或来源有变化；核对后可重新请求。');}
    else lines.push('请按任务原因处理；已保存的结果与原有笔记不会被此检查修改。');details.textContent=lines.join('\n');
  }catch(e){details.textContent='无法检查：'+(e.message||String(e));}
}
async function patchMissing(t){
  try{
    const result=await api.patchTask(t.id,names=>confirm('将重新发送同一份原文，仅请求以下缺失章节。原结果将保留。\n'+names.join('\n')+'\n确认调用一次模型？'));
    if(result)message('已保存补全版本，等待复核写入');
  }catch(e){message(e.message);}finally{await refreshQueue();}
}
function renderProblems(){
  const list=$('problemList'),problems=(queueState?.tasks||[]).filter(needsAttention);
  list.replaceChildren();$('problemSection').hidden=!problems.length;
  const more=problems.length>5?'仅显示前 5 项，全部任务见队列的“需处理”。':'';
  $('problemSummary').textContent=problems.length?problems.length+' 个任务需要关注。点击文献标题可在 Zotero 中定位条目。'+more:'目前没有需要处理的任务。';
  for(const t of problems.slice(0,5)){
    const row=make('div');row.className='problem-row';
    const info=problemLink(t,(reasonLabels[t.reason]||t.reason||'需要处理')+repairTime(t));
    const actions=make('div');actions.className='buttons';
    const add=(label,fn,disabled=false)=>{const b=make('button');b.textContent=label;b.disabled=disabled;b.addEventListener('click',fn);actions.appendChild(b);};
    add('查看原因',()=>showProblem(t));const locked=queueState.paused||queueState.role!=='executor';
    if(canPickPDF(t))add('选择 PDF 修复',()=>pickRepairFile(t),locked);
    if(repairWaiting(t))add('复查 PDF',()=>operateTasks([t.id],'refresh'),locked);
    if(t.reason==='output-missing-sections')add('检查局部补全',()=>patchMissing(t),locked);
    if(t.canRevalidate)add('检查已存结果',()=>operateTasks([t.id],'revalidate'),locked);
    if(retryable(t))add('重新请求',()=>operateTasks([t.id],'retry'),locked);
    row.append(info,actions);list.appendChild(row);
  }
}
function renderQueue(){
  renderTaskFilters();selectionState();
  const body=$('tasks'),wrap=body.closest('.queuewrap'),top=wrap.scrollTop,left=wrap.scrollLeft;
  const groups=new Map(),context=new Map();
  for(const t of queueState?.tasks||[]){
    if(t.archived||!finished(t))continue;
    context.set(paperKey(t)+'/'+t.stage,t);
  }
  for(const t of visibleTasks()){
    const key=paperKey(t);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(t);
  }
  const node=(parent,tag,text,cls)=>{
    const el=make(tag);if(text!==undefined)el.textContent=text;
    if(cls)el.className=cls;parent.appendChild(el);return el;
  };
  const buttonFor=(parent,label,fn,disabled=false)=>{
    const b=node(parent,'button',label,'task-action');b.disabled=disabled;
    b.addEventListener('click',()=>Promise.resolve(fn()).catch(e=>message(e.message)));return b;
  };
  function select(parent,tasks,label){
    const ids=tasks.filter(t=>!t.archived&&!finished(t)).map(t=>t.id);
    const cb=node(parent,'input');cb.type='checkbox';cb.disabled=!ids.length;cb.setAttribute('aria-label',label);
    cb.checked=!!ids.length&&ids.every(id=>selectedTasks.has(id));cb.indeterminate=!cb.checked&&ids.some(id=>selectedTasks.has(id));
    cb.addEventListener('change',()=>{for(const id of ids)if(cb.checked)selectedTasks.add(id);else selectedTasks.delete(id);renderQueue();});
  }
  const fragment=document.createDocumentFragment(),locked=queueState?.paused||queueState?.role!=='executor';
  if(!groups.size){
    node(node(fragment,'tr'),'td',taskFilter==='active'?'暂无未结束任务。可切换到已完成、已取消或已归档查看历史。':'没有匹配的任务','empty').colSpan=6;
  }
  for(const [key,rows] of groups){
    const first=rows[0],tr=node(fragment,'tr');
    tr.classList.toggle('task-selected',rows.some(t=>selectedTasks.has(t.id)));
    select(node(tr,'td',undefined,'task-select-cell'),rows,'选择当前筛选内的 '+first.title);
    const title=node(tr,'td',undefined,'task-title-cell');
    buttonFor(title,first.title,()=>api.locate(first.id)).classList.add('paper-link');
    node(title,'span',first.parent,'task-key');
    const summary=rows.find(needsAttention)||rows.find(t=>!finished(t)&&t.reason)||rows.find(t=>t.status==='cancelled');
    if(summary?.reason)node(title,'span',summary.stage+' · '+(reasonLabels[summary.reason]||summary.reason),'task-summary');
    for(const stage of ['L1','L2','L3']){
      const cell=node(tr,'td'),entries=rows.filter(t=>t.stage===stage);
      const t=entries.find(t=>!finished(t))||entries.at(-1);
      if(!t){
        const previous=taskFilter==='archived'?null:context.get(key+'/'+stage);
        if(previous){
          const badge=node(cell,'span',taskLabels[previous.status],'badge '+previous.status+' context-only');
          badge.title='仅展示进度，未包含在当前筛选中';
        }else cell.textContent='—';
        continue;
      }
      node(cell,'span',taskLabels[t.status]||t.status,'badge '+t.status);
      if(entries.length>1)node(cell,'span',entries.length+' 条记录','task-key');
    }
    const open=expandedPapers.has(key);
    const toggle=buttonFor(node(tr,'td'),open?'收起':'详情',()=>{if(open)expandedPapers.delete(key);else expandedPapers.add(key);renderQueue();});
    toggle.setAttribute('aria-expanded',String(open));
    if(!open)continue;
    const details=node(node(fragment,'tr'),'td',undefined,'stage-details');details.colSpan=6;
    for(const t of rows){
      const line=node(details,'div',undefined,'stage-line');
      select(line,[t],'选择 '+t.stage+' '+t.title);
      const info=node(line,'div');
      node(info,'strong',t.stage+' · '+taskLabels[t.status]+' · '+(t.mode==='automatic'?'自动':'手动')+' · 尝试 '+(t.attempts||0)+' 次');
      node(info,'div',(reasonLabels[t.reason]||t.reason||'')+repairTime(t),'hint');
      if(t.status==='waiting'&&t.nextAt&&/^(network-|http-)/.test(t.reason))node(info,'div','下次尝试不早于 '+new Date(Math.max(t.nextAt,queueState.service?.until||0)).toLocaleString(),'hint');
      if(t.provenance){
        const v=t.provenance;
        if(v.possibleCitations?.length)node(info,'div','可能与参考文献序号连写，请核对 · '+v.possibleCitations.join('、'),'hint');
        if(v.changedUnits?.length)node(info,'div','请核对浓度单位 · '+v.changedUnits.join('、'),'hint');
        if(v.unmatchedSeries?.length)node(info,'div','请核对原文，以下编号未在输入中找到 · '+v.unmatchedSeries.join('、'),'hint');
        node(info,'div',[v.model,v.prompt,v.mode,v.pdf,v.attachment,v.characters+' 字符',v.at&&new Date(v.at).toLocaleString(),v.patch?'局部补全':'',v.normalizedHeadings?'已修复标题格式':''].filter(Boolean).join(' · '),'hint');
      }
      for(const call of t.calls||[]){
        const text=[new Date(call.at).toLocaleString(),call.automatic?'自动补全缺失章节':reasonLabels[call.reason]||call.reason,call.effort||'强度未记录',reasonLabels[call.result]||call.result||'未结束',call.ms==null?'':(call.ms/1000).toFixed(1)+' 秒',call.tokens==null?'Token 未报告':call.tokens+' Token'];
        if(call.stream?.requested)text.push(call.stream.done?'流式完成 · '+call.stream.frames+' 个事件 · '+call.stream.contentFrames+' 个正文片段':
          call.stream.format==='json'?'请求流式，返回 JSON':call.result?'流式未完成':'已请求流式');
        node(info,'div',text.filter(Boolean).join(' · '),'hint');
      }
      const actions=node(line,'div',undefined,'task-actions');
      if(needsAttention(t))buttonFor(actions,'查看原因',()=>showProblem(t));
      if(t.archived)continue;
      if(canPickPDF(t))buttonFor(actions,'选择 PDF 修复',()=>pickRepairFile(t),locked);
      if(repairWaiting(t))buttonFor(actions,'复查 PDF',()=>operateTasks([t.id],'refresh'),locked);
      if(t.canRollback)buttonFor(actions,'还原上版笔记',async()=>{
        try{if(await api.rollbackStage(t.id,v=>confirm('恢复 '+v.title+' 重新生成 '+v.stage+' 前的综合笔记正文？保留现有标签和所有附件。')))message('已还原笔记并保留备份');}
        catch(e){message(e.message);}finally{await refresh();}
      },locked);
      if(t.reason==='output-missing-sections')buttonFor(actions,'检查局部补全',()=>patchMissing(t),locked);
      if(t.canRevalidate)buttonFor(actions,'检查结果',()=>operateTasks([t.id],'revalidate'),locked);
      if(retryable(t))buttonFor(actions,'重新请求',()=>operateTasks([t.id],'retry'),locked);
      if(!finished(t))buttonFor(actions,'取消',()=>operateTasks([t.id],'cancel')).classList.add('danger');
    }
  }
  body.replaceChildren(fragment);wrap.scrollTop=top;wrap.scrollLeft=left;
}
function renderAutomation(){
  const q=queueState,active=q.role==='executor'&&q.auto&&!q.paused;
  $('autoMinerU').disabled=!q.cacheFolder;
  $('mineruRepairStatus').textContent=(q.cacheFolder?'已设置本机目录。只使用已解析的同源结果，保留原空包。':'先选择本机 MinerU 的 attachment 目录。不会上传文件或启动解析。')+(q.cacheMessage||'');
  const scan=q.cacheScan;
  if(scan)$('mineruRepairStatus').textContent+=' 本次运行优先检查 '+scan.priority+' 次，常规检查 '+scan.regular+' 次，跳过已修复 '+scan.skipped+' 次，待核对 '+scan.pending+' 个。';
  $('pdfEditions').hidden=q.role!=='executor';
  $('pdfHealth').hidden=q.role!=='executor';
  $('pipelineOptions').hidden=q.role!=='executor';
  for(const id of ['autoFetch','resumePDF','autoRepairPDF','repairDelivery','autoOrganizePDF','autoMinerU'])$(id).checked=q[id];
  for(const id of extraAlerts){$(id).checked=!!q.alerts?.[id];$(id).disabled=!q.publishing;}
  $('auditSection').hidden=q.role!=='executor';
  if(!$('auditReport').hidden)$('fillGaps').disabled=!auditRows.length||!q.auto||q.paused||$('checkGaps').disabled;
  $('auditHint').textContent='检查近 30 天首次发现的文献，历史记录只核对。'+(q.lastAudit?' 上次自动检查 '+new Date(q.lastAudit.at).toLocaleString()+' · 发现缺项 '+q.lastAudit.gaps+' 篇，自动补建 '+(q.lastAudit.repaired||0)+' 项 · 需核对 '+q.lastAudit.review+' 篇':' 定期检查新文献，保护历史记录。');
  $('automationStatus').textContent=active?'自动处理已开启':q.auto&&q.paused?'自动处理已暂停':q.role!=='executor'?'本机仅阅读，未开启自动处理':'自动处理未开启';
  $('automationHint').textContent=active?'Zotero 打开时运行。暂停会同时暂停手动任务。':q.auto&&q.paused?'点击继续即可恢复，原有任务与历史记录保留。':!q.connectionReady?'首次使用：展开高级设置，填写模型连接。':'点击开启，由本机负责后续文献处理。';
  $('automationToggle').textContent=active?'暂停自动处理':!q.connectionReady?'设置并开启':q.auto&&q.paused?'继续自动处理':'开启自动处理';
  $('automationToggle').disabled=automationBusy||q.pairedReader;
  $('saveStart').disabled=!!q.pairedReader;
  $('role').querySelector('option[value="executor"]').disabled=!!q.pairedReader;
  if(q.pairedReader){
    $('automationToggle').textContent='由 P520 执行';
    $('automationHint').textContent='已配对 P520，执行进度见统一任务中心。切换执行设备前请先解除配对。';
  }
  if(q.service?.until){
    $('automationHint').textContent='连续 '+q.service.failures+' 次服务异常，新请求暂缓。恢复运行后，将在 '+new Date(q.service.until).toLocaleString()+' 起按需探测。已存结果可继续检查。';
  }
  $('automationHistory').hidden=!!q.pairedReader;
  $('automationCounts').hidden=!!q.pairedReader;
  $('automationHistory').textContent=q.baseline?`历史保护已启用${Number.isInteger(q.baselineCount)?' · 已记录 '+q.baselineCount+' 篇文献':''}。继续运行不会重建历史记录，已有结果不会重复生成。`:'首次开启只记录当前文献，不批量处理历史文献。';
  $('reviveCancelledOnPDF').checked=q.reviveCancelledOnPDF!==false;$('reviveCancelledOnPDF').disabled=q.role!=='executor';
  const count=status=>q.tasks.filter(t=>!t.archived&&status.includes(t.status)).length;
  $('automationCounts').textContent=`处理中 ${count(['running','ready_to_commit'])} · 排队 / 等待 ${count(['queued','waiting'])} · 失败 ${count(['failed'])}`;
}
function confirmExecutor(){return queueState.role==='executor'||confirm('将本机设为负责处理文献的唯一设备？请确认其他设备及旧方案的自动扫描已暂停，初始同步已完成。');}
async function startAutomation(){
  if(!confirmExecutor())return;
  await api.startAutomation({activateExecutor:true});$('role').value='executor';
  message('自动处理已开启。已有历史记录保留，只补齐符合条件的缺失结果。');
}
$('automationToggle').addEventListener('click',async()=>{
  if(automationBusy)return;automationBusy=true;$('automationToggle').disabled=true;
  try{
    await refreshQueue();
    if(queueState.role==='executor'&&queueState.auto&&!queueState.paused){await api.pause();message('已暂停。已有任务和笔记保留；点击继续可恢复。');}
    else if(!queueState.connectionReady){$('advancedSettings').open=true;$('baseURL').focus();}
    else await startAutomation();
  }catch(e){message(e.message||String(e));}
  finally{automationBusy=false;await refreshQueue();}
});
$('reviveCancelledOnPDF').addEventListener('change',async e=>{try{await api.setPDFCancelPolicy(e.target.checked);message(e.target.checked?'新增 PDF 或评分变化时可自动恢复已取消任务。':'自动触发不会恢复已取消任务；你仍可手动重新提交。');await refreshQueue();}catch(err){message(err.message||String(err));await refreshQueue();}});
$('showTasks').addEventListener('click',()=>{if(!$('dashboard').hidden){$('dashboard').scrollIntoView({behavior:'smooth'});$('boardQuery').focus({preventScroll:true});return;}$('localDetails').open=true;$('queueSection').scrollIntoView({behavior:'smooth'});document.querySelector('[data-task-filter].active')?.focus({preventScroll:true});});
let acquiring=false;
function selectedMissing(t){return selectedTasks.has(t.id)&&!t.archived&&t.status==='waiting'&&t.reason==='waiting-pdf';}
$('findSelected').addEventListener('click',async()=>{
  $('findSelected').disabled=true;
  try{await api.findSelected(window,args,$('recursive').checked);await refresh();}
  catch(e){message(e.message||String(e));}
  finally{await refreshQueue();}
});
const defaultFulltextHint=$('fulltextHint').textContent;
const fulltextWindows={fulltextTasks:'tasks',fulltextDuplicates:'duplicates',fulltextLogin:'login'};
for(const [id,action] of Object.entries(fulltextWindows)){
  $(id).addEventListener('click',async()=>{try{await api.openFulltext(action);}catch(e){message(e.message);}});
}
$('acquireMissing').addEventListener('click',async()=>{
  const tasks=visibleTasks().filter(selectedMissing),count=new Set(tasks.map(paperKey)).size;
  if(!count||acquiring||!confirm('按“'+queueState.fulltext.strategy+'”获取所选 '+count+' 篇全文？使用聚联时会向其提交文献检索信息。'))return;
  acquiring=true;selectionState();
  try{
    const r=await api.acquireMissing(tasks.map(t=>t.id));
    message('Zotero 获取 '+r.native+' 篇，已提交 '+r.queued+' 篇，等待额度 '+r.waitingQuota+' 篇，等待登录 '+r.waitingAuth+' 篇，失败 '+r.failed+' 篇，跳过 '+r.skipped+' 篇。');
    await api.openFulltext('tasks');
  }catch(e){message(e.message);}finally{acquiring=false;await refreshQueue();}
});
async function refreshQueue(){
  if(queueBusy)return;queueBusy=true;
  try{queueState=await api.queue();renderAutomation();const roles={executor:'执行端','reader-standby':'阅读 / 待机',disabled:'停用'};
    $('reasoningSettings').hidden=queueState.role!=='executor'||!queueState.localQwen;
    $('autoPatch').checked=queueState.autoPatch!==false;
    $('autoPatch').disabled=queueState.paused||!queueState.localQwen;
    const job=queueState.historicalBatch;
    $('historyProgress').textContent=job?'历史补齐 · '+job.status+' · 完成 '+job.done+' / '+job.total+' 篇 · 暂留 '+job.held+' 篇'+(job.current?' · '+job.current.split('/').pop():''):'';
    if(job?.held)$('historyProgress').textContent+=' · 最近暂留原因 '+(reasonLabels[job.why]||job.why);
    $('stopHistory').hidden=job?.status!=='分批处理中';
    $('recoverHeld').hidden=!job?.canRecover;
    $('resumeHistory').hidden=!job?.canResume;
    $('retryHistory').hidden=!job?.retry;
    const ft=queueState.fulltext;
    $('fulltextStatus').textContent=ft.message||[ft.strategy,'未结束 '+ft.active+' 篇','等待额度 '+ft.quota+' 篇','等待登录 '+ft.auth+' 篇','失败 '+ft.failed+' 篇',
      ft.auth?'队列已保留，会自动复查。可点击聚联登录':ft.verifiedAt?'API 最近可用 '+new Date(ft.verifiedAt).toLocaleString():'有任务时自动检查登录状态'].join(' · ');
    $('findSelected').textContent=ft.reader?'找全文 · 交给 P520':'找全文';
    $('findSelected').disabled=!(ft.strategy||ft.reader)||!latest?.items?.length;
    $('fulltextTasks').textContent=ft.reader?'本机全文历史':'全文任务中心';
    $('fulltextLogin').hidden=!!ft.reader;
    $('acquireMissing').hidden=!!ft.reader;
    $('fulltextHint').textContent=ft.reader?'查看所选文献的请求状态，请刷新当前选择。远程操作请用统一任务中心，聚联登录在 P520 完成。':defaultFulltextHint;
    for(const id of Object.keys(fulltextWindows))$(id).disabled=!ft.strategy&&!(ft.reader&&id!=='fulltextLogin');
    $('state').textContent=`角色：${roles[queueState.role]} · ${queueState.paused?'已暂停':'运行中'} · 自动化：${queueState.auto?'开启':'关闭'} · 历史基线：${queueState.baseline?'已建立':'未建立'}`;
    const signature=JSON.stringify(queueState);if(signature!==queueSignature){queueSignature=signature;renderProblems();renderQueue();}else selectionState();
  }finally{queueBusy=false;}
}
for(const button of document.querySelectorAll('[data-task-filter]'))button.addEventListener('click',()=>{taskFilter=button.dataset.taskFilter;renderQueue();});
$('taskSearch').addEventListener('input',renderQueue);
$('selectTasks').addEventListener('change',()=>{for(const t of visibleTasks())if(!['completed','cancelled'].includes(t.status)){if($('selectTasks').checked)selectedTasks.add(t.id);else selectedTasks.delete(t.id);}renderQueue();});
$('queueRefresh').addEventListener('click',()=>refreshQueue().catch(e=>message(e.message)));
$('checkSaved').addEventListener('click',()=>operateTasks(visibleTasks().filter(t=>selectedTasks.has(t.id)&&t.canRevalidate).map(t=>t.id),'revalidate'));
$('archiveVisible').addEventListener('click',async()=>{
  const ids=visibleTasks().filter(t=>finished(t)||t.archived).map(t=>t.id),archive=taskFilter!=='archived';
  if(!ids.length||!confirm((archive?'归档':'恢复')+ids.length+' 条已结束记录？不会删除笔记或重新运行。'))return;
  try{await api.archive(ids,archive);await refreshQueue();}catch(e){message(e.message);}
});
$('cancelTasks').addEventListener('click',()=>operateTasks([...selectedTasks],'cancel'));
$('cancelVisibleTasks').addEventListener('click',()=>{const ids=visibleTasks().filter(t=>!['completed','cancelled'].includes(t.status)).map(t=>t.id);if(ids.length&&(ids.length>1||confirm('取消当前显示的未完成任务？')))operateTasks(ids,'cancel');});
$('refreshTasks').addEventListener('click',()=>operateTasks((queueState?.tasks||[]).filter(t=>selectedTasks.has(t.id)&&t.status==='waiting'&&/^(waiting-|review-pdf-repair-)/.test(t.reason||'')).map(t=>t.id),'refresh'));
$('retryTasks').addEventListener('click',()=>operateTasks((queueState?.tasks||[]).filter(t=>selectedTasks.has(t.id)&&retryable(t)).map(t=>t.id),'retry'));
function button(id,fn){$(id).addEventListener('click',async()=>{const el=$(id);el.disabled=true;try{await fn();await refresh();}catch(e){message(e.message||String(e));}finally{el.disabled=false;}});}
function preview(action){
  const level=Number($('level').value);
  if(action==='regenerate' && !level)throw new Error('重新生成前请选择 L1、L2 或 L3');
  const eligible=latest.items.filter(i=>i.writable);
  let planned=0,review=0,waiting=0,repair=0,skip=0;
  for(const i of eligible){
    const goal=level || (i.rating.status==='conflict'?0:i.rating.value===5?3:i.rating.value>=2?2:1);
    const levels=['L1','L2','L3'].slice(0,goal).map(s=>i.levels[s].state);
    if(levels.some(s=>['review','conflict','deleted'].includes(s))){review++;continue;}
    if(levels.includes('complete'))repair++;
    if(action==='regenerate' || levels.includes('missing')){if(typeof i.input==='string')waiting++;else planned++;}else skip++;
  }
  if(action==='retry')return '重新请求所选文献中的失败任务将再次调用模型。建议先检查已存结果。确认重新请求？';
  if(action==='fill'&&latest.role==='reader-standby')return `提交给 P520\n范围：${latest.items.length} 篇，其中可写 ${eligible.length} 篇\n级别：${level?'补齐至 L'+level:'按当前评分'}\n请求会随 Zotero 数据同步到 P520，由 P520 统一运行。请确认本机与 P520 使用同一 Zotero 账号并已启用数据同步。\n`+eligible.map(i=>i.title).slice(0,20).join('\n')+'\n\n确认提交？';
  return `操作：${action}\n范围：${latest.items.length} 篇，其中可写 ${eligible.length} 篇\n级别：${level?'L'+level:'当前评分'}\n预计可推理 ${planned} 篇，等待输入 ${waiting} 篇，待核对 ${review} 篇，已有结果 ${skip} 篇；可核对完成标签 ${repair} 篇。\n修复标签与保护副本均不调用模型。最终执行前会再次核对。\n`+eligible.map(i=>i.title).slice(0,20).join('\n')+'\n\n确认执行？';
}
button('refresh',async()=>message('只读检查完成'));
button('save',async()=>{await api.configure({role:$('role').value,baseURL:$('baseURL').value,model:$('model').value},$('token').value);$('token').value='';message('设置已保存，队列已暂停。');});
button('probe',async()=>message(JSON.stringify(await api.probe(),null,2)));
button('resume',async()=>{if(queueState.auto)throw new Error('自动处理已开启，请使用顶部的继续按钮；如需只处理手动任务，请先关闭自动触发。');await api.resume();message('手动队列已恢复');});
button('pause',async()=>{await api.pause();message('已暂停，旧在途响应不得写回');});
button('saveStart',async()=>{
  if(automationBusy)return;automationBusy=true;
  try{
    await refreshQueue();if(!confirmExecutor())return;
    if(!$('baseURL').value.trim()||!$('model').value.trim())throw new Error('请填写模型服务地址和模型名称');
    await api.configure({role:'executor',baseURL:$('baseURL').value,model:$('model').value},$('token').value);
    $('token').value='';$('role').value='executor';
    await api.startAutomation();$('advancedSettings').open=false;
    message('连接已保存，自动处理已开启。已有历史记录保留。');
  }finally{automationBusy=false;await refreshQueue();}
});
button('autoOff',async()=>{await api.disableAuto();message('自动化已关闭');});
button('saveExclusions',async()=>{const tags=$('excludedTags').value.split(/[,，;；\n]+/).map(value=>value.trim()).filter(Boolean);const result=await api.setExcludedTags(tags);message(`自动排除已保存：${result.tags.length} 个标签。已取消 ${result.cancelled} 个不应继续的自动任务；手动右键运行仍有效。`);await loadExclusions();});
async function runWorkflowAction(action,refreshFirst=true){
  const el=$(action);el.disabled=true;
  try{if(refreshFirst)await refresh();if(confirm(preview(action))){message('正在提交任务…');const result=await api.action(args,$('recursive').checked,action,Number($('level').value));message(result?.submitted!==undefined?`已提交 ${result.submitted} 篇到 P520；${result.alreadyPending} 篇已有待处理请求，${result.alreadyComplete} 篇已有完整结果。请同步 Zotero。`:'操作已提交；请查看队列和条目状态。');await refreshQueue();}}
  catch(e){message(e.message||String(e));}finally{el.disabled=false;}
}
for(const action of ['fill','repair','retry','cancel','regenerate','protect'])$(action).addEventListener('click',()=>runWorkflowAction(action));
button('setFileRole',async()=>{
  const key=$('roleFile').value,role=$('fileRole').value;
  if(key&&confirm('仅在本机保存 '+key+' 的角色？人工标记后保留该条目的 PDF 和缓存，恢复自动识别后解除这项限制。')){
    await api.setPDFRole(args,key,role);message('附件角色已保存');
  }
});
button('saveOCR',async()=>{
  const result=await api.manageOCR(args,$('pdfKey').value,'save',v=>confirm('请确认已核对主文 '+v.pdf+' 的 OCR 文字，共 '+v.pages+' 页、'+v.characters+' 字符。保存本地副本并允许日后恢复缺失索引？'));
  if(result)message('OCR 索引已备份并校验。');
});
button('restoreOCR',async()=>{
  if(confirm('仅在 PDF 匹配、索引文字缺失时恢复。继续？'))message(await api.manageOCR(args,$('pdfKey').value,'restore')?'OCR 索引已恢复并校验。':'没有可恢复的备份，或当前已有索引文字。');
});
button('bind',async()=>{if(!$('pdfKey').value)throw new Error('请选择主文 PDF');if(confirm('确认所选全文来自该主文 PDF，并且正文完整？仅发送文字，不发送图像。')){await api.bind(args,$('pdfKey').value,$('markdownKey').value);message('来源绑定已保存');}});
function clearCachePreview(){cachePreview=null;$('importCache').disabled=true;$('cacheOverride').checked=false;$('cacheOverrideLabel').hidden=true;$('cacheExcerptSection').hidden=true;$('cacheExcerpt').textContent='';$('cacheProvenance').textContent='';}
function updateCacheImport(){const needs=cachePreview&&(cachePreview.missingCount>0||!cachePreview.pdfPages);$('importCache').disabled=!cachePreview||queueState?.role!=='executor'||!!needs&&!$('cacheOverride').checked;}
for(const id of ['pdfKey','cacheKey'])$(id).addEventListener('change',()=>{clearCachePreview();$('cacheStatus').textContent='请选择 PDF 和缓存，然后检查来源与页数。';});
$('cacheOverride').addEventListener('change',updateCacheImport);
$('previewCache').addEventListener('click',async()=>{clearCachePreview();try{const preview=await api.previewMinerU(args,$('pdfKey').value,$('cacheKey').value);cachePreview=preview;const needs=preview.missingCount>0||!preview.pdfPages;$('cacheOverrideLabel').hidden=!needs;
 const missing=preview.missingCount?` · 未发现内容记录 ${preview.missingCount} 页：${preview.missingPages.join('、')}${preview.missingCount>preview.missingPages.length?'…':''}（可能为空白页或未解析）`:'';$('cacheStatus').textContent=`来源键匹配 · 缓存含 ${preview.pages}/${preview.total} 页内容${missing} · PDF 总页数 ${preview.pdfPages??'未知'} · ${preview.characters.toLocaleString('zh-CN')} 字符。${needs?'须先人工核对并勾选确认才能导入。':''}`;
 const displayDate=value=>{const d=new Date(value);return value&&!Number.isNaN(d.getTime())?d.toLocaleString('zh-CN',{hour12:false}):'未知';};$('cacheProvenance').textContent=`缓存记录的原文件：${preview.sourceFilename||'未知'}；缓存解析时间：${displayDate(preview.parsedAt)}；当前 PDF 修改时间：${displayDate(preview.pdfModified)}。附件键与页数匹配不能证明缓存生成后 PDF 未被替换；请核对原文，OCR 可能出错。`;
 $('cacheExcerpt').textContent=preview.excerpt+(preview.truncated?'\n\n……以下内容未在此显示':'');$('cacheExcerptSection').hidden=false;updateCacheImport();}catch(e){clearCachePreview();$('cacheStatus').textContent=e.message||String(e);}});
$('importCache').addEventListener('click',async()=>{if(!cachePreview)return;if(!confirm('附件键和页数不能证明缓存生成后 PDF 未被替换。确认已核对原文、OCR 正文和页数，并同意导入 Markdown 附件与绑定全文？原 PDF 和 ZIP 将保留。'))return;try{const r=await api.importMinerU(args,cachePreview.token,{confirmUnverified:$('cacheOverride').checked});message('已导入并绑定 MinerU 全文：'+r.markdownKey);await refresh();}catch(e){message(e.message||String(e));}});
button('exportConfig',()=>api.exportConfig(window));
button('importConfig',async()=>{if(confirm('导入后重置为待机，清除本机端点、密钥与来源绑定。继续？')){await api.importConfig(window);await loadSettings();message('已导入并重置为待机');}});
$('consolidate').addEventListener('click',()=>openMergePreview());
$('mergeApply').addEventListener('click',async()=>{
  if(mergeBusy)return;if(!mergePreview?.sources){message('请先生成合并预览');return;}
  mergeBusy=true;$('mergeApply').disabled=true;$('mergeClose').disabled=true;document.body.setAttribute('aria-busy','true');
  const planned={selection:mergePreview.rows.map(r=>r.id),collections:[]};mergeProgress({phase:'start',current:0,total:mergePreview.papers,title:''});message('合并已开始。正在核对笔记并创建恢复备份…');
  try{
    const r=await api.consolidate(planned,false,{latestOnly:true,deleteSources:true,onProgress:mergeProgress});
    mergeProgress({phase:'done',current:r.length,total:mergePreview.papers,title:''});
    $('mergeApply').textContent='合并完成';mergePreview=null;message(`已整合 ${r.length} 篇，${r.reduce((n,x)=>n+x.deleted,0)} 条明确识别的原分散笔记已移入回收站。私有备份已完成，可从 Zotero 回收站或备份恢复。`);
  }catch(e){mergeProgress({phase:'error',current:0,total:mergePreview?.papers||1,error:e.message||String(e)},true);message('合并停止：'+(e.message||String(e)));$('mergeApply').disabled=false;}
  finally{mergeBusy=false;$('mergeClose').disabled=false;document.body.removeAttribute('aria-busy');}
});
$('mergeClose').addEventListener('click',()=>{if(mergeBusy)return;$('mergePreviewSection').hidden=true;mergePreview=null;$('mergeApply').textContent='确认合并并移入回收站';message('已关闭合并预览，未修改笔记。');});
button('exportMarkdown',()=>api.exportMarkdown(window,args,$('recursive').checked));
button('report',()=>api.exportReport(window,args,$('recursive').checked));
const effortNames={L1:'快速阅读',L2:'证据卡片',L3:'深度精读',patch:'章节补全'};
function showEfforts(values){
  const box=$('effortRows');box.replaceChildren();
  for(const [key,label] of Object.entries(effortNames)){
    const group=make('fieldset'),legend=make('legend');legend.textContent=key==='patch'?label:key+' · '+label;
    group.appendChild(legend);
    for(const [level,title] of Object.entries({low:'低',medium:'中',xhigh:'最高'})){
      const option=make('label'),radio=make('input');
      radio.type='radio';radio.name='effort-'+key;radio.value=level;radio.checked=values[key]===level;
      radio.onchange=()=>{$('effortFeedback').textContent='尚未保存';};
      option.append(radio,title+' '+level);group.appendChild(option);
    }
    box.appendChild(group);
  }
}
$('autoPatch').onchange=async()=>{try{await api.setAutoPatch($('autoPatch').checked);$('effortFeedback').textContent='自动补全设置已保存';}catch(e){message(e.message);await refreshQueue();}};
$('resetEfforts').onclick=()=>{showEfforts({L1:'medium',L2:'medium',L3:'xhigh',patch:'medium'});$('effortFeedback').textContent='已填入推荐值，尚未保存';};
$('saveEfforts').onclick=async()=>{
  try{
    const values=Object.fromEntries(Object.keys(effortNames).map(k=>[k,document.querySelector('input[name="effort-'+k+'"]:checked')?.value]));
    await api.saveEfforts(values);$('effortFeedback').textContent='已保存，从下一次请求生效';
  }catch(e){$('effortFeedback').textContent=e.message;}
};
async function loadSettings(){
  showEfforts((await api.settings()).config.efforts);
  if(initialAction==='merge'){
    latest=await api.settings();$('role').value=latest.role;$('baseURL').value=latest.config.baseURL;$('model').value=latest.config.model;await loadExclusions();await refreshQueue();await openMergePreview();return;
  }
  await refresh();$('role').value=latest.role;$('baseURL').value=latest.config.baseURL;$('model').value=latest.config.model;await loadExclusions();
  const levels={'fill-rating':'0','fill-l1':'1','fill-l2':'2','fill-l3':'3'};
  if(initialAction in levels){$('level').value=levels[initialAction];await runWorkflowAction('fill',false);}else if(initialAction==='check')message('当前选择只读检查完成，没有提交任务。');
}
loadSettings().then(()=>{queueTimer=setInterval(()=>refreshQueue().catch(e=>message(e.message)),3000);}).catch(e=>message(e.message));
window.addEventListener('unload',()=>clearInterval(queueTimer));

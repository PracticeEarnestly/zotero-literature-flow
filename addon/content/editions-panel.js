/* SPDX-License-Identifier: AGPL-3.0-or-later */
(()=>{
  let preview,busy=false,stop=false;
  const summary=s=>$('editionSummary').textContent=s;
  const boxes=()=>[...$('editionRows').querySelectorAll('input')];
  const bulk=()=>boxes().filter(b=>b.dataset.review!=='yes');
  const chosen=()=>boxes().filter(b=>b.checked).map(b=>Number(b.value));
  const progress=(i,n)=>summary('处理中 '+i+' / '+n);
  const stopped=()=>stop||window.closed;
  function update(){
    const n=chosen().length;
    const batch=bulk(),selected=batch.filter(b=>b.checked).length;
    $('editionAll').checked=!!selected&&selected===batch.length;
    $('editionAll').indeterminate=!!selected&&selected<batch.length;
    $('editionAll').disabled=busy||!batch.length;
    for(const b of boxes())b.disabled=busy;
    $('editionApply').disabled=busy||!n;
    $('editionApply').textContent='整理所选（'+n+'）';
  }
  async function execute(fn){
    if(busy)return;
    busy=true;stop=false;
    const set=()=>{for(const id of ['editionSelection','editionLibrary','editionHistory','editionAll'])$(id).disabled=busy;
      $('editionStop').hidden=!busy;update();};
    set();
    try{await fn();}catch(e){summary(e.message);}finally{busy=false;set();}
  }
  function row(...parts){
    const tr=make('tr');
    for(const value of parts){
      const cell=make('td');
      if(typeof value==='string')cell.textContent=value;else cell.appendChild(value);
      tr.appendChild(cell);
    }
    $('editionRows').appendChild(tr);
  }
  const details=r=>(r.equivalence?'逐页一致 '+r.equivalence.pages+' 页 · '+(r.equivalence.marked?'保留内嵌批注原件 · ':''):'')+
    (r.backups?'独立备份 '+r.backups+' 个缓存包 · ':'')+(r.tocCount?'相同目录 '+r.tocCount+' 份 · ':'')+
    (r.damage?(r.damage.prefix?'截断前段一致':'损坏文件需单独核对')+' · ':'')+'回收 '+(r.pdfs||r.sources.length)+' 份 PDF、'+r.zips+' 份缓存 · 合并 '+r.moved+' 条批注 · 存档 '+r.notes+' 条'+(r.excluded?' · 另保留 '+r.excluded+' 份':'');
  const reset=()=>{
    $('editionRows').replaceChildren();$('editionActions').hidden=true;$('editionTable').hidden=true;
  };
  for(const id of ['editionSelection','editionLibrary'])$(id).onclick=()=>execute(async()=>{
    reset();summary('正在扫描本地附件…');
    preview=await api.scanEditions(args,$('recursive').checked,id==='editionLibrary',progress,stopped);
    for(const r of preview.rows){
      if(r.reason){row('保留',r.title,r.reason);continue;}
      const box=make('input');box.type='checkbox';box.value=r.id;box.onchange=update;
      if(r.equivalence?.marked||r.damage&&!r.damage.prefix)box.dataset.review='yes';
      box.setAttribute('aria-label','整理 '+r.title);
      row(box,r.title+' · 保留 '+r.keeper,details(r)+' · 副本 '+r.sources.join('、'));
    }
    $('editionTable').hidden=!preview.rows.length;$('editionActions').hidden=!boxes().length;
    summary((stop?'已停止。':'')+(preview.auxiliary?'已另保留含辅助材料的 '+preview.auxiliary+' 篇。':'')+'多 PDF 文献 '+preview.rows.length+' 篇，可整理 '+boxes().length+' 篇，其中需单独核对 '+(boxes().length-bulk().length)+' 篇。预览有效期 30 分钟。');
  });
  $('editionStop').onclick=()=>{stop=true;summary('正在停止…');};
  $('editionAll').onchange=()=>{for(const b of bulk())b.checked=$('editionAll').checked;update();};
  $('editionApply').onclick=()=>execute(async()=>{
    const ids=chosen(),rows=preview.rows.filter(r=>ids.includes(r.id));
    const sum=fn=>rows.reduce((s,r)=>s+fn(r),0);
    if(!confirm('将整理 '+ids.length+' 篇文献，'+details({pdfs:sum(r=>r.sources.length),backups:sum(r=>r.backups),zips:sum(r=>r.zips),
      moved:sum(r=>r.moved),notes:sum(r=>r.notes)})+'。操作可能同步到其他设备。确认继续？'))return;
    const review=r=>!stopped()&&(r.equivalence?.marked?
      confirm([r.title,'保留带标记原件 '+r.keeper,'已核对 '+r.equivalence.pages+' 页，正文一致。','确认将无标记副本 '+r.sources.join('、')+' 移入回收站？'].join('\n')):
      confirm([r.title,'保留 '+r.keeper+'（'+r.damage.pages+' 页）',
      '拟回收 '+r.damage.key+' · '+r.damage.filename,
      '损坏文件与完整主文的字节不同，可能属于不同版本，无法排除内嵌批注。请独立核对来源和内容。',
      '已核实属于同一文献且没有需要保留的独有内容，备份后移入回收站？'].join('\n')));
    const results=await api.applyEditions(preview.token,ids,progress,stopped,review);
    reset();
    for(const r of results)row(r.journal?'已整理':'已保留',rows.find(v=>v.id===r.id).title,r.reason||'可在整理历史中撤销');
    $('editionTable').hidden=false;
    summary('已整理 '+results.filter(r=>r.journal).length+' / '+ids.length+' 篇。'+(stop?'已停止。':''));
    await refreshQueue();
  });
  async function history(){
    reset();
    const records=await api.editionHistory();
    for(const r of records){
      let action='已撤销';
      if(r.status!=='restored'){
        action=make('button');action.textContent=r.status==='prepared'?'核对并撤销':'撤销';
        action.onclick=()=>execute(async()=>{
          if(!confirm('恢复回收站内的副本及缓存，移回批注，将本次生成且未改动的存档笔记移入回收站。该文献将停止自动整理。确定撤销？'))return;
          await api.undoEdition(r.id);await history();summary('已撤销，恢复的副本不会再次自动整理。若其他插件清除了缓存，可点“补回缺失缓存”。');
        });
      }
      if(r.status==='restored'&&r.backups){
        action=make('button');action.textContent='补回缺失缓存';
        action.onclick=()=>execute(async()=>{
          if(!confirm('检查原 PDF 和备份，仅补回缺失的 ZIP 附件，不覆盖已有文件。继续？'))return;
          const count=await api.restoreEditionCaches(r.id);
          summary('已补回 '+count+' 个缓存包。');
        });
      }
      row(action,r.title+' · '+new Date(r.at).toLocaleString(),(r.automatic?'自动 · ':'手动 · ')+details(r));
    }
    $('editionTable').hidden=!records.length;summary('本机共 '+records.length+' 次整理。清空回收站或编辑批注后可能无法撤销。');
  }
  $('editionHistory').onclick=()=>execute(history);
})();

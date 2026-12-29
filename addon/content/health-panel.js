/* SPDX-License-Identifier: AGPL-3.0-or-later */
(()=>{
  const source={local:'本地文件',original:'原地址',zotero:'Zotero',oa:'开放获取',jlss:'聚联',restore:'撤销操作'};
  const labels={unknown:'无法确认或超过 64 MiB',missing:'本机缺少文件，请先同步',ambiguous:'多份主文或已绑定，请人工核对',
    protected:'链接文件或只读',open:'请关闭阅读器后重扫',notes:'有批注或附件笔记，已保护',prefix:'原件过短或文件头缺失',
    damaged:'疑似截断，可尝试修复',restored:'已撤销，可手动再次修复'};
  let busy=false,stop=false,scan=null;
  const summary=text=>$('healthSummary').textContent=text;
  const row=(body,values)=>{
    const tr=make('tr');
    for(const value of values){
      const cell=make('td');
      if(typeof value==='string')cell.textContent=value;else cell.appendChild(value);
      tr.appendChild(cell);
    }
    body.appendChild(tr);
  };
  const boxes=()=>Array.from($('healthRows').querySelectorAll('input'));
  const chosen=()=>boxes().filter(b=>b.checked);
  function update(){
    const all=boxes(),n=chosen().length,limit=scan?.limit||0;
    $('healthAllLabel').textContent=limit&&all.length>limit?'勾选前 '+limit+' 项':'全选可修复项';
    $('healthAll').checked=n>0&&n===Math.min(limit,all.length);
    $('healthAll').indeterminate=n>0&&n<Math.min(limit,all.length);
    $('healthAll').disabled=busy||!all.length;
    $('repairSelected').disabled=busy||!n;
    $('repairSelected').textContent='修复所选（'+n+'）';
    for(const b of all)b.disabled=busy||(!b.checked&&n>=limit);
    for(const b of $('healthRows').querySelectorAll('button'))b.disabled=busy;
  }
  async function migrate(r,fromDisk){
    const review=info=>!stopped()&&confirm([
      '确认将 '+info.count+' 条批注迁移到修复后的同版 PDF？',
      '《'+info.title+'》 · '+info.key,
      source[info.source]+' · '+info.pages+' 页，已核对 '+info.quotes+' 条引文。',
      '涉及 PDF 第 '+info.pageNumbers.slice(0,18).join('、')+(info.pageNumbers.length>18?' 等':'')+' 页。',
      '将备份原件并保留原附件键和批注链接。请在修复后核对位置，尤其是手写和图片批注。变更可能同步至其他设备。'
    ].join('\n'));
    summary(fromDisk?'请选择同版文件，核验后再确认。':'正在联网核验同版文件，不新增聚联传递…');
    try{
      const result=await api.migratePDF(window,scan.token,r.reviewID,fromDisk,review,stopped);
      if(!result){summary('已取消选择文件。');return;}
      r.result='已修复 · '+result.pages+' 页，保留 '+result.count+' 条批注';
      summary(r.result+'。请打开 PDF 核对位置。');
      await refreshQueue();
    }catch(e){r.result=reasonLabels[e.message]||e.message;throw e;}
    finally{if(r.result){delete r.reviewID;render();}}
  }
  function render(){
    const body=$('healthRows');body.replaceChildren();
    for(const r of scan.rows){
      let box='—';
      if(r.id){
        box=make('input');box.type='checkbox';box.value=r.id;
        box.setAttribute('aria-label','修复 '+r.title);box.onchange=update;
      }
      if(r.reviewID){
        box=make('div');box.className='buttons';
        for(const [label,local] of [['联网核对',false],['选同版文件',true]]){
          const button=make('button');button.textContent=label;
          button.onclick=()=>execute(()=>migrate(r,local));box.appendChild(button);
        }
      }
      row(body,[box,r.title+' · '+r.pdf,r.result||(r.reviewID?r.count+' 条批注，需单独确认':labels[r.reason]||reasonLabels[r.reason]||r.reason)]);
    }
    $('healthResults').hidden=!scan.rows.length;
    update();
  }
  async function execute(fn,cancellable=true){
    if(busy)return;
    busy=true;stop=false;
    $('stopHealth').hidden=!cancellable;
    const controls=['scanSelection','scanLibrary','repairHistory','revealBackups'];
    for(const id of controls)$(id).disabled=true;
    update();
    try{await fn();}
    catch(e){summary(reasonLabels[e.message]||e.message||'操作失败，请复查');}
    finally{
      busy=false;$('stopHealth').hidden=true;
      for(const id of controls)$(id).disabled=false;
      update();
    }
  }
  $('stopHealth').onclick=()=>{stop=true;summary('已请求停止，等待当前检查结束…');};
  const stopped=()=>stop||window.closed;
  $('healthAll').onchange=()=>{boxes().forEach((b,i)=>{b.checked=$('healthAll').checked&&i<scan.limit;});update();};
  for(const id of ['scanSelection','scanLibrary'])$(id).onclick=()=>execute(async()=>{
    $('healthResults').hidden=$('healthBackups').hidden=true;
    summary('正在扫描…');
    scan=await api.scanPDFs(args,$('recursive').checked,id==='scanLibrary',n=>summary('已检查 '+n+' 份 PDF'),stopped);
    render();
    summary((scan.stopped?'已停止。':'')+'检查 '+scan.checked+' 份主文，标记正常 '+scan.ok+' 份，需关注 '+scan.rows.length+' 份，可批量修复 '+boxes().length+' 份，需确认批注 '+scan.rows.filter(r=>r.reviewID).length+' 份。每批上限 '+scan.limit+' 份。');
  });
  $('repairSelected').onclick=()=>execute(async()=>{
    const ids=chosen().map(b=>b.value);
    if(!ids.length||!confirm('尝试修复 '+ids.length+' 份 PDF？将联网查找同版文件，先备份再替换。不会新增聚联传递。'))return;
    const results=await api.repairBatch(scan.token,ids,n=>summary('已处理 '+n+' / '+ids.length+' 份'),stopped);
    for(const item of results){
      const r=scan.rows.find(v=>v.id===item.id);
      delete r.id;
      r.result=item.reason==='repaired'?'已修复 · '+source[item.source]+' · '+item.pages+' 页':
        (reasonLabels[item.reason]||item.reason).replace('已安排重试。','稍后可重扫。');
    }
    render();
    const n=results.filter(v=>v.reason==='repaired').length;
    summary('成功 '+n+' 份，未修复 '+(results.length-n)+' 份，未处理 '+(ids.length-results.length)+' 份。需要时请重新扫描。');
    await refreshQueue();
  });
  async function history(){
    $('healthResults').hidden=true;
    const rows=await api.repairHistory(),body=$('backupRows');body.replaceChildren();
    $('healthBackups').hidden=false;
    for(const record of rows){
      let action=record.undone?'已撤销':record.status!=='committed'?'写入未确认':'缺少备份';
      if(record.available&&!record.undone&&record.status==='committed'){
        action=make('button');action.textContent='恢复备份';
        action.onclick=()=>execute(async()=>{
          if(!confirm('恢复《'+record.title+'》的备份？'+(record.annotationCount?'将保留 '+record.annotationCount+' 条批注，恢复后可能无法阅读。':'')+'该文件可能损坏。当前文件将另存备份，变更可能同步到其他设备。'))return;
          await api.undoRepair(record.id);await history();summary('已恢复备份。当前文件也已保留。');await refreshQueue();
        },false);
      }
      row(body,[record.title,dateLabel(record.at)+' · '+source[record.source]+(record.annotationCount?' · '+record.annotationCount+' 条批注':'')+(record.pages?' · '+record.pages+' 页':''),
        record.available?(record.size/1048576).toFixed(2)+' MiB':'不可用',action]);
    }
    summary('共 '+rows.length+' 条本机记录，备份占用 '+(rows.reduce((n,r)=>n+(r.available?r.size:0),0)/1048576).toFixed(2)+' MiB。');
  }
  $('revealBackups').onclick=()=>execute(()=>api.revealBackups(),false);
  $('repairHistory').onclick=()=>execute(history,false);
})();

/* SPDX-License-Identifier: AGPL-3.0-or-later */
(()=>{
  const stages=['PDF','L1','L2','L3'];
  const states={...taskLabels,done:'已获取',waiting_auth:'等待登录',waiting_quota:'等待额度',native_search:'查找中',
    pending:'传递中',submitted:'已提交',downloading:'下载中',review:'需核对'};
  const filters={active:'未结束',running:'运行中',waiting:'自动等待',attention:'需处理',locked:'仅读保护',failed:'失败',finished:'已结束',all:'全部任务',archived:'已归档'};
  const actions={revalidate:'恢复已存结果',retry:'重试失败',cancel:'取消未完成',refresh:'复查等待项',archive:'归档记录',restore:'恢复显示'};
  const operations={revalidate:'boardSaved',retry:'boardRetry',cancel:'boardCancel',refresh:'boardRefresh',archive:'boardArchive',restore:'boardRestore'};
  const ended=r=>['done','completed','cancelled'].includes(r.state);
  const problem=r=>r.checkSeries||r.checkUnits||r.reason!=='waiting-reading-only'&&(r.decision||r.fetchProblem||r.hold||['failed','review'].includes(r.state)||/^review-/.test(r.reason));
  let stageFilter='all';
  const inStage=r=>stageFilter==='all'||stageFilter===r.stage;
  const matches=(r,f)=>inStage(r)&&(f==='archived'?r.archived:!r.archived&&(f==='all'||f==='active'&&!ended(r)||
    f==='attention'&&problem(r)||f==='failed'&&r.state==='failed'||f==='waiting'&&r.state.startsWith('waiting')&&!problem(r)&&r.reason!=='waiting-reading-only'||
    f==='locked'&&r.reason==='waiting-reading-only'||f==='running'&&['running','ready_to_commit','native_search','submitted','pending','downloading'].includes(r.state)||f==='finished'&&ended(r)));
  const eligible=(r,a)=>a==='restore'?r.archived:!r.archived&&(a==='archive'?ended(r)||r.state==='failed':a==='retry'?r.state==='failed'&&r.available:
    a==='cancel'?!ended(r)&&r.state!=='review'&&(r.stage!=='PDF'||r.state!=='failed'):
    a==='revalidate'?r.available&&r.canRevalidate:a==='refresh'&&!r.decision&&r.available&&r.state==='waiting'&&/^(waiting-|review-pdf-repair-)/.test(r.reason));
  const label=r=>r.reason==='waiting-reading-only'?'仅读':r.decision?'需确认':r.state==='waiting_auth'?'等待登录':states[r.state]||r.state;
  const review=r=>[r.checkCitation?'GEO 编号可能与参考文献序号连写':'',r.checkSeries?'GEO 编号未在输入中找到':'',r.checkUnits?'浓度单位与输入不一致':''].filter(Boolean).join('、');
  const reason=r=>review(r)?review(r)+'，请核对':r.pdfRetryAt&&r.state==='waiting'?(reasonLabels[r.reason]||'PDF 下载暂缓')+' 下次检查不早于 '+time(r.pdfRetryAt):r.hold?'已关闭自动继续，可手动复查':r.fetchProblem?'自动获取未确认，请检查全文记录':({'native-missing':'Zotero 未找到全文','jlss-failed':'聚联获取失败，详见全文记录','pdf-download':'下载异常，请核对附件'})[r.reason]||reasonLabels[r.reason]||states[r.reason]||r.reason||'';
  const time=at=>at?new Date(at).toLocaleString('zh-CN',{hour12:false}):'暂无记录';
  const pageSize=50;
  let page=0;
  const when=at=>at?new Date(at).toLocaleTimeString('zh-CN',{hour12:false}):'暂无记录';
  function alerts(d){
    const list=[];
    if(d.paused)list.push('已暂停，请在执行端继续');
    if(d.auth)list.push(d.auth+' 篇等待登录，请在 P520 完成聚联手机验证');
    if(d.quota)list.push(d.quota+' 篇等待额度，保留至计划重试时间');
    if(d.until>Date.now())list.push('模型请求暂缓至 '+time(d.until));
    const delayed=new Set(d.rows.filter(r=>!r.archived&&!ended(r)&&!problem(r)&&!r.decision&&
      !['waiting_quota','waiting_auth'].includes(r.state)&&r.history?.length&&
      Date.now()-Number(r.history.at(-1).at)>86400000).map(r=>r.key));
    if(delayed.size)list.push(delayed.size+' 篇超过 24 小时未变化，可查看历史');
    return list;
  }
  const add=(el,tag,text)=>{const node=make(tag);node.textContent=text;el.appendChild(node);return node;};
  let data,refreshAgain=false,loading=false,working=false,filter='active',selectedOnly=initialAction==='check',offline=true,visible=[],signature='';
  const selectedKeys=new Map();
  const stale=()=>offline||!data||data.busy||Math.abs(Date.now()-data.at)>30000;
  const revision=p=>p.rows.map(r=>r.token).join('/');
  function targets(action){
    return visible.filter(p=>selectedKeys.get(p.key)===revision(p)).flatMap(p=>p.rows.filter(r=>matches(r,filter)&&eligible(r,action)));
  }
  function buttons(){
    const n=selectedKeys.size;
    $('boardCount').textContent='已选 '+n+' / '+visible.length+' 篇 · '+(stageFilter==='all'?'全部阶段':stageFilter);
    $('retryAll').disabled=working||stale()||data.paused||!visible.some(p=>p.rows.some(r=>matches(r,filter)&&eligible(r,'retry')));
    $('archiveAll').disabled=working||stale()||!visible.some(p=>p.rows.some(r=>matches(r,filter)&&eligible(r,'archive')));
    $('retryAll').hidden=$('retryAll').disabled||n>0;
    $('archiveAll').hidden=$('archiveAll').disabled||n>0||filter!=='finished';
    $('safePick').hidden=!visible.some(p=>p.rows.some(r=>matches(r,filter)&&eligible(r,'revalidate')));
    $('safePick').disabled=working||stale()||data.paused;
    $('boardCheck').checked=!!n&&n===visible.length;$('boardCheck').indeterminate=n>0&&n<visible.length;
    $('boardCheck').disabled=!visible.length||working;
    for(const [a,id] of Object.entries(operations)){
      const count=targets(a).length;
      $(id).disabled=working||stale()||!count||(!['archive','restore'].includes(a)&&data.paused);
      $(id).hidden=!visible.some(p=>p.rows.some(r=>matches(r,filter)&&eligible(r,a)));
      $(id).textContent=actions[a]+(count?' ('+count+')':'');
    }
  }
  function usage(c){
    const stream=c.stream;
    const transport=stream?.requested?(stream.done?'流式完成 · '+stream.frames+' 个事件':
      stream.format==='json'?'请求流式，返回 JSON':c.result?'流式未完成':'已请求流式'):'';
    return [c.effort||'强度未记录',transport,c.ms!=null?Math.round(c.ms/1000)+' 秒':'',
      c.tokens!=null?c.tokens.toLocaleString()+' Token':c.result?'Token 未报告':''].filter(Boolean).join(' · ');
  }
  function history(p){
    const lines=[];
    for(const r of p.rows){
      const prefix=r.stage+' · ';
      if(review(r))lines.push({at:r.history?.at(-1)?.at,detail:prefix+reason(r)});
      for(const e of r.history||[])lines.push({at:e.at,detail:prefix+(states[e.state||e.status]||e.state||e.status)+' '+(reasonLabels[e.reason]||e.reason||'')});
      for(const c of r.calls||[])lines.push({at:c.at,detail:prefix+(c.patch?'章节补全 ':'模型请求 ')+(c.result==='received'?'已返回':reasonLabels[c.result]||c.result||'等待结果')+' · '+usage(c)});
      if(!r.history?.length)lines.push({detail:prefix+label(r)+' '+reason(r)});
      if(!ended(r)&&!r.decision&&r.nextAt>Date.now())lines.push({at:r.nextAt,detail:prefix+'下次复查（预计）'});
      if(r.retryAfter)lines.push({at:r.retryAfter,detail:prefix+'计划复查额度'});
    }
    const box=$('boardHistory');$('boardInspector').hidden=false;
    box.textContent=p.title+' · '+p.key+'\n'+lines.sort((a,b)=>+new Date(b.at||0)-new Date(a.at||0)).map(e=>(e.at?time(e.at):'旧记录')+'  '+e.detail).join('\n');
    box.scrollIntoView({block:'nearest'});
  }
  function render(){
    if(!data)return;
    const query=$('boardQuery').value.trim().toLowerCase(),groups=new Map();
    const keys=new Set((latest?.items||[]).filter(i=>i.scope===data.account).map(i=>i.key));
    for(const r of data.rows){
      if(selectedOnly&&!keys.has(r.key))continue;
      if(!groups.has(r.key))groups.set(r.key,{key:r.key,title:r.title,rows:[]});
      groups.get(r.key).rows.push(r);
    }
    const papers=[...groups.values()].filter(p=>!query||[p.title,p.key,...p.rows.flatMap(r=>[label(r),reason(r)])].join(' ').toLowerCase().includes(query));
    $('boardStages').replaceChildren();
    for(const id of ['all',...stages]){
      const button=add($('boardStages'),'button',id==='all'?'全部阶段':id);
      button.setAttribute('aria-pressed',String(stageFilter===id));
      button.onclick=()=>{page=0;stageFilter=id;selectedKeys.clear();render();};
    }
    $('boardFilters').replaceChildren();
    const show=(p,id)=>p.rows.some(r=>matches(r,id))&&(id!=='finished'||!p.rows.some(r=>matches(r,'active')));
    for(const [id,name] of Object.entries(filters)){
      const n=papers.filter(p=>show(p,id)).length;
      const button=add($('boardFilters'),'button',name+' '+n);
      button.setAttribute('aria-pressed',String(filter===id));button.onclick=()=>{page=0;filter=id;selectedKeys.clear();render();};
    }
    $('boardSelection').disabled=!keys.size&&!selectedOnly;
    $('boardSelection').setAttribute('aria-pressed',String(selectedOnly));
    visible=papers.filter(p=>show(p,filter)).reverse();
    const body=$('boardRows'),scroller=$('boardScroll'),y=scroller.scrollTop;
    const fragment=document.createDocumentFragment();
    const versions=new Map(visible.map(p=>[p.key,revision(p)]));
    for(const [key,rev] of selectedKeys)if(versions.get(key)!==rev)selectedKeys.delete(key);
    const pages=Math.max(1,Math.ceil(visible.length/pageSize));page=Math.max(0,Math.min(page,pages-1));
    $('boardPages').hidden=pages<2;
    $('boardPage').textContent='第 '+(page+1)+' / '+pages+' 页 · 共 '+visible.length+' 篇';
    $('boardPrev').disabled=!page;$('boardNext').disabled=page+1>=pages;
    $('boardHint').textContent=(pages>1?'全选覆盖所有筛选页。':'')+'仅操作筛选内的阶段。点击标题定位，点击已完成的级别打开笔记。';
    for(const p of visible.slice(page*pageSize,(page+1)*pageSize)){
      const tr=make('tr'),check=make('input');check.type='checkbox';check.setAttribute('aria-label','选择 '+p.title);
      check.checked=selectedKeys.has(p.key);
      tr.classList.toggle('task-selected',check.checked);
      check.disabled=working;
      check.onchange=()=>{tr.classList.toggle('task-selected',check.checked);if(check.checked)selectedKeys.set(p.key,revision(p));else selectedKeys.delete(p.key);buttons();};
      add(tr,'td','').appendChild(check);
      const cell=add(tr,'td',''),title=add(cell,'button',p.title);title.className='boardTitle';
      title.disabled=p.rows.every(r=>!r.available);title.title=title.disabled?'执行端原条目不可用':'定位 '+p.key;title.onclick=()=>api.locatePaper(p.key).catch(e=>message(e.message));
      const issues=[...new Set(p.rows.filter(r=>!r.archived&&!ended(r)&&r.reason!==r.state).map(reason).filter(Boolean))];
      for(const r of p.rows)if(review(r)&&!r.archived)issues.push(r.stage+' '+reason(r));
      const planned=p.rows.filter(r=>!r.archived&&!ended(r)&&!r.decision).map(r=>Number(r.retryAfter||r.pdfRetryAt||r.nextAt)).filter(t=>t>Date.now());
      if(planned.length)issues.push('预计复查 '+time(Math.min(...planned)));
      add(cell,'div',[p.key,...(title.disabled?['原条目不可用 · 仅保留历史']:[]),...issues].join(' · ')).className='hint';
      for(const stage of stages){
        if(stage==='L1'){
          const cache=add(tr,'td',p.rows[0].mineru||'—');
          cache.title='根据附件名匹配主文键，仅提示缓存存在，未验证页数与内容';
        }
        const rows=p.rows.filter(r=>r.stage===stage);
        const row=rows.find(r=>matches(r,filter)&&!ended(r))||rows.find(r=>matches(r,filter))||rows.find(r=>!r.archived)||rows.at(-1);
        const file={missing:'未附加',multiple:'多份 PDF',attached:'已附加',sync:'待同步',unknown:'待检查'}[p.rows[0].pdf];
        const td=add(tr,'td',row?label(row)+(row.archived?' (归档)':''):stage==='PDF'&&file?file:'—');
        if(row){
          td.classList.toggle('boardMuted',!matches(row,filter));
          const call=row.calls?.at(-1);
          td.title=[reason(row),call&&usage(call)].filter(Boolean).join(' · ');
          if(problem(row)&&matches(row,filter))td.classList.add('boardProblem');
          if(row.available&&row.state==='completed'&&stage!=='PDF'){
            const label=td.textContent;td.textContent='';
            const note=add(td,'button',label);
            note.className='noteLink';note.title='在本机打开 '+stage+' 笔记';
            note.onclick=()=>api.openStage(p.key,stage).catch(e=>message(e.message));
          }else if(matches(row,filter))td.classList.add('boardMatch');
          if(call?.effort)add(td,'div',(call.patch?'补全 ':'')+call.effort).className='hint';
        }
      }
      add(add(tr,'td',''),'button','历史').onclick=()=>history(p);
      fragment.appendChild(tr);
    }
    const empty=!visible.length;
    for(const id of ['boardScroll','boardBulk','boardHint'])$(id).hidden=empty;
    $('boardEmpty').hidden=!empty;
    if(empty)$('boardEmpty').textContent=selectedOnly?'所选文献暂无符合条件的任务，请检查同步或筛选范围。':
      !query&&filter==='active'&&stageFilter==='all'?'当前没有未结束的任务。选择「全部」查看历史记录。':'没有符合条件的任务，请调整阶段或状态筛选。';
    body.replaceChildren(fragment);scroller.scrollTop=y;buttons();
  }
  async function update(){
    if(working)return;
    if(loading){refreshAgain=true;return;}
    loading=true;
    try{
      const value=await api.dashboard();
      if(working)return;
      $('dashboard').hidden=!value;
      if(!value){data=null;offline=true;signature='';selectedKeys.clear();$('boardInspector').hidden=true;$('boardRows').replaceChildren();visible=[];return;}
      if(data&&data.account!==value.account){selectedKeys.clear();$('boardInspector').hidden=true;}
      data=value;offline=false;
      const model=data.until>Date.now()?'暂缓至 '+time(data.until):data.model?
        (data.model.result==='received'?'上次成功':data.model.result||'请求中')+' '+time(data.model.at):'暂无调用';
      const warnings=alerts(data);
      $('health').textContent=[data.remote?(data.busy?'P520 正在处理操作':stale()?'P520 状态过期':'P520 在线'):'本机执行端',data.paused?'已暂停':'运行中',data.auto?'自动化开启':'自动化关闭','更新 '+when(data.at),warnings.length?'待关注 '+warnings.length+' 类':''].filter(Boolean).join(' · ');
      $('boardServices').textContent=['执行端同步 '+time(data.sync),data.remote?'本机同步 '+time(data.localSync):'',
        data.strategy||'全文模块暂停',data.quota?'等待额度 '+data.quota+' 篇':'',data.auth?'等待聚联登录':data.verifiedAt?'聚联上次验证 '+time(data.verifiedAt):'聚联尚未验证',
        '模型 '+model,data.autoFetch?'新文献自动找全文开启':'新文献自动找全文关闭',data.resumePDF===false?'附件补齐后手动继续':'附件补齐后自动继续',
        data.audit?'最近检查 '+time(data.audit.at)+'，缺项 '+data.audit.gaps+' 篇，待核对 '+data.audit.review+' 篇':''].filter(Boolean).join(' · ');
      $('boardAlerts').textContent=warnings.join('。');
      $('boardInfo').hidden=false;
      if(warnings.length&&!signature)$('boardInfo').open=true;
      const next=JSON.stringify([data.revision||data.rows,data.account,latest?.items?.map(i=>i.key)]);
      if(signature!==next){signature=next;render();}else buttons();
    }catch(e){
      if(working)return;
      if(/账号|角色|设备状态/.test(e.message)){
        data=null;signature='';visible=[];selectedKeys.clear();
        $('boardRows').replaceChildren();$('boardInspector').hidden=true;$('boardHistory').textContent='';
      }
      offline=true;$('dashboard').hidden=false;$('boardInfo').hidden=true;
      if(!data)for(const id of ['boardBulk','boardScroll','boardHint','boardEmpty','boardPages'])$(id).hidden=true;
      $('health').textContent='状态不可用 · '+e.message+'。远程操作暂停。';buttons();
    }finally{loading=false;if(refreshAgain){refreshAgain=false;update();}}
  }
  for(const [action,id] of Object.entries(operations))$(id).onclick=async()=>{
    if(working||stale())return;
    const list=targets(action),pdf=list.filter(r=>r.stage==='PDF').length;
    const note={revalidate:'仅复核已保存结果，来源或阶段有变化时停止，不重新调用模型。',retry:'可能再次调用模型或消耗传递额度。',restore:'仅恢复显示，不会重新运行任务。',archive:'仅隐藏已完成、已取消和失败记录，保留文献、附件和笔记。',cancel:'已经提交的聚联请求或模型计算可能继续。',refresh:'将重新检查已等待的阅读阶段。'};
    if(action==='retry'&&pdf>data.batchLimit){message('全文每次最多重试 '+data.batchLimit+' 篇，请缩小选择范围。');return;}
    const summary=stages.map(stage=>[stage,list.filter(r=>r.stage===stage).length]).filter(([,n])=>n).map(([stage,n])=>stage+' '+n+' 项').join('，');
    if(!list.length||!confirm(actions[action]+' · '+new Set(list.map(r=>r.key)).size+' 篇文献\n'+summary+'。'+note[action]))return;
    working=true;buttons();
    try{
      const n=await api.operate({at:data.at,account:data.account,remote:data.remote},action,list.map(r=>r.token));
      message('已处理 '+n+' 项，跳过 '+(list.length-n)+' 项。');selectedKeys.clear();signature='';
    }catch(e){message(e.message);}
    finally{working=false;await refreshQueue();await update();}
  };
  for(const [button,action] of [['retryAll','retry'],['archiveAll','archive']]){
    $(button).onclick=()=>{
      selectedKeys.clear();
      for(const p of visible)if(p.rows.some(r=>matches(r,filter)&&eligible(r,action)))selectedKeys.set(p.key,revision(p));
      render();$(operations[action]).click();
    };
  }
  $('safePick').onclick=()=>{
    selectedKeys.clear();
    for(const p of visible)if(p.rows.some(r=>matches(r,filter)&&eligible(r,'revalidate')))selectedKeys.set(p.key,revision(p));
    render();
  };
  $('boardCheck').onchange=()=>{selectedKeys.clear();if($('boardCheck').checked)for(const p of visible)selectedKeys.set(p.key,revision(p));render();};
  function flip(delta){page+=delta;render();$('boardScroll').scrollTop=0;}
  $('boardPrev').onclick=()=>flip(-1);$('boardNext').onclick=()=>flip(1);
  $('boardQuery').oninput=()=>{page=0;selectedKeys.clear();render();};
  $('boardSelection').onclick=()=>{page=0;selectedOnly=!selectedOnly;filter='all';selectedKeys.clear();render();};
  $('boardClose').onclick=()=>{$('boardInspector').hidden=true;};
  $('boardReset').onclick=()=>{page=0;stageFilter='all';selectedOnly=false;filter='active';$('boardQuery').value='';selectedKeys.clear();render();};
  $('reloadBoard').onclick=update;
  window.addEventListener('lf-selection-ready',()=>{if(selectedOnly&&data)render();});
  if(selectedOnly)filter='all';
  $('boardQuery').addEventListener('keydown',e=>{if(e.key==='Escape')$('boardReset').click();});
  update();
  const timer=setInterval(()=>{if(!document.hidden)update();},8000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)update();});
  window.addEventListener('unload',()=>clearInterval(timer));
})();

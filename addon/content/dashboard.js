/* SPDX-License-Identifier: AGPL-3.0-or-later */
(()=>{
  const stages=['PDF','L1','L2','L3'];
  const states={...taskLabels,done:'已获取',waiting_auth:'等待登录',waiting_quota:'等待额度',native_search:'查找中',
    pending:'传递中',submitted:'已提交',downloading:'下载中',review:'需核对'};
  const filters={active:'未结束',attention:'需处理',failed:'失败',waiting:'等待',finished:'已结束',all:'全部',archived:'已归档'};
  const actions={retry:'重试失败',cancel:'取消进行中',refresh:'复查等待项',archive:'归档已结束'};
  const operations={retry:'boardRetry',cancel:'boardCancel',refresh:'boardRefresh',archive:'boardArchive'};
  const ended=r=>['done','completed','cancelled'].includes(r.state);
  const problem=r=>r.fetchProblem||r.hold||['failed','review'].includes(r.state)||/^review-/.test(r.reason);
  const matches=(r,f)=>f==='archived'?r.archived:!r.archived&&(f==='all'||f==='active'&&!ended(r)||
    f==='attention'&&problem(r)||f==='failed'&&r.state==='failed'||f==='waiting'&&r.state.startsWith('waiting')||f==='finished'&&ended(r));
  const eligible=(r,a)=>!r.archived&&(a==='archive'?ended(r):a==='retry'?r.state==='failed'&&r.available:
    a==='cancel'?!ended(r)&&!['review','failed'].includes(r.state):
    a==='refresh'&&r.available&&r.state==='waiting'&&/^waiting-/.test(r.reason));
  const label=r=>states[r.state]||r.state;
  const reason=r=>r.hold?'已关闭自动继续，可手动复查':r.fetchProblem?'自动获取未确认，请检查全文记录':({'native-missing':'Zotero 未找到全文','jlss-failed':'聚联获取失败，详见全文记录','pdf-download':'下载异常，请核对附件'})[r.reason]||reasonLabels[r.reason]||states[r.reason]||r.reason||'';
  const time=at=>at?new Date(at).toLocaleString():'暂无记录';
  const add=(el,tag,text)=>{const node=make(tag);node.textContent=text;el.appendChild(node);return node;};
  let data,loading=false,working=false,filter='active',selectedOnly=initialAction==='check',offline=true,visible=[],signature='';
  const selectedKeys=new Map();
  const stale=()=>offline||!data||data.busy||Math.abs(Date.now()-data.at)>30000;
  const revision=p=>p.rows.map(r=>r.token).join('/');
  function targets(action){
    return visible.filter(p=>selectedKeys.get(p.key)===revision(p)).flatMap(p=>p.rows.filter(r=>matches(r,filter)&&eligible(r,action)));
  }
  function buttons(){
    const n=selectedKeys.size;
    $('boardCount').textContent='已选 '+n+' / '+visible.length+' 篇';
    $('retryAll').disabled=working||stale()||data.paused||!visible.some(p=>p.rows.some(r=>matches(r,filter)&&eligible(r,'retry')));
    $('archiveAll').disabled=working||stale()||!visible.some(p=>p.rows.some(r=>matches(r,filter)&&eligible(r,'archive')));
    $('boardCheck').checked=!!n&&n===visible.length;$('boardCheck').indeterminate=n>0&&n<visible.length;
    $('boardCheck').disabled=!visible.length||working;
    for(const [a,id] of Object.entries(operations)){
      const count=targets(a).length;
      $(id).disabled=working||stale()||!count||(a!=='archive'&&data.paused);
      $(id).textContent=actions[a]+(count?' ('+count+')':'');
    }
  }
  function history(p){
    const lines=[];
    for(const r of p.rows){
      const prefix=r.stage+' · ';
      for(const e of r.history||[])lines.push({at:e.at,detail:prefix+(states[e.state||e.status]||e.status)+' '+(reasonLabels[e.reason]||e.reason||'')});
      for(const c of r.calls||[])lines.push({at:c.at,detail:prefix+'模型请求 '+(c.result==='received'?'已返回':reasonLabels[c.result]||c.result||'等待结果')+(c.ms?' · '+Math.round(c.ms/1000)+' 秒':'')});
      if(!r.history?.length)lines.push({detail:prefix+label(r)+' '+reason(r)});
      if(r.retryAfter)lines.push({at:r.retryAfter,detail:prefix+'计划复查额度'});
    }
    const box=$('boardHistory');box.hidden=false;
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
    $('boardFilters').replaceChildren();
    for(const [id,name] of Object.entries(filters)){
      const n=papers.filter(p=>p.rows.some(r=>matches(r,id))).length;
      const button=add($('boardFilters'),'button',name+' '+n);
      button.setAttribute('aria-pressed',String(filter===id));button.onclick=()=>{filter=id;selectedKeys.clear();render();};
    }
    $('boardSelection').setAttribute('aria-pressed',String(selectedOnly));
    visible=papers.filter(p=>p.rows.some(r=>matches(r,filter))).reverse();
    const body=$('boardRows'),scroller=$('boardScroll'),y=scroller.scrollTop;
    const fragment=document.createDocumentFragment();
    for(const [key,rev] of selectedKeys)if(!visible.some(p=>p.key===key&&revision(p)===rev))selectedKeys.delete(key);
    for(const p of visible){
      const tr=make('tr'),check=make('input');check.type='checkbox';check.setAttribute('aria-label','选择 '+p.title);
      check.checked=selectedKeys.has(p.key);
      check.onchange=()=>{if(check.checked)selectedKeys.set(p.key,revision(p));else selectedKeys.delete(p.key);buttons();};
      add(tr,'td','').appendChild(check);
      const cell=add(tr,'td',''),title=add(cell,'button',p.title);title.className='boardTitle';
      title.title='定位 '+p.key;title.onclick=()=>api.locatePaper(p.key).catch(e=>message(e.message));
      const issues=[...new Set(p.rows.filter(r=>!r.archived&&!ended(r)&&r.reason!==r.state).map(reason).filter(Boolean))];
      add(cell,'div',[p.key,...issues].join(' · ')).className='hint';
      for(const stage of stages){
        const rows=p.rows.filter(r=>r.stage===stage);
        const row=rows.find(r=>!ended(r)&&!r.archived)||rows.at(-1);
        const file={missing:'未附加',multiple:'多份 PDF',attached:'已附加',sync:'待同步'}[p.rows[0].pdf];
        const td=add(tr,'td',row?label(row)+(row.archived?' (归档)':''):stage==='PDF'&&file?file:'—');
        if(row){td.title=reason(row);if(problem(row))td.className='boardProblem';}
      }
      add(add(tr,'td',''),'button','历史').onclick=()=>history(p);
      fragment.appendChild(tr);
    }
    if(!visible.length)add(add(fragment,'tr',''),'td','当前筛选没有任务。可切换到「全部」或检查同步状态。').colSpan=7;
    body.replaceChildren(fragment);scroller.scrollTop=y;buttons();
  }
  async function update(){
    if(loading||working)return;
    loading=true;
    try{
      const value=await api.dashboard();
      $('dashboard').hidden=!value;
      if(!value){data=null;offline=true;signature='';selectedKeys.clear();return;}
      if(data&&data.account!==value.account){selectedKeys.clear();$('boardHistory').hidden=true;}
      data=value;offline=false;
      const model=data.until>Date.now()?'暂缓至 '+time(data.until):data.model?
        (data.model.result==='received'?'上次成功':data.model.result||'请求中')+' '+time(data.model.at):'暂无调用';
      $('health').textContent=[data.remote?(data.busy?'P520 正在处理操作':stale()?'P520 状态过期':'P520 在线'):'本机执行端',data.paused?'已暂停':'运行中',data.auto?'自动化开启':'自动化关闭','更新 '+time(data.at),
        '执行端同步 '+time(data.sync),data.remote?'本机同步 '+time(data.localSync):'',
        data.strategy||'全文模块暂停',data.auth?'等待聚联登录':data.verifiedAt?'聚联上次验证 '+time(data.verifiedAt):'聚联尚未验证',
        '模型 '+model].filter(Boolean).join(' · ');
      const next=JSON.stringify([data.rows,data.account,latest?.items?.map(i=>i.key)]);
      if(signature!==next){signature=next;render();}else buttons();
    }catch(e){
      offline=true;$('dashboard').hidden=false;
      $('health').textContent='状态不可用 · '+e.message+'。远程操作暂停。';buttons();
    }finally{loading=false;}
  }
  for(const [action,id] of Object.entries(operations))$(id).onclick=async()=>{
    if(working||stale())return;
    const list=targets(action),pdf=list.filter(r=>r.stage==='PDF').length;
    const note={retry:'可能再次调用模型或消耗传递额度。',archive:'仅隐藏已完成和已取消的记录，保留文献、附件和笔记。',cancel:'已经提交的聚联请求或模型计算可能继续。',refresh:'将重新检查已等待的阅读阶段。'};
    if(action==='retry'&&pdf>data.batchLimit){message('全文每次最多重试 '+data.batchLimit+' 篇，请缩小选择范围。');return;}
    if(!list.length||!confirm(actions[action]+' · 全文 '+pdf+' 项，阅读 '+(list.length-pdf)+' 项。'+note[action]))return;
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
  $('boardCheck').onchange=()=>{selectedKeys.clear();if($('boardCheck').checked)for(const p of visible)selectedKeys.set(p.key,revision(p));render();};
  $('boardQuery').oninput=()=>{selectedKeys.clear();render();};
  $('boardSelection').onclick=()=>{selectedOnly=!selectedOnly;filter='all';selectedKeys.clear();render();};
  $('boardReset').onclick=()=>{selectedOnly=false;filter='active';$('boardQuery').value='';selectedKeys.clear();render();};
  $('reloadBoard').onclick=update;
  window.addEventListener('lf-selection-ready',()=>{if(selectedOnly&&data)render();});
  if(selectedOnly)filter='all';
  $('boardQuery').addEventListener('keydown',e=>{if(e.key==='Escape')$('boardReset').click();});
  update();
  const timer=setInterval(update,8000);
  window.addEventListener('unload',()=>clearInterval(timer));
})();

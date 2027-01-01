/* SPDX-License-Identifier: AGPL-3.0-or-later */
// Private personal-library snapshot. Never include credentials, note contents,
// provider response bodies, model prompts, file paths or executable commands.
var LFCenter = function({pendingCitations=t=>t.provenance?.possibleCitations,pendingSeries=t=>t.provenance?.unmatchedSeries,Zotero,IOUtils,PathUtils,ChromeUtils,setTimeout,clearTimeout,dir,engine,scope,uuid,ft,hash,act,isFilePDF,decision=()=>false}){
  const file=name=>PathUtils.join(dir,name);
  const library=()=>Zotero.Libraries.userLibraryID;
  const owner=()=>scope(library());
  const finished=s=>['done','completed','cancelled','failed'].includes(s);
  const current=()=>!closed&&engine.state.role==='executor'&&engine.alive;
  let lastSnapshot='',revision='',remoteCache=null,cacheEpoch=0;
  const tokensByTask=new WeakMap();
  function taskToken(identity,t){
    const raw=JSON.stringify([identity,t.id,t.generation,t.status,t.reason,!!t.archived,t.attempts]);
    let cache=tokensByTask.get(t);
    if(cache?.raw!==raw){cache={raw,value:hash(raw)};tokensByTask.set(t,cache);}
    return cache.value;
  }
  const lookup=id=>{try{return Zotero.Items.get?.(id);}catch{return null;}};
  function pdfToken(identity,e){
    return hash(JSON.stringify([identity,e.itemKey,e.state,e.createdAt,e.updatedAt]));
  }
  const pdfArchived=e=>e.libraryID===library()&&engine.state.pdfArchives?.[e.itemKey]===pdfToken(owner(),e);
  // Missing in the item cache is not proof of deletion. Require the same
  // trashed parent or a same-library item tombstone after permanent deletion.
  async function archiveDeleted(){
    const identity=owner(),lib=library(),s=engine.state;
    const safe=()=>current()&&!busy&&!engine.busy&&!s.paused&&identity===owner()&&
      lib===library()&&!Zotero.Sync?.Runner?.syncInProgress;
    if(!safe())return 0;
    return engine.serial(async()=>{
      const entries=ft()?.records?.()||[],eligible=[];
      for(const t of s.tasks)if(t.scope===identity&&t.status==='failed'&&!t.archived&&t.keepVisibleGeneration!==t.generation)
        eligible.push({id:t.itemID,key:t.parent,t,token:taskToken(identity,t)});
      for(const e of entries)if(e.libraryID===lib&&e.state==='failed'&&!pdfArchived(e)&&s.pdfKeepVisible?.[e.itemKey]!==pdfToken(identity,e))
        eligible.push({id:e.itemID,key:e.itemKey,token:pdfToken(identity,e)});
      let count=0;
      for(const {id,key,t,token} of eligible){
        if(!safe())break;
        try{
          const item=await Zotero.Items.getByLibraryAndKeyAsync(lib,key);
          if(item){
            if(!item.deleted||item.libraryID!==lib||item.id!==id||item.key!==key||!item.isRegularItem())continue;
          }else{
            const deleted=await Zotero.DB.valueQueryAsync(
              "SELECT 1 FROM syncDeleteLog d JOIN syncObjectTypes o USING(syncObjectTypeID) WHERE o.name='item' AND d.libraryID=? AND d.key=? AND NOT EXISTS (SELECT 1 FROM items WHERE libraryID=? AND key=?)",
              [lib,key,lib,key]);
            if(deleted!==1||await Zotero.Items.getAsync(id))continue;
          }
          if(!safe())break;
          if(t){
            if(t.archived||taskToken(identity,t)!==token||t.keepVisibleGeneration===t.generation)continue;
            t.archived=true;
          }else{
            const latest=ft()?.records?.().find(e=>e.libraryID===lib&&e.itemKey===key&&e.itemID===id);
            if(!latest||pdfToken(identity,latest)!==token||s.pdfKeepVisible?.[key]===token||pdfArchived(latest))continue;
            (s.pdfArchives||={})[key]=token;
          }
          count++;
        }catch{ /* An inaccessible library or uncertain deletion stays visible. */ }
      }
      if(count)await engine.save();
      return count;
    });
  }
  let mode='',clock,closed=false,busy=false,running=false;
  function syncTime(){try{return +Zotero.Sync?.Data?.Local?.getLastSyncTime?.()||0;}catch{return 0;}}
  function collect(){
    const s=engine.state,identity=owner(),module=ft(),rows=[];
    const files=new Map();
    function title(item,key){
      try{return item?.getField('title')||key;}catch{return key;}
    }
    function attachment(item){
      try{
      if(!files.has(item.id)){
        const attachments=item.getAttachments().map(lookup).filter(Boolean);
        const pdfs=attachments.filter(isFilePDF);
        const archives=attachments.filter(a=>!a.deleted&&a.attachmentContentType==='application/zip'&&/mineru/i.test(a.attachmentFilename||a.getField('title')));
        const count=pdfs.filter(p=>archives.some(a=>(a.attachmentFilename||'').includes(p.key))).length;
        files.set('cache/'+item.id,count?'主文 '+count:archives.length?'待核对':'未发现');
        files.set(item.id,!pdfs.length?'missing':pdfs.length>1?'multiple':pdfs[0].fileExistsCached?.()===false?'sync':'attached');
      }
      return files.get(item.id);
      }catch{return 'unknown';}
    }
    for(const t of s.tasks){
      if(t.scope!==identity)continue;
      const item=lookup(t.itemID);
      const live=!!item&&!item.deleted&&item.key===t.parent&&item.libraryID===library();
      const token=taskToken(identity,t);
      rows.push({pdf:live?attachment(item):null,key:t.parent,title:live?title(item,t.parent):t.parent,stage:t.stage,state:t.status,
        id:t.id,generation:t.generation,token,available:live,
        canRevalidate:!!t.response&&(t.status==='failed'&&/^output-/.test(t.reason)||t.status==='waiting'&&t.reason==='review-source-changed'),
        decision:t.status==='waiting'&&decision(t.reason),nextAt:t.nextAt,mineru:live?files.get('cache/'+item.id):null,archived:!!t.archived,reason:t.reason,pdfRetryAt:t.pdfRetryAt,fetchProblem:t.fetchProblem,hold:!!t.holdForPDF&&s.resumePDF===false,attempts:t.attempts,
        checkUnits:!!t.provenance?.changedUnits?.length||undefined,
        checkCitation:!!pendingCitations(t)?.length||undefined,
        checkSeries:!!pendingSeries(t)?.length||undefined,
        history:t.history||[],calls:(t.calls||[]).map(c=>({at:c.at,result:c.result,ms:c.ms,
          stream:c.stream?.requested?{requested:true,done:c.stream.done===true,format:c.stream.format==='json'?'json':undefined,
            frames:Number.isSafeInteger(c.stream.frames)?c.stream.frames:undefined}:undefined,
          effort:['low','medium','xhigh'].includes(c.effort)?c.effort:undefined,
          tokens:Number.isSafeInteger(c.tokens)&&c.tokens>=0?c.tokens:undefined,patch:c.reason==='section-patch'||undefined}))});
    }
    for(const e of module?.records?.()||[]){
      if(e.libraryID!==library())continue;
      const item=lookup(e.itemID);
      const live=!!item&&!item.deleted&&item.key===e.itemKey&&item.libraryID===library();
      const recordToken=pdfToken(identity,e),archived=s.pdfArchives?.[e.itemKey]===recordToken;
      const token=archived?hash('archived/'+recordToken):recordToken;
      rows.push({pdf:live?attachment(item):null,key:e.itemKey,title:live?title(item,e.itemKey):e.itemKey,id:'pdf/'+e.itemKey,
        stage:'PDF',mineru:live?files.get('cache/'+item.id):null,token,state:e.state,available:live,archived,
        reason:e.verification==='review'?'review-pdf-identity':e.state==='failed'?(e.source==='zotero'?'native-missing':e.attachmentID?'pdf-download':'jlss-failed'):e.state,retryAfter:e.retryAfter,history:e.history||[]});
    }
    const recent=rows.flatMap(r=>r.calls||[]).sort((a,b)=>b.at-a.at)[0];
    const status=module?.permitted?.()?module.status():{};
    return {v:1,at:Date.now(),autoFetch:!!s.fetchFrom,resumePDF:s.resumePDF!==false,
      audit:s.lastAudit?{at:s.lastAudit.at,gaps:s.lastAudit.gaps,repaired:s.lastAudit.repaired,review:s.lastAudit.review}:null,batchLimit:module?.batchLimit?.()||50,account:identity,paused:s.paused,auto:s.auto,sync:syncTime(),rows,
      strategy:status.strategy,auth:status.auth,verifiedAt:status.verifiedAt,quota:status.quota,
      model:recent?{at:recent.at,result:recent.result}:null,until:s.service?.until||0};
  }
  async function apply(request){
    if(!current()||busy||request.account!==owner()||!Array.isArray(request.tokens)||
      !request.tokens.length||request.tokens.length>5000||Math.abs(Date.now()-request.at)>60000||
      !Number.isFinite(request.at)||!['cancel','retry','archive','restore','refresh','revalidate'].includes(request.action))
      throw Error('操作已失效或正在处理，请刷新');
    busy=true;
    try{
      const {action}=request,s=engine.state;
      const tokens=new Set(request.tokens),snapshot=collect();
      const archiving=action==='archive'||action==='restore';
      const targets=snapshot.rows.filter(r=>tokens.has(r.token)&&r.archived===(action==='restore'));
      if(targets.length!==tokens.size)throw Error('队列已变化，请刷新后重新选择');
      if(!archiving&&s.paused)throw Error('执行端已暂停');
      const pdf=targets.filter(t=>t.stage==='PDF');
      const ai=targets.filter(t=>t.stage!=='PDF'&&(t.available||archiving||action==='cancel'));
      let count=0;
      if(archiving){
        for(const t of pdf)if(finished(t.state)){
          if(action==='restore'){
            (s.pdfKeepVisible||={})[t.key]=s.pdfArchives[t.key];
            delete s.pdfArchives[t.key];
          }
          else (s.pdfArchives||={})[t.key]=t.token;
          count++;
        }
        count+=await engine.archive(ai.map(t=>t.id),action==='archive',ai);
        if(pdf.length)await engine.save();
      }else{
        if(pdf.length&&ft()?.permitted?.()){
          const mod=ft();
          if(action==='retry'&&pdf.length>mod.batchLimit())throw Error('请按全文单批上限分批重试');
          for(const row of pdf){
            if(!current()||!mod.permitted())break;
            const entry=mod.records().find(e=>e.libraryID===library()&&e.itemKey===row.key);
            if(!entry||pdfToken(owner(),entry)!==row.token)continue;
            if(action==='cancel')count+=Number(mod.engine.cancelEntry(row.key,library()));
            if(action==='retry'&&row.state==='failed'&&row.available){
              const result=await mod.retryCurrent(entry);
              count+=Number(result);
            }
          }
        }
        if(ai.length&&current()&&!s.paused){
          const live=new Set(collect().rows.map(row=>row.token));
          const ids=ai.filter(t=>live.has(t.token)&&(action!=='retry'||t.state==='failed')).map(t=>t.id);
          if(ids.length)count+=await act(ids,action,ai);
        }
      }
      return count;
    }finally{busy=false;}
  }
  function metrics(snapshot){
    const prefs=engine.state.alerts||{};
    const active=['alertQuota','alertModel','alertOffline','alertDelayed','alertRepair','alertDaily'].filter(k=>prefs[k]===true);
    if(!active.length)return;
    const {rows,at}=snapshot,today=new Date(at).setHours(0,0,0,0);
    const delayed=new Set(),done=new Set(),failed=new Set();
    for(const r of rows){
      const stamp=Number(r.history?.at(-1)?.at);
      if(!stamp||stamp>at||r.archived)continue;
      if(stamp>=today){
        if(['done','completed'].includes(r.state)&&r.history.length>1)done.add(r.key);
        if(r.state==='failed')failed.add(r.key);
      }
      if(!r.decision&&!finished(r.state)&&!['waiting_quota','waiting_auth','review'].includes(r.state)&&at-stamp>=86400000)delayed.add(r.key);
    }
    const repairs=new Set(rows.filter(r=>r.available && !r.archived && r.state==='waiting' &&
      /^review-pdf-repair-(limit|delivery)$/.test(r.reason)).map(r=>r.key));
    return {active,repairs:repairs.size,paused:snapshot.paused,quota:snapshot.quota||0,model:snapshot.until>at,
      delayed:delayed.size,done:done.size,failed:failed.size};
  }
  let publishing=Promise.resolve(),claiming=false;
  function publish(){
    const work=publishing.then(async()=>{
      if(!current())return;
      const snapshot=collect(),{at,...body}=snapshot;
      const compressed=JSON.stringify(body);
      if(lastSnapshot!==compressed||!await IOUtils.exists(file('center.json'))){
        const next=uuid();
        await IOUtils.writeUTF8(file('center.json'),JSON.stringify({...snapshot,revision:next}),{tmpPath:file('center.tmp')});
        lastSnapshot=compressed;revision=next;
      }
      if(current())await IOUtils.writeUTF8(file('heartbeat.json'),JSON.stringify({account:snapshot.account,at,busy,revision,alerts:metrics(snapshot)}),{tmpPath:file('heartbeat.tmp')});
    });
    publishing=work.catch(()=>{});
    return work;
  }
  async function processClaim(claim){
    claiming=true;
    try{
      const request=JSON.parse(await IOUtils.readUTF8(claim));
      const reply={id:request.id,ok:false};
      try{reply.count=await apply(request);reply.ok=true;}catch{}
      // A successful receipt guarantees that the next refresh sees the result.
      await publish();
      if(current())await IOUtils.writeUTF8(file('receipt.json'),JSON.stringify(reply),{tmpPath:file('receipt.tmp')});
    }finally{
      try{await IOUtils.remove(claim,{ignoreAbsent:true});}finally{claiming=false;}
    }
  }
  async function pulse(){
    if(closed||running||!current()||mode!=='publish')return;
    running=true;
    try{
      const inbox=file('control.json'),claim=file('control-claimed.json');
      if(!busy&&!claiming&&await IOUtils.exists(inbox)){
        await IOUtils.move(inbox,claim);
        processClaim(claim).catch(()=>Zotero.debug('[Literature Flow] command not confirmed'));
      }
      await publish();
    }catch{Zotero.debug('[Literature Flow] queue snapshot deferred');}
    finally{running=false;}
  }
  function heartbeat(){
    if(closed)return;
    pulse().finally(()=>{if(!closed)clock=setTimeout(heartbeat,5000);});
  }
  async function ssh(request){
    if(mode!=='read'||engine.state.role!=='reader-standby'||closed)throw Error('未配置 P520 连接');
    const {Subprocess}=ChromeUtils.importESModule('resource://gre/modules/Subprocess.sys.mjs');
    // OpenSSH closes the extra process descriptor used by Gecko to track
    // child lifetime. Keep a fixed parent alive and pass JSON only via stdin.
    const runner='import subprocess,sys;sys.exit(subprocess.run(sys.argv[1:],timeout=30).returncode)';
    const proc=await Subprocess.call({command:'/usr/bin/python3',
      arguments:['-I','-c',runner,'/usr/bin/ssh','-T','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','-o','ConnectTimeout=4','P520',
        'python3 .local/lib/literature-flow/bridge.py']});
    const timeout=setTimeout(()=>proc.kill(),request.action?35000:10000);
    try{
      await proc.stdin.write(JSON.stringify(request));await proc.stdin.close();
      let out='';
      for(;;){
        const data=await proc.stdout.readString();
        if(!data)break;
        out+=data;if(out.length>16000000)throw Error('远程队列过大');
      }
      const result=await proc.wait();
      if(result.exitCode!==0||!out)throw Error('P520 未连接，请检查 SSH 与 Zotero');
      const value=JSON.parse(out);
      if(value.error)throw Error(value.error);
      return value;
    }finally{clearTimeout(timeout);}
  }
  return {
    archiveDeleted,pdfArchived,
    pairedReader:()=>mode==='read',
    publishing:()=>mode==='publish',
    async start(peer){
      if(!peer)return;
      mode=peer.mode;
      if(mode==='publish'){
        // Never replay an operation interrupted by a restart.
        if(current()){
          for(const name of ['control-claimed.json','control.json'])await IOUtils.remove(file(name),{ignoreAbsent:true});
        }
        heartbeat();
      }
    },
    stop(){closed=true;clearTimeout(clock);},
    async list(){
      if(current())return collect();
      if(mode!=='read'||engine.state.role!=='reader-standby')return null;
      const epoch=cacheEpoch,account=owner(),cache=remoteCache?.account===account?remoteCache:null;
      const result=await ssh({account,revision:cache?.revision});
      if(closed||engine.state.role!=='reader-standby'||owner()!==account||epoch!==cacheEpoch)throw Error('设备状态已改变，请刷新');
      if(result.account!==account)throw Error('请核对两端 Zotero 账号');
      const data=result.unchanged&&cache?.revision&&result.revision===cache.revision?{...cache,at:result.at,busy:result.busy}:result;
      if(data.v!==1||data.account!==owner()||!Array.isArray(data.rows)||!Number.isFinite(data.at))throw Error('请检查 P520 版本和 Zotero 账号');
      remoteCache=data;
      return {...data,remote:true,localSync:syncTime()};
    },
    async operate(snapshot,action,tokens){
      if(!snapshot||snapshot.account!==owner()||!Number.isFinite(snapshot.at)||Math.abs(Date.now()-snapshot.at)>30000)
        throw Error('队列快照已过期，请刷新');
      const request={id:uuid(),account:owner(),at:snapshot.at,tokens,action};
      if(current()&&!snapshot.remote)return apply(request);
      if(!snapshot.remote)throw Error('角色已变化');
      cacheEpoch++;remoteCache=null;
      const reply=await ssh(request);
      if(reply.pending&&reply.id===request.id)throw Error('P520 正在处理，请等待结果并刷新，勿重复提交');
      if(reply.id!==request.id||!reply.ok)throw Error('队列已变化或操作未确认，请刷新后核对');
      return reply.count;
    },
    async locate(key){
      const item=await Zotero.Items.getByLibraryAndKeyAsync(library(),key);
      if(!item||item.deleted)throw Error('本机未找到条目，请先同步');
      await Zotero.getActiveZoteroPane().selectItem(item.id);Zotero.getMainWindow().focus();
    }
  };
};

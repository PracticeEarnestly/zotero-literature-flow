/* SPDX-License-Identifier: AGPL-3.0-or-later */
// Private personal-library snapshot. Never include credentials, note contents,
// provider response bodies, model prompts, file paths or executable commands.
var LFCenter = function({Zotero,IOUtils,PathUtils,ChromeUtils,setTimeout,clearTimeout,dir,engine,scope,uuid,ft,hash,act,isFilePDF}){
  const file=name=>PathUtils.join(dir,name);
  const library=()=>Zotero.Libraries.userLibraryID;
  const owner=()=>scope(library());
  const finished=s=>['done','completed','cancelled'].includes(s);
  const current=()=>!closed&&engine.state.role==='executor'&&engine.alive;
  let lastSnapshot='';
  const lookup=id=>{try{return Zotero.Items.get?.(id);}catch{return null;}};
  function pdfToken(identity,e){
    return hash(JSON.stringify([identity,e.itemKey,e.state,e.createdAt,e.updatedAt]));
  }
  let mode='',clock,closed=false,busy=false,running=false;
  function syncTime(){try{return +Zotero.Sync?.Data?.Local?.getLastSyncTime?.()||0;}catch{return 0;}}
  function collect(){
    const s=engine.state,identity=owner(),module=ft(),rows=[];
    const files=new Map();
    function attachment(item){
      if(!files.has(item.id)){
        const pdfs=item.getAttachments().map(lookup).filter(isFilePDF);
        files.set(item.id,!pdfs.length?'missing':pdfs.length>1?'multiple':pdfs[0].fileExistsCached?.()===false?'sync':'attached');
      }
      return files.get(item.id);
    }
    for(const t of s.tasks){
      if(t.scope!==identity)continue;
      const item=lookup(t.itemID);
      const live=!!item&&!item.deleted&&item.key===t.parent&&item.libraryID===library();
      const token=hash(JSON.stringify([identity,t.id,t.generation,t.status,t.reason,t.archived,t.attempts]));
      rows.push({pdf:live?attachment(item):null,key:t.parent,title:live?item.getField('title'):t.parent,stage:t.stage,state:t.status,
        id:t.id,generation:t.generation,token,available:live,archived:!!t.archived,reason:t.reason,fetchProblem:t.fetchProblem,hold:!!t.holdForPDF&&s.resumePDF===false,attempts:t.attempts,
        history:t.history||[],calls:(t.calls||[]).map(c=>({at:c.at,result:c.result,ms:c.ms}))});
    }
    for(const e of module?.records?.()||[]){
      if(e.libraryID!==library())continue;
      const item=lookup(e.itemID);
      const live=!!item&&!item.deleted&&item.key===e.itemKey&&item.libraryID===library();
      const token=pdfToken(identity,e);
      rows.push({pdf:live?attachment(item):null,key:e.itemKey,title:live?item.getField('title'):e.itemKey,id:'pdf/'+e.itemKey,
        stage:'PDF',token,state:e.state,available:live,archived:s.pdfArchives?.[e.itemKey]===token,
        reason:e.verification==='review'?'review-pdf-identity':e.state==='failed'?(e.source==='zotero'?'native-missing':e.attachmentID?'pdf-download':'jlss-failed'):e.state,retryAfter:e.retryAfter,history:e.history||[]});
    }
    const recent=rows.flatMap(r=>r.calls||[]).sort((a,b)=>b.at-a.at)[0];
    const status=module?.permitted?.()?module.status():{};
    return {v:1,at:Date.now(),batchLimit:module?.batchLimit?.()||50,account:identity,paused:s.paused,auto:s.auto,sync:syncTime(),rows,
      strategy:status.strategy,auth:status.auth,verifiedAt:status.verifiedAt,quota:status.quota,
      model:recent?{at:recent.at,result:recent.result}:null,until:s.service?.until||0};
  }
  async function apply(request){
    if(!current()||busy||request.account!==owner()||!Array.isArray(request.tokens)||
      !request.tokens.length||request.tokens.length>5000||Math.abs(Date.now()-request.at)>60000||
      !Number.isFinite(request.at)||!['cancel','retry','archive','refresh'].includes(request.action))
      throw Error('操作已失效或正在处理，请刷新');
    busy=true;
    try{
      const {action}=request,s=engine.state;
      const tokens=new Set(request.tokens),snapshot=collect();
      const targets=snapshot.rows.filter(r=>tokens.has(r.token)&&!r.archived);
      if(targets.length!==tokens.size)throw Error('队列已变化，请刷新后重新选择');
      if(action!=='archive'&&s.paused)throw Error('执行端已暂停');
      const pdf=targets.filter(t=>t.stage==='PDF');
      const ai=targets.filter(t=>t.stage!=='PDF'&&(t.available||action==='archive'||action==='cancel'));
      let count=0;
      if(action==='archive'){
        for(const t of pdf)if(finished(t.state)&&!t.archived){(s.pdfArchives||={})[t.key]=t.token;count++;}
        count+=await engine.archive(ai.map(t=>t.id),true);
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
  async function processClaim(claim){
    try{
      const request=JSON.parse(await IOUtils.readUTF8(claim));
      const reply={id:request.id,ok:false};
      try{reply.count=await apply(request);reply.ok=true;}catch{}
      await IOUtils.writeUTF8(file('receipt.json'),JSON.stringify(reply),{tmpPath:file('receipt.tmp')});
    }finally{await IOUtils.remove(claim,{ignoreAbsent:true});}
  }
  async function pulse(){
    if(closed||running||!current()||mode!=='publish')return;
    running=true;
    try{
      const inbox=file('control.json'),claim=file('control-claimed.json');
      if(!busy&&await IOUtils.exists(inbox)){
        await IOUtils.move(inbox,claim);
        processClaim(claim).catch(()=>Zotero.debug('[Literature Flow] command not confirmed'));
      }
      if(current()){
        // Only replace the large file when the queue changes.
        const snapshot=collect(),{at,...body}=snapshot;
        const compressed=JSON.stringify(body);
        if(lastSnapshot!==compressed){
          await IOUtils.writeUTF8(file('center.json'),JSON.stringify(snapshot),{tmpPath:file('center.tmp')});
          lastSnapshot=compressed;
        }
        await IOUtils.writeUTF8(file('heartbeat.json'),JSON.stringify({account:snapshot.account,at,busy}),{tmpPath:file('heartbeat.tmp')});
      }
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
    async start(){
      if(!await IOUtils.exists(file('peer.json')))return;
      mode=JSON.parse(await IOUtils.readUTF8(file('peer.json'))).mode;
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
      const data=await ssh({account:owner()});
      if(data.v!==1||data.account!==owner()||!Array.isArray(data.rows)||!Number.isFinite(data.at))throw Error('请检查 P520 版本和 Zotero 账号');
      return {...data,remote:true,localSync:syncTime()};
    },
    async operate(snapshot,action,tokens){
      if(!snapshot||snapshot.account!==owner()||!Number.isFinite(snapshot.at)||Math.abs(Date.now()-snapshot.at)>30000)
        throw Error('队列快照已过期，请刷新');
      const request={id:uuid(),account:owner(),at:snapshot.at,tokens,action};
      if(current()&&!snapshot.remote)return apply(request);
      if(!snapshot.remote)throw Error('角色已变化');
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

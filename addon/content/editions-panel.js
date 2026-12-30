/* SPDX-License-Identifier: AGPL-3.0-or-later */
(()=>{
  let preview,busy=false,stop=false;
  const summary=s=>$('editionSummary').textContent=s;
  const boxes=()=>[...$('editionRows').querySelectorAll('input.edition-choice')];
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
    const set=()=>{for(const id of ['linkSelection','linkLibrary','editionSelection','editionLibrary','editionHistory','editionAll'])$(id).disabled=busy;
      for(const b of $('editionRows').querySelectorAll('button,.migration-choice'))b.disabled=busy;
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
  function retained(r){
    const area=make('div'),button=make('button'),body=make('div');
    button.textContent=r.linksOnly?'核对笔记链接':'版本与批注预览';
    button.onclick=()=>execute(async()=>{
      body.replaceChildren();button.disabled=true;
      try{
        const report=await (r.linksOnly?api.analyzeNoteLinks:api.analyzeEditions)(r.id,stopped);
        const add=(tag,text,dest=body)=>{const el=make(tag);el.textContent=text;dest.appendChild(el);return el;};
        for(const why of report.skipped||[])add('p',why);
        if(!r.linksOnly)add('p','预览 · '+(report.preferred?'推荐阅读 '+report.preferred:'阅读版本待定')+'。页码按 PDF 物理页计算，链接仅供核对。');
        for(const pdf of new Set(report.repairs.map(v=>v.pdf))){
          const fixes=report.repairs.filter(v=>v.pdf===pdf),box=add('details','');
          add('summary',pdf+' · 笔记链接待复核 '+fixes.length+' 个',box);
          add('p','旧链接改为按页跳转。有效键仅校正页序。结构化引用保留坐标，移除失效键。原显示文字、摘录及评论保留。',box);
          const modes={exact:r.linksOnly?'全文唯一且标记吻合':'同页唯一',dash:'连字符差异','same-page':'同页多处匹配',
            repeat:'摘录重复或断行',short:'短摘录，逐项核对',passage:'仅有正文证据',position:'结构化引用，保留原选区',native:'保留有效批注键，校正页序'};
          for(const [mode,name] of Object.entries(modes)){
            const rows=fixes.filter(v=>v.mode===mode);
            if(!rows.length)continue;
            const group=add('details','',box);
            add('summary',name+' · '+rows.length+' 个',group);
            const choices=rows.map(v=>{
              const label=add('label','',group),input=make('input');label.className='link-repair';
              input.type='checkbox';input.className='migration-choice';
              label.append(input,'笔记 '+v.note+' · '+v.key+' · 印刷页 '+v.label+' → PDF 第 '+v.page+' 页'+(v.excerpt?' · '+v.excerpt:''));
              return {v,input};
            });
            if(mode==='exact'||mode==='native'){
              const toggle=add('button','切换本组全选',group);
              toggle.onclick=()=>{const yes=choices.some(x=>!x.input.checked);for(const x of choices)x.input.checked=yes;};
            }
            add('button','修复本组选中链接',group).onclick=()=>execute(async()=>{
              const ids=choices.filter(x=>x.input.checked).map(x=>x.v.note+'/'+x.v.key);
              if(!ids.length)return summary('请先选择旧链接。');
              try{
                const res=await api.repairEditionLinks(report.token,pdf,ids,x=>!stopped()&&confirm(
                  '将 '+x.notes+' 篇笔记中的 '+x.count+' 个引用按「'+name+'」处理？目标 '+x.pdf+'。更改会同步，可在本机撤销。'),stopped);
                summary('已修复 '+res.links+' 个笔记引用。');
              }finally{body.replaceChildren();button.textContent=r.linksOnly?'重新核对链接':'重新预览批注';}
            });
          }
        }
        for(const p of report.pairs){
          const block=add('details','');
          add('summary',p.from+' → '+p.to+' · '+(p.extra||'版本比较')+' · '+p.lines.filter(v=>v.mapped).length+'/'+p.lines.length+' 条批注可定位',block);
          add('p',(p.aligned?'页码偏移 '+(p.offset>0?'+':'')+p.offset:'版式不同')+' · 对齐文字相同 '+p.equal+'/'+p.total+' 页',block);
          add('p',p.left==null||p.right==null?'内嵌标记未能完整核对':
            '内嵌标记 '+p.left+' / '+p.right+' · 疑似重复 '+p.similar+' · 属性冲突 '+p.conflicts,block);
          if(!p.sameLayout)add('p','页码无法对齐，未比较内嵌标记位置。',block);
          if(p.clashes.length)add('p','内嵌标记重叠，保留原件 · '+p.clashes.map(v=>'第 '+v.page+' 页 '+v.type+' × '+v.count).join('、'),block);
          const options=[];
          if(p.lines.length&&!p.lines.some(l=>l.canMove))add('p','仅供核对。版本、标记或摘录未满足迁移条件。',block);
          for(const line of p.lines){
            const entry=add('details','',block);entry.className='annotation-review';
            add('summary','第 '+line.from+' 页 → '+(line.to?'第 '+line.to+' 页':'未定位')+' · '+line.state+' · 引用 '+line.links.length,entry);
            for(const t of line.targets){
              add('p',['目标已有 '+t.key+' · '+t.type+' · '+t.color,t.text,t.comment,t.tags].filter(Boolean).join('\n'),entry);
            }
            if(line.canMove){
              const label=add('label','',entry),input=make('input');
              input.type='checkbox';input.className='migration-choice';input.dataset.conflict=line.conflict?'yes':'no';
              label.append(input,line.relocation?'我已核对目标页，按新排版重新定位本条批注':line.conflict?'我已核对冲突，按所选方式处理':'迁移本条批注');
              let action;
              if(line.merge||line.archived===false){
                action={value:'keep-both'};
                const choose=(value,text)=>{
                  const wrap=add('label','',entry),radio=make('input');
                  radio.type='radio';radio.name=report.token+'-'+p.from+'-'+p.to+'-'+line.key;
                  radio.className='migration-choice';radio.checked=value==='keep-both';
                  radio.onchange=()=>{if(radio.checked){action.value=value;input.checked=true;input.onchange();}};
                  wrap.append(radio,text);
                };
                choose('keep-both','保留双方，移动原批注');
                if(line.merge)choose(line.merge.decision,(line.merge.decision==='dedupe'?'完全重复，链接改指':'保留两段评论，链接改指')+
                  ' '+line.merge.target+'，来源批注进回收站');
                if(line.archived===false)choose('archive-move','移动并补存批注笔记');
              }
              if(line.archived)add('p','已有笔记包含原摘录、评论和链接。',entry);
              options.push({line,input,action});
            }
            for(const link of line.links)add('p','原链接 '+link.url+' → '+(link.proposal||'保留原链接')+
              (line.merge?'。选择合并时改指 '+line.merge.target+'。':''),entry);
            add('p','存档草稿（图片和手写内容请查看原批注）',entry);
            const draft=add('textarea','',entry);draft.readOnly=true;draft.rows=5;draft.value=line.draft;
          }
          if(!options.length)continue;
          const safe=options.filter(o=>!o.line.conflict&&!o.line.relocation);
          const action=add('div','',block);action.className='buttons';
          const run=add('button','',action);
          run.className='primary';
          const updateLabel=()=>{
            for(const o of options)o.input.closest('details').classList.toggle('migration-selected',o.input.checked);
            run.textContent='核验并迁移所选（'+options.filter(o=>o.input.checked).length+'）';
            if(safe.length)action.lastChild.textContent=safe.every(o=>o.input.checked)?'取消勾选无冲突项':'勾选无冲突项';
          };
          if(safe.length){
            const select=add('button','勾选无冲突项',action);
            select.onclick=()=>{
              const all=safe.every(o=>o.input.checked);
              for(const o of safe)o.input.checked=!all;
              updateLabel();
            };
          }
          for(const o of options)o.input.onchange=updateLabel;
          updateLabel();
          run.onclick=()=>execute(async()=>{
            const choices=options.filter(o=>o.input.checked).map(({line,action})=>({key:line.key,decision:action?.value||(line.relocation?'reanchor':line.conflict?'keep-both':'move')}));
            if(!choices.length){summary('请先选择要迁移的批注，冲突项请展开单独确认。');return;}
            summary('正在核验所选批注对应页、原始引用与冲突…');
            const review=x=>!stopped()&&confirm([x.title,x.from+' → '+x.to,
              '处理 '+x.count+' 条原生批注，更新 '+x.notes+' 篇笔记中的 '+x.links+' 个链接。',
              '冲突 '+x.conflicts+' 条，其中合并并移入回收站 '+x.merged+' 条来源批注，补存 '+x.archived+' 条。',
              '保留两份 PDF 和内嵌标记。更改会同步，可在本机整理历史撤销。确认迁移？'].join('\n'));
            try{
              const result=await api.migrateEditionAnnotations(report.token,p.from,p.to,choices,review,stopped);
              summary('已迁移 '+result.moved+' 条，合并 '+result.merged+' 条，补存 '+result.archived+' 条，更新 '+result.links+' 个链接。可在整理历史撤销。');
            }finally{body.replaceChildren();button.textContent='重新预览批注';}
          });
        }
        if(r.linksOnly)return summary('可复核 '+report.repairs.length+' 个引用，跳过 '+report.skipped.length+' 份附件。分组选择，每批后请重新核对。');
        summary(report.pairs.some(p=>p.lines.some(l=>l.canMove))?
          '预览完成。请展开一个迁移方向，冲突项默认跳过。两份 PDF 均保留。':'仅供核对，没有可直接迁移的原生批注。');
      }finally{button.disabled=false;}
    });
    area.append(button);
    if(!r.linksOnly){
      const inspect=make('button');inspect.textContent='主文选择与内嵌批注';area.append(inspect);
      inspect.onclick=()=>execute(async()=>{
        body.replaceChildren();
        const p=await api.reviewEditionSet(r.id,stopped);
        for(const d of p.docs){
          const line=make('p');line.textContent=d.key+' · '+d.role+' · '+(d.count||'?')+' 页 · 原生 '+d.native+' · 内嵌 '+d.marks+(d.toc?' · 附件笔记或目录':'');
          body.append(line);
        }
        if(p.prior){
          const open=make('button');open.textContent='打开优先版本 '+p.prior;
          open.onclick=()=>execute(()=>api.openReading(r.id));body.append(open);
          const current=make('p');
          current.textContent='当前分析范围 · '+({hold:'暂停，等候核对',section:'仅已确认的通信正文',full:'全文'}[p.analysis]||'待定');
          body.append(current);
        }
        if(p.section){
          const block=make('details'),label=make('summary'),preview=make('p');
          label.textContent='分栏预览 · '+p.section.refs+' 条参考文献 · 已排除前篇及回复 '+p.section.next;
          preview.style.whiteSpace='pre-wrap';preview.style.maxHeight='21em';preview.style.overflow='auto';
          preview.textContent=p.section.columns.join(' → ')+'\n\n'+p.section.text;
          block.append(label,preview);body.append(block);
        }
        for(const d of p.docs){
          if(d.warnings?.length){const warn=make('p');warn.textContent=d.key+' · '+d.warnings.join(' · ');body.append(warn);}
          if(d.cacheProof){
            const line=make('p');line.textContent='同源 MinerU '+d.cacheProof.key+' 有箭头和希腊字母，请对照原页。缓存题名 '+d.cacheProof.heading;
            body.append(line);
          }
        }
        const why=make('p');why.textContent=p.reason+(p.prior?' · 已选 '+p.prior:'');body.append(why);
        const detail=make('details'),head=make('summary');
        head.textContent='可存档 '+p.count+' 条，跳过 '+(p.rows.length-p.count)+' 条';detail.append(head);
        for(const m of p.rows){
          const line=make('p');line.textContent=[m.key,'第 '+m.page+' 页',m.type,m.skip,...m.warnings,m.quote,m.comment].filter(Boolean).join(' · ');detail.append(line);
        }
        body.append(detail);
        for(const m of p.native){
          const line=make('p');line.textContent='可另存原生批注 · '+m.key+' · 第 '+m.page+' 页 · '+m.text;detail.append(line);
        }
        const corrections=make('details'),label=make('summary');
        label.textContent='历史摘录核对 · '+p.targets.length+' 条，请对照原页后逐条修改';
        corrections.append(label);
        for(const t of p.targets){
          const line=make('p'),button=make('button');
          line.textContent=[t.pdf,'第 '+t.page+' 页',t.note,...t.warnings,t.before].join(' · ');
          button.textContent='核对并纠错';
          button.onclick=()=>execute(async()=>{
            const after=window.prompt('对照 PDF 输入修正后的摘录，保留原选区。',t.before);
            if(!after||after===t.before)return;
            const edit={...t,after};
            if(t.mark)edit.commentAfter=t.commentBefore;
            const v=await api.previewCorrections(p.token,[edit]);
            await api.applyCorrections(v.token,()=>confirm('修改 '+v.notes+' 篇笔记、'+v.native+' 条原生批注，修改会同步。原文\n'+t.before+'\n改为\n'+after+'\n确定保存？'));
            body.replaceChildren();summary('已纠错，原始文件与选区保留。可在整理历史撤销。');
          });
          line.append(button);corrections.append(line);
        }
        if(p.targets.length)body.append(corrections);
        function action(prefer,archive,label,native=false){
          const b=make('button');b.textContent=label;body.append(b);
          b.onclick=()=>execute(async()=>{
            try{
              await api.applyEditionSet(p.token,{prefer,archive,native,protect:true},v=>confirm(
                (v.native?'在 '+p.native[0].key+' 上另存 '+v.native+' 条可同步的原生批注。':'')+
                (v.key?'本机优先阅读 '+v.key+'。':'')+(v.count?'新建可同步的摘录笔记，共 '+v.count+' 条。':'')+
                '保留所有原件、原批注和缓存。确定继续？'),stopped);
              summary('已保存。可在整理历史撤销。');
            }finally{body.replaceChildren();}
          });
        }
        if(p.native.length)action(false,false,'另存原生批注（'+p.native.length+'）',true);
        if(p.key){
          const keep=make('input'),label=make('label');
          keep.type='checkbox';keep.checked=true;
          label.append(keep,' 保护本条目全部 PDF 和缓存，禁止整理回收');body.append(label);
          for(const analysis of p.modes){
            const b=make('button'),actionLabel={full:'全文分析',hold:'仅读，暂停分析',section:'仅分析已核对的通信'}[analysis];
            b.textContent='优先阅读 '+p.key+' · '+actionLabel;
            b.onclick=()=>execute(async()=>{
              const confirmSlice=analysis==='section'&&confirm('已对照分栏预览，确认两页正文接续、署名和参考文献完整，排除相邻文章？');
              if(analysis==='section'&&!confirmSlice)return;
              await api.applyEditionSet(p.token,{prefer:true,analysis,confirmSlice,protect:keep.checked},v=>
                confirm('本机优先阅读 '+v.key+'。'+actionLabel+'。'+(v.protect?'保护全部 PDF 和缓存。':'保留常规整理规则。')+'确定保存？'),stopped);
              body.replaceChildren();summary('已设置阅读和分析范围。可在整理历史撤销。');
            });
            body.append(b);
          }
        }

        if(p.count)action(false,true,'保存摘录笔记');
        if(p.key&&p.count&&p.modes.includes('full'))action(true,true,'同时保存全文选择和摘录');
        summary('请展开摘录核对。页面链接指向原文件，不迁移或删除原批注。');
      });
    }
    const detail=make('div');detail.textContent=r.reason;detail.appendChild(body);row(area,r.title,detail);
  }
  const details=r=>(r.equivalence?(r.equivalence.watermark?'仅页边下载标记不同 ':'逐页一致 ')+r.equivalence.pages+' 页 · '+(r.equivalence.marked?'保留内嵌批注原件 · ':''):'')+
    (r.backups?'独立备份 '+r.backups+' 个缓存包 · ':'')+(r.equivalence?.copyTOC?'复制目录并更新链接 · ':r.tocCount?'相同目录 '+r.tocCount+' 份 · ':'')+
    (r.damage?(r.damage.prefix?'截断前段一致':'损坏文件需单独核对')+' · ':'')+'回收 '+(r.pdfs||r.sources.length)+' 份 PDF、'+r.zips+' 份缓存 · 合并 '+r.moved+' 条批注 · 存档 '+r.notes+' 条'+(r.excluded?' · 另保留 '+r.excluded+' 份':'');
  const reset=()=>{
    $('editionRows').replaceChildren();$('editionActions').hidden=true;$('editionTable').hidden=true;
  };
  for(const id of ['linkSelection','linkLibrary'])$(id).onclick=()=>execute(async()=>{
    reset();preview=null;
    const rows=await api.scanNoteLinks(args,$('recursive').checked,id==='linkLibrary',progress,stopped);
    for(const r of rows)retained(r);
    $('editionTable').hidden=!rows.length;
    summary((stop?'已停止。':'')+'含 PDF 引用的文献 '+rows.length+' 篇，请逐篇核对。正常引用无需处理。');
  });
  for(const id of ['editionSelection','editionLibrary'])$(id).onclick=()=>execute(async()=>{
    reset();summary('正在扫描本地附件…');
    preview=await api.scanEditions(args,$('recursive').checked,id==='editionLibrary',progress,stopped);
    for(const r of preview.rows){
      if(r.reason){retained(r);continue;}
      const box=make('input');box.type='checkbox';box.className='edition-choice';box.value=r.id;box.onchange=update;
      if(r.equivalence?.marked||r.equivalence?.watermark||r.damage&&!r.damage.prefix)box.dataset.review='yes';
      box.setAttribute('aria-label','整理 '+r.title);
      row(box,r.title+' · 保留 '+r.keeper,details(r)+' · 副本 '+r.sources.join('、'));
    }
    $('editionTable').hidden=!preview.rows.length;$('editionActions').hidden=!boxes().length;
    summary((stop?'已停止。':'')+(preview.auxiliary?'正常多附件（辅助材料或网址）已另保留 '+preview.auxiliary+' 篇。':'')+'多 PDF 文献 '+preview.rows.length+' 篇，可整理 '+boxes().length+' 篇，其中需单独核对 '+(boxes().length-bulk().length)+' 篇。预览有效期 30 分钟。');
  });
  $('editionStop').onclick=()=>{stop=true;summary('正在停止…');};
  $('editionAll').onchange=()=>{for(const b of bulk())b.checked=$('editionAll').checked;update();};
  $('editionApply').onclick=()=>execute(async()=>{
    const ids=chosen(),rows=preview.rows.filter(r=>ids.includes(r.id));
    const sum=fn=>rows.reduce((s,r)=>s+fn(r),0);
    if(!confirm('将整理 '+ids.length+' 篇文献，'+details({pdfs:sum(r=>r.sources.length),backups:sum(r=>r.backups),zips:sum(r=>r.zips),
      moved:sum(r=>r.moved),notes:sum(r=>r.notes)})+'。操作可能同步到其他设备。确认继续？'))return;
    const review=r=>!stopped()&&(r.equivalence?
      confirm([r.title,'保留 '+r.keeper,details(r),'确认将副本 '+r.sources.join('、')+' 移入回收站？'].join('\n')):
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
          if(!confirm(r.correction?'恢复本次纠错前的摘录、评论和笔记？已改动的内容不会覆盖。':r.reading?'撤销本次阅读设置，将本次生成且未改动的摘录移入回收站？':r.repair?'还原该批次的笔记原链接？':r.migration?'恢复来源批注、评论与引用链接，并将本次生成的存档笔记移入回收站？如已修改，撤销将停止。':'恢复回收站内的副本及缓存，移回批注，将本次生成且未改动的存档笔记移入回收站。该文献将停止自动整理。确定撤销？'))return;
          await api.undoEdition(r.id);await history();summary(r.correction?'已恢复原始摘录。':r.reading?'已撤销本次选择及摘录。':r.repair?'已撤销历史链接修复。':r.migration?'已撤销批注迁移，原链接已还原。':'已撤销，恢复的副本不会再次自动整理。若其他插件清除了缓存，可点“补回缺失缓存”。');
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
      row(action,r.title+' · '+new Date(r.at).toLocaleString(),r.correction?'摘录纠错 · '+r.count+' 条':r.reading?'主文选择 · '+(r.key||'未变')+' · 内嵌摘录 '+r.count+' 条 · 原生 '+r.native+' 条':r.repair?'历史链接修复 · '+r.links+' 个链接':r.migration?
        '批注迁移 · '+r.from+' → '+r.to+' · '+r.moved+' 条 · 合并 '+(r.merged||0)+' 条 · '+r.links+' 个链接':(r.automatic?'自动 · ':'手动 · ')+details(r));
    }
    $('editionTable').hidden=!records.length;summary('本机共 '+records.length+' 次整理。清空回收站或编辑批注后可能无法撤销。');
  }
  $('editionHistory').onclick=()=>execute(history);
})();

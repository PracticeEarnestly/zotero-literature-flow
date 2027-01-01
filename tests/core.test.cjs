const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../addon/content/core.js');
const pack=require('../addon/content/contracts/legacy.json');
const clone=v=>JSON.parse(JSON.stringify(v));
function paper(overrides={}){return {id:1,key:'PAPER001',scope:'user:123',title:'Test paper',authors:'Researcher',dateAdded:1000,extra:'rate: 5',tags:[],notes:[],writable:true,deleted:false,...overrides};}
function output(stage){return {text:(stage==='L1'?'研究者基于原文观察到明确结果。\nDATA_AVAILABILITY: NotReported\nDATA_ACCESSION: Not reported':pack.stages[stage].sections.map(s=>'## '+s+'\nEvidence from the paper.').join('\n'))+'\nZOTERO_TAGS_JSON_START\n{"evidence":["Evidence:E2"],"unsafe":["AI:L3","Status:Core","rate: 5","Data:Public","Disease:Example"]}\nZOTERO_TAGS_JSON_END',finish:'stop'};}
function note(stage,key,previous=[]){const r={stage,revision:previous.length?1:0,task:'task-'+key,parent:'PAPER001',scope:'user:123',prompt:pack.id,source:'PDF_TEXT',created:'2026-10-22',previous};return {key,html:C.render('Body with scientific content',r,'Example'),tags:['LF:Note']};}
function fixture(item=paper()){
 let current=item,clock=10000,id=0,calls=0,commits=0,saved;
 const responses=new Map();
 const p={now:()=>clock,uuid:()=>String(++id),get:async()=>current,input:async()=>({text:'Full original paper',complete:true,hash:'hash-a',mode:'PDF_TEXT'}),request:async(i,s)=>{calls++;return output(s);},save:async s=>{saved=clone(s);},readResponse:async p=>responses.get(p),writeResponse:async(id,g,e)=>{const path=id+'-'+g;responses.set(path,clone(e));return path;},findResponse:async(id,g)=>responses.has(id+'-'+g)?id+'-'+g:null,commit:async(i,html,tags,valid)=>{assert(valid());commits++;const key='NOTE'+commits;current.notes.push({key,html,tags:['LF:Note']});current.tags.push(...tags);return key;}};
 const e=new C.Engine(p,pack);e.state.role='executor';e.state.paused=false;e.state.device='device';
 return {e,p,responses,get item(){return current;},set item(v){current=v;},get calls(){return calls;},get commits(){return commits;},get saved(){return saved;},advance:()=>clock+=60000};
}
async function drain(f,n=5){for(let i=0;i<n;i++){await f.e.step();f.advance();}}

test('A01 baseline and ordinary metadata/note edits never qualify historical five-star papers',async()=>{
 const f=fixture();await f.e.baseline([f.item]);f.e.state.auto=true;f.item.title='Edited';await f.e.observe(f.item);f.item.notes.push({key:'HUMAN',html:'Human note',tags:[]});await f.e.observe(f.item);assert.equal(f.e.state.tasks.length,0);
});
test('A02 a newly synced item is planned even when its source-device dateAdded predates automation',async()=>{
 const f=fixture(paper({id:2,key:'SYNC0002',extra:'',dateAdded:5000}));await f.e.baseline([]);f.e.state.auto=true;await f.e.observe(f.item);assert.deepEqual(f.e.state.tasks.map(t=>t.stage),['L1']);
});
test('adding a new PDF to a historical item queues L1 once and preserves completed results',async()=>{
 const f=fixture(paper({extra:''}));await f.e.baseline([f.item]);f.e.state.auto=true;f.e.state.pdfSeen={};
 await f.e.observe(f.item);assert.equal(f.e.state.tasks.length,0);await f.e.observePDF(f.item,'NEWPDF01');await f.e.observePDF(f.item,'NEWPDF01');assert.equal(f.e.state.tasks.length,1);assert.equal(f.e.state.tasks[0].stage,'L1');await f.e.step();assert.equal(f.calls,1);
 await f.e.observePDF(f.item,'NEWPDF02');assert.equal(f.e.state.tasks.length,1);assert.equal(f.calls,1);
});
test('a newly attached PDF revives a user-cancelled L1 once without reviving failed tasks',async()=>{
 const f=fixture(paper({extra:''}));await f.e.baseline([f.item]);f.e.state.auto=true;f.e.state.pdfSeen={};f.e.state.reviveCancelledOnPDF=true;await f.e.plan(f.item,1,'automatic');const t=f.e.state.tasks[0];await f.e.taskAction([t.id],'cancel');await f.e.observePDF(f.item,'NEWPDF01');assert.equal(t.status,'queued');assert.equal(t.reason,'pdf-added');await f.e.taskAction([t.id],'cancel');await f.e.observePDF(f.item,'NEWPDF01');assert.equal(t.status,'cancelled');
 t.status='failed';t.reason='output-tags-json';await f.e.observePDF(f.item,'NEWPDF02');assert.equal(t.status,'failed');assert.equal(t.reason,'output-tags-json');
});
test('PDF events respect automatic exclusions, conflicts, paused state and supplemental filenames',async()=>{
 const f=fixture(paper({extra:'rate: 8'}));await f.e.baseline([f.item]);f.e.state.auto=true;f.e.state.pdfSeen={};await f.e.observePDF(f.item,'NEWPDF01');assert.equal(f.e.state.tasks.length,0);
 f.item.extra='';f.item.autoExcluded={tags:['Skip'],collections:[]};await f.e.observePDF(f.item,'NEWPDF02');assert.equal(f.e.state.tasks.length,0);
 await f.e.controls({paused:true});await f.e.observePDF(f.item,'NEWPDF03');assert.equal(f.e.state.pdfSeen['user:123/PAPER001/NEWPDF03'],undefined);
 assert.equal(C.supplementaryPDF('article_supplementary.pdf'),true);assert.equal(C.supplementaryPDF('main article.pdf'),false);
});
test('A03 repeated new-item events produce exactly one L1 task and note',async()=>{
 const f=fixture(paper({extra:'',dateAdded:20000}));await f.e.baseline([]);f.e.state.auto=true;await Promise.all([f.e.observe(f.item),f.e.observe(f.item),f.e.observe(f.item)]);await drain(f);assert.equal(f.e.state.tasks.length,1);assert.equal(f.calls,1);assert.equal(f.commits,1);
});
test('automatic exclusions cancel unfinished automatic work and preserve the prior baseline',async()=>{
 const f=fixture(paper({extra:'rate: 2'}));await f.e.baseline([f.item]);f.e.state.auto=true;await f.e.plan(f.item,2,'automatic');f.item.extra='rate: 5';f.item.autoExcluded={tags:['Skip'],collections:[]};await f.e.observe(f.item);
 assert(f.e.state.tasks.every(t=>t.status==='cancelled'&&t.reason==='automation-excluded'));assert.equal(f.e.state.baseline['user:123/PAPER001'].value,2);assert.equal(f.calls,0);
});
test('removing an automatic exclusion revives the same tasks without duplicates',async()=>{
 const f=fixture(paper({extra:'rate: 2'}));await f.e.baseline([f.item]);f.e.state.auto=true;await f.e.plan(f.item,2,'automatic');f.item.autoExcluded={tags:['Skip'],collections:[]};await f.e.observe(f.item);f.item.autoExcluded=null;await f.e.observe(f.item);
 assert.deepEqual(f.e.state.tasks.map(t=>t.stage),['L1','L2']);assert(f.e.state.tasks.every(t=>t.status==='queued'&&t.mode==='automatic'));
});
test('manual right-click work overrides automatic exclusions',async()=>{
 const f=fixture(paper({extra:'rate: 0',autoExcluded:{tags:['Skip'],collections:[]}}));await f.e.plan(f.item,1,'manual');await f.e.step();assert.equal(f.calls,1);assert.equal(f.commits,1);assert.equal(f.e.state.tasks[0].mode,'manual');
});
test('A03 two-star papers execute L1 then L2 only',async()=>{const f=fixture(paper({extra:'rate: 2'}));await f.e.plan(f.item,C.target(C.rating(f.item.extra)));await drain(f);assert.equal(f.calls,2);assert.deepEqual(f.e.state.tasks.map(t=>t.stage),['L1','L2']);});
test('A04 prior L1 plus five stars fills only L2 and L3',async()=>{const f=fixture(paper({notes:[note('L1','OLDL1')]}));await f.e.plan(f.item,3);await drain(f);assert.equal(f.calls,2);assert.deepEqual(f.e.state.tasks.map(t=>t.stage),['L2','L3']);});
test('A05 duplicate and conflicting ratings are explicit, zero is valid',()=>{assert.equal(C.rating('rate: 2\nrate: 5').status,'conflict');assert.equal(C.rating('rate: 6').status,'conflict');assert.equal(C.rating('rate: 0').value,0);assert.equal(C.rating('rate: 5',['rate: 2'],true).status,'conflict');assert.equal(C.rating('rate: 5',['rate: 2']).value,5);assert.equal(C.rating('rate: 3\nrate: 3').value,3);});
test('A06 a structurally complete legacy L2 is accepted without tags or requests',async()=>{
 const text='[L2] Evidence Card\n'+pack.stages.L2.sections.map(s=>s+'\nEvidence body.').join('\n');
 const f=fixture(paper({notes:[{key:'LEGACY',html:text,tags:[]}]}));assert.equal(C.inspect(f.item,pack).L2.state,'complete');await f.e.plan(f.item,2);assert.deepEqual(f.e.state.tasks.map(t=>t.stage),['L1']);assert.equal(f.calls,0);
});
test('A07 a completion tag without its Note remains under review',async()=>{const f=fixture(paper({tags:['AI:L2'],notes:[note('L1','N1')]}));await f.e.plan(f.item,2);await drain(f);assert.equal(C.inspect(f.item,pack).L2.state,'review');assert.equal(f.calls,0);});
test('A08 unknown legacy format blocks missing stages; edited LF content is preserved',()=>{
 const i=paper({notes:[{key:'UNKNOWN',html:'[L2] Evidence Card\nPartial',tags:['AI-Summary']}]});assert.equal(C.inspect(i,pack).L1.state,'review');
 const n=note('L1','N1');n.html=n.html.replace('Body with scientific content','User corrected the evidence');assert.equal(C.inspect(paper({notes:[n]}),pack).L1.note.html,n.html);
});
test('A09 crash after Zotero commit before state persistence recovers existing Note',async()=>{
 const f=fixture();await f.e.plan(f.item,1);const before=clone(f.e.state);await f.e.step();const recovered=new C.Engine(f.p,pack,before);await recovered.recover();await recovered.step();assert.equal(f.calls,1);assert.equal(f.commits,1);assert.equal(recovered.state.tasks[0].status,'completed');
});
test('A10 orphaned persisted response after crash is reused without a request',async()=>{
 const f=fixture();await f.e.plan(f.item,1);const t=f.e.state.tasks[0];t.status='running';await f.p.writeResponse(t.id,t.generation,{response:output('L1'),input:await f.p.input(),generation:t.generation,contract:pack.id,dependencies:[]});
 const recovered=new C.Engine(f.p,pack,clone(f.e.state));await recovered.recover();await recovered.step();assert.equal(f.calls,0);assert.equal(f.commits,1);
});
test('A11 an automatic in-flight L3 cannot commit after rating drops',async()=>{
 const f=fixture(paper({notes:[note('L1','N1'),note('L2','N2')]}));await f.e.plan(f.item,3,'automatic');f.p.request=async()=>{f.item.extra='rate: 3';return output('L3');};await f.e.step();assert.equal(f.commits,0);
});
test('A12 missing full text waits without spending attempts and resumes the same task',async()=>{
 const f=fixture();await f.e.plan(f.item,1);const input=f.p.input;f.p.input=async()=>{throw new Error('waiting-local-pdf');};await f.e.step();assert.equal(f.e.state.tasks[0].attempts,0);assert.equal(f.calls,0);f.p.input=input;f.advance();await f.e.step();assert.equal(f.e.state.tasks.length,1);assert.equal(f.commits,1);
});
test('A13 empty, truncated and structurally incomplete results never complete',async()=>{
 for(const response of [{text:'',finish:'stop'},{...output('L1'),finish:'length'},{text:'# incomplete',finish:'stop'}]){const f=fixture();f.p.request=async()=>response;await f.e.plan(f.item,1);await f.e.step();assert.equal(f.commits,0);assert.equal(f.e.state.tasks[0].status,'failed');assert(f.responses.size>0);}
});
test('A14 standby cannot plan, request, or commit',async()=>{const f=fixture();await f.e.controls({role:'reader-standby'});f.e.state.auto=true;await f.e.plan(f.item,3);await f.e.observe(f.item);await f.e.step();assert.equal(f.calls,0);assert.equal(f.commits,0);assert.equal(f.e.state.tasks.length,0);});
test('A15 prompt updates do not rerun completed levels; failed new revision keeps old valid Note',async()=>{
 const f=fixture(paper({notes:[note('L1','OLD')]}));f.e.pack={...pack,id:'updated'};await f.e.plan(f.item,1);assert.equal(f.e.state.tasks.length,0);await f.e.plan(f.item,1,'manual',true);f.p.request=async()=>({text:'bad',finish:'length'});await f.e.step();assert.equal(C.inspect(f.item,pack).L1.note.key,'OLD');assert.equal(f.item.notes.length,1);
});
test('A16 overlapping batch selections deduplicate using scope/key/stage/revision',async()=>{const f=fixture();await Promise.all([f.e.plan(f.item,2),f.e.plan(f.item,2),f.e.plan(f.item,1)]);assert.equal(f.e.state.tasks.length,2);});
test('A17 cancel during inference and later attachment events do not resurrect the task',async()=>{
 const f=fixture();await f.e.baseline([f.item]);f.e.state.auto=true;await f.e.plan(f.item,1);f.p.request=async()=>{await f.e.cancel([f.item]);return output('L1');};await f.e.step();await f.e.observe(f.item);assert.equal(f.commits,0);assert.equal(f.e.state.tasks[0].status,'cancelled');
});
test('A17 deleted parents or lost permissions prevent commit',async()=>{for(const field of ['deleted','writable']){const f=fixture();await f.e.plan(f.item,1);f.p.request=async()=>{f.item[field]=field==='deleted';return output('L1');};await f.e.step();assert.equal(f.commits,0);}});
test('A17 pause invalidates in-flight response but preserves recovery eligibility',async()=>{const f=fixture();await f.e.plan(f.item,1);f.p.request=async()=>{await f.e.controls({paused:true});return output('L1');};await f.e.step();assert.equal(f.commits,0);assert.equal(f.e.state.tasks[0].status,'waiting');assert.equal(f.e.state.tasks[0].reason,'paused');});
test('A18 LF renderer never emits Butler tags or h1/h2, and escapes model HTML',()=>{const n=note('L1','N1');const html=C.render('# AI Summary\n<h1>AI-Generated</h1>\n<script>alert(1)</script>',C.marker(n),'Title');assert(!/<h[12]\b|<script>/i.test(html));assert.deepEqual(n.tags,['LF:Note']);assert(html.includes('&lt;script&gt;'));});
test('A19 text-only source never renders an image',async()=>{const f=fixture();f.p.input=async()=>({text:'![Figure](images/1.png)',complete:true,hash:'img',mode:'MINERU_TEXT'});await f.e.plan(f.item,1);await f.e.step();assert(!f.item.notes[0].html.includes('<img'));assert.equal(C.marker(f.item.notes[0]).source,'MINERU_TEXT');});
test('A20 marker survives standard HTML escaping and reconstruction without local ledger',()=>{const n=note('L2','N2');const i=paper({notes:[n]});assert.equal(C.inspect(i,pack,[]).L2.state,'complete');assert.equal(C.marker(n).task,'task-N2');});
test('explicit revision graph resolves active note, branching is a conflict',()=>{const a=note('L1','A'),b=note('L1','B',['A']),c=note('L1','C',['A']);assert.equal(C.inspect(paper({notes:[a,b]}),pack).L1.note.key,'B');assert.equal(C.inspect(paper({notes:[a,b,c]}),pack).L1.state,'conflict');});
test('user-deleted completed Note requires explicit regeneration',async()=>{const f=fixture();await f.e.plan(f.item,1);await f.e.step();f.item.notes=[];f.item.tags=[];assert.equal(C.inspect(f.item,pack,f.e.state.tasks).L1.state,'deleted');await f.e.plan(f.item,1);assert.equal(f.e.state.tasks.length,1);await f.e.plan(f.item,1,'manual',true);assert.equal(f.e.state.tasks.length,2);});
test('manual L3 is independent of low rating',async()=>{const f=fixture(paper({extra:'rate: 0',notes:[note('L1','N1'),note('L2','N2')]}));await f.e.plan(f.item,3);await f.e.step();assert.equal(f.commits,1);});
test('source replacement before commit is held for review',async()=>{const f=fixture();await f.e.plan(f.item,1);let n=0;f.p.input=async()=>({text:'Full',hash:++n===1?'before':'after',complete:true,mode:'PDF_TEXT'});await f.e.step();assert.equal(f.commits,0);assert.equal(f.e.state.tasks[0].reason,'review-source-changed');});
test('only program-controlled level and allowlisted evidence/data tags are emitted',()=>{const result=C.validate(output('L1'),'L1',pack);assert.deepEqual(result.tags,['Evidence:E2','Data:NotReported']);});
test('HTTP 401 fails once; HTTP 503 retries with a bounded budget',async()=>{for(const status of [401,503]){const f=fixture();await f.e.plan(f.item,1);f.p.request=async()=>{throw new Error('http-'+status);};await drain(f,10);assert.equal(f.e.state.tasks[0].status,'failed');assert.equal(f.e.state.tasks[0].attempts,status===401?1:3);}});
test('single worker prevents concurrent inference',async()=>{const f=fixture();await f.e.plan(f.item,2);await Promise.all([f.e.step(),f.e.step(),f.e.step()]);assert.equal(f.calls,1);});
test('pause preserves saved responses and never silently resends missing files',async()=>{
 const f=fixture();await f.e.plan(f.item,1);const t=f.e.state.tasks[0];t.status='ready_to_commit';t.response='old';
 await f.e.controls({paused:true});assert.equal(t.response,'old');await f.e.controls({paused:false});await f.e.step();
 assert.equal(f.calls,0);assert.equal(t.reason,'review-saved-response-missing');
});
test('resume makes paused work visibly queued again',async()=>{
 const f=fixture();await f.e.plan(f.item,1);await f.e.controls({paused:true});const t=f.e.state.tasks[0];assert.equal(t.reason,'paused');
 await f.e.controls({paused:false});assert.equal(t.status,'queued');assert.equal(t.reason,'');assert.equal(t.nextAt,0);
});
test('startup recovery releases paused work when the saved executor is active',async()=>{
 const f=fixture();await f.e.plan(f.item,1);const t=f.e.state.tasks[0];t.status='waiting';t.reason='paused';
 await f.e.recover();assert.equal(t.status,'queued');assert.equal(t.reason,'');assert.equal(t.nextAt,0);
});
test('waiting tasks are checked fairly instead of starving later queue entries',async()=>{
 const f=fixture(),seen=[];f.p.get=async id=>paper({id,key:'PAPER00'+id});f.p.input=async item=>{seen.push(item.id);throw new Error('waiting-local-pdf');};
 for(let id=1;id<=8;id++)f.e.state.tasks.push({id:String(id),logical:'task/'+id,scope:'user:123',parent:'PAPER00'+id,itemID:id,stage:'L1',revision:0,mode:'automatic',previous:[],status:'waiting',reason:'waiting-local-pdf',generation:0,attempts:0,contract:pack.id,nextAt:0});
 for(let i=0;i<8;i++){await f.e.step();f.advance();}
 assert.deepEqual(seen,[1,2,3,4,5,6,7,8]);
});
test('late failure from a cancelled generation cannot fail an explicitly retried task',async()=>{const f=fixture();await f.e.plan(f.item,1);f.p.request=async()=>{await f.e.cancel([f.item]);await f.e.plan(f.item,1);throw new Error('http-401');};await f.e.step();assert.equal(f.e.state.tasks[0].status,'queued');});
test('combined legacy Note independently recognizes L1, L2 and L3 blocks',()=>{
 const html='SUMMARY: A supported finding.\nDATA_AVAILABILITY: NotReported\nDATA_ACCESSION: Not reported\n'+['L2','L3'].map(s=>'['+s+'] '+(s==='L2'?'Evidence Card':'Deep Reading')+'\n'+pack.stages[s].sections.map(h=>h+'\nReal evidence.').join('\n')).join('\n');
 const i=paper({notes:[{key:'COMBINED',html,tags:['AI-Summary']}]});
 assert.deepEqual(C.stages.map(s=>C.inspect(i,pack)[s].state),['complete','complete','complete']);
 const onlyL3={...i,notes:[{...i.notes[0],html:html.slice(html.indexOf('[L3]'))}]};assert.equal(C.inspect(onlyL3,pack).L1.state,'review');assert.equal(C.inspect(onlyL3,pack).L2.state,'missing');
});
test('an appended Butler L1 block remains valid when an L2 block appears first',async()=>{
 const l2='<!-- AI_BUTLER_LLM_BLOCK_BEGIN::v1::l2::a --><div>[L2] Evidence Card\n'+pack.stages.L2.sections.map(s=>s+'\nEvidence body.').join('\n')+'</div><!-- AI_BUTLER_LLM_BLOCK_END::v1::l2::b -->';
 const l1='<!-- AI_BUTLER_LLM_BLOCK_BEGIN::v1::l1::a --><div>SUMMARY: Supported finding.\nDATA_AVAILABILITY: Public\nDATA_ACCESSION: TEST</div><!-- AI_BUTLER_LLM_BLOCK_END::v1::l1::b -->';
 const item=paper({notes:[{key:'APPENDED',html:l2+l1,tags:['AI-Generated','AI-Summary']}]});
 assert.deepEqual(C.stages.map(s=>C.inspect(item,pack)[s].state),['complete','complete','missing']);
 const f=fixture(item);await f.e.plan(f.item,3,'automatic');assert.deepEqual(f.e.state.tasks.map(t=>t.stage),['L3']);await f.e.step();assert.equal(f.calls,1);
});
test('a reviewed prerequisite prevents ambiguous downstream automatic tasks',async()=>{
 const f=fixture(paper({notes:[{key:'PARTIAL',html:'[L1] partial',tags:['AI-Summary']}]}));await f.e.plan(f.item,3,'automatic');assert.equal(f.e.state.tasks.length,0);
});
test('partial mixed legacy summary and L3 stay under review even when L2 is complete',async()=>{
 const html='An old summary without a DATA_AVAILABILITY field.\n[L2] Evidence Card\n'+pack.stages.L2.sections.map(s=>s+'\nEvidence body.').join('\n')+'\n[L3] Deep Reading\nIncomplete older analysis.';
 const f=fixture(paper({notes:[{key:'MIXED',html,tags:['AI-Generated']}]}));
 assert.deepEqual(C.stages.map(s=>C.inspect(f.item,pack)[s].state),['review','complete','review']);
 await f.e.plan(f.item,3);assert.equal(f.e.state.tasks.length,0);assert.equal(f.calls,0);
});
test('historical Butler chat summaries are held, while unrelated human notes remain eligible',async()=>{
 const f=fixture(paper({notes:[{key:'CHAT',html:'Full-paper summary from a previous conversation.',tags:['AI-Butler-Chat']}]}));
 await f.e.baseline([f.item]);f.e.state.auto=true;f.item.extra='rate: 4';await f.e.observe(f.item);assert.equal(f.e.state.tasks.length,0);
 f.item.notes[0].tags=[];await f.e.plan(f.item,1);assert.equal(f.e.state.tasks.length,1);
});

test('main PDF selection uses identical files, supplements, and verified published versions',()=>{
 const title='Inflammasome activation in ankylosing spondylitis is associated with gut dysbiosis',doi='10.1002/art.41644';
 const a={key:'A',available:true,name:'paper.pdf',text:title+' DOI '+doi};
 const b={key:'B',available:true,name:'accepted.pdf',text:'Accepted Article '+title};
 assert.equal(C.choosePDF([{...a,sha256:'1'},{...b,sha256:'1'}],title,doi),'A');
 assert.equal(C.choosePDF([a,{...b,name:'Supplementary information.pdf'}],title,doi),'A');
 assert.equal(C.choosePDF([a,b],title,doi),'A');
 assert.equal(C.choosePDF([a,{...b,text:title+' different version'}],title,doi),null);
 assert.equal(C.choosePDF([a,{...b,available:false}],title,doi),null);
 assert.equal(C.choosePDF([a,{...b,text:'Accepted Article unrelated title'}],title,doi),null);
});
test('task-table cancel targets exact IDs, works while paused, and preserves completed notes',async()=>{
 const f=fixture();await f.e.plan(f.item,3);await f.e.step();const [l1,l2,l3]=f.e.state.tasks;
 await f.e.controls({paused:true});const count=await f.e.taskAction([l1.id,l2.id],'cancel');
 assert.equal(count,1);assert.equal(l1.status,'completed');assert.equal(l2.status,'cancelled');assert.equal(l3.status,'waiting');assert.equal(f.item.notes.length,1);
});
test('task-table cancellation during inference invalidates the response without affecting another stage',async()=>{
 const f=fixture();await f.e.plan(f.item,2);const [l1,l2]=f.e.state.tasks;
 f.p.request=async()=>{await f.e.taskAction([l1.id],'cancel');return output('L1');};await f.e.step();
 assert.equal(l1.status,'cancelled');assert.equal(l2.status,'queued');assert.equal(f.commits,0);
});
test('task-table retry only revives selected failed tasks and requires an active executor',async()=>{
 const f=fixture();await f.e.plan(f.item,2);const [l1,l2]=f.e.state.tasks;l1.status='failed';l1.response='old-response';
 await f.e.controls({paused:true});await assert.rejects(()=>f.e.taskAction([l1.id],'retry'),/恢复执行队列/);await f.e.controls({paused:false});
 assert.equal(await f.e.taskAction([l1.id,l2.id],'retry'),1);assert.equal(l1.status,'queued');assert.equal(l1.response,undefined);assert.equal(l2.status,'queued');assert.equal(l2.reason,'');
});
test('refreshing waiting tasks makes only selected input waits due without clearing records',async()=>{
 const f=fixture();await f.e.plan(f.item,3);const [l1,l2,l3]=f.e.state.tasks;
 l1.status='waiting';l1.reason='waiting-pdf';l1.nextAt=999999;l1.lastCheckedAt=123;l1.response='saved';
 l2.status='waiting';l2.reason='review-prerequisite';l2.nextAt=999999;
 l3.status='completed';
 await f.e.controls({paused:true});await assert.rejects(()=>f.e.taskAction([l1.id],'refresh'),/恢复/);await f.e.controls({paused:false});
 assert.equal(await f.e.taskAction([l1.id,l2.id,l3.id],'refresh'),1);assert.equal(l1.nextAt,0);assert.equal(l1.lastCheckedAt,0);assert.equal(l1.response,'saved');assert.equal(l2.nextAt,999999);assert.equal(l3.status,'completed');assert.equal(f.calls,0);assert.equal(f.commits,0);
});
test('read-only feed and deleted-item events never extend the personal baseline',async()=>{
 const f=fixture();await f.e.baseline([f.item]);f.e.state.auto=true;
 await f.e.observe(paper({key:'FEED0001',writable:false,dateAdded:20000}));await f.e.observe(paper({key:'DELETED1',deleted:true,dateAdded:20000}));
 assert.equal(Object.keys(f.e.state.baseline).length,1);assert.equal(f.e.state.tasks.length,0);
});
function withTags(raw,stage='L1'){const r=output(stage);r.text=r.text.replace(/ZOTERO_TAGS_JSON_START[\s\S]*?ZOTERO_TAGS_JSON_END/,'ZOTERO_TAGS_JSON_START\n'+raw+'\nZOTERO_TAGS_JSON_END');return r;}
test('tag JSON accepts typographic delimiters including the observed mixed ASCII closing keys',()=>{
 for(const raw of ['{“workflow": [“AI:L1”, “AI:L2”], “evidence": [“Evidence:E2”], “disease”: []}', '{“evidence”: [“Evidence:E2”]}'])assert.deepEqual(C.validate(withTags(raw),'L1',pack).tags,['Evidence:E2','Data:NotReported']);
});
test('tag JSON preserves valid string content and scientific prose with quotation marks',()=>{
 const raw='{"evidence":["Evidence:E2"],"label":["Text with “quoted words” and \\"escaped\\" quotes"]}';
 const r=withTags(raw);r.text='“Quoted scientific statement”\n'+r.text;assert(C.validate(r,'L1',pack).text.startsWith('“Quoted scientific statement”'));
 assert.deepEqual(C.validate(withTags('{“evidence”: [“Evidence:E2”], "label": ["Text “unchanged”"]}'),'L1',pack).tags,['Evidence:E2','Data:NotReported']);
});
test('tag JSON still rejects malformed syntax, ambiguous quotes, wrong schema and conflicting evidence',()=>{
 for(const raw of ['{“evidence”: [“Evidence:E2”],}',"{'evidence':['Evidence:E2']}",'{“evidence”: [“Evidence:E2]}','{“label”: [“a “nested” quote”]}','{“evidence”: [“Evidence:E2”]} trailing','{evidence: ["Evidence:E2"]}'])assert.throws(()=>C.validate(withTags(raw),'L1',pack),/output-tags-json/);
 assert.throws(()=>C.validate(withTags('{“evidence”: “Evidence:E2”}'),'L1',pack),/output-tags-schema/);
 assert.throws(()=>C.validate(withTags('{“evidence”: [“Evidence:E2”, “Evidence:E3”]}'),'L1',pack),/output-conflicting-evidence/);
});
test('an unmatched closing reasoning tag discards only the leaked prefix and validates the final answer',()=>{
 const final=output('L1'),r={...final,text:'draft ZOTERO_TAGS_JSON_START ...\n</think>\n'+final.text};
 const result=C.validate(r,'L1',pack);assert(result.text.startsWith('研究者'));assert.equal(result.text.includes('draft'),false);
});
test('the observed duplicated L3 appraisal word is normalized without relaxing other sections',()=>{
 const r=output('L3');r.text=r.text.replace('## Statistical and Methodological Appraisal','## 10. Statistical and Methodological App appraisal');
 const result=C.validate(r,'L3',pack);assert(result.text.includes('## 10. Statistical and Methodological Appraisal'));assert(!result.text.includes('App appraisal'));
});
test('required sections tolerate repeated body labels and same-level child headings',()=>{
 const repeated=output('L3');
 repeated.text=repeated.text.replace('## Evidence Level\nEvidence from the paper.','## Evidence Level\nEvidence Level:\n**E2 — Association**');
 assert.equal(C.validate(repeated,'L3',pack).tags[0],'Evidence:E2');
 const sameLevel=output('L3');
 sameLevel.text=sameLevel.text.replace('## Evidence Boundary\nEvidence from the paper.','## Evidence Boundary\n## Demonstrated\nDirectly observed result.\n## Associated\nObserved association.');
 assert.equal(C.validate(sameLevel,'L3',pack).tags[0],'Evidence:E2');
});
test('complete L3 without tag markers recovers only its explicit evidence tag',()=>{
 const r=output('L3');
 r.text=r.text.replace('## Evidence Level\nEvidence from the paper.','## Evidence Level\nEvidence Level: **E3 — Functional**').replace(/\nZOTERO_TAGS_JSON_START[\s\S]*?ZOTERO_TAGS_JSON_END/,'');
 assert.deepEqual(C.validate(r,'L3',pack).tags,['Evidence:E3']);
 const partial={...r,text:r.text+'\nZOTERO_TAGS_JSON_START'};
 assert.throws(()=>C.validate(partial,'L3',pack),/output-tags-boundary/);
 const l2=output('L2');l2.text=l2.text.replace(/\nZOTERO_TAGS_JSON_START[\s\S]*?ZOTERO_TAGS_JSON_END/,'');
 assert.throws(()=>C.validate(l2,'L2',pack),/output-tags-boundary/);
});
async function cachedFailure(f,reason='output-tags-json',response=withTags('{“evidence": [“Evidence:E2”]}')){await f.e.plan(f.item,1);const t=f.e.state.tasks[0];t.status='failed';t.reason=reason;t.attempts=1;t.response=await f.p.writeResponse(t.id,t.generation,{response,input:await f.p.input(),generation:t.generation,contract:pack.id,dependencies:[]});return t;}
test('validator upgrade rechecks saved output failures exactly once without inference',async()=>{
 const f=fixture(),t=await cachedFailure(f,'output-missing-sections',output('L1'));
 await f.e.recover();assert.equal(f.e.state.validatorRevision,2);assert.equal(t.status,'queued');assert.equal(t.cachedOnly,true);
 await f.e.step();assert.equal(t.status,'completed');assert.equal(f.calls,0);
 const bad=fixture(),failed=await cachedFailure(bad,'output-tags-boundary',{text:'still invalid',finish:'stop'});bad.e.state.validatorRevision=2;
 await bad.e.recover();assert.equal(failed.status,'failed');
});
test('revalidate saved tags commits once without inference or generation changes',async()=>{
 const f=fixture(),t=await cachedFailure(f),generation=t.generation;
 assert.equal(await f.e.taskAction([t.id],'revalidate'),1);await f.e.step();assert.equal(f.calls,0);assert.equal(f.commits,1);assert.equal(t.attempts,1);assert.equal(t.generation,generation);assert.equal(t.status,'completed');
 assert.equal(await f.e.taskAction([t.id],'revalidate'),0);await f.e.step();assert.equal(f.commits,1);
});
test('all saved output validation failures can be rechecked without another model request',async()=>{
 for(const reason of ['output-tags-boundary','output-missing-sections','output-tags-json']){const f=fixture(),t=await cachedFailure(f,reason,output('L1'));assert.equal(await f.e.taskAction([t.id],'revalidate'),1);await f.e.step();assert.equal(t.status,'completed');assert.equal(f.calls,0);}
});
test('revalidate never falls back to inference when saved response is absent or changes',async()=>{
 for(const change of ['absent','source','contract','generation']){const f=fixture(),t=await cachedFailure(f);await f.e.taskAction([t.id],'revalidate');
  if(change==='absent')f.responses.clear();if(change==='source')f.p.input=async()=>({text:'Changed',complete:true,hash:'changed'});
  if(change==='contract')f.responses.get(t.response).contract='different';if(change==='generation')f.responses.get(t.response).generation++;
  await f.e.step();assert.equal(f.calls,0);assert.equal(f.commits,0);assert.match(t.reason,/^review-/);
 }
});
test('revalidate only selects failed tags tasks with saved responses, and respects pause and cancellation',async()=>{
 const f=fixture(),t=await cachedFailure(f);assert.equal(await f.e.taskAction(['other'],'revalidate'),0);
 await f.e.controls({paused:true});await assert.rejects(()=>f.e.taskAction([t.id],'revalidate'),/恢复/);await f.e.controls({paused:false});
 await f.e.taskAction([t.id],'revalidate');await f.e.taskAction([t.id],'cancel');await f.e.step();assert.equal(f.commits,0);assert.equal(f.calls,0);
});
test('saved-response checks run before unrelated queued model work',async()=>{
 const f=fixture(),t=await cachedFailure(f);await f.e.taskAction([t.id],'revalidate');
 f.e.state.tasks.unshift({...t,id:'other',parent:'OTHER',cachedOnly:false,response:undefined});await f.e.step();assert.equal(t.status,'completed');assert.equal(f.calls,0);assert.equal(f.commits,1);
});

test('new PDF changes a stale missing-PDF warning to queued pending actual file check',async()=>{
 const f=fixture(paper({extra:''}));await f.e.baseline([f.item]);f.e.state.auto=true;f.e.state.pdfSeen={};await f.e.plan(f.item,1,'automatic');const t=f.e.state.tasks[0];t.status='waiting';t.reason='waiting-pdf';t.nextAt=999999;t.lastCheckedAt=500;
 await f.e.observePDF(f.item,'NEWPDF01');assert.equal(t.status,'queued');assert.equal(t.reason,'pdf-added-recheck');assert.equal(t.nextAt,0);assert.equal(f.calls,0);
 f.p.input=async()=>{throw Error('waiting-local-pdf');};await f.e.step();assert.equal(t.status,'waiting');assert.equal(t.reason,'waiting-local-pdf');assert.equal(f.calls,0);
});
test('source-change review can be explicitly retried without deleting its saved response',async()=>{
 const f=fixture(paper({extra:''}));await f.e.plan(f.item,1);const t=f.e.state.tasks[0];t.status='waiting';t.reason='review-source-changed';t.response='old-response';f.responses.set('old-response',{text:'original'});const generation=t.generation;
 assert.equal(await f.e.taskAction([t.id],'retry'),1);assert.equal(t.generation,generation+1);assert.deepEqual(f.responses.get('old-response'),{text:'original'});await f.e.step();assert.equal(t.status,'completed');assert.equal(f.calls,1);assert.equal(f.commits,1);
});

test('source comparison tolerates only identical submitted text and page breaks for the same PDF',()=>{
 const old={mode:'PDF_TEXT',pdfKey:'PDF00001',text:'part one\fpart two',hash:'old'};
 assert(C.comparableInput(old,{...old,text:'part one part two',hash:'new'}));
 assert(!C.comparableInput(old,{...old,text:'part one part changed',hash:'new'}));
 assert(!C.comparableInput(old,{...old,pdfKey:'PDF00002',hash:'new'}));
 assert(!C.comparableInput(old,{...old,mode:'MINERU_TEXT',hash:'new'}));
 assert(!C.comparableInput({...old,mode:'MINERU_TEXT',attachmentKey:'A'},{...old,mode:'MINERU_TEXT',attachmentKey:'B',hash:'new'}));
});
test('cached response survives harmless page break changes without another inference',async()=>{
 const f=fixture(paper({extra:''}));await f.e.plan(f.item,1);let checks=0;f.p.input=async()=>({text:++checks===1?'first\fsecond':'first second',hash:'hash'+checks,mode:'PDF_TEXT',pdfKey:'PDF00001',complete:true});
 await f.e.step();assert.equal(f.e.state.tasks[0].status,'completed');assert.equal(f.calls,1);assert.equal(f.commits,1);
});
test('diagnosis lists missing or empty required sections without accepting them',()=>{
 const text='## Alpha\nBody\n## Beta\n## Gamma\nOther body';assert.deepEqual(C.missingSections(text,['Alpha','Beta','Gamma','Delta']),['Beta','Delta']);
});
test('source review can revalidate saved response without another model request',async()=>{
 const f=fixture(paper({extra:''}));await f.e.plan(f.item,1);const t=f.e.state.tasks[0];let n=0;f.p.input=async()=>({text:++n===1?'old text':'new text',hash:'h'+n,mode:'PDF_TEXT',pdfKey:'PDF00001',complete:true});
 await f.e.step();assert.equal(t.reason,'review-source-changed');assert.equal(f.calls,1);f.p.input=async()=>({text:'old text',hash:'h3',mode:'PDF_TEXT',pdfKey:'PDF00001',complete:true});
 assert.equal(await f.e.taskAction([t.id],'revalidate'),1);await f.e.step();assert.equal(t.status,'completed');assert.equal(f.calls,1);assert.equal(f.commits,1);
});

test('PDF arrival keeps user-cancelled tasks cancelled when the policy is disabled',async()=>{
 const f=fixture(paper({extra:''}));await f.e.baseline([f.item]);f.e.state.auto=true;f.e.state.pdfSeen={};f.e.state.reviveCancelledOnPDF=false;await f.e.plan(f.item,1,'automatic');const t=f.e.state.tasks[0];await f.e.taskAction([t.id],'cancel');await f.e.observePDF(f.item,'NEWPDF01');assert.equal(t.status,'cancelled');assert.equal(f.calls,0);
 f.e.state.reviveCancelledOnPDF=true;await f.e.observePDF(f.item,'NEWPDF02');assert.equal(t.status,'queued');
});

test('MinerU cache must match paper and PDF keys and report valid page coverage',()=>{
 const source={kind:'llm-for-zotero/mineru-cache-source',version:2,parentItemKey:'PAPER001',attachmentKey:'PDF00001'},manifest={totalPages:3},content=[{page_idx:0},{page_idx:1},{page_idx:2}];
 assert.deepEqual(C.validateMinerUCache(source,manifest,content,'PAPER001','PDF00001'),{total:3,pages:3,missingCount:0,missingPages:[]});
 assert.throws(()=>C.validateMinerUCache(source,manifest,content,'PAPER002','PDF00001'),/不一致/);assert.throws(()=>C.validateMinerUCache(source,manifest,content,'PAPER001','PDF00002'),/不一致/);assert.throws(()=>C.validateMinerUCache(source,manifest,[],'PAPER001','PDF00001'),/页面/);
});

test('disabled automatic restoration keeps cancellation on rating change and permits manual restart',async()=>{
 const f=fixture(paper({extra:''}));await f.e.baseline([f.item]);f.e.state.auto=true;f.e.state.pdfSeen={};f.e.state.reviveCancelledOnPDF=false;await f.e.plan(f.item,1,'automatic');const t=f.e.state.tasks[0];await f.e.taskAction([t.id],'cancel');f.item.extra='rate: 2';await f.e.observe(f.item);assert.equal(t.status,'cancelled');assert.equal(f.e.state.tasks.length,1);await f.e.plan(f.item,2,'manual');assert.equal(t.status,'queued');assert.equal(t.mode,'manual');assert.equal(f.e.state.tasks.length,2);
});
test('default policy protects user cancellation on rating change',async()=>{
 const f=fixture(paper({extra:''}));await f.e.baseline([f.item]);f.e.state.auto=true;await f.e.plan(f.item,1,'automatic');const t=f.e.state.tasks[0];await f.e.taskAction([t.id],'cancel');f.item.extra='rate: 2';await f.e.observe(f.item);assert.equal(t.status,'cancelled');assert.equal(f.e.state.tasks.length,1);
});

test('disabled automatic restoration does not enqueue L3 behind a cancelled L2',async()=>{
 const f=fixture(paper({extra:'rate: 2'}));await f.e.baseline([f.item]);f.e.state.auto=true;f.e.state.reviveCancelledOnPDF=false;await f.e.plan(f.item,2,'automatic');await f.e.step();const l2=f.e.state.tasks.find(t=>t.stage==='L2');await f.e.taskAction([l2.id],'cancel');f.item.extra='rate: 5';await f.e.observe(f.item);assert.equal(l2.status,'cancelled');assert.equal(f.e.state.tasks.some(t=>t.stage==='L3'),false);
});
test('recent audit is bounded, checks prerequisites, and never resurrects protected records',async()=>{
 const f=fixture();await f.e.baseline([]);f.e.state.auto=true;await f.e.observe(f.item);
 const k='user:123/PAPER001',first=f.e.state.firstSeenAt[k];f.advance();await f.e.observe(f.item);
 assert.equal(first,f.e.state.firstSeenAt[k]);assert.deepEqual(f.e.audit(f.item).missing,[]);
 f.e.state.tasks=[];const row=f.e.audit(f.item);assert.equal(row.eligible,true);assert.deepEqual(row.missing,['L1','L2','L3']);
 for(const changed of [{tags:['AI:L1']},{autoExcluded:{}},{extra:'rate: 1'},{deleted:true},{writable:false},{key:'OTHER'}]){
   const orig=f.item;f.item={...orig,...changed};assert.equal(await f.e.fillAudit([row]),0);f.item=orig;
 }
 assert.equal(await f.e.fillAudit([row,row]),3);assert.equal(f.calls,0);
 await f.e.taskAction([f.e.state.tasks[0].id],'cancel');assert.equal(f.e.audit(f.item).eligible,false);
 f.e.state.tasks=[];delete f.e.state.firstSeenAt[k];assert.equal(await f.e.fillAudit([row]),0);
 f.e.state.firstSeenAt[k]=first;f.p.now=()=>first+31*86400000;assert.equal(await f.e.fillAudit([row]),0);
});
test('automatic rating changes do not discard failed saved results',async()=>{
 const f=fixture(paper({extra:''}));await f.e.baseline([f.item]);f.e.state.auto=true;
 const t=await cachedFailure(f);const path=t.response;f.item.extra='rate: 5';await f.e.observe(f.item);
 assert.equal(t.response,path);assert.equal(t.status,'failed');assert.equal(f.e.state.tasks.length,1);
});
test('failed history can be hidden and restored without losing the saved response',async()=>{
 const f=fixture();const t=await cachedFailure(f);const original=t.response;
 assert.equal(await f.e.archive([t.id],true),1);assert(t.archived);assert.equal(t.status,'failed');
 assert.equal(await f.e.archive([t.id],false),1);assert(!t.archived);assert.equal(t.response,original);
});
test('archiving is reversible and never drops completed evidence or active tasks',async()=>{
 const f=fixture();await f.e.plan(f.item,3);await f.e.step();
 const [done,queued,cancelled]=f.e.state.tasks;await f.e.taskAction([cancelled.id],'cancel');
 const ids=f.e.state.tasks.map(t=>t.id);
 assert.equal(await f.e.archive(ids,true),2);assert.equal(queued.archived,undefined);
 assert.equal(f.e.audit(f.item).eligible,false);assert.equal(done.noteKey,'NOTE1');
 assert.equal(await f.e.archive([done.id],false),1);
 await f.e.plan(f.item,3);assert.equal(cancelled.archived,false);assert.equal(f.calls,1);
 assert.equal(f.e.state.tasks.length,3);
});
test('cooldown survives restart and offline probes, resumes once and tracks usage',async()=>{
 const f=fixture();await f.e.plan(f.item,1);let requests=0,probes=0;
 f.p.request=async()=>{requests++;if(requests<=3)throw Error('http-503');f.advance();return {...output('L1'),usage:{prompt_tokens:125,completion_tokens:75}};};
 f.p.probe=async()=>{if(++probes===1)throw Error('network-request-failed');};
 await drain(f,3);assert.equal(requests,3);assert(f.saved.service.until>f.p.now());
 const e=new C.Engine(f.p,pack,f.saved);await e.recover();await e.step();assert.equal(probes,0);
 f.advance();await e.step();assert.equal(probes,1);assert.equal(requests,3);
 f.advance();await e.step();assert.equal(requests,3);f.advance();await e.step();
 const t=e.state.tasks[0];assert.equal(t.status,'completed');assert.equal(requests,4);assert.equal(e.state.service.until,0);
 assert.equal(t.calls[3].tokens,200);assert.equal(t.calls[3].ms,60000);assert.equal(t.calls[3].reason,'http-503');
});
test('cached recovery survives pause and bypasses model cooldown without probing',async()=>{
 const f=fixture(),t=await cachedFailure(f);await f.e.taskAction([t.id],'revalidate');
 await f.e.controls({paused:true});await f.e.controls({paused:false});
 f.e.state.service={failures:3,until:f.p.now()+120000};await f.e.step();
 assert.equal(t.status,'completed');assert.equal(f.calls,0);assert.equal(f.e.state.service.failures,3);
});
test('interrupted requests require explicit consent to resend after restart',async()=>{
 const f=fixture();await f.e.plan(f.item,1);const t=f.e.state.tasks[0];t.status='running';t.attempts=1;
 await f.e.recover();await drain(f);assert.equal(f.calls,0);assert.equal(t.reason,'review-interrupted-request');
 await f.e.taskAction([t.id],'retry');await f.e.step();assert.equal(f.calls,1);assert.equal(t.status,'completed');
});
test('cooldown applies across papers, even when queued together',async()=>{
 const f=fixture();let attempts=0;f.p.request=async()=>{attempts++;throw Error('http-429');};f.p.get=async id=>paper({id,key:'P'+id});
 for(let id=1;id<=5;id++)await f.e.plan(await f.p.get(id),1);
 for(let n=0;n<10;n++)await f.e.step();assert.equal(attempts,3);assert.equal(f.e.state.tasks[3].attempts,0);
});
test('late response found at startup is recovered before any new inference',async()=>{
 const f=fixture();await f.e.plan(f.item,1);const t=f.e.state.tasks[0];
 t.status='running';t.attempts=1;f.e.alive=false;await f.e.controls({});
 await f.p.writeResponse(t.id,t.generation,{response:output('L1'),input:await f.p.input(),generation:t.generation,contract:pack.id,dependencies:[]});
 const e=new C.Engine(f.p,pack,f.saved);await e.recover();await e.step();
 assert.equal(f.calls,0);assert.equal(f.commits,1);
});
test('manual fill, lower ratings and exclusions cannot discard a failed response',async()=>{
 const f=fixture();await f.e.baseline([f.item]);f.e.state.auto=true;const t=await cachedFailure(f);t.mode='automatic';
 await f.e.plan(f.item,1);f.item.extra='rate: 8';await f.e.observe(f.item);f.item.autoExcluded={};await f.e.observe(f.item);
 assert(t.response);assert.equal(t.status,'failed');assert.equal(f.calls,0);
});

test('recognize old summary only with provenance and real body, without relaxing new outputs',async()=>{
 const body='SUMMARY: Older structured evidence without a data availability field.';
 const old={key:'OLD',tags:['AI-Generated'],html:'AI 管家 - Study\n'+body};
 const f=fixture(paper({tags:['AI:L1'],notes:[old],extra:''}));
 assert.equal(f.e.audit(f.item).historical,true);
 await f.e.plan(f.item,1);assert.equal(f.e.state.tasks.length,0);
 for(const html of ['AI 管家 - Study\nSUMMARY: short',body,'AI 管家 - Study\nSUMMARY: 生成失败'+'x'.repeat(40)])
   assert.equal(C.inspect({...f.item,notes:[{...old,html}]},pack).L1.state,'review');
 assert.equal(C.inspect({...f.item,notes:[old,{...old,key:'OTHER'}]},pack).L1.state,'conflict');
 assert.equal(C.inspect({...f.item,notes:[{...old,tags:['AI-Butler-Chat']}]},pack).L1.state,'review');
 const broken=output('L1');broken.text=broken.text.replace('DATA_AVAILABILITY: NotReported','');assert.throws(()=>C.validate(broken,'L1',pack));
});
test('FINAL SUMMARY L3 must still pass all required sections',()=>{
 const n={key:'OLD',tags:['AI-Generated'],html:'FINAL SUMMARY: [L3] Deep Reading Note\n'};
 assert(!C.legacyStages(n,pack).includes('L3'));
 n.html+=pack.stages.L3.sections.map(s=>s+'\nEvidence from the paper.').join('\n');
 assert(C.legacyStages(n,pack).includes('L3'));
});

test('L3 final instruction identifies the final deliverable and leaves other stages unchanged',()=>{
 const instruction=C.finalStageInstruction('L3',pack);
 assert.match(instruction,/Final Summary/);
 for(const heading of pack.stages.L3.sections)assert(instruction.includes(heading));
 assert.equal(C.finalStageInstruction('L1',pack),'');
 assert.doesNotThrow(()=>C.validate(output('L3'),'L3',pack));
});

test('wrong first-round L3 output is saved, retried once and then committed',async()=>{
 const f=fixture(paper({notes:[note('L1','N1'),note('L2','N2')]}));
 let calls=0;
 f.p.request=async()=>++calls===1?{finish:'stop',text:'L1 / Scientific Question & Study Architecture\nFirst round content.'}:output('L3');
 await f.e.plan(f.item,3);const t=f.e.state.tasks[0];
 await f.e.step();
 assert.equal(t.status,'queued');assert.equal(t.reason,'retry-wrong-stage');assert.equal(t.generation,1);
 assert.equal((await f.p.readResponse(t.id+'-0')).response.text.startsWith('L1 /'),true);
 await f.e.step();assert.equal(t.status,'completed');assert.equal(calls,2);assert.equal(f.commits,1);
});

test('repeated wrong-stage output stops after one retry and keeps both responses',async()=>{
 const f=fixture(paper({notes:[note('L1','N1'),note('L2','N2')]}));
 let calls=0;f.p.request=async()=>{calls++;return {finish:'stop',text:'L1 / Scientific Question & Study Architecture\nFirst round.'};};
 await f.e.plan(f.item,3);const t=f.e.state.tasks[0];
 await f.e.step();await f.e.step();
 assert.equal(t.status,'failed');assert.equal(t.reason,'output-wrong-stage');assert.equal(calls,2);assert.equal(f.commits,0);
 assert(await f.p.readResponse(t.id+'-0'));assert(await f.p.readResponse(t.id+'-1'));
 await f.e.taskAction([t.id],'revalidate');await f.e.step();
 assert.equal(t.status,'failed');assert.equal(calls,2);
});

test('wrong-stage retry can be cancelled before another model request',async()=>{
 const f=fixture(paper({notes:[note('L1','N1'),note('L2','N2')]}));let calls=0;
 f.p.request=async()=>{calls++;return {finish:'stop',text:'L1 / Scientific Question & Study Architecture\nFirst round.'};};
 await f.e.plan(f.item,3);const t=f.e.state.tasks[0];await f.e.step();
 await f.e.taskAction([t.id],'cancel');await f.e.step();
 assert.equal(t.status,'cancelled');assert.equal(calls,1);assert.equal(f.commits,0);
});

test('L2 accepts the observed Mechanical Chain heading but still requires its prose',()=>{
 const r=output('L2');r.text=r.text.replace('## Mechanistic Chain','## Mechanical Chain');
 assert.doesNotThrow(()=>C.validate(r,'L2',pack));
 r.text=r.text.replace('## Mechanical Chain\nEvidence from the paper.','## Mechanical Chain\n');
 assert.throws(()=>C.validate(r,'L2',pack),/output-missing-sections/);
});

test('tag recovery handles one observed malformed tissue key and rejects ambiguous JSON',()=>{
 const r=output('L1');r.text=r.text.replace('"unsafe":','\n_tissue": ["Tissue:Synovium"],\n"unsafe":');
 assert.doesNotThrow(()=>C.validate(r,'L1',pack));
 r.text=r.text.replace('_tissue":', '"tissue": [],\n_tissue":');
 assert.throws(()=>C.validate(r,'L1',pack),/output-tags-json/);
});

test('publisher supplement number is excluded while similarly named primary PDFs remain eligible',()=>{
 assert.equal(C.supplementaryPDF('annrheumdis-2020-217309supp001.pdf'),true);
 assert.equal(C.supplementaryPDF('suppression of inflammation.pdf'),false);
 assert.equal(C.supplementaryPDF('Watad et al_2020_Normal human enthesis.pdf'),false);
});

test('reading-only and decision waits survive timers and recover only after source confirmation',async()=>{
 const f=fixture();await f.e.plan(f.item,2);
 const input=f.p.input;let checks=0;
 f.p.input=async()=>{checks++;throw Error('waiting-reading-only');};
 await drain(f,8);await f.e.recover();await drain(f,4);
 assert.equal(checks,1);assert.equal(f.calls,0);
 const [t]=f.e.state.tasks;
 assert.equal(await f.e.taskAction([t.id],'refresh'),0);
 f.p.input=input;f.e.wakeReading('user:123/PAPER001');await drain(f);
 assert.equal(f.commits,2);
});
test('supplement markers in file query arguments, names and first lines are conservative',()=>{
 for(const filename of ['SI_001.pdf','additional-file-1.pdf','补充表1.pdf','reporting-summary.pdf','suppinfo1.pdf']){
  assert(C.auxiliary({filename}));assert(C.auxiliary({url:'https://example.org/view?file='+encodeURIComponent(filename)}));
 }
 assert(C.auxiliaryHead('Supplemental Figure 2. Data'));
 assert(!C.auxiliaryHead('Results are shown in Supplemental Figure 2.'));
});
test('limited patch accepts absent and empty sections and keeps prior prose and tags',()=>{
 const orig=output('L3'),head='## Main Findings\nEvidence from the paper.';
 const x={...orig,text:orig.text.replace(head,'')};
 assert.deepEqual(C.patchable(x,'L3',pack),['Main Findings']);
 const fixed=C.fillSections(x,'L3',pack,{finish:'stop',text:'## Main Findings\nA finding.'});
 assert(C.validate(fixed,'L3',pack).text.includes('A finding.'));
 assert.equal(fixed.text.split('ZOTERO_TAGS_JSON_START')[1],orig.text.split('ZOTERO_TAGS_JSON_START')[1]);
 assert(!x.text.includes('A finding.'));
 for(const text of ['## Main Findings\nNew\n## Review Role\nOther','## Main Findings\nZOTERO_TAGS_JSON_START','## Main Findings\n','## Review Role\nNo']){
  assert.throws(()=>C.fillSections(x,'L3',pack,{text,finish:'stop'}));
 }
 assert.deepEqual(C.patchable({...x,finish:'length'},'L3',pack),[]);
 const empty={...orig,text:orig.text.replace(head,'## Main Findings')};
 assert.deepEqual(C.patchable(empty,'L3',pack),['Main Findings']);
 assert.equal(C.fillSections(empty,'L3',pack,{finish:'stop',text:'## Main Findings\nNew'}).text.match(/## Main Findings/g).length,1);
});
test('near-identical long stage output is detected across changed headings',()=>{
 const text=Array.from({length:130},(_,i)=>'Statement '+i+' about the original paper.').join(' ');
 assert(C.repeatedStage('# Overview\n'+text,'## Findings\n'+text+' Short addition.'));
 assert(!C.repeatedStage(text,'# Findings\nA different summary.'));
});
test('structured Butler classification checks title, body, provenance and chat exclusions',()=>{
 const title='Identification of patterns in a large descriptive observational dataset';
 const n={key:'PAST',tags:['AI-Generated'],html:'AI 总结 - '+title+'\n论文总结笔记\n本文'+('结构化的内容'.repeat(100))+'\n研究背景\n研究方法\n重要发现\n局限性\n结论'};
 const item=paper({title,notes:[n]});
 assert.equal(C.inspect(item,pack).L1.historical,true);
 assert.equal(C.protectedSummary(n,item,pack),true);
 for(const bad of [{...n,tags:['AI-Butler-Chat','AI-Generated']},{...n,html:n.html.replace('Identification','Misidentification')},{...n,html:n.html+'\n生成失败'},{...n,html:n.html.slice(0,100)}])
  assert.equal(C.structuredButler(bad,item),'');
});
test('Chinese guideline reviews require exact title and substantive structure, never drafts',()=>{
 const title='强直性脊柱炎诊疗规范',html='<h2>AI 总结 - '+title+'</h2><p>这篇论文是综述。</p>'+('<h3>要点</h3><li>'+'旧版指南报告已有证据。'.repeat(6)+'</li>').repeat(5);
 const n={html,tags:['AI-Generated']};
 assert(C.structuredButler(n,{title}));
 assert(!C.structuredButler(n,{title:'不同诊疗规范'}));
 assert(!C.structuredButler({...n,html:html+'Thinking process:'},{title}));
 assert(!C.structuredButler({...n,html:html.replaceAll('li','p')},{title}));
 assert(C.auxiliaryHead('S1\nA paper title\nSupporting Information\nTable S1.'));
});
test('local chat stream uses only final content and requires an intact single response',()=>{
 const frame=(delta,finish_reason=null,id='m')=>'data: '+JSON.stringify({id,model:'test',choices:[{index:0,delta,finish_reason}]})+'\r\n\r\n';
 const body=': keepalive\n'+frame({reasoning_content:'private'})+frame({content:'中文'})+frame({content:'\nOK'});
 const stop=frame({},'stop'),usage='data: {"usage":{"total_tokens":9},"choices":[]}\n\n',end='data: [DONE]\n\n';
 const data=C.chatStream(body+stop+usage+end);
 assert.equal(data.choices[0].message.content,'中文\nOK');assert.equal(data.usage.total_tokens,9);
 for(const bad of [body+stop,body+end,body+stop+body+end,body+frame({},'stop','other')+end,body+'data: {"error":{}}\n'+end,body+'data: {\n'+end])
  assert.throws(()=>C.chatStream(bad),/stream/);
 assert.equal(C.chatStream(body+frame({},'length')+end).choices[0].finish_reason,'length');
});
test('two long gateway failures cool down and stop without a third request',async()=>{
 const f=fixture();await f.e.plan(f.item,1);const seen=[];
 f.p.probe=async()=>{};f.p.request=async(...args)=>{seen.push(!!args[5]);for(let i=0;i<30;i++)f.advance();throw Error('http-502');};
 await f.e.step();await f.e.step();assert.equal(seen.length,1);
 f.advance();f.advance();await drain(f,6);
 assert.deepEqual(seen,[false,true]);assert.equal(f.saved.tasks[0].status,'failed');assert.equal(f.commits,0);
});
test('effort tiers survive cooldowns and restarts, with at most one long timeout per tier',async()=>{
 const f=fixture();await f.e.plan(f.item,1);const sent=[];f.p.effort=()=> 'xhigh';
 f.p.probe=async()=>{};f.p.request=async(i,s,input,pack,gaps,slow,effort)=>{
   sent.push([slow,effort]);throw Error('http-504');
 };
 let e=f.e;
 for(let i=0;i<3;i++){
  await e.step();assert.equal(sent.length,i+1);await e.step();assert.equal(sent.length,i+1);
  f.advance();f.advance();e=new C.Engine(f.p,pack,f.saved);await e.recover();
 }
 await e.step();assert.deepEqual(sent,[[false,'xhigh'],[true,'medium'],[true,'low']]);
 const t=e.state.tasks[0];assert.equal(t.status,'failed');assert.deepEqual(t.calls.map(x=>x.effort),['xhigh','medium','low']);
 assert.equal(f.commits,0);
});
test('effort selection never lowers on a brief gateway error and does not affect other models',()=>{
 const fail={effort:'xhigh',ms:50,result:'http-502'};
 for(const code of ['network-timeout','http-408','http-504'])assert.equal(C.nextEffort('xhigh',{...fail,result:code}),'medium');
 assert.equal(C.nextEffort('xhigh',fail),'xhigh');
 assert.equal(C.nextEffort('xhigh',{...fail,effort:'medium'}),'medium');
 assert.equal(C.nextEffort('medium',{...fail,ms:600000}),'medium');
 assert.equal(C.nextEffort('medium',{...fail,effort:'medium',ms:600000}),'low');
 assert.equal(C.nextEffort('xhigh',{...fail,ms:700000,result:'received'}),'xhigh');
 assert.equal(C.nextEffort(undefined,{...fail,ms:700000}),undefined);
 assert.equal(C.totalTokens({prompt_tokens:25,completion_tokens:3}),28);
 assert.equal(C.totalTokens({prompt_tokens:0,completion_tokens:0}),0);
 assert.equal(C.totalTokens({total_tokens:-1}),undefined);
 assert.equal(C.totalTokens({prompt_tokens:5,completion_tokens:'3'}),undefined);
});
test('series checks identify ungrounded GEO numbers without rewriting the answer',()=>{
 assert.deepEqual(C.unmatchedSeries('GSE12345 and GSE 56789','gse12345, GSE56789, GSE56779, GSE56779'),['GSE56779']);
 assert.deepEqual(C.unmatchedSeries('No data','No accession or AGSE888'),[]);
 assert.deepEqual(C.unmatchedSeries('GSE１２３４５','GSE12345'),[]);
 assert.deepEqual(C.unmatchedSeries('', 'GSE12345'),[]);
});
test('GEO quality flag is local metadata and leaves the source and original model answer intact',async()=>{
 const f=fixture(),answer=output('L1');answer.text='Series GSE23456. '+answer.text;
 f.p.input=async()=>({text:'Study of GSE23455',complete:true,hash:'hash-a',mode:'PDF_TEXT'});
 f.p.request=async()=>answer;await f.e.plan(f.item,1);await f.e.step();
 const task=f.saved.tasks[0];assert.equal(task.status,'completed');
 assert.deepEqual(task.provenance.unmatchedSeries,['GSE23456']);
 assert.equal(f.responses.get(task.response).response.text,answer.text);
 assert(f.item.notes[0].html.includes('GSE23456'));
});
test('unit checks flag prefix substitutions, normalize micro signs and avoid ambiguous or converted quantities',()=>{
 for(const unit of ['µg','μg','ug'])assert.equal(C.changedUnits('Dose 5 mg/ml','浓度5 '+unit+'/mL').length,1);
 for(const [src,out] of [['5 μg/ml','5 µg/mL'],['5 mg/ml and 5 μg/ml','5 μg/mL'],['5 mg/ml','5000 ug/ml'],['5 mg/ml','5 ng/L'],['15 mg/ml','5 ng/ml'],['0.5 mg/ml','5 ng/ml']])
  assert.deepEqual(C.changedUnits(src,out),[]);
});

test('repair only one literal .tag() after a JSON array, retaining raw text',()=>{
 const raw=output('L2');raw.text=raw.text.replace(/\{"evidence".*\}/,'{\n"phenotype": ["example"].tag(),\n"evidence":["Evidence:E2"]\n}');
 const original=raw.text;
 assert.deepEqual(C.validate(raw,'L2',pack).tags,['Evidence:E2']);assert.equal(raw.text,original);
 for(const value of ['.tag(1)','.tag().tag()','.other()','.tag();'])assert.throws(()=>C.validate({...raw,text:original.replace('.tag()',value)},'L2',pack),/output-tags-json/);
});
test('local empty answer retries once, keeps both generations and cannot loop after restart',async()=>{
 const f=fixture();f.p.effort=()=> 'medium';f.p.request=async()=>({text:' ',finish:'stop'});
 await f.e.plan(f.item,1);await f.e.step();
 assert.equal(f.saved.tasks[0].reason,'retry-empty-response');assert.equal(f.responses.size,1);
 const e=new C.Engine(f.p,pack,clone(f.saved));await e.recover();await e.step();await e.step();
 assert.equal(f.responses.size,2);assert.equal(f.commits,0);assert.equal(f.saved.tasks[0].status,'failed');
 assert.equal(f.saved.tasks[0].reason,'output-empty-or-reasoning');
 await e.taskAction([e.state.tasks[0].id],'revalidate');await e.step();assert.equal(f.responses.size,2);
});
test('separate probable attached citation digits from genuinely missing series',()=>{
 assert.deepEqual(C.seriesReview('GSE11016960 GSE23456⁹','GSE110169 GSE23456 GSE88888'),{citations:['GSE110169'],missing:['GSE88888']});
 assert.deepEqual(C.seriesReview('GSE1234567 GSE12345','GSE12345'),{citations:[],missing:[]});
});

test('reading risk distinguishes abstract printouts, withdrawal and figure-only material from article text',()=>{
 const title='Evidence from the analysis of related cohorts',doi='10.1234/paper';
 const abstract=title+'\nhttps://journal.example/article/123/abstract\nAbstract and authors';
 assert.equal(C.sourceRisk(abstract),'abstract');
 assert.equal(C.sourceRisk(abstract+'\nMethods\nObservations\nReferences\nBibliography'),'');
 assert.equal(C.sourceRisk('Cover\nThe authors have withdrawn this manuscript.'),'withdrawn');
 assert.equal(C.sourceRisk('Vector WT 2 Supp. 1 Supplemental Figure 1. Samples'),'auxiliary');
 const candidates=[{key:'old',text:abstract,available:true},{key:'second',text:title,available:true}];
 assert.equal(C.choosePDF(candidates,title,doi),null);
 candidates[1].text+='\n'+doi;
 assert.equal(C.choosePDF(candidates,title,doi),'second');
});
test('journal supplement issue and DOI joining are reading evidence only',()=>{
 const title='Markers of the positive response in CXCR6- cells',doi='10.1234/paper';
 const issue='https://academic.oup.com/example/article-pdf/59/Supplement_4/iv58/123456/a.pdf';
 assert.equal(C.auxiliary({url:issue}),false);
 assert.equal(C.auxiliary({url:issue,filename:'supplementary.pdf'}),true);
 assert.equal(C.auxiliary({url:'https://example.com/suppdata/ab/file.pdf'}),true);
 const text=title+'\n'+doi+'https://journal.example/paper\nSupplementary Information\nThe online version contains supplementary material';
 const v=C.readingIdentity(text,title,doi);
 assert(v.exactDOI&&v.identity&&v.notice&&!v.excluded);
 assert(!C.readingIdentity(text+'\n10.1234/different',title,doi).identity);
 assert(C.readingIdentity(text.replace('6-','62'),title,doi).font);
});
test('distinguish a glued cohort label from a possible trailing citation',()=>{
 assert.deepEqual(C.seriesReview('cohortGSE39582, GSE11016960','GSE39582 and GSE110169 and GSE41038'),
  {missing:['GSE41038'],citations:['GSE110169']});
});

test('strict plain, numbered and mixed outlines are recovered without rewriting the response or tags',()=>{
 for(const stage of ['L2','L3']){
  const orig=output(stage),raw=orig.text.replace(/^## /gm,'');
  for(const text of [raw,raw.replace('Evidence from the paper.','Evidence level:\nAssociation only.'),raw.replace('One-Sentence Conclusion','**1. One-Sentence Conclusion**'),orig.text.replace('## One-Sentence Conclusion','One-Sentence Conclusion')]){
   const r={text,finish:'stop'},out=C.validate(r,stage,pack);
   assert.equal(out.normalizedHeadings,true);assert.equal(r.text,text);
   assert.equal(out.text.match(/^## /gm).length,pack.stages[stage].sections.length);
   assert.deepEqual(out.tags,['Evidence:E2']);assert.deepEqual(C.patchable(r,stage,pack),[]);
  }
  for(const text of [raw.replace('One-Sentence Conclusion','Other'),raw.replace('One-Sentence Conclusion','One-Sentence Conclusion\nOne-Sentence Conclusion'),raw.replace('One-Sentence Conclusion','3. One-Sentence Conclusion'),raw.replace('Evidence from the paper.',''),'~~~\n'+raw,raw.replace('ZOTERO_TAGS_JSON_END','')]){
   assert.throws(()=>C.validate({text,finish:'stop'},stage,pack));
  }
  assert.throws(()=>C.validate({text:raw,finish:'length'},stage,pack));
 }
});
test('only an empty numbered slot with matching neighbors can be replaced',()=>{
 const orig=output('L2'),bad='## 10. Unexpected study subject',r={...orig,text:orig.text.replace('## Mechanistic Chain\nEvidence from the paper.',bad)};
 assert.deepEqual(C.patchable(r,'L2',pack),['Mechanistic Chain']);
 const patched=C.fillSections(r,'L2',pack,{finish:'stop',text:'## Mechanistic Chain\nMechanistic chain not established.'});
 assert(!patched.text.includes(bad));assert(r.text.includes(bad));assert.equal(patched.text.match(/Evidence from the paper\./g).length,14);
 for(const text of [r.text.replace(bad,bad+'\nDo not remove this prose.'),r.text.replace('Evidence:E2','Evidence:E2","Evidence:E3'),r.text.replace(bad,'## Mechanistic Chain\n## Mechanistic Chain')])
   assert.deepEqual(C.patchable({...r,text},'L2',pack),[]);
});
test('cache-only revalidation of a plain L3 uses no additional inference',async()=>{
 const f=fixture(paper({notes:[note('L1','N1'),note('L2','N2')]}));
 await f.e.plan(f.item,3);const t=f.e.state.tasks[0];
 const r=output('L3');r.text=r.text.replace(/^## /gm,'');
 t.response=await f.p.writeResponse(t.id,t.generation,{task:t.id,generation:t.generation,contract:pack.id,stage:'L3',response:r,input:await f.p.input(),dependencies:['lf-task:task-N1:0','lf-task:task-N2:0']});
 t.status='failed';t.reason='output-missing-sections';
 await f.e.taskAction([t.id],'revalidate');await f.e.step();
 assert.equal(t.status,'completed',t.reason);assert.equal(t.provenance.normalizedHeadings,true);assert.equal(f.calls,0);
});
test('review rejects paid abstracts, withdrawal and figure-only files, retains genuine article',()=>{
 assert.equal(C.sourceRisk('Cover\nAbstract\nAccess through your institution'),'abstract');
 assert.equal(C.sourceRisk('Abstract\nView full text\nMethods\nText\nReferences'),'');
 assert.equal(C.sourceRisk('This article has been retracted.'),'withdrawn');
 assert.equal(C.sourceRisk('Some article title\nSupplementary Figure S3. Results'),'auxiliary');
 assert.equal(C.sourceRisk('Article\nAbstract\nResearch findings\nResults\nSupplemental Figure S3. Results\nMethods\nA long method.'),'');
});
test('reviewed source requires DOI, preserves versions and offers only supported glyph changes',()=>{
 const title='Functional outcomes in CXCR6+ and CXCR6- T cells in skin',doi='10.1111/check',body='\n'+doi+'\n'+('Scientific evidence. '.repeat(200));
 const x=title.replace('6-','62')+body+' CXCR62CD4+ T cells';
 const v=C.reviewSource(x,title,doi);
 assert.equal(v.glyph.count,2);assert(v.text.includes('CXCR6−CD4+'));assert(!C.reviewSource(x,title,'10.1111/wrong'));
 assert(!C.reviewSource(x+' CXCR623',title,doi));assert(!C.reviewSource('Supplementary information\n'+x,title,doi));
 const formal='A report based on single-nucleus RNA sequencing in skin tissue';
 assert.equal(C.reviewSource(formal.replace('single-nucleus RNA sequencing','snRNA-seq')+body,formal,doi).kind,'缩写匹配');
 assert.equal(C.reviewSource('Author manuscript\n'+formal+body,formal,doi).kind,'作者稿');
 assert.equal(C.reviewSource(formal+' '.repeat(2800)+'HHS Public Access\nAuthor manuscript\n'+body,formal,doi).kind,'作者稿');
});
test('mixed article only splits a repeated paper title after genuine sections',()=>{
 const title='Functional responses including several independent study arms',doi='10.1111/check';
 const front=title+'\n'+doi+'\nINTRODUCTION\nSome background\nRESULTS\n'+('Result. '.repeat(1600));
 const back='\nJournal, Volume 23\nSupplemental information\n';
 assert.equal(C.mixedArticle(front+back+title,title,doi).text,front.trim());
 assert(!C.mixedArticle(front+back+'unrelated title',title,doi));assert(!C.mixedArticle(front+back+title,title,'10.1111/wrong'));
});
test('citation geometry requires a smaller adjacent raised item',()=>{
 const items=[{str:'From GSE110169',width:80,height:12,transform:[12,0,0,12,20,10]},{str:'60',height:8,transform:[8,0,0,8,101,14]}];
 assert(C.raisedCitation(items,'GSE110169'));items[1].transform[5]=10;assert(!C.raisedCitation(items,'GSE110169'));
 items[1].transform[5]=15;items[1].height=12;assert(!C.raisedCitation(items,'GSE110169'));
});
test('Butler first round is a clue only, not a finished L3',()=>{
 const n={key:'OLD',tags:['AI-Generated'],html:'ROUND 1: Scientific Question &amp; Study Architecture\nCentral Scientific Question\nStudy Architecture\n8. Round 1 Summary\n'+'Summary from an early research note. '.repeat(5)};
 const l={L1:{state:'complete'},L2:{state:'complete',note:n},L3:{state:'review'}},i=paper({tags:['AI:L3'],notes:[n]});
 assert.equal(C.legacyGap(i,l).stage,'L3');n.html+='\nRound 2';assert(!C.legacyGap(i,l));
});
test('appendix boundaries require independent page count, title and supplement content',()=>{
 const title='Distinctive clinical responses across multiple independent cohorts',doi='10.1234/report';
 const a=title+'\n'+doi+'\nINTRODUCTION\n'+'data '.repeat(1150);
 const b='RESULTS\n'+'evidence '.repeat(780)+'\nSUPPLEMENTAL INFORMATION\nSupplemental information can be found online at '+doi;
 const tail='Supplementary Materials for\n'+title+'\nFigure S1: additional details';
 for(const sep of ['\n\n\n ','\n\n\n\f','\f']){
  const text=[a,b,tail].join(sep),m=C.mixedArticle(text,title,doi,3);
  assert.equal(m.first,3);assert.equal(m.verified,true);assert(m.text.endsWith(doi));assert(!m.text.includes('Figure S1'));
  assert(!C.mixedArticle(text,title,doi,4)?.verified);
  assert(!C.mixedArticle(text.replace(tail,'Supplementary Materials for\nOther paper\nFigure S1: additional details'),title,doi,3)?.verified);
  assert(!C.mixedArticle(text.replace('Figure S1','10.1234/conflict Figure S1'),title,doi,3)?.verified);
  assert(!C.mixedArticle(text,title,'10.1234/other',3));
  assert(!C.mixedArticle([a,b].join(sep),title,doi,2));
 }
});
test('history evidence never normalizes a changed number, sign, DOI or differing page count',()=>{
 const title='Comparison of two distinct clinical outcome assessments',doi='10.1111/abc';
 const tag='The New England Journal of Medicine Downloaded from nejm.org at LAB A on March 1, 2019. For personal use only. No other uses without permission. Copyright © 2019 Massachusetts Medical Society. All rights reserved.';
 const text=title+'\n'+doi+'\n'+tag+'\fMethods\nDose −5 mg and 6 cases. †';
 const source={text,complete:true,mode:'PDF_TEXT',coverage:{total:2,indexedPages:2}};
 const trace=(x,d=doi,n=2)=>C.traceSource(source,x,title,d,n);
 assert.equal(trace(text).kind,'exact');
 assert.equal(trace(text.replace('LAB A','LAB B')).kind,'footer');
 assert.deepEqual(trace(text.replace('†','‡')).markers,[2]);
 for(const t of ['+5','−6','5'])assert.deepEqual(trace(text.replace('−5',t)).diff,[2]);
 assert(!trace(text,doi,3));assert(!trace(text,'10.1111/other'));assert(!trace('Supplementary Information\n'+text));
 assert(!C.traceSource({...source,complete:false},text,title,doi,2));
});
test('a probable appendix without native page agreement or DOI is held, even when the title repeats',()=>{
 const title='Distinctive clinical responses across multiple independent cohorts',doi='10.1234/report';
 const front=title+'\n'+doi+'\nIntroduction\nMethods\nResults\n'+'evidence '.repeat(1500);
 const text=front+'\fSupporting Information\n'+title+'\nTable S1. details';
 for(const m of [C.mixedArticle(text,title,doi,4),C.mixedArticle(text.replace(doi,''),title,'',2)]){
  assert.equal(m.verified,false);assert.equal(m.text,null);
 }
 const saved={mode:'PDF_TEXT',pdfKey:'SOURCE01',pdfSelection:'article-main',hash:'same',text:front,originalHash:'A',appendixPage:2};
 assert(!C.comparableInput(saved,{...saved,originalHash:'B'}));
 assert(!C.comparableInput(saved,{...saved,appendixPage:3}));
 assert(C.comparableInput(saved,{...saved}));
});

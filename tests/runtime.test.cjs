const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const pack=require('../addon/content/contracts/legacy.json');
const plain=v=>JSON.parse(JSON.stringify(v));
function runtime(acquisition){
 const files=new Map(),menus=[],timers=[],logins=[],items=new Map();let prefs='{}',args,saves=0,requests=0,commits=0,tx=false,timerID=0;
 const openedNotes=[],main={ZoteroPane:{getSelectedItems:()=>[parent],getSelectedCollection:()=>null,openNote:async(id,options)=>openedNotes.push({id,options})},openDialog:(url,name,features,a)=>{args=a;return {close(){}};}};
 const parent={id:1,key:'PAPER001',libraryID:1,dateAdded:'2026-10-22 01:00:00',deleted:false,tags:[],notes:[],isRegularItem:()=>true,getNotes:()=>parent.notes,getAttachments:()=>[2],getCollections:()=>[3],getCreators:()=>[{firstName:'A',lastName:'Author'}],getField:k=>({extra:'rate: 2',title:'Test paper'}[k]||''),getTags:()=>parent.tags.map(tag=>({tag})),hasTag:t=>parent.tags.includes(t),addTag:t=>{if(!parent.tags.includes(t))parent.tags.push(t);},removeTag:t=>{parent.tags=parent.tags.filter(tag=>tag!==t);},save:async()=>{assert(tx);saves++;}};
 const attachment={id:2,key:'PDF00001',parentItemID:1,attachmentContentType:'application/pdf',deleted:false,getFilePathAsync:async()=>'/attachment/paper.pdf',getField:()=> 'Main PDF',isRegularItem:()=>false};items.set(1,parent);items.set(2,attachment);files.set('/attachment/paper.pdf','pdf');files.set('/cache/pdf','Full original paper');
 const lib={libraryID:1,libraryType:'user',editable:true};
 const collections=new Map([[2,{id:2,key:'ROOTCOLL',libraryID:1,name:'Root',parentID:null,getChildItems:()=>[parent]}],[3,{id:3,key:'CHILDCOL',libraryID:1,name:'Child',parentID:2,getChildItems:()=>[parent]}]]);
 const Zotero={Prefs:{get:()=>prefs,set:(k,v)=>prefs=v},Libraries:{get:()=>lib,getAll:()=>[lib],userLibraryID:1},Users:{getCurrentUserID:()=>123},Items:{getAsync:async ids=>Array.isArray(ids)?ids.map(id=>items.get(id)).filter(Boolean):items.get(ids),getAll:async()=>[parent]},Fulltext:{getPages:async()=>new Proxy({indexedPages:10,total:10},{get:(o,k)=>{if(k==='toJSON')throw new Error("DB column 'toJSON' not found");return o[k];}}),getItemCacheFile:()=>({path:'/cache/pdf'}),indexItems:async()=>{}},HTTP:{request:async()=>({responseText:JSON.stringify(pack)})},MenuManager:{registerMenu:m=>{menus.push(m);return m.menuID;},unregisterMenu:()=>{}},Notifier:{registerObserver:o=>{runtime.lastObserver=o;return 'obs';},unregisterObserver:()=>{}},getMainWindow:()=>main,debug:()=>{},ProgressWindow:class{changeHeadline(){}addDescription(){}show(){}startCloseTimer(){}},Collections:{get:id=>collections.get(id),getByParent:id=>id===2?[collections.get(3)]:[],getByLibraryAndKey:(libraryID,key)=>[...collections.values()].find(c=>c.libraryID===libraryID&&c.key===key)},DB:{executeTransaction:async fn=>{assert(!tx);tx=true;try{await fn();}finally{tx=false;}}},Item:class{
  constructor(){this.tags=[];this.key='NOTE'+(++commits);this.id=100+commits;this.deleted=false;}
  setNote(html){this.html=html;}getNote(){return this.html;}addTag(t){this.tags.push({tag:t});}getTags(){return this.tags;}
  async save(){assert(tx);saves++;items.set(this.id,this);if(!parent.notes.includes(this.id))parent.notes.push(this.id);}
 }};
 const Services={uuid:{generateUUID:()=>'{'+crypto.randomUUID()+'}'},dirsvc:{get:()=>({path:'/profile'})},io:{newURI:u=>{const v=new URL(u);return {scheme:v.protocol.slice(0,-1),host:v.hostname,userPass:v.username};}},logins:{findLogins:()=>logins,addLoginAsync:async l=>logins.push(l),removeLogin:l=>logins.splice(logins.indexOf(l),1)}};
 const Components={interfaces:{nsIFile:1,nsICryptoHash:2,nsILoginInfo:3},classes:{'@mozilla.org/security/hash;1':{createInstance:()=>({SHA256:1,init(){this.h=crypto.createHash('sha256');},update:b=>{},finish:()=>''})},'@mozilla.org/login-manager/loginInfo;1':{createInstance:()=>({init(a,b,c,d,password){this.password=password;}})}}};
 // Real SHA-256 behavior rather than a constant source identity.
 Components.classes['@mozilla.org/security/hash;1'].createInstance=()=>({SHA256:1,init(){this.h=crypto.createHash('sha256');},update(b){this.h.update(b);},finish(){return this.h.digest('latin1');}});
 const IOUtils={exists:async p=>files.has(p),read:async p=>Buffer.from(files.get(p)),copy:async(a,b)=>files.set(b,files.get(a)),readUTF8:async p=>{if(!files.has(p))throw new Error('not found');return files.get(p);},writeUTF8:async(p,v)=>files.set(p,v),makeDirectory:async()=>{},stat:async()=>({size:3,lastModified:123})};
 const context=vm.createContext({acquisition,Zotero,Services,Components,IOUtils,PathUtils:path.posix,TextEncoder,AbortController,rootURI:'resource://test/',setTimeout:(fn,ms)=>{const id=++timerID;timers.push({id,fn,ms});return id;},clearTimeout:id=>{const index=timers.findIndex(t=>t.id===id);if(index>=0)timers.splice(index,1);},ChromeUtils:{importESModule:()=>({FilePicker:class{modeOpen=0;modeSave=1;returnCancel=1;file='/export.json';init(){}appendFilter(){}async show(){return 0;}}})},fetch:async(url,options)=>{assert(!tx);requests++;return {ok:true,json:async()=>url.endsWith('/models')?{data:[{id:'test'}]}:{choices:[{finish_reason:'stop',message:{content:'A supported finding.\nDATA_AVAILABILITY: NotReported\nDATA_ACCESSION: Not reported\nZOTERO_TAGS_JSON_START\n{"evidence":["Evidence:E2"]}\nZOTERO_TAGS_JSON_END'}}]}};}});
 for(const f of ['lib/markdown-it.min.js','core.js','notes.js','center.js','health.js','review.js','revision.js','mineru.js','ocr.js','editions.js','workflow.js'])vm.runInContext(fs.readFileSync('addon/content/'+f,'utf8'),context,{filename:f});
 return {context,Zotero,Services,logins,files,items,menus,timers,parent,lib,collections,openedNotes,get requests(){return requests;},get saves(){return saves;},get commits(){return commits;},get args(){return args;},async start(){await context.LiteratureFlow.startup();menus[0].menus[0].menus[0].onCommand(null,{items:[parent]});},async configure(){await args.api.configure({role:'executor',baseURL:'http://localhost:9527/v1',model:'test'},'local-test-key');await args.api.resume();},async tick(){await timers.shift().fn();}};
}
test('host adapter startup is standby, menus register once, selection is read-only',async()=>{const r=runtime();await r.start();assert.equal(r.menus.length,3);const v=await r.args.api.view(r.args,false);assert.equal(v.role,'reader-standby');assert.equal(r.requests,0);assert.equal(r.saves,0);assert.equal(v.items[0].input.mode,'PDF_TEXT');await r.context.LiteratureFlow.shutdown();});
test('startup loads a jar contract as a local resource on Zotero 10',async()=>{const r=runtime();let calls=0;r.Zotero.File={getResourceAsync:async url=>{assert(url.endsWith('/content/contracts/legacy.json'));calls++;return JSON.stringify(pack);}};r.Zotero.HTTP.request=async()=>{throw Error('jar URL must not use HTTP');};await r.start();assert.equal(calls,1);assert.equal(r.menus.length,3);});
test('item and collection context submenus offer direct task choices',async()=>{
 const r=runtime();await r.start();const item=r.menus.find(m=>m.target==='main/library/item').menus[0];assert.equal(item.menuType,'submenu');assert.equal(item.menus.length,12);item.menus[6].onCommand(null,{items:[r.parent]});assert.equal(r.args.initialAction,'fill-l3');
 const menu=r.menus.find(m=>m.target==='main/library/collection'),submenu=menu.menus[0];assert.equal(submenu.menuType,'submenu');assert.equal(submenu.menus.length,11);
 assert.equal(submenu.menus[7].menuType,'separator');
 submenu.menus[4].onCommand(null,{items:[],collection:{id:2}});assert.equal(r.args.initialAction,'fill-l2');assert.deepEqual(plain(r.args.collections),[2]);
 submenu.menus[6].onCommand(null,{items:[],collection:{id:2}});assert.equal(r.args.initialAction,'merge');
});
test('Zotero 11 asynchronous login manager reads and replaces stored credentials',async()=>{
 const r=runtime();let searches=0,removals=0;
 r.Services.logins.searchLoginsAsync=async query=>{assert.equal(query.origin,'chrome://literature-flow');assert.equal(query.httpRealm,'Literature Flow');searches++;return [...r.logins];};
 r.Services.logins.removeLoginAsync=async login=>{removals++;r.logins.splice(r.logins.indexOf(login),1);};
 r.Services.logins.findLogins=()=>{throw Error('legacy findLogins removed');};r.Services.logins.removeLogin=()=>{throw Error('legacy removeLogin removed');};
 await r.start();await r.configure();await r.args.api.configure({role:'executor',baseURL:'http://localhost:9527/v1',model:'test'},'replacement');
 assert.equal(r.logins.length,1);assert.equal(r.logins[0].password,'replacement');assert(searches>=2);assert.equal(removals,1);await r.args.api.resume();
 await r.args.api.action(r.args,false,'fill',1);await r.tick();assert.equal(r.requests,1);assert.equal(r.commits,1);
});
test('context menu uses the invoking window and its selected items',async()=>{
 const r=runtime();await r.start();let args;const second={ZoteroPane:{getSelectedItems:()=>[{id:42}],getSelectedCollection:()=>null},openDialog:(u,n,f,a)=>{args=a;return {close(){}};}};
 const menu=r.menus.find(m=>m.target==='main/library/item').menus[0].menus[4];menu.onCommand(null,{items:[r.parent],menuElem:{ownerDocument:{defaultView:second}}});
 assert.deepEqual(plain(args.selection),[1]);assert.equal(args.initialAction,'fill-l1');
});
test('right-click L1 reading opens the existing note without inference or writes',async()=>{
 const r=runtime();await r.start();const menu=r.menus.find(m=>m.target==='main/library/item').menus[0].menus[1];
 assert.equal(menu.menuType,'menuitem');await menu.onCommand(null,{items:[r.parent]});assert.equal(r.openedNotes.length,0);assert.equal(r.requests,0);
 await r.configure();await r.args.api.action(r.args,false,'fill',1);await r.tick();const before=r.saves,requests=r.requests;
 await menu.onCommand(null,{items:[r.parent]});assert.equal(r.openedNotes.length,1);assert.equal(r.openedNotes[0].id,r.parent.notes[0]);assert.equal(r.openedNotes[0].options.openInWindow,false);assert.equal(r.saves,before);assert.equal(r.requests,requests);
});
test('board opens a local stage only when confirmed and never requests inference',async()=>{
 const r=runtime();await r.start();await r.configure();const api=r.args.api;
 r.Zotero.Items.getByLibraryAndKeyAsync=async()=>r.parent;
 await api.action(r.args,false,'fill',1);await r.tick();
 const count=r.requests;await api.openStage(r.parent.key,'L1');
 assert.equal(r.openedNotes[0].id,r.parent.notes[0]);
 await assert.rejects(api.openStage('WRONGKEY','L1'),/同步/);
 await assert.rejects(api.openStage(r.parent.key,'L3'),/核|确认/);
 assert.equal(r.requests,count);assert.equal(r.openedNotes.length,1);
});
test('host adapter writes via one short Zotero transaction after persisting response',async()=>{const r=runtime();await r.start();await r.configure();await r.args.api.action(r.args,false,'fill',1);await r.tick();assert.equal(r.requests,1);assert.equal(r.commits,1);assert(r.files.has('/profile/literature-flow-v1/state.json'));assert([...r.files.keys()].some(k=>k.includes('/responses/')));assert(r.parent.tags.includes('AI:L1'));assert(!r.parent.tags.includes('AI:L3'));await r.context.LiteratureFlow.shutdown();});
test('host adapter repair without inference and normalized attachment selection',async()=>{const r=runtime();await r.start();await r.configure();await r.args.api.action(r.args,false,'fill',1);await r.tick();r.parent.tags=[];await r.args.api.action({...r.args,selection:[1,2]},false,'repair',0);assert.equal(r.requests,1);assert.deepEqual(r.parent.tags,['AI:L1']);const view=await r.args.api.view({...r.args,selection:[1,2]},false);assert.equal(view.items.length,1);});
test('host adapter nested/overlapping collection scope deduplicates parents',async()=>{const r=runtime();await r.start();const view=await r.args.api.view({...r.args,collections:[2,3]},true);assert.equal(view.items.length,1);});
test('host adapter shared export excludes role, endpoints, credentials, bindings and queue',async()=>{const r=runtime();await r.start();await r.configure();await r.args.api.exportConfig({});const out=JSON.parse(r.files.get('/export.json'));assert.deepEqual(Object.keys(out).sort(),['contract','model','schema']);assert(!r.files.get('/export.json').includes('local-test-key'));});
test('host adapter import resets to standby and clears connection settings',async()=>{const r=runtime();await r.start();await r.configure();r.files.set('/export.json',JSON.stringify({schema:1,model:'imported',role:'executor',baseURL:'http://evil.test'}));await r.args.api.importConfig({});const v=await r.args.api.view(r.args,false);assert.equal(v.role,'reader-standby');assert.equal(v.paused,true);assert.equal(v.config.baseURL,'');assert.equal(v.config.model,'imported');});
test('host adapter unknown/partial PDF indexing waits without an inference request',async()=>{const r=runtime();r.Zotero.Fulltext.getPages=async()=>({indexedPages:5,total:10});await r.start();await r.configure();await r.args.api.action(r.args,false,'fill',1);await r.tick();assert.equal(r.requests,0);const v=await r.args.api.view(r.args,false);assert.equal(v.tasks[0].status,'waiting');assert.equal(v.tasks[0].reason,'waiting-fulltext-coverage');});
test('host adapter completes a missing native PDF index before requesting L1',async()=>{
 const r=runtime();let complete=false,indexed=0;r.Zotero.Fulltext.getPages=async()=>complete?{indexedPages:10,total:10}:{indexedPages:5,total:10};r.Zotero.Fulltext.indexItems=async(ids,options)=>{assert.deepEqual(plain(ids),[2]);assert.equal(options.complete,true);indexed++;complete=true;};
 await r.start();await r.configure();await r.args.api.action(r.args,false,'fill',1);await r.tick();assert.equal(indexed,1);assert.equal(r.requests,1);assert.equal(r.commits,1);
});
test('reading identical PDFs never moves annotations or trashes the duplicate',async()=>{
 const r=runtime(),first=r.items.get(2),ann={key:'ANNOT001',parentItemID:4,annotationIsExternal:false,toJSON:()=>({key:'ANNOT001',text:'highlight'})};
 const common={isImportedAttachment:()=>true,getNote:()=>'',getTags:()=>[],getRelations:()=>({}),getRelationsByPredicate:()=>[],addRelation:()=>{},getAnnotations:()=>[],save:async()=>{}};
 Object.assign(first,common);const second={...first,id:4,key:'PDF00002',getAnnotations:()=>[ann]};r.items.set(4,second);r.parent.getAttachments=()=>[2,4];r.Zotero.Reader={_readers:[]};r.Zotero.Relations={replacedItemPredicate:'replaces'};r.Zotero.URI={getItemURI:()=> 'zotero://item'};r.Zotero.DB.valueQueryAsync=async()=>0;let moved=0;
 r.Zotero.Items.moveChildItems=async(from,to,opts)=>{assert.equal(from,second);assert.equal(to,first);assert.equal(opts.includeTrashed,true);assert([...r.files.keys()].some(k=>k.endsWith('/manifest.json')));ann.parentItemID=to.id;moved++;};
 await r.start();await r.configure();await r.args.api.view(r.args,false);assert.equal(moved,0);assert.equal(second.deleted,false);
 await r.args.api.action(r.args,false,'fill',1);await r.tick();assert.equal(moved,0);assert.equal(ann.parentItemID,4);assert.equal(second.deleted,false);assert.equal(r.requests,1);assert(![...r.files.keys()].some(k=>k.endsWith('/original.pdf')));
});
test('identical PDF cleanup skips an attachment with an open reader',async()=>{
 const r=runtime(),first=r.items.get(2),common={isImportedAttachment:()=>true,getNote:()=>'',getTags:()=>[],getRelations:()=>({}),getRelationsByPredicate:()=>[],addRelation:()=>{},getAnnotations:()=>[],save:async()=>{}};
 Object.assign(first,common);const second={...first,id:4,key:'PDF00002'};r.items.set(4,second);r.parent.getAttachments=()=>[2,4];r.Zotero.Reader={_readers:[{itemID:4}]};let moved=0;r.Zotero.Items.moveChildItems=async()=>moved++;
 await r.start();await r.configure();await r.args.api.action(r.args,false,'fill',1);await r.tick();assert.equal(moved,0);assert.equal(second.deleted,false);assert.equal(r.requests,1);
});
test('automatic reading does not create redundant PDF backups',async()=>{
 const r=runtime(),first=r.items.get(2),common={isImportedAttachment:()=>true,getNote:()=>'',getTags:()=>[],getRelations:()=>({}),getRelationsByPredicate:()=>[],addRelation:()=>{},getAnnotations:()=>[],save:async()=>{}};
 Object.assign(first,common);const second={...first,id:4,key:'PDF00002'};r.items.set(4,second);r.parent.getAttachments=()=>[2,4];r.Zotero.Reader={_readers:[]};r.Zotero.Relations={replacedItemPredicate:'replaces'};r.Zotero.URI={getItemURI:()=> 'zotero://item'};r.Zotero.DB.valueQueryAsync=async()=>0;let moved=0;r.Zotero.Items.moveChildItems=async()=>moved++;
 let copies=0;r.context.IOUtils.copy=async()=>copies++;await r.start();await r.configure();await r.args.api.action(r.args,false,'fill',1);await r.tick();assert.equal(moved,0);assert.equal(copies,0);assert.equal(second.deleted,false);assert.equal(r.requests,1);
});
test('published PDF is selected over accepted article while both files remain intact',async()=>{
 const r=runtime(),first=r.items.get(2),title='Inflammasome activation in ankylosing spondylitis is associated with gut dysbiosis';
 first.getFilePathAsync=async()=>'/pdf/final';const second={...first,id:4,key:'PDF00002',getFilePathAsync:async()=>'/pdf/accepted'};
 r.items.set(4,second);r.parent.getAttachments=()=>[2,4];r.parent.getField=k=>({title,DOI:'10.1002/art.41644',extra:'rate: 2'}[k]||'');
 r.files.set('/pdf/final','final');r.files.set('/pdf/accepted','accepted');r.files.set('/text/2',title+' DOI 10.1002/art.41644');r.files.set('/text/4','Accepted Article '+title);
 r.Zotero.Fulltext.getItemCacheFile=p=>({path:'/text/'+p.id});
 await r.start();await r.configure();const v=await r.args.api.view(r.args,false);assert.equal(v.items[0].input.pdfKey,'PDF00001');assert.equal(v.items[0].input.pdfSelection,'automatic');
 await r.args.api.action(r.args,false,'fill',1);await r.tick();assert.equal(r.requests,1);assert.equal(second.deleted,false);
});
for(const annotated of [false,true])test(`reading retains accepted version ${annotated?'with annotations':'without annotations'}`,async()=>{
 const r=runtime(),first=r.items.get(2),title='Inflammasome activation in ankylosing spondylitis is associated with gut dysbiosis';
 const ann={annotationIsExternal:false,toJSON:()=>({key:'ANNOT001'})},common={isImportedAttachment:()=>true,getNote:()=>'',getTags:()=>[],getRelations:()=>({}),getAnnotations:()=>[],save:async()=>{}};
 Object.assign(first,common);first.getFilePathAsync=async()=>'/pdf/final';const second={...first,id:4,key:'PDF00002',getFilePathAsync:async()=>'/pdf/accepted',getAnnotations:()=>annotated?[ann]:[],hasEmbeddedAnnotations:async()=>false};
 r.items.set(4,second);r.parent.getAttachments=()=>[2,4];r.parent.getField=k=>({title,DOI:'10.1002/art.41644',extra:'rate: 2'}[k]||'');r.files.set('/pdf/final','final');r.files.set('/pdf/accepted','accepted');r.files.set('/text/2',title+' DOI 10.1002/art.41644');r.files.set('/text/4','Accepted Article '+title);
 r.Zotero.Fulltext.getItemCacheFile=p=>({path:'/text/'+p.id});r.Zotero.Reader={_readers:[]};r.Zotero.Items.moveChildItems=async()=>{throw Error('different versions must not move annotations');};r.Zotero.DB.valueQueryAsync=async()=>0;
 await r.start();await r.configure();await r.args.api.action(r.args,false,'fill',1);await r.tick();assert.equal(second.deleted,false);assert.equal(r.requests,1);
 assert(![...r.files.keys()].some(k=>k.endsWith('/original.pdf')));
});
test('host adapter corrupt state fails closed and preserves original bytes',async()=>{const r=runtime();const p='/profile/literature-flow-v1/state.json';r.files.set(p,'corrupt');await assert.rejects(()=>r.start(),/corrupt-local-state/);assert.equal(r.files.get(p),'corrupt');assert.equal(r.saves,0);});

test('host task table resolves titles and cancels a single stage without inference',async()=>{
 const r=runtime();await r.start();await r.configure();await r.args.api.action(r.args,false,'fill',2);
 const q=await r.args.api.queue();assert.equal(q.tasks[0].title,'Test paper');assert.equal(q.tasks.length,2);assert.equal(r.requests,0);
 assert.equal(await r.args.api.taskAction([q.tasks[1].id],'cancel'),1);const after=await r.args.api.queue();assert.equal(after.tasks[0].status,'queued');assert.equal(after.tasks[1].status,'cancelled');assert.equal(r.requests,0);assert.equal(r.saves,0);
});
test('task table remains usable when a task item cannot provide a title',async()=>{
 const r=runtime();await r.start();await r.configure();await r.args.api.action(r.args,false,'fill',1);
 const get=r.Zotero.Items.getAsync;r.Zotero.Items.getAsync=async id=>id===1?{}:get(id);
 const q=await r.args.api.queue();assert.equal(q.tasks[0].title,'PAPER001');
});
test('one-click automation preserves its initial history and reconciles a rating missed while paused',async()=>{
 const r=runtime();await r.start();await r.args.api.configure({role:'executor',baseURL:'http://localhost:9527/v1',model:'test'},'');
 await r.args.api.startAutomation();const statePath='/profile/literature-flow-v1/state.json',before=JSON.parse(r.files.get(statePath));
 assert.equal(before.auto,true);assert.equal(before.paused,false);assert.equal(Object.keys(before.baseline).length,1);assert.equal(before.tasks.length,0);
 r.parent.getField=k=>({extra:'rate: 5',title:'Test paper'}[k]||'');
 await r.args.api.pause();await r.args.api.startAutomation();await r.args.api.disableAuto();await r.args.api.enableAuto();
 const after=JSON.parse(r.files.get(statePath));assert.equal(after.enabledAt,before.enabledAt);assert.equal(after.baseline['user:123/PAPER001'].value,5);assert.deepEqual(after.tasks.map(t=>t.stage),['L1','L2','L3']);assert(after.tasks.every(t=>t.status==='cancelled'&&t.reason==='automation-disabled'));assert.equal(r.requests,0);assert.equal(r.saves,0);
 const q=await r.args.api.queue();assert.equal(q.baselineCount,1);assert.equal(q.connectionReady,true);
});
test('a PDF attached to an established item triggers L1 without reprocessing an existing PDF',async()=>{
 const r=runtime();await r.start();await r.configure();await r.args.api.startAutomation();assert.equal((await r.args.api.queue()).tasks.length,0);
 const pdf={...r.items.get(2),id:4,key:'NEWPDF01'};r.items.set(4,pdf);r.parent.getAttachments=()=>[2,4];runtime.lastObserver.notify('add','item',[4]);
 const i=r.timers.findIndex(t=>t.ms===2500);assert(i>=0);await r.timers.splice(i,1)[0].fn();const q=await r.args.api.queue();assert.equal(q.tasks.length,2);assert.equal(q.tasks[0].stage,'L1');assert.equal(q.tasks[0].status,'queued');
});
test('PDF added while automation is paused is found on resume without scanning all historical items',async()=>{
 const r=runtime();await r.start();await r.configure();await r.args.api.startAutomation();await r.args.api.pause();const pdf={...r.items.get(2),id:4,key:'NEWPDF01'};r.items.set(4,pdf);r.parent.getAttachments=()=>[2,4];
 await r.args.api.startAutomation();const q=await r.args.api.queue();assert.equal(q.tasks.length,2);assert.equal(q.tasks[0].stage,'L1');
});
test('tag exclusions cancel automatic tasks while manual right-click work remains available',async()=>{
 const r=runtime();await r.start();await r.args.api.configure({role:'executor',baseURL:'http://localhost:9527/v1',model:'test'},'');await r.args.api.startAutomation();
 r.parent.getField=k=>({extra:'rate: 5',title:'Test paper'}[k]||'');await r.args.api.startAutomation();assert.equal((await r.args.api.queue()).tasks.length,3);
 r.parent.tags.push('Skip');const result=await r.args.api.setExcludedTags(['skip','Skip']);assert.equal(result.tags.length,1);assert.equal(result.cancelled,3);
 let q=await r.args.api.queue();assert(q.tasks.every(t=>t.status==='cancelled'&&t.reason==='automation-excluded'));const view=await r.args.api.view(r.args,false);assert.deepEqual(plain(view.items[0].autoExcluded.tags),['Skip']);
 await r.args.api.action(r.args,false,'fill',1);q=await r.args.api.queue();assert.equal(q.tasks[0].status,'queued');assert.equal(q.tasks[0].mode,'manual');assert.equal(q.tasks[1].status,'cancelled');assert.equal(r.requests,0);
});
test('excluding a collection also excludes papers in descendant collections',async()=>{
 const r=runtime();await r.start();const result=await r.args.api.toggleCollectionExclusion([2]);assert.equal(result.excluded,true);assert.equal(result.exclusions.collections[0].name,'Root');
 const view=await r.args.api.view(r.args,false);assert.deepEqual(plain(view.items[0].autoExcluded.collections),['1:ROOTCOLL']);
 await r.args.api.removeExcludedCollection('1:ROOTCOLL');assert.equal((await r.args.api.exclusions()).collections.length,0);assert.equal((await r.args.api.view(r.args,false)).items[0].autoExcluded,null);
});
test('standby submits one synced request, executor accepts it once and clears it after the note completes',async()=>{
 const r=runtime();await r.start();const first=await r.args.api.action(r.args,false,'fill',1),second=await r.args.api.action(r.args,false,'fill',1);
 assert.equal(first.submitted,1);assert.equal(second.alreadyPending,1);assert.equal(r.requests,0);assert.equal((await r.args.api.view(r.args,false)).items[0].remoteRequests[0],1);
 await r.args.api.configure({role:'executor',baseURL:'http://localhost:9527/v1',model:'test'},'');await r.args.api.startAutomation();
 assert.equal((await r.args.api.queue()).tasks.length,1);await r.tick();assert.equal(r.requests,1);assert.equal(r.commits,1);
 assert.equal(r.parent.tags.some(tag=>tag.startsWith('LF:Request:')),false);assert.equal((await r.args.api.view(r.args,false)).items[0].levels.L1.state,'complete');
});
test('synced manual request bypasses automatic exclusion and is not queued twice',async()=>{
 const r=runtime();await r.start();r.parent.tags.push('Skip');await r.args.api.setExcludedTags(['Skip']);await r.args.api.action(r.args,false,'fill',1);
 await r.args.api.configure({role:'executor',baseURL:'http://localhost:9527/v1',model:'test'},'');await r.args.api.startAutomation();await r.args.api.startAutomation();
 const q=await r.args.api.queue();assert.equal(q.tasks.length,1);assert.equal(q.tasks[0].mode,'manual');await r.tick();assert.equal(r.requests,1);
});
test('first automation start during sync stays paused and leaves history uninitialized',async()=>{
 const r=runtime();await r.start();await r.configure();r.Zotero.Sync={Runner:{syncInProgress:true}};
 await assert.rejects(()=>r.args.api.startAutomation(),/同步/);const q=await r.args.api.queue();assert.equal(q.paused,true);assert.equal(q.auto,false);assert.equal(q.baseline,false);assert.equal(r.requests,0);
});
test('automation requires a saved connection and explicit promotion of a reading device',async()=>{
 const r=runtime();await r.start();await assert.rejects(()=>r.args.api.startAutomation({activateExecutor:true}),/地址/);
 await r.args.api.configure({role:'reader-standby',baseURL:'http://localhost:9527/v1',model:'test'},'');
 await assert.rejects(()=>r.args.api.startAutomation(),/确认本机/);assert.equal((await r.args.api.queue()).role,'reader-standby');
 await r.args.api.startAutomation({activateExecutor:true});const q=await r.args.api.queue();assert.equal(q.role,'executor');assert.equal(q.auto,true);assert.equal(q.paused,false);assert.equal(r.requests,0);
});
test('pause while initial history is being read supersedes a pending automation start',async()=>{
 const r=runtime();await r.start();await r.configure();let release,entered;const waiting=new Promise(resolve=>entered=resolve);
 r.Zotero.Items.getAll=()=>{entered();return new Promise(resolve=>release=()=>resolve([r.parent]));};
 const pending=r.args.api.startAutomation();await waiting;await r.args.api.pause();release();await assert.rejects(()=>pending,/已中止/);
 const q=await r.args.api.queue();assert.equal(q.paused,true);assert.equal(q.auto,false);assert.equal(q.baseline,false);assert.equal(r.requests,0);
});
for(const change of ['import','shutdown'])test(`${change} supersedes automation activation while history is being read`,async()=>{
 const r=runtime();await r.start();await r.configure();let release,entered;const waiting=new Promise(resolve=>entered=resolve);
 r.Zotero.Items.getAll=()=>{entered();return new Promise(resolve=>release=()=>resolve([r.parent]));};const pending=r.args.api.startAutomation();await waiting;
 if(change==='import'){r.files.set('/export.json',JSON.stringify({schema:1,model:'imported'}));await r.args.api.importConfig({});}else await r.context.LiteratureFlow.shutdown();
 release();await assert.rejects(()=>pending,/已中止/);const q=await r.args.api.queue();assert.equal(q.paused,true);assert.equal(q.auto,false);assert.equal(q.baseline,false);assert.equal(r.requests,0);
});
test('host adapter writes L1-L3 into one combined note and replays do not create notes or requests',async()=>{
 const r=runtime();await r.start();await r.configure();let calls=0;
 r.context.fetch=async()=>{const stage=['L1','L2','L3'][calls++],body=stage==='L1'?'**Finding**\nDATA_AVAILABILITY: NotReported\nDATA_ACCESSION: Not reported':pack.stages[stage].sections.map(s=>'## '+s+'\n**Evidence** from the paper.').join('\n');return {ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:body+'\nZOTERO_TAGS_JSON_START\n{"evidence":["Evidence:E2"]}\nZOTERO_TAGS_JSON_END'}}]})};};
 await r.args.api.action(r.args,false,'fill',3);await r.tick();await r.tick();await r.tick();
 assert.equal(calls,3);assert.equal(r.commits,1);assert.equal(r.parent.notes.length,1);const n=await r.Zotero.Items.getAsync(r.parent.notes[0]);assert(n.getTags().some(t=>t.tag==='LF:Combined'));assert(n.getTags().some(t=>t.tag==='AI-Summary'));assert(n.getNote().includes('<strong>'));
 const v=await r.args.api.view(r.args,false);for(const stage of ['L1','L2','L3'])assert.equal(v.items[0].levels[stage].state,'complete');
 const s=JSON.parse(r.files.get('/profile/literature-flow-v1/state.json'));assert.equal(new Set(s.tasks.map(t=>t.noteKey)).size,1);
 await r.args.api.action(r.args,false,'fill',3);await r.tick();assert.equal(calls,3);assert.equal(r.commits,1);
});
test('host consolidation preserves originals, creates a durable backup and is idempotent while paused',async()=>{
 const r=runtime();await r.start();await r.configure();await r.args.api.pause();const C=require('../addon/content/core');
 const old=new r.Zotero.Item('note');old.setNote(C.render('Existing **content**',{stage:'L1',revision:0,task:'old',parent:r.parent.key,scope:'user:123',source:'PDF_TEXT',prompt:pack.id,previous:[]},'Test paper'));old.addTag('LF:Note');await r.Zotero.DB.executeTransaction(()=>old.save());const html=old.getNote();
 const result=await r.args.api.consolidate(r.args,false);assert.equal(result.length,1);assert.equal(result[0].archived,1);assert.equal(old.getNote(),html);assert(old.getTags().some(t=>t.tag==='LF:Archive'));assert(!old.getTags().some(t=>t.tag==='AI-Summary'));assert([...r.files.keys()].some(p=>p.includes('/note-backups/')));assert.equal(r.requests,0);
 const v=await r.args.api.view(r.args,false);assert.equal(v.items[0].levels.L1.state,'complete');assert.equal(v.paused,true);
 const saves=r.saves;await r.args.api.consolidate(r.args,false);assert.equal(r.saves,saves);assert.equal(r.commits,2);
});
test('host consolidation refuses a concurrently edited original instead of overwriting it',async()=>{
 const r=runtime();await r.start();await r.configure();const C=require('../addon/content/core'),old=new r.Zotero.Item('note');old.setNote(C.render('Existing',{stage:'L1',revision:0,task:'old',parent:r.parent.key,scope:'user:123',source:'PDF_TEXT',prompt:pack.id,previous:[]},'Test paper'));old.addTag('LF:Note');await r.Zotero.DB.executeTransaction(()=>old.save());
 const tx=r.Zotero.DB.executeTransaction;r.Zotero.DB.executeTransaction=async fn=>{old.html+='User concurrent edit';return tx(fn);};
 await assert.rejects(()=>r.args.api.consolidate(r.args,false),/review-note-changed/);assert.equal(r.commits,1);assert(old.html.endsWith('User concurrent edit'));assert(!old.getTags().some(t=>t.tag==='LF:Archive'));assert.equal(r.requests,0);
});

test('existing combined notes gain native summary discovery without body changes or inference',async()=>{
 const r=runtime();await r.start();await r.configure();await r.args.api.action(r.args,false,'fill',1);await r.tick();await r.args.api.pause();
 const note=await r.Zotero.Items.getAsync(r.parent.notes[0]);note.tags=note.tags.filter(t=>t.tag!=='AI-Summary');
 const body=note.getNote(),requests=r.requests,commits=r.commits;
 await r.args.api.consolidate(r.args,false);
 assert(note.getTags().some(t=>t.tag==='AI-Summary'));assert.equal(note.getNote(),body);assert.equal(r.requests,requests);assert.equal(r.commits,commits);
 assert.equal((await r.args.api.view(r.args,false)).items[0].levels.L1.state,'complete');
 const saves=r.saves;await r.args.api.consolidate(r.args,false);assert.equal(r.saves,saves);
});
test('latest-only consolidation moves recognized source notes to trash after a durable backup',async()=>{
 const r=runtime();await r.start();await r.configure();await r.args.api.pause();const C=require('../addon/content/core');
 const old=new r.Zotero.Item('note');old.dateModified='2026-01-01 00:00:00';old.setNote(C.render('Older',{stage:'L2',revision:0,task:'older',parent:r.parent.key,scope:'user:123',source:'PDF_TEXT',prompt:pack.id,previous:[]},'Test'));old.addTag('LF:Note');
 const latest=new r.Zotero.Item('note');latest.dateModified='2026-02-01 00:00:00';latest.setNote(C.render('**Latest**',{stage:'L2',revision:0,task:'latest',parent:r.parent.key,scope:'user:123',source:'PDF_TEXT',prompt:pack.id,previous:[]},'Test'));latest.addTag('LF:Note');
 await r.Zotero.DB.executeTransaction(async()=>{await old.save();await latest.save();});
 const beforeRequests=r.requests,progress=[],result=await r.args.api.consolidate(r.args,false,{latestOnly:true,deleteSources:true,onProgress:p=>progress.push(p)});
 assert.equal(result[0].deleted,2);assert.equal(old.deleted,true);assert.equal(latest.deleted,true);assert.equal(r.requests,beforeRequests);assert([...r.files.keys()].some(p=>p.includes('/note-backups/')));
 assert.deepEqual([...new Set(progress.map(p=>p.phase))],['start','checking','backup','write','trash','complete','done']);assert(progress.every(p=>p.total===1));
 const notes=(await r.Zotero.Items.getAsync(r.parent.notes)).filter(n=>!n.deleted);assert.equal(notes.length,1);assert(notes[0].getNote().includes('<strong>Latest</strong>'));assert(notes[0].getTags().some(t=>t.tag==='AI-Summary'));
});

test('destructive collection consolidation skips papers without recognized source notes',async()=>{
 const r=runtime();await r.start();await r.configure();const progress=[],result=await r.args.api.consolidate(r.args,false,{latestOnly:true,deleteSources:true,onProgress:p=>progress.push(p)});
 assert.deepEqual(plain(result),[]);assert.deepEqual(plain(progress),[{phase:'start',current:0,total:0,title:''},{phase:'done',current:0,total:0,title:''}]);assert.equal(r.saves,0);assert.equal(r.requests,0);
});

test('consolidation preview reports exact source and duplicate-stage counts without writes',async()=>{
 const r=runtime();await r.start();await r.configure();await r.args.api.pause();const C=require('../addon/content/core');
 for(const task of ['first','second']){const n=new r.Zotero.Item('note');n.setNote(C.render(task,{stage:'L2',revision:0,task,parent:r.parent.key,scope:'user:123',source:'PDF_TEXT',prompt:pack.id,previous:[]},'Test'));n.addTag('LF:Note');await r.Zotero.DB.executeTransaction(()=>n.save());}
 const before=r.saves,p=await r.args.api.consolidationPreview(r.args,false);assert.equal(r.saves,before);assert.equal(p.papers,1);assert.equal(p.sources,2);assert.equal(p.duplicateStageGroups,1);assert.deepEqual(plain(p.rows[0].stages),['L2']);
 assert.equal(p.rows[0].selections.length,1);assert.equal(p.rows[0].selections[0].stage,'L2');assert.equal(p.rows[0].selections[0].candidates.length,2);assert.equal(p.rows[0].selections[0].candidates.filter(c=>c.selected).length,1);assert(p.rows[0].selections[0].candidates.every(c=>c.basis));
});

test('a removed explicitly bound PDF is reported as a missing binding, not missing attachments',async()=>{
 const r=runtime();await r.start();await r.configure();await r.args.api.bind(r.args,'PDF00001','');
 const replacement={...r.items.get(2),id:4,key:'PDF00002'};r.items.set(4,replacement);r.parent.getAttachments=()=>[4];
 const view=await r.args.api.view(r.args,false);assert.equal(view.items[0].input,'review-pdf-binding-missing');assert.equal(r.requests,0);
});

test('a PDF web link does not block choosing a local PDF and remains untouched',async()=>{
 const r=runtime(),linked={...r.items.get(2),id:4,key:'WEBPDF01',attachmentLinkMode:3,getFilePathAsync:async()=>false};r.items.set(4,linked);r.parent.getAttachments=()=>[2,4];
 await r.start();await r.configure();await r.args.api.action(r.args,false,'fill',1);await r.tick();
 assert.equal(r.requests,1);assert.equal(r.commits,1);assert.equal(linked.deleted,false);assert.equal(r.parent.getAttachments().length,2);
});
test('a PDF web link alone waits for a local file without requesting inference',async()=>{
 const r=runtime(),linked={...r.items.get(2),id:4,key:'WEBPDF01',attachmentLinkMode:3,getFilePathAsync:async()=>false};r.items.set(4,linked);r.parent.getAttachments=()=>[4];
 await r.start();await r.configure();await r.args.api.action(r.args,false,'fill',1);await r.tick();
 const q=await r.args.api.queue();assert.equal(q.tasks[0].reason,'waiting-local-pdf');assert.equal(r.requests,0);assert.equal(linked.deleted,false);
});

test('problem diagnosis reports missing saved sections without inference or edits',async()=>{
 const r=runtime();await r.start();await r.configure();await r.args.api.action(r.args,false,'fill',1);await r.tick();await r.args.api.action(r.args,false,'fill',2);
 r.context.fetch=async()=>({ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:'## One-Sentence Conclusion\nA finding.\nZOTERO_TAGS_JSON_START\n{"evidence":["Evidence:E2"]}\nZOTERO_TAGS_JSON_END'}}]})});await r.tick();
 const q=await r.args.api.queue(),t=q.tasks.find(t=>t.stage==='L2');assert.equal(t.reason,'output-missing-sections');const before=r.saves,d=await r.args.api.diagnoseTask(t.id);assert(d.missingSections.includes('Research Question'));assert(!d.missingSections.includes('One-Sentence Conclusion'));assert.equal(r.saves,before);
});

test('remote request reports queued and running states and clears status on completion',async()=>{
 const r=runtime();await r.start();await r.args.api.action(r.args,false,'fill',1);assert.equal((await r.args.api.view(r.args,false)).items[0].remoteProgress[0].state,'submitted');
 await r.args.api.configure({role:'executor',baseURL:'http://localhost:9527/v1',model:'test'},'');await r.args.api.startAutomation();
 assert.equal((await r.args.api.view(r.args,false)).items[0].remoteProgress[0].state,'queued');let observed;
 r.context.fetch=async()=>{observed=(await r.args.api.view(r.args,false)).items[0].remoteProgress[0].state;return {ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:'Finding.\nDATA_AVAILABILITY: NotReported\nDATA_ACCESSION: Not reported\nZOTERO_TAGS_JSON_START\n{"evidence":["Evidence:E2"]}\nZOTERO_TAGS_JSON_END'}}]})};};
 await r.tick();assert.equal(observed,'running');assert.equal(r.parent.tags.some(t=>/^LF:(Request|Remote):/.test(t)),false);assert.equal((await r.args.api.view(r.args,false)).items[0].levels.L1.state,'complete');
});
test('remote request reports failure without leaking output or duplicating task',async()=>{
 const r=runtime();await r.start();await r.args.api.action(r.args,false,'fill',1);await r.args.api.configure({role:'executor',baseURL:'http://localhost:9527/v1',model:'test'},'');await r.args.api.startAutomation();
 r.context.fetch=async()=>({ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:'malformed result'}}]})});await r.tick();const q=await r.args.api.queue();assert.equal(q.tasks.length,1);assert.equal(q.tasks[0].status,'failed');assert.equal((await r.args.api.view(r.args,false)).items[0].remoteProgress[0].state,'failed');assert.equal(r.parent.tags.filter(t=>t.startsWith('LF:Remote:')).length,1);
});

function installMinerUFixture(r){
 const parent=r.parent,pdf=r.items.get(2),entries={
  '_llm_source.json':JSON.stringify({kind:'llm-for-zotero/mineru-cache-source',version:2,parentItemKey:'PAPER001',attachmentKey:'PDF00001'}),
  'manifest.json':JSON.stringify({totalPages:10}),
  'content_list.json':JSON.stringify(Array.from({length:10},(_,page_idx)=>({page_idx}))),
  'full.md':'# Source\nVerified OCR text'
 };const zip={id:4,key:'ZIP00001',parentItemID:1,attachmentContentType:'application/zip',deleted:false,getFilePathAsync:async()=>'/cache.zip',getField:()=> 'MinerU cache PDF00001.zip'};
 r.items.set(4,zip);r.files.set('/cache.zip','zip binary');let ids=[2,4],imports=0;parent.getAttachments=()=>ids;
 const classes=r.context.Components.classes;classes['@mozilla.org/file/local;1']={createInstance:()=>({initWithPath(path){this.path=path;}})};
 classes['@mozilla.org/libjar/zip-reader;1']={createInstance:()=>({open(){},close(){},hasEntry:name=>Object.hasOwn(entries,name),getEntry:name=>({realSize:Buffer.byteLength(entries[name])}),getInputStream:name=>({value:entries[name]})})};
 classes['@mozilla.org/intl/converter-input-stream;1']={createInstance:()=>({init(input){this.value=input.value;},readString(n,chunk){if(this.value===null)return 0;chunk.value=this.value;this.value=null;return chunk.value.length;},close(){}})};
 r.context.IOUtils.remove=async path=>{r.files.delete(path);};
 r.Zotero.Attachments={LINK_MODE_LINKED_URL:3,importFromFile:async options=>{imports++;const id=10+imports,key='MD00000'+imports,path='/import-'+imports+'.md';r.files.set(path,r.files.get(options.file));const md={id,key,parentItemID:1,deleted:false,attachmentContentType:'text/markdown',getField:()=>options.title,getFilePathAsync:async()=>path};r.items.set(id,md);ids=[...ids,id];return md;}};
 return {entries,pdf,zip,get imports(){return imports;}};
}
test('MinerU preview verifies cache and explicit import binds text without duplicate attachments',async()=>{
 const r=runtime(),f=installMinerUFixture(r);await r.start();await r.configure();const rows=await r.args.api.sourceCatalog(r.args);assert(rows.some(a=>a.key==='ZIP00001'&&a.cache&&a.available));
 const preview=await r.args.api.previewMinerU(r.args,'PDF00001','ZIP00001');assert.equal(preview.pages,10);assert.equal(preview.pdfPages,10);const result=await r.args.api.importMinerU(r.args,preview.token);assert.equal(f.imports,1);assert.equal(result.markdownKey,'MD000001');assert.equal((await r.args.api.view(r.args,false)).items[0].input.mode,'MINERU_TEXT');
 const repeat=await r.args.api.previewMinerU(r.args,'PDF00001','ZIP00001');await r.args.api.importMinerU(r.args,repeat.token);assert.equal(f.imports,1);assert.equal(f.zip.deleted,false);assert.equal(f.pdf.deleted,false);
});
test('MinerU import rejects wrong source, changed PDF and mismatched page count',async()=>{
 const r=runtime(),f=installMinerUFixture(r);await r.start();await r.configure();f.entries['_llm_source.json']=JSON.stringify({kind:'llm-for-zotero/mineru-cache-source',version:2,parentItemKey:'PAPER001',attachmentKey:'OTHER'});await assert.rejects(()=>r.args.api.previewMinerU(r.args,'PDF00001','ZIP00001'),/不一致/);
 f.entries['_llm_source.json']=JSON.stringify({kind:'llm-for-zotero/mineru-cache-source',version:2,parentItemKey:'PAPER001',attachmentKey:'PDF00001'});f.entries['manifest.json']=JSON.stringify({totalPages:9});await assert.rejects(()=>r.args.api.previewMinerU(r.args,'PDF00001','ZIP00001'),/页数/);
 f.entries['manifest.json']=JSON.stringify({totalPages:10});const preview=await r.args.api.previewMinerU(r.args,'PDF00001','ZIP00001');r.files.set('/attachment/paper.pdf','different file');await assert.rejects(()=>r.args.api.importMinerU(r.args,preview.token),/已变化/);assert.equal(f.imports,0);
});

test('the PDF cancellation policy persists and cannot be changed by a standby device',async()=>{
 const r=runtime();await r.start();await assert.rejects(()=>r.args.api.setPDFCancelPolicy(false),/执行设备/);await r.configure();assert.equal((await r.args.api.queue()).reviveCancelledOnPDF,false);await r.args.api.setPDFCancelPolicy(false);assert.equal((await r.args.api.queue()).reviveCancelledOnPDF,false);const state=JSON.parse(r.files.get('/profile/literature-flow-v1/state.json'));assert.equal(state.reviveCancelledOnPDF,false);await r.args.api.setPDFCancelPolicy(true);assert.equal((await r.args.api.queue()).reviveCancelledOnPDF,true);
});
test('conflicting synced status tags are shown as syncing and preserve the request',async()=>{
 const r=runtime();await r.start();await r.args.api.action(r.args,false,'fill',1);const req=r.parent.tags.find(t=>t.startsWith('LF:Request:'));const match=/^LF:Request:L([123]):(.+)$/.exec(req);r.parent.tags.push(`LF:Remote:L${match[1]}:${match[2]}:running`,`LF:Remote:L${match[1]}:${match[2]}:failed`);
 const view=await r.args.api.view(r.args,false);assert.equal(view.items[0].remoteProgress[0].state,'syncing');assert(r.parent.tags.includes(req));assert.equal(r.requests,0);
});

test('two-device simulated sync communicates request progress and completed note without reader inference',async()=>{
 const reader=runtime(),executor=runtime();await reader.start();await executor.start();await reader.args.api.action(reader.args,false,'fill',1);
 executor.parent.tags=[...reader.parent.tags];await executor.args.api.configure({role:'executor',baseURL:'http://localhost:9527/v1',model:'test'},'');await executor.args.api.startAutomation();
 reader.parent.tags=[...executor.parent.tags];assert.equal((await reader.args.api.view(reader.args,false)).items[0].remoteProgress[0].state,'queued');
 let release,started;const arrived=new Promise(resolve=>started=resolve);executor.context.fetch=async()=>{started();await new Promise(resolve=>release=resolve);return {ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:'Finding.\nDATA_AVAILABILITY: NotReported\nDATA_ACCESSION: Not reported\nZOTERO_TAGS_JSON_START\n{"evidence":["Evidence:E2"]}\nZOTERO_TAGS_JSON_END'}}]})};};
 const pending=executor.tick();await arrived;reader.parent.tags=[...executor.parent.tags];assert.equal((await reader.args.api.view(reader.args,false)).items[0].remoteProgress[0].state,'running');release();await pending;
 reader.parent.tags=[...executor.parent.tags];reader.parent.notes=[...executor.parent.notes];for(const id of executor.parent.notes)reader.items.set(id,executor.items.get(id));const view=await reader.args.api.view(reader.args,false);assert.equal(view.items[0].levels.L1.state,'complete');assert.equal(view.items[0].remoteProgress.length,0);assert.equal(reader.requests,0);
});

test('reader device cannot create a misleading local-only source binding',async()=>{
 const r=runtime(),f=installMinerUFixture(r);await r.start();await assert.rejects(()=>r.args.api.bind(r.args,'PDF00001',''),/执行端/);const preview=await r.args.api.previewMinerU(r.args,'PDF00001','ZIP00001');await assert.rejects(()=>r.args.api.importMinerU(r.args,preview.token),/执行端/);assert.equal(f.imports,0);
});

test('a PDF web link alone does not create a task but a real imported PDF does',async()=>{
 const r=runtime();r.parent.getAttachments=()=>[];await r.start();await r.configure();await r.args.api.startAutomation();const web={...r.items.get(2),id:4,key:'WEBPDF01',attachmentLinkMode:3,getFilePathAsync:async()=>false};r.items.set(4,web);r.parent.getAttachments=()=>[4];runtime.lastObserver.notify('add','item',[4]);let i=r.timers.findIndex(t=>t.ms===2500);await r.timers.splice(i,1)[0].fn();assert.equal((await r.args.api.queue()).tasks.length,0);
 const pdf={...r.items.get(2),id:5,key:'NEWPDF01',attachmentLinkMode:1};r.items.set(5,pdf);r.parent.getAttachments=()=>[4,5];runtime.lastObserver.notify('add','item',[5]);i=r.timers.findIndex(t=>t.ms===2500);await r.timers.splice(i,1)[0].fn();assert.equal((await r.args.api.queue()).tasks.length,2);
});
test('PDF web links added while paused do not trigger tasks during reconciliation',async()=>{
 const r=runtime();r.parent.getAttachments=()=>[];await r.start();await r.configure();await r.args.api.startAutomation();await r.args.api.pause();const web={...r.items.get(2),id:4,key:'WEBPDF01',attachmentLinkMode:3,getFilePathAsync:async()=>false};r.items.set(4,web);r.parent.getAttachments=()=>[4];await r.args.api.startAutomation();assert.equal((await r.args.api.queue()).tasks.length,0);
});

test('partial MinerU coverage requires explicit override and identifies missing pages',async()=>{
 const r=runtime(),f=installMinerUFixture(r);await r.start();await r.configure();f.entries['content_list.json']=JSON.stringify([{page_idx:0},{page_idx:2}]);const p=await r.args.api.previewMinerU(r.args,'PDF00001','ZIP00001');assert.equal(p.pages,2);assert.equal(p.missingCount,8);assert.deepEqual(plain(p.missingPages),[2,4,5,6,7,8,9,10]);assert(p.excerpt.includes('Verified OCR text'));await assert.rejects(()=>r.args.api.importMinerU(r.args,p.token),/明确确认/);await assert.rejects(()=>r.args.api.importMinerU(r.args,p.token,{confirmUnverified:'true'}),/明确确认/);assert.equal(f.imports,0);await r.args.api.importMinerU(r.args,p.token,{confirmUnverified:true});assert.equal(f.imports,1);
});
test('unknown PDF page count requires explicit override even with complete cache',async()=>{
 const r=runtime(),f=installMinerUFixture(r);r.Zotero.Fulltext.getPages=async()=>({indexedPages:0,total:0});await r.start();await r.configure();const p=await r.args.api.previewMinerU(r.args,'PDF00001','ZIP00001');assert.equal(p.pdfPages,null);assert.equal(p.missingCount,0);await assert.rejects(()=>r.args.api.importMinerU(r.args,p.token),/页数未知/);assert.equal(f.imports,0);await r.args.api.importMinerU(r.args,p.token,{confirmUnverified:true});assert.equal(f.imports,1);
});
test('a new local linked-file PDF still triggers automatic work',async()=>{
 const r=runtime();r.parent.getAttachments=()=>[];await r.start();await r.configure();await r.args.api.startAutomation();const pdf={...r.items.get(2),id:4,key:'LINKPDF1',attachmentLinkMode:2};r.items.set(4,pdf);r.parent.getAttachments=()=>[4];runtime.lastObserver.notify('add','item',[4]);const i=r.timers.findIndex(t=>t.ms===2500);await r.timers.splice(i,1)[0].fn();assert.equal((await r.args.api.queue()).tasks.length,2);
});
test('Zotero 10/11 collection selection uses plural API and read-only checks do not index',async()=>{
 const r=runtime();await r.start();let indexing=0;r.Zotero.Fulltext.indexItems=async()=>indexing++;
 r.Zotero.Fulltext.getPages=async()=>({indexedPages:1,total:3});
 const pane=r.Zotero.getMainWindow().ZoteroPane;
 pane.getSelectedCollections=()=>[{id:2},{id:3}];pane.getSelectedCollection=()=>{throw Error('removed')};
 r.menus[2].menus[0].menus[0].onCommand(null,{});assert.deepEqual(plain(r.args.collections),[2,3]);
 await r.args.api.view(r.args,false);assert.equal(indexing,0);assert.equal(r.requests,0);
});
test('daily audit is local, skips untouched history and detects tag-only notes',async()=>{
 const r=runtime();await r.start();await r.configure();await r.args.api.startAutomation();await r.tick();
 const q=await r.args.api.queue();assert.equal(q.lastAudit.checked,0);
 r.parent.tags=['AI:L1'];const report=await r.args.api.auditRecent();
 assert.equal(report.rows[0].eligible,false);assert(report.rows[0].issues.includes('L1 review'));
 assert.equal(r.saves,0);assert.equal(r.requests,0);
});
test('full-text handoff exposes only genuinely missing PDF task identities',async()=>{
 const r=runtime();await r.start();await r.configure();r.parent.getAttachments=()=>[];
 await r.args.api.action(r.args,false,'fill',1);await r.tick();
 const missing=await r.args.api.fulltextNeeds();assert.equal(missing.length,1);
 assert.deepEqual(Object.keys(missing[0]).sort(),['parent','scope','stage','taskID']);
 await r.args.api.taskAction([missing[0].taskID],'cancel');await r.args.api.disableAuto();
 assert.equal((await r.args.api.fulltextNeeds()).length,0);assert.equal(r.requests,0);
});
test('automatic shutdown preserves manual cancellation across later changes',async()=>{
 const r=runtime();await r.start();await r.configure();await r.args.api.startAutomation();
 r.parent.getField=k=>k==='extra'?'rate: 5':'Test';await r.args.api.resume();
 const tasks=(await r.args.api.queue()).tasks;await r.args.api.taskAction([tasks[0].id],'cancel');
 await r.args.api.disableAuto();assert.equal((await r.args.api.queue()).tasks[0].reason,'user');
});

test('handoff rechecks PDF, scope, cancellation, existing queue and pause before submission',async()=>{
 let sent=0,known=false;
 const link={sync:async()=>{},module:{permitted:()=>true,canSubmit:()=>!known,status:()=>({strategy:'test'}),
   submit:items=>{sent+=items.length;return {skipped:0,queued:items.length};}}};
 const r=runtime(link);await r.start();await r.configure();r.parent.getAttachments=()=>[];
 const api=r.args.api;
 await api.action(r.args,false,'fill',1);await r.tick();
 const [missing]=await api.fulltextNeeds(),ids=[missing.taskID,missing.taskID];
 assert.equal(sent,0);known=true;
 await assert.rejects(api.acquireMissing(ids),/没有可提交/);
 known=false;r.parent.getAttachments=()=>[2];
 await assert.rejects(api.acquireMissing(ids),/没有可提交/);
 r.parent.getAttachments=()=>[];r.parent.key='CHANGED';
 await assert.rejects(api.acquireMissing(ids),/没有可提交/);r.parent.key=missing.parent;
 assert.equal((await api.acquireMissing(ids)).queued,1);
 await api.taskAction(ids,'cancel');await assert.rejects(api.acquireMissing(ids),/没有可提交/);
 await api.pause();await assert.rejects(api.acquireMissing(ids),/恢复执行端/);
 assert.equal(sent,1);assert.equal(r.requests,0);
});
test('backup preview is scoped to original parent, local only and read-only',async()=>{
 const r=runtime();await r.start();await r.configure();r.parent.tags=['AI:L1'];
 const row=(await r.args.api.auditRecent()).rows[0],io=r.context.IOUtils;
 const note={key:'OLD',tags:['AI-Generated'],html:'AI 管家 - Real article\nSUMMARY: Article summary from a validated local backup.'};
 const before=r.saves;io.exists=async()=>true;io.getChildren=async()=>['correct.json','wrong.json','bad.json'];
 io.readUTF8=async file=>file==='bad.json'?'{':JSON.stringify({scope:file==='correct.json'?'user:123':'user:444',parent:r.parent.key,notes:[{...note,html:note.html+file}]});
 const result=await r.args.api.backupSummaries(row);assert.equal(result.length,1);assert(result[0].endsWith('correct.json'));
 assert.equal(r.requests,0);assert.equal(r.saves,before);
});

test('reader Find Full Text uses a single synced request per missing parent',async()=>{
 const r=runtime();await r.start();
 let confirmed=0;
 r.Services.prompt={confirm:()=>{confirmed++;return true;}};
 const click=r.menus[0].menus[0].menus[9].onCommand, choice={items:[r.parent,r.items.get(2),1]};
 await click(null,choice);assert.equal(confirmed,0);
 r.items.get(2).attachmentLinkMode=3;
 await click(null,choice);await click(null,choice);
 assert.equal(confirmed,1);assert.equal(r.saves,1);assert.equal(r.requests,0);
 assert.match(r.parent.tags[0],/^LF:Request:PDF:[0-9a-f-]{36}$/);
 assert.equal((await r.args.api.view(r.args,false)).items[0].pdfProgress,'submitted');
 assert.equal((await r.args.api.queue()).tasks.length,0);
});
test('reader collection requests respect cancellation, writable personal library and deduplication',async()=>{
 const r=runtime();await r.start();r.parent.getAttachments=()=>[];
 const find=r.menus[2].menus[0].menus[10].onCommand;
 const invoke=()=>find(null,{collections:[2,3]});
 r.Services.prompt={confirm:()=>false};await invoke();assert.equal(r.saves,0);
 r.Services.prompt.confirm=()=>true;r.lib.editable=false;await invoke();assert.equal(r.saves,0);
 r.lib.editable=true;r.Zotero.Users.getCurrentUserID=()=>null;await invoke();assert.equal(r.saves,0);
 r.Zotero.Users.getCurrentUserID=()=>123;await invoke();assert.equal(r.saves,1);
});
test('PDF sync on executor accepts once, tracks auth, clears on attachment and ignores replay',async()=>{
 let sent=0,state;
 const link={sync:async()=>{},module:{permitted:()=>true,entry:()=>state,canSubmit:()=>true,status:()=>({}),submit:async()=>{sent++;state='waiting_auth';}}};
 const r=runtime(link);await r.start();await r.configure();
 const flow=r.context.LiteratureFlow,tag='LF:Request:PDF:'+crypto.randomUUID();
 r.parent.tags=['ordinary',tag];r.parent.getAttachments=()=>[];
 await Promise.all([flow.checkPDFRequests(),flow.checkPDFRequests()]);
 assert.equal(sent,1);assert.match(r.parent.tags.at(-1),/:waiting_auth$/);
 await flow.checkPDFRequests();assert.equal(r.saves,1);
 state='done';r.parent.getAttachments=()=>[2];await flow.checkPDFRequests();
 assert.deepEqual(r.parent.tags,['ordinary']);
 r.parent.tags.push(tag);state=null;r.parent.getAttachments=()=>[];
 await flow.checkPDFRequests();assert.equal(sent,1);assert.match(r.parent.tags.at(-1),/:review$/);
 assert.equal((await r.args.api.queue()).tasks.length,0);
 assert.equal(r.requests,0);
});
test('executor does not submit stopped, previously queued, paused or already attached PDF requests',async()=>{
 let sent=0,state;
 const link={sync:async()=>{},module:{permitted:()=>true,entry:()=>state,canSubmit:()=>true,status:()=>({}),submit:async()=>{sent++;}}};
 const r=runtime(link);await r.start();await r.configure();const flow=r.context.LiteratureFlow;
 const request=()=>{r.parent.tags=['LF:Request:PDF:'+crypto.randomUUID()];};
 request();await flow.checkPDFRequests();assert.deepEqual(r.parent.tags,[]);
 r.parent.getAttachments=()=>[];
 for(state of ['failed','cancelled','submitted','review','waiting_quota']){
   request();await flow.checkPDFRequests();assert.equal(sent,0);assert.equal(r.parent.tags.length,2);
 }
 state=undefined;await r.args.api.pause();request();await flow.checkPDFRequests();assert.equal(sent,0);
});

async function freshPaper(){
 let sent=0,now=Date.now();
 const link={sync:async()=>{},module:{permitted:()=>true,record:()=>null,canSubmit:()=>true,status:()=>({}),submit:async(items,guard)=>{if(guard())sent+=items.length;}}};
 const r=runtime(link);
 r.Zotero.Items.get=id=>r.items.get(id);
 r.context.Date=class extends Date{static now(){return now;}};
 r.parent.getAttachments=()=>[];
 r.parent.getField=k=>k==='title'?'new publication':'';
 r.Zotero.Items.getAll=async()=>[];
 await r.start();await r.configure();const api=r.args.api;
 await api.startAutomation();await api.pipelineOption('autoFetch',true);
 now+=1000;
 r.Zotero.Items.getAll=async()=>[r.parent];await api.resume();
 return {r,api,advance:ms=>now+=ms,sent:()=>sent};
}
test('only a new personal L1 with missing PDF triggers one automatic lookup after sync grace',async()=>{
 const {r,api,advance,sent}=await freshPaper();
 await r.tick();assert.equal(sent(),0);advance(120001);
 r.Zotero.Sync={Runner:{syncInProgress:true}};await r.tick();assert.equal(sent(),0);
 r.Zotero.Sync.Runner.syncInProgress=false;await r.tick();await r.tick();assert.equal(sent(),1);
 assert.equal((await api.queue()).tasks[0].reason,'waiting-pdf');assert.equal(r.requests,0);
 r.parent.getAttachments=()=>[2];advance(35000);await r.tick();assert.equal(r.requests,1);assert.equal(r.commits,1);
});
for(const mode of ['cancel','disabled','pause','excluded','arrived','preexisting'])test('automatic lookup skips '+mode,async()=>{
 const {r,api,advance,sent}=await freshPaper();await r.tick();advance(140000);
 if(mode==='cancel')await api.taskAction([(await api.queue()).tasks[0].id],'cancel');
 if(mode==='disabled')await api.pipelineOption('autoFetch',false);
 if(mode==='pause')await api.pause();
 if(mode==='excluded'){r.parent.tags=['skip'];await api.setExcludedTags(['skip']);}
 if(mode==='arrived')r.parent.getAttachments=()=>[2];
 if(mode==='preexisting'){await api.pipelineOption('autoFetch',false);await api.pipelineOption('autoFetch',true);}
 await r.tick();assert.equal(sent(),0);
});
test('resume after PDF can be disabled independently of auto acquisition',async()=>{
 const {r,api,advance,sent}=await freshPaper();await api.pipelineOption('resumePDF',false);
 await r.tick();advance(140000);await r.tick();assert.equal(sent(),1);
 r.parent.getAttachments=()=>[2];advance(35000);await r.tick();assert.equal(r.requests,0);
 await api.pipelineOption('resumePDF',true);await r.tick();assert.equal(r.requests,1);
});
test('periodic sweep repairs lost new L1 and leaves untouched history alone',async()=>{
 const {r,advance}=await freshPaper(),path='/profile/literature-flow-v1/state.json';
 const s=JSON.parse(r.files.get(path));s.tasks=[];s.lastAudit=null;
 const sim=runtime();sim.files.set(path,JSON.stringify(s));sim.parent.getAttachments=()=>[];
 sim.parent.getField=r.parent.getField;
 await sim.start();await sim.tick();
 assert.equal((await sim.args.api.queue()).tasks.length,1);
});
test('supplement alone and mismatch never enter inference',async()=>{
 const r=runtime();r.items.get(2).getField=()=> 'Supplementary information';
 await r.start();await r.configure();assert.equal((await r.args.api.view(r.args,false)).items[0].input,'waiting-pdf');
 const link={sync:async()=>{},module:{permitted:()=>true,status:()=>({}),record:()=>({state:'review',attachmentID:2})}};
 const a=runtime(link);await a.start();await a.configure();await a.args.api.action(a.args,false,'fill',1);await a.tick();
 assert.equal((await a.args.api.queue()).tasks[0].reason,'review-pdf-identity');assert.equal(a.requests,0);
});
test('a delayed PDF index can still stop inference before a mismatched paper is sent',async()=>{
 const checks=[];
 const link={sync:async()=>{},module:{permitted:()=>true,status:()=>({}),record:()=>({state:'done',attachmentID:2,verification:'inconclusive'}),
 checkIndexed:(parent,pdf,text,update)=>{checks.push(update);return 'review';}}};
 const r=runtime(link);await r.start();await r.configure();const api=r.args.api;
 await api.view(r.args,false);assert.equal(checks[0],false);
 await api.action(r.args,false,'fill',1);await r.tick();
 assert.equal(checks.at(-1),true);assert.equal(r.requests,0);
 assert.equal((await api.queue()).tasks[0].reason,'review-pdf-identity');
});
test('restore uses the original managed attachment only and never overwrites a local file',async()=>{
 const r=runtime();await r.start();let downloads=0;const path='/attachment/paper.pdf';
 r.items.get(2).isImportedAttachment=()=>true;r.Zotero.Sync={Runner:{downloadFile:async p=>{downloads++;assert.equal(p.id,2);r.files.set(path,'pdf');}}};
 await assert.rejects(r.args.api.restorePDF(r.args),/已经存在/);r.files.delete(path);
 await r.args.api.restorePDF(r.args);assert.equal(downloads,1);assert.equal(r.requests,0);
});
test('paired reader cannot silently become another executor',async()=>{
 const r=runtime();r.files.set('/profile/literature-flow-v1/peer.json','{"mode":"read"}');
 await r.start();const api=r.args.api;assert((await api.queue()).pairedReader);
 await assert.rejects(r.configure(),/配对/);
 await assert.rejects(api.startAutomation({activateExecutor:true}),/配对/);
 assert.equal((await api.queue()).role,'reader-standby');assert.equal(r.requests,0);
});
test('dashboard filters private material, rejects stale actions, and archives without deleting',async()=>{
 const {r,api}=await freshPaper();await r.tick();const d=await api.dashboard(),token=d.rows[0].token;
 assert.equal(d.rows[0].pdf,'missing');assert.equal(d.rows[0].history.at(-1).status,'waiting');
 assert(!JSON.stringify(d).match(/local-test-key|localhost|response|profile/));
 for(const bad of [{account:'user:321'},{at:1}])await assert.rejects(api.operate({...d,...bad},'cancel',[token]));
 assert.equal(await api.operate(d,'cancel',[token]),1);
 await assert.rejects(api.operate(d,'cancel',[token]),/队列已变化/);
 const current=await api.dashboard();assert.equal(await api.operate(current,'archive',[current.rows[0].token]),1);
 const archived=await api.dashboard();assert(archived.rows[0].archived);assert.equal(r.parent.deleted,false);
 assert.equal(await api.operate(archived,'restore',[archived.rows[0].token]),1);
 assert(!(await api.dashboard()).rows[0].archived);
 assert.equal((await api.dashboard()).rows[0].state,'cancelled');
});

async function truncatedPaper(){
 let now=Date.now(), attempts=0, repaired=false, problem='waiting-pdf-repair-network';
 const link={sync:async()=>{},module:{permitted:()=>true,available:()=>true,status:()=>({}),record:()=>null,
   checkFile:async()=>repaired,
   repairDamaged:async(parent,pdf,dir,guard,reserve,file)=>{
     assert(guard());assert(dir.endsWith('/pdf-repair-backups'));
     if(!file){
       if(problem==='waiting-pdf-repair-open')throw Error(problem);
       await reserve();attempts++;
       if(problem)throw Error(problem);
     }else assert.equal(file,'/export.json');
     repaired=true;return {pages:21};
   }
 }};
 const r=runtime(link);
 r.context.Date=class extends Date{static now(){return now;}};
 r.items.get(2).getField=k=>k==='url'?'https://publisher.example/full?token=PRIVATE':'Main PDF';
 await r.start();await r.configure();
 const api=r.args.api;
 await api.action(r.args,false,'fill',1);
 const task=async()=>(await api.queue()).tasks[0];
 return {r,api,task,advance:ms=>now+=ms,attempts:()=>attempts,problem:value=>problem=value,
   refresh:async()=>api.taskAction([(await task()).id],'refresh')};
}
test('PDF preview, disabled repair, and an open reader do not consume the cooldown',async()=>{
 const f=await truncatedPaper();
 await f.api.view(f.r.args,false);assert.equal(f.attempts(),0);
 assert.equal((await f.api.queue()).autoRepairPDF,true);
 await f.api.pipelineOption('autoRepairPDF',false);await f.r.tick();
 assert.equal((await f.task()).reason,'review-pdf-repair-disabled');
 await f.api.pipelineOption('autoRepairPDF',true);f.problem('waiting-pdf-repair-open');await f.r.tick();
 assert.equal((await f.task()).reason,'waiting-pdf-repair-open');assert.equal(f.attempts(),0);
 f.problem(null);await f.refresh();await f.r.tick();
 assert.equal((await f.task()).reason,'waiting-pdf-repaired');assert.equal(f.r.requests,0);
 await f.r.tick();assert.equal(f.attempts(),1);assert.equal(f.r.requests,1);assert.equal(f.r.commits,1);
});
test('PDF download cooldown survives refresh, stops at three, and does not expose signed URLs',async()=>{
 const f=await truncatedPaper(),sixHours=21600000;
 await f.r.tick();
 let t=await f.task();assert.equal(t.reason,'waiting-pdf-repair-network');assert.equal(t.pdfRetryAt,t.nextAt);
 assert(t.pdfRetryAt>Date.now()+sixHours-10000);
 await f.refresh();await f.r.tick();assert.equal(f.attempts(),1);
 f.advance(sixHours);await f.r.tick();assert.equal(f.attempts(),2);
 f.advance(sixHours);await f.r.tick();assert.equal(f.attempts(),3);
 assert.equal((await f.task()).reason,'review-pdf-repair-limit');
 f.advance(sixHours);await f.refresh();await f.r.tick();
 assert.equal(f.attempts(),3);assert.equal(f.r.requests,0);
 assert(!f.r.files.get('/profile/literature-flow-v1/state.json').includes('PRIVATE'));
});
test('refused or mismatched download waits for explicit local repair and then resumes the same task',async()=>{
 for(const reason of ['review-pdf-repair-access','review-pdf-repair-identity','review-pdf-repair-version']){
   const f=await truncatedPaper();f.problem(reason);await f.r.tick();
   const t=await f.task();assert.equal(t.reason,reason);
   f.advance(24*3600000);assert.equal(await f.refresh(),1);await f.r.tick();assert.equal(f.attempts(),1);
   assert.equal(await f.api.repairFromFile({},t.id),21);
   assert.equal((await f.task()).reason,'waiting-pdf-repaired');assert.equal(f.attempts(),1);
   await f.r.tick();assert.equal((await f.task()).id,t.id);assert.equal((await f.task()).status,'completed');
   assert.equal(f.r.requests,1);assert.equal(f.r.commits,1);
   await assert.rejects(f.api.repairFromFile({},t.id));
 }
});
test('local PDF repair cannot use a cancelled task or select between multiple main PDFs',async()=>{
 const f=await truncatedPaper();await f.r.tick();const t=await f.task();
 f.r.items.set(4,{...f.r.items.get(2),id:4,key:'OTHERPDF'});f.r.parent.getAttachments=()=>[2,4];
 await assert.rejects(f.api.repairFromFile({},t.id),/只有一份/);
 f.r.parent.getAttachments=()=>[2];await f.api.taskAction([t.id],'cancel');
 await assert.rejects(f.api.repairFromFile({},t.id));assert.equal(f.r.requests,0);
});
test('inspection is read-only, includes history, blocks implicit recovery and protects manual supplements',async()=>{
 const r=runtime();await r.start();const api=r.args.api;
 await assert.rejects(api.auditLibrary(),/执行端/);
 await r.configure();await api.startAutomation();
 const path='/profile/literature-flow-v1/state.json',before=r.files.get(path);
 const a=await api.auditLibrary();assert.equal(a.checked,1);assert.equal(a.eligible,0);
 assert.equal(a.rows[0].protectedHistory,true);
 await assert.rejects(api.recoverAudit(a.token,[a.rows[0].key]),/重新巡检/);
 assert.equal(before,r.files.get(path));assert.equal(r.saves+r.requests,0);
 await api.setPDFRole(r.args,'PDF00001','supplement');
 assert.equal((await api.view(r.args,false)).items[0].input,'waiting-pdf');
 assert.equal((await api.auditLibrary()).rows[0].aux.length,1);
 await assert.rejects(api.bind(r.args,'PDF00001',''),/不能绑定/);
 await api.setPDFRole(r.args,'PDF00001','auto');
 assert.equal((await api.view(r.args,false)).items[0].input.pdfKey,'PDF00001');
 r.files.set('/cache/pdf','Supplementary Information for the paper');
 assert.equal((await api.view(r.args,false)).items[0].input,'review-auxiliary');
 assert.equal(r.saves+r.requests,0);
});
test('partial repair only requests gaps, retains the failed generation and revalidates before commit',async()=>{
 const r=runtime();await r.start();const api=r.args.api;let calls=0;
 await api.configure({role:'executor',baseURL:'http://localhost:9527/v1',model:'Qwen3.8-27B-FP8'});await api.resume();
 await api.saveEfforts({L1:'medium',L2:'xhigh',L3:'xhigh',patch:'medium'});
 r.context.fetch=async(url,o)=>{
   const n=calls++;
   assert.equal(JSON.parse(o.body).reasoning_effort,n===1?'xhigh':'medium');
   const content=n===2?'## Main Evidence\nRepaired evidence.':(n===0?'Finding\nDATA_AVAILABILITY: NotReported\nDATA_ACCESSION: Not reported':pack.stages.L2.sections.filter(x=>x!=='Main Evidence').map(x=>'## '+x+'\nSupported statement.').join('\n'))+'\nZOTERO_TAGS_JSON_START\n{}\nZOTERO_TAGS_JSON_END';
   if(n===2)assert(JSON.parse(o.body).messages[0].content.includes('## Main Evidence'));
   return {ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content}}]})};
 };
 await api.action(r.args,false,'fill',2);await r.tick();await r.tick();
 const t=(await api.queue()).tasks[1];assert.equal(t.reason,'output-missing-sections');
 const old=[...r.files].find(([k])=>k.endsWith(t.id+'-0.json'));
 assert.equal(await api.patchTask(t.id,()=>false),false);assert.equal(calls,2);
 await api.patchTask(t.id,sections=>sections.length===1&&sections[0]==='Main Evidence');
 await r.tick();assert.equal(calls,3);assert.equal(r.files.get(old[0]),old[1]);
 assert.equal((await api.queue()).tasks[1].status,'completed');
 assert.equal((await api.queue()).tasks[1].provenance.patch,true);
 assert.equal((await api.queue()).tasks[1].calls.at(-1).effort,'medium');
 assert(r.items.get(r.parent.notes[0]).html.includes('Repaired evidence.'));
});
test('guarded rollback restores only an unchanged prior managed note',async()=>{
 const r=runtime();await r.start();await r.configure();const api=r.args.api;let calls=0;
 r.context.fetch=async()=>({ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:'Finding '+(++calls)+'\nDATA_AVAILABILITY: NotReported\nDATA_ACCESSION: Not reported\nZOTERO_TAGS_JSON_START\n{}\nZOTERO_TAGS_JSON_END'}}]})});
 await api.action(r.args,false,'fill',1);await r.tick();const n=r.items.get(r.parent.notes[0]),first=n.html;
 await api.action(r.args,false,'regenerate',1);await r.tick();const t=(await api.queue()).tasks.at(-1),second=n.html;
 assert.notEqual(second,first);assert.equal(t.canRollback,true);
 n.html+='edited';await assert.rejects(api.rollbackStage(t.id,()=>true),/变化/);
 n.html=second;assert.equal(await api.rollbackStage(t.id,()=>true),true);assert.equal(n.html,first);
 await assert.rejects(api.rollbackStage(t.id,()=>true));
});
test('a verified historical Chinese summary resolves a remote L1 request without editing the summary, chat or L2',async()=>{
 const title='Scientific review of a long and very specific descriptive clinical study title for testing purposes';
 const note='<h2>AI 总结 - '+title.slice(0,85)+'...</h2><h1>论文总结笔记：主题</h1><h2>核心内容概括：<br>'+('文献内容和研究结论。'.repeat(14))+'</h2>一、研究背景及发现 二、研究方法说明 三、主要实验结果详述 四、论文贡献 五、局限性与未来方向';
 for(const blocked of [false,true]){
  const r=runtime();await r.start();const api=r.args.api;
  const req='LF:Request:L1:12345678-1234-1234-1234-123456789012',status=req.replace('Request','Remote')+':review';
  r.parent.tags=[req,status,'keep'];r.parent.getField=k=>k==='title'?title:'';
  const add=(id,tags,html)=>{r.parent.notes.push(id);r.items.set(id,{key:'NOTE'+id,id,getTags:()=>tags.map(tag=>({tag})),getNote:()=>html});};
  add(4,['AI-Generated','AI-Summary'],blocked?note.replace('Scientific','Different'):note);
  add(5,['AI-Butler-Chat'],note);
  await r.configure();
  const row=(await api.auditLibrary()).rows[0];
  assert.equal(row.requests.length,blocked?1:0);assert.equal(row.levels[0],blocked?'review':'complete');
  assert.notEqual(row.levels[1],'complete');assert.equal(r.requests+r.commits,0);
  assert.deepEqual(r.parent.tags,blocked?[req,status,'keep']:['keep']);assert.equal(r.items.get(5).getNote(),note);
 }
});
test('inspection recovery confirms identity twice, caps batches and refuses replay',async()=>{
 const path='/profile/literature-flow-v1/state.json',r=runtime();await r.start();await r.configure();await r.args.api.startAutomation();
 const state=JSON.parse(r.files.get(path)),key='user:123/PAPER001';
 state.firstSeenAt[key]=Date.now();state.repairFrom=Date.now()-5000;
 const sim=runtime(),title='Exact title of an indexed clinical research paper';
 sim.parent.getField=k=>k==='title'?title:k==='extra'?'rate: 2':'';
 sim.files.set('/cache/pdf',title+' text');sim.files.set(path,JSON.stringify(state));
 // Simulate a startup before the baseline parent is loaded.
 sim.Zotero.Items.getAll=async()=>[];await sim.start();sim.Zotero.Items.getAll=async()=>[sim.parent];
 const api=sim.args.api,a=await api.auditLibrary();
 assert.equal(a.eligible,1,JSON.stringify(a.rows[0]));
 await assert.rejects(api.recoverAudit(a.token,Array(11).fill(key)),/10/);
 sim.files.set('/cache/pdf',title+' changed');await assert.rejects(api.recoverAudit(a.token,[key]),/变化/);
 const b=await api.auditLibrary();assert.equal(await api.recoverAudit(b.token,[key]),2);
 await assert.rejects(api.recoverAudit(b.token,[key]),/巡检/);
 assert.equal((await api.queue()).tasks.length,2);assert.equal(sim.requests+sim.saves,0);
});
async function historyFixture(){
 const r=runtime(),title='A sufficiently long paper title matching its main source';
 r.parent.getField=k=>k==='title'?title:k==='extra'?'rate: 2':'';
 r.files.set('/cache/pdf',title+'\n'+'Main article. '.repeat(260));
 await r.start();await r.configure();await r.args.api.startAutomation();
 return r;
}
test('historical batch creates separate notes in order and leaves personal content and parent tags unchanged',async()=>{
 const r=await historyFixture(),api=r.args.api;
 const original={id:88,key:'MYNOTE',getNote:()=>'<p>keep this</p>',getTags:()=>[]};
 r.items.set(88,original);r.parent.notes=[88];
 const plan=await api.previewHistory([1]);assert.equal(plan.items.length,1,JSON.stringify(plan));
 const keys=plan.items.map(x=>x.key);assert.equal(await api.startHistory(plan.token,keys,()=>false),false);
 await api.startHistory(plan.token,keys,()=>true);
 await r.tick();assert.equal(r.commits,1);assert.equal(r.parent.notes.length,2);
 r.context.fetch=async()=>({ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:pack.stages.L2.sections.map(s=>'## '+s+'\nEvidence here.').join('\n')+'\nZOTERO_TAGS_JSON_START\n{}\nZOTERO_TAGS_JSON_END'}}]})});
 await r.tick();await r.tick();
 assert.deepEqual(plain((await api.auditLibrary()).rows[0].levels),['complete','complete','missing']);
 assert.equal(r.parent.notes.length,3);assert.equal(api.historyStatus().done,1);assert.deepEqual(r.parent.tags,[]);
 assert.equal(r.items.get(88),original);assert.equal(r.saves,2);
});
test('changed historical content or supplement classification blocks queued work',async()=>{
 const r=await historyFixture(),api=r.args.api,p=await api.previewHistory([1]);
 await api.startHistory(p.token,[p.items[0].key],()=>true);
 r.items.get(2).attachmentFilename='SI_001.pdf';
 await r.tick();assert.equal(api.historyStatus().held,1);assert.equal(r.requests+r.saves,0);
});
test('local L1 preference expires on source edit and never changes either candidate',async()=>{
 const r=await historyFixture(),api=r.args.api;
 for(const id of [80,81]){
  const note={id,key:'OLD'+id,getTags:()=>[{tag:'AI-Generated'}],getNote:()=>'<p>AI 管家 - Study</p><p>SUMMARY: Enough text to document an old summary '+id+'</p>'};
  r.items.set(id,note);r.parent.notes.push(id);
 }
 r.parent.tags=['AI:L1'];await api.chooseL1(1,'OLD81',()=>true);
 assert.equal((await api.view(r.args,false)).items[0].levels.L1.note,'OLD81');
 const before=r.items.get(81).getNote();r.items.get(81).getNote=()=>before+' edited';
 assert.equal((await api.view(r.args,false)).items[0].levels.L1.state,'conflict');assert.equal(r.saves,0);
});
test('only local Qwen long inputs stream, and incomplete data never becomes a note',async()=>{
 for(const local of [true,false]){
  const r=await historyFixture(),api=r.args.api;
  await api.configure({role:'executor',baseURL:local?'http://127.0.0.1:9527/v1':'https://example.org/v1',model:'Qwen3.6-27B-AWQ-Hermes-256K'});
  await api.resume();
  const text=r.files.get('/cache/pdf')+'more details. '.repeat(8000);
  r.files.set('/cache/pdf',text);let sent;
  r.context.fetch=async(url,opts)=>{sent=JSON.parse(opts.body);return {ok:true,text:async()=>'data: {"choices":[{"index":0,"delta":{"content":"partial"}}]}\n\n',json:async()=>({choices:[]})};};
  await api.action(r.args,false,'fill',1);await r.tick();
  assert.equal(sent.reasoning_effort,local?'medium':undefined);assert.equal(sent.stream,local);assert(sent.messages[1].content.includes(text));assert.equal(r.commits,0);
  if(local)assert.equal((await api.queue()).tasks[0].reason,'network-stream-interrupted');
 }
});
async function interruptedHistory(){
 const r=await historyFixture(),api=r.args.api,p=await api.previewHistory([1]);
 await api.startHistory(p.token,[p.items[0].key],()=>true);
 const fetch=r.context.fetch;
 r.context.fetch=async()=>({ok:false,status:502});await r.tick();r.context.fetch=fetch;
 const file='/profile/literature-flow-v1/state.json',s=JSON.parse(r.files.get(file)),job=s.historyJob;
 const t=s.tasks.at(-1);t.status='failed';t.attempts=4;t.calls[0].ms=1800000;
 job.stopped=true;job.index=1;job.current=null;job.held=[{key:job.rows[0].key,why:t.reason}];
 job.rows.push({...job.rows[0],id:42,key:'user:123/OTHER000'});
 const sim=runtime();sim.parent.getField=r.parent.getField;sim.files.set('/cache/pdf',r.files.get('/cache/pdf'));
 sim.files.set(file,JSON.stringify(s));await sim.start();await sim.configure();
 return {r:sim,api:sim.args.api,id:job.id,file};
}
test('resume a stopped legacy batch once, retain previous attempts and use the same source',async()=>{
 const {r,api,id,file}=await interruptedHistory();
 assert.equal(api.historyStatus().retry,'PAPER001');
 await assert.rejects(api.resumeHistory('stale',true,()=>true));
 assert.equal(await api.resumeHistory(id,true,()=>false),false);
 assert.equal(await api.resumeHistory(id,true,v=>v.retry==='PAPER001'&&v.remaining===1),true);
 await assert.rejects(api.resumeHistory(id,true,()=>true));
 await r.tick();const s=JSON.parse(r.files.get(file));assert.equal(s.tasks.length,1);
 assert.equal(s.tasks[0].calls.length,2);assert.equal(s.tasks[0].generation,1);
 assert.equal(s.tasks[0].status,'completed');assert.equal(s.historyJob.held.length,0);
 assert.equal(r.commits,1);assert.equal(r.requests,1);
});
test('legacy resume blocks a changed source, skips held work by explicit choice',async()=>{
 const {r,api,id}=await interruptedHistory();r.files.set('/cache/pdf',r.files.get('/cache/pdf')+' edited');
 await assert.rejects(api.resumeHistory(id,true,()=>true),/review-history-changed/);
 assert.equal(await api.resumeHistory(id,false,()=>true),true);
 await r.tick();assert.equal(r.requests+r.commits,0);assert.equal(api.historyStatus().held,2);
});
test('a single transient failure does not stop the batch, consecutive failures do',async()=>{
 const {r,file}=await interruptedHistory(),s=JSON.parse(r.files.get(file)),j=s.historyJob,t=s.tasks[0];
 delete j.stopped;j.index=0;j.held=[];
 const row=j.rows[1];j.rows.push({...row,key:'user:123/OTHER002'});
 s.tasks.push({...t,id:'other',parent:'OTHER000',backfill:{...t.backfill,key:row.key}});
 const sim=runtime();sim.files.set(file,JSON.stringify(s));await sim.start();await sim.configure();
 const api=sim.args.api;
 await sim.tick();assert.equal(api.historyStatus().status,'分批处理中');assert.equal(api.historyStatus().held,1);
 await sim.tick();assert.equal(api.historyStatus().status,'已停止后续批次');assert.equal(api.historyStatus().held,2);
 assert.equal(sim.requests,0);
});
test('long retry uses local low effort only and writes the validated answer once',async()=>{
 const {r,api,id,file}=await interruptedHistory();
 await api.configure({role:'executor',baseURL:'http://127.0.0.1:9527/v1',model:'Qwen3.6-27B-AWQ-Hermes-256K'});
 await api.resume();
 const stream=(delta,finish_reason=null)=>'data: '+JSON.stringify({id:'a',model:'Qwen3.8-27B-FP8',choices:[{index:0,delta,finish_reason}]})+'\n\n';
 const result=stream({reasoning_content:'hidden text'})+stream({content:'A supported finding.\nDATA_AVAILABILITY: NotReported\n'})+
  stream({content:'DATA_ACCESSION: Not reported\nZOTERO_TAGS_JSON_START\n{}\nZOTERO_TAGS_JSON_END'})+stream({},'stop')+
  'data: {"choices":[],"usage":{"total_tokens":734}}\n\ndata: [DONE]\n\n';
 const calls=[];
 r.context.fetch=async(url,opts)=>{calls.push(JSON.parse(opts.body));return {ok:true,text:async()=>result,headers:{get:()=> 'text/event-stream'}};};
 await api.resumeHistory(id,true,()=>true);await r.tick();
 assert.equal(calls.length,1);assert.equal(calls[0].reasoning_effort,'low');assert.equal(calls[0].stream,true);
 const t=JSON.parse(r.files.get(file)).tasks[0];assert.equal(t.status,'completed');assert.equal(t.calls.at(-1).tokens,734);
 assert.deepEqual(t.calls.at(-1).stream,{requested:true,format:'sse',frames:5,contentFrames:2,done:true});
 assert.equal(r.commits,1);assert(!r.files.get(t.response).includes('hidden text'));
});
test('a saved response prevents a fresh service retry on batch resume',async()=>{
 const {r,api,id,file}=await interruptedHistory(),t=JSON.parse(r.files.get(file)).tasks[0];
 r.files.set('/profile/literature-flow-v1/responses/'+t.id+'-'+t.generation+'.json','{}');
 await assert.rejects(api.resumeHistory(id,true,()=>true),/已存响应/);
 assert.equal(api.historyStatus().held,1);assert.equal(r.requests+r.commits,0);
});
test('Qwen sends stage defaults to the gateway and reports each actual effort without exposing inputs',async()=>{
 const r=runtime();await r.start();const api=r.args.api;
 await api.configure({role:'executor',baseURL:'http://127.0.0.1:9527/v1',model:'Qwen3.6-27B-AWQ-Hermes-256K'});await api.resume();
 r.Zotero.Items.get=id=>r.items.get(id);
 const calls=[];
 r.context.fetch=async(url,o)=>{
   const stage=['L1','L2','L3'][calls.length];calls.push(JSON.parse(o.body));
   const text=(stage==='L1'?'Finding\nDATA_AVAILABILITY: NotReported\nDATA_ACCESSION: Not reported':pack.stages[stage].sections.map(s=>'## '+s+'\nEvidence '+stage+'.').join('\n'))+'\nZOTERO_TAGS_JSON_START\n{}\nZOTERO_TAGS_JSON_END';
   return {ok:true,json:async()=>({model:'Qwen3.8-27B-FP8',usage:{total_tokens:123},choices:[{finish_reason:'stop',message:{content:text}}]})};
 };
 await api.action(r.args,false,'fill',3);
 for(let i=0;i<3;i++)await r.tick();
 assert.deepEqual(calls.map(c=>c.reasoning_effort),['medium','medium','xhigh']);
 const q=await api.queue();assert(q.localQwen);assert.equal(q.tasks.length,3);
 const board=await api.dashboard();
 for(const [i,t] of q.tasks.entries()){
  const level=calls[i].reasoning_effort;
  assert.equal(t.status,'completed',t.reason);assert.equal(t.provenance.effort,level);
  const row=board.rows.find(x=>x.stage===t.stage);assert.equal(row.calls[0].effort,level);
  assert.equal(row.calls[0].tokens,123);assert(Number.isFinite(row.calls[0].ms));
 }
 assert(!JSON.stringify(board).includes('Full original paper'));
});
test('saving effort preferences does not abort or relabel an active call, next request uses new preference',async()=>{
 const r=runtime();await r.start();const api=r.args.api;
 const levels={L1:'low',L2:'xhigh',L3:'medium',patch:'low'};
 await assert.rejects(api.saveEfforts(levels));
 await api.configure({role:'executor',baseURL:'http://localhost:9527/v1/',model:'Qwen3.8-27B-FP8'});await api.resume();
 await assert.rejects(api.saveEfforts({...levels,L3:'high'}));
 const fetch=r.context.fetch,sent=[];
 r.context.fetch=async(url,opts)=>{
  sent.push(JSON.parse(opts.body).reasoning_effort);
  if(sent.length===1){
    await api.saveEfforts(levels);assert.deepEqual(plain((await api.settings()).config.efforts),levels);
    assert.equal(opts.signal.aborted,false);assert.equal((await api.queue()).paused,false);
  }
  return fetch(url,opts);
 };
 await api.action(r.args,false,'fill',1);await r.tick();
 assert.equal((await api.queue()).tasks[0].calls[0].effort,'medium');
 await api.action(r.args,false,'regenerate',1);await r.tick();
 assert.deepEqual(sent,['medium','low']);assert.equal(r.requests,2);
 const sim=runtime();sim.Zotero.Prefs.get=()=>r.Zotero.Prefs.get();
 await sim.start();assert.deepEqual(plain((await sim.args.api.settings()).config.efforts),levels);
});

test('if sync starts during generation, keep the answer, then recheck before writing',async()=>{
 const r=await historyFixture(),api=r.args.api,p=await api.previewHistory([1]);
 await api.startHistory(p.token,[p.items[0].key],()=>true);
 const fetch=r.context.fetch;r.Zotero.Sync={Runner:{syncInProgress:false}};
 r.context.fetch=async(...args)=>{r.Zotero.Sync.Runner.syncInProgress=true;return fetch(...args);};
 await r.tick();
 const t=(await api.queue()).tasks.at(-1);assert.equal(t.reason,'waiting-history-sync');assert.equal(r.commits,0);
 r.Zotero.Sync.Runner.syncInProgress=false;await api.taskAction([t.id],'refresh');await r.tick();
 assert.equal(r.requests,1);assert.equal(r.commits,1);
});
async function heldFixture(empty=false){
 const r=await historyFixture(),api=r.args.api,p=await api.previewHistory([1]);
 await api.startHistory(p.token,[p.items[0].key],()=>true);
 if(empty)r.context.fetch=async()=>({ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:''}}]})});
 await r.tick();
 const file='/profile/literature-flow-v1/state.json',s=JSON.parse(r.files.get(file)),j=s.historyJob,t=s.tasks[0];
 t.reason=empty?'output-empty-or-reasoning':'review-history-changed';t.status=empty?'failed':'waiting';delete t.noteKey;delete t.backfill.savedHash;
 Object.assign(j,{stopped:true,index:1,held:[{key:j.rows[0].key,why:t.reason}],current:null});
 const x=runtime();x.parent.getField=r.parent.getField;for(const [k,v] of r.files)x.files.set(k,v);
 x.files.set(file,JSON.stringify(s));await x.start();await x.configure();
 return {r:x,api:x.args.api,id:j.id,file,t};
}
test('held cached answer reuses original response with no new call and completes remaining stage',async()=>{
 const {r,api,id,file,t}=await heldFixture();
 const original=r.files.get(t.response);
 assert.equal(await api.recoverHeld(id,()=>false),false);assert.equal(api.historyStatus().held,1);
 assert.equal(await api.recoverHeld(id,v=>v.saved===1&&v.empty===0),true);
 await r.tick();assert.equal(r.requests,0);assert.equal(r.commits,1);assert.equal(r.files.get(t.response),original);
 r.context.fetch=async()=>({ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:pack.stages.L2.sections.map(s=>'## '+s+'\nEvidence here.').join('\n')+'\nZOTERO_TAGS_JSON_START\n{}\nZOTERO_TAGS_JSON_END'}}]})});
 await r.tick();await r.tick();
 const s=JSON.parse(r.files.get(file));assert.equal(s.historyJob.done.length,1);assert.equal(s.historyJob.held.length,0);
 assert.equal(r.commits,2);assert.equal(s.tasks[0].calls.length,1);assert.equal(s.historyJob.index,1);
});
test('held empty answer creates one new generation and never overwrites old file',async()=>{
 const {r,api,id,t,file}=await heldFixture(true),old=r.files.get(t.response);
 assert.equal(await api.recoverHeld(id,v=>v.empty===1&&v.saved===0),true);
 await r.tick();assert.equal(r.requests,1);assert.equal(r.commits,1);assert.equal(r.files.get(t.response),old);
 const s=JSON.parse(r.files.get(file));assert.equal(s.tasks[0].generation,1);assert.equal(s.tasks[0].calls.length,2);
});
test('held source changes still block recovery',async()=>{
 const {r,api,id}=await heldFixture();r.files.set('/cache/pdf',r.files.get('/cache/pdf')+'new data');
 await assert.rejects(api.recoverHeld(id,()=>true),/安全恢复/);assert.equal(r.requests+r.commits,0);assert.equal(api.historyStatus().held,1);
});
test('two earlier isolated holds do not stop a later unrelated content error',async()=>{
 const {r,file}=await interruptedHistory(),s=JSON.parse(r.files.get(file)),j=s.historyJob,t=s.tasks[0];
 const first=j.rows[0];j.rows.unshift(...[0,1,2,3].map(n=>({...first,key:'user:123/PAST'+n})));
 j.held=[{key:j.rows[0].key,why:'output-tags-json'},{key:j.rows[2].key,why:'review-history-changed'}];
 j.index=4;delete j.stopped;t.reason='output-empty-or-reasoning';
 const sim=runtime();sim.files.set(file,JSON.stringify(s));await sim.start();await sim.configure();await sim.tick();
 const status=sim.args.api.historyStatus();assert.equal(status.held,3);assert.equal(status.status,'分批处理中');
});
test('long request records a JSON fallback without claiming stream completion',async()=>{
 const r=await historyFixture(),api=r.args.api;
 await api.configure({role:'executor',baseURL:'http://127.0.0.1:9527/v1',model:'Qwen3.8-27B-FP8'});await api.resume();
 r.files.set('/cache/pdf','Paper. '.repeat(16000));
 const fetch=r.context.fetch;
 r.context.fetch=async(...args)=>({...await fetch(...args),headers:{get:()=> 'application/json; charset=utf-8'}});
 await api.action(r.args,false,'fill',1);await r.tick();
 assert.deepEqual(plain((await api.queue()).tasks[0].calls.at(-1).stream),{requested:true,format:'json',done:false});
 assert.equal(r.commits,1);
});

test('locating a problem selects its parent and focuses Zotero without touching the queue',async()=>{
 const r=runtime();await r.start();await r.configure();const api=r.args.api;
 r.parent.getAttachments=()=>[];
 await api.action(r.args,false,'fill',1);await r.tick();
 const before=plain((await api.queue()).tasks),task=before[0],events=[];
 assert.equal(task.reason,'waiting-pdf');
 const pane=r.Zotero.getMainWindow().ZoteroPane;
 pane.selectItem=async id=>events.push(id);
 pane.document={defaultView:{focus:()=>events.push('focused')}};
 await api.locate(task.id);
 assert.deepEqual(events,[r.parent.id,'focused']);
 assert.deepEqual(plain((await api.queue()).tasks),before);
 r.parent.deleted=true;
 await assert.rejects(api.locate(task.id),/已移除/);
 r.parent.deleted=false;r.parent.key='ANOTHER1';
 await assert.rejects(api.locate(task.id),/已移除/);
 await assert.rejects(api.locate('stale'),/已移除/);
 assert.equal(events.length,2);assert.equal(r.requests+r.commits,0);
});

test('a new personal note cannot invalidate a choice, but another summary can',async()=>{
 const r=await historyFixture(),api=r.args.api;
 function add(id,ai){
  const note={id,key:'OLD'+id,getTags:()=>ai?[{tag:'AI-Generated'}]:[],getNote:()=>ai?
   '<p>AI 管家 - Study</p><p>SUMMARY: Enough text to document an old summary '+id+'</p>':'<p>Personal figure caption</p>'};
  r.items.set(id,note);r.parent.notes.push(id);
 }
 add(80,true);add(81,true);r.parent.tags=['AI:L1'];await api.chooseL1(1,'OLD81',()=>true);
 add(82,false);assert.equal((await api.auditLibrary()).rows[0].l1Choice,'OLD81');
 add(83,true);assert.equal((await api.auditLibrary()).rows[0].levels[0],'conflict');
 assert.equal(r.saves,0);
});
test('non-article inputs stop before inference even with a single native attachment',async()=>{
 for(const [text,reason] of [['https://a.example/1/abstract\nShort summary','abstract'],
  ['The authors have withdrawn this manuscript','withdrawn'],['WT Supp. 1 Supplemental Figure 1. Text','auxiliary']]){
  const r=runtime();r.files.set('/cache/pdf',text);await r.start();await r.configure();
  await r.args.api.action(r.args,false,'fill',1);await r.tick();
  const t=(await r.args.api.queue()).tasks[0];
  assert.equal(t.reason,'review-'+reason);assert.equal(r.requests,0);assert.equal(r.saves,0);
 }
});
test('review only flags a better source when it matches both title and DOI',async()=>{
 const r=runtime(),title='A long descriptive title about different populations';
 r.parent.getField=k=>k==='title'?title:k==='DOI'?'10.1234/real':'';
 await r.start();await r.configure();const api=r.args.api;
 await api.action(r.args,false,'fill',1);await r.tick();
 const before=r.saves,requests=r.requests;
 const path=[...r.files.keys()].find(k=>k.includes('/responses/')),e=JSON.parse(r.files.get(path));
 e.input.text='https://journal.example/1/abstract\nAbstract';r.files.set(path,JSON.stringify(e));
 r.files.set('/cache/pdf',e.input.text);
 r.items.set(4,{...r.items.get(2),id:4,key:'FORMAL01'});r.parent.getAttachments=()=>[2,4];
 r.Zotero.Fulltext.getItemCacheFile=a=>({path:a.id===4?'/cache/new':'/cache/pdf'});
 r.files.set('/cache/new',title+'\n10.1234/other');
 const check=async()=>(await api.auditLibrary()).rows[0].findings.map(f=>f.group);
 assert((await check()).includes('source'));assert(!(await check()).includes('updated'));
 r.files.set('/cache/new',title+'\n10.1234/real');
 assert((await check()).includes('updated'));
 const notices=[];
 r.Zotero.ProgressWindow=class{changeHeadline(text){notices.push(text);}addDescription(){}show(){}startCloseTimer(){}};
 for(let i=0;i<2;i++){
  runtime.lastObserver.notify('add','item',[4]);
  await r.timers.splice(r.timers.findIndex(t=>t.ms===2500),1)[0].fn();
 }
 assert.deepEqual(notices,['检测到正式版候选']);
 assert.equal(r.saves,before);assert.equal(r.requests,requests);
});
test('GEO repair is a single confirmed edit, requires fresh evidence and supports conservative undo',async()=>{
 const r=runtime(),source='GSE41038 is the identifier. We used GSE41038 again.';
 r.Zotero.Notes={_editorInstances:[]};r.files.set('/cache/pdf',source);await r.start();await r.configure();const api=r.args.api;
 const fetch=r.context.fetch;
 r.context.fetch=async(...args)=>{
  const response=await fetch(...args),body=await response.json();
  body.choices[0].message.content=body.choices[0].message.content.replace('supported finding','finding for GSE41538');
  return {ok:true,json:async()=>body};
 };
 await api.action(r.args,false,'fill',1);await r.tick();
 const note=r.items.get(r.parent.notes[0]),before=note.getNote(),calls=r.requests;
 const path=[...r.files.keys()].find(k=>k.includes('/responses/')),saved=r.files.get(path);
 const row=async()=>(await api.auditLibrary()).rows[0];
 r.Zotero.Items.get=id=>r.items.get(id);
 r.Zotero.Items.getByLibraryAndKey=()=>note;
 const token=(await row()).findings.find(f=>f.action)?.action;assert(token);
 assert.equal(await api.fixGeo(token,()=>false),false);assert.equal(note.getNote(),before);
 await assert.rejects(api.fixGeo(token,()=>{r.files.set('/cache/pdf',source+' modified');return true;}));
 r.files.set('/cache/pdf',source);assert.equal(note.getNote(),before);
 r.Zotero.Notes={_editorInstances:[{itemID:note.id}]};
 await assert.rejects(api.fixGeo(token,()=>true));r.Zotero.Notes._editorInstances=[];
 assert(await api.fixGeo(token,v=>v.right==='GSE41038'&&v.excerpt.includes('GSE41038')));
 assert.equal(note.getNote(),before.replace('GSE41538','GSE41038'));
 assert([...r.files.keys()].some(p=>p.includes('health-backups/')));
 await assert.rejects(api.fixGeo(token,()=>true));
 assert.equal((await api.queue()).tasks[0].provenance.unmatchedSeries.length,0);
 const updated=await row();assert(updated.undo);assert(!updated.findings.some(f=>f.group==='geo'));
 const after=note.html;note.html+='<p>personal</p>';
 await assert.rejects(api.undoGeo(updated,updated.undo,()=>true));note.html=after;
 assert(await api.undoGeo(updated,updated.undo,()=>true));assert.equal(note.html,before);
 await assert.rejects(api.undoGeo(updated,updated.undo,()=>true));
 assert.equal((await api.queue()).tasks[0].provenance.unmatchedSeries[0],'GSE41538');
 assert.equal(r.files.get(path),saved);assert.equal(r.requests,calls);
});
test('index repair requires a matching pending file, user confirmation and no sync',async()=>{
 const r=runtime();let indexed=0;
 r.Zotero.Fulltext.getPages=async()=>({indexedPages:indexed,total:1});
 r.Zotero.Fulltext.indexItems=async ids=>{assert.deepEqual(plain(ids),[2]);indexed++;};
 await r.start();await r.configure();const api=r.args.api;
 const row=(await api.auditLibrary()).rows[0],token=row.reindex[0].token;
 assert.equal(indexed,0);assert.equal(await api.repairIndex([token],()=>false),false);
 await assert.rejects(api.repairIndex([token,token],()=>true));
 r.Zotero.Sync={Runner:{syncInProgress:true}};await assert.rejects(api.repairIndex([token],()=>true));
 r.Zotero.Sync.Runner.syncInProgress=false;
 assert.deepEqual(plain(await api.repairIndex([token],()=>true)),{ok:1,incomplete:0,skipped:0});
 assert.equal(indexed,1);await assert.rejects(api.repairIndex([token],()=>true));
 assert.equal(r.requests,0);assert.equal(r.saves,0);
});
test('MinerU empty, merged and protected caches stay distinct and never bind or import',async()=>{
 const r=runtime(),f=installMinerUFixture(r);await r.start();await r.configure();
 const findings=async()=>(await r.args.api.auditLibrary()).rows[0].findings;
 const stat=r.context.IOUtils.stat;
 r.context.IOUtils.stat=async p=>p==='/cache.zip'?{size:0}:stat(p);
 assert((await findings()).some(a=>a.text.includes('缓存为空')));r.context.IOUtils.stat=stat;
 f.entries['_llm_source.json']=f.entries['_llm_source.json'].replace('PAPER001','PAPER002');
 r.Zotero.URI={getItemURI:()=> 'http://zotero.org/users/123/items/PAPER001'};
 r.parent.getRelationsByPredicate=()=>['http://zotero.org/users/999/items/PAPER002'];
 assert((await findings()).some(a=>a.group==='cache'));
 r.parent.getRelationsByPredicate=()=>['http://zotero.org/users/123/items/PAPER002'];
 assert((await findings()).some(a=>a.group==='merged'));
 f.pdf.attachmentFilename='supplementary.pdf';
 assert((await findings()).some(a=>a.group==='aux'));assert.equal(f.imports,0);
 await assert.rejects(r.args.api.previewMinerU(r.args,'PDF00001','ZIP00001'));
});

async function localHistoryPatch(){
 const r=await historyFixture(),api=r.args.api;
 await api.configure({role:'executor',baseURL:'http://localhost:9527/v1',model:'Qwen3.8-27B-FP8'});
 await api.resume();
 const p=await api.previewHistory([1]);await api.startHistory(p.token,[p.items[0].key],()=>true);
 await r.tick();
 const sent=[];
 r.context.fetch=async(url,opts)=>{
   const request=JSON.parse(opts.body);sent.push(request);
   const body=sent.length===1?pack.stages.L2.sections.map((s,i)=>i===9?'## 10. Custom subject':'## '+s+'\nEvidence here.').join('\n')+'\nZOTERO_TAGS_JSON_START\n{}\nZOTERO_TAGS_JSON_END':'## Mechanistic Chain\nMechanistic chain not established.';
   return {ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:body}}]})};
 };
 return {r,api,sent};
}
test('fresh local historical L2 patches exactly one missing slot and completes the batch',async()=>{
 const {r,api,sent}=await localHistoryPatch();
 await r.tick();await r.tick();await r.tick();
 const t=(await api.queue()).tasks.at(-1);
 assert.equal(sent.length,2,JSON.stringify([t.status,t.reason]));assert.equal(sent[1].reasoning_effort,'medium');
 assert.match(sent[1].messages[0].content,/## Mechanistic Chain/);
 assert.equal(t.status,'completed',t.reason);assert(t.provenance.patch);assert(t.calls[1].automatic);
 assert.equal(api.historyStatus().done,1);assert.equal(api.historyStatus().held,0);assert.equal(r.commits,2);
 assert([...r.files].some(([k,v])=>k.endsWith(t.id+'-0.json')&&v.includes('Custom subject')));
});
test('opt out preserves failed output and explicit patch reconciles a finished held batch',async()=>{
 const {r,api,sent}=await localHistoryPatch();api.setAutoPatch(false);
 await r.tick();await r.tick();
 assert.equal(sent.length,1);assert.equal(api.historyStatus().held,1);
 const t=(await api.queue()).tasks.at(-1);
 await api.patchTask(t.id,()=>true);await r.tick();assert.equal(sent.length,2);
 assert.equal(api.historyStatus().done,1);assert.equal(api.historyStatus().held,0);
});
test('invalid automatic fragment cannot repeat or overwrite existing content',async()=>{
 const {r,api,sent}=await localHistoryPatch();const call=r.context.fetch;
 r.context.fetch=async(...args)=>{const v=await call(...args);if(sent.length===2)v.json=async()=>({choices:[{finish_reason:'stop',message:{content:'## Wrong Section\nDo not save.'}}]});return v;};
 for(let i=0;i<5;i++)await r.tick();
 assert.equal(sent.length,2);assert.equal(r.commits,1);assert.equal(api.historyStatus().held,1);
 const t=(await api.queue()).tasks.at(-1);await api.taskAction([t.id],'revalidate');await r.tick();assert.equal(sent.length,2);
});
async function ocrFixture(){
 const r=runtime();await r.start();await r.configure();
 const a=r.items.get(2),f=r.Zotero.Fulltext;
 Object.assign(a,{libraryID:1,isImportedAttachment:()=>true});
 r.Zotero.Items.getByLibraryAndKeyAsync=async()=>a;
 r.files.set('/cache/pdf','An independently verified page of scanned text.\fAnother verified page with enough words to search.');
 f.getPages=async()=>({indexedPages:2,total:2});
 f.getItemVersion=async()=>0;f.getSyncedContentCacheFile=()=>({path:'/pending'});
 f.setItemContent=async(lib,key,data,version)=>r.files.set('/pending',JSON.stringify({text:data.content,totalPages:data.totalPages,version}));
 f.indexSyncedContent=async id=>{assert.equal(id,2);r.files.set('/cache/pdf',JSON.parse(r.files.get('/pending')).text);r.files.delete('/pending');};
 const act=(action,confirm=()=>true)=>r.args.api.manageOCR(r.args,a.key,action,confirm);
 return {r,act,a,f};
}
test('approved OCR is restored after cache loss with exact source checks, no attachment or note writes',async()=>{
 const {r,act}=await ocrFixture(),text=r.files.get('/cache/pdf');
 assert.equal(await act('save',()=>false),false);assert(await act('save'));
 r.files.delete('/cache/pdf');await r.args.api.startAutomation();await r.tick();
 assert.equal(r.files.get('/cache/pdf'),text);assert.equal(r.requests+r.saves,0);
 assert.equal(await act('restore'),false);
});
test('OCR refuses stale PDFs, pending sync, unrelated library, supplement, corrupt backup and existing text',async()=>{
 const {r,act,a}=await ocrFixture();await act('save');
 r.files.set('/cache/pdf','new text');assert.equal(await act('restore'),false);
 r.files.delete('/cache/pdf');r.files.set('/attachment/paper.pdf','changed');await assert.rejects(act('restore'),/更换/);
 r.files.set('/attachment/paper.pdf','pdf');r.files.set('/pending','remote');await assert.rejects(act('restore'),/同步/);
 r.files.delete('/pending');a.libraryID=2;await assert.rejects(act('restore'));a.libraryID=1;
 a.attachmentFilename='supplementary.pdf';await assert.rejects(act('restore'));delete a.attachmentFilename;
 const k=[...r.files.keys()].find(k=>k.includes('/ocr-index/'));r.files.set(k,'{}');await assert.rejects(act('restore'));
 assert(!r.files.has('/cache/pdf'));assert.equal(r.saves,0);
});
test('failed tasks require proof of deletion; explicit restore stays visible until the record changes',async()=>{
 const entries=[1,2,3,4,5].map(id=>({itemID:id,itemKey:'KEY0000'+id,libraryID:1,state:'failed',createdAt:1,updatedAt:1}));
 const ft={records:()=>entries,permitted:()=>false};
 const r=runtime({module:ft,sync:async()=>{}}),Z=r.Zotero;
 Z.Sync={Runner:{syncInProgress:true}};
 const getKey=async(lib,key)=>key==='KEY00001'?{key,id:1,libraryID:1,isRegularItem:()=>true,deleted:true}:
   key==='KEY00002'?{key,id:2,libraryID:1,isRegularItem:()=>true,deleted:false}:
   key==='KEY00005'?{key,id:5,libraryID:2,isRegularItem:()=>true,deleted:true}:null;
 Z.Items.getByLibraryAndKeyAsync=getKey;
 Z.DB.valueQueryAsync=async(sql,args)=>args[1]==='KEY00004'?1:false;
 await r.start();await r.configure();const api=r.args.api;
 await r.tick();assert(!(await api.dashboard()).rows.some(t=>t.archived));
 Z.Sync.Runner.syncInProgress=false;await r.tick();
 const d=await api.dashboard();assert.deepEqual(plain(d.rows.filter(t=>t.archived).map(t=>t.key)),['KEY00001','KEY00004']);
 const orphans=(await api.auditLibrary()).orphan;
 assert(!orphans.some(o=>['KEY00001','KEY00004'].includes(o.key)));
 assert(orphans.some(o=>o.key==='KEY00002'));
 assert.equal(await api.operate(d,'restore',[d.rows[0].token]),1);
 runtime.lastObserver.notify('trash','item',[]);await r.tick();
 assert(!(await api.dashboard()).rows[0].archived);
 entries[0].updatedAt=2;runtime.lastObserver.notify('trash','item',[]);await r.tick();
 assert((await api.dashboard()).rows[0].archived);assert(entries.every(e=>e.state==='failed'));
});
test('deleted AI failures are archived, without changing status or touching cancelled and active tasks',async()=>{
 const r=runtime();await r.start();await r.configure();const api=r.args.api;
 r.context.fetch=async()=>({ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:'no tags'}}]})});
 await api.action(r.args,false,'fill',1);await r.tick();const record=(await api.queue()).tasks[0];
 assert.equal(record.status,'failed');r.parent.deleted=true;
 r.Zotero.Items.getByLibraryAndKeyAsync=async()=>r.parent;
 runtime.lastObserver.notify('trash','item',[]);await r.tick();
 const archived=(await api.queue()).tasks[0];assert(archived.archived);assert.equal(archived.status,'failed');assert.equal(r.saves,0);
 await api.archive([record.id],false);runtime.lastObserver.notify('trash','item',[]);await r.tick();
 assert.equal((await api.queue()).tasks[0].archived,false);
});
test('new source content during local patch stops the commit, preserving generation zero',async()=>{
 const {r,api,sent}=await localHistoryPatch(),original=r.context.fetch;
 r.context.fetch=async(...args)=>{const response=await original(...args);if(sent.length===2)r.files.set('/cache/pdf',r.files.get('/cache/pdf')+' updated');return response;};
 await r.tick();await r.tick();const t=(await api.queue()).tasks.at(-1);
 assert.equal(sent.length,2);assert.equal(t.status,'failed');assert.equal(JSON.parse(r.files.get('/profile/literature-flow-v1/state.json')).tasks.at(-1).generation,0);assert.equal(r.commits,1);
 assert(![...r.files.keys()].some(k=>k.endsWith(t.id+'-1.json')));
});
test('external models never initiate an automatic partial request',async()=>{
 const {r,api,sent}=await localHistoryPatch();
 await api.configure({role:'executor',baseURL:'https://example.org/v1',model:'Qwen3.8-27B-FP8'});await api.resume();
 await r.tick();await r.tick();assert.equal(sent.length,1);assert.equal(api.historyStatus().held,1);
});
test('verified OCR registration survives restart and sync blocks restoration',async()=>{
 const {r,act}=await ocrFixture();await act('save');await r.args.api.startAutomation();
 const sim=runtime();sim.files.clear();for(const [k,v] of r.files)sim.files.set(k,v);
 sim.files.delete('/cache/pdf');sim.Zotero.Sync={Runner:{syncInProgress:true}};
 const pdf=sim.items.get(2);Object.assign(pdf,{libraryID:1,isImportedAttachment:()=>true});
 sim.Zotero.Items.getByLibraryAndKeyAsync=async()=>pdf;
 const f=sim.Zotero.Fulltext;f.getItemVersion=async()=>false;f.getPages=async()=>({indexedPages:2,total:2});f.getSyncedContentCacheFile=()=>({path:'/pending'});
 f.setItemContent=async(lib,key,data)=>{sim.files.set('/cache/pdf',data.content);};
 await sim.start();await sim.tick();assert(!sim.files.has('/cache/pdf'));
 sim.Zotero.Sync.Runner.syncInProgress=false;await sim.tick();
 assert.equal(sim.files.get('/cache/pdf'),r.files.get('/cache/pdf'));
});
async function revisionFixture(){
 const r=await historyFixture(),api=r.args.api,field=r.parent.getField;
 r.parent.getField=k=>k==='DOI'?'10.1111/main':field(k);
 r.files.set('/cache/pdf',r.parent.getField('title')+'\n10.1111/main\n'+'Study article text. '.repeat(200));
 await api.configure({role:'executor',baseURL:'http://localhost:9527/v1',model:'Qwen3.8-27B-FP8'});
 await api.resume();await api.startAutomation();
 return {r,api,preview:()=>api.previewRevision(1,'PDF00001','L1')};
}
test('single reviewed task is opt-in, non-replayable and leaves parent and original notes intact',async()=>{
 const {r,api,preview}=await revisionFixture();r.parent.tags=['AI:L1'];
 assert.equal(await api.startRevision((await preview()).token,()=>false),false);
 const p=await preview();assert.equal(p.reason,'仅有标签');
 const id=await api.startRevision(p.token,()=>true);
 await assert.rejects(api.startRevision(p.token,()=>true));await r.tick();
 const t=(await api.queue()).tasks.find(v=>v.id===id);
 assert.equal(t.status,'completed',t.reason);assert.deepEqual(r.parent.tags,['AI:L1']);
 assert.equal(r.commits,1);assert.equal((await api.inspectOne(1)).levels[0],'complete');
 await assert.rejects(preview());assert.equal(r.saves,1);
});
test('review detects new note, changed PDF and protected role before spending a call',async()=>{
 const {r,api,preview}=await revisionFixture();const p=await preview();
 r.items.set(80,{id:80,key:'KEEP0001',getTags:()=>[],getNote:()=>'<p>original</p>'});r.parent.notes=[80];
 await assert.rejects(api.startRevision(p.token,()=>true));
 const q=await preview();r.files.set('/attachment/paper.pdf','changed');await assert.rejects(api.startRevision(q.token,()=>true));
 await api.setPDFRole(r.args,'PDF00001','supplement');await assert.rejects(preview());assert.equal(r.saves+r.requests,0);
});
test('reviewed source change while generating preserves response without writing',async()=>{
 const {r,api,preview}=await revisionFixture();const send=r.context.fetch;
 r.context.fetch=async(...args)=>{const result=await send(...args);r.files.set('/cache/pdf',r.files.get('/cache/pdf')+' edit');return result;};
 await api.startRevision((await preview()).token,()=>true);await r.tick();
 const t=(await api.queue()).tasks[0];assert.equal(t.reason,'review-history-changed');assert.equal(r.saves,0);
 assert([...r.files.keys()].some(k=>k.includes(t.id+'-0.json')));
});
test('wrong-source revision preserves the original and resolves only its own stage',async()=>{
 const {r,api,preview}=await revisionFixture();
 await api.action(r.args,false,'fill',1);await r.tick();
 const [path,raw]=[...r.files.entries()].find(([k])=>k.includes('/responses/'));
 const e=JSON.parse(raw),older=r.items.get(r.parent.notes[0]),html=older.getNote();
 e.input.text='Abstract\nPurchase this article';e.input.pdfKey='BADPDF99';
 r.files.set(path,JSON.stringify({...e,stage:'L2'}));await assert.rejects(preview());
 r.files.set(path,JSON.stringify(e));
 const v=await preview();assert(v.previous.includes(older.key));
 await api.startRevision(v.token,()=>true);await r.tick();
 const row=await api.inspectOne(1);assert.equal(row.levels[0],'complete');
 assert.equal(older.getNote(),html);assert.equal(r.parent.notes.length,2);assert(!row.revisions.includes('L1'),JSON.stringify(row.revisions));
 await assert.rejects(preview());
});
test('GEO review resolves a raised citation via a live chrome panel only for the matching saved input',async()=>{
 const r=runtime(),source='From GSE12345660 we obtain the expression data.';
 r.files.set('/cache/pdf',source);await r.start();await r.configure();const api=r.args.api;
 const fetch=r.context.fetch;
 r.context.fetch=async(...args)=>{
  const body=await (await fetch(...args)).json();
  body.choices[0].message.content=body.choices[0].message.content.replace('supported finding','finding for GSE123456');
  return {ok:true,json:async()=>body};
 };
 await api.action(r.args,false,'fill',1);await r.tick();
 const n=r.items.get(r.parent.notes[0]);r.Zotero.Items.get=id=>r.items.get(id);r.Zotero.Items.getByLibraryAndKey=()=>n;
 const alert=async()=>(await api.inspectOne(1)).findings.some(f=>f.group==='geo');
 assert(await alert());
 let seen=0;
 r.Services.wm={getEnumerator:()=>[{location:{href:'chrome://zotero-literature-flow/content/panel.xhtml'},lfComparePages:async({citation})=>{
   seen++;return [[{str:citation,height:10,width:54,transform:[10,0,0,10,0,0]},{str:'60',height:8,transform:[8,0,0,8,54,3]}]];
 }}]};
 assert(!await alert());assert.equal(seen,1);assert(!(await api.dashboard()).rows[0].checkCitation);
 r.files.set('/cache/pdf',source+' edit');assert(await alert());assert.equal(seen,1);assert((await api.dashboard()).rows[0].checkCitation);
});
test('full mixed input may be superseded by verified main pages only, without overwriting old notes',async()=>{
 const {r,api,preview}=await revisionFixture();
 await api.action(r.args,false,'fill',1);await r.tick();
 const [path,raw]=[...r.files.entries()].find(([k])=>k.includes('/responses/'));
 const e=JSON.parse(raw),n=r.items.get(r.parent.notes[0]),html=n.getNote();
 const title=r.parent.getField('title'),main=title+'\n10.1111/main\nIntroduction\nMethods\nResults\n'+'evidence '.repeat(1500);
 const full=main+'\fJournal, Volume 30\nSupplemental Information\n'+title+'\nFigure S1. APPENDIX-ONLY';
 r.Zotero.Fulltext.getPages=async()=>({indexedPages:2,total:2});
 r.files.set('/cache/pdf',full);
 e.input.text=full;e.input.coverage={indexedPages:2,total:2};r.files.set(path,JSON.stringify(e));
 const row=await api.inspectOne(1);assert(row.revisions.includes('L1'));assert.equal(row.parts[0].first,2);
 const v=await preview();assert.equal(v.appendixPage,2);
 await api.startRevision(v.token,()=>true);await r.tick();
 const rebuilt=[...r.files.entries()].filter(([k])=>k.includes('/responses/')&&k!==path);
 assert.equal(rebuilt.length,1);assert.equal(JSON.parse(rebuilt[0][1]).input.text,main.trimEnd());
 assert.equal(n.getNote(),html);assert.equal(r.parent.notes.length,2);
 assert(!(await api.inspectOne(1)).revisions.includes('L1'));
 await assert.rejects(preview());
});
test('automatic MinerU rebuild requires local configuration and never runs for a reader',async()=>{
 const r=runtime();await r.start();const api=r.args.api;
 assert(!(await api.queue()).autoMinerU);await assert.rejects(api.pipelineOption('autoMinerU',true));
 await r.configure();await assert.rejects(api.pipelineOption('autoMinerU',true),/目录/);
 assert(!(await api.queue()).cacheFolder);
});
test('missing historical source is traced read-only to a single current paper, with changed pages shown',async()=>{
 const {r,api}=await revisionFixture();
 r.Zotero.Fulltext.getPages=async()=>({indexedPages:2,total:2});
 const raw=r.files.get('/cache/pdf')+'\fPage two reports 30 participants.';
 r.files.set('/cache/pdf',raw);
 await api.action(r.args,false,'fill',1);await r.tick();
 const [path,saved]=[...r.files.entries()].find(([k])=>k.includes('/responses/'));
 const e=JSON.parse(saved),n=r.items.get(r.parent.notes[0]),html=n.getNote();
 e.input.pdfKey='OLDPDF99';r.files.set(path,JSON.stringify(e));
 r.Zotero.Items.getByLibraryAndKeyAsync=async()=>({key:'OLDPDF99',libraryID:1,parentItemID:1,deleted:true});
 const row=await api.inspectOne(1);
 assert.equal(row.traces[0].status,'原附件在回收站');assert.equal(row.traces[0].matches[0].kind,'exact');
 r.files.set('/cache/pdf',raw.replace('30 participants','33 participants'));
 const trace=(await api.inspectOne(1)).traces[0];
 assert.equal(trace.matches[0].pdf,'PDF00001');assert.equal(trace.matches[0].kind,'different');
 assert.equal(trace.matches[0].diff.join(','),'2');
 assert.equal(r.files.get(path),JSON.stringify(e));assert.equal(n.getNote(),html);
});
test('new tasks send only verified main pages and retain a fingerprint of the full index',async()=>{
 const {r,api}=await revisionFixture(),title=r.parent.getField('title');
 const main=title+'\n10.1111/main\nIntroduction\nMethods\nResults\n'+'details '.repeat(1600);
 const raw=main+'\fSupplementary Materials for\n'+title+'\nFigure S1. DO-NOT-SEND';
 r.Zotero.Fulltext.getPages=async()=>({indexedPages:2,total:2});r.files.set('/cache/pdf',raw);
 await api.action(r.args,false,'fill',1);await r.tick();
 const [,saved]=[...r.files.entries()].find(([k])=>k.includes('/responses/'));
 const {input}=JSON.parse(saved);
 assert.equal(input.text,main.trimEnd());assert.equal(input.appendixPage,2);assert(input.originalHash);
 assert.equal(input.pdfSelection,'article-main');assert.equal(r.files.get('/cache/pdf'),raw);
 const row=await api.inspectOne(1);
 assert(!row.revisions.includes('L1'));assert(!row.findings.some(v=>v.text.includes('当前索引与原输入不同')));
});
test('same-key source change and missing historical result remain distinguishable',async()=>{
 const {r,api}=await revisionFixture();
 r.Zotero.Fulltext.getPages=async()=>({indexedPages:2,total:2});
 const raw=r.files.get('/cache/pdf')+'\fPage two reports 30 participants.';
 r.files.set('/cache/pdf',raw);await api.action(r.args,false,'fill',1);await r.tick();
 const [path]=[...r.files.entries()].find(([k])=>k.includes('/responses/'));
 r.files.set('/cache/pdf',raw.replace('30 participants','31 participants'));
 const [trace]=(await api.inspectOne(1)).traces;
 assert.equal(trace.status,'同键索引已变化');assert.equal(trace.matches[0].diff.join(','),'2');
 r.files.delete(path);
 const [missing]=(await api.inspectOne(1)).traces;
 assert.match(missing.status,/缺失/);assert(!missing.matches.length);
});

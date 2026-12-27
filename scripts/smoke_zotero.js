/* SPDX-License-Identifier: AGPL-3.0-or-later */
function install(){}
function uninstall(){}
function shutdown(){}
function startup(){setTimeout(testFlow,1300);}
async function testFlow(){
  const dir=TEST_PROFILE,r={};
  if(Zotero.Profile.dir!==dir||Zotero.DataDirectory.dir!==dir+'/data'||Zotero.Users.getCurrentUserID())return;
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const expect=(ok,label)=>{if(!ok)throw Error(label);};
  try{
    await Zotero.initializationPromise;
    await Zotero.uiReadyPromise;
    const win=Zotero.getMainWindow(),doc=win.document;
    for(let i=0;i<30&&!doc.getElementById('fulltextflow-item');i++)await wait(250);
    const item=new Zotero.Item('journalArticle');item.setField('title','Synthetic article');await item.saveTx();
    await win.ZoteroPane.selectItem(item.id);
    await win.ZoteroPane.buildItemContextMenu();
    r.shortcut=doc.querySelectorAll('#zotero-itemmenu > #fulltextflow-item:not([hidden="true"])').length;
    expect(r.shortcut===1,'right-click menu');
    const menu=Zotero.MenuManager._menuManager.getCustomMenuOptions('main/library/item').find(m=>m.pluginID==='literatureflow@zotero.local');
    menu.menus[0].menus[2].onCommand(null,{items:[item],menuElem:doc.documentElement});
    await wait(1200);
    const panel=Array.from(Services.wm.getEnumerator(null)).find(w=>w.location.href.includes('zotero-literature-flow/content/panel'));
    const api=panel.arguments[0].api;
    expect((await api.queue()).role==='reader-standby','reader default');
    expect(panel.document.documentElement.scrollWidth<=panel.innerWidth,'horizontal overflow');
    expect(panel.document.getElementById('jumpCenter'),'dashboard navigation');
    const attach=()=>Zotero.Attachments.importFromFile({file:dir+'/fixture.pdf',parentItemID:item.id});
    const a=await attach(),b=await attach();
    const annotation=new Zotero.Item('annotation');
    annotation.libraryID=item.libraryID;annotation.parentItemID=b.id;
    annotation.annotationType='highlight';annotation.annotationText='Sample';annotation.annotationColor='#ffd400';
    annotation.annotationComment='Preserve this';annotation.annotationPageLabel='1';
    annotation.annotationPosition=JSON.stringify({pageIndex:0,rects:[[20,20,100,44]]});
    annotation.annotationSortIndex='00000|000001|00000';
    await annotation.saveTx();
    await win.ZoteroPane.selectItem(item.id);
    await api.openFulltext('duplicates');await wait(550);
    const dialog=Services.wm.getMostRecentWindow('fulltextflow:duplicates');
    const manager=dialog.arguments[0].wrappedJSObject;
    const result=await manager.scan('selected',()=>{});
    r.groups=result.groups.length;r.skipped=result.skipped;
    expect(r.groups===1,'scan');
    const merged=await manager.merge(result.groups[0].id,a.id,[b.id],'合并批注并清理');
    r.moved=merged.moved;
    expect(b.deleted&&annotation.parentItemID===a.id&&annotation.annotationComment==='Preserve this','merge');
    const log=await manager.history();
    await manager.restore(log[0].id,'恢复操作');
    r.undo=!b.deleted&&annotation.parentItemID===b.id&&annotation.annotationComment==='Preserve this';
    expect(r.undo,'undo');
    const c=await attach();
    const local=await c.getFilePathAsync();
    expect(local.startsWith(dir+'/data/storage/'),'fixture path');
    await IOUtils.remove(local);
    const missing=await manager.scan('selected',()=>{});
    expect(missing.missing?.some(file=>file.id===c.id&&file.stored),'missing');
    let calls=0;
    Zotero.Sync.Runner.downloadFile=async file=>{
      expect(file.id===c.id,'attachment identity');calls++;
      await IOUtils.copy(dir+'/fixture.pdf',local,{noOverwrite:true});
    };
    r.recovered=await manager.recoverFile(c.id);
    expect(r.recovered&&calls===1,'restore local copy');
    dialog.close();
    await api.configure({role:'executor',model:'fixture',baseURL:'http://localhost:9527/v1'},'');
    const el=id=>panel.document.getElementById(id);
    el('reloadBoard').click();await wait(650);
    const active=el('boardStages').querySelector('button[aria-pressed="true"]');
    const css=node=>panel.getComputedStyle(node);
    expect(active&&css(active).backgroundColor!==css(active.nextElementSibling).backgroundColor,'active filter contrast');
    r.filterColor=css(active).backgroundColor;
    for(const width of [760,1000]){
      panel.resizeTo(width,760);await wait(250);
      expect(panel.document.documentElement.scrollWidth<=panel.innerWidth,'overflow '+width);
      const controls=Array.from(el('boardTools').querySelectorAll('button,input')).filter(n=>n.offsetWidth);
      for(const n of controls)for(const other of controls)if(n!==other){
        const a=n.getBoundingClientRect(),b=other.getBoundingClientRect();
        expect(a.right<=b.left||a.left>=b.right||a.bottom<=b.top||a.top>=b.bottom,'overlapping filters');
      }
    }
    r.layout=true;
    panel.close();r.passed=true;
  }catch(e){r.error=String(e)+' '+String(e.stack).slice(0,450);}
  await IOUtils.writeUTF8(dir+'/check.json',JSON.stringify(r));
  Services.startup.quit(Services.startup.eAttemptQuit);
}

/* SPDX-License-Identifier: AGPL-3.0-or-later */
var chromeHandle, lfScope, manager, addonListener, fulltext, switching=Promise.resolve();
const standaloneID='fulltextflow@zotero.local';
function synchronizeFulltext(){
  const scope=lfScope;
  switching=switching.then(async()=>{
    if(!scope||scope!==lfScope)return;
    const standalone=await manager.getAddonByID(standaloneID);
    if(!scope||scope!==lfScope)return;
    if(standalone?.isActive||Zotero.FullTextFlow){
      await stopFulltext();
      scope.acquisition.message='独立 FullTextFlow 正在运行。内置模块已暂停，停用独立版后可接管。';
      return;
    }
    const reader=scope.LiteratureFlow.isReader();
    if(!reader&&!scope.LiteratureFlow.canAcquire()){await stopFulltext();return;}
    if(fulltext?.reader===reader)return;
    if(fulltext)await stopFulltext();
    const win=Zotero.getMainWindow();
    const ctx={lfSourceRisk:scope.LFCore.sourceRisk,lfAuxiliary:scope.LFCore.auxiliary,lfProtectedPDF:scope.LiteratureFlow.protectedPDF,Zotero,Services,Components,IOUtils,PathUtils,TextDecoder:win.TextDecoder,TextEncoder:win.TextEncoder,
      setTimeout,clearTimeout,setInterval:win.setInterval.bind(win),clearInterval:win.clearInterval.bind(win)};
    Services.scriptloader.loadSubScriptWithOptions(scope.rootURI+'content/fulltext/module.js',{target:ctx,allowUnsafeURL:true});
    const ft=fulltext=ctx.LFFullText;
    ft.reader=reader;
    if(!reader)ft.engine.archived=scope.LiteratureFlow.archivedPDF;
    ft.available=()=>lfScope===scope&&fulltext===ft&&!Zotero.FullTextFlow&&
      (reader?scope.LiteratureFlow.isReader():scope.LiteratureFlow.canAcquire());
    ft.permitted=()=>!reader&&ft.available();
    ft.watcher.allowed=item=>ft.permitted()&&scope.LiteratureFlow.mayAutoAcquire(item);
    ft.menus.findFulltext=(win,items)=>scope.LiteratureFlow.findFulltext(win,items);
    if(!ft.available()){fulltext=null;scope.acquisition.message='全文模块在执行端恢复队列后启用。';return;}
    await ft.hooks.onStartup();
    if(!ft.data.initialized||!ft.available()){await stopFulltext();return;}
    scope.acquisition.module=ft;
    scope.acquisition.message='';
    if(!reader)scope.LiteratureFlow.checkPDFRequests().catch(e=>Zotero.logError(e));
    Zotero.debug('[Literature Flow] embedded FullTextFlow ready');
  }).catch(async e=>{
    await stopFulltext();
    if(scope)scope.acquisition.message='全文模块未启动，请检查插件状态。';
    Zotero.logError(e);
  });
  return switching;
}
async function stopFulltext(){
  const old=fulltext;fulltext=null;
  if(lfScope){lfScope.acquisition.module=null;lfScope.acquisition.message='全文模块在执行端恢复队列后启用。';}
  await old?.hooks.onShutdown();
}
function onMainWindowLoad({window}){return fulltext?.hooks.onMainWindowLoad(window);}
function onMainWindowUnload({window}){return fulltext?.hooks.onMainWindowUnload(window);}
function install() {}
function uninstall() {}
async function startup({rootURI}) {
  await Zotero.initializationPromise;
  Components.utils.importGlobalProperties(['fetch', 'TextEncoder', 'AbortController']);
  chromeHandle = Components.classes['@mozilla.org/addons/addon-manager-startup;1']
    .getService(Components.interfaces.amIAddonManagerStartup)
    .registerChrome(Services.io.newURI(rootURI + 'manifest.json'), [['content','zotero-literature-flow',rootURI+'content/']]);
  lfScope={Zotero,Services,ChromeUtils,Components,IOUtils,PathUtils,fetch,TextEncoder,AbortController,setTimeout,clearTimeout,rootURI};
  lfScope.acquisition={module:null,message:'正在检查全文模块…',sync:synchronizeFulltext};
  try {
    for(const file of ['lib/markdown-it.min.js','core.js','notes.js','center.js','health.js','review.js','revision.js','mineru.js','ocr.js','editions.js','workflow.js']) Services.scriptloader.loadSubScriptWithOptions(rootURI+'content/'+file,{target:lfScope,allowUnsafeURL:true});
    await lfScope.LiteratureFlow.startup();
    try{
      manager=ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs').AddonManager;
      const changed=addon=>{if(addon.id===standaloneID)synchronizeFulltext();};
      addonListener={onEnabling:addon=>{if(addon.id===standaloneID)stopFulltext();},onEnabled:changed,onDisabled:changed,onUninstalled:changed};
      manager.addAddonListener(addonListener);
      const scope=lfScope;
      Zotero.uiReadyPromise.then(()=>{if(scope===lfScope)synchronizeFulltext();});
    }catch(e){lfScope.acquisition.message='无法确认独立插件状态，全文模块已暂停。';Zotero.logError(e);}
  } catch(e) {await shutdown();throw e;}
}
async function shutdown() {
  if(addonListener)manager.removeAddonListener(addonListener);
  addonListener=null;
  await switching;
  await stopFulltext();
  await lfScope?.LiteratureFlow?.shutdown();
  chromeHandle?.destruct();chromeHandle=null;lfScope=null;
}

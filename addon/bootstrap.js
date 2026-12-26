/* SPDX-License-Identifier: AGPL-3.0-or-later */
var chromeHandle, lfScope;
function install() {}
function uninstall() {}
async function startup({rootURI}) {
  await Zotero.initializationPromise;
  Components.utils.importGlobalProperties(['fetch', 'TextEncoder', 'AbortController']);
  chromeHandle = Components.classes['@mozilla.org/addons/addon-manager-startup;1']
    .getService(Components.interfaces.amIAddonManagerStartup)
    .registerChrome(Services.io.newURI(rootURI + 'manifest.json'), [['content','zotero-literature-flow',rootURI+'content/']]);
  lfScope={Zotero,Services,ChromeUtils,Components,IOUtils,PathUtils,fetch,TextEncoder,AbortController,setTimeout,clearTimeout,rootURI};
  try {
    for(const file of ['lib/markdown-it.min.js','core.js','notes.js','workflow.js']) Services.scriptloader.loadSubScriptWithOptions(rootURI+'content/'+file,{target:lfScope,allowUnsafeURL:true});
    await lfScope.LiteratureFlow.startup();
  } catch(e) {await shutdown();throw e;}
}
async function shutdown() {
  await lfScope?.LiteratureFlow?.shutdown();
  chromeHandle?.destruct();chromeHandle=null;lfScope=null;
}

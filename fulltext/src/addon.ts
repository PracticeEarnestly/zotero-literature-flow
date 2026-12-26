import { FlowEngine } from "./core/FlowEngine";
import { AutoWatcher } from "./core/AutoWatcher";
import { Menus } from "./ui/Menus";
import { AuthManager } from "./core/AuthManager";
import { DuplicateManager } from "./ui/DuplicateManager";

export class FullTextFlowAddon {
  data = { initialized: false };
  engine = new FlowEngine();
  watcher = new AutoWatcher(this.engine);
  menus = new Menus(this.engine);

  permitted = () => false;
  status() {
    const entries = QueueStore.load();
    return { strategy: retrievalStrategyLabel(), active: QueueStore.active().length,
      auth: entries.filter(e=>e.state==="waiting_auth").length,
      verifiedAt: JLSSClient.lastVerified(),
      quota: entries.filter(e=>e.state==="waiting_quota").length,
      failed: entries.filter(e=>e.state==="failed").length };
  }
  open(action: string) {
    const win = Zotero.getMainWindow();
    if (action === "tasks") return TaskManager.open(win,this.engine);
    if (action === "duplicates") return DuplicateManager.open(win);
    if (action === "login") return AuthWindow.open(win,this.engine);
    throw new Error("未知的全文操作");
  }
  canSubmit(item: any) {
    return !QueueStore.find(item.key,item.libraryID) && !!extractItemMetadata(item).queryText;
  }
  async submit(items: any[]) {
    if (!this.permitted()) throw new Error("请先恢复执行端");
    return this.engine.enqueueItems(items.filter(item=>this.canSubmit(item)),true);
  }

  hooks = {
    onStartup: async () => {
      await Promise.all([Zotero.initializationPromise, Zotero.unlockPromise, Zotero.uiReadyPromise]);
      if (!this.permitted()) return;
      await AuthManager.initialize();
      if (!this.permitted()) return;
      this.engine.enabled = this.permitted;
      this.engine.requestLogin = async () => {
        if (this.permitted() && await AuthManager.hasCredentials() && this.permitted()
            && !Services.wm.getMostRecentWindow("fulltextflow:auth")) {
          await AuthWindow.open(Zotero.getMainWindow(),this.engine);
        }
      };
      for (const win of Zotero.getMainWindows()) this.menus.register(win);
      this.engine.start();
      this.watcher.start();
      this.data.initialized = true;
      Zotero.debug("FullTextFlow initialized");
    },
    onMainWindowLoad: async (win: any) => { this.menus.register(win); },
    onMainWindowUnload: async (win: any) => { this.menus.unregister(win); },
    onShutdown: async () => {
      this.engine.stop();
      this.watcher.stop();
      this.menus.unregisterAll();
      DuplicateManager.close();
      this.data.initialized = false;
      for (const kind of ["tasks","auth"]) Services.wm.getMostRecentWindow("fulltextflow:"+kind)?.close();
    }
  };
}

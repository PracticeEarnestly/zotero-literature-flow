import type { RepairOptions } from "./core/PdfSources";
import { isMainPDF } from "./core/AttachmentDetector";
import { FlowEngine } from "./core/FlowEngine";
import { PdfRepair } from "./core/PdfRepair";
import { AutoWatcher } from "./core/AutoWatcher";
import { Menus } from "./ui/Menus";
import { AuthManager } from "./core/AuthManager";
import { DuplicateManager } from "./ui/DuplicateManager";

// A local observer needs only a stable incident id and freshness. Never export
// queue contents, browser data, credentials or provider responses.
class LoginSignal {
  private tail: Promise<void> = Promise.resolve();
  private previous: { incident: number; updatedAt: number } | null = null;

  update(required: boolean, paused = false) {
    const next = this.tail.then(() => this.write(required, paused));
    this.tail = next.catch(() => {});
    return next;
  }

  private async write(required: boolean, paused: boolean) {
    const file = Services.dirsvc.get("ProfD", Components.interfaces.nsIFile);
    file.append("literature-flow-v1");
    file.append("jlss-session.json");
    const path = file.path;
    const now = Date.now();
    if (!this.previous && await IOUtils.exists(path)) {
      const old = await IOUtils.readJSON(path).catch(() => null);
      if (old?.version === 1 && Number.isSafeInteger(old.incident) && old.incident >= 0 &&
          old.incident <= now && Number.isSafeInteger(old.updatedAt)) this.previous = old;
    }
    const incident = required || paused ? this.previous?.incident || (required ? now : 0) : 0;
    const updatedAt = paused ? 0 : now;
    if (this.previous?.incident === incident && (paused ? !this.previous.updatedAt :
        this.previous.updatedAt > 0 && (!incident || now - this.previous.updatedAt < 30_000))) return;
    const event = {version: 1, incident, updatedAt};
    await IOUtils.writeUTF8(path, JSON.stringify(event), {tmpPath: path + ".tmp"});
    this.previous = event;
  }
}

export class FullTextFlowAddon {
  private loginSignal = new LoginSignal();
  data = { initialized: false };
  engine = new FlowEngine();
  watcher = new AutoWatcher(this.engine);
  menus = new Menus(this.engine);

  reader = false;
  available = () => false;
  permitted = () => false;
  batchLimit() { return Math.max(1,Number(Zotero.Prefs.get(PREF_PREFIX+".maxBatch") || 50)); }
  records(){return QueueStore.load();}
  // Share the downloader lock, PDF parser and annotation checks with the organizer.
  editionTools() {
    return { lock: AttachmentGuard.withItemLock.bind(AttachmentGuard), digest: AttachmentGuard.sha256,
      content: AnnotationMerge.content, closed: AnnotationMerge.assertClosed,
      capture: RepairAnnotations.capture, parse: PdfVerifier.parsePages, markers: PdfVerifier.hasMarkers };
  }
  async retryCurrent(entry: any){
    const item=await Zotero.Items.getAsync(entry.itemID);
    if(!item||item.deleted||item.key!==entry.itemKey||item.libraryID!==entry.libraryID||!this.permitted())return false;
    const attachments=await Zotero.Items.getAsync(item.getAttachments());
    if(attachments.some(isMainPDF))return false;
    const current=QueueStore.find(item.key,item.libraryID);
    if(current?.state!=='failed'||current.updatedAt!==entry.updatedAt||!this.permitted())return false;
    let accepted=false;
    const result=await this.engine.retryProblemEntries([entry],()=>{
      if(accepted)return this.permitted();
      const row=QueueStore.find(item.key,item.libraryID);
      return accepted=this.permitted()&&row?.state==='failed'&&row.updatedAt===entry.updatedAt;
    });
    return !result.skipped;
  }
  record(item: any) { return QueueStore.find(item.key,item.libraryID); }
  checkIndexed(item:any, attachment:any, text:string, update:boolean) {
    const entry=this.record(item);
    if (!entry || entry.state!=="done" || entry.verification!=="inconclusive"
        || entry.attachmentID!==attachment.id) return;
    const result=PdfVerifier.verifyText(text, {...entry,title:item.getField("title")||entry.title,
      doi:item.getField("DOI")||entry.doi});
    if (update && this.permitted() && result.status!=="inconclusive") {
      QueueStore.patch(item.key,item.libraryID,{state:result.status==="review"?"review":"done",
        verification:result.status,verificationReason:result.reason});
    }
    return result.status;
  }
  async repairAnnotationHash(pdf:any) {
    for(const a of pdf.getAnnotations(true)) await a.loadAllData();
    return PdfRepair.annotationHash(pdf);
  }
  integrity(path:string) { return PdfVerifier.localIntegrity(path); }
  async checkFile(path: string) {
    // Local PDFs can be smaller than the provider's download threshold.
    return (await PdfVerifier.localIntegrity(path)) !== "damaged";
  }
  async repairDamaged(parent: any, attachment: any, backupDir: string, guard: () => boolean, beforeDownload?: () => Promise<void>, localFile?: string, options?: RepairOptions) {
    if (!this.permitted() || !guard()) throw new Error("执行端未启用");
    return PdfRepair.attempt(parent, attachment, backupDir, () => this.permitted() && guard(), beforeDownload, localFile, options);
  }
  entry(item: any) { return QueueStore.find(item.key,item.libraryID)?.state; }
  status() {
    const entries = QueueStore.load();
    return { strategy: retrievalStrategyLabel(), active: QueueStore.active().length,
      auth: entries.filter(e=>e.state==="waiting_auth").length,
      verifiedAt: JLSSClient.lastVerified(),
      quota: entries.filter(e=>e.state==="waiting_quota").length,
      failed: entries.filter(e=>e.state==="failed" && !this.engine.archived(e)).length };
  }
  open(action: string, win = Zotero.getMainWindow()) {
    if (!this.available() || (this.reader && action === "login")) throw new Error("请在执行端登录聚联。");
    if (action === "tasks") return TaskManager.open(win,this.engine,this.reader);
    if (action === "duplicates") return DuplicateManager.open(win);
    if (action === "login") return AuthWindow.open(win,this.engine);
    throw new Error("未知的全文操作");
  }
  canSubmit(item: any) {
    return !QueueStore.find(item.key,item.libraryID) && !!extractItemMetadata(item).queryText;
  }
  async submit(items: any[], guard = () => true) {
    if (!this.permitted()) throw new Error("请先恢复执行端");
    const fresh=items.filter(item=>this.canSubmit(item));
    const result=await this.engine.enqueueItems(fresh,true,guard);
    result.skipped+=items.length-fresh.length;
    return result;
  }

  hooks = {
    onStartup: async () => {
      await Promise.all([Zotero.initializationPromise, Zotero.unlockPromise, Zotero.uiReadyPromise]);
      this.engine.enabled = this.permitted;
      this.menus.reader = this.reader;
      if (!this.available()) return;
      if (this.reader) {
        for (const win of Zotero.getMainWindows()) this.menus.register(win);
        this.data.initialized = true;
        return;
      }
      await AuthManager.initialize();
      if (!this.permitted()) return;
      this.engine.reportLogin = required => this.loginSignal.update(required);
      if (!QueueStore.active().some(e=>e.state==="waiting_auth" || e.state==="waiting_quota"))
        await this.loginSignal.update(false).catch(() => Zotero.debug("FullTextFlow notice unavailable"));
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
      this.engine.reportLogin = null;
      if (!this.reader && this.data.initialized) await this.loginSignal.update(false,true).catch(() => {});
      this.watcher.stop();
      this.menus.unregisterAll();
      DuplicateManager.close();
      this.data.initialized = false;
      for (const kind of ["tasks","auth"]) Services.wm.getMostRecentWindow("fulltextflow:"+kind)?.close();
    }
  };
}

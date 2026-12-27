import { PREF_PREFIX } from "../config";
import type { FlowEngine } from "./FlowEngine";
import { extractItemMetadata } from "./Metadata";
import { hasMainPDFRecord } from "./AttachmentDetector";

export class AutoWatcher {
  private observerID: any = null;
  allowed = (_item:any) => true;
  private pending = new Map<number, any>();
  private subscribed(item:any) {
    const enabled=this.autoCollections();
    return (item.getCollections?.()||[]).some((id:number)=>{
      const c=Zotero.Collections.get(id);
      return c && enabled.has(c.libraryID+":"+c.key);
    });
  }

  private schedule(id:number, delay=120000) {
    if (this.pending.has(id)) return;
    this.pending.set(id,setTimeout(async()=>{
      this.pending.delete(id);
      if (!this.observerID || !this.engine.enabled()) return;
      try {
        if (Zotero.Sync?.Runner?.syncInProgress) { this.schedule(id,30000); return; }
        const item=await Zotero.Items.getAsync(id);
        const guard=()=>!!this.observerID && this.engine.enabled() && !Zotero.Sync?.Runner?.syncInProgress &&
          !!item?.isRegularItem?.() && !item.deleted && this.allowed(item) && this.subscribed(item);
        if (!guard() || await hasMainPDFRecord(item) || !guard()) return;
        const metadata=extractItemMetadata(item);
        if (metadata.queryText) await this.engine.enqueueMetadata([metadata],false,false,true,guard);
      } catch { Zotero.debug("Literature Flow collection check deferred"); }
    },delay));
  }
  constructor(private engine: FlowEngine) {}

  start() {
    if (this.observerID) return;
    const observer = {
      notify: async (event: string, type: string, ids: number[]) => {
        if (type !== "item" || !["add", "modify"].includes(event)) return;
        const auto = this.autoCollections();
        if (!auto.size) return;
        for (const id of ids || []) {
          let item:any;
          try { item=await Zotero.Items.getAsync(id); } catch { continue; }
          if (!this.observerID) return;
          if (this.engine.enabled() && item?.isRegularItem?.() && !item.deleted &&
              this.allowed(item) && this.subscribed(item)) this.schedule(id);
        }
      }
    };
    this.observerID = Zotero.Notifier.registerObserver(observer as any, ["item"], "fulltextflow", 1);
  }

  stop() {
    for (const timer of this.pending.values()) clearTimeout(timer);
    this.pending.clear();
    if (this.observerID) Zotero.Notifier.unregisterObserver(this.observerID);
    this.observerID = null;
  }

  private autoCollections(): Set<string> {
    try {
      const value = JSON.parse(String(Zotero.Prefs.get(`${PREF_PREFIX}.autoCollections`) || "[]"));
      return new Set(Array.isArray(value) ? value : []);
    } catch (_) { return new Set(); }
  }
}

import { AttachmentGuard } from "./AttachmentGuard";
import type { RepairReview } from "./RepairAnnotations";
import { JLSSClient, JLSSAuthRequiredError } from "./JLSSClient";
import { extractItemMetadata, normalizeQuery } from "./Metadata";
import { QueueStore } from "./QueueStore";
import { getRetrievalStrategy } from "./RetrievalStrategy";
import { isDailyQuotaError, nextQuotaAttempt } from "./QuotaRetry";
import { TASK_SUCCESS, TASK_FAILED, PREF_PREFIX } from "../config";

export type RepairOptions = {
  allowSubmit?: () => boolean;
  submittedAt?: number;
  pollOnly?: boolean;
  expectedDigest?: string;
  reserveSubmission?: (at: number) => Promise<void>;
  onBackup?: (record: any) => Promise<void>;
  confirmAnnotations?: (review: RepairReview) => boolean;
  expectedAnnotations?: string;
  restore?: { file: string; oldHash: string; newHash: string; annotationHash?: string };
};

export class PdfSources {
  static secure(url: string) {
    try {
      const u = Services.io.newURI(url);
      return u.scheme === "https" && !!u.host && !u.userPass;
    } catch (_) { return false; }
  }

  // Use Zotero's resolvers without creating a second child attachment.
  static async native(item: any, path: string, methods: string[], check: () => void) {
    const a = Zotero.Attachments;
    if (!a.getFileResolvers || !a.downloadFirstAvailableFile) return false;
    const resolvers = a.getFileResolvers(item, methods, true);
    if (!resolvers.length) return false;
    const result = await AttachmentGuard.resolveFiles(resolvers, path, (url?: string) => {
      check();
      if (url !== undefined && !this.secure(String(url))) throw Error("review-pdf-repair-url");
    });
    return !!result?.url && this.secure(result.url);
  }

  static async jlss(item: any, path: string, check: () => void, options: RepairOptions) {
    const md = extractItemMetadata(item);
    if (getRetrievalStrategy() === "zotero_only" || !md.queryText ||
        item.libraryID !== Zotero.Libraries.userLibraryID) return false;
    const entry = QueueStore.find(md.itemKey, md.libraryID);
    if (entry?.state === "cancelled") return false;
    const permitted = () => {
      check();
      if (getRetrievalStrategy() === "zotero_only" ||
          QueueStore.find(md.itemKey, md.libraryID)?.state === "cancelled")
        throw Error("waiting-pdf-repair-changed");
    };
    const submitted = options.submittedAt;
    // Only reuse exact identifiers or a recorded task. Never fuzzy-match a repair.
    const tracked = entry?.source === "jlss" && (entry.taskUUID || entry.taskCode);
    if (!tracked && !submitted && !options.allowSubmit?.()) return false;
    try {
      permitted();
      const records = await JLSSClient.listAllTasks();
      permitted();
      const record = records.find(r => tracked && !submitted &&
        (entry?.taskUUID ? entry.taskUUID === r.uuid : entry?.taskCode === r.taskCode)) ||
        records.find(r => normalizeQuery(r.taskTitle) === normalizeQuery(md.queryText));
      if (record?.taskStatus === TASK_SUCCESS) {
        const url = await JLSSClient.getDownloadURL(record);
        permitted();
        if (!this.secure(url)) throw Error("review-pdf-repair-url");
        await AttachmentGuard.download(url, path, permitted);
        return true;
      }
      if (record && TASK_FAILED.has(record.taskStatus)) throw Error("review-pdf-repair-delivery");
      if (submitted && Date.now() - submitted >= 48*3600000) throw Error("review-pdf-repair-delivery");
      if (record || submitted || (entry && !["done","failed","review"].includes(entry.state))) {
        if (!submitted && options.reserveSubmission) await options.reserveSubmission(Date.now());
        throw Error("waiting-pdf-repair-delivery");
      }
      if (!options.allowSubmit?.() || !options.reserveSubmission || !md.doi && !md.pmid) return false;
      const quota = String(Zotero.Prefs.get(PREF_PREFIX+".quotaRetryAfter") || "");
      if (Date.parse(quota) > Date.now()) throw Error("waiting-pdf-repair-quota");
      // Persist intent before the request. An ambiguous network error must never resubmit.
      await options.reserveSubmission(Date.now());
      permitted();
      if (!options.allowSubmit()) throw Error("waiting-pdf-repair-changed");
      try { await JLSSClient.submit(md); }
      catch (e: any) {
        if (isDailyQuotaError(e.message)) {
          Zotero.Prefs.set(PREF_PREFIX+".quotaRetryAfter",nextQuotaAttempt());
          await options.reserveSubmission(0);
          throw Error("waiting-pdf-repair-quota");
        }
        if (e instanceof JLSSAuthRequiredError) await options.reserveSubmission(0);
        throw e;
      }
      throw Error("waiting-pdf-repair-delivery");
    } catch (e: any) {
      if (e instanceof JLSSAuthRequiredError) throw Error("waiting-pdf-repair-login");
      if (/^(review|waiting)-pdf-repair-[a-z]+$/.test(e.message)) throw e;
      throw Error("waiting-pdf-repair-network");
    }
  }
}

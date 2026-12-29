import { QueueStore } from "./QueueStore";
import { extractItemMetadata } from "./Metadata";
import { localPDFAttachments } from "./AttachmentDetector";
import { PdfImporter } from "./PdfImporter";
import { AttachmentGuard } from "./AttachmentGuard";

export type NativeLookupResult = {
  found: boolean;
  attachmentID?: number;
  error?: string;
  verification?: { status: string; reason: string };
};

/**
 * Reuse Zotero's own Find Full Text machinery before falling back to JLSS.
 * This intentionally delegates DOI/URL/OA/custom-resolver handling to Zotero.
 */
export class NativeFullText {
  static async tryFind(item: any, guard = () => true): Promise<NativeLookupResult> {
    return AttachmentGuard.withItemLock(item, () => this.findLocked(item, guard));
  }

  private static async findLocked(item: any, guard: () => boolean): Promise<NativeLookupResult> {
    try {
      if (!item?.isRegularItem?.()) return { found: false };
      const existing = (await localPDFAttachments(item))[0];
      if (existing) return { found: true, attachmentID: Number(existing.attachment.id) };

      const attachments: any = (Zotero as any).Attachments;
      if (!attachments?.getFileResolvers || !attachments.downloadFirstAvailableFile)
        return { found: false, error: "当前 Zotero 不支持下载前检查。" };
      if (!guard() || (attachments.canFindFileForItem && !attachments.canFindFileForItem(item)))
        return { found: false };
      const entry = QueueStore.find(item.key, item.libraryID) || extractItemMetadata(item);
      const result = await PdfImporter.importLocked(item, entry as any, "", async path => {
        const resolvers = attachments.getFileResolvers(item, ["doi", "url", "oa", "custom"]);
        const file = await AttachmentGuard.resolveFiles(resolvers, path, () => {
          if (!guard()) throw Error("任务已停止");
        });
        return file?.url || "";
      }, guard);
      return { found: true, attachmentID: result.attachment.id, verification: result.verification };
    }
    catch (error) {
      // Native lookup errors should not block the JLSS fallback.
      return {
        found: false,
        error: error instanceof Error ? error.message : String(error)
      };
    }
  }
}

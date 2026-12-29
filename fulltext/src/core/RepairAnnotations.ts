import { AnnotationMerge } from "./AnnotationMerge";

// Zotero's internal annotations reference the attachment key. Keeping the same
// attachment migrates them to the restored bytes without rewriting linked notes.
export type RepairReview = {
  title: string; key: string; source: string; pages: number;
  count: number; pageNumbers: number[]; quotes: number;
};

export class RepairAnnotations {
  static capture(attachment: any, activeOnly = false) {
    const rows = attachment.getAnnotations(!activeOnly).map((item: any) => {
      if (!item?.isAnnotation?.() || !item.key || item.deleted || item.annotationIsExternal ||
          !item.isEditable?.() || item.parentID !== attachment.id || item.libraryID !== attachment.libraryID)
        throw Error("review-pdf-repair-notes");
      let pos: any;
      try { pos = JSON.parse(item.annotationPosition); } catch (_) {}
      const index = pos?.pageIndex;
      const rects = (v: any) => Array.isArray(v) && v.length && v.every(r =>
        Array.isArray(r) && r.length === 4 && r.every(Number.isFinite) && r[0] <= r[2] && r[1] <= r[3]);
      const ink = Array.isArray(pos?.paths) && pos.paths.length &&
        pos.paths.every((p: any) => Array.isArray(p) && p.length >= 2 && !(p.length % 2) && p.every(Number.isFinite));
      if (!Number.isSafeInteger(index) || index < 0 || !(rects(pos?.rects) || ink) ||
          (pos.nextPageRects != null && !rects(pos.nextPageRects))) throw Error("review-pdf-repair-position");
      const quote = ["highlight","underline"].includes(item.annotationType) ? String(item.annotationText || "") : "";
      return { key:item.key, id:item.id, index, next:!!pos.nextPageRects, quote, content:AnnotationMerge.content(item) };
    });
    rows.sort((a: any,b: any) => a.key.localeCompare(b.key));
    return rows;
  }

  static async validate(bytes: Uint8Array, result: any, rows: any[]) {
    const worker = Zotero.PDFWorker;
    let embedded;
    try {
      embedded = await worker._enqueue(() => {
        const buf = bytes.slice().buffer;
        return worker._query("pdf.hasAnnotations", {buf}, [buf]);
      });
    } catch (_) {}
    if (embedded?.hasAnnotations !== false) throw Error("review-pdf-repair-embedded");
    const pages = result.text.split("\f");
    const normalize = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\s\u00ad\u200b-]+/gu, "");
    for (const row of rows) {
      const end = row.index + Number(row.next);
      if (end >= result.totalPages) throw Error("review-pdf-repair-position");
      const quote = normalize(row.quote);
      if (quote && (pages.length !== result.totalPages ||
          !normalize(pages.slice(row.index,end+1).join("")).includes(quote)))
        throw Error("review-pdf-repair-position");
    }
  }
}

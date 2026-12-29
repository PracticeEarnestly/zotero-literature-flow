import { RepairAnnotations } from "./RepairAnnotations";
import { PdfSources, type RepairOptions } from "./PdfSources";
import { AttachmentGuard } from "./AttachmentGuard";
import { PdfVerifier } from "./PdfVerifier";

// Only controlled codes may leave this module. A downloader error may contain a signed URL.
export class PdfRepair {
  private static digest(bytes: Uint8Array) {
    const h=Components.classes["@mozilla.org/security/hash;1"].createInstance(Components.interfaces.nsICryptoHash);
    h.init(h.SHA256);h.update(bytes,bytes.length);
    return Array.from(h.finish(false) as string,c=>c.charCodeAt(0).toString(16).padStart(2,"0")).join("");
  }

  static annotationHash(attachment: any) {
    const rows = RepairAnnotations.capture(attachment);
    return rows.length ? this.digest(new TextEncoder().encode(JSON.stringify(rows))) : "";
  }

  static async attempt(parent: any, attachment: any, backupDir: string, guard: () => boolean,
      beforeDownload: () => Promise<void> = async () => {}, localFile?: string, options?: RepairOptions) {
    return AttachmentGuard.withItemLock(parent, () =>
      this.repairLocked(parent, attachment, backupDir, guard, beforeDownload, localFile, options));
  }

  // getFullText(itemID) reads the live attachment. Feed a separate buffer to
  // Zotero's document worker instead. Fail closed on incompatible host versions.
  private static async validate(bytes: Uint8Array, doi: string, title: string, annotations: any[]) {
    const result = await PdfVerifier.parsePages(bytes);
    const text = String(result?.text || "").trim();
    if (!Number.isSafeInteger(result?.totalPages) || result.totalPages < 1 ||
        result.extractedPages !== result.totalPages || text.length < 100)
      throw Error("review-pdf-repair-parse");
    if (!PdfVerifier.matchesRepair(text, doi, title)) throw Error("review-pdf-repair-identity");
    if (annotations.length) await RepairAnnotations.validate(bytes,result,annotations);
    return result.totalPages;
  }

  private static async repairLocked(parent: any, attachment: any, backupDir: string, guard: () => boolean,
      beforeDownload: () => Promise<void>, localFile?: string, options?: RepairOptions) {
    const url = String(attachment.getField("url") || "");
    const parentURL = String(parent.getField("url") || "");
    const doi = String(parent.getField("DOI") || "").trim();
    const title = String(parent.getField("title") || "").trim();
    const path = await attachment.getFilePathAsync();
    const annotationHash = options?.restore?.annotationHash || options?.expectedAnnotations;
    if (annotationHash && (!options?.onBackup || (!options.restore && !options.confirmAnnotations)))
      throw Error("review-pdf-repair-notes");
    const check = () => {
      const library = Zotero.Libraries.get(parent.libraryID);
      if (!guard() || !path || attachment.deleted || parent.deleted || attachment.parentItemID !== parent.id ||
          attachment.libraryID !== parent.libraryID || String(attachment.getField("url") || "") !== url ||
          String(parent.getField("url") || "") !== parentURL ||
          String(parent.getField("DOI") || "").trim() !== doi ||
          String(parent.getField("title") || "").trim() !== title)
        throw Error("waiting-pdf-repair-changed");
      if (Zotero.Sync?.Runner?.syncInProgress) throw Error("waiting-pdf-repair-sync");
      if (library?.editable !== true || library?.filesEditable !== true ||
          !attachment.isImportedAttachment?.() || !attachment.isPDFAttachment?.())
        throw Error("review-pdf-repair-protected");
      const readers = Zotero.Reader?._readers;
      if (!Array.isArray(readers) || readers.some((r: any) => r.itemID === attachment.id && !r._isTabClosed))
        throw Error("waiting-pdf-repair-open");
      if (typeof attachment.getAnnotations !== "function" || typeof attachment.getNotes !== "function" ||
          (!annotationHash && attachment.getAnnotations(true).length) || attachment.getNotes(true).length || attachment.getNote?.()?.trim())
        throw Error("review-pdf-repair-notes");
      if (annotationHash && this.annotationHash(attachment) !== annotationHash)
        throw Error("review-pdf-repair-annotations");
    };
    check();
    const annotations = annotationHash ? RepairAnnotations.capture(attachment) : [];
    if (!localFile && !options) {
      let parsed: any;
      try { parsed = Services.io.newURI(url); } catch (_) { throw Error("review-pdf-repair-url"); }
      if (parsed.scheme !== "https" || !parsed.host || parsed.userPass) throw Error("review-pdf-repair-url");
    }
    if (!options?.restore && !doi && !title) throw Error("review-pdf-repair-identity");
    if (typeof Zotero.PDFWorker?._enqueue !== "function" || typeof Zotero.PDFWorker?._query !== "function")
      throw Error("review-pdf-repair-worker");
    const maxBytes = 64 * 1024 * 1024;
    const old = await IOUtils.read(path, { maxBytes: maxBytes + 1 });
    if (options?.expectedDigest && this.digest(old)!==options.expectedDigest) throw Error("waiting-pdf-repair-changed");
    const decode = new TextDecoder("latin1");
    if (old.length < 1024 || old.length > maxBytes || !decode.decode(old.subarray(0, 1024)).includes("%PDF-"))
      throw Error("review-pdf-repair-prefix");
    if (!options?.restore && decode.decode(old.subarray(-65536)).includes("%%EOF")) throw Error("waiting-pdf-repair-changed");
    const same = (a: Uint8Array, b: Uint8Array) =>
      a.length === b.length && !a.some((v, i) => b[i] !== v);
    const unchanged = async () => {
      if (await attachment.getFilePathAsync() !== path ||
          !same(old, await IOUtils.read(path, { maxBytes: old.length + 1 })))
        throw Error("waiting-pdf-repair-changed");
      check();
    };
    let directory: any;
    try {
      const verify = async (candidate: string) => {
        check();
        const bytes = await IOUtils.read(candidate, {maxBytes: maxBytes + 1});
        if (bytes.length > maxBytes) throw Error("review-pdf-repair-file");
        if (!PdfVerifier.hasMarkers(bytes))
          throw Error(localFile ? "review-pdf-repair-file" : "waiting-pdf-repair-incomplete");
        if (bytes.length <= old.length || !same(old, bytes.subarray(0, old.length)))
          throw Error("review-pdf-repair-version");
        return {bytes, pages:await this.validate(bytes, doi, title, annotations)};
      };
      let replacement: Uint8Array, pages = 0, source = "local";
      if (options?.restore) {
        const r = options.restore;
        if (!/^[A-Z0-9]+-[a-zA-Z0-9]+\.pdf$/.test(r.file) || !r.file.startsWith(attachment.key+"-"))
          throw Error("review-pdf-repair-backup");
        replacement = await IOUtils.read(PathUtils.join(backupDir,r.file),{maxBytes:maxBytes+1});
        if (!replacement.length || replacement.length>maxBytes || this.digest(old)!==r.newHash ||
            this.digest(replacement)!==r.oldHash) throw Error("review-pdf-repair-concurrent");
        source="restore";
      } else if (localFile) {
        ({bytes:replacement,pages}=await verify(localFile));
      } else {
        directory = await Zotero.Attachments.createTemporaryStorageDirectory();
        let last = "review-pdf-repair-url", success = false, started = false;
        const sources = options?.submittedAt || options?.pollOnly ? ["jlss"] : options ? ["original","zotero","oa","jlss"] : ["original"];
        for (source of sources) {
          check();
          if (source==="original" && options && !PdfSources.secure(url)) continue;
          const file = directory.clone();
          file.append(source+".pdf");
          if (!started) { await beforeDownload(); started=true; check(); }
          try {
            if (source==="original")
              await AttachmentGuard.download(url,file.path,check);
            else if (source==="jlss") {
              if (!await PdfSources.jlss(parent,file.path,check,options!)) continue;
            } else if (!await PdfSources.native(parent,file.path,source==="oa"?["oa"]:["doi","url"],check)) continue;
            check();
            ({bytes:replacement,pages}=await verify(file.path));
            success=true;
            break;
          } catch (e: any) {
            check();
            if (e?.message?.match(/^(review|waiting)-pdf-repair-[a-z]+$/)) last=e.message;
            else if ([401,403,404,410].includes(e?.status)) last="review-pdf-repair-access";
            else if (source==="original" || source==="jlss" || last==="review-pdf-repair-url") last="waiting-pdf-repair-network";
          }
        }
        if (!success) throw Error(last);
      }
      if (annotationHash && !options?.restore) {
        await unchanged();
        const pageNumbers = [...new Set<number>(annotations.flatMap((a:any) =>
          a.next ? [a.index+1,a.index+2] : [a.index+1]))].sort((a,b)=>a-b);
        const review = {title,key:attachment.key,source,pages,count:annotations.length,pageNumbers,
          quotes:annotations.filter((a:any)=>a.quote.trim()).length};
        if (options?.confirmAnnotations?.(review) !== true) throw Error("review-pdf-repair-declined");
      }
      await unchanged();
      await IOUtils.makeDirectory(backupDir, { ignoreExisting: true, permissions: 0o700 });
      const unique = Zotero.Utilities.randomString(12);
      const backup = PathUtils.join(backupDir, attachment.key + "-" + unique + ".pdf");
      await IOUtils.write(backup, old, { mode: "create", flush: true });
      if (!same(old, await IOUtils.read(backup, { maxBytes: old.length + 1 })))
        throw Error("review-pdf-repair-backup");
      await unchanged();
      if (options?.onBackup) {
        await options.onBackup({file:attachment.key+"-"+unique+".pdf",source,pages,damaged:!PdfVerifier.hasMarkers(old),
          annotationHash,annotationCount:annotations.length,oldHash:this.digest(old),newHash:this.digest(replacement),size:old.length});
        await unchanged();
      }
      // Commit only verified bytes. Never roll back over a later user edit.
      await IOUtils.write(path, replacement, { tmpPath: path + ".lf-repair-" + unique, flush: true });
      if (!same(replacement, await IOUtils.read(path, { maxBytes: replacement.length + 1 })))
        throw Error("review-pdf-repair-concurrent");
      if (annotationHash && this.annotationHash(attachment) !== annotationHash)
        throw Error("review-pdf-repair-annotations");
      // Workflow rechecks the index before reading, including after an indexing error.
      if (!options?.restore && await attachment.getFilePathAsync() === path && guard()) {
        try { await Zotero.Fulltext.indexPDF(path, attachment.id, true); } catch (_) {}
      }
      return { backup, pages, source, annotationCount:annotations.length };
    } finally {
      if (directory) try { await IOUtils.remove(directory.path, { recursive: true, ignoreAbsent: true }); } catch (_) {}
    }
  }
}

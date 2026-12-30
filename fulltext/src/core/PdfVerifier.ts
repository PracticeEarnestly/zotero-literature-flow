import type { QueueEntry } from "./QueueStore";

export type VerificationStatus = "verified" | "inconclusive" | "review" | "manual";

export type VerificationResult = {
  status: VerificationStatus;
  reason: string;
  titleCoverage?: number;
};

const STOPWORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "into", "using", "use", "via",
  "study", "analysis", "based", "among", "between", "through", "effects", "effect", "role",
  "novel", "new", "human", "patients", "patient", "disease", "diseases", "cells", "cell"
]);

export class PdfVerifier {
  // Empty or oversized files are not automatically classified as damaged.
  // A missing PDF header or EOF marker is a strong, bounded truncation signal,
  // not a complete structural validation.
  static async localIntegrity(path: string): Promise<"valid-marker" | "damaged" | "unknown"> {
    try {
      if (!path || !(await IOUtils.exists(path))) return "unknown";
      const stat = await IOUtils.stat(path);
      if (!Number.isSafeInteger(stat.size) || stat.size < 1 || stat.size > 64 * 1024 * 1024) return "unknown";
      const bytes = await IOUtils.read(path, { maxBytes: stat.size + 1 });
      if (bytes.length !== stat.size) return "unknown";
      return this.hasMarkers(bytes) ? "valid-marker" : "damaged";
    } catch (_) { return "unknown"; }
  }

  static hasMarkers(bytes: Uint8Array): boolean {
    const decoder = new TextDecoder("latin1");
    const head = decoder.decode(bytes.subarray(0, 1024));
    const tail = decoder.decode(bytes.subarray(-65536));
    return head.includes("%PDF-") && tail.includes("%%EOF");
  }

  // Replacing an existing file requires stronger evidence than classifying a new import.
  static matchesRepair(text: string, doi: string, title: string): boolean {
    if ((globalThis as any).lfSourceRisk?.(text)) return false;
    const front = text.slice(0, 14000).split(/\n\s*(?:references|bibliography|literature cited|参考文献)\s*\n/i, 1)[0];
    const target = doi.trim().replace(/^doi\s*:\s*/i, "").replace(/^https?:\/\/(dx\.)?doi\.org\//i, "").toLowerCase();
    if (target) {
      if (!/^10\.\d{4,9}\/\S+$/.test(target)) return false;
      const compact = front.toLowerCase().replace(/\s*\/\s*/g, "/").replace(/(10)\s*\.\s*(?=\d{4,9}\/)/g, "$1.");
      for (let i = compact.indexOf(target); i >= 0; i = compact.indexOf(target, i + 1)) {
        const tail = compact.slice(i + target.length);
        if (!/[a-z0-9._-]/.test(compact.charAt(i - 1)) && /^(?:$|\s|[.,;:!?)}\]]+(?:\s|$)|[<>"'])/.test(tail))
          return true;
      }
      return false;
    }
    const words = significantTokens(title);
    return words.length >= 5 && titleCoverage(title, front.slice(0, 4000)) >= 0.85;
  }

  static async verify(attachment: any, entry: QueueEntry): Promise<VerificationResult> {
    const path = await attachment.getFilePathAsync?.();
    await this.verifyStructure(path);

    const text = await this.extractText(attachment);
    return this.verifyText(text, entry);
  }

  static async parsePages(bytes: Uint8Array) {
    const worker = Zotero.PDFWorker;
    if (typeof worker?._enqueue !== "function" || typeof worker?._query !== "function")
      throw Error("review-pdf-repair-worker");
    try {
      const result = await worker._enqueue(() => {
        const buf = new Uint8Array(bytes).buffer;
        return worker._query("pdf.getFulltext", { buf, maxPages: null }, [buf]);
      });
      if (Number.isSafeInteger(result?.totalPages) && result.totalPages > 0 &&
          result.extractedPages === result.totalPages) return result;
    } catch (_) {}
    throw Error("review-pdf-repair-parse");
  }

  // Download gates run on temporary storage before the attachment is committed.
  static async verifyStructure(path: string): Promise<void> {
    if (!path || !(await IOUtils.exists(path))) throw Error("下载后未找到本地 PDF 文件。");
    const size = (await IOUtils.stat(path)).size;
    if (!Number.isSafeInteger(size) || size < 10000 || size > 64 * 1024 * 1024)
      throw Error("文件大小超出可核验范围（10,000 字节至 64 MiB），请人工检查。");
    const bytes = await IOUtils.read(path, {maxBytes: size + 1});
    if (bytes.length !== size || !this.hasMarkers(bytes)) throw Error("PDF 文件头或结束标记缺失，请重新下载。");
    try { await this.parsePages(bytes); }
    catch (_) { throw Error("Zotero 未能核验全部 PDF 页面，请手动检查。"); }
  }

  static verifyText(text: string, entry: QueueEntry): VerificationResult {
    if (!text.trim()) {
      return {
        status: "inconclusive",
        reason: "PDF 完整性通过，但未能提取可用于核验的文本（可能为扫描版或索引尚不可用）。"
      };
    }

    if ((globalThis as any).lfSourceRisk?.(text)) {
      return { status: "review", reason: "疑似摘要网页、撤回声明或补充材料，请核对正式主文。" };
    }
    // Ignore citations in the bibliography when deciding article identity.
    text = text.slice(0, 14000).split(/\n\s*(?:references|bibliography|literature cited|参考文献)\s*\n/i, 1)[0];
    const doi = normalizeDOI(entry.doi || (entry.queryType === "doi" ? entry.queryText : ""));
    if (doi) {
      const compact = text.toLowerCase().replace(/\s*([/.])\s*/g, "$1");
      const target = doi.toLowerCase().replace(/\s+/g, "");
      const pos = compact.indexOf(target);
      if (pos >= 0 && !/[a-z0-9_/-]/.test(compact.charAt(pos+target.length))) {
        return { status: "verified", reason: "PDF 正文中检测到与 Zotero 条目一致的 DOI。" };
      }
    }

    const coverage = titleCoverage(entry.title || "", text);
    if (coverage >= 0.62) {
      return {
        status: "verified",
        reason: `PDF 标题关键词与 Zotero 条目高度一致（覆盖率 ${(coverage * 100).toFixed(0)}%）。`,
        titleCoverage: coverage
      };
    }

    if (coverage >= 0.35) {
      return {
        status: "inconclusive",
        reason: `未检测到目标 DOI；标题关键词部分一致（覆盖率 ${(coverage * 100).toFixed(0)}%），建议抽查。`,
        titleCoverage: coverage
      };
    }

    return {
      status: "review",
      reason: `未检测到目标 DOI，且标题关键词匹配较低（覆盖率 ${(coverage * 100).toFixed(0)}%），建议人工核对。`,
      titleCoverage: coverage
    };
  }

  private static async extractText(attachment: any): Promise<string> {
    try {
      const fulltext: any = (Zotero as any).Fulltext || (Zotero as any).FullText;
      if (!fulltext?.indexItems || !fulltext?.getItemCacheFile) return "";
      await fulltext.indexItems([attachment.id], { ignoreErrors: true });
      const cache = fulltext.getItemCacheFile(attachment);
      const cachePath = cache?.path;
      if (!cachePath || !(await IOUtils.exists(cachePath))) return "";
      // The title and DOI normally occur early. Limiting the read keeps verification inexpensive.
      const bytes = await IOUtils.read(cachePath, { maxBytes: 120_000 });
      return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    }
    catch (_) {
      return "";
    }
  }
}

function normalizeDOI(value: string): string {
  return String(value || "")
    .trim()
    .replace(/^doi\s*:\s*/i, "")
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, "")
    .replace(/[\s\]\[(){}<>.,;:]+$/g, "")
    .toLowerCase();
}

function titleCoverage(title: string, text: string): number {
  const target = significantTokens(title);
  if (!target.length) return 0;
  const haystack = normalizeText(text.slice(0, 80_000));
  let matched = 0;
  for (const token of target) {
    if (haystack.includes(` ${token} `) || haystack.startsWith(`${token} `) || haystack.endsWith(` ${token}`)) {
      matched++;
    }
  }
  return matched / target.length;
}

function significantTokens(value: string): string[] {
  const tokens = normalizeText(value)
    .trim()
    .split(/\s+/)
    .filter(t => t.length >= 3 && !STOPWORDS.has(t));
  return Array.from(new Set(tokens)).slice(0, 24);
}

function normalizeText(value: string): string {
  return ` ${String(value || "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()} `;
}

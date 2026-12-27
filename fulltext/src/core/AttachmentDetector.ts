export function isMainPDF(attachment:any):boolean {
  return !!attachment && !attachment.deleted && attachment.attachmentLinkMode!==(Zotero.Attachments?.LINK_MODE_LINKED_URL ?? 3)
    && (attachment.isPDFAttachment?.() || String(attachment.attachmentContentType||"").toLowerCase()==="application/pdf")
    && !/(?:^|[^a-z0-9])(?:supplement(?:ary|al)?|supporting[ _-]+information|appendix|online[ _-]+resource)(?:[^a-z0-9]|$)/i.test(attachment.getField?.("title")||"");
}
export async function hasMainPDFRecord(item:any):Promise<boolean>{
  const ids=item.getAttachments?.()||[];
  return !!ids.length && (await Zotero.Items.getAsync(ids)).some(isMainPDF);
}
export async function localPDFAttachments(item: any): Promise<Array<{ attachment: any; path: string }>> {
  const attachmentIDs: number[] = item.getAttachments?.() || [];
  if (!attachmentIDs.length) return [];
  const rawAttachments = await Zotero.Items.getAsync(attachmentIDs as any);
  const attachments: any[] = Array.isArray(rawAttachments)
    ? rawAttachments
    : rawAttachments
      ? [rawAttachments]
      : [];
  const local: Array<{ attachment: any; path: string }> = [];
  for (const attachment of attachments) {
    if (!isMainPDF(attachment)) continue;
    try {
      const path = await attachment.getFilePathAsync?.();
      if (path && await IOUtils.exists(path)) local.push({ attachment, path });
    } catch (_) {
      // Missing/invalid file should be treated as missing full text.
    }
  }
  return local;
}

export async function hasUsablePDF(item: any): Promise<boolean> {
  return (await localPDFAttachments(item)).length > 0;
}

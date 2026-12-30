export function isMainPDF(attachment:any):boolean {
  const shared=(globalThis as any).lfAuxiliary;
  if(attachment && (shared?.({name:attachment.getField?.("title"),filename:attachment.attachmentFilename,url:attachment.getField?.("url")}) ||
      (globalThis as any).lfProtectedPDF?.(attachment))) return false;
  return !!attachment && !attachment.deleted && attachment.attachmentLinkMode!==(Zotero.Attachments?.LINK_MODE_LINKED_URL ?? 3)
    && (attachment.isPDFAttachment?.() || String(attachment.attachmentContentType||"").toLowerCase()==="application/pdf")
    && (!!shared || !/(?:^|[^a-z0-9])(?:si[_-]\d{3}|reporting[ _-]summary|additional[_ -]?file[_ -]?\d*|suppl?\d*|suppinfo\d*|supinfo\d*|mmc\d+|(?:mo)?esm\d+|supplement(?:ary|al)?|supporting[ _-]+(?:information|material)|peer[ _-]+review[ _-]+file|online[ _-]+resource|appendix)(?:[^a-z0-9]|$)|补充(?:材料|资料|信息|图|表|文件)|附录|同行评审/i.test(
      [attachment.attachmentFilename,attachment.getField?.("url"),attachment.getField?.("title")].join(" ")));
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

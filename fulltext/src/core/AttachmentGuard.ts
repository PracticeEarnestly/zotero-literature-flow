// Shared by the native and JLSS paths. It serializes FullTextFlow work only;
// other plugins are handled by fresh checks around the asynchronous download.
export class AttachmentGuard {
  private static locks = new Map<string, Promise<unknown>>();

  static async withItemLock<T>(item: any, operation: () => Promise<T>): Promise<T> {
    if (!item) return operation();
    const key = `${item.libraryID}:${item.key || item.id}`;
    const previous = this.locks.get(key) || Promise.resolve();
    const current = previous.catch(() => {}).then(operation);
    this.locks.set(key, current);
    try { return await current; }
    finally { if (this.locks.get(key) === current) this.locks.delete(key); }
  }

  // Zotero 10 follows Retry-After even with errorDelayMax=0 on landing
  // pages. Keep these requests local to our job and opt out of that loop.
  static async resolveFiles(resolvers: any[], path: string, check: (url?: string) => void) {
    const internal = Zotero.Utilities?.Internal;
    const seen = new Set<string>();
    const secure = (url: string) => {
      const u = Services.io.newURI(url);
      return u.scheme === "https" && u.host && !u.userPass;
    };
    const options = {
      enforceFileType: true, shouldDisplayCaptcha: false, noRetryOnThrottle: true, errorDelayMax: 0,
      onBeforeRequest: (url: string) => check(url), onRequestError: () => false
    };
    const direct = async (entry: any) => {
      check(entry.url);
      return Zotero.Attachments.downloadFirstAvailableFile([entry], path, options);
    };
    for (const resolver of resolvers) {
      check();
      let entries;
      try { entries = typeof resolver === "function" ? await resolver() : [resolver]; }
      catch { continue; }
      if (!Array.isArray(entries)) continue;
      for (const value of entries.slice(0,6)) {
        check();
        const {pageURL, ...entry} = typeof value === "string" ? {url:value} : value || {};
        if (entry.url && !seen.has(entry.url)) {
          seen.add(entry.url);
          const result = await direct(entry);
          if (result?.url) return result;
        }
        if (!pageURL || seen.has(pageURL)) continue;
        seen.add(pageURL);
        check(pageURL);
        try {
          if (!secure(pageURL)) continue;
          const req = await this.cancellable(check, receive => Zotero.HTTP.request("GET", pageURL, {
            responseType:"blob", noRetryOnThrottle:true, errorDelayMax:0, timeout:30000,
            cancellerReceiver:receive
          }));
          check();
          const finalURL = req.responseURL || pageURL;
          if (!secure(finalURL) || !req.response || req.response.size > 64*1024*1024) continue;
          seen.add(finalURL);
          const type = String(req.getResponseHeader("Content-Type") || "").toLowerCase();
          if (type.startsWith("application/pdf")) {
            await Zotero.File.putContentsAsync(path,req.response);
            check();
            return {url:finalURL};
          }
          if (!type.startsWith("text/html")) continue;
          const doc = await internal.blobToHTMLDocument(req.response,finalURL);
          check();
          const file = await internal.getFileFromDocument(doc);
          if (!file?.url || seen.has(file.url) || !secure(file.url)) continue;
          seen.add(file.url);
          const result = await direct({url:file.url,referrer:finalURL});
          if (result?.url) return result;
        } catch { check(); }
      }
    }
    check();
    return false;
  }

  static async cancellable(check: () => void, start: (receive:(fn:()=>void)=>void) => Promise<any>) {
    check();
    let cancel: (()=>void) | undefined, timer: ReturnType<typeof setTimeout> | undefined;
    const poll = () => {
      try { check(); }
      catch { cancel?.(); return; }
      timer = setTimeout(poll,500);
    };
    try {
      timer = setTimeout(poll,500);
      const response = await start(fn => { cancel=fn; });
      check();
      return response;
    } catch (e) { check(); throw e; }
    finally { if (timer!==undefined) clearTimeout(timer); }
  }

  static async download(url: string, path: string, check: () => void) {
    const options = {noRetryOnThrottle:true,errorDelayMax:0};
    if (typeof Zotero.HTTP?.download !== "function") {
      check();
      await Zotero.Attachments.downloadFile(url,path,options);
      check();
      return;
    }
    await this.cancellable(check, receive => Zotero.HTTP.download(url,path,{
      ...options,timeout:30000,cancellerReceiver:receive
    }));
  }

  static async sha256(path: string): Promise<string> {
    // Stream the file using the same XPCOM API used by Zotero's md5Async,
    // with SHA-256; do not load entire PDFs into JavaScript memory.
    const hash = Components.classes["@mozilla.org/security/hash;1"]
      .createInstance(Components.interfaces.nsICryptoHash);
    hash.init(hash.SHA256);
    const stream = Components.classes["@mozilla.org/network/file-input-stream;1"]
      .createInstance(Components.interfaces.nsIFileInputStream);
    try {
      stream.init(Zotero.File.pathToFile(path), -1, -1, Components.interfaces.nsIFileInputStream.CLOSE_ON_EOF);
      hash.updateFromStream(stream, -1);
      return Array.from(hash.finish(false) as string, char => char.charCodeAt(0).toString(16).padStart(2, "0")).join("");
    }
    finally { stream.close(); }
  }
}

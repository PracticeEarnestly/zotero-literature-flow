import { JLSS_BASE_URL } from "../config";
import type { ItemMetadata } from "./Metadata";
import { AuthManager } from "./AuthManager";

export type JLSSRecord = {
  taskTitle: string;
  taskCode: string;
  createTime: string;
  taskStatus: string;
  uuid: string;
  resourceUuid: string;
};

export class JLSSAuthRequiredError extends Error {
  constructor(message = "需要登录聚联。", public readonly transient = false) {
    super(message);
    this.name = "JLSSAuthRequiredError";
  }
}

export class JLSSClient {
  private static restoring: Promise<string> | null = null;
  private static rejected = new Map<string,number>();
  private static blocked(token: string) {
    return (this.rejected.get(token) || 0) > Date.now();
  }
  private static lastOK = 0;
  private static readonly expired = "聚联登录已失效。任务已保留，验证登录后继续。";

  static lastVerified() { return this.lastOK; }

  private static async request(path: string, body: unknown, token: string): Promise<any> {
    const response = await Zotero.HTTP.request("POST", `${JLSS_BASE_URL}${path}`, {
      body: JSON.stringify(body),
      headers: {
        Accept: "application/json, text/plain, */*",
        "Content-Type": "application/json",
        token
      },
      responseType: "text",
      successCodes: false,
      timeout: 60000
    });

    if (response.status === 401 || response.status === 403) throw new JLSSAuthRequiredError(this.expired);
    if (response.status < 200 || response.status >= 300) throw new Error("聚联暂时不可用 HTTP " + response.status);
    let data: any;
    try { data = JSON.parse(response.responseText); }
    catch (_) { throw new Error("聚联未返回有效数据，请稍后重试。"); }
    if ([401,403,501].includes(Number(data?.code))) throw new JLSSAuthRequiredError(this.expired);
    if (Number(data?.code) !== 200) {
      throw new Error(data?.msg || data?.mess || data?.message || "聚联请求未完成");
    }
    if (path === "/task/myHelpList" && !Array.isArray(data?.data?.dataList ?? data?.data?.list ?? data?.data?.records)) {
      throw new Error("聚联任务列表格式异常。");
    }
    this.lastOK = Date.now();
    return data;
  }

  // Verify a candidate with a read-only request, never by submitting a paper.
  static async verifyToken(value: string, save = false): Promise<boolean> {
    const token = AuthManager.normalizeToken(value);
    if (!token) throw new JLSSAuthRequiredError(this.expired);
    const previous = await AuthManager.token();
    await this.request("/task/myHelpList", {
      currentPage: 1, pageSize: 1, data: { taskStatus: "", startTime: "", endTime: "" }
    }, token);
    if (save && previous !== token) {
      if (await AuthManager.token() !== previous) throw new Error("登录状态已变化，请重新检测。");
      await AuthManager.setToken(token);
    }
    this.rejected.delete(token);
    return true;
  }

  private static async restore(invalid: string): Promise<string> {
    if (this.restoring) return this.restoring;
    this.restoring = (async()=>{
      const saved = await AuthManager.token();
      if (saved && saved !== invalid && !this.blocked(saved)) return saved;
      const candidate = await AuthManager.recoverTokenFromWebStorage();
      if (!candidate || candidate === invalid || this.blocked(candidate)) {
        throw new JLSSAuthRequiredError(this.expired);
      }
      try {
        await this.verifyToken(candidate, true);
        return candidate;
      } catch (e) {
        if (e instanceof JLSSAuthRequiredError) this.markRejected(candidate);
        // A web candidate was never used for a write. Retain the pending
        // submission even when the verification request itself timed out.
        if (e instanceof JLSSAuthRequiredError) throw e;
        throw new JLSSAuthRequiredError("聚联会话尚未验证，任务已保留，将自动复查。", true);
      }
    })();
    try { return await this.restoring; }
    finally { this.restoring = null; }
  }

  private static markRejected(token: string) {
    for (const [key,until] of this.rejected) if (until <= Date.now()) this.rejected.delete(key);
    this.rejected.set(token, Date.now() + 30 * 60_000);
    this.lastOK = 0;
  }

  private static async post(path: string, body: unknown): Promise<any> {
    const saved = await AuthManager.token();
    let token = saved;
    if (!saved || this.blocked(saved)) {
      token = await this.restore(saved);
    }
    try { return await this.request(path, body, token); }
    catch (e) {
      if (!(e instanceof JLSSAuthRequiredError)) throw e;
      this.markRejected(token);
      if (token !== saved) throw e;
      const replacement = await this.restore(token);
      try { return await this.request(path, body, replacement); }
      catch (retryError) {
        if (retryError instanceof JLSSAuthRequiredError) this.markRejected(replacement);
        throw retryError;
      }
    }
  }

  static async testConnection(): Promise<boolean> {
    await this.post("/task/myHelpList", {
      currentPage: 1, pageSize: 1, data: { taskStatus: "", startTime: "", endTime: "" }
    });
    return true;
  }

  static submit(metadata: ItemMetadata) {
    if (!metadata.queryText) throw new Error("条目缺少 DOI、PMID、标题和 URL。");
    return this.post("/search/trans", { content: metadata.queryText });
  }

  static async listAllTasks(maxPages = 20): Promise<JLSSRecord[]> {
    const all: JLSSRecord[] = [];
    const pageSize = 50;
    for (let page = 1; page <= maxPages; page++) {
      const response = await this.post("/task/myHelpList", {
        currentPage: page,
        pageSize,
        data: { taskStatus: "", startTime: "", endTime: "" }
      });
      const payload = response?.data || {};
      const rows = payload.dataList || payload.list || payload.records || [];
      if (!Array.isArray(rows)) throw new Error("聚联任务列表格式异常。");
      for (const row of rows) {
        all.push({
          taskTitle: String(row.taskTitle || ""),
          taskCode: String(row.taskCode || ""),
          createTime: String(row.createTime || ""),
          taskStatus: String(row.taskStatus ?? ""),
          uuid: String(row.uuid || ""),
          resourceUuid: String(row.resourceUuid || "")
        });
      }
      if (rows.length < pageSize) break;
    }
    return all;
  }

  static async getDownloadURL(record: JLSSRecord): Promise<string> {
    if (!record.resourceUuid || !record.uuid) throw new Error("聚联任务缺少下载参数。");
    const response = await this.post("/task/clickDownload", {
      resourceUuid: record.resourceUuid,
      uuid: record.uuid
    });
    const payload = response?.data || {};
    if (payload.code !== 0 || !payload.data) throw new Error(payload.msg || "聚联未返回 PDF 下载链接。");
    return String(payload.data);
  }
}

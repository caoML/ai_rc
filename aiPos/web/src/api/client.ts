import type { Filters } from "./types";

interface Options extends RequestInit {
  signal?: AbortSignal;
}

export async function api<T>(path: string, options: Options = {}): Promise<T> {
  const response = await fetch(path, {
    ...options,
    signal: options.signal ?? AbortSignal.timeout(100000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || `请求失败：HTTP ${response.status}`);
  return result as T;
}

/** 写接口统一带维护密钥，后端用 timingSafeEqual 校验 */
export async function writeApi<T>(path: string, body: unknown, token: string): Promise<T> {
  if (!token.trim()) throw new Error("请先填写启动终端显示的维护密钥 ADMIN_TOKEN。");
  return api<T>(path, {
    method: "POST",
    headers: { "content-type": "application/json", "x-admin-token": token.trim() },
    body: JSON.stringify(body),
  });
}

/** 筛选条件转查询串：status 和 includeUnknown 即使为空也要传，后端据此区分"不限"和"默认" */
export function buildQuery(
  filters: Filters,
  extra: { page?: number; pageSize?: number; ids?: string[] } = {},
): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (key === "status" || key === "includeUnknown" || value) params.set(key, String(value));
  }
  if (extra.ids) params.set("ids", extra.ids.join(","));
  if (extra.page) params.set("page", String(extra.page));
  if (extra.pageSize) params.set("pageSize", String(extra.pageSize));
  return params;
}

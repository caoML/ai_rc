import type { ProgressEvent } from "./types";

interface ApiOptions {
  method?: string;
  body?: unknown;
  form?: FormData;
}

function detailToMessage(detail: unknown, fallback: string): string {
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail.map((x) => (x as { msg?: string }).msg ?? String(x)).join("；");
  }
  return fallback;
}

export async function api<T>(path: string, { method = "GET", body, form }: ApiOptions = {}): Promise<T> {
  const opt: RequestInit = { method, headers: {} };
  if (form) {
    opt.body = form;
  } else if (body !== undefined) {
    opt.headers = { "Content-Type": "application/json" };
    opt.body = JSON.stringify(body);
  }
  const res = await fetch(path, opt);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(detailToMessage((data as { detail?: unknown }).detail, res.statusText));
  return data as T;
}

interface StreamOptions<T> {
  method?: string;
  body?: unknown;
  onEvent?: (ev: ProgressEvent<T>) => void;
}

/**
 * 读取 SSE 流，逐条回调进度事件，返回最后一条 done 事件。
 * 后端在响应开始后无法再走异常处理器，错误以 stage=error 事件回传，这里转成异常抛出。
 */
export async function apiStream<T>(
  path: string,
  { method = "POST", body, onEvent }: StreamOptions<T> = {},
): Promise<ProgressEvent<T>> {
  const res = await fetch(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(detailToMessage((data as { detail?: unknown }).detail, res.statusText));
  }
  if (!res.body) throw new Error("当前浏览器不支持流式响应");

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let done: ProgressEvent<T> | null = null;

  for (;;) {
    const { value, done: finished } = await reader.read();
    if (finished) break;
    buf += decoder.decode(value, { stream: true });
    const parts = buf.split("\n\n");
    buf = parts.pop() ?? "";
    for (const part of parts) {
      const line = part.split("\n").find((l) => l.startsWith("data:"));
      if (!line) continue;
      const ev = JSON.parse(line.slice(5).trim()) as ProgressEvent<T>;
      if (ev.stage === "error") throw new Error(ev.message ?? "服务异常");
      onEvent?.(ev);
      if (ev.stage === "done") done = ev;
    }
  }
  if (!done) throw new Error("连接意外中断，请重试");
  return done;
}

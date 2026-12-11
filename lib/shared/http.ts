export class HttpRequestError extends Error {
  constructor(public code: "timeout" | "cancelled" | "too-large" | "network" | "read" | "http", message: string) {
    super(message);
  }
}

/** Owns the entire fetch + response body lifetime, including every exit path. */
export async function fetchText(url: string, init: RequestInit, options: {
  signal?: AbortSignal;
  timeoutMs: number;
  maxBytes: number;
  requireOk?: boolean;
}) {
  const controller = new AbortController();
  let timedOut = false, reading = false;
  const cancel = () => controller.abort();
  options.signal?.addEventListener("abort", cancel, { once: true });
  if (options.signal?.aborted) cancel();
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, options.timeoutMs);
  const started = performance.now();
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const ttfbMs = Math.round(performance.now() - started);
    if (options.requireOk && !response.ok) {
      controller.abort();
      throw new HttpRequestError("http", `目标接口返回 ${response.status} ${response.statusText}`.trim());
    }
    reading = true;
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (response.body) {
      reader = response.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > options.maxBytes) {
          controller.abort();
          throw new HttpRequestError("too-large", `响应体超过大小上限（${options.maxBytes / 1024 / 1024}MB）`);
        }
        chunks.push(value);
      }
    }
    if (controller.signal.aborted) throw new Error("aborted");
    return { response, body: Buffer.concat(chunks).toString("utf-8"), size, ttfbMs, timeMs: Math.round(performance.now() - started) };
  } catch (error) {
    if (error instanceof HttpRequestError) throw error;
    if (timedOut) throw new HttpRequestError("timeout", `请求超时（>${options.timeoutMs / 1000}s）`);
    if (options.signal?.aborted) throw new HttpRequestError("cancelled", "请求已取消");
    throw new HttpRequestError(reading ? "read" : "network", reading ? "读取目标响应失败，连接可能已中断" : "请求目标地址失败");
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", cancel);
    if (reader) {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
}

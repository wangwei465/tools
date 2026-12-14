import { NextResponse } from "next/server";
import { getTimeoutMs, getTokenConfig } from "@/lib/db";
import { fetchText, HttpRequestError } from "@/lib/shared/http";
import { parseJsonText, stringifyJson } from "@/lib/shared/json";

/**
 * 接口代理：由服务端 GET 请求目标地址并回传响应，供"填 URL 直接比对"使用。
 *
 * 为什么走服务端代理：
 * - 规避浏览器 CORS 限制；
 * - 统一令牌只在服务端注入，不暴露到前端网络面板 / 前端内存。
 *
 * 请求体：{ url: string, headers?: Record<string,string> }
 * 响应：
 *   成功 → { ok: true, status, body }        （body 为解析后的 JSON）
 *   失败 → { ok: false, error }               （非 2xx / 超时 / 超限 / 非 JSON / 参数错误）
 */

/** 响应体大小上限（字节）。超大 JSON 会拖垮编辑器，超限直接判失败。 */
const MAX_BYTES = 5 * 1024 * 1024;

interface ProxyRequestBody {
  url?: string;
  headers?: Record<string, string>;
}

export async function POST(request: Request) {
  // 1. 解析并校验入参
  let payload: ProxyRequestBody;
  try {
    payload = (await request.json()) as ProxyRequestBody;
  } catch {
    return NextResponse.json({ ok: false, error: "请求体不是合法 JSON" }, { status: 400 });
  }

  const url = payload.url?.trim();
  if (!url) {
    return NextResponse.json({ ok: false, error: "缺少请求地址" }, { status: 400 });
  }
  if (!/^https?:\/\//i.test(url)) {
    return NextResponse.json(
      { ok: false, error: "请求地址必须以 http:// 或 https:// 开头" },
      { status: 400 }
    );
  }

  // 2. 合并 Header：统一令牌 + 单侧普通 Header，同名时单侧覆盖全局。
  //    令牌只在此处（服务端）注入，前端从不接触令牌值。
  const headers = mergeHeaders(payload.headers ?? {});

  // 3. 发起请求（带超时）
  //    每次请求实时读取超时配置（DB > 环境变量 > 默认 30 分钟），前端修改后无需重启。
  const timeoutMs = getTimeoutMs();
  let result: Awaited<ReturnType<typeof fetchText>>;
  try {
    result = await fetchText(url, {
      method: "GET",
      headers,
      redirect: "follow",
    }, { signal: request.signal, timeoutMs, maxBytes: MAX_BYTES, requireOk: true });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof HttpRequestError && err.code === "timeout" ? `请求超时（>${formatTimeout(timeoutMs)}）` : err instanceof Error ? err.message : "请求目标地址失败" },
      { status: 502 }
    );
  }
  const { response: upstream, body: text, timeMs, ttfbMs } = result;

  // 6. 校验响应为合法 JSON：失败则不回填、不写历史
  let body: unknown;
  try {
    body = parseJsonText(text);
  } catch {
    return NextResponse.json({ ok: false, error: "接口响应不是合法 JSON" }, { status: 422 });
  }

  // 7. 成功：直接返回 body，不自动写历史（由用户点"保存"显式命名后再写）
  // body retains the existing object protocol; bodyText lets the client avoid native re-parsing.
  return new Response(stringifyJson({ ok: true, status: upstream.status, body, bodyText: stringifyJson(body, 2), timeMs, ttfbMs }), { headers: { "content-type": "application/json; charset=utf-8" } });
}

/** 将超时毫秒数格式化为便于阅读的时长文案（整分钟显示分钟，否则显示秒）。 */
function formatTimeout(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return seconds % 60 === 0 ? `${seconds / 60} 分钟` : `${seconds}s`;
}

/**
 * 合并请求 Header：先注入统一令牌，再叠加单侧普通 Header。
 * 同名时单侧覆盖全局（局部优先）——大小写不敏感地比较 Header 名。
 * 令牌值仅在此读取并注入，绝不返回给前端。
 */
function mergeHeaders(sideHeaders: Record<string, string>): Record<string, string> {
  const merged: Record<string, string> = {};

  // 统一令牌（token 为空则不注入）
  const cfg = getTokenConfig();
  if (cfg.token.trim()) {
    const headerName = cfg.headerName.trim() || "Authorization";
    const value = cfg.prefix.trim() ? `${cfg.prefix.trim()} ${cfg.token}` : cfg.token;
    merged[headerName] = value;
  }

  // 单侧普通 Header 覆盖：若与令牌 Header 同名（忽略大小写），删除令牌项后写入单侧值
  for (const [rawKey, rawValue] of Object.entries(sideHeaders)) {
    const key = rawKey.trim();
    if (!key) continue;
    const dup = Object.keys(merged).find((k) => k.toLowerCase() === key.toLowerCase());
    if (dup) delete merged[dup];
    merged[key] = rawValue;
  }

  return merged;
}

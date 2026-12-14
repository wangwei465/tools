import { getDb } from "./client";

export interface TokenConfig {
  headerName: string;
  prefix: string;
  token: string;
}

/* ─── Token 配置 ──────────────────────────────────────────── */

const TOKEN_CONFIG_KEY = "global_token_config";

const DEFAULT_TOKEN_CONFIG: TokenConfig = {
  headerName: "Authorization",
  prefix: "Bearer",
  token: "",
};

export function getTokenConfig(): TokenConfig {
  const row = getDb()
    .prepare("SELECT value FROM app_settings WHERE key = ?")
    .get(TOKEN_CONFIG_KEY) as { value: string } | undefined;

  if (!row) return { ...DEFAULT_TOKEN_CONFIG };
  try {
    const parsed = JSON.parse(row.value) as Partial<TokenConfig>;
    return {
      headerName: parsed.headerName ?? DEFAULT_TOKEN_CONFIG.headerName,
      prefix: parsed.prefix ?? "",
      token: parsed.token ?? "",
    };
  } catch {
    return { ...DEFAULT_TOKEN_CONFIG };
  }
}

export function setTokenConfig(cfg: TokenConfig): void {
  const value = JSON.stringify({
    headerName: cfg.headerName?.trim() || DEFAULT_TOKEN_CONFIG.headerName,
    prefix: cfg.prefix ?? "",
    token: cfg.token ?? "",
  });
  getDb()
    .prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .run(TOKEN_CONFIG_KEY, value, new Date().toISOString());
}

/* ─── 超时配置 ────────────────────────────────────────────── */

const TIMEOUT_CONFIG_KEY = "proxy_timeout_ms";

/** 默认请求超时（毫秒）：30 分钟。 */
const DEFAULT_TIMEOUT_MS = 30 * 60 * 1000;

/**
 * DB 无值时的回退默认：优先读环境变量 PROXY_TIMEOUT_MS（毫秒），
 * 非法或未设置时回退到 30 分钟。兼容前端配置落地前的旧部署方式。
 */
function fallbackTimeoutMs(): number {
  const raw = process.env.PROXY_TIMEOUT_MS;
  if (raw && raw.trim() !== "") {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return DEFAULT_TIMEOUT_MS;
}

/**
 * 读取请求超时（毫秒）。
 * 优先级：DB 配置 > 环境变量 PROXY_TIMEOUT_MS > 默认 30 分钟。
 * 每次请求调用即可拿到最新值，前端修改后无需重启服务。
 */
export function getTimeoutMs(): number {
  const row = getDb()
    .prepare("SELECT value FROM app_settings WHERE key = ?")
    .get(TIMEOUT_CONFIG_KEY) as { value: string } | undefined;

  if (!row) return fallbackTimeoutMs();
  const parsed = Number(row.value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallbackTimeoutMs();
}

/**
 * 保存请求超时（毫秒）。调用方需保证 ms 为正数（API 层已校验）。
 */
export function setTimeoutMs(ms: number): void {
  getDb()
    .prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .run(TIMEOUT_CONFIG_KEY, String(Math.round(ms)), new Date().toISOString());
}

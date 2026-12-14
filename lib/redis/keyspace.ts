/**
 * 键空间遍历：一律 SCAN 游标分页，禁用 KEYS（生产阻塞主线程）。
 *
 * 游标由前端持有并逐页回传，服务端无状态：
 * - 单机 / 哨兵：cursor 即 Redis 游标；nextCursor 为空串表示全库遍历结束。
 * - 集群：键分散在各主节点，复合游标 `"<节点索引>:<节点游标>"`，自动跨节点连续扫描，
 *   所有主节点游标归 0 才算结束。
 *
 * 为什么在服务端循环推进 SCAN：
 * Redis 单次 SCAN 仅抽检约 COUNT 个槽位后再做 MATCH 过滤，大库下模糊搜索单次 SCAN 往往
 * 命中 0 条。因此在单次请求内持续推进游标，直到凑满目标条数（默认 1000）、扫完全库，
 * 或触达耗时/轮次护栏后返回断点游标供前端「继续扫描」。
 */
import { isCluster, type RedisClient } from "./pool";
import type { KeyInfo, RedisKeyType, ScanResult } from "./types";

/** 默认每页返回的目标键数。 */
export const DEFAULT_PAGE_SIZE = 1000;

/** 单轮 SCAN 的 COUNT 提示值（兼顾扫描吞吐与单次命令不阻塞主线程）。 */
export const SCAN_STEP_COUNT = 1000;

/** 单次请求扫描时间护栏（毫秒），防止千万级大库把接口拖超时。 */
export const SCAN_MAX_DURATION_MS = 5000;

/** 单次请求最大 SCAN 轮次护栏。 */
export const SCAN_MAX_ROUNDS = 2000;

export interface ScanOptions {
  /** 精确匹配模式：直接按完整键名 O(1) 查询，不包裹通配符也不扫描无关键。 */
  exact?: boolean;
  maxDurationMs?: number;
  maxRounds?: number;
  stepCount?: number;
}

/**
 * 规范化 MATCH 匹配模式：
 * - 空串 → `*`（全库浏览）
 * - 含 glob 通配符（`*`、`?`、`[`、`]`）→ 原样透传（如 `user:*`）
 * - 普通关键词 → 自动包裹 `*关键词*` 实现全库模糊查找
 */
export function normalizeMatchPattern(input: string, exact = false): string {
  const trimmed = input.trim();
  if (!trimmed) return "*";
  if (exact) return trimmed;
  return /[*?[\]]/.test(trimmed) ? trimmed : `*${trimmed}*`;
}

/** 精确键名 O(1) 查找：直接查 TYPE 与 TTL，不存在返回空列表。 */
async function lookupExactKey(client: RedisClient, key: string): Promise<ScanResult> {
  const type = (await client.call("TYPE", key)) as RedisKeyType;
  if (type === "none") {
    return { keys: [], nextCursor: "" };
  }
  const ttl = Number(await client.call("TTL", key));
  return {
    keys: [{ key, type, ttl }],
    nextCursor: "",
  };
}

/** SCAN 分页遍历键空间。cursorIn 为空串表示从头开始。 */
export async function scanKeys(
  client: RedisClient,
  match: string,
  cursorIn: string,
  count = DEFAULT_PAGE_SIZE,
  options: ScanOptions = {}
): Promise<ScanResult> {
  const trimmed = match.trim();
  if (options.exact && trimmed) {
    return lookupExactKey(client, trimmed);
  }

  const pattern = normalizeMatchPattern(trimmed, false);
  const limit = Math.max(1, count);
  const stepCount = options.stepCount ?? SCAN_STEP_COUNT;
  const maxDurationMs = options.maxDurationMs ?? SCAN_MAX_DURATION_MS;
  const maxRounds = options.maxRounds ?? SCAN_MAX_ROUNDS;

  if (isCluster(client)) {
    return scanCluster(client, pattern, cursorIn, limit, stepCount, maxDurationMs, maxRounds);
  }

  let cur = cursorIn || "0";
  const seen = new Set<string>();
  const collected: string[] = [];
  let rounds = 0;
  let nextCursor = "";
  const started = Date.now();

  while (collected.length < limit) {
    if (rounds > 0 && (rounds >= maxRounds || Date.now() - started >= maxDurationMs)) {
      nextCursor = cur === "0" ? "" : cur;
      break;
    }
    rounds += 1;
    const step =
      pattern === "*"
        ? Math.min(stepCount, Math.max(limit - collected.length, 100))
        : stepCount;

    const [next, batch] = (await client.scan(cur, "MATCH", pattern, "COUNT", step)) as [
      string,
      string[]
    ];
    for (const k of batch) {
      if (!seen.has(k)) {
        seen.add(k);
        collected.push(k);
      }
    }

    if (next === "0") {
      nextCursor = "";
      break;
    }
    cur = next;
    nextCursor = cur;
  }

  return { keys: await enrich(client, collected), nextCursor };
}

/** 集群跨主节点连续 SCAN，复合游标 `idx:cursor`。 */
async function scanCluster(
  client: RedisClient,
  pattern: string,
  cursorIn: string,
  limit: number,
  stepCount: number,
  maxDurationMs: number,
  maxRounds: number
): Promise<ScanResult> {
  const masters = (client as unknown as { nodes: (r: "master") => RedisClient[] }).nodes("master");
  let idx = 0;
  let cur = "0";
  if (cursorIn) {
    const sep = cursorIn.indexOf(":");
    idx = Number(cursorIn.slice(0, sep)) || 0;
    cur = cursorIn.slice(sep + 1) || "0";
  }
  if (idx >= masters.length) return { keys: [], nextCursor: "" };

  const seen = new Set<string>();
  const perMaster = new Map<number, string[]>();
  let totalCollected = 0;
  let rounds = 0;
  let nextCursor = "";
  const started = Date.now();

  while (idx < masters.length && totalCollected < limit) {
    if (rounds > 0 && (rounds >= maxRounds || Date.now() - started >= maxDurationMs)) {
      nextCursor = `${idx}:${cur}`;
      break;
    }
    rounds += 1;
    const step =
      pattern === "*"
        ? Math.min(stepCount, Math.max(limit - totalCollected, 100))
        : stepCount;

    const [next, batch] = (await masters[idx].scan(cur, "MATCH", pattern, "COUNT", step)) as [
      string,
      string[]
    ];

    if (batch.length > 0) {
      let bucket = perMaster.get(idx);
      if (!bucket) {
        bucket = [];
        perMaster.set(idx, bucket);
      }
      for (const k of batch) {
        if (!seen.has(k)) {
          seen.add(k);
          bucket.push(k);
          totalCollected += 1;
        }
      }
    }

    if (next === "0") {
      idx += 1;
      cur = "0";
      nextCursor = idx >= masters.length ? "" : `${idx}:0`;
    } else {
      cur = next;
      nextCursor = `${idx}:${cur}`;
    }
  }

  const enrichedBatches = await Promise.all(
    [...perMaster.entries()].map(([mIdx, ks]) => enrich(masters[mIdx], ks))
  );
  return { keys: enrichedBatches.flat(), nextCursor };
}

/** 为每个 key 补充类型与 TTL：通过单次 pipeline 批量打包，消除 2N 网络往返。 */
async function enrich(node: RedisClient, keys: string[]): Promise<KeyInfo[]> {
  if (keys.length === 0) return [];

  if (!isCluster(node)) {
    const pipe = node.pipeline();
    for (const key of keys) {
      pipe.type(key);
      pipe.ttl(key);
    }
    const replies = await pipe.exec();
    if (replies) {
      return keys.map((key, i) => {
        const [typeErr, typeVal] = replies[i * 2] ?? [null, "none"];
        const [ttlErr, ttlVal] = replies[i * 2 + 1] ?? [null, -2];
        return {
          key,
          type: (typeErr ? "none" : String(typeVal ?? "none")) as RedisKeyType,
          ttl: ttlErr ? -2 : Number(ttlVal ?? -2),
        };
      });
    }
  }

  return Promise.all(
    keys.map(async (key) => {
      const [type, ttl] = await Promise.all([
        node.call("TYPE", key),
        node.call("TTL", key),
      ]);
      return {
        key,
        type: type as RedisKeyType,
        ttl: Number(ttl),
      };
    })
  );
}

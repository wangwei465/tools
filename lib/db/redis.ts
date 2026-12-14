import {
  REDIS_MASKED_SECRET,
  type RedisConnection,
  type RedisConnectionInput,
  type RedisEnv,
  type RedisMode,
  type RedisConnType,
  type RedisNode,
} from "@/lib/redis/types";
import { getDb } from "./client";

function safeParseNodes(json: string): RedisNode[] {
  try {
    const parsed = JSON.parse(json);
    if (Array.isArray(parsed)) {
      return parsed
        .filter((n) => n && typeof n === "object")
        .map((n) => ({ host: String(n.host ?? ""), port: Number(n.port ?? 0) }));
    }
  } catch {
    /* 落空返回空数组 */
  }
  return [];
}

function mapRedisConn(r: Record<string, unknown>): RedisConnection {
  return {
    id: Number(r.id),
    name: r.name as string,
    type: r.type as RedisConnType,
    nodes: safeParseNodes(r.nodes_json as string),
    masterName: (r.master_name as string) ?? "",
    password: (r.password as string) ?? "",
    db: Number(r.db),
    env: r.env as RedisEnv,
    mode: r.mode as RedisMode,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  };
}

/** 凭证脱敏：非空密码替换为占位符，与 datastore_connections 对齐。 */
export function maskRedisConn(conn: RedisConnection): RedisConnection {
  return {
    ...conn,
    password: conn.password ? REDIS_MASKED_SECRET : "",
  };
}

/** 全部连接配置（密码已脱敏，供前端展示）。 */
export function listRedisConnections(): RedisConnection[] {
  const rows = getDb()
    .prepare(
      `SELECT id, name, type, nodes_json, master_name, password, db, env, mode, created_at, updated_at
       FROM redis_connections ORDER BY id`
    )
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => maskRedisConn(mapRedisConn(r)));
}

/** 按 id 读取单个连接（含明文密码，仅服务端建连使用）。 */
export function getRedisConnection(id: number): RedisConnection | null {
  const r = getDb()
    .prepare(
      `SELECT id, name, type, nodes_json, master_name, password, db, env, mode, created_at, updated_at
       FROM redis_connections WHERE id = ?`
    )
    .get(id) as Record<string, unknown> | undefined;
  return r ? mapRedisConn(r) : null;
}

/** 生产环境默认只读；其余默认读写。 */
function defaultMode(env: RedisEnv, mode?: RedisMode): RedisMode {
  if (mode) return mode;
  return env === "prod" ? "readonly" : "rw";
}

/** 新建连接（返回值密码已脱敏）。 */
export function createRedisConnection(input: RedisConnectionInput): RedisConnection {
  const name = input.name.trim();
  if (!name) throw new Error("连接名称不能为空");
  if (!input.nodes || input.nodes.length === 0) throw new Error("至少需要一个节点");

  const password = input.password === REDIS_MASKED_SECRET ? "" : input.password ?? "";
  const now = new Date().toISOString();
  const info = getDb()
    .prepare(
      `INSERT INTO redis_connections
         (name, type, nodes_json, master_name, password, db, env, mode, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      name,
      input.type,
      JSON.stringify(input.nodes),
      input.masterName ?? "",
      password,
      input.db ?? 0,
      input.env,
      defaultMode(input.env, input.mode),
      now,
      now
    );
  return maskRedisConn(getRedisConnection(Number(info.lastInsertRowid))!);
}

/** 编辑连接（入参密码为脱敏占位符时沿用旧密码；返回值密码已脱敏）。 */
export function updateRedisConnection(id: number, input: RedisConnectionInput): RedisConnection {
  const current = getRedisConnection(id);
  if (!current) throw new Error("连接不存在");

  const name = input.name.trim();
  if (!name) throw new Error("连接名称不能为空");
  if (!input.nodes || input.nodes.length === 0) throw new Error("至少需要一个节点");

  const password =
    input.password === REDIS_MASKED_SECRET ? current.password : input.password ?? "";

  getDb()
    .prepare(
      `UPDATE redis_connections
       SET name = ?, type = ?, nodes_json = ?, master_name = ?, password = ?, db = ?, env = ?, mode = ?, updated_at = ?
       WHERE id = ?`
    )
    .run(
      name,
      input.type,
      JSON.stringify(input.nodes),
      input.masterName ?? "",
      password,
      input.db ?? 0,
      input.env,
      input.mode ?? current.mode,
      new Date().toISOString(),
      id
    );
  return maskRedisConn(getRedisConnection(id)!);
}

/** 删除连接。 */
export function deleteRedisConnection(id: number): void {
  getDb().prepare("DELETE FROM redis_connections WHERE id = ?").run(id);
}

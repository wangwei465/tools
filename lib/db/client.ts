import Database from "better-sqlite3";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";

let db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (db) return db;
  const globalForDb = globalThis as unknown as { __appDb?: Database.Database };
  if (globalForDb.__appDb) {
    db = globalForDb.__appDb;
    return db;
  }

  const dataDir = process.env.TOOLS_DATA_DIR
    ? path.resolve(process.env.TOOLS_DATA_DIR)
    : path.join(process.cwd(), "data");
  if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true });

  const instance = new Database(path.join(dataDir, "app.db"));
  instance.pragma("journal_mode = WAL");
  migrate(instance);

  db = instance;
  globalForDb.__appDb = instance;
  return db;
}

/**
 * 数据库迁移。
 * v0/v1：request_records 唯一键为 (url, method)
 * v2：唯一键改为 (url, method, name)，支持同 URL 多个命名记录。
 *
 * 纯新增表（redis_connections / datastore_connections 等）与索引走上方的
 * `CREATE TABLE/INDEX IF NOT EXISTS` 块即可，对新库与老库都幂等，无需版本步进；
 * user_version 只用于需要重建或改写既有表的破坏性迁移。
 */
function migrate(instance: Database.Database): void {
  instance.exec(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key        TEXT PRIMARY KEY,
      value      TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS request_records (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      name         TEXT NOT NULL DEFAULT '',
      url          TEXT NOT NULL,
      method       TEXT NOT NULL DEFAULT 'GET',
      headers_json TEXT NOT NULL DEFAULT '{}',
      use_count    INTEGER NOT NULL DEFAULT 1,
      last_used_at TEXT NOT NULL,
      created_at   TEXT NOT NULL
    );

    -- 接口调试·集合（api-collections ②）：节点树（邻接表）与请求历史
    CREATE TABLE IF NOT EXISTS api_nodes (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      parent_id   INTEGER,                     -- 邻接表父指针（NULL=根级）；级联删除由应用层递归实现
      type        TEXT NOT NULL,               -- 'folder' | 'request'
      name        TEXT NOT NULL,
      sort_order  INTEGER NOT NULL DEFAULT 0,
      definition  TEXT NOT NULL DEFAULT '',    -- request 的 RequestDraft JSON；folder 为空串
      created_at  TEXT NOT NULL,
      updated_at  TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS api_history (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      node_id    INTEGER,                      -- 来源节点（NULL=未保存请求）
      snapshot   TEXT NOT NULL,                -- 请求定义 JSON
      status     INTEGER NOT NULL DEFAULT 0,   -- HTTP 状态码；0=代理层错误
      time_ms    INTEGER NOT NULL DEFAULT 0,
      size       INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    -- 接口调试·环境与变量（api-environments ③）
    CREATE TABLE IF NOT EXISTS api_environments (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      name      TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 0     -- 单激活：至多一行为 1
    );

    CREATE TABLE IF NOT EXISTS api_variables (
      id      INTEGER PRIMARY KEY AUTOINCREMENT,
      env_id  INTEGER,                         -- NULL=全局变量
      key     TEXT NOT NULL,
      value   TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1
    );

    -- Redis 管理·连接配置（redis-connection）：凭证明文存（本地自用），对外列表按 REDIS_MASKED_SECRET 脱敏
    CREATE TABLE IF NOT EXISTS redis_connections (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      name        TEXT NOT NULL,
      type        TEXT NOT NULL DEFAULT 'standalone', -- standalone | cluster | sentinel
      nodes_json  TEXT NOT NULL DEFAULT '[]',         -- RedisNode[] JSON
      master_name TEXT NOT NULL DEFAULT '',           -- 仅 sentinel
      password    TEXT NOT NULL DEFAULT '',
      db          INTEGER NOT NULL DEFAULT 0,
      env         TEXT NOT NULL DEFAULT 'local',      -- local | test | prod
      mode        TEXT NOT NULL DEFAULT 'rw',         -- rw | readonly
      created_at  TEXT NOT NULL,
      updated_at  TEXT NOT NULL
    );

    -- 数据源·连接配置（datastore-connection）：ES / Mongo / MySQL / PG 共用一张表，
    -- type 判别；差异化参数存 extra_json。凭证明文存（本地自用），列表接口按 MASKED_SECRET 脱敏后返回。
    CREATE TABLE IF NOT EXISTS datastore_connections (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      name        TEXT NOT NULL,
      type        TEXT NOT NULL DEFAULT 'es',      -- es | mongo | mysql | postgres
      uri         TEXT NOT NULL DEFAULT '',
      username    TEXT NOT NULL DEFAULT '',
      password    TEXT NOT NULL DEFAULT '',
      extra_json  TEXT NOT NULL DEFAULT '{}',      -- DatastoreExtra JSON
      env         TEXT NOT NULL DEFAULT 'local',   -- local | test | prod
      mode        TEXT NOT NULL DEFAULT 'rw',      -- rw | readonly
      created_at  TEXT NOT NULL,
      updated_at  TEXT NOT NULL
    );
  `);

  const version = (instance.pragma("user_version") as { user_version: number }[])[0].user_version;

  if (version < 2) {
    // v1 → v2：重建 request_records，加 UNIQUE(url, method, name)
    instance.exec(`
      BEGIN;
      ALTER TABLE request_records RENAME TO request_records_old;

      CREATE TABLE request_records (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        name         TEXT NOT NULL DEFAULT '',
        url          TEXT NOT NULL,
        method       TEXT NOT NULL DEFAULT 'GET',
        headers_json TEXT NOT NULL DEFAULT '{}',
        use_count    INTEGER NOT NULL DEFAULT 1,
        last_used_at TEXT NOT NULL,
        created_at   TEXT NOT NULL,
        UNIQUE (url, method, name)
      );

      INSERT INTO request_records (id, name, url, method, headers_json, use_count, last_used_at, created_at)
        SELECT id, COALESCE(NULLIF(name,''), ''), url, method, headers_json, use_count, last_used_at, created_at
        FROM request_records_old;

      DROP TABLE request_records_old;
      PRAGMA user_version = 2;
      COMMIT;
    `);
  }

  // 二级索引（放在 v2 建表之后，确保 request_records 重建完毕后再建索引）
  instance.exec(`
    CREATE INDEX IF NOT EXISTS idx_request_records_last_used ON request_records (last_used_at DESC);
    CREATE INDEX IF NOT EXISTS idx_api_nodes_parent_sort ON api_nodes (parent_id, sort_order, id);
    CREATE INDEX IF NOT EXISTS idx_api_history_created ON api_history (created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_api_variables_env ON api_variables (env_id, id);
  `);
}

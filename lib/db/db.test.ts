import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { REDIS_MASKED_SECRET } from "@/lib/redis/types";
import { emptyRequest } from "@/components/api-client/types";

let tmpDir = "";
let prevDataDir: string | undefined;
let db: typeof import("@/lib/db");
let clientMod: typeof import("@/lib/db/client");

beforeAll(async () => {
  tmpDir = mkdtempSync(path.join(tmpdir(), "tools-db-test-"));
  prevDataDir = process.env.TOOLS_DATA_DIR;
  process.env.TOOLS_DATA_DIR = tmpDir;
  (globalThis as { __appDb?: { close(): void } }).__appDb?.close();
  delete (globalThis as { __appDb?: unknown }).__appDb;

  clientMod = await import("@/lib/db/client");
  db = await import("@/lib/db");
  db.listNodes();
});

afterAll(() => {
  (globalThis as { __appDb?: { close(): void } }).__appDb?.close();
  delete (globalThis as { __appDb?: unknown }).__appDb;
  if (prevDataDir === undefined) delete process.env.TOOLS_DATA_DIR;
  else process.env.TOOLS_DATA_DIR = prevDataDir;
  rmSync(tmpDir, { recursive: true, force: true });
});

describe("SQLite 二级索引", () => {
  it("迁移创建核心查询索引", () => {
    const rows = clientMod
      .getDb()
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
      .all() as Array<{ name: string }>;
    const names = new Set(rows.map((r) => r.name));
    expect(names.has("idx_request_records_last_used")).toBe(true);
    expect(names.has("idx_api_nodes_parent_sort")).toBe(true);
    expect(names.has("idx_api_history_created")).toBe(true);
    expect(names.has("idx_api_variables_env")).toBe(true);
  });
});

describe("Redis 连接凭证脱敏", () => {
  it("列表与写接口返回脱敏占位符，getRedisConnection 保留明文供建连使用", () => {
    const created = db.createRedisConnection({
      name: "test-redis",
      type: "standalone",
      nodes: [{ host: "127.0.0.1", port: 6379 }],
      password: "super-secret-password",
      env: "local",
    });

    expect(created.password).toBe(REDIS_MASKED_SECRET);
    expect(db.listRedisConnections()[0].password).toBe(REDIS_MASKED_SECRET);
    expect(db.getRedisConnection(created.id)?.password).toBe("super-secret-password");

    // 传入脱敏占位符编辑其他字段时保留原密码
    const updated = db.updateRedisConnection(created.id, {
      name: "test-redis-renamed",
      type: "standalone",
      nodes: [{ host: "127.0.0.1", port: 6379 }],
      password: REDIS_MASKED_SECRET,
      env: "local",
    });
    expect(updated.password).toBe(REDIS_MASKED_SECRET);
    expect(db.getRedisConnection(created.id)?.password).toBe("super-secret-password");

    // 显式修改密码时更新明文
    db.updateRedisConnection(created.id, {
      name: "test-redis-renamed",
      type: "standalone",
      nodes: [{ host: "127.0.0.1", port: 6379 }],
      password: "new-password",
      env: "local",
    });
    expect(db.getRedisConnection(created.id)?.password).toBe("new-password");
  });
});

describe("api_nodes 移动防环与级联删除", () => {
  it("禁止移动到自身或后代节点下", () => {
    const root = db.createNode({ parentId: null, type: "folder", name: "root" });
    const child = db.createNode({ parentId: root.id, type: "folder", name: "child" });
    const leaf = db.createNode({ parentId: child.id, type: "request", name: "leaf" });

    expect(() => db.moveNode(root.id, root.id, 0)).toThrow("自身");
    expect(() => db.moveNode(root.id, child.id, 0)).toThrow("子节点");
    expect(() => db.moveNode(root.id, leaf.id, 0)).toThrow("子节点");

    db.deleteNodeCascade(root.id);
    expect(db.listNodes()).toEqual([]);
  });
});

describe("api_history 保留上限裁剪", () => {
  it("写入超过 500 条时自动裁剪最旧记录", () => {
    const draft = emptyRequest();
    for (let i = 0; i < 510; i++) {
      db.appendHistory({
        nodeId: null,
        snapshot: { ...draft, url: `https://example.com/${i}` },
        status: 200,
        timeMs: 10,
        size: 12,
      });
    }
    const { cnt } = clientMod
      .getDb()
      .prepare("SELECT COUNT(*) AS cnt FROM api_history")
      .get() as { cnt: number };
    expect(cnt).toBe(500);
  });
});

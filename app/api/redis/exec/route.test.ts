import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

let tmpDir = "";
let prevDataDir: string | undefined;
let db: typeof import("@/lib/db");
let POST: (req: Request) => Promise<Response>;

beforeAll(async () => {
  tmpDir = mkdtempSync(path.join(tmpdir(), "tools-redis-exec-"));
  prevDataDir = process.env.TOOLS_DATA_DIR;
  process.env.TOOLS_DATA_DIR = tmpDir;
  (globalThis as { __appDb?: { close(): void } }).__appDb?.close();
  delete (globalThis as { __appDb?: unknown }).__appDb;

  db = await import("@/lib/db");
  POST = (await import("./route")).POST;
});

afterAll(() => {
  (globalThis as { __appDb?: { close(): void } }).__appDb?.close();
  delete (globalThis as { __appDb?: unknown }).__appDb;
  const pool = (globalThis as { __redisPool?: Map<string, { disconnect(): void }> }).__redisPool;
  pool?.forEach((c) => {
    try {
      c.disconnect();
    } catch {
      /* ignore */
    }
  });
  pool?.clear();
  if (prevDataDir === undefined) delete process.env.TOOLS_DATA_DIR;
  else process.env.TOOLS_DATA_DIR = prevDataDir;
  rmSync(tmpDir, { recursive: true, force: true });
});

async function post(body: unknown) {
  const res = await POST(
    new Request("http://localhost/api/redis/exec", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
  );
  return { status: res.status, json: await res.json() };
}

describe("POST /api/redis/exec 安全闸门", () => {
  it("只读连接拦截 EVAL 与引号包裹的写命令", async () => {
    const conn = db.createRedisConnection({
      name: "prod-redis",
      type: "standalone",
      nodes: [{ host: "127.0.0.1", port: 6379 }],
      env: "prod",
      mode: "readonly",
    });

    const evalRes = await post({ connId: conn.id, command: `EVAL "redis.call('FLUSHALL')" 0` });
    expect(evalRes.status).toBe(200);
    expect(evalRes.json.ok).toBe(false);
    expect(evalRes.json.blocked).toBe("readonly");

    const quotedRes = await post({ connId: conn.id, command: '"SET" foo bar' });
    expect(quotedRes.status).toBe(200);
    expect(quotedRes.json.ok).toBe(false);
    expect(quotedRes.json.blocked).toBe("readonly");
  });

  it("读写连接执行引号包裹的危险命令仍要求二次确认", async () => {
    const conn = db.createRedisConnection({
      name: "dev-redis",
      type: "standalone",
      nodes: [{ host: "127.0.0.1", port: 6379 }],
      env: "local",
      mode: "rw",
    });

    const res = await post({ connId: conn.id, command: '"FLUSHALL"' });
    expect(res.status).toBe(200);
    expect(res.json.ok).toBe(false);
    expect(res.json.needConfirm).toBe(true);
  });
});

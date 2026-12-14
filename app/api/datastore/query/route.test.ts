import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

let tmpDir = "";
let prevDataDir: string | undefined;
let db: typeof import("@/lib/db");
let POST: (req: Request) => Promise<Response>;

beforeAll(async () => {
  tmpDir = mkdtempSync(path.join(tmpdir(), "tools-ds-query-"));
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
  if (prevDataDir === undefined) delete process.env.TOOLS_DATA_DIR;
  else process.env.TOOLS_DATA_DIR = prevDataDir;
  rmSync(tmpDir, { recursive: true, force: true });
});

async function postRaw(raw: string) {
  const res = await POST(
    new Request("http://localhost/api/datastore/query", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: raw,
    })
  );
  return { status: res.status, json: await res.json() };
}

describe("POST /api/datastore/query 安全闸门与大整数兼容", () => {
  it("只读 Mongo 连接拦截含 $out 的 aggregate 管道", async () => {
    const conn = db.createDatastoreConnection({
      name: "prod-mongo",
      type: "mongo",
      uri: "mongodb://127.0.0.1:27017",
      env: "prod",
      mode: "readonly",
    });

    const { status, json } = await postRaw(
      JSON.stringify({
        kind: "mongo",
        connId: conn.id,
        db: "app",
        collection: "orders",
        op: "aggregate",
        pipeline: [{ $match: {} }, { $out: "hacked" }],
      })
    );
    expect(status).toBe(200);
    expect(json.ok).toBe(false);
    expect(json.blocked).toBe("readonly");
  });

  it("读写 Mongo 连接上含大整数的危险管道能正常回显确认描述（LosslessNumber 不抛错）", async () => {
    const conn = db.createDatastoreConnection({
      name: "dev-mongo",
      type: "mongo",
      uri: "mongodb://127.0.0.1:27017",
      env: "local",
      mode: "rw",
    });

    const { status, json } = await postRaw(
      `{"kind":"mongo","connId":${conn.id},"db":"app","collection":"orders","op":"aggregate","pipeline":[{"$match":{"orderId":9007199254740993}},{"$merge":{"into":"archive"}}]}`
    );
    expect(status).toBe(200);
    expect(json.ok).toBe(false);
    expect(json.needConfirm).toBe(true);
    expect(json.description).toContain("9007199254740993");
  });
});

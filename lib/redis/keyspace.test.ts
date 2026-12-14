import { describe, it, expect, vi } from "vitest";
import { Cluster } from "ioredis";
import { DEFAULT_PAGE_SIZE, normalizeMatchPattern, scanKeys } from "./keyspace";
import type { RedisClient } from "./pool";

function makeStandaloneClient(
  scanPages: Record<string, [string, string[]]>,
  meta: Record<string, { type: string; ttl: number }> = {}
) {
  const scan = vi.fn(async (cursor: string) => scanPages[cursor] ?? ["0", []]);
  const call = vi.fn(async (cmd: string, key: string) => {
    const info = meta[key] ?? { type: "string", ttl: -1 };
    return cmd.toUpperCase() === "TYPE" ? info.type : info.ttl;
  });
  const pipeline = vi.fn(() => {
    const ops: Array<[string, string]> = [];
    const p = {
      type: (k: string) => {
        ops.push(["TYPE", k]);
        return p;
      },
      ttl: (k: string) => {
        ops.push(["TTL", k]);
        return p;
      },
      exec: async () =>
        ops.map(([cmd, k]) => {
          const info = meta[k] ?? { type: "string", ttl: -1 };
          return [null, cmd === "TYPE" ? info.type : info.ttl];
        }),
    };
    return p;
  });
  return { client: { scan, call, pipeline } as unknown as RedisClient, scan, call, pipeline };
}

describe("normalizeMatchPattern", () => {
  it("空串回退为 *", () => {
    expect(normalizeMatchPattern("")).toBe("*");
    expect(normalizeMatchPattern("   ")).toBe("*");
  });

  it("普通关键词自动包裹 * 实现模糊匹配", () => {
    expect(normalizeMatchPattern("order")).toBe("*order*");
    expect(normalizeMatchPattern("  user:123  ")).toBe("*user:123*");
  });

  it("已含通配符的模式原样透传", () => {
    expect(normalizeMatchPattern("user:*")).toBe("user:*");
    expect(normalizeMatchPattern("order:?")).toBe("order:?");
    expect(normalizeMatchPattern("k[0-9]")).toBe("k[0-9]");
  });

  it("精确模式保持原文本不加通配符", () => {
    expect(normalizeMatchPattern("order", true)).toBe("order");
  });
});

describe("scanKeys", () => {
  it("默认页大小为 1000", () => {
    expect(DEFAULT_PAGE_SIZE).toBe(1000);
  });

  it("单次请求内自动循环推进 SCAN 跨过空页实现全库模糊查找并去重", async () => {
    const { client, scan } = makeStandaloneClient(
      {
        "0": ["10", []],
        "10": ["20", ["app:order:1"]],
        "20": ["30", []],
        "30": ["0", ["app:order:1", "app:order:2"]],
      },
      {
        "app:order:1": { type: "hash", ttl: 120 },
        "app:order:2": { type: "string", ttl: -1 },
      }
    );

    const res = await scanKeys(client, "order", "");
    expect(scan).toHaveBeenCalledTimes(4);
    expect(scan).toHaveBeenNthCalledWith(1, "0", "MATCH", "*order*", "COUNT", 1000);
    expect(res).toEqual({
      keys: [
        { key: "app:order:1", type: "hash", ttl: 120 },
        { key: "app:order:2", type: "string", ttl: -1 },
      ],
      nextCursor: "",
    });
  });

  it("触达轮次上限时返回断点游标而非谎报扫描完成", async () => {
    const { client, scan } = makeStandaloneClient({
      "0": ["10", []],
      "10": ["20", []],
      "20": ["30", ["k:hit"]],
    });

    const res = await scanKeys(client, "hit", "", 1000, { maxRounds: 2 });
    expect(scan).toHaveBeenCalledTimes(2);
    expect(res.keys).toEqual([]);
    expect(res.nextCursor).toBe("20");
  });

  it("精确模式 O(1) 直查 TYPE/TTL，不走 SCAN", async () => {
    const { client, scan, call } = makeStandaloneClient(
      {},
      { "user:1001": { type: "string", ttl: 60 }, "missing:key": { type: "none", ttl: -2 } }
    );

    const found = await scanKeys(client, "user:1001", "", 1000, { exact: true });
    expect(scan).not.toHaveBeenCalled();
    expect(call).toHaveBeenCalledWith("TYPE", "user:1001");
    expect(found).toEqual({
      keys: [{ key: "user:1001", type: "string", ttl: 60 }],
      nextCursor: "",
    });

    const missing = await scanKeys(client, "missing:key", "", 1000, { exact: true });
    expect(missing).toEqual({ keys: [], nextCursor: "" });
  });

  it("集群模式自动跨主节点扫描直至扫完或凑满页大小", async () => {
    const m0 = makeStandaloneClient({ "0": ["0", ["order:m0"]] });
    const m1 = makeStandaloneClient({ "0": ["5", []], "5": ["0", ["order:m1"]] });
    const cluster = Object.create(Cluster.prototype) as RedisClient & {
      nodes: (role: "master") => RedisClient[];
    };
    cluster.nodes = () => [m0.client, m1.client];

    const res = await scanKeys(cluster, "order", "");
    expect(res.nextCursor).toBe("");
    expect(res.keys.map((k) => k.key)).toEqual(["order:m0", "order:m1"]);
  });
});

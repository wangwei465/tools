import { describe, it, expect, vi } from "vitest";
import { MAX_STRING_BYTES, readValue } from "./value";
import type { RedisClient } from "./pool";

function mockClient(handlers: Record<string, (...args: unknown[]) => unknown>): RedisClient {
  return {
    call: vi.fn(async (cmd: string, ...args: unknown[]) => {
      const fn = handlers[cmd.toUpperCase()];
      if (!fn) throw new Error(`unexpected cmd: ${cmd}`);
      return fn(...args);
    }),
  } as unknown as RedisClient;
}

describe("readValue string 截断护栏", () => {
  it("正常大小 string 完整读取且 truncated 为 false", async () => {
    const client = mockClient({
      TYPE: () => "string",
      TTL: () => -1,
      STRLEN: () => 5,
      GET: () => "hello",
    });
    const res = await readValue(client, "k1");
    expect(res).toEqual({
      type: "string",
      value: "hello",
      ttl: -1,
      total: 5,
      truncated: false,
    });
  });

  it("超大 string 改走 GETRANGE 截断预览并标记 truncated", async () => {
    const oversized = MAX_STRING_BYTES + 1024;
    const callSpy = vi.fn(async (cmd: string, ...args: unknown[]) => {
      switch (cmd.toUpperCase()) {
        case "TYPE":
          return "string";
        case "TTL":
          return 60;
        case "STRLEN":
          return oversized;
        case "GETRANGE":
          expect(args).toEqual(["big-key", 0, MAX_STRING_BYTES - 1]);
          return "prefix-preview";
        default:
          throw new Error(`unexpected cmd: ${cmd}`);
      }
    });
    const client = { call: callSpy } as unknown as RedisClient;

    const res = await readValue(client, "big-key");
    expect(res).toEqual({
      type: "string",
      value: "prefix-preview",
      ttl: 60,
      total: oversized,
      truncated: true,
    });
  });
});

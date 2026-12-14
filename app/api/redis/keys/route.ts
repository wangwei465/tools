import { NextResponse } from "next/server";
import { resolveClient } from "@/lib/redis/resolve";
import { DEFAULT_PAGE_SIZE, scanKeys } from "@/lib/redis/keyspace";

/**
 * POST /api/redis/keys → SCAN 全库分页浏览键空间（禁用 KEYS）
 * 入参 { connId, db?, match?, exact?, cursor?, count? }；cursor 空串表示从头。
 * exact=true 时按精确键名 O(1) 查找；否则自动全库循环 SCAN 凑满 count（默认 1000）或扫完全库。
 * 返回 { ok, keys:[{key,type,ttl}], nextCursor }；nextCursor 空串表示全库遍历结束。
 */
export async function POST(request: Request) {
  let body: {
    connId?: number;
    db?: number;
    match?: string;
    exact?: boolean;
    cursor?: string;
    count?: number;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "请求体不是合法 JSON" }, { status: 400 });
  }

  try {
    const { client } = resolveClient(Number(body.connId), Number(body.db));
    const count = Math.min(Math.max(Number(body.count) || DEFAULT_PAGE_SIZE, 10), 2000);
    const result = await scanKeys(client, body.match ?? "", body.cursor ?? "", count, {
      exact: Boolean(body.exact),
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "扫描失败" },
      { status: 200 }
    );
  }
}

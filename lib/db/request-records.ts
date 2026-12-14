import { getDb } from "./client";

export interface RequestRecord {
  id: number;
  name: string;
  url: string;
  method: string;
  headers: Record<string, string>;
  useCount: number;
  lastUsedAt: string;
  createdAt: string;
}

function safeParseHeaders(json: string): Record<string, string> {
  try {
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function mapRow(r: Record<string, unknown>): RequestRecord {
  return {
    id: Number(r.id),
    name: (r.name as string) ?? "",
    url: r.url as string,
    method: r.method as string,
    headers: safeParseHeaders(r.headers_json as string),
    useCount: Number(r.use_count),
    lastUsedAt: r.last_used_at as string,
    createdAt: r.created_at as string,
  };
}

/**
 * 检查 (url, method, name) 是否已存在。
 * 用于保存前前端实时验证。
 */
export function checkRecordExists(url: string, method: string, name: string): boolean {
  const row = getDb()
    .prepare("SELECT id FROM request_records WHERE url = ? AND method = ? AND name = ?")
    .get(url, method.toUpperCase(), name);
  return row !== undefined;
}

/**
 * 新增一条命名记录（保存按钮触发）。
 * 若 (url, method, name) 已存在，抛出错误。
 */
export function insertRecord(input: {
  name: string;
  url: string;
  method?: string;
  headers?: Record<string, string>;
}): void {
  const method = (input.method ?? "GET").toUpperCase();
  const name = input.name.trim();
  if (!name) throw new Error("名称不能为空");

  if (checkRecordExists(input.url, method, name)) {
    throw new Error(`名称"${name}"已存在`);
  }

  const now = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO request_records (name, url, method, headers_json, use_count, last_used_at, created_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)`
    )
    .run(name, input.url, method, JSON.stringify(input.headers ?? {}), now, now);
}

/**
 * 请求成功时更新使用次数（不创建新记录、不修改名称）。
 * 仅当 id 对应记录存在时执行。
 */
export function bumpRecord(id: number): void {
  getDb()
    .prepare(
      `UPDATE request_records
       SET use_count = use_count + 1, last_used_at = ?
       WHERE id = ?`
    )
    .run(new Date().toISOString(), id);
}

/**
 * 搜索历史记录，匹配 name 或 url，按最近使用时间倒序。
 */
export function searchRecords(keyword = "", limit = 20): RequestRecord[] {
  const kw = `%${keyword.trim()}%`;
  const rows = getDb()
    .prepare(
      `SELECT id, name, url, method, headers_json, use_count, last_used_at, created_at
       FROM request_records
       WHERE (@empty = 1) OR name LIKE @kw OR url LIKE @kw
       ORDER BY last_used_at DESC
       LIMIT @limit`
    )
    .all({ empty: keyword.trim() === "" ? 1 : 0, kw, limit }) as Array<Record<string, unknown>>;

  return rows.map(mapRow);
}

/** 分页查询，用于历史管理弹窗。 */
export function getPagedRecords(
  page: number,
  pageSize: number,
  keyword = ""
): { records: RequestRecord[]; total: number } {
  const offset = (page - 1) * pageSize;
  const kw = `%${keyword.trim()}%`;
  const empty = keyword.trim() === "" ? 1 : 0;

  const rows = getDb()
    .prepare(
      `SELECT id, name, url, method, headers_json, use_count, last_used_at, created_at
       FROM request_records
       WHERE (@empty = 1) OR name LIKE @kw OR url LIKE @kw
       ORDER BY last_used_at DESC
       LIMIT @pageSize OFFSET @offset`
    )
    .all({ empty, kw, pageSize, offset }) as Array<Record<string, unknown>>;

  const { total } = getDb()
    .prepare(
      `SELECT COUNT(*) as total FROM request_records
       WHERE (@empty = 1) OR name LIKE @kw OR url LIKE @kw`
    )
    .get({ empty, kw }) as { total: number };

  return { records: rows.map(mapRow), total };
}

/** 删除单条记录。 */
export function deleteRecord(id: number): void {
  getDb().prepare("DELETE FROM request_records WHERE id = ?").run(id);
}

/** 编辑记录（名称/URL/Headers），并校验唯一键冲突。 */
export function updateRecord(
  id: number,
  data: { name?: string; url?: string; headers?: Record<string, string> }
): void {
  const db = getDb();

  const current = db
    .prepare("SELECT url, method, name FROM request_records WHERE id = ?")
    .get(id) as { url: string; method: string; name: string } | undefined;
  if (!current) throw new Error("记录不存在");

  const newName = data.name !== undefined ? data.name.trim() : current.name;
  const newUrl = data.url !== undefined ? data.url.trim() : current.url;

  if (!newName) throw new Error("名称不能为空");
  if (!newUrl) throw new Error("URL 不能为空");

  const conflict = db
    .prepare(
      "SELECT id FROM request_records WHERE url = ? AND method = ? AND name = ? AND id != ?"
    )
    .get(newUrl, current.method, newName, id);
  if (conflict) throw new Error(`名称"${newName}"在同一地址下已存在`);

  const headersJson =
    data.headers !== undefined ? JSON.stringify(data.headers) : undefined;

  if (headersJson !== undefined) {
    db.prepare(
      "UPDATE request_records SET name = ?, url = ?, headers_json = ? WHERE id = ?"
    ).run(newName, newUrl, headersJson, id);
  } else {
    db.prepare(
      "UPDATE request_records SET name = ?, url = ? WHERE id = ?"
    ).run(newName, newUrl, id);
  }
}

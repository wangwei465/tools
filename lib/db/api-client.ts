import type {
  ApiNode,
  HistoryEntry,
  NodeType,
  RequestDraft,
  ApiEnvironment,
  ApiVariable,
} from "@/components/api-client/types";
import { emptyRequest } from "@/components/api-client/types";
import { BASE_URL_VAR, uniqueName } from "@/lib/api-client/openapi/types";
import { getDb } from "./client";

/** 请求历史保留上限，防止长期使用导致 app.db 无限膨胀。 */
const MAX_HISTORY_ROWS = 500;

/* ─── 接口调试·集合节点（api_nodes，②）───────────────────── */

function safeParseDraft(json: string): RequestDraft | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as RequestDraft;
  } catch {
    return null;
  }
}

function mapNode(r: Record<string, unknown>): ApiNode {
  const type = r.type as NodeType;
  return {
    id: Number(r.id),
    parentId: r.parent_id == null ? null : Number(r.parent_id),
    type,
    name: r.name as string,
    sortOrder: Number(r.sort_order),
    definition: type === "request" ? safeParseDraft(r.definition as string) : null,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  };
}

/** 读取全部节点（前端据 parentId 组装成树）。 */
export function listNodes(): ApiNode[] {
  const rows = getDb()
    .prepare(
      `SELECT id, parent_id, type, name, sort_order, definition, created_at, updated_at
       FROM api_nodes ORDER BY parent_id, sort_order, id`
    )
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapNode);
}

/** 按 id 读取单个节点。 */
export function getNode(id: number): ApiNode | null {
  const r = getDb()
    .prepare(
      `SELECT id, parent_id, type, name, sort_order, definition, created_at, updated_at
       FROM api_nodes WHERE id = ?`
    )
    .get(id) as Record<string, unknown> | undefined;
  return r ? mapNode(r) : null;
}

/** 新建节点（追加到目标层级末尾）。 */
export function createNode(input: {
  parentId: number | null;
  type: NodeType;
  name: string;
  definition?: RequestDraft | null;
}): ApiNode {
  const db = getDb();
  const { nextOrder } = db
    .prepare(
      `SELECT COALESCE(MAX(sort_order), -1) + 1 AS nextOrder
       FROM api_nodes WHERE parent_id IS ?`
    )
    .get(input.parentId) as { nextOrder: number };

  const now = new Date().toISOString();
  const definition =
    input.type === "request" && input.definition ? JSON.stringify(input.definition) : "";
  const info = db
    .prepare(
      `INSERT INTO api_nodes (parent_id, type, name, sort_order, definition, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(input.parentId, input.type, input.name, nextOrder, definition, now, now);

  return getNode(Number(info.lastInsertRowid))!;
}

/** 重命名节点。 */
export function renameNode(id: number, name: string): void {
  getDb()
    .prepare("UPDATE api_nodes SET name = ?, updated_at = ? WHERE id = ?")
    .run(name, new Date().toISOString(), id);
}

/** 更新 request 节点的定义（保存接口）。 */
export function updateNodeDefinition(id: number, definition: RequestDraft): void {
  getDb()
    .prepare("UPDATE api_nodes SET definition = ?, updated_at = ? WHERE id = ?")
    .run(JSON.stringify(definition), new Date().toISOString(), id);
}

/**
 * 移动 / 排序：更新父节点与同级序号。
 * 禁止将节点移动到自身或其后代节点下，防止邻接表成环。
 */
export function moveNode(id: number, parentId: number | null, sortOrder: number): void {
  const db = getDb();
  if (parentId !== null) {
    if (parentId === id) {
      throw new Error("不能将节点移动到自身下");
    }
    // 沿 parentId 向上追溯祖先链，若遇到 id 说明目标在自身子树内
    const seen = new Set<number>();
    let cur: number | null = parentId;
    const stmt = db.prepare("SELECT parent_id FROM api_nodes WHERE id = ?");
    while (cur !== null && !seen.has(cur)) {
      if (cur === id) {
        throw new Error("不能将节点移动到其子节点下");
      }
      seen.add(cur);
      const row = stmt.get(cur) as { parent_id: number | null } | undefined;
      cur = row?.parent_id ?? null;
    }
  }
  db.prepare("UPDATE api_nodes SET parent_id = ?, sort_order = ?, updated_at = ? WHERE id = ?").run(
    parentId,
    sortOrder,
    new Date().toISOString(),
    id
  );
}

/** 删除节点；folder 级联删除整棵子树（递归 CTE，使用 UNION 自动去重防环死循环）。 */
export function deleteNodeCascade(id: number): void {
  getDb()
    .prepare(
      `WITH RECURSIVE sub(id) AS (
         SELECT id FROM api_nodes WHERE id = ?
         UNION
         SELECT n.id FROM api_nodes n JOIN sub ON n.parent_id = sub.id
       )
       DELETE FROM api_nodes WHERE id IN (SELECT id FROM sub)`
    )
    .run(id);
}

/* ─── 接口调试·OpenAPI 批量导入（api-openapi-import ④b）──── */

export interface ImportCollectionInput {
  rootName: string;
  groups: Array<{ name: string; requests: Array<{ name: string; definition: RequestDraft }> }>;
  environments: Array<{ name: string; baseUrl: string }>;
}

export interface ImportCollectionResult {
  rootId: number;
  rootName: string;
  rootIsCopy: boolean;
  folders: number;
  requests: number;
  environments: Array<{ id: number; name: string; renamedFrom: string | null }>;
}

/**
 * 一次导入的全部文件夹、请求节点、环境与变量在单事务内写入，任一步失败整体回滚。
 */
export function importCollection(input: ImportCollectionInput): ImportCollectionResult {
  const db = getDb();
  const now = new Date().toISOString();

  const insertNode = db.prepare(
    `INSERT INTO api_nodes (parent_id, type, name, sort_order, definition, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  const insertEnv = db.prepare("INSERT INTO api_environments (name, is_active) VALUES (?, 0)");
  const insertVar = db.prepare(
    "INSERT INTO api_variables (env_id, key, value, enabled) VALUES (?, ?, ?, 1)"
  );

  const tx = db.transaction((data: ImportCollectionInput): ImportCollectionResult => {
    const rootNames = (
      db.prepare("SELECT name FROM api_nodes WHERE parent_id IS NULL").all() as Array<{
        name: string;
      }>
    ).map((r) => r.name);
    const rootName = uniqueName(data.rootName, rootNames);

    const { nextOrder } = db
      .prepare(
        "SELECT COALESCE(MAX(sort_order), -1) + 1 AS nextOrder FROM api_nodes WHERE parent_id IS NULL"
      )
      .get() as { nextOrder: number };

    const rootId = Number(
      insertNode.run(null, "folder", rootName, nextOrder, "", now, now).lastInsertRowid
    );

    let folders = 1;
    let requests = 0;
    data.groups.forEach((g, gi) => {
      const groupId = Number(
        insertNode.run(rootId, "folder", g.name, gi, "", now, now).lastInsertRowid
      );
      folders++;
      g.requests.forEach((r, ri) => {
        insertNode.run(groupId, "request", r.name, ri, JSON.stringify(r.definition), now, now);
        requests++;
      });
    });

    const envNames = new Set(
      (db.prepare("SELECT name FROM api_environments").all() as Array<{ name: string }>).map(
        (r) => r.name
      )
    );
    const environments = data.environments.map((e) => {
      const name = uniqueName(e.name, envNames);
      envNames.add(name);
      const id = Number(insertEnv.run(name).lastInsertRowid);
      insertVar.run(id, BASE_URL_VAR, e.baseUrl);
      return { id, name, renamedFrom: name === e.name ? null : e.name };
    });

    return {
      rootId,
      rootName,
      rootIsCopy: rootName !== data.rootName,
      folders,
      requests,
      environments,
    };
  });

  return tx(input);
}

/* ─── 接口调试·请求历史（api_history，②）─────────────────── */

function mapHistory(r: Record<string, unknown>): HistoryEntry {
  return {
    id: Number(r.id),
    nodeId: r.node_id == null ? null : Number(r.node_id),
    snapshot: safeParseDraft(r.snapshot as string) ?? emptyRequest(),
    status: Number(r.status),
    timeMs: Number(r.time_ms),
    size: Number(r.size),
    createdAt: r.created_at as string,
  };
}

/** 倒序读取历史。 */
export function listHistory(limit = 200): HistoryEntry[] {
  const rows = getDb()
    .prepare(
      `SELECT id, node_id, snapshot, status, time_ms, size, created_at
       FROM api_history ORDER BY created_at DESC, id DESC LIMIT ?`
    )
    .all(limit) as Array<Record<string, unknown>>;
  return rows.map(mapHistory);
}

/** 追加一条历史，并自动裁剪超出保留上限的旧记录。 */
export function appendHistory(input: {
  nodeId: number | null;
  snapshot: RequestDraft;
  status: number;
  timeMs: number;
  size: number;
}): HistoryEntry {
  const now = new Date().toISOString();
  const db = getDb();
  const info = db
    .prepare(
      `INSERT INTO api_history (node_id, snapshot, status, time_ms, size, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(input.nodeId, JSON.stringify(input.snapshot), input.status, input.timeMs, input.size, now);

  // 裁剪最旧记录，避免历史表无限增长
  db.prepare(
    `DELETE FROM api_history WHERE id NOT IN (
       SELECT id FROM api_history ORDER BY created_at DESC, id DESC LIMIT ?
     )`
  ).run(MAX_HISTORY_ROWS);

  const r = db
    .prepare(
      `SELECT id, node_id, snapshot, status, time_ms, size, created_at
       FROM api_history WHERE id = ?`
    )
    .get(Number(info.lastInsertRowid)) as Record<string, unknown>;
  return mapHistory(r);
}

/** 删除单条历史。 */
export function deleteHistory(id: number): void {
  getDb().prepare("DELETE FROM api_history WHERE id = ?").run(id);
}

/** 清空历史。 */
export function clearHistory(): void {
  getDb().prepare("DELETE FROM api_history").run();
}

/* ─── 接口调试·环境与变量（api-environments ③）────────────── */

function mapEnv(r: Record<string, unknown>): ApiEnvironment {
  return { id: Number(r.id), name: r.name as string, isActive: Number(r.is_active) === 1 };
}

function mapVar(r: Record<string, unknown>): ApiVariable {
  return {
    id: Number(r.id),
    envId: r.env_id == null ? null : Number(r.env_id),
    key: r.key as string,
    value: r.value as string,
    enabled: Number(r.enabled) === 1,
  };
}

/** 全部环境（含激活标记）。 */
export function listEnvironments(): ApiEnvironment[] {
  const rows = getDb()
    .prepare("SELECT id, name, is_active FROM api_environments ORDER BY id")
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapEnv);
}

export function createEnvironment(name: string): ApiEnvironment {
  const info = getDb()
    .prepare("INSERT INTO api_environments (name, is_active) VALUES (?, 0)")
    .run(name);
  return { id: Number(info.lastInsertRowid), name, isActive: false };
}

export function renameEnvironment(id: number, name: string): void {
  getDb().prepare("UPDATE api_environments SET name = ? WHERE id = ?").run(name, id);
}

/** 删除环境并级联其环境级变量（事务）。 */
export function deleteEnvironment(id: number): void {
  const db = getDb();
  const tx = db.transaction((eid: number) => {
    db.prepare("DELETE FROM api_variables WHERE env_id = ?").run(eid);
    db.prepare("DELETE FROM api_environments WHERE id = ?").run(eid);
  });
  tx(id);
}

/** 单激活：全部置 0，再把目标置 1（id=null → 全不激活/无环境）。 */
export function setActiveEnvironment(id: number | null): void {
  const db = getDb();
  const tx = db.transaction((eid: number | null) => {
    db.prepare("UPDATE api_environments SET is_active = 0").run();
    if (eid != null) db.prepare("UPDATE api_environments SET is_active = 1 WHERE id = ?").run(eid);
  });
  tx(id);
}

/** 全部变量（前端按 envId 分组：null=全局）。 */
export function listVariables(): ApiVariable[] {
  const rows = getDb()
    .prepare("SELECT id, env_id, key, value, enabled FROM api_variables ORDER BY env_id, id")
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapVar);
}

export function createVariable(input: {
  envId: number | null;
  key: string;
  value: string;
  enabled?: boolean;
}): ApiVariable {
  const enabled = input.enabled !== false;
  const info = getDb()
    .prepare("INSERT INTO api_variables (env_id, key, value, enabled) VALUES (?, ?, ?, ?)")
    .run(input.envId, input.key, input.value, enabled ? 1 : 0);
  return {
    id: Number(info.lastInsertRowid),
    envId: input.envId,
    key: input.key,
    value: input.value,
    enabled,
  };
}

export function updateVariable(
  id: number,
  patch: { key?: string; value?: string; enabled?: boolean }
): void {
  const db = getDb();
  const cur = db
    .prepare("SELECT key, value, enabled FROM api_variables WHERE id = ?")
    .get(id) as { key: string; value: string; enabled: number } | undefined;
  if (!cur) return;
  const key = patch.key !== undefined ? patch.key : cur.key;
  const value = patch.value !== undefined ? patch.value : cur.value;
  const enabled = patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : cur.enabled;
  db.prepare("UPDATE api_variables SET key = ?, value = ?, enabled = ? WHERE id = ?").run(
    key,
    value,
    enabled,
    id
  );
}

export function deleteVariable(id: number): void {
  getDb().prepare("DELETE FROM api_variables WHERE id = ?").run(id);
}

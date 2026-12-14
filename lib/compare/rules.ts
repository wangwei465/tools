import { canonicalize, type JsonValue } from "./normalize";
import { diffJson } from "./jsonDiff";
import { decimalParts, isJsonObject, isJsonNumber, joinJsonPath } from "@/lib/shared/json";

export interface CompareRules {
  ignoredPaths: string;
  arrayMode: "ordered" | "unordered" | "keyed";
  arrayKey: string;
  tolerance: string;
}
export const DEFAULT_RULES: CompareRules = { ignoredPaths: "", arrayMode: "ordered", arrayKey: "id", tolerance: "0" };
export const MAX_DIFFS = 5_000;

export function hasCompareRules(rules: CompareRules): boolean {
  return !!rules.ignoredPaths.trim() || rules.arrayMode !== "ordered" || decimalParts(rules.tolerance || "0").coefficient !== 0n;
}

/** Only exact paths and [*] are accepted; no arbitrary expression evaluation. */
function ignorePatterns(input: string): RegExp[] {
  return input.split(/[\r\n]+/).map((s) => s.trim()).filter(Boolean).map((path) => {
    path = path.replace(/^\$\.?/, "");
    const token = /(?:^|\.)([A-Za-z_$][\w$]*)|\[(\d+|\*)\]|\[("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')\]/gy;
    let pos = 0, normalized = "", match: RegExpExecArray | null;
    while ((match = token.exec(path))) {
      if (match.index !== pos) break;
      if (match[1]) normalized = joinJsonPath(normalized, match[1]);
      else if (match[2]) normalized += `[${match[2]}]`;
      else {
        const q = match[3];
        const key = q.startsWith('"') ? JSON.parse(q) : q.slice(1, -1).replace(/\\'/g, "'").replace(/\\\\/g, "\\");
        normalized = joinJsonPath(normalized, key);
      }
      pos = token.lastIndex;
    }
    if (!pos || pos !== path.length) throw new Error(`忽略路径不合法：${path}。支持 user.updatedAt、items[*].time 或 ["特殊键"]`);
    const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\\[\\\*\\\]/g, "\\[\\d+\\]");
    return new RegExp(`^${escaped}$`);
  });
}

export function compareWithRules(left: JsonValue, right: JsonValue, rules: CompareRules) {
  const patterns = ignorePatterns(rules.ignoredPaths);
  const tolerance = rules.tolerance.trim() || "0";
  if (decimalParts(tolerance).coefficient < 0n) throw new Error("数值容差不能为负数");
  if (rules.arrayMode === "keyed" && !rules.arrayKey.trim()) throw new Error("请输入数组标识字段");
  const strip = (value: JsonValue, path: string): JsonValue => {
    if (Array.isArray(value)) return value.map((v, i) => strip(v, joinJsonPath(path, i)));
    if (!isJsonObject(value)) return value;
    const result: Record<string, JsonValue> = Object.create(null);
    for (const key of Object.keys(value)) {
      const p = joinJsonPath(path, key);
      if (!patterns.some((re) => re.test(p))) result[key] = strip(value[key], p);
    }
    return result;
  };
  // Align both trees to the same indexes so flat and tree views describe identical values.
  const align = (a: JsonValue | undefined, b: JsonValue | undefined, path: string): [JsonValue | undefined, JsonValue | undefined] => {
    if (Array.isArray(a) && Array.isArray(b)) {
      let x = [...a], y = [...b];
      const objectArray = [...x, ...y].some(isJsonObject);
      if (rules.arrayMode === "keyed" && objectArray) {
        const keyed = (items: JsonValue[]) => {
          const map = new Map<string, JsonValue>();
          for (const item of items) {
            if (!isJsonObject(item) || !Object.hasOwn(item, rules.arrayKey) || !(typeof item[rules.arrayKey] === "string" || isJsonNumber(item[rules.arrayKey]))) {
              throw new Error(`${path || "根数组"}：每个元素必须具有字符串或数字标识字段 ${rules.arrayKey}`);
            }
            const id = canonicalize(item[rules.arrayKey]);
            if (map.has(id)) throw new Error(`${path || "根数组"}：标识字段 ${rules.arrayKey} 存在重复值 ${id}`);
            map.set(id, item);
          }
          return map;
        };
        const xm = keyed(x), ym = keyed(y);
        const ids = [...new Set([...xm.keys(), ...ym.keys()])].sort();
        x = new Array(ids.length); y = new Array(ids.length);
        ids.forEach((id, i) => { if (xm.has(id)) x[i] = xm.get(id)!; if (ym.has(id)) y[i] = ym.get(id)!; });
      } else if (rules.arrayMode !== "ordered") {
        const sort = (items: JsonValue[]) => items.map((value) => ({ value, key: canonicalize(value) })).sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0).map((item) => item.value);
        x = sort(x); y = sort(y);
      }
      for (let i = 0; i < Math.max(x.length, y.length); i++) {
        const [lv, rv] = align(x[i], y[i], joinJsonPath(path, i));
        if (lv !== undefined) x[i] = lv;
        if (rv !== undefined) y[i] = rv;
      }
      return [x, y];
    }
    if (isJsonObject(a) && isJsonObject(b)) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        const [lv, rv] = align(Object.hasOwn(a, key) ? a[key] : undefined, Object.hasOwn(b, key) ? b[key] : undefined, joinJsonPath(path, key));
        if (lv !== undefined) a[key] = lv;
        if (rv !== undefined) b[key] = rv;
      }
    }
    return [a, b];
  };
  const [preparedLeft, preparedRight] = align(strip(left, ""), strip(right, ""), "");
  const all = diffJson(preparedLeft!, preparedRight!, tolerance, MAX_DIFFS);
  return { left: preparedLeft!, right: preparedRight!, diffs: all.slice(0, MAX_DIFFS), truncated: all.length > MAX_DIFFS };
}

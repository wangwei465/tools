import { describe, it, expect } from "vitest";
import { parseJsonText, stringifyJson, formatJsonText, numbersWithinTolerance } from "./json";
import { canonicalize, parseJson } from "../compare/normalize";
import { diffJson } from "../compare/jsonDiff";
import { compareWithRules, DEFAULT_RULES } from "../compare/rules";

describe("精确 JSON 和比对规则", () => {
  it("相邻长整数不会误判相同", () => {
    const a = parseJsonText('{"id":9007199254740992}'), b = parseJsonText('{"id":9007199254740993}');
    expect(diffJson(a, b)).toHaveLength(1);
    expect(canonicalize(a)).not.toBe(canonicalize(b));
    expect(formatJsonText(stringifyJson(b))).toContain("9007199254740993");
  });
  it("精确小数、指数及数值字符串", () => {
    expect(diffJson(parseJsonText("1.0000000000000001"), 1)).toHaveLength(1);
    expect(diffJson(parseJsonText("1e500"), parseJsonText("10e499"))).toEqual([]);
    expect(canonicalize(parseJsonText("10e499"))).toBe(canonicalize(parseJsonText("1e500")));
    expect(diffJson(1, "1")).toHaveLength(1);
  });
  it("保留原型字段，不访问继承字段", () => {
    const a = parseJsonText('{"__proto__":{"id":1},"constructor":1}');
    expect(canonicalize(a)).toContain('"__proto__"');
    expect(diffJson(a, {})).toHaveLength(2);
    expect(({} as Record<string, unknown>).id).toBeUndefined();
  });
  it("特殊键路径没有歧义", () => {
    const d = diffJson({"a.b":1,a:{b:1}}, {"a.b":2,a:{b:2}});
    expect(d.map((x) => x.path)).toEqual(['a.b', '["a.b"]']);
  });
  it("拒绝重复键、超深和超长 JSON", () => {
    expect(() => parseJsonText('{"a":1,"a":2}')).toThrow();
    expect(parseJson("[".repeat(65) + "0" + "]".repeat(65)).ok).toBe(false);
    expect(parseJson(" ".repeat(1_000_001) + "0").ok).toBe(false);
  });
  it("根级 null 列出差异", () => expect(diffJson(null, 1)[0].path).toBe("(root)"));
  it("忽略字段与数组通配路径", () => {
    const rules = {...DEFAULT_RULES, ignoredPaths:'$.updatedAt\nitems[*].time\n["a.b"]'};
    const a = {updatedAt:1,items:[{id:1,time:1}],"a.b":1}, b = {updatedAt:2,items:[{id:1,time:2}],"a.b":2};
    expect(compareWithRules(a, b, rules).diffs).toEqual([]);
    expect(a.updatedAt).toBe(1);
  });
  it("非法规则不可静默忽略", () => {
    expect(() => compareWithRules({}, {}, {...DEFAULT_RULES,ignoredPaths:"items["})).toThrow();
    expect(() => compareWithRules({}, {}, {...DEFAULT_RULES,tolerance:"-1"})).toThrow();
  });
  it("无序数组保持重复元素数量", () => {
    const rules = {...DEFAULT_RULES,arrayMode:"unordered" as const};
    expect(compareWithRules([1,2,1],[2,1,1],rules).diffs).toEqual([]);
    expect(compareWithRules([1,1],[1],rules).diffs).toHaveLength(1);
  });
  it("按 id 对齐并单独列出增删元素", () => {
    const rules = {...DEFAULT_RULES,arrayMode:"keyed" as const};
    expect(compareWithRules([{id:1,v:2},{id:2,v:3}],[{id:2,v:3},{id:1,v:2}],rules).diffs).toEqual([]);
    const d = compareWithRules([{id:1},{id:3}],[{id:1},{id:2},{id:3}],rules).diffs;
    expect(d).toEqual([{path:"[1]",type:"added",right:{id:2}}]);
    expect(compareWithRules([{id:"1"}],[{id:1}],rules).diffs).toHaveLength(2);
  });
  it("重复或缺失 id 报错", () => {
    const rules = {...DEFAULT_RULES,arrayMode:"keyed" as const};
    expect(() => compareWithRules([{id:1},{id:1}],[],rules)).toThrow("重复");
    expect(() => compareWithRules([{v:1}],[],rules)).toThrow("标识");
  });
  it("绝对容差按十进制精确计算", () => {
    expect(numbersWithinTolerance(0.3,0.2,"0.1")).toBe(true);
    expect(numbersWithinTolerance(0.30000000000000004,0.2,"0.1")).toBe(false);
    const a = parseJsonText("9007199254740993"), b = parseJsonText("9007199254740994");
    expect(compareWithRules(a,b,{...DEFAULT_RULES,tolerance:"1"}).diffs).toEqual([]);
    expect(() => numbersWithinTolerance(1,parseJsonText("1e20000") as any,"0.1")).toThrow("指数跨度");
  });
  it("超多差异会截断且明确标记", () => {
    const a = Array.from({length:5100},() => 0), b = a.map(() => 1);
    const result = compareWithRules(a,b,DEFAULT_RULES);
    expect(result.truncated).toBe(true); expect(result.diffs).toHaveLength(5000);
  });
});

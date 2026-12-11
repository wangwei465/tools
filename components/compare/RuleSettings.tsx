"use client";

import type { CompareRules } from "@/lib/compare/rules";
import { DEFAULT_RULES } from "@/lib/compare/rules";

export function RuleSettings({ rules, onChange }: { rules: CompareRules; onChange: (rules: CompareRules) => void }) {
  const patch = (value: Partial<CompareRules>) => onChange({ ...rules, ...value });
  return <details className="compare-rules">
    <summary>比对规则</summary>
    <div className="compare-rule-fields">
      <label>忽略字段路径（每行一个）<textarea aria-label="忽略字段路径" value={rules.ignoredPaths} onChange={(e) => patch({ ignoredPaths: e.target.value })} placeholder={'updatedAt\nitems[*].time\n["a.b"]'} rows={3} /></label>
      <label>数组比较<select aria-label="数组比较" value={rules.arrayMode} onChange={(e) => patch({ arrayMode: e.target.value as CompareRules["arrayMode"] })}>
        <option value="ordered">按顺序比较</option><option value="unordered">忽略顺序</option><option value="keyed">按标识字段对齐</option>
      </select></label>
      {rules.arrayMode === "keyed" && <label>标识字段<input aria-label="标识字段" value={rules.arrayKey} onChange={(e) => patch({ arrayKey: e.target.value.trim() })} placeholder="id" /></label>}
      <label>数值绝对容差<input aria-label="数值绝对容差" value={rules.tolerance} onChange={(e) => patch({ tolerance: e.target.value })} placeholder="0 = 精确比较" /></label>
      <button className="btn-tool" onClick={() => onChange(DEFAULT_RULES)}>恢复默认</button>
    </div>
    <p className="compare-rule-help">Hash 表示原始 JSON 的精确摘要；结论按当前规则判断。无序数组按完整内容排序；标识字段适用于对象数组，差异中的索引为对齐后的索引。</p>
  </details>;
}

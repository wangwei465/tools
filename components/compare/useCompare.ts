"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { canonicalize, parseJson, type JsonValue } from "@/lib/compare/normalize";
import { sha256Hex } from "@/lib/compare/hash";
import type { DiffEntry } from "@/lib/compare/jsonDiff";
import { compareWithRules, DEFAULT_RULES, type CompareRules } from "@/lib/compare/rules";
import { useSessionDraft } from "@/components/shell/WorkbenchProvider";
import { useDebounced } from "@/components/shell/useDebounced";

export type CompareMode = "json" | "string";
interface CompareSideState {
  text: string; hash: string | null; parsed: JsonValue | null; valid: boolean; error: string | null;
}
export interface CompareState {
  mode: CompareMode;
  left: CompareSideState; right: CompareSideState;
  isEqual: boolean | null; diffs: DiffEntry[]; error: string | null; truncated: boolean;
}
const EMPTY_SIDE: CompareSideState = { text: "", hash: null, parsed: null, valid: false, error: null };
function parseSide(text: string, mode: CompareMode): CompareSideState {
  if (text.length > 1_000_000) return { ...EMPTY_SIDE, text, error: "输入超过 1,000,000 字符上限，请分批处理" };
  if (mode === "string") return { ...EMPTY_SIDE, text, valid: true };
  if (!text.trim()) return { ...EMPTY_SIDE, text };
  const result = parseJson(text);
  return result.ok ? { ...EMPTY_SIDE, text, parsed: result.value!, valid: true } : { ...EMPTY_SIDE, text, error: result.error ?? "无效的 JSON" };
}

export function useCompare() {
  const [mode, setMode] = useSessionDraft<CompareMode>("compare.mode", "json");
  const [leftText, setLeftText] = useSessionDraft("compare.left", "");
  const [rightText, setRightText] = useSessionDraft("compare.right", "");
  const [rules, setRules] = useSessionDraft<CompareRules>("compare.rules", DEFAULT_RULES);
  const input = useMemo(() => ({ mode, leftText, rightText, rules }), [mode, leftText, rightText, rules]);
  const debounced = useDebounced(input);
  const [computedInput, setComputedInput] = useState(input);
  const [state, setState] = useState<CompareState>({ mode, left: EMPTY_SIDE, right: EMPTY_SIDE, isEqual: null, diffs: [], error: null, truncated: false });

  useEffect(() => {
    let cancelled = false;
    async function compute() {
      const { mode, leftText, rightText, rules } = debounced;
      const left = parseSide(leftText, mode), right = parseSide(rightText, mode);
      const result: CompareState = { mode, left, right, isEqual: null, diffs: [], error: null, truncated: false };
      try {
        const hash = (side: CompareSideState) => side.valid && side.text.trim() ? sha256Hex(mode === "json" ? canonicalize(side.parsed!) : side.text) : Promise.resolve(null);
        [left.hash, right.hash] = await Promise.all([hash(left), hash(right)]);
        if (mode === "json" && left.valid && right.valid) {
          const compared = compareWithRules(left.parsed!, right.parsed!, rules);
          result.diffs = compared.diffs; result.truncated = compared.truncated;
          left.parsed = compared.left; right.parsed = compared.right;
          result.isEqual = compared.diffs.length === 0 && !compared.truncated;
        } else if (mode === "string" && left.valid && right.valid && left.hash && right.hash) result.isEqual = left.hash === right.hash;
      } catch (error) { result.error = error instanceof Error ? error.message : "比对失败"; }
      if (!cancelled) { setState(result); setComputedInput(debounced); }
    }
    void compute();
    return () => { cancelled = true; };
  }, [debounced]);

  const handleModeChange = useCallback((m: CompareMode) => setMode(m), [setMode]);
  return { state, leftText, rightText, setLeftText, setRightText, handleModeChange, rules, setRules, pending: computedInput !== input };
}

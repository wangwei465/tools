"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useWorkbench } from "./WorkbenchProvider";
import { isJsonObject, isJsonNumber, parseJsonText, stringifyJson } from "@/lib/shared/json";

export function TransferMenu({ text, source, scalarList = false }: { text: string; source: string; scalarList?: boolean }) {
  const session = useWorkbench(), router = useRouter();
  const [open, setOpen] = useState(false);
  const shape = useMemo(() => {
    try {
      const value = parseJsonText(text);
      const objects = isJsonObject(value) ? [value] : Array.isArray(value) && value.length > 0 && value.every(isJsonObject) ? value : null;
      const scalars = Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === "string" || isJsonNumber(v)) ? value : null;
      return { value, objects, scalars, json: true };
    } catch { return { value: null, objects: null, scalars: null, json: false }; }
  }, [text]);
  const send = (target: string) => {
    if (target === "left" || target === "right") {
      session.set(`compare.${target}`, text);
      session.set(`compare.${target}.source`, source);
      session.set("compare.mode", shape.json ? "json" : "string");
      router.push("/compare");
    } else if (target === "jsonpath") {
      session.set("convert.JsonPathConverter.text", text);
      session.set("convert.active", "jsonpath");
      session.set("convert.source", source);
      router.push("/convert");
    } else if (target === "table") {
      const previous = session.get<Record<string, unknown>>("text.table") ?? {};
      session.set("text.table", { delimiter: ",", hasHeader: true, ...previous, input: stringifyJson(shape.objects, 2), from: "json", to: "csv" });
      session.set("text.active", "table"); session.set("text.source", source);
      router.push("/text-kit");
    } else if (target === "codegen") {
      session.set("text.codegen", { target: "typescript", ...session.get<Record<string, unknown>>("text.codegen"), input: text });
      session.set("text.active", "codegen"); session.set("text.source", source);
      router.push("/text-kit");
    } else {
      session.set("sql.inlist.input", shape.scalars!.map((value) => typeof value === "string" ? value : stringifyJson(value)).join("\n"));
      session.set("sql.inlist.quote", shape.scalars!.some((value) => typeof value === "string"));
      session.set("sql.inlist.splitMode", "newline");
      session.set("sql.active", "inlist"); session.set("sql.source", source);
      router.push("/sql-kit");
    }
    setOpen(false);
  };
  return <div className="transfer-menu" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false); }}>
    <button type="button" className="btn-tool" disabled={!text} aria-expanded={open} onClick={() => setOpen((v) => !v)}>送到工具 ▾</button>
    {open && <div className="transfer-options" role="menu" aria-label="选择目标工具">
      <button role="menuitem" onClick={() => send("left")}>左侧比对</button>
      <button role="menuitem" onClick={() => send("right")}>右侧比对</button>
      <button role="menuitem" disabled={!shape.json} title={!shape.json ? "需要合法 JSON" : ""} onClick={() => send("jsonpath")}>JSONPath 提取</button>
      <button role="menuitem" disabled={!shape.objects} title={!shape.objects ? "需要对象或对象数组" : ""} onClick={() => send("table")}>表格转换 / CSV</button>
      <button role="menuitem" disabled={!shape.objects} title={!shape.objects ? "需要对象或对象数组" : ""} onClick={() => send("codegen")}>类型代码生成</button>
      {scalarList && <button role="menuitem" disabled={!shape.scalars || shape.scalars.some((v) => typeof v === "string" && /[\r\n]/.test(v))} title="仅支持不含换行的字符串和数字列表" onClick={() => send("inlist")}>SQL IN 列表</button>}
    </div>}
  </div>;
}

export function SourceHint({ source }: { source: string }) {
  return source ? <span className="transfer-source">来自：{source} · 当前会话内保留</span> : null;
}

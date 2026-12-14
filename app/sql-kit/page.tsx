"use client";

import dynamic from "next/dynamic";
import { useSessionDraft } from "@/components/shell/WorkbenchProvider";
import { SourceHint } from "@/components/shell/TransferMenu";
import { FillPanel } from "@/components/sql-kit/FillPanel";

const FormatPanel = dynamic(() =>
  import("@/components/sql-kit/FormatPanel").then((m) => m.FormatPanel)
);
const InListPanel = dynamic(() =>
  import("@/components/sql-kit/InListPanel").then((m) => m.InListPanel)
);
const InsertPanel = dynamic(() =>
  import("@/components/sql-kit/InsertPanel").then((m) => m.InsertPanel)
);

/** 面板注册表：新增面板只需在此追加一条并提供组件。 */
const TABS = [
  { key: "fill", label: "参数填充", Comp: FillPanel },
  { key: "format", label: "格式化", Comp: FormatPanel },
  { key: "inlist", label: "IN 列表", Comp: InListPanel },
  { key: "insert", label: "INSERT 生成", Comp: InsertPanel },
] as const;

/**
 * SQL 工具。
 *
 * 单页多标签容器，全部为纯前端文本处理：不连数据库、不执行 SQL、不落库。
 * 非首屏面板（尤其是依赖 sql-formatter 的格式化面板）按首次切入动态加载，
 * 已访问的面板保持挂载并用 hidden 控制显隐，兼顾首屏体积与切走不丢输入。
 */
export default function SqlKitPage() {
  const [active, setActive] = useSessionDraft<(typeof TABS)[number]["key"]>("sql.active", "fill");
  const [visited, setVisited] = useSessionDraft<string[]>("sql.visited", ["fill"]);
  const [source] = useSessionDraft("sql.source", "");

  return (
    <div className="sqlk-page">
      <div className="sqlk-header">
        <h1 className="sqlk-title">SQL 工具</h1>
        <p className="sqlk-desc">
          参数填充 / 格式化 / IN 列表 / INSERT 生成 · 纯本地文本处理，不连接数据库、不执行任何语句。
        </p>
      </div>

      <div className="sqlk-tabs">
        <SourceHint source={source} />
        {TABS.map((t) => (
          <button
            key={t.key}
            className={`sqlk-tab${active === t.key ? " active" : ""}`}
            onClick={() => {
              setActive(t.key);
              setVisited((v) => (v.includes(t.key) ? v : [...v, t.key]));
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="sqlk-body">
        {TABS.filter((t) => visited.includes(t.key) || t.key === active).map((t) => (
          <div key={t.key} hidden={active !== t.key}>
            <t.Comp />
          </div>
        ))}
      </div>
    </div>
  );
}

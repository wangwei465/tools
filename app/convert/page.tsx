"use client";

import dynamic from "next/dynamic";
import { useSessionDraft } from "@/components/shell/WorkbenchProvider";
import { SourceHint } from "@/components/shell/TransferMenu";
import { JsonYamlConverter } from "@/components/convert/JsonYamlConverter";

const Base64Converter = dynamic(() =>
  import("@/components/convert/Base64Converter").then((m) => m.Base64Converter)
);
const UrlConverter = dynamic(() =>
  import("@/components/convert/UrlConverter").then((m) => m.UrlConverter)
);
const DateTimeConverter = dynamic(() =>
  import("@/components/convert/DateTimeConverter").then((m) => m.DateTimeConverter)
);
const UuidConverter = dynamic(() =>
  import("@/components/convert/UuidConverter").then((m) => m.UuidConverter)
);
const JwtConverter = dynamic(() =>
  import("@/components/convert/JwtConverter").then((m) => m.JwtConverter)
);
const RegexConverter = dynamic(() =>
  import("@/components/convert/RegexConverter").then((m) => m.RegexConverter)
);
const JsonPathConverter = dynamic(() =>
  import("@/components/convert/JsonPathConverter").then((m) => m.JsonPathConverter)
);
const IdConverter = dynamic(() =>
  import("@/components/convert/IdConverter").then((m) => m.IdConverter)
);
const RadixConverter = dynamic(() =>
  import("@/components/convert/RadixConverter").then((m) => m.RadixConverter)
);
const CronConverter = dynamic(() =>
  import("@/components/convert/CronConverter").then((m) => m.CronConverter)
);
const CharsetConverter = dynamic(() =>
  import("@/components/convert/CharsetConverter").then((m) => m.CharsetConverter)
);

/** 转换器注册表：新增转换器只需在此追加一条并提供组件。 */
const TABS = [
  { key: "json-yaml", label: "JSON ⇔ YAML", Comp: JsonYamlConverter },
  { key: "base64", label: "Base64", Comp: Base64Converter },
  { key: "url", label: "URL", Comp: UrlConverter },
  { key: "datetime", label: "时间戳", Comp: DateTimeConverter },
  { key: "uuid", label: "UUID", Comp: UuidConverter },
  { key: "jwt", label: "JWT", Comp: JwtConverter },
  { key: "regex", label: "正则", Comp: RegexConverter },
  { key: "jsonpath", label: "JSONPath", Comp: JsonPathConverter },
  { key: "id", label: "ID 解析", Comp: IdConverter },
  { key: "radix", label: "进制运算", Comp: RadixConverter },
  { key: "cron", label: "Cron", Comp: CronConverter },
  { key: "charset", label: "编码排查", Comp: CharsetConverter },
] as const;

/**
 * 编码转换工具。
 *
 * 单页多标签容器：全部客户端计算、不落库、不发网络请求。
 * 非首屏标签按首次切入动态加载，已访问过的标签保持挂载以保留用户输入状态。
 */
export default function ConvertPage() {
  const [active, setActive] = useSessionDraft<(typeof TABS)[number]["key"]>("convert.active", "json-yaml");
  const [visited, setVisited] = useSessionDraft<string[]>("convert.visited", ["json-yaml"]);
  const [source] = useSessionDraft("convert.source", "");

  return (
    <div className="conv-page">
      <div className="conv-header">
        <h1 className="conv-title">编码转换</h1>
        <p className="conv-desc">多合一开发者转换面板 · 纯本地计算，不上传任何数据。</p>
        <SourceHint source={source} />
      </div>

      <div className="conv-tabs">
        {TABS.map((t) => (
          <button
            key={t.key}
            className={`conv-tab${active === t.key ? " active" : ""}`}
            onClick={() => {
              setActive(t.key);
              setVisited((v) => (v.includes(t.key) ? v : [...v, t.key]));
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="conv-body">
        {TABS.filter((t) => visited.includes(t.key) || t.key === active).map((t) => (
          <div key={t.key} hidden={active !== t.key}>
            <t.Comp />
          </div>
        ))}
      </div>
    </div>
  );
}

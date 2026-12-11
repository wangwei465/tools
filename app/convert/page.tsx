"use client";

import { useSessionDraft } from "@/components/shell/WorkbenchProvider";
import { SourceHint } from "@/components/shell/TransferMenu";
import { JsonYamlConverter } from "@/components/convert/JsonYamlConverter";
import { Base64Converter } from "@/components/convert/Base64Converter";
import { UrlConverter } from "@/components/convert/UrlConverter";
import { DateTimeConverter } from "@/components/convert/DateTimeConverter";
import { UuidConverter } from "@/components/convert/UuidConverter";
import { JwtConverter } from "@/components/convert/JwtConverter";
import { RegexConverter } from "@/components/convert/RegexConverter";
import { JsonPathConverter } from "@/components/convert/JsonPathConverter";
import { IdConverter } from "@/components/convert/IdConverter";
import { RadixConverter } from "@/components/convert/RadixConverter";
import { CronConverter } from "@/components/convert/CronConverter";
import { CharsetConverter } from "@/components/convert/CharsetConverter";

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
 * 单页多标签容器：八个纯前端转换器，全部客户端计算、不落库、不发网络请求。
 * 切换标签仅换渲染的转换器，各转换器状态互不干扰。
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
            onClick={() => { setActive(t.key); setVisited((v) => v.includes(t.key) ? v : [...v, t.key]); }}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="conv-body">
        {TABS.filter((t) => visited.includes(t.key) || t.key === active).map((t) => <div key={t.key} hidden={active !== t.key}><t.Comp /></div>)}
      </div>
    </div>
  );
}

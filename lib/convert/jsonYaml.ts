// js-yaml v5 为 ESM 具名导出、无 default 导出，须用命名空间导入
import * as yaml from "js-yaml";
import { ConvertResult, ok, err, errMessage } from "./result";
import { parseJsonText, stringifyJson, formatJsonText, isLosslessNumber } from "@/lib/shared/json";

// Override YAML numeric tags so round trips never pass through a rounded number.
const exactInt = yaml.defineScalarTag(yaml.intCoreTag.tagName, {
  implicit: true, implicitFirstChars: yaml.intCoreTag.implicitFirstChars,
  resolve: (source, explicit, tag) => {
    if (!/^[+-]?(?:\d+|0x[\da-fA-F]+|0o[0-7]+)$/.test(source) && yaml.intCoreTag.resolve(source, explicit, tag) === yaml.NOT_RESOLVED) return yaml.NOT_RESOLVED;
    const negative = source.startsWith("-");
    const unsigned = source.replace(/^[+-]/, "");
    return parseJsonText(String((negative ? -1n : 1n) * BigInt(unsigned)));
  },
  identify: (value) => (isLosslessNumber(value) && /^-?\d+$/.test(value.value)) || !!yaml.intCoreTag.identify?.(value),
  represent: (value) => isLosslessNumber(value) ? value.value : yaml.intCoreTag.represent(value),
});
const exactFloat = yaml.defineScalarTag(yaml.floatCoreTag.tagName, {
  implicit: true, implicitFirstChars: yaml.floatCoreTag.implicitFirstChars,
  resolve: (source, explicit, tag) => {
    const normalized = source.replace(/^\+/, "").replace(/^(-?)\./, "$10.").replace(/\.(?=[eE]|$)/, ".0");
    if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(normalized) && yaml.floatCoreTag.resolve(source, explicit, tag) === yaml.NOT_RESOLVED) return yaml.NOT_RESOLVED;
    try { return parseJsonText(normalized); } catch { throw new Error(`YAML 数值 ${source} 无法无损转换为 JSON`); }
  },
  identify: (value) => (isLosslessNumber(value) && !/^-?\d+$/.test(value.value)) || !!yaml.floatCoreTag.identify?.(value),
  represent: (value) => isLosslessNumber(value) ? value.value : yaml.floatCoreTag.represent(value),
});
const exactSchema = yaml.CORE_SCHEMA.withTags(exactInt, exactFloat);

/**
 * JSON ⇔ YAML 互转 + JSON 美化/压缩/校验。
 *
 * YAML 依赖 js-yaml v5：load 默认使用安全 schema（不构造任意类型），dump 输出块风格。
 * 所有函数对非法输入返回 { ok:false, error }，不抛异常。
 */

/** JSON 文本 → YAML 文本。 */
export function jsonToYaml(input: string): ConvertResult {
  if (!input.trim()) return err("请输入 JSON");
  let parsed: unknown;
  try {
    parsed = parseJsonText(input);
  } catch (e) {
    return err(`JSON 解析失败：${errMessage(e)}`);
  }
  try {
    // indent 2 与工具内其他 JSON 缩进保持一致；lineWidth -1 关闭自动折行避免长字符串被拆
    return ok(yaml.dump(parsed, { indent: 2, lineWidth: -1, schema: exactSchema }));
  } catch (e) {
    return err(`YAML 生成失败：${errMessage(e)}`);
  }
}

/** YAML 文本 → JSON 文本（美化，缩进 2）。 */
export function yamlToJson(input: string): ConvertResult {
  if (!input.trim()) return err("请输入 YAML");
  let parsed: unknown;
  try {
    parsed = yaml.load(input, { schema: exactSchema });
  } catch (e) {
    return err(`YAML 解析失败：${errMessage(e)}`);
  }
  try {
    return ok(stringifyJson(parsed, 2));
  } catch (e) {
    // 循环引用等极端情况
    return err(`JSON 生成失败：${errMessage(e)}`);
  }
}

/** JSON 美化（缩进 2）。 */
export function formatJson(input: string): ConvertResult {
  if (!input.trim()) return err("请输入 JSON");
  try {
    return ok(formatJsonText(input));
  } catch (e) {
    return err(`JSON 解析失败：${errMessage(e)}`);
  }
}

/** JSON 压缩（单行）。 */
export function minifyJson(input: string): ConvertResult {
  if (!input.trim()) return err("请输入 JSON");
  try {
    return ok(formatJsonText(input, 0));
  } catch (e) {
    return err(`JSON 解析失败：${errMessage(e)}`);
  }
}

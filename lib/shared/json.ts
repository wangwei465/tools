import { parse, stringify, isSafeNumber, isLosslessNumber, LosslessNumber } from "lossless-json";

export { isLosslessNumber, LosslessNumber };
export type JsonNumber = number | LosslessNumber;
export type JsonValue = null | boolean | string | JsonNumber | JsonValue[] | { [key: string]: JsonValue };

/** Preserve information that native JSON.parse would round, overflow or underflow. */
export function parseJsonText(text: string): JsonValue {
  return parse(text, undefined, {
    parseNumber: (value) => isSafeNumber(value) ? Number(value) : new LosslessNumber(value),
  }) as JsonValue;
}

export function stringifyJson(value: unknown, space?: number): string {
  return stringify(value, undefined, space) ?? "undefined";
}

export function formatJsonText(text: string, space = 2): string {
  return stringifyJson(parseJsonText(text), space);
}

export function isJsonObject(value: unknown): value is { [key: string]: JsonValue } {
  return value !== null && typeof value === "object" && !Array.isArray(value) && !isLosslessNumber(value);
}

export function isJsonNumber(value: unknown): value is JsonNumber {
  return typeof value === "number" || isLosslessNumber(value);
}

/** Compact exact decimal representation. The exponent never needs expanding. */
export function decimalParts(value: JsonNumber | string): { coefficient: bigint; exponent: bigint } {
  const raw = typeof value === "string" ? value : isLosslessNumber(value) ? value.value : String(value);
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(raw);
  if (!match) throw new Error("请输入合法的非负数值容差");
  let digits = (match[2] + (match[3] ?? "")).replace(/^0+/, "");
  if (!digits) return { coefficient: 0n, exponent: 0n };
  let exponent = BigInt(match[4] ?? "0") - BigInt(match[3]?.length ?? 0);
  const trailing = /0+$/.exec(digits)?.[0].length ?? 0;
  if (trailing) { digits = digits.slice(0, -trailing); exponent += BigInt(trailing); }
  return { coefficient: BigInt((match[1] || "") + digits), exponent };
}

export function canonicalNumber(value: JsonNumber): LosslessNumber {
  const { coefficient, exponent } = decimalParts(value);
  return new LosslessNumber(`${coefficient}${exponent === 0n ? "" : `e${exponent}`}`);
}

export function numbersWithinTolerance(a: JsonNumber, b: JsonNumber, tolerance: string): boolean {
  const x = decimalParts(a), y = decimalParts(b), t = decimalParts(tolerance);
  if (t.coefficient < 0n) throw new Error("数值容差不能为负数");
  if (x.coefficient === y.coefficient && x.exponent === y.exponent) return true;
  if (t.coefficient === 0n) return false;
  // Avoid enormous powers for adversarial scientific notation; exact mode has no expansion.
  const exponent = [x.exponent, y.exponent, t.exponent].reduce((a, b) => a < b ? a : b);
  const scale = (p: typeof x) => {
    const gap = p.exponent - exponent;
    if (gap > 10_000n) throw new Error("数字指数跨度过大，无法应用容差，请改用精确比对");
    return p.coefficient * 10n ** gap;
  };
  const delta = scale(x) - scale(y);
  return (delta < 0n ? -delta : delta) <= scale(t);
}

/** Dot identifiers stay readable; other keys use unambiguous JSON bracket notation. */
export function joinJsonPath(base: string, key: string | number): string {
  if (typeof key === "number") return `${base}[${key}]`;
  return /^[A-Za-z_$][\w$]*$/.test(key) ? (base ? `${base}.${key}` : key) : `${base}[${JSON.stringify(key)}]`;
}

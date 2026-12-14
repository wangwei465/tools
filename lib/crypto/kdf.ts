import { pbkdf2, pbkdf2Sync, scrypt, scryptSync, type ScryptOptions } from "node:crypto";
import {
  CryptoResult,
  InputEncoding,
  OutputEncoding,
  decodeInput,
  encodeOutput,
  err,
  ok,
} from "./types";
import { HASH_ALGORITHMS, HashAlgorithm } from "./hash";
import { readableError } from "./errors";

function pbkdf2Async(
  password: Buffer,
  salt: Buffer,
  iterations: number,
  keylen: number,
  digest: string
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    pbkdf2(password, salt, iterations, keylen, digest, (e, dk) =>
      e ? reject(e) : resolve(dk)
    );
  });
}

function scryptAsync(
  password: Buffer,
  salt: Buffer,
  keylen: number,
  options: ScryptOptions
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keylen, options, (e, dk) => (e ? reject(e) : resolve(dk)));
  });
}

/**
 * 密钥派生：PBKDF2 与 scrypt。
 *
 * 用于口令哈希与比对场景。之所以是这两个而非 bcrypt：
 * node:crypto 原生提供它们，无需引入第三方依赖。
 */

export type KdfAlgorithm = "pbkdf2" | "scrypt";

/** scrypt 的默认内存/并行参数，取 Node 自身的默认值。 */
const SCRYPT_DEFAULT_R = 8;
const SCRYPT_DEFAULT_P = 1;
const SCRYPT_MAXMEM = 256 * 1024 * 1024;

/** 计算量护栏：防止误填或恶意参数阻塞服务进程或 OOM。 */
export const MAX_KEY_LENGTH = 1024;
export const MAX_PBKDF2_ITERATIONS = 2_000_000;
export const MAX_SCRYPT_COST = 131_072; // 2^17（r=8 时约占 128MB 内存）

export interface KdfParams {
  algorithm: KdfAlgorithm;
  password: string;
  salt: string;
  saltEncoding: InputEncoding;
  /** 派生输出字节数 */
  keyLength: number;
  /** PBKDF2 迭代次数 */
  iterations?: number;
  /** PBKDF2 摘要算法 */
  digest?: HashAlgorithm;
  /** scrypt 的 cost 参数 N，必须是大于 1 的 2 的幂 */
  cost?: number;
  outputEncoding: OutputEncoding;
}

/** 正整数校验，错误信息带上字段名与实际值便于定位。 */
function requirePositiveInt(value: unknown, label: string): CryptoResult<number> {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    return err(`${label}必须是正整数，当前为 ${String(value)}`);
  }
  return ok(value);
}

type ValidatedKdf =
  | {
      algorithm: "pbkdf2";
      pwd: Buffer;
      salt: Buffer;
      iterations: number;
      keyLength: number;
      digest: HashAlgorithm;
      outputEncoding: OutputEncoding;
    }
  | {
      algorithm: "scrypt";
      pwd: Buffer;
      salt: Buffer;
      cost: number;
      keyLength: number;
      outputEncoding: OutputEncoding;
    };

function validateKdf(params: KdfParams): CryptoResult<ValidatedKdf> {
  if (!params.password) return err("口令不能为空");

  const salt = decodeInput(params.salt, params.saltEncoding, "盐值");
  if (!salt.ok) return err(salt.error!);

  const keyLength = requirePositiveInt(params.keyLength, "输出长度");
  if (!keyLength.ok) return err(keyLength.error!);
  if (keyLength.value! > MAX_KEY_LENGTH) {
    return err(`输出长度超过上限（最大 ${MAX_KEY_LENGTH} 字节，当前 ${keyLength.value}）`);
  }

  const pwd = Buffer.from(params.password, "utf8");

  if (params.algorithm === "pbkdf2") {
    const iterations = requirePositiveInt(params.iterations, "迭代次数");
    if (!iterations.ok) return err(iterations.error!);
    if (iterations.value! > MAX_PBKDF2_ITERATIONS) {
      return err(`迭代次数超过上限（最大 ${MAX_PBKDF2_ITERATIONS}，当前 ${iterations.value}）`);
    }

    const digest = params.digest ?? "sha256";
    if (!HASH_ALGORITHMS.includes(digest)) {
      return err(`不受支持的摘要算法：${digest}`);
    }
    return ok({
      algorithm: "pbkdf2",
      pwd,
      salt: salt.value!,
      iterations: iterations.value!,
      keyLength: keyLength.value!,
      digest,
      outputEncoding: params.outputEncoding,
    });
  }

  if (params.algorithm === "scrypt") {
    const cost = requirePositiveInt(params.cost, "cost 参数");
    if (!cost.ok) return err(cost.error!);
    // Node 要求 N 为大于 1 的 2 的幂，否则抛出难以理解的底层错误，故前置拦截
    if (cost.value! < 2 || (cost.value! & (cost.value! - 1)) !== 0) {
      return err(`cost 参数必须是大于 1 的 2 的幂（如 1024、16384），当前为 ${cost.value}`);
    }
    if (cost.value! > MAX_SCRYPT_COST) {
      return err(`cost 参数超过上限（最大 ${MAX_SCRYPT_COST}，当前 ${cost.value}）`);
    }
    return ok({
      algorithm: "scrypt",
      pwd,
      salt: salt.value!,
      cost: cost.value!,
      keyLength: keyLength.value!,
      outputEncoding: params.outputEncoding,
    });
  }

  return err(`不受支持的派生算法：${params.algorithm}`);
}

export function derive(params: KdfParams): CryptoResult<string> {
  const checked = validateKdf(params);
  if (!checked.ok) return err(checked.error!);
  const v = checked.value!;

  try {
    if (v.algorithm === "pbkdf2") {
      const dk = pbkdf2Sync(v.pwd, v.salt, v.iterations, v.keyLength, v.digest);
      return ok(encodeOutput(dk, v.outputEncoding));
    }
    const dk = scryptSync(v.pwd, v.salt, v.keyLength, {
      N: v.cost,
      r: SCRYPT_DEFAULT_R,
      p: SCRYPT_DEFAULT_P,
      maxmem: SCRYPT_MAXMEM,
    });
    return ok(encodeOutput(dk, v.outputEncoding));
  } catch (e) {
    return err(readableError(e, "密钥派生失败"));
  }
}

/** 异步版本：在 libuv 线程池执行 PBKDF2/scrypt，避免阻塞 HTTP 服务主事件循环。 */
export async function deriveAsync(params: KdfParams): Promise<CryptoResult<string>> {
  const checked = validateKdf(params);
  if (!checked.ok) return err(checked.error!);
  const v = checked.value!;

  try {
    if (v.algorithm === "pbkdf2") {
      const dk = await pbkdf2Async(v.pwd, v.salt, v.iterations, v.keyLength, v.digest);
      return ok(encodeOutput(dk, v.outputEncoding));
    }
    const dk = await scryptAsync(v.pwd, v.salt, v.keyLength, {
      N: v.cost,
      r: SCRYPT_DEFAULT_R,
      p: SCRYPT_DEFAULT_P,
      maxmem: SCRYPT_MAXMEM,
    });
    return ok(encodeOutput(dk, v.outputEncoding));
  } catch (e) {
    return err(readableError(e, "密钥派生失败"));
  }
}

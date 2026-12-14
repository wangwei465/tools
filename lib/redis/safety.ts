/**
 * 命令安全分类（服务端硬编码白/黑名单，不信任前端）。
 *
 * 两级闸门：
 * - 写命令（WRITE）：只读模式下一律拦截。
 * - 危险命令（DANGEROUS）：任何模式下都需二次确认（confirm=true）才放行。
 *
 * 判定基于命令首 token（大小写不敏感）。名单力求覆盖常用命令，
 * 未收录的未知命令按「非写、非危险」放行——本地工具默认信任操作者，
 * 生产风险由只读模式 + 危险名单双重兜底。
 *
 * 复合命令例外（SLOWLOG）：首 token 无法区分子命令，需读第二个 token——
 * `SLOWLOG RESET` 清空慢日志视为危险写（只读拦截 + 二次确认），
 * `SLOWLOG GET/LEN` 为只读放行。故 isWriteCommand/isDangerousCommand 接收完整命令串。
 */

/** 会修改数据 / 状态的命令：只读模式拦截。 */
const WRITE_COMMANDS = new Set([
  // string
  "set", "setex", "psetex", "setnx", "setrange", "append", "getset", "getdel", "getex",
  "incr", "incrby", "incrbyfloat", "decr", "decrby", "mset", "msetnx", "setbit", "bitfield",
  // 通用键
  "del", "unlink", "expire", "pexpire", "expireat", "pexpireat", "persist",
  "rename", "renamenx", "move", "copy", "restore", "sort",
  // hash
  "hset", "hmset", "hsetnx", "hdel", "hincrby", "hincrbyfloat",
  // list
  "lpush", "lpushx", "rpush", "rpushx", "lpop", "rpop", "lset", "lrem",
  "linsert", "ltrim", "rpoplpush", "lmove", "blmove", "blpop", "brpop", "lmpop", "blmpop",
  // set
  "sadd", "srem", "spop", "smove", "sdiffstore", "sinterstore", "sunionstore",
  // zset
  "zadd", "zrem", "zincrby", "zpopmin", "zpopmax", "zmpop", "bzmpop",
  "zremrangebyrank", "zremrangebyscore", "zremrangebylex",
  "zdiffstore", "zinterstore", "zunionstore",
  // stream
  "xadd", "xdel", "xtrim", "xsetid", "xgroup", "xack", "xclaim", "xautoclaim",
  // pubsub / 位图 / HLL / geo
  "publish", "spublish", "bitop", "pfadd", "pfmerge", "geoadd",
]);

/** 高危命令：清库 / 改配置 / 停机 / 脚本 / 权限 / 迁移等，需二次确认。 */
const DANGEROUS_COMMANDS = new Set([
  "flushall", "flushdb", "swapdb",
  "config", "shutdown", "debug", "reset",
  "eval", "evalsha", "fcall", "script", "function",
  "acl", "client", "module",
  "migrate", "restore",
  "replicaof", "slaveof", "failover",
  "save", "bgsave", "bgrewriteaof",
  "cluster", "monitor",
  "keys", // 生产阻塞主线程，视为危险
]);

/**
 * Redis 命令分词（兼容 redis-cli 风格单/双引号与反斜杠转义）。
 * 未闭合引号优雅收集剩余字符，不抛异常。
 */
export function tokenizeRedisCommand(input: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  const len = input.length;

  while (i < len) {
    while (i < len && /\s/.test(input[i])) i++;
    if (i >= len) break;

    const ch = input[i];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      let buf = "";
      while (i < len && input[i] !== quote) {
        if (input[i] === "\\" && i + 1 < len) {
          const next = input[i + 1];
          if (quote === '"') {
            if (next === "n") buf += "\n";
            else if (next === "r") buf += "\r";
            else if (next === "t") buf += "\t";
            else if (next === '"' || next === "\\") buf += next;
            else buf += "\\" + next;
          } else {
            buf += next === "'" || next === "\\" ? next : "\\" + next;
          }
          i += 2;
        } else {
          buf += input[i++];
        }
      }
      if (i < len && input[i] === quote) i++;
      tokens.push(buf);
    } else {
      let buf = "";
      while (i < len && !/\s/.test(input[i])) {
        buf += input[i++];
      }
      tokens.push(buf);
    }
  }
  return tokens;
}

/** 提取命令首 token（小写，先经引号分词以防 `"FLUSHALL"` 绕过）。 */
export function commandName(command: string): string {
  return (tokenizeRedisCommand(command)[0] ?? "").toLowerCase();
}

/**
 * SLOWLOG 子命令判定：仅 `RESET` 改状态（清空慢日志）视为危险写，
 * `GET`/`LEN` 只读放行。复合命令需读第二个 token。
 */
function isSlowlogReset(command: string): boolean {
  return (tokenizeRedisCommand(command)[1] ?? "").toLowerCase() === "reset";
}

/** 是否写命令（危险命令同属写命令，均改状态）。入参为完整命令串。 */
export function isWriteCommand(command: string): boolean {
  const name = commandName(command);
  if (name === "slowlog") return isSlowlogReset(command); // 仅 RESET 属写，只读拦截
  return WRITE_COMMANDS.has(name) || DANGEROUS_COMMANDS.has(name);
}

/** 是否危险命令（任何模式都需二次确认）。入参为完整命令串。 */
export function isDangerousCommand(command: string): boolean {
  const name = commandName(command);
  if (name === "slowlog") return isSlowlogReset(command); // 仅 RESET 危险
  return DANGEROUS_COMMANDS.has(name);
}

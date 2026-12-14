import { describe, it, expect } from "vitest";
import {
  commandName,
  isWriteCommand,
  isDangerousCommand,
  tokenizeRedisCommand,
} from "./safety";

describe("safety 命令分类", () => {
  it("普通读命令放行", () => {
    expect(isWriteCommand("get foo")).toBe(false);
    expect(isDangerousCommand("get foo")).toBe(false);
  });

  it("写命令被识别为写、非危险", () => {
    expect(isWriteCommand("set foo bar")).toBe(true);
    expect(isDangerousCommand("set foo bar")).toBe(false);
    expect(isWriteCommand("publish ch msg")).toBe(true);
    expect(isWriteCommand("xack stream group 1-0")).toBe(true);
    expect(isWriteCommand("bitfield k SET u8 0 1")).toBe(true);
  });

  it("危险命令需确认且同属写", () => {
    expect(isDangerousCommand("flushall")).toBe(true);
    expect(isWriteCommand("flushall")).toBe(true);
  });

  it("Lua 脚本与服务端管理命令被判为危险且属写（防止只读绕过）", () => {
    for (const cmd of [
      "eval \"redis.call('FLUSHALL')\" 0",
      "evalsha deadbeef 0",
      "fcall myfunc 0",
      "script flush",
      "function load '#!lua name=mylib'",
      "acl setuser u on",
      "client kill 127.0.0.1:1234",
      "module load /tmp/x.so",
    ]) {
      expect(isDangerousCommand(cmd)).toBe(true);
      expect(isWriteCommand(cmd)).toBe(true);
    }
  });

  it("引号包裹的命令名无法绕过闸门", () => {
    expect(commandName('"FLUSHALL"')).toBe("flushall");
    expect(isDangerousCommand('"FLUSHALL"')).toBe(true);
    expect(isWriteCommand("'SET' k v")).toBe(true);
    expect(isDangerousCommand('"SLOWLOG" "RESET"')).toBe(true);
  });

  describe("tokenizeRedisCommand", () => {
    it("解析双引号内的转义引号与反斜杠", () => {
      expect(tokenizeRedisCommand('SET key "{\\"id\\":1}"')).toEqual(["SET", "key", '{"id":1}']);
      expect(tokenizeRedisCommand('SET path "C:\\\\temp"')).toEqual(["SET", "path", "C:\\temp"]);
    });

    it("解析单引号与空字符串参数", () => {
      expect(tokenizeRedisCommand("SET k ''")).toEqual(["SET", "k", ""]);
      expect(tokenizeRedisCommand("SET k 'it\\'s ok'")).toEqual(["SET", "k", "it's ok"]);
    });

    it("未闭合引号优雅收集剩余文本而不抛异常", () => {
      expect(tokenizeRedisCommand('SET k "hello world')).toEqual(["SET", "k", "hello world"]);
    });
  });

  // SLOWLOG 是复合命令：仅 RESET 危险，GET/LEN 只读放行（判定读第二个 token）
  describe("SLOWLOG 子命令感知", () => {
    it("slowlog get 只读放行", () => {
      expect(isWriteCommand("slowlog get")).toBe(false);
      expect(isDangerousCommand("slowlog get")).toBe(false);
    });

    it("slowlog get 带条数只读放行", () => {
      expect(isWriteCommand("slowlog get 128")).toBe(false);
      expect(isDangerousCommand("slowlog get 128")).toBe(false);
    });

    it("slowlog len 只读放行", () => {
      expect(isWriteCommand("slowlog len")).toBe(false);
      expect(isDangerousCommand("slowlog len")).toBe(false);
    });

    it("slowlog reset 危险且属写（只读拦截）", () => {
      expect(isDangerousCommand("slowlog reset")).toBe(true);
      expect(isWriteCommand("slowlog reset")).toBe(true);
    });

    it("大小写与多余空白不敏感", () => {
      expect(isDangerousCommand("SLOWLOG   RESET")).toBe(true);
      expect(isWriteCommand("  SLOWLOG GET ")).toBe(false);
    });
  });

  it("commandName 取首 token 小写", () => {
    expect(commandName("  SLOWLOG GET 10 ")).toBe("slowlog");
  });
});

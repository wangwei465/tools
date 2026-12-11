import { createServer, type Server, type RequestListener, type IncomingMessage, type ServerResponse } from "node:http";
import { afterEach, describe, it, expect, vi } from "vitest";
import { fetchText } from "./http";

const servers: Server[] = [];
async function fixture(handler: RequestListener) {
  const server = createServer(handler); servers.push(server);
  await new Promise<void>((resolve) => server.listen(0,"127.0.0.1",resolve));
  const address = server.address() as {port:number};
  return `http://127.0.0.1:${address.port}`;
}
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
const options = {timeoutMs:1000,maxBytes:1024};
describe("HTTP 完整生命周期", () => {
  it("统计完整响应体耗时", async () => {
    const url = await fixture((_req,res) => { res.writeHead(200); res.write("a"); setTimeout(() => res.end("b"),80); });
    const r = await fetchText(url,{},options);
    expect(r.body).toBe("ab"); expect(r.size).toBe(2);
    expect(r.timeMs-r.ttfbMs).toBeGreaterThanOrEqual(60);
  });
  it("响应头到达后超时仍会中止上游", async () => {
    const closed = vi.fn();
    const url = await fixture((_req,res) => { res.writeHead(200);res.write("a");res.on("close",closed); });
    await expect(fetchText(url,{}, {...options,timeoutMs:80})).rejects.toMatchObject({code:"timeout"});
    await vi.waitFor(() => expect(closed).toHaveBeenCalled());
  });
  it("取消请求会中止读取", async () => {
    const controller = new AbortController(), closed = vi.fn();
    const url = await fixture((_req,res) => { res.write("a");res.on("close",closed);setTimeout(() => controller.abort(),40); });
    await expect(fetchText(url,{}, {...options,signal:controller.signal})).rejects.toMatchObject({code:"cancelled"});
    await vi.waitFor(() => expect(closed).toHaveBeenCalled());
  });
  it("发起前已取消也不请求目标", async () => {
    const handler = vi.fn((_req: IncomingMessage, res: ServerResponse) => res.end("ok"));
    const url = await fixture(handler);const controller = new AbortController();controller.abort();
    await expect(fetchText(url,{}, {...options,signal:controller.signal})).rejects.toMatchObject({code:"cancelled"});
    expect(handler).not.toHaveBeenCalled();
  });
  it("超限停止读取且不悄悄截断", async () => {
    const url = await fixture((_req,res) => res.end("12345"));
    await expect(fetchText(url,{}, {...options,maxBytes:3})).rejects.toMatchObject({code:"too-large"});
  });
  it("响应流中断转为读取错误", async () => {
    const url = await fixture((_req,res) => {res.write("a");setTimeout(() => res.destroy(),20);});
    await expect(fetchText(url,{},options)).rejects.toMatchObject({code:"read"});
  });
  it("非 2xx 兼容两种代理行为", async () => {
    const url = await fixture((_req,res) => {res.writeHead(418);res.end("tea");});
    expect((await fetchText(url,{},options)).response.status).toBe(418);
    await expect(fetchText(url,{}, {...options,requireOk:true})).rejects.toMatchObject({code:"http"});
  });
});

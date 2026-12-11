# 验证记录

- 全量 Vitest：48 个测试文件、847 项测试通过（原 822 项，新增 25 项）。覆盖长整数/小数、原型字段、特殊路径、规则、容差、截断及真实 HTTP 慢流/取消/中断。
- TypeScript `npx tsc --noEmit --incremental false` 通过；生产构建内的类型检查通过。
- `openspec validate improve-tool-workflows --strict` 通过。
- Chromium 浏览器验证：长整数差异、根级 null 树形结果、忽略字段/数组按 id 对齐/数值容差、规则一致显示、JSON 报告下载、转换标签及跨路由草稿恢复、JSONPath → SQL IN、接口响应 → 左侧比对且右侧内容保留、刷新清空会话草稿。
- Chromium 数据源模拟验证：查询结果 → CSV、类型代码生成，9007199254740993 在各步骤保留原值；没有浏览器页面异常。
- 查看规则面板与数据传递截图确认布局。浏览器验证使用独立 `TOOLS_DATA_DIR`，服务由 with_server.py 管理并退出；3107 端口没有残留监听。
- 既有 data/app.db、WAL、SHM 的 SHA-256 在验证前后完全相同。

## 已记录的限制

- JSONPath 普通路径和输出保留数值精度；当前求值库的过滤表达式使用 JavaScript number，遇到无法精确计算的文档数值/表达式常量时明确拒绝，避免返回错误匹配。
- 精确 hash 与按规则结论可以不同，界面及导出报告明确记录规则。
- npm audit 报告既有依赖 12 项公告（3 moderate / 4 high / 5 critical），包含 Next.js、MongoDB、Vitest 等；新增 lossless-json 未被列入。升级这些依赖及框架兼容验证作为后续独立工作，本次未执行强制修复。

## ADDED Requirements

### Requirement: 会话草稿保留
编码转换 SHALL 保留已访问标签的输入与选项；同一浏览器会话内切换主工具后返回 SHALL 恢复转换草稿，刷新 SHALL 清空。草稿 MUST NOT 持久化或上传。

#### Scenario: 切换标签后返回
- **WHEN** 用户填写 JSONPath 并切到 Base64 后返回
- **THEN** 原 JSON 与表达式保持不变

#### Scenario: 路由切换后返回
- **WHEN** 用户离开编码转换并返回
- **THEN** 已访问标签的草稿及激活标签恢复

### Requirement: JSON 无损输出
编码转换的 JSON 美化、压缩及 JSONPath 输出 SHALL 保留数字信息；不可无损转换的 YAML 场景 SHALL 给出错误，不静默舍入。

#### Scenario: 保留长整数
- **WHEN** 用户格式化或提取含长整数的 JSON
- **THEN** 输出保留原数字字面量与精度，不变为舍入数字或带引号字符串

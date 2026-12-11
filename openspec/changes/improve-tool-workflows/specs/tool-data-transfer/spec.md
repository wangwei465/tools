## ADDED Requirements

### Requirement: 会话内跨工具传递
系统 SHALL 支持把接口响应和数据源结果送到左右比对、JSONPath、表格转换或类型生成，SHALL 支持把 JSONPath 命中值送到 SQL IN 列表；传递内容 MUST 仅存于会话内存，MUST NOT 写入 URL、持久存储或后端。

#### Scenario: 送到左右比对
- **WHEN** 用户分别把两次接口响应送到左侧与右侧比对
- **THEN** 两侧输入分别保留，目标自动进入 JSON 模式并显示来源

#### Scenario: JSONPath 结果生成 IN 列表
- **WHEN** 用户把命中的标量列表送到 SQL IN 列表
- **THEN** 目标标签自动打开并填入逐行数值或文本，长整数保持精度

#### Scenario: 刷新释放数据
- **WHEN** 用户刷新浏览器
- **THEN** 内存传递内容及会话草稿被清空，不从后端或浏览器持久存储恢复

#### Scenario: 不兼容的目标
- **WHEN** 当前内容不是对象或对象数组
- **THEN** 表格转换或类型生成目标不可用并说明原因

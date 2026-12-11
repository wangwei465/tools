## MODIFIED Requirements

### Requirement: 一致性判定
数据比对工具 SHALL 给出“一致”或“不一致”的明确结论；默认精确比较时依据精确规范化内容，启用规则时依据规则比较结果，SHALL 明示 hash 仍为精确内容摘要。

#### Scenario: hash 一致
- **WHEN** 两侧精确规范化内容相等
- **THEN** 系统显示“一致”结论

#### Scenario: hash 不一致
- **WHEN** 默认规则下两侧 hash 不同
- **THEN** 系统显示“不一致”并展示差异明细

#### Scenario: 启用容差或忽略规则
- **WHEN** 两侧原始内容不同但按生效规则没有差异
- **THEN** 系统显示“按规则一致”，保留各自精确 hash 并显示规则说明

### Requirement: JSON 规范化规则
规范化 SHALL 对对象 key 排序、压缩无意义空白、保持数值精度与所有自有键。默认数组顺序 MUST 保持敏感。特殊键路径 MUST 使用不歧义的括号表示。

#### Scenario: 对象 key 顺序无关
- **WHEN** 两侧对象仅 key 顺序不同
- **THEN** 规范化后判定为相等

#### Scenario: 数组顺序敏感
- **WHEN** 默认规则下数组元素顺序不同
- **THEN** 规范化后判定为不同

#### Scenario: 长整数和特殊字段
- **WHEN** 两侧相邻长整数不同或 `__proto__` 字段不同
- **THEN** 系统保留原值并准确列出差异，不舍入或丢弃字段

#### Scenario: 根级 null
- **WHEN** 两侧分别为 null 和非 null
- **THEN** 系统在根路径展示差异

## ADDED Requirements

### Requirement: 智能比对规则与报告
系统 SHALL 提供忽略字段路径、数组无序/按标识字段对齐、精确绝对数值容差，SHALL 明示生效规则，SHALL 导出含规则及原值的 JSON 差异报告。

#### Scenario: 忽略字段
- **WHEN** 用户配置 `updatedAt` 或 `items[*].updatedAt`
- **THEN** 相应路径不参与差异判断

#### Scenario: 按标识字段对齐
- **WHEN** 用户选择按 id 对齐且数组包含唯一的 id
- **THEN** 系统比较相同 id 的元素，不因顺序变化产生差异

#### Scenario: 标识字段重复或缺失
- **WHEN** 按字段对齐的对象数组含重复或缺失的标识
- **THEN** 系统报错，暂停结论与报告导出

#### Scenario: 数值容差
- **WHEN** 数值绝对差不超过用户配置的非负容差
- **THEN** 该值不产生差异；数值字符串与数字仍按不同类型处理

### Requirement: 比对规模保护
系统 SHALL 对输入长度、嵌套深度和差异条数设置上限，SHALL 防抖计算，超限 MUST 显式提示，不把截断结果判为完整一致。

#### Scenario: 超限
- **WHEN** 输入或差异超过上限
- **THEN** 界面显示可读提示及截断状态

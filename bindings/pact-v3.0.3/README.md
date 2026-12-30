# PACT Adapter

PACT Adapter 在 PACT ProductFootprint 与 TIDAS-Link PCF Profile 之间进行双向
转换。

## 文件

| 文件 | 作用 |
| --- | --- |
| [`adapter.js`](adapter.js) | ProductFootprint 导入和导出 |
| [`field-scope.json`](field-scope.json) | PACT 字段分类与对应关系 |
| [`method-scope.json`](method-scope.json) | PACT 接口和事件要求 |

## 导入

```bash
node bindings/pact-v3.0.3/adapter.js import \
  --input pact-product-footprint.json \
  --output tidas-link-pcf.json \
  --metadata pact-binding-metadata.json
```

导入结果通过 `pcf-profile.json` 校验。Adapter 元数据保存 PACT 专有的
`specVersion`、`created` 和扩展。

## 导出

```bash
node bindings/pact-v3.0.3/adapter.js export \
  --input tidas-link-pcf.json \
  --metadata pact-binding-metadata.json \
  --output pact-product-footprint.json
```

导出前先校验 TIDAS-Link PCF Profile，导出后再校验 PACT ProductFootprint。

## 当前覆盖

- ProductFootprint 和 CarbonFootprint 字段转换；
- PCF、温室气体分项、碳含量和土地占用等数值转换；
- 标准、产品规则、数据质量、背景数据来源和核验信息；
- PACT 专有元数据与 TIDAS-Link LCA 信息分离；
- 四个 PACT 官方样例的导入、导出和数值保持测试。

PACT REST、OAuth2、CloudEvents、分页和错误处理要求已经完成范围梳理，
由具体 Binding 服务或业务系统实现。

## 导出限制

- 每个字段按编号或指标名称唯一匹配。多项命中或编号指向另一字段时拒绝导出。
  数值换算和方法检查使用同一条结果，未映射的指标不参与方法声明。
- PACT 对整份足迹声明一组表征因子。各映射气候结果须使用 IPCC 且版本声明一致。
  导入时以逗号和空格连接多个版本。无法随结果传递的独立方法引用会导致导出失败。
- 仅支持 active ↔ Active 和 superseded ↔ Deprecated。草稿、已撤回结果均拒绝导出。
- 核验信息可以省略。提供时仅接受第三方核验，其他声明无法按现有规则原样回读。
- 原始修订号没有无损映射。导入时 resultVersion 取自 created，不能据此恢复原修订号。
- 只导出以声明单位计的从摇篮到大门的完整结果。边界含阶段列表、影响结果或报告参数
  带阶段或模块时拒绝导出，避免回读丢失范围。电池单体示例在边界说明中列明纳入和排除范围。
- 导入十进制字符串时去掉前导正号，保留小数位。导出时将数字和科学计数法转成普通十进制字符串。

## 文件保护

输入、元数据和输出须指向不同文件。输出使用普通文件，所在文件系统须支持硬链接。
先写完全部临时文件，再逐个替换。写入报错时尝试恢复原文件，恢复失败时保留临时目录并提示。
每个文件单独发布，断电、进程被强制终止或并发写入时无法保证两份文件同时生效。
建议使用独立目录，异常中断后核对两份文件或用原始输入重新生成。标准输出已发送的内容无法撤回。

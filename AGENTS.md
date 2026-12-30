# TIDAS Link · 兼容层

## 权威入口
建项、开工、恢复、复核均重查 [Engineering OS](https://github.com/jianchuanqi/tiangong-sscm-engineering-os) 已发布的不可变标签。完整匹配 `architecture-v<MAJOR>.<MINOR>.<PATCH>`，按三段整数依次比较取最高，禁用浮动引用。Issue 固定标签、同标签 `docs/architecture-entrypoint.md` 永久链接及解引用后的完整提交 SHA。按最高已发布版的适用与过渡规则重核、升级开放任务，已结项保留原版。缺失、不可达或冲突即停写并报维护者。

## 开工与交接
- 按入口读同版 `docs/issue-routing.md` 等章节。核完整 Issue、父项、依赖、来源、[README](README.md)、包与锁、工作流、拟改文件及相关文档、测试。
- 先查重。每项交付独占 Issue、任务、工作树、分支和 PR，每个产品仅一份整合稿。首写前记 Task start record，核任务、仓根、origin、HEAD、分支、预期 PR、权限、版本、父项、依赖和看板。建分支后首写前、恢复或条件变化时重核。阻塞停写，仅 Ready to write 后实施。
- 从最新 main 建 `codex/issue-N-topic`，直提 main，正文单列 `Closes jianchuanqi/tidas-link#N`。治理与业务分稿，见[检查](.github/sscm-pr-guard.md)。交接时 Draft、Issue Open、看板 Review，PR 不上板。
- 指定他人在原 PR 独立复验确切提交，记正反例、结论与遗留问题。原稿修正后复验。依赖、独评和检查通过，技术项按常态授权留证后合并。架构、功能、交互或试用事项须等维护者测试确认。手工关单、Done、清理、发布和改标签须逐项授权。

## 写入边界
只写本仓授权范围，默认 `docs/ schemas/ examples/ scripts/ bindings/ test/`。跨仓只读，变更由所属仓另立项。来源提交、文件、许可、权属或清理要求不明即停。仅用公开或合成样例，不得接触凭据、受控端点、企业数据与关系、私密路径。越界或误合误关立即停写，留脱敏时间线、原件、锁与恢复依据，按规则移交，禁强推或改写历史。

- [职责](docs/architecture-boundary.md)涵盖 LCI、LCIA 及其 PCF 的结构、映射、验证与适配。实际来源只记入结果的 `calculationInputs`。不并入 Contracts，不在 DSH 运行或充当插件，不独立部署。消息、授权、存储、追溯和业务流程归系统。
- 完整数据归 TIDAS（只读）。PACT 接口、事件、字段和版本转换限 Binding，无独立证据不称全面合规。上游变更留[差异与影响评估](docs/upstream-compatibility.md)，失败保留旧基线。

## 验证
文档查 `git diff --check`、`git diff`、`git status --short`。Node 24.20.0 用 `npm ci`、`npm test`、`npm run validate:examples`。依[基线](docs/compatibility-baseline.json)将 `TIDAS_ROOT`、`PACT_ROOT` 指向固定检出，用 `npm run validate:compatibility` 或全套 `npm run validate`。

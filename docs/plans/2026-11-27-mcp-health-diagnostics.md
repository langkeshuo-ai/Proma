# MCP Health Diagnostics Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 将 MCP 配置、授权、连接、握手、工具发现和工具执行的失败统一为可行动的非敏感诊断状态。

**Architecture:** 复用现有 `mcp-validator` 作为连接验证单一入口，新增稳定的阶段/状态/建议字段；通过现有 IPC 和工作区摘要传到 renderer。Pi MCP bridge 使用同一诊断分类，保留失败服务器跳过坏工具的行为，但输出带服务器名和阶段的安全错误上下文。MCP 卡片和详情页展示最近诊断，不新建独立能力中心。

**Tech Stack:** Bun、TypeScript、Electron IPC、React、Jotai、MCP SDK、Bun Test。

---

## 全局约束

- 不读取、返回或持久化 token、API key、OAuth client secret、Authorization header 的值。
- 不替换已有同名 MCP；保留现有 `replaceExisting` 和 Keychain 流程。
- 不修改当前用户 WIP 的提示词增强、思考等级和 Chat UI 文件。
- 修改代码或 UI 后按项目约定递增对应包版本号；MCP 默认 Skill 不改动，因此不需要 Skill 版本变更。
- 使用 Bun；测试覆盖正常路径和主要边界。
- 用户当前 GitHub 配置的已知证据是：`Streamable HTTP error ... missing required Authorization header`。

### Task 1: 建立 MCP 健康诊断模型与分类器

**Files:**
- Create: `packages/shared/src/utils/mcp-health.ts`
- Modify: `packages/shared/src/types/agent.ts`
- Modify: `packages/shared/src/utils/index.ts`
- Test: `packages/shared/src/utils/mcp-health.test.ts`
- Modify: `packages/shared/package.json` version patch

**Steps:**

1. 先写失败测试，覆盖缺少 URL/command、HTTP 401/403、`missing required Authorization header`、超时/网络错误、握手失败、工具发现失败、空工具列表和敏感信息清洗。
2. 新增 `McpHealthStage`、`McpHealthStatus`、`McpHealthDiagnostic`，并用纯函数将验证输入和安全错误文本映射为阶段、状态、原因和下一步建议。
3. 将 `McpServerEntry.lastTestResult` 扩展为兼容旧数据的诊断字段，并从 shared index 导出工具。
4. 运行 `bun test packages/shared/src/utils/mcp-health.test.ts`，确认通过。

### Task 2: 让 MCP validator 产生统一诊断

**Files:**
- Modify: `apps/electron/src/main/lib/mcp-validator.ts`
- Create or modify: `apps/electron/src/main/lib/mcp-validator.test.ts`
- Modify: `apps/electron/package.json` version patch

**Steps:**

1. 增加验证结果测试，覆盖 GitHub 缺 Authorization、成功握手并发现工具、超时和空工具列表。
2. 让 `McpValidationResult` 包含结构化 `diagnostic`；输入校验、OAuth/API key 缺失、HTTP 状态、握手和 `listTools` 失败统一调用 shared classifier。成功时写入 `connected` 或 `empty_tools`。保留现有 `valid`、`message`、`reason` 字段兼容调用方。
3. 运行 `bun test apps/electron/src/main/lib/mcp-validator.test.ts`。

### Task 3: 贯通 IPC、持久化摘要和 Pi MCP bridge

**Files:**
- Modify: `apps/electron/src/main/ipc.ts`
- Modify: `apps/electron/src/main/lib/mcp-configuration-service.ts`
- Modify: `apps/electron/src/main/lib/agent-workspace-manager.ts`
- Modify: `apps/electron/src/main/lib/adapters/pi-mcp-tools.ts`
- Add/update focused tests near changed pure helpers

**Steps:**

1. 覆盖启用验证失败后保存诊断、刷新后更新诊断、能力摘要只传诊断非敏感字段和旧 `lastTestResult` 兼容。
2. 将 validator diagnostic 保存到 `lastTestResult`；`WorkspaceCapabilities` 只返回阶段、状态、消息和建议。保持失败条目 disabled。Pi bridge 在发现工具失败时记录 server/stage/status，在 `callTool` 异常时返回带安全诊断的工具结果；保留 session recovery、冷却和下一轮可用边界。
3. 运行 `bun test apps/electron/src/main/lib --filter mcp`，区分本次失败和既有基线失败。

### Task 4: 更新 MCP UI 的健康状态和行动提示

**Files:**
- Modify: `apps/electron/src/renderer/components/agent-skills/McpCard.tsx`
- Modify: `apps/electron/src/renderer/components/agent-skills/McpDetailView.tsx`
- Modify: `apps/electron/src/renderer/components/settings/McpServerForm.tsx`
- Modify: `apps/electron/src/renderer/components/agent-skills/AgentSkillsView.tsx`

**Steps:**

1. 增加诊断阶段映射和授权提示的组件测试，避免纯静态快照测试。
2. 卡片显示需要授权、连接失败、工具发现失败、已连接、无可用工具等状态；详情页显示阶段、原因、时间和下一步。GitHub 缺 Authorization 提供授权入口或重新测试提示。保留现有 OAuth/API key 对话框和自动保存流程。
3. 运行 `bun test apps/electron/src/renderer/components/agent-skills`。

### Task 5: 全量验证和交付前审查

**Steps:**

1. 运行 `git status --short`、`git diff --stat` 和 MCP 文件范围 diff，确认不覆盖用户 WIP。
2. 运行：
   - `bun test packages/shared/src/utils/mcp-health.test.ts apps/electron/src/main/lib/mcp-validator.test.ts`
   - `bun run typecheck`
   - `bun test`
3. 汇报通过命令、已知基线失败、GitHub 仍需用户授权的事实，以及新启用 MCP 只在下一轮 Agent run 加载。

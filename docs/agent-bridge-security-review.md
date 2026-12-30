# 侧边聊天到 Agent 主会话桥接代码审查报告

- 审查日期：2026-11-28
- 审查方式：严格只读静态代码审查
- 审查范围：侧边聊天 → Agent 主会话桥接实现、IPC 授权边界、preload 暴露、Renderer 调用方、窗口与 session/permission 约束、任务完成时序、重试并发、Skills 路径边界、Renderer 生命周期和持久化一致性
- 审查对象：`Proma`

## 审查结论

本次审查是严格只读的静态代码审查。未修改、创建、删除或格式化任何文件，未运行命令、测试或构建，现有未提交 WIP 已保留。

最重要的结论是：

1. `BRIDGE_LIST`、`BRIDGE_SUBMIT`、`BRIDGE_RETRY` 的主进程 IPC handler 没有看到基于 `event.sender` 的调用方授权，也没有看到 source conversation 或 target Agent session 的归属校验。
2. `AgentBridgePanel` 中的 conversation 过滤、session 下拉框和权限下拉框属于 Renderer 输入约束，不能替代主进程授权。
3. `submit` 和 `retry` 虽然把 `event.sender` 传给 service，但该对象用于向下游 Agent/Renderer 发送消息，不是用于判断 IPC 调用者是否有权执行操作。
4. 代码时序支持一个较高优先级的可靠性风险：Agent 运行可能在 bridge task 被标记为 `running` 之前完成，完成事件随后被忽略，任务可能长期停留在 `running`。
5. 实际是否存在不受信任 Renderer 可以到达这些 API、是否能够造成跨会话影响，仍需要 Electron 集成或运行时验证。本次静态证据不足以把它定性为已实际利用的越权漏洞。

## 严重性排序

| 等级 | 发现 | 当前判断 | 是否建议立即处理 |
|---|---|---|---|
| Critical | 未发现有足够证据支持 Critical | 当前没有证明存在任意代码执行、凭据窃取或无条件远程利用 | 否 |
| High | Bridge IPC 缺少 sender、conversation、session 归属校验 | 高风险权限边界候选；实际严重性取决于哪些 Renderer 可以调用该 API | 是 |
| High | Bridge task 可能在 run-start 前收到完成事件 | 高优先级可靠性候选；实际触发范围需要集成验证 | 是 |
| Medium | Retry 缺少服务端 per-task 原子锁或 CAS | 可导致重复提交、状态覆盖或重复执行；队列去重可能减轻影响 | 是 |
| Medium | Skills 路径操作存在统一根边界校验不足的候选 | 需要进一步核对每个操作和符号链接行为，不能直接定性为任意文件读写 | 是，尤其在存在不受信任调用方时 |
| Medium | Bridge 索引读改写没有并发合并机制 | 原子写避免半写，但不能避免并发丢更新或状态覆盖 | 建议处理 |
| Low | Renderer 生命周期保护目前没有发现已确认问题 | `mountedRef` 和 sequence guard 已覆盖旧响应与卸载更新；仍有状态一致性方面的产品级缺口 | 否，先补测试 |

## 1. Bridge IPC 的授权边界不足

### 位置

- `apps/electron/src/main/ipc.ts`
  - `AGENT_IPC_CHANNELS.BRIDGE_LIST`
  - `AGENT_IPC_CHANNELS.BRIDGE_SUBMIT`
  - `AGENT_IPC_CHANNELS.BRIDGE_RETRY`
- `apps/electron/src/main/lib/agent-bridge-service.ts`
  - `listAgentBridgeTasks`
  - `submitAgentBridgeTask`
  - `retryAgentBridgeTaskById`
- `apps/electron/src/preload/index.ts`
- `apps/electron/src/renderer/components/agent/AgentBridgePanel.tsx`

主进程 handler 的核心结构是：

```ts
ipcMain.handle(
  AGENT_IPC_CHANNELS.BRIDGE_LIST,
  async (_, query) => {
    return listAgentBridgeTasks(query)
  },
)

ipcMain.handle(
  AGENT_IPC_CHANNELS.BRIDGE_SUBMIT,
  async (event, input) => {
    return submitAgentBridgeTask(input, event.sender)
  },
)

ipcMain.handle(
  AGENT_IPC_CHANNELS.BRIDGE_RETRY,
  async (event, input) => {
    return retryAgentBridgeTaskById(input.taskId, event.sender)
  },
)
```

这段代码能够证明：

- `BRIDGE_LIST` 完全忽略了 `event`。
- `BRIDGE_SUBMIT` 和 `BRIDGE_RETRY` 只把 `event.sender` 传入 service，没有用它建立调用方身份或授权上下文。
- `BRIDGE_LIST` 的查询条件只是 `sourceConversationId` 和 `taskId` 的数据过滤。
- `submitAgentBridgeTask` 检查了 `targetSessionId` 对应的 session 是否存在，但没有检查该 session 是否属于当前 Renderer、当前窗口、当前 workspace 或当前用户上下文。
- `retryAgentBridgeTaskById` 通过 task ID 查找任务，没有检查该 task 是否属于当前 Renderer 或其 source conversation。
- `permissionMode` 来自 IPC 输入，默认值是 `plan`，但调用方可以提交 `bypassPermissions`；当前 handler 未看到基于调用方权限的二次限制。

`agent-bridge-service.ts` 中的 `buildAgentInput` 会通过 `getAgentSessionMeta(task.targetSessionId)` 检查目标 session 是否存在，并读取其 `channelId`、`modelId` 和 `workspaceId`。这可以防止提交到不存在的 session，但它是存在性检查，不是资源归属检查。

`AgentBridgePanel.tsx` 中的逻辑只能约束正常 UI：

- 使用 `sourceConversationId` 查询任务；
- 从 `agentSessionsAtom` 选择目标 session；
- 用 UI 下拉框选择 `plan` 或 `bypassPermissions`；
- Renderer 侧用 `sendingRef` 和 `retryingTaskIdsRef` 防止单个组件内重复点击。

这些措施不能防止另一个 Renderer 直接调用 preload API 并构造任意参数。

### 潜在影响

如果任何不应拥有完整权限的 Renderer 能访问相同 preload API，调用方可能尝试：

- 不带过滤条件读取所有桥接任务；
- 读取其他 source conversation 的任务结果、引用内容、目标 session 和生成文件信息；
- 构造任意 `sourceConversationId`、`sourceMessageId` 和 quotes；
- 向其他已存在的 Agent session 提交任务；
- 选择 `bypassPermissions`；
- 通过 task ID 重试其他来源的失败任务。

这里的“可能”依赖一个尚未被本次静态审查证明的前提：是否存在不受信任、半信任或权限较低的 Renderer 可以调用这些 API。当前检查到的窗口普遍使用 `contextIsolation: true` 和 `nodeIntegration: false`，这降低了常见 Renderer 注入风险，但不等同于业务授权。只要某个同源 Renderer 或被 XSS、第三方内容、插件机制影响的 Renderer 可以调用 preload，主进程仍然缺少最后一道资源授权边界。

### 置信度

- “handler 中没有 sender/资源归属校验”：高，源码已证明。
- “存在可利用的跨会话越权”：中低，尚未验证实际 Renderer 暴露面和运行时窗口来源。
- “可直接读取所有任务”：中高，`BRIDGE_LIST` 无查询时返回 service 索引中的全部任务；实际 IPC 可达性仍需运行验证。

### 建议

主进程应在 handler 或独立授权层完成以下检查：

1. 从 `event.sender` 解析并验证 Renderer 身份、窗口类型、workspace 或 capability。
2. `BRIDGE_LIST` 只能返回当前调用方有权看到的任务。
3. `BRIDGE_SUBMIT` 验证 source conversation 属于当前调用方，并验证 target session 属于允许的 Agent workspace/session 范围。
4. `BRIDGE_RETRY` 验证 task owner、source conversation 和 target session 归属。
5. `permissionMode` 不能仅信任 Renderer 输入；`bypassPermissions` 应由主进程根据调用方 capability 决定是否允许。
6. 不要把 `event.sender` 仅作为下游消息发送目标使用；应同时建立独立的授权主体或 capability。
7. 对 task、conversation、session 和 workspace 的组合关系做统一校验，避免每个 handler 各自实现不一致。

这项应立即修复，至少应先阻断跨 conversation、跨 session 和未经授权的 `bypassPermissions`。

## 2. `completeBeforeRun` 可能早于 bridge task 进入 `running`

### 相关链路

```text
侧边 Renderer
  → preload
  → BRIDGE_SUBMIT
  → submitAgentBridgeTask
  → submitOrEnqueueAgentMessage
  → queue coordinator 发送 started
  → 异步 startRun
  → orchestrator preflight / completeBeforeRun
  → onAgentBridgeRunStarted
  → onAgentBridgeRunComplete
```

`agent-bridge-service.ts` 的当前状态处理是：

1. 提交前将任务设置为 `submitted`。
2. `submitOrEnqueueAgentMessage` 返回后，根据 disposition 将任务设置为 `queued` 或 `running`。
3. `onAgentBridgeRunStarted` 只接受 `submitted` 或 `queued` 状态，并将任务设置为 `running`。
4. `onAgentBridgeRunComplete` 要求任务已经是 `running`，同时要求 session、task、queue、run identity 等信息匹配。

`agent-queue-coordinator.ts` 和 `agent-orchestrator.ts` 的时序显示，启动通知与真正的 `startRun` 之间存在异步间隔；preflight 或 `completeBeforeRun` 可能在 `onAgentBridgeRunStarted` 执行之前完成。

在这种顺序下：

1. bridge task 还没有被更新为 `running`；
2. Agent 产生完成事件；
3. `onAgentBridgeRunComplete` 找不到满足 `status === 'running'` 的任务；
4. 完成事件直接返回；
5. 后续状态更新可能将任务设置成 `running`；
6. 此后没有新的完成事件，任务会卡在 `running`。

这不是凭空推测，当前状态条件和异步调用顺序已经支持该竞态。但是否存在具体的 `completeBeforeRun` 路径能携带完整 bridge identity，并在实际运行中先于 `onAgentBridgeRunStarted` 触发，还需要集成测试确认。

### 严重性

High 级可靠性候选。它不直接扩大权限，但会使用户看到任务一直执行中，并且可能导致重复重试或重复提交。

### 建议

可以采用以下一种或组合方案：

- 在启动 Agent 之前先登记完整 run identity，并让 completion 逻辑接受 `submitted`、`queued` 和 `running` 中与 identity 匹配的状态。
- 将 completion 事件暂存到 task 上，待 `onAgentBridgeRunStarted` 到达后立即完成状态合并。
- 让状态转换使用单一的、有序的状态机事件队列。
- 对“完成先到”和“started 先到”两种顺序都做幂等处理。
- 如果提交接口返回时已经知道 run identity，应在返回前写入 task，而不是依赖后续事件补齐。

## 3. Retry 缺少服务端原子占用

### 位置

- `agent-bridge-service.ts`
  - `retryAgentBridgeTaskById`
  - `submitTask`
  - `updateTask`

当前流程是：

```text
findTask(taskId)
  → retryAgentBridgeTask(task)
  → updateTask(retried)
  → submitTask(retried)
```

没有看到：

- per-task mutex；
- 文件级锁；
- compare-and-swap；
- 基于旧 `updatedAt`、attempt 或 revision 的条件更新；
- “已被其他 retry 占用”的状态。

Renderer 侧的 `retryingTaskIdsRef` 只能阻止同一个 `AgentBridgePanel` 实例重复点击。它不能覆盖两个侧边窗口、两个不同 Renderer、同一 Renderer 发起的两个独立 IPC 调用、手动 IPC 调用或事件重放。

`queueMessageId` 使用 `${task.id}:${task.attempt}`，并且队列存在去重逻辑，这可能减少重复消费，但不能替代 retry 入口的原子性。两个并发 retry 是否会得到相同 attempt、不同 attempt，或最终只剩一个状态，仍需要实际并发测试确认。

### 潜在影响

- 同一失败任务被多次提交；
- 产生两个 Agent 执行；
- 后一个状态写入覆盖前一个状态；
- 早到或迟到的完成事件与错误状态关联错误；
- 用户看到“已重新排队”，但实际执行次数超过一次。

### 建议

在 service 层增加：

- `retrying` 或 `submissionInFlight` 状态；
- 基于 task revision 的 CAS；
- 单进程 per-task mutex；
- 如果多进程或外部写入可能存在，则增加文件锁或迁移到支持条件更新的存储；
- 将“检查 failed、增加 attempt、写入 submitted、提交队列”作为一个不可交错的操作。

## 4. Skills 路径边界存在候选缺口

前序审查发现，Skills CRUD IPC 将 `workspaceSlug` 和 `skillSlug` 传到 manager，部分路径由类似以下形式构造：

```ts
join(skillsDir, skillSlug)
```

当前证据支持以下风险候选：

- `skillSlug` 如果不是严格的单段 slug，可能包含路径分隔符或 `..`；
- 即使普通 `..` 被某一层拦截，符号链接仍可能把受管目录解析到根目录之外；
- 删除、重命名、导入、启停等操作需要分别确认是否都经过同一 realpath 根边界校验；
- 不能因为某个读取操作有校验，就推断所有写入、删除和重命名操作都有同样校验。

本次没有足够证据把它定性为已确认任意文件读写，也没有运行符号链接和路径穿越测试。应保持为 Medium 级候选。

### 建议

统一使用一个受限路径解析器：

1. 校验 workspace 和 skill slug 的格式；
2. 使用 `resolve`，而不是仅使用 `join`；
3. 对父目录和目标路径执行 realpath 校验；
4. 明确处理目标尚不存在时的父目录 realpath；
5. 拒绝绝对路径、盘符路径、UNC 路径、路径分隔符和 `..`；
6. 对导入、删除、移动、重命名、启停、文件写入逐个覆盖测试；
7. 对目录内符号链接和待删除目标为符号链接的情况单独测试。

## 5. Bridge 索引的读改写没有并发合并机制

### 位置

- `agent-bridge-service.ts`
  - `cachedIndex`
  - `readIndex`
  - `writeIndex`
  - `updateTask`
  - `submitAgentBridgeTask`

当前实现使用进程内 `cachedIndex`，并通过 `writeJsonFileAtomic` 写入文件。

原子 rename 能避免文件写到一半时留下损坏 JSON，但不能解决以下交错：

```text
调用 A 读取 index
调用 B 读取相同 index
调用 A 修改并写回
调用 B 基于旧 index 修改并写回
```

可能结果包括：

- A 新建的 task 被 B 的旧快照覆盖；
- A 的 running/completed 状态被 B 的 submitted/failed 状态覆盖；
- 两个调用之间任务列表丢失；
- 内存中的 `cachedIndex` 与外部文件写入者的内容不一致。

Node 主进程中的普通同步代码不会在单条同步函数内部被线程抢占，但这里存在 `await submitOrEnqueueAgentMessage` 等异步边界，也存在多个 IPC 调用和完成回调交错的可能。因此这属于可行的状态一致性候选，而不是已通过运行验证的问题。

### 建议

- 将索引更新集中到串行写队列；
- 所有状态转换通过带 revision 的条件更新完成；
- 在状态写入时重新读取并验证当前版本；
- 若 bridge 状态需要跨进程或长期可靠保存，考虑 SQLite 或带事务的存储；
- 为 submit、retry、started、complete 的交错顺序增加测试。

## 已检查但未确认的问题

### Renderer 生命周期与旧响应覆盖

`AgentBridgePanel.tsx` 已包含 `mountedRef`、task/message 两套 sequence counter、effect cleanup 时递增 sequence、卸载时清理 interval，以及 `sendingRef` 和 `retryingTaskIdsRef`。

因此，当前没有足够证据把“卸载后 setState”或“旧轮询响应覆盖新结果”列为已确认问题。

仍有两个较弱的产品级状态缺口：

- target session 被删除或不可用后，Renderer 不会自动清理当前选择；
- `queued` 和 `running` 在结果标签上都显示等待类文案，用户无法明确知道任务是否已经开始执行。

这些不属于本次主要安全问题。

### Window 安全配置

检查到相关窗口使用：

- `contextIsolation: true`；
- `nodeIntegration: false`。

这是合理的 Electron 基础安全配置，但它不能替代 IPC 层的业务授权。`main-window-store.ts` 的全局窗口引用也不是 sender/session 绑定机制。

## 当前测试覆盖与缺口

已读取 `agent-bridge-service.test.ts`。现有测试覆盖了部分任务身份隔离、旧 run 结果、重复完成、retry 和失败信息脱敏。

没有运行这些测试，因此这里只能描述测试内容，不能报告通过结果。

### IPC 授权测试

使用两个不同的 mock `WebContents` 或真实 Electron Renderer：

1. Renderer A 创建或拥有 conversation A；
2. Renderer B 调用 `BRIDGE_LIST`；
3. 验证 B 无法读取 A 的任务；
4. B 尝试提交到 A 的 target session；
5. B 尝试 retry A 的 task；
6. B 尝试选择 `bypassPermissions`；
7. 验证每个操作都被主进程拒绝。

还应测试主窗口、侧边聊天窗口、快速任务窗口、其他可能共享 preload 的窗口、页面导航后 sender URL/origin 改变的情况，以及窗口销毁后的迟到 IPC。

### 时序测试

至少覆盖两种顺序：

```text
started → runStarted → complete
```

以及：

```text
preflight/completeBeforeRun → runStarted
```

验证第二种顺序不会让任务永久停在 `running`，并且重复 completion 不会重复写结果。

### Retry 并发测试

同时执行两个 retry：

```ts
await Promise.all([
  retryAgentBridgeTaskById(taskId, senderA),
  retryAgentBridgeTaskById(taskId, senderB),
])
```

检查实际提交次数、attempt 是否唯一、queueMessageId 是否唯一、最终 task 状态、completion 是否被错误关联，以及是否有一个调用应明确收到“任务正在提交”的错误。

### Skills 路径测试

覆盖 `..`、`.`、绝对路径、Windows 盘符路径、UNC 路径、内嵌分隔符、符号链接到 skills 根目录之外、目标文件不存在时的父目录解析，以及导入、删除、重命名、启停和写入每个操作。

### 持久化一致性测试

交错执行 submit 与 submit、submit 与 retry、retry 与 completion、completion 与 failure，以及应用重启恢复与新提交，验证不会出现任务丢失、状态倒退或索引内容被旧快照覆盖。

## 需要进一步确认的事项

以下事项不能仅通过当前静态代码审查确定：

1. 哪些 Renderer 实际加载了包含 bridge API 的 preload。
2. 是否有可加载不受信任内容的 Renderer 能访问这些 API。
3. `QuickTaskApp` 或其他动态路径是否在运行时调用 bridge API。
4. `completeBeforeRun` 是否确实能在 `onAgentBridgeRunStarted` 前携带完整 bridge identity 到达 completion handler。
5. 两个并发 retry 在实际队列去重实现下是否会产生两个 Agent run。
6. Skills manager 的每个文件操作是否在其他辅助函数中已经做了未在当前摘录中体现的 realpath 校验。
7. bridge 索引是否存在其他写入者、跨进程写入者或外部同步机制。
8. 所有 preload 暴露 API 是否只供可信的同源 Renderer 使用。

由于此前部分目录搜索受到受管指令激活流程阻止，不能把搜索未命中解释为运行时不存在动态构造或其他命名调用路径。

## 建议修复顺序

1. 先在主进程为三个 bridge IPC handler 增加 sender、conversation、session、workspace 和 permission capability 校验。
2. 修复 completion 与 run-start 的状态机竞态，使完成事件在任意合法顺序下都能被幂等处理。
3. 为 retry 增加 per-task 原子占用或 CAS。
4. 统一 Skills 路径的 `resolve`、realpath 和符号链接边界检查。
5. 将 bridge 索引更新串行化或迁移到支持事务/条件更新的存储。
6. 最后补充真实 Electron 多 Renderer、并发和时序集成测试。

## 最终判断

当前最明确的安全问题是 bridge IPC 在主进程缺少调用方和资源归属授权；它是否已经形成实际跨会话越权，需要通过 Electron 集成测试确认。当前最明确的可靠性问题候选是 completion 可能早于 `running` 状态登记。

本报告仅反映静态源码审查结果。未修改项目文件以外的内容，未运行命令、测试或构建。

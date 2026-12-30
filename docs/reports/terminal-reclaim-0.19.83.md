# 0.19.83 候选接入与终端回收验证

## Success Criteria

- 完整接入已批准候选：原索引版本 0.19.78、工作态 0.19.82；不把没有 HEAD 的候选伪装成 Git 父提交。
- Windows 生产终端自然退出后回收 Worker 与 input/output Socket，保留尾输出与 ACK 排空语义；覆盖 kill、shutdown、重复清理。
- 在可交付仓库根重新安装、测试、typecheck、构建；与独立候选的旧结果分开记录。
- 不提交依赖、嵌套 Git、实验 evidence、真实 profile 或凭据；不执行正式安装。

## 接入分层

根起点为 `86d9dfb511db4c1e3ffded3b6c3e312996f50cbf`（桌面 0.19.58）。原候选索引 SHA256 为 `59848182f7dcd0c8fce1f7f8d367be4d375dad8341a31c2a8e5c601bd2c6d72d`；显式保全 1442 个工作态源码文件及 1431 个索引条目，不修改原索引/引用。

| 层 | 内容 |
|---|---|
| 继承索引 .78 | Agent runtime、权限/持久化、桥接、MCP、会话交接及 UI/共享包改动 |
| 继承工作态 .82 | 主区 Chat 闭环、模型/提示增强、标题隐私、导航/快捷键与 provider 修复等；以保全工作态文件为准 |
| 本轮终端增量 | `patches/node-pty@1.1.0.patch` 与新增 `apps/electron/src/utility/node-pty-lifecycle.test.ts` |
| 接入修正 | 桌面 .83、根工程配置 .1.4；移除继承候选指向不存在 `agent-text-contracts.ts` 的脚本入口，工程契约恢复为显式检查要求；独立整批审查发现并修复交接失败被完成回调覆盖的问题 |

迁入 234 个路径（新增/替换 224，候选明确删除 10），全部改前文件有本地 hash 备份；保留候选没有明确删除证据的根独有 `ChatThinkingPopover.tsx`。迁入完整路径及各层 SHA256 保存在本地迁入清单，不将原始机器路径或实验副本加入版本控制。

## 开源优先 / Open Source First

复用现装 node-pty 1.1.0、Electron 43.2.0 和既有 Bun `patchedDependencies`，不新增依赖、不手改 `node_modules`。

实际开源证据命令（均 exit 0）：
- `gh api repos/microsoft/node-pty/issues/1025 --jq '{state,title}'` → `state: open`，标题 `Windows: the ConoutConnection worker is never disposed when the process exits by itself, leaking a thread and ~12 MB per PTY`。
- `gh api repos/microsoft/node-pty/pulls/977 --jq '{state,merged,title}'` → `state: open, merged: false`，标题 `fix: memory leak in ConPTY output workers`。
- `bun pm view node-pty@1.1.0 version` → `1.1.0`。

上游问题 `microsoft/node-pty` 的 issues 1025/947 及 PR 977 已调查；PR 未合并，不能当已发布修复。许可证以安装包 MIT LICENSE 正文为准。Bun 安装日志与安装后四文件 hash 证明补丁实际应用；该格式 lock 不内嵌补丁内容 SHA256，不能把普通 workspace lock 更新冒称补丁 hash 更新。

```text
output socket close
  -> ConoutConnection.dispose()（幂等、保留排空延时）
    -> Worker terminate / exit
      -> input socket destroy
```

产品 runtime 仍使用公开 `spawn`、`onExit`；只在补丁依赖内部处理 Windows 资源所有权，不在业务代码读取 node-pty 私有字段。

## Validation Criteria 与实际输出

以下是仓库根接入后的新节点，非旧候选结果。实验脚本位于本地 `terminal-reclaim/`，每个节点拒绝覆盖；所有 HOME/TEMP 为合成目录，Electron 无窗口，只运行本次 utility。

| 命令 | 输出摘要 | exit |
|---|---|---:|
| `python -I terminal-reclaim/migrate-root.py` | `ROOT_SOURCE_MIGRATION_HASH_PASS=234`；`SOURCE_FILES=1443`（包含新增单测） | 0 |
| `python -I terminal-reclaim/verify-root.py install` | Bun 1.3.14；1270 packages installed，锁定安装且禁安装脚本 | 0 |
| `python -I terminal-reclaim/verify-root.py unit-green-corrected` | 3 pass / 0 fail / 15 expect / 1 file | 0 |
| `python -I terminal-reclaim/verify-root.py integration-green-corrected` | `TERMINAL_RECLAIM_INTEGRATION_PASS=4`；每场景 Worker threadId=-1，两 Socket destroyed=true | raw 0 / semantic 0 |
| `python -I terminal-reclaim/root-mutation.py` | 破坏 input destroy 后单测 exit1、真实 PTY semantic1；恢复安装后单测0、真实 PTY0；`ROOT_MUTATION_RED_RESTORED_GREEN_PASS` | 0 |
| `python -I terminal-reclaim/verify-root.py suite-final` | 788 pass / 0 fail / 1915 expect / 126 files，含审查修复 | 0 |
| `python -I terminal-reclaim/clean-default-suite-final.py` → `bun run test` | `CLEAN_SOURCE_HASH_PASS=1445`；默认未过滤命令 788 pass / 0 fail / 1915 expect / 126 files | 0 |
| `python -I terminal-reclaim/verify-root.py typecheck-final` | shared/session-core/core/cli/ui/electron 六包均 exit0 | 0 |
| `python -I terminal-reclaim/verify-root.py build-final` | OfficeCLI v1.0.145 缓存校验；main/agent/terminal/preload/renderer/CLI/native/resources；5720 modules；224.50s | 0 |
| `python -I ~/.atomcode/hooks/dev_gate_selfcheck.py` | `DEV_GATE_SELFCHECK_PASS` | 0 |

完整测试使用仓库 `--isolate --timeout 30000` 参数，显式枚举全部 126 个 `apps/`、`packages/` 产品测试文件，避免本地保留的完整候选副本被递归重复发现；未排除任何产品测试。干净 checkout 可复现：

```powershell
bun install --frozen-lockfile
```

```powershell
bun test --isolate ./apps/electron/src/utility/node-pty-lifecycle.test.ts
```

```powershell
bun run test
```

```powershell
bun run typecheck
```

```powershell
bun run electron:build
```

真实 ABI148 集成使用按 hash 保全的 native 二进制；生产 `syncRuntimeDeps` 建立新 app-local 依赖闭包，probe 校验解析到该目录（模块 hook 返回该同一实例，不是候选根实例）。宿主最终仅终止本次 utility；资源断言发生在终止之前。

## 独立整批审查

fresh-context reviewer 对根基线到完整迁入变更只读审查，确认一个继承 Important：交接目标运行失败时 orchestrator 依次调用 `onError`、`onComplete`，服务先写 failed 又写 completed。新增 `agent-service-handoff-lifecycle.test.ts` 执行实际服务启动函数，RED 为 `[failed, completed]`，加入本轮失败标志后 GREEN 为 `[failed]`；成功路径仍为 completed。命令 `bun test --isolate ./apps/electron/src/main/lib/agent-service-handoff-lifecycle.test.ts`：RED 1 pass / 1 fail、exit1；GREEN 2 pass / 0 fail、exit0。审查未发现终端增量阻断项，但没有替代本会话实跑验证。

Deferred minors：node-pty 单测的 mock worker 同步发 exit，没有把请求 terminate 与实际 exit 分开控制；真实 native 集成已覆盖最终退出但不构成该细分时序的单测。继承三处空白格式保持，不为排版改候选行为；unified patch 的单空格上下文不可裁剪。

### 保留的失败与限制

- 首次根集成因禁安装脚本而缺 Electron 二进制，WinError2；补充 76 个已核验 Electron binary 文件后新节点通过。没有运行安装器。
- 首次根构建 OfficeCLI 网络下载超时 exit124；复用同版本、相同大小和 SHA256 `760696b262f3d6bd2cd174577220d54541b6e1e04ec58dee051f1897395638b8` 的已保全缓存后新节点 exit0。
- 原工作目录直接 `bun run test` 递归进入保留的实验依赖源码（如 node-pty、cytoscape、tiptap 第三方测试），缺少其测试专属依赖并在 600 秒超时；不把此失败掩成默认全绿。独立显式产品测试为 786/0；另用逐文件 hash 相同的纯源码导出运行未过滤默认命令，依赖 workspace 引用仍指向同一份根产品源码。第一次纯源码导出遇 Windows 长路径限制，在运行测试前失败，保留该节点，改用短路径和扩展路径文件访问，不改系统策略。
- 原 `check:agent-text` exit1（缺目标脚本）；修正入口后 `MISSING_SCRIPT_TARGETS=[]`、`SCRIPT_TARGET_CONTRACT_PASS`。这三项是显式工程检查，不再宣称不存在的自动 CI 门禁。
- kill/shutdown 的 node-pty console-list 辅助进程仍输出 `AttachConsole failed`；资源与事件断言通过，不声称 stderr 无警告。测试含有预期异常日志与 React SSR 警告；构建保留 Vite chunk 警告。
- 未证明 native HPCON/conhost 完全释放；结论只覆盖 Worker 与两 Socket。未重试此前被停止的完整 GUI 路径，未运行 NSIS 或替换正式 Proma；此构建不等于新安装器。

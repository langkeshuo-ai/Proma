# 消息导航、输入框与模型思考设置调整实施计划

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 调整消息导航和输入框布局，统一附件选择入口，并将模型选择与思考程度整合为一处简洁交互。

**Architecture:** 保持现有 Jotai 状态、TipTap `RichTextInput`、Electron IPC 和 `ModelSelector` 数据流不变。消息导航通过布局容器获得不含输入框的消息可视区高度，并在右侧任务面板存在时贴合其内侧边缘；输入框使用可测量内容高度的编辑器容器，在默认高度和最大高度之间增长。模型选择 Popover 负责展示当前模型支持的思考档位，依据 `ReasoningCapability` 过滤和修正档位，兼容 Chat 与 Agent 现有回调。

**Tech Stack:** Bun、React、TypeScript、Jotai、TipTap、Tailwind CSS、Electron IPC。

---

### Task 1: 建立布局与能力纯函数测试

**Files:**
- Create: `apps/electron/src/renderer/lib/composer-layout.test.ts`
- Create or modify: `apps/electron/src/renderer/components/chat/model-selector-thinking.test.ts`

**Step 1: Write failing tests**

覆盖消息导航垂直位置使用消息区可视区域、输入框高度在默认值和最大值之间增长并封顶、思考档位只展示当前模型 capability 支持的档位。

**Step 2: Run tests to verify failure**

```text
bun test apps/electron/src/renderer/lib/composer-layout.test.ts apps/electron/src/renderer/components/chat/model-selector-thinking.test.ts
```

**Step 3: Implement minimal pure helpers and rerun focused tests.**

---

### Task 2: 调整消息导航位置

**Files:**
- Modify: `apps/electron/src/renderer/components/ai-elements/scroll-minimap.tsx`
- Modify: `apps/electron/src/renderer/components/agent/AgentMessages.tsx`
- Modify: `apps/electron/src/renderer/components/chat/ChatMessages.tsx`

让 `ScrollMinimap` 的定位基准只覆盖消息可视区，条本体贴合右侧任务面板内侧边缘，几何中心对齐消息区中心，输入框不参与计算；保留搜索、跳转和 IntersectionObserver 行为。

---

### Task 3: 调整 RichTextInput 自适应高度

**Files:**
- Modify: `apps/electron/src/renderer/components/ai-elements/rich-text-input.tsx`

将默认高度从 `101px` 调整为约 `80px`，内容增加时在默认值与最大值之间增长，达到上限后只在编辑器内部滚动；确保消息区 `min-h-0` 独立滚动，输入框变高不覆盖消息。

---

### Task 4: 统一附件图标的混合选择流程

**Files:**
- Modify: `apps/electron/src/renderer/components/chat/ChatInput.tsx`
- Modify: `apps/electron/src/renderer/components/agent/AgentView.tsx`

Chat 和 Agent 的附件按钮均直接调用 `openFileOrFolderDialog()`，依据返回结果走原有文件附件或文件夹授权逻辑，保留大小限制、预览和错误处理。

---

### Task 5: 将模型选择与思考程度整合

**Files:**
- Modify: `apps/electron/src/renderer/components/chat/ModelSelector.tsx`
- Modify: `apps/electron/src/renderer/components/chat/ThinkingLevelSwitcher.tsx`
- Modify: `apps/electron/src/renderer/components/agent/AgentView.tsx`
- Modify: `apps/electron/src/renderer/components/chat/ChatInput.tsx`

在模型选择 Popover 中增加“思考程度”区域，只展示当前模型 capability 明确支持的档位；无能力模型不显示。模型切换时归一化档位。Chat 保留 conversation-level 状态，Agent 保留 session-level 状态，仅共享视觉和 capability 过滤逻辑，不混用持久化状态。

---

### Task 6: Final validation and diff review

运行相关 Bun 测试、`bun run typecheck` 和 `git diff --check`，并检查没有覆盖已有未提交修改。Electron 完整启动和手动视觉验收若环境可用则执行，否则明确记录限制。

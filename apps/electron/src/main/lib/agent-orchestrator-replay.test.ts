import { beforeEach, describe, expect, mock, test } from 'bun:test'
import type { AgentMessage, AgentProviderAdapter, AgentSessionMeta, AgentStreamPayload, SDKMessage } from '@proma/shared'
import type { PiAgentQueryOptions } from './adapters/pi-agent-adapter'

import { spawnSync } from 'node:child_process'

if (process.env.PROMA_ORCHESTRATOR_REPLAY_CHILD !== '1') {
  test('生产编排回放在独立进程执行，避免污染其它测试的 mock.module', () => {
    const run = spawnSync(process.execPath, ['test', import.meta.filename], {
      env: { ...process.env, PROMA_ORCHESTRATOR_REPLAY_CHILD: '1' }, stdio: 'inherit',
    })
    expect(run.status).toBe(0)
  })
} else {
// 只替换宿主 I/O 和模型传输；所有分支均调用生产 sendMessage，不读取用户配置或凭据。
let meta: AgentSessionMeta
let stored: SDKMessage[] = []
let deleting = false
let titleProvider: string | null = null
let generatedTitle = ''
let titleError: Error | null = null
const settings = { productivityTools: { obsidianEnabled: false, todosEnabled: false, calendarEnabled: false } }
mock.module('electron', () => ({ app: { isPackaged: true } }))
mock.module('./channel-manager', () => ({
  getChannelById: () => ({ id: 'channel', name: '测试', provider: 'custom', baseUrl: 'http://invalid.test', models: [] }),
  listChannels: () => titleProvider ? [{ id: 'channel', provider: titleProvider, baseUrl: 'https://invalid.test' }] : [], decryptApiKey: () => 'test-only-not-a-credential',
  persistCodexOAuthCredentials: () => {}, persistGithubCopilotOAuthCredentials: () => {}, persistXaiOAuthCredentials: () => {},
  resolveChannelRuntimeApiKey: async () => '', resolveCodexOAuthCredentials: async () => ({}),
  resolveGithubCopilotOAuthCredentials: async () => ({}), resolveXaiOAuthCredentials: async () => ({}),
}))
mock.module('./agent-session-manager', () => ({
  getAgentSessionMeta: () => meta,
  updateAgentSessionMeta: (_id: string, patch: Partial<AgentSessionMeta>) => (meta = { ...meta, ...patch }),
  appendSDKMessages: (_id: string, messages: SDKMessage[]) => stored.push(...structuredClone(messages)),
  getAgentSessionMessages: () => stored as unknown as AgentMessage[],
  removeSDKErrorMessage: (_id: string, uuid: string) => { stored = stored.filter(m => ('uuid' in m ? m.uuid : undefined) !== uuid) },
  isAgentSessionDeleting: () => deleting,
  getSessionWorkbenchLayout: () => undefined, resolveSessionWorkbenchContextDir: () => undefined,
  updateSDKUserMessageSkillActivations: () => true, rewindPiAgentSession: async () => {},
  resolveAgentCwd: () => '', getActiveWorktreePath: () => '', getAgentCwdMode: () => '',
}))
mock.module('./agent-workspace-manager', () => ({
  getAgentWorkspace: () => ({ id: 'workspace', name: '测试项目', slug: 'test', projectRootPath: 'C:/isolated-test' }),
  getProjectFilesPath: () => '', getWorkspaceMcpConfig: () => ({}),
  getWorkspaceAttachedDirectories: () => [], getWorkspaceAttachedFiles: () => [],
  getWorkspaceAgentsMdPath: () => '', readWorkspaceAgentsMd: () => ({}),
  getWorkspaceMemoryGuidance: () => undefined, isWorkspaceProjectKnowledgeMaintenanceApproved: () => false,
}))
mock.module('./project-root-health', () => ({ getLocalProjectRootStatus: async () => 'missing' }))
mock.module('./settings-service', () => ({ getSettings: () => settings }))
mock.module('./proxy-settings-service', () => ({ getEffectiveProxyUrl: async () => undefined }))
mock.module('./runtime-init', () => ({ getRuntimeStatus: () => ({}) }))
mock.module('./agent-runtime-env', () => ({ buildAgentRuntimeEnv: () => ({ env: {} }) }))
mock.module('./adapters/pi-codex-title-generator', () => ({ generateCodexTitle: async () => { if (titleError) throw titleError; return generatedTitle } }))
mock.module('./config-paths', () => ({ getSdkConfigDir: () => 'C:/isolated-test/pi', getAgentWorkspacePath: () => '', getAgentSessionWorkspacePath: () => '', getWorkspaceSkillsDir: () => '' }))
mock.module('./agent-prompt-builder', () => ({ buildSystemPrompt: () => 'system', buildDynamicContext: () => 'dynamic' }))
mock.module('./agent-session-context-prompt', () => ({
  MAX_CONTEXT_MESSAGES: 20, buildContextPrompt: (_id: string, text: string) => text,
  buildRecoveryPrompt: (_id: string, text: string) => 'recovery:' + text, buildReferencedSessionsPrompt: () => '',
}))
mock.module('./planning-reference-context', () => ({ buildReferencedPlanningPrompt: () => '' }))
mock.module('./adapters/pi-builtin-tools', () => ({ buildPiBuiltinTools: async () => ({ tools: [], collaborationAvailable: true }) }))
mock.module('@earendil-works/pi-coding-agent', () => ({}))
mock.module('./adapters/pi-model-registry', () => ({ resolvePiReasoningCapability: async () => undefined }))
mock.module('./vault-service', () => ({ getVaultUserContext: () => null, getAgentVaultRoots: () => [] }))
mock.module('./browser-controller', () => ({ browserController: { getUserContext: () => undefined, cancelSession: () => {} } }))
mock.module('./agent-permission-service', () => ({ permissionService: { clearSessionPending: () => {} } }))
mock.module('./agent-ask-user-service', () => ({ askUserService: {} }))
mock.module('./agent-exit-plan-service', () => ({ exitPlanService: { clearSessionPending: () => {} } }))
// 不加载与回放无关的宿主服务；这些 I/O 在本测试的无工作区路径上不会被调用。
mock.module('./git-diff-service', () => ({ getMainRepoRoot: () => undefined }))
mock.module('./mcp-oauth-service', () => ({ getMcpApiKeyEnvironment: () => undefined, getMcpOAuthHeaders: () => undefined }))
mock.module('./proxy-fetch', () => ({ getFetchFn: () => undefined }))
mock.module('./adapters/pi-mcp-tools', () => ({ buildPiMcpTools: () => undefined }))
mock.module('./agent-memory-refresh-service', () => ({ claimWorkspaceMemoryRefreshOpportunity: () => undefined }))
mock.module('@proma/core', () => ({ getAdapter: () => ({ buildTitleRequest: () => ({}) }), fetchTitle: async () => { if (titleError) throw titleError; return generatedTitle } }))

const { AgentOrchestrator } = await import('./agent-orchestrator')
const { AgentEventBus } = await import('./agent-event-bus')
const assistant = (text = '回答'): SDKMessage => ({
  type: 'assistant', uuid: 'answer', message: { content: [{ type: 'text', text }] }, parent_tool_use_id: null,
} as unknown as SDKMessage)
const result = (): SDKMessage => ({ type: 'result', subtype: 'success', uuid: 'result' } as unknown as SDKMessage)

beforeEach(() => {
  meta = { id: 'session', title: '自定义标题', channelId: 'channel', createdAt: 1, updatedAt: 1 } as AgentSessionMeta
  stored = []; deleting = false; titleProvider = null; generatedTitle = ''; titleError = null
})

function harness(events: (options: PiAgentQueryOptions, attempt: number) => AsyncGenerator<SDKMessage>) {
  const queries: PiAgentQueryOptions[] = []
  const adapter = {
    query: (options: PiAgentQueryOptions) => { queries.push({ ...options }); return events(options, queries.length) },
    abort: async () => {},
  } as unknown as AgentProviderAdapter
  const bus = new AgentEventBus()
  const payloads: AgentStreamPayload[] = []
  const order: string[] = []
  bus.on((_id, payload) => { payloads.push(payload); order.push(payload.kind === 'sdk_message' ? payload.message.type : payload.kind) })
  const orchestrator = new AgentOrchestrator(adapter, bus)
  const completions: Array<Parameters<import('./agent-orchestrator').SessionCallbacks['onComplete']>> = []
  const errors: string[] = []
  const titles: string[] = []
  const callbacks = {
    onRunStarted: () => { order.push('started') },
    onError: (error: string) => { errors.push(error); order.push('error') },
    onComplete: (...args: Parameters<import('./agent-orchestrator').SessionCallbacks['onComplete']>) => { completions.push(args); order.push('complete') },
    onTitleUpdated: (title: string) => { titles.push(title) },
  }
  const send = (extra: Partial<Parameters<typeof orchestrator.sendMessage>[0]> = {}) => orchestrator.sendMessage({
    sessionId: 'session', channelId: 'channel', userMessage: '模型输入', rawUserMessage: '用户原文', userMessageUuid: 'user', startedAt: 42, ...extra,
  }, callbacks)
  return { orchestrator, queries, payloads, order, completions, errors, titles, send }
}

test.each(['generated', 'oauth', 'fallback', 'failure'])('Agent 生产标题返回值不变且日志不含正文或派生标题：%s', async (path) => {
  const sentinel = 'PRIV_AGENT_8X'
  titleProvider = path === 'oauth' ? 'openai-codex' : 'custom'
  generatedTitle = path === 'fallback' ? '' : sentinel
  titleError = path === 'failure' ? new Error(sentinel) : null
  const h = harness(async function* () { yield assistant(); yield result() })
  const output: string[] = []
  const original = { log: console.log, warn: console.warn, error: console.error }
  try {
    console.log = console.warn = console.error = (...args: unknown[]) => { output.push(args.map(value => value instanceof Error ? value.message : typeof value === 'object' ? JSON.stringify(value) : String(value)).join(' ')) }
    expect(await h.orchestrator.generateTitle({ channelId: 'channel', modelId: 'synthetic', userMessage: sentinel })).toBe(sentinel)
    meta.title = '新 Agent 会话'
    await h.send({ userMessage: sentinel, rawUserMessage: sentinel })
    expect(h.titles).toEqual([sentinel])
    expect(meta.title).toBe(sentinel)
  } finally { Object.assign(console, original) }
  expect(output.join(' ')).not.toContain(sentinel)
})

describe('Agent sendMessage 生产路径事件回放', () => {
  test('正常流过滤内部用户文本和 partial 持久化，终态只发送一次且 live 标记不落盘', async () => {
    const h = harness(async function* () {
      yield { type: 'user', uuid: 'internal', message: { content: [{ type: 'text', text: '内部展开' }] } } as unknown as SDKMessage
      yield { ...assistant('片段'), _partial: true } as SDKMessage
      yield assistant(); yield result()
    })
    await h.send()
    expect(h.order).toEqual(['started', 'assistant', 'assistant', 'result', 'complete'])
    expect(stored.map(m => m.type)).toEqual(['user', 'assistant', 'result'])
    expect(JSON.stringify(stored)).not.toContain('_promaLiveRun')
    expect(stored[0]).toMatchObject({ uuid: 'user', message: { content: [{ type: 'text', text: '用户原文' }] } })
    expect(h.completions).toHaveLength(1); expect(h.errors).toEqual([])
  })

  test('流式累积保留 tool_result 和压缩边界，排除 replay 并在 result 前落盘', async () => {
    const h = harness(async function* () {
      yield { ...assistant('历史'), isReplay: true } as SDKMessage
      yield { type: 'user', uuid: 'tool-result', message: { content: [{ type: 'tool_result', tool_use_id: 'tool', content: '结果' }] } } as unknown as SDKMessage
      yield { type: 'system', subtype: 'compact_boundary', uuid: 'compact' } as unknown as SDKMessage
      yield { ...assistant(), _createdAt: 99 } as SDKMessage
      yield result()
      expect(stored.map(m => m.type)).toEqual(['user', 'user', 'system', 'assistant', 'result'])
    })
    await h.send({ modelId: 'test-model' })
    expect(stored[3]).toMatchObject({ _createdAt: 99, _channelModelId: 'test-model', _channelProvider: 'custom' })
    expect(stored[4]).toMatchObject({ _channelModelId: 'test-model', _channelProvider: 'custom' })
    expect(h.order).toEqual(['started', 'assistant', 'user', 'system', 'assistant', 'result', 'complete'])
    expect(h.completions).toHaveLength(1)
  })

  test('停止后正常 iterator 结束也保留 stoppedByUser 且完成一次', async () => {
    const h = harness(async function* () { yield assistant(); await h.orchestrator.stop('session'); yield result() })
    await h.send()
    expect(h.completions).toHaveLength(1)
    expect(h.completions[0]?.[1]).toMatchObject({ stoppedByUser: true, startedAt: 42 })
    expect(h.errors).toEqual([])
  })

  test('传输错误保留部分回答和 resume 指针，错误先于唯一完成', async () => {
    meta.sdkSessionId = 'old-artifact'
    const h = harness(async function* () { yield assistant(); throw new Error('test transport failure') })
    await h.send()
    expect(h.order.slice(-2)).toEqual(['error', 'complete'])
    expect(h.completions).toHaveLength(1); expect(h.errors).toHaveLength(1)
    expect(stored.some(m => ('uuid' in m ? m.uuid : undefined) === 'answer')).toBe(true)
    expect(meta.sdkSessionId).toBe('old-artifact')
  })

  test('失效 resume 回退一次，关闭旧 iterator，不重复用户落盘', async () => {
    meta.sdkSessionId = 'old-artifact'
    let closed = 0
    const h = harness(async function* (_options, attempt) {
      if (attempt === 1) { try { yield { ...assistant(), error: { message: 'No conversation found with session ID: old-artifact', errorType: 'unknown_error' } } as SDKMessage } finally { closed++ }; return }
      yield assistant(); yield result()
    })
    await h.send()
    expect(h.queries).toHaveLength(2); expect(closed).toBe(1)
    expect(h.queries[1]?.resumeSessionId).toBeUndefined()
    expect(h.queries[1]?.prompt).toBe('recovery:dynamic\n\n模型输入')
    expect(stored.filter(m => ('uuid' in m ? m.uuid : undefined) === 'user')).toHaveLength(1)
    expect(h.completions).toHaveLength(1)
  })

  test('默认标题由用户原文生成一次，Automation 上下文与 Collaboration 工具参数保持', async () => {
    meta.title = '新 Agent 会话'
    const h = harness(async function* () { yield assistant(); yield result() })
    const titleInputs: string[] = []
    h.orchestrator.generateTitle = async input => { titleInputs.push(input.userMessage); return '真实原文标题' }
    await h.send({ automationContext: '定时上下文', triggeredBy: 'automation' })
    expect(titleInputs).toEqual(['用户原文']); expect(h.titles).toEqual(['真实原文标题'])
    expect(h.queries[0]?.systemPrompt).toContain('定时上下文')
    expect(h.completions).toHaveLength(1)
  })

  test('Plan 模式从生产权限入口保留只读命令分类和协作删除拒绝', async () => {
    const h = harness(async function* (options) {
      const signal = new AbortController().signal
      expect(await options.canUseTool?.('Bash', { command: 'git status' }, { signal, toolUseID: 'test-tool' })).toMatchObject({ behavior: 'allow' })
      expect(await options.canUseTool?.('Bash', { command: 'rm file' }, { signal, toolUseID: 'test-tool' })).toMatchObject({ behavior: 'deny' })
      expect(await options.canUseTool?.('PowerShell', { command: 'Get-Item file' }, { signal, toolUseID: 'test-tool' })).toMatchObject({ behavior: 'allow' })
      expect(await options.canUseTool?.('PowerShell', { command: 'Remove-Item file' }, { signal, toolUseID: 'test-tool' })).toMatchObject({ behavior: 'deny' })
      expect(await options.canUseTool?.('mcp__planning__delete_todo', { id: 'test' }, { signal, toolUseID: 'test-tool' })).toMatchObject({ behavior: 'deny' })
      yield assistant(); yield result()
    })
    await h.send({ permissionModeOverride: 'plan', triggeredBy: 'delegation' })
    expect(h.completions).toHaveLength(1)
  })

  test('工作区根不可用只报预检错误，不进入适配器', async () => {
    const h = harness(async function* () { yield assistant() })
    await h.send({ workspaceId: 'workspace' })
    expect(h.queries).toHaveLength(0); expect(h.completions).toHaveLength(1)
    expect(h.errors[0]).toContain('本地项目根目录不可用')
  })

  test('删除墓碑在用户持久化和预检前结束', async () => {
    deleting = true
    const h = harness(async function* () { yield assistant() })
    await h.send()
    expect(stored).toEqual([]); expect(h.queries).toHaveLength(0)
    expect(h.completions).toHaveLength(1)
  })
  test('使用会话持久化的 plan 权限模式，而不是回落到默认 bypass', async () => {
    meta = { ...meta, permissionMode: 'plan' }
    const h = harness(async function* () { yield assistant(); yield result() })
    await h.send()
    expect(h.queries).toHaveLength(1)
    expect(h.queries[0]?.permissionMode).toBe('plan')
  })

})
}

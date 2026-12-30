import { describe, expect, test } from 'bun:test'
import { PROMA_DEFAULT_PERMISSION_MODE } from '@proma/shared'
import type { AgentSessionMeta, PromaEvent } from '@proma/shared'
import {
  buildHandoffDocument,
  buildHandoffPrompt,
  createSessionHandoffService,
  isHandoffBlockedTool,
  isSessionHandoffToolAvailable,
  normalizeSessionHandoffInput,
  reconcileInterruptedHandoffs,
  resolveHandoffPermissionMode,
  SESSION_HANDOFF_START_TIMEOUT_MS,
  toHandoffEventSession,
  type SessionHandoffDeps,
  type SessionHandoffInput,
  type SessionHandoffStartInput,
  type SessionHandoffStartResult,
  type SessionHandoffToolContext,
  type SessionHandoffToolResult,
} from './agent-session-handoff'

function makeMeta(id: string, overrides: Partial<AgentSessionMeta> = {}): AgentSessionMeta {
  return {
    id,
    title: `会话 ${id}`,
    channelId: 'channel-1',
    workspaceId: 'workspace-1',
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  }
}

interface TestHarness {
  deps: SessionHandoffDeps
  sessions: Map<string, AgentSessionMeta>
  documents: Map<string, string>
  starts: SessionHandoffStartInput[]
  events: PromaEvent[]
  createCount: () => number
}

function createHarness(options: {
  source?: AgentSessionMeta
  startResults?: SessionHandoffStartResult[]
} = {}): TestHarness {
  const sessions = new Map<string, AgentSessionMeta>()
  const source = options.source ?? makeMeta('source-session', {
    title: '来源会话',
    permissionMode: 'plan',
  })
  sessions.set(source.id, source)
  let idCounter = 0
  let createCount = 0
  const documents = new Map<string, string>()
  const starts: SessionHandoffStartInput[] = []
  const events: PromaEvent[] = []
  const startResults = [...(options.startResults ?? [])]

  const deps: SessionHandoffDeps = {
    createId: () => `handoff-${++idCounter}`,
    getSessionMeta: (id) => sessions.get(id),
    createSession: (input) => {
      createCount += 1
      const meta = makeMeta(`target-${createCount}`, {
        title: input.title,
        channelId: input.channelId,
        workspaceId: input.workspaceId,
        piEntryBindings: { 'ui-entry-1': 'pi-entry-1' },
        ...(input.modelId ? { modelId: input.modelId } : {}),
      })
      sessions.set(meta.id, meta)
      return meta
    },
    updateSessionMeta: (id, updates) => {
      const existing = sessions.get(id)
      if (!existing) throw new Error(`missing session ${id}`)
      sessions.set(id, { ...existing, ...updates, updatedAt: existing.updatedAt + 1 })
    },
    getWorkspaceInfo: (workspaceId) => workspaceId === 'workspace-1'
      ? { slug: 'proma-slug', projectDirectory: 'C:/Projects/Proma' }
      : undefined,
    writeHandoffDocument: ({ sessionId, handoffId, content }) => {
      const path = `C:/sessions/${sessionId}/handoff-${handoffId}.md`
      documents.set(path, content)
      return path
    },
    startSession: async (input) => {
      starts.push(input)
      return startResults.shift() ?? { status: 'running' }
    },
    emitEvent: (_sourceSessionId, event) => {
      events.push(event)
    },
  }

  return {
    deps,
    sessions,
    documents,
    starts,
    events,
    createCount: () => createCount,
  }
}

const baseContext: SessionHandoffToolContext = {
  sessionId: 'source-session',
  channelId: 'channel-1',
  modelId: 'model-1',
  workspaceId: 'workspace-1',
  triggeredBy: undefined,
}

const baseInput: SessionHandoffInput = {
  goal: '完成独立会话交接工具',
  completed: ['已调研现有会话创建路径'],
  remaining: ['补齐 renderer 入口', '运行类型检查'],
  verification: ['bun test agent-session-handoff.test.ts 通过'],
  handoffDocumentPath: 'C:/docs/HANDOFF.md',
  handoffDocument: '交接正文：不要复制完整历史。',
}

function expectRunning(result: SessionHandoffToolResult): void {
  expect(result.status).toBe('running')
  expect(result.started).toBe(true)
  expect(result.error).toBeUndefined()
}

describe('SessionHandoff 交接内容', () => {
  test('文档与首轮提示包含目标、项目目录、已完成、剩余和验证，不复制完整历史', () => {
    const request = normalizeSessionHandoffInput({
      ...baseInput,
      constraints: ['不修改 AGENTS.md'],
    })
    const document = buildHandoffDocument({
      handoffId: 'handoff-1',
      sourceSessionId: 'source-session',
      projectDirectory: 'C:/Projects/Proma',
      createdAt: 1_700_000_000_000,
      request,
    })
    const prompt = buildHandoffPrompt({
      handoffId: 'handoff-1',
      sourceSessionId: 'source-session',
      targetSessionId: 'target-1',
      handoffDocumentPath: 'C:/sessions/target-1/handoff-handoff-1.md',
      projectDirectory: 'C:/Projects/Proma',
      request,
    })

    for (const text of [document, prompt]) {
      expect(text).toContain('完成独立会话交接工具')
      expect(text).toContain('C:/Projects/Proma')
      expect(text).toContain('已调研现有会话创建路径')
      expect(text).toContain('补齐 renderer 入口')
      expect(text).toContain('bun test agent-session-handoff.test.ts 通过')
    }
    expect(document).toContain('C:/docs/HANDOFF.md')
    expect(document).toContain('交接正文：不要复制完整历史。')
    expect(prompt).toContain('不是协作子代理')
    expect(prompt).toContain('不继承、不复制、不扩大来源会话的授权')
    expect(document).not.toContain('FULL_HISTORY_SENTINEL')
  })

  test('空白目标与超长交接项被拒绝', () => {
    expect(() => normalizeSessionHandoffInput({ goal: '   ' })).toThrow('任务目标')
    expect(() => normalizeSessionHandoffInput({
      goal: '目标',
      completed: ['x'.repeat(1_001)],
    })).toThrow('已完成项')
  })
})

describe('独立主会话关系与启动', () => {
  test('创建普通主会话，不写任何协作委派字段，并使用自身默认权限', async () => {
    const harness = createHarness()
    const service = createSessionHandoffService(harness.deps)

    const result = await service.handle(baseContext, baseInput)
    expectRunning(result)
    expect(result.reused).toBe(false)
    expect(result.retried).toBe(false)
    expect(harness.createCount()).toBe(1)

    const target = harness.sessions.get(result.sessionId)
    expect(target).toBeDefined()
    if (!target) throw new Error('target missing')
    expect(target.handoffFromSessionId).toBe('source-session')
    expect(target.handoffStatus).toBe('running')
    // 来源是 plan：目标必须保持 plan，绝不能扩大为默认的 bypassPermissions。
    expect(target.permissionMode).toBe('plan')
    expect(target.permissionMode).not.toBe(PROMA_DEFAULT_PERMISSION_MODE)
    expect(target.parentSessionId).toBeUndefined()
    expect(target.rootSessionId).toBeUndefined()
    expect(target.sourceDelegationId).toBeUndefined()
    expect(target.delegationDepth).toBeUndefined()
    expect(target.delegationStatus).toBeUndefined()

    const source = harness.sessions.get('source-session')
    expect(source?.handoffTargetSessionId).toBe(target.id)
    expect(source?.handoffStatus).toBe('running')
    expect(source?.parentSessionId).toBeUndefined()

    expect(harness.starts).toHaveLength(1)
    expect(harness.starts[0]?.sessionId).toBe(target.id)
    expect(harness.starts[0]?.userMessage).toContain('完成独立会话交接工具')
    expect(harness.starts[0]?.userMessage).toContain('handoff-handoff-1.md')

    const runningEvent = harness.events.find((event) => event.type === 'session_handoff' && event.status === 'running')
    expect(runningEvent).toBeDefined()
    if (runningEvent?.type === 'session_handoff') {
      expect(runningEvent.targetSessionId).toBe(target.id)
      expect(runningEvent.session?.id).toBe(target.id)
    }

    const document = harness.documents.get(result.handoffDocumentPath ?? '')
    expect(document).toContain('已完成')
    expect(document).toContain('剩余工作')
    expect(document).toContain('验证记录')
  })

  test('start=false 只创建会话，不启动任务；之后 start=true 复用同一会话补启动', async () => {
    const harness = createHarness()
    const service = createSessionHandoffService(harness.deps)

    const created = await service.handle(baseContext, { ...baseInput, start: false })
    expect(created.status).toBe('created')
    expect(created.started).toBe(false)
    expect(harness.starts).toHaveLength(0)
    expect(harness.sessions.get(created.sessionId)?.handoffStatus).toBe('created')

    const started = await service.handle(baseContext, { ...baseInput, start: true })
    expectRunning(started)
    expect(started.reused).toBe(true)
    expect(started.sessionId).toBe(created.sessionId)
    expect(harness.createCount()).toBe(1)
    expect(harness.starts).toHaveLength(1)
    expect(harness.sessions.get(created.sessionId)?.handoffStartAttempted).toBe(true)
  })
})

describe('启动时收敛遗留交接状态', () => {
  test('运行中的目标和来源在重启后收敛为 failed', () => {
    const target = makeMeta('target', {
      handoffFromSessionId: 'source',
      handoffId: 'handoff-1',
      handoffStatus: 'running',
    })
    const source = makeMeta('source', {
      handoffTargetSessionId: 'target',
      handoffId: 'handoff-1',
      handoffStatus: 'running',
    })
    const changed = reconcileInterruptedHandoffs([source, target], 999)
    expect(changed).toBe(2)
    expect(target.handoffStatus).toBe('failed')
    expect(source.handoffStatus).toBe('failed')
    expect(target.updatedAt).toBe(999)
  })

  test('已尝试启动但超时的 created 目标收敛为 failed，从未启动的保持 created', () => {
    const attempted = makeMeta('target-attempted', {
      handoffFromSessionId: 'source-1',
      handoffStatus: 'created',
      handoffStartAttempted: true,
    })
    const untouched = makeMeta('target-untouched', {
      handoffFromSessionId: 'source-2',
      handoffStatus: 'created',
    })
    const source1 = makeMeta('source-1', { handoffTargetSessionId: 'target-attempted', handoffStatus: 'created' })
    const source2 = makeMeta('source-2', { handoffTargetSessionId: 'target-untouched', handoffStatus: 'created' })
    const changed = reconcileInterruptedHandoffs([attempted, untouched, source1, source2], 1000)
    expect(attempted.handoffStatus).toBe('failed')
    expect(source1.handoffStatus).toBe('failed')
    expect(untouched.handoffStatus).toBe('created')
    expect(source2.handoffStatus).toBe('created')
    expect(changed).toBe(2)
  })

  test('目标已完成时来源会话同步为 completed，缺失目标则来源收敛为 failed', () => {
    const completedTarget = makeMeta('target-completed', { handoffStatus: 'completed' })
    const completedSource = makeMeta('source-completed', {
      handoffTargetSessionId: 'target-completed',
      handoffStatus: 'running',
    })
    const missingSource = makeMeta('source-missing', {
      handoffTargetSessionId: 'deleted-target',
      handoffStatus: 'running',
    })
    const changed = reconcileInterruptedHandoffs([completedTarget, completedSource, missingSource], 1001)
    expect(completedSource.handoffStatus).toBe('completed')
    expect(missingSource.handoffStatus).toBe('failed')
    expect(changed).toBe(2)
  })
})

describe('启动失败与重试', () => {
  test('启动失败时返回已创建会话和原因，并允许复用同一会话重试', async () => {
    const harness = createHarness({
      startResults: [{ status: 'failed', error: '渠道不存在' }, { status: 'running' }],
    })
    const service = createSessionHandoffService(harness.deps)

    const failed = await service.handle(baseContext, baseInput)
    expect(failed.status).toBe('failed')
    expect(failed.error).toBe('渠道不存在')
    expect(failed.started).toBe(false)
    expect(failed.canRetry).toBe(true)
    expect(failed.sessionId).toBe('target-1')
    expect(harness.createCount()).toBe(1)
    expect(harness.sessions.get('target-1')?.handoffStatus).toBe('failed')
    expect(harness.sessions.get('source-session')?.handoffStatus).toBe('failed')
    const failedEvent = harness.events.find((event) => event.type === 'session_handoff' && event.status === 'failed')
    expect(failedEvent).toBeDefined()
    if (failedEvent?.type === 'session_handoff') expect(failedEvent.error).toBe('渠道不存在')

    const retried = await service.handle(baseContext, baseInput)
    expectRunning(retried)
    expect(retried.retried).toBe(true)
    expect(retried.sessionId).toBe(failed.sessionId)
    expect(harness.createCount()).toBe(1)
    expect(harness.starts).toHaveLength(2)
  })

  test('交接文档写入失败时保留失败会话和原因，不留下无记录的孤儿会话', async () => {
    const harness = createHarness()
    harness.deps.writeHandoffDocument = () => {
      throw new Error('磁盘不可写')
    }
    const service = createSessionHandoffService(harness.deps)

    const result = await service.handle(baseContext, baseInput)
    expect(result.status).toBe('failed')
    expect(result.error).toBe('磁盘不可写')
    expect(result.canRetry).toBe(true)
    expect(harness.createCount()).toBe(1)
    expect(harness.starts).toHaveLength(0)
    expect(harness.sessions.get(result.sessionId)?.handoffStatus).toBe('failed')
    expect(harness.sessions.get(result.sessionId)?.handoffFromSessionId).toBe('source-session')
    expect(harness.sessions.get('source-session')?.handoffTargetSessionId).toBe(result.sessionId)
    expect(harness.sessions.get('source-session')?.handoffStatus).toBe('failed')
  })

  test('启动确认与运行终态竞态时，不把已失败的目标覆盖回 running', async () => {
    const harness = createHarness()
    harness.deps.startSession = async (input) => {
      harness.starts.push(input)
      const target = harness.sessions.get(input.sessionId)
      if (target) {
        harness.sessions.set(input.sessionId, { ...target, handoffStatus: 'failed' })
      }
      return { status: 'running' }
    }
    const service = createSessionHandoffService(harness.deps)

    const result = await service.handle(baseContext, baseInput)
    expect(result.status).toBe('failed')
    expect(result.started).toBe(false)
    expect(result.canRetry).toBe(true)
    expect(result.error).toBe('交接任务在启动确认前失败')
    expect(harness.sessions.get(result.sessionId)?.handoffStatus).toBe('failed')
    expect(harness.sessions.get('source-session')?.handoffStatus).toBe('failed')
  })

  test('等待启动超时时保持 created，不误报已启动', async () => {
    const harness = createHarness({ startResults: [{ status: 'timeout' }] })
    const service = createSessionHandoffService(harness.deps)

    const result = await service.handle(baseContext, baseInput)
    expect(result.status).toBe('created')
    expect(result.started).toBe(false)
    expect(result.canRetry).toBe(false)
    expect(result.note).toContain('未确认启动')

    // 已尝试启动但超时的目标不能再次启动，重复调用只复用。
    const repeated = await service.handle(baseContext, baseInput)
    expect(repeated.reused).toBe(true)
    expect(repeated.sessionId).toBe(result.sessionId)
    expect(harness.starts).toHaveLength(1)
  })
})

describe('重复调用', () => {
  test('同一来源的并发交接只创建一个会话并只启动一次', async () => {
    let resolveStart: (result: SessionHandoffStartResult) => void = () => {}
    const startPromise = new Promise<SessionHandoffStartResult>((resolve) => {
      resolveStart = resolve
    })
    const harness = createHarness()
    harness.deps.startSession = async (input) => {
      harness.starts.push(input)
      return startPromise
    }
    const service = createSessionHandoffService(harness.deps)

    const first = service.handle(baseContext, baseInput)
    const second = service.handle(baseContext, baseInput)
    resolveStart({ status: 'running' })

    const [a, b] = await Promise.all([first, second])
    expect(a.sessionId).toBe(b.sessionId)
    expect(harness.createCount()).toBe(1)
    expect(harness.starts).toHaveLength(1)

    const third = await service.handle(baseContext, baseInput)
    expect(third.reused).toBe(true)
    expect(third.sessionId).toBe(a.sessionId)
    expect(harness.createCount()).toBe(1)
    expect(harness.starts).toHaveLength(1)
  })
})

describe('权限边界', () => {
  test('只有绑定项目的用户主会话注入 SessionHandoff 工具', () => {
    expect(isSessionHandoffToolAvailable({ workspaceId: 'workspace-1' })).toBe(true)
    expect(isSessionHandoffToolAvailable({ workspaceId: 'workspace-1', triggeredBy: 'user' })).toBe(true)
    expect(isSessionHandoffToolAvailable({ workspaceId: 'workspace-1', triggeredBy: 'automation' })).toBe(false)
    expect(isSessionHandoffToolAvailable({ workspaceId: 'workspace-1', triggeredBy: 'delegation' })).toBe(false)
    expect(isSessionHandoffToolAvailable({ workspaceId: 'workspace-1', triggeredBy: 'external' })).toBe(false)
    expect(isSessionHandoffToolAvailable({ triggeredBy: 'user' })).toBe(false)
    expect(isSessionHandoffToolAvailable({ workspaceId: 'workspace-1', handoffBlocked: true })).toBe(false)
  })

  test('自动化、协作子代理与外部桥接均被拒绝', async () => {
    for (const triggeredBy of ['automation', 'delegation', 'external'] as const) {
      const harness = createHarness()
      const service = createSessionHandoffService(harness.deps)
      await expect(service.handle({ ...baseContext, triggeredBy }, baseInput))
        .rejects.toThrow('只有用户主会话可以创建独立会话交接')
      expect(harness.createCount()).toBe(0)
    }
  })

  test('交接创建的新会话不能再次发起交接，避免递归创建', async () => {
    const harness = createHarness({
      source: makeMeta('source-session', { handoffFromSessionId: 'older-session' }),
    })
    const service = createSessionHandoffService(harness.deps)
    await expect(service.handle(baseContext, baseInput)).rejects.toThrow('不能再次发起交接')
    expect(harness.createCount()).toBe(0)
  })

  test('未绑定项目或渠道时拒绝创建', async () => {
    const harness = createHarness()
    const service = createSessionHandoffService(harness.deps)
    await expect(service.handle({ ...baseContext, workspaceId: undefined }, baseInput))
      .rejects.toThrow('需要绑定项目')
    await expect(service.handle({ ...baseContext, channelId: '' }, baseInput))
      .rejects.toThrow('channelId')
    expect(harness.createCount()).toBe(0)
  })

  test('来源会话在目标运行期间只允许只读工具', () => {
    expect(isHandoffBlockedTool('Write')).toBe(true)
    expect(isHandoffBlockedTool('Edit')).toBe(true)
    expect(isHandoffBlockedTool('Bash')).toBe(true)
    expect(isHandoffBlockedTool('TaskCreate')).toBe(true)
    expect(isHandoffBlockedTool('mcp__unknown__mutate')).toBe(true)
    expect(isHandoffBlockedTool('Read')).toBe(false)
    expect(isHandoffBlockedTool('Grep')).toBe(false)
    expect(isHandoffBlockedTool('BrowserObserve')).toBe(false)
    expect(isHandoffBlockedTool('BrowserClick')).toBe(true)
    expect(isHandoffBlockedTool('SessionHandoff')).toBe(false)
  })
})


describe('交接权限不高于来源', () => {
  test('来源 plan 时目标保持 plan，不存在 plan→bypass 升级', async () => {
    const harness = createHarness({
      source: makeMeta('source-session', { permissionMode: 'plan' }),
    })
    const service = createSessionHandoffService(harness.deps)

    const result = await service.handle(baseContext, baseInput)
    const target = harness.sessions.get(result.sessionId)
    expect(target?.permissionMode).toBe('plan')
    expect(target?.permissionMode).not.toBe('bypassPermissions')
  })

  test('来源 bypass 时目标沿用 bypass；来源缺失时退回产品默认值', async () => {
    const bypassHarness = createHarness({
      source: makeMeta('source-session', { permissionMode: 'bypassPermissions' }),
    })
    const bypassService = createSessionHandoffService(bypassHarness.deps)
    const bypassResult = await bypassService.handle(baseContext, baseInput)
    expect(bypassHarness.sessions.get(bypassResult.sessionId)?.permissionMode).toBe('bypassPermissions')

    const missingHarness = createHarness({
      source: makeMeta('source-session'),
    })
    const missingService = createSessionHandoffService(missingHarness.deps)
    const missingResult = await missingService.handle(baseContext, baseInput)
    expect(missingHarness.sessions.get(missingResult.sessionId)?.permissionMode)
      .toBe(PROMA_DEFAULT_PERMISSION_MODE)
  })

  test('纯函数只把 plan 保持为 plan，其余值不产生高于来源的授权', () => {
    expect(resolveHandoffPermissionMode('plan')).toBe('plan')
    expect(resolveHandoffPermissionMode('bypassPermissions')).toBe('bypassPermissions')
    expect(resolveHandoffPermissionMode(undefined)).toBe(PROMA_DEFAULT_PERMISSION_MODE)
  })
})

describe('交接事件负载', () => {
  test('事件中的 session 剥离 piEntryBindings，只保留轻量字段', () => {
    const meta = makeMeta('target', {
      piEntryBindings: { 'ui-entry-1': 'pi-entry-1' },
      handoffStatus: 'running',
    })
    const light = toHandoffEventSession(meta)
    expect(light).toBeDefined()
    expect(light && 'piEntryBindings' in light).toBe(false)
    expect(light?.id).toBe('target')
    expect(light?.handoffStatus).toBe('running')
    expect(toHandoffEventSession(undefined)).toBeUndefined()
  })

  test('创建、复用、完成与失败事件都不携带 piEntryBindings', async () => {
    const harness = createHarness({ startResults: [{ status: 'running' }] })
    const service = createSessionHandoffService(harness.deps)

    const first = await service.handle(baseContext, baseInput)
    const repeated = await service.handle(baseContext, baseInput)
    expect(repeated.reused).toBe(true)
    expect(first.sessionId).toBe(repeated.sessionId)

    expect(harness.events.length).toBeGreaterThan(0)
    for (const event of harness.events) {
      if (event.type !== 'session_handoff') continue
      expect(event.session).toBeDefined()
      expect(event.session && 'piEntryBindings' in event.session).toBe(false)
    }
  })
})

describe('交接任务键', () => {
  test('相同 requestKey 的并发调用复用同一个 Promise', async () => {
    let resolveStart: (result: SessionHandoffStartResult) => void = () => {}
    const startPromise = new Promise<SessionHandoffStartResult>((resolve) => {
      resolveStart = resolve
    })
    const harness = createHarness()
    harness.deps.startSession = async (input) => {
      harness.starts.push(input)
      return startPromise
    }
    const service = createSessionHandoffService(harness.deps)

    const first = service.handle(baseContext, baseInput, { requestKey: 'tool-1' })
    const second = service.handle(baseContext, baseInput, { requestKey: 'tool-1' })
    expect(second).toBe(first)

    resolveStart({ status: 'running' })
    const [a, b] = await Promise.all([first, second])
    expect(a.sessionId).toBe(b.sessionId)
    expect(harness.createCount()).toBe(1)
    expect(harness.starts).toHaveLength(1)
  })

  test('同一来源的不同 requestKey 排队串行，不被静默丢弃', async () => {
    let resolveStart: (result: SessionHandoffStartResult) => void = () => {}
    const startPromise = new Promise<SessionHandoffStartResult>((resolve) => {
      resolveStart = resolve
    })
    const harness = createHarness()
    harness.deps.startSession = async (input) => {
      harness.starts.push(input)
      return startPromise
    }
    const service = createSessionHandoffService(harness.deps)

    const first = service.handle(baseContext, { ...baseInput, goal: '任务 A' }, { requestKey: 'tool-a' })
    let secondSettled = false
    const second = service
      .handle(baseContext, { ...baseInput, goal: '任务 B' }, { requestKey: 'tool-b' })
      .then((value) => {
        secondSettled = true
        return value
      })

    await Promise.resolve()
    expect(secondSettled).toBe(false)
    expect(harness.createCount()).toBe(1)

    resolveStart({ status: 'running' })
    const [a, b] = await Promise.all([first, second])
    expect(a.sessionId).toBe(b.sessionId)
    expect(b.reused).toBe(true)
    // 第二次交接排队复用第一次已运行的目标，没有创建第二个会话。
    expect(harness.createCount()).toBe(1)
    expect(harness.starts).toHaveLength(1)
  })
})

describe('交接启动等待窗口', () => {
  test('超时是有限且足够启动的值，不会无限等待', () => {
    expect(SESSION_HANDOFF_START_TIMEOUT_MS).toBeGreaterThanOrEqual(15_000)
    expect(SESSION_HANDOFF_START_TIMEOUT_MS).toBeLessThanOrEqual(120_000)
  })
})

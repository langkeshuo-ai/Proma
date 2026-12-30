import { afterEach, describe, expect, mock, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import {
  AGENT_RUNTIME_METHODS,
  AGENT_RUNTIME_PROTOCOL_VERSION,
  createAgentRuntimeRequest,
  isAgentRuntimeEnvelope,
  type AgentRuntimeEnvelope,
  type AgentRuntimeEvent,
  type AgentSessionDiagnostics,
  type SDKMessage,
} from '@proma/shared'
import type { PiAgentQueryOptions } from './pi-agent-adapter'
import {
  clearAgentSessionDiagnostics,
  getAgentSessionDiagnostics,
  recordAgentSessionDiagnostics,
} from '../agent-context-diagnostics-registry'

// 宿主与模型替身仅在子进程安装，避免 mock.module 污染其它定向测试。
if (process.env.PROMA_DIAGNOSTICS_TEST_CHILD !== '1') {
  test('诊断跨进程边界回放在隔离进程执行', () => {
    const run = spawnSync(process.execPath, ['test', import.meta.filename], {
      env: { ...process.env, PROMA_DIAGNOSTICS_TEST_CHILD: '1' },
      stdio: 'inherit',
    })
    expect(run.status).toBe(0)
  })
} else {
  const diagnostics: AgentSessionDiagnostics = {
    model: 'test-model', contextWindow: 100_000,
    assistantTurnCount: 2, toolCallCount: 3, toolErrorCount: 1,
    compactionCount: 1, compactionFailureCount: 0,
    usage: { inputTokens: 100, outputTokens: 20, cacheReadInputTokens: 30, cacheCreationInputTokens: 10 },
  }
  const clients: FakeRuntimeClient[] = []
  class FakeRuntimeClient {
    queryId = ''
    private listener?: (event: AgentRuntimeEvent) => void
    constructor(readonly options: { sessionId: string }) { clients.push(this) }
    setRequestHandler(): void {}
    onEvent(listener: (event: AgentRuntimeEvent) => void): () => void {
      this.listener = listener
      return () => { this.listener = undefined }
    }
    async call(method: string, payload: Record<string, unknown> = {}): Promise<unknown> {
      if (method === AGENT_RUNTIME_METHODS.QUERY_START) this.queryId = String(payload.queryId)
      return { accepted: true, completed: true }
    }
    async stop(): Promise<void> {}
    emit(method: string, payload: unknown, sessionId = this.options.sessionId, queryId = this.queryId): void {
      this.listener?.({
        protocolVersion: AGENT_RUNTIME_PROTOCOL_VERSION, bootId: 'test-boot', kind: 'event',
        sessionId, queryId, method, payload,
      })
    }
  }
  mock.module('../agent-runtime-client', () => ({ AgentRuntimeClient: FakeRuntimeClient }))
  const { PiUtilityAdapter } = await import('./pi-utility-adapter')
  let adapter = new PiUtilityAdapter()

  function startQuery(sessionId = 'proma-session') {
    const input = {
      sessionId, prompt: 'test', provider: 'custom', apiKey: '', permissionMode: 'plan',
      systemPrompt: '', piAgentDir: '', piSessionDir: '',
    } satisfies PiAgentQueryOptions
    const iterator = adapter.query(input)[Symbol.asyncIterator]()
    const next = iterator.next()
    return { iterator, next, client: clients.at(-1)! }
  }

  // 实际加载 utility 入口与 pumpQuery，只替换模型执行和 Electron MessagePort。
  interface TestPort {
    on: (event: 'message', listener: (event: { data: unknown }) => void) => void
    postMessage: (message: unknown) => void
    start: () => void
    close: () => void
  }
  let receiveBootstrap: ((event: { data: unknown; ports?: TestPort[] }) => void) | undefined
  let receiveRequest: ((event: { data: unknown }) => void) | undefined
  let terminalReceived: ((event: AgentRuntimeEvent) => void) | undefined
  const runtimeMessages: AgentRuntimeEnvelope[] = []
  const port: TestPort = {
    on: (_event, listener) => { receiveRequest = listener },
    postMessage: (message) => {
      if (!isAgentRuntimeEnvelope(message)) return
      runtimeMessages.push(message)
      if (message.kind === 'event' && (
        message.method === AGENT_RUNTIME_METHODS.EVENT_QUERY_END || message.method === AGENT_RUNTIME_METHODS.EVENT_QUERY_ERROR
      )) terminalReceived?.(message)
    },
    start: () => {}, close: () => {},
  }
  Object.defineProperty(process, 'parentPort', { configurable: true, value: {
    on: (_event: string, listener: typeof receiveBootstrap) => { receiveBootstrap = listener },
  } })
  mock.module('./pi-agent-adapter', () => ({ PiAgentAdapter: class {
    async *query(input: PiAgentQueryOptions): AsyncGenerator<SDKMessage> {
      if (input.prompt === 'init-failure') throw new Error('initialization failed')
      try {
        yield { type: 'result', subtype: 'success', session_id: 'different-sdk-id' } as SDKMessage
        if (input.prompt === 'query-failure') throw new Error('query failed')
      } finally {
        recordAgentSessionDiagnostics(input.sessionId, diagnostics)
      }
    }
  } }))
  await import('../../../utility/agent-runtime')
  receiveBootstrap!({
    data: { type: 'proma-agent-runtime-port', protocolVersion: AGENT_RUNTIME_PROTOCOL_VERSION }, ports: [port],
  })
  const bootId = runtimeMessages[0]!.bootId

  function runUtility(prompt: string): Promise<AgentRuntimeEvent> {
    runtimeMessages.length = 0
    return new Promise((resolve) => {
      terminalReceived = resolve
      receiveRequest!({ data: createAgentRuntimeRequest(
        AGENT_RUNTIME_METHODS.QUERY_START,
        { queryId: 'utility-query', input: { sessionId: 'proma-session', prompt } },
        { sessionId: 'proma-session', queryId: 'utility-query' }, bootId,
      ) })
    })
  }

  afterEach(() => {
    adapter.dispose()
    adapter = new PiUtilityAdapter()
    clients.length = 0
    clearAgentSessionDiagnostics('proma-session')
    clearAgentSessionDiagnostics('other-session')
  })

  describe('utility 终态诊断回传', () => {
    test('Given utility 成功 When 现有 END 回传 Then 主进程先记录再结束迭代', async () => {
      const terminal = await runUtility('success')
      expect(terminal.method).toBe(AGENT_RUNTIME_METHODS.EVENT_QUERY_END)
      expect(terminal.payload).toEqual({ diagnostics })
      expect(terminal.sessionId).toBe('proma-session')
      expect(terminal.queryId).toBe('utility-query')
      expect(getAgentSessionDiagnostics('different-sdk-id')).toBeNull()
      clearAgentSessionDiagnostics('proma-session')
      const query = startQuery()
      query.client.emit(terminal.method, terminal.payload)
      expect(getAgentSessionDiagnostics('proma-session')).toEqual(diagnostics)
      expect(await query.next).toMatchObject({ done: true })
      expect(getAgentSessionDiagnostics('proma-session')).toEqual(diagnostics)
    })

    test('Given utility 抛错 When 现有 ERROR 回传 Then 主进程保留诊断并传播错误', async () => {
      const terminal = await runUtility('query-failure')
      expect(terminal.method).toBe(AGENT_RUNTIME_METHODS.EVENT_QUERY_ERROR)
      expect(terminal.payload).toMatchObject({ diagnostics, error: { message: 'query failed' } })
      clearAgentSessionDiagnostics('proma-session')
      const query = startQuery()
      query.client.emit(terminal.method, terminal.payload)
      expect(getAgentSessionDiagnostics('proma-session')).toEqual(diagnostics)
      await expect(query.next).rejects.toThrow('query failed')
    })

    test('Given utility 旧快照 When 新请求初始化失败 Then 不回传旧数据', async () => {
      recordAgentSessionDiagnostics('proma-session', diagnostics)
      const terminal = await runUtility('init-failure')
      expect(terminal.payload).toMatchObject({ error: { message: 'initialization failed' } })
      expect(terminal.payload).not.toHaveProperty('diagnostics')
    })

    test('Given 旧 runtime 无诊断字段 When END Then 保持上一份快照', async () => {
      recordAgentSessionDiagnostics('proma-session', diagnostics)
      const query = startQuery()
      query.client.emit(AGENT_RUNTIME_METHODS.EVENT_QUERY_END, {})
      expect(await query.next).toMatchObject({ done: true })
      expect(getAgentSessionDiagnostics('proma-session')).toEqual(diagnostics)
    })

    test('Given 串台或未知 query When END Then 不记录诊断也不结束当前 query', async () => {
      const query = startQuery()
      query.client.emit(AGENT_RUNTIME_METHODS.EVENT_QUERY_END, { diagnostics }, 'other-session')
      query.client.emit(AGENT_RUNTIME_METHODS.EVENT_QUERY_END, { diagnostics }, 'proma-session', 'unknown-query')
      expect(getAgentSessionDiagnostics('proma-session')).toBeNull()
      query.client.emit(AGENT_RUNTIME_METHODS.EVENT_QUERY_END, { diagnostics })
      expect(getAgentSessionDiagnostics('proma-session')).toEqual(diagnostics)
      expect(await query.next).toMatchObject({ done: true })
    })

    test('Given 同 session 重叠 query When 新轮结束后旧轮迟到 Then 不覆盖新轮快照', async () => {
      const old = startQuery()
      const current = startQuery()
      const latest = { ...diagnostics, toolCallCount: 9 }
      current.client.emit(AGENT_RUNTIME_METHODS.EVENT_QUERY_END, { diagnostics: latest })
      expect(await current.next).toMatchObject({ done: true })
      old.client.emit(AGENT_RUNTIME_METHODS.EVENT_QUERY_END, { diagnostics })
      expect(await old.next).toMatchObject({ done: true })
      expect(getAgentSessionDiagnostics('proma-session')).toEqual(latest)
    })

    test('Given 已结束 query When 重复终态在 finally 前到达 Then 第一份快照不变', async () => {
      const query = startQuery()
      query.client.emit(AGENT_RUNTIME_METHODS.EVENT_QUERY_END, { diagnostics })
      query.client.emit(AGENT_RUNTIME_METHODS.EVENT_QUERY_END, { diagnostics: { ...diagnostics, toolCallCount: 99 } })
      expect(getAgentSessionDiagnostics('proma-session')).toEqual(diagnostics)
      expect(await query.next).toMatchObject({ done: true })
    })

    test('Given 不同 session When 分别终止 Then 各自保留自己的诊断', async () => {
      const first = startQuery()
      const second = startQuery('other-session')
      const other = { ...diagnostics, assistantTurnCount: 7 }
      second.client.emit(AGENT_RUNTIME_METHODS.EVENT_QUERY_END, { diagnostics: other })
      first.client.emit(AGENT_RUNTIME_METHODS.EVENT_QUERY_END, { diagnostics })
      await Promise.all([first.next, second.next])
      expect(getAgentSessionDiagnostics('proma-session')).toEqual(diagnostics)
      expect(getAgentSessionDiagnostics('other-session')).toEqual(other)
    })

    test('Given runtime crash When 迟到 END Then 不覆盖已有诊断', async () => {
      recordAgentSessionDiagnostics('proma-session', diagnostics)
      const query = startQuery()
      query.client.emit(AGENT_RUNTIME_METHODS.EVENT_CRASHED, { message: 'runtime crashed' })
      query.client.emit(AGENT_RUNTIME_METHODS.EVENT_QUERY_END, { diagnostics: { ...diagnostics, toolCallCount: 99 } })
      await expect(query.next).rejects.toThrow('runtime crashed')
      expect(getAgentSessionDiagnostics('proma-session')).toEqual(diagnostics)
    })
  })
}

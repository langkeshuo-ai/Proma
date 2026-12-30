import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

interface Hooks {
  onRunStarted: () => void
  onError: (error: string) => void
  onComplete: () => void
}

// 执行服务的真实启动函数；隔离 Electron/磁盘边界，保留回调与状态写入顺序。
function fixture() {
  const source = readFileSync(new URL('./agent-service.ts', import.meta.url), 'utf8')
  const start = source.indexOf('async function startIndependentAgentSession(')
  const end = source.indexOf('\nsetHeadlessAgentRunner(', start)
  if (start < 0 || end < 0) throw new Error('独立会话启动函数边界缺失')
  const code = new Bun.Transpiler({ loader: 'ts' }).transformSync(source.slice(start, end))
  const statuses: string[] = []
  let hooks: Hooks | undefined
  const target = { handoffId: 'handoff', handoffFromSessionId: 'source', title: '合成会话' }
  const run = runInNewContext(`${code}\nstartIndependentAgentSession`, {
    getMainRendererWebContents: () => ({ isDestroyed: () => false }),
    getAgentSessionMeta: (id: string) => id === 'target' ? target : { handoffTargetSessionId: 'target' },
    updateAgentSessionMeta: (id: string, update: { handoffStatus: string }) => {
      if (id === 'target') statuses.push(update.handoffStatus)
    },
    emitRegisteredSessionHandoff: () => {},
    toHandoffEventSession: (meta: unknown) => meta,
    SESSION_HANDOFF_START_TIMEOUT_MS: 1000,
    setTimeout, clearTimeout,
    runAgent: (_input: unknown, _webContents: unknown, callbacks: Hooks) => {
      hooks = callbacks
      callbacks.onRunStarted()
      return Promise.resolve()
    },
  }) as (input: { sessionId: string; userMessage: string; channelId: string }) => Promise<unknown>
  return {
    run: () => run({ sessionId: 'target', userMessage: '合成请求', channelId: 'synthetic' }),
    hooks: () => {
      if (!hooks) throw new Error('运行尚未注册回调')
      return hooks
    },
    statuses,
  }
}

describe('独立交接会话运行状态', () => {
  test('Given 已启动运行出错 When orchestrator 接着发出完成回调 Then 保留 failed 可重试状态', async () => {
    const f = fixture()
    await f.run()
    f.hooks().onError('合成运行错误')
    f.hooks().onComplete()
    expect(f.statuses).toEqual(['failed'])
  })

  test('Given 已启动运行成功 When 完成回调 Then 收束为 completed', async () => {
    const f = fixture()
    await f.run()
    f.hooks().onComplete()
    expect(f.statuses).toEqual(['completed'])
  })
})

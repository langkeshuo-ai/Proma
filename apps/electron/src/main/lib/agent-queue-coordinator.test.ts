import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import type { WebContents } from 'electron'
import { AgentQueueCoordinator, type AgentQueueCoordinatorOptions } from './agent-queue-coordinator'
import type { AgentDeferredQueueMessageInput } from '@proma/shared'

// 队列协调器只依赖 electron 的类型（编译期擦除），测试无需 mock electron。
mock.module('electron', () => ({}))

interface TestHarness {
  coordinator: AgentQueueCoordinator
  startedStatuses: Array<{ sessionId: string; messageId: string; runGeneration?: number }>
  startRunCalls: Array<{ sessionId: string; queueMessageId: string }>
  reserveRunGeneration: (sessionId: string) => number
  setReserveError: (error: Error | null) => void
  setSendStartedError: (error: Error | null) => void
  setStartRunError: (error: Error | null) => void
  flushStartRun: () => Promise<void>
}

function makeInput(sessionId: string, messageId: string): AgentDeferredQueueMessageInput {
  return {
    sessionId,
    queueMessageId: messageId,
    channelId: 'channel-1',
    userMessage: 'hello',
  }
}

function makeWebContents(): WebContents {
  return { isDestroyed: () => false, send: () => {} } as unknown as WebContents
}

function buildHarness(): TestHarness {
  const webContents = makeWebContents()
  let reserveError: Error | null = null
  let sendStartedError: Error | null = null
  let startRunError: Error | null = null
  const generationsBySession = new Map<string, number>()
  const pendingStartRuns: Array<() => void> = []
  const startedStatuses: Array<{ sessionId: string; messageId: string; runGeneration?: number }> = []
  const startRunCalls: Array<{ sessionId: string; queueMessageId: string }> = []

  const options: AgentQueueCoordinatorOptions = {
    isActive: () => false,
    getWebContents: () => webContents,
    startRun: (input) => {
      startRunCalls.push({ sessionId: input.sessionId, queueMessageId: input.queueMessageId })
      if (startRunError) return Promise.reject(startRunError)
      return new Promise((resolve) => { pendingStartRuns.push(() => resolve()) })
    },
    sendStarted: (webContents, status) => {
      if (sendStartedError) throw sendStartedError
      startedStatuses.push({ sessionId: status.sessionId, messageId: status.messageId, runGeneration: status.runGeneration })
    },
    reserveRunGeneration: (sessionId) => {
      if (reserveError) throw reserveError
      const next = (generationsBySession.get(sessionId) ?? 0) + 1
      generationsBySession.set(sessionId, next)
      return next
    },
  }

  return {
    coordinator: new AgentQueueCoordinator(options),
    startedStatuses,
    startRunCalls,
    reserveRunGeneration: (sessionId) => {
      const next = (generationsBySession.get(sessionId) ?? 0) + 1
      generationsBySession.set(sessionId, next)
      return next
    },
    setReserveError: (error) => { reserveError = error },
    setSendStartedError: (error) => { sendStartedError = error },
    setStartRunError: (error) => { startRunError = error },
    flushStartRun: async () => {
      // startRun 在微任务里才会被调用并登记 resolver；每轮先兑现当前所有
      // resolver，再让 startRun promise → finishDispatch 的链路完全落定。
      for (let round = 0; round < 10; round++) {
        const resolvers = [...pendingStartRuns]
        pendingStartRuns.length = 0
        for (const resolve of resolvers) resolve()
        await Promise.resolve()
        await new Promise<void>((resolve) => setTimeout(resolve, 0))
      }
    },
  }
}

describe('AgentQueueCoordinator 异常一致性', () => {
  let harness: TestHarness

  beforeEach(() => {
    harness = buildHarness()
  })

  afterEach(() => {
    harness.setReserveError(null)
    harness.setSendStartedError(null)
    harness.setStartRunError(null)
  })

  test('Given 空闲会话 When 正常入队 Then 立即派发并携带 runGeneration', async () => {
    const disposition = harness.coordinator.enqueue(makeInput('session-1', 'msg-1'))

    expect(disposition).toBe('started')
    expect(harness.coordinator.isDispatching('session-1')).toBe(true)
    expect(harness.startedStatuses).toEqual([
      { sessionId: 'session-1', messageId: 'msg-1', runGeneration: 1 },
    ])
    await harness.flushStartRun()
    expect(harness.startRunCalls).toEqual([{ sessionId: 'session-1', queueMessageId: 'msg-1' }])
    expect(harness.coordinator.isDispatching('session-1')).toBe(false)
  })

  test('Given reserveRunGeneration 同步异常 When 派发 Then 原消息回放队列且 dispatching 清理，可重试', async () => {
    harness.setReserveError(new Error('EACCES: reserve failed'))

    const disposition = harness.coordinator.enqueue(makeInput('session-1', 'msg-1'))
    expect(disposition).toBe('queued')
    expect(harness.coordinator.isDispatching('session-1')).toBe(false)
    expect(harness.startedStatuses).toEqual([])
    expect(harness.coordinator.snapshot('session-1').map((entry) => entry.input.queueMessageId)).toEqual(['msg-1'])

    // 恢复后通过 onTargetAvailable 重试仍能派发同一消息。
    harness.setReserveError(null)
    harness.coordinator.onTargetAvailable('session-1')
    expect(harness.startedStatuses).toEqual([
      { sessionId: 'session-1', messageId: 'msg-1', runGeneration: 1 },
    ])
    await harness.flushStartRun()
  })

  test('Given sendStarted 异常 When 派发 Then 消息保留并可在恢复后重试', async () => {
    harness.setSendStartedError(new Error('Object could not be cloned'))

    expect(harness.coordinator.enqueue(makeInput('session-1', 'msg-1'))).toBe('queued')
    expect(harness.coordinator.isDispatching('session-1')).toBe(false)
    expect(harness.coordinator.snapshot('session-1')).toHaveLength(1)

    harness.setSendStartedError(null)
    harness.coordinator.onTargetAvailable('session-1')
    // 第一次派发已经消耗 generation 1；重试拿到的身份必须单调递增。
    expect(harness.startedStatuses).toEqual([
      { sessionId: 'session-1', messageId: 'msg-1', runGeneration: 2 },
    ])
    await harness.flushStartRun()
    expect(harness.coordinator.snapshot('session-1')).toHaveLength(0)
  })

  test('Given startRun 异步失败 When 派发 Then dispatching 清理且后续消息可继续派发', async () => {
    harness.setStartRunError(new Error('preflight failed'))

    expect(harness.coordinator.enqueue(makeInput('session-1', 'msg-1'))).toBe('started')
    await harness.flushStartRun()
    expect(harness.coordinator.isDispatching('session-1')).toBe(false)

    harness.setStartRunError(null)
    expect(harness.coordinator.enqueue(makeInput('session-1', 'msg-2'))).toBe('started')
    await harness.flushStartRun()
    expect(harness.startRunCalls.map((call) => call.queueMessageId)).toEqual(['msg-1', 'msg-2'])
  })

  test('Given onRunComplete 先于 startRun 落定 When 完成通知到达 Then 清理 dispatching 并派发下一条', () => {
    expect(harness.coordinator.enqueue(makeInput('session-1', 'msg-1'))).toBe('started')
    expect(harness.coordinator.enqueue(makeInput('session-1', 'msg-2'))).toBe('queued')

    // 不 resolve msg-1 的 startRun promise，模拟完成事件先落定的真实时序。
    harness.coordinator.onRunComplete('session-1', 'msg-1', false, false)

    expect(harness.startedStatuses.map((status) => status.messageId)).toEqual(['msg-1', 'msg-2'])
    expect(harness.coordinator.isDispatching('session-1')).toBe(true)
    expect(harness.coordinator.snapshot('session-1')).toHaveLength(0)
  })
})

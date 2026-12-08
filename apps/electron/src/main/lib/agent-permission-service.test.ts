import { expect, test } from 'bun:test'
import { AgentPermissionService, type CanUseToolOptions } from './agent-permission-service'

function permissionOptions(signal: AbortSignal, toolUseID: string): CanUseToolOptions {
  return { signal, toolUseID, displayName: '删除分组', description: '删除 Todo 分组' }
}

/** 可观测监听器数量的假 signal；只实现权限服务用到的三个成员。 */
function trackingSignal(): {
  signal: AbortSignal
  listenerCount: () => number
  abort: () => void
} {
  const listeners = new Set<() => void>()
  const signal = {
    aborted: false,
    addEventListener: (_type: string, listener: () => void) => {
      listeners.add(listener)
    },
    removeEventListener: (_type: string, listener: () => void) => {
      listeners.delete(listener)
    },
  }
  return {
    signal: signal as unknown as AbortSignal,
    listenerCount: () => listeners.size,
    abort: () => {
      for (const listener of [...listeners]) listener()
    },
  }
}

test('Given a destructive planning request When it is approved Then approval is single-use', async () => {
  const service = new AgentPermissionService()
  const controller = new AbortController()
  let firstRequest: { requestId: string; allowAlways?: boolean } | undefined

  const firstResult = service.requestSingleApproval(
    'session-1',
    'mcp__planning__delete_group',
    { id: 'group-1', scope: 'todo' },
    permissionOptions(controller.signal, 'tool-1'),
    (request) => { firstRequest = request },
  )

  expect(firstRequest?.allowAlways).toBe(false)
  expect(service.respondToPermission(firstRequest!.requestId, 'allow', true)).toBe('session-1')
  expect((await firstResult).behavior).toBe('allow')

  let secondRequest: { requestId: string } | undefined
  const secondResult = service.requestSingleApproval(
    'session-1',
    'mcp__planning__delete_group',
    { id: 'group-2', scope: 'todo' },
    permissionOptions(controller.signal, 'tool-2'),
    (request) => { secondRequest = request },
  )

  expect(secondRequest).toBeDefined()
  expect(service.respondToPermission(secondRequest!.requestId, 'deny', false)).toBe('session-1')
  expect((await secondResult).behavior).toBe('deny')
})

test('Given a pending approval When the user responds Then the abort listener is removed', async () => {
  const service = new AgentPermissionService()
  const tracking = trackingSignal()
  let request: { requestId: string } | undefined

  const result = service.requestSingleApproval(
    'session-listeners',
    'mcp__planning__delete_group',
    { id: 'group-1' },
    { signal: tracking.signal, toolUseID: 'tool-1' },
    (pending) => { request = pending },
  )

  expect(tracking.listenerCount()).toBe(1)
  expect(service.respondToPermission(request!.requestId, 'deny', false)).toBe('session-listeners')
  expect((await result).behavior).toBe('deny')
  expect(tracking.listenerCount()).toBe(0)
})

test('Given sequential approvals Then abort listeners do not accumulate on the same signal', async () => {
  const service = new AgentPermissionService()
  const tracking = trackingSignal()

  for (let index = 0; index < 5; index += 1) {
    const result = service.requestSingleApproval(
      'session-accumulate',
      'mcp__planning__delete_group',
      { id: `group-${index}` },
      { signal: tracking.signal, toolUseID: `tool-${index}` },
      (request) => {
        queueMicrotask(() => service.respondToPermission(request.requestId, 'deny', false))
      },
    )
    expect((await result).behavior).toBe('deny')
    expect(tracking.listenerCount()).toBe(0)
  }
})

test('Given a pending approval When it is aborted or cleared Then the abort listener is removed', async () => {
  const service = new AgentPermissionService()
  const tracking = trackingSignal()

  const abortedResult = service.requestSingleApproval(
    'session-abort',
    'mcp__planning__delete_group',
    { id: 'group-1' },
    { signal: tracking.signal, toolUseID: 'tool-abort' },
    () => {},
  )
  expect(tracking.listenerCount()).toBe(1)
  tracking.abort()
  expect((await abortedResult).behavior).toBe('deny')
  expect(tracking.listenerCount()).toBe(0)

  const clearedResult = service.requestSingleApproval(
    'session-clear',
    'mcp__planning__delete_group',
    { id: 'group-2' },
    { signal: tracking.signal, toolUseID: 'tool-clear' },
    () => {},
  )
  expect(tracking.listenerCount()).toBe(1)
  service.clearSessionPending('session-clear')
  expect((await clearedResult).behavior).toBe('deny')
  expect(tracking.listenerCount()).toBe(0)
})

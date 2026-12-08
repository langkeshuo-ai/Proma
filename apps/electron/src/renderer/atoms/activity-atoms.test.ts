import { afterEach, describe, expect, test } from 'bun:test'
import { createStore } from 'jotai'
import type { SDKMessage, AgentSessionDiagnostics, AgentSessionMeta } from '@proma/shared'
import { agentSDKMessagesCacheAtom, liveMessagesMapAtom, agentSessionsAtom, agentWorkspacesAtom } from './agent-atoms'
import {
  activityTasksAtomFamily, activityDelegationsAtomFamily, activityDelegationSnapshotAtomFamily,
  activitySessionMetaAtomFamily, refreshActivityDelegationsAtomFamily, updateActivitySessionMetaAtom,
  removeActivitySessionMetaAtom, activityDelegationLoadStateAtomFamily, activityStoppingChildIdsAtom,
  stopActivityChildAtom, hasSessionActivityAtomFamily, activityWorkspaceAtomFamily,
  activityDiagnosticsAtomFamily, refreshActivityDiagnosticsAtomFamily, activityTokenUsageAtomFamily, activityRunCostAtomFamily,
} from './activity-atoms'
import { agentStreamingStatesAtom, sessionExistsAtom, sessionPersistedPermissionModeAtom } from './agent-atoms'

const originalWindow = globalThis.window
afterEach(() => { globalThis.window = originalWindow })

function child(id = 'archived'): AgentSessionMeta {
  return { id, title: '已归档子代理', parentSessionId: 'parent', sourceDelegationId: 'delegation', archived: true, delegationStatus: 'completed', createdAt: 1, updatedAt: 1 }
}

function installApi(api: Partial<Window['electronAPI']>): void {
  globalThis.window = { electronAPI: api } as Window & typeof globalThis
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

function create(id: string, subject: string): SDKMessage {
  return { type: 'assistant', uuid: id, parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id, name: 'TaskCreate', input: { subject } }] } }
}

describe('活动面板归档补读与操作边界', () => {
  test('given full metadata then loads only direct children without populating the lightweight sidebar', async () => {
    const store = createStore()
    const archived = { ...child(), permissionMode: 'plan' as const }
    installApi({ listAgentSessions: async () => [archived, { ...child('other'), parentSessionId: 'another' }, { ...child('chat'), isSideChat: true }] })
    await store.set(refreshActivityDelegationsAtomFamily('parent'))
    expect(store.get(activityDelegationsAtomFamily('parent'))).toEqual([archived])
    expect(store.get(activitySessionMetaAtomFamily(archived.id))).toEqual(archived)
    expect(store.get(sessionExistsAtom(archived.id))).toBe(true)
    expect(store.get(sessionPersistedPermissionModeAtom(archived.id))).toBe('plan')
    expect(store.get(agentSessionsAtom)).toEqual([])
    expect(store.get(activityDelegationLoadStateAtomFamily('parent'))).toEqual({ loading: false, error: null })
  })
  test('given an older response arriving last or an aborted view then cannot overwrite the latest snapshot', async () => {
    const store = createStore()
    const old = deferred<AgentSessionMeta[]>()
    const latest = { ...child(), title: '最新标题', updatedAt: 2 }
    let calls = 0
    installApi({ listAgentSessions: () => ++calls === 1 ? old.promise : Promise.resolve([latest]) })
    const first = store.set(refreshActivityDelegationsAtomFamily('parent'))
    await store.set(refreshActivityDelegationsAtomFamily('parent'))
    old.resolve([child()])
    await first
    expect(store.get(activityDelegationsAtomFamily('parent'))).toEqual([latest])
    const abandoned = deferred<AgentSessionMeta[]>()
    installApi({ listAgentSessions: () => abandoned.promise })
    const controller = new AbortController()
    const pending = store.set(refreshActivityDelegationsAtomFamily('parent'), controller.signal)
    controller.abort()
    abandoned.resolve([])
    await pending
    expect(store.get(activityDelegationsAtomFamily('parent'))).toEqual([latest])
  })
  test('given archive-only edits and deletion during fetch then keeps edits outside sidebar and never resurrects deleted cards', async () => {
    const store = createStore()
    store.set(activityDelegationSnapshotAtomFamily('parent'), [child()])
    const renamed = { ...child(), title: '已重命名', starred: true, updatedAt: 3 }
    store.set(updateActivitySessionMetaAtom, renamed)
    expect(store.get(activitySessionMetaAtomFamily('archived'))).toEqual(renamed)
    expect(store.get(agentSessionsAtom)).toEqual([])
    const stale = deferred<AgentSessionMeta[]>()
    installApi({ listAgentSessions: () => stale.promise })
    const pending = store.set(refreshActivityDelegationsAtomFamily('parent'))
    store.set(removeActivitySessionMetaAtom, 'archived')
    stale.resolve([child()])
    await pending
    expect(store.get(activityDelegationsAtomFamily('parent'))).toEqual([])
    expect(store.get(activitySessionMetaAtomFamily('archived'))).toBeUndefined()
  })
  test('given deletion in a fresh empty snapshot then removes old archived cards and exposes load errors without destroying cached data', async () => {
    const store = createStore()
    store.set(activityDelegationSnapshotAtomFamily('parent'), [child()])
    installApi({ listAgentSessions: async () => { throw new Error('读取失败') } })
    await store.set(refreshActivityDelegationsAtomFamily('parent'))
    expect(store.get(activityDelegationsAtomFamily('parent'))).toHaveLength(1)
    expect(store.get(activityDelegationLoadStateAtomFamily('parent'))).toEqual({ loading: false, error: '读取失败' })
    installApi({ listAgentSessions: async () => [] })
    await store.set(refreshActivityDelegationsAtomFamily('parent'))
    expect(store.get(activityDelegationsAtomFamily('parent'))).toEqual([])
  })
  test('given an authoritative empty fetch then removes stale live children without deleting other parents or concurrent new children', async () => {
    const store = createStore()
    const staleChild = { ...child('stale'), archived: false }
    const unrelated = { ...child('unrelated'), archived: false, parentSessionId: 'other' }
    store.set(agentSessionsAtom, [staleChild, unrelated])
    const fetched = deferred<AgentSessionMeta[]>()
    installApi({ listAgentSessions: () => fetched.promise })
    const pending = store.set(refreshActivityDelegationsAtomFamily('parent'))
    const newChild = { ...child('new'), archived: false, updatedAt: Date.now() + 1000 }
    store.set(agentSessionsAtom, [newChild, staleChild, unrelated])
    fetched.resolve([])
    await pending
    expect(store.get(activityDelegationsAtomFamily('parent'))).toEqual([newChild])
    expect(store.get(agentSessionsAtom)).toEqual([newChild, unrelated])
    expect(store.get(sessionExistsAtom('stale'))).toBe(false)
  })
  test('given deletion during the first fetch then invalidates that request even before a snapshot has arrived', async () => {
    const store = createStore()
    store.set(agentSessionsAtom, [{ ...child('live'), archived: false }])
    const fetched = deferred<AgentSessionMeta[]>()
    installApi({ listAgentSessions: () => fetched.promise })
    const pending = store.set(refreshActivityDelegationsAtomFamily('parent'))
    store.set(removeActivitySessionMetaAtom, 'live')
    fetched.resolve([{ ...child('live'), archived: false }])
    await pending
    expect(store.get(activityDelegationsAtomFamily('parent'))).toEqual([])
    expect(store.get(activityDelegationLoadStateAtomFamily('parent')).loading).toBe(false)
  })
  test('given a metadata update during the first fetch then keeps the management result instead of the delayed response', async () => {
    const store = createStore()
    const original = { ...child('live'), archived: false }
    store.set(agentSessionsAtom, [original])
    const fetched = deferred<AgentSessionMeta[]>()
    installApi({ listAgentSessions: () => fetched.promise })
    const pending = store.set(refreshActivityDelegationsAtomFamily('parent'))
    const renamed = { ...original, title: '新的标题', updatedAt: 2 }
    store.set(updateActivitySessionMetaAtom, renamed)
    fetched.resolve([original])
    await pending
    expect(store.get(activityDelegationsAtomFamily('parent'))).toEqual([renamed])
    expect(store.get(activityDelegationLoadStateAtomFamily('parent')).loading).toBe(false)
  })
  test('given child moved to a different parent then newer metadata invalidates its old activity placement', () => {
    const store = createStore()
    store.set(activityDelegationSnapshotAtomFamily('parent'), [child()])
    store.set(agentSessionsAtom, [{ ...child(), parentSessionId: 'another', updatedAt: 5 }])
    expect(store.get(activityDelegationsAtomFamily('parent'))).toEqual([])
  })
  test('given a running parent or side chat then refuses to treat it as a delegated stop target', async () => {
    const store = createStore()
    store.set(agentSessionsAtom, [
      { id: 'parent', title: '父会话', createdAt: 1, updatedAt: 1 },
      { ...child('sidechat'), isSideChat: true },
    ])
    store.set(agentStreamingStatesAtom, new Map([['parent', { running: true }], ['sidechat', { running: true }]]))
    const calls: string[] = []
    installApi({ stopAgent: async (id: string) => { calls.push(id) } })
    await store.set(stopActivityChildAtom, 'parent')
    await store.set(stopActivityChildAtom, 'sidechat')
    expect(calls).toEqual([])
    expect(store.get(activityStoppingChildIdsAtom).size).toBe(0)
  })
  test('given concurrent stop clicks or finished children then stops only a running target once and allows retry after failure', async () => {
    const store = createStore()
    store.set(activityDelegationSnapshotAtomFamily('parent'), [child(), { ...child('running'), delegationStatus: 'running' }])
    store.set(agentStreamingStatesAtom, new Map([['running', { running: true }]]))
    const stopped = deferred<void>()
    const targets: string[] = []
    installApi({ stopAgent: (id) => { targets.push(id); return stopped.promise } })
    const first = store.set(stopActivityChildAtom, 'running')
    await store.set(stopActivityChildAtom, 'running')
    await store.set(stopActivityChildAtom, 'archived')
    expect(targets).toEqual(['running'])
    expect(store.get(activityStoppingChildIdsAtom).has('running')).toBe(true)
    stopped.resolve()
    await first
    expect(store.get(activityStoppingChildIdsAtom).size).toBe(0)
    installApi({ stopAgent: async () => { throw new Error('停止失败') } })
    await expect(store.set(stopActivityChildAtom, 'running')).rejects.toThrow('停止失败')
    expect(store.get(activityStoppingChildIdsAtom).size).toBe(0)
  })
})

describe('活动面板 Jotai 实时接入', () => {
  test('given session cache and live updates then task changes propagate without touching another session', () => {
    const store = createStore()
    store.set(agentSDKMessagesCacheAtom, new Map([['a', [create('task', '验证客户端')]], ['b', [create('other', '另一会话')]]]))
    const otherBefore = store.get(activityTasksAtomFamily('b'))
    expect(store.get(hasSessionActivityAtomFamily('a'))).toBe(false) // 任务仅使用对话浮层，不自动打开活动面板。
    expect(store.get(activityTasksAtomFamily('a'))[0]?.status).toBe('pending')
    store.set(liveMessagesMapAtom, new Map([['a', [{ type: 'assistant', uuid: 'update', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id: 'update', name: 'TaskUpdate', input: { taskId: 'task', status: 'completed' } }] } }]]]))
    expect(store.get(activityTasksAtomFamily('a'))[0]?.status).toBe('completed')
    expect(store.get(activityTasksAtomFamily('b'))).toBe(otherBefore)
  })
  test('given a text-only delta then keeps the task selection reference stable', () => {
    const store = createStore()
    store.set(liveMessagesMapAtom, new Map([['s', [create('task', '检查状态')]]]))
    const before = store.get(activityTasksAtomFamily('s'))
    store.set(liveMessagesMapAtom, new Map([['s', [create('task', '检查状态'), { type: 'assistant', uuid: 'text', parent_tool_use_id: null, message: { content: [{ type: 'text', text: '普通回复' }] } }]]]))
    expect(store.get(activityTasksAtomFamily('s'))).toBe(before)
  })
  test('given archived child missing from lightweight sidebar list then keeps activity counts and prefers newer live metadata', () => {
    const store = createStore()
    const archived = { id: 'archived', parentSessionId: 'parent', sourceDelegationId: 'd', archived: true, updatedAt: 1 } as AgentSessionMeta
    store.set(activityDelegationSnapshotAtomFamily('parent'), [archived])
    expect(store.get(activityDelegationsAtomFamily('parent'))).toEqual([archived])
    const updated = { ...archived, title: '最新标题', updatedAt: 2 }
    store.set(agentSessionsAtom, [updated])
    expect(store.get(activityDelegationsAtomFamily('parent'))).toEqual([updated])
    store.set(activityDelegationSnapshotAtomFamily('parent'), [])
    store.set(agentSessionsAtom, [])
    expect(store.get(activityDelegationsAtomFamily('parent'))).toEqual([])
  })
  test('given delegated child added outside opened tabs then immediately exposes actual activity', () => {
    const store = createStore()
    expect(store.get(hasSessionActivityAtomFamily('parent'))).toBe(false)
    store.set(agentSessionsAtom, [{ id: 'child', parentSessionId: 'parent', sourceDelegationId: 'd', title: '检查', createdAt: 1, updatedAt: 1 } as AgentSessionMeta])
    expect(store.get(hasSessionActivityAtomFamily('parent'))).toBe(true)
    expect(store.get(activityDelegationsAtomFamily('parent')).map((session) => session.id)).toEqual(['child'])
  })
})

const diagnostics: AgentSessionDiagnostics = {
  assistantTurnCount: 2, toolCallCount: 3, toolErrorCount: 0, compactionCount: 1, compactionFailureCount: 0,
  usage: { inputTokens: 10, outputTokens: 20, cacheReadInputTokens: 30, cacheCreationInputTokens: 40 },
}

describe('活动面板只读诊断与用量', () => {
  test('given workspace metadata then resolves only the session workspace without a global fallback', () => {
    const store = createStore()
    store.set(agentWorkspacesAtom, [{ id: 'w', slug: 'workspace-slug', name: '自己的工作区', createdAt: 1, updatedAt: 1 }])
    store.set(agentSessionsAtom, [{ ...child('a'), workspaceId: 'w' }, child('b')])
    expect(store.get(activityWorkspaceAtomFamily('a'))?.slug).toBe('workspace-slug')
    expect(store.get(activityWorkspaceAtomFamily('b'))).toBeUndefined()
  })
  test('given usage updates then keeps text-only selections stable and never mixes another session or cost scope', () => {
    const store = createStore()
    const message: SDKMessage = { type: 'assistant', uuid: 'usage', parent_tool_use_id: null, message: { content: [], usage: { input_tokens: 10, output_tokens: 20 } } }
    store.set(agentSDKMessagesCacheAtom, new Map([['a', [message]]]))
    const before = store.get(activityTokenUsageAtomFamily('a'))
    const changedMessage = {
      ...message,
      message: { content: [{ type: 'text', text: '正文变化' }], usage: { input_tokens: 10, output_tokens: 20 } },
    } as SDKMessage
    store.set(liveMessagesMapAtom, new Map([['a', [changedMessage]]]))
    expect(store.get(activityTokenUsageAtomFamily('a'))).toBe(before)
    expect(store.get(activityTokenUsageAtomFamily('b'))).toBeNull()
    store.set(agentStreamingStatesAtom, new Map([['a', { running: true, costUsd: 0.125 }]]))
    expect(store.get(activityRunCostAtomFamily('a'))).toBe(0.125)
    expect(store.get(activityRunCostAtomFamily('b'))).toBeUndefined()
  })
  test('given overlapping diagnostic reads then only the newest response wins and other sessions stay isolated', async () => {
    const store = createStore()
    const old = deferred<AgentSessionDiagnostics | null>()
    let calls = 0
    installApi({ getAgentSessionDiagnostics: async (id) => {
      expect(id).toBe('a')
      return ++calls === 1 ? old.promise : diagnostics
    } })
    const first = store.set(refreshActivityDiagnosticsAtomFamily('a'))
    await store.set(refreshActivityDiagnosticsAtomFamily('a'))
    old.resolve({ ...diagnostics, assistantTurnCount: 99 })
    await first
    expect(store.get(activityDiagnosticsAtomFamily('a'))).toEqual({ value: diagnostics, loading: false, error: null })
    expect(store.get(activityDiagnosticsAtomFamily('b')).value).toBeNull()
  })
  test('given cancellation or successful deletion then rejects late diagnostics and clears loading', async () => {
    const store = createStore()
    const late = deferred<AgentSessionDiagnostics | null>()
    installApi({ getAgentSessionDiagnostics: () => late.promise })
    const controller = new AbortController()
    const first = store.set(refreshActivityDiagnosticsAtomFamily('a'), controller.signal)
    controller.abort()
    late.resolve(diagnostics)
    await first
    expect(store.get(activityDiagnosticsAtomFamily('a'))).toEqual({ value: null, loading: false, error: null })
    const deleted = deferred<AgentSessionDiagnostics | null>()
    installApi({ getAgentSessionDiagnostics: () => deleted.promise })
    const next = store.set(refreshActivityDiagnosticsAtomFamily('a'))
    store.set(removeActivitySessionMetaAtom, 'a')
    deleted.resolve(diagnostics)
    await next
    expect(store.get(activityDiagnosticsAtomFamily('a')).value).toBeNull()
  })
  test('given a read failure then keeps the prior snapshot; an authoritative null clears it', async () => {
    const store = createStore()
    installApi({ getAgentSessionDiagnostics: async () => diagnostics })
    await store.set(refreshActivityDiagnosticsAtomFamily('a'))
    installApi({ getAgentSessionDiagnostics: async () => { throw new Error('诊断读取失败') } })
    await store.set(refreshActivityDiagnosticsAtomFamily('a'))
    expect(store.get(activityDiagnosticsAtomFamily('a'))).toEqual({ value: diagnostics, loading: false, error: '诊断读取失败' })
    installApi({ getAgentSessionDiagnostics: async () => null })
    await store.set(refreshActivityDiagnosticsAtomFamily('a'))
    expect(store.get(activityDiagnosticsAtomFamily('a'))).toEqual({ value: null, loading: false, error: null })
  })
})

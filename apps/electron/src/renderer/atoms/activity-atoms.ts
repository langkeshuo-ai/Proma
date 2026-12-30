import { atom } from 'jotai'
import type { AgentSessionDiagnostics, AgentSessionMeta } from '@proma/shared'
import { atomFamily } from 'jotai-family'
import { selectAtom } from 'jotai/utils'
import {
  agentLiveMessagesAtomFamily,
  agentSDKMessagesCacheAtom,
  agentSessionsAtom,
  agentSessionStreamingStateAtomFamily,
  agentSessionIndicatorMapAtom,
  agentSessionMetaAtomFamily,
  agentWorkspacesAtom,
  activityDelegationSnapshotsAtom,
} from './agent-atoms'
import { buildActivityTasks, buildActivityTokenUsage, getActivityDelegations, getActivityDelegationStatus } from '@/components/agent/activity-panel-data'
import { replaceAgentSessionInFreshnessOrder } from '@/lib/agent-session-list'
import type { TaskItem } from '@/components/agent/task-progress'

function equalTasks(left: TaskItem[], right: TaskItem[]): boolean {
  return left.length === right.length && left.every((item, index) => {
    const other = right[index]!
    return item.id === other.id && item.subject === other.subject && item.status === other.status && item.activeForm === other.activeForm
  })
}

/** 只让任务变化触发面板渲染，普通文本 token 不重绘清单。 */
export const activityTasksAtomFamily = atomFamily((sessionId: string) => selectAtom(
  atom((get) => buildActivityTasks(
    get(agentSDKMessagesCacheAtom).get(sessionId) ?? [],
    get(agentLiveMessagesAtomFamily(sessionId)),
    get(agentSessionStreamingStateAtomFamily(sessionId)),
  )),
  (tasks) => tasks,
  equalTasks,
))

/** 环境和连接器始终跟随会话自己的工作区，而非当前全局选择。 */
export const activityWorkspaceAtomFamily = atomFamily((sessionId: string) => atom((get) => {
  const workspaceId = get(agentSessionMetaAtomFamily(sessionId))?.workspaceId
  return workspaceId ? get(agentWorkspacesAtom).find((workspace) => workspace.id === workspaceId) : undefined
}))

export const activityTokenUsageAtomFamily = atomFamily((sessionId: string) => selectAtom(
  atom((get) => buildActivityTokenUsage(
    get(agentSDKMessagesCacheAtom).get(sessionId) ?? [],
    get(agentLiveMessagesAtomFamily(sessionId)),
  )),
  (usage) => usage,
  (left, right) => left === right || (!!left && !!right
    && left.inputTokens === right.inputTokens && left.outputTokens === right.outputTokens
    && left.cacheReadInputTokens === right.cacheReadInputTokens && left.cacheCreationInputTokens === right.cacheCreationInputTokens),
))

/** 不让正文 token 的其它状态变化触发费用行更新；费用口径只属于最近一次运行。 */
export const activityRunCostAtomFamily = atomFamily((sessionId: string) => selectAtom(
  agentSessionStreamingStateAtomFamily(sessionId),
  (stream) => stream?.costUsd,
))

export interface ActivityDiagnosticsState {
  value: AgentSessionDiagnostics | null
  loading: boolean
  error: string | null
}
export const activityDiagnosticsAtomFamily = atomFamily((_sessionId: string) => atom<ActivityDiagnosticsState>({ value: null, loading: false, error: null }))
const activityDiagnosticsRequestAtomFamily = atomFamily((_sessionId: string) => atom(0))

/** 只在挂载或运行结束时读取；请求序号和取消信号阻止旧轮次、旧会话回写。 */
export const refreshActivityDiagnosticsAtomFamily = atomFamily((sessionId: string) => atom(
  null,
  async (get, set, signal?: AbortSignal): Promise<void> => {
    if (!sessionId || signal?.aborted) return
    const stateAtom = activityDiagnosticsAtomFamily(sessionId)
    const requestAtom = activityDiagnosticsRequestAtomFamily(sessionId)
    const requestId = get(requestAtom) + 1
    set(requestAtom, requestId)
    set(stateAtom, { ...get(stateAtom), loading: true, error: null })
    const cancel = (): void => {
      if (get(requestAtom) === requestId) set(stateAtom, { ...get(stateAtom), loading: false })
    }
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      const value = await window.electronAPI.getAgentSessionDiagnostics(sessionId)
      if (signal?.aborted || get(requestAtom) !== requestId) return
      set(stateAtom, { value, loading: false, error: null })
    } catch (error: unknown) {
      if (!signal?.aborted && get(requestAtom) === requestId) {
        set(stateAtom, { ...get(stateAtom), loading: false, error: error instanceof Error ? error.message : '读取运行诊断失败' })
      }
    } finally {
      signal?.removeEventListener('abort', cancel)
    }
  },
))

const EMPTY_SESSIONS: AgentSessionMeta[] = []

/** 活动面板按父会话补读归档子代理，不改变侧栏按需加载归档列表的边界。 */
export const activityDelegationSnapshotAtomFamily = atomFamily((sessionId: string) => atom(
  (get) => get(activityDelegationSnapshotsAtom).get(sessionId) ?? EMPTY_SESSIONS,
  (get, set, sessions: AgentSessionMeta[]) => {
    set(activityDelegationSnapshotsAtom, new Map(get(activityDelegationSnapshotsAtom)).set(sessionId, sessions))
  },
))
export const activitySessionMetaAtomFamily = agentSessionMetaAtomFamily

export const activityDelegationLoadStateAtomFamily = atomFamily((_sessionId: string) => atom<{ loading: boolean; error: string | null }>({ loading: false, error: null }))
const activityDelegationRequestAtomFamily = atomFamily((_sessionId: string) => atom(0))

/** 请求序号与取消信号共同防止切换会话、卸载和操作后的迟到快照回写。 */
export const refreshActivityDelegationsAtomFamily = atomFamily((parentId: string) => atom(
  null,
  async (get, set, signal?: AbortSignal): Promise<void> => {
    if (!parentId || signal?.aborted) return
    const requestAtom = activityDelegationRequestAtomFamily(parentId)
    const requestId = get(requestAtom) + 1
    set(requestAtom, requestId)
    const stateAtom = activityDelegationLoadStateAtomFamily(parentId)
    const startedAt = Date.now()
    if (!get(activityDelegationSnapshotsAtom).has(parentId)) set(activityDelegationSnapshotAtomFamily(parentId), [])
    set(stateAtom, { loading: true, error: null })
    const cancel = (): void => {
      if (get(requestAtom) === requestId) set(stateAtom, { loading: false, error: null })
    }
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      const fetched = getActivityDelegations(await window.electronAPI.listAgentSessions(), parentId)
      if (signal?.aborted || get(requestAtom) !== requestId) return
      const previous = get(activityDelegationSnapshotAtomFamily(parentId))
      const current = new Map(previous.map((session) => [session.id, session]))
      for (const session of get(agentSessionsAtom)) {
        const cached = current.get(session.id)
        if (!cached || session.updatedAt >= cached.updatedAt) current.set(session.id, session)
      }
      const merged = new Map(fetched.map((session) => {
        const local = current.get(session.id)
        return [session.id, local && local.updatedAt >= session.updatedAt ? local : session]
      }))
      for (const session of current.values()) {
        if (!merged.has(session.id) && session.updatedAt >= startedAt) merged.set(session.id, session)
      }
      const children = getActivityDelegations([...merged.values()], parentId)
      const childIds = new Set(children.map((session) => session.id))
      const sidebarSessions = get(agentSessionsAtom)
      const remainingSessions = sidebarSessions.filter((session) => (
        session.parentSessionId !== parentId || !session.sourceDelegationId || session.isSideChat || childIds.has(session.id)
      ))
      if (remainingSessions.length !== sidebarSessions.length) set(agentSessionsAtom, remainingSessions)
      set(activityDelegationSnapshotAtomFamily(parentId), children)
      set(stateAtom, { loading: false, error: null })
    } catch (error) {
      if (!signal?.aborted && get(requestAtom) === requestId) {
        set(stateAtom, { loading: false, error: error instanceof Error ? error.message : '加载子代理失败' })
      }
    } finally {
      signal?.removeEventListener('abort', cancel)
    }
  },
))

/** 管理结果更新对应快照；归档子代理不为重命名/星标而灌入全局侧栏。 */
export const updateActivitySessionMetaAtom = atom(null, (get, set, updated: AgentSessionMeta): void => {
  const previous = get(agentSessionMetaAtomFamily(updated.id))
  if (previous && previous.updatedAt > updated.updatedAt) return
  for (const [parentId, sessions] of get(activityDelegationSnapshotsAtom)) {
    if (!sessions.some((session) => session.id === updated.id) && parentId !== updated.parentSessionId && parentId !== previous?.parentSessionId) continue
    set(activityDelegationRequestAtomFamily(parentId), get(activityDelegationRequestAtomFamily(parentId)) + 1)
    set(activityDelegationLoadStateAtomFamily(parentId), { loading: false, error: null })
    const others = sessions.filter((session) => session.id !== updated.id)
    set(activityDelegationSnapshotAtomFamily(parentId), getActivityDelegations([...others, updated], parentId))
  }
  const sessions = get(agentSessionsAtom)
  if (!updated.archived || sessions.some((session) => session.id === updated.id)) {
    set(agentSessionsAtom, replaceAgentSessionInFreshnessOrder(sessions, updated))
  }
})

/** 仅在主进程确认删除成功后调用，同时使在途补读失效，避免假复活。 */
export const removeActivitySessionMetaAtom = atom(null, (get, set, sessionId: string): void => {
  const previous = get(agentSessionMetaAtomFamily(sessionId))
  set(activityDiagnosticsRequestAtomFamily(sessionId), get(activityDiagnosticsRequestAtomFamily(sessionId)) + 1)
  set(activityDiagnosticsAtomFamily(sessionId), { value: null, loading: false, error: null })
  for (const [parentId, sessions] of get(activityDelegationSnapshotsAtom)) {
    if (parentId !== sessionId && parentId !== previous?.parentSessionId && !sessions.some((session) => session.id === sessionId)) continue
    set(activityDelegationRequestAtomFamily(parentId), get(activityDelegationRequestAtomFamily(parentId)) + 1)
    set(activityDelegationLoadStateAtomFamily(parentId), { loading: false, error: null })
    set(activityDelegationSnapshotAtomFamily(parentId), parentId === sessionId ? [] : sessions.filter((session) => session.id !== sessionId))
  }
  set(agentSessionsAtom, get(agentSessionsAtom).filter((session) => session.id !== sessionId))
})

export const activityStoppingChildIdsAtom = atom(new Set<string>())
export const stopActivityChildAtom = atom(null, async (get, set, sessionId: string): Promise<void> => {
  const session = get(agentSessionMetaAtomFamily(sessionId))
  if (!session?.parentSessionId || !session.sourceDelegationId || session.isSideChat || get(activityStoppingChildIdsAtom).has(sessionId)) return
  const status = getActivityDelegationStatus(session, get(agentSessionIndicatorMapAtom))
  if (status !== 'running' && status !== 'blocked') return
  set(activityStoppingChildIdsAtom, new Set(get(activityStoppingChildIdsAtom)).add(sessionId))
  try {
    await window.electronAPI.stopAgent(sessionId)
  } finally {
    const next = new Set(get(activityStoppingChildIdsAtom))
    next.delete(sessionId)
    set(activityStoppingChildIdsAtom, next)
  }
})

export const activityDelegationsAtomFamily = atomFamily((sessionId: string) => selectAtom(
  atom((get) => {
    const current = get(agentSessionsAtom)
    const merged = new Map(get(activityDelegationSnapshotAtomFamily(sessionId)).map((session) => [session.id, session]))
    for (const session of current) {
      const cached = merged.get(session.id)
      if ((cached || session.parentSessionId === sessionId) && (!cached || session.updatedAt >= cached.updatedAt)) merged.set(session.id, session)
    }
    return getActivityDelegations([...merged.values()], sessionId)
  }),
  (sessions) => sessions,
  (left, right) => left.length === right.length && left.every((session, index) => session === right[index]),
))

/** 任务已回到对话浮层，只有委派活动才自动展开右侧面板。 */
export const hasSessionActivityAtomFamily = atomFamily((sessionId: string) => atom((get) => (
  get(activityDelegationsAtomFamily(sessionId)).length > 0
)))

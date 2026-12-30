/** 将主区标签的导航状态同步到 Agent；旧 Chat 只触发回退，不读取聊天记录。 */
import { useCallback } from 'react'
import { useSetAtom, useStore } from 'jotai'
import { appModeAtom } from '@/atoms/app-mode'
import { currentConversationIdAtom } from '@/atoms/chat-atoms'
import {
  agentSessionMetaAtomFamily,
  currentAgentSessionIdAtom,
  currentAgentWorkspaceIdAtom,
  unviewedCompletedSessionIdsAtom,
} from '@/atoms/agent-atoms'
import { activeTabIdAtom, tabsAtom } from '@/atoms/tab-atoms'
import type { TabItem } from '@/atoms/tab-atoms'
import { getAgentFallbackTab } from '@/lib/main-area-navigation'

export type SyncActiveTabSideEffects = (newActiveTab: TabItem | null) => void

export function useSyncActiveTabSideEffects(): SyncActiveTabSideEffects {
  const setAppMode = useSetAtom(appModeAtom)
  const setCurrentConversationId = useSetAtom(currentConversationIdAtom)
  const setCurrentAgentSessionId = useSetAtom(currentAgentSessionIdAtom)
  const setCurrentAgentWorkspaceId = useSetAtom(currentAgentWorkspaceIdAtom)
  const setUnviewedCompleted = useSetAtom(unviewedCompletedSessionIdsAtom)
  const store = useStore()

  return useCallback<SyncActiveTabSideEffects>((newActiveTab) => {
    const target = newActiveTab?.type === 'chat'
      ? getAgentFallbackTab(store.get(tabsAtom), store.get(currentAgentSessionIdAtom))
      : newActiveTab
    if (newActiveTab?.type === 'chat') store.set(activeTabIdAtom, target?.id ?? null)
    setAppMode('agent')
    setCurrentConversationId(null)
    setCurrentAgentSessionId(target?.sessionId ?? null)
    if (!target) return

    setUnviewedCompleted((prev) => {
      if (!prev.has(target.sessionId)) return prev
      const next = new Set(prev)
      next.delete(target.sessionId)
      return next
    })
    const session = store.get(agentSessionMetaAtomFamily(target.sessionId))
    if (session?.workspaceId) {
      setCurrentAgentWorkspaceId(session.workspaceId)
      window.electronAPI.updateSettings({ agentWorkspaceId: session.workspaceId }).catch(console.error)
    }
  }, [setAppMode, setCurrentConversationId, setCurrentAgentSessionId, setCurrentAgentWorkspaceId, setUnviewedCompleted, store])
}

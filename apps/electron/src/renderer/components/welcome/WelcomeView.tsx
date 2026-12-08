/** 主区空状态只恢复 Agent；没有会话时进入纯渲染任务草稿。 */
import * as React from 'react'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { Loader2 } from 'lucide-react'
import { appModeAtom } from '@/atoms/app-mode'
import { currentAgentWorkspaceIdAtom, agentSettingsReadyAtom } from '@/atoms/agent-atoms'
import { tabsAtom, activeTabIdAtom, openTab } from '@/atoms/tab-atoms'
import { createNewAgentTaskDraftId, draftSessionIdsAtom, newAgentTaskDraftAtom } from '@/atoms/draft-session-atoms'

export function WelcomeView(): React.ReactElement {
  const [mode, setMode] = useAtom(appModeAtom)
  const currentWorkspaceId = useAtomValue(currentAgentWorkspaceIdAtom)
  const agentSettingsReady = useAtomValue(agentSettingsReadyAtom)
  const draftSessionIds = useAtomValue(draftSessionIdsAtom)
  const [tabs, setTabs] = useAtom(tabsAtom)
  const setActiveTabId = useSetAtom(activeTabIdAtom)
  const setNewAgentTaskDraft = useSetAtom(newAgentTaskDraftAtom)
  const initRef = React.useRef(false)

  // 高频值通过 ref 读取，避免 tabs 变化重复初始化。
  const latestRef = React.useRef({ tabs, draftSessionIds, currentWorkspaceId })
  latestRef.current = { tabs, draftSessionIds, currentWorkspaceId }

  React.useEffect(() => {
    // 兼容旧 localStorage，但不再读取或自动打开独立 Chat 历史。
    if (mode !== 'agent') {
      setMode('agent')
      return
    }
    if (initRef.current || !agentSettingsReady) return
    initRef.current = true
    let cancelled = false

    window.electronAPI.listActiveAgentSessions().then((freshSessions) => {
      if (cancelled) return
      const { tabs: currentTabs, draftSessionIds: currentDrafts, currentWorkspaceId: currentWs } = latestRef.current
      // 持久草稿在侧栏无入口，优先恢复，避免被同项目普通会话遮蔽。
      const draftSession = freshSessions.find(
        (session) => !session.archived && session.workspaceId === currentWs && (session.isDraft || currentDrafts.has(session.id)),
      )
      const existing = draftSession ?? freshSessions.find(
        (session) => !session.archived && session.workspaceId === currentWs && !session.isDraft && !currentDrafts.has(session.id),
      )
      if (existing) {
        const result = openTab(currentTabs, { type: 'agent', sessionId: existing.id, title: existing.title })
        setTabs(result.tabs)
        setActiveTabId(result.activeTabId)
        return
      }
      // 发送前不预建持久会话，也不改写旧聊天记录。
      const draft = { id: createNewAgentTaskDraftId(), workspaceId: currentWs ?? undefined }
      setNewAgentTaskDraft(draft)
      const result = openTab(currentTabs, { type: 'agent', sessionId: draft.id, title: '新建任务' })
      setTabs(result.tabs)
      setActiveTabId(result.activeTabId)
    }).catch(console.error)

    return () => {
      cancelled = true
      initRef.current = false
    }
  }, [mode, agentSettingsReady, setMode, setTabs, setActiveTabId, setNewAgentTaskDraft])

  return (
    <div className="flex h-full items-center justify-center">
      <Loader2 className="size-5 animate-spin text-muted-foreground/40" />
    </div>
  )
}

/**
 * TabContent — 标签内容渲染器
 *
 * 根据标签类型渲染 Agent 或预览；旧 Chat 标签回退到 Agent。
 * 直接传递 sessionId/conversationId prop，无需桥接全局 atoms。
 */

import * as React from 'react'
import { useAtomValue } from 'jotai'
import { tabsAtom } from '@/atoms/tab-atoms'
import { currentAgentSessionIdAtom } from '@/atoms/agent-atoms'
import { AgentView } from '@/components/agent'
import { PreviewTabContent } from '@/components/diff/PreviewTabContent'
import { WelcomeView } from '@/components/welcome/WelcomeView'
import { TabErrorBoundary } from './TabErrorBoundary'
import { getAgentFallbackTab } from '@/lib/main-area-navigation'

export interface TabContentProps {
  tabId: string
}

export function TabContent({ tabId }: TabContentProps): React.ReactElement {
  const tabs = useAtomValue(tabsAtom)
  const preferredSessionId = useAtomValue(currentAgentSessionIdAtom)
  const tab = tabs.find((t) => t.id === tabId)
  const renderTab = tab?.type === 'chat' ? getAgentFallbackTab(tabs, preferredSessionId) : tab

  // [FLASH-DEBUG] 监控 tab 查找失败（说明 tabId 指向了不存在的标签）
  React.useEffect(() => {
    if (!tab) {
      console.warn(`[FLASH-DEBUG] TabContent: tab not found for tabId="${tabId}"`, { tabIds: tabs.map(t => t.id) })
    }
  }, [tab, tabId, tabs])

  if (!tab) {
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
        标签页不存在
      </div>
    )
  }

  if (!renderTab) return <WelcomeView />

  if (renderTab.type === 'preview') {
    return (
      <TabErrorBoundary key={renderTab.id} sessionId={renderTab.sessionId}>
        <PreviewTabContent sessionId={renderTab.sessionId} />
      </TabErrorBoundary>
    )
  }

  return (
    <TabErrorBoundary key={renderTab.sessionId} sessionId={renderTab.sessionId}>
      <AgentView sessionId={renderTab.sessionId} />
    </TabErrorBoundary>
  )
}

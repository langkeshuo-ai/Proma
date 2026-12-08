import type { TabItem } from '../atoms/tab-atoms'

/** 从主区标签中恢复 Agent；不激活旧 Chat 或文件预览。 */
export function getAgentFallbackTab(tabs: readonly TabItem[], preferredSessionId: string | null): TabItem | null {
  return tabs.find((tab) => tab.type === 'agent' && tab.sessionId === preferredSessionId)
    ?? tabs.find((tab) => tab.type === 'agent')
    ?? null
}

export function getAgentVoiceTarget(tabs: readonly TabItem[], activeTab: TabItem | null, preferredSessionId: string | null): TabItem | null {
  if (activeTab && activeTab.type !== 'chat') return activeTab
  return getAgentFallbackTab(tabs, preferredSessionId)
}

export function getPrimaryAreaMode(): 'agent' {
  return 'agent'
}

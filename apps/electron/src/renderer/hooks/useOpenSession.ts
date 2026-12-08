/**
 * useOpenSession — 统一的"打开/聚焦会话 Tab"操作
 *
 * 封装 openTab + setTabs + setActiveTabId + setAppMode + setCurrentXxxId，
 * 确保所有打开会话的入口都能正确同步 appMode 和 currentSessionId。
 */

import * as React from 'react'
import { useSyncActiveTabSideEffects } from './useSyncActiveTabSideEffects'
import { useAtom, useAtomValue, useSetAtom, useStore } from 'jotai'
import {
  tabsAtom,
  activeTabIdAtom,
  openTab,
  buildOpenTabRestore,
  sessionViewStateMapAtom,
  type TabType,
} from '@/atoms/tab-atoms'
import { previewFileMapAtom } from '@/atoms/preview-atoms'
import { activeViewAtom } from '@/atoms/active-view'
import { automationFormAtom } from '@/atoms/automation-atoms'
import {
  channelFormDirtyAtom,
  settingsOpenAtom,
  settingsPendingSessionNavigationAtom,
} from '@/atoms/settings-tab'

interface OpenSessionOptions {
  bypassSettingsGuard?: boolean
  /** 仅在导航实际执行后调用；设置 Guard 取消时不会调用。 */
  onOpened?: () => void
}

type OpenSessionFn = (type: TabType, sessionId: string, title: string, options?: OpenSessionOptions) => void

export function useOpenSession(): OpenSessionFn {
  const store = useStore()
  const syncActiveTab = useSyncActiveTabSideEffects()
  const [tabs, setTabs] = useAtom(tabsAtom)
  const setActiveTabId = useSetAtom(activeTabIdAtom)
  const setActiveView = useSetAtom(activeViewAtom)
  const setAutomationForm = useSetAtom(automationFormAtom)
  const settingsOpen = useAtomValue(settingsOpenAtom)
  const channelFormDirty = useAtomValue(channelFormDirtyAtom)
  const setSettingsOpen = useSetAtom(settingsOpenAtom)
  const setPendingSessionNavigation = useSetAtom(settingsPendingSessionNavigationAtom)

  return React.useCallback(
    (type: TabType, sessionId: string, title: string, options?: OpenSessionOptions): void => {
      if (!options?.bypassSettingsGuard && settingsOpen && channelFormDirty) {
        setPendingSessionNavigation({ type, sessionId, title, onOpened: options?.onOpened })
        return
      }
      setSettingsOpen(false)
      if (type === 'chat') {
        syncActiveTab({ id: sessionId, type, sessionId, title })
        setAutomationForm({ open: false, draft: null })
        setActiveView('conversations')
        return
      }

      // 切回 agent 会话时，若该会话上次开着预览 Tab 则一并重建并回到上次视图
      const restore = type === 'agent'
        ? buildOpenTabRestore(
            sessionId,
            store.get(sessionViewStateMapAtom),
            store.get(previewFileMapAtom),
          )
        : undefined
      const result = openTab(tabs, { type, sessionId, title }, restore)
      setTabs(result.tabs)
      setActiveTabId(result.activeTabId)
      setAutomationForm({ open: false, draft: null })
      setActiveView('conversations')

      syncActiveTab(result.tabs.find((tab) => tab.id === result.activeTabId) ?? null)

      options?.onOpened?.()
    },
    [store, tabs, setTabs, setActiveTabId, setAutomationForm, setActiveView, syncActiveTab, settingsOpen, channelFormDirty, setSettingsOpen, setPendingSessionNavigation],
  )
}

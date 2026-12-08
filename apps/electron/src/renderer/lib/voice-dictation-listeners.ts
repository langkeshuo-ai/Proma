import type { getDefaultStore } from 'jotai'
import { appModeAtom } from '../atoms/app-mode'
import { currentConversationIdAtom } from '../atoms/chat-atoms'
import { currentAgentSessionIdAtom, agentSessionDraftsAtom, agentSessionDraftHtmlAtom, agentSessionDraftSyncVersionsAtom } from '../atoms/agent-atoms'
import { activeTabIdAtom, tabsAtom } from '../atoms/tab-atoms'
import { activeViewAtom } from '../atoms/active-view'
import { getAgentVoiceTarget } from './main-area-navigation'
import { shouldFallbackVoiceDictationToActiveTab, VOICE_DICTATION_PREVIEW_EVENT, VOICE_DICTATION_CLEAR_PREVIEW_EVENT } from './voice-input-focus'

/** 注册语音投递监听器；独立于 React 生命周期以验证真实 IPC 回调。 */
export function registerVoiceDictationListeners(store: ReturnType<typeof getDefaultStore>): () => void {
    const cleanupPreview = window.electronAPI.onVoiceDictationPreviewText((data) => {
      if (!data.text.trim()) return
      window.dispatchEvent(new CustomEvent(VOICE_DICTATION_PREVIEW_EVENT, { detail: data }))
    })
    const cleanupClearPreview = window.electronAPI.onVoiceDictationClearPreviewText((data) => {
      window.dispatchEvent(new CustomEvent(VOICE_DICTATION_CLEAR_PREVIEW_EVENT, { detail: data }))
    })
    const cleanup = window.electronAPI.onVoiceDictationInsertText((data) => {
      const acknowledgeDelivery = (delivered: boolean): void => {
        window.electronAPI.acknowledgeVoiceDictationTextDelivery({
          sessionId: data.sessionId,
          delivered,
        })
      }
      const trimmed = data.text.trim()
      if (!trimmed) {
        acknowledgeDelivery(false)
        return
      }

      const insertedAtCursor = !window.dispatchEvent(new CustomEvent('proma:insert-voice-dictation-text', {
        cancelable: true,
        detail: { ...data, text: trimmed },
      }))
      if (insertedAtCursor) {
        acknowledgeDelivery(true)
        window.dispatchEvent(new CustomEvent('proma:focus-input'))
        return
      }

      if (!shouldFallbackVoiceDictationToActiveTab(data.targetInputId)) {
        console.warn('[语音输入] 冻结的输入目标已不可用，已丢弃听写结果:', data.targetInputId)
        acknowledgeDelivery(false)
        return
      }

      const tabs = store.get(tabsAtom)
      const activeTabId = store.get(activeTabIdAtom)
      const activeTab = tabs.find((tab) => tab.id === activeTabId)
      const target = getAgentVoiceTarget(
        tabs,
        activeTab ?? null,
        store.get(currentAgentSessionIdAtom),
      )

      if (!target?.sessionId) {
        acknowledgeDelivery(false)
        return
      }

      store.set(activeViewAtom, 'conversations')

      if (target.type === 'agent' || target.type === 'preview') {
        const sessionId = target.sessionId
        store.set(activeTabIdAtom, target.id)
        store.set(appModeAtom, 'agent')
        store.set(currentConversationIdAtom, null)
        store.set(currentAgentSessionIdAtom, sessionId)
        store.set(agentSessionDraftsAtom, (prev) => {
          const map = new Map(prev)
          const current = map.get(sessionId) ?? ''
          map.set(sessionId, current ? `${current}\n${trimmed}` : trimmed)
          return map
        })
        store.set(agentSessionDraftHtmlAtom, (prev) => {
          const map = new Map(prev)
          map.delete(sessionId)
          return map
        })
        store.set(agentSessionDraftSyncVersionsAtom, (prev) => {
          const map = new Map(prev)
          map.set(sessionId, (map.get(sessionId) ?? 0) + 1)
          return map
        })
        window.dispatchEvent(new CustomEvent('proma:focus-input'))
        acknowledgeDelivery(true)
        return
      }

      acknowledgeDelivery(false)
    })
    return () => {
      cleanupPreview()
      cleanupClearPreview()
      cleanup()
    }
}
